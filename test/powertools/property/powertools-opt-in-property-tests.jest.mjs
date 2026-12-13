/**
 * Property-based tests for the Powertools opt-in start-up of PowertoolsInit.
 *
 * Purpose: Verify, across many raw environment-variable values, that
 * - Property 1: the Enablement rule of isCapabilityEnabled() matches the truth
 *   table of Requirement 3.1 (truthy / unset / false flags x importable or not)
 * - Property 2: an environment that has not opted in leaves PowertoolsInit a
 *   no-op (all-false state, no provider, no bridge, no helper, no console output)
 *
 * This file holds the generators, their premise tests, Property 1 and Property 2.
 *
 * Safe-by-construction premise: every generator below can only produce values of
 * its own class (unset, false or truthy), so none of them needs a `.filter()`.
 * The class of each draw is carried as a label and the oracle of each property is
 * written from the labels, never from isCapabilityEnabled(), isOptedIn() or
 * parseEnvFlag(). Do NOT replace a construction below with a `.filter()` on
 * parseEnvFlag() or on the predicate a property asserts: that would make the
 * property vacuous (it could not fail, even after a real regression). The premise
 * tests in this file assert the construction, so a change to parseEnvFlag() fails
 * loudly instead of silently weakening a generator.
 *
 * Rules followed (Requirements 12.22 to 12.25):
 * - No `seed` option in any fc.assert, so the global FC_SEED hook
 *   (test/setup/fast-check-seed.mjs) applies.
 * - In-process properties only, at least 100 runs, nothing in a subprocess.
 *
 * Setup: the Powertools variables are saved before each test and cleared.
 * Teardown restores process.env, resets PowertoolsInit state and restores every spy.
 *
 * Note: run with the four CACHE_DATA_POWERTOOLS* flags unset in the shell.
 *
 * **Validates: Requirements 12.12, 12.22, 12.23, 12.24, 12.25**
 *
 * Related Tests:
 * - test/powertools/unit/powertools-opt-in-unit-tests.jest.mjs
 * - test/powertools/property/capability-enablement-property-tests.jest.mjs
 *
 * @module test/powertools/property/powertools-opt-in-property-tests
 */

import { describe, it, expect, beforeEach, afterEach, jest } from "@jest/globals";
import fc from "fast-check";
import {
	saveEnv,
	restoreEnv,
	clearPowertoolsEnv
} from "../helpers/env-helper.mjs";

const PowertoolsInit = await import("../../../src/lib/tools/PowertoolsInit.js");
const { TestHarness } = PowertoolsInit.default || PowertoolsInit;
const {
	initPowertools,
	getState,
	getActiveTracingProvider,
	getLoggerBridge,
	getMetricsHelper
} = PowertoolsInit.default || PowertoolsInit;
const {
	parseEnvFlag,
	isCapabilityEnabled,
	tryImport,
	resetForTesting,
	powertoolsState
} = TestHarness.getInternals();

/* -----------------------------------------------------------------------------
 * Generators (design.md "Generators"). Each is safe by construction.
 * -------------------------------------------------------------------------- */

/** Unset: absent (deleted from process.env) or empty. */
const unsetValue = fc.constantFrom(undefined, "");

/** False: case variants of the three words parseEnvFlag() maps to false. */
const falseValue = fc.mixedCase(fc.constantFrom("0", "false", "no"));

/**
 * Truthy: known spellings, or any string whose first character cannot start "0",
 * "false" or "no". No false word starts with a character outside {0, f, F, n, N},
 * so no draw can parse as false or unset.
 */
const truthyHead = fc.constantFrom(..."abcdeghijklmopqrstuvwxyzABCDEGHIJKLMOPQRSTUVWXYZ123456789");
const truthyValue = fc.oneof(
	fc.constantFrom("true", "TRUE", "True", "1", "yes", "YES", "on", "enabled"),
	fc.tuple(truthyHead, fc.stringMatching(/^[A-Za-z0-9_.-]{0,11}$/)).map(([head, tail]) => head + tail)
);

