import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import { createRequire } from "module";
import { fileURLToPath, URL } from "url";
import { sanitize, DebugAndLog } from "../../src/lib/tools/index.js";
const SanitizeLabels = (await import("../../src/lib/utils/SanitizeLabels.class.js")).default;
/**
 * Sanitize Labels Parser Unit Tests
 *
 * Purpose: Pin the internal class SanitizeLabels added by spec
 * 1-4-2-sanitize-let-an-application-add-its-own-label, which reads the two
 * Label variables CACHE_DATA_SANITIZE_LABELS (Substring words) and
 * CACHE_DATA_SANITIZE_EXACT_LABELS (Exact words) for sanitize():
 *  - parse(): splitting on ",", trimming, ignored empty Pieces, the allowlist
 *    ^[A-Za-z0-9_-]{1,64}$, lowercase folding, duplicates, the 50-word cap,
 *    Positions, non-string input, and that it is pure (logs nothing, never throws)
 *  - escapeWord(): identity on an accepted word, literal match of metacharacters
 *  - formatWarning() and warnOnce(): the exact message, no entry text in it,
 *    one DebugAndLog.warn call per variable and Raw value, more than 20
 *    Positions, a message-only call, a throwing warn() and a rejected promise
 *  - load order: utils.js first and DebugAndLog.class.js first both work
 *  - getSetting(): parse and build once for unchanged Raw values, a separate
 *    strict comparison per variable, and the built-in Setting on any error
 * Requirements 1.6, 1.6.1, 1.6.2, 2.1 to 2.9, 2.7.1, 3.1 to 3.8, 3.6.1, 3.6.2,
 * 10.5, 11.1, 11.2, 11.8 and 11.9.
 *
 * Setup: beforeEach saves the Raw values of both Label variables, deletes both
 * variables, resets SanitizeLabels and spies on DebugAndLog.warn with an empty
 * implementation, so a warning writes nothing. A test sets a Label variable
 * with process.env[NAME] = value; process.env itself is never replaced. All
 * values are made-up documentation values. No child process is started, no
 * test runs npm test, and no AWS service is called.
 *
 * Teardown: afterEach sets each saved Raw value back, or deletes the variable
 * when it was unset, calls SanitizeLabels.resetForTesting() and
 * jest.restoreAllMocks(). The load-order block also deletes the require.cache
 * entries of utils.js, DebugAndLog.class.js and SanitizeLabels.class.js.
 *
 * Known constraints (design.md "Findings"):
 *  - F1: DebugAndLog.warn is async. It returns a promise and never throws
 *    synchronously, so a rejection without a handler would be an unhandled
 *    rejection. The thenable test checks that warnOnce() attaches a rejection
 *    handler. A process.on("unhandledRejection") listener is not used, because
 *    on Jest 30.5.2 it does not see a rejection that has no handler.
 *  - F7: process.env can hold a value that is not a string when a test has
 *    replaced it with a plain object. Assigning to the real process.env turns
 *    the value into a string, so the non-string cases call parse() directly.
 *  - Jest 30.5.2 gives a test file a require.cache proxy whose delete does
 *    nothing (measured before writing this file). The load-order tests delete
 *    the entries as required and load each order inside jest.isolateModules(),
 *    which gives a fresh module registry, and assert that the loaded modules
 *    are fresh, so the order under test is the order the modules load in.
 *
 * Related tests:
 * - test/utils/sanitize-custom-labels-unit-tests.jest.mjs (masking with custom labels)
 * - test/utils/property/sanitize-custom-labels-property-tests.jest.mjs
 * - test/utils/sanitize-performance-tests.jest.mjs (timing at the caps)
 * - test/logging/debug-and-log-sanitize-integration-tests.jest.mjs
 * - test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs
 */
