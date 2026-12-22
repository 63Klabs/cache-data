/**
 * Unit tests for captureOperation() and runTracedOperation().
 *
 * Test: captureOperation() on NoOpTracingProvider, RawXRayProvider and
 * PowertoolsTracerProvider, and the module function runTracedOperation().
 *
 * Purpose: Verify that each provider runs an operation callback exactly once,
 * passes it the subsegment or null, closes the subsegment after the callback
 * settles, returns the callback's value or error unchanged, writes only the
 * documented warning lines, and never writes the current segment.
 *
 * Setup:
 * - Raw cases spy on AWSXRay.captureAsyncFunc of the imported SDK
 * - Powertools cases spy on provider.instance.provider.captureAsyncFunc and
 *   provider.instance.isTracingEnabled
 * - Each case asserts that its spy was called (or, for "not loaded" cases, that
 *   it was not), so a module-registry change cannot make a case pass vacuously
 * - SegmentEmitter.send is replaced with a no-op spy that must have no calls
 * - All console methods are spied on with no-op implementations
 *
 * Teardown:
 * - process.env is restored with restoreEnv(), mocks are restored in afterEach
 * - The XRayUnavailableWarning once-per-process state is reset
 *
 * Known Issues:
 * - Written before the provider change (spec task 4.1). The captureOperation(),
 *   runTracedOperation() and TestHarness cases fail until task 5 is done.
 *
 * Related Tests:
 * - test/powertools/unit/tracing-provider-tests.jest.mjs
 * - test/powertools/unit/capture-operation-concurrency-tests.jest.mjs
 * - test/powertools/property/capture-operation-property-tests.jest.mjs
 *
 * Spec: 1-4-2-powertools-tracer-concurrent-cache-and-endpoint
 * Validates: Requirements 2.1 to 2.7, 3.1 to 3.4, 3.7, 4.1 to 4.5, 5.1 to 5.5,
 * 7.1.1, 10.1, 10.2, 10.6, 11.6, SEC-REQ-2.5-SEM-532-1, SEC-REQ-7.1-SEM-488-1,
 * SEC-BASELINE-1
 *
 * @private
 * @module test/powertools/unit/capture-operation-unit-tests
 */
import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { inspect } from "node:util";
import {
	POWERTOOLS_ENV_VARS,
	saveEnv,
	restoreEnv
} from "../helpers/env-helper.mjs";
import { deferred } from "../helpers/overlap-harness.mjs";
import { createMockTracer } from "../helpers/mock-powertools.mjs";

const TracingProviderModule = await import("../../../src/lib/utils/TracingProvider.js");
const { NoOpTracingProvider, RawXRayProvider, PowertoolsTracerProvider, runTracedOperation, TestHarness } = TracingProviderModule;
const AWSXRayModule = await import("aws-xray-sdk-core");
const AWSXRay = AWSXRayModule.default || AWSXRayModule;
const SegmentEmitterModule = await import("aws-xray-sdk-core/dist/lib/segment_emitter.js");
const SegmentEmitter = SegmentEmitterModule.default || SegmentEmitterModule;
const XRayUnavailableWarningModule = await import("../../../src/lib/utils/XRayUnavailableWarning.js");

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "../../..");
const PROVIDER_SOURCE_PATH = join(REPO_ROOT, "src/lib/utils/TracingProvider.js");
const INDEX_SOURCE_PATHS = [
	join(REPO_ROOT, "src/index.js"),
	join(REPO_ROOT, "src/lib/tools/index.js")
];

const SDK_PACKAGE = "aws-xray-sdk-core";
const TRACER_PACKAGE = "@aws-lambda-powertools/tracer";
const ENV_VARS = [
	...POWERTOOLS_ENV_VARS,
	"AWS_EXECUTION_ENV",
	"AWS_SAM_LOCAL",
	"POWERTOOLS_TRACE_ENABLED",
	"POWERTOOLS_TRACER_CAPTURE_HTTPS_REQUESTS",
	"AWS_XRAY_CONTEXT_MISSING"
];
const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"];

// Strings that must never reach a console argument or a warning line
const RESULT_SENTINEL = "sentinel-result-value-7f3a2c";
const ERROR_SENTINEL = "sentinel-error-message-9c1d4e";

let envSnapshot;
let consoleSpies;
let sendSpy;

/**
 * Create a mock subsegment whose methods are all jest.fn().
 *
 * @param {string} [name="cache-read"] - Subsegment name
 * @returns {{name: string, close: Function, addError: Function, addAnnotation: Function, addMetadata: Function}} Mock subsegment
 */
function createMockSubsegment(name = "cache-read") {
	return {
		name,
		close: jest.fn(),
		addError: jest.fn(),
		addAnnotation: jest.fn(),
		addMetadata: jest.fn()
	};
}

/**
 * Create the value a callback resolves to. It holds the result sentinel.
 *
 * @returns {{payload: string}} Result object
 */
