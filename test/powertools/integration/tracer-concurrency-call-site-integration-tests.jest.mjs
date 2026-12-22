/**
 * Test: Tracer concurrency at the cache and endpoint call sites.
 *
 * Purpose: Verify that two overlapping cache reads (CacheableDataAccess.getData())
 * and two overlapping endpoint requests (endpoint.send()) each get a subsegment
 * whose parent is the root segment, whichever finishes first, for both the
 * Powertools and the Raw X-Ray tracing providers, with the real tracing
 * libraries. Also verify that the call sites run their body exactly once and
 * create no subsegment when no provider is opted in, when the provider is the
 * NoOp provider, or when the provider lookup throws.
 *
 * Setup:
 * - src/lib/tools/index.js is imported first, then dao-cache.js, dao-endpoint.js,
 *   ApiRequest.class.js and PowertoolsInit.js, so every module shares one registry
 * - Cache.init() is called once at file level with a fictitious table, bucket and key
 * - powertoolsState comes from PowertoolsInit's TestHarness; each test sets
 *   powertoolsState.tracer.instance and afterEach restores the original
 * - AWS.dynamo is mocked with the getter spy pattern; ApiRequest.prototype.send is
 *   mocked, so no network call is made
 * - AWS_EXECUTION_ENV=AWS_Lambda_nodejs20.x and POWERTOOLS_TRACER_CAPTURE_HTTPS_REQUESTS=false
 *   are set, AWS_SAM_LOCAL, POWERTOOLS_TRACE_ENABLED and AWS_LAMBDA_MAX_CONCURRENCY
 *   are deleted, and providers are constructed inside each test after that
 * - SegmentEmitter.send is replaced with a no-op spy that must have no calls;
 *   root segments are never closed
 * - Overlap is controlled by promises (deferred gates), not by timers
 *
 * Teardown:
 * - process.env is restored with restoreEnv(), the tracer instance is restored,
 *   and jest.restoreAllMocks() runs in afterEach
 *
 * Known Issues:
 * - Written before the call-site change (spec task 6.1). Until tasks 6.4 and 6.5
 *   change CacheData.read(), CacheData.write() and Endpoint.send(), the Powertools
 *   cache-read and endpoint-request cases fail. The Raw, not opted in, NoOp and
 *   lookup-throws cases pass.
 *
 * Related Tests:
 * - test/powertools/unit/capture-operation-concurrency-tests.jest.mjs
 * - test/powertools/integration/endpoint-coldstart-integration-tests.jest.mjs
 *
 * Spec: 1-4-2-powertools-tracer-concurrent-cache-and-endpoint
 * Validates: Requirements 3.5, 3.6, 6.1, 6.2, 7.5, 10.3, 10.4, 10.7, 11.5
 *
 * @private
 * @module test/powertools/integration/tracer-concurrency-call-site-integration-tests
 */
import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import {
	POWERTOOLS_ENV_VARS,
	saveEnv,
	restoreEnv
} from "../helpers/env-helper.mjs";
import { deferred, withRoot, currentSegmentReader } from "../helpers/overlap-harness.mjs";

// Import tools first, so the AWS getter spy and the modules under test share one registry
const toolsModule = await import("../../../src/lib/tools/index.js");
const tools = toolsModule.default || toolsModule;

const CacheModule = await import("../../../src/lib/dao-cache.js");
const EndpointModule = await import("../../../src/lib/dao-endpoint.js");
const ApiRequestModule = await import("../../../src/lib/tools/ApiRequest.class.js");
const PowertoolsInitModule = await import("../../../src/lib/tools/PowertoolsInit.js");
const TracingProviderModule = await import("../../../src/lib/utils/TracingProvider.js");
const AWSXRayModule = await import("aws-xray-sdk-core");
const SegmentEmitterModule = await import("aws-xray-sdk-core/dist/lib/segment_emitter.js");

