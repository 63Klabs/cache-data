import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import { DebugAndLog } from "../../src/lib/tools/index.js";
// Added by spec 1-4-2-sanitize-let-an-application-add-its-own-label for "DebugAndLog with a custom label"
// >! Loaded with a catch so that, before SanitizeLabels.class.js exists, this file still loads
const SanitizeLabelsModule = await import("../../src/lib/utils/SanitizeLabels.class.js").catch(() => null);
const SanitizeLabels = (SanitizeLabelsModule === null) ? null : SanitizeLabelsModule.default;

/**
 * DebugAndLog Sanitize Integration Tests
 *
 * Purpose: Verify that DebugAndLog passes sanitize() the right mask mode for
 * the environment (spec 1-4-2-sanitize-masks-only-part-of-a-secret-value,
 * Decision 1): objects are written in Full mode (no part of a secret) when
 * DebugAndLog.isProduction() is true, which includes an unset environment, and
 * in Tail mode (last few characters) in DEV and TEST.
 *
 * Setup: beforeEach saves NODE_ENV and every environment variable name in
 * DebugAndLog.ALLOWED_ENV_TYPE_VAR_NAMES, deletes those names, and spies on
 * console.log, console.warn and console.error. The environment is set per test
 * with CACHE_DATA_ENV. NODE_ENV is left as Jest set it ("test").
 *
 * Teardown: afterEach restores each saved value (deleting the ones that were
 * unset) and calls jest.restoreAllMocks().
 *
 * Related tests:
 * - test/utils/sanitize-obfuscate-tests.jest.mjs ("Sanitize Debug and Log", DEV versions)
 * - test/utils/sanitize-value-rules-unit-tests.jest.mjs (sanitize() modes)
 * - test/logging/debug-and-log-tests.jest.mjs (DebugAndLog behavior)
 */

const MASK = "**********";
const NUMBER_MASK = "9999999999";
// Built from a code point so the pattern holds no literal control character
const ANSI_PATTERN = new RegExp(String.fromCharCode(27) + "\\[\\d+m", "g");

const secretObject = () => ({
	secret: "123456",
	secret1: "hdEXAMPLEsuaskleasdkfjs8e229das-43332",
	apiKey1: 123456789012345,
	apiKey6: "5773ec73EXAMPLE123456",
	apiKey7: "82777111004727281981",
	"secret-pin": 457829110,
	"pin-token": "5843920573822",
	token: "abc!defghijklmnop0123456789"
});

// Tail strings printed in Tail mode. The same values must never appear in Full mode.
const TAIL_STRINGS = ["********56", "******3332", "9999992345", "******3456", "******1981", "9999999110", "******3822", "******6789"];

// Every value of the object as a string, to look for any run of 4 characters in the output
const secretValueStrings = () => Object.values(secretObject()).map((value) => String(value));

const hasRunOfFour = (line, value) => {
	for (let i = 0; i + 4 <= value.length; i++) {
		if (line.includes(value.slice(i, i + 4))) { return true; }
	}
	return false;
};

const writers = {
	log: (obj) => DebugAndLog.log("My Object", "LOG", obj),
	warn: (obj) => DebugAndLog.warn("My Object", obj),
	error: (obj) => DebugAndLog.error("My Object", obj)
};

