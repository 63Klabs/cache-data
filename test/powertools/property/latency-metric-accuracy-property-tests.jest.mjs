/**
 * Property 10: Operation Latency Metric Accuracy
 *
 * Property-based tests verifying that for any operation (cache read, cache write,
 * or endpoint request) with a measured duration d > 0, the latency value in the
 * EMF document that is written equals Math.round(d).
 *
 * The tests read the EMF documents that the real @aws-lambda-powertools/metrics writes to
 * process.stdout, through test/powertools/helpers/emf-capture.mjs, instead of spying on the
 * helper's Metrics instance. Each run records through its own fresh helper, which is in Immediate
 * mode (it has not flushed), so one record call writes exactly one document. The expected value
 * comes from Math.round(d) written in this file, not from MetricsHelper.
 *
 * Setup:
 * - Powertools environment variables (including POWERTOOLS_DEV and POWERTOOLS_METRICS_DISABLED,
 *   which change where EMF goes) are saved and cleared
 * - globalThis.awslambda (which holds InvokeStore) is saved
 * - process.stdout.write and process.stderr.write are captured, console.warn and console.info
 *   are silenced
 *
 * Teardown:
 * - process.env, globalThis.awslambda, the PowertoolsInit state and all spies are restored
 *
 * Related Tests:
 * - test/powertools/unit/metrics-helper-tests.jest.mjs
 *
 * **Validates: Requirements 8.3, 8.4, 9.1, 11.1, 11.5, 11.9, 11.10, 2.8**
 *
 * Properties Tested:
 * - For recordCacheHit(d), the document's ReadLatency values equal [Math.round(d)]
 * - For recordCacheMiss(d), the document's ReadLatency values equal [Math.round(d)]
 * - For recordCacheWrite(d), the document's WriteLatency values equal [Math.round(d)]
 * - For recordEndpointRequest(d, statusCode), the document's EndpointLatency values equal [Math.round(d)]
 *
 * @private
 * @module test/powertools/property/latency-metric-accuracy-property-tests
 */
import { describe, it, expect, jest, afterEach, beforeEach } from "@jest/globals";
import fc from "fast-check";
import {
	POWERTOOLS_ENV_VARS,
	saveEnv,
	restoreEnv,
	clearPowertoolsEnv
} from "../helpers/env-helper.mjs";
import { installEmfCapture, valuesOf } from "../helpers/emf-capture.mjs";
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
/** Jest timeout of each property test, in milliseconds. */
const PROPERTY_TIMEOUT_MS = 60000;
describe("Property 10: Operation Latency Metric Accuracy", () => {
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
	 * Assert that the capture holds exactly one document and that its values of one metric equal
	 * Math.round(duration). Math.round() of a positive duration is never -0, and JSON writes 0.
	 *
	 * @param {string} metricName - The latency metric, for example "ReadLatency"
	 * @param {number} duration - The duration given to the record method
	 */
	function expectLatency(metricName, duration) {
		const documents = capture.documents();
		expect(documents).toHaveLength(1);
		expect(valuesOf(documents[0], metricName)).toEqual([Math.round(duration)]);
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
	describe("recordCacheHit latency accuracy", () => {
		/**
		 * **Validates: Requirements 8.3, 11.1, 11.5**
		 *
		 * For any duration d > 0, recordCacheHit(d) writes ReadLatency = Math.round(d).
		 */
		it("Property: recordCacheHit(d) writes ReadLatency equal to Math.round(d)", () => {
			fc.assert(
				fc.property(
					fc.double({ min: 0.001, max: 1_000_000, noNaN: true, noDefaultInfinity: true }),
					(duration) => {
						const helper = newHelper();
						helper.recordCacheHit(duration);
						expectLatency("ReadLatency", duration);
					}
				),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT_MS);
	});
	describe("recordCacheMiss latency accuracy", () => {
		/**
		 * **Validates: Requirements 8.3, 11.1, 11.5**
		 *
		 * For any duration d > 0, recordCacheMiss(d) writes ReadLatency = Math.round(d).
		 */
		it("Property: recordCacheMiss(d) writes ReadLatency equal to Math.round(d)", () => {
			fc.assert(
				fc.property(
					fc.double({ min: 0.001, max: 1_000_000, noNaN: true, noDefaultInfinity: true }),
					(duration) => {
						const helper = newHelper();
						helper.recordCacheMiss(duration);
						expectLatency("ReadLatency", duration);
					}
				),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT_MS);
	});
	describe("recordCacheWrite latency accuracy", () => {
		/**
		 * **Validates: Requirements 8.4, 11.1, 11.5**
		 *
		 * For any duration d > 0, recordCacheWrite(d) writes WriteLatency = Math.round(d).
		 */
		it("Property: recordCacheWrite(d) writes WriteLatency equal to Math.round(d)", () => {
			fc.assert(
				fc.property(
					fc.double({ min: 0.001, max: 1_000_000, noNaN: true, noDefaultInfinity: true }),
					(duration) => {
						const helper = newHelper();
						helper.recordCacheWrite(duration);
						expectLatency("WriteLatency", duration);
					}
				),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT_MS);
	});
	describe("recordEndpointRequest latency accuracy", () => {
		/**
		 * **Validates: Requirements 9.1, 11.1, 11.5**
		 *
		 * For any duration d > 0 and any status code, recordEndpointRequest(d, statusCode)
		 * writes EndpointLatency = Math.round(d).
		 */
		it("Property: recordEndpointRequest(d, statusCode) writes EndpointLatency equal to Math.round(d)", () => {
			fc.assert(
				fc.property(
					fc.double({ min: 0.001, max: 1_000_000, noNaN: true, noDefaultInfinity: true }),
					fc.integer({ min: 100, max: 599 }),
					(duration, statusCode) => {
						const helper = newHelper();
						helper.recordEndpointRequest(duration, statusCode);
						expectLatency("EndpointLatency", duration);
					}
				),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT_MS);
	});
});
