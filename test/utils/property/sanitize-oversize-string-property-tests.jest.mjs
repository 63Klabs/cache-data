import { describe, it, expect } from "@jest/globals";
import fc from "fast-check";
import { sanitize } from "../../../src/lib/tools/index.js";
import { sanitize0e61ccd } from "../../helpers/sanitize-0e61ccd.mjs";

/**
 * Sanitize Oversize String Property Tests
 *
 * Purpose: Validate properties O1 to O3 of spec
 * 1-4-2-sanitize-parses-an-oversize-json-string-before for sanitize():
 *  O1 agreement at or under the Limit: for a generated String argument of at most
 *     200,000 characters, sanitize() returns the same value as the Frozen oracle
 *     (test/helpers/sanitize-0e61ccd.mjs), with no options, in Tail mode and in Full mode.
 *     Validates Requirements 1.6, 2.1, 2.3 and 7.6.
 *  O2 rejection over the Limit: for a generated String argument of more than 200,000
 *     characters, sanitize() returns the Length message in all three modes.
 *     Validates Requirements 1.1, 1.4, 1.7 and 7.7.
 *  O3 objects unchanged: for a generated object, array or String object, including ones
 *     whose JSON text is just under, at and just over the Limit, sanitize() returns the
 *     same value as the Frozen oracle in all three modes.
 *     Validates Requirements 2.2, 2.6 and 7.8.
 *
 * Shapes of a generated String argument (Requirement 7.6 and 7.7), each built by
 * construction to exactly the drawn length:
 *  - compact JSON:  {"key":"<filler>"}
 *  - pretty-printed JSON: {\n  "key": "<filler>"\n}, whose compact form is 5 characters shorter
 *  - whitespace-padded JSON: a small object with JSON whitespace before and after it
 *  - escaped JSON: {"key":"\uXXXX..."}, whose compact form is about one sixth of its length
 *  - growth array: [1e20,1e20,...] plus trailing spaces, which grows when it is written back
 *  - non-JSON text: a prefix that JSON.parse() rejects, then filler
 *
 * Why no generator needs a filter: every builder returns a string of exactly the drawn
 * length, and the O2 length arbitrary starts at LIMIT + 1 in every branch, so no draw is
 * rejected and no generator is filtered on the predicate a property asserts. Premise
 * tests G1 and G2 check the construction itself.
 *
 * Known constraint F1: SANITIZE_LABEL starts with [a-z0-9_-]{0,256} under the i flag, so
 * a 200,000-character run of letters, digits, "_" or "-" costs about 164 ms per call, against
 * about 2 ms for ".". The filler characters (".", " ", "~", "!", "#") are outside that class
 * and need no JSON escape. Do not change them to letters or digits.
 *
 * Setup: none. No seed option is passed to fc.assert; the global FC_SEED hook
 * (test/setup/fast-check-seed.mjs) seeds every call. Replay a counterexample with
 * FC_SEED=<seed>. All values are made up.
 *
 * Teardown: none. sanitize() is pure and no mock is installed.
 *
 * Related tests:
 * - test/utils/sanitize-oversize-string-unit-tests.jest.mjs (specific examples and the spy test)
 * - test/utils/property/sanitize-property-tests.jest.mjs
 * - test/helpers/sanitize-0e61ccd.mjs (Frozen oracle for O1 and O3)
 */

const LIMIT = 200000;
const LENGTH_MESSAGE = { message: "Input exceeds maximum allowed length" };
const MODES = [["no options", undefined], ["Tail mode", { shouldMaskAll: false }], ["Full mode", { shouldMaskAll: true }]];

// --- Generators -------------------------------------------------------------

// Filler characters are outside the Label class [a-z0-9_-] (F1) and need no JSON escape
const FILLERS = [".", " ", "~", "!", "#"];
const KEYS = ["note", "token", "password", "user"];
// The four JSON whitespace characters
const PADS = [" ", "\n", "\t", "\r"];
// Each prefix makes JSON.parse() fail at its first or second character
const NON_JSON_PREFIXES = ["plain ", "token=", "#"];
const SHAPES = ["compact", "pretty", "padded", "escaped", "growth", "nonJson"];
// Longest fixed part of any shape: padded with an 8-character key is 27 characters
const MIN_LENGTH = 64;

const escapeOf = (character) => "\\u" + character.charCodeAt(0).toString(16).padStart(4, "0");

const buildString = ({ shape, length, filler, key, pad, split, prefix }) => {
	switch (shape) {
		case "compact":
			return "{\"" + key + "\":\"" + filler.repeat(length - key.length - 7) + "\"}";
		case "pretty":
			return "{\n  \"" + key + "\": \"" + filler.repeat(length - key.length - 12) + "\"\n}";
		case "padded": {
			const core = "{\"" + key + "\":\"EXAMPLE-0123\"}";
			const total = length - core.length;
			const lead = Math.floor((total * split) / 100);
			return pad.repeat(lead) + core + pad.repeat(total - lead);
		}
		case "escaped": {
			const body = length - key.length - 7;
			return "{\"" + key + "\":\"" + escapeOf(filler).repeat(Math.floor(body / 6)) + filler.repeat(body % 6) + "\"}";
		}
		case "growth": {
			const text = "[" + Array(Math.floor((length - 1) / 5)).fill("1e20").join(",") + "]";
			return text + " ".repeat(length - text.length);
		}
		default:
			return prefix + filler.repeat(length - prefix.length);
	}
};

