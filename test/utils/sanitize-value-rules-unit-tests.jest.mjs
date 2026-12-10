import { describe, it, expect, jest, afterEach } from "@jest/globals";
import { sanitize, obfuscate } from "../../src/lib/tools/index.js";

/**
 * Sanitize Value Rules Unit Tests
 *
 * Purpose: Pin the value rules of sanitize() for spec
 * 1-4-2-sanitize-masks-only-part-of-a-secret-value: a value under a key,
 * secret or token label is masked to its real end (closing quote, or
 * whitespace/&/end of string for a bare label=value pair), in Tail mode (last
 * few characters kept) and Full mode (shouldMaskAll). Also pins Authorization
 * values, secret arrays, numbers, literals, the replacement step, error
 * behavior and the 200,000 character limit.
 *
 * Setup: none. All values are made-up documentation values. sanitize() and
 * obfuscate() are pure, so no mocks are needed except console spies in the
 * "errors" block.
 *
 * Teardown: jest.restoreAllMocks() in afterEach for the console spies.
 *
 * Related tests:
 * - test/utils/sanitize-obfuscate-tests.jest.mjs (existing expectations that must keep passing)
 * - test/utils/property/sanitize-property-tests.jest.mjs (properties P1 to P7)
 * - test/logging/debug-and-log-sanitize-integration-tests.jest.mjs (DebugAndLog modes)
 */

const FULL = { shouldMaskAll: true };
const MASK = "**********";
const ERROR_OBJECT = { message: "Error sanitizing object" };
const OVERSIZE_OBJECT = { message: "Input exceeds maximum allowed length" };
const MAX_LENGTH = 200000;

/**
 * Build an object whose JSON text is exactly `length` characters, by padding a neutral member.
 * @param {Object} base Members placed before the pad
 * @param {number} length Exact JSON text length wanted
 * @returns {Object} Object with a `pad` member
 */
const buildObjectOfLength = (base, length) => {
	const skeleton = JSON.stringify({ ...base, pad: "" });
	const padLength = length - skeleton.length;
	if (padLength < 0) { throw new Error("Base is longer than the requested length"); }
	const obj = { ...base, pad: "x".repeat(padLength) };
	expect(JSON.stringify(obj).length).toBe(length);
	return obj;
};

