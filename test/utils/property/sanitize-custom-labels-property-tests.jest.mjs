/**
 * Sanitize Custom Labels Property Tests
 *
 * Purpose: Validate the correctness properties of spec
 * 1-4-2-sanitize-let-an-application-add-its-own-label for sanitize() with the two
 * Label variables, CACHE_DATA_SANITIZE_LABELS (Custom substring words) and
 * CACHE_DATA_SANITIZE_EXACT_LABELS (Custom exact words):
 *  P-a a Label variable that is unset, empty, whitespace and commas only, or holds
 *      only Rejected entries leaves the output equal to the output with both
 *      variables deleted, and for object input equal to the 0e61ccd oracle, which is
 *      the Current implementation for objects (design.md F6)
 *      (Requirements 2.5, 3.1, 8.2, 11.6)
 *  P-b for Member-only input and any accepted Setting, no leaf of the output shows
 *      more characters than the same leaf without the Setting (Requirements 9.2, 11.6)
 *  P-c the output under prefix + W + suffix, W in any letter case, equals the output
 *      under prefix + "key" + suffix for a Custom substring word W, for a member
 *      string, a member number, a Secret array and a Bare pair, and a neighbor
 *      member is unchanged (Requirements 4.2, 11.6)
 *  P-d the output under a Custom exact word W in any letter case equals the output
 *      under "key", for members and Bare pairs (Requirements 5.2, 11.6)
 *  P-e a member or Bare pair named after a Custom exact word with a prefix, a suffix
 *      or both drawn from [0-9_-]{1,4} is left unchanged (Requirements 5.3, 5.4, 11.6)
 * Every property runs in Tail mode (default) and Full mode (shouldMaskAll), with
 * numRuns 100.
 *
 * Premise tests, one per lemma the generators rest on (Requirement 11.7):
 *  G1 every validWord matches ^[A-Za-z0-9_-]{2,64}$ and holds two adjacent letters,
 *     and parse() returns it lowercased as its only word
 *  G2 every rejectedEntry is non-empty after trim(), holds no "," and fails
 *     ^[A-Za-z0-9_-]{1,64}$ after trim()
 *  G3 no Built-in word and not "authorization" contains any of b f g m q v x, and
 *     each is made of letters only, read from the SANITIZE_LABEL and
 *     SANITIZE_EXACT_LABEL lines of src/lib/tools/utils.js
 *  G4 no neighborKey draw holds two adjacent letters
 *
 * Why every generator is safe by construction (no .filter() anywhere in this file):
 *  - validWord is built as before + letter + letter + after over the allowlist, so
 *    each draw is a Valid entry with two adjacent letters (G1). A neighborKey has no
 *    two adjacent letters (G4), so no validWord can occur in a neighborKey, and a
 *    neighbor member can never become a Label under a drawn Setting.
 *  - rejectedEntry holds one character outside the allowlist that is neither
 *    whitespace nor ",", or is 65 to 80 allowlist characters, so it is rejected
 *    whatever it trims to, and it cannot split into a valid Piece (G2).
 *  - exactOnlyWord and affix use only b f g m q v x, digits, "_" and "-". No Built-in
 *    word and not "authorization" holds any of those letters, and each of them is
 *    letters only (G3), so a P-e name can form no Substring label and no
 *    Authorization-family name. Its affixes are Label characters, so the exact word
 *    is never the whole label.
 *  - plainValue holds no "=", ":", quote, backslash or brace, so it holds no Bare
 *    pair, no URL and no Candidate. bareValue holds no letter, so no label of any
 *    Setting can occur in it, and no space, "&", quote or backslash, so it cannot end
 *    a Bare pair early.
 *  - P-b values hold no "*", "=", ":", quote or backslash, and P-b numbers use only
 *    the digits 1 to 8, so the input is Member-only and the visible count of a leaf
 *    (characters that are not "*", digits that are not "9") is exact.
 *  - P-c and P-d run both outputs under the same Setting, so a member value may hold
 *    any character (memberValue); only the name differs.
 *
 * Seeding: no seed option is passed to fc.assert. The global FC_SEED hook
 * (test/setup/fast-check-seed.mjs, registered in jest.config.mjs under
 * setupFilesAfterEnv) seeds every call. Replay a counterexample with
 * FC_SEED=<seed> and the direct Jest command for this file.
 *
 * Setup: SanitizeLabels is loaded with a catch, so before SanitizeLabels.class.js
 * exists only the tests that need it fail, on an assertion (Requirement 11.10).
 * beforeEach saves the Raw values of both Label variables, deletes both, resets
 * SanitizeLabels when it is loaded, and mocks DebugAndLog.warn to do nothing,
 * because P-a draws Rejected entries. A property sets a Label variable with
 * process.env[NAME] = value and deletes it with delete; process.env itself is never
 * replaced. All values are made up. No child process is started, no test runs
 * npm test, and no AWS service is called (Requirement 11.9).
 *
 * Teardown: afterEach sets each saved Raw value back, or deletes the variable when
 * it was unset, resets SanitizeLabels when it is loaded, and calls
 * jest.restoreAllMocks() (Requirement 11.8).
 *
 * Related tests:
 * - test/utils/sanitize-labels-parser-unit-tests.jest.mjs (parsing, warning, Setting memo)
 * - test/utils/sanitize-custom-labels-unit-tests.jest.mjs (examples of Requirements 4, 5 and 7)
 * - test/utils/property/sanitize-property-tests.jest.mjs (source of neighborKey, anyChar and memberValue)
 * - test/helpers/sanitize-0e61ccd.mjs (oracle for P-a)
 */
