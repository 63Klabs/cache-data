import { describe, it, expect } from "@jest/globals";
import fc from "fast-check";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sanitize } from "../../../src/lib/tools/index.js";
import { sanitize6adcff3 } from "../../helpers/sanitize-6adcff3.mjs";

/**
 * Sanitize JSON String Property Tests
 *
 * Purpose: Validate properties J1 to J4 of spec
 * 1-4-2-sanitize-does-not-mask-a-secret-inside-a-json for sanitize(), in Tail
 * mode (no options) and in Full mode ({ shouldMaskAll: true }):
 *  J1 equivalence: for an object o with JSON string values at most 2 Levels deep,
 *     sanitize({ body: JSON.stringify(o) }, options).body equals
 *     JSON.stringify(sanitize(o, options))
 *  J2 no secret, no change: a JSON string value whose text holds no Label and no
 *     "://" is returned byte for byte, including pretty-printed text
 *  J3 Frozen oracle: an input in which no string value can start with { or [,
 *     after leading JSON whitespace, gives the output of the Frozen oracle (commit 6adcff3)
 *  J4 covering match: a JSON string value under a Label gives the output of the
 *     Frozen oracle
 *
 * Also holds the generator premise tests for J2 and J3. They check the construction
 * of the generators, not the property J2 or J3 asserts.
 *
 * Also holds the Skip test premise (Requirement 12.2). The Skip test is private, so the
 * premise is shown through sanitize(): a Candidate that fails the Skip test is parsed and
 * comes back compact, or uses a unit of the Candidate budget, which the last of 1,001
 * Candidates shows. It covers every Substring word and Exact word (read from the source
 * of src/lib/tools/utils.js), authorization and ://, each in lower, upper and alternating
 * case, a backslash, an unpaired surrogate and, as controls, a Decoded text with neither
 * and one with a surrogate pair.
 *
 * Setup: reads src/lib/tools/utils.js as text for the Skip test words. Generators are
 * safe by construction (no .filter() on any generator).
 * The oracle in J1 is sanitize() itself at Level 0, so no value rule is copied into
 * this file and none can drift. No seed option is passed to fc.assert; the global
 * FC_SEED hook (test/setup/fast-check-seed.mjs) seeds every call. All values are made up.
 *
 * Teardown: none. sanitize() is pure.
 *
 * Related tests:
 * - test/utils/sanitize-json-string-unit-tests.jest.mjs (specific examples)
 * - test/utils/property/sanitize-property-tests.jest.mjs (value rules, neighbor keys)
 * - test/utils/property/sanitize-credential-labels-property-tests.jest.mjs (label words)
 * - test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs (URL user info)
 * - test/helpers/sanitize-6adcff3.mjs (Frozen oracle for J3 and J4)
 */

const FULL = { shouldMaskAll: true };
const MODES = [["Tail mode", undefined], ["Full mode", FULL]];

// --- Generators copied from other files ------------------------------------

// DIGIT, anyChar, memberValue, bareChar, bareValue and neighborKey are copied from
// test/utils/property/sanitize-property-tests.jest.mjs, where they are not exported.
const DIGIT = fc.constantFrom(..."0123456789");

// Any character, with weight on the ones that matter for JSON escapes and terminators.
// Lone surrogates come from explicit units because unit "binary" produced none in 2,000 samples.
const anyChar = fc.oneof(
	{ weight: 4, arbitrary: fc.string({ unit: "binary", minLength: 1, maxLength: 1 }) },
	{ weight: 1, arbitrary: fc.constantFrom("\"", "\\", "\u0001", "\u001f", "\n", "\t", " ", "&", "=", "!", "@", "$", "\ud800", "\udc00", "\u2028") }
);

// A digit prefix means a draw is never empty and never equals null, true or false
const memberValue = fc.tuple(DIGIT, fc.string({ unit: anyChar, maxLength: 64 })).map(([d, s]) => d + s);

// No whitespace, &, " or \ so no draw can hit a bare pair terminator or start an escape
const bareChar = fc.constantFrom(..."!#$%'()*+,-./0123456789:;<=>?@ABCXYZ[]^_`abcxyz{|}~\u00e9\u4e2d");
const bareValue = fc.tuple(DIGIT, fc.string({ unit: bareChar, maxLength: 40 })).map(([d, s]) => d + s);