describe("sanitize() value rules", () => {

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe("ISSUE.md table", () => {
		it("masks a value made only of allowed characters and keeps the last 4", () => {
			expect(sanitize({ secret: "abcdefghijklmnopqrstuvwxyz0123456789" })).toEqual({ secret: "******6789" });
		});
		it("masks base64 padding", () => {
			expect(sanitize({ token: "abcdefghijklmnop0123456789==" })).toEqual({ token: "******89==" });
			expect(sanitize({ apiKey: "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo0NTY3ODk=" })).toEqual({ apiKey: "******ODk=" });
		});
		it("masks a value past the first !", () => {
			expect(sanitize({ token: "abc!defghijklmnop0123456789" })).toEqual({ token: "******6789" });
		});
		it("masks a value past the first @", () => {
			expect(sanitize({ clientSecret: "user@example.com-abcdefghijklmnopqrstuvwxyz" })).toEqual({ clientSecret: "******wxyz" });
		});
		it("masks a header value with !, #, $ and %", () => {
			const obj = { "x-atlantis-origin-secret": "Abcdefghij!klmnop#qrstuvwxyz$0123456789AB%CDEFGH" };
			expect(sanitize(obj)).toEqual({ "x-atlantis-origin-secret": "******EFGH" });
		});
		it("masks every row completely in Full mode", () => {
			expect(sanitize({ token: "abc!defghijklmnop0123456789" }, FULL)).toEqual({ token: MASK });
			expect(sanitize({ clientSecret: "user@example.com-abcdefghijklmnopqrstuvwxyz" }, FULL)).toEqual({ clientSecret: MASK });
			expect(sanitize({ secret: "abcdefghijklmnopqrstuvwxyz0123456789" }, FULL)).toEqual({ secret: MASK });
		});
	});

	describe("member values", () => {
		it("masks a value that starts with a character outside the old pattern (row 9)", () => {
			expect(sanitize({ token: "!!!!!!!!!!!!!!!!!!!!" })).toEqual({ token: "******!!!!" });
			expect(sanitize({ token: "!abcdefghijklmnopqrstu" })).toEqual({ token: "******rstu" });
			expect(sanitize({ token: "\u00e9\u4e2d\u6587abcdefghijklmnop" })).toEqual({ token: "******mnop" });
		});
		it("masks a value longer than 1024 characters to its end (row 12)", () => {
			const result = sanitize({ token: "a".repeat(1500) + "!TAIL_LEAK" });
			expect(result).toEqual({ token: "******LEAK" });
			expect(JSON.stringify(result)).not.toContain("TAIL");
		});
		it("masks a value of 1025 characters", () => {
			expect(sanitize({ token: "a".repeat(1025) })).toEqual({ token: "******aaaa" });
		});
		it("masks values with spaces", () => {
			expect(sanitize({ token: "abc def ghijklmnopqrstuvwxyz" })).toEqual({ token: "******wxyz" });
		});
		it("masks values with double quotes and backslashes", () => {
			expect(sanitize({ token: "abc\"def\\ghijklmnopqrstuvwxyz" })).toEqual({ token: "******wxyz" });
		});
		it("keeps the same number of characters as obfuscate() for lengths 1, 6 and 7", () => {
			expect(sanitize({ token: "7" })).toEqual({ token: obfuscate("7") });
			expect(sanitize({ token: "7" })).toEqual({ token: "*********7" });
			expect(sanitize({ token: "123456" })).toEqual({ token: "********56" });
			expect(sanitize({ token: "1234567" })).toEqual({ token: "********67" });
		});
		it("masks a one character value in Full mode with the same mask as a long value", () => {
			expect(sanitize({ token: "7" }, FULL)).toEqual({ token: MASK });
			expect(sanitize({ token: "a".repeat(1025) }, FULL)).toEqual({ token: MASK });
		});
		it("leaves the empty string unchanged in both modes", () => {
			expect(sanitize({ token: "" })).toEqual({ token: "" });
			expect(sanitize({ token: "" }, FULL)).toEqual({ token: "" });
		});
		it("leaves neighbors and keys unchanged in both modes", () => {
			const obj = {
				user: "jane",
				count: 5,
				flag: true,
				nested: { name: "x", list: [1, "two", null] },
				token: "abc!defghijklmnop0123456789"
			};
			const expected = { ...obj };
			expect(sanitize(obj)).toEqual({ ...expected, token: "******6789" });
			expect(sanitize(obj, FULL)).toEqual({ ...expected, token: MASK });
		});
		it("masks a member inside a nested object", () => {
			expect(sanitize({ a: { b: { apiToken: "abc!defghijklmnop0123456789" } } })).toEqual({ a: { b: { apiToken: "******6789" } } });
		});
		it("does not change the key when the value text also appears in the key (row 15)", () => {
			expect(sanitize({ apikey: "key" })).toEqual({ apikey: "*********y" });
			expect(sanitize({ apikey: "key" }, FULL)).toEqual({ apikey: MASK });
		});
	});

	describe("bare pairs", () => {
		it("masks a query-string secret with punctuation up to &", () => {
			const obj = { u: "https://x.example.com/?a=1&token=ab!c=d@e#f&debug=true" };
			expect(sanitize(obj)).toEqual({ u: "https://x.example.com/?a=1&token=*******e#f&debug=true" });
			expect(sanitize(obj, FULL)).toEqual({ u: "https://x.example.com/?a=1&token=**********&debug=true" });
		});
		it("masks a value with !, =, @, #, $ and % to the end of the string", () => {
			expect(sanitize({ u: "?secret=Abcdefghij!klmnop#qrstuvwxyz$0123456789AB%CDEFGH" })).toEqual({ u: "?secret=******EFGH" });
		});
		it("ends at a space", () => {
			expect(sanitize({ u: "token=abcdefghij!klmnop rest" })).toEqual({ u: "token=******mnop rest" });
		});
		it("ends at an escaped line break, tab and carriage return", () => {
			expect(sanitize({ u: "token=abcdefghijklmnop\nrest" })).toEqual({ u: "token=******mnop\nrest" });
			expect(sanitize({ u: "token=abcdefghijklmnop\trest" })).toEqual({ u: "token=******mnop\trest" });
			expect(sanitize({ u: "token=abcdefghijklmnop\rrest" })).toEqual({ u: "token=******mnop\rrest" });
		});
		it("does not end at ; or ,", () => {
			const obj = { header: "x=1; api_token=abc;def,ghi; Path=/" };
			expect(sanitize(obj)).toEqual({ header: "x=1; api_token=*******hi; Path=/" });
			expect(sanitize(obj, FULL)).toEqual({ header: "x=1; api_token=********** Path=/" });
		});
		it("masks through an escaped quote and an escaped backslash", () => {
			expect(sanitize({ u: "token=ab\"cd!ef rest" })).toEqual({ u: "token=*******!ef rest" });
			expect(sanitize({ u: "token=ab\\cd!ef rest" })).toEqual({ u: "token=*******!ef rest" });
		});
		it("pads a masked token:value pair with * and not 9", () => {
			expect(sanitize({ u: "token:abcdefghijkl0123 rest" })).toEqual({ u: "token:******0123 rest" });
			expect(sanitize({ u: "token:abcdefghijkl0123 rest" }, FULL)).toEqual({ u: "token:********** rest" });
		});
		it("leaves a literal value unchanged", () => {
			expect(sanitize({ u: "?token=true&x=1" })).toEqual({ u: "?token=true&x=1" });
			expect(sanitize({ u: "?token=null&x=1" }, FULL)).toEqual({ u: "?token=null&x=1" });
			expect(sanitize({ u: "?token=false" })).toEqual({ u: "?token=false" });
		});
		it("masks a bare value that only starts with a literal", () => {
			expect(sanitize({ u: "?token=truesecretvalue1234567890&x=1" })).toEqual({ u: "?token=******7890&x=1" });
		});
		it("keeps output of the old pattern for a query string value", () => {
			const obj = { u: "https://www.api.example.com/api/?count=433&apiKey=DD2EXAMPLE38B9E4369248330EFBB58D6B1431AFB03C8E1D&debug=true" };
			expect(sanitize(obj)).toEqual({ u: "https://www.api.example.com/api/?count=433&apiKey=******8E1D&debug=true" });
		});
		it("leaves a url without a secret label unchanged", () => {
			expect(sanitize({ u: "https://www.api.example.com/api/?count=433" })).toEqual({ u: "https://www.api.example.com/api/?count=433" });
		});
	});

	describe("Authorization", () => {
		it("masks a value that ends in a backslash and does not return the error object", () => {
			const result = sanitize({ headers: { Authorization: "Bearer abcdefghij\\" }, x: "y" });
			expect(result).toEqual({ headers: { Authorization: "Bearer *******j\\" }, x: "y" });
		});
		it("masks a value with an escaped quote", () => {
			const result = sanitize({ Authorization: "Digest abc\"defghijklmnopqrstuvwxyz" });
			expect(result).toEqual({ Authorization: "Digest ******wxyz" });
		});
		it("does not interpret $ sequences (row 14)", () => {
			expect(sanitize({ Authorization: "Bearer abcdefghijklmnop$`" })).toEqual({ Authorization: "Bearer ******op$`" });
			expect(sanitize({ Authorization: "Bearer abcdefghijklmnop$'" })).toEqual({ Authorization: "Bearer ******op$'" });
			expect(sanitize({ Authorization: "Bearer abcdefghijklmnop$&" })).toEqual({ Authorization: "Bearer ******op$&" });
			expect(sanitize({ Authorization: "Bearer abcdefghijklmnop$$" })).toEqual({ Authorization: "Bearer ******op$$" });
			expect(sanitize({ Authorization: "Bearer abcdefghijklmnop$1" })).toEqual({ Authorization: "Bearer ******op$1" });
		});
		it("masks the value and keeps the scheme in Full mode", () => {
			expect(sanitize({ Authorization: "Bearer abcdefghij.klmnop=qrstuvwxyz" }, FULL)).toEqual({ Authorization: "Bearer " + MASK });
			expect(sanitize({ Authorization: "Bearer abcdefghijklmnop$`" }, FULL)).toEqual({ Authorization: "Bearer " + MASK });
		});
		it("keeps the old output for a plain token", () => {
			expect(sanitize({ Authorization: "Bearer abcdefghij.klmnop=qrstuvwxyz" })).toEqual({ Authorization: "Bearer ******wxyz" });
		});
		it("matches the key case-insensitively", () => {
			expect(sanitize({ authorization: "Bearer abcdefghijklmnopqrstuvwxyz" })).toEqual({ authorization: "Bearer ******wxyz" });
		});
		it("masks the whole value when there is no scheme word", () => {
			expect(sanitize({ Authorization: "abcdefghijklmnop" })).toEqual({ Authorization: "******mnop" });
			expect(sanitize({ Authorization: "abcdefghijklmnop" }, FULL)).toEqual({ Authorization: MASK });
		});
	});

	describe("secret arrays", () => {
		it("masks an element with punctuation (row 13)", () => {
			expect(sanitize({ apiKeys: ["abc!defghijklmnop0123456789"] })).toEqual({ apiKeys: ["******6789"] });
			expect(sanitize({ apiKeys: ["abc!defghijklmnop0123456789"] }, FULL)).toEqual({ apiKeys: [MASK] });
		});
		it("keeps element count and order, and does not split on , or ]", () => {
			const obj = { apiKeys: ["", 123456789, null, true, "a,b]c"] };
			const tail = sanitize(obj);
			expect(tail.apiKeys).toHaveLength(5);
			expect(tail).toEqual({ apiKeys: ["", "*******789", "*********l", "*********e", "********]c"] });
			expect(sanitize(obj, FULL)).toEqual({ apiKeys: ["", MASK, MASK, MASK, MASK] });
		});
		it("masks each element of several arrays", () => {
			const obj = { a: { "Client-Keys": ["e0c4EXAMPLE1234567890ABCDEF", "78a5EXAMPLE1234567890abcdef"], Other: ["keep-me"] } };
			expect(sanitize(obj)).toEqual({ a: { "Client-Keys": ["******CDEF", "******cdef"], Other: ["keep-me"] } });
		});
		it("leaves an empty array unchanged", () => {
			expect(sanitize({ apiKeys: [] })).toEqual({ apiKeys: [] });
			expect(sanitize({ apiKeys: [] }, FULL)).toEqual({ apiKeys: [] });
		});
		it("leaves an array that holds an object element unchanged", () => {
			expect(sanitize({ apiKeys: ["abc", { x: 1 }] })).toEqual({ apiKeys: ["abc", { x: 1 }] });
			expect(sanitize({ apiKeys: ["abc", { x: 1 }] }, FULL)).toEqual({ apiKeys: ["abc", { x: 1 }] });
		});
		it("masks a member nested inside an array element", () => {
			expect(sanitize({ apiKeys: [{ token: "abc!defghijklmnop0123456789" }] })).toEqual({ apiKeys: [{ token: "******6789" }] });
		});
	});

	describe("numbers and literals", () => {
		it("pads a number member with 9 in Tail mode", () => {
			expect(sanitize({ apiKey1: 123456789012345 })).toEqual({ apiKey1: 9999992345 });
			expect(sanitize({ "secret-pin": 457829110 })).toEqual({ "secret-pin": 9999999110 });
			expect(sanitize({ token: 123.5 })).toEqual({ token: 99999999.5 });
		});
		it("returns a number for an exponent form instead of the error object", () => {
			const result = sanitize({ token: 1.2345e+21 });
			expect(typeof result.token).toBe("number");
			expect(result).toEqual({ token: 9999999921 });
			expect(sanitize({ token: 1.5e-7 })).toEqual({ token: 9999999997 });
		});
		it("masks a number member as 9999999999 in Full mode", () => {
			expect(sanitize({ apiKey1: 123456789012345 }, FULL)).toEqual({ apiKey1: 9999999999 });
			expect(sanitize({ token: 123.5 }, FULL)).toEqual({ token: 9999999999 });
		});
		it("leaves literals unchanged in both modes", () => {
			const obj = { apiKey2: null, apiKey3: true, apiKey4: false, apiKey5: "null", apiKey8: "true", apiKey9: "false" };
			expect(sanitize(obj)).toEqual(obj);
			expect(sanitize(obj, FULL)).toEqual(obj);
		});
		it("masks a string value that only starts with null, true or false (row 11)", () => {
			expect(sanitize({ token: "truesecretvalue1234567890" })).toEqual({ token: "******7890" });
			expect(sanitize({ token: "nullabcdef0123456789" })).toEqual({ token: "******6789" });
			expect(sanitize({ token: "falsettoABCDEFGH" })).toEqual({ token: "******EFGH" });
			expect(sanitize({ token: "truesecretvalue1234567890" }, FULL)).toEqual({ token: MASK });
		});
	});

	describe("mask modes", () => {
		const obj = { token: "abc!defghijklmnop0123456789" };

		it("uses Tail mode when options is missing, null, not an object, or shouldMaskAll is falsy", () => {
			const tail = { token: "******6789" };
			expect(sanitize(obj)).toEqual(tail);
			expect(sanitize(obj, undefined)).toEqual(tail);
			expect(sanitize(obj, null)).toEqual(tail);
			expect(sanitize(obj, "yes")).toEqual(tail);
			expect(sanitize(obj, 1)).toEqual(tail);
			expect(sanitize(obj, true)).toEqual(tail);
			expect(sanitize(obj, {})).toEqual(tail);
			expect(sanitize(obj, { shouldMaskAll: false })).toEqual(tail);
			expect(sanitize(obj, { shouldMaskAll: 0 })).toEqual(tail);
			expect(sanitize(obj, { shouldMaskAll: "" })).toEqual(tail);
			expect(sanitize(obj, { shouldMaskAll: null })).toEqual(tail);
		});
		it("uses Full mode when shouldMaskAll is truthy", () => {
			expect(sanitize(obj, { shouldMaskAll: true })).toEqual({ token: MASK });
			expect(sanitize(obj, { shouldMaskAll: "yes" })).toEqual({ token: MASK });
			expect(sanitize(obj, { shouldMaskAll: 1 })).toEqual({ token: MASK });
		});
		it("returns the same mask whatever the value length", () => {
			const lengths = [1, 3, 6, 7, 16, 50, 1025];
			for (const n of lengths) {
				expect(sanitize({ token: "a".repeat(n) }, FULL)).toEqual({ token: MASK });
			}
		});
		it("returns the error object and does not throw when reading shouldMaskAll throws", () => {
			const options = { get shouldMaskAll() { throw new Error("boom"); } };
			let result;
			expect(() => { result = sanitize(obj, options); }).not.toThrow();
			expect(result).toEqual(ERROR_OBJECT);
		});
		it("does not modify the input or the options", () => {
			const input = { token: "abc!defghijklmnop0123456789", list: ["x"], apiKeys: ["abc!defghijklmnop0123456789"] };
			const options = { shouldMaskAll: true };
			const inputCopy = JSON.parse(JSON.stringify(input));
			const optionsCopy = JSON.parse(JSON.stringify(options));
			sanitize(input, options);
			sanitize(input);
			expect(input).toEqual(inputCopy);
			expect(options).toEqual(optionsCopy);
		});
		it("handles a string argument as before", () => {
			expect(sanitize(JSON.stringify(obj))).toEqual({ token: "******6789" });
			expect(sanitize("plain text", FULL)).toEqual({ value: "plain text" });
			expect(sanitize("token=abc!defghijklmnop0123456789", FULL)).toEqual({ value: "token=" + MASK });
		});
	});

	describe("escape at tail start", () => {
		/**
		 * Tail length that obfuscate() keeps for a value text of this length with default options.
		 * Derived here from obfuscate() itself so the test does not repeat the rule.
		 */
		const keptFor = (length) => obfuscate("x".repeat(length)).replace(/\*/g, "").length;
		const expectedTail = (stars, rest) => "*".repeat(stars) + rest;
		const pad = (text) => text.padStart(10, "*");

		it("masks the second character of an escaped quote that straddles the tail start", () => {
			for (let length = 7; length <= 30; length++) {
				const keep = keptFor(length);
				// text = a * (length - keep - 1) + \" + a * (keep - 1): the quote is the first character of the tail
				const value = "a".repeat(length - keep - 1) + "\"" + "a".repeat(keep - 1);
				const result = sanitize({ token: value });
				expect(result.token).toBe(pad(expectedTail(1, "a".repeat(keep - 1))));
			}
		});
		it("masks the second character of an escaped backslash that straddles the tail start", () => {
			for (let length = 7; length <= 30; length++) {
				const keep = keptFor(length);
				const value = "a".repeat(length - keep - 1) + "\\" + "a".repeat(keep - 1);
				const result = sanitize({ token: value });
				expect(result.token).toBe(pad(expectedTail(1, "a".repeat(keep - 1))));
			}
		});
		it("masks the characters of a \\uXXXX escape that straddle the tail start", () => {
			for (let length = 7; length <= 30; length++) {
				const keep = keptFor(length);
				for (let inTail = 1; inTail <= Math.min(5, keep); inTail++) {
					// \u0001 is 6 characters of text. inTail of them fall in the tail, the rest of the tail is a
					const value = "a".repeat(length - keep - inTail) + "\u0001" + "a".repeat(keep - inTail);
					const result = sanitize({ token: value });
					expect(result.token).toBe(pad(expectedTail(inTail, "a".repeat(keep - inTail))));
				}
			}
		});
		it("masks a whole value ending in a control character escape", () => {
			expect(sanitize({ token: "abcdefghijklmnop\u0001" })).toEqual({ token: MASK });
		});
		it("shows a whole escape sequence that sits inside the tail", () => {
			expect(sanitize({ token: "abcdefghijklmnop\"xyz" })).toEqual({ token: "*******xyz" });
		});
	});

	describe("replacement", () => {
		it("does not interpret $& $` $' $$ in a member value", () => {
			expect(sanitize({ token: "abcdefghijklmnop$&" })).toEqual({ token: "******op$&" });
			expect(sanitize({ token: "abcdefghijklmnop$`" })).toEqual({ token: "******op$`" });
			expect(sanitize({ token: "abcdefghijklmnop$'" })).toEqual({ token: "******op$'" });
			expect(sanitize({ token: "abcdefghijklmnop$$" })).toEqual({ token: "******op$$" });
		});
		it("does not corrupt the object when a value holds $ sequences next to other secrets", () => {
			const obj = { a: { token: "abcdefghijkl$`mnop" }, b: { secret: "qrstuvwxyz$&0123456789" }, c: "plain" };
			expect(sanitize(obj)).toEqual({ a: { token: "******mnop" }, b: { secret: "******6789" }, c: "plain" });
		});
		it("produces the same output for two member orders", () => {
			const one = { a: { token: "abc!defghijklmnop0123456789" }, b: { secret: "zyx!wvutsrqponml9876543210" }, c: { secret: "k" } };
			const two = { c: { secret: "k" }, b: { secret: "zyx!wvutsrqponml9876543210" }, a: { token: "abc!defghijklmnop0123456789" } };
			const a = sanitize(one);
			const b = sanitize(two);
			expect(a.a).toEqual(b.a);
			expect(a.b).toEqual(b.b);
			expect(a.c).toEqual(b.c);
			expect(sanitize(one, FULL)).toEqual({ a: { token: MASK }, b: { secret: MASK }, c: { secret: MASK } });
		});
		it("masks many members in one object", () => {
			const obj = {};
			for (let i = 0; i < 200; i++) { obj["token" + i] = "abc!defghijklmnop" + i; }
			const result = sanitize(obj, FULL);
			expect(Object.keys(result)).toHaveLength(200);
			expect(new Set(Object.values(result))).toEqual(new Set([MASK]));
		});
	});

	describe("errors", () => {
		it("returns exactly the error object for a circular object, a BigInt and undefined", () => {
			const logSpy = jest.spyOn(console, "log").mockImplementation();
			const warnSpy = jest.spyOn(console, "warn").mockImplementation();
			const errorSpy = jest.spyOn(console, "error").mockImplementation();

			const circular = { token: "abc!defghijklmnop0123456789" };
			circular.self = circular;

			for (const input of [circular, { big: 10n }, undefined, () => 1]) {
				for (const options of [undefined, FULL]) {
					const result = sanitize(input, options);
					expect(result).toEqual(ERROR_OBJECT);
					expect(Object.keys(result)).toEqual(["message"]);
				}
			}
			expect(logSpy).not.toHaveBeenCalled();
			expect(warnSpy).not.toHaveBeenCalled();
			expect(errorSpy).not.toHaveBeenCalled();
		});
		it("does not return the error object for an object that round-trips through JSON", () => {
			const values = ["\\", "\"", "$`", "$'", "\u0000", "\ud800", "\u2028", "a\nb", "\\\\", "\\\"", "'", "\u00e9"];
			for (const v of values) {
				const obj = { token: "a" + v, Authorization: "Bearer a" + v, apiKeys: ["a" + v], u: "token=a" + v };
				expect(sanitize(obj)).not.toEqual(ERROR_OBJECT);
				expect(sanitize(obj, FULL)).not.toEqual(ERROR_OBJECT);
			}
		});
	});

	describe("oversize", () => {
		it("sanitizes JSON text of exactly 200,000 characters", () => {
			const obj = buildObjectOfLength({ token: "EXAMPLEBEFOREcharacter0123456789" }, MAX_LENGTH);
			const result = sanitize(obj);
			expect(result.token).toBe("******6789");
			expect(result.pad).toBe(obj.pad);
			expect(JSON.stringify(result)).not.toContain("EXAMPLEBEFORE");
			expect(sanitize(obj, FULL).token).toBe(MASK);
		});
		it("returns only the message for JSON text of 200,001 characters, in both modes", () => {
			const obj = buildObjectOfLength({ token: "EXAMPLEBEFOREcharacter0123456789" }, MAX_LENGTH + 1);
			for (const options of [undefined, FULL]) {
				const result = sanitize(obj, options);
				expect(result).toEqual(OVERSIZE_OBJECT);
				expect(Object.keys(result)).toEqual(["message"]);
				expect(result).not.toHaveProperty("truncated_input");
			}
		});
		it("prints no part of a secret placed before or after the 200,000th character", () => {
			const obj = buildObjectOfLength({ token: "EXAMPLEBEFOREcharacter0123456789" }, MAX_LENGTH + 5000);
			obj.secret = "EXAMPLEAFTERcharacter0123456789";
			const text = JSON.stringify(sanitize(obj));
			expect(text).not.toContain("EXAMPLEBEFORE");
			expect(text).not.toContain("EXAMPLEAFTER");
			expect(text).not.toContain("truncated_input");
		});
		it("returns the sanitized result when masking makes the text longer than the limit", () => {
			// token "a" becomes a 10 character mask, so the output text is longer than the input text
			const obj = buildObjectOfLength({ token: "a" }, MAX_LENGTH - 5);
			const result = sanitize(obj);
			expect(result.token).toBe("*********a");
			expect(JSON.stringify(result).length).toBeGreaterThan(MAX_LENGTH);
			expect(result).not.toEqual(OVERSIZE_OBJECT);
		});
	});
});
