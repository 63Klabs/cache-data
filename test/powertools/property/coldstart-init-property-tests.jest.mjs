/**
 * Property tests for the start-up ColdStart record of PowertoolsInit.
 *
 * Properties Tested:
 * - Property 1 (Gate): after a fresh initPowertools() with Metrics on, exactly one
 *   ColdStart record is made when the value of AWS_LAMBDA_INITIALIZATION_TYPE, trimmed,
 *   is "on-demand", and none otherwise (including an absent variable)
 * - Property 2 (At most once): for any sequence of initPowertools() and
 *   recordColdStart() calls after a fresh initPowertools() in an on-demand
 *   environment, the process holds exactly one ColdStart record, with operation "lambda-init"
 * - Property 3 (Endpoint path records no ColdStart): for any sequence of
 *   Endpoint.send() calls against a mocked transport, with any mix of success, error
 *   status and thrown error, no ColdStart record is made, one EndpointLatency is
 *   recorded per call, and one EndpointError is recorded per status >= 400 or throw
 *
 * Oracle: Property 1 compares with `drawn.value.trim() === "on-demand"`, written in this
 * file. It does not call the gate of the implementation.
 *
 * Generators: no generator is filtered by the predicate its property asserts. The
 * whitespace pads hold no NUL character, so process.env round-trips every drawn value
 * (checked on every present draw of Property 1).
 *
 * Setup: Powertools variables are saved and cleared, console methods are silenced, the
 * emit recorder replaces MetricsHelper.prototype._emit, and each run starts with
 * resetForTesting() and recorder.clear(). Teardown restores the environment, the tracer
 * instance, the PowertoolsInit state and every Jest spy.
 *
 * No `seed` option is passed to fc.assert, so the global FC_SEED hook applies.
 * No child process and no network call: ApiRequest.prototype.send is mocked.
 *
 * Validates: Requirements 2.1, 2.3, 3.1, 3.2, 5.1, 5.3, 6.3, 11.9, 11.10, 11.11, 11.12
 *
 * Related Tests:
 * - test/powertools/unit/coldstart-init-unit-tests.jest.mjs
 * - test/powertools/integration/endpoint-coldstart-integration-tests.jest.mjs
 *
 * @private
 * @module test/powertools/property/coldstart-init-property-tests
 */
import { describe, it, expect, beforeEach, afterEach, jest } from "@jest/globals";
import fc from "fast-check";
import {
	saveEnv,
	restoreEnv,
	clearPowertoolsEnv
} from "../helpers/env-helper.mjs";
import { installEmitRecorder } from "../helpers/emit-recorder.mjs";

// One registry for all modules, so a stub on MetricsHelper.prototype reaches the
// helper that initPowertools() creates and the one Endpoint.send() reads.
const PowertoolsInitModule = await import("../../../src/lib/tools/PowertoolsInit.js");
const MetricsHelperModule = await import("../../../src/lib/utils/MetricsHelper.js");
const ApiRequestModule = await import("../../../src/lib/tools/ApiRequest.class.js");
const EndpointModule = await import("../../../src/lib/dao-endpoint.js");

const { initPowertools, getMetricsHelper, TestHarness } = PowertoolsInitModule.default || PowertoolsInitModule;
const { MetricsHelper } = MetricsHelperModule;
const ApiRequest = ApiRequestModule.default || ApiRequestModule;
const endpoint = EndpointModule.default || EndpointModule;
const { resetForTesting, powertoolsState } = TestHarness.getInternals();

const INIT_TYPE_VAR = "AWS_LAMBDA_INITIALIZATION_TYPE";
const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"];
const CONNECTION = { host: "api.example.com", path: "/items" };

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

// Whitespace that String.prototype.trim() removes. No NUL, so process.env round-trips
const trimmedWhitespace = fc.constantFrom(" ", "\t", "\n", "\r", "\u00a0", "\ufeff", "\u2028");
const pad = fc.array(trimmedWhitespace, { maxLength: 3 }).map((chars) => chars.join(""));

// Known values, the empty string and arbitrary printable-ASCII strings
const knownValue = fc.constantFrom("on-demand", "provisioned-concurrency", "snap-start", "");
const core = fc.oneof(
	{ weight: 3, arbitrary: knownValue },
	{ weight: 2, arbitrary: fc.mixedCase(knownValue) },
	{ weight: 2, arbitrary: fc.string({ maxLength: 30 }) }
);

// A labeled initialization type: absent, or a padded value
const initType = fc.oneof(
	fc.constant({ present: false }),
	fc.tuple(pad, core, pad).map(([before, value, after]) => ({ present: true, value: before + value + after }))
);

// Sequence of 1 to 10 calls: initPowertools() or MetricsHelper.recordColdStart()
const callSequence = fc.array(fc.constantFrom("init", "record"), { minLength: 1, maxLength: 10 });

// Endpoint outcomes: a status below 400, a status of 400 or more, or a transport throw
const outcome = fc.oneof(
	fc.integer({ min: 200, max: 399 }).map((statusCode) => ({ kind: "status", statusCode })),
	fc.integer({ min: 400, max: 599 }).map((statusCode) => ({ kind: "status", statusCode })),
	fc.constant({ kind: "throw" })
);
const outcomes = fc.array(outcome, { minLength: 1, maxLength: 5 });

