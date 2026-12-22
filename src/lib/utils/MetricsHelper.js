/**
 * MetricsHelper - CloudWatch EMF metrics emission for cache and endpoint operations.
 * 
 * When @aws-lambda-powertools/metrics is available and enabled, this helper
 * emits CloudWatch Embedded Metric Format (EMF) metrics via stdout for cache
 * hits, misses, writes, endpoint requests, and cold starts. When Metrics is
 * not available, all methods are safe no-ops.
 * 
 * The helper holds one Powertools Metrics instance per operation dimension value
 * (`lambda-init`, `cache-read`, `cache-write`, `endpoint-request`), each created with
 * the operation as a default dimension, so a document never holds two operations.
 * Until the first `flush()`, each record call publishes its operation at once, one EMF
 * document per call. The first `flush()` turns batching on for the life of the helper:
 * record calls only add values, and each `flush()` publishes every operation that holds
 * values, so a flush writes at most one EMF document per operation, plus one each time
 * Powertools publishes a metric that reached 100 values. When `AWS_LAMBDA_MAX_CONCURRENCY`
 * is set, the helper always publishes at once. `recordColdStart()` always publishes at once.
 * 
 * Features:
 * - Safe import of @aws-lambda-powertools/metrics (never throws)
 * - Cache hit/miss/write latency metrics
 * - Endpoint request latency and error metrics
 * - ColdStart metric, once per on-demand execution environment, recorded by PowertoolsInit at start-up (operation dimension `lambda-init`)
 * - Operation dimension on every emitted metric
 * - All methods catch and swallow errors (never throw)
 * - Namespace validation (1-255 chars, CloudWatch-valid characters)
 * 
 * @private
 * @module src/lib/utils/MetricsHelper
 */

"use strict";

/* =============================================================================
 * Constants
 * -------------------------------------------------------------------------- */

/**
 * Regular expression for validating CloudWatch namespace characters.
 * Allows alphanumeric characters, hyphens, underscores, periods, forward slashes,
 * and the @ symbol (for scoped package names).
 * 
 * @type {RegExp}
 * @private
 */
const NAMESPACE_PATTERN = /^[a-zA-Z0-9_.\-/@]+$/;

/**
 * Maximum length for a CloudWatch namespace.
 * 
 * @type {number}
 * @private
 */
const NAMESPACE_MAX_LENGTH = 255;

/**
 * The operation dimension values, in the order flush() publishes their instances.
 * 
 * @type {ReadonlyArray<string>}
 * @private
 */
const OPERATIONS = Object.freeze(["lambda-init", "cache-read", "cache-write", "endpoint-request"]);

/**
 * Operation of the ColdStart metric. The constructor creates its instance, and
 * _emit() always publishes it at once.
 * 
 * @type {string}
 * @private
 */
const COLD_START_OPERATION = "lambda-init";

/**
 * Whether invocations can run at the same time in this execution environment.
 * 
 * True when the value is a string that is not empty after trim(), which is the rule
 * of shouldUseInvokeStore() in @aws-lambda-powertools/commons. Powertools then keeps
 * the stored metrics of each invocation apart and drops them when the invocation ends,
 * so the helper must publish at every record call.
 * 
 * @param {string|undefined} value - The value of AWS_LAMBDA_MAX_CONCURRENCY
 * @returns {boolean} True for Multi-concurrency
 * @private
 * @example
 * isMultiConcurrency("10");      // true
 * isMultiConcurrency("   ");     // false
 * isMultiConcurrency(undefined); // false
 */
function isMultiConcurrency(value) {
	return typeof value === "string" && value.trim() !== "";
}

/**
 * Minimum length for a CloudWatch namespace.
 * 
 * @type {number}
 * @private
 */
const NAMESPACE_MIN_LENGTH = 1;

/* =============================================================================
 * Namespace Validation
 * -------------------------------------------------------------------------- */

