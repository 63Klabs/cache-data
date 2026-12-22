/**
 * Concurrency tests for captureOperation() with the real tracing libraries.
 *
 * Test: Overlapping operations on RawXRayProvider and PowertoolsTracerProvider,
 * run under a root segment with the installed aws-xray-sdk-core and
 * @aws-lambda-powertools/tracer. No Mock Tracer is used.
 *
 * Purpose: Verify that each overlapping operation gets a subsegment whose parent
 * is the segment that was current when it started, that work started inside an
 * operation nests under that operation's subsegment, that the current segment
 * is the root afterwards, and that the Retained methods never write the current
 * segment. Also prove that the overlap harness detects the v1.4.1 defect.
 *
 * Setup:
 * - AWS_EXECUTION_ENV=AWS_Lambda_nodejs20.x so the Powertools Tracer traces
 * - POWERTOOLS_TRACER_CAPTURE_HTTPS_REQUESTS=false so no HTTP module is patched
 * - AWS_SAM_LOCAL, POWERTOOLS_TRACE_ENABLED and AWS_LAMBDA_MAX_CONCURRENCY are deleted
 * - Each provider is constructed inside its test, after the variables are set
 * - SegmentEmitter.send is replaced with a no-op spy that must have no calls
 * - Root segments are never closed, so the SDK never flushes them
 * - Overlap is controlled by promises (overlap-harness.mjs), not by timers
 *
 * Teardown:
 * - process.env is restored with restoreEnv(), mocks are restored in afterEach
 *
 * Known Issues:
 * - Written before the provider change (spec task 4.2). The cases that call
 *   captureOperation() and the Powertools Retained-method case fail until task 5
 *   is done. The premises, the defect reproduction fixture, and the Raw
 *   Retained-method case pass.
 *
 * Related Tests:
 * - test/powertools/unit/capture-operation-unit-tests.jest.mjs
 * - test/powertools/property/capture-operation-property-tests.jest.mjs
 *
 * Spec: 1-4-2-powertools-tracer-concurrent-cache-and-endpoint
 * Validates: Requirements 2.6, 7.1 to 7.4, 8.2, 8.3, 8.6, 9.1 to 9.4, 9.8
 *
 * @private
 * @module test/powertools/unit/capture-operation-concurrency-tests
 */
import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import {
	POWERTOOLS_ENV_VARS,
	saveEnv,
	restoreEnv
} from "../helpers/env-helper.mjs";
import { withRoot, currentSegmentReader, runOverlap } from "../helpers/overlap-harness.mjs";

const TracingProviderModule = await import("../../../src/lib/utils/TracingProvider.js");
const { RawXRayProvider, PowertoolsTracerProvider } = TracingProviderModule;
const AWSXRayModule = await import("aws-xray-sdk-core");
const AWSXRay = AWSXRayModule.default || AWSXRayModule;
const SegmentEmitterModule = await import("aws-xray-sdk-core/dist/lib/segment_emitter.js");
const SegmentEmitter = SegmentEmitterModule.default || SegmentEmitterModule;

const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"];
const SERVICE_NAME = "capture-operation-concurrency";
const ENV_VARS = [
	...POWERTOOLS_ENV_VARS,
	"AWS_EXECUTION_ENV",
	"AWS_SAM_LOCAL",
	"POWERTOOLS_TRACE_ENABLED",
	"POWERTOOLS_TRACER_CAPTURE_HTTPS_REQUESTS",
	"AWS_XRAY_CONTEXT_MISSING"
];

let envSnapshot;
let consoleSpies;
let sendSpy;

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
 * Create the function that starts one operation through captureOperation().
 *
 * @param {Object} provider - Provider that has captureOperation()
 * @returns {function(string, function((Object|null)): Promise<number>): Promise<*>} Start function for runOverlap()
 */
function captureOperationStarter(provider) {
	return (name, callback) => provider.captureOperation(name, callback);
}

/**
 * Create a test-local copy of the v1.4.1 Powertools open and close behavior.
 *
 * FIXTURE ONLY. This is NOT the code under test. It copies
 * PowertoolsTracerProvider.openSubsegment() and closeSubsegment() as they were
 * in v1.4.1, including the setSegment() calls, and wraps them the way the v1.4.1
 * call sites did (open, run the body, close). It exists to show that the
 * overlap harness detects the defect.
 *
 * @param {Object} tracer - Powertools Tracer instance (provider.instance)
 * @returns {function(string, function((Object|null)): Promise<number>): Promise<*>} Start function for runOverlap()
 */