/**
 * Build a fresh mocked transport response. A fresh object per call, because
 * Endpoint.send() replaces the body of the object it receives.
 *
 * @param {number} statusCode - HTTP status code of the mocked response
 * @returns {Object} Response format object with a JSON text body
 */
function mockedResponse(statusCode) {
	return ApiRequest.responseFormat(statusCode < 400, statusCode, "EXAMPLE", {}, "{\"ok\":true}");
}

describe("PowertoolsInit start-up ColdStart properties", () => {
	let envSnapshot;
	let recorder;
	let originalTracerInstance;

	beforeEach(() => {
		envSnapshot = saveEnv();
		clearPowertoolsEnv();
		for (const method of CONSOLE_METHODS) {
			jest.spyOn(console, method).mockImplementation(() => {});
		}
		resetForTesting();
		originalTracerInstance = powertoolsState.tracer.instance;
		recorder = installEmitRecorder(MetricsHelper);
	});

	afterEach(() => {
		// Restore the tracer instance before resetForTesting() clears the state
		powertoolsState.tracer.instance = originalTracerInstance;
		restoreEnv(envSnapshot);
		resetForTesting();
		jest.restoreAllMocks();
	});

	/**
	 * Start a run: fresh state, empty recorder, Metrics on.
	 */
	function startRun() {
		resetForTesting();
		recorder.clear();
		process.env.CACHE_DATA_POWERTOOLS_METRICS = "true";
	}

	describe("Property 1: Gate", () => {
		/**
		 * **Validates: Requirements 2.1, 3.1, 3.2**
		 */
		it("Property: exactly one ColdStart record when the trimmed value is on-demand, none otherwise", () => {
			fc.assert(
				fc.property(initType, (drawn) => {
					startRun();
					if (drawn.present) {
						process.env[INIT_TYPE_VAR] = drawn.value;
						// Premise: the value reads back unchanged
						expect(process.env[INIT_TYPE_VAR]).toBe(drawn.value);
					} else {
						delete process.env[INIT_TYPE_VAR];
					}
					initPowertools();
					// Oracle written in the test, not the implementation's gate
					const expected = drawn.present && drawn.value.trim() === "on-demand" ? 1 : 0;
					expect(recorder.coldStartRecords()).toHaveLength(expected);
				}),
				{ numRuns: 200 }
			);
		});
	});

	describe("Property 2: At most once", () => {
		/**
		 * **Validates: Requirements 2.3, 6.3**
		 */
		it("Property: any sequence of init and record calls leaves exactly one ColdStart record", () => {
			fc.assert(
				fc.property(callSequence, (calls) => {
					startRun();
					process.env[INIT_TYPE_VAR] = "on-demand";
					initPowertools();
					for (const call of calls) {
						if (call === "init") {
							initPowertools();
						} else {
							getMetricsHelper().recordColdStart();
						}
					}
					const records = recorder.coldStartRecords();
					expect(records).toHaveLength(1);
					expect(records[0].operation).toBe("lambda-init");
				}),
				{ numRuns: 100 }
			);
		});
	});

	describe("Property 3: Endpoint path records no ColdStart", () => {
		/**
		 * **Validates: Requirements 5.1, 5.3**
		 */
		it("Property: Endpoint.send() makes no ColdStart record and keeps EndpointLatency and EndpointError", async () => {
			const sendSpy = jest.spyOn(ApiRequest.prototype, "send");

			await fc.assert(
				fc.asyncProperty(outcomes, async (drawnOutcomes) => {
					startRun();
					process.env[INIT_TYPE_VAR] = "on-demand";
					initPowertools();
					// Premise: the run is not vacuous, the start-up record was made
					expect(recorder.coldStartRecords()).toHaveLength(1);
					recorder.clear();

					sendSpy.mockReset();
					for (const drawn of drawnOutcomes) {
						if (drawn.kind === "throw") {
							sendSpy.mockImplementationOnce(async () => {
								throw new Error("example transport failure");
							});
						} else {
							sendSpy.mockImplementationOnce(async () => mockedResponse(drawn.statusCode));
						}
					}

					for (let call = 0; call < drawnOutcomes.length; call++) {
						await endpoint.send({ ...CONNECTION });
					}

					const expectedErrors = drawnOutcomes.filter(
						(drawn) => drawn.kind === "throw" || drawn.statusCode >= 400
					).length;

					expect(sendSpy).toHaveBeenCalledTimes(drawnOutcomes.length);
					expect(recorder.coldStartRecords()).toHaveLength(0);
					expect(recorder.records.filter((record) => record.operation === "lambda-init")).toHaveLength(0);
					expect(recorder.metricCount("EndpointLatency")).toBe(drawnOutcomes.length);
					expect(recorder.metricCount("EndpointError")).toBe(expectedErrors);
				}),
				{ numRuns: 100 }
			);
		});
	});
});