/**
 * Validate a CloudWatch metrics namespace.
 * 
 * A valid namespace must be 1-255 characters and contain only alphanumeric
 * characters, hyphens, underscores, periods, forward slashes, and the @ symbol.
 * 
 * @param {string} namespace - The namespace to validate
 * @returns {boolean} true if the namespace is valid, false otherwise
 * @example
 * isValidNamespace("CacheData");           // true
 * isValidNamespace("my-app/cache");        // true
 * isValidNamespace("@63klabs/cache-data"); // true
 * isValidNamespace("");                    // false (too short)
 * isValidNamespace("a".repeat(256));       // false (too long)
 * isValidNamespace("invalid namespace!");  // false (invalid chars)
 */
function isValidNamespace(namespace) {
	if (typeof namespace !== "string") {
		return false;
	}
	if (namespace.length < NAMESPACE_MIN_LENGTH || namespace.length > NAMESPACE_MAX_LENGTH) {
		return false;
	}
	return NAMESPACE_PATTERN.test(namespace);
}

/* =============================================================================
 * MetricsHelper Class
 * -------------------------------------------------------------------------- */

/**
 * MetricsHelper wraps @aws-lambda-powertools/metrics to emit CloudWatch EMF
 * metrics for cache and endpoint operations.
 * 
 * All methods are no-ops when Metrics is not available.
 * Errors during metric emission are logged and swallowed — they never
 * interrupt business logic.
 * 
 * It holds one Metrics instance per operation and publishes each record call at once
 * until the first flush(), which turns batching on for the life of the helper. After
 * that, record calls only store values and each flush() writes at most one EMF document
 * per operation, except that Multi-concurrency and recordColdStart() always publish at once.
 * 
 * @example
 * // Used internally by PowertoolsInit
 * const helper = new MetricsHelper("CacheData", "my-service");
 * if (helper.isActive) {
 *   helper.recordCacheHit(45);               // Immediate mode: one EMF document
 *   helper.flush();                          // Turns batching on; nothing stored, writes nothing
 *   helper.recordCacheHit(12);               // Batched: stored
 *   helper.recordEndpointRequest(120, 200);  // Batched: stored
 *   helper.flush();                          // Two documents: cache-read and endpoint-request
 * }
 * 
 * @private
 */
class MetricsHelper {
	#namespace = null;
	#serviceName = null;
	#Metrics = null;
	#MetricUnit = null;
	#instances = new Map();
	#isMultiConcurrency = false;
	#isBatched = false;
	#coldStartRecorded = false;

	/**
	 * Creates a new MetricsHelper instance.
	 * 
	 * Attempts to import @aws-lambda-powertools/metrics and create the Metrics
	 * instance of the "lambda-init" operation with the given namespace and service
	 * name. The instances of the other operations are created on their first record
	 * call. The constructor reads AWS_LAMBDA_MAX_CONCURRENCY once. If the namespace is
	 * empty, the service name is used as the namespace. If the import fails
	 * (package not installed) or the namespace is invalid, the helper remains
	 * inactive and all methods are safe no-ops.
	 * 
	 * @param {string} namespace - CloudWatch metrics namespace (1-255 chars, alphanumeric/hyphens/underscores/periods/slashes/@). When empty, serviceName is used
	 * @param {string} serviceName - Service name for the Metrics instance
	 * @example
	 * // Metrics available
	 * const helper = new MetricsHelper("CacheData", "my-service");
	 * helper.isActive; // true
	 * 
	 * // Metrics not installed
	 * const helper = new MetricsHelper("CacheData", "my-service");
	 * helper.isActive; // false
	 * 
	 * // Invalid namespace
	 * const helper = new MetricsHelper("invalid namespace!", "my-service");
	 * helper.isActive; // false
	 * 
	 * // Empty namespace falls back to the service name
	 * const helper = new MetricsHelper("", "my-service");
	 * helper.isActive; // true when Metrics is installed
	 */
	constructor(namespace, serviceName) {
		try {
			// Validate namespace before attempting import
			const resolvedNamespace = namespace || serviceName;
			if (!isValidNamespace(resolvedNamespace)) {
				console.warn(`[WARN] MetricsHelper: Invalid namespace "${resolvedNamespace}" — must be 1-255 chars of alphanumeric, hyphens, underscores, periods, forward slashes, or @`);
				return;
			}

			const { Metrics, MetricUnit } = require("@aws-lambda-powertools/metrics");
			this.#Metrics = Metrics;
			this.#MetricUnit = MetricUnit;
			this.#namespace = resolvedNamespace;
			this.#serviceName = serviceName;
			// >! Reserved variable set by Lambda. Read once, tested for emptiness only, never logged
			this.#isMultiConcurrency = isMultiConcurrency(process.env.AWS_LAMBDA_MAX_CONCURRENCY);
			this.#instances.set(COLD_START_OPERATION, this.#createInstance(COLD_START_OPERATION));
		} catch {
			// @aws-lambda-powertools/metrics not available, or the lambda-init instance
			// could not be created: the helper stays inactive
			this.#instances.clear();
			this.#Metrics = null;
			this.#MetricUnit = null;
		}
	}