/** A labeled flag value: the label drives the oracle, the raw value drives the code. */
const labeledFlag = fc.oneof(
	unsetValue.map((raw) => ({ label: "unset", raw })),
	falseValue.map((raw) => ({ label: "false", raw })),
	truthyValue.map((raw) => ({ label: "truthy", raw }))
);

/** A flag that is not truthy: unset or false. Cannot produce a truthy value. */
const nonTruthyFlag = fc.oneof(
	unsetValue.map((raw) => ({ label: "unset", raw })),
	falseValue.map((raw) => ({ label: "false", raw }))
);

/**
 * Not-opted-in assignments of the four flags (Requirement 2.4), safe by construction:
 * - shape 1: no flag is truthy (each is unset or false)
 * - shape 2: the Master flag is false and the capability flags are anything
 * Every draw is Not opted in, so no draw is filtered by isOptedIn().
 */
const notOptedIn = fc.oneof(
	fc.record({ master: nonTruthyFlag, tracer: nonTruthyFlag, logger: nonTruthyFlag, metrics: nonTruthyFlag }),
	fc.record({
		master: falseValue.map((raw) => ({ label: "false", raw })),
		tracer: labeledFlag,
		logger: labeledFlag,
		metrics: labeledFlag
	})
);

/** Environment variable that carries each flag of a notOptedIn draw. */
const FLAG_ENV_NAMES = {
	master: "CACHE_DATA_POWERTOOLS",
	tracer: "CACHE_DATA_POWERTOOLS_TRACER",
	logger: "CACHE_DATA_POWERTOOLS_LOGGER",
	metrics: "CACHE_DATA_POWERTOOLS_METRICS"
};

/** Number of draws each premise test checks. */
const PREMISE_RUNS = 1000;

const POWERTOOLS_PACKAGES = [
	"@aws-lambda-powertools/tracer",
	"@aws-lambda-powertools/logger",
	"@aws-lambda-powertools/metrics"
];

/** Variables this file sets or clears, restored in afterEach. */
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