describe("DebugAndLog sanitize mode by environment", () => {
	let saved;
	let spies;

	const envNames = () => ["NODE_ENV", ...DebugAndLog.ALLOWED_ENV_TYPE_VAR_NAMES];

	/**
	 * Text of the first console call of a method, without ANSI color codes.
	 * @param {string} method log, warn or error
	 * @returns {string} The logged line
	 */
	const lineOf = (method) => {
		expect(spies[method]).toHaveBeenCalled();
		return spies[method].mock.calls[0]
			.map((arg) => (typeof arg === "object") ? JSON.stringify(arg) : String(arg))
			.join(" ")
			.replace(ANSI_PATTERN, "")
			.trim();
	};

	beforeEach(() => {
		saved = {};
		for (const name of envNames()) {
			saved[name] = process.env[name];
			if (name !== "NODE_ENV") { delete process.env[name]; }
		}
		spies = {
			log: jest.spyOn(console, "log").mockImplementation(),
			warn: jest.spyOn(console, "warn").mockImplementation(),
			error: jest.spyOn(console, "error").mockImplementation()
		};
	});

	afterEach(() => {
		jest.restoreAllMocks();
		for (const name of envNames()) {
			if (saved[name] === undefined) {
				delete process.env[name];
			} else {
				process.env[name] = saved[name];
			}
		}
	});

	describe.each([
		["DEV"],
		["TEST"]
	])("in %s", (envType) => {
		describe.each(["log", "warn", "error"])("%s()", (method) => {
			it("writes objects in Tail mode (last few characters)", async () => {
				process.env.CACHE_DATA_ENV = envType;
				expect(DebugAndLog.isProduction()).toBe(false);
				await writers[method](secretObject());
				const line = lineOf(method);
				expect(line).toContain("My Object");
				for (const tail of TAIL_STRINGS) {
					expect(line).toContain(tail);
				}
			});
		});
	});

	describe.each([
		["PROD", true],
		["unset", false]
	])("in %s", (envLabel, setEnv) => {
		describe.each(["log", "warn", "error"])("%s()", (method) => {
			it("writes objects in Full mode (no part of a secret)", async () => {
				if (setEnv) { process.env.CACHE_DATA_ENV = envLabel; }
				expect(DebugAndLog.isProduction()).toBe(true);
				await writers[method](secretObject());
				const line = lineOf(method);
				expect(line).toContain("My Object");
				expect(line).toContain(MASK);
				expect(line).toContain(NUMBER_MASK);
				for (const tail of TAIL_STRINGS) {
					expect(line).not.toContain(tail);
				}
				for (const value of secretValueStrings()) {
					expect(hasRunOfFour(line, value)).toBe(false);
				}
			});
		});
	});

	it("masks a secret value that has characters outside the old pattern in production", async () => {
		process.env.CACHE_DATA_ENV = "PROD";
		await writers.log({ token: "abc!defghijklmnop0123456789", u: "?x=1&secret=Ab!c=d@e#f&y=2" });
		const line = lineOf("log");
		expect(line).not.toContain("defghijklmnop");
		expect(line).not.toContain("d@e#f");
		expect(line).toContain("&y=2");
	});

	it("decides the mode on each call, so a change of environment takes effect on the next call", async () => {
		process.env.CACHE_DATA_ENV = "DEV";
		await writers.log(secretObject());
		const first = lineOf("log");
		expect(first).toContain("******6789");

		process.env.CACHE_DATA_ENV = "PROD";
		await writers.log(secretObject());
		const second = spies.log.mock.calls[1]
			.map((arg) => String(arg))
			.join(" ")
			.replace(ANSI_PATTERN, "")
			.trim();
		expect(second).not.toContain("******6789");
		expect(second).toContain(MASK);
	});

	// Added by spec 1-4-2-sanitize-let-an-application-add-its-own-label (Requirements 4, 11.5 and 11.8).
	// Uses the console spies and environment handling of the enclosing describe. DebugAndLog.warn is not
	// mocked, because it is one of the writers tested, and no invalid entry is set
	describe("DebugAndLog with a custom label", () => {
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

		describe.each(["log", "warn", "error"])("%s()", (method) => {
			it("masks the value under the custom label in full in PROD", async () => {
				process.env.CACHE_DATA_ENV = "PROD";
				expect(DebugAndLog.isProduction()).toBe(true);
				await writers[method](customObject());
				const line = lineOf(method);
				expect(line).toContain("My Object");
				expect(line).toContain("jane");
				expect(line).toContain(MASK);
				expect(line).not.toContain("6789");
				expect(line).not.toContain("EXAMPLE");
			});

			it("masks the value under the custom label in Tail mode in DEV", async () => {
				process.env.CACHE_DATA_ENV = "DEV";
				expect(DebugAndLog.isProduction()).toBe(false);
				await writers[method](customObject());
				const line = lineOf(method);
				expect(line).toContain("My Object");
				expect(line).toContain("jane");
				expect(line).toContain("******6789");
				expect(line).not.toContain("EXAMPLE");
			});
		});
	});
});
