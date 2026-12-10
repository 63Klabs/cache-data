import { describe, it, expect } from "@jest/globals";
import fc from "fast-check";
import { sanitize } from "../../../src/lib/tools/index.js";
/**
 * Sanitize Credential Labels Property Tests
 *
 * Purpose: Validate properties Q1 to Q5 of spec
 * 1-4-2-sanitize-does-not-mask-common-credential-labels for sanitize():
 *  Q1 a label with a new substring word is masked exactly like the same label with "key"
 *  Q2 an exact word (any letter case) is masked exactly like "key"
 *  Q3 an exact word next to a label character is left unchanged
 *  Q4 any name ending in "authorization" is masked exactly like "Authorization"
 *  Q5 a label at the end of a member name that holds a label=value pair still masks the member value
 * Each property runs in Tail mode and Full mode.
 *
 * Setup: none. Generators are safe by construction (no .filter() on the predicate a
 * property asserts). The oracle in Q1, Q2, Q4 and Q5 is sanitize() itself under "key" or
 * "Authorization", so no value rule is copied into this file and none can drift.
 * No seed option is passed to fc.assert; the global FC_SEED hook
 * (test/setup/fast-check-seed.mjs) seeds every call. All values are made up.
 *
 * Teardown: none. sanitize() is pure.
 *
 * Related tests:
 * - test/utils/sanitize-credential-labels-unit-tests.jest.mjs (specific examples)
 * - test/utils/property/sanitize-property-tests.jest.mjs (value rules, neighbor keys)
 */
const MODES = [undefined, { shouldMaskAll: true }];
// --- Generators -------------------------------------------------------------
// DIGIT, anyChar, memberValue, bareChar, bareValue and scheme are copied from
// test/utils/property/sanitize-property-tests.jest.mjs, where they are not exported.
const DIGIT = fc.constantFrom(..."0123456789");
const anyChar = fc.oneof(
	{ weight: 4, arbitrary: fc.string({ unit: "binary", minLength: 1, maxLength: 1 }) },
	{ weight: 1, arbitrary: fc.constantFrom("\"", "\\", "\u0001", "\u001f", "\n", "\t", " ", "&", "=", "!", "@", "$", "\ud800", "\udc00", "\u2028") }
);
// A digit prefix means a draw is never empty and never equals null, true or false
const memberValue = fc.tuple(DIGIT, fc.string({ unit: anyChar, maxLength: 64 })).map(([d, s]) => d + s);
// No whitespace, &, " or \ so no draw can hit a bare pair terminator or start an escape
const bareChar = fc.constantFrom(..."!#$%'()*+,-./0123456789:;<=>?@ABCXYZ[]^_`abcxyz{|}~\u00e9\u4e2d");
const bareValue = fc.tuple(DIGIT, fc.string({ unit: bareChar, maxLength: 40 })).map(([d, s]) => d + s);
const scheme = fc.stringMatching(/^[A-Za-z]{1,10}$/);
const NEW_SUBSTRING_WORDS = ["password", "passwd", "pwd", "passphrase", "credential", "cookie", "session", "jwt"];
const EXACT_WORDS = ["pass", "pin", "otp"];
// Each letter upper- or lower-cased by a drawn boolean
const anyCase = (word) => fc.array(fc.boolean(), { minLength: word.length, maxLength: word.length })
	.map((flags) => word.split("").map((c, i) => (flags[i] ? c.toUpperCase() : c)).join(""));
const substringWord = fc.constantFrom(...NEW_SUBSTRING_WORDS).chain(anyCase);
const exactWord = fc.constantFrom(...EXACT_WORDS).chain(anyCase);
const authorizationWord = anyCase("authorization");
// Label characters around a word. At most 6 each side: cannot form "authorization", stays inside the 256 bound
const affix = fc.stringMatching(/^[a-z0-9_-]{0,6}$/);
// Boundary affix: no letter, so no substring word can form
const boundaryAffix = fc.stringMatching(/^[0-9_-]{1,4}$/);
// Authorization prefix: no substring word, by construction
const authPrefix = fc.tuple(fc.constantFrom("", "x-", "proxy-", "X-Forwarded-"), fc.stringMatching(/^[0-9_-]{0,4}$/))
	.map(([word, tail]) => word + tail);
const digitsValue = fc.stringMatching(/^[0-9]{1,12}$/);
const arrayElement = fc.oneof(memberValue, fc.integer());
const elementList = fc.array(arrayElement, { minLength: 1, maxLength: 4 });
// Prefix words for Q5: a substring word, an exact word, or a name that is not a label
const nonLabelName = fc.constantFrom("x", "9");
const namePrefix = fc.oneof(substringWord, exactWord, nonLabelName);
// --- Helpers ------------------------------------------------------------------
const BARE_HEAD = "?a=1&";
/**
 * Text of a bare pair string after the head "?a=1&<name>=".
 * @param {string} text Sanitized string
 * @param {string} name Label used in the string
 * @returns {string} Text after the head
 */