function legacyOpenClose(tracer) {
	const open = (name) => {
		const segment = tracer.getSegment();
		const subsegment = segment.addNewSubsegment(name);
		tracer.setSegment(subsegment);
		return subsegment;
	};
	const close = (subsegment) => {
		subsegment.close();
		tracer.setSegment(subsegment.parent);
	};
	return async (name, callback) => {
		const subsegment = open(name);
		try {
			return await callback(subsegment);
		} finally {
			close(subsegment);
		}
	};
}

describe("captureOperation concurrency with the real tracing libraries", () => {
	beforeEach(() => {
		envSnapshot = saveEnv(ENV_VARS);
		process.env.AWS_EXECUTION_ENV = "AWS_Lambda_nodejs20.x";
		process.env.POWERTOOLS_TRACER_CAPTURE_HTTPS_REQUESTS = "false";
		delete process.env.AWS_SAM_LOCAL;
		delete process.env.POWERTOOLS_TRACE_ENABLED;
		delete process.env.AWS_LAMBDA_MAX_CONCURRENCY;
		consoleSpies = {};
		for (const method of CONSOLE_METHODS) {
			consoleSpies[method] = jest.spyOn(console, method).mockImplementation(() => {});
		}
		sendSpy = jest.spyOn(SegmentEmitter, "send").mockImplementation(() => {});
	});

	afterEach(() => {
		try {
			// No segment may reach the daemon emitter
			expect(sendSpy).not.toHaveBeenCalled();
		} finally {
			jest.restoreAllMocks();
			restoreEnv(envSnapshot);
		}
	});

	describe("premises", () => {
		it("should have Powertools tracing enabled", () => {
			const provider = createProvider("powertools");

			expect(provider.instance).not.toBeNull();
			expect(provider.instance.isTracingEnabled()).toBe(true);
		});

		it("should share one X-Ray namespace between the Powertools Tracer and the SDK", () => {
			const provider = createProvider("powertools");

			expect(provider.instance.provider.getNamespace()).toBe(AWSXRay.getNamespace());
		});
	});

	describe("harness check: v1.4.1 open and close fixture (not the code under test)", () => {
		it("should show B nested under A and A left current when A finishes first", async () => {
			await withRoot(AWSXRay, async (root) => {
				const provider = createProvider("powertools");
				const readCurrent = currentSegmentReader("powertools", provider, AWSXRay);

				const { observations, results, current } = await runOverlap({
					start: legacyOpenClose(provider.instance),
					names: ["cache-read", "cache-read"],
					completionOrder: [0, 1],
					readCurrent
				});

				const [a, b] = observations;
				expect(results).toEqual([0, 1]);
				expect(a.subsegment.parent).toBe(root);
				// The defect: B's parent is A instead of root
				expect(b.subsegment.parent).toBe(a.subsegment);
				// The defect: a closed subsegment is left as the current segment
				expect(current).toBe(a.subsegment);
				expect(current).not.toBe(root);
				expect(a.subsegment.isClosed()).toBe(true);
			});
		});
	});

	describe.each([
		["powertools", [0, 1]],
		["powertools", [1, 0]],
		["raw", [0, 1]],
		["raw", [1, 0]]
	])("two overlapping operations on the %s provider, completion order %j", (kind, completionOrder) => {
		it("should give each operation root as parent and restore root as current", async () => {
			await withRoot(AWSXRay, async (root) => {
				const provider = createProvider(kind);
				const readCurrent = currentSegmentReader(kind, provider, AWSXRay);
				const names = ["cache-read", "endpoint-request"];

				expect(typeof provider.captureOperation).toBe("function");
				const { observations, results, current } = await runOverlap({
					start: captureOperationStarter(provider),
					names,
					completionOrder,
					readCurrent
				});

				expect(results).toEqual([0, 1]);
				expect(observations).toHaveLength(2);
				for (const observation of observations) {
					expect(observation.subsegment).not.toBeNull();
					expect(observation.subsegment.name).toBe(names[observation.index]);
					// Each operation hangs directly under root
					expect(observation.subsegment.parent).toBe(root);
					// Work started inside the operation nests under its own subsegment
					expect(observation.before.parent).toBe(observation.subsegment);
					expect(observation.after.parent).toBe(observation.subsegment);
					expect(observation.subsegment.isClosed()).toBe(true);
				}
				expect(current).toBe(root);
			});
		});
	});

	describe.each([
		["powertools"],
		["raw"]
	])("nested start on the %s provider", (kind) => {
		it("should parent the inner operation to the outer operation and restore the outer as current", async () => {
			await withRoot(AWSXRay, async (root) => {
				const provider = createProvider(kind);
				const readCurrent = currentSegmentReader(kind, provider, AWSXRay);
				let outerSubsegment = null;
				let innerSubsegment = null;
				let innerResult = null;
				let currentInsideOuterAfterInner = null;

				expect(typeof provider.captureOperation).toBe("function");
				const outerResult = await provider.captureOperation("cache-read", async (outer) => {
					outerSubsegment = outer;
					innerResult = await provider.captureOperation("endpoint-request", async (inner) => {
						innerSubsegment = inner;
						return "inner-done";
					});
					currentInsideOuterAfterInner = readCurrent();
					return "outer-done";
				});

				expect(outerResult).toBe("outer-done");
				expect(innerResult).toBe("inner-done");
				expect(outerSubsegment).not.toBeNull();
				expect(innerSubsegment).not.toBeNull();
				expect(outerSubsegment.parent).toBe(root);
				expect(innerSubsegment.parent).toBe(outerSubsegment);
				// After the inner operation settles, the outer subsegment is current again
				expect(currentInsideOuterAfterInner).toBe(outerSubsegment);
				expect(innerSubsegment.isClosed()).toBe(true);
				expect(outerSubsegment.isClosed()).toBe(true);
				expect(readCurrent()).toBe(root);
			});
		});
	});

	describe.each([
		["powertools"],
		["raw"]
	])("no current segment on the %s provider", (kind) => {
		it("should call the callback once with null, return its value, and write no failure warning", async () => {
			const provider = createProvider(kind);
			const fn = jest.fn(async () => "no-segment-value");

			// Outside withRoot() there is no current segment
			expect(typeof provider.captureOperation).toBe("function");
			const result = await provider.captureOperation("cache-read", fn);

			expect(result).toBe("no-segment-value");
			expect(fn).toHaveBeenCalledTimes(1);
			expect(fn.mock.calls[0]).toHaveLength(1);
			expect(fn.mock.calls[0][0]).toBeNull();
			const warnLines = consoleSpies.warn.mock.calls.map((args) => args.map((arg) => String(arg)).join(" "));
			for (const line of warnLines) {
				expect(line).not.toContain("captureOperation failed");
			}
		});
	});

	describe("Retained methods leave the current segment unchanged", () => {
		it("should open and close a Powertools subsegment without writing the current segment", async () => {
			await withRoot(AWSXRay, async (root) => {
				const provider = createProvider("powertools");
				const readCurrent = currentSegmentReader("powertools", provider, AWSXRay);
				const setOnInstance = jest.spyOn(provider.instance, "setSegment");
				const setOnProvider = jest.spyOn(provider.instance.provider, "setSegment");

				const subsegment = provider.openSubsegment("retained");

				expect(subsegment).not.toBeNull();
				expect(subsegment.parent).toBe(root);
				expect(readCurrent()).toBe(root);

				provider.closeSubsegment(subsegment);

				expect(readCurrent()).toBe(root);
				expect(subsegment.isClosed()).toBe(true);
				expect(setOnInstance).not.toHaveBeenCalled();
				expect(setOnProvider).not.toHaveBeenCalled();
			});
		});

		it("should open and close a Raw subsegment without writing the current segment", async () => {
			await withRoot(AWSXRay, async (root) => {
				const provider = createProvider("raw");
				const readCurrent = currentSegmentReader("raw", provider, AWSXRay);
				const setOnSdk = jest.spyOn(AWSXRay, "setSegment");

				const subsegment = provider.openSubsegment("retained");

				expect(subsegment).not.toBeNull();
				expect(subsegment.parent).toBe(root);
				expect(readCurrent()).toBe(root);

				provider.closeSubsegment(subsegment);

				expect(readCurrent()).toBe(root);
				expect(subsegment.isClosed()).toBe(true);
				expect(setOnSdk).not.toHaveBeenCalled();
			});
		});
	});
});
