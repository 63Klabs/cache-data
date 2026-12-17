/**
 * Property 1: Tracer selection with and without aws-xray-sdk-core - Property-Based Tests
 *
 * Purpose: Verify that initTracer() selects "raw-xray" only when X-Ray env is on AND
 * aws-xray-sdk-core can be loaded, and selects "none" (with one X-Ray warning) when
 * X-Ray env is on and the SDK cannot be loaded.
 *
 * The four inputs are simulated in process (design.md F7 to F9):
 * - capabilityOn: CACHE_DATA_POWERTOOLS=true, plus CACHE_DATA_POWERTOOLS_TRACER=false when off
 * - instanceCreated is false: jest.doMock("@aws-lambda-powertools/tracer") with a Tracer
 *   whose constructor throws. The package stays importable, so the capability stays on and
 *   PowertoolsTracerProvider.instance is null (F9)
 * - xrayOn: CACHE_DATA_AWS_X_RAY_ON=true
 * - sdkLoadable is false: jest.doMock("aws-xray-sdk-core") with a factory that throws a
 *   MODULE_NOT_FOUND error (F7)
 *
 * The oracle is written in this file and does not call initTracer():
 * - provider: powertools-tracer if capabilityOn && instanceCreated,
 *   else raw-xray if xrayOn && sdkLoadable, else none
 * - getState().tracer: capabilityOn && (instanceCreated || (xrayOn && sdkLoadable))
 * - the start-up line contains tracer=<provider>
 * - X-Ray warnings written: 1 if xrayOn && !sdkLoadable && !(capabilityOn && instanceCreated), else 0
 *
 * An it.each over all 16 combinations runs beside the property, so every combination is
 * checked on every run whatever the seed.
 *
 * Setup:
 * - beforeAll runs one opted-in initPowertools() with nothing stubbed and asserts
 *   powertools-tracer, then resets. That loads the real Tracer and the real SDK into this
 *   file's module registry before any stub (F8)
 * - Per run: resetForTesting() of PowertoolsInit and of the XRayUnavailableWarning helper,
 *   an env context from env-helper.mjs, spies on console.warn and console.info
 *
 * Teardown:
 * - In finally: jest.dontMock() for both packages, both spies restored, helper and
 *   PowertoolsInit state reset, env restored
 *
 * PRECONDITION: the four Powertools flags (CACHE_DATA_POWERTOOLS,
 * CACHE_DATA_POWERTOOLS_TRACER, CACHE_DATA_POWERTOOLS_LOGGER, CACHE_DATA_POWERTOOLS_METRICS)
 * MUST be unset when this suite runs. Run it with
 * env -u CACHE_DATA_POWERTOOLS -u CACHE_DATA_POWERTOOLS_TRACER -u CACHE_DATA_POWERTOOLS_LOGGER -u CACHE_DATA_POWERTOOLS_METRICS
 * in front of the Jest command. No seed option is passed to fc.assert (the global FC_SEED
 * hook seeds it) and no generator is filtered.
 *
 * Related tests:
 * - test/powertools/property/tracer-provider-selection-property-tests.jest.mjs
 * - test/powertools/unit/tracing-provider-tests.jest.mjs
 *
 * Spec: 1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray
 *
 * **Validates: Requirements 11.8, 11.9, 11.11, 5.1, 5.2, 5.3, 5.7**
 *
 * @private
 * @module test/powertools/property/tracer-selection-xray-sdk-property-tests
 */

import { describe, it, expect, jest, beforeAll, afterAll } from "@jest/globals";
import fc from "fast-check";
import { createEnvContext } from "../helpers/env-helper.mjs";

const PowertoolsInit = await import("../../../src/lib/tools/PowertoolsInit.js");
const { initPowertools, getActiveTracingProvider, getState, TestHarness } = PowertoolsInit.default || PowertoolsInit;
const { resetForTesting: resetPowertoolsInit } = TestHarness.getInternals();

const WarningModule = await import("../../../src/lib/utils/XRayUnavailableWarning.js");
const WarningHarness = (WarningModule.default || WarningModule).TestHarness;
const { resetForTesting: resetXRayWarning } = WarningHarness.getInternals();