const afterHead = (text, name) => {
	const head = BARE_HEAD + name + "=";
	expect(text.startsWith(head)).toBe(true);
	return text.slice(head.length);
};
describe("sanitize() credential label properties", () => {
	it("Q1: a label with a new substring word is masked like the same label with key", () => {
		fc.assert(
			fc.property(affix, affix, substringWord, memberValue, bareValue, elementList, (p, s, w, v, b, elements) => {
				const name = p + w + s;
				const keyName = p + "key" + s;
				for (const options of MODES) {
					expect(sanitize({ [name]: v }, options)[name]).toEqual(sanitize({ [keyName]: v }, options)[keyName]);
					expect(sanitize({ [name]: elements }, options)[name]).toEqual(sanitize({ [keyName]: elements }, options)[keyName]);
					const bare = sanitize({ u: BARE_HEAD + name + "=" + b + "&n=2" }, options).u;
					const bareKey = sanitize({ u: BARE_HEAD + keyName + "=" + b + "&n=2" }, options).u;
					expect(afterHead(bare, name)).toBe(afterHead(bareKey, keyName));
				}
			}),
			{ numRuns: 100 }
		);
	});
	it("Q2: an exact word in any letter case is masked like key", () => {
		fc.assert(
			fc.property(exactWord, memberValue, bareValue, fc.integer(), elementList, (w, v, b, n, elements) => {
				for (const options of MODES) {
					expect(sanitize({ [w]: v }, options)[w]).toEqual(sanitize({ key: v }, options).key);
					expect(sanitize({ [w]: n }, options)[w]).toEqual(sanitize({ key: n }, options).key);
					expect(sanitize({ [w]: elements }, options)[w]).toEqual(sanitize({ key: elements }, options).key);
					const bare = sanitize({ u: BARE_HEAD + w + "=" + b + "&n=2" }, options).u;
					const bareKey = sanitize({ u: BARE_HEAD + "key=" + b + "&n=2" }, options).u;
					expect(afterHead(bare, w)).toBe(afterHead(bareKey, "key"));
				}
			}),
			{ numRuns: 100 }
		);
	});
	it("Q3: an exact word next to a label character is left unchanged", () => {
		fc.assert(
			fc.property(exactWord, boundaryAffix, digitsValue, (w, a, d) => {
				const strings = ["?x=1&" + a + w + "=" + d, "?x=1&" + w + a + "=" + d];
				for (const options of MODES) {
					const members = { [a + w]: d, [w + a]: d };
					expect(sanitize(members, options)).toEqual(members);
					for (const text of strings) {
						expect(sanitize({ u: text }, options)).toEqual({ u: text });
					}
				}
			}),
			{ numRuns: 100 }
		);
	});
	it("Q4: a name ending in authorization is masked like Authorization", () => {
		const mixed = fc.oneof(scheme.chain((s) => memberValue.map((v) => s + " " + v)), memberValue);
		fc.assert(
			fc.property(authPrefix, authorizationWord, mixed, fc.array(fc.oneof(mixed, fc.integer()), { minLength: 1, maxLength: 4 }), (p, word, value, elements) => {
				const name = p + word;
				for (const options of MODES) {
					expect(sanitize({ [name]: value }, options)[name]).toEqual(sanitize({ Authorization: value }, options).Authorization);
					expect(sanitize({ [name]: elements }, options)[name]).toEqual(sanitize({ Authorization: elements }, options).Authorization);
				}
			}),
			{ numRuns: 100 }
		);
	});
	it("Q5: a label at the end of a member name that holds a pair still masks the member value", () => {
		const label = fc.oneof(
			fc.tuple(affix, substringWord, affix).map(([before, w, after]) => before + w + after),
			exactWord
		);
		const memberContent = fc.oneof(memberValue, fc.integer(), elementList);
		fc.assert(
			fc.property(label, namePrefix, memberContent, (l, prefix, v) => {
				const name = prefix + "=" + l;
				for (const options of MODES) {
					const result = sanitize({ [name]: v }, options);
					const keys = Object.keys(result);
					expect(keys).toHaveLength(1);
					expect(result[keys[0]]).toEqual(sanitize({ [l]: v }, options)[l]);
					// A masked value always differs from the original: a string starts with a digit and the
					// mask starts with "*", a number becomes a 9-padded number and an array becomes strings.
					// Without this, the equality above also holds when neither side is masked
					expect(result[keys[0]]).not.toEqual(v);
				}
			}),
			{ numRuns: 100 }
		);
	});
});