// Neighbor keys: a digit, then optionally one letter or "_", repeated. No two letters are adjacent,
// and every Substring word, Exact word and "authorization" has adjacent letters, so no neighbor key is a Label
// or an Authorization-family name. Safe by construction; do not replace with a .filter().
const neighborKey = fc.array(
	fc.tuple(DIGIT, fc.stringMatching(/^[a-zA-Z_]?$/)),
	{ minLength: 1, maxLength: 6 }
).map((pairs) => pairs.map(([digit, letter]) => digit + letter).join(""));

// NEW_SUBSTRING_WORDS, EXACT_WORDS, anyCase, substringWord, exactWord and authorizationWord are copied from
// test/utils/property/sanitize-credential-labels-property-tests.jest.mjs, where they are not exported.
const NEW_SUBSTRING_WORDS = ["password", "passwd", "pwd", "passphrase", "credential", "cookie", "session", "jwt"];
const EXACT_WORDS = ["pass", "pin", "otp"];
// Each letter upper- or lower-cased by a drawn boolean
const anyCase = (word) => fc.array(fc.boolean(), { minLength: word.length, maxLength: word.length })
	.map((flags) => word.split("").map((c, i) => (flags[i] ? c.toUpperCase() : c)).join(""));
const substringWord = fc.constantFrom(...NEW_SUBSTRING_WORDS).chain(anyCase);
const exactWord = fc.constantFrom(...EXACT_WORDS).chain(anyCase);
const authorizationWord = anyCase("authorization");

// LETTER, units, schemeGen, userInfoGen, hostGen and pathGen are copied from
// test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs, where they are not exported.
const LETTER = fc.constantFrom(..."abcxyzABCXYZ");
// Units of a digit, then an optional single letter, then an optional separator. No two letters are adjacent.
// Safe by construction; do not replace with a .filter()
const units = (minLength, maxLength, separators) => fc.array(
	fc.tuple(DIGIT, fc.oneof(fc.constant(""), LETTER), fc.constantFrom("", ...separators)),
	{ minLength, maxLength }
).map((list) => list.map(([digit, letter, separator]) => digit + letter + separator).join(""));
// A letter first, as RFC 3986 requires. At most 1 + 7 * 3 = 22 characters, inside the 32 bound
const schemeGen = fc.tuple(LETTER, units(0, 7, ["+", ".", "-"])).map(([letter, rest]) => letter + rest);
// Draws ":", "%" and "@". May be empty
const userInfoGen = units(0, 8, [":", "%", "@", ".", "-", "_", "~"]);
// No "@" in host or path
const hostGen = fc.tuple(units(1, 4, [".", "-"]), fc.oneof(fc.constant(""), fc.integer({ min: 1, max: 65535 }).map((port) => ":" + port)))
	.map(([host, port]) => host + port);
const pathGen = fc.oneof(
	fc.constant(""),
	units(0, 5, ["/", ".", "-"]).map((path) => "/" + path),
	fc.tuple(units(0, 3, ["/"]), units(1, 3, ["="])).map(([path, query]) => "/" + path + "?" + query)
);

// --- New generators for J1 and J4 -------------------------------------------

// Member names that a rule never masks: a Label, an Authorization-family name or a neighbor key.
// None holds "=", ":" or "://", so no member name is changed by masking
const labelName = fc.oneof(
	fc.tuple(fc.stringMatching(/^[a-z0-9_-]{0,6}$/), substringWord, fc.stringMatching(/^[a-z0-9_-]{0,6}$/)).map(([a, w, b]) => a + w + b),
	exactWord,
	fc.tuple(fc.constantFrom("", "x-", "proxy-"), authorizationWord).map(([p, w]) => p + w)
);
const memberName = fc.oneof(labelName, neighborKey);
// Values to mask or to leave alone, drawn from the existing safe generators
const leafValue = fc.oneof(
	memberValue,
	fc.integer(),
	fc.constant(null),
	bareValue.map((b) => "x ?a=1&token=" + b + "&n=2"),
	fc.tuple(schemeGen, userInfoGen, hostGen, pathGen).map(([s, ui, h, p]) => s + "://" + ui + "@" + h + p),
	fc.array(fc.oneof(memberValue, fc.integer()), { maxLength: 3 }),
	memberValue.map((v) => "Bearer " + v)
);
// An object whose JSON string values are at most `levels` Levels deep. At most 4 members per object,
// so at most 4 + 16 + 64 string values for levels = 2: always fewer than 1,000 Candidates
const objectAt = (levels) => fc.dictionary(
	memberName,
	(levels === 0) ? leafValue : fc.oneof(
		{ weight: 3, arbitrary: leafValue },
		{ weight: 1, arbitrary: objectAt(levels - 1) },
		{ weight: 1, arbitrary: fc.tuple(objectAt(levels - 1), fc.constantFrom(0, 2)).map(([o, indent]) => JSON.stringify(o, null, indent)) }
	),
	{ maxKeys: 4 }
);

