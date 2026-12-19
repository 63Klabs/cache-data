/**
 * Unit tests for the start-up ColdStart record of PowertoolsInit.
 *
 * Purpose: Verify that initPowertools() records the ColdStart metric once, after the
 * Summary line, only when Metrics is on and AWS_LAMBDA_INITIALIZATION_TYPE, trimmed,
 * is exactly "on-demand", and that every other path records nothing.
 *
 * Covers:
 * - Premise: the stub on MetricsHelper.prototype reaches the helper that initPowertools() creates
 * - isOnDemandInitialization() gate table (eleven literal rows)
 * - One record with operation "lambda-init" and no other record
 * - No record for other initialization types, Metrics off, inactive helper, Not opted in
 * - Second initPowertools() call records nothing and writes nothing
 * - Order against the Summary line
 * - Summary line and return value unchanged by the record
 * - The variable is read only when Metrics is on (Proxy over a copy of process.env)
 * - The variable's value is never logged or recorded
 * - A throw during the record is caught and the return value is unchanged
 * - The record does not depend on flush or on any other module
 *
 * Setup: all Powertools variables are cleared, the emit recorder is installed and the
 * run-once guard is reset before each test. Teardown restores the original process.env
 * object and its values, resets PowertoolsInit state and restores every mock.
 *
 * Note: run with the Powertools variables unset in the shell. This file imports only
 * PowertoolsInit.js, MetricsHelper.js and the test helpers.
 *
 * Related Tests:
 * - test/powertools/unit/powertools-opt-in-unit-tests.jest.mjs
 * - test/powertools/unit/metrics-helper-tests.jest.mjs
 * - test/powertools/property/coldstart-init-property-tests.jest.mjs
 */

import { describe, it, expect, beforeEach, afterEach, jest } from "@jest/globals";
import {
	saveEnv,
	restoreEnv,
	clearPowertoolsEnv
} from "../helpers/env-helper.mjs";
import { installEmitRecorder } from "../helpers/emit-recorder.mjs";

const PowertoolsInit = await import("../../../src/lib/tools/PowertoolsInit.js");
const { initPowertools, getMetricsHelper, TestHarness } = PowertoolsInit.default || PowertoolsInit;
const { MetricsHelper } = await import("../../../src/lib/utils/MetricsHelper.js");

const INIT_TYPE_VAR = "AWS_LAMBDA_INITIALIZATION_TYPE";
const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"];
const SUMMARY_METRICS_ON = "[PowertoolsInit] tracer=none logger=off metrics=on";

/** Every variable these tests set or clear, restored in afterEach. */
const ENV_VARS = [
	"CACHE_DATA_POWERTOOLS",
	"CACHE_DATA_POWERTOOLS_TRACER",
	"CACHE_DATA_POWERTOOLS_LOGGER",
	"CACHE_DATA_POWERTOOLS_METRICS",
	"POWERTOOLS_SERVICE_NAME",
	"POWERTOOLS_METRICS_NAMESPACE",
	"CacheData_AWSXRayOn",
	"CACHE_DATA_AWS_X_RAY_ON",
	"_X_AMZN_TRACE_ID",
	INIT_TYPE_VAR
];

/**
 * Replace every console method under test with a silent spy.
 *
 * @returns {Object<string, jest.SpyInstance>} Spies keyed by console method name
 */
function spyOnConsole() {
	const spies = {};
	for (const method of CONSOLE_METHODS) {
		spies[method] = jest.spyOn(console, method).mockImplementation(() => {});
	}
	return spies;
}

/**
 * Flatten every argument of every recorded console call into strings.
 *
 * @param {Object<string, jest.SpyInstance>} spies - Spies from spyOnConsole()
 * @returns {Array<string>} One string per console argument
 */
function allConsoleArguments(spies) {
	const lines = [];
	for (const method of CONSOLE_METHODS) {
		for (const call of spies[method].mock.calls) {
			for (const arg of call) {
				lines.push(String(arg));
			}
		}
	}
	return lines;
}

