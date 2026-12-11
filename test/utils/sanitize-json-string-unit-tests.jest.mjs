import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import { sanitize } from "../../src/lib/tools/index.js";
import { sanitize6adcff3 } from "../helpers/sanitize-6adcff3.mjs";
/**
 * Sanitize JSON String Unit Tests
 *
 * Purpose: Pin the masking of JSON held in a string value added by spec
 * 1-4-2-sanitize-does-not-mask-a-secret-inside-a-json for sanitize():
 *  - a string value that holds a JSON object or array (a Candidate) is parsed
 *    and masked with the same rules and mode as a top-level object
 *  - up to 3 Levels of such strings are followed; Level 4 keeps today's output
 *  - a Candidate with nothing masked keeps its text byte for byte; one with
 *    something masked is written as compact canonical JSON
 *  - a Bare pair inside a parsed Candidate ends at the end of its own string
 *  - a match that covers a whole Candidate, and strings that are not
 *    Candidates, keep the output of the Frozen oracle (sanitize() at 6adcff3)
 *  - the Skip test and the Candidate budget of 1,000 per call
 *  - per-string fallback on errors, with nothing logged
 *  - Object.prototype is never changed
 *  - the Tail-mode tail of a URL user info inside a body (Requirement 11.5)
 * Each case is checked in Tail mode (default) and Full mode (shouldMaskAll).
 *
 * Setup: none. All values are made-up documentation values. sanitize() is pure,
 * so no mocks are needed, except the console spies of the "errors" block,
 * which only record calls.
 *
 * Teardown: jest.restoreAllMocks() after each test of the "errors" block.
 *
 * Related tests:
 * - test/utils/property/sanitize-json-string-property-tests.jest.mjs
 * - test/utils/sanitize-url-userinfo-unit-tests.jest.mjs (URL user-info rule)
 * - test/utils/sanitize-credential-labels-unit-tests.jest.mjs (label rules)
 * - test/utils/sanitize-value-rules-unit-tests.jest.mjs (value rules)
 * - test/utils/sanitize-performance-tests.jest.mjs
 * - test/helpers/sanitize-6adcff3.mjs (Frozen oracle)
 */
const MASK = "**********";
const FULL = { shouldMaskAll: true };
const MAX_INPUT_LENGTH = 200000;
const TOKEN_VALUE = "EXAMPLE-value-0123456789";
const TOKEN_TEXT = JSON.stringify({ token: TOKEN_VALUE });
const TOKEN_TAIL = "{\"token\":\"******6789\"}";
const TOKEN_FULL = "{\"token\":\"" + MASK + "\"}";
/**
 * Wrap a JSON text in `levels - 1` further JSON string values, so that the
 * returned text, used as a body, puts `text` at the given Level.
 */
const nestAt = (text, levels) => {
	let result = text;
	for (let i = 1; i < levels; i++) {
		result = JSON.stringify({ inner: result });
	}
	return result;
};
/**
 * Decode a body built by nestAt() down to the innermost text.
 */
const decodeNested = (body, levels) => {
	let result = body;
	for (let i = 1; i < levels; i++) {
		result = JSON.parse(result).inner;
	}
	return result;
};
/**
 * Assert that the input is below the 200,000-character limit, so that the
 * case reaches the masking code.
 */
