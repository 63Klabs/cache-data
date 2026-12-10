import { describe, it, expect } from "@jest/globals";
import { sanitize } from "../../src/lib/tools/index.js";
/**
 * Sanitize Credential Labels Unit Tests
 *
 * Purpose: Pin the label rules added by spec
 * 1-4-2-sanitize-does-not-mask-common-credential-labels for sanitize():
 *  - eight new substring words (password, passwd, pwd, passphrase, credential,
 *    cookie, session, jwt) masked like key, secret and token
 *  - exact labels pass, pin and otp (whole label only, any letter case)
 *  - Authorization-family member names (any name ending in "authorization"):
 *    scheme word kept, no-scheme values masked whole, arrays masked per element
 *  - member names that hold a label=value pair, where a label at the end of the
 *    name still masks the member value
 * Each rule is checked in Tail mode (default) and Full mode (shouldMaskAll).
 *
 * Setup: none. All values are made-up documentation values. sanitize() is pure,
 * so no mocks are needed.
 *
 * Teardown: none.
 *
 * Related tests:
 * - test/utils/sanitize-value-rules-unit-tests.jest.mjs (value rules)
 * - test/utils/property/sanitize-credential-labels-property-tests.jest.mjs
 * - test/utils/sanitize-performance-tests.jest.mjs
 */
const V = "EXAMPLE-value-0123456789";
const MASK = "**********";
const FULL = { shouldMaskAll: true };
const NEW_SUBSTRING_WORDS = ["password", "passwd", "pwd", "passphrase", "credential", "cookie", "session", "jwt"];
const EXACT_WORDS = ["pass", "pin", "otp"];
const capitalize = (word) => word.charAt(0).toUpperCase() + word.slice(1);
const mixedCase = (word) => word.split("").map((c, i) => (i % 2 === 0 ? c.toUpperCase() : c)).join("");

/**
 * JSON of sanitize() output with the label name swapped for another name, so
 * the output under a new word can be compared with the output under "key".
 */
const swapName = (obj, options, from, to) => JSON.stringify(sanitize(obj, options)).split(from).join(to);

