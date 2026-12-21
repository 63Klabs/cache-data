/**
 * Property 12: Operation Dimension Correctness
 *
 * Property-based tests verifying that the EMF document written for each record method carries the
 * expected "operation" value and the dimension set [["service","operation"]]:
 * - recordCacheHit() → "cache-read"
 * - recordCacheMiss() → "cache-read"
 * - recordCacheWrite() → "cache-write"
 * - recordEndpointRequest() → "endpoint-request"
 * - recordColdStart() → "lambda-init"
 *
 * MetricsHelper holds one Metrics instance per operation and sets "operation" as a default
 * dimension on it, so no instance's addDimension() or addDimensions() is called. The tests read the
 * EMF documents that the real @aws-lambda-powertools/metrics writes to process.stdout, through
 * test/powertools/helpers/emf-capture.mjs, instead of spying on the helper's Metrics instance.
 *
 * Each run records through its own fresh helper, which is in Immediate mode (it has not flushed),
 * so one record call writes exactly one document. A fresh helper per run also keeps
 * recordColdStart() from being a no-op through its once-only guard. Expected values come from
 * literal tables in this file, not from MetricsHelper.
 *
 * Setup:
 * - Powertools environment variables (including POWERTOOLS_DEV and POWERTOOLS_METRICS_DISABLED,
 *   which change where EMF goes) are saved and cleared
 * - globalThis.awslambda (which holds InvokeStore) is saved
 * - process.stdout.write and process.stderr.write are captured, console.warn and console.info
 *   are silenced
 * - Each run creates its own helper, asserts it is active and clears the capture
 *
 * Teardown:
 * - process.env, globalThis.awslambda, the PowertoolsInit state and all spies are restored
 *
 * Known Issues:
 * - The test "no instance's addDimension() or addDimensions() is called" fails against a
 *   MetricsHelper that calls addDimension() on its one instance.
 *
 * Related Tests:
 * - test/powertools/unit/metrics-helper-tests.jest.mjs
 *
 * **Validates: Requirements 10.2, 11.1, 11.5, 11.9, 11.10, 2.5, 2.6**
 *
 * @private
 * @module test/powertools/property/operation-dimension-property-tests
 */
import { describe, it, expect, jest, afterEach, beforeEach } from "@jest/globals";
import fc from "fast-check";
import {
	POWERTOOLS_ENV_VARS,
	saveEnv,
	restoreEnv,
	clearPowertoolsEnv
} from "../helpers/env-helper.mjs";
import { installEmfCapture } from "../helpers/emf-capture.mjs";
// Import MetricsHelper and PowertoolsInit
const MetricsHelperModule = await import("../../../src/lib/utils/MetricsHelper.js");
const PowertoolsInitModule = await import("../../../src/lib/tools/PowertoolsInit.js");
const { MetricsHelper } = MetricsHelperModule;
const { TestHarness: InitTestHarness } = PowertoolsInitModule.default || PowertoolsInitModule;
const { resetForTesting } = InitTestHarness.getInternals();
/**
 * Environment variables that the tests save, clear and restore. POWERTOOLS_DEV makes Powertools write
 * through the global console, and POWERTOOLS_METRICS_DISABLED stops it writing.
 * @type {string[]}
 */
const ENV_NAMES = [...POWERTOOLS_ENV_VARS, "POWERTOOLS_DEV", "POWERTOOLS_METRICS_DISABLED"];
/**
 * Expected operation of each record method.
 * @type {Object<string, string>}
 */
const EXPECTED_OPERATIONS = {
	recordCacheHit: "cache-read",
	recordCacheMiss: "cache-read",
	recordCacheWrite: "cache-write",
	recordEndpointRequest: "endpoint-request",
	recordColdStart: "lambda-init"
};
/**
 * Expected dimension sets of every document.
 * @type {string[][]}
 */