const expectBelowLimit = (input) => {
	expect(JSON.stringify(input).length).toBeLessThan(MAX_INPUT_LENGTH);
};
describe("sanitize() JSON held in a string value", () => {
	describe("the issue example", () => {
		it("masks a token inside event.body (Requirement 1.4)", () => {
			const input = { body: TOKEN_TEXT };
			const tail = sanitize(input);
			const full = sanitize(input, FULL);
			expect(tail).toEqual({ body: TOKEN_TAIL });
			expect(full).toEqual({ body: TOKEN_FULL });
			// Requirement 1.9: the body stays a string
			expect(typeof tail.body).toBe("string");
			expect(typeof full.body).toBe("string");
		});
		it("masks the token of the issue's example", () => {
			const input = { body: JSON.stringify({ token: "abcdefghijklmnop0123456789" }) };
			expect(sanitize(input)).toEqual({ body: TOKEN_TAIL });
			expect(sanitize(input, FULL)).toEqual({ body: TOKEN_FULL });
		});
	});
	describe("every rule inside a body", () => {
		const member = {
			Authorization: "Bearer EXAMPLE-value-0123456789",
			tokens: ["EXAMPLE-a-123456", 42],
			pin: 1234,
			password: "EXAMPLE-pw-0123",
			otp: "123456",
			db: "postgres://app:EXAMPLE-pw@db.example.com:5432/app"
		};
		const input = { body: JSON.stringify(member) };
		it("gives the Level 0 output of each rule in Tail mode", () => {
			const result = sanitize(input);
			expect(result.body).toBe(JSON.stringify(sanitize(member)));
			expect(result.body).toBe("{\"Authorization\":\"Bearer ******6789\",\"tokens\":[\"******3456\",\"*********2\"],\"pin\":9999999994,\"password\":\"******0123\",\"otp\":\"********56\",\"db\":\"postgres://******E-pw@db.example.com:5432/app\"}");
		});
		it("gives the Level 0 output of each rule in Full mode", () => {
			const result = sanitize(input, FULL);
			expect(result.body).toBe(JSON.stringify(sanitize(member, FULL)));
			expect(result.body).toBe("{\"Authorization\":\"Bearer " + MASK + "\",\"tokens\":[\"" + MASK + "\",\"" + MASK + "\"],\"pin\":9999999999,\"password\":\"" + MASK + "\",\"otp\":\"" + MASK + "\",\"db\":\"postgres://" + MASK + "@db.example.com:5432/app\"}");
		});
	});
	describe("top-level JSON string argument", () => {
		it("masks a body inside a JSON string argument (Requirement 1.6)", () => {
			const input = JSON.stringify({ body: TOKEN_TEXT });
			expect(sanitize(input)).toEqual({ body: TOKEN_TAIL });
			expect(sanitize(input, FULL)).toEqual({ body: TOKEN_FULL });
		});
	});
	describe("not a Candidate", () => {
		it("gives JSON inside free text the oracle output (Requirement 1.7)", () => {
			const input = { m: "failed: {\"token\":\"EXAMPLE-value-0123456789\"}" };
			expect(sanitize(input)).toEqual(sanitize6adcff3(input));
			expect(sanitize(input, FULL)).toEqual(sanitize6adcff3(input, FULL));
		});
		it("gives a member name that holds JSON text the oracle output (Requirement 6.10)", () => {
			const input = { [TOKEN_TEXT]: "x" };
			expect(sanitize(input)).toEqual(sanitize6adcff3(input));
			expect(sanitize(input, FULL)).toEqual(sanitize6adcff3(input, FULL));
		});
	});
	describe("invalid JSON", () => {
		it("gives a body with no closing brace the oracle output (Requirement 1.8)", () => {
			const input = { body: "{\"token\":\"EXAMPLE-value-0123456789\"" };
			expect(sanitize(input)).toEqual(sanitize6adcff3(input));
			expect(sanitize(input, FULL)).toEqual(sanitize6adcff3(input, FULL));
		});
	});
	describe("leading JSON whitespace", () => {
		it("treats a body with whitespace before { as a Candidate (Requirement 1.10)", () => {
			const input = { body: " \n{\"token\":\"EXAMPLE-value-0123456789\"}" };
			expect(sanitize(input)).toEqual({ body: TOKEN_TAIL });
			expect(sanitize(input, FULL)).toEqual({ body: TOKEN_FULL });
		});
	});
	describe("Levels", () => {
		it("masks the apiKey inside an SNS Message inside an SQS body (Requirement 2.4)", () => {
			const input = {
				Records: [{
					messageId: "m-0001",
					body: JSON.stringify({
						Type: "Notification",
						MessageId: "n-0001",
						Message: JSON.stringify({ apiKey: TOKEN_VALUE })
					})
				}]
			};
			const tail = sanitize(input);
			const full = sanitize(input, FULL);
			expect(typeof tail.Records[0].body).toBe("string");
			expect(JSON.parse(tail.Records[0].body).Message).toBe("{\"apiKey\":\"******6789\"}");
			expect(JSON.parse(full.Records[0].body).Message).toBe("{\"apiKey\":\"" + MASK + "\"}");
		});
		it("masks a token at Level 3 (Requirement 2.5)", () => {
			const input = { body: nestAt(TOKEN_TEXT, 3) };
			expect(decodeNested(sanitize(input).body, 3)).toBe(TOKEN_TAIL);
			expect(decodeNested(sanitize(input, FULL).body, 3)).toBe(TOKEN_FULL);
		});
		it("gives a token at Level 4 the oracle output (Requirements 2.2, 2.6)", () => {
			const input = { body: nestAt(TOKEN_TEXT, 4) };
			expect(sanitize(input)).toEqual(sanitize6adcff3(input));
			expect(sanitize(input, FULL)).toEqual(sanitize6adcff3(input, FULL));
		});
	});
	describe("output text", () => {
		it("keeps a body with nothing masked byte for byte (Requirements 3.1, 3.3)", () => {
			const input = { body: "{\n  \"name\": \"caf\\u00e9\",\n  \"keyCount\": true\n}" };
			expect(sanitize(input)).toEqual(input);
			expect(sanitize(input, FULL)).toEqual(input);
		});
		it("writes a pretty-printed body with a token as compact JSON (Requirement 3.4)", () => {
			const input = { body: JSON.stringify({ token: TOKEN_VALUE }, null, 2) };
			const tail = sanitize(input);
			const full = sanitize(input, FULL);
			expect(tail).toEqual({ body: TOKEN_TAIL });
			expect(full).toEqual({ body: TOKEN_FULL });
			expect(() => JSON.parse(tail.body)).not.toThrow();
			expect(() => JSON.parse(full.body)).not.toThrow();
		});
		it("writes \\u00e9 as é in a masked body (Requirement 3.5)", () => {
			const input = { body: "{\"name\":\"caf\\u00e9\",\"token\":\"EXAMPLE-value-0123456789\"}" };
			const tail = sanitize(input);
			const full = sanitize(input, FULL);
			expect(tail).toEqual({ body: "{\"name\":\"café\",\"token\":\"******6789\"}" });
			expect(full).toEqual({ body: "{\"name\":\"café\",\"token\":\"" + MASK + "\"}" });
			expect(() => JSON.parse(tail.body)).not.toThrow();
			expect(() => JSON.parse(full.body)).not.toThrow();
		});
		it("keeps a body whose last duplicate member has nothing to mask (Requirement 3.6)", () => {
			const input = { body: "{\"token\":\"EXAMPLE-value-0123456789\",\"token\":null}" };
			expect(sanitize(input)).toEqual(input);
			expect(sanitize(input, FULL)).toEqual(input);
			expect(sanitize(input)).toEqual(sanitize6adcff3(input));
			expect(sanitize(input, FULL)).toEqual(sanitize6adcff3(input, FULL));
		});
	});
	describe("a Bare pair ends at its own string", () => {
		it("keeps the members after a Bare pair (Requirement 4.2)", () => {
			const input = { body: JSON.stringify({ q: "token=EXAMPLEab", x: "plain", y: "keep" }) };
			const tail = sanitize(input);
			const full = sanitize(input, FULL);
			expect(tail).toEqual({ body: "{\"q\":\"token=*******Eab\",\"x\":\"plain\",\"y\":\"keep\"}" });
			expect(full).toEqual({ body: "{\"q\":\"token=" + MASK + "\",\"x\":\"plain\",\"y\":\"keep\"}" });
			expect(() => JSON.parse(tail.body)).not.toThrow();
			expect(() => JSON.parse(full.body)).not.toThrow();
		});
		it("keeps a body whose Bare pair value is empty", () => {
			const input = { body: JSON.stringify({ q: "a=1&token=", x: "plain" }) };
			expect(sanitize(input)).toEqual(input);
			expect(sanitize(input, FULL)).toEqual(input);
			expect(() => JSON.parse(sanitize(input).body)).not.toThrow();
			expect(() => JSON.parse(sanitize(input, FULL).body)).not.toThrow();
		});
		it("keeps a body whose Bare pair value is a literal", () => {
			const input = { body: JSON.stringify({ q: "token=null", x: "plain" }) };
			expect(sanitize(input)).toEqual(input);
			expect(sanitize(input, FULL)).toEqual(input);
			expect(() => JSON.parse(sanitize(input).body)).not.toThrow();
			expect(() => JSON.parse(sanitize(input, FULL).body)).not.toThrow();
		});
	});
	describe("covering match", () => {
		it("masks a label member that holds JSON as one value (Requirement 5.4)", () => {
			const input = { tokenPayload: JSON.stringify({ password: "EXAMPLE-pw-0123" }) };
			expect(sanitize(input, FULL)).toEqual({ tokenPayload: MASK });
			expect(sanitize(input)).toEqual(sanitize6adcff3(input));
		});
		it("gives a Secret array element that holds JSON the oracle output (Requirement 5.3)", () => {
			const input = { tokens: [JSON.stringify({ a: 1 }), "x"] };
			expect(sanitize(input)).toEqual(sanitize6adcff3(input));
			expect(sanitize(input, FULL)).toEqual(sanitize6adcff3(input, FULL));
		});
		it("gives an Authorization member that holds JSON the oracle output (Requirement 5.3)", () => {
			const input = { Authorization: TOKEN_TEXT };
			expect(sanitize(input)).toEqual(sanitize6adcff3(input));
			expect(sanitize(input, FULL)).toEqual(sanitize6adcff3(input, FULL));
		});
	});
	describe("masked once", () => {
		it("masks a URL user info inside a body once (Requirement 5.5)", () => {
			const input = { body: JSON.stringify({ u: "see https://u:EXAMPLEpw@h/x" }) };
			expect(JSON.parse(sanitize(input).body).u).toBe("see https://*******Epw@h/x");
			expect(JSON.parse(sanitize(input, FULL).body).u).toBe("see https://" + MASK + "@h/x");
		});
	});
	describe("Skip test and budget", () => {
		const tokenItems = (count) => Array.from({ length: count }, () => TOKEN_TEXT);
		it("masks 1,000 Level 1 token Candidates (Requirement 6.5)", () => {
			const input = { items: tokenItems(1000) };
			expectBelowLimit(input);
			expect(sanitize(input).items).toEqual(Array.from({ length: 1000 }, () => TOKEN_TAIL));
			expect(sanitize(input, FULL).items).toEqual(Array.from({ length: 1000 }, () => TOKEN_FULL));
		});
		it("masks the first 1,000 of 1,001 and gives the last the oracle output (Requirement 6.6)", () => {
			const input = { items: tokenItems(1001) };
			expectBelowLimit(input);
			const tail = sanitize(input).items;
			const full = sanitize(input, FULL).items;
			expect(tail[1000]).toBe(sanitize6adcff3(input).items[1000]);
			expect(full[1000]).toBe(sanitize6adcff3(input, FULL).items[1000]);
			expect(tail.slice(0, 1000)).toEqual(Array.from({ length: 1000 }, () => TOKEN_TAIL));
			expect(full.slice(0, 1000)).toEqual(Array.from({ length: 1000 }, () => TOKEN_FULL));
		});
		it("spends a unit on each Candidate whose parse fails (Requirements 6.3, 6.7)", () => {
			const input = { items: [...Array.from({ length: 1000 }, () => "{\"key\""), TOKEN_TEXT] };
			expectBelowLimit(input);
			expect(sanitize(input).items[1000]).toBe(sanitize6adcff3(input).items[1000]);
			expect(sanitize(input, FULL).items[1000]).toBe(sanitize6adcff3(input, FULL).items[1000]);
		});
		it("spends a unit on each Candidate with nothing masked (Requirements 6.3, 6.7)", () => {
			const input = { items: [...Array.from({ length: 1000 }, () => JSON.stringify({ keyCount: true })), TOKEN_TEXT] };
			expectBelowLimit(input);
			expect(sanitize(input).items[1000]).toBe(sanitize6adcff3(input).items[1000]);
			expect(sanitize(input, FULL).items[1000]).toBe(sanitize6adcff3(input, FULL).items[1000]);
		});
		it("spends no unit on Candidates that pass the Skip test (Requirements 6.1, 6.8)", () => {
			const skipped = Array.from({ length: 3000 }, () => JSON.stringify({ a: 1 }));
			const input = { items: [...skipped, ...tokenItems(1000)] };
			expectBelowLimit(input);
			const tail = sanitize(input).items;
			const full = sanitize(input, FULL).items;
			expect(tail.slice(0, 3000)).toEqual(skipped);
			expect(full.slice(0, 3000)).toEqual(skipped);
			expect(tail.slice(3000)).toEqual(Array.from({ length: 1000 }, () => TOKEN_TAIL));
			expect(full.slice(3000)).toEqual(Array.from({ length: 1000 }, () => TOKEN_FULL));
		});
		it("starts the next call with the full budget (Requirement 6.12)", () => {
			const exhausting = { items: tokenItems(1001) };
			const input = { items: tokenItems(1000) };
			expectBelowLimit(exhausting);
			expectBelowLimit(input);
			sanitize(exhausting);
			expect(sanitize(input).items).toEqual(Array.from({ length: 1000 }, () => TOKEN_TAIL));
			sanitize(exhausting, FULL);
			expect(sanitize(input, FULL).items).toEqual(Array.from({ length: 1000 }, () => TOKEN_FULL));
		});
		it("gives units to Level 1 Candidates before Level 2 Candidates (Requirements 6.11, 6.14)", () => {
			const input = {
				body: JSON.stringify(tokenItems(1000)),
				upstreamResponse: TOKEN_TEXT
			};
			expectBelowLimit(input);
			const tail = sanitize(input);
			const full = sanitize(input, FULL);
			expect(tail.upstreamResponse).toBe(TOKEN_TAIL);
			expect(full.upstreamResponse).toBe(TOKEN_FULL);
			// body and upstreamResponse use 2 units, so 998 Level 2 strings are masked, in order
			const tailBody = JSON.parse(tail.body);
			const fullBody = JSON.parse(full.body);
			expect(tailBody.slice(0, 998)).toEqual(Array.from({ length: 998 }, () => TOKEN_TAIL));
			expect(fullBody.slice(0, 998)).toEqual(Array.from({ length: 998 }, () => TOKEN_FULL));
			expect(tailBody.slice(998)).toEqual([TOKEN_TEXT, TOKEN_TEXT]);
			expect(fullBody.slice(998)).toEqual([TOKEN_TEXT, TOKEN_TEXT]);
		});
	});
	describe("errors", () => {
		let spies = [];
		beforeEach(() => {
			spies = ["log", "error", "warn", "info"].map((name) => jest.spyOn(console, name).mockImplementation(() => {}));
		});
		afterEach(() => {
			jest.restoreAllMocks();
		});
		const expectNoConsoleCall = () => {
			for (const spy of spies) {
				expect(spy).not.toHaveBeenCalled();
			}
		};
		it("gives a body that JSON.stringify() cannot write back the oracle output (Requirements 7.1, 7.2)", () => {
			const input = { body: "[".repeat(10000) + "\"token\"" + "]".repeat(10000) };
			const tail = sanitize(input);
			const full = sanitize(input, FULL);
			expect(tail).toEqual(sanitize6adcff3(input));
			expect(full).toEqual(sanitize6adcff3(input, FULL));
			expect(tail).not.toEqual({ message: "Error sanitizing object" });
			expect(full).not.toEqual({ message: "Error sanitizing object" });
			expectNoConsoleCall();
		});
		it("returns the error object for a circular object, as before (Requirements 7.3, 7.5)", () => {
			const input = { body: TOKEN_TEXT };
			input.self = input;
			expect(() => sanitize(input)).not.toThrow();
			expect(sanitize(input)).toEqual({ message: "Error sanitizing object" });
			expect(sanitize(input, FULL)).toEqual({ message: "Error sanitizing object" });
			expect(sanitize6adcff3(input)).toEqual({ message: "Error sanitizing object" });
			expectNoConsoleCall();
		});
		it("returns the error object for a BigInt, as before (Requirements 7.3, 7.5)", () => {
			const input = { body: TOKEN_TEXT, n: BigInt(1) };
			expect(() => sanitize(input)).not.toThrow();
			expect(sanitize(input)).toEqual({ message: "Error sanitizing object" });
			expect(sanitize(input, FULL)).toEqual({ message: "Error sanitizing object" });
			expect(sanitize6adcff3(input)).toEqual({ message: "Error sanitizing object" });
			expectNoConsoleCall();
		});
		it("returns the length message for input over 200,000 characters (Requirement 7.4)", () => {
			const input = { body: JSON.stringify({ token: "EXAMPLE-" + "a".repeat(MAX_INPUT_LENGTH) }) };
			expect(JSON.stringify(input).length).toBeGreaterThan(MAX_INPUT_LENGTH);
			expect(sanitize(input)).toEqual({ message: "Input exceeds maximum allowed length" });
			expect(sanitize(input, FULL)).toEqual({ message: "Input exceeds maximum allowed length" });
			expectNoConsoleCall();
		});
	});
	describe("prototype", () => {
		// Written by hand: an object literal with a __proto__ member sets the prototype instead
		const input = { body: "{\"__proto__\":{\"polluted\":\"yes\"},\"constructor\":{\"prototype\":{\"polluted\":\"yes\"}},\"token\":\"EXAMPLE-value-0123456789\"}" };
		it("leaves Object.prototype unchanged (Requirement 8.9)", () => {
			const before = Object.getOwnPropertyNames(Object.prototype);
			const tail = sanitize(input);
			const full = sanitize(input, FULL);
			expect(Object.getOwnPropertyNames(Object.prototype)).toEqual(before);
			expect(({}).polluted).toBeUndefined();
			expect(Object.prototype.hasOwnProperty.call(JSON.parse(tail.body), "__proto__")).toBe(true);
			expect(Object.prototype.hasOwnProperty.call(JSON.parse(full.body), "__proto__")).toBe(true);
		});
		it("masks the token of a body with __proto__ and constructor members", () => {
			expect(JSON.parse(sanitize(input).body).token).toBe("******6789");
			expect(JSON.parse(sanitize(input, FULL).body).token).toBe(MASK);
			expect(({}).polluted).toBeUndefined();
		});
	});
	describe("Tail-mode tail", () => {
		const db = { db: "postgres://app:EXAMPLEpw12\\@db.example.com/x" };
		const input = { body: JSON.stringify(db) };
		it("gives the URL user info inside a body its Level 0 tail (Requirement 11.5)", () => {
			const result = sanitize(input);
			expect(result.body).toBe(JSON.stringify(sanitize(db)));
			expect(JSON.parse(result.body).db).toBe("postgres://******12\\@db.example.com/x");
			// The Frozen oracle masked the escaped text and kept only the backslash
			expect(JSON.parse(sanitize6adcff3(input).body).db).toBe("postgres://******\\@db.example.com/x");
		});
		it("gives the Full mask in Full mode, as the Frozen oracle does (Requirement 11.5)", () => {
			const result = sanitize(input, FULL);
			expect(result).toEqual(sanitize6adcff3(input, FULL));
			expect(JSON.parse(result.body).db).toBe("postgres://" + MASK + "@db.example.com/x");
		});
	});
});
