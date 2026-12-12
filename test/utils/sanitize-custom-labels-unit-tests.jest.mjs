import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import { sanitize, DebugAndLog } from "../../src/lib/tools/index.js";
// >! Loaded with a catch so that, before SanitizeLabels.class.js exists, the behavior tests fail on
// >! their assertions instead of the whole file failing at import (Requirement 11.10)
const SanitizeLabelsModule = await import("../../src/lib/utils/SanitizeLabels.class.js").catch(() => null);
const SanitizeLabels = (SanitizeLabelsModule === null) ? null : SanitizeLabelsModule.default;
/**
 * Sanitize Custom Labels Unit Tests
 *
 * Purpose: Pin how sanitize() masks values under the labels an application adds
 * with the two Label variables of spec
 * 1-4-2-sanitize-let-an-application-add-its-own-label:
 *  - CACHE_DATA_SANITIZE_LABELS adds Custom substring words, matched anywhere in a
 *    label like key (Requirement 4): members, numbers, Secret arrays, Bare pairs,
 *    upper, lower and mixed case, a prefix and a suffix
 *  - CACHE_DATA_SANITIZE_EXACT_LABELS adds Custom exact words, matched only as the
 *    whole label like pin (Requirement 5), with the same boundaries as pin
 *  - the JSON-in-string Skip test knows the Custom words, and a Candidate that
 *    passes it because of a Custom word uses the Candidate budget (Requirement 7,
 *    Requirement 9.3 case (c))
 *  - a word that equals or contains a Built-in word changes nothing (Requirement 2.9)
 *  - a changed Raw value applies from the next call (Requirement 1.2)
 *  - the built pattern source and Skip test source: unchanged with no word, and
 *    only the inserted words added at the caps (Requirements 6.2, 6.3, 6.4, 11.4)
 *  - a value under a Custom word follows the Literal rule (Requirement 8.1)
 * Each masking case runs in Tail mode (default) and Full mode (shouldMaskAll).
 * Expected values are those of design.md "Pre-design measurements". Where that
 * table gives no Full mode value, the Full value is the output sanitize() gives
 * today for the same input with key or pin in place of the Custom word, which
 * Requirements 4.2, 5.2 and 9.3 say the output must equal.
 * Requirements 1.1 to 1.3, 2.9, 4.1 to 4.5, 5.1 to 5.5, 6.1 to 6.4, 7.1 to 7.5,
 * 8.1, 9.3, 11.3, 11.4, 11.8 and 11.9.
 *
 * Setup: beforeEach saves the Raw values of both Label variables, deletes both
 * variables, resets SanitizeLabels when it is loaded, and spies on
 * DebugAndLog.warn with an empty implementation, so a warning writes nothing. A
 * test sets a Label variable with process.env[NAME] = value; process.env itself
 * is never replaced. All values are made-up documentation values. No child
 * process is started, no test runs npm test, and no AWS service is called.
 *
 * Teardown: afterEach sets each saved Raw value back, or deletes the variable
 * when it was unset, resets SanitizeLabels when it is loaded, and calls
 * jest.restoreAllMocks().
 *
 * Known behavior (design.md F3): a Custom substring word that occurs in
 * "authorization", such as auth, makes the Substring label match an
 * Authorization member first, so the whole value is masked, scheme word
 * included (Requirement 4.5, accepted over-masking). In Tail mode the kept tail
 * is then taken from the whole value, so "Bearer abcdefgh" gives "******efgh"
 * instead of "Bearer ********gh". Fewer characters are printed in total, so
 * Requirement 9.2 holds. The same happens today for a built-in word, for example
 * sessionAuthorization. Full mode is not affected.
 *
 * Related tests:
 * - test/utils/sanitize-labels-parser-unit-tests.jest.mjs (parsing, warning, Setting memo)
 * - test/utils/property/sanitize-custom-labels-property-tests.jest.mjs
 * - test/utils/sanitize-credential-labels-unit-tests.jest.mjs (built-in labels)
 * - test/utils/sanitize-json-string-unit-tests.jest.mjs (JSON-in-string, Candidate budget)
 * - test/utils/sanitize-performance-tests.jest.mjs (timing at the caps)
 * - test/logging/debug-and-log-sanitize-integration-tests.jest.mjs
 * - test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs
 */
