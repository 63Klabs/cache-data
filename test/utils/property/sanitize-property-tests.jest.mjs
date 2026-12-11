import { describe, it, expect } from "@jest/globals";
import fc from "fast-check";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sanitize, obfuscate } from "../../../src/lib/tools/index.js";
import { sanitizeV141 } from "../../helpers/sanitize-v1-4-1.mjs";

/**
 * Sanitize Property Tests
 *
 * Purpose: Validate properties P1 to P7 of spec
 * 1-4-2-sanitize-masks-only-part-of-a-secret-value for sanitize():
 *  P1 Tail mode output equals obfuscate() of the value text (oracle written here)
 *  P2 Full mode output is exactly the fixed mask
 *  P3 values inside the old allowlist keep the output of the v1.4.1 implementation
 *  P4 a bare pair stops at & and leaves the text from & on unchanged
 *  P5 neighbors of a secret are unchanged
 *  P6 sanitize() never returns the error object for a round-trippable object
 *  P7 no more characters of a value are printed than the v1.4.1 implementation printed
 *
 * Also holds the generator premise tests of spec
 * 1-4-2-sanitize-does-not-mask-common-credential-labels: neighborKey has no two
 * adjacent letters, so it cannot hold a label word or end in "authorization",
 * and every word on the label lists has at least 2 letters and no digit.
 *
 * Also holds the generator premise test of spec
 * 1-4-2-sanitize-does-not-mask-the-password-in-a-url-s: no neighborValue string
 * contains ":", so P5 cannot draw a URL and the URL user-info rule never changes a neighbor.
 *
 * Setup: none. Generators are safe by construction (no .filter() on the predicate
 * a property asserts). No seed option is passed to fc.assert; the global FC_SEED
 * hook (test/setup/fast-check-seed.mjs) seeds every call. All values are made up.
 *
 * Teardown: none. sanitize() is pure.
 *
 * Related tests:
 * - test/utils/sanitize-value-rules-unit-tests.jest.mjs (specific examples)
 * - test/helpers/sanitize-v1-4-1.mjs (oracle for P3 and P7)
 */

const MASK = "**********";
const ERROR_OBJECT = { message: "Error sanitizing object" };
const FULL = { shouldMaskAll: true };

// --- Generators -------------------------------------------------------------

const DIGIT = fc.constantFrom(..."0123456789");

// Label with no digits and never "Authorization": letters/_/- around key, secret or token
const label = fc.tuple(
	fc.stringMatching(/^[a-z_-]{0,6}$/),
	fc.constantFrom("key", "secret", "token", "Key", "SECRET", "Token"),
	fc.stringMatching(/^[a-z_-]{0,6}$/)
).map(([before, word, after]) => before + word + after);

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

// Values the v1.4.1 pattern handled in full (1 to 1024 characters of the old allowlist)
const oldAllowValue = fc.tuple(DIGIT, fc.stringMatching(/^[a-zA-Z0-9+_:./-]{0,200}$/)).map(([d, s]) => d + s);

// Array elements the v1.4.1 array pattern handled: no "e", ":" or ","
const oldArrayElement = fc.tuple(DIGIT, fc.stringMatching(/^[a-df-zA-DF-Z0-9+_./-]{0,40}$/)).map(([d, s]) => d + s);

// Neighbor keys: a digit, then optionally one letter or "_", repeated. No two letters are adjacent,
// and every Substring word, Exact word and "authorization" has adjacent letters, so no neighbor key is a Label
// or an Authorization-family name. Safe by construction; do not replace with a .filter().
const neighborKey = fc.array(
	fc.tuple(DIGIT, fc.stringMatching(/^[a-zA-Z_]?$/)),
	{ minLength: 1, maxLength: 6 }
).map((pairs) => pairs.map(([digit, letter]) => digit + letter).join(""));

// The map removes = and : by construction. It is not a filter on the predicate any property asserts.
const neighborValue = fc.oneof(
	fc.string({ unit: anyChar, maxLength: 20 }).map((s) => s.replace(/[=:]/g, "")),
	fc.integer(),
	fc.boolean(),
	fc.constant(null)
);

const scheme = fc.stringMatching(/^[A-Za-z]{1,10}$/);

// --- P1 oracle, independent of the implementation ---------------------------

/**
 * Expected Tail mode output for a member value, built from obfuscate() only.
 * @param {string} value Original value
 * @returns {string} Expected sanitized value
 */
const expectedTail = (value) => {
	const text = JSON.stringify(value).slice(1, -1);
	const length = text.length;
	// obfuscate() pads with "*", so the trailing "x" run of obfuscate("xxx...") is the number kept
	const keep = obfuscate("x".repeat(length)).split("").filter((c) => c === "x").length;
	const chars = obfuscate(text).split("");
	const tailStart = length - keep;
	let i = 0;
	while (i < length) {
		let unitLength = 1;
		if (text[i] === "\\") { unitLength = (text[i + 1] === "u") ? 6 : 2; }
		// An escape that starts before the tail and ends inside it is replaced with "*" where it overlaps the tail
		if (i < tailStart && i + unitLength > tailStart) {
			for (let p = tailStart; p < i + unitLength; p++) {
				chars[chars.length - keep + (p - tailStart)] = "*";
			}
		}
		i += unitLength;
	}
	return JSON.parse("\"" + chars.join("") + "\"");
};

const countNotStar = (value) => value.replace(/\*/g, "").length;