function createResult() {
	return { payload: RESULT_SENTINEL };
}

/**
 * Create the error a callback rejects or throws with. It holds the error sentinel.
 *
 * @returns {Error} Error object
 */
function createCallbackError() {
	return new Error(ERROR_SENTINEL);
}

/**
 * @returns {Array<string>} Every console.warn call, as one string per call
 */
function warnLines() {
	return consoleSpies.warn.mock.calls.map((args) => args.map((arg) => String(arg)).join(" "));
}

/**
 * @returns {string} Every argument of every console call, as text
 */
function consoleText() {
	const parts = [];
	for (const method of CONSOLE_METHODS) {
		for (const args of consoleSpies[method].mock.calls) {
			for (const arg of args) {
				parts.push(typeof arg === "string" ? arg : inspect(arg, { depth: 4 }));
			}
		}
	}
	return parts.join("\n");
}

/**
 * Wait for queued promise callbacks to run. Uses promises only, no timers.
 *
 * @returns {Promise<void>} Resolves after several microtask turns
 */
async function flushMicrotasks() {
	for (let turn = 0; turn < 10; turn++) {
		await Promise.resolve();
	}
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
 * Assert the checks every case shares: no sentinel in console output or warning
 * lines, no annotation or metadata, and no setSegment() call.
 *
 * @param {Object} context - Provider context from createRawContext() or createPowertoolsContext()
 * @param {Array<Object>} subsegments - Mock subsegments handed out in the case
 */
function expectSharedInvariants(context, subsegments = []) {
	const text = consoleText();
	expect(text).not.toContain(RESULT_SENTINEL);
	expect(text).not.toContain(ERROR_SENTINEL);
	for (const line of warnLines()) {
		expect(line).not.toContain(RESULT_SENTINEL);
		expect(line).not.toContain(ERROR_SENTINEL);
	}
	for (const subsegment of subsegments) {
		expect(subsegment.addAnnotation).not.toHaveBeenCalled();
		expect(subsegment.addMetadata).not.toHaveBeenCalled();
	}
	for (const spy of context.annotationSpies) {
		expect(spy).not.toHaveBeenCalled();
	}
	for (const spy of context.setSegmentSpies) {
		expect(spy).not.toHaveBeenCalled();
	}
}

/**
 * Build the context for the Raw X-Ray provider.
 *
 * @returns {Object} Context with provider, label, captureSpy, enabledSpy, setSegmentSpies and annotationSpies
 */
function createRawContext() {
	const provider = new RawXRayProvider();
	expect(provider.isAvailable).toBe(true);
	return {
		provider,
		label: "RawXRayProvider",
		captureSpy: jest.spyOn(AWSXRay, "captureAsyncFunc"),
		enabledSpy: null,
		setSegmentSpies: [jest.spyOn(AWSXRay, "setSegment")],
		annotationSpies: []
	};
}

/**
 * Build the context for the Powertools Tracer provider.
 *
 * @returns {Object} Context with provider, label, captureSpy, enabledSpy, setSegmentSpies and annotationSpies
 */
function createPowertoolsContext() {
	const provider = new PowertoolsTracerProvider("capture-operation-unit-test");
	const tracer = provider.instance;
	expect(tracer).not.toBeNull();
	expect(tracer.isTracingEnabled()).toBe(true);
	return {
		provider,
		label: "PowertoolsTracerProvider",
		captureSpy: jest.spyOn(tracer.provider, "captureAsyncFunc"),
		enabledSpy: jest.spyOn(tracer, "isTracingEnabled"),
		setSegmentSpies: [
			jest.spyOn(tracer, "setSegment"),
			jest.spyOn(tracer.provider, "setSegment")
		],
		annotationSpies: [
			jest.spyOn(tracer, "putAnnotation"),
			jest.spyOn(tracer, "putMetadata"),
			jest.spyOn(tracer, "addErrorAsMetadata"),
			jest.spyOn(tracer, "addResponseAsMetadata")
		]
	};
}

/**
 * Register the cases that the Raw and Powertools providers share.
 *
 * @param {function(): Object} getContext - Returns the provider context of the current test
 */
function registerSharedCases(getContext) {
	/**
	 * Call captureOperation() and report how it settled.
	 *
	 * @param {Function} fn - Operation callback
	 * @returns {Promise<{rejected: boolean, value: *, error: *}>} Outcome
	 */
	const invoke = async (fn) => {
		const { provider } = getContext();
		expect(typeof provider.captureOperation).toBe("function");
		return settle(provider.captureOperation("cache-read", fn));
	};

	it("should run fn once with the subsegment, return its value and close once on success", async () => {
		const context = getContext();
		const subsegment = createMockSubsegment();
		const result = createResult();
		const fn = jest.fn(async () => result);
		context.captureSpy.mockImplementation((_name, fcn) => fcn(subsegment));

		const outcome = await invoke(fn);

		expect(context.captureSpy).toHaveBeenCalledTimes(1);
		expect(context.captureSpy.mock.calls[0][0]).toBe("cache-read");
		expect(typeof context.captureSpy.mock.calls[0][1]).toBe("function");
		expect(outcome.rejected).toBe(false);
		expect(outcome.value).toBe(result);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn.mock.calls[0]).toHaveLength(1);
		expect(fn.mock.calls[0][0]).toBe(subsegment);
		expect(subsegment.close).toHaveBeenCalledTimes(1);
		expect(warnLines()).toEqual([]);
		expectSharedInvariants(context, [subsegment]);
	});

	it("should reject with the same error and close once when fn rejects", async () => {
		const context = getContext();
		const subsegment = createMockSubsegment();
		const error = createCallbackError();
		const fn = jest.fn(async () => { throw error; });
		context.captureSpy.mockImplementation((_name, fcn) => fcn(subsegment));

		const outcome = await invoke(fn);

		expect(context.captureSpy).toHaveBeenCalledTimes(1);
		expect(outcome.rejected).toBe(true);
		expect(outcome.error).toBe(error);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn.mock.calls[0][0]).toBe(subsegment);
		expect(subsegment.close).toHaveBeenCalledTimes(1);
		expect(warnLines()).toEqual([]);
		expectSharedInvariants(context, [subsegment]);
	});

	it("should reject with the same error and close once when fn throws synchronously", async () => {
		const context = getContext();
		const subsegment = createMockSubsegment();
		const error = createCallbackError();
		const fn = jest.fn(() => { throw error; });
		context.captureSpy.mockImplementation((_name, fcn) => fcn(subsegment));

		const outcome = await invoke(fn);

		expect(context.captureSpy).toHaveBeenCalledTimes(1);
		expect(outcome.rejected).toBe(true);
		expect(outcome.error).toBe(error);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn.mock.calls[0][0]).toBe(subsegment);
		expect(subsegment.close).toHaveBeenCalledTimes(1);
		expect(warnLines()).toEqual([]);
		expectSharedInvariants(context, [subsegment]);
	});

	it("should run fn once with null and write one warning when the library throws before it starts fn", async () => {
		const context = getContext();
		const result = createResult();
		const fn = jest.fn(async () => result);
		context.captureSpy.mockImplementation(() => { throw new Error("capture failed before start"); });

		const outcome = await invoke(fn);

		expect(context.captureSpy).toHaveBeenCalledTimes(1);
		expect(outcome.rejected).toBe(false);
		expect(outcome.value).toBe(result);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn.mock.calls[0][0]).toBeNull();
		expect(warnLines()).toEqual([`[WARN] ${context.label}.captureOperation failed: capture failed before start`]);
		expectSharedInvariants(context);
	});

	it("should not run fn again, close once and write one warning when the library throws after it starts fn", async () => {
		const context = getContext();
		const subsegment = createMockSubsegment();
		const result = createResult();
		const fn = jest.fn(async () => result);
		context.captureSpy.mockImplementation((_name, fcn) => {
			fcn(subsegment);
			throw new Error("capture failed after start");
		});

		const outcome = await invoke(fn);

		expect(context.captureSpy).toHaveBeenCalledTimes(1);
		expect(outcome.rejected).toBe(false);
		expect(outcome.value).toBe(result);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn.mock.calls[0][0]).toBe(subsegment);
		expect(subsegment.close).toHaveBeenCalledTimes(1);
		expect(warnLines()).toEqual([`[WARN] ${context.label}.captureOperation failed: capture failed after start`]);
		expectSharedInvariants(context, [subsegment]);
	});

	it("should keep the error of fn when the library throws after it starts a rejecting fn", async () => {
		const context = getContext();
		const subsegment = createMockSubsegment();
		const error = createCallbackError();
		const fn = jest.fn(async () => { throw error; });
		context.captureSpy.mockImplementation((_name, fcn) => {
			fcn(subsegment);
			throw new Error("capture failed after start");
		});

		const outcome = await invoke(fn);

		expect(context.captureSpy).toHaveBeenCalledTimes(1);
		expect(outcome.rejected).toBe(true);
		expect(outcome.error).toBe(error);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(subsegment.close).toHaveBeenCalledTimes(1);
		expect(warnLines()).toEqual([`[WARN] ${context.label}.captureOperation failed: capture failed after start`]);
		expectSharedInvariants(context, [subsegment]);
	});

	it("should write 'Unknown error' when the library error has no message", async () => {
		const context = getContext();
		const fn = jest.fn(async () => createResult());
		context.captureSpy.mockImplementation(() => { throw new Error(""); });

		const outcome = await invoke(fn);

		expect(context.captureSpy).toHaveBeenCalledTimes(1);
		expect(outcome.rejected).toBe(false);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(warnLines()).toEqual([`[WARN] ${context.label}.captureOperation failed: Unknown error`]);
		expectSharedInvariants(context);
	});

	it("should run fn once with null and write no warning when there is no current segment", async () => {
		const context = getContext();
		const result = createResult();
		const fn = jest.fn(async () => result);
		// The SDK calls fcn() with no argument when there is no current segment (capture.js:48-52)
		context.captureSpy.mockImplementation((_name, fcn) => fcn());

		const outcome = await invoke(fn);

		expect(context.captureSpy).toHaveBeenCalledTimes(1);
		expect(outcome.rejected).toBe(false);
		expect(outcome.value).toBe(result);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn.mock.calls[0]).toHaveLength(1);
		expect(fn.mock.calls[0][0]).toBeNull();
		expect(warnLines()).toEqual([]);
		expectSharedInvariants(context);
	});

	it("should keep the value and write one warning when close throws after a resolved fn", async () => {
		const context = getContext();
		const subsegment = createMockSubsegment();
		subsegment.close.mockImplementation(() => { throw new Error("close failed"); });
		const result = createResult();
		const fn = jest.fn(async () => result);
		context.captureSpy.mockImplementation((_name, fcn) => fcn(subsegment));

		const outcome = await invoke(fn);

		expect(context.captureSpy).toHaveBeenCalledTimes(1);
		expect(outcome.rejected).toBe(false);
		expect(outcome.value).toBe(result);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(subsegment.close).toHaveBeenCalledTimes(1);
		expect(warnLines()).toEqual([`[WARN] ${context.label}.captureOperation failed: close failed`]);
		expectSharedInvariants(context, [subsegment]);
	});

	it("should keep the error of fn and write one warning when close throws after a rejected fn", async () => {
		const context = getContext();
		const subsegment = createMockSubsegment();
		subsegment.close.mockImplementation(() => { throw new Error("close failed"); });
		const error = createCallbackError();
		const fn = jest.fn(async () => { throw error; });
		context.captureSpy.mockImplementation((_name, fcn) => fcn(subsegment));

		const outcome = await invoke(fn);

		expect(context.captureSpy).toHaveBeenCalledTimes(1);
		expect(outcome.rejected).toBe(true);
		expect(outcome.error).toBe(error);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(subsegment.close).toHaveBeenCalledTimes(1);
		expect(warnLines()).toEqual([`[WARN] ${context.label}.captureOperation failed: close failed`]);
		expectSharedInvariants(context, [subsegment]);
	});

	it("should run fn once with the first subsegment when the library calls the callback twice", async () => {
		const context = getContext();
		const first = createMockSubsegment("first");
		const second = createMockSubsegment("second");
		const result = createResult();
		const fn = jest.fn(async () => result);
		context.captureSpy.mockImplementation((_name, fcn) => {
			const started = fcn(first);
			fcn(second);
			return started;
		});

		const outcome = await invoke(fn);

		expect(context.captureSpy).toHaveBeenCalledTimes(1);
		expect(outcome.rejected).toBe(false);
		expect(outcome.value).toBe(result);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn.mock.calls[0][0]).toBe(first);
		expect(first.close).toHaveBeenCalledTimes(1);
		expect(second.close).not.toHaveBeenCalled();
		expect(warnLines()).toEqual([]);
		expectSharedInvariants(context, [first, second]);
	});

	it("should close the subsegment only after fn settles", async () => {
		const context = getContext();
		const subsegment = createMockSubsegment();
		const gate = deferred();
		const result = createResult();
		const fn = jest.fn(async () => {
			await gate.promise;
			return result;
		});
		context.captureSpy.mockImplementation((_name, fcn) => fcn(subsegment));
		expect(typeof context.provider.captureOperation).toBe("function");

		const pending = context.provider.captureOperation("cache-read", fn);
		await flushMicrotasks();

		expect(context.captureSpy).toHaveBeenCalledTimes(1);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(subsegment.close).not.toHaveBeenCalled();

		gate.resolve();
		const outcome = await settle(pending);

		expect(outcome.rejected).toBe(false);
		expect(outcome.value).toBe(result);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(subsegment.close).toHaveBeenCalledTimes(1);
		expect(warnLines()).toEqual([]);
		expectSharedInvariants(context, [subsegment]);
	});
}