const SUBSTRING_VARIABLE = "CACHE_DATA_SANITIZE_LABELS";
const EXACT_VARIABLE = "CACHE_DATA_SANITIZE_EXACT_LABELS";
const LABEL_VARIABLES = [SUBSTRING_VARIABLE, EXACT_VARIABLE];
const V = "EXAMPLE-value-0123456789";
const TAIL = "******6789";
const MASK = "**********";
const FULL = { shouldMaskAll: true };
const MODES = [["Tail mode", undefined], ["Full mode", FULL]];
// Today's two word groups and Skip test source, written out so a change to them fails the test
const SUBSTRING_GROUP = "(?:key|secret|token|password|passwd|pwd|passphrase|credential|cookie|session|jwt)";
const EXACT_GROUP = "(?:pass|pin|otp)";
const SKIP_TEST_SOURCE = [
	String.raw`\\`,
	"://",
	"authorization",
	String.raw`[\uD800-\uDBFF](?![\uDC00-\uDFFF])`,
	String.raw`(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]`,
	"key|secret|token|password|passwd|pwd|passphrase|credential|cookie|session|jwt",
	"pass|pin|otp"
].join("|");
// The 50 + 50 words of 64 label characters of design.md "File D"
const CAP_TAGS = "bcdefghijklmnopqrstuvwxyz";
const capTag = (i) => CAP_TAGS[Math.floor(i / 25)] + CAP_TAGS[i % 25];
const CAP_SUBSTRING_WORDS = Array.from({ length: 50 }, (_, i) => "a".repeat(62) + capTag(i));
const CAP_EXACT_WORDS = Array.from({ length: 50 }, (_, i) => "a".repeat(61) + "x" + capTag(i));
const TOKEN_ITEM = JSON.stringify({ token: "EXAMPLE-token-0123456789" });
/**
 * Set the Label variables. An undefined value leaves that variable deleted.
 * @param {string|undefined} substringRaw - Raw value of CACHE_DATA_SANITIZE_LABELS
 * @param {string|undefined} exactRaw - Raw value of CACHE_DATA_SANITIZE_EXACT_LABELS
 */
const setLabels = (substringRaw, exactRaw) => {
	if (substringRaw !== undefined) { process.env[SUBSTRING_VARIABLE] = substringRaw; }
	if (exactRaw !== undefined) { process.env[EXACT_VARIABLE] = exactRaw; }
};
/**
 * Expand cases of [name, input, tailExpected, fullExpected] into one row per mode.
 * @param {Array.<Array>} cases - The cases
 * @returns {Array.<Array>} Rows of [name, modeName, input, options, expected]
 */
const inBothModes = (cases) => cases.flatMap(([name, input, tailExpected, fullExpected]) => [
	[name, MODES[0][0], input, MODES[0][1], tailExpected],
	[name, MODES[1][0], input, MODES[1][1], fullExpected]
]);
/**
 * Call sanitize({}) with a pass-through spy on SanitizeLabels.getSetting, and
 * return the base it was given and the Setting it returned.
 * @returns {{base: Object, setting: Object}} The base and the Setting of the call
 */
const captureSetting = () => {
	// >! Fails here, on an assertion, while SanitizeLabels.class.js does not exist
	expect(SanitizeLabels).not.toBeNull();
	const getSettingSpy = jest.spyOn(SanitizeLabels, "getSetting");
	sanitize({});
	expect(getSettingSpy).toHaveBeenCalledTimes(1);
	return { base: getSettingSpy.mock.calls[0][0], setting: getSettingSpy.mock.results[0].value };
};
/**
 * Remove the words inserted before the closing ")" of a word group.
 * @param {string} source - Built pattern source
 * @param {string} group - Word group as written in the built-in source
 * @param {Array.<string>} words - Words that were inserted
 * @returns {string} source with the group as it is in the built-in source
 */
