/**
 * Unit tests for the Immediate and Batched publishing modes of MetricsHelper.
 *
 * Test: One EMF document per operation
 *
 * Purpose: Verify that MetricsHelper holds one Powertools Metrics instance per `operation`
 * value, publishes at every record call until the first flush(), batches from then on, and
 * always publishes at once under Multi-concurrency (AWS_LAMBDA_MAX_CONCURRENCY set). The tests
 * read the EMF documents that the real @aws-lambda-powertools/metrics writes to process.stdout,
 * through test/powertools/helpers/emf-capture.mjs.
 *
 * Setup:
 * - Powertools environment variables (including POWERTOOLS_DEV and POWERTOOLS_METRICS_DISABLED,
 *   which change where EMF goes) are saved and cleared
 * - globalThis.awslambda (which holds InvokeStore) is saved
 * - process.stdout.write and process.stderr.write are captured, console.warn and console.info
 *   are silenced with spies and read as the source of warnings
 * - Every case that asserts when documents are written creates its own helper
 *
 * Teardown:
 * - process.env, globalThis.awslambda, the PowertoolsInit state and all spies are restored
 *
 * Known Issues:
 * - Some cases fail against the Baseline (a MetricsHelper that publishes at every record call
 *   and calls addDimension()). They pass once the helper holds one instance per operation.
 *
 * Related Tests:
 * - test/powertools/unit/metrics-helper-tests.jest.mjs
 * - test/powertools/unit/flush-metrics-tests.jest.mjs
 * - test/powertools/property/metrics-batching-property-tests.jest.mjs
 *
 * **Validates: Requirements 11.2, 11.3, 11.4, 11.5, 11.12, 2.2, 2.3, 2.5, 2.7, 3.1, 3.2, 3.3, 3.4,
 * 3.5, 3.6, 3.7, 4.1, 4.2, 4.6, 4.7, 4.8, 5.1, 5.2, 5.3, 5.4, 6.2, 7.1, 7.2, 7.3, 7.4, 8.2**
 */
import { describe, it, expect, beforeEach, afterEach, jest } from "@jest/globals";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
	POWERTOOLS_ENV_VARS,
	saveEnv,
	restoreEnv,
	clearPowertoolsEnv
} from "../helpers/env-helper.mjs";
import { installEmfCapture, valuesOf, metricNamesOf } from "../helpers/emf-capture.mjs";

const MetricsHelperModule = await import("../../../src/lib/utils/MetricsHelper.js");
const PowertoolsInitModule = await import("../../../src/lib/tools/PowertoolsInit.js");

const { MetricsHelper, TestHarness: MetricsTestHarness } = MetricsHelperModule.default || MetricsHelperModule;
const { initPowertools, getMetricsHelper, flushMetrics, TestHarness: InitTestHarness } = PowertoolsInitModule.default || PowertoolsInitModule;

const { NAMESPACE_MAX_LENGTH, isMultiConcurrency } = MetricsTestHarness.getInternals();
const { resetForTesting } = InitTestHarness.getInternals();

const METRICS_HELPER_PATH = fileURLToPath(new URL("../../../src/lib/utils/MetricsHelper.js", import.meta.url));

/**
 * Environment variables that the tests save, clear and restore. POWERTOOLS_DEV makes Powertools write
 * through the global console, and POWERTOOLS_METRICS_DISABLED stops it writing.
 * @type {string[]}
 */
const ENV_NAMES = [...POWERTOOLS_ENV_VARS, "POWERTOOLS_DEV", "POWERTOOLS_METRICS_DISABLED"];

const DIMENSIONS = [["service", "operation"]];
const EMPTY_STORE_LINE = "No application metrics to publish";

