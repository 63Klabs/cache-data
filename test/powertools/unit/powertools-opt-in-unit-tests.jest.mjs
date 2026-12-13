/**
 * Unit tests for the Powertools opt-in behavior of PowertoolsInit.
 *
 * Purpose: Verify that the integration starts only when the function opts in,
 * that the Early return writes nothing and loads nothing, that the Opted-in path
 * writes exactly one Summary line, and that the Run-once guard and the never-throw
 * contract hold on every path.
 *
 * Covers:
 * - The Enablement table of isCapabilityEnabled() (18 literal rows)
 * - isOptedIn() for all 81 combinations of four flags
 * - Early return cases (in process)
 * - Opted-in path and Summary line for each configuration
 * - Invalid metrics namespace
 * - Run-once guard on both paths
 * - Never throws when the Summary line cannot be written
 *
 * Setup: all Powertools variables are cleared before each test, and the run-once
 * guard is reset. Teardown restores process.env, resets PowertoolsInit state and
 * restores every mock.
 *
 * Note: run with the four CACHE_DATA_POWERTOOLS* flags unset in the shell.
 *
 * Related Tests:
 * - test/powertools/unit/powertools-init-tests.jest.mjs
 * - test/powertools/property/capability-enablement-property-tests.jest.mjs
 */

import { describe, it, expect, beforeEach, afterEach, jest } from "@jest/globals";
import {
	saveEnv,
	restoreEnv,
	clearPowertoolsEnv
} from "../helpers/env-helper.mjs";

const PowertoolsInit = await import("../../../src/lib/tools/PowertoolsInit.js");
const {
	initPowertools,
	getState,
	getActiveTracingProvider,
	getLoggerBridge,
	getMetricsHelper,
	TestHarness
} = PowertoolsInit.default || PowertoolsInit;
const { isCapabilityEnabled, isOptedIn, powertoolsState, resetForTesting } = TestHarness.getInternals();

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
	"_X_AMZN_TRACE_ID"
];

const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"];

const ALL_FALSE = { tracer: false, logger: false, metrics: false };

const SUMMARY_PREFIX = "[PowertoolsInit] ";

