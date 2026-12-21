/**
 * Property 11: Endpoint Error Metric Correctness
 *
 * Property-based tests verifying that MetricsHelper.recordEndpointRequest()
 * writes an EndpointError count metric if and only if the HTTP status code
 * is >= 400. For status codes < 400 (success/redirect), the document holds no
 * EndpointError metric.
 *
 * The tests read the EMF documents that the real @aws-lambda-powertools/metrics writes to
 * process.stdout, through test/powertools/helpers/emf-capture.mjs, instead of spying on the
 * helper's Metrics instance. Each run records through its own fresh helper, which is in Immediate
 * mode (it has not flushed), so one record call writes exactly one document.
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
 * **Validates: Requirements 9.2, 9.4, 11.1, 11.5, 11.9, 11.10, 2.8**
 *
 * Properties Tested:
 * - For any statusCode >= 400, EndpointError IS written with values [1]
 * - For any statusCode < 400, EndpointError is NOT written
 * - EndpointLatency is always written, with values [Math.round(d)], regardless of status code
 *
 * @private
 * @module test/powertools/property/endpoint-error-metric-property-tests
 */
import { describe, it, expect, jest, afterEach, beforeEach } from "@jest/globals";
import fc from "fast-check";
import {
	POWERTOOLS_ENV_VARS,
	saveEnv,
	restoreEnv,
	clearPowertoolsEnv
} from "../helpers/env-helper.mjs";
import { installEmfCapture, valuesOf, metricNamesOf } from "../helpers/emf-capture.mjs";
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
describe("Property 11: Endpoint Error Metric Correctness", () => {
	let envSnapshot;
	let originalAwslambda;
	let capture;
	/**
	 * Record one endpoint request through a fresh helper and return the one document written.
	 *
	 * @param {number} duration - Duration in milliseconds
	 * @param {number} statusCode - HTTP status code
	 * @returns {Object} The parsed EMF document
	 */
	function recordAndReadDocument(duration, statusCode) {
		const helper = new MetricsHelper("TestNamespace", "test-service");
		expect(helper.isActive).toBe(true);
		capture.clear();
		helper.recordEndpointRequest(duration, statusCode);
		const documents = capture.documents();
		expect(documents).toHaveLength(1);
		return documents[0];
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
	describe("EndpointError written for error status codes (>= 400)", () => {
		/**
		 * **Validates: Requirements 9.2, 9.4, 11.1, 11.5**
		 *
		 * For any endpoint request that completes with HTTP status code >= 400,
		 * an EndpointError count metric with value 1 SHALL be written.
		 */
		it("Property: recordEndpointRequest(d, statusCode) writes EndpointError when statusCode >= 400", () => {
			fc.assert(
				fc.property(
					fc.double({ min: 0.1, max: 10000, noNaN: true }),
					fc.integer({ min: 400, max: 599 }),
					(duration, statusCode) => {
						const document = recordAndReadDocument(duration, statusCode);
						expect(valuesOf(document, "EndpointError")).toEqual([1]);
						expect(metricNamesOf(document).filter((name) => name === "EndpointError")).toHaveLength(1);
					}
				),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT_MS);
	});
	describe("EndpointError NOT written for success status codes (< 400)", () => {
		/**
		 * **Validates: Requirements 9.2, 9.4, 11.1, 11.5**
		 *
		 * For any endpoint request that completes with HTTP status code < 400
		 * (1xx, 2xx or 3xx), no EndpointError count metric SHALL be written.
		 */
		it("Property: recordEndpointRequest(d, statusCode) does NOT write EndpointError when statusCode < 400", () => {
			fc.assert(
				fc.property(
					fc.double({ min: 0.1, max: 10000, noNaN: true }),
					fc.integer({ min: 100, max: 399 }),
					(duration, statusCode) => {
						const document = recordAndReadDocument(duration, statusCode);
						expect(valuesOf(document, "EndpointError")).toEqual([]);
						expect(metricNamesOf(document)).not.toContain("EndpointError");
					}
				),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT_MS);
	});
	describe("EndpointLatency always written regardless of status code", () => {
		/**
		 * **Validates: Requirements 9.2, 9.4, 11.1, 11.5**
		 *
		 * For any endpoint request, EndpointLatency is always written, with the value
		 * Math.round(d), regardless of whether the status code indicates success or error.
		 */
		it("Property: recordEndpointRequest(d, statusCode) always writes EndpointLatency", () => {
			fc.assert(
				fc.property(
					fc.double({ min: 0.1, max: 10000, noNaN: true }),
					fc.integer({ min: 100, max: 599 }),
					(duration, statusCode) => {
						const document = recordAndReadDocument(duration, statusCode);
						expect(valuesOf(document, "EndpointLatency")).toEqual([Math.round(duration)]);
						expect(metricNamesOf(document).filter((name) => name === "EndpointLatency")).toHaveLength(1);
					}
				),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT_MS);
	});
});
