import { describe, it, expect, jest, afterEach } from "@jest/globals";
import { sanitize } from "../../src/lib/tools/index.js";
import { sanitize0e61ccd } from "../helpers/sanitize-0e61ccd.mjs";

/**
 * Sanitize Oversize String Unit Tests
 *
 * Purpose: Pin the Raw-length check added by spec
 * 1-4-2-sanitize-parses-an-oversize-json-string-before (Requirements 1 to 4 and
 * 6.6 of that spec) for sanitize():
 *  - a string argument longer than 200,000 characters returns
 *    { message: "Input exceeds maximum allowed length" } without being parsed
 *    or stringified, in no options, Tail mode and Full mode
 *  - a string argument of at most 200,000 characters keeps the result of the
 *    Frozen oracle (sanitize() at 0e61ccd), including the Post-stringify check
 *  - options is not read for an oversize string, and a throwing getter still
 *    gives the Error message for a string of at most the Limit
 *  - each Length message is a new object
 *  - the return values of the documentation (123, null, a masked string, a Date)
 *  - non-string arguments keep the result of the Frozen oracle
 *  - nothing is written to the console
 *
 * Setup: no mocks except the JSON spies of test U7 and the console spies of
 * test U10, each installed inside the test that uses it. The spies keep their
 * real implementations or are silenced. All values are made up.
 *
 * Teardown: one top-level afterEach calls jest.restoreAllMocks().
 *
 * Related tests:
 * - test/utils/sanitize-value-rules-unit-tests.jest.mjs (oversize object input)
 * - test/utils/sanitize-json-string-unit-tests.jest.mjs
 * - test/utils/property/sanitize-oversize-string-property-tests.jest.mjs
 * - test/helpers/sanitize-0e61ccd.mjs (Frozen oracle)
 *
 * Known constraints:
 * - F1: SANITIZE_LABEL starts with [a-z0-9_-]{0,256} under the i flag, so a long
 *   run of letters, digits, "_" or "-" costs about 164 ms per 200,000
 *   characters to scan, against about 2 ms for ".". The filler here is "." so
 *   do not "simplify" it to a letter.
 * - F3: no existing test spies on JSON. Test U7c is a control: a short JSON
 *   string must show a JSON.parse call with that exact argument. If it fails,
 *   the spy does not see the calls sanitize() makes and U7a and U7b would be
 *   vacuous.
 */

const LIMIT = 200000;
const LENGTH_MESSAGE = { message: "Input exceeds maximum allowed length" };
const ERROR_MESSAGE = { message: "Error sanitizing object" };
const MODES = [["no options", undefined], ["Tail mode", { shouldMaskAll: false }], ["Full mode", { shouldMaskAll: true }]];

// Compact JSON string of exactly `length` characters. Filler "." is outside the Label class (F1)
const compactJson = (length) => "{\"token\":\"" + ".".repeat(length - 12) + "\"}";
const nonJson = (length) => ".".repeat(length);

afterEach(() => {
	jest.restoreAllMocks();
});