describe("captureOperation()", () => {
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
			jest.dontMock(SDK_PACKAGE);
			jest.dontMock(TRACER_PACKAGE);
			jest.restoreAllMocks();
			restoreEnv(envSnapshot);
		}
	});

	describe("NoOpTracingProvider", () => {
		let provider;

		beforeEach(() => {
			provider = new NoOpTracingProvider();
		});

		it("should call fn once with null and return its value", async () => {
			const result = createResult();
			const fn = jest.fn(async () => result);

			expect(typeof provider.captureOperation).toBe("function");
			const outcome = await settle(provider.captureOperation("cache-read", fn));

			expect(outcome.rejected).toBe(false);
			expect(outcome.value).toBe(result);
			expect(fn).toHaveBeenCalledTimes(1);
			expect(fn.mock.calls[0]).toHaveLength(1);
			expect(fn.mock.calls[0][0]).toBeNull();
			expect(consoleText()).toBe("");
		});

		it("should reject with the same error when fn rejects", async () => {
			const error = createCallbackError();
			const fn = jest.fn(async () => { throw error; });

			expect(typeof provider.captureOperation).toBe("function");
			const outcome = await settle(provider.captureOperation("cache-write", fn));

			expect(outcome.rejected).toBe(true);
			expect(outcome.error).toBe(error);
			expect(fn).toHaveBeenCalledTimes(1);
			expect(fn.mock.calls[0][0]).toBeNull();
			expect(consoleText()).toBe("");
		});

		it("should reject with the same error when fn throws synchronously", async () => {
			const error = createCallbackError();
			const fn = jest.fn(() => { throw error; });

			expect(typeof provider.captureOperation).toBe("function");
			const outcome = await settle(provider.captureOperation("endpoint-request", fn));

			expect(outcome.rejected).toBe(true);
			expect(outcome.error).toBe(error);
			expect(fn).toHaveBeenCalledTimes(1);
			expect(consoleText()).toBe("");
		});
	});

	describe("RawXRayProvider", () => {
		let context;

		beforeEach(() => {
			context = createRawContext();
		});

		registerSharedCases(() => context);

		describe("when aws-xray-sdk-core is not loaded", () => {
			beforeEach(() => {
				XRayUnavailableWarningModule.TestHarness.getInternals().resetForTesting();
			});

			afterEach(() => {
				XRayUnavailableWarningModule.TestHarness.getInternals().resetForTesting();
			});

			// The blockXRaySdk() pattern of tracing-provider-tests.jest.mjs:149-155
			const blockXRaySdk = () => blockPackage(SDK_PACKAGE);

			it("should run fn once with null, return its value and write no captureOperation warning", async () => {
				const captureSpy = jest.spyOn(AWSXRay, "captureAsyncFunc");
				const setSegmentSpy = jest.spyOn(AWSXRay, "setSegment");
				blockXRaySdk();
				const provider = new RawXRayProvider();
				expect(provider.isAvailable).toBe(false);
				// The constructor writes its own one X-Ray warning. Clear it so only captureOperation output remains
				consoleSpies.warn.mockClear();
				const result = createResult();
				const fn = jest.fn(async () => result);

				expect(typeof provider.captureOperation).toBe("function");
				const outcome = await settle(provider.captureOperation("cache-read", fn));

				expect(outcome.rejected).toBe(false);
				expect(outcome.value).toBe(result);
				expect(fn).toHaveBeenCalledTimes(1);
				expect(fn.mock.calls[0][0]).toBeNull();
				expect(captureSpy).not.toHaveBeenCalled();
				expect(setSegmentSpy).not.toHaveBeenCalled();
				expect(warnLines()).toEqual([]);
				expect(consoleText()).not.toContain(RESULT_SENTINEL);
			});

			it("should reject with the same error when fn rejects", async () => {
				const captureSpy = jest.spyOn(AWSXRay, "captureAsyncFunc");
				blockXRaySdk();
				const provider = new RawXRayProvider();
				expect(provider.isAvailable).toBe(false);
				consoleSpies.warn.mockClear();
				const error = createCallbackError();
				const fn = jest.fn(async () => { throw error; });

				expect(typeof provider.captureOperation).toBe("function");
				const outcome = await settle(provider.captureOperation("cache-read", fn));

				expect(outcome.rejected).toBe(true);
				expect(outcome.error).toBe(error);
				expect(fn).toHaveBeenCalledTimes(1);
				expect(captureSpy).not.toHaveBeenCalled();
				expect(warnLines()).toEqual([]);
				expect(consoleText()).not.toContain(ERROR_SENTINEL);
			});
		});
	});

	describe("PowertoolsTracerProvider", () => {
		let context;

		beforeEach(() => {
			context = createPowertoolsContext();
		});

		registerSharedCases(() => context);

		it("should check isTracingEnabled() before it calls the Capture function", async () => {
			const subsegment = createMockSubsegment();
			const fn = jest.fn(async () => createResult());
			context.captureSpy.mockImplementation((_name, fcn) => fcn(subsegment));

			expect(typeof context.provider.captureOperation).toBe("function");
			await context.provider.captureOperation("cache-write", fn);

			expect(context.enabledSpy).toHaveBeenCalled();
			expect(context.captureSpy).toHaveBeenCalledTimes(1);
			expect(context.captureSpy.mock.calls[0][0]).toBe("cache-write");
			expect(context.enabledSpy.mock.invocationCallOrder[0]).toBeLessThan(context.captureSpy.mock.invocationCallOrder[0]);
		});

		it("should run fn once with null and not call the Capture function when tracing is off", async () => {
			const result = createResult();
			const fn = jest.fn(async () => result);
			context.enabledSpy.mockReturnValue(false);
			context.captureSpy.mockImplementation((_name, fcn) => fcn(createMockSubsegment()));

			expect(typeof context.provider.captureOperation).toBe("function");
			const outcome = await settle(context.provider.captureOperation("cache-read", fn));

			expect(context.enabledSpy).toHaveBeenCalled();
			expect(context.captureSpy).not.toHaveBeenCalled();
			expect(outcome.rejected).toBe(false);
			expect(outcome.value).toBe(result);
			expect(fn).toHaveBeenCalledTimes(1);
			expect(fn.mock.calls[0][0]).toBeNull();
			expect(warnLines()).toEqual([]);
			expectSharedInvariants(context);
		});

		it("should reject with the same error when tracing is off and fn rejects", async () => {
			const error = createCallbackError();
			const fn = jest.fn(async () => { throw error; });
			context.enabledSpy.mockReturnValue(false);

			expect(typeof context.provider.captureOperation).toBe("function");
			const outcome = await settle(context.provider.captureOperation("cache-read", fn));

			expect(context.enabledSpy).toHaveBeenCalled();
			expect(context.captureSpy).not.toHaveBeenCalled();
			expect(outcome.rejected).toBe(true);
			expect(outcome.error).toBe(error);
			expect(fn).toHaveBeenCalledTimes(1);
			expect(warnLines()).toEqual([]);
			expectSharedInvariants(context);
		});

		it("should run fn once with null and write one warning when isTracingEnabled() throws", async () => {
			const result = createResult();
			const fn = jest.fn(async () => result);
			context.enabledSpy.mockImplementation(() => { throw new Error("enabled check failed"); });

			expect(typeof context.provider.captureOperation).toBe("function");
			const outcome = await settle(context.provider.captureOperation("cache-read", fn));

			expect(context.enabledSpy).toHaveBeenCalled();
			expect(context.captureSpy).not.toHaveBeenCalled();
			expect(outcome.rejected).toBe(false);
			expect(outcome.value).toBe(result);
			expect(fn).toHaveBeenCalledTimes(1);
			expect(fn.mock.calls[0][0]).toBeNull();
			expect(warnLines()).toEqual(["[WARN] PowertoolsTracerProvider.captureOperation failed: enabled check failed"]);
			expectSharedInvariants(context);
		});

		describe("when @aws-lambda-powertools/tracer is not loaded", () => {
			it("should run fn once with null, return its value and write no warning", async () => {
				const captureSpy = jest.spyOn(AWSXRay, "captureAsyncFunc");
				blockPackage(TRACER_PACKAGE);
				const provider = new PowertoolsTracerProvider();
				expect(provider.instance).toBeNull();
				consoleSpies.warn.mockClear();
				const result = createResult();
				const fn = jest.fn(async () => result);

				expect(typeof provider.captureOperation).toBe("function");
				const outcome = await settle(provider.captureOperation("cache-read", fn));

				expect(outcome.rejected).toBe(false);
				expect(outcome.value).toBe(result);
				expect(fn).toHaveBeenCalledTimes(1);
				expect(fn.mock.calls[0][0]).toBeNull();
				expect(captureSpy).not.toHaveBeenCalled();
				expect(warnLines()).toEqual([]);
				expect(consoleText()).not.toContain(RESULT_SENTINEL);
			});

			it("should reject with the same error when fn rejects", async () => {
				blockPackage(TRACER_PACKAGE);
				const provider = new PowertoolsTracerProvider();
				expect(provider.instance).toBeNull();
				consoleSpies.warn.mockClear();
				const error = createCallbackError();
				const fn = jest.fn(async () => { throw error; });

				expect(typeof provider.captureOperation).toBe("function");
				const outcome = await settle(provider.captureOperation("cache-read", fn));

				expect(outcome.rejected).toBe(true);
				expect(outcome.error).toBe(error);
				expect(fn).toHaveBeenCalledTimes(1);
				expect(warnLines()).toEqual([]);
				expect(consoleText()).not.toContain(ERROR_SENTINEL);
			});
		});
	});

	describe("TestHarness internals", () => {
		it("should expose createOnceRunner and captureInSubsegment", () => {
			const internals = TestHarness.getInternals();

			expect(typeof internals.createOnceRunner).toBe("function");
			expect(typeof internals.captureInSubsegment).toBe("function");
		});

		it("createOnceRunner() should start fn once and return the same promise on every call", async () => {
			const { createOnceRunner } = TestHarness.getInternals();
			expect(typeof createOnceRunner).toBe("function");
			const result = createResult();
			const fn = jest.fn(async () => result);
			const run = createOnceRunner(fn);
			const subsegment = createMockSubsegment();

			const first = run(subsegment);
			const second = run(null);

			expect(second).toBe(first);
			expect(await first).toBe(result);
			expect(fn).toHaveBeenCalledTimes(1);
			expect(fn.mock.calls[0][0]).toBe(subsegment);
		});

		it("createOnceRunner() should pass null when no subsegment is given", async () => {
			const { createOnceRunner } = TestHarness.getInternals();
			expect(typeof createOnceRunner).toBe("function");
			const fn = jest.fn(async () => "done");

			await createOnceRunner(fn)(undefined);

			expect(fn.mock.calls[0][0]).toBeNull();
		});

		it("createOnceRunner() should turn a synchronous throw into a rejection with the same error", async () => {
			const { createOnceRunner } = TestHarness.getInternals();
			expect(typeof createOnceRunner).toBe("function");
			const error = createCallbackError();
			const fn = jest.fn(() => { throw error; });
			const run = createOnceRunner(fn);

			const outcome = await settle(run(null));
			const again = await settle(run(null));

			expect(outcome.rejected).toBe(true);
			expect(outcome.error).toBe(error);
			expect(again.error).toBe(error);
			expect(fn).toHaveBeenCalledTimes(1);
		});
	});
});