const SDK_PACKAGE = "aws-xray-sdk-core";
const TRACER_PACKAGE = "@aws-lambda-powertools/tracer";
const XRAY_WARNING_PREFIX = "[WARN] X-Ray tracing is off.";
const START_UP_LINE_PATTERN = /^\[PowertoolsInit\] tracer=(\S+) /;
const NUM_RUNS = 100;

const envContext = createEnvContext();

/**
 * Every combination of the four inputs, in a fixed order.
 *
 * @type {Array<{capabilityOn: boolean, instanceCreated: boolean, xrayOn: boolean, sdkLoadable: boolean}>}
 */
const ALL_COMBINATIONS = [];
for (const capabilityOn of [true, false]) {
	for (const instanceCreated of [true, false]) {
		for (const xrayOn of [true, false]) {
			for (const sdkLoadable of [true, false]) {
				ALL_COMBINATIONS.push({ capabilityOn, instanceCreated, xrayOn, sdkLoadable });
			}
		}
	}
}

/**
 * Describe a combination for test names and failure messages.
 *
 * @param {{capabilityOn: boolean, instanceCreated: boolean, xrayOn: boolean, sdkLoadable: boolean}} combination - The inputs
 * @returns {string} Text such as "capability on, instance null, X-Ray on, SDK no"
 */
const describeCombination = ({ capabilityOn, instanceCreated, xrayOn, sdkLoadable }) =>
	`capability ${capabilityOn ? "on" : "off"}, instance ${instanceCreated ? "created" : "null"}, X-Ray ${xrayOn ? "on" : "off"}, SDK ${sdkLoadable ? "yes" : "no"}`;

/**
 * The expected outcome of one combination. Written here, independent of initTracer().
 *
 * @param {{capabilityOn: boolean, instanceCreated: boolean, xrayOn: boolean, sdkLoadable: boolean}} combination - The inputs
 * @returns {{provider: string, tracerState: boolean, startUpProvider: string, xrayWarnings: number}} Expected outcome
 */
const expectedOutcome = ({ capabilityOn, instanceCreated, xrayOn, sdkLoadable }) => {
	let provider = "none";
	if (capabilityOn && instanceCreated) {
		provider = "powertools-tracer";
	} else if (xrayOn && sdkLoadable) {
		provider = "raw-xray";
	}
	const tracerState = capabilityOn && (instanceCreated || (xrayOn && sdkLoadable));
	const xrayWarnings = (xrayOn && !sdkLoadable && !(capabilityOn && instanceCreated)) ? 1 : 0;
	return { provider, tracerState, startUpProvider: provider, xrayWarnings };
};

/**
 * Run initPowertools() once for one combination and observe the result.
 * Restores mocks, spies, env and module state in finally.
 *
 * @param {{capabilityOn: boolean, instanceCreated: boolean, xrayOn: boolean, sdkLoadable: boolean}} combination - The inputs
 * @returns {{provider: string|null, tracerState: boolean, startUpProvider: string|null, xrayWarnings: number}} Observed outcome
 */