import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import fc from "fast-check";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sanitize, DebugAndLog } from "../../../src/lib/tools/index.js";
import { sanitize0e61ccd } from "../../helpers/sanitize-0e61ccd.mjs";
// >! Loaded with a catch so that, before SanitizeLabels.class.js exists, only the tests that need it
// >! fail, on an assertion, instead of the whole file failing at import (Requirement 11.10)
const SanitizeLabelsModule = await import("../../../src/lib/utils/SanitizeLabels.class.js").catch(() => null);
const SanitizeLabels = (SanitizeLabelsModule === null) ? null : SanitizeLabelsModule.default;

const SUBSTRING_VARIABLE = "CACHE_DATA_SANITIZE_LABELS";
const EXACT_VARIABLE = "CACHE_DATA_SANITIZE_EXACT_LABELS";
const LABEL_VARIABLES = [SUBSTRING_VARIABLE, EXACT_VARIABLE];
const FULL = { shouldMaskAll: true };
const MODES = [undefined, FULL];
const PROPERTY_TIMEOUT = 60000;
const BUILT_IN_WORDS = [
	"key", "secret", "token", "password", "passwd", "pwd", "passphrase", "credential", "cookie", "session", "jwt",
	"pass", "pin", "otp"
];

// --- Generators copied from test/utils/property/sanitize-property-tests.jest.mjs ---

const DIGIT = fc.constantFrom(..."0123456789");

// Any character, with weight on the ones that matter for JSON escapes and terminators.
// Lone surrogates come from explicit units because unit "binary" produced none in 2,000 samples.
const anyChar = fc.oneof(
	{ weight: 4, arbitrary: fc.string({ unit: "binary", minLength: 1, maxLength: 1 }) },
	{ weight: 1, arbitrary: fc.constantFrom("\"", "\\", "\u0001", "\u001f", "\n", "\t", " ", "&", "=", "!", "@", "$", "\ud800", "\udc00", "\u2028") }
);

// A digit prefix means a draw is never empty and never equals null, true or false
const memberValue = fc.tuple(DIGIT, fc.string({ unit: anyChar, maxLength: 64 })).map(([d, s]) => d + s);

// Neighbor keys: a digit, then optionally one letter or "_", repeated. No two letters are adjacent,
// and every Substring word, Exact word and "authorization" has adjacent letters, so no neighbor key is a Label
// or an Authorization-family name. Safe by construction; do not replace with a .filter().
const neighborKey = fc.array(
	fc.tuple(DIGIT, fc.stringMatching(/^[a-zA-Z_]?$/)),
	{ minLength: 1, maxLength: 6 }
).map((pairs) => pairs.map(([digit, letter]) => digit + letter).join(""));

// --- Generators of design.md "File C" ---------------------------------------

