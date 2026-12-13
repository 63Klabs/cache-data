/**
 * DebugAndLog.addLambdaContext() Unit Tests
 *
 * Purpose: Verify that DebugAndLog.addLambdaContext(context) passes the Lambda
 * context to the active Powertools Logger bridge, ignores every value that is not
 * a non-null object, does nothing when no bridge or an inactive bridge exists,
 * never throws, never writes to the console and always returns undefined.
 * Also verifies that DebugAndLog.class.js adds no top-level require of
 * PowertoolsInit or LoggerBridge.
 * (Spec 1-4-2-powertools-integration-never-starts-the-package, design.md
 * "New test files", C.)
 *
 * Setup: beforeEach saves the Powertools variables with saveEnv() and clears
 * them, spies on every console method, then calls resetForTesting() so the
 * Logger state is empty. Tests that need a fake bridge assign it to
 * TestHarness.getInternals().powertoolsState.logger.instance, as
 * flush-metrics-tests.jest.mjs does for metrics. Tests that need a real bridge
 * set CACHE_DATA_POWERTOOLS_LOGGER=true and call initPowertools().
 *
 * Teardown: afterEach restores process.env, calls resetForTesting() and
 * jest.restoreAllMocks().
 *
 * Known constraints:
 * - DebugAndLog caches the getLoggerBridge function from "./PowertoolsInit" on
 *   its first use. This file loads PowertoolsInit.js and tools/index.js with
 *   await import(), the same loader the sibling tests use, so both resolve to
 *   one PowertoolsInit module instance in this file's registry.
 * - The Powertools Logger writes through its own Console (design.md F11), so a
 *   console spy does not see its output. The written function_request_id field
 *   is checked in file G.
 *
 * Related tests:
 * - test/powertools/unit/flush-metrics-tests.jest.mjs (same injection pattern)
 * - test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs (same loader)
 *
 * All values here are fictitious.
 */

import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import { readFileSync } from "node:fs";
import {
	saveEnv,
	restoreEnv,
	clearPowertoolsEnv
} from "../helpers/env-helper.mjs";

const PowertoolsInit = await import("../../../src/lib/tools/PowertoolsInit.js");
const { initPowertools, getLoggerBridge, TestHarness } = PowertoolsInit.default || PowertoolsInit;
const { DebugAndLog } = await import("../../../src/lib/tools/index.js");

const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"];
const NON_OBJECT_VALUES = [
	{ label: "null", value: null },
	{ label: "undefined", value: undefined },
	{ label: "a string", value: "ctx" },
	{ label: "a number", value: 42 },
	{ label: "a boolean", value: true }
];

const makeContext = () => ({
	awsRequestId: "c0ffee00-0000-4000-8000-000000000001",
	functionName: "example-function"
});

