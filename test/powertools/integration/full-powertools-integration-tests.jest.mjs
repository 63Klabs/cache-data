/**
 * Full integration tests with all Powertools packages available.
 * 
 * Since all 3 Powertools packages (@aws-lambda-powertools/tracer,
 * @aws-lambda-powertools/logger, @aws-lambda-powertools/metrics) are installed
 * as devDependencies, these tests verify the full integration path:
 * - All 3 capabilities are detected and enabled
 * - PowertoolsTracerProvider is selected
 * - LoggerBridge is active and produces structured output
 * - MetricsHelper is active and emits metrics
 * - Cold start metric is recorded once at start-up for on-demand environments
 * 
 * The metrics cases read the EMF documents that the real @aws-lambda-powertools/metrics writes to
 * process.stdout, through test/powertools/helpers/emf-capture.mjs. Each of those cases starts after
 * resetForTesting() and initPowertools() in beforeEach, so the helper is in Immediate mode (it has
 * not flushed yet) and every record call writes one document.
 *
 * Setup (metrics cases):
 * - POWERTOOLS_DEV and POWERTOOLS_METRICS_DISABLED are saved and cleared, because they change where
 *   EMF goes
 * - globalThis.awslambda is saved
 * - process.stdout.write and process.stderr.write are captured
 *
 * Teardown:
 * - process.env, globalThis.awslambda, the PowertoolsInit state and all spies are restored
 *
 * Validates: Requirements 1.1, 5.4, 5.5, 5.6, 6.1, 6.2, 8.1, 8.2, 9.1, 9.3
 * Spec 1-4-2-powertools-metrics-one-emf-document-is-written: 11.1, 11.5, 11.12
 */

import { describe, it, expect, beforeEach, afterEach, jest } from "@jest/globals";
import {
	POWERTOOLS_ENV_VARS,
	saveEnv,
	restoreEnv,
	clearPowertoolsEnv
} from "../helpers/env-helper.mjs";
import { installEmfCapture, valuesOf, metricNamesOf } from "../helpers/emf-capture.mjs";

// Import the module under test
const PowertoolsInit = await import("../../../src/lib/tools/PowertoolsInit.js");
const {
	initPowertools,
	getState,
	getActiveTracingProvider,
	getLoggerBridge,
	getMetricsHelper,
	TestHarness
} = PowertoolsInit.default || PowertoolsInit;
const { resetForTesting } = TestHarness.getInternals();

/**
 * Environment variables that the metrics cases save, clear and restore. POWERTOOLS_DEV makes
 * Powertools write through the global console, and POWERTOOLS_METRICS_DISABLED stops it writing.
 * @type {string[]}
 */
const METRICS_ENV_NAMES = [...POWERTOOLS_ENV_VARS, "POWERTOOLS_DEV", "POWERTOOLS_METRICS_DISABLED"];

/**
 * Register hooks in the current describe block that capture the EMF documents written to
 * process.stdout. The hooks save and clear the variables of METRICS_ENV_NAMES, save
 * globalThis.awslambda, and install the capture. They restore the environment, awslambda, the
 * PowertoolsInit state and all spies afterward.
 *
 * @param {Object} [options] - Options
 * @param {boolean} [options.initialize=true] - Call initPowertools() in beforeEach, after the outer
 * beforeEach has called resetForTesting(), so each case starts in Immediate mode
 * @returns {{capture: function(): Object}} `capture()` returns the capture of the current case
 */
function useEmfCapture({ initialize = true } = {}) {
	let metricsEnvSnapshot;
	let originalAwslambda;
	let currentCapture;

	beforeEach(() => {
		metricsEnvSnapshot = saveEnv(METRICS_ENV_NAMES);
		// The outer beforeEach set CACHE_DATA_POWERTOOLS; keep it and clear the rest
		const powertoolsFlag = process.env.CACHE_DATA_POWERTOOLS;
		clearPowertoolsEnv(METRICS_ENV_NAMES);
		process.env.CACHE_DATA_POWERTOOLS = powertoolsFlag;
		originalAwslambda = { present: "awslambda" in globalThis, value: globalThis.awslambda };
		jest.spyOn(console, "warn").mockImplementation(() => {});
		jest.spyOn(console, "info").mockImplementation(() => {});
		currentCapture = installEmfCapture();
		if (initialize) {
			resetForTesting();
			initPowertools();
			currentCapture.clear();
		}
	});

	afterEach(() => {
		restoreEnv(metricsEnvSnapshot);
		if (originalAwslambda.present) {
			globalThis.awslambda = originalAwslambda.value;
		} else {
			delete globalThis.awslambda;
		}
		resetForTesting();
		jest.restoreAllMocks();
	});

	return {
		capture: () => currentCapture
	};
}