const SUBSTRING_VARIABLE = "CACHE_DATA_SANITIZE_LABELS";
const EXACT_VARIABLE = "CACHE_DATA_SANITIZE_EXACT_LABELS";
const LABEL_VARIABLES = [SUBSTRING_VARIABLE, EXACT_VARIABLE];
const V = "EXAMPLE-value-0123456789";
const TAIL = "******6789";
const ERROR_OBJECT = { message: "Error sanitizing object" };
const RULE_TEXT = "An entry must be 1 to 64 characters of A-Z, a-z, 0-9, _ or -, with at most 50 per variable. The other entries apply.";
const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"];
const NO_WORDS = { words: [], rejectedCount: 0, rejectedPositions: [] };
// Fifty distinct accepted words: w0 to w49
const FIFTY_WORDS = Array.from({ length: 50 }, (_, i) => "w" + i);
// Thirty rejected entries: bad.0 to bad.29
const THIRTY_INVALID = Array.from({ length: 30 }, (_, i) => "bad." + i).join(",");
const FIRST_TWENTY_POSITIONS = Array.from({ length: 20 }, (_, i) => i + 1);
// One character of Requirement 2.6 each, placed inside "ab" + c + "cd"
const REJECTED_CHARACTERS = [" ", ".", "*", "?", "\\", "/", "(", ")", "[", "{", "|", "=", ":", "\"", "\n", "\u0000", "\u00e9", "\u4e2d"];
// Regular expression metacharacter entries of Requirement 11.1, each one Piece
const METACHARACTER_ENTRIES = ["a.b", "(a|b)", "[a-z]", ".*", "(?<=x)"];
/**
 * Spy on every console method with an empty implementation.
 * @returns {Array.<Object>} The spies
 */
const spyOnConsole = () => CONSOLE_METHODS.map((method) => jest.spyOn(console, method).mockImplementation(() => {}));
/**
 * Assert that none of the spies was called.
 * @param {Array.<Object>} spies - Spies to check
 */