const simulate = ({ capabilityOn, instanceCreated, xrayOn, sdkLoadable }) => {
	resetPowertoolsInit();
	resetXRayWarning();
	envContext.clear();
	const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
	const infoSpy = jest.spyOn(console, "info").mockImplementation(() => {});

	try {
		process.env.CACHE_DATA_POWERTOOLS = "true";
		if (!capabilityOn) {
			process.env.CACHE_DATA_POWERTOOLS_TRACER = "false";
		}
		if (xrayOn) {
			process.env.CACHE_DATA_AWS_X_RAY_ON = "true";
		}
		if (!instanceCreated) {
			// The package stays importable, so the capability stays on, and the Tracer constructor throws (F9)
			jest.doMock(TRACER_PACKAGE, () => ({
				Tracer: class ThrowingTracer {
					constructor() {
						throw new Error("Tracer constructor failed (simulated)");
					}
				}
			}));
		}
		if (!sdkLoadable) {
			// require() of the SDK throws MODULE_NOT_FOUND from already-loaded CJS modules (F7)
			jest.doMock(SDK_PACKAGE, () => {
				const error = new Error(`Cannot find module '${SDK_PACKAGE}'`);
				error.code = "MODULE_NOT_FOUND";
				throw error;
			});
		}

		initPowertools();

		const startUpLines = infoSpy.mock.calls
			.map((args) => String(args[0]))
			.filter((line) => START_UP_LINE_PATTERN.test(line));
		const startUpMatch = startUpLines.length > 0 ? START_UP_LINE_PATTERN.exec(startUpLines[0]) : null;

		return {
			provider: getActiveTracingProvider()?.name ?? null,
			tracerState: getState().tracer,
			startUpProvider: startUpMatch ? startUpMatch[1] : null,
			xrayWarnings: warnSpy.mock.calls
				.map((args) => String(args[0]))
				.filter((line) => line.includes(XRAY_WARNING_PREFIX)).length
		};
	} finally {
		jest.dontMock(TRACER_PACKAGE);
		jest.dontMock(SDK_PACKAGE);
		warnSpy.mockRestore();
		infoSpy.mockRestore();
		resetXRayWarning();
		resetPowertoolsInit();
		// The snapshot taken in beforeAll is restored in afterAll
		envContext.clear();
	}
};

describe("Property 1: Tracer selection with and without aws-xray-sdk-core", () => {

	beforeAll(() => {
		envContext.setup();
		resetPowertoolsInit();
		resetXRayWarning();
		const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
		const infoSpy = jest.spyOn(console, "info").mockImplementation(() => {});

		try {
			// Precondition (F8): nothing stubbed, so the real Tracer and the real SDK enter this file's registry
			process.env.CACHE_DATA_POWERTOOLS = "true";
			initPowertools();
			expect(getActiveTracingProvider()?.name).toBe("powertools-tracer");
		} finally {
			warnSpy.mockRestore();
			infoSpy.mockRestore();
			resetXRayWarning();
			resetPowertoolsInit();
			envContext.clear();
		}
	});

	afterAll(() => {
		jest.dontMock(TRACER_PACKAGE);
		jest.dontMock(SDK_PACKAGE);
		jest.restoreAllMocks();
		resetXRayWarning();
		resetPowertoolsInit();
		envContext.teardown();
	});

	describe("Exhaustive: all 16 combinations", () => {

		/**
		 * **Validates: Requirements 11.8, 5.1, 5.2, 5.3, 5.7**
		 *
		 * Every combination of capability, instance, X-Ray env and SDK loadability is
		 * checked against the oracle: provider, getState().tracer, the start-up line and
		 * the X-Ray warning count.
		 */
		it.each(ALL_COMBINATIONS.map((combination) => [describeCombination(combination), combination]))(
			"%s",
			(_label, combination) => {
				const observed = simulate(combination);
				const expected = expectedOutcome(combination);

				expect(observed).toEqual({
					provider: expected.provider,
					tracerState: expected.tracerState,
					startUpProvider: expected.startUpProvider,
					xrayWarnings: expected.xrayWarnings
				});
			}
		);
	});

	describe("Property: selection follows the oracle for any combination", () => {

		/**
		 * **Validates: Requirements 11.8, 11.9, 11.11, 5.1, 5.2, 5.3, 5.7**
		 *
		 * For any combination of the four inputs, the selected provider, the tracer
		 * state, the start-up line and the X-Ray warning count match the oracle.
		 * No generator is filtered, and no seed option is passed.
		 */
		it("Property: provider, state, start-up line and X-Ray warnings match the oracle", () => {
			fc.assert(
				fc.property(
					fc.record({
						capabilityOn: fc.boolean(),
						instanceCreated: fc.boolean(),
						xrayOn: fc.boolean(),
						sdkLoadable: fc.boolean()
					}),
					(combination) => {
						const observed = simulate(combination);
						const expected = expectedOutcome(combination);

						expect({ combination: describeCombination(combination), ...observed }).toEqual({
							combination: describeCombination(combination),
							provider: expected.provider,
							tracerState: expected.tracerState,
							startUpProvider: expected.startUpProvider,
							xrayWarnings: expected.xrayWarnings
						});
					}
				),
				{ numRuns: NUM_RUNS }
			);
		});
	});
});