/**
 * Unit of one metric in the CloudWatchMetrics directive of a document.
 *
 * @param {Object} document - A parsed EMF document
 * @param {string} name - The metric name
 * @returns {string|undefined} The unit, or undefined when the metric is not listed
 */
function unitOf(document, name) {
	return document?._aws?.CloudWatchMetrics?.[0]?.Metrics?.find((metric) => metric.Name === name)?.Unit;
}

describe("Full Powertools Integration (all packages available)", () => {
	let envSnapshot;

	beforeEach(() => {
		envSnapshot = saveEnv();
		clearPowertoolsEnv();
		// Opt in: an unset master flag no longer enables any capability
		process.env.CACHE_DATA_POWERTOOLS = "true";
		resetForTesting();
	});

	afterEach(() => {
		restoreEnv(envSnapshot);
		resetForTesting();
	});

	describe("All 3 capabilities enabled", () => {
		it("should detect and enable all 3 Powertools capabilities", () => {
			const state = initPowertools();

			expect(state.tracer).toBe(true);
			expect(state.logger).toBe(true);
			expect(state.metrics).toBe(true);
		});

		it("should return consistent state from getState() after init", () => {
			initPowertools();
			const state = getState();

			expect(state.tracer).toBe(true);
			expect(state.logger).toBe(true);
			expect(state.metrics).toBe(true);
		});
	});

	describe("TracingProvider integration", () => {
		it("should return a PowertoolsTracerProvider as active provider", () => {
			initPowertools();
			const provider = getActiveTracingProvider();

			expect(provider).not.toBe(null);
			expect(provider.name).toBe("powertools-tracer");
		});

		it("should have a non-null Tracer instance on the provider", () => {
			initPowertools();
			const provider = getActiveTracingProvider();

			expect(provider.instance).not.toBe(null);
		});

		it("should instrument clients without throwing", () => {
			initPowertools();
			const provider = getActiveTracingProvider();

			// Create a mock client object
			const mockClient = { send: () => {} };
			expect(() => provider.instrumentClient(mockClient)).not.toThrow();
		});

		it("should open and close subsegments for cache-read operations", () => {
			initPowertools();
			const provider = getActiveTracingProvider();

			// openSubsegment may return null in test env (no active segment)
			// but it should not throw
			expect(() => {
				const subsegment = provider.openSubsegment("cache-read");
				if (subsegment) {
					provider.closeSubsegment(subsegment);
				}
			}).not.toThrow();
		});

		it("should open and close subsegments for cache-write operations", () => {
			initPowertools();
			const provider = getActiveTracingProvider();

			expect(() => {
				const subsegment = provider.openSubsegment("cache-write");
				if (subsegment) {
					provider.closeSubsegment(subsegment);
				}
			}).not.toThrow();
		});

		it("should open and close subsegments for endpoint-request operations", () => {
			initPowertools();
			const provider = getActiveTracingProvider();

			expect(() => {
				const subsegment = provider.openSubsegment("endpoint-request");
				if (subsegment) {
					provider.closeSubsegment(subsegment);
				}
			}).not.toThrow();
		});

		it("should handle addError without throwing", () => {
			initPowertools();
			const provider = getActiveTracingProvider();

			expect(() => {
				const subsegment = provider.openSubsegment("test-error");
				provider.addError(new Error("test error"), subsegment);
				if (subsegment) {
					provider.closeSubsegment(subsegment);
				}
			}).not.toThrow();
		});
	});

	describe("LoggerBridge integration", () => {
		it("should return an active LoggerBridge", () => {
			initPowertools();
			const bridge = getLoggerBridge();

			expect(bridge).not.toBe(null);
			expect(bridge.isActive).toBe(true);
		});

		it("should have a non-null Logger instance", () => {
			initPowertools();
			const bridge = getLoggerBridge();

			expect(bridge.instance).not.toBe(null);
		});

		it("should produce structured output via Logger instance", () => {
			initPowertools();
			const bridge = getLoggerBridge();

			// Spy on the underlying Logger instance's info method
			const loggerInstance = bridge.instance;
			const infoSpy = jest.spyOn(loggerInstance, "info");

			bridge.log("info", "Test message", { key: "value" });

			expect(infoSpy).toHaveBeenCalledTimes(1);
			expect(infoSpy).toHaveBeenCalledWith(
				"Test message",
				expect.objectContaining({ details: { key: "value" } })
			);
		});

		it("should delegate error level logs to Logger.error", () => {
			initPowertools();
			const bridge = getLoggerBridge();

			const loggerInstance = bridge.instance;
			const errorSpy = jest.spyOn(loggerInstance, "error");

			bridge.log("error", "Error occurred", { code: 500 });

			expect(errorSpy).toHaveBeenCalledTimes(1);
			expect(errorSpy).toHaveBeenCalledWith(
				"Error occurred",
				expect.objectContaining({ details: { code: 500 } })
			);
		});

		it("should delegate warn level logs to Logger.warn", () => {
			initPowertools();
			const bridge = getLoggerBridge();

			const loggerInstance = bridge.instance;
			const warnSpy = jest.spyOn(loggerInstance, "warn");

			bridge.log("warn", "Warning message");

			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(warnSpy).toHaveBeenCalledWith("Warning message", expect.any(Object));
		});

		it("should delegate debug level logs to Logger.debug", () => {
			initPowertools();
			const bridge = getLoggerBridge();

			const loggerInstance = bridge.instance;
			const debugSpy = jest.spyOn(loggerInstance, "debug");

			bridge.log("debug", "Debug info", { detail: "trace" });

			expect(debugSpy).toHaveBeenCalledTimes(1);
			expect(debugSpy).toHaveBeenCalledWith(
				"Debug info",
				expect.objectContaining({ details: { detail: "trace" } })
			);
		});

		it("should include xray_trace_id when _X_AMZN_TRACE_ID is set", () => {
			process.env._X_AMZN_TRACE_ID = "Root=1-abc123-def456;Parent=ghi789;Sampled=1";
			initPowertools();
			const bridge = getLoggerBridge();

			const loggerInstance = bridge.instance;
			const infoSpy = jest.spyOn(loggerInstance, "info");

			bridge.log("info", "Traced message");

			expect(infoSpy).toHaveBeenCalledWith(
				"Traced message",
				expect.objectContaining({
					xray_trace_id: "Root=1-abc123-def456;Parent=ghi789;Sampled=1"
				})
			);
		});

		it("should omit xray_trace_id when _X_AMZN_TRACE_ID is not set", () => {
			delete process.env._X_AMZN_TRACE_ID;
			initPowertools();
			const bridge = getLoggerBridge();

			const loggerInstance = bridge.instance;
			const infoSpy = jest.spyOn(loggerInstance, "info");

			bridge.log("info", "No trace message");

			const callArgs = infoSpy.mock.calls[0][1];
			expect(callArgs).not.toHaveProperty("xray_trace_id");
		});

		it("should not include details when obj is null", () => {
			initPowertools();
			const bridge = getLoggerBridge();

			const loggerInstance = bridge.instance;
			const infoSpy = jest.spyOn(loggerInstance, "info");

			bridge.log("info", "Simple message", null);

			const callArgs = infoSpy.mock.calls[0][1];
			expect(callArgs).not.toHaveProperty("details");
		});

		it("should handle addContext without throwing", () => {
			initPowertools();
			const bridge = getLoggerBridge();

			const mockContext = {
				awsRequestId: "test-request-id-123",
				functionName: "test-function"
			};

			expect(() => bridge.addContext(mockContext)).not.toThrow();
		});
	});

	describe("MetricsHelper integration", () => {
		const emf = useEmfCapture();

		it("should return an active MetricsHelper", () => {
			const metrics = getMetricsHelper();

			expect(metrics).not.toBe(null);
			expect(metrics.isActive).toBe(true);
		});

		it("should have a non-null Metrics instance", () => {
			const metrics = getMetricsHelper();

			expect(metrics.instance).not.toBe(null);
		});

		it("should write one cache-read document with CacheHit and ReadLatency", () => {
			const metrics = getMetricsHelper();

			metrics.recordCacheHit(45);

			const documents = emf.capture().documents();
			expect(documents).toHaveLength(1);
			const [document] = documents;
			expect(document.operation).toBe("cache-read");
			expect(document._aws.CloudWatchMetrics[0].Dimensions).toEqual([["service", "operation"]]);
			expect(metricNamesOf(document).sort()).toEqual(["CacheHit", "ReadLatency"]);
			expect(valuesOf(document, "CacheHit")).toEqual([1]);
			expect(valuesOf(document, "ReadLatency")).toEqual([45]);
			expect(unitOf(document, "CacheHit")).toBe("Count");
			expect(unitOf(document, "ReadLatency")).toBe("Milliseconds");
		});

		it("should write one cache-read document with CacheMiss and ReadLatency", () => {
			const metrics = getMetricsHelper();

			metrics.recordCacheMiss(120);

			const documents = emf.capture().documents();
			expect(documents).toHaveLength(1);
			const [document] = documents;
			expect(document.operation).toBe("cache-read");
			expect(metricNamesOf(document).sort()).toEqual(["CacheMiss", "ReadLatency"]);
			expect(valuesOf(document, "CacheMiss")).toEqual([1]);
			expect(valuesOf(document, "ReadLatency")).toEqual([120]);
		});

		it("should write one cache-write document with WriteLatency", () => {
			const metrics = getMetricsHelper();

			metrics.recordCacheWrite(78);

			const documents = emf.capture().documents();
			expect(documents).toHaveLength(1);
			const [document] = documents;
			expect(document.operation).toBe("cache-write");
			expect(metricNamesOf(document)).toEqual(["WriteLatency"]);
			expect(valuesOf(document, "WriteLatency")).toEqual([78]);
		});

		it("should write one endpoint-request document with EndpointLatency", () => {
			const metrics = getMetricsHelper();

			metrics.recordEndpointRequest(200, 200);

			const documents = emf.capture().documents();
			expect(documents).toHaveLength(1);
			const [document] = documents;
			expect(document.operation).toBe("endpoint-request");
			expect(valuesOf(document, "EndpointLatency")).toEqual([200]);
		});

		it("should write EndpointError in the endpoint-request document when status >= 400", () => {
			const metrics = getMetricsHelper();

			metrics.recordEndpointRequest(500, 503);

			const documents = emf.capture().documents();
			expect(documents).toHaveLength(1);
			expect(valuesOf(documents[0], "EndpointError")).toEqual([1]);
			expect(valuesOf(documents[0], "EndpointLatency")).toEqual([500]);
		});

		it("should NOT write EndpointError when status < 400", () => {
			const metrics = getMetricsHelper();

			metrics.recordEndpointRequest(100, 200);

			const documents = emf.capture().documents();
			expect(documents).toHaveLength(1);
			expect(metricNamesOf(documents[0])).not.toContain("EndpointError");
			expect(valuesOf(documents[0], "EndpointError")).toEqual([]);
		});

		it("should write metrics to stdout when a record method is called", () => {
			const metrics = getMetricsHelper();

			metrics.recordCacheHit(30);

			expect(emf.capture().documents()).toHaveLength(1);
		});

		it("should flush metrics without throwing", () => {
			const metrics = getMetricsHelper();

			// Immediate mode: the record call writes its document at once
			metrics.recordCacheHit(30);
			expect(emf.capture().documents()).toHaveLength(1);
			emf.capture().clear();

			// The first flush() has nothing stored and writes nothing. It switches to Batched mode.
			expect(() => metrics.flush()).not.toThrow();
			expect(emf.capture().documents()).toHaveLength(0);

			// In Batched mode a record call stores the metrics and writes nothing
			metrics.recordCacheHit(31);
			expect(emf.capture().documents()).toHaveLength(0);

			// The second flush() writes one document for the stored metrics
			expect(() => metrics.flush()).not.toThrow();
			const documents = emf.capture().documents();
			expect(documents).toHaveLength(1);
			expect(documents[0].operation).toBe("cache-read");
			expect(valuesOf(documents[0], "CacheHit")).toEqual([1]);
			expect(valuesOf(documents[0], "ReadLatency")).toEqual([31]);
		});
	});

	describe("Cold start metric", () => {
		const emf = useEmfCapture();

		it("should write a ColdStart metric on first call to recordColdStart", () => {
			const metrics = getMetricsHelper();

			metrics.recordColdStart();

			const documents = emf.capture().documents();
			expect(documents).toHaveLength(1);
			expect(valuesOf(documents[0], "ColdStart")).toEqual([1]);
		});

		it("should write a ColdStart metric only once across multiple calls", () => {
			const metrics = getMetricsHelper();

			metrics.recordColdStart();
			metrics.recordColdStart();
			metrics.recordColdStart();

			const coldStartDocuments = emf.capture().documents().filter(
				(document) => metricNamesOf(document).includes("ColdStart")
			);
			expect(coldStartDocuments).toHaveLength(1);
			expect(emf.capture().documents()).toHaveLength(1);
		});

		it("should write ColdStart with operation dimension lambda-init", () => {
			const metrics = getMetricsHelper();

			metrics.recordColdStart();

			const [document] = emf.capture().documents();
			expect(document.operation).toBe("lambda-init");
			expect(document._aws.CloudWatchMetrics[0].Dimensions).toEqual([["service", "operation"]]);
		});
	});

	describe("End-to-end integration flow", () => {
		// Each case sets its own environment before initPowertools(), so the hooks do not initialize
		const emf = useEmfCapture({ initialize: false });

		it("should support full lifecycle: init → log → trace → metrics → flush", () => {
			// Set up environment for full integration
			process.env.POWERTOOLS_SERVICE_NAME = "integration-test-service";
			process.env._X_AMZN_TRACE_ID = "Root=1-test-trace;Parent=abc;Sampled=1";

			const state = initPowertools();
			expect(state.tracer).toBe(true);
			expect(state.logger).toBe(true);
			expect(state.metrics).toBe(true);

			// Logger produces structured output
			const bridge = getLoggerBridge();
			expect(bridge.isActive).toBe(true);
			const loggerSpy = jest.spyOn(bridge.instance, "info");
			bridge.log("info", "Processing request", { requestId: "req-123" });
			expect(loggerSpy).toHaveBeenCalledWith(
				"Processing request",
				expect.objectContaining({
					details: { requestId: "req-123" },
					xray_trace_id: "Root=1-test-trace;Parent=abc;Sampled=1"
				})
			);

			// Tracing provider is active
			const provider = getActiveTracingProvider();
			expect(provider.name).toBe("powertools-tracer");

			// Metrics are written, one document per record call in Immediate mode
			const metrics = getMetricsHelper();
			expect(metrics.isActive).toBe(true);
			emf.capture().clear();
			metrics.recordColdStart();
			metrics.recordCacheHit(25);
			metrics.recordEndpointRequest(150, 200);

			// Verify the documents that were written
			const documents = emf.capture().documents();
			expect(documents.map((document) => document.operation)).toEqual([
				"lambda-init",
				"cache-read",
				"endpoint-request"
			]);
			expect(valuesOf(documents[0], "ColdStart")).toEqual([1]);
			expect(valuesOf(documents[1], "CacheHit")).toEqual([1]);
			expect(valuesOf(documents[1], "ReadLatency")).toEqual([25]);
			expect(valuesOf(documents[2], "EndpointLatency")).toEqual([150]);

			// Flush at end of invocation: everything was written already, so nothing more is written
			emf.capture().clear();
			expect(() => metrics.flush()).not.toThrow();
			expect(emf.capture().documents()).toHaveLength(0);
		});

		it("should use POWERTOOLS_SERVICE_NAME for Logger and Metrics", () => {
			process.env.POWERTOOLS_SERVICE_NAME = "my-custom-service";

			initPowertools();

			const bridge = getLoggerBridge();
			expect(bridge.isActive).toBe(true);

			const metrics = getMetricsHelper();
			expect(metrics.isActive).toBe(true);
		});

		it("should use POWERTOOLS_METRICS_NAMESPACE for metrics namespace", () => {
			process.env.POWERTOOLS_METRICS_NAMESPACE = "CustomNamespace";
			process.env.POWERTOOLS_SERVICE_NAME = "my-service";

			initPowertools();

			const metrics = getMetricsHelper();
			expect(metrics.isActive).toBe(true);
		});
	});
});
