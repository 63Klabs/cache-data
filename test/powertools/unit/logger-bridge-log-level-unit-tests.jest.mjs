/**
 * Unit tests for the level the LoggerBridge gives the Powertools Logger.
 *
 * The LoggerBridge constructs the Powertools Logger with `logLevel: "DEBUG"`, so
 * `DebugAndLog` stays the only package-side level filter. `AWS_LAMBDA_LOG_LEVEL`
 * (Advanced Logging Controls, ALC) keeps its own precedence inside the Logger.
 *
 * Q1 decision (option A, accept and document): the Logger is always constructed with
 * `logLevel: "DEBUG"`. When `AWS_LAMBDA_LOG_LEVEL` is set above DEBUG, Powertools writes one
 * WARN line of its own per cold start. The Logger writes that line through its own Console,
 * so these tests do not assert on it.
 *
 * Environment: no Powertools flag is read here. The test saves and clears only the three
 * level variables, and restores them in afterEach.
 *
 * Requirements: 6.1, 6.2, 6.3, 6.5, 12.17, 12.26
 */

import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";

const LoggerBridgeModule = await import("../../../src/lib/utils/LoggerBridge.js");
const { LoggerBridge, TestHarness: LoggerBridgeTestHarness } = LoggerBridgeModule;

const PowertoolsInitModule = await import("../../../src/lib/tools/PowertoolsInit.js");
const { TestHarness: PowertoolsInitTestHarness } = PowertoolsInitModule;

const LEVEL_ENV_VARS = ["AWS_LAMBDA_LOG_LEVEL", "POWERTOOLS_LOG_LEVEL", "LOG_LEVEL"];

describe("LoggerBridge Logger level", () => {

	let savedEnv;

	beforeEach(() => {
		savedEnv = {};
		for (const name of LEVEL_ENV_VARS) {
			savedEnv[name] = process.env[name];
			delete process.env[name];
		}
	});

	afterEach(() => {
		for (const name of LEVEL_ENV_VARS) {
			if (savedEnv[name] === undefined) {
				delete process.env[name];
			} else {
				process.env[name] = savedEnv[name];
			}
		}
		PowertoolsInitTestHarness.getInternals().resetForTesting();
		jest.restoreAllMocks();
	});

	describe("constructor logLevel", () => {

		it("should construct the Logger at DEBUG when no level variable is set", () => {
			const bridge = new LoggerBridge("example-service");
			expect(bridge.isActive).toBe(true);
			expect(bridge.instance.getLevelName()).toBe("DEBUG");
		});

		it("should construct the Logger at DEBUG when POWERTOOLS_LOG_LEVEL=ERROR", () => {
			process.env.POWERTOOLS_LOG_LEVEL = "ERROR";
			const bridge = new LoggerBridge("example-service");
			expect(bridge.instance.getLevelName()).toBe("DEBUG");
		});

		it("should construct the Logger at DEBUG when LOG_LEVEL=WARN", () => {
			process.env.LOG_LEVEL = "WARN";
			const bridge = new LoggerBridge("example-service");
			expect(bridge.instance.getLevelName()).toBe("DEBUG");
		});

		it("should keep AWS_LAMBDA_LOG_LEVEL precedence when it is set to WARN", () => {
			process.env.AWS_LAMBDA_LOG_LEVEL = "WARN";
			const bridge = new LoggerBridge("example-service");
			expect(bridge.instance.getLevelName()).toBe("WARN");
		});
	});

	describe("static mapLevel()", () => {

		it("should return the seven LEVEL_MAP values unchanged", () => {
			const expected = {
				ERROR: "error",
				WARN: "warn",
				INFO: "info",
				MSG: "info",
				DIAG: "debug",
				DEBUG: "debug",
				LOG: "info"
			};
			for (const [tag, value] of Object.entries(expected)) {
				expect(LoggerBridge.mapLevel(tag)).toBe(value);
			}
		});

		it("should keep LEVEL_MAP at exactly the seven documented tags", () => {
			const { LEVEL_MAP } = LoggerBridgeTestHarness.getInternals();
			expect(Object.keys(LEVEL_MAP).sort()).toEqual(
				["DEBUG", "DIAG", "ERROR", "INFO", "LOG", "MSG", "WARN"]
			);
		});
	});
});