describe("DebugAndLog.addLambdaContext()", () => {
	let envSnapshot;
	let consoleSpies;

	const setLoggerInstance = (instance) => {
		TestHarness.getInternals().powertoolsState.logger.instance = instance;
	};

	const expectNoConsoleCalls = () => {
		for (const method of CONSOLE_METHODS) {
			expect(consoleSpies[method]).not.toHaveBeenCalled();
		}
	};

	beforeEach(() => {
		envSnapshot = saveEnv();
		clearPowertoolsEnv();

		consoleSpies = {};
		for (const method of CONSOLE_METHODS) {
			consoleSpies[method] = jest.spyOn(console, method).mockImplementation(() => {});
		}

		TestHarness.getInternals().resetForTesting();
	});

	afterEach(() => {
		jest.restoreAllMocks();
		TestHarness.getInternals().resetForTesting();
		restoreEnv(envSnapshot);
	});

	describe("active bridge", () => {
		it("calls addContext once with the same object and returns undefined", () => {
			const addContext = jest.fn();
			setLoggerInstance({ isActive: true, addContext });
			const context = makeContext();

			const result = DebugAndLog.addLambdaContext(context);

			expect(result).toBeUndefined();
			expect(addContext).toHaveBeenCalledTimes(1);
			expect(addContext.mock.calls[0][0]).toBe(context);
			expectNoConsoleCalls();
		});

		it("passes an empty object through, because it is a non-null object", () => {
			const addContext = jest.fn();
			setLoggerInstance({ isActive: true, addContext });
			const context = {};

			expect(DebugAndLog.addLambdaContext(context)).toBeUndefined();
			expect(addContext).toHaveBeenCalledTimes(1);
			expect(addContext.mock.calls[0][0]).toBe(context);
		});

		it.each(NON_OBJECT_VALUES)("does not call addContext when the argument is $label", ({ value }) => {
			const addContext = jest.fn();
			setLoggerInstance({ isActive: true, addContext });

			let result = "not-called";
			expect(() => {
				result = DebugAndLog.addLambdaContext(value);
			}).not.toThrow();

			expect(result).toBeUndefined();
			expect(addContext).not.toHaveBeenCalled();
			expectNoConsoleCalls();
		});

		it("does not call addContext when no argument is passed", () => {
			const addContext = jest.fn();
			setLoggerInstance({ isActive: true, addContext });

			expect(() => DebugAndLog.addLambdaContext()).not.toThrow();
			expect(DebugAndLog.addLambdaContext()).toBeUndefined();
			expect(addContext).not.toHaveBeenCalled();
		});
	});

	describe("no bridge or inactive bridge", () => {
		it("does nothing and returns undefined when there is no bridge", () => {
			setLoggerInstance(null);
			expect(getLoggerBridge()).toBeNull();

			let result = "not-called";
			expect(() => {
				result = DebugAndLog.addLambdaContext(makeContext());
			}).not.toThrow();

			expect(result).toBeUndefined();
			expectNoConsoleCalls();
		});

		it("does not call addContext when the bridge is inactive", () => {
			const addContext = jest.fn();
			setLoggerInstance({ isActive: false, addContext });

			let result = "not-called";
			expect(() => {
				result = DebugAndLog.addLambdaContext(makeContext());
			}).not.toThrow();

			expect(result).toBeUndefined();
			expect(addContext).not.toHaveBeenCalled();
			expectNoConsoleCalls();
		});
	});

	describe("never throws and never writes to the console", () => {
		it("swallows an error thrown by addContext", () => {
			const addContext = jest.fn(() => {
				throw new Error("addContext exploded for example-function");
			});
			setLoggerInstance({ isActive: true, addContext });

			let result = "not-called";
			expect(() => {
				result = DebugAndLog.addLambdaContext(makeContext());
			}).not.toThrow();

			expect(addContext).toHaveBeenCalledTimes(1);
			expect(result).toBeUndefined();
			expectNoConsoleCalls();
		});

		it("swallows an error thrown by the isActive getter", () => {
			const addContext = jest.fn();
			setLoggerInstance({
				get isActive() {
					throw new Error("isActive exploded");
				},
				addContext
			});

			let result = "not-called";
			expect(() => {
				result = DebugAndLog.addLambdaContext(makeContext());
			}).not.toThrow();

			expect(addContext).not.toHaveBeenCalled();
			expect(result).toBeUndefined();
			expectNoConsoleCalls();
		});

		it("swallows an error thrown by the Powertools Logger of a real LoggerBridge", () => {
			process.env.CACHE_DATA_POWERTOOLS_LOGGER = "true";
			initPowertools();
			const bridge = getLoggerBridge();
			expect(bridge).not.toBeNull();
			expect(bridge.isActive).toBe(true);
			const loggerAddContext = jest.spyOn(bridge.instance, "addContext").mockImplementation(() => {
				throw new Error("Logger.addContext exploded");
			});
			// The summary line of initPowertools() is not under test
			for (const method of CONSOLE_METHODS) {
				consoleSpies[method].mockClear();
			}

			let result = "not-called";
			expect(() => {
				result = DebugAndLog.addLambdaContext(makeContext());
			}).not.toThrow();

			expect(loggerAddContext).toHaveBeenCalledTimes(1);
			expect(result).toBeUndefined();
			expectNoConsoleCalls();
		});
	});

	describe("real bridge", () => {
		it("passes the context to the Powertools Logger addContext once", () => {
			process.env.CACHE_DATA_POWERTOOLS_LOGGER = "true";
			TestHarness.getInternals().resetForTesting();
			initPowertools();
			const bridge = getLoggerBridge();
			expect(bridge).not.toBeNull();
			expect(bridge.isActive).toBe(true);
			const loggerAddContext = jest.spyOn(bridge.instance, "addContext").mockImplementation(() => {});
			const context = makeContext();

			const result = DebugAndLog.addLambdaContext(context);

			expect(result).toBeUndefined();
			expect(loggerAddContext).toHaveBeenCalledTimes(1);
			expect(loggerAddContext.mock.calls[0][0]).toBe(context);
		});

		it("does not call the Powertools Logger addContext for a non-object argument", () => {
			process.env.CACHE_DATA_POWERTOOLS_LOGGER = "true";
			TestHarness.getInternals().resetForTesting();
			initPowertools();
			const loggerAddContext = jest.spyOn(getLoggerBridge().instance, "addContext").mockImplementation(() => {});

			for (const { value } of NON_OBJECT_VALUES) {
				expect(DebugAndLog.addLambdaContext(value)).toBeUndefined();
			}

			expect(loggerAddContext).not.toHaveBeenCalled();
		});
	});

	describe("module load (Requirement 5.7)", () => {
		it("requires PowertoolsInit and LoggerBridge only inside the two lazy getters", () => {
			const source = readFileSync(new URL("../../../src/lib/tools/DebugAndLog.class.js", import.meta.url), "utf8");

			const rangeOf = (functionName) => {
				const start = source.indexOf(`function ${functionName}(`);
				expect(start).toBeGreaterThanOrEqual(0);
				// A top-level function body ends at the first closing brace in column 0
				const end = source.indexOf("\n}", start);
				expect(end).toBeGreaterThan(start);
				return { start, end };
			};
			const allowedRanges = [rangeOf("_getLoggerBridge"), rangeOf("_getLoggerBridgeClass")];

			const requirePattern = /require\(\s*["'][^"']*(PowertoolsInit|LoggerBridge)[^"']*["']\s*\)/g;
			const matches = [...source.matchAll(requirePattern)];
			// Both lazy getters keep their require
			expect(matches.length).toBeGreaterThanOrEqual(2);

			for (const match of matches) {
				const insideAllowedFunction = allowedRanges.some(({ start, end }) => match.index > start && match.index < end);
				expect(insideAllowedFunction).toBe(true);
			}

			// No top-level import statement of either module
			expect(source).not.toMatch(/^\s*import\s[^\n]*(PowertoolsInit|LoggerBridge)/m);
		});
	});
});
