/**
 * Endpoint path ColdStart integration tests.
 *
 * Verifies that the Endpoint path (endpoint.send(), endpoint.get() and
 * endpoint.getDataDirectFromURI()) makes no ColdStart record, on the first call
 * or on any later call, and that its other instrumentation is unchanged:
 * - one EndpointLatency metric with operation "endpoint-request" per call
 * - one `endpoint-request` operation per call
 * - the returned object for a 200 response, a 503 response and a transport throw
 * - src/lib/dao-endpoint.js no longer holds the ColdStart tracking
 *
 * The ColdStart metric is recorded once at start-up by initPowertools() for
 * on-demand environments. Every test mocks ApiRequest.prototype.send, so no
 * network call is made. MetricsHelper.prototype._emit is replaced with the emit
 * recorder, so nothing is written to stdout.
 *
 * Validates: Requirements 5.1, 5.2, 5.3, 5.4, 11.5, 11.12, 11.13
 *
 * @private
 * @module test/powertools/integration/endpoint-coldstart-integration-tests
 */
import { describe, it, expect, beforeEach, afterEach, jest } from "@jest/globals";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
	saveEnv,
	restoreEnv,
	clearPowertoolsEnv
} from "../helpers/env-helper.mjs";
import { installEmitRecorder } from "../helpers/emit-recorder.mjs";

// One registry for all four modules, so a stub on MetricsHelper.prototype reaches
// the helper that initPowertools() creates and the one Endpoint.send() reads.
const PowertoolsInitModule = await import("../../../src/lib/tools/PowertoolsInit.js");
const MetricsHelperModule = await import("../../../src/lib/utils/MetricsHelper.js");
const ApiRequestModule = await import("../../../src/lib/tools/ApiRequest.class.js");
const EndpointModule = await import("../../../src/lib/dao-endpoint.js");

const { initPowertools, getMetricsHelper, TestHarness } = PowertoolsInitModule.default || PowertoolsInitModule;
const { MetricsHelper } = MetricsHelperModule;
const ApiRequest = ApiRequestModule.default || ApiRequestModule;
const endpoint = EndpointModule.default || EndpointModule;
const { resetForTesting, powertoolsState } = TestHarness.getInternals();

const __dirname = dirname(fileURLToPath(import.meta.url));
const ENDPOINT_SOURCE_PATH = join(__dirname, "../../../src/lib/dao-endpoint.js");

const CONNECTION = { host: "api.example.com", path: "/items", note: "example-service request" };
const LATER_CALLS = 3;

/**
 * Build a fresh mocked transport response. A fresh object per call, because
 * Endpoint.send() replaces the body of the object it receives.
 *
 * @param {number} statusCode - HTTP status code of the mocked response
 * @returns {Object} Response format object with a JSON text body
 */
function mockedResponse(statusCode) {
	const success = statusCode < 400;
	return ApiRequest.responseFormat(
		success,
		statusCode,
		success ? "SUCCESS" : "FAIL",
		{ "content-type": "application/json" },
		JSON.stringify({ ok: success })
	);
}

