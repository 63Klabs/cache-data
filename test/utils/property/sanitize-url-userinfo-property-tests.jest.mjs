import { describe, it, expect } from "@jest/globals";
import fc from "fast-check";
import { sanitize } from "../../../src/lib/tools/index.js";
import { sanitize1e531ef } from "../../helpers/sanitize-1e531ef.mjs";

/**
 * Sanitize URL User Info Property Tests
 *
 * Purpose: Validate properties U1 to U3 of spec
 * 1-4-2-sanitize-does-not-mask-the-password-in-a-url-s for sanitize(), in Tail
 * mode and in Full mode:
 *  U1 equivalence: the user info of a Credentialed URL with no Label in its span is
 *     masked exactly as sanitize({ key: userInfo }, options).key, and every other
 *     character of the value is unchanged
 *  U2 boundary: text in which "://" cannot occur, and a URL whose authority holds
 *     no "@", are unchanged
 *  U3 precedence: a Credentialed URL whose span holds a Label pair, in the Scheme or
 *     in the user info, gives the output of the Frozen oracle (commit 1e531ef)
 *
 * Setup: none. Generators are safe by construction (no .filter() on any generator).
 * Every letter is drawn alone between digits or separators, as neighborKey does in
 * sanitize-property-tests.jest.mjs, so no two letters are adjacent. Every Substring
 * word and Exact word has at least two adjacent letters (premise test in
 * sanitize-property-tests.jest.mjs), so no Label can form in the U1 and U2 inputs.
 * No seed option is passed to fc.assert; the global FC_SEED hook
 * (test/setup/fast-check-seed.mjs) seeds every call. All values are made up.
 *
 * Teardown: none. sanitize() is pure.
 *
 * Related tests:
 * - test/utils/sanitize-url-userinfo-unit-tests.jest.mjs (specific examples)
 * - test/utils/property/sanitize-property-tests.jest.mjs (P1 to P7 and generator premises)
 * - test/helpers/sanitize-1e531ef.mjs (Frozen oracle for U3)
 */

const FULL = { shouldMaskAll: true };
const MODES = [["Tail mode", undefined], ["Full mode", FULL]];

// --- Generators for U1 and U2 -----------------------------------------------

const DIGIT = fc.constantFrom(..."0123456789");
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
const keyGen = units(1, 4, ["_"]);
// ":" is always followed by a digit, so "://" cannot occur
const noUrlUnit = fc.oneof(
	fc.tuple(DIGIT, fc.oneof(fc.constant(""), LETTER)).map(([digit, letter]) => digit + letter),
	DIGIT.map((digit) => ":" + digit)
);
const noSchemeText = fc.array(fc.oneof(noUrlUnit, fc.constantFrom("/", "@", "%", " ", ".")), { maxLength: 30 })
	.map((list) => list.join(""));
const authorityNoAt = units(0, 4, [".", "-", ":", "%"]);
const pathWithAt = fc.array(fc.oneof(noUrlUnit, fc.constantFrom("/", "@", "?", "#", "=", "&")), { maxLength: 12 })
	.map((list) => "/" + list.join(""));

// --- Generators for U3 ------------------------------------------------------

// A Substring word may have Label-character affixes; an Exact word has none, because an
// affix would make it a longer name that the exact rule does not match
const SUBSTRING_WORDS = ["key", "secret", "token", "password", "passwd", "pwd", "passphrase", "credential", "cookie", "session", "jwt"];
const EXACT_WORDS = ["pass", "pin", "otp"];
const anyCase = (word) => fc.array(fc.boolean(), { minLength: word.length, maxLength: word.length })
	.map((flags) => word.split("").map((c, i) => (flags[i] ? c.toUpperCase() : c)).join(""));