describe("Powertools opt-in property tests", () => {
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

	describe("Generator premises", () => {
		/**
		 * Every unsetValue draw is an unset flag: parseEnvFlag() returns null.
		 *
		 * **Validates: Requirements 12.23, 12.25**
		 */
		it("every unsetValue draw parses to null", () => {
			fc.assert(
				fc.property(unsetValue, (raw) => {
					expect(parseEnvFlag(raw)).toBeNull();
				}),
				{ numRuns: PREMISE_RUNS }
			);
		});

		/**
		 * Every falseValue draw is a false flag: parseEnvFlag() returns false.
		 *
		 * **Validates: Requirements 12.23, 12.25**
		 */
		it("every falseValue draw parses to false", () => {
			fc.assert(
				fc.property(falseValue, (raw) => {
					expect(parseEnvFlag(raw)).toBe(false);
				}),
				{ numRuns: PREMISE_RUNS }
			);
		});

		/**
		 * Every truthyValue draw is a truthy flag: parseEnvFlag() returns true.
		 *
		 * **Validates: Requirements 12.23, 12.25**
		 */
		it("every truthyValue draw parses to true", () => {
			fc.assert(
				fc.property(truthyValue, (raw) => {
					expect(typeof raw).toBe("string");
					expect(raw.length).toBeGreaterThan(0);
					expect(parseEnvFlag(raw)).toBe(true);
				}),
				{ numRuns: PREMISE_RUNS }
			);
		});

		/**
		 * The label of every labeledFlag draw agrees with parseEnvFlag(), so an
		 * oracle written from the labels is an oracle written from the flag classes.
		 *
		 * **Validates: Requirements 12.23, 12.24, 12.25**
		 */
		it("every labeledFlag draw parses to the class its label names", () => {
			const expectedByLabel = { unset: null, false: false, truthy: true };
			fc.assert(
				fc.property(labeledFlag, ({ label, raw }) => {
					expect(parseEnvFlag(raw)).toBe(expectedByLabel[label]);
				}),
				{ numRuns: PREMISE_RUNS }
			);
		});

		/**
		 * Property 2 relies on tryImport() returning true for the three packages, so
		 * that `available` staying false proves tryImport() was never called.
		 *
		 * **Validates: Requirements 12.23**
		 */
		it.each(POWERTOOLS_PACKAGES)("tryImport() returns true for %s", (packageName) => {
			expect(tryImport(packageName)).toBe(true);
		});
	});

	describe("Property 1: Enablement truth table", () => {
		/**
		 * For every labeled Master value, labeled Capability value and importable
		 * boolean, isCapabilityEnabled() equals the Enablement rule of Requirement 3.1:
		 * the capability is enabled only when its package is importable, neither flag
		 * is false, and at least one flag is truthy.
		 *
		 * The oracle is written here from the class labels of the draws. It does not
		 * call isCapabilityEnabled() or isOptedIn(). Only the code under test receives
		 * the parsed flag values.
		 *
		 * **Validates: Property 1, Requirements 3.1, 3.2, 3.3**
		 */
		it("isCapabilityEnabled() matches the truth table for every flag class and importable value", () => {
			fc.assert(
				fc.property(labeledFlag, labeledFlag, fc.boolean(), (master, capability, importable) => {
					// Oracle from Requirement 3.1, written from the labels
					const expected = importable
						&& master.label !== "false"
						&& capability.label !== "false"
						&& (master.label === "truthy" || capability.label === "truthy");

					const actual = isCapabilityEnabled(
						parseEnvFlag(master.raw),
						parseEnvFlag(capability.raw),
						importable
					);

					expect(actual).toBe(expected);
				}),
				{ numRuns: 300 }
			);
		});
	});

	describe("Property 2: Not opted in is a no-op", () => {
		/**
		 * For every Not-opted-in assignment of the four flags and any X-Ray setting,
		 * initPowertools() returns the all-false state, selects no provider, builds no
		 * Logger bridge or Metrics helper, never calls tryImport() (every `available`
		 * stays false, and the premise test shows tryImport() returns true for all three
		 * packages) and writes nothing to the console.
		 *
		 * The generator draws only Not-opted-in assignments by construction. The oracle
		 * is a fixed all-false state, not isOptedIn() or isCapabilityEnabled().
		 *
		 * **Validates: Property 2, Requirements 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 9.1**
		 */
		it("initPowertools() is a no-op for every Not-opted-in environment", () => {
			const ALL_FALSE = { tracer: false, logger: false, metrics: false };

			fc.assert(
				fc.property(notOptedIn, fc.boolean(), (flags, xrayOn) => {
					const consoleSpies = ["log", "info", "warn", "error", "debug"].map(
						(method) => jest.spyOn(console, method).mockImplementation(() => {})
					);

					try {
						resetForTesting();

						for (const [key, envName] of Object.entries(FLAG_ENV_NAMES)) {
							const raw = flags[key].raw;
							if (raw === undefined) {
								delete process.env[envName];
							} else {
								process.env[envName] = raw;
							}
						}
						process.env.CacheData_AWSXRayOn = String(xrayOn);

						const result = initPowertools();

						expect(result).toEqual(ALL_FALSE);
						expect(getState()).toEqual(ALL_FALSE);

						expect(getActiveTracingProvider()).toBeNull();
						expect(getLoggerBridge()).toBeNull();
						expect(getMetricsHelper()).toBeNull();

						expect(powertoolsState.tracer.available).toBe(false);
						expect(powertoolsState.logger.available).toBe(false);
						expect(powertoolsState.metrics.available).toBe(false);

						for (const spy of consoleSpies) {
							expect(spy).not.toHaveBeenCalled();
						}
					} finally {
						for (const envName of Object.values(FLAG_ENV_NAMES)) {
							delete process.env[envName];
						}
						delete process.env.CacheData_AWSXRayOn;
						for (const spy of consoleSpies) {
							spy.mockRestore();
						}
					}
				}),
				{ numRuns: 200 }
			);
		}, 60000);
	});
});