/**
 * Count calls across all spied console methods.
 *
 * @param {Object<string, jest.SpyInstance>} spies - Spies from spyOnConsole()
 * @returns {number} Total call count
 */
function totalConsoleCalls(spies) {
	return CONSOLE_METHODS.reduce((sum, method) => sum + spies[method].mock.calls.length, 0);
}

/**
 * Set environment variables from an object. A value of undefined deletes the variable.
 *
 * @param {Object<string, string|undefined>} vars - Variable names and values
 */
function applyEnv(vars) {
	for (const [name, value] of Object.entries(vars)) {
		if (value === undefined) {
			delete process.env[name];
		} else {
			process.env[name] = value;
		}
	}
}

describe("PowertoolsInit start-up ColdStart record", () => {
	let envSnapshot;
	let originalEnvObject;
	let spies;
	let recorder;

	beforeEach(() => {
		originalEnvObject = process.env;
		envSnapshot = saveEnv(ENV_VARS);
		clearPowertoolsEnv(ENV_VARS);
		TestHarness.getInternals().resetForTesting();
		spies = spyOnConsole();
		recorder = installEmitRecorder(MetricsHelper);
	});

	afterEach(() => {
		// Restore the original object first, then its values
		process.env = originalEnvObject;
		restoreEnv(envSnapshot);
		TestHarness.getInternals().resetForTesting();
		jest.restoreAllMocks();
	});

	describe("premise", () => {
		it("should create a MetricsHelper from the same module registry as the test", () => {
			applyEnv({ CACHE_DATA_POWERTOOLS_METRICS: "true" });
			initPowertools();
			expect(getMetricsHelper() instanceof MetricsHelper).toBe(true);
		});
	});

	describe("isOnDemandInitialization() gate table", () => {
		it.each([
			["on-demand", true],
			["  on-demand\n", true],
			["\u00a0on-demand", true],
			["On-Demand", false],
			["ON-DEMAND", false],
			["on-demand-x", false],
			["on demand", false],
			["provisioned-concurrency", false],
			["snap-start", false],
			["", false],
			[undefined, false]
		])("should return the expected result for %j", (value, expected) => {
			const { isOnDemandInitialization } = TestHarness.getInternals();
			applyEnv({ [INIT_TYPE_VAR]: value });
			expect(isOnDemandInitialization()).toBe(expected);
		});
	});

	describe("one record", () => {
		it("should record ColdStart once with operation lambda-init when Metrics is on and on-demand", () => {
			applyEnv({ CACHE_DATA_POWERTOOLS_METRICS: "true", [INIT_TYPE_VAR]: "on-demand" });
			initPowertools();
			expect(recorder.records).toEqual([
				{
					operation: "lambda-init",
					metrics: [{ name: "ColdStart", unit: expect.anything(), value: 1 }]
				}
			]);
			expect(recorder.records[0].metrics[0].unit).toBe("Count");
		});
	});

	describe("no record", () => {
		it.each([
			["provisioned-concurrency", { CACHE_DATA_POWERTOOLS_METRICS: "true", [INIT_TYPE_VAR]: "provisioned-concurrency" }],
			["snap-start", { CACHE_DATA_POWERTOOLS_METRICS: "true", [INIT_TYPE_VAR]: "snap-start" }],
			["an empty value", { CACHE_DATA_POWERTOOLS_METRICS: "true", [INIT_TYPE_VAR]: "" }],
			["an absent variable", { CACHE_DATA_POWERTOOLS_METRICS: "true" }],
			["Metrics off", { CACHE_DATA_POWERTOOLS_LOGGER: "true", [INIT_TYPE_VAR]: "on-demand" }],
			["Not opted in", { [INIT_TYPE_VAR]: "on-demand" }],
			["CACHE_DATA_POWERTOOLS=false with Metrics flag", {
				CACHE_DATA_POWERTOOLS: "false",
				CACHE_DATA_POWERTOOLS_METRICS: "true",
				[INIT_TYPE_VAR]: "on-demand"
			}]
		])("should make no ColdStart record for %s", (label, env) => {
			applyEnv(env);
			initPowertools();
			expect(recorder.coldStartRecords()).toHaveLength(0);
			expect(recorder.records).toHaveLength(0);
		});

		it("should make no ColdStart record when the Metrics helper is not active", () => {
			jest.spyOn(MetricsHelper.prototype, "isActive", "get").mockReturnValue(false);
			applyEnv({ CACHE_DATA_POWERTOOLS_METRICS: "true", [INIT_TYPE_VAR]: "on-demand" });
			initPowertools();
			expect(recorder.coldStartRecords()).toHaveLength(0);
		});
	});

	describe("second call", () => {
		it("should record nothing and write nothing on a second initPowertools() call", () => {
			applyEnv({ CACHE_DATA_POWERTOOLS_METRICS: "true", [INIT_TYPE_VAR]: "on-demand" });
			initPowertools();
			expect(recorder.coldStartRecords()).toHaveLength(1);
			for (const method of CONSOLE_METHODS) {
				spies[method].mockClear();
			}
			initPowertools();
			expect(recorder.coldStartRecords()).toHaveLength(1);
			expect(totalConsoleCalls(spies)).toBe(0);
		});
	});

	describe("order", () => {
		it("should record ColdStart after the Summary line", () => {
			applyEnv({ CACHE_DATA_POWERTOOLS_METRICS: "true", [INIT_TYPE_VAR]: "on-demand" });
			initPowertools();
			expect(spies.info).toHaveBeenCalledTimes(1);
			expect(spies.info).toHaveBeenCalledWith(SUMMARY_METRICS_ON);
			expect(recorder.spy.mock.invocationCallOrder).toHaveLength(1);
			expect(spies.info.mock.invocationCallOrder[0]).toBeLessThan(recorder.spy.mock.invocationCallOrder[0]);
		});
	});

	describe("Summary line and state unchanged", () => {
		it.each([
			["CACHE_DATA_POWERTOOLS=true", { CACHE_DATA_POWERTOOLS: "true" }],
			["CACHE_DATA_POWERTOOLS_METRICS=true", { CACHE_DATA_POWERTOOLS_METRICS: "true" }]
		])("should write the same Summary line and return the same state for %s", (label, flags) => {
			const run = (initType) => {
				TestHarness.getInternals().resetForTesting();
				for (const method of CONSOLE_METHODS) {
					spies[method].mockClear();
				}
				clearPowertoolsEnv(ENV_VARS);
				applyEnv({ ...flags, [INIT_TYPE_VAR]: initType });
				const state = initPowertools();
				return { state, info: spies.info.mock.calls.map((call) => call.join(" ")) };
			};
			const withVariable = run("on-demand");
			const withoutVariable = run(undefined);
			expect(withVariable.state).toEqual(withoutVariable.state);
			expect(withVariable.info).toEqual(withoutVariable.info);
			expect(withVariable.info).toHaveLength(1);
		});
	});

	describe("variable read only when Metrics is on", () => {
		/**
		 * Replace process.env with a Proxy over a copy and count reads of the variable
		 * made by PowertoolsInit.js itself.
		 *
		 * Node rejects accessors on process.env, so a Proxy over a copy is used instead.
		 * The Powertools Logger, Tracer and Metrics classes extend Utility, whose constructor
		 * also reads AWS_LAMBDA_INITIALIZATION_TYPE (node_modules/@aws-lambda-powertools/commons).
		 * A plain count would include those reads, so a read is counted only when the code
		 * that performs it (the first stack frame outside this test file) is in PowertoolsInit.js.
		 *
		 * @returns {{reads: function(): number}} Read counter
		 */
		function installReadCounter() {
			let reads = 0;
			process.env = new Proxy({ ...originalEnvObject }, {
				get(target, property, receiver) {
					if (property === INIT_TYPE_VAR) {
						const frames = new Error().stack.split("\n").slice(1).filter((line) => line.trim().startsWith("at "));
						const reader = frames.find((line) => !line.includes("coldstart-init-unit-tests"));
						if (reader && reader.includes("PowertoolsInit.js")) {
							reads += 1;
						}
					}
					return Reflect.get(target, property, receiver);
				}
			});
			return { reads: () => reads };
		}

		it("should read the variable zero times when Not opted in", () => {
			applyEnv({ [INIT_TYPE_VAR]: "on-demand" });
			const counter = installReadCounter();
			initPowertools();
			expect(counter.reads()).toBe(0);
		});

		it("should read the variable zero times when Opted in with Metrics off", () => {
			applyEnv({ CACHE_DATA_POWERTOOLS_LOGGER: "true", [INIT_TYPE_VAR]: "on-demand" });
			const counter = installReadCounter();
			initPowertools();
			expect(counter.reads()).toBe(0);
		});

		it("should read the variable zero times when the Metrics helper is not active", () => {
			jest.spyOn(MetricsHelper.prototype, "isActive", "get").mockReturnValue(false);
			applyEnv({ CACHE_DATA_POWERTOOLS_METRICS: "true", [INIT_TYPE_VAR]: "on-demand" });
			const counter = installReadCounter();
			initPowertools();
			expect(counter.reads()).toBe(0);
		});

		it("should read the variable exactly once when Metrics is on", () => {
			applyEnv({ CACHE_DATA_POWERTOOLS_METRICS: "true", [INIT_TYPE_VAR]: "on-demand" });
			const counter = installReadCounter();
			initPowertools();
			expect(counter.reads()).toBe(1);
			expect(recorder.coldStartRecords()).toHaveLength(1);
		});
	});

	describe("value not logged", () => {
		it.each([
			["example-init-type-7f3a"],
			["on-demand"]
		])("should not write %j to the console or to any record", (value) => {
			applyEnv({ CACHE_DATA_POWERTOOLS_METRICS: "true", [INIT_TYPE_VAR]: value });
			initPowertools();
			for (const argument of allConsoleArguments(spies)) {
				expect(argument).not.toContain(value);
			}
			const serialized = JSON.stringify(recorder.records);
			if (value !== "on-demand") {
				expect(serialized).not.toContain(value);
			}
			for (const record of recorder.records) {
				expect(record.operation).not.toBe(value);
				for (const metric of record.metrics) {
					expect(metric.name).not.toBe(value);
				}
			}
		});
	});

	describe("throw during the record", () => {
		it("should warn once, not throw and return the same state as a run without the error", () => {
			applyEnv({ CACHE_DATA_POWERTOOLS_METRICS: "true", [INIT_TYPE_VAR]: "on-demand" });

			// Control run without the mock
			const controlState = initPowertools();
			expect(controlState).toEqual({ tracer: false, logger: false, metrics: true });

			TestHarness.getInternals().resetForTesting();
			for (const method of CONSOLE_METHODS) {
				spies[method].mockClear();
			}
			jest.spyOn(MetricsHelper.prototype, "recordColdStart").mockImplementation(() => {
				throw new Error("example cold start failure");
			});

			let state;
			expect(() => {
				state = initPowertools();
			}).not.toThrow();
			expect(state).toEqual(controlState);
			expect(state).toEqual({ tracer: false, logger: false, metrics: true });
			expect(spies.info).toHaveBeenCalledTimes(1);
			expect(spies.info).toHaveBeenCalledWith(SUMMARY_METRICS_ON);
			expect(spies.warn).toHaveBeenCalledTimes(1);
			expect(spies.warn).toHaveBeenCalledWith("[WARN] PowertoolsInit.initPowertools failed: example cold start failure");
		});
	});

	describe("not dependent on other calls", () => {
		it("should record ColdStart without flush, or any module other than PowertoolsInit and MetricsHelper", () => {
			const flushSpy = jest.spyOn(MetricsHelper.prototype, "flush").mockImplementation(() => {});
			applyEnv({ CACHE_DATA_POWERTOOLS_METRICS: "true", [INIT_TYPE_VAR]: "on-demand" });
			initPowertools();
			expect(recorder.coldStartRecords()).toHaveLength(1);
			expect(flushSpy).not.toHaveBeenCalled();
		});
	});
});