describe("Endpoint path makes no ColdStart record", () => {
	let envSnapshot;
	let originalTracerInstance;
	let recorder;
	let sendSpy;

	beforeEach(() => {
		envSnapshot = saveEnv();
		clearPowertoolsEnv();
		process.env.CACHE_DATA_POWERTOOLS_METRICS = "true";
		process.env.AWS_LAMBDA_INITIALIZATION_TYPE = "on-demand";
		jest.spyOn(console, "log").mockImplementation(() => {});
		jest.spyOn(console, "info").mockImplementation(() => {});
		jest.spyOn(console, "warn").mockImplementation(() => {});
		jest.spyOn(console, "error").mockImplementation(() => {});
		jest.spyOn(console, "debug").mockImplementation(() => {});
		resetForTesting();
		recorder = installEmitRecorder(MetricsHelper);
		initPowertools();
		recorder.clear();
		originalTracerInstance = powertoolsState.tracer.instance;
		sendSpy = jest.spyOn(ApiRequest.prototype, "send").mockImplementation(async () => mockedResponse(200));
	});

	afterEach(() => {
		// Restore the tracer instance before resetForTesting() clears the state
		powertoolsState.tracer.instance = originalTracerInstance;
		restoreEnv(envSnapshot);
		resetForTesting();
		jest.restoreAllMocks();
	});

	it("should run against the real MetricsHelper class (premise)", () => {
		const helper = getMetricsHelper();
		expect(helper).toBeInstanceOf(MetricsHelper);
		expect(helper.isActive).toBe(true);
	});

	const entryPoints = [
		["endpoint.send()", "send"],
		["endpoint.get()", "get"],
		["endpoint.getDataDirectFromURI()", "getDataDirectFromURI"]
	];

	describe.each(entryPoints)("%s", (_label, functionName) => {
		it("should make no ColdStart record on the first call or on three later calls", async () => {
			for (let call = 0; call <= LATER_CALLS; call++) {
				const result = await endpoint[functionName](CONNECTION);
				expect(result.statusCode).toBe(200);
				expect(recorder.coldStartRecords()).toHaveLength(0);
				expect(recorder.metricCount("ColdStart")).toBe(0);
			}
			expect(sendSpy).toHaveBeenCalledTimes(LATER_CALLS + 1);
		});

		it("should record one EndpointLatency with operation endpoint-request per call", async () => {
			for (let call = 1; call <= LATER_CALLS + 1; call++) {
				await endpoint[functionName](CONNECTION);
				expect(recorder.metricCount("EndpointLatency")).toBe(call);
			}
			const latencyRecords = recorder.records.filter((record) =>
				record.metrics.some((metric) => metric.name === "EndpointLatency")
			);
			expect(latencyRecords).toHaveLength(LATER_CALLS + 1);
			for (const record of latencyRecords) {
				expect(record.operation).toBe("endpoint-request");
			}
			expect(recorder.records.filter((record) => record.operation === "lambda-init")).toHaveLength(0);
		});

		it("should run one endpoint-request operation per call", async () => {
			const fakeProvider = {
				name: "fake",
				captureOperation: jest.fn(async (_name, fn) => fn({})),
				openSubsegment: jest.fn(),
				closeSubsegment: jest.fn(),
				addError: jest.fn()
			};
			powertoolsState.tracer.instance = fakeProvider;
			for (let call = 1; call <= LATER_CALLS + 1; call++) {
				await endpoint[functionName](CONNECTION);
				expect(fakeProvider.captureOperation).toHaveBeenCalledTimes(call);
			}
			for (const args of fakeProvider.captureOperation.mock.calls) {
				expect(args[0]).toBe("endpoint-request");
			}
			expect(fakeProvider.openSubsegment).not.toHaveBeenCalled();
			expect(fakeProvider.closeSubsegment).not.toHaveBeenCalled();
			expect(fakeProvider.addError).not.toHaveBeenCalled();
		});
	});

	describe("returned object", () => {
		it("should return the mocked 200 response with its body parsed from JSON", async () => {
			const result = await endpoint.send(CONNECTION);
			expect(result).toEqual({
				success: true,
				statusCode: 200,
				message: "SUCCESS",
				headers: { "content-type": "application/json" },
				body: { ok: true }
			});
		});

		it("should return the mocked 503 response with its body parsed from JSON", async () => {
			sendSpy.mockImplementation(async () => mockedResponse(503));
			const result = await endpoint.send(CONNECTION);
			expect(result).toEqual({
				success: false,
				statusCode: 503,
				message: "FAIL",
				headers: { "content-type": "application/json" },
				body: { ok: false }
			});
			expect(recorder.coldStartRecords()).toHaveLength(0);
			expect(recorder.metricCount("EndpointLatency")).toBe(1);
			expect(recorder.metricCount("EndpointError")).toBe(1);
		});

		it("should return success false and statusCode 500 when the transport throws", async () => {
			sendSpy.mockRejectedValue(new Error("example transport failure"));
			const result = await endpoint.send(CONNECTION);
			expect(result.success).toBe(false);
			expect(result.statusCode).toBe(500);
			expect(recorder.coldStartRecords()).toHaveLength(0);
			expect(recorder.metricCount("EndpointLatency")).toBe(1);
			expect(recorder.metricCount("EndpointError")).toBe(1);
		});
	});

	describe("source", () => {
		it("should hold neither _coldStartRecorded nor recordColdStart in src/lib/dao-endpoint.js", () => {
			const source = readFileSync(ENDPOINT_SOURCE_PATH, "utf8");
			expect(source).not.toContain("_coldStartRecorded");
			expect(source).not.toContain("recordColdStart");
		});
	});
});