const { Cache, CacheableDataAccess } = CacheModule;
const endpoint = EndpointModule.default || EndpointModule;
const ApiRequest = ApiRequestModule.default || ApiRequestModule;
const PowertoolsInit = PowertoolsInitModule.default || PowertoolsInitModule;
const { RawXRayProvider, PowertoolsTracerProvider, NoOpTracingProvider } = TracingProviderModule;
const AWSXRay = AWSXRayModule.default || AWSXRayModule;
const SegmentEmitter = SegmentEmitterModule.default || SegmentEmitterModule;
const { powertoolsState } = PowertoolsInit.TestHarness.getInternals();

// Fictitious values only
Cache.init({
	dynamoDbTable: "example-cache-table",
	s3Bucket: "example-cache-bucket",
	secureDataKey: Buffer.from("0123456789abcdef".repeat(4), "hex"),
	idHashAlgorithm: "sha256"
});

const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"];
const SERVICE_NAME = "tracer-concurrency-call-site";
const OPERATION_NAMES = ["cache-read", "cache-write", "endpoint-request"];
const HOST = "api.example.com";
const PATHS = ["/example-path-a", "/example-path-b"];
const ENV_VARS = [
	...POWERTOOLS_ENV_VARS,
	"AWS_EXECUTION_ENV",
	"AWS_SAM_LOCAL",
	"POWERTOOLS_TRACE_ENABLED",
	"POWERTOOLS_TRACER_CAPTURE_HTTPS_REQUESTS",
	"AWS_XRAY_CONTEXT_MISSING"
];
const PROVIDER_KINDS = ["powertools", "raw"];
const COMPLETION_ORDERS = [
	["first started finishes first", [0, 1]],
	["first started finishes last", [1, 0]]
];
const KIND_AND_ORDER = PROVIDER_KINDS.flatMap((kind) =>
	COMPLETION_ORDERS.map(([orderLabel, order]) => [kind, orderLabel, order])
);

let envSnapshot;
let originalTracerInstance;
let sendSegmentSpy;

/**
 * Create a provider of the given kind. Call it inside the test, after the
 * environment is set, because the Tracer reads the environment when constructed.
 *
 * @param {("powertools"|"raw")} kind - Provider kind
 * @returns {Object} PowertoolsTracerProvider or RawXRayProvider
 */
function createProvider(kind) {
	return kind === "powertools"
		? new PowertoolsTracerProvider(SERVICE_NAME)
		: new RawXRayProvider();
}

/**
 * Create one gate and one entry signal per call, plus a counter that assigns
 * the next index to each call in the order the calls arrive.
 *
 * @param {number} count - Number of gated calls
 * @returns {{gates: Array<Object>, entries: Array<Object>, enter: function(): Promise<void>}} Gates, entry signals and the function a mock calls to signal entry and wait for release
 */
function createGates(count) {
	const gates = Array.from({ length: count }, () => deferred());
	const entries = Array.from({ length: count }, () => deferred());
	let next = 0;
	return {
		gates,
		entries,
		enter: () => {
			const index = next++;
			entries[index].resolve();
			return gates[index].promise;
		}
	};
}

/**
 * Start every call, wait until each one entered its gate, then release the
 * gates in the chosen order, awaiting each call before releasing the next.
 *
 * @param {Object} gated - Result of createGates()
 * @param {Array<function(): Promise<*>>} starters - Functions that start one call each, in start order
 * @param {Array<number>} completionOrder - Permutation of the starter indexes, in release order
 * @returns {Promise<Array<*>>} Results in start order
 */
async function runGated(gated, starters, completionOrder) {
	const operations = starters.map((start) => start());
	await Promise.all(gated.entries.map((entry) => entry.promise));
	for (const index of completionOrder) {
		gated.gates[index].resolve();
		await operations[index];
	}
	return Promise.all(operations);
}

/**
 * Collect every subsegment below a segment, at any depth.
 *
 * @param {Object} segment - Segment or subsegment
 * @param {Array<Object>} [found=[]] - Accumulator
 * @returns {Array<Object>} All descendant subsegments
 */
