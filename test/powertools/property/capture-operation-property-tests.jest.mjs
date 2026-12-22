/**
 * Property-based tests for captureOperation().
 *
 * Test: Properties 1 to 4 of the spec's design.md "Correctness properties".
 * Properties 1 to 3 run overlapping operations on the Raw X-Ray provider and the
 * Powertools Tracer provider with the real aws-xray-sdk-core and
 * @aws-lambda-powertools/tracer. Property 4 runs every provider through mocked
 * capture functions and every applicable fault and callback outcome.
 *
 * Purpose: Verify that, for any number of overlapping operations and any
 * completion order, each operation subsegment is a direct child of the root
 * segment (Property 1), the root segment is current afterwards and every
 * operation subsegment is closed (Property 2), work started inside an operation
 * nests under that operation's subsegment (Property 3), and that the callback
 * runs exactly once with its value or error returned unchanged (Property 4).
 *
 * Setup:
 * - AWS_EXECUTION_ENV=AWS_Lambda_nodejs20.x so the Powertools Tracer traces
 * - POWERTOOLS_TRACER_CAPTURE_HTTPS_REQUESTS=false so no HTTP module is patched
 * - AWS_SAM_LOCAL, POWERTOOLS_TRACE_ENABLED and AWS_LAMBDA_MAX_CONCURRENCY are deleted
 * - Properties 1 to 3 construct the provider for each run, inside withRoot()
 * - SegmentEmitter.send is replaced with a no-op spy that must have no calls
 * - Root segments are never closed, so the SDK never flushes them
 * - Overlap is controlled by promises (overlap-harness.mjs), not by timers
 * - All console methods are spied on with no-op implementations
 * - Default numRuns, no seed option, no generator filter, no Math.random()
 *
 * Teardown:
 * - process.env is restored with restoreEnv(), mocks are restored in afterEach
 * - Per-run spies and jest.doMock() registrations of Property 4 are removed in
 *   a finally block of each run
 *
 * Known Issues:
 * - Written before the provider change (spec task 4.3). Properties 1 to 4 fail
 *   until task 4.4 is done and the providers have captureOperation().
 *
 * Related Tests:
 * - test/powertools/unit/capture-operation-unit-tests.jest.mjs
 * - test/powertools/unit/capture-operation-concurrency-tests.jest.mjs
 *
 * Spec: 1-4-2-powertools-tracer-concurrent-cache-and-endpoint
 *
 * @private
 * @module test/powertools/property/capture-operation-property-tests
 */
import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import fc from "fast-check";
import {
	POWERTOOLS_ENV_VARS,
	saveEnv,
	restoreEnv
} from "../helpers/env-helper.mjs";
import { withRoot, currentSegmentReader, runOverlap } from "../helpers/overlap-harness.mjs";

const TracingProviderModule = await import("../../../src/lib/utils/TracingProvider.js");
const { NoOpTracingProvider, RawXRayProvider, PowertoolsTracerProvider } = TracingProviderModule;
const AWSXRayModule = await import("aws-xray-sdk-core");
const AWSXRay = AWSXRayModule.default || AWSXRayModule;
const SegmentEmitterModule = await import("aws-xray-sdk-core/dist/lib/segment_emitter.js");
const SegmentEmitter = SegmentEmitterModule.default || SegmentEmitterModule;
const XRayUnavailableWarningModule = await import("../../../src/lib/utils/XRayUnavailableWarning.js");

const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"];
const SERVICE_NAME = "capture-operation-property";
const SDK_PACKAGE = "aws-xray-sdk-core";
const TRACER_PACKAGE = "@aws-lambda-powertools/tracer";
const PROPERTY_TIMEOUT_MS = 60000;
const LIBRARY_ERROR_MESSAGE = "capture-function-failed";
const CLOSE_ERROR_MESSAGE = "close-failed";
const ENV_VARS = [
	...POWERTOOLS_ENV_VARS,
	"AWS_EXECUTION_ENV",
	"AWS_SAM_LOCAL",
	"POWERTOOLS_TRACE_ENABLED",
	"POWERTOOLS_TRACER_CAPTURE_HTTPS_REQUESTS",
	"AWS_XRAY_CONTEXT_MISSING"
];