describe("sanitize() oversize string", () => {

	describe("U1: compact JSON string at the Limit", () => {
		it.each(MODES)("returns the masked value at 199,999 and 200,000 characters (%s)", (name, options) => {
			const expected = options?.shouldMaskAll ? { token: "**********" } : { token: "******...." };
			for (const length of [199999, 200000]) {
				const input = compactJson(length);
				expect(input.length).toBe(length);
				const result = sanitize(input, options);
				expect(result).toEqual(expected);
				expect(result).toEqual(sanitize0e61ccd(input, options));
			}
		});

		it.each(MODES)("returns the Length message at 200,001 characters (%s)", (name, options) => {
			const input = compactJson(200001);
			expect(input.length).toBe(LIMIT + 1);
			expect(sanitize(input, options)).toEqual(LENGTH_MESSAGE);
		});
	});

	describe("U2: non-JSON string around the Limit", () => {
		it.each(MODES)("wraps 199,988 characters as { value } and equals the Frozen oracle (%s)", (name, options) => {
			const input = nonJson(199988);
			const result = sanitize(input, options);
			expect(result).toEqual({ value: input });
			expect(result).toEqual(sanitize0e61ccd(input, options));
		});

		it.each(MODES)("returns the Length message at 199,989 to 200,001 characters (%s)", (name, options) => {
			for (const length of [199989, 199999, 200000, 200001]) {
				expect(sanitize(nonJson(length), options)).toEqual(LENGTH_MESSAGE);
			}
		});
	});

	describe("U3: oversize JSON whose compact form fits the Limit", () => {
		it.each(MODES)("U3a: returns the Length message for pretty-printed JSON (%s)", (name, options) => {
			const pretty = JSON.stringify(Array.from({ length: 5500 }, (_, i) => ({ id: i, token: "EXAMPLE-" + i })), null, 2);
			expect(pretty.length).toBeGreaterThan(LIMIT);
			expect(JSON.stringify(JSON.parse(pretty)).length).toBeLessThanOrEqual(LIMIT);
			const before = sanitize0e61ccd(pretty, options);
			expect(Array.isArray(before)).toBe(true);
			expect(before).toHaveLength(5500);
			expect(sanitize(pretty, options)).toEqual(LENGTH_MESSAGE);
		});

		it.each(MODES)("U3b: returns the Length message for padded JSON (%s)", (name, options) => {
			const padded = "{\"a\":\"b\"}" + " ".repeat(LIMIT + 1 - 9);
			expect(padded.length).toBe(LIMIT + 1);
			expect(sanitize0e61ccd(padded, options)).toEqual({ a: "b" });
			expect(sanitize(padded, options)).toEqual(LENGTH_MESSAGE);
		});

		it.each(MODES)("U3c: returns the Length message for \\uXXXX-escaped JSON (%s)", (name, options) => {
			const escaped = "{\"a\":\"" + "\\u0041".repeat(33335) + "\"}";
			expect(escaped.length).toBe(200018);
			expect(JSON.stringify(JSON.parse(escaped)).length).toBe(33343);
			expect(sanitize0e61ccd(escaped, options).a).toBe("A".repeat(33335));
			expect(sanitize(escaped, options)).toEqual(LENGTH_MESSAGE);
		});
	});

	describe("U4: growth string within the Limit", () => {
		it.each(MODES)("returns the Length message through the Post-stringify check (%s)", (name, options) => {
			const growth = "[" + Array(10000).fill("1e20").join(",") + "]";
			expect(growth.length).toBe(50001);
			expect(JSON.stringify(JSON.parse(growth)).length).toBe(220001);
			const result = sanitize(growth, options);
			expect(result).toEqual(LENGTH_MESSAGE);
			expect(result).toEqual(sanitize0e61ccd(growth, options));
		});
	});

	describe("U5: the options edge", () => {
		const throwing = {
			get shouldMaskAll() {
				throw new Error("EXAMPLE");
			}
		};

		it("U5a: returns the Length message for an oversize string with a throwing getter", () => {
			expect(() => sanitize(nonJson(200001), throwing)).not.toThrow();
			expect(sanitize(nonJson(200001), throwing)).toEqual(LENGTH_MESSAGE);
			expect(sanitize(compactJson(200001), throwing)).toEqual(LENGTH_MESSAGE);
		});

		it("U5b: returns the Error message for a string within the Limit with a throwing getter", () => {
			for (const input of ["plain text", compactJson(100)]) {
				const result = sanitize(input, throwing);
				expect(result).toEqual(ERROR_MESSAGE);
				expect(result).toEqual(sanitize0e61ccd(input, throwing));
			}
		});

		it("U5c: does not read options for an oversize string", () => {
			let reads = 0;
			const counting = {
				get shouldMaskAll() {
					reads++;
					return true;
				}
			};
			sanitize(nonJson(200001), counting);
			expect(reads).toBe(0);
			// Control: the counter works
			sanitize("plain text", counting);
			expect(reads).toBeGreaterThanOrEqual(1);
		});
	});

	describe("U6: each Length message is a new object", () => {
		it.each([
			["Raw-length path", () => nonJson(200001)],
			["Post-stringify path", () => nonJson(199989)]
		])("returns a fresh object after the caller changes the first (%s)", (name, build) => {
			const input = build();
			const first = sanitize(input);
			expect(first).toEqual(LENGTH_MESSAGE);
			first.message = "changed";
			first.extra = 1;
			const second = sanitize(input);
			expect(second).toEqual(LENGTH_MESSAGE);
			expect(second).not.toBe(first);
		});
	});

	describe("U7: an oversize string is not parsed or stringified", () => {
		const callsWith = (input, parseSpy, stringifySpy) => ({
			parsedInput: parseSpy.mock.calls.some(([arg]) => arg === input),
			stringifiedInput: stringifySpy.mock.calls.some(([arg]) =>
				arg === input ||
				(arg !== null && typeof arg === "object" && Object.getOwnPropertyDescriptor(arg, "value")?.value === input))
		});

		it.each(MODES)("U7a: does not parse or stringify an oversize JSON string (%s)", (name, options) => {
			const input = compactJson(200001);
			const parseSpy = jest.spyOn(JSON, "parse");
			const stringifySpy = jest.spyOn(JSON, "stringify");
			const result = sanitize(input, options);
			const { parsedInput, stringifiedInput } = callsWith(input, parseSpy, stringifySpy);
			expect(parsedInput).toBe(false);
			expect(stringifiedInput).toBe(false);
			expect(result).toEqual(LENGTH_MESSAGE);
		});

		it.each(MODES)("U7b: does not parse or stringify an oversize non-JSON string (%s)", (name, options) => {
			const input = nonJson(200001);
			const parseSpy = jest.spyOn(JSON, "parse");
			const stringifySpy = jest.spyOn(JSON, "stringify");
			const result = sanitize(input, options);
			const { parsedInput, stringifiedInput } = callsWith(input, parseSpy, stringifySpy);
			expect(parsedInput).toBe(false);
			expect(stringifiedInput).toBe(false);
			expect(result).toEqual(LENGTH_MESSAGE);
		});

		it("U7c: control, the spy sees the JSON.parse call for a short JSON string", () => {
			const input = "{\"a\":\"b\"}";
			const parseSpy = jest.spyOn(JSON, "parse");
			const stringifySpy = jest.spyOn(JSON, "stringify");
			sanitize(input);
			const { parsedInput } = callsWith(input, parseSpy, stringifySpy);
			expect(parsedInput).toBe(true);
		});
	});

	describe("U8: pinned return values", () => {
		it.each([
			["\"123\"", "123", 123],
			["\"null\"", "null", null],
			["a JSON string holding a token", "\"token=abcdefghijk1234\"", "token=******1234"]
		])("returns the documented value for %s", (name, input, expected) => {
			const result = sanitize(input);
			expect(result).toEqual(expected);
			expect(result).toEqual(sanitize0e61ccd(input));
		});

		it("returns an ISO string for new Date(0)", () => {
			const result = sanitize(new Date(0));
			expect(result).toBe("1970-01-01T00:00:00.000Z");
			expect(result).toEqual(sanitize0e61ccd(new Date(0)));
		});
	});

	describe("U9: non-string arguments keep the Frozen oracle result", () => {
		const circular = { name: "EXAMPLE" };
		circular.self = circular;

		const cases = [
			["empty object", () => ({})],
			["object with a token", () => ({ token: "EXAMPLE-not-a-real-token-0123456789" })],
			["array", () => [1, "a"]],
			["Date", () => new Date(0)],
			["String object", () => new String("token=abcdefghijk1234")],
			["oversize String object", () => new String(".".repeat(200001))],
			["Number object", () => new Number(7)],
			["undefined", () => undefined],
			["number", () => 5],
			["boolean", () => true],
			["null", () => null],
			["function", () => () => 1],
			["symbol", () => Symbol("s")],
			["bigint", () => 10n],
			["circular object", () => circular],
			["toJSON returning null", () => ({ toJSON() { return null; } })]
		];

		describe.each(MODES)("%s", (modeName, options) => {
			it.each(cases)("%s", (name, build) => {
				expect(sanitize(build(), options)).toEqual(sanitize0e61ccd(build(), options));
			});
		});
	});

	describe("U10: nothing is logged", () => {
		it.each(MODES)("makes no console call and returns no part of the input (%s)", (name, options) => {
			const spies = ["log", "info", "warn", "error", "debug"].map((method) => jest.spyOn(console, method).mockImplementation());
			const input = "{\"token\":\"EXAMPLE-not-a-real-token-0123456789\",\"pad\":\"" + ".".repeat(LIMIT) + "\"}";
			const result = sanitize(input, options);
			expect(result).toEqual(LENGTH_MESSAGE);
			expect(JSON.stringify(result)).not.toContain("EXAMPLE");
			for (const spy of spies) {
				expect(spy).not.toHaveBeenCalled();
			}
		});
	});
});