describe("sanitize() properties", () => {

	it("P1: Tail mode output equals obfuscate() of the value text, with a partial escape starred", () => {
		fc.assert(
			fc.property(label, memberValue, (l, v) => {
				const result = sanitize({ [l]: v });
				expect(result).toEqual({ [l]: expectedTail(v) });
			}),
			{ numRuns: 100 }
		);
	});

	it("P2: Full mode output is exactly the fixed mask for members, bare pairs and Authorization", () => {
		fc.assert(
			fc.property(label, memberValue, bareValue, scheme, (l, v, b, s) => {
				expect(sanitize({ [l]: v }, FULL)).toEqual({ [l]: MASK });
				expect(sanitize({ u: "x ?a=1&" + l + "=" + b + "&n=2" }, FULL))
					.toEqual({ u: "x ?a=1&" + l + "=" + MASK + "&n=2" });
				expect(sanitize({ Authorization: s + " " + v }, FULL))
					.toEqual({ Authorization: s + " " + MASK });
			}),
			{ numRuns: 100 }
		);
	});

	it("P3: values inside the old allowlist keep the v1.4.1 Tail output", () => {
		fc.assert(
			fc.property(
				label, oldAllowValue, oldAllowValue, fc.array(oldArrayElement, { minLength: 1, maxLength: 4 }),
				(l, v, b, elements) => {
					const member = { [l]: v };
					expect(sanitize(member)).toEqual(sanitizeV141(member));

					const bare = { u: "x ?a=1&" + l + "=" + b + "&n=2" };
					expect(sanitize(bare)).toEqual(sanitizeV141(bare));

					const array = { [l]: elements };
					expect(sanitize(array)).toEqual(sanitizeV141(array));
				}
			),
			{ numRuns: 100 }
		);
	});

	it("P4: a bare pair stops at & and the text from & on is unchanged", () => {
		fc.assert(
			fc.property(label, bareValue, (l, b) => {
				const prefix = "x ?a=1&" + l + "=";
				const suffix = "&n=2";

				const tail = sanitize({ u: prefix + b + suffix }).u;
				expect(tail.startsWith(prefix)).toBe(true);
				expect(tail.endsWith(suffix)).toBe(true);
				const masked = tail.slice(prefix.length, tail.length - suffix.length);
				// bare values hold no escapes, so the value text is the value itself
				expect(masked).toBe(obfuscate(b));
				const keep = obfuscate("x".repeat(b.length)).split("").filter((c) => c === "x").length;
				expect(masked.slice(0, masked.length - keep)).toMatch(/^\*+$/);

				const full = sanitize({ u: prefix + b + suffix }, FULL).u;
				expect(full).toBe(prefix + MASK + suffix);
			}),
			{ numRuns: 100 }
		);
	});

	it("P5: neighbors of a secret are unchanged in both modes", () => {
		fc.assert(
			fc.property(
				fc.dictionary(neighborKey, neighborValue, { minKeys: 0, maxKeys: 5 }),
				label,
				memberValue,
				(neighbors, l, v) => {
					const expected = JSON.parse(JSON.stringify(neighbors));
					for (const options of [undefined, FULL]) {
						const result = sanitize({ ...neighbors, [l]: v }, options);
						for (const key of Object.keys(expected)) {
							expect(result[key]).toEqual(expected[key]);
						}
						expect(Object.keys(result)).toHaveLength(Object.keys(expected).length + 1);
					}
				}
			),
			{ numRuns: 100 }
		);
	});

	it("P6: sanitize() does not return the error object for any generated member value", () => {
		fc.assert(
			fc.property(
				fc.dictionary(label, memberValue, { minKeys: 1, maxKeys: 4 }),
				(dictionary) => {
					const input = { outer: dictionary, Authorization: "Bearer " + Object.values(dictionary)[0] };
					for (const options of [undefined, FULL]) {
						const result = sanitize(input, options);
						expect(result).not.toEqual(ERROR_OBJECT);
						expect(result.outer).toBeDefined();
					}
				}
			),
			{ numRuns: 100 }
		);
	});

	it("P7: no more characters of a value are printed than the v1.4.1 implementation printed", () => {
		fc.assert(
			fc.property(label, memberValue, (l, v) => {
				const obj = { [l]: v };
				const oldResult = sanitizeV141(obj);
				// Where the v1.4.1 implementation returned the error object or corrupted the key, it printed no value
				if (typeof oldResult[l] === "string") {
					expect(countNotStar(sanitize(obj)[l])).toBeLessThanOrEqual(countNotStar(oldResult[l]));
				}
			}),
			{ numRuns: 100 }
		);
	});
});
describe("generator premises", () => {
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
	it("every Substring word and Exact word has at least 2 letters and no digit", () => {
		const substringWords = wordsOf("SANITIZE_LABEL");
		const exactWords = wordsOf("SANITIZE_EXACT_LABEL");
		expect(substringWords).not.toBeNull();
		expect(exactWords).not.toBeNull();
		for (const word of [...substringWords, ...exactWords]) {
			expect(word).toMatch(/^[a-z]{2,}$/);
		}
	});
	it("no neighborKey has two adjacent letters, and authorization does", () => {
		fc.assert(
			fc.property(neighborKey, (k) => !/[a-z]{2}/i.test(k)),
			{ numRuns: 1000 }
		);
		expect(/[a-z]{2}/i.test("authorization")).toBe(true);
	});
	it("no neighborValue string contains \":\", so P5 cannot draw a URL", () => {
		fc.assert(
			fc.property(neighborValue, (value) => typeof value !== "string" || !value.includes(":")),
			{ numRuns: 1000 }
		);
	});
});