const stringArgument = (lengthArbitrary) => fc
	.record({
		shape: fc.constantFrom(...SHAPES),
		length: lengthArbitrary,
		filler: fc.constantFrom(...FILLERS),
		key: fc.constantFrom(...KEYS),
		pad: fc.constantFrom(...PADS),
		split: fc.integer({ min: 0, max: 100 }),
		prefix: fc.constantFrom(...NON_JSON_PREFIXES)
	})
	.map((fields) => ({ ...fields, text: buildString(fields) }));

const lengthAtMostLimit = fc.oneof(
	fc.constantFrom(LIMIT - 1, LIMIT),
	fc.integer({ min: LIMIT - 64, max: LIMIT }),
	fc.integer({ min: MIN_LENGTH, max: LIMIT })
);
// Minimum is LIMIT + 1 in every branch, so no draw is at or under the Limit (Requirement 7.9)
const oversizeLength = fc.oneof(
	fc.constant(LIMIT + 1),
	fc.integer({ min: LIMIT + 1, max: LIMIT + 64 }),
	fc.integer({ min: LIMIT + 1, max: 3 * LIMIT })
);

const smallValue = fc.oneof(fc.stringMatching(/^[a-zA-Z0-9 .~=-]{0,24}$/), fc.integer(), fc.boolean(), fc.constant(null));
const smallObject = fc.dictionary(fc.constantFrom(...KEYS, "apiKey", "Authorization"), smallValue, { maxKeys: 5 });
const jsonTextLength = fc.oneof(
	fc.constantFrom(LIMIT - 1, LIMIT, LIMIT + 1),
	fc.integer({ min: LIMIT - 64, max: LIMIT + 64 })
);
// JSON text of exactly `length` characters: {"key":"..."} adds key + 7, [".."] adds 4, a String object adds 2
const sizedValue = fc
	.record({ kind: fc.constantFrom("member", "array", "boxed"), key: fc.constantFrom(...KEYS), filler: fc.constantFrom(...FILLERS), length: jsonTextLength })
	.map(({ kind, key, filler, length }) => ({
		length,
		value: kind === "member" ? { [key]: filler.repeat(length - key.length - 7) }
			: kind === "array" ? [filler.repeat(length - 4)]
			: new String(filler.repeat(length - 2))
	}));
const objectArgument = fc.oneof(smallObject, fc.array(smallObject, { maxLength: 3 }), sizedValue.map(({ value }) => value));

// --- Tests ------------------------------------------------------------------

describe("sanitize() oversize string properties", () => {

	describe("Generator premises", () => {
		it("G1: every string builder returns exactly the drawn length, and sizedValue has the drawn JSON text length", () => {
			fc.assert(
				fc.property(stringArgument(lengthAtMostLimit), ({ text, length }) => {
					expect(text.length).toBe(length);
				}),
				{ numRuns: 100 }
			);
			fc.assert(
				fc.property(stringArgument(oversizeLength), ({ text, length }) => {
					expect(text.length).toBe(length);
					expect(text.length).toBeGreaterThan(LIMIT);
				}),
				{ numRuns: 100 }
			);
			fc.assert(
				fc.property(sizedValue, ({ value, length }) => {
					expect(JSON.stringify(value).length).toBe(length);
				}),
				{ numRuns: 100 }
			);
		});

		it("G2: pretty, padded and escaped strings over the Limit have a compact form that fits and are not rejected by the Frozen oracle", () => {
			const fixed = [
				buildString({ shape: "pretty", length: LIMIT + 1, filler: ".", key: "note" }),
				buildString({ shape: "pretty", length: LIMIT + 5, filler: ".", key: "note" }),
				buildString({ shape: "padded", length: LIMIT + 1, filler: ".", key: "note", pad: " ", split: 50 }),
				buildString({ shape: "escaped", length: LIMIT + 1, filler: ".", key: "note" })
			];
			for (const text of fixed) {
				expect(text.length).toBeGreaterThan(LIMIT);
				expect(JSON.stringify(JSON.parse(text)).length).toBeLessThanOrEqual(LIMIT);
				for (const [, options] of MODES) {
					expect(sanitize0e61ccd(text, options)).not.toEqual(LENGTH_MESSAGE);
				}
			}
		});
	});

	describe("O1: agreement with the Frozen oracle at or under the Limit", () => {
		it("returns the Frozen oracle value for a string of at most 200,000 characters, in each mode", () => {
			fc.assert(
				fc.property(stringArgument(lengthAtMostLimit), ({ text }) => {
					for (const [, options] of MODES) {
						expect(sanitize(text, options)).toEqual(sanitize0e61ccd(text, options));
					}
				}),
				{ numRuns: 100 }
			);
		}, 60000);
	});

	describe("O2: rejection over the Limit", () => {
		it("returns the Length message for a string of more than 200,000 characters, in each mode", () => {
			fc.assert(
				fc.property(stringArgument(oversizeLength), ({ text }) => {
					for (const [, options] of MODES) {
						expect(sanitize(text, options)).toEqual(LENGTH_MESSAGE);
					}
				}),
				{ numRuns: 100 }
			);
		}, 60000);
	});

	describe("O3: objects unchanged", () => {
		it("returns the Frozen oracle value for an object, array or String object, in each mode", () => {
			fc.assert(
				fc.property(objectArgument, (value) => {
					for (const [, options] of MODES) {
						expect(sanitize(value, options)).toEqual(sanitize0e61ccd(value, options));
					}
				}),
				{ numRuns: 100 }
			);
		}, 60000);
	});
});