const REMOVED_LINE_FRAGMENTS = [
	"Tracer provider selected",
	"Logger initialized with service name",
	"Metrics initialized with namespace"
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
 * Clear the recorded calls of every spy without removing the spies.
 *
 * @param {Object<string, jest.SpyInstance>} spies - Spies from spyOnConsole()
 */
function clearSpies(spies) {
	for (const method of CONSOLE_METHODS) {
		spies[method].mockClear();
	}
}

/**
 * Set environment variables from an object.
 *
 * @param {Object<string, string>} vars - Variable names and values
 */
function applyEnv(vars) {
	for (const [name, value] of Object.entries(vars)) {
		process.env[name] = value;
	}
}

describe("Powertools opt-in", () => {
	let envSnapshot;

	beforeEach(() => {
		envSnapshot = saveEnv(ENV_VARS);
		clearPowertoolsEnv(ENV_VARS);
		resetForTesting();
	});

	afterEach(() => {
		restoreEnv(envSnapshot);
		resetForTesting();
		jest.restoreAllMocks();
	});

	describe("Enablement table of isCapabilityEnabled()", () => {
		// Columns: master flag, capability flag, importable, expected (literal, from design.md "Enablement table")
		it.each([
			[true, null, true, true],
			[true, true, true, true],
			[true, false, true, false],
			[null, true, true, true],
			[null, null, true, false],
			[null, false, true, false],
			[false, true, true, false],
			[false, null, true, false],
			[false, false, true, false],
			[true, null, false, false],
			[true, true, false, false],
			[true, false, false, false],
			[null, true, false, false],
			[null, null, false, false],
			[null, false, false, false],
			[false, true, false, false],
			[false, null, false, false],
			[false, false, false, false]
		])("master=%s capability=%s importable=%s gives enabled=%s", (master, capability, importable, expected) => {
			expect(isCapabilityEnabled(master, capability, importable)).toBe(expected);
		});
	});

	describe("isOptedIn()", () => {
		const values = [true, false, null];
		const combinations = [];
		for (const master of values) {
			for (const tracer of values) {
				for (const logger of values) {
					for (const metrics of values) {
						combinations.push([master, tracer, logger, metrics]);
					}
				}
			}
		}

		it("should enumerate all 81 combinations", () => {
			expect(combinations).toHaveLength(81);
		});

		it.each(combinations)("master=%s tracer=%s logger=%s metrics=%s matches the oracle", (master, tracer, logger, metrics) => {
			const expected = master !== false && [master, tracer, logger, metrics].includes(true);
			expect(isOptedIn(master, tracer, logger, metrics)).toBe(expected);
		});
	});

	describe("Early return (not opted in)", () => {
		it.each([
			["no flag is set", {}],
			["CACHE_DATA_POWERTOOLS=false alone", { CACHE_DATA_POWERTOOLS: "false" }],
			["CACHE_DATA_POWERTOOLS_TRACER=false alone", { CACHE_DATA_POWERTOOLS_TRACER: "false" }],
			["CACHE_DATA_POWERTOOLS_LOGGER=false alone", { CACHE_DATA_POWERTOOLS_LOGGER: "false" }],
			["CACHE_DATA_POWERTOOLS_METRICS=false alone", { CACHE_DATA_POWERTOOLS_METRICS: "false" }],
			["CACHE_DATA_POWERTOOLS=false with all three capability flags true", {
				CACHE_DATA_POWERTOOLS: "false",
				CACHE_DATA_POWERTOOLS_TRACER: "true",
				CACHE_DATA_POWERTOOLS_LOGGER: "true",
				CACHE_DATA_POWERTOOLS_METRICS: "true"
			}],
			["CACHE_DATA_POWERTOOLS=no with CacheData_AWSXRayOn=true", {
				CACHE_DATA_POWERTOOLS: "no",
				CacheData_AWSXRayOn: "true"
			}]
		])("%s", (description, env) => {
			applyEnv(env);
			const spies = spyOnConsole();

			const result = initPowertools();

			expect(result).toEqual(ALL_FALSE);
			expect(getState()).toEqual(ALL_FALSE);
			expect(getActiveTracingProvider()).toBeNull();
			expect(getLoggerBridge()).toBeNull();
			expect(getMetricsHelper()).toBeNull();
			expect(powertoolsState.tracer.available).toBe(false);
			expect(powertoolsState.logger.available).toBe(false);
			expect(powertoolsState.metrics.available).toBe(false);
			for (const method of CONSOLE_METHODS) {
				expect(spies[method]).not.toHaveBeenCalled();
			}
		});

		it.each([
			["no flag is set", {}],
			["CACHE_DATA_POWERTOOLS=false with all three capability flags true", {
				CACHE_DATA_POWERTOOLS: "false",
				CACHE_DATA_POWERTOOLS_TRACER: "true",
				CACHE_DATA_POWERTOOLS_LOGGER: "true",
				CACHE_DATA_POWERTOOLS_METRICS: "true"
			}]
		])("Run-once guard: a second call after changing every flag returns the first state and writes nothing (%s)", (description, env) => {
			applyEnv(env);
			const spies = spyOnConsole();
			const first = initPowertools();
			clearSpies(spies);

			applyEnv({
				CACHE_DATA_POWERTOOLS: "true",
				CACHE_DATA_POWERTOOLS_TRACER: "true",
				CACHE_DATA_POWERTOOLS_LOGGER: "true",
				CACHE_DATA_POWERTOOLS_METRICS: "true",
				CacheData_AWSXRayOn: "true"
			});
			const second = initPowertools();

			expect(second).toEqual(first);
			expect(second).toEqual(ALL_FALSE);
			expect(getActiveTracingProvider()).toBeNull();
			expect(getLoggerBridge()).toBeNull();
			expect(getMetricsHelper()).toBeNull();
			expect(totalConsoleCalls(spies)).toBe(0);
		});
	});

	describe("Opted-in path and Summary line", () => {
		// From design.md "Start-up outcomes by configuration", rows marked "Opted in"
		const OPTED_IN_ROWS = [
			{
				description: "CACHE_DATA_POWERTOOLS=true",
				env: { CACHE_DATA_POWERTOOLS: "true" },
				state: { tracer: true, logger: true, metrics: true },
				providerName: "powertools-tracer",
				hasBridge: true,
				hasHelper: true,
				summary: "[PowertoolsInit] tracer=powertools-tracer logger=on metrics=on"
			},
			{
				description: "CACHE_DATA_POWERTOOLS=true with CACHE_DATA_POWERTOOLS_METRICS=false",
				env: { CACHE_DATA_POWERTOOLS: "true", CACHE_DATA_POWERTOOLS_METRICS: "false" },
				state: { tracer: true, logger: true, metrics: false },
				providerName: "powertools-tracer",
				hasBridge: true,
				hasHelper: false,
				summary: "[PowertoolsInit] tracer=powertools-tracer logger=on metrics=off"
			},
			{
				description: "CACHE_DATA_POWERTOOLS_LOGGER=true",
				env: { CACHE_DATA_POWERTOOLS_LOGGER: "true" },
				state: { tracer: false, logger: true, metrics: false },
				providerName: "none",
				hasBridge: true,
				hasHelper: false,
				summary: "[PowertoolsInit] tracer=none logger=on metrics=off"
			},
			{
				description: "CACHE_DATA_POWERTOOLS_METRICS=true with CacheData_AWSXRayOn=true",
				env: { CACHE_DATA_POWERTOOLS_METRICS: "true", CacheData_AWSXRayOn: "true" },
				state: { tracer: false, logger: false, metrics: true },
				providerName: "raw-xray",
				hasBridge: false,
				hasHelper: true,
				summary: "[PowertoolsInit] tracer=raw-xray logger=off metrics=on"
			}
		];

		it.each(OPTED_IN_ROWS)("$description", ({ env, state, providerName, hasBridge, hasHelper, summary }) => {
			applyEnv(env);
			const spies = spyOnConsole();

			const result = initPowertools();

			expect(result).toEqual(state);
			expect(getState()).toEqual(state);
			expect(getActiveTracingProvider()).not.toBeNull();
			expect(getActiveTracingProvider().name).toBe(providerName);
			expect(getLoggerBridge() !== null).toBe(hasBridge);
			expect(getMetricsHelper() !== null).toBe(hasHelper);

			expect(spies.info).toHaveBeenCalledTimes(1);
			expect(spies.info.mock.calls[0]).toEqual([summary]);
			expect(summary.startsWith(SUMMARY_PREFIX)).toBe(true);

			const lines = allConsoleArguments(spies);
			for (const fragment of REMOVED_LINE_FRAGMENTS) {
				expect(lines.some((line) => line.includes(fragment))).toBe(false);
			}
		});

		it.each(OPTED_IN_ROWS)("Run-once guard: second call after changing every flag writes no line ($description)", ({ env, state }) => {
			applyEnv(env);
			const spies = spyOnConsole();
			const first = initPowertools();
			const providerBefore = getActiveTracingProvider();
			clearSpies(spies);

			applyEnv({
				CACHE_DATA_POWERTOOLS: "false",
				CACHE_DATA_POWERTOOLS_TRACER: "false",
				CACHE_DATA_POWERTOOLS_LOGGER: "false",
				CACHE_DATA_POWERTOOLS_METRICS: "false",
				CacheData_AWSXRayOn: "false"
			});
			const second = initPowertools();

			expect(first).toEqual(state);
			expect(second).toEqual(first);
			expect(getActiveTracingProvider()).toBe(providerBefore);
			expect(totalConsoleCalls(spies)).toBe(0);
		});
	});

	describe("Invalid metrics namespace", () => {
		it("should warn about the namespace and report metrics=off in the Summary line", () => {
			applyEnv({
				CACHE_DATA_POWERTOOLS: "true",
				POWERTOOLS_METRICS_NAMESPACE: "bad namespace!"
			});
			const spies = spyOnConsole();

			const result = initPowertools();

			expect(result.metrics).toBe(false);
			expect(getMetricsHelper()).toBeNull();

			const warnings = spies.warn.mock.calls.map((call) => String(call[0]));
			expect(warnings.some((line) => line.includes("PowertoolsInit.initMetrics: Invalid namespace \"bad namespace!\""))).toBe(true);

			expect(spies.info).toHaveBeenCalledTimes(1);
			expect(String(spies.info.mock.calls[0][0])).toContain("metrics=off");
		});
	});

	describe("Never throws", () => {
		it("should return getState() and warn once when the Summary line cannot be written", () => {
			applyEnv({ CACHE_DATA_POWERTOOLS: "true" });
			const spies = spyOnConsole();
			spies.info.mockImplementation(() => {
				throw new Error("summary failed");
			});

			let result;
			expect(() => {
				result = initPowertools();
			}).not.toThrow();

			expect(result).toEqual(getState());
			const failures = spies.warn.mock.calls
				.map((call) => String(call[0]))
				.filter((line) => line.includes("PowertoolsInit.initPowertools failed: summary failed"));
			expect(failures).toHaveLength(1);
		});

		it("should not retry after the failure (Run-once guard)", () => {
			applyEnv({ CACHE_DATA_POWERTOOLS: "true" });
			const spies = spyOnConsole();
			spies.info.mockImplementation(() => {
				throw new Error("summary failed");
			});
			const first = initPowertools();
			clearSpies(spies);

			applyEnv({ CACHE_DATA_POWERTOOLS: "false" });
			const second = initPowertools();

			expect(second).toEqual(first);
			expect(totalConsoleCalls(spies)).toBe(0);
		});
	});
});