function collectSubsegments(segment, found = []) {
	for (const child of segment.subsegments || []) {
		found.push(child);
		collectSubsegments(child, found);
	}
	return found;
}

/**
 * Assert the shape rules shared by every traced case: exactly `expectedCount`
 * subsegments named `name`, each with parent === root, and no operation
 * subsegment below root whose parent is also an operation subsegment.
 *
 * @param {Object} root - Root ("## handler") subsegment
 * @param {string} name - Operation name to count
 * @param {number} expectedCount - Expected number of subsegments with that name
 */
function expectOperationsUnderRoot(root, name, expectedCount) {
	const all = collectSubsegments(root);
	const named = all.filter((sub) => sub.name === name);
	expect(named).toHaveLength(expectedCount);
	for (const sub of named) {
		expect(sub.parent).toBe(root);
	}
	const operations = all.filter((sub) => OPERATION_NAMES.includes(sub.name));
	for (const sub of operations) {
		expect(OPERATION_NAMES).not.toContain(sub.parent?.name);
	}
}

/**
 * Install the gated AWS.dynamo getter spy. get() signals entry and waits for
 * its gate, then returns no Item, so every read is a cache miss.
 *
 * @param {Object} gated - Result of createGates()
 * @returns {{get: Object, put: Object}} The get and put mock functions
 */
function mockDynamo(gated) {
	const get = jest.fn(async () => {
		await gated.enter();
		return {};
	});
	const put = jest.fn().mockResolvedValue({});
	jest.spyOn(tools.AWS, "dynamo", "get").mockReturnValue({
		client: {},
		get,
		put,
		scan: jest.fn(),
		delete: jest.fn(),
		update: jest.fn(),
		sdk: {}
	});
	return { get, put };
}

/**
 * Build the cache policy for a path.
 *
 * @param {string} pathId - Path of the request
 * @returns {Object} Cache policy
 */
function cachePolicyFor(pathId) {
	return {
		hostId: HOST,
		pathId,
		profile: "default",
		overrideOriginHeaderExpiration: false,
		defaultExpirationInSeconds: 300,
		expirationIsOnInterval: false,
		headersToRetain: "",
		hostEncryption: "public"
	};
}

/**
 * Create the origin function for getData(): returns a 200 response whose body
 * names the requested path.
 *
 * @returns {Object} Jest mock function
 */
function createApiCall() {
	return jest.fn(async (connection) => ({
		success: true,
		statusCode: 200,
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ ok: true, path: connection.path })
	}));
}

/**
 * Start one getData() call for a path.
 *
 * @param {Object} apiCall - Origin function mock
 * @param {string} path - Request path
 * @returns {Promise<Object>} Promise of the Cache object
 */
function getDataFor(apiCall, path) {
	return CacheableDataAccess.getData(
		cachePolicyFor(path),
		apiCall,
		{ host: HOST, path, headers: {} },
		null,
		{ path: `example${path}`, id: `jest-call-site${path}` }
	);
}

/**
 * Build a fresh mocked transport response. A fresh object per call, because
 * Endpoint.send() replaces the body of the object it receives.
 *
 * @param {number} index - Call index, written into the JSON body
 * @returns {Object} Response format object with a JSON text body
 */
function mockedResponse(index) {
	return ApiRequest.responseFormat(
		true,
		200,
		"SUCCESS",
		{ "content-type": "application/json" },
		JSON.stringify({ ok: true, index })
	);
}

/**
 * Install the gated ApiRequest.prototype.send spy.
 *
 * @param {Object} gated - Result of createGates()
 * @returns {Object} The spy
 */
function mockSend(gated) {
	let next = 0;
	return jest.spyOn(ApiRequest.prototype, "send").mockImplementation(async () => {
		const index = next++;
		await gated.enter();
		return mockedResponse(index);
	});
}

