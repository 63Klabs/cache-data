/**
 * Property 9: Cache Hit/Miss Metric Exclusivity
 *
 * Property-based tests verifying that for any cache read operation when Metrics
 * is active, exactly one of CacheHit or CacheMiss is written (never both, never
 * neither). CacheHit is written when recordCacheHit(duration) is called; CacheMiss
 * is written when recordCacheMiss(duration) is called.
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
 * **Validates: Requirements 8.1, 8.2, 11.1, 11.5, 11.9, 11.10, 2.8**
 *
 * Properties Tested:
 * - When recordCacheHit(duration) is called, CacheHit is written but NOT CacheMiss
 * - When recordCacheMiss(duration) is called, CacheMiss is written but NOT CacheHit
 * - For any positive duration, exactly one of CacheHit or CacheMiss is written per call
 *
 * @private
 * @module test/powertools/property/cache-hit-miss-exclusivity-property-tests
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
describe("Property 9: Cache Hit/Miss Metric Exclusivity", () => {
	let envSnapshot;
	let originalAwslambda;
	let capture;
	/**
	 * Record one cache read through a fresh helper and return the one document written.
	 *
	 * @param {boolean} isHit - True to call recordCacheHit(), false to call recordCacheMiss()
	 * @param {number} duration - Duration in milliseconds
	 * @returns {Object} The parsed EMF document
	 */
	function recordAndReadDocument(isHit, duration) {
		const helper = new MetricsHelper("TestNamespace", "test-service");
		expect(helper.isActive).toBe(true);
		capture.clear();
		if (isHit) {
			helper.recordCacheHit(duration);
		} else {
			helper.recordCacheMiss(duration);
		}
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
	describe("CacheHit exclusivity", () => {
		/**
		 * **Validates: Requirements 8.1, 8.2, 11.1, 11.5**
		 *
		 * When recordCacheHit(duration) is called, CacheHit is written but NOT CacheMiss.
		 */
		it("Property: recordCacheHit writes CacheHit but NOT CacheMiss for any positive duration", () => {
			fc.assert(
				fc.property(
					fc.double({ min: 0.001, max: 100000, noNaN: true, noDefaultInfinity: true }),
					(duration) => {
						const document = recordAndReadDocument(true, duration);
						// CacheHit MUST be written
						expect(valuesOf(document, "CacheHit")).toEqual([1]);
						expect(metricNamesOf(document)).toContain("CacheHit");
						// CacheMiss MUST NOT be written
						expect(valuesOf(document, "CacheMiss")).toEqual([]);
						expect(metricNamesOf(document)).not.toContain("CacheMiss");
					}
				),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT_MS);
	});
	describe("CacheMiss exclusivity", () => {
		/**
		 * **Validates: Requirements 8.1, 8.2, 11.1, 11.5**
		 *
		 * When recordCacheMiss(duration) is called, CacheMiss is written but NOT CacheHit.
		 */
		it("Property: recordCacheMiss writes CacheMiss but NOT CacheHit for any positive duration", () => {
			fc.assert(
				fc.property(
					fc.double({ min: 0.001, max: 100000, noNaN: true, noDefaultInfinity: true }),
					(duration) => {
						const document = recordAndReadDocument(false, duration);
						// CacheMiss MUST be written
						expect(valuesOf(document, "CacheMiss")).toEqual([1]);
						expect(metricNamesOf(document)).toContain("CacheMiss");
						// CacheHit MUST NOT be written
						expect(valuesOf(document, "CacheHit")).toEqual([]);
						expect(metricNamesOf(document)).not.toContain("CacheHit");
					}
				),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT_MS);
	});
	describe("Exactly one of CacheHit or CacheMiss per call", () => {
		/**
		 * **Validates: Requirements 8.1, 8.2, 11.1, 11.5**
		 *
		 * For any positive duration and any cache read method (hit or miss),
		 * exactly one of CacheHit or CacheMiss is written per call, never both,
		 * never neither.
		 */
		it("Property: exactly one of CacheHit or CacheMiss is written per cache read call", () => {
			fc.assert(
				fc.property(
					fc.double({ min: 0.001, max: 100000, noNaN: true, noDefaultInfinity: true }),
					fc.boolean(),
					(duration, isHit) => {
						const document = recordAndReadDocument(isHit, duration);
						// Count CacheHit and CacheMiss metrics in the directive and values in the document
						const metricNames = metricNamesOf(document);
						const cacheHitCount = metricNames.filter((name) => name === "CacheHit").length;
						const cacheMissCount = metricNames.filter((name) => name === "CacheMiss").length;
						// Exactly one of CacheHit or CacheMiss must be written
						expect(cacheHitCount + cacheMissCount).toBe(1);
						expect(valuesOf(document, "CacheHit").length + valuesOf(document, "CacheMiss").length).toBe(1);
						// Verify the correct one was written
						if (isHit) {
							expect(cacheHitCount).toBe(1);
							expect(cacheMissCount).toBe(0);
						} else {
							expect(cacheHitCount).toBe(0);
							expect(cacheMissCount).toBe(1);
						}
					}
				),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT_MS);
	});
});