// Faults of Property 4, in the order of design.md "Correctness properties"
const ALL_FAULTS = [
	"none",
	"throwBeforeStart",
	"throwAfterStart",
	"noParent",
	"tracingOff",
	"notLoaded",
	"closeThrows",
	"callbackTwice"
];
// Applicable faults per provider (design.md "Outcomes of captureOperation()").
// The Raw provider has no tracing-enabled switch, so tracingOff does not apply.
const APPLICABLE_FAULTS = {
	noop: ["none"],
	raw: ["none", "throwBeforeStart", "throwAfterStart", "noParent", "notLoaded", "closeThrows", "callbackTwice"],
	powertools: ALL_FAULTS
};
// Faults after which the capture function is called
const FAULTS_THAT_CALL_CAPTURE = new Set(["none", "throwBeforeStart", "throwAfterStart", "noParent", "closeThrows", "callbackTwice"]);
// Faults in which the capture function supplies a subsegment
const FAULTS_WITH_SUBSEGMENT = new Set(["none", "throwAfterStart", "closeThrows", "callbackTwice"]);
// Faults that write one captureOperation warning line
const FAULTS_WITH_WARNING = new Set(["throwBeforeStart", "throwAfterStart", "closeThrows"]);
const PROVIDER_LABELS = {
	raw: "RawXRayProvider",
	powertools: "PowertoolsTracerProvider"
};

// Generators (design.md "Generators")
const providerKind = fc.constantFrom("powertools", "raw");
const operationName = fc.constantFrom("cache-read", "cache-write", "endpoint-request");
// 2 to 6 overlapping operations and a completion order that is a permutation of their indexes
const overlapPlan = fc.array(operationName, { minLength: 2, maxLength: 6 }).chain((names) =>
	fc.record({
		names: fc.constant(names),
		completionOrder: fc.shuffledSubarray([...names.keys()], { minLength: names.length, maxLength: names.length })
	})
);
const faultCase = fc.record({
	kind: fc.constantFrom("noop", "raw", "powertools"),
	faultPick: fc.constantFrom(...ALL_FAULTS),
	outcome: fc.constantFrom("resolve", "reject", "throwSync")
});

let envSnapshot;
let consoleSpies;
let sendSpy;

/**
 * Create a provider of the given kind. Call it inside the run, after the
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
 * Map a generated fault to the provider's applicable list. A fault that the
 * provider has is kept. Any other fault maps to an entry of the list by its
 * position, so no generated value is discarded.
 *
 * @param {("noop"|"raw"|"powertools")} kind - Provider kind
 * @param {string} faultPick - Generated fault
 * @returns {string} A fault that applies to the provider
 */
function mapFault(kind, faultPick) {
	const applicable = APPLICABLE_FAULTS[kind];
	if (applicable.includes(faultPick)) {
		return faultPick;
	}
	return applicable[ALL_FAULTS.indexOf(faultPick) % applicable.length];
}

/**
 * Make require("<name>") throw MODULE_NOT_FOUND for already-loaded CJS modules.
 *
 * @param {string} packageName - Package to block
 */
function blockPackage(packageName) {
	jest.doMock(packageName, () => {
		const error = new Error(`Cannot find module '${packageName}'`);
		error.code = "MODULE_NOT_FOUND";
		throw error;
	});
}

/**
 * Await a promise and report how it settled.
 *
 * @param {Promise<*>} promise - Promise to await
 * @returns {Promise<{rejected: boolean, value: *, error: *}>} Outcome
 */
async function settle(promise) {
	try {
		return { rejected: false, value: await promise, error: undefined };
	} catch (error) {
		return { rejected: true, value: undefined, error };
	}
}

/**
 * @param {string} label - Provider label
 * @returns {Array<string>} The console.warn lines written by captureOperation() of the provider
 */
function captureOperationWarnings(label) {
	const prefix = `[WARN] ${label}.captureOperation failed:`;
	return consoleSpies.warn.mock.calls
		.map((args) => args.map((arg) => String(arg)).join(" "))
		.filter((line) => line.startsWith(prefix));
}

/**
 * Run one case of Property 4 and assert its invariants.
 *
 * @param {{kind: string, faultPick: string, outcome: string}} generated - Generated provider, fault and callback outcome
 * @returns {Promise<void>} Resolves when every assertion passed
 */
