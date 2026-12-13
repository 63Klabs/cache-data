/**
 * DebugAndLog Bridge Path Sanitize Unit Tests
 *
 * Purpose: Verify that, when the Powertools Logger bridge is active,
 * DebugAndLog.writeLog() passes the object argument through sanitize() before
 * it reaches the Powertools Logger as `details`, with the same call and mode
 * the console path makes: sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() }).
 * Covers Full and Tail masking per environment, parity with the console path,
 * absent and non-object values, the fail-closed fallbacks, the Level filter,
 * and that the caller's object and the message string are left unchanged.
 * (Spec 1-4-2-debugandlog-objects-bypass-sanitize-on-the, design.md "File A".)
 *
 * Setup: beforeEach saves the Powertools variables (POWERTOOLS_ENV_VARS, which
 * include CACHE_DATA_POWERTOOLS_LOGGER), POWERTOOLS_LOG_LEVEL and every name in
 * DebugAndLog.ALLOWED_ENV_TYPE_VAR_NAMES with saveEnv(), deletes them, sets
 * CACHE_DATA_POWERTOOLS_LOGGER=true to opt in to the Logger bridge, spies on the console methods, then calls
 * resetForTesting() and initPowertools() so the real @aws-lambda-powertools/logger
 * is behind an active bridge. The info, warn, error and debug methods of the
 * Logger instance are spied on with an empty implementation so nothing is
 * written to stdout. Each test sets CACHE_DATA_ENV itself with setEnv().
 * NODE_ENV is left as Jest set it.
 *
 * Teardown: afterEach calls jest.restoreAllMocks() and resetForTesting(), then
 * restoreEnv() with the saved snapshot.
 *
 * Known constraints (design.md "Findings"):
 * - F2: DebugAndLog.getEnvType() reads the environment variables again on every
 *   call, because it tests nodeEnvHasChanged without calling it. The tests set
 *   CACHE_DATA_ENV per case, and each one asserts isProduction() for its
 *   environment before it logs, so a later fix that caches the value fails the
 *   precondition instead of passing silently.
 * - F3: the log level is fixed when DebugAndLog loads. Setting LOG_LEVEL or
 *   CACHE_DATA_LOG_LEVEL in a test does not change it, so tests that need a tag
 *   to pass or be suppressed assert getLogLevel() first.
 * - F6: sanitize cannot be spied on from a test, because DebugAndLog destructures
 *   it when it loads. The Mode call is observed through DebugAndLog.isProduction,
 *   which the Bridge path calls only as the argument of the Mode call.
 *
 * Related tests:
 * - test/logging/debug-and-log-sanitize-integration-tests.jest.mjs (console path modes)
 * - test/powertools/integration/full-powertools-integration-tests.jest.mjs (bridge integration)
 * - test/powertools/property/debugandlog-bridge-sanitize-property-tests.jest.mjs (properties)
 *
 * All secrets here are fictitious.
 */

import { describe, it, expect, jest, beforeAll, beforeEach, afterEach } from "@jest/globals";
import util from "util";
import {
	saveEnv,
	restoreEnv,
	clearPowertoolsEnv,
	POWERTOOLS_ENV_VARS
} from "../helpers/env-helper.mjs";

const PowertoolsInit = await import("../../../src/lib/tools/PowertoolsInit.js");
const { initPowertools, getLoggerBridge, TestHarness } = PowertoolsInit.default || PowertoolsInit;
const { resetForTesting } = TestHarness.getInternals();
const { DebugAndLog, sanitize } = await import("../../../src/lib/tools/index.js");
// Added by spec 1-4-2-sanitize-let-an-application-add-its-own-label for U18
// >! Loaded with a catch so that, before SanitizeLabels.class.js exists, this file still loads
const SanitizeLabelsModule = await import("../../../src/lib/utils/SanitizeLabels.class.js").catch(() => null);
const SanitizeLabels = (SanitizeLabelsModule === null) ? null : SanitizeLabelsModule.default;

const SECRET = "EXAMPLE-not-a-real-token-0123456789";
const FULL_MASK = "**********";
const TAIL_MASK = "******6789";
const LOGGER_METHODS = ["info", "warn", "error", "debug"];
const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"];
const FALLBACK = { message: "Error sanitizing object" };

