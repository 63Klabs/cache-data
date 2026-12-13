/**
 * Unit tests for the frozen tools.PowertoolsInit export of the Tools index.
 *
 * Purpose: Verify that the Tools index exports a frozen PowertoolsInit object that
 * holds only getState(), that the other PowertoolsInit functions stay private, that
 * the exported getState() reads the live state, and that flushMetrics is still the
 * function exported by PowertoolsInit.js.
 *
 * Covers:
 * - tools.PowertoolsInit is frozen and has exactly one key, getState
 * - tools.PowertoolsInit.getState is the getState of PowertoolsInit.js
 * - initPowertools, TestHarness and the three getters are not exposed, and
 *   tools.initPowertools is undefined
 * - Assigning, adding and deleting properties throws TypeError in strict mode
 * - State after module load (not opted in) is all false
 * - After opting in, the exported getState() deep-equals the internal getState()
 * - tools.flushMetrics is the flushMetrics of PowertoolsInit.js
 * - src/index.js exposes the same frozen object as tools.PowertoolsInit
 *
 * Setup: all Powertools variables are cleared before each test, and the run-once
 * guard is reset. Teardown restores process.env, resets PowertoolsInit state and
 * restores every mock.
 *
 * Note: run with the four CACHE_DATA_POWERTOOLS* flags unset in the shell. Jest gives
 * each test file its own module registry, so the Tools index and PowertoolsInit.js
 * imported here share one PowertoolsInit instance, and the Tools index has already
 * run the Early return when this file starts.
 *
 * Related Tests:
 * - test/powertools/unit/powertools-opt-in-unit-tests.jest.mjs
 * - test/powertools/unit/flush-metrics-tests.jest.mjs
 *
 * Requirements: 12.13, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 2.12, 12.26
 */

import { describe, it, expect, beforeEach, afterEach, jest } from "@jest/globals";
import {
	saveEnv,
	restoreEnv,
	clearPowertoolsEnv
} from "../helpers/env-helper.mjs";

// PowertoolsInit.js is loaded first, as the other Powertools unit tests do. The Tools
// index loads the same module instance in this file's registry.
const PowertoolsInitModule = await import("../../../src/lib/tools/PowertoolsInit.js");
const powertoolsInit = PowertoolsInitModule.default || PowertoolsInitModule;
const { getState, flushMetrics, initPowertools, TestHarness } = powertoolsInit;
const { resetForTesting } = TestHarness.getInternals();

const toolsModule = await import("../../../src/lib/tools/index.js");
const tools = toolsModule.default || toolsModule;

const packageModule = await import("../../../src/index.js");
const packageExports = packageModule.default || packageModule;

// Read before any test calls resetForTesting() or initPowertools(), so it is the state
// left by the module-load call made by the Tools index.
const stateAfterModuleLoad = { ...getState() };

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

describe("tools.PowertoolsInit export", () => {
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

	describe("Shape of the export", () => {
		it("should be a frozen object", () => {
			expect(typeof tools.PowertoolsInit).toBe("object");
			expect(tools.PowertoolsInit).not.toBeNull();
			expect(Object.isFrozen(tools.PowertoolsInit)).toBe(true);
		});

		it("should have getState as its only key", () => {
			expect(Object.keys(tools.PowertoolsInit)).toEqual(["getState"]);
		});

		it("should hold the getState function exported by PowertoolsInit.js", () => {
			expect(typeof tools.PowertoolsInit.getState).toBe("function");
			expect(tools.PowertoolsInit.getState).toBe(getState);
		});

		it.each([
			"initPowertools",
			"TestHarness",
			"getActiveTracingProvider",
			"getLoggerBridge",
			"getMetricsHelper"
		])("should not expose %s", (name) => {
			expect(name in tools.PowertoolsInit).toBe(false);
		});

		it("should not export initPowertools from the Tools index", () => {
			expect(tools.initPowertools).toBeUndefined();
		});

		it("should be the same object on tools from src/index.js", () => {
			expect(packageExports.tools.PowertoolsInit).toBe(tools.PowertoolsInit);
		});
	});

	describe("Immutability (strict mode)", () => {
		it("should throw TypeError when assigning an existing property", () => {
			expect(() => {
				tools.PowertoolsInit.getState = () => ({});
			}).toThrow(TypeError);
			expect(tools.PowertoolsInit.getState).toBe(getState);
		});

		it("should throw TypeError when adding a property", () => {
			expect(() => {
				tools.PowertoolsInit.initPowertools = initPowertools;
			}).toThrow(TypeError);
			expect("initPowertools" in tools.PowertoolsInit).toBe(false);
		});

		it("should throw TypeError when deleting a property", () => {
			expect(() => {
				delete tools.PowertoolsInit.getState;
			}).toThrow(TypeError);
			expect(tools.PowertoolsInit.getState).toBe(getState);
		});
	});

	describe("State", () => {
		it("should be all false after module load when the function has not opted in", () => {
			expect(stateAfterModuleLoad).toEqual({ tracer: false, logger: false, metrics: false });
		});

		it("should report all false from the export after the guard is reset and nothing is set", () => {
			expect(tools.PowertoolsInit.getState()).toEqual({ tracer: false, logger: false, metrics: false });
		});

		it("should deep-equal the internal getState() after opting in", () => {
			for (const method of CONSOLE_METHODS) {
				jest.spyOn(console, method).mockImplementation(() => {});
			}
			process.env.CACHE_DATA_POWERTOOLS = "true";

			initPowertools();

			const exported = tools.PowertoolsInit.getState();
			expect(exported).toEqual(getState());
			// The export reads live state: opting in changed it from the all-false state.
			expect(exported).not.toEqual(stateAfterModuleLoad);
		});
	});

	describe("flushMetrics", () => {
		it("should remain a function exported by the Tools index", () => {
			expect(typeof tools.flushMetrics).toBe("function");
		});

		it("should be the flushMetrics exported by PowertoolsInit.js", () => {
			expect(tools.flushMetrics).toBe(flushMetrics);
		});
	});
});