async function runFaultCase({ kind, faultPick, outcome }) {
	const fault = mapFault(kind, faultPick);
	const spies = [];
	const subsegments = [];
	const createSubsegment = (closeError) => {
		const subsegment = {
			name: "cache-read",
			close: jest.fn(() => {
				if (closeError) {
					throw closeError;
				}
			}),
			addError: jest.fn(),
			addAnnotation: jest.fn(),
			addMetadata: jest.fn()
		};
		subsegments.push(subsegment);
		return subsegment;
	};
	// What the mocked capture function does for each fault
	const captureImplementations = {
		throwBeforeStart: () => {
			throw new Error(LIBRARY_ERROR_MESSAGE);
		},
		throwAfterStart: (_name, fcn) => {
			fcn(createSubsegment());
			throw new Error(LIBRARY_ERROR_MESSAGE);
		},
		noParent: (_name, fcn) => fcn(),
		closeThrows: (_name, fcn) => fcn(createSubsegment(new Error(CLOSE_ERROR_MESSAGE))),
		callbackTwice: (_name, fcn) => {
			const first = fcn(createSubsegment());
			fcn(createSubsegment());
			return first;
		}
	};
	const captureImplementation = captureImplementations[fault] || ((_name, fcn) => fcn(createSubsegment()));

	try {
		let provider;
		let captureSpy = null;
		if (kind === "noop") {
			provider = new NoOpTracingProvider();
		} else if (kind === "raw") {
			captureSpy = jest.spyOn(AWSXRay, "captureAsyncFunc").mockImplementation(captureImplementation);
			spies.push(captureSpy);
			if (fault === "notLoaded") {
				XRayUnavailableWarningModule.TestHarness.getInternals().resetForTesting();
				blockPackage(SDK_PACKAGE);
				provider = new RawXRayProvider();
				jest.dontMock(SDK_PACKAGE);
				expect(provider.isAvailable).toBe(false);
			} else {
				provider = new RawXRayProvider();
				expect(provider.isAvailable).toBe(true);
			}
		} else if (fault === "notLoaded") {
			blockPackage(TRACER_PACKAGE);
			provider = new PowertoolsTracerProvider(SERVICE_NAME);
			jest.dontMock(TRACER_PACKAGE);
			expect(provider.instance).toBeNull();
		} else {
			provider = new PowertoolsTracerProvider(SERVICE_NAME);
			expect(provider.instance).not.toBeNull();
			expect(provider.instance.isTracingEnabled()).toBe(true);
			captureSpy = jest.spyOn(provider.instance.provider, "captureAsyncFunc").mockImplementation(captureImplementation);
			spies.push(captureSpy);
			if (fault === "tracingOff") {
				spies.push(jest.spyOn(provider.instance, "isTracingEnabled").mockReturnValue(false));
			}
		}

		// Output of the constructors is not part of the case
		consoleSpies.warn.mockClear();

		const result = { payload: "result-value" };
		const error = new Error("callback-error");
		const callbacks = {
			resolve: async () => result,
			reject: async () => {
				throw error;
			},
			throwSync: () => {
				throw error;
			}
		};
		const fn = jest.fn(callbacks[outcome]);

		const settled = await settle(provider.captureOperation("cache-read", fn));

		// fn is called exactly once, with the subsegment the capture function supplied, or null
		const expectsSubsegment = kind !== "noop" && FAULTS_WITH_SUBSEGMENT.has(fault);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn.mock.calls[0]).toHaveLength(1);
		if (expectsSubsegment) {
			expect(subsegments.length).toBeGreaterThanOrEqual(1);
			expect(fn.mock.calls[0][0]).toBe(subsegments[0]);
		} else {
			expect(fn.mock.calls[0][0]).toBeNull();
		}

		// The method returns fn's value or rejects with fn's error, unchanged
		if (outcome === "resolve") {
			expect(settled.rejected).toBe(false);
			expect(settled.value).toBe(result);
		} else {
			expect(settled.rejected).toBe(true);
			expect(settled.error).toBe(error);
		}

		// close() is called once when a subsegment was supplied, and never otherwise
		const closeCalls = subsegments.reduce((total, subsegment) => total + subsegment.close.mock.calls.length, 0);
		expect(closeCalls).toBe(expectsSubsegment ? 1 : 0);
		if (expectsSubsegment) {
			expect(subsegments[0].close).toHaveBeenCalledTimes(1);
		}

		// The capture function is called only when tracing is on and the library is loaded
		if (captureSpy !== null) {
			expect(captureSpy).toHaveBeenCalledTimes(FAULTS_THAT_CALL_CAPTURE.has(fault) ? 1 : 0);
		}

		// One warning line for a library fault or a close fault, none otherwise
		if (kind === "noop") {
			expect(consoleSpies.warn).not.toHaveBeenCalled();
		} else {
			const label = PROVIDER_LABELS[kind];
			const lines = captureOperationWarnings(label);
			if (FAULTS_WITH_WARNING.has(fault)) {
				const message = fault === "closeThrows" ? CLOSE_ERROR_MESSAGE : LIBRARY_ERROR_MESSAGE;
				expect(lines).toEqual([`[WARN] ${label}.captureOperation failed: ${message}`]);
			} else {
				expect(lines).toEqual([]);
			}
		}
	} finally {
		for (const spy of spies) {
			spy.mockRestore();
		}
		jest.dontMock(SDK_PACKAGE);
		jest.dontMock(TRACER_PACKAGE);
		XRayUnavailableWarningModule.TestHarness.getInternals().resetForTesting();
	}
}

