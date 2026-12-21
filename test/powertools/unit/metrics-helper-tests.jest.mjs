/**
 * Unit tests for MetricsHelper module.
 *
 * Test: MetricsHelper record, flush and error behavior
 *
 * Purpose: Verify cache hit/miss/write metric emission, endpoint request metrics, cold start
 * recording (once per helper, operation dimension "lambda-init"), flush behavior, no-op behavior
 * when Metrics is not available, and error swallowing during emission. The record-method cases read
 * the EMF documents that the real @aws-lambda-powertools/metrics writes to process.stdout, through
 * test/powertools/helpers/emf-capture.mjs, instead of spying on the helper's Metrics instance.
 *
 * Setup:
 * - Powertools environment variables (including POWERTOOLS_DEV and POWERTOOLS_METRICS_DISABLED,
 *   which change where EMF goes) are saved and cleared
 * - globalThis.awslambda (which holds InvokeStore) is saved
 * - process.stdout.write and process.stderr.write are captured, console.warn and console.info
 *   are silenced with spies and read as the source of warnings
 * - Every case that asserts when documents are written creates its own helper
 * - Failures are injected on Object.getPrototypeOf(helper.instance), which reaches the Metrics
 *   instance of every operation
 *
 * Teardown:
 * - process.env, globalThis.awslambda, the PowertoolsInit state and all spies are restored
 *
 * Known Issues:
 * - Some cases fail against the Baseline (a MetricsHelper that has one Metrics instance and calls
 *   addDimension()). They pass once the helper holds one instance per operation.
 *
 * Related Tests:
 * - test/powertools/unit/metrics-batching-unit-tests.jest.mjs
 * - test/powertools/unit/flush-metrics-tests.jest.mjs
 *
 * Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 9.1, 9.2, 9.3, 9.4, 10.1, 10.2, 10.3, 10.4
 * Spec 1-4-2-powertools-metrics-coldstart-is-recorded-only-on: 2.6, 4.1, 4.2, 6.1, 6.2, 6.3, 6.4, 8.1, 11.1, 11.2, 11.12
 * Spec 1-4-2-powertools-metrics-one-emf-document-is-written: 11.1, 11.5, 11.12
 */

import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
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

const EMPTY_STORE_LINE = "No application metrics to publish";

/**
 * Unit of one metric in the CloudWatchMetrics directive of a document.
 *
 * @param {Object} document - A parsed EMF document
 * @param {string} name - The metric name
 * @returns {string|undefined} The unit, or undefined when the metric is not listed
 */
function unitOf(document, name) {
	const entry = document?._aws?.CloudWatchMetrics?.[0]?.Metrics?.find((metric) => metric.Name === name);
	return entry?.Unit;
}