describe("runTracedOperation()", () => {
	beforeEach(() => {
		consoleSpies = {};
		for (const method of CONSOLE_METHODS) {
			consoleSpies[method] = jest.spyOn(console, method).mockImplementation(() => {});
		}
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it.each([
		["null", null],
		["undefined", undefined]
	])("should run fn once with null and return its value when the provider is %s", async (_label, provider) => {
		const result = createResult();
		const fn = jest.fn(async () => result);

		expect(typeof runTracedOperation).toBe("function");
		const outcome = await settle(runTracedOperation(provider, "cache-read", fn));

		expect(outcome.rejected).toBe(false);
		expect(outcome.value).toBe(result);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn.mock.calls[0]).toHaveLength(1);
		expect(fn.mock.calls[0][0]).toBeNull();
		expect(consoleText()).toBe("");
	});

	it("should run fn once with null when the provider has no captureOperation method", async () => {
		const result = createResult();
		const fn = jest.fn(async () => result);

		expect(typeof runTracedOperation).toBe("function");
		const outcome = await settle(runTracedOperation({ name: "legacy" }, "cache-read", fn));

		expect(outcome.rejected).toBe(false);
		expect(outcome.value).toBe(result);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn.mock.calls[0][0]).toBeNull();
		expect(consoleText()).toBe("");
	});

	it("should run fn once with null when captureOperation throws synchronously", async () => {
		const result = createResult();
		const fn = jest.fn(async () => result);
		const provider = { captureOperation: jest.fn(() => { throw new Error("provider failed"); }) };

		expect(typeof runTracedOperation).toBe("function");
		const outcome = await settle(runTracedOperation(provider, "cache-write", fn));

		expect(provider.captureOperation).toHaveBeenCalledTimes(1);
		expect(provider.captureOperation.mock.calls[0][0]).toBe("cache-write");
		expect(typeof provider.captureOperation.mock.calls[0][1]).toBe("function");
		expect(outcome.rejected).toBe(false);
		expect(outcome.value).toBe(result);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn.mock.calls[0][0]).toBeNull();
		expect(consoleText()).toBe("");
	});

	it("should run fn once with null when captureOperation rejects before it starts fn", async () => {
		const result = createResult();
		const fn = jest.fn(async () => result);
		const provider = { captureOperation: jest.fn(async () => { throw new Error("provider failed"); }) };

		expect(typeof runTracedOperation).toBe("function");
		const outcome = await settle(runTracedOperation(provider, "cache-read", fn));

		expect(provider.captureOperation).toHaveBeenCalledTimes(1);
		expect(outcome.rejected).toBe(false);
		expect(outcome.value).toBe(result);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn.mock.calls[0][0]).toBeNull();
		expect(consoleText()).toBe("");
	});

	it("should keep the value of fn when the provider calls fn and then rejects with another error", async () => {
		const subsegment = createMockSubsegment();
		const result = createResult();
		const fn = jest.fn(async () => result);
		const provider = {
			captureOperation: jest.fn(async (_name, run) => {
				await run(subsegment);
				throw new Error("provider failed after start");
			})
		};

		expect(typeof runTracedOperation).toBe("function");
		const outcome = await settle(runTracedOperation(provider, "endpoint-request", fn));

		expect(provider.captureOperation).toHaveBeenCalledTimes(1);
		expect(outcome.rejected).toBe(false);
		expect(outcome.value).toBe(result);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn.mock.calls[0][0]).toBe(subsegment);
		expect(consoleText()).toBe("");
	});

	it("should run fn once with null when the provider never calls fn", async () => {
		const result = createResult();
		const fn = jest.fn(async () => result);
		const provider = { captureOperation: jest.fn(async () => undefined) };

		expect(typeof runTracedOperation).toBe("function");
		const outcome = await settle(runTracedOperation(provider, "cache-read", fn));

		expect(provider.captureOperation).toHaveBeenCalledTimes(1);
		expect(outcome.rejected).toBe(false);
		expect(outcome.value).toBe(result);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn.mock.calls[0][0]).toBeNull();
		expect(consoleText()).toBe("");
	});

	it("should reject with the same error when fn rejects and the provider passes it through", async () => {
		const subsegment = createMockSubsegment();
		const error = createCallbackError();
		const fn = jest.fn(async () => { throw error; });
		const provider = { captureOperation: jest.fn(async (_name, run) => run(subsegment)) };

		expect(typeof runTracedOperation).toBe("function");
		const outcome = await settle(runTracedOperation(provider, "cache-read", fn));

		expect(provider.captureOperation).toHaveBeenCalledTimes(1);
		expect(outcome.rejected).toBe(true);
		expect(outcome.error).toBe(error);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn.mock.calls[0][0]).toBe(subsegment);
		expect(consoleText()).not.toContain(ERROR_SENTINEL);
		expect(consoleText()).toBe("");
	});

	it("should reject with the same error when fn rejects and there is no provider", async () => {
		const error = createCallbackError();
		const fn = jest.fn(async () => { throw error; });

		expect(typeof runTracedOperation).toBe("function");
		const outcome = await settle(runTracedOperation(null, "cache-read", fn));

		expect(outcome.rejected).toBe(true);
		expect(outcome.error).toBe(error);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(consoleText()).toBe("");
	});

	it("should keep the error of fn when fn rejects and the provider then rejects with another error", async () => {
		const subsegment = createMockSubsegment();
		const error = createCallbackError();
		const fn = jest.fn(async () => { throw error; });
		const provider = {
			captureOperation: jest.fn(async (_name, run) => {
				await settle(run(subsegment));
				throw new Error("provider failed after start");
			})
		};

		expect(typeof runTracedOperation).toBe("function");
		const outcome = await settle(runTracedOperation(provider, "cache-read", fn));

		expect(outcome.rejected).toBe(true);
		expect(outcome.error).toBe(error);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(consoleText()).toBe("");
	});
});