describe("sanitize() credential labels", () => {
	describe("substring words", () => {
		const shapes = {
			member: (name) => ({ [name]: V }),
			"bare pair": (name) => ({ u: "?a=1&" + name + "=abcdefghij1234&n=2" }),
			"secret array": (name) => ({ [name]: ["abc!defghijklmnop0123456789", "second-value-9876", 42] })
		};
		const variants = (word) => [
			["plain", "", word, ""],
			["prefix", "db", capitalize(word), ""],
			["suffix", "", word, "_hash"],
			["upper case", "", word.toUpperCase(), ""],
			["mixed case", "", mixedCase(word), ""]
		];
		const cases = [];
		for (const word of NEW_SUBSTRING_WORDS) {
			for (const [variantName, prefix, spelled, suffix] of variants(word)) {
				for (const shapeName of Object.keys(shapes)) {
					cases.push([word, variantName, shapeName, prefix + spelled + suffix, prefix + "key" + suffix, shapes[shapeName]]);
				}
			}
		}
		it.each(cases)("%s (%s, %s): same output as the same name with key, in both modes", (word, variantName, shapeName, name, keyName, build) => {
			for (const options of [undefined, FULL]) {
				const underKey = swapName(build(keyName), options, keyName, name);
				expect(swapName(build(name), options, name, name)).toBe(underKey);
			}
		});
		it.each(NEW_SUBSTRING_WORDS)("%s: masks a member and does not print the value", (word) => {
			expect(sanitize({ [word]: V })).toEqual({ [word]: "******6789" });
			expect(sanitize({ [word]: V }, FULL)).toEqual({ [word]: MASK });
		});
		it.each(NEW_SUBSTRING_WORDS)("%s: masks a bare pair up to & and keeps the neighbors", (word) => {
			expect(sanitize({ u: "?a=1&" + word + "=" + V + "&n=2" })).toEqual({ u: "?a=1&" + word + "=******6789&n=2" });
			expect(sanitize({ u: "?a=1&" + word + "=" + V + "&n=2" }, FULL)).toEqual({ u: "?a=1&" + word + "=" + MASK + "&n=2" });
		});
		it.each(NEW_SUBSTRING_WORDS)("%s: masks each element of an array and keeps the order", (word) => {
			expect(sanitize({ [word]: ["abcdefghijkl", "", 42] })).toEqual({ [word]: ["*******jkl", "", "*********2"] });
			expect(sanitize({ [word]: ["abcdefghijkl", "", 42] }, FULL)).toEqual({ [word]: [MASK, "", MASK] });
		});
	});

	describe("issue table", () => {
		const names = [
			"password", "passwd", "pwd", "credential", "credentials", "cookie", "cookies", "set-cookie",
			"dbPassword", "password_hash", "sessionId", "jwt"
		];
		it.each(names)("masks %s", (name) => {
			expect(sanitize({ [name]: V })).toEqual({ [name]: "******6789" });
			expect(sanitize({ [name]: V }, FULL)).toEqual({ [name]: MASK });
		});
		it("masks both values of ?password=...&token=...", () => {
			const u = "?password=" + V + "&token=" + V;
			expect(sanitize({ u })).toEqual({ u: "?password=******6789&token=******6789" });
			expect(sanitize({ u }, FULL)).toEqual({ u: "?password=" + MASK + "&token=" + MASK });
		});
	});

	describe("exact labels", () => {
		it.each(EXACT_WORDS)("%s: masks a string member", (word) => {
			expect(sanitize({ [word]: "1234" })).toEqual({ [word]: "*********4" });
			expect(sanitize({ [word]: "1234" }, FULL)).toEqual({ [word]: MASK });
		});
		it.each(EXACT_WORDS)("%s: masks a number member", (word) => {
			expect(sanitize({ [word]: 1234 })).toEqual({ [word]: 9999999994 });
			expect(sanitize({ [word]: 1234 }, FULL)).toEqual({ [word]: 9999999999 });
		});
		it.each(EXACT_WORDS)("%s: masks an array element by element", (word) => {
			expect(sanitize({ [word]: ["123456", 42] })).toEqual({ [word]: ["********56", "*********2"] });
			expect(sanitize({ [word]: ["123456", 42] }, FULL)).toEqual({ [word]: [MASK, MASK] });
		});
		it("matches in any letter case", () => {
			expect(sanitize({ PIN: "1234" })).toEqual({ PIN: "*********4" });
			expect(sanitize({ Pin: "1234" })).toEqual({ Pin: "*********4" });
			expect(sanitize({ OTP: "123456" }, FULL)).toEqual({ OTP: MASK });
			expect(sanitize({ Pass: "abcdef" }, FULL)).toEqual({ Pass: MASK });
		});
		it.each([
			["at the start of the text", "pin=1234", "pin="],
			["after ?", "?pin=1234", "?pin="],
			["after &", "?a=1&pin=1234", "?a=1&pin="],
			["after a space", "x pin=1234", "x pin="],
			["after an escaped line break", "line\npin=1234", "line\npin="],
			["after an escaped carriage return", "line\rpin=1234", "line\rpin="],
			["after an escaped tab", "line\tpin=1234", "line\tpin="]
		])("masks a bare pair %s", (position, text, kept) => {
			expect(sanitize({ m: text })).toEqual({ m: kept + "*********4" });
			expect(sanitize({ m: text }, FULL)).toEqual({ m: kept + MASK });
		});
		it("masks a bare pair that uses a colon", () => {
			expect(sanitize({ m: "OTP: 123456 rest" })).toEqual({ m: "OTP: ********56 rest" });
			expect(sanitize({ m: "OTP: 123456 rest" }, FULL)).toEqual({ m: "OTP: " + MASK + " rest" });
		});
		it.each(EXACT_WORDS)("%s: masks a bare pair in a query string", (word) => {
			expect(sanitize({ u: "?a=1&" + word + "=1234&n=2" })).toEqual({ u: "?a=1&" + word + "=*********4&n=2" });
		});
	});

	describe("names that only contain an exact word", () => {
		const names = ["spin", "bypass", "compass", "user_pin", "userPin", "pin_code", "pins", "otpCount", "x-pin"];
		it.each(names)("leaves %s unchanged as a member", (name) => {
			expect(sanitize({ [name]: "1234" })).toEqual({ [name]: "1234" });
			expect(sanitize({ [name]: "1234" }, FULL)).toEqual({ [name]: "1234" });
			expect(sanitize({ [name]: 1234 })).toEqual({ [name]: 1234 });
		});
		it.each(names)("leaves %s unchanged as a bare pair", (name) => {
			const text = "?a=1&" + name + "=1234&n=2";
			expect(sanitize({ u: text })).toEqual({ u: text });
			expect(sanitize({ u: text }, FULL)).toEqual({ u: text });
		});
	});

	describe("accepted over-masking", () => {
		it("masks the pass count in { pass: 12, fail: 0 }", () => {
			expect(sanitize({ pass: 12, fail: 0 })).toEqual({ pass: 9999999992, fail: 0 });
			expect(sanitize({ pass: 12, fail: 0 }, FULL)).toEqual({ pass: 9999999999, fail: 0 });
		});
		it("masks the text after pass: in prose", () => {
			expect(sanitize({ m: "first pass: ok" })).toEqual({ m: "first pass: *********k" });
			expect(sanitize({ m: "first pass: ok" }, FULL)).toEqual({ m: "first pass: " + MASK });
		});
		it.each([["n"], ["r"], ["t"]])("masks an exact label after an escaped backslash and the letter %s", (letter) => {
			const text = "C:\\" + letter + "pin=1234";
			expect(sanitize({ m: text })).toEqual({ m: "C:\\" + letter + "pin=*********4" });
			expect(sanitize({ m: text }, FULL)).toEqual({ m: "C:\\" + letter + "pin=" + MASK });
		});
	});

	describe("authorization family", () => {
		it.each(["Authorization", "authorization", "AUTHORIZATION", "x-authorization", "proxy-authorization", "X-Forwarded-Authorization"])(
			"%s keeps the scheme word and masks the rest",
			(name) => {
				expect(sanitize({ [name]: "Bearer " + V })).toEqual({ [name]: "Bearer ******6789" });
				expect(sanitize({ [name]: "Bearer " + V }, FULL)).toEqual({ [name]: "Bearer " + MASK });
			}
		);
		it.each(["authorizationType", "authorizationUrl"])("leaves %s unchanged", (name) => {
			expect(sanitize({ [name]: "Bearer " + V })).toEqual({ [name]: "Bearer " + V });
			expect(sanitize({ [name]: "Bearer " + V }, FULL)).toEqual({ [name]: "Bearer " + V });
		});
		it("masks the whole value when the name is also a substring label", () => {
			expect(sanitize({ "cookie-authorization": "Bearer " + V })).toEqual({ "cookie-authorization": "******6789" });
			expect(sanitize({ "cookie-authorization": "Bearer " + V }, FULL)).toEqual({ "cookie-authorization": MASK });
		});
	});

	describe("no scheme word", () => {
		const jwt = "eyJhbGciOi.eyJzdWIiOi.SflKxwRJSM";
		it("masks a value with no scheme word", () => {
			expect(sanitize({ Authorization: V })).toEqual({ Authorization: "******6789" });
			expect(sanitize({ Authorization: V }, FULL)).toEqual({ Authorization: MASK });
		});
		it("masks a value with an empty remainder", () => {
			expect(sanitize({ Authorization: "Bearer " })).toEqual({ Authorization: "********r " });
			expect(sanitize({ Authorization: "Bearer " }, FULL)).toEqual({ Authorization: MASK });
		});
		it("masks a JWT written as three dot-separated parts", () => {
			expect(sanitize({ Authorization: jwt })).toEqual({ Authorization: "******RJSM" });
			expect(sanitize({ "x-authorization": jwt }, FULL)).toEqual({ "x-authorization": MASK });
		});
		it.each(["", "null", "true", "false"])("leaves the string %j unchanged", (value) => {
			expect(sanitize({ Authorization: value })).toEqual({ Authorization: value });
			expect(sanitize({ Authorization: value }, FULL)).toEqual({ Authorization: value });
		});
		it("leaves JSON null, true and false unchanged", () => {
			expect(sanitize({ Authorization: null })).toEqual({ Authorization: null });
			expect(sanitize({ Authorization: true })).toEqual({ Authorization: true });
			expect(sanitize({ Authorization: false }, FULL)).toEqual({ Authorization: false });
		});
		it("masks a number like a number member", () => {
			expect(sanitize({ Authorization: 123456789 })).toEqual({ Authorization: 9999999789 });
			expect(sanitize({ Authorization: 123456789 }, FULL)).toEqual({ Authorization: 9999999999 });
		});
	});

	describe("authorization arrays", () => {
		it("masks multiValueHeaders.Authorization with a scheme word", () => {
			const obj = { multiValueHeaders: { Authorization: ["Bearer " + V] } };
			expect(sanitize(obj)).toEqual({ multiValueHeaders: { Authorization: ["Bearer ******6789"] } });
			expect(sanitize(obj, FULL)).toEqual({ multiValueHeaders: { Authorization: ["Bearer " + MASK] } });
		});
		it("masks multiValueHeaders.Authorization without a scheme word", () => {
			const obj = { multiValueHeaders: { Authorization: [V] } };
			expect(sanitize(obj)).toEqual({ multiValueHeaders: { Authorization: ["******6789"] } });
			expect(sanitize(obj, FULL)).toEqual({ multiValueHeaders: { Authorization: [MASK] } });
		});
		it("keeps empty strings and whole null, true and false strings, and masks the other elements", () => {
			const obj = { Authorization: ["", "null", "TRUE", "false", null, true, 12, "Bearer abcdefghijkl", "abcdefghijkl"] };
			expect(sanitize(obj)).toEqual({
				Authorization: ["", "null", "TRUE", "false", "*********l", "*********e", "*********2", "Bearer *******jkl", "*******jkl"]
			});
			expect(sanitize(obj, FULL)).toEqual({
				Authorization: ["", "null", "TRUE", "false", MASK, MASK, MASK, "Bearer " + MASK, MASK]
			});
		});
		it("keeps the number and order of elements when a string holds , or ]", () => {
			const obj = { Authorization: ["", "a,b]c", "Basic x,y]z123456", 7] };
			const result = sanitize(obj);
			expect(result).toEqual({ Authorization: ["", "********]c", "Basic *******456", "*********7"] });
			expect(result.Authorization).toHaveLength(4);
		});
		it("masks an x-authorization array", () => {
			const obj = { "x-authorization": ["null", "Basic abcdefghijkl"] };
			expect(sanitize(obj)).toEqual({ "x-authorization": ["null", "Basic *******jkl"] });
			expect(sanitize(obj, FULL)).toEqual({ "x-authorization": ["null", "Basic " + MASK] });
		});
		it("leaves an empty array unchanged", () => {
			expect(sanitize({ Authorization: [] })).toEqual({ Authorization: [] });
			expect(sanitize({ Authorization: [] }, FULL)).toEqual({ Authorization: [] });
		});
		it("leaves an array that holds an object unchanged, and masks the member inside the object", () => {
			const obj = { Authorization: [{ token: "abcdefghijkl" }, "Bearer abcdefghijkl"] };
			expect(sanitize(obj)).toEqual({ Authorization: [{ token: "*******jkl" }, "Bearer abcdefghijkl"] });
			expect(sanitize(obj, FULL)).toEqual({ Authorization: [{ token: MASK }, "Bearer abcdefghijkl"] });
		});
	});

	describe("member names that hold a bare pair", () => {
		const nameOf = (result) => Object.keys(result)[0];
		it("masks the member value for a name that ends in a new word", () => {
			const tail = sanitize({ "pwd=xkey": "secretvalue123" });
			expect(tail).toEqual({ "pwd=*********y": "******e123" });
			const full = sanitize({ "pwd=xkey": "secretvalue123" }, FULL);
			expect(full).toEqual({ "pwd=**********": MASK });
		});
		it("masks the member value for a name that ends in an existing word", () => {
			expect(sanitize({ "token=xkey": "secretvalue123" })).toEqual({ "token=*********y": "******e123" });
			expect(sanitize({ "token=xkey": "secretvalue123" }, FULL)).toEqual({ "token=**********": MASK });
		});
		it("keeps the old output when the end of the name holds no label", () => {
			expect(sanitize({ "token=abc": 1 })).toEqual({ "token=*********c": 1 });
			expect(sanitize({ "token=abc": 1 }, FULL)).toEqual({ "token=**********": 1 });
		});
		it("masks the member value when the end of the name is an exact label", () => {
			expect(sanitize({ "pwd=pin": "1234" })).toEqual({ "pwd=*********n": "*********4" });
			expect(sanitize({ "pwd=pin": "1234" }, FULL)).toEqual({ "pwd=**********": MASK });
		});
		it("masks an array and a number under such a name", () => {
			const arrayResult = sanitize({ "pwd=xkey": ["secretvalue123", 5] });
			expect(nameOf(arrayResult)).toBe("pwd=*********y");
			expect(arrayResult[nameOf(arrayResult)]).toEqual(["******e123", "*********5"]);
			const numberResult = sanitize({ "pwd=xkey": 123456789 });
			expect(numberResult[nameOf(numberResult)]).toBe(9999999789);
			const fullResult = sanitize({ "pwd=xkey": ["secretvalue123", 5] }, FULL);
			expect(fullResult[nameOf(fullResult)]).toEqual([MASK, MASK]);
		});
		it("masks the member value when the name holds an escaped quote", () => {
			const result = sanitize({ "pwd=x\"key": "secretvalue123" });
			expect(result).toEqual({ "pwd=********ey": "******e123" });
		});
		it("masks the member value when the name holds a second label", () => {
			expect(sanitize({ "pwd=akey=bkey": "secretvalue123" })).toEqual({ "pwd=*******key": "******e123" });
		});
		it("does not touch a neighbor when the pair is in a string value", () => {
			expect(sanitize({ a: "pwd=xkey", b: "v" })).toEqual({ a: "pwd=*********y", b: "v" });
		});
	});

	describe("cookies", () => {
		it("masks each element of a cookies array", () => {
			const obj = { cookies: ["theme=dark", "sid=" + V] };
			expect(sanitize(obj)).toEqual({ cookies: ["*******ark", "******6789"] });
			expect(sanitize(obj, FULL)).toEqual({ cookies: [MASK, MASK] });
		});
		it("masks each element of a set-cookie array", () => {
			const obj = { "set-cookie": ["sid=" + V + "; Path=/; HttpOnly"] };
			expect(sanitize(obj)).toEqual({ "set-cookie": ["******Only"] });
			expect(sanitize(obj, FULL)).toEqual({ "set-cookie": [MASK] });
		});
		it("masks a cookie member that holds several pairs whole", () => {
			const obj = { cookie: "theme=dark; sid=" + V + "; csrf=abc" };
			expect(sanitize(obj)).toEqual({ cookie: "******=abc" });
			expect(sanitize(obj, FULL)).toEqual({ cookie: MASK });
		});
		it("masks some non-secret fields and leaves booleans and null visible", () => {
			const obj = { cookieDomain: "example.com", sessionTimeout: 3600, credentialType: "basic", isSessionActive: true, sessionId: null };
			expect(sanitize(obj)).toEqual({
				cookieDomain: "*******com", sessionTimeout: 9999999990, credentialType: "********ic", isSessionActive: true, sessionId: null
			});
		});
	});
});
