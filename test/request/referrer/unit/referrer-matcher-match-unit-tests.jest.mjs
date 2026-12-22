/**
 * Test: ReferrerMatcher parsing, matching and header helpers
 *
 * Purpose: Verify the matcher on its own, with no ClientRequest: parseReferrer(),
 * isAllowed(), allowOriginFor(), accessControlAllowOrigin() with stub objects,
 * setAllowOriginHeader(), appendVaryOrigin() and the no-throw guarantee.
 *
 * Setup:
 * - DebugAndLog.warn is spied on with an empty implementation, because
 *   normalizeEntries() logs warnings for ignored entries.
 *
 * Teardown:
 * - jest.restoreAllMocks() in afterEach.
 *
 * Related Tests:
 * - test/request/referrer/unit/referrer-matcher-normalize-unit-tests.jest.mjs
 * - test/request/referrer/property/referrer-matcher-property-tests.jest.mjs
 */
import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";

const ReferrerMatcher = (await import("../../../../src/lib/utils/ReferrerMatcher.class.js")).default;
const DebugAndLog = (await import("../../../../src/lib/tools/DebugAndLog.class.js")).default;

/**
 * Check a referrer string against an allow-list through the matcher only.
 *
 * @param {string} referrer - The stored referrer
 * @param {Array<string>} list - The allow-list
 * @returns {boolean} true when the matcher accepts the referrer
 */
const isAccepted = (referrer, list) => {
	const { entries } = ReferrerMatcher.normalizeEntries(list);
	return ReferrerMatcher.isAllowed(ReferrerMatcher.parseReferrer(referrer), entries);
};

/**
 * Build a stub request that is accepted and carries the given referrer.
 *
 * @param {*} referrer - Value returned by getClientReferrer()
 * @param {*} [decision=true] - Value returned by isAuthorizedReferrer()
 * @returns {{isAuthorizedReferrer: function(): *, getClientReferrer: function(): *}} The stub
 */
const stubRequest = (referrer, decision = true) => ({
	isAuthorizedReferrer: () => decision,
	getClientReferrer: () => referrer
});