describe("Mock Tracer premise", () => {
	it("should give provider.captureAsyncFunc() a callback call with a named subsegment and return its value", () => {
		const { Tracer } = createMockTracer();
		const tracer = new Tracer();
		const result = createResult();
		const fn = jest.fn(() => result);

		const returned = tracer.provider.captureAsyncFunc("x", fn);

		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn.mock.calls[0][0]).toEqual(expect.objectContaining({ name: "x" }));
		expect(returned).toBe(result);
	});
});

describe("Source checks", () => {
	const providerSource = readFileSync(PROVIDER_SOURCE_PATH, "utf8");

	/**
	 * Remove block comments (JSDoc included) and line comments.
	 *
	 * @param {string} source - Source text
	 * @returns {Array<string>} Code lines with comments removed
	 */
	const codeLines = (source) => source
		.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ""))
		.split("\n")
		.map((line) => line.replace(/\/\/.*$/, ""));

	it("should hold no module-level let or var declaration (SEC-REQ-7.1-SEM-488-1)", () => {
		const offending = providerSource.split("\n").filter((line) => /^(let|var)\s/.test(line));

		expect(offending).toEqual([]);
	});

	it("should hold only the #xray and #tracer private fields (SEC-REQ-7.1-SEM-488-1)", () => {
		const names = new Set();
		for (const line of codeLines(providerSource)) {
			for (const match of line.matchAll(/#([A-Za-z_]\w*)/g)) {
				names.add(match[1]);
			}
		}

		expect([...names].sort()).toEqual(["tracer", "xray"]);
	});

	it("should call setSegment( in no code line (Requirements 4.3, 5.3, 8.2, 8.3)", () => {
		const offending = codeLines(providerSource)
			.map((line, index) => ({ line, number: index + 1 }))
			.filter(({ line }) => /setSegment\(/.test(line));

		expect(offending).toEqual([]);
	});

	it("should mark the JSDoc of each captureOperation() method @private (Requirements 2.1, 11.6)", () => {
		const documented = [...providerSource.matchAll(/(\/\*\*(?:(?!\*\/)[\s\S])*\*\/)\s*async captureOperation\(/g)].map((match) => match[1]);

		expect(documented).toHaveLength(3);
		for (const block of documented) {
			expect(block).toContain("@private");
		}
	});

	it.each(INDEX_SOURCE_PATHS.map((path) => [path.replace(`${REPO_ROOT}/`, ""), path]))(
		"should not mention captureOperation or runTracedOperation in %s (Requirement 11.6)",
		(_label, path) => {
			const source = readFileSync(path, "utf8");

			expect(source).not.toContain("captureOperation");
			expect(source).not.toContain("runTracedOperation");
		}
	);
});