const secretObject = () => ({
	token: SECRET,
	user: "jane",
	count: 3,
	nested: { password: SECRET, list: [{ apiKey: SECRET }] }
});

// Writers, with the Logger method each one reaches and the console method the console path uses
const WRITERS = [
	{ name: "error", tag: "ERROR", consoleMethod: "error", write: (obj) => DebugAndLog.error("My Object", obj) },
	{ name: "warn", tag: "WARN", consoleMethod: "warn", write: (obj) => DebugAndLog.warn("My Object", obj) },
	{ name: "info", tag: "INFO", consoleMethod: "info", write: (obj) => DebugAndLog.info("My Object", obj) },
	{ name: "log", tag: "LOG", consoleMethod: "log", write: (obj) => DebugAndLog.log("My Object", "LOG", obj) }
];

const ENVIRONMENTS = ["DEV", "TEST", "PROD", "unset", "STAGING"];
const FULL_ENVIRONMENTS = ["PROD", "unset", "STAGING"];

describe("DebugAndLog Bridge path sanitize", () => {
	let envSnapshot;
	let loggerSpies;
	let consoleSpies;

	const spyOnLogger = () => {
		const instance = getLoggerBridge().instance;
		loggerSpies = {};
		for (const method of LOGGER_METHODS) {
			loggerSpies[method] = jest.spyOn(instance, method).mockImplementation(() => {});
		}
	};

	const loggerCalls = () => {
		const calls = [];
		for (const method of LOGGER_METHODS) {
			loggerSpies[method].mock.calls.forEach((args, index) => {
				calls.push({ method, args, order: loggerSpies[method].mock.invocationCallOrder[index] });
			});
		}
		return calls.sort((a, b) => a.order - b.order).map(({ method, args }) => ({ method, args }));
	};

	const clearLoggerCalls = () => {
		for (const method of LOGGER_METHODS) {
			loggerSpies[method].mockClear();
		}
	};

	const onlyCall = () => {
		const calls = loggerCalls();
		expect(calls).toHaveLength(1);
		return calls[0];
	};

	// Serialized arguments of every Logger call. util.inspect copes with circular values
	const serializedLoggerArgs = () => util.inspect(loggerCalls().map((call) => call.args), { depth: null });
	const serializedConsoleArgs = () => util.inspect(CONSOLE_METHODS.map((method) => consoleSpies[method].mock.calls), { depth: null });

	const setEnv = (label) => {
		if (label === "unset") {
			delete process.env.CACHE_DATA_ENV;
		} else {
			process.env.CACHE_DATA_ENV = label;
		}
		const expectProduction = !(label === "DEV" || label === "TEST");
		expect(DebugAndLog.isProduction()).toBe(expectProduction);
	};

	beforeAll(() => {
		// F3: the level is fixed at module load. WARN and INFO calls must pass the Level filter
		expect(DebugAndLog.getLogLevel()).toBeGreaterThanOrEqual(DebugAndLog.INFO_LEVEL_NUM);
	});

	beforeEach(() => {
		envSnapshot = saveEnv([
			...POWERTOOLS_ENV_VARS,
			"CACHE_DATA_POWERTOOLS_LOGGER",
			"POWERTOOLS_LOG_LEVEL",
			...DebugAndLog.ALLOWED_ENV_TYPE_VAR_NAMES
		]);
		clearPowertoolsEnv();
		clearPowertoolsEnv(["POWERTOOLS_LOG_LEVEL", ...DebugAndLog.ALLOWED_ENV_TYPE_VAR_NAMES]);

		// The Logger bridge starts only when the function opts in
		process.env.CACHE_DATA_POWERTOOLS_LOGGER = "true";

		// An opted-in initPowertools() writes one console.info summary line,
		// so the console is spied on before init
		consoleSpies = {};
		for (const method of CONSOLE_METHODS) {
			consoleSpies[method] = jest.spyOn(console, method).mockImplementation(() => {});
		}

		resetForTesting();
		initPowertools();
		expect(getLoggerBridge().isActive).toBe(true);
		spyOnLogger();

		for (const method of CONSOLE_METHODS) {
			consoleSpies[method].mockClear();
		}
	});

	afterEach(() => {
		jest.restoreAllMocks();
		resetForTesting();
		restoreEnv(envSnapshot);
	});

	// U1 to U3 and U1s to U3s: Full mode in PROD, unset and an unrecognized environment
	FULL_ENVIRONMENTS.forEach((environment, index) => {
		describe(`U${index + 1}: Full mask in ${environment}`, () => {
			WRITERS.forEach((writer) => {
				it(`${writer.name}() masks every labelled value in full`, async () => {
					setEnv(environment);
					await writer.write(secretObject());

					const { args } = onlyCall();
					const details = args[1].details;
					expect(details.token).toBe(FULL_MASK);
					expect(details.nested.password).toBe(FULL_MASK);
					expect(details.nested.list[0].apiKey).toBe(FULL_MASK);
					expect(details.user).toBe("jane");
					expect(details.count).toBe(3);
				});

				it(`U${index + 1}s: ${writer.name}() leaves no part of the secret in the Logger arguments`, async () => {
					setEnv(environment);
					await writer.write(secretObject());

					const serialized = JSON.stringify(loggerCalls().map((call) => call.args));
					expect(serialized).not.toContain(SECRET);
					expect(serialized).not.toContain("6789");
				});
			});
		});
	});

	// U4 and U5: Tail mode in DEV and TEST
	["DEV", "TEST"].forEach((environment, index) => {
		describe(`U${index + 4}: Tail mask in ${environment}`, () => {
			WRITERS.forEach((writer) => {
				it(`${writer.name}() keeps the last few characters of every labelled value`, async () => {
					setEnv(environment);
					await writer.write(secretObject());

					const details = onlyCall().args[1].details;
					expect(details.token).toBe(TAIL_MASK);
					expect(details.nested.password).toBe(TAIL_MASK);
					expect(details.nested.list[0].apiKey).toBe(TAIL_MASK);
				});
			});
		});
	});

	describe("U6: details equals the Mode call result and the console path value", () => {
		ENVIRONMENTS.forEach((environment) => {
			WRITERS.forEach((writer) => {
				it(`${writer.name}() in ${environment} matches sanitize() and the console line`, async () => {
					setEnv(environment);
					const expected = sanitize(secretObject(), { shouldMaskAll: DebugAndLog.isProduction() });

					await writer.write(secretObject());
					const details = onlyCall().args[1].details;
					expect(details).toEqual(expected);

					// Turn the Bridge off and log the same object on the console path
					resetForTesting();
					expect(getLoggerBridge()?.isActive).toBeFalsy();
					for (const method of CONSOLE_METHODS) {
						consoleSpies[method].mockClear();
					}
					await writer.write(secretObject());

					const consoleCalls = consoleSpies[writer.consoleMethod].mock.calls;
					expect(consoleCalls).toHaveLength(1);
					expect(consoleCalls[0][0]).toBe(
						util.format("[%s] %s | %s", writer.tag, "My Object", util.inspect(details, { depth: null }))
					);
				});
			});
		});
	});

	describe("U7: details is not the caller's reference", () => {
		it("passes a new object, not the object argument", async () => {
			setEnv("PROD");
			const obj = secretObject();
			await DebugAndLog.info("m", obj);

			expect(onlyCall().args[1].details).not.toBe(obj);
		});

		it("passes a new array, not the array argument", async () => {
			setEnv("PROD");
			const arr = [{ token: SECRET }, 1];
			await DebugAndLog.info("m", arr);

			expect(onlyCall().args[1].details).not.toBe(arr);
		});
	});

	describe("U8: absent values produce no details property", () => {
		const hasDetails = (call) => Object.prototype.hasOwnProperty.call(call.args[1], "details");

		it("writeLog() with null", async () => {
			setEnv("PROD");
			await DebugAndLog.writeLog("INFO", "m", null);
			expect(hasDetails(onlyCall())).toBe(false);
		});

		it("writeLog() with undefined", async () => {
			setEnv("PROD");
			await DebugAndLog.writeLog("INFO", "m", undefined);
			expect(hasDetails(onlyCall())).toBe(false);
		});

		it("error() with no object", async () => {
			setEnv("PROD");
			await DebugAndLog.error("m");
			expect(hasDetails(onlyCall())).toBe(false);
		});

		it("error() with undefined", async () => {
			setEnv("PROD");
			await DebugAndLog.error("m", undefined);
			expect(hasDetails(onlyCall())).toBe(false);
		});
	});

	describe("U9: a string that is not JSON", () => {
		it("becomes { value: <string> } in PROD", async () => {
			setEnv("PROD");
			await DebugAndLog.info("m", "plain text");
			expect(onlyCall().args[1].details).toEqual({ value: "plain text" });
		});
	});

	describe("U10: a string that holds JSON", () => {
		it("is parsed and masked in full in PROD", async () => {
			setEnv("PROD");
			await DebugAndLog.info("m", JSON.stringify({ token: SECRET, user: "jane" }));
			expect(onlyCall().args[1].details).toEqual({ token: FULL_MASK, user: "jane" });
		});

		it("is parsed and masked in Tail mode in DEV", async () => {
			setEnv("DEV");
			await DebugAndLog.info("m", JSON.stringify({ token: SECRET, user: "jane" }));
			expect(onlyCall().args[1].details).toEqual({ token: TAIL_MASK, user: "jane" });
		});
	});

	describe("U11: non-object values", () => {
		it("leaves a number unchanged", async () => {
			setEnv("PROD");
			await DebugAndLog.info("m", 42);
			expect(onlyCall().args[1].details).toEqual(sanitize(42, { shouldMaskAll: true }));
		});

		it("leaves a boolean unchanged", async () => {
			setEnv("PROD");
			await DebugAndLog.info("m", true);
			expect(onlyCall().args[1].details).toEqual(sanitize(true, { shouldMaskAll: true }));
		});

		it("masks an array by the array rules", async () => {
			setEnv("PROD");
			const arr = [{ token: SECRET }, 1];
			await DebugAndLog.info("m", arr);

			const details = onlyCall().args[1].details;
			expect(details).toEqual(sanitize(arr, { shouldMaskAll: true }));
			expect(details).toEqual([{ token: FULL_MASK }, 1]);
		});

		it("turns an Error into {}", async () => {
			setEnv("PROD");
			const err = new Error(SECRET);
			await DebugAndLog.info("m", err);

			const details = onlyCall().args[1].details;
			expect(details).toEqual(sanitize(err, { shouldMaskAll: true }));
			expect(details).toEqual({});
		});
	});

	describe("U12: circular object", () => {
		it("gives the Error sanitizing object fallback and leaves no secret in the Logger arguments", async () => {
			setEnv("PROD");
			const circular = { token: SECRET };
			circular.self = circular;
			await DebugAndLog.info("m", circular);

			expect(onlyCall().args[1].details).toEqual(FALLBACK);
			expect(serializedLoggerArgs()).not.toContain(SECRET);
		});
	});

	describe("U13: object over the maximum input length", () => {
		it("gives the Input exceeds maximum allowed length fallback", async () => {
			setEnv("PROD");
			await DebugAndLog.info("m", { note: "a".repeat(200001), token: SECRET });

			expect(onlyCall().args[1].details).toEqual({ message: "Input exceeds maximum allowed length" });
		});
	});

	describe("U14: the Mode call throws", () => {
		it("fails closed and logs nothing about the error", async () => {
			setEnv("PROD");
			jest.spyOn(DebugAndLog, "isProduction").mockImplementation(() => {
				throw new Error("EXAMPLE " + SECRET);
			});

			await expect(DebugAndLog.info("m", secretObject())).resolves.not.toThrow();
			expect(onlyCall().args[1].details).toEqual(FALLBACK);
			expect(serializedLoggerArgs()).not.toContain(SECRET);
			expect(serializedConsoleArgs()).not.toContain(SECRET);

			clearLoggerCalls();
			const result = await DebugAndLog.writeLog("INFO", "m", secretObject());
			expect(result).toBe(true);
			expect(onlyCall().args[1].details).toEqual(FALLBACK);
			expect(serializedLoggerArgs()).not.toContain(SECRET);
			expect(serializedConsoleArgs()).not.toContain(SECRET);
		});
	});

	describe("U15: the Level filter suppresses before the Mode call", () => {
		it("makes no Logger call and no Mode call for DEBUG and DIAG", async () => {
			// The beforeEach spies belong to the instance this test replaces
			resetForTesting();
			process.env.POWERTOOLS_LOG_LEVEL = "DEBUG";
			process.env.CACHE_DATA_POWERTOOLS_LOGGER = "true";
			initPowertools();
			expect(getLoggerBridge().isActive).toBe(true);
			spyOnLogger();
			for (const method of CONSOLE_METHODS) {
				consoleSpies[method].mockClear();
			}

			// F3: the DebugAndLog level is fixed at load and below DIAG
			expect(DebugAndLog.getLogLevel()).toBeLessThan(DebugAndLog.DIAG_LEVEL_NUM);
			setEnv("PROD");
			// No mock implementation: the spy only counts calls (F6)
			const isProductionSpy = jest.spyOn(DebugAndLog, "isProduction");

			expect(await DebugAndLog.writeLog("DEBUG", "m", secretObject())).toBe(true);
			expect(await DebugAndLog.writeLog("DIAG", "m", secretObject())).toBe(true);
			await DebugAndLog.debug("m", secretObject());
			await DebugAndLog.diag("m", secretObject());

			expect(loggerCalls()).toHaveLength(0);
			expect(isProductionSpy).not.toHaveBeenCalled();
		});
	});

	describe("U16: the caller's object is not modified", () => {
		it("leaves an object with labelled values unchanged", async () => {
			setEnv("PROD");
			const obj = secretObject();
			const copy = globalThis.structuredClone(obj);
			await DebugAndLog.error("m", obj);

			expect(obj).toEqual(copy);
		});

		it("leaves an object with a JSON string under body unchanged", async () => {
			setEnv("PROD");
			const obj = { body: JSON.stringify({ token: SECRET }), user: "jane" };
			const copy = globalThis.structuredClone(obj);
			await DebugAndLog.error("m", obj);

			expect(obj).toEqual(copy);
		});
	});

	describe("U17: the message is not sanitized", () => {
		it("passes the message string unchanged", async () => {
			setEnv("PROD");
			const message = "login failed token=EXAMPLE";
			await DebugAndLog.info(message, secretObject());

			expect(onlyCall().args[0]).toBe(message);
		});
	});

	// Added by spec 1-4-2-sanitize-let-an-application-add-its-own-label (Requirements 4, 11.5 and 11.8).
	// Uses the active Bridge and the Logger spies of the enclosing describe. DebugAndLog.warn is not
	// mocked, because it is the writer tested, and no invalid entry is set
	describe("U18: a custom label on the Bridge path", () => {
		const SUBSTRING_VARIABLE = "CACHE_DATA_SANITIZE_LABELS";
		const EXACT_VARIABLE = "CACHE_DATA_SANITIZE_EXACT_LABELS";
		const CUSTOM_VALUE = "EXAMPLE-value-0123456789";
		const customObject = () => ({ "x-acme-auth": CUSTOM_VALUE, user: "jane" });

		let savedRaw;

		beforeEach(() => {
			savedRaw = {
				[SUBSTRING_VARIABLE]: process.env[SUBSTRING_VARIABLE],
				[EXACT_VARIABLE]: process.env[EXACT_VARIABLE]
			};
			delete process.env[EXACT_VARIABLE];
			SanitizeLabels?.resetForTesting?.();
			// Set before the first object is logged (Requirement 11.5)
			process.env[SUBSTRING_VARIABLE] = "x-acme-auth";
		});

		afterEach(() => {
			for (const name of [SUBSTRING_VARIABLE, EXACT_VARIABLE]) {
				if (savedRaw[name] === undefined) {
					delete process.env[name];
				} else {
					process.env[name] = savedRaw[name];
				}
			}
			SanitizeLabels?.resetForTesting?.();
		});

		it("warn() masks the value under the custom label in full in PROD", async () => {
			setEnv("PROD");
			await DebugAndLog.warn("My Object", customObject());

			const details = onlyCall().args[1].details;
			expect(details["x-acme-auth"]).toBe(FULL_MASK);
			expect(details.user).toBe("jane");
		});

		it("warn() keeps the last few characters of the value under the custom label in DEV", async () => {
			setEnv("DEV");
			await DebugAndLog.warn("My Object", customObject());

			const details = onlyCall().args[1].details;
			expect(details["x-acme-auth"]).toBe(TAIL_MASK);
			expect(details.user).toBe("jane");
		});
	});
});