// --- New generators for J2 --------------------------------------------------

// Digit, optional single letter, optional escape-producing character. The next unit starts with a digit,
// so no two letters are adjacent in the JSON text at any Level: an escape letter (n, t, r) follows a backslash
// and is followed by a digit or a quote. Draws no "/", no literal (true, false and null have adjacent letters),
// and no { or [ inside a string. Safe by construction; do not replace with a .filter()
const plainUnit = fc.tuple(DIGIT, fc.constantFrom("", "a", "B", "x", "Z"), fc.constantFrom("", "\"", "\n", "\t", "\\", " ", "-", "_"))
	.map(([digit, letter, mark]) => digit + letter + mark);
const plainText = fc.array(plainUnit, { minLength: 1, maxLength: 5 }).map((list) => list.join(""));
const plainValue = (levels) => (levels === 0)
	? fc.oneof(plainText, fc.integer())
	: fc.oneof(
		{ weight: 3, arbitrary: fc.oneof(plainText, fc.integer()) },
		{ weight: 1, arbitrary: plainJsonText(levels - 1) }
	);
const plainContainer = (levels) => fc.oneof(
	fc.dictionary(plainText, plainValue(levels), { maxKeys: 4 }),
	fc.array(plainValue(levels), { maxLength: 4 })
);
// JSON text, compact or pretty-printed, with optional leading JSON whitespace
const plainJsonText = (levels) => fc.tuple(plainContainer(levels), fc.constantFrom(0, 2, "\t"), fc.constantFrom("", " ", "\n", " \r\n\t"))
	.map(([value, indent, lead]) => lead + JSON.stringify(value, null, indent));

// --- New generators for J3 --------------------------------------------------

// Every string value starts with a digit, "x", a scheme letter or "Bearer", so none can start with JSON
// whitespace, { or [. Member names may start with "{": names are never Candidates. Safe by construction
const noCandidateValue = fc.oneof(memberValue, bareValue.map((b) => "x ?a=1&token=" + b), fc.tuple(schemeGen, userInfoGen, hostGen, pathGen).map(([s, ui, h, p]) => s + "://" + ui + "@" + h + p), memberValue.map((v) => "Bearer " + v), fc.integer(), fc.constant(null));
const anyName = fc.oneof(labelName, neighborKey, memberValue, neighborKey.map((k) => "{" + k));
const noCandidateObject = fc.letrec((tie) => ({
	node: fc.dictionary(anyName, fc.oneof({ weight: 3, arbitrary: noCandidateValue }, { weight: 1, arbitrary: tie("node") }, { weight: 1, arbitrary: fc.array(noCandidateValue, { maxLength: 3 }) }), { maxKeys: 4, depthSize: "small" })
})).node;

// --- Helpers for the generator premises ------------------------------------