const LETTER = fc.constantFrom(..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ");
// Allowlist, length 2 to 64, with two adjacent letters (G1). Safe by construction, no filter
const validWord = fc.tuple(
	fc.stringMatching(/^[A-Za-z0-9_-]{0,31}$/),
	LETTER,
	LETTER,
	fc.stringMatching(/^[A-Za-z0-9_-]{0,31}$/)
).map(([before, first, second, after]) => before + first + second + after);
// One character outside the allowlist, never whitespace and never ",", inside an entry (G2)
const BAD_CHAR = fc.constantFrom(".", "*", "?", "\\", "/", "(", ")", "[", "{", "|", "=", ":", "\"", "\u0000", "\u00e9", "\u4e2d");
const rejectedEntry = fc.oneof(
	fc.tuple(fc.stringMatching(/^[A-Za-z0-9_-]{1,10}$/), BAD_CHAR, fc.stringMatching(/^[A-Za-z0-9_-]{0,10}$/))
		.map(([before, bad, after]) => before + bad + after),
	fc.stringMatching(/^[A-Za-z0-9_-]{65,80}$/)
);
// Raw values that must leave the output unchanged (P-a). undefined means "delete the variable"
const noOpRaw = fc.oneof(
	fc.constant(undefined),
	fc.constant(""),
	fc.stringMatching(/^[ ,\t]{1,10}$/),
	fc.array(rejectedEntry, { minLength: 1, maxLength: 5 }).map((entries) => entries.join(","))
);
// Exact words for P-e: letters that occur in no Built-in word and not in "authorization" (G3)
const exactOnlyWord = fc.stringMatching(/^[bfgmqvx]{2,12}$/);
const affix = fc.stringMatching(/^[0-9_-]{1,4}$/);
// Values that cannot hold a label, a pair or a URL
const plainValue = fc.stringMatching(/^[bfgmqvx0-9 ._-]{1,20}$/);
// design.md writes this class with "\/" and "\["; both escapes are redundant inside a class (no-useless-escape)
// and removing them leaves the same character set
const bareValue = fc.stringMatching(/^[0-9!#$%'()+,./;<>?@[\]^_{|}~-]{1,20}$/);

// --- Generators of this file, built from the ones above -----------------------

// Prefix and suffix around a word in a P-b, P-c or P-d name: Label characters only
const nameAffix = fc.stringMatching(/^[a-z0-9_-]{0,8}$/);
// Lead and tail of a Bare pair inside a string value (design.md "File C")
const BARE_LEAD = fc.constantFrom("", "?", "&", " ", ".");
const BARE_TAIL = fc.constantFrom("", "&b=2", " next");
// A word drawn with validWord, and the same word in a random letter case
const wordAndVariant = validWord.chain((word) => fc.tuple(fc.constant(word), fc.mixedCase(fc.constant(word))));

// P-a input: any keys and values, including Labels, Bare pairs and JSON strings
const anyKey = fc.oneof(
	neighborKey,
	validWord,
	fc.constantFrom(...BUILT_IN_WORDS, "Authorization", "x-authorization"),
	fc.string({ unit: anyChar, maxLength: 12 })
);
const anyLeaf = fc.oneof(
	memberValue,
	fc.integer(),
	fc.boolean(),
	fc.constant(null),
	fc.tuple(BARE_LEAD, fc.constantFrom(...BUILT_IN_WORDS), bareValue, BARE_TAIL)
		.map(([lead, word, value, tail]) => lead + word + "=" + value + tail),
	memberValue.map((value) => "Bearer " + value)
);
const anyInput = fc.dictionary(
	anyKey,
	fc.oneof(
		anyLeaf,
		fc.array(anyLeaf, { maxLength: 3 }),
		fc.dictionary(anyKey, anyLeaf, { maxKeys: 3 }),
		fc.dictionary(anyKey, anyLeaf, { maxKeys: 3 }).map((inner) => JSON.stringify(inner))
	),
	{ maxKeys: 5 }
);

// P-b leaves: no "*", "=", ":", quote or backslash, so the input is Member-only and the count is exact
const memberOnlyString = fc.stringMatching(/^[A-Za-z0-9 ._~!#%-]{0,20}$/);
const memberOnlyNumber = fc.stringMatching(/^[1-8]{1,12}$/).map(Number);
// P-b Setting and a Member-only input whose keys include names that hold the words of that Setting
const settingAndMemberOnlyInput = fc.tuple(
	fc.array(validWord, { maxLength: 5 }),
	fc.array(validWord, { maxLength: 5 })
).chain(([substringWords, exactWords]) => {
	const words = substringWords.concat(exactWords);
	const keyArbitraries = [
		neighborKey,
		fc.constantFrom(...BUILT_IN_WORDS, "Authorization", "x-authorization")
	];
	if (words.length > 0) {
		keyArbitraries.push(
			fc.tuple(nameAffix, fc.constantFrom(...words), nameAffix).map(([prefix, word, suffix]) => prefix + word + suffix)
		);
	}
	const key = fc.oneof(...keyArbitraries);
	const leaf = fc.oneof(memberOnlyString, memberOnlyNumber, memberOnlyString.map((value) => "Bearer " + value));
	const value = fc.oneof(
		leaf,
		fc.array(leaf, { maxLength: 3 }),
		fc.dictionary(key, leaf, { maxKeys: 3 })
	);
	return fc.tuple(
		fc.constant(substringWords),
		fc.constant(exactWords),
		fc.dictionary(key, value, { minKeys: 1, maxKeys: 6 })
	);
});

// --- Helpers -------------------------------------------------------------------

/**
 * Set a Label variable, or delete it when the value is undefined. Never replaces process.env.
 * @param {string} name - Name of the variable
 * @param {string|undefined} value - Raw value, or undefined to delete the variable
 */
const setRaw = (name, value) => {
	if (value === undefined) {
		delete process.env[name];
	} else {
		process.env[name] = value;
	}
};

/**
 * Delete both Label variables.
 */
const deleteLabels = () => {
	for (const name of LABEL_VARIABLES) { delete process.env[name]; }
};

/**
 * Collect every leaf of a value with its path.
 * @param {*} value - Value to walk
 * @param {Array.<string|number>} [at=[]] - Path of value
 * @param {Map.<string, *>} [out=new Map()] - Leaves found so far, keyed by the JSON text of the path
 * @returns {Map.<string, *>} Every leaf, keyed by the JSON text of its path
 */
const leavesOf = (value, at = [], out = new Map()) => {
	if (Array.isArray(value)) {
		value.forEach((element, index) => leavesOf(element, [...at, index], out));
	} else if (value !== null && typeof value === "object") {
		for (const key of Object.keys(value)) { leavesOf(value[key], [...at, key], out); }
	} else {
		out.set(JSON.stringify(at), value);
	}
	return out;
};

/**
 * Number of characters of a leaf that a reader can see: for a string, the characters that are
 * not "*"; for a number, the digits that are not "9". Inputs hold no "*" and no "9" by construction.
 * @param {*} leaf - Leaf of a sanitize() output
 * @returns {number} Visible characters
 */
const visibleCount = (leaf) => {
	if (typeof leaf === "string") { return leaf.replace(/\*/g, "").length; }
	if (typeof leaf === "number") { return String(leaf).replace(/[^0-8]/g, "").length; }
	return 0;
};

/**
 * Inputs that place a value under a name: a member string, a member number, a Secret array
 * and a Bare pair inside the string member "u". "u" and every neighborKey are not Labels.
 * @param {string} name - Member name or Bare pair label
 * @param {{neighbor: string, neighborValue: string, stringValue: string, numberValue: number,
 *   arrayValue: Array.<string>, lead: string, bare: string, tail: string}} draw - Drawn values
 * @returns {{member: Object, number: Object, array: Object, bare: Object}} The four inputs
 */
const inputsUnder = (name, draw) => ({
	member: { [draw.neighbor]: draw.neighborValue, [name]: draw.stringValue },
	number: { [draw.neighbor]: draw.neighborValue, [name]: draw.numberValue },
	array: { [draw.neighbor]: draw.neighborValue, [name]: draw.arrayValue },
	bare: { [draw.neighbor]: draw.neighborValue, u: draw.lead + name + "=" + draw.bare + draw.tail }
});

/**
 * Assert that the outputs for a Custom-word name and for a key name are equal apart from the
 * name, and that the neighbor member is unchanged in both.
 * @param {string} customName - Name that holds the Custom word
 * @param {string} keyName - The same name with "key" in place of the Custom word
 * @param {Object} draw - Drawn values, as for inputsUnder()
 * @param {Object|undefined} options - Mode of the call
 */
const expectSameAsKey = (customName, keyName, draw, options) => {
	const custom = inputsUnder(customName, draw);
	const key = inputsUnder(keyName, draw);
	for (const kind of ["member", "number", "array"]) {
		const customResult = sanitize(custom[kind], options);
		const keyResult = sanitize(key[kind], options);
		expect(customResult[customName]).toEqual(keyResult[keyName]);
		expect(customResult[draw.neighbor]).toEqual(draw.neighborValue);
		expect(keyResult[draw.neighbor]).toEqual(draw.neighborValue);
	}
	const customBare = sanitize(custom.bare, options);
	const keyBare = sanitize(key.bare, options);
	expect(customBare.u.startsWith(draw.lead + customName)).toBe(true);
	expect(keyBare.u.startsWith(draw.lead + keyName)).toBe(true);
	// The text after the label: "=", the masked value and the tail
	expect(customBare.u.slice(draw.lead.length + customName.length))
		.toBe(keyBare.u.slice(draw.lead.length + keyName.length));
	expect(customBare[draw.neighbor]).toEqual(draw.neighborValue);
	expect(keyBare[draw.neighbor]).toEqual(draw.neighborValue);
};

// Values placed under a name in P-c and P-d. A member value may hold any character, because both
// outputs are computed under the same Setting
const valuesUnderName = fc.record({
	neighbor: neighborKey,
	neighborValue: plainValue,
	stringValue: memberValue,
	numberValue: fc.integer(),
	arrayValue: fc.array(memberValue, { minLength: 1, maxLength: 3 }),
	lead: BARE_LEAD,
	bare: bareValue,
	tail: BARE_TAIL
});

describe("sanitize() with custom labels: properties", () => {
	let savedRaw;
	beforeEach(() => {
		savedRaw = {};
		for (const name of LABEL_VARIABLES) {
			savedRaw[name] = process.env[name];
			delete process.env[name];
		}
		SanitizeLabels?.resetForTesting?.();
		// P-a draws Rejected entries, so a warning is expected and must write nothing
		jest.spyOn(DebugAndLog, "warn").mockImplementation(() => {});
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

	describe("generator premises (G1 to G4, Requirement 11.7)", () => {
		const utilsSource = fs.readFileSync(
			path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src/lib/tools/utils.js"),
			"utf8"
		);
		const wordsOf = (constName) => {
			const line = utilsSource.split("\n").find((l) => l.startsWith("const " + constName + " = "));
			if (line === undefined) { return null; }
			const group = /\(\?:((?:[a-z]+\|)+[a-z]+)\)/.exec(line);
			return (group === null) ? null : group[1].split("|");
		};

		it("G1: every validWord is 2 to 64 allowlist characters and holds two adjacent letters", () => {
			fc.assert(
				fc.property(validWord, (word) => {
					expect(word).toMatch(/^[A-Za-z0-9_-]{2,64}$/);
					expect(word).toMatch(/[A-Za-z]{2}/);
				}),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT);

		it("G1: parse() returns a validWord lowercased as its only word", () => {
			// >! Fails here, on an assertion, while SanitizeLabels.class.js does not exist
			expect(SanitizeLabels).not.toBeNull();
			fc.assert(
				fc.property(validWord, (word) => {
					expect(SanitizeLabels.parse(word)).toEqual({
						words: [word.toLowerCase()],
						rejectedCount: 0,
						rejectedPositions: []
					});
				}),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT);

		it("G2: every rejectedEntry is non-empty after trim(), holds no comma and fails the allowlist", () => {
			fc.assert(
				fc.property(rejectedEntry, (entry) => {
					const trimmed = entry.trim();
					expect(trimmed.length).toBeGreaterThan(0);
					expect(entry.includes(",")).toBe(false);
					expect(/^[A-Za-z0-9_-]{1,64}$/.test(trimmed)).toBe(false);
				}),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT);

		it("G3: no Built-in word and not authorization contains any of b f g m q v x, and each is letters only", () => {
			const substringWords = wordsOf("SANITIZE_LABEL");
			const exactWords = wordsOf("SANITIZE_EXACT_LABEL");
			expect(substringWords).not.toBeNull();
			expect(exactWords).not.toBeNull();
			for (const word of [...substringWords, ...exactWords, "authorization"]) {
				expect(word).toMatch(/^[a-z]{2,}$/);
				expect(word).not.toMatch(/[bfgmqvx]/);
			}
		});

		it("G4: no neighborKey draw holds two adjacent letters", () => {
			fc.assert(
				fc.property(neighborKey, (key) => !/[a-z]{2}/i.test(key)),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT);
	});

	describe("properties (P-a to P-e, Requirement 11.6)", () => {

		it("P-a: a Label variable that accepts no word leaves the output of the Current implementation", () => {
			fc.assert(
				fc.property(noOpRaw, noOpRaw, anyInput, (substringRaw, exactRaw, input) => {
					for (const options of MODES) {
						setRaw(SUBSTRING_VARIABLE, substringRaw);
						setRaw(EXACT_VARIABLE, exactRaw);
						const withRaw = sanitize(input, options);
						deleteLabels();
						const withoutRaw = sanitize(input, options);
						expect(withRaw).toEqual(withoutRaw);
						expect(withRaw).toEqual(sanitize0e61ccd(input, options));
					}
				}),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT);

		it("P-b: on Member-only input no leaf shows more characters with a Setting than without", () => {
			fc.assert(
				fc.property(settingAndMemberOnlyInput, ([substringWords, exactWords, input]) => {
					for (const options of MODES) {
						setRaw(SUBSTRING_VARIABLE, substringWords.join(","));
						setRaw(EXACT_VARIABLE, exactWords.join(","));
						const withSetting = leavesOf(sanitize(input, options));
						deleteLabels();
						const withoutSetting = leavesOf(sanitize(input, options));
						expect([...withSetting.keys()]).toEqual([...withoutSetting.keys()]);
						for (const [at, leaf] of withoutSetting) {
							expect(visibleCount(withSetting.get(at))).toBeLessThanOrEqual(visibleCount(leaf));
						}
					}
				}),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT);

		it("P-c: a Custom substring word in any letter case masks as key does, and a neighbor is unchanged", () => {
			fc.assert(
				fc.property(wordAndVariant, nameAffix, nameAffix, valuesUnderName, ([word, variant], prefix, suffix, draw) => {
					setRaw(SUBSTRING_VARIABLE, word);
					setRaw(EXACT_VARIABLE, undefined);
					for (const options of MODES) {
						expectSameAsKey(prefix + variant + suffix, prefix + "key" + suffix, draw, options);
					}
				}),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT);

		it("P-d: a Custom exact word in any letter case masks as key does, and a neighbor is unchanged", () => {
			fc.assert(
				fc.property(wordAndVariant, valuesUnderName, ([word, variant], draw) => {
					setRaw(SUBSTRING_VARIABLE, undefined);
					setRaw(EXACT_VARIABLE, word);
					for (const options of MODES) {
						expectSameAsKey(variant, "key", draw, options);
					}
				}),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT);

		it("P-e: a Custom exact word with a prefix, a suffix or both is not a whole label and is left unchanged", () => {
			fc.assert(
				fc.property(
					exactOnlyWord,
					fc.constantFrom("prefix", "suffix", "both"),
					affix,
					affix,
					plainValue,
					fc.integer(),
					BARE_LEAD,
					bareValue,
					BARE_TAIL,
					(word, shape, before, after, stringValue, numberValue, lead, bare, tail) => {
						const name = ((shape === "suffix") ? "" : before) + word + ((shape === "prefix") ? "" : after);
						setRaw(SUBSTRING_VARIABLE, undefined);
						setRaw(EXACT_VARIABLE, word);
						const inputs = [
							{ [name]: stringValue },
							{ [name]: numberValue },
							{ u: lead + name + "=" + bare + tail }
						];
						for (const options of MODES) {
							for (const input of inputs) {
								expect(sanitize(input, options)).toEqual(input);
							}
						}
					}
				),
				{ numRuns: 100 }
			);
		}, PROPERTY_TIMEOUT);
	});
});