const removeInsertedWords = (source, group, words) => {
	const withWords = group.slice(0, -1) + "|" + words.join("|") + ")";
	const at = source.indexOf(withWords);
	expect(at).not.toBe(-1);
	expect(source.indexOf(withWords, at + 1)).toBe(-1);
	return source.slice(0, at) + group + source.slice(at + withWords.length);
};
describe("sanitize() with custom labels", () => {
	let savedRaw;
	let warnSpy;
	beforeEach(() => {
		savedRaw = {};
		for (const name of LABEL_VARIABLES) {
			savedRaw[name] = process.env[name];
			delete process.env[name];
		}
		SanitizeLabels?.resetForTesting?.();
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
		SanitizeLabels?.resetForTesting?.();
		jest.restoreAllMocks();
	});
	describe("Custom substring words (Requirement 4)", () => {
		it.each(inBothModes([
			["x-acme-auth member", { "x-acme-auth": V }, { "x-acme-auth": TAIL }, { "x-acme-auth": MASK }],
			["X-Acme-Auth member (mixed case)", { "X-Acme-Auth": V }, { "X-Acme-Auth": TAIL }, { "X-Acme-Auth": MASK }],
			["X-ACME-AUTH member (upper case)", { "X-ACME-AUTH": V }, { "X-ACME-AUTH": TAIL }, { "X-ACME-AUTH": MASK }],
			["x-acme-auth-id member (suffix)", { "x-acme-auth-id": V }, { "x-acme-auth-id": TAIL }, { "x-acme-auth-id": MASK }],
			["myx-acme-auth2 member (prefix and suffix)", { "myx-acme-auth2": V }, { "myx-acme-auth2": TAIL }, { "myx-acme-auth2": MASK }],
			["accountNumber member", { accountNumber: V }, { accountNumber: TAIL }, { accountNumber: MASK }],
			["accountnumber member (lower case)", { accountnumber: V }, { accountnumber: TAIL }, { accountnumber: MASK }],
			["accountNumber Secret array", { accountNumber: [V, V] }, { accountNumber: [TAIL, TAIL] }, { accountNumber: [MASK, MASK] }],
			["accountNumber number member", { accountNumber: 1234567890 }, { accountNumber: 9999999890 }, { accountNumber: 9999999999 }],
			[
				"x-acme-auth Bare pair",
				{ u: "/?x-acme-auth=" + V + "&b=2" },
				{ u: "/?x-acme-auth=" + TAIL + "&b=2" },
				{ u: "/?x-acme-auth=" + MASK + "&b=2" }
			]
		]))("masks the %s in %s (Requirements 4.1 to 4.3)", (_, __, input, options, expected) => {
			setLabels("x-acme-auth,accountNumber", undefined);
			expect(sanitize(input, options)).toEqual(expected);
		});
		it.each(MODES)("leaves { user, region } unchanged in %s (Requirement 4.4)", (_, options) => {
			setLabels("x-acme-auth,accountNumber", undefined);
			expect(sanitize({ user: "jane", region: "us-east-1" }, options)).toEqual({ user: "jane", region: "us-east-1" });
		});
		it.each(inBothModes([
			["Authorization", { Authorization: "Bearer abcdefgh" }, { Authorization: "******efgh" }, { Authorization: MASK }]
		]))("masks the whole %s value, scheme word included, with auth in %s (Requirement 4.5, F3)", (_, __, input, options, expected) => {
			setLabels("auth", undefined);
			expect(sanitize(input, options)).toEqual(expected);
		});
	});
	describe("Custom exact words (Requirement 5)", () => {
		it.each(inBothModes([
			["acct member", { acct: V }, { acct: TAIL }, { acct: MASK }],
			["ACCT member (upper case)", { ACCT: V }, { ACCT: TAIL }, { ACCT: MASK }],
			["my.acct member (. is not a Label character)", { "my.acct": V }, { "my.acct": TAIL }, { "my.acct": MASK }],
			["?acct= Bare pair", { q: "?acct=" + V + "&x=1" }, { q: "?acct=" + TAIL + "&x=1" }, { q: "?acct=" + MASK + "&x=1" }],
			[
				"number member and Secret array",
				{ acct: 1234567890, ACCT: [V, 42] },
				{ acct: 9999999890, ACCT: [TAIL, "*********2"] },
				{ acct: 9999999999, ACCT: [MASK, MASK] }
			]
		]))("masks the %s in %s (Requirements 5.1, 5.2, 5.4)", (_, __, input, options, expected) => {
			setLabels(undefined, "acct");
			expect(sanitize(input, options)).toEqual(expected);
		});
		it.each(MODES)("leaves spacct, acct_id and acctNumber unchanged in %s (Requirement 5.4)", (_, options) => {
			setLabels(undefined, "acct");
			const input = { spacct: V, acct_id: V, acctNumber: V };
			expect(sanitize(input, options)).toEqual(input);
		});
		it.each(inBothModes([
			[
				"Bare pair after a \\n escape",
				{ note: "line\nacct=" + V },
				{ note: "line\nacct=" + TAIL },
				{ note: "line\nacct=" + MASK }
			],
			["JSON string input", "\"acct=" + V + "\"", "acct=" + TAIL, "acct=" + MASK],
			["plain string input", "acct=" + V, { value: "acct=" + TAIL }, { value: "acct=" + MASK }]
		]))("treats the start of the %s as a boundary in %s (Requirement 5.3)", (_, __, input, options, expected) => {
			setLabels(undefined, "acct");
			expect(sanitize(input, options)).toEqual(expected);
		});
		it.each(inBothModes([
			["pins and pin", { pins: V, pin: V, pinsx: V }, { pins: TAIL, pin: TAIL, pinsx: V }, { pins: MASK, pin: MASK, pinsx: V }]
		]))("matches %s each as a whole label and leaves pinsx in %s (Requirement 5.5)", (_, __, input, options, expected) => {
			setLabels(undefined, "pin,pins");
			expect(sanitize(input, options)).toEqual(expected);
		});
		it.each(inBothModes([
			[
				"x-acme-auth, acct2 and -acct",
				{ "x-acme-auth": V, acct2: V, "-acct": V, "x-acct": V },
				{ "x-acme-auth": TAIL, acct2: TAIL, "-acct": TAIL, "x-acct": V },
				{ "x-acme-auth": MASK, acct2: MASK, "-acct": MASK, "x-acct": V }
			]
		]))("masks the members %s and leaves x-acct in %s (Requirements 5.1, 5.3)", (_, __, input, options, expected) => {
			setLabels(undefined, "x-acme-auth,acct2,-acct");
			expect(sanitize(input, options)).toEqual(expected);
		});
	});
	describe("JSON-in-string Skip test (Requirement 7)", () => {
		const accountBody = { body: JSON.stringify({ accountNumber: V, user: "jane" }) };
		it.each(inBothModes([
			[
				"accountNumber",
				accountBody,
				{ body: "{\"accountNumber\":\"" + TAIL + "\",\"user\":\"jane\"}" },
				{ body: "{\"accountNumber\":\"" + MASK + "\",\"user\":\"jane\"}" }
			]
		]))("masks a JSON body that holds only the Custom substring word %s in %s (Requirements 1.1, 7.1, 7.2)", (_, __, input, options, expected) => {
			setLabels("accountNumber", undefined);
			expect(sanitize(input, options)).toEqual(expected);
		});
		it.each(inBothModes([
			["acct", { body: JSON.stringify({ acct: V }) }, { body: "{\"acct\":\"" + TAIL + "\"}" }, { body: "{\"acct\":\"" + MASK + "\"}" }]
		]))("masks a JSON body that holds only the Custom exact word %s in %s (Requirements 7.1, 7.3)", (_, __, input, options, expected) => {
			setLabels(undefined, "acct");
			expect(sanitize(input, options)).toEqual(expected);
		});
		it.each(MODES)("leaves the accountNumber body unchanged with no Setting in %s (Requirement 7.5)", (_, options) => {
			expect(sanitize(accountBody, options)).toEqual(accountBody);
		});
		describe("Candidate budget (Requirement 7.4, Requirement 9.3 case (c))", () => {
			const items = Array.from({ length: 1001 }, () => JSON.stringify({ accountNumber: V })).concat([TOKEN_ITEM]);
			it("builds an input of 51,105 characters of JSON text", () => {
				expect(JSON.stringify({ items }).length).toBe(51105);
			});
			it.each(MODES)("spends the budget on Custom word Candidates with accountNumber in %s", (_, options) => {
				setLabels("accountNumber", undefined);
				const masked = "{\"accountNumber\":\"" + (options === FULL ? MASK : TAIL) + "\"}";
				const result = sanitize({ items }, options);
				expect(result.items).toHaveLength(1002);
				expect(result.items.slice(0, 1000)).toEqual(Array.from({ length: 1000 }, () => masked));
				expect(result.items[1000]).toBe(items[1000]);
				expect(result.items[1001]).toBe(TOKEN_ITEM);
			});
			it.each(MODES)("masks the token item with no Setting in %s", (_, options) => {
				const result = sanitize({ items }, options);
				expect(result.items.slice(0, 1001)).toEqual(items.slice(0, 1001));
				expect(result.items[1001]).toBe("{\"token\":\"" + (options === FULL ? MASK : TAIL) + "\"}");
			});
		});
	});
	describe("Custom words equal to or containing Built-in words (Requirement 2.9)", () => {
		it.each(MODES)("gives the output of no Setting in %s", (_, options) => {
			const input = { mykey: V, pin: 1234, s: "?key=abcdEXAMPLE&pin=12", Authorization: "Bearer EXAMPLE-0123456789", x: "a" };
			const withoutSetting = sanitize(input, options);
			setLabels("key,mykey,Password", "pin,key");
			expect(sanitize(input, options)).toEqual(withoutSetting);
		});
	});
	describe("Bare pair under a Custom word covers a later label (Requirement 9.3 case (a))", () => {
		it.each(inBothModes([
			[
				"zq=pin=",
				{ s: "zq=pin= XXXXEXAMPLE1234" },
				{ s: "zq=*********= XXXXEXAMPLE1234" },
				{ s: "zq=" + MASK + " XXXXEXAMPLE1234" }
			]
		]))("masks %s as key=pin= is masked today in %s", (_, __, input, options, expected) => {
			setLabels("zq", undefined);
			expect(sanitize(input, options)).toEqual(expected);
		});
	});
	describe("A changed Raw value (Requirement 1.2)", () => {
		it.each(MODES)("applies the first value from the first call and the new value from the next call in %s", (_, options) => {
			const mask = (options === FULL) ? MASK : TAIL;
			const input = { "x-acme-auth": V, accountNumber: V };
			setLabels("x-acme-auth", undefined);
			expect(sanitize(input, options)).toEqual({ "x-acme-auth": mask, accountNumber: V });
			setLabels("accountNumber", undefined);
			expect(sanitize(input, options)).toEqual({ "x-acme-auth": V, accountNumber: mask });
		});
	});
	describe("Built pattern sources (Requirements 6.2 to 6.4, 11.4)", () => {
		it("uses today's pattern source and Skip test source with no word (Requirements 6.4, 7.5)", () => {
			const { base, setting } = captureSetting();
			expect(base.substringGroup).toBe(SUBSTRING_GROUP);
			expect(base.exactGroup).toBe(EXACT_GROUP);
			expect(base.skipTestSource).toBe(SKIP_TEST_SOURCE);
			expect(base.patternFlags).toBe("gid");
			expect(setting.substringWords).toEqual([]);
			expect(setting.exactWords).toEqual([]);
			expect(setting.patternSource).toBe(base.patternSource);
			expect(setting.skipTestSource).toBe(base.skipTestSource);
		});
		it("adds only the words, inside the two groups, at the caps (Requirements 6.1, 6.2, 7.1)", () => {
			setLabels(CAP_SUBSTRING_WORDS.join(","), CAP_EXACT_WORDS.join(","));
			const { base, setting } = captureSetting();
			expect(setting.substringWords).toEqual(CAP_SUBSTRING_WORDS);
			expect(setting.exactWords).toEqual(CAP_EXACT_WORDS);
			expect(setting.patternSource).not.toBe(base.patternSource);
			let stripped = removeInsertedWords(setting.patternSource, base.substringGroup, CAP_SUBSTRING_WORDS);
			stripped = removeInsertedWords(stripped, base.exactGroup, CAP_EXACT_WORDS);
			expect(stripped).toBe(base.patternSource);
			expect(setting.skipTestSource).toBe(base.skipTestSource + "|" + CAP_SUBSTRING_WORDS.concat(CAP_EXACT_WORDS).join("|"));
			expect(warnSpy).not.toHaveBeenCalled();
		});
		const singleWordCases = [];
		for (const word of ["a", "key", "x-acme-auth", "acct2"]) {
			singleWordCases.push([word, SUBSTRING_VARIABLE]);
			singleWordCases.push([word, EXACT_VARIABLE]);
		}
		it.each(singleWordCases)("builds a pattern source that differs from today's for %s in %s (Requirement 6.4)", (word, name) => {
			process.env[name] = word;
			const { base, setting } = captureSetting();
			expect(setting.patternSource).not.toBe(base.patternSource);
		});
		it.each(MODES)("masks with x-acme-auth and acct2 in both variables in %s (Requirement 6.3)", (_, options) => {
			const mask = (options === FULL) ? MASK : TAIL;
			setLabels("x-acme-auth,acct2", "x-acme-auth,acct2");
			expect(sanitize({ "x-acme-auth": V, acct2: V, token: V }, options)).toEqual({ "x-acme-auth": mask, acct2: mask, token: mask });
		});
	});
	describe("Value rules under a Custom word (Requirement 8.1)", () => {
		it.each(MODES)("leaves a Literal string, an empty string and a boolean unchanged in %s", (_, options) => {
			setLabels(undefined, "acct");
			expect(sanitize({ acct: "null" }, options)).toEqual({ acct: "null" });
			expect(sanitize({ acct: "" }, options)).toEqual({ acct: "" });
			expect(sanitize({ acct: true }, options)).toEqual({ acct: true });
		});
	});
});
