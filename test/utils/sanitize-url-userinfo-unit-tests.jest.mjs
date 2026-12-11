import { describe, it, expect } from "@jest/globals";
import { sanitize } from "../../src/lib/tools/index.js";
import { sanitize1e531ef } from "../helpers/sanitize-1e531ef.mjs";
import ApiRequest from "../../src/lib/tools/ApiRequest.class.js";
/**
 * Sanitize URL User Info Unit Tests
 *
 * Purpose: Pin the URL user-info rule added by spec
 * 1-4-2-sanitize-does-not-mask-the-password-in-a-url-s for sanitize():
 *  - the user info of any scheme:// URL in any string value, whatever its key,
 *    is masked as one value up to the last "@" before the host
 *  - the scheme, "://", the "@", the host, port, path, query and fragment are kept
 *  - scheme boundaries (1 to 32 characters, start after a non-scheme character)
 *  - JSON escapes before and inside the user info, and JSON held in a string
 *  - URLs that a label rule already masks keep the output of the Frozen oracle
 *    (sanitize() at commit 1e531ef)
 *  - the request URI in ApiRequest.toObject(), which ApiRequest logs on error
 * Each case is checked in Tail mode (default) and Full mode (shouldMaskAll).
 *
 * Setup: none. All values are made-up documentation values. sanitize() is pure,
 * so no mocks are needed. ApiRequest is only constructed; send() is never
 * called, so there is no network call.
 *
 * Teardown: none.
 *
 * Related tests:
 * - test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs
 * - test/utils/sanitize-credential-labels-unit-tests.jest.mjs (label rules)
 * - test/utils/sanitize-value-rules-unit-tests.jest.mjs (value rules)
 * - test/utils/sanitize-performance-tests.jest.mjs
 * - test/helpers/sanitize-1e531ef.mjs (Frozen oracle)
 */
const MASK = "**********";
const FULL = { shouldMaskAll: true };
/**
 * Assert the Tail and the Full output of sanitize() for a value under the
 * non-label key "u".
 */
const expectBothModes = (value, tail, full) => {
	expect(sanitize({ u: value })).toEqual({ u: tail });
	expect(sanitize({ u: value }, FULL)).toEqual({ u: full });
};
/**
 * Assert that a sanitize() result survives a JSON round trip.
 */