describe("MetricsHelper Immediate and Batched modes", () => {
	let envSnapshot;
	let originalEnvObject;
	let originalAwslambda;
	let capture;
	let warnSpy;
	let infoSpy;

	/**
	 * Create a helper with the namespace and service name the tests use.
	 *
	 * @param {string} [namespace="ExampleNamespace"] - Namespace
	 * @param {string} [serviceName="example-service"] - Service name
	 * @returns {Object} A new MetricsHelper
	 */
	function newHelper(namespace = "ExampleNamespace", serviceName = "example-service") {
		return new MetricsHelper(namespace, serviceName);
	}

	/**
	 * Install the fake InvokeStore that lets Powertools create a Metrics instance while
	 * AWS_LAMBDA_MAX_CONCURRENCY is set outside Lambda.
	 */
	function installFakeInvokeStore() {
		globalThis.awslambda = { ...globalThis.awslambda, InvokeStore: { hasContext: () => false } };
	}

	/**
	 * Remove InvokeStore from globalThis.awslambda, so that Powertools throws
	 * `InvokeStore is not available` while AWS_LAMBDA_MAX_CONCURRENCY is set.
	 */
	function removeInvokeStore() {
		if (globalThis.awslambda) {
			const { InvokeStore, ...rest } = globalThis.awslambda;
			globalThis.awslambda = rest;
		}
	}

	/**
	 * Warnings written with console.warn, as strings.
	 *
	 * @returns {string[]} The first argument of each console.warn call
	 */
	function warnings() {
		return warnSpy.mock.calls.map((args) => String(args[0]));
	}

	/**
	 * Operations of the captured documents, in write order.
	 *
	 * @returns {string[]} The `operation` value of each document
	 */
	function writtenOperations() {
		return capture.documents().map((doc) => doc.operation);
	}

	/**
	 * Spy on publishStoredMetrics of every Metrics instance so that it throws for one operation.
	 * The spy reads the operation with serializeMetrics() only when the store is not empty, and
	 * otherwise calls the original.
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
				throw new Error(`Injected publish failure for ${operation}`);
			}
			return original.call(this);
		});
	}

	/**
	 * Spy on hasStoredMetrics of every Metrics instance so that it throws for one operation.
	 * The spy reads the operation with serializeMetrics() only when the store is not empty.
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
				throw new Error(`Injected hasStoredMetrics failure for ${operation}`);
			}
			return stored;
		});
	}

	beforeEach(() => {
		envSnapshot = saveEnv(ENV_NAMES);
		clearPowertoolsEnv(ENV_NAMES);
		originalEnvObject = process.env;
		originalAwslambda = { present: "awslambda" in globalThis, value: globalThis.awslambda };
		resetForTesting();
		warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
		infoSpy = jest.spyOn(console, "info").mockImplementation(() => {});
		capture = installEmfCapture();
	});

	afterEach(() => {
		// Restore the original process.env object first, then its values
		process.env = originalEnvObject;
		restoreEnv(envSnapshot);
		if (originalAwslambda.present) {
			globalThis.awslambda = originalAwslambda.value;
		} else {
			delete globalThis.awslambda;
		}
		resetForTesting();
		jest.restoreAllMocks();
	});

	describe("Immediate mode at start", () => {
		it("writes one document for one record call, before the call returns", () => {
			const helper = newHelper();
			expect(helper.isActive).toBe(true);
			capture.clear();

			helper.recordCacheMiss(12.4);

			const docs = capture.documents();
			expect(docs).toHaveLength(1);
			expect(docs[0].operation).toBe("cache-read");
			expect(docs[0].service).toBe("example-service");
			expect(docs[0]._aws.CloudWatchMetrics[0].Dimensions).toEqual(DIMENSIONS);
			expect(valuesOf(docs[0], "CacheMiss")).toEqual([1]);
			expect(valuesOf(docs[0], "ReadLatency")).toEqual([12]);
		});

		it("writes one document per record call", () => {
			const helper = newHelper();
			capture.clear();

			helper.recordCacheHit(5);
			helper.recordCacheWrite(6);
			helper.recordEndpointRequest(7, 200);

			expect(writtenOperations()).toEqual(["cache-read", "cache-write", "endpoint-request"]);
		});
	});

	describe("First flush() switches to Batched mode", () => {
		it("switches with an empty store", () => {
			const helper = newHelper();
			capture.clear();

			helper.flush();
			expect(capture.documents()).toHaveLength(0);
			expect(capture.stderrLines()).toHaveLength(0);

			helper.recordCacheMiss(5);
			expect(capture.documents()).toHaveLength(0);

			helper.flush();
			const docs = capture.documents();
			expect(docs).toHaveLength(1);
			expect(docs[0].operation).toBe("cache-read");
			expect(valuesOf(docs[0], "CacheMiss")).toEqual([1]);
			expect(valuesOf(docs[0], "ReadLatency")).toEqual([5]);
		});

		it("switches when publishing throws", () => {
			const helper = newHelper();
			capture.clear();
			const spy = failPublish(helper, "cache-read");

			// Immediate mode: the publish at the end of the call fails and the values stay stored
			expect(() => helper.recordCacheMiss(5)).not.toThrow();
			expect(warnings().filter((text) => text.includes("MetricsHelper._emit failed"))).toHaveLength(1);
			expect(capture.documents()).toHaveLength(0);

			// First flush: the publish fails again, one warning names the operation, nothing is thrown
			expect(() => helper.flush()).not.toThrow();
			const flushWarnings = warnings().filter((text) => text.includes("MetricsHelper.flush failed"));
			expect(flushWarnings).toHaveLength(1);
			expect(flushWarnings[0]).toContain("(operation cache-read)");
			expect(capture.documents()).toHaveLength(0);

			// The switch happened: this record call writes nothing
			helper.recordCacheWrite(3);
			expect(capture.documents()).toHaveLength(0);

			// With the failure gone, the next flush writes both operations, and no value was lost
			spy.mockRestore();
			helper.flush();
			const docs = capture.documents();
			expect(docs.map((doc) => doc.operation)).toEqual(["cache-read", "cache-write"]);
			expect(valuesOf(docs[0], "CacheMiss")).toEqual([1]);
			expect(valuesOf(docs[0], "ReadLatency")).toEqual([5]);
			expect(valuesOf(docs[1], "WriteLatency")).toEqual([3]);
		});
	});

	describe("Batched flush", () => {
		it("writes one document per operation with data, in operation order", () => {
			const helper = newHelper();
			helper.flush();
			capture.clear();

			// Recorded in an order that differs from the publish order
			helper.recordEndpointRequest(30, 200);
			helper.recordEndpointRequest(31, 503);
			helper.recordEndpointRequest(32, 200);
			helper.recordCacheWrite(20);
			helper.recordCacheWrite(21);
			helper.recordCacheMiss(12);
			helper.recordCacheHit(10);
			helper.recordCacheHit(11);
			expect(capture.documents()).toHaveLength(0);

			helper.flush();

			const docs = capture.documents();
			expect(docs.map((doc) => doc.operation)).toEqual(["cache-read", "cache-write", "endpoint-request"]);
			for (const doc of docs) {
				expect(doc._aws.CloudWatchMetrics[0].Dimensions).toEqual(DIMENSIONS);
				expect(doc.service).toBe("example-service");
			}

			const [read, write, endpoint] = docs;
			expect(valuesOf(read, "CacheHit")).toEqual([1, 1]);
			expect(valuesOf(read, "CacheMiss")).toEqual([1]);
			expect([...valuesOf(read, "ReadLatency")].sort((a, b) => a - b)).toEqual([10, 11, 12]);
			expect([...valuesOf(write, "WriteLatency")].sort((a, b) => a - b)).toEqual([20, 21]);
			expect([...valuesOf(endpoint, "EndpointLatency")].sort((a, b) => a - b)).toEqual([30, 31, 32]);
			expect(valuesOf(endpoint, "EndpointError")).toEqual([1]);
			expect(metricNamesOf(endpoint).sort()).toEqual(["EndpointError", "EndpointLatency"]);
			expect(docs.some((doc) => doc.operation === "lambda-init")).toBe(false);
		});

		it("writes nothing when the store is empty, and no Powertools warning", () => {
			const helper = newHelper();
			helper.flush();
			helper.recordCacheHit(10);
			helper.flush();
			capture.clear();

			helper.flush();
			helper.flush();

			expect(capture.documents()).toHaveLength(0);
			expect(capture.stderrLines().filter((line) => line.includes(EMPTY_STORE_LINE))).toHaveLength(0);
			expect(warnings().filter((text) => text.includes(EMPTY_STORE_LINE))).toHaveLength(0);
		});

		it("writes nothing and no Powertools warning for the first flush on a new helper", () => {
			const helper = newHelper();
			capture.clear();

			helper.flush();

			expect(capture.documents()).toHaveLength(0);
			expect(capture.stderrLines().filter((line) => line.includes(EMPTY_STORE_LINE))).toHaveLength(0);
		});
	});

	describe("A failing operation does not stop the others", () => {
		/**
		 * Create a helper in Batched mode with stored values in all three operations.
		 *
		 * @returns {Object} The helper
		 */
		function batchedHelperWithData() {
			const helper = newHelper();
			helper.flush();
			helper.recordCacheHit(10);
			helper.recordCacheWrite(20);
			helper.recordEndpointRequest(30, 200);
			capture.clear();
			return helper;
		}

		it("publishes the other operations when publishStoredMetrics throws for one", () => {
			const helper = batchedHelperWithData();
			const spy = failPublish(helper, "cache-write");

			expect(() => helper.flush()).not.toThrow();

			expect(writtenOperations()).toEqual(["cache-read", "endpoint-request"]);
			const flushWarnings = warnings().filter((text) => text.includes("MetricsHelper.flush failed"));
			expect(flushWarnings).toHaveLength(1);
			expect(flushWarnings[0]).toContain("cache-write");

			// The failed operation keeps its value, and the next flush writes it
			spy.mockRestore();
			capture.clear();
			helper.flush();
			const docs = capture.documents();
			expect(docs.map((doc) => doc.operation)).toEqual(["cache-write"]);
			expect(valuesOf(docs[0], "WriteLatency")).toEqual([20]);
		});

		it("handles the other operations when hasStoredMetrics throws for one", () => {
			const helper = batchedHelperWithData();
			const spy = failHasStored(helper, "cache-write");

			expect(() => helper.flush()).not.toThrow();

			expect(writtenOperations()).toEqual(["cache-read", "endpoint-request"]);
			const flushWarnings = warnings().filter((text) => text.includes("MetricsHelper.flush failed"));
			expect(flushWarnings).toHaveLength(1);
			expect(flushWarnings[0]).toContain("cache-write");

			spy.mockRestore();
			capture.clear();
			helper.flush();
			expect(writtenOperations()).toEqual(["cache-write"]);
		});

		it("never calls publishStoredMetrics on an instance with no stored metrics", () => {
			const helper = newHelper();
			helper.flush();
			helper.recordCacheHit(10);
			const proto = Object.getPrototypeOf(helper.instance);
			const spy = jest.spyOn(proto, "publishStoredMetrics");
			capture.clear();

			helper.flush();

			// Only the cache-read instance holds values
			expect(spy).toHaveBeenCalledTimes(1);
			expect(writtenOperations()).toEqual(["cache-read"]);
		});
	});

	describe("ColdStart", () => {
		it("publishes at once in Immediate mode", () => {
			const helper = newHelper();
			capture.clear();

			helper.recordColdStart();

			const docs = capture.documents();
			expect(docs).toHaveLength(1);
			expect(docs[0].operation).toBe("lambda-init");
			expect(metricNamesOf(docs[0])).toEqual(["ColdStart"]);
			expect(valuesOf(docs[0], "ColdStart")).toEqual([1]);
			expect(docs[0]._aws.CloudWatchMetrics[0].Dimensions).toEqual(DIMENSIONS);
		});

		it("publishes at once in Batched mode", () => {
			const helper = newHelper();
			helper.flush();
			capture.clear();

			helper.recordColdStart();

			const docs = capture.documents();
			expect(docs).toHaveLength(1);
			expect(docs[0].operation).toBe("lambda-init");
			expect(metricNamesOf(docs[0])).toEqual(["ColdStart"]);
			expect(valuesOf(docs[0], "ColdStart")).toEqual([1]);
			expect(docs[0]._aws.CloudWatchMetrics[0].Dimensions).toEqual(DIMENSIONS);
		});
	});

	describe("instance and isActive", () => {
		it("returns the lambda-init instance for an active helper", () => {
			const helper = newHelper();
			expect(helper.isActive).toBe(true);
			expect(helper.instance).not.toBeNull();

			helper.instance.addMetric("ExampleProbe", "Count", 1);
			expect(helper.instance.serializeMetrics().operation).toBe("lambda-init");
			helper.instance.clearMetrics();
		});

		it("is inactive for an invalid namespace, and every method does nothing", () => {
			const helper = new MetricsHelper("", "");
			expect(helper.isActive).toBe(false);
			expect(helper.instance).toBeNull();
			warnSpy.mockClear();
			capture.clear();

			expect(() => {
				helper.recordCacheHit(1);
				helper.recordCacheMiss(1);
				helper.recordCacheWrite(1);
				helper.recordEndpointRequest(1, 500);
				helper.recordColdStart();
				helper.flush();
			}).not.toThrow();

			expect(capture.documents()).toHaveLength(0);
			expect(capture.stderrLines()).toHaveLength(0);
			expect(warnSpy).not.toHaveBeenCalled();
		});
	});

	describe("Errors never reach the caller", () => {
		it("warns, drops the call and retries when creating an instance fails", () => {
			const helper = newHelper();
			expect(helper.isActive).toBe(true);
			capture.clear();

			// Powertools throws `InvokeStore is not available` outside Lambda when the variable is set
			removeInvokeStore();
			process.env.AWS_LAMBDA_MAX_CONCURRENCY = "1";
			expect(() => helper.recordCacheWrite(4)).not.toThrow();

			const creationWarnings = warnings().filter((text) => text.includes("MetricsHelper._emit failed"));
			expect(creationWarnings).toHaveLength(1);
			expect(creationWarnings[0]).toContain("InvokeStore is not available");
			expect(creationWarnings[0]).toContain("(operation cache-write)");
			expect(capture.documents()).toHaveLength(0);

			// The next record call for the operation tries again
			delete process.env.AWS_LAMBDA_MAX_CONCURRENCY;
			helper.recordCacheWrite(5);
			const docs = capture.documents();
			expect(docs).toHaveLength(1);
			expect(docs[0].operation).toBe("cache-write");
			expect(valuesOf(docs[0], "WriteLatency")).toEqual([5]);
		});

		it("drops the rest of the call when addMetric throws", () => {
			const helper = newHelper();
			capture.clear();
			const proto = Object.getPrototypeOf(helper.instance);
			const original = proto.addMetric;
			jest.spyOn(proto, "addMetric").mockImplementation(function (name, ...rest) {
				if (name === "EndpointError") {
					throw new Error("Injected addMetric failure");
				}
				return original.call(this, name, ...rest);
			});

			expect(() => helper.recordEndpointRequest(7, 500)).not.toThrow();

			const emitWarnings = warnings().filter((text) => text.includes("MetricsHelper._emit failed"));
			expect(emitWarnings).toHaveLength(1);
			expect(emitWarnings[0]).toContain("Injected addMetric failure");
			const docs = capture.documents();
			expect(docs).toHaveLength(1);
			expect(docs[0].operation).toBe("endpoint-request");
			expect(valuesOf(docs[0], "EndpointLatency")).toEqual([7]);
			expect(metricNamesOf(docs[0])).not.toContain("EndpointError");
		});

		it("holds no recorded value, namespace or service name in any warning", () => {
			const secretNamespace = "ExampleNs7f3a";
			const secretService = "example-svc-7f3a";
			const secretValue = 4242;
			const helper = newHelper(secretNamespace, secretService);
			expect(helper.isActive).toBe(true);
			warnSpy.mockClear();

			// addMetric fails
			const proto = Object.getPrototypeOf(helper.instance);
			const originalAddMetric = proto.addMetric;
			const addSpy = jest.spyOn(proto, "addMetric").mockImplementation(function (name, ...rest) {
				if (name === "EndpointError") {
					throw new Error("Injected addMetric failure");
				}
				return originalAddMetric.call(this, name, ...rest);
			});
			helper.recordEndpointRequest(secretValue, 500);
			addSpy.mockRestore();

			// Creating an instance fails
			removeInvokeStore();
			process.env.AWS_LAMBDA_MAX_CONCURRENCY = "1";
			helper.recordCacheWrite(secretValue);
			delete process.env.AWS_LAMBDA_MAX_CONCURRENCY;

			// Publishing fails in Immediate mode and in the flush
			const publishSpy = failPublish(helper, null);
			helper.recordCacheHit(secretValue);
			helper.flush();
			publishSpy.mockRestore();

			const all = warnings();
			expect(all.length).toBeGreaterThanOrEqual(4);
			for (const text of all) {
				expect(text).not.toContain(secretNamespace);
				expect(text).not.toContain(secretService);
				expect(text).not.toContain(String(secretValue));
			}
		});
	});

	describe("Multi-concurrency", () => {
		it("does not switch to Batched mode at a flush", () => {
			installFakeInvokeStore();
			process.env.AWS_LAMBDA_MAX_CONCURRENCY = "10";
			const helper = newHelper();
			expect(helper.isActive).toBe(true);
			capture.clear();

			helper.flush();
			expect(capture.documents()).toHaveLength(0);

			helper.recordCacheHit(1);
			expect(writtenOperations()).toEqual(["cache-read"]);

			// A flush with nothing stored writes nothing
			capture.clear();
			helper.flush();
			expect(capture.documents()).toHaveLength(0);
			expect(capture.stderrLines().filter((line) => line.includes(EMPTY_STORE_LINE))).toHaveLength(0);

			helper.recordCacheWrite(2);
			expect(writtenOperations()).toEqual(["cache-write"]);
		});

		it("still publishes stored metrics at a flush and stays Immediate", () => {
			installFakeInvokeStore();
			process.env.AWS_LAMBDA_MAX_CONCURRENCY = "10";
			const helper = newHelper();
			capture.clear();

			// Publishing fails at the record call, so the value stays stored
			const spy = failPublish(helper, "cache-read");
			helper.recordCacheMiss(9);
			spy.mockRestore();
			expect(capture.documents()).toHaveLength(0);

			helper.flush();
			const docs = capture.documents();
			expect(docs.map((doc) => doc.operation)).toEqual(["cache-read"]);
			expect(valuesOf(docs[0], "CacheMiss")).toEqual([1]);
			expect(valuesOf(docs[0], "ReadLatency")).toEqual([9]);

			capture.clear();
			helper.recordCacheHit(1);
			expect(writtenOperations()).toEqual(["cache-read"]);
		});

		it.each([
			["an empty string", ""],
			["whitespace only", "   "],
			["an absent variable", undefined]
		])("is not Multi-concurrency for %s", (_label, value) => {
			if (value !== undefined) {
				process.env.AWS_LAMBDA_MAX_CONCURRENCY = value;
			}
			const helper = newHelper();
			expect(helper.isActive).toBe(true);
			helper.flush();
			capture.clear();

			helper.recordCacheHit(1);
			expect(capture.documents()).toHaveLength(0);

			helper.flush();
			expect(writtenOperations()).toEqual(["cache-read"]);
		});

		it("is reported by the internal isMultiConcurrency() as the Glossary rule says", () => {
			expect(isMultiConcurrency("10")).toBe(true);
			expect(isMultiConcurrency("")).toBe(false);
			expect(isMultiConcurrency("   ")).toBe(false);
			expect(isMultiConcurrency(undefined)).toBe(false);
		});

		it("reads AWS_LAMBDA_MAX_CONCURRENCY once, in the constructor, and never logs it", () => {
			const secretValue = "example-concurrency-7f3a";
			installFakeInvokeStore();
			process.env.AWS_LAMBDA_MAX_CONCURRENCY = secretValue;

			// Powertools reads the variable itself, so count only the reads made from MetricsHelper.js
			const sourceFrame = /src[\\/]lib[\\/]utils[\\/]MetricsHelper\.js/;
			let helperReads = 0;
			process.env = new Proxy({ ...process.env }, {
				get(target, prop, receiver) {
					if (prop === "AWS_LAMBDA_MAX_CONCURRENCY") {
						const callingFrame = new Error().stack.split("\n")[2] || "";
						if (sourceFrame.test(callingFrame)) {
							helperReads++;
						}
					}
					return Reflect.get(target, prop, receiver);
				}
			});
			const consoleSpies = ["log", "error", "debug"].map((name) => jest.spyOn(console, name).mockImplementation(() => {}));

			const helper = newHelper();
			expect(helper.isActive).toBe(true);
			expect(helperReads).toBe(1);

			helperReads = 0;
			helper.recordCacheHit(1);
			helper.recordCacheMiss(2);
			helper.recordCacheWrite(3);
			helper.recordEndpointRequest(4, 500);
			helper.recordColdStart();
			helper.flush();
			helper.flush();
			expect(helperReads).toBe(0);

			const logged = [warnSpy, infoSpy, ...consoleSpies]
				.flatMap((spy) => spy.mock.calls)
				.map((args) => args.map((arg) => String(arg)).join(" "))
				.join("\n");
			expect(logged).not.toContain(secretValue);
			expect(JSON.stringify(capture.documents())).not.toContain(secretValue);
		});

		it("applies the value read in the constructor: a later change of the variable switches nothing off", () => {
			// Created with the variable absent, so the helper is not Multi-concurrency
			const helper = newHelper();
			expect(helper.isActive).toBe(true);

			installFakeInvokeStore();
			process.env.AWS_LAMBDA_MAX_CONCURRENCY = "10";
			capture.clear();

			helper.flush();
			helper.recordCacheHit(1);
			expect(capture.documents()).toHaveLength(0);

			helper.flush();
			expect(writtenOperations()).toEqual(["cache-read"]);
		});
	});

	describe("101 values in Batched mode", () => {
		it("writes two endpoint-request documents holding 100 and 1 values", () => {
			const helper = newHelper();
			helper.flush();
			capture.clear();

			for (let value = 1; value <= 101; value++) {
				helper.recordEndpointRequest(value, 200);
			}

			// Powertools publishes on its own when a metric reaches 100 values
			let docs = capture.documents();
			expect(docs).toHaveLength(1);
			expect(valuesOf(docs[0], "EndpointLatency")).toHaveLength(100);

			helper.flush();
			docs = capture.documents();
			expect(docs).toHaveLength(2);
			expect(valuesOf(docs[1], "EndpointLatency")).toEqual([101]);

			for (const doc of docs) {
				expect(doc.operation).toBe("endpoint-request");
				expect(doc._aws.CloudWatchMetrics[0].Dimensions).toEqual(DIMENSIONS);
				expect(doc.service).toBe("example-service");
			}

			const all = docs.flatMap((doc) => valuesOf(doc, "EndpointLatency")).sort((a, b) => a - b);
			expect(all).toEqual(Array.from({ length: 101 }, (_unused, index) => index + 1));
		});
	});

	describe("A new helper starts in Immediate mode", () => {
		it("writes one document per record call after resetForTesting() and initPowertools()", () => {
			process.env.CACHE_DATA_POWERTOOLS_METRICS = "true";

			initPowertools();
			const firstHelper = getMetricsHelper();
			expect(firstHelper).not.toBeNull();
			expect(firstHelper.isActive).toBe(true);
			flushMetrics();

			resetForTesting();
			initPowertools();
			const secondHelper = getMetricsHelper();
			expect(secondHelper).not.toBeNull();
			expect(secondHelper).not.toBe(firstHelper);
			expect(secondHelper.isActive).toBe(true);
			capture.clear();

			secondHelper.recordCacheHit(1);

			expect(writtenOperations()).toEqual(["cache-read"]);
		});
	});

	describe("flushMetrics() guard", () => {
		it("does not call flush() when the helper is not active", () => {
			process.env.CACHE_DATA_POWERTOOLS_METRICS = "true";
			initPowertools();
			const helper = getMetricsHelper();
			expect(helper).not.toBeNull();

			// isActive is a getter on the prototype
			jest.spyOn(Object.getPrototypeOf(helper), "isActive", "get").mockReturnValue(false);
			const flushSpy = jest.spyOn(helper, "flush");

			expect(() => flushMetrics()).not.toThrow();
			expect(flushSpy).not.toHaveBeenCalled();
		});

		it("warns and does not throw when flush() throws", () => {
			process.env.CACHE_DATA_POWERTOOLS_METRICS = "true";
			initPowertools();
			const helper = getMetricsHelper();
			expect(helper).not.toBeNull();
			jest.spyOn(helper, "flush").mockImplementation(() => {
				throw new Error("Injected flush failure");
			});

			expect(() => flushMetrics()).not.toThrow();

			const flushWarnings = warnings().filter((text) => text.includes("PowertoolsInit.flushMetrics failed"));
			expect(flushWarnings).toHaveLength(1);
			expect(flushWarnings[0]).toContain("Injected flush failure");
		});
	});

	describe("Source checks", () => {
		const source = readFileSync(METRICS_HELPER_PATH, "utf8");

		it("never calls addDimension() or addDimensions()", () => {
			expect(source).not.toContain("addDimension(");
			expect(source).not.toContain("addDimensions(");
		});

		it("sets operation through defaultDimensions and reads AWS_LAMBDA_MAX_CONCURRENCY", () => {
			expect(source).toContain("defaultDimensions");
			expect(source).toContain("AWS_LAMBDA_MAX_CONCURRENCY");
		});

		it("does not reintroduce markWarm", () => {
			expect(source).not.toContain("markWarm");
		});

		it("limits the namespace to 255 characters", () => {
			expect(NAMESPACE_MAX_LENGTH).toBe(255);
		});
	});
});