/**
 * Install an ungated ApiRequest.prototype.send spy that returns 200 responses.
 *
 * @returns {Object} The spy
 */
function mockSendUngated() {
	let next = 0;
	return jest.spyOn(ApiRequest.prototype, "send").mockImplementation(async () => mockedResponse(next++));
}

/**
 * Read the observable result of a getData() call.
 *
 * @param {Object} cache - Cache object returned by getData()
 * @returns {{statusCode: string, body: *}} Status code and parsed body
 */
function summarizeCache(cache) {
	return { statusCode: cache.getStatusCode(), body: cache.getBody(true) };
}

describe("Tracer concurrency at the cache and endpoint call sites", () => {
	beforeEach(() => {
		envSnapshot = saveEnv(ENV_VARS);
		process.env.AWS_EXECUTION_ENV = "AWS_Lambda_nodejs20.x";
		process.env.POWERTOOLS_TRACER_CAPTURE_HTTPS_REQUESTS = "false";
		delete process.env.AWS_SAM_LOCAL;
		delete process.env.POWERTOOLS_TRACE_ENABLED;
		delete process.env.AWS_LAMBDA_MAX_CONCURRENCY;
		for (const method of CONSOLE_METHODS) {
			jest.spyOn(console, method).mockImplementation(() => {});
		}
		sendSegmentSpy = jest.spyOn(SegmentEmitter, "send").mockImplementation(() => {});
		originalTracerInstance = powertoolsState.tracer.instance;
	});

	afterEach(() => {
		try {
			// No segment may reach the daemon emitter
			expect(sendSegmentSpy).not.toHaveBeenCalled();
		} finally {
			powertoolsState.tracer.instance = originalTracerInstance;
			jest.restoreAllMocks();
			restoreEnv(envSnapshot);
		}
	});

	describe("cache reads", () => {
		describe.each(KIND_AND_ORDER)("%s provider, %s", (kind, _orderLabel, completionOrder) => {
			it("should give both cache-read subsegments the root as parent and leave the root current", async () => {
				const provider = createProvider(kind);
				powertoolsState.tracer.instance = provider;
				const readCurrent = currentSegmentReader(kind, provider, AWSXRay);
				const gated = createGates(2);
				const { get } = mockDynamo(gated);
				const apiCall = createApiCall();

				await withRoot(AWSXRay, async (root) => {
					const caches = await runGated(
						gated,
						PATHS.map((path) => () => getDataFor(apiCall, path)),
						completionOrder
					);

					expect(get).toHaveBeenCalledTimes(2);
					expectOperationsUnderRoot(root, "cache-read", 2);
					expect(readCurrent()).toBe(root);
					expect(apiCall).toHaveBeenCalledTimes(2);
					caches.forEach((cache, index) => {
						expect(cache.getBody(true)).toEqual({ ok: true, path: PATHS[index] });
					});
				});
			});
		});
	});

	describe("endpoint requests", () => {
		describe.each(KIND_AND_ORDER)("%s provider, %s", (kind, _orderLabel, completionOrder) => {
			it("should give both endpoint-request subsegments the root as parent and leave the root current", async () => {
				const provider = createProvider(kind);
				powertoolsState.tracer.instance = provider;
				const readCurrent = currentSegmentReader(kind, provider, AWSXRay);
				const gated = createGates(2);
				const sendSpy = mockSend(gated);

				await withRoot(AWSXRay, async (root) => {
					const responses = await runGated(
						gated,
						PATHS.map((path) => () => endpoint.send({ host: HOST, path })),
						completionOrder
					);

					expect(sendSpy).toHaveBeenCalledTimes(2);
					expectOperationsUnderRoot(root, "endpoint-request", 2);
					expect(readCurrent()).toBe(root);
					responses.forEach((response, index) => {
						expect(response).toEqual({
							success: true,
							statusCode: 200,
							message: "SUCCESS",
							headers: { "content-type": "application/json" },
							body: { ok: true, index }
						});
					});
				});
			});
		});
	});

	describe.each([
		["not opted in", () => null],
		["the NoOp provider", () => new NoOpTracingProvider()]
	])("%s", (_label, createInstance) => {
		it("should create no operation subsegment for two cache reads and call get once per read", async () => {
			powertoolsState.tracer.instance = createInstance();
			const gated = createGates(2);
			const { get } = mockDynamo(gated);
			const apiCall = createApiCall();

			await withRoot(AWSXRay, async (root) => {
				await runGated(gated, PATHS.map((path) => () => getDataFor(apiCall, path)), [1, 0]);

				expect(get).toHaveBeenCalledTimes(2);
				expect(collectSubsegments(root).filter((sub) => OPERATION_NAMES.includes(sub.name))).toHaveLength(0);
				expect(AWSXRay.getSegment()).toBe(root);
				expect(apiCall).toHaveBeenCalledTimes(2);
			});
		});

		it("should create no operation subsegment for two endpoint requests and call send once per request", async () => {
			powertoolsState.tracer.instance = createInstance();
			const gated = createGates(2);
			const sendSpy = mockSend(gated);

			await withRoot(AWSXRay, async (root) => {
				const responses = await runGated(
					gated,
					PATHS.map((path) => () => endpoint.send({ host: HOST, path })),
					[1, 0]
				);

				expect(sendSpy).toHaveBeenCalledTimes(2);
				expect(collectSubsegments(root).filter((sub) => OPERATION_NAMES.includes(sub.name))).toHaveLength(0);
				expect(AWSXRay.getSegment()).toBe(root);
				responses.forEach((response, index) => {
					expect(response.statusCode).toBe(200);
					expect(response.body).toEqual({ ok: true, index });
				});
			});
		});
	});

	describe("provider lookup throws", () => {
		it("should run the cache read body once and return the same result as with no provider", async () => {
			// Baseline with no provider
			powertoolsState.tracer.instance = null;
			const baselineGates = createGates(1);
			baselineGates.gates[0].resolve();
			mockDynamo(baselineGates);
			const baselineApiCall = createApiCall();
			const baseline = summarizeCache(await getDataFor(baselineApiCall, PATHS[0]));

			// Same call with a lookup that throws
			const lookupSpy = jest.spyOn(PowertoolsInit, "getActiveTracingProvider").mockImplementation(() => {
				throw new Error("example lookup failure");
			});
			const gated = createGates(1);
			gated.gates[0].resolve();
			const { get } = mockDynamo(gated);
			const apiCall = createApiCall();

			const result = summarizeCache(await getDataFor(apiCall, PATHS[0]));

			expect(lookupSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
			expect(get).toHaveBeenCalledTimes(1);
			expect(apiCall).toHaveBeenCalledTimes(1);
			expect(baselineApiCall).toHaveBeenCalledTimes(1);
			expect(result).toEqual(baseline);
			expect(result.body).toEqual({ ok: true, path: PATHS[0] });
		});

		it("should run the endpoint send body once and return the same result as with no provider", async () => {
			// Baseline with no provider
			powertoolsState.tracer.instance = null;
			const baselineSend = mockSendUngated();
			const baseline = await endpoint.send({ host: HOST, path: PATHS[0] });
			expect(baselineSend).toHaveBeenCalledTimes(1);
			baselineSend.mockRestore();

			// Same call with a lookup that throws
			const lookupSpy = jest.spyOn(PowertoolsInit, "getActiveTracingProvider").mockImplementation(() => {
				throw new Error("example lookup failure");
			});
			const sendSpy = mockSendUngated();

			const result = await endpoint.send({ host: HOST, path: PATHS[0] });

			expect(lookupSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
			expect(sendSpy).toHaveBeenCalledTimes(1);
			expect(result).toEqual(baseline);
			expect(result.statusCode).toBe(200);
			expect(result.body).toEqual({ ok: true, index: 0 });
		});
	});
});