// A string value that starts, after leading JSON whitespace, with { or [
const CANDIDATE_START = /^[ \t\n\r]*[{[]/;

/**
 * Collect the Level 0 text of { b1: text } and the Canonical text of every nested JSON
 * string reached by parsing, Level by Level.
 * @param {string} text A JSON text drawn from plainJsonText
 * @returns {Array.<string>} The Level 0 text, then every Canonical text
 */
const levelTexts = (text) => {
	const texts = [JSON.stringify({ b1: text })];
	const visit = (value) => {
		if (typeof value === "string") {
			if (CANDIDATE_START.test(value)) {
				const parsed = JSON.parse(value);
				texts.push(JSON.stringify(parsed));
				visit(parsed);
			}
		} else if (Array.isArray(value)) {
			value.forEach(visit);
		} else if (value !== null && typeof value === "object") {
			Object.values(value).forEach(visit);
		}
	};
	visit(text);
	return texts;
};

/**
 * Collect every string value (not member name) of a drawn object, at any depth.
 * @param {*} value A value drawn from noCandidateObject
 * @param {Array.<string>} [found=[]] Accumulator
 * @returns {Array.<string>} Every string value
 */
const stringValues = (value, found = []) => {
	if (typeof value === "string") {
		found.push(value);
	} else if (Array.isArray(value)) {
		value.forEach((v) => stringValues(v, found));
	} else if (value !== null && typeof value === "object") {
		Object.values(value).forEach((v) => stringValues(v, found));
	}
	return found;
};

// --- Properties -------------------------------------------------------------

describe("sanitize() JSON string properties", () => {
	describe.each(MODES)("%s", (modeName, options) => {
		it("J1 equivalence: a body is masked as JSON.stringify(sanitize(o)) of the same object", () => {
			fc.assert(
				fc.property(objectAt(2), (o) => {
					const result = sanitize({ body: JSON.stringify(o) }, options);
					expect(typeof result.body).toBe("string");
					expect(result.body).toBe(JSON.stringify(sanitize(o, options)));
				}),
				{ numRuns: 100 }
			);
		});

		it("J2 no secret, no change: a JSON string value with no Label and no :// is unchanged", () => {
			fc.assert(
				fc.property(plainJsonText(2), (text) => {
					expect(sanitize({ b1: text }, options).b1).toBe(text);
				}),
				{ numRuns: 100 }
			);
		});

		it("J3 Frozen oracle: an input with no Candidate gives the output of the Frozen oracle", () => {
			fc.assert(
				fc.property(noCandidateObject, (o) => {
					expect(sanitize(o, options)).toEqual(sanitize6adcff3(o, options));
				}),
				{ numRuns: 100 }
			);
		});

		it("J4 covering match: a JSON string value under a Label gives the output of the Frozen oracle", () => {
			fc.assert(
				fc.property(labelName, objectAt(1), (l, o) => {
					const input = { [l]: JSON.stringify(o) };
					expect(sanitize(input, options)).toEqual(sanitize6adcff3(input, options));
				}),
				{ numRuns: 100 }
			);
		});
	});
});

describe("generator premises", () => {
	it("J2: no Level text of a plainJsonText draw has two adjacent letters or a /", () => {
		fc.assert(
			fc.property(plainJsonText(2), (text) => {
				for (const levelText of levelTexts(text)) {
					expect(levelText).not.toMatch(/[a-z]{2}/i);
					expect(levelText).not.toContain("/");
				}
			}),
			{ numRuns: 1000 }
		);
	});

	it("J3: no string value of a noCandidateObject draw starts with { or [ after JSON whitespace", () => {
		fc.assert(
			fc.property(noCandidateObject, (o) => {
				for (const value of stringValues(o)) {
					expect(value).not.toMatch(CANDIDATE_START);
				}
			}),
			{ numRuns: 1000 }
		);
	});
});

// --- Skip test premise (Requirement 12.2) ----------------------------------

describe("Skip test premise", () => {
	// wordsOf() is written as in test/utils/property/sanitize-property-tests.jest.mjs: it reads the
	// (?:word|word|...) group of a label constant from the source of utils.js, so the words cannot drift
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
	const substringWords = wordsOf("SANITIZE_LABEL") || [];
	const exactWords = wordsOf("SANITIZE_EXACT_LABEL") || [];
	const VALUE = "EXAMPLE-value-0123456789";
	// Every word in lower, upper and alternating case, with the value its rule masks
	const alternatingCase = (word) => word.split("").map((c, i) => ((i % 2 === 1) ? c.toUpperCase() : c)).join("");
	const WORD_CASES = [
		...[...substringWords, ...exactWords].map((word) => [word, VALUE]),
		["authorization", "Bearer " + VALUE]
	].flatMap(([word, value]) => [
		[word, value],
		[word.toUpperCase(), value],
		[alternatingCase(word), value]
	]);

	// The Candidate after 1,000 others. It holds a token, so it is masked only when a unit is left
	const TOKEN_CANDIDATE = "{\"token\":\"" + VALUE + "\"}";
	const BUDGET_COPIES = 1000;
	const MAX_JSON_TEXT_LENGTH = 200000;
	// 1,000 copies of one Candidate, then TOKEN_CANDIDATE. The JSON text stays under the
	// 200,000-character limit, so sanitize() masks the input rather than returning a message object
	const budgetInput = (copy) => {
		const input = { items: [...Array.from({ length: BUDGET_COPIES }, () => copy), TOKEN_CANDIDATE] };
		expect(JSON.stringify(input).length).toBeLessThan(MAX_JSON_TEXT_LENGTH);
		return input;
	};
	// The Level 0 output of the token member, so no value rule is copied into this file
	const maskedToken = (options) => JSON.stringify(sanitize({ token: VALUE }, options));

	it("reads the Substring words and Exact words from the source of utils.js", () => {
		expect(wordsOf("SANITIZE_LABEL")).not.toBeNull();
		expect(wordsOf("SANITIZE_EXACT_LABEL")).not.toBeNull();
		expect(WORD_CASES).toHaveLength(45);
	});

	// A pretty-printed body with no backslash. If the Skip test passed it, the body would keep
	// its spaces. Because it fails, the body is parsed and comes back compact
	it.each(WORD_CASES)("rejects %s: the pretty-printed body is parsed", (word, value) => {
		const body = "{ \"" + word + "\": \"" + value + "\" }";
		expect(body).not.toContain("\\");
		for (const [, options] of MODES) {
			const result = sanitize({ body }, options).body;
			expect(typeof result).toBe("string");
			expect(result).not.toMatch(/^\{ /);
		}
	});

	// Today's handling masks the user info in place, but only a parse removes the spaces
	it.each(["postgres://", "POSTGRES://"])("rejects %s: the pretty-printed body is parsed", (scheme) => {
		const body = "{ \"u\": \"" + scheme + "u:EXAMPLEpw@h/x\" }";
		expect(body).not.toContain("\\");
		for (const [, options] of MODES) {
			const result = sanitize({ body }, options).body;
			expect(typeof result).toBe("string");
			expect(result).not.toMatch(/^\{ /);
		}
	});

	// A plainText with one escape-producing character appended, so its JSON text holds at least one
	// backslash by construction. plainText has no two adjacent letters, so it holds no listed word.
	// Safe by construction; do not replace with a .filter()
	const backslashText = fc.tuple(plainText, fc.constantFrom("\"", "\n", "\t", "\\"))
		.map(([text, mark]) => text + mark);

	it("rejects a backslash: each of 1,000 Candidates with one uses a unit", () => {
		fc.assert(
			fc.property(backslashText, (s) => {
				const copy = JSON.stringify([s]);
				expect(copy).toContain("\\");
				const input = budgetInput(copy);
				for (const [, options] of MODES) {
					expect(sanitize(input, options).items[BUDGET_COPIES])
						.toEqual(sanitize6adcff3(input, options).items[BUDGET_COPIES]);
				}
			}),
			{ numRuns: 100 }
		);
	});

	it("control: 1,000 Candidates with no backslash and no word use no unit", () => {
		const input = budgetInput("[\"1a2\"]");
		for (const [, options] of MODES) {
			expect(sanitize(input, options).items[BUDGET_COPIES]).toBe(maskedToken(options));
		}
	});

	// Each surrogate Candidate is built by concatenation with a raw surrogate. JSON.stringify() would
	// write a \udXXX escape, which fails the Skip test by its backslash alone (Open issue 4, option B)
	it("rejects a raw lone low surrogate: the body equals the Level 0 output", () => {
		const body = "{\"" + "\udc0c" + "ookie\":\"abcdefgh\"}";
		expect(body).not.toContain("\\");
		const expected = {
			"Tail mode": String.raw`{"\udc0cookie":"********gh"}`,
			"Full mode": String.raw`{"\udc0cookie":"**********"}`
		};
		for (const [modeName, options] of MODES) {
			const result = sanitize({ body }, options).body;
			expect(result).toBe(JSON.stringify(sanitize({ ["\udc0cookie"]: "abcdefgh" }, options)));
			expect(result).toBe(expected[modeName]);
		}
	});

	it("rejects a raw lone high surrogate: each of 1,000 Candidates with one uses a unit", () => {
		const copy = "[\"a" + "\ud800" + "\"]";
		expect(copy).not.toContain("\\");
		const input = budgetInput(copy);
		for (const [, options] of MODES) {
			expect(sanitize(input, options).items[BUDGET_COPIES])
				.toEqual(sanitize6adcff3(input, options).items[BUDGET_COPIES]);
		}
	});

	it("control: 1,000 Candidates with a surrogate pair and no word use no unit", () => {
		const copy = JSON.stringify(["\u{1F600}1a2"]);
		expect(copy).not.toContain("\\");
		const input = budgetInput(copy);
		for (const [, options] of MODES) {
			expect(sanitize(input, options).items[BUDGET_COPIES]).toBe(maskedToken(options));
		}
	});
});