describe("captureOperation properties", () => {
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

	/**
	 * Run one overlap plan under a fresh root segment with a freshly constructed provider.
	 *
	 * @param {string} kind - "powertools" or "raw"
	 * @param {{names: Array<string>, completionOrder: Array<number>}} plan - Generated overlap plan
	 * @returns {Promise<{root: Object, observations: Array<Object>, results: Array<*>, current: Object}>} Root and the harness result
	 */
	const runPlan = (kind, plan) => withRoot(AWSXRay, async (root) => {
		const provider = createProvider(kind);
		const readCurrent = currentSegmentReader(kind, provider, AWSXRay);
		const overlap = await runOverlap({
			start: (name, callback) => provider.captureOperation(name, callback),
			names: plan.names,
			completionOrder: plan.completionOrder,
			readCurrent
		});
		return { root, ...overlap };
	});

	/**
	 * Property 1: Parent
	 *
	 * **Validates: Requirements 7.1, 7.4, 9.5**
	 */
	it("Property 1: each operation subsegment is a direct child of the root segment", async () => {
		await fc.assert(
			fc.asyncProperty(providerKind, overlapPlan, async (kind, plan) => {
				const { root, observations } = await runPlan(kind, plan);

				expect(observations).toHaveLength(plan.names.length);
				expect(root.subsegments).toHaveLength(plan.names.length);
				observations.forEach((observation, index) => {
					expect(observation.subsegment).not.toBeNull();
					expect(observation.subsegment.parent).toBe(root);
					expect(observation.subsegment.name).toBe(plan.names[index]);
					expect(root.subsegments[index]).toBe(observation.subsegment);
				});
			})
		);
	}, PROPERTY_TIMEOUT_MS);

	/**
	 * Property 2: Current segment restored
	 *
	 * **Validates: Requirements 2.4, 2.6, 7.3, 7.4, 9.5**
	 */
	it("Property 2: the root segment is current afterwards and every operation subsegment is closed", async () => {
		await fc.assert(
			fc.asyncProperty(providerKind, overlapPlan, async (kind, plan) => {
				const { root, observations, current } = await runPlan(kind, plan);

				expect(current).toBe(root);
				expect(observations).toHaveLength(plan.names.length);
				for (const observation of observations) {
					expect(observation.subsegment).not.toBeNull();
					expect(observation.subsegment.isClosed()).toBe(true);
				}
			})
		);
	}, PROPERTY_TIMEOUT_MS);

	/**
	 * Property 3: Work inside an operation nests under it
	 *
	 * **Validates: Requirements 7.2, 7.4, 9.5**
	 */
	it("Property 3: subsegments created inside an operation are children of that operation's subsegment", async () => {
		await fc.assert(
			fc.asyncProperty(providerKind, overlapPlan, async (kind, plan) => {
				const { observations } = await runPlan(kind, plan);

				expect(observations).toHaveLength(plan.names.length);
				for (const observation of observations) {
					expect(observation.subsegment).not.toBeNull();
					expect(observation.before.parent).toBe(observation.subsegment);
					expect(observation.after.parent).toBe(observation.subsegment);
				}
			})
		);
	}, PROPERTY_TIMEOUT_MS);

	/**
	 * Property 4: Exactly once
	 *
	 * **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.7, 2.5**
	 */
	it("Property 4: the callback runs exactly once and its value or error is returned unchanged", async () => {
		await fc.assert(
			fc.asyncProperty(faultCase, async (generated) => {
				await runFaultCase(generated);
			})
		);
	}, PROPERTY_TIMEOUT_MS);
});