describe("MetricsHelper", () => {
	let envSnapshot;
	let originalAwslambda;
	let capture;
	let warnSpy;

	/**
	 * Warnings written with console.warn, as strings.
	 *
	 * @returns {string[]} The first argument of each console.warn call
	 */
	function warnings() {
		return warnSpy.mock.calls.map((args) => String(args[0]));
	}

	/**
	 * Create a helper that has written nothing yet, with a clean capture. A first flush() on it turns
	 * batching on when `afterFirstFlush` is true.
	 *
	 * @param {Object} [options] - Options
	 * @param {boolean} [options.afterFirstFlush=false] - Call flush() once, so the helper is in Batched mode
	 * @returns {Object} A new MetricsHelper
	 */
	function newHelper({ afterFirstFlush = false } = {}) {
		const helper = new MetricsHelper("TestNamespace", "test-service");
		expect(helper.isActive).toBe(true);
		if (afterFirstFlush) {
			helper.flush();
		}
		capture.clear();
		warnSpy.mockClear();
		return helper;
	}

	/**
	 * Create an inactive helper (invalid namespace) and clear the warning spy.
	 *
	 * @returns {Object} An inactive MetricsHelper
	 */
	function newInactiveHelper() {
		const helper = new MetricsHelper("", "");
		expect(helper.isActive).toBe(false);
		capture.clear();
		warnSpy.mockClear();
		return helper;
	}

	/**
	 * Make publishStoredMetrics of every Metrics instance throw when the instance holds stored metrics
	 * of one operation. The spy reads the operation with serializeMetrics() only when the store is
	 * not empty, and otherwise calls the original.
	 *
	 * @param {Object} helper - A MetricsHelper
	 * @param {string|null} operation - The operation that fails, or null for every operation
	 * @returns {Object} The Jest spy
	 */
	function failPublish(helper, operation) {
		const proto = Object.getPrototypeOf(helper.instance);
		const original = proto.publishStoredMetrics;
		return jest.spyOn(proto, "publishStoredMetrics").mockImplementation(function () {
			if (this.hasStoredMetrics() && (operation === null || this.serializeMetrics().operation === operation)) {
				throw new Error("Flush exploded");
			}
			return original.call(this);
		});
	}

	/**
	 * Make hasStoredMetrics of every Metrics instance throw when the instance holds stored metrics of
	 * one operation. The spy reads the operation with serializeMetrics() only when the store is not empty.
	 *
	 * @param {Object} helper - A MetricsHelper
	 * @param {string} operation - The operation that fails
	 * @returns {Object} The Jest spy
	 */
	function failHasStored(helper, operation) {
		const proto = Object.getPrototypeOf(helper.instance);
		const original = proto.hasStoredMetrics;
		return jest.spyOn(proto, "hasStoredMetrics").mockImplementation(function () {
			const stored = original.call(this);
			if (stored && this.serializeMetrics().operation === operation) {
				throw new Error("Check exploded");
			}
			return stored;
		});
	}

	beforeEach(() => {
		envSnapshot = saveEnv(ENV_NAMES);
		clearPowertoolsEnv(ENV_NAMES);
		originalAwslambda = { present: "awslambda" in globalThis, value: globalThis.awslambda };
		resetForTesting();
		warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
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

	describe("Constructor and isActive", () => {

		it("should create an active helper when @aws-lambda-powertools/metrics is available", () => {
			const helper = new MetricsHelper("TestNamespace", "test-service");
			expect(helper.isActive).toBe(true);
		});

		it("isActive should return true when Metrics is available", () => {
			const helper = new MetricsHelper("CacheData", "my-service");
			expect(helper.isActive).toBe(true);
		});

		it("should create an inactive helper when namespace is invalid (empty string)", () => {
			const helper = new MetricsHelper("", "");
			expect(helper.isActive).toBe(false);
		});

		it("should create an inactive helper when namespace contains invalid characters", () => {
			const helper = new MetricsHelper("invalid namespace!", "test-service");
			expect(helper.isActive).toBe(false);
		});
	});

	describe("instance getter", () => {

		it("should return the Metrics instance when active", () => {
			const helper = new MetricsHelper("TestNamespace", "test-service");
			expect(helper.instance).not.toBe(null);
			expect(helper.instance).toBeDefined();
		});

		it("should return an object with Metrics methods", () => {
			const helper = new MetricsHelper("TestNamespace", "test-service");
			const metrics = helper.instance;
			expect(typeof metrics.addMetric).toBe("function");
			expect(typeof metrics.publishStoredMetrics).toBe("function");
			expect(typeof metrics.serializeMetrics).toBe("function");
		});

		it("should return the lambda-init instance", () => {
			const helper = new MetricsHelper("TestNamespace", "test-service");

			helper.instance.addMetric("ExampleProbe", "Count", 1);

			expect(helper.instance.serializeMetrics().operation).toBe("lambda-init");
			helper.instance.clearMetrics();
		});

		it("should return null when the helper is not active", () => {
			const helper = newInactiveHelper();
			expect(helper.instance).toBe(null);
		});
	});

	describe("recordCacheHit(duration)", () => {

		it("should emit CacheHit count and ReadLatency metrics in one cache-read document", () => {
			const helper = newHelper();

			helper.recordCacheHit(45.7);

			const docs = capture.documents();
			expect(docs).toHaveLength(1);
			expect(docs[0].operation).toBe("cache-read");
			expect(metricNamesOf(docs[0]).sort()).toEqual(["CacheHit", "ReadLatency"]);
			expect(valuesOf(docs[0], "CacheHit")).toEqual([1]);
			expect(valuesOf(docs[0], "ReadLatency")).toEqual([46]);
			expect(unitOf(docs[0], "CacheHit")).toBe("Count");
			expect(unitOf(docs[0], "ReadLatency")).toBe("Milliseconds");
		});

		it("should round duration to nearest integer", () => {
			const helper = newHelper();

			helper.recordCacheHit(12.3);

			const [doc] = capture.documents();
			expect(valuesOf(doc, "ReadLatency")).toEqual([12]);
		});
	});

	describe("recordCacheMiss(duration)", () => {

		it("should emit CacheMiss count and ReadLatency metrics in one cache-read document", () => {
			const helper = newHelper();

			helper.recordCacheMiss(100.9);

			const docs = capture.documents();
			expect(docs).toHaveLength(1);
			expect(docs[0].operation).toBe("cache-read");
			expect(metricNamesOf(docs[0]).sort()).toEqual(["CacheMiss", "ReadLatency"]);
			expect(valuesOf(docs[0], "CacheMiss")).toEqual([1]);
			expect(valuesOf(docs[0], "ReadLatency")).toEqual([101]);
			expect(unitOf(docs[0], "CacheMiss")).toBe("Count");
			expect(unitOf(docs[0], "ReadLatency")).toBe("Milliseconds");
		});
	});

	describe("recordCacheWrite(duration)", () => {

		it("should emit WriteLatency metric in one cache-write document", () => {
			const helper = newHelper();

			helper.recordCacheWrite(78.2);

			const docs = capture.documents();
			expect(docs).toHaveLength(1);
			expect(docs[0].operation).toBe("cache-write");
			expect(metricNamesOf(docs[0])).toEqual(["WriteLatency"]);
			expect(valuesOf(docs[0], "WriteLatency")).toEqual([78]);
			expect(unitOf(docs[0], "WriteLatency")).toBe("Milliseconds");
		});
	});

	describe("recordEndpointRequest(duration, statusCode)", () => {

		it.each([
			[200, 120],
			[301, 50],
			[399, 80]
		])("should emit EndpointLatency only for status %i (no error)", (statusCode, duration) => {
			const helper = newHelper();

			helper.recordEndpointRequest(duration, statusCode);

			const docs = capture.documents();
			expect(docs).toHaveLength(1);
			expect(docs[0].operation).toBe("endpoint-request");
			expect(metricNamesOf(docs[0])).toEqual(["EndpointLatency"]);
			expect(valuesOf(docs[0], "EndpointLatency")).toEqual([duration]);
			expect(valuesOf(docs[0], "EndpointError")).toEqual([]);
			expect(unitOf(docs[0], "EndpointLatency")).toBe("Milliseconds");
		});

		it.each([
			[400, 200],
			[500, 500],
			[503, 1000]
		])("should emit EndpointLatency and EndpointError for status %i", (statusCode, duration) => {
			const helper = newHelper();

			helper.recordEndpointRequest(duration, statusCode);

			const docs = capture.documents();
			expect(docs).toHaveLength(1);
			expect(docs[0].operation).toBe("endpoint-request");
			expect(metricNamesOf(docs[0]).sort()).toEqual(["EndpointError", "EndpointLatency"]);
			expect(valuesOf(docs[0], "EndpointLatency")).toEqual([duration]);
			expect(valuesOf(docs[0], "EndpointError")).toEqual([1]);
			expect(unitOf(docs[0], "EndpointError")).toBe("Count");
		});
	});

	describe("recordColdStart()", () => {

		it("should emit ColdStart count once, in one lambda-init document", () => {
			const helper = newHelper();

			helper.recordColdStart();

			const docs = capture.documents();
			expect(docs).toHaveLength(1);
			expect(docs[0].operation).toBe("lambda-init");
			expect(metricNamesOf(docs[0])).toEqual(["ColdStart"]);
			expect(valuesOf(docs[0], "ColdStart")).toEqual([1]);
			expect(unitOf(docs[0], "ColdStart")).toBe("Count");
		});

		it("should be a no-op on second call", () => {
			const helper = newHelper();

			helper.recordColdStart();
			capture.clear();

			helper.recordColdStart();

			expect(capture.documents()).toHaveLength(0);
		});

		it("should write one lambda-init document on the first call only", () => {
			const helper = newHelper();

			helper.recordColdStart();
			helper.recordColdStart();
			helper.recordColdStart();

			const docs = capture.documents();
			expect(docs).toHaveLength(1);
			expect(valuesOf(docs[0], "ColdStart")).toEqual([1]);
		});

		it("should serialize one ColdStart document with dimensions service and operation only", () => {
			const helper = new MetricsHelper("TestNamespace", "example-service");
			capture.clear();

			helper.recordColdStart();

			const docs = capture.documents();
			expect(docs).toHaveLength(1);
			const document = docs[0];
			const directive = document._aws.CloudWatchMetrics[0];
			expect(directive.Namespace).toBe("TestNamespace");
			expect(directive.Dimensions).toEqual([["service", "operation"]]);
			expect(directive.Metrics).toEqual([{ Name: "ColdStart", Unit: "Count" }]);
			expect(document.service).toBe("example-service");
			expect(document.operation).toBe("lambda-init");
			expect(document.ColdStart).toBe(1);
			expect(JSON.stringify(document)).not.toContain("endpoint-request");
		});

		it("should do nothing and not throw when the helper is not active", () => {
			const helper = newInactiveHelper();

			expect(() => helper.recordColdStart()).not.toThrow();
			expect(() => helper.recordColdStart()).not.toThrow();

			// No Metrics instance exists, so nothing can be written and nothing is warned
			expect(warnSpy).not.toHaveBeenCalled();
			expect(capture.documents()).toHaveLength(0);
			expect(helper.instance).toBe(null);
		});

		it("should warn once and not throw when addMetric throws, and not retry on a later call", () => {
			const helper = newHelper();
			const addMetricSpy = jest.spyOn(Object.getPrototypeOf(helper.instance), "addMetric").mockImplementation(() => {
				throw new Error("example emit failure");
			});

			expect(() => helper.recordColdStart()).not.toThrow();

			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(String(warnSpy.mock.calls[0][0])).toContain("MetricsHelper._emit failed: example emit failure");

			expect(() => helper.recordColdStart()).not.toThrow();

			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(addMetricSpy).toHaveBeenCalledTimes(1);
			expect(capture.documents()).toHaveLength(0);
		});

		it("should not have markWarm() and should take no parameters", () => {
			const helper = new MetricsHelper("TestNamespace", "test-service");

			expect(typeof helper.markWarm).toBe("undefined");
			expect(helper.recordColdStart.length).toBe(0);
		});

		it("should have no markWarm, no #coldStart field and the lambda-init value in the source", () => {
			const sourcePath = fileURLToPath(new URL("../../../src/lib/utils/MetricsHelper.js", import.meta.url));
			const source = readFileSync(sourcePath, "utf8");

			expect(source).not.toContain("markWarm");
			// #coldStartRecorded stays, so match the removed field name followed by a space or "="
			expect(source).not.toContain("#coldStart ");
			expect(source).not.toContain("#coldStart=");
			expect(source).toContain("\"lambda-init\"");
		});
	});

	describe("flush()", () => {

		it("should publish the stored values of an operation after the first flush", () => {
			const helper = newHelper({ afterFirstFlush: true });
			const publishSpy = jest.spyOn(Object.getPrototypeOf(helper.instance), "publishStoredMetrics");

			helper.recordCacheHit(10);
			expect(capture.documents()).toHaveLength(0);

			helper.flush();

			expect(publishSpy).toHaveBeenCalledTimes(1);
			const docs = capture.documents();
			expect(docs).toHaveLength(1);
			expect(docs[0].operation).toBe("cache-read");
			expect(valuesOf(docs[0], "CacheHit")).toEqual([1]);
			expect(valuesOf(docs[0], "ReadLatency")).toEqual([10]);
		});

		it("should handle errors gracefully (never throws)", () => {
			const helper = newHelper({ afterFirstFlush: true });
			helper.recordCacheHit(10);
			failPublish(helper, null);

			expect(() => helper.flush()).not.toThrow();
			expect(warnSpy).toHaveBeenCalled();
			expect(warnings()[0]).toContain("MetricsHelper.flush failed");
		});

		it("should call publishStoredMetrics() once when the store holds one metric", () => {
			const helper = newHelper({ afterFirstFlush: true });
			helper.recordCacheWrite(7);
			const publishSpy = jest.spyOn(Object.getPrototypeOf(helper.instance), "publishStoredMetrics");

			helper.flush();

			expect(publishSpy).toHaveBeenCalledTimes(1);
			expect(warnSpy).not.toHaveBeenCalled();
			expect(capture.documents()).toHaveLength(1);
		});

		it("should not call publishStoredMetrics() when the store is empty", () => {
			const helper = newHelper({ afterFirstFlush: true });
			const publishSpy = jest.spyOn(Object.getPrototypeOf(helper.instance), "publishStoredMetrics");

			expect(() => helper.flush()).not.toThrow();

			expect(publishSpy).not.toHaveBeenCalled();
			expect(warnSpy).not.toHaveBeenCalled();
			expect(capture.documents()).toHaveLength(0);
			expect(capture.stderrLines().join("\n")).not.toContain(EMPTY_STORE_LINE);
		});

		it("should warn once and not publish that operation when hasStoredMetrics() throws", () => {
			const helper = newHelper({ afterFirstFlush: true });
			helper.recordCacheHit(10);
			failHasStored(helper, "cache-read");
			const publishSpy = jest.spyOn(Object.getPrototypeOf(helper.instance), "publishStoredMetrics");

			expect(() => helper.flush()).not.toThrow();

			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(warnings()[0]).toContain("MetricsHelper.flush failed");
			expect(warnings()[0]).toContain("Check exploded");
			expect(publishSpy).not.toHaveBeenCalled();
			expect(capture.documents()).toHaveLength(0);
		});

		it("should warn once and still publish the other operations when publishStoredMetrics() throws for one", () => {
			const helper = newHelper({ afterFirstFlush: true });
			helper.recordCacheHit(10);
			helper.recordCacheWrite(20);
			failPublish(helper, "cache-read");

			expect(() => helper.flush()).not.toThrow();

			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(warnings()[0]).toContain("MetricsHelper.flush failed");
			expect(warnings()[0]).toContain("Flush exploded");
			expect(capture.documents().map((doc) => doc.operation)).toEqual(["cache-write"]);
		});
	});

	describe("No-op behavior when helper is not active", () => {

		it("all methods are no-ops when helper is not active", () => {
			// Create an inactive helper by providing an invalid namespace
			const helper = newInactiveHelper();

			// None of these should throw
			expect(() => helper.recordCacheHit(10)).not.toThrow();
			expect(() => helper.recordCacheMiss(20)).not.toThrow();
			expect(() => helper.recordCacheWrite(30)).not.toThrow();
			expect(() => helper.recordEndpointRequest(40, 200)).not.toThrow();
			expect(() => helper.recordEndpointRequest(50, 500)).not.toThrow();
			expect(() => helper.recordColdStart()).not.toThrow();
			expect(() => helper.flush()).not.toThrow();

			expect(capture.documents()).toHaveLength(0);
			expect(warnSpy).not.toHaveBeenCalled();
		});

		it("flush is a no-op when helper is not active", () => {
			const helper = newInactiveHelper();

			expect(() => helper.flush()).not.toThrow();
			expect(capture.documents()).toHaveLength(0);
			expect(capture.stderrLines()).toHaveLength(0);
		});
	});

	describe("_emit() gives each operation its own instance", () => {

		it("should pass fn an instance whose documents carry the operation, and publish once", () => {
			const helper = newHelper();
			const publishSpy = jest.spyOn(Object.getPrototypeOf(helper.instance), "publishStoredMetrics");
			const fn = jest.fn((m) => {
				m.addMetric("TestMetric", "Count", 1);
			});

			helper._emit("cache-read", fn);

			expect(fn).toHaveBeenCalledTimes(1);
			expect(typeof fn.mock.calls[0][0].addMetric).toBe("function");
			expect(publishSpy).toHaveBeenCalledTimes(1);
			const docs = capture.documents();
			expect(docs).toHaveLength(1);
			expect(docs[0].operation).toBe("cache-read");
			expect(valuesOf(docs[0], "TestMetric")).toEqual([1]);
		});

		it("should write one document per operation, each with its own operation", () => {
			const helper = newHelper();

			helper._emit("cache-read", (m) => m.addMetric("TestMetric", "Count", 1));
			helper._emit("cache-write", (m) => m.addMetric("TestMetric", "Count", 2));

			const docs = capture.documents();
			expect(docs.map((doc) => doc.operation)).toEqual(["cache-read", "cache-write"]);
			expect(valuesOf(docs[0], "TestMetric")).toEqual([1]);
			expect(valuesOf(docs[1], "TestMetric")).toEqual([2]);
		});

		it("should warn once, call nothing and record nothing for an unknown operation", () => {
			const helper = newHelper();
			const fn = jest.fn();

			expect(() => helper._emit("custom-operation", fn)).not.toThrow();

			expect(fn).not.toHaveBeenCalled();
			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(warnings()[0]).toContain("MetricsHelper._emit failed");
			expect(warnings()[0]).toContain("unknown operation");
			expect(capture.documents()).toHaveLength(0);

			// Nothing was stored, so a flush writes nothing either
			helper.flush();
			expect(capture.documents()).toHaveLength(0);
		});

		it("should be a no-op when helper is not active", () => {
			const helper = newInactiveHelper();

			const fnSpy = jest.fn();
			helper._emit("cache-read", fnSpy);

			expect(fnSpy).not.toHaveBeenCalled();
			expect(capture.documents()).toHaveLength(0);
		});
	});

	describe("Error during emission is caught and logged", () => {

		it("should catch errors from addMetric and log a warning", () => {
			const helper = newHelper();
			jest.spyOn(Object.getPrototypeOf(helper.instance), "addMetric").mockImplementation(() => {
				throw new Error("addMetric failed");
			});

			expect(() => helper.recordCacheMiss(20)).not.toThrow();

			expect(warnSpy).toHaveBeenCalled();
			expect(warnings()[0]).toContain("MetricsHelper._emit failed: addMetric failed");
			expect(capture.documents()).toHaveLength(0);
		});

		it("should drop the rest of the call and publish the earlier value when addMetric throws on the second metric", () => {
			const helper = newHelper();
			const proto = Object.getPrototypeOf(helper.instance);
			const original = proto.addMetric;
			let callCount = 0;
			jest.spyOn(proto, "addMetric").mockImplementation(function (...args) {
				callCount += 1;
				if (callCount === 2) {
					throw new Error("second addMetric failed");
				}
				return original.apply(this, args);
			});

			expect(() => helper.recordCacheMiss(20)).not.toThrow();

			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(warnings()[0]).toContain("second addMetric failed");
			const docs = capture.documents();
			expect(docs).toHaveLength(1);
			expect(docs[0].operation).toBe("cache-read");
			expect(valuesOf(docs[0], "CacheMiss")).toEqual([1]);
			expect(valuesOf(docs[0], "ReadLatency")).toEqual([]);
		});

		it("should catch errors from publishStoredMetrics in _emit and log a warning", () => {
			const helper = newHelper();
			jest.spyOn(Object.getPrototypeOf(helper.instance), "publishStoredMetrics").mockImplementation(() => {
				throw new Error("publish failed");
			});

			expect(() => helper.recordCacheWrite(30)).not.toThrow();

			expect(warnSpy).toHaveBeenCalled();
			expect(warnings()[0]).toContain("MetricsHelper._emit failed: publish failed");
		});

		it("should never propagate exceptions to the caller", () => {
			const helper = newHelper();

			// Make everything throw
			jest.spyOn(Object.getPrototypeOf(helper.instance), "addMetric").mockImplementation(() => {
				throw new TypeError("type error");
			});

			expect(() => helper.recordCacheHit(1)).not.toThrow();
			expect(() => helper.recordCacheMiss(2)).not.toThrow();
			expect(() => helper.recordCacheWrite(3)).not.toThrow();
			expect(() => helper.recordEndpointRequest(4, 200)).not.toThrow();
			expect(() => helper.recordEndpointRequest(5, 500)).not.toThrow();
			expect(() => helper.recordColdStart()).not.toThrow();
			expect(() => helper.flush()).not.toThrow();
		});
	});
});