const substringWord = fc.constantFrom(...SUBSTRING_WORDS).chain(anyCase);
const exactWord = fc.constantFrom(...EXACT_WORDS).chain(anyCase);
// Scheme characters only. Longest: 1 + 2 * 3 + 1 prefix, 4 + 10 + 4 label, so at most 26 characters
const schemeLabel = fc.oneof(
	fc.tuple(fc.stringMatching(/^[a-z0-9-]{0,4}$/), substringWord, fc.stringMatching(/^[a-z0-9-]{0,4}$/)).map(([a, w, b]) => a + w + b),
	exactWord
);
// Empty, or a letter, units and a "+" or "." so the Label starts after a non-label character
const schemePrefix = fc.oneof(fc.constant(""), fc.tuple(LETTER, units(0, 2, ["-"]), fc.constantFrom("+", ".")).map(([l, u, s]) => l + u + s));
// A Scheme must start with a letter: a label that starts with a digit or "-" gets the prefix "x+"
const labelInScheme = fc.tuple(schemePrefix, schemeLabel)
	.map(([prefix, label]) => prefix + label)
	.map((scheme) => (/^[a-z]/i.test(scheme) ? scheme : "x+" + scheme));
const userInfoLabel = fc.oneof(
	fc.tuple(fc.stringMatching(/^[a-z0-9_-]{0,4}$/), substringWord, fc.stringMatching(/^[a-z0-9_-]{0,4}$/)).map(([a, w, b]) => a + w + b),
	exactWord
);
// Empty, or units then a non-label character, so the Label is not joined to a label character before it
const userInfoPrefix = fc.oneof(fc.constant(""), fc.tuple(units(0, 3, [":"]), fc.constantFrom(":", "&", ".", "%", "~", "!")).map(([u, s]) => u + s));
const userInfoWithLabel = fc.tuple(userInfoPrefix, userInfoLabel, fc.constantFrom(":", "="), units(0, 4, [":", "%", "@", ".", "&", "="]))
	.map(([prefix, label, separator, value]) => prefix + label + separator + value);

// --- Properties -------------------------------------------------------------

describe("sanitize() URL user info properties", () => {
	describe.each(MODES)("%s", (modeName, options) => {
		it("U1 equivalence: the user info is masked as the same text under key, and every other character is unchanged", () => {
			fc.assert(
				fc.property(keyGen, schemeGen, userInfoGen, hostGen, pathGen, fc.boolean(), (k, s, ui, h, p, framed) => {
					const before = framed ? "1 " : "";
					const after = framed ? " 2" : "";
					const value = before + s + "://" + ui + "@" + h + p + after;
					// The oracle is sanitize() itself on the user info text, so no value rule is copied here
					const maskedUserInfo = sanitize({ key: ui }, options).key;
					const expected = before + s + "://" + maskedUserInfo + "@" + h + p + after;
					expect(sanitize({ [k]: value }, options)[k]).toBe(expected);
				}),
				{ numRuns: 100 }
			);
		});

		it("U2 boundary: text with no \"://\", and a URL with no \"@\" in its authority, are unchanged", () => {
			fc.assert(
				fc.property(
					keyGen, noSchemeText, schemeGen, authorityNoAt, fc.oneof(fc.constant(""), pathWithAt),
					(k, text, s, authority, p) => {
						const plain = { [k]: text };
						expect(sanitize(plain, options)).toEqual({ [k]: text });
						const url = s + "://" + authority + p;
						expect(sanitize({ [k]: url }, options)).toEqual({ [k]: url });
					}
				),
				{ numRuns: 100 }
			);
		});

		it("U3 precedence: a URL whose span holds a Label pair gives the output of the Frozen oracle", () => {
			const urlWithLabel = fc.oneof(
				fc.tuple(labelInScheme, userInfoGen, hostGen, pathGen)
					.map(([s, ui, h, p]) => s + "://" + ui + "@" + h + p),
				fc.tuple(schemeGen, userInfoWithLabel, hostGen, pathGen)
					.map(([s, ui, h, p]) => s + "://" + ui + "@" + h + p)
			);
			fc.assert(
				fc.property(keyGen, urlWithLabel, fc.boolean(), (k, url, framed) => {
					const value = framed ? "1 " + url + " 2" : url;
					const obj = { [k]: value };
					expect(sanitize(obj, options)).toEqual(sanitize1e531ef(obj, options));
				}),
				{ numRuns: 100 }
			);
		});
	});
});