const expectNoCalls = (spies) => {
	for (const spy of spies) {
		expect(spy).not.toHaveBeenCalled();
	}
};
describe("SanitizeLabels", () => {
	let savedRaw;
	let warnSpy;
	beforeEach(() => {
		savedRaw = {};
		for (const name of LABEL_VARIABLES) {
			savedRaw[name] = process.env[name];
			delete process.env[name];
		}
		SanitizeLabels.resetForTesting();
		warnSpy = jest.spyOn(DebugAndLog, "warn").mockImplementation(() => {});
	});
	afterEach(() => {
		for (const name of LABEL_VARIABLES) {
			if (savedRaw[name] === undefined) {
				delete process.env[name];
			} else {
				process.env[name] = savedRaw[name];
			}
		}
		SanitizeLabels.resetForTesting();
		jest.restoreAllMocks();
	});
	describe("parse()", () => {
		it.each([
			["undefined", undefined],
			["an empty string", ""],
			["only spaces", "   "],
			["only commas and spaces", " , ,, "],
			["a number (F7)", 123],
			["null (F7)", null],
			["an object (F7)", {}]
		])("returns no words and no rejection for %s (Requirements 2.1, 2.5)", (_, rawValue) => {
			expect(SanitizeLabels.parse(rawValue)).toEqual(NO_WORDS);
		});
		it("accepts valid entries in order, folded to lowercase (Requirement 2.2)", () => {
			expect(SanitizeLabels.parse("x-acme-auth,accountNumber")).toEqual({
				words: ["x-acme-auth", "accountnumber"],
				rejectedCount: 0,
				rejectedPositions: []
			});
		});
		it("trims each Piece and ignores a trailing comma (Requirement 2.1)", () => {
			expect(SanitizeLabels.parse(" a1 , b_2 ,")).toEqual({
				words: ["a1", "b_2"],
				rejectedCount: 0,
				rejectedPositions: []
			});
		});
		it("counts a repeat after lowercase folding once, without a rejection (Requirement 2.3)", () => {
			expect(SanitizeLabels.parse("AccountNumber,accountnumber,ACCOUNTNUMBER")).toEqual({
				words: ["accountnumber"],
				rejectedCount: 0,
				rejectedPositions: []
			});
		});
		it("accepts a 64-character entry (Requirement 2.6)", () => {
			expect(SanitizeLabels.parse("a".repeat(64))).toEqual({
				words: ["a".repeat(64)],
				rejectedCount: 0,
				rejectedPositions: []
			});
		});
		it("rejects a 65-character entry at Position 1 (Requirement 2.6)", () => {
			expect(SanitizeLabels.parse("a".repeat(65))).toEqual({
				words: [],
				rejectedCount: 1,
				rejectedPositions: [1]
			});
		});
		it("accepts 50 words and rejects a 51st new word (Requirement 2.4)", () => {
			const result = SanitizeLabels.parse(FIFTY_WORDS.concat(["w50"]).join(","));
			expect(result.words).toEqual(FIFTY_WORDS);
			expect(result.rejectedCount).toBe(1);
			expect(result.rejectedPositions).toEqual([51]);
		});
		it("ignores a repeat of the first word after 50 words, without a rejection (Requirements 2.3, 2.4)", () => {
			const result = SanitizeLabels.parse(FIFTY_WORDS.concat(["W0"]).join(","));
			expect(result.words).toEqual(FIFTY_WORDS);
			expect(result.rejectedCount).toBe(0);
			expect(result.rejectedPositions).toEqual([]);
		});
		it("drops a rejected entry and keeps the others (Requirements 2.6, 3.1)", () => {
			expect(SanitizeLabels.parse("ab,x.y,cd")).toEqual({
				words: ["ab", "cd"],
				rejectedCount: 1,
				rejectedPositions: [2]
			});
		});
		it("does not count rejected entries toward the 50 (Requirement 2.4)", () => {
			const result = SanitizeLabels.parse(["x.y"].concat(FIFTY_WORDS).join(","));
			expect(result.words).toEqual(FIFTY_WORDS);
			expect(result.rejectedCount).toBe(1);
			expect(result.rejectedPositions).toEqual([1]);
		});
		it.each(REJECTED_CHARACTERS.map((character) => [JSON.stringify(character), character]))(
			"rejects an entry holding %s (Requirement 2.6)",
			(_, character) => {
				expect(SanitizeLabels.parse("ab" + character + "cd")).toEqual({
					words: [],
					rejectedCount: 1,
					rejectedPositions: [1]
				});
			}
		);
		it.each(METACHARACTER_ENTRIES.map((entry) => [entry]))("rejects the metacharacter entry %s at Position 1 (Requirement 11.1)", (entry) => {
			expect(SanitizeLabels.parse(entry)).toEqual({
				words: [],
				rejectedCount: 1,
				rejectedPositions: [1]
			});
		});
		it("splits a{1,99999} on its comma into two rejected Pieces (Requirement 11.1)", () => {
			expect(SanitizeLabels.parse("a{1,99999}")).toEqual({
				words: [],
				rejectedCount: 2,
				rejectedPositions: [1, 2]
			});
		});
		it("counts an empty Piece in the Positions without rejecting it (Requirement 3.8)", () => {
			expect(SanitizeLabels.parse("a b, ,x.y,ok")).toEqual({
				words: ["ok"],
				rejectedCount: 2,
				rejectedPositions: [1, 3]
			});
		});
		it("accepts a word that equals or contains a Built-in word (Requirement 2.9)", () => {
			expect(SanitizeLabels.parse("key,mykey")).toEqual({
				words: ["key", "mykey"],
				rejectedCount: 0,
				rejectedPositions: []
			});
		});
		it("counts 30 rejected entries and lists the first 20 Positions (Requirement 3.3)", () => {
			expect(SanitizeLabels.parse(THIRTY_INVALID)).toEqual({
				words: [],
				rejectedCount: 30,
				rejectedPositions: FIRST_TWENTY_POSITIONS
			});
		});
		it("logs nothing and never throws, whatever the input (Requirements 2.7, 2.7.1)", () => {
			const consoleSpies = spyOnConsole();
			const inputs = [
				undefined, "", "   ", " , ,, ", 123, null, {},
				"x-acme-auth,accountNumber", " a1 , b_2 ,", "AccountNumber,accountnumber,ACCOUNTNUMBER",
				"a".repeat(64), "a".repeat(65),
				FIFTY_WORDS.concat(["w50"]).join(","), FIFTY_WORDS.concat(["W0"]).join(","),
				"ab,x.y,cd", "a{1,99999}", "a b, ,x.y,ok", "key,mykey", THIRTY_INVALID,
				",".repeat(200000), "a".repeat(200000)
			]
				.concat(REJECTED_CHARACTERS.map((character) => "ab" + character + "cd"))
				.concat(METACHARACTER_ENTRIES);
			for (const input of inputs) {
				expect(() => SanitizeLabels.parse(input)).not.toThrow();
			}
			expect(warnSpy).not.toHaveBeenCalled();
			expectNoCalls(consoleSpies);
		});
		it("handles a 200,000-character value of commas and a 200,000-character entry (Requirement 2.7.1)", () => {
			expect(SanitizeLabels.parse(",".repeat(200000))).toEqual(NO_WORDS);
			expect(SanitizeLabels.parse("a".repeat(200000))).toEqual({
				words: [],
				rejectedCount: 1,
				rejectedPositions: [1]
			});
		});
	});
	describe("escapeWord()", () => {
		it.each([
			["x-acme-auth"], ["accountnumber"], ["a1"], ["b_2"], ["a".repeat(64)], ["ab"], ["cd"], ["ok"], ["key"], ["mykey"], ["w49"]
		])("leaves the accepted word %s as it is", (word) => {
			expect(SanitizeLabels.escapeWord(word)).toBe(word);
		});
		it.each([
			["a.b", "axb"],
			["(a|b)", "a"],
			["[a-z]", "q"],
			[".*", "xyz"],
			["(?<=x)", ""],
			["a{1,99999}", "a"]
		])("makes %s match only itself", (text, other) => {
			const escaped = SanitizeLabels.escapeWord(text);
			expect(new RegExp(escaped).test(text)).toBe(true);
			const whole = new RegExp("^" + escaped + "$");
			expect(whole.test(text)).toBe(true);
			expect(whole.test(other)).toBe(false);
		});
		it.each(REJECTED_CHARACTERS.map((character) => [JSON.stringify(character), "ab" + character + "cd"]))(
			"makes the entry holding %s match only itself",
			(_, text) => {
				const whole = new RegExp("^" + SanitizeLabels.escapeWord(text) + "$");
				expect(whole.test(text)).toBe(true);
				expect(whole.test("abcd")).toBe(false);
			}
		);
	});
	describe("formatWarning() and warnOnce()", () => {
		it("gives the exact message, with no entry text, for apikey=EXAMPLE-value-0123456789,ok (Requirements 3.3, 3.4)", () => {
			process.env[SUBSTRING_VARIABLE] = "apikey=EXAMPLE-value-0123456789,ok";
			sanitize({ user: "jane" });
			sanitize({ user: "jane" });
			const expected = SUBSTRING_VARIABLE + ": dropped 1 invalid entry at position 1. " + RULE_TEXT;
			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(warnSpy.mock.calls[0]).toEqual([expected]);
			expect(SanitizeLabels.formatWarning(SUBSTRING_VARIABLE, 1, [1])).toBe(expected);
			const lower = warnSpy.mock.calls[0][0].toLowerCase();
			for (const text of ["example", "apikey", "ok"]) {
				expect(lower).not.toContain(text);
			}
		});
		it("names two Positions for a b, ,x.y,ok (Requirements 3.3, 3.8)", () => {
			process.env[SUBSTRING_VARIABLE] = "a b, ,x.y,ok";
			sanitize({ user: "jane" });
			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(warnSpy.mock.calls[0]).toEqual([SUBSTRING_VARIABLE + ": dropped 2 invalid entries at positions 1, 3. " + RULE_TEXT]);
		});
		it("warns once per Raw value, again for a changed value and not again on return (Requirements 3.2, 3.5)", () => {
			const first = "x-acme-auth,a.b";
			const second = "x-acme-auth,c.d";
			process.env[SUBSTRING_VARIABLE] = first;
			for (let i = 0; i < 5; i++) {
				sanitize({ "x-acme-auth": V });
			}
			expect(warnSpy).toHaveBeenCalledTimes(1);
			process.env[SUBSTRING_VARIABLE] = second;
			sanitize({ "x-acme-auth": V });
			expect(warnSpy).toHaveBeenCalledTimes(2);
			process.env[SUBSTRING_VARIABLE] = first;
			sanitize({ "x-acme-auth": V });
			expect(warnSpy).toHaveBeenCalledTimes(2);
			for (const args of warnSpy.mock.calls) {
				expect(args).toHaveLength(1);
				expect(typeof args[0]).toBe("string");
			}
		});
		it("warns once per variable, each naming its own variable (Requirement 2.8)", () => {
			process.env[SUBSTRING_VARIABLE] = "ab,x.y";
			process.env[EXACT_VARIABLE] = "c.d,ef";
			sanitize({ user: "jane" });
			expect(warnSpy).toHaveBeenCalledTimes(2);
			const messages = warnSpy.mock.calls.map((args) => args[0]);
			expect(messages).toContain(SUBSTRING_VARIABLE + ": dropped 1 invalid entry at position 2. " + RULE_TEXT);
			expect(messages).toContain(EXACT_VARIABLE + ": dropped 1 invalid entry at position 1. " + RULE_TEXT);
		});
		it("lists 20 Positions and counts the rest for 30 rejected entries (Requirement 3.3)", () => {
			process.env[SUBSTRING_VARIABLE] = THIRTY_INVALID;
			sanitize({ user: "jane" });
			const expected = SUBSTRING_VARIABLE + ": dropped 30 invalid entries at positions "
				+ FIRST_TWENTY_POSITIONS.join(", ") + " and 10 more. " + RULE_TEXT;
			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(warnSpy.mock.calls[0]).toEqual([expected]);
			expect(SanitizeLabels.formatWarning(SUBSTRING_VARIABLE, 30, FIRST_TWENTY_POSITIONS)).toBe(expected);
		});
		it("masks as usual and logs nothing when DebugAndLog.warn throws (Requirement 3.6)", () => {
			const consoleSpies = spyOnConsole();
			warnSpy.mockImplementation(() => {
				throw new Error("EXAMPLE-warn-failure");
			});
			process.env[SUBSTRING_VARIABLE] = "x-acme-auth,a.b";
			let result;
			expect(() => {
				result = sanitize({ "x-acme-auth": V, token: V });
			}).not.toThrow();
			expect(result).toEqual({ "x-acme-auth": TAIL, token: TAIL });
			expect(result).not.toEqual(ERROR_OBJECT);
			expect(warnSpy).toHaveBeenCalledTimes(1);
			expectNoCalls(consoleSpies);
		});
		it("attaches a rejection handler to the value DebugAndLog.warn returns (F1, Requirement 3.6)", () => {
			const consoleSpies = spyOnConsole();
			const then = jest.fn();
			warnSpy.mockImplementation(() => ({ then }));
			process.env[SUBSTRING_VARIABLE] = "x-acme-auth,a.b";
			const result = sanitize({ "x-acme-auth": V, token: V });
			expect(result).toEqual({ "x-acme-auth": TAIL, token: TAIL });
			expect(then).toHaveBeenCalledTimes(1);
			const onRejected = then.mock.calls[0][1];
			expect(typeof onRejected).toBe("function");
			expect(() => onRejected(new Error("x"))).not.toThrow();
			expectNoCalls(consoleSpies);
		});
	});
	describe("load order (Requirement 3.7)", () => {
		const require = createRequire(import.meta.url);
		const UTILS_PATH = fileURLToPath(new URL("../../src/lib/tools/utils.js", import.meta.url));
		const DEBUG_AND_LOG_PATH = fileURLToPath(new URL("../../src/lib/tools/DebugAndLog.class.js", import.meta.url));
		const SANITIZE_LABELS_PATH = fileURLToPath(new URL("../../src/lib/utils/SanitizeLabels.class.js", import.meta.url));
		const deleteCacheEntries = () => {
			for (const modulePath of [UTILS_PATH, DEBUG_AND_LOG_PATH, SANITIZE_LABELS_PATH]) {
				delete require.cache[modulePath];
			}
		};
		/**
		 * Load the modules in the given order in a fresh registry, spy on that
		 * DebugAndLog.warn and call that sanitize() with an invalid Raw value.
		 * @param {boolean} isUtilsFirst - Require utils.js before DebugAndLog.class.js
		 * @returns {{loadedUtils: Object, loadedDebugAndLog: Function, freshWarnSpy: Object, result: Object}} What was loaded and the result
		 */
		const loadAndSanitize = (isUtilsFirst) => {
			deleteCacheEntries();
			process.env[SUBSTRING_VARIABLE] = "x-acme-auth,a.b";
			let loaded = null;
			jest.isolateModules(() => {
				let loadedUtils;
				let loadedDebugAndLog;
				if (isUtilsFirst) {
					loadedUtils = require(UTILS_PATH);
					loadedDebugAndLog = require(DEBUG_AND_LOG_PATH);
				} else {
					loadedDebugAndLog = require(DEBUG_AND_LOG_PATH);
					loadedUtils = require(UTILS_PATH);
				}
				const freshWarnSpy = jest.spyOn(loadedDebugAndLog, "warn").mockImplementation(() => {});
				// Called inside the isolated registry, so the lazy require of DebugAndLog finds the spied class
				const result = loadedUtils.sanitize({ "x-acme-auth": V, token: V });
				loaded = { loadedUtils, loadedDebugAndLog, freshWarnSpy, result };
			});
			return loaded;
		};
		afterEach(() => {
			deleteCacheEntries();
		});
		it.each([
			["utils.js first", true],
			["DebugAndLog.class.js first", false]
		])("warns once and masks with %s", (_, isUtilsFirst) => {
			const { loadedUtils, loadedDebugAndLog, freshWarnSpy, result } = loadAndSanitize(isUtilsFirst);
			// Fresh modules, so the order under test is the order they loaded in
			expect(loadedDebugAndLog).not.toBe(DebugAndLog);
			expect(loadedUtils.sanitize).not.toBe(sanitize);
			expect(result).toEqual({ "x-acme-auth": TAIL, token: TAIL });
			expect(freshWarnSpy).toHaveBeenCalledTimes(1);
			expect(freshWarnSpy.mock.calls[0]).toEqual([SUBSTRING_VARIABLE + ": dropped 1 invalid entry at position 2. " + RULE_TEXT]);
			expect(warnSpy).not.toHaveBeenCalled();
		});
	});
	describe("getSetting()", () => {
		it("parses and builds once for unchanged Raw values (Requirements 1.6, 10.5)", () => {
			const parseSpy = jest.spyOn(SanitizeLabels, "parse");
			const buildSpy = jest.spyOn(SanitizeLabels, "buildSources");
			process.env[SUBSTRING_VARIABLE] = "x-acme-auth";
			process.env[EXACT_VARIABLE] = "acct";
			for (let i = 0; i < 5; i++) {
				expect(sanitize({ "x-acme-auth": V, acct: V })).toEqual({ "x-acme-auth": TAIL, acct: TAIL });
			}
			expect(parseSpy).toHaveBeenCalledTimes(2);
			expect(buildSpy).toHaveBeenCalledTimes(1);
		});
		it("compares each Raw value separately and strictly (Requirements 1.6.1, 1.6.2)", () => {
			const parseSpy = jest.spyOn(SanitizeLabels, "parse");
			const getSettingSpy = jest.spyOn(SanitizeLabels, "getSetting");
			process.env[SUBSTRING_VARIABLE] = "ab,cd";
			sanitize({ user: "jane" });
			expect(parseSpy).toHaveBeenCalledTimes(2);
			// The concatenation of the Raw values is the same as before: "ab,cd"
			process.env[SUBSTRING_VARIABLE] = "ab";
			process.env[EXACT_VARIABLE] = "cd";
			sanitize({ user: "jane" });
			expect(parseSpy).toHaveBeenCalledTimes(4);
			delete process.env[SUBSTRING_VARIABLE];
			process.env[EXACT_VARIABLE] = "ab,cd";
			sanitize({ user: "jane" });
			expect(parseSpy).toHaveBeenCalledTimes(6);
			const settings = getSettingSpy.mock.results.map((entry) => entry.value);
			expect(settings).toHaveLength(3);
			expect(settings[0].substringWords).toEqual(["ab", "cd"]);
			expect(settings[0].exactWords).toEqual([]);
			expect(settings[1].substringWords).toEqual(["ab"]);
			expect(settings[1].exactWords).toEqual(["cd"]);
			expect(settings[2].substringWords).toEqual([]);
			expect(settings[2].exactWords).toEqual(["ab", "cd"]);
		});
		it("masks with the Built-in words only when buildSources throws (Requirements 3.6, 3.6.1, 3.6.2)", () => {
			jest.spyOn(SanitizeLabels, "buildSources").mockImplementation(() => {
				throw new Error("EXAMPLE-build-failure");
			});
			process.env[SUBSTRING_VARIABLE] = "x-acme-auth";
			let result;
			expect(() => {
				result = sanitize({ "x-acme-auth": V, token: V });
			}).not.toThrow();
			expect(result).toEqual({ "x-acme-auth": V, token: TAIL });
			expect(result).not.toEqual(ERROR_OBJECT);
		});
		it("masks with the Built-in words only when getSetting throws (Requirements 3.6, 3.6.1, 3.6.2)", () => {
			jest.spyOn(SanitizeLabels, "getSetting").mockImplementation(() => {
				throw new Error("EXAMPLE-setting-failure");
			});
			process.env[SUBSTRING_VARIABLE] = "x-acme-auth";
			let result;
			expect(() => {
				result = sanitize({ "x-acme-auth": V, token: V });
			}).not.toThrow();
			expect(result).toEqual({ "x-acme-auth": V, token: TAIL });
			expect(result).not.toEqual(ERROR_OBJECT);
		});
	});
});