const EXPECTED_DIMENSIONS = [["service", "operation"]];
/** Jest timeout of each property test, in milliseconds. */
const PROPERTY_TIMEOUT_MS = 60000;
const durationArbitrary = fc.double({ min: 0, max: 10000, noNaN: true, noDefaultInfinity: true });
const statusCodeArbitrary = fc.integer({ min: 100, max: 599 });
describe("Property 12: Operation Dimension Correctness", () => {
	let envSnapshot;
	let originalAwslambda;
	let capture;
	/**
	 * Create a fresh active helper that has written nothing, with a clean capture.
	 *
	 * @returns {Object} A new MetricsHelper in Immediate mode
	 */
	function newHelper() {
		const helper = new MetricsHelper("TestNamespace", "test-service");
		expect(helper.isActive).toBe(true);
		capture.clear();
		return helper;
	}
	/**
	 * Call one record method of a helper.
	 *
	 * @param {Object} helper - A MetricsHelper
	 * @param {string} methodName - One of the keys of EXPECTED_OPERATIONS
	 * @param {number} durationMs - Duration for the methods that take one
	 * @param {number} statusCode - Status code for recordEndpointRequest()
	 */
	function callRecordMethod(helper, methodName, durationMs, statusCode) {
		if (methodName === "recordColdStart") {
			helper.recordColdStart();
		} else if (methodName === "recordEndpointRequest") {
			helper.recordEndpointRequest(durationMs, statusCode);
		} else {
			helper[methodName](durationMs);
		}
	}
	/**
	 * Assert that the capture holds exactly one document and that it carries the expected operation
	 * and dimension sets.
	 *
	 * @param {string} operation - The expected value of "operation"
	 */
	function expectOneDocumentFor(operation) {
		const documents = capture.documents();
		expect(documents).toHaveLength(1);
		const [document] = documents;
		expect(document.operation).toBe(operation);
		expect(document._aws.CloudWatchMetrics[0].Dimensions).toEqual(EXPECTED_DIMENSIONS);
	}
	beforeEach(() => {
		envSnapshot = saveEnv(ENV_NAMES);
		clearPowertoolsEnv(ENV_NAMES);
		originalAwslambda = { present: "awslambda" in globalThis, value: globalThis.awslambda };
		resetForTesting();
		jest.spyOn(console, "warn").mockImplementation(() => {});
		jest.spyOn(console, "info").mockImplementation(() => {});
		capture = installEmfCapture();
	});
	afterEach(() => {
		restoreEnv(envSnapshot);
		if (originalAwslambda.present) {
			globalThis.awslambda = originalAwslambda.value;
		} else {
			delete globalThis.awslambda;
		}
		resetForTesting();
		jest.restoreAllMocks();
	});
	describe("recordCacheHit writes one document with operation 'cache-read'", () => {
		/**
		 * **Validates: Requirements 10.2, 11.1, 2.5, 2.6**
		 *
		 * For any duration, recordCacheHit() on a fresh helper writes one document with
		 * operation "cache-read" and dimensions [["service","operation"]].
		 */
		it("Property: recordCacheHit() always writes one document with operation 'cache-read'", () => {
			fc.assert(
				fc.property(durationArbitrary, (durationMs) => {
					const helper = newHelper();
					helper.recordCacheHit(durationMs);
					expectOneDocumentFor("cache-read");
				}),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT_MS);
	});
	describe("recordCacheMiss writes one document with operation 'cache-read'", () => {
		/**
		 * **Validates: Requirements 10.2, 11.1, 2.5, 2.6**
		 *
		 * For any duration, recordCacheMiss() on a fresh helper writes one document with
		 * operation "cache-read" and dimensions [["service","operation"]].
		 */
		it("Property: recordCacheMiss() always writes one document with operation 'cache-read'", () => {
			fc.assert(
				fc.property(durationArbitrary, (durationMs) => {
					const helper = newHelper();
					helper.recordCacheMiss(durationMs);
					expectOneDocumentFor("cache-read");
				}),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT_MS);
	});
	describe("recordCacheWrite writes one document with operation 'cache-write'", () => {
		/**
		 * **Validates: Requirements 10.2, 11.1, 2.5, 2.6**
		 *
		 * For any duration, recordCacheWrite() on a fresh helper writes one document with
		 * operation "cache-write" and dimensions [["service","operation"]].
		 */
		it("Property: recordCacheWrite() always writes one document with operation 'cache-write'", () => {
			fc.assert(
				fc.property(durationArbitrary, (durationMs) => {
					const helper = newHelper();
					helper.recordCacheWrite(durationMs);
					expectOneDocumentFor("cache-write");
				}),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT_MS);
	});
	describe("recordEndpointRequest writes one document with operation 'endpoint-request'", () => {
		/**
		 * **Validates: Requirements 10.2, 11.1, 2.5, 2.6**
		 *
		 * For any duration and status code, recordEndpointRequest() on a fresh helper writes one
		 * document with operation "endpoint-request" and dimensions [["service","operation"]].
		 */
		it("Property: recordEndpointRequest() always writes one document with operation 'endpoint-request'", () => {
			fc.assert(
				fc.property(durationArbitrary, statusCodeArbitrary, (durationMs, statusCode) => {
					const helper = newHelper();
					helper.recordEndpointRequest(durationMs, statusCode);
					expectOneDocumentFor("endpoint-request");
				}),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT_MS);
	});
	describe("recordColdStart writes one document with operation 'lambda-init'", () => {
		/**
		 * **Validates: Requirements 10.2, 11.1, 2.5, 2.6**
		 *
		 * recordColdStart() on a fresh helper writes one document with operation "lambda-init"
		 * and dimensions [["service","operation"]]. Cold start is recorded once per helper, so
		 * every run creates a fresh helper.
		 */
		it("Property: recordColdStart() always writes one document with operation 'lambda-init'", () => {
			fc.assert(
				fc.property(fc.integer({ min: 1, max: 100 }), (_arbitrary) => {
					const helper = newHelper();
					helper.recordColdStart();
					expectOneDocumentFor("lambda-init");
				}),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT_MS);
	});
	describe("Property 4: Operation dimension of every record method", () => {
		/**
		 * **Validates: Requirements 4.1, 4.3, 11.1, 2.5, 2.6**
		 *
		 * For each of the five record methods, a fresh MetricsHelper writes one document whose
		 * "operation" is the value from a literal map written in this test, with dimensions
		 * [["service","operation"]]. A fresh helper per run keeps recordColdStart() from being a
		 * no-op through its once-only guard.
		 */
		it("Property: each record method writes one document with its expected operation", () => {
			fc.assert(
				fc.property(
					fc.constantFrom(...Object.keys(EXPECTED_OPERATIONS)),
					durationArbitrary,
					statusCodeArbitrary,
					(methodName, durationMs, statusCode) => {
						const helper = newHelper();
						callRecordMethod(helper, methodName, durationMs, statusCode);
						expectOneDocumentFor(EXPECTED_OPERATIONS[methodName]);
					}
				),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT_MS);
	});
	describe("Operation dimension is a default dimension, never added per call", () => {
		/**
		 * **Validates: Requirements 10.2, 11.1, 11.5, 2.5, 2.6**
		 *
		 * For any record method, no Metrics instance's addDimension() or addDimensions() is called.
		 * The spies sit on Object.getPrototypeOf(helper.instance), which reaches the instance of
		 * every operation, and they call through. Each run also asserts that one document with the
		 * expected operation was written, so a run cannot pass because nothing was recorded.
		 */
		it("Property: no instance's addDimension() or addDimensions() is called by any record method", () => {
			const probe = newHelper();
			const prototype = Object.getPrototypeOf(probe.instance);
			const addDimensionSpy = jest.spyOn(prototype, "addDimension");
			const addDimensionsSpy = jest.spyOn(prototype, "addDimensions");
			fc.assert(
				fc.property(
					fc.constantFrom(...Object.keys(EXPECTED_OPERATIONS)),
					durationArbitrary,
					statusCodeArbitrary,
					(methodName, durationMs, statusCode) => {
						const helper = newHelper();
						addDimensionSpy.mockClear();
						addDimensionsSpy.mockClear();
						callRecordMethod(helper, methodName, durationMs, statusCode);
						expect(addDimensionSpy).not.toHaveBeenCalled();
						expect(addDimensionsSpy).not.toHaveBeenCalled();
						expectOneDocumentFor(EXPECTED_OPERATIONS[methodName]);
					}
				),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT_MS);
	});
});