	/**
	 * Whether the MetricsHelper is active (Metrics is available and instantiated).
	 * 
	 * @returns {boolean} true if Powertools Metrics is active, false otherwise
	 * @example
	 * const helper = new MetricsHelper("CacheData", "my-service");
	 * if (helper.isActive) {
	 *   helper.recordCacheHit(45);
	 * }
	 */
	get isActive() {
		return this.#instances.has(COLD_START_OPERATION);
	}

	/**
	 * Get the Powertools Metrics instance of the "lambda-init" operation, created by
	 * the constructor, or null when the helper is not active. The instances of the
	 * other operations are created on their first record call and are not exposed.
	 * 
	 * @returns {Object|null} The Powertools Metrics instance of the "lambda-init" operation, or null if unavailable
	 * @example
	 * const helper = new MetricsHelper("CacheData", "my-service");
	 * const metrics = helper.instance; // Metrics instance, or null when not active
	 */
	get instance() {
		return this.#instances.get(COLD_START_OPERATION) ?? null;
	}

	#createInstance(operation) {
		return new this.#Metrics({
			namespace: this.#namespace,
			serviceName: this.#serviceName,
			defaultDimensions: { operation }
		});
	}

	#instanceFor(operation) {
		let instance = this.#instances.get(operation);
		if (instance === undefined) {
			instance = this.#createInstance(operation);
			this.#instances.set(operation, instance);
		}
		return instance;
	}

	#publishIfStored(operation, instance, source) {
		try {
			if (instance.hasStoredMetrics()) {
				instance.publishStoredMetrics();
			}
		} catch (error) {
			console.warn(`[WARN] MetricsHelper.${source} failed: ${error?.message || "Unknown error"} (operation ${operation})`);
		}
	}

	/**
	 * Record a cache hit with read latency.
	 * 
	 * Emits:
	 * - CacheHit (Count, 1)
	 * - ReadLatency (Milliseconds, Math.round(durationMs))
	 * 
	 * Operation dimension: "cache-read"
	 * 
	 * @param {number} durationMs - Read operation duration in milliseconds
	 * @example
	 * helper.recordCacheHit(12.5); // Emits CacheHit=1, ReadLatency=13
	 */
	recordCacheHit(durationMs) {
		this._emit("cache-read", (m) => {
			m.addMetric("CacheHit", this.#MetricUnit.Count, 1);
			m.addMetric("ReadLatency", this.#MetricUnit.Milliseconds, Math.round(durationMs));
		});
	}

	/**
	 * Record a cache miss with read latency.
	 * 
	 * Emits:
	 * - CacheMiss (Count, 1)
	 * - ReadLatency (Milliseconds, Math.round(durationMs))
	 * 
	 * Operation dimension: "cache-read"
	 * 
	 * @param {number} durationMs - Read operation duration in milliseconds
	 * @example
	 * helper.recordCacheMiss(45.7); // Emits CacheMiss=1, ReadLatency=46
	 */
	recordCacheMiss(durationMs) {
		this._emit("cache-read", (m) => {
			m.addMetric("CacheMiss", this.#MetricUnit.Count, 1);
			m.addMetric("ReadLatency", this.#MetricUnit.Milliseconds, Math.round(durationMs));
		});
	}

	/**
	 * Record a cache write with write latency.
	 * 
	 * Emits:
	 * - WriteLatency (Milliseconds, Math.round(durationMs))
	 * 
	 * Operation dimension: "cache-write"
	 * 
	 * @param {number} durationMs - Write operation duration in milliseconds
	 * @example
	 * helper.recordCacheWrite(78.2); // Emits WriteLatency=78
	 */
	recordCacheWrite(durationMs) {
		this._emit("cache-write", (m) => {
			m.addMetric("WriteLatency", this.#MetricUnit.Milliseconds, Math.round(durationMs));
		});
	}

	/**
	 * Record an endpoint request completion with latency and optional error.
	 * 
	 * Emits:
	 * - EndpointLatency (Milliseconds, Math.round(durationMs))
	 * - EndpointError (Count, 1) — only when statusCode >= 400
	 * 
	 * Operation dimension: "endpoint-request"
	 * 
	 * @param {number} durationMs - Request duration in milliseconds
	 * @param {number} statusCode - HTTP status code of the response
	 * @example
	 * helper.recordEndpointRequest(120, 200); // Emits EndpointLatency=120
	 * helper.recordEndpointRequest(500, 503); // Emits EndpointLatency=500, EndpointError=1
	 */
	recordEndpointRequest(durationMs, statusCode) {
		this._emit("endpoint-request", (m) => {
			m.addMetric("EndpointLatency", this.#MetricUnit.Milliseconds, Math.round(durationMs));
			if (statusCode >= 400) {
				m.addMetric("EndpointError", this.#MetricUnit.Count, 1);
			}
		});
	}

	/**
	 * Record the ColdStart metric, at most once per MetricsHelper instance.
	 * 
	 * PowertoolsInit calls this once, while the package loads in the Lambda Init phase,
	 * and only for an on-demand execution environment. Later calls are no-ops. When the
	 * helper is not active, this method emits nothing. It never throws: an emission error
	 * is caught by _emit() and written as a warning.
	 * 
	 * The metric is published at once by _emit(), in either mode, as its own EMF line, so it needs no
	 * call to flush().
	 * 
	 * Emits:
	 * - ColdStart (Count, 1)
	 * 
	 * Operation dimension: "lambda-init"
	 * 
	 * @returns {void}
	 * @example
	 * helper.recordColdStart(); // Emits ColdStart=1 with operation "lambda-init"
	 * helper.recordColdStart(); // No-op (already recorded)
	 */
	recordColdStart() {
		if (this.#coldStartRecorded) {
			return;
		}
		this.#coldStartRecorded = true;
		this._emit("lambda-init", (m) => {
			m.addMetric("ColdStart", this.#MetricUnit.Count, 1);
		});
	}

	/**
	 * Flush stored metrics, one EMF document per operation.
	 * 
	 * The first call turns batching on for the life of the helper, unless
	 * AWS_LAMBDA_MAX_CONCURRENCY is set (Multi-concurrency), where the helper
	 * always publishes at once and flush() does not change the mode. From then on,
	 * record calls only store values, and each flush() visits the operations in the
	 * order lambda-init, cache-read, cache-write, endpoint-request. It calls
	 * publishStoredMetrics() on the instance of an operation only when
	 * hasStoredMetrics() reports at least one stored metric, so an operation with an
	 * empty store writes nothing. Before the first flush(), and in Multi-concurrency,
	 * _emit() publishes after every record call, so the stores are empty.
	 * 
	 * If a call fails for one operation, a warning is logged, no exception is thrown,
	 * and the other operations are still published.
	 * 
	 * @returns {void}
	 * @example
	 * // At end of Lambda handler
	 * helper.flush(); // The first flush turns batching on
	 * 
	 * helper.recordCacheHit(12);
	 * helper.recordCacheHit(15);
	 * helper.flush(); // One cache-read document with two values per metric
	 */
	flush() {
		if (!this.isActive) {
			return;
		}
		if (!this.#isMultiConcurrency) {
			this.#isBatched = true;
		}
		for (const operation of OPERATIONS) {
			const instance = this.#instances.get(operation);
			if (instance !== undefined) {
				this.#publishIfStored(operation, instance, "flush");
			}
		}
	}

	/**
	 * Internal: emit metrics for an operation.
	 * 
	 * Looks up the Metrics instance of the operation, creating it on the first call
	 * (it carries the operation as a default dimension), and calls the provided
	 * function to add metrics. It publishes at once in Immediate mode and for
	 * "lambda-init"; in Batched mode it keeps the values for the next flush().
	 * 
	 * An operation that is not one of the four dimension values is dropped with a
	 * warning. All errors are caught and logged as warnings — metric emission never
	 * interrupts business logic. The warnings hold the error message and the operation.
	 * 
	 * @param {string} operation - Dimension value (e.g., "cache-read", "cache-write", "endpoint-request", "lambda-init")
	 * @param {function} fn - Function that receives the Metrics instance and adds metrics
	 * @private
	 * @example
	 * // Internal usage, inside a record method of MetricsHelper
	 * this._emit("cache-read", (m) => {
	 *   m.addMetric("CacheHit", this.#MetricUnit.Count, 1);
	 * });
	 */
	_emit(operation, fn) {
		if (!this.isActive) {
			return;
		}
		if (!OPERATIONS.includes(operation)) {
			console.warn(`[WARN] MetricsHelper._emit failed: unknown operation (operation ${operation})`);
			return;
		}
		let instance;
		try {
			instance = this.#instanceFor(operation);
		} catch (error) {
			console.warn(`[WARN] MetricsHelper._emit failed: ${error?.message || "Unknown error"} (operation ${operation})`);
			return;
		}
		try {
			fn(instance);
		} catch (error) {
			console.warn(`[WARN] MetricsHelper._emit failed: ${error?.message || "Unknown error"} (operation ${operation})`);
		}
		if (this.#isBatched && operation !== COLD_START_OPERATION) {
			return;
		}
		this.#publishIfStored(operation, instance, "_emit");
	}
}

/* =============================================================================
 * Test Harness
 * -------------------------------------------------------------------------- */

/**
 * Test harness for accessing internal classes and functions for testing purposes.
 * WARNING: This class is for testing only and should NEVER be used in production code.
 * 
 * @private
 */
class TestHarness {
	/**
	 * Get access to internal classes and functions for testing purposes.
	 * WARNING: This method is for testing only and should never be used in production.
	 * 
	 * @returns {{MetricsHelper: typeof MetricsHelper, isValidNamespace: Function, NAMESPACE_PATTERN: RegExp, NAMESPACE_MAX_LENGTH: number, NAMESPACE_MIN_LENGTH: number, OPERATIONS: ReadonlyArray<string>, isMultiConcurrency: function(string|undefined): boolean}} Object containing internal classes and functions
	 * @private
	 * @example
	 * // In tests only - DO NOT use in production
	 * const { MetricsHelper, isValidNamespace } = TestHarness.getInternals();
	 * const helper = new MetricsHelper("TestNamespace", "test-service");
	 * expect(helper.isActive).toBe(false); // when Metrics not installed
	 * expect(isValidNamespace("valid-ns")).toBe(true);
	 */
	static getInternals() {
		return {
			MetricsHelper,
			isValidNamespace,
			NAMESPACE_PATTERN,
			NAMESPACE_MAX_LENGTH,
			NAMESPACE_MIN_LENGTH,
			OPERATIONS,
			isMultiConcurrency
		};
	}
}

/* =============================================================================
 * Module Exports
 * -------------------------------------------------------------------------- */

module.exports = {
	MetricsHelper,
	TestHarness
};