describe("ReferrerMatcher matching", () => {

	beforeEach(() => {
		jest.spyOn(DebugAndLog, "warn").mockImplementation(() => {});
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe("the five rows of Requirement 4.9 with [\"example.com\"]", () => {
		const list = ["example.com"];

		it("accepts the bare hostname", () => {
			expect(isAccepted("https://example.com/page", list)).toBe(true);
		});

		it("accepts a subdomain", () => {
			expect(isAccepted("https://api.example.com/x", list)).toBe(true);
		});

		it("rejects a look-alike with a prefix glued to the entry", () => {
			expect(isAccepted("https://evilexample.com/x", list)).toBe(false);
		});

		it("rejects notexample.com", () => {
			expect(isAccepted("https://notexample.com", list)).toBe(false);
		});

		it("rejects the entry used as a label of another domain", () => {
			expect(isAccepted("https://example.com.evil.net/x", list)).toBe(false);
		});
	});

	describe("ports, case and trailing dot", () => {
		const list = ["example.com"];

		it("ignores a non-default port", () => {
			expect(isAccepted("https://example.com:8443/x", list)).toBe(true);
		});

		it("ignores port 80 on http", () => {
			expect(isAccepted("http://example.com:80/", list)).toBe(true);
		});

		it("ignores letter case of the referrer", () => {
			expect(isAccepted("https://EXAMPLE.COM/x", list)).toBe(true);
		});

		it("ignores letter case of the entry", () => {
			expect(isAccepted("https://example.com/x", ["EXAMPLE.Com"])).toBe(true);
		});

		it("rejects a hostname with a trailing dot", () => {
			expect(isAccepted("https://example.com./x", list)).toBe(false);
		});
	});

	describe("leading-dot entries", () => {
		const list = [".example.com"];

		it("rejects the bare hostname", () => {
			expect(isAccepted("https://example.com/", list)).toBe(false);
		});

		it("accepts a subdomain", () => {
			expect(isAccepted("https://a.example.com/", list)).toBe(true);
		});

		it("rejects a look-alike", () => {
			expect(isAccepted("https://evilexample.com/", list)).toBe(false);
		});
	});

	describe("IP literals", () => {
		it("matches an identical IPv4 entry", () => {
			expect(isAccepted("http://127.0.0.1/", ["127.0.0.1"])).toBe(true);
		});

		it("matches an IPv4 referrer written in short form", () => {
			expect(isAccepted("http://127.1/", ["127.0.0.1"])).toBe(true);
		});

		it("does not match an IPv4 address by its trailing octets", () => {
			expect(isAccepted("http://127.0.0.1/", ["0.0.1"])).toBe(false);
		});

		it("matches an IPv6 entry against the expanded form of the referrer", () => {
			expect(isAccepted("http://[0:0:0:0:0:0:0:1]:3000/", ["[::1]"])).toBe(true);
		});

		it("does not match an IP hostname with a domain entry", () => {
			expect(isAccepted("http://127.0.0.1/", ["example.com"])).toBe(false);
			expect(isAccepted("http://127.0.0.1/", ["0.1"])).toBe(false);
		});

		it("does not match a domain hostname with an IP entry", () => {
			expect(isAccepted("https://example.com/", ["127.0.0.1"])).toBe(false);
		});
	});

	describe("internationalized hostnames", () => {
		it("matches the punycode referrer and the Unicode referrer", () => {
			const list = ["bücher.example"];
			expect(isAccepted("https://xn--bcher-kva.example/", list)).toBe(true);
			expect(isAccepted("https://bücher.example/", list)).toBe(true);
		});
	});

	describe("isAllowed() with empty or invalid input", () => {
		it("rejects every referrer when there are no entries", () => {
			const parsed = ReferrerMatcher.parseReferrer("https://example.com/");
			expect(ReferrerMatcher.isAllowed(parsed, [])).toBe(false);
		});

		it("rejects a null referrer", () => {
			const { entries } = ReferrerMatcher.normalizeEntries(["example.com"]);
			expect(ReferrerMatcher.isAllowed(null, entries)).toBe(false);
		});

		it("rejects when entries is not an array", () => {
			const parsed = ReferrerMatcher.parseReferrer("https://example.com/");
			expect(ReferrerMatcher.isAllowed(parsed, null)).toBe(false);
			expect(ReferrerMatcher.isAllowed(parsed, "example.com")).toBe(false);
		});
	});

	describe("parseReferrer()", () => {
		it.each([
			["null", null],
			["undefined", undefined],
			["an empty string", ""],
			["a number", 42],
			["an object", {}],
			["the string null", "null"],
			["a string without a scheme", "example.com"],
			["an ftp URL", "ftp://example.com/"],
			["a javascript URL", "javascript:alert(1)"],
			["a file URL", "file:///etc/passwd"]
		])("returns null for %s", (_label, value) => {
			expect(ReferrerMatcher.parseReferrer(value)).toBeNull();
		});

		it("parses the parts the matcher uses and freezes the result", () => {
			const parsed = ReferrerMatcher.parseReferrer("https://EXAMPLE.com:8443/page?a=1#frag");
			expect(parsed).toEqual({
				scheme: "https:",
				hostname: "example.com",
				host: "example.com:8443",
				isIpLiteral: false
			});
			expect(Object.isFrozen(parsed)).toBe(true);
		});

		it("flags IP literals", () => {
			expect(ReferrerMatcher.parseReferrer("http://127.1/").isIpLiteral).toBe(true);
			expect(ReferrerMatcher.parseReferrer("http://[::1]/").isIpLiteral).toBe(true);
		});

		it("reads the host after user info and fragment tricks as evil.net, which example.com rejects", () => {
			const withFragment = ReferrerMatcher.parseReferrer("https://user@evil.net#@example.com");
			expect(withFragment.hostname).toBe("evil.net");
			expect(isAccepted("https://user@evil.net#@example.com", ["example.com"])).toBe(false);
		});

		it("reads the host after a backslash as evil.net, which example.com rejects", () => {
			const withBackslash = ReferrerMatcher.parseReferrer("https://evil.net\\example.com");
			expect(withBackslash.hostname).toBe("evil.net");
			expect(isAccepted("https://evil.net\\example.com", ["example.com"])).toBe(false);
		});
	});

	describe("allowOriginFor()", () => {
		it.each([
			["https://example.com/x", "https://example.com"],
			["https://example.com:443/", "https://example.com"],
			["https://example.com:8443/", "https://example.com:8443"],
			["http://localhost:3000/", "http://localhost:3000"],
			["http://app.localhost/", "http://app.localhost"],
			["http://127.1:8080/", "http://127.0.0.1:8080"],
			["http://[0:0:0:0:0:0:0:1]/", "http://[::1]"],
			["http://example.com/", null],
			["http://[::ffff:127.0.0.1]/", null]
		])("%s gives %p", (referrer, expected) => {
			expect(ReferrerMatcher.allowOriginFor(ReferrerMatcher.parseReferrer(referrer))).toBe(expected);
		});

		it("gives no user info, path, query or fragment in the value", () => {
			const value = ReferrerMatcher.allowOriginFor(ReferrerMatcher.parseReferrer("https://user:pw@example.com/path?q=1#f"));
			expect(value).toBe("https://example.com");
		});

		it("returns null for a null or non-object parsed referrer", () => {
			expect(ReferrerMatcher.allowOriginFor(null)).toBeNull();
			expect(ReferrerMatcher.allowOriginFor("https://example.com")).toBeNull();
		});
	});

	describe("accessControlAllowOrigin() with stub objects", () => {
		it("returns the origin for an accepted request", () => {
			expect(ReferrerMatcher.accessControlAllowOrigin(stubRequest("https://api.example.com/x"))).toBe("https://api.example.com");
		});

		it("returns null for null and for an object without isAuthorizedReferrer()", () => {
			expect(ReferrerMatcher.accessControlAllowOrigin(null)).toBeNull();
			expect(ReferrerMatcher.accessControlAllowOrigin({})).toBeNull();
		});

		it("returns null when isAuthorizedReferrer() returns false", () => {
			expect(ReferrerMatcher.accessControlAllowOrigin(stubRequest("https://example.com/", false))).toBeNull();
		});

		it("returns null when isAuthorizedReferrer() returns a truthy non-boolean", () => {
			expect(ReferrerMatcher.accessControlAllowOrigin(stubRequest("https://example.com/", "yes"))).toBeNull();
		});

		it("returns null when isAuthorizedReferrer() throws", () => {
			const throwing = {
				isAuthorizedReferrer: () => { throw new Error("boom"); },
				getClientReferrer: () => "https://example.com/"
			};
			expect(ReferrerMatcher.accessControlAllowOrigin(throwing)).toBeNull();
		});

		it("returns null for an accepted request whose referrer does not parse", () => {
			expect(ReferrerMatcher.accessControlAllowOrigin(stubRequest("null"))).toBeNull();
			expect(ReferrerMatcher.accessControlAllowOrigin(stubRequest(null))).toBeNull();
		});

		it("returns null for an accepted request with an http referrer on a non-loopback host", () => {
			expect(ReferrerMatcher.accessControlAllowOrigin(stubRequest("http://example.com/"))).toBeNull();
		});
	});

	describe("setAllowOriginHeader()", () => {
		it("removes keys in any letter case and sets the given name for a string value", () => {
			const headers = {
				"Access-Control-Allow-Origin": "*",
				"ACCESS-CONTROL-ALLOW-ORIGIN": "*",
				"access-control-allow-origin": "*",
				"content-type": "text/plain"
			};
			ReferrerMatcher.setAllowOriginHeader(headers, "access-control-allow-origin", "https://example.com");
			expect(headers).toEqual({
				"content-type": "text/plain",
				"access-control-allow-origin": "https://example.com"
			});
		});

		it("leaves the header absent for a null value", () => {
			const headers = { "Access-Control-Allow-Origin": "*" };
			ReferrerMatcher.setAllowOriginHeader(headers, "Access-Control-Allow-Origin", null);
			expect(headers).toEqual({});
		});

		it("leaves the header absent for a value that is not a string", () => {
			const headers = {};
			ReferrerMatcher.setAllowOriginHeader(headers, "access-control-allow-origin", 42);
			expect(headers).toEqual({});
		});

		it("uses the key name the caller passes", () => {
			const headers = {};
			ReferrerMatcher.setAllowOriginHeader(headers, "Access-Control-Allow-Origin", "https://example.com");
			expect(Object.keys(headers)).toEqual(["Access-Control-Allow-Origin"]);
		});

		it("does nothing when headers is not an object", () => {
			expect(() => ReferrerMatcher.setAllowOriginHeader(null, "a", "b")).not.toThrow();
			expect(() => ReferrerMatcher.setAllowOriginHeader("text", "a", "b")).not.toThrow();
		});
	});

	describe("appendVaryOrigin()", () => {
		it("adds Origin when there is no vary header", () => {
			const headers = {};
			ReferrerMatcher.appendVaryOrigin(headers);
			expect(headers).toEqual({ vary: "Origin" });
		});

		it("appends Origin to Accept-Encoding", () => {
			const headers = { vary: "Accept-Encoding" };
			ReferrerMatcher.appendVaryOrigin(headers);
			expect(headers.vary).toBe("Accept-Encoding, Origin");
		});

		it("keeps a value that already lists origin", () => {
			const headers = { vary: "accept-encoding, origin" };
			ReferrerMatcher.appendVaryOrigin(headers);
			expect(headers.vary).toBe("accept-encoding, origin");
		});

		it("keeps a value that is only ORIGIN", () => {
			const headers = { vary: "ORIGIN" };
			ReferrerMatcher.appendVaryOrigin(headers);
			expect(headers.vary).toBe("ORIGIN");
		});

		it("sets Origin for an empty value", () => {
			const headers = { vary: "  " };
			ReferrerMatcher.appendVaryOrigin(headers);
			expect(headers.vary).toBe("Origin");
		});

		it("keeps the letter case of the existing key", () => {
			const headers = { Vary: "Accept-Encoding" };
			ReferrerMatcher.appendVaryOrigin(headers);
			expect(headers).toEqual({ Vary: "Accept-Encoding, Origin" });
		});

		it("is idempotent over three calls", () => {
			const headers = { vary: "Accept-Encoding" };
			ReferrerMatcher.appendVaryOrigin(headers);
			ReferrerMatcher.appendVaryOrigin(headers);
			ReferrerMatcher.appendVaryOrigin(headers);
			expect(headers.vary).toBe("Accept-Encoding, Origin");
		});

		it("does nothing when headers is not an object", () => {
			expect(() => ReferrerMatcher.appendVaryOrigin(null)).not.toThrow();
			expect(() => ReferrerMatcher.appendVaryOrigin(undefined)).not.toThrow();
		});
	});

	describe("no method throws for any input (Requirement 1.5)", () => {
		const inputs = [
			["null", null],
			["undefined", undefined],
			["a number", 42],
			["NaN", NaN],
			["an empty object", {}],
			["an object with odd members", { hostname: 1, host: {}, scheme: [], isIpLiteral: "x", isAuthorizedReferrer: 1, getClientReferrer: 2 }],
			["an array", []],
			["an array with non-string items", [1, null, {}, [], undefined]],
			["a Symbol", Symbol("probe")],
			["a function", () => {}]
		];

		it.each(inputs)("handles %s", (_label, value) => {
			expect(() => ReferrerMatcher.normalizeEntries(value)).not.toThrow();
			expect(() => ReferrerMatcher.parseReferrer(value)).not.toThrow();
			expect(() => ReferrerMatcher.getParsedReferrer(value)).not.toThrow();
			expect(() => ReferrerMatcher.isAllowed(value, value)).not.toThrow();
			expect(() => ReferrerMatcher.isAllowed(ReferrerMatcher.parseReferrer("https://example.com/"), [value])).not.toThrow();
			expect(() => ReferrerMatcher.isIpLiteral(value)).not.toThrow();
			expect(() => ReferrerMatcher.isLoopbackHost(value)).not.toThrow();
			expect(() => ReferrerMatcher.allowOriginFor(value)).not.toThrow();
			expect(() => ReferrerMatcher.isClientRequestLike(value)).not.toThrow();
			expect(() => ReferrerMatcher.accessControlAllowOrigin(value)).not.toThrow();
			expect(() => ReferrerMatcher.setAllowOriginHeader(value, value, value)).not.toThrow();
			expect(() => ReferrerMatcher.appendVaryOrigin(value)).not.toThrow();
		});

		it("returns the documented fail-closed values for hostile input", () => {
			expect(ReferrerMatcher.parseReferrer(Symbol("probe"))).toBeNull();
			expect(ReferrerMatcher.isAllowed(Symbol("probe"), [])).toBe(false);
			expect(ReferrerMatcher.accessControlAllowOrigin(Symbol("probe"))).toBeNull();
			expect(ReferrerMatcher.isIpLiteral(Symbol("probe"))).toBe(false);
			expect(ReferrerMatcher.isLoopbackHost(42)).toBe(false);
		});
	});
});