const expectParses = (result) => {
	expect(() => JSON.parse(JSON.stringify(result))).not.toThrow();
};
describe("sanitize() URL user info", () => {
	describe("any key, any scheme", () => {
		it("masks the user info of databaseUrl from the issue", () => {
			const obj = { databaseUrl: "postgres://app:EXAMPLE-pw@db.example.com:5432/app" };
			expect(sanitize(obj)).toEqual({ databaseUrl: "postgres://******E-pw@db.example.com:5432/app" });
			expect(sanitize(obj, FULL)).toEqual({ databaseUrl: "postgres://" + MASK + "@db.example.com:5432/app" });
		});
		it("masks the user info of endpoint from the issue", () => {
			const obj = { endpoint: "https://jane:EXAMPLE-pass@api.example.com/v1" };
			expect(sanitize(obj)).toEqual({ endpoint: "https://******pass@api.example.com/v1" });
			expect(sanitize(obj, FULL)).toEqual({ endpoint: "https://" + MASK + "@api.example.com/v1" });
		});
		it.each([
			["postgresql", "postgresql://u:EXAMPLEpw@h/db", "postgresql://*******Epw@h/db", "postgresql://" + MASK + "@h/db"],
			["mongodb+srv", "mongodb+srv://u:EXAMPLEpw@cluster0.example.net/db", "mongodb+srv://*******Epw@cluster0.example.net/db", "mongodb+srv://" + MASK + "@cluster0.example.net/db"],
			["redis with an empty user", "redis://:EXAMPLEpw@cache.example.com:6379", "redis://*******Epw@cache.example.com:6379", "redis://" + MASK + "@cache.example.com:6379"],
			["rediss", "rediss://default:EXAMPLEpw@h:6380", "rediss://******LEpw@h:6380", "rediss://" + MASK + "@h:6380"],
			["amqps", "amqps://u:EXAMPLEpw@mq.example.com/vh", "amqps://*******Epw@mq.example.com/vh", "amqps://" + MASK + "@mq.example.com/vh"],
			["HTTPS upper case", "HTTPS://U:EXAMPLEpw@H/", "HTTPS://*******Epw@H/", "HTTPS://" + MASK + "@H/"],
			["free text around the URL", "see https://u:EXAMPLEpw@h/x for details", "see https://*******Epw@h/x for details", "see https://" + MASK + "@h/x for details"]
		])("%s: masks the user info in both modes", (name, value, tail, full) => {
			expectBothModes(value, tail, full);
		});
	});
	describe("scheme boundaries", () => {
		it("starts the scheme after the : of jdbc:postgresql://", () => {
			expectBothModes(
				"jdbc:postgresql://u:EXAMPLEpw@h:5432/db",
				"jdbc:postgresql://*******Epw@h:5432/db",
				"jdbc:postgresql://" + MASK + "@h:5432/db"
			);
		});
		it("masks the user info after a 32-character scheme", () => {
			const scheme = "a".repeat(32);
			expectBothModes(scheme + "://u:EXAMPLEpw@h/", scheme + "://*******Epw@h/", scheme + "://" + MASK + "@h/");
		});
		it("leaves a 33-character scheme unchanged", () => {
			const value = "x".repeat(33) + "://u:EXAMPLEpw@h/";
			expectBothModes(value, value, value);
		});
		it("leaves text with no :// unchanged", () => {
			expectBothModes("no scheme u:p@h", "no scheme u:p@h", "no scheme u:p@h");
		});
	});
	describe("after a JSON escape", () => {
		it.each([
			["\\n", "\n"],
			["\\r", "\r"],
			["\\t", "\t"]
		])("masks the user info of a URL after %s", (name, escape) => {
			expectBothModes(
				"line1" + escape + "https://u:EXAMPLEpw@h/",
				"line1" + escape + "https://*******Epw@h/",
				"line1" + escape + "https://" + MASK + "@h/"
			);
		});
	});
	describe("where the user info ends", () => {
		it("ends the user info at the last @ and keeps the host", () => {
			expectBothModes("https://u:p@ss@host/x", "https://********ss@host/x", "https://" + MASK + "@host/x");
		});
		it.each([
			["\\u0001", "https://u:EXAMPLEp\u0001w@h/", "https://*********w@h/"],
			["\\b", "https://u:EXAMPLE\b@h/", "https://*******E\b@h/"],
			["\\\\", "https://u:EX\\AM\\PLE@h/", "https://*******PLE@h/"]
		])("consumes the %s escape inside the user info as one unit, and the result parses", (name, value, tail) => {
			expectBothModes(value, tail, "https://" + MASK + "@h/");
			expectParses(sanitize({ u: value }));
			expectParses(sanitize({ u: value }, FULL));
		});
	});
	describe("no user info", () => {
		it.each([
			["https://host/a@b"],
			["https://example.com/?next=mailto:a@b"],
			["https://example.com"],
			["https://@host/"]
		])("leaves %s unchanged in both modes", (value) => {
			expectBothModes(value, value, value);
		});
	});
	describe("what is masked", () => {
		it("gives the outputs of Requirement 2.3 exactly", () => {
			expectBothModes(
				"postgres://app:EXAMPLE-pw@db.example.com:5432/app",
				"postgres://******E-pw@db.example.com:5432/app",
				"postgres://**********@db.example.com:5432/app"
			);
		});
		it("copies the scheme, @, host, port, path, query and fragment unchanged", () => {
			expectBothModes(
				"https://u:EXAMPLEpw@host.example.com:8443/p/a?q=1#frag@x",
				"https://*******Epw@host.example.com:8443/p/a?q=1#frag@x",
				"https://" + MASK + "@host.example.com:8443/p/a?q=1#frag@x"
			);
		});
		it.each([
			["a token used as the user name", "https://ghp_EXAMPLE123456@github.com/o/r.git", "https://******3456@github.com/o/r.git", "https://" + MASK + "@github.com/o/r.git"],
			["a user info that ends in :", "https://user:@host/", "https://********r:@host/", "https://" + MASK + "@host/"],
			[": in the password", "https://u:p:q@host/", "https://********:q@host/", "https://" + MASK + "@host/"],
			["a percent-encoded @ in the password", "https://u:p%40ss@host/", "https://********ss@host/", "https://" + MASK + "@host/"]
		])("masks %s as one value", (name, value, tail, full) => {
			expectBothModes(value, tail, full);
		});
		it("masks the user info of each URL in one value", () => {
			expectBothModes(
				"a https://u1:EXAMPLEpw1@h1/ b postgres://u2:EXAMPLEpw2@h2/ c",
				"a https://******Epw1@h1/ b postgres://******Epw2@h2/ c",
				"a https://" + MASK + "@h1/ b postgres://" + MASK + "@h2/ c"
			);
		});
		it("masks both the user info and a labelled query value", () => {
			expectBothModes(
				"https://jane:EXAMPLE-pass@api.example.com/v1?token=EXAMPLE-value-0123456789",
				"https://******pass@api.example.com/v1?token=******6789",
				"https://" + MASK + "@api.example.com/v1?token=" + MASK
			);
		});
		it("masks both the user info and a label pair after the @", () => {
			expectBothModes(
				"https://u:EXAMPLEpw@host:key=1/",
				"https://*******Epw@host:key=*********/",
				"https://" + MASK + "@host:key=" + MASK
			);
		});
		it("masks example.com,a in https://example.com,a@b.com (accepted over-masking)", () => {
			// Requirement 2.9: the authority holds an @, so the text before it is
			// masked as user info. This over-masking is accepted and pinned here.
			expectBothModes("https://example.com,a@b.com", "https://******om,a@b.com", "https://" + MASK + "@b.com");
		});
	});
	describe("label rules keep precedence", () => {
		it("masks a URL under a label key by the member string rule", () => {
			const obj = { tokenUrl: "https://u:EXAMPLEpw@h/" };
			expect(sanitize(obj)).toEqual({ tokenUrl: "******w@h/" });
			expect(sanitize(obj, FULL)).toEqual({ tokenUrl: MASK });
			expect(sanitize(obj, FULL)).toEqual(sanitize1e531ef(obj, FULL));
		});
		it.each([
			["https://apikey:EXAMPLEsecret@api.example.com/v1/path", "https://apikey:******path"],
			["https://x-access-token:ghp_EXAMPLE123@github.com/o/r.git", "https://x-access-token:******.git"],
			["https://u:x&key=v@host/p", "https://u:x&key=********/p"],
			["tokenstore://u:EXAMPLEpw@host/x", "tokenstore:******st/x"],
			["foo+token://u:EXAMPLEpw@host/x", "foo+token:******st/x"],
			["https://pass:EXAMPLEsecret@host/x", "https://pass:******st/x"],
			["a.token://u:EXAMPLEpw@h/x", "a.token:******@h/x"]
		])("%s gives the output of the label rules", (value, tail) => {
			const obj = { u: value };
			expect(sanitize(obj)).toEqual({ u: tail });
			expect(sanitize(obj, FULL)).toEqual(sanitize1e531ef(obj, FULL));
		});
		it.each([
			["a URL in a tokens array", { tokens: ["https://u:EXAMPLEpw@h/"] }],
			["an Authorization value holding a URL", { Authorization: "Basic https://u:EXAMPLEpw@h" }]
		])("%s gives the output of the Frozen oracle in both modes", (name, obj) => {
			for (const options of [undefined, FULL]) {
				expect(sanitize(obj, options)).toEqual(sanitize1e531ef(obj, options));
			}
		});
	});
	describe("JSON held in a string", () => {
		it("masks the user info of a URL inside JSON held in a string", () => {
			const obj = { body: JSON.stringify({ db: "postgres://u:EXAMPLEpw@h/x" }) };
			const tail = sanitize(obj);
			const full = sanitize(obj, FULL);
			expect(tail).toEqual({ body: "{\"db\":\"postgres://*******Epw@h/x\"}" });
			expect(full).toEqual({ body: "{\"db\":\"postgres://" + MASK + "@h/x\"}" });
			expectParses(tail);
			expectParses(full);
		});
		it("ends the user info at an escaped quote, so the url and email members are unchanged", () => {
			const body = JSON.stringify({ url: "https://example.com", email: "a@b.com" });
			const tail = sanitize({ body });
			const full = sanitize({ body }, FULL);
			expect(tail).toEqual({ body });
			expect(full).toEqual({ body });
			expectParses(tail);
			expectParses(full);
		});
		it("leaves a user info with a literal \" unchanged (documented gap)", () => {
			const value = "https://u:pa\"ss@h/";
			expectBothModes(value, value, value);
			expectParses(sanitize({ u: value }));
			expectParses(sanitize({ u: value }, FULL));
		});
		it.each([
			["a kept tail that starts inside the escape is starred", "https://u:EXAMPLE\u0001@h/", "https://" + MASK + "@h/"],
			["a kept tail after the escape is kept", "https://u:EXAMPLEp\u0001w@h/", "https://*********w@h/"]
		])("\\u0001 in the user info: %s, and the result parses", (name, value, tail) => {
			expectBothModes(value, tail, "https://" + MASK + "@h/");
			expectParses(sanitize({ u: value }));
			expectParses(sanitize({ u: value }, FULL));
		});
	});
	describe("ApiRequest", () => {
		it("masks the user info of request.uri in toObject() and keeps the host and path", () => {
			// send() is never called, so there is no network call
			const obj = new ApiRequest({ uri: "https://jane:EXAMPLEpw@api.example.com/v1/x" }).toObject();
			expect(sanitize(obj).request.uri).toBe("https://******LEpw@api.example.com/v1/x");
			expect(sanitize(obj, FULL).request.uri).toBe("https://" + MASK + "@api.example.com/v1/x");
		});
	});
});
