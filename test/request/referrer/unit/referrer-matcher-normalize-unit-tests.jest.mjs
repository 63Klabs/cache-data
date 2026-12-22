/**
 * Test: ReferrerMatcher.normalizeEntries()
 *
 * Purpose: Verify how an allow-list is normalized once per init() call: arrays,
 * strings and non-arrays, trimming and lowercasing, leading-dot entries, IDN and
 * IPv4/IPv6 normalization, ignored entries and their warnings, the one-time
 * warning memo, and that the input is never modified.
 *
 * Setup:
 * - Spy on DebugAndLog.warn (the same object the matcher requires)
 *
 * Teardown:
 * - Restore every spy
 *
 * Known Issues:
 * - The warning memo lives for the module instance, so every value that is
 *   expected to warn appears exactly once in this file as an ignored value.
 *
 * Related Tests:
 * - test/request/referrer/unit/referrer-matcher-match-unit-tests.jest.mjs
 *
 * Validates: Requirements 1.6.1, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9
 */
import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";

const ReferrerMatcher = (await import("../../../../src/lib/utils/ReferrerMatcher.class.js")).default;
const DebugAndLog = (await import("../../../../src/lib/tools/DebugAndLog.class.js")).default;

const ENTRY_SUFFIX = "Use a bare hostname such as example.com, or a leading dot such as .example.com for subdomains only.";

const REASON_NOT_A_STRING = "it is not a string";
const REASON_NOT_BARE = "it is not a bare hostname";
const REASON_WILDCARD = "only an entry that is exactly * is the wildcard";
const REASON_IP_DOT = "a leading dot cannot be used with an IP address";

/**
 * Build the exact warning text for an ignored entry.
 *
 * @param {number} index - Position of the item in the allow-list
 * @param {string} reason - Fixed reason phrase
 * @returns {string} The expected message
 */
function entryWarning(index, reason) {
	return `ClientRequest.init(): referrers[${index}] is ignored because ${reason}. ${ENTRY_SUFFIX}`;
}

describe("ReferrerMatcher.normalizeEntries()", () => {
	let warnSpy;

	beforeEach(() => {
		warnSpy = jest.spyOn(DebugAndLog, "warn").mockImplementation(() => {});
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe("valid entries", () => {
		it("gives one entry for a bare hostname", () => {
			const result = ReferrerMatcher.normalizeEntries(["example.com"]);
			expect(result.hasWildcard).toBe(false);
			expect(result.entries).toEqual([
				{ hostname: "example.com", suffix: ".example.com", isSubdomainsOnly: false, isIpLiteral: false }
			]);
			expect(warnSpy).not.toHaveBeenCalled();
		});

		it("trims and lowercases an entry", () => {
			const result = ReferrerMatcher.normalizeEntries(["  Example.COM "]);
			expect(result.entries).toHaveLength(1);
			expect(result.entries[0].hostname).toBe("example.com");
			expect(warnSpy).not.toHaveBeenCalled();
		});

		it("gives a subdomains-only entry for a leading dot", () => {
			const result = ReferrerMatcher.normalizeEntries([".example.com"]);
			expect(result.entries).toEqual([
				{ hostname: "example.com", suffix: ".example.com", isSubdomainsOnly: true, isIpLiteral: false }
			]);
			expect(warnSpy).not.toHaveBeenCalled();
		});

		it("sets hasWildcard for the exact string *", () => {
			const result = ReferrerMatcher.normalizeEntries(["*"]);
			expect(result.hasWildcard).toBe(true);
			expect(result.entries).toHaveLength(0);
			expect(warnSpy).not.toHaveBeenCalled();
		});

		it("sets hasWildcard and keeps the other entries", () => {
			const result = ReferrerMatcher.normalizeEntries(["*", "example.com"]);
			expect(result.hasWildcard).toBe(true);
			expect(result.entries).toHaveLength(1);
			expect(result.entries[0].hostname).toBe("example.com");
		});

		it("converts a Unicode entry to punycode", () => {
			const result = ReferrerMatcher.normalizeEntries(["bücher.example"]);
			expect(result.entries).toHaveLength(1);
			expect(result.entries[0].hostname).toBe("xn--bcher-kva.example");
			expect(result.entries[0].isIpLiteral).toBe(false);
		});

		it("converts IPv4 shorthand to dotted decimal and marks it an IP literal", () => {
			const result = ReferrerMatcher.normalizeEntries(["127.1"]);
			expect(result.entries).toHaveLength(1);
			expect(result.entries[0].hostname).toBe("127.0.0.1");
			expect(result.entries[0].isIpLiteral).toBe(true);
			expect(result.entries[0].isSubdomainsOnly).toBe(false);
		});

		it("converts an expanded IPv6 literal to its compressed bracketed form", () => {
			const result = ReferrerMatcher.normalizeEntries(["[0:0:0:0:0:0:0:1]"]);
			expect(result.entries).toHaveLength(1);
			expect(result.entries[0].hostname).toBe("[::1]");
			expect(result.entries[0].isIpLiteral).toBe(true);
		});

		it("reads 0.0.1 as the IP literal 0.0.0.1", () => {
			const result = ReferrerMatcher.normalizeEntries(["0.0.1"]);
			expect(result.entries).toHaveLength(1);
			expect(result.entries[0].hostname).toBe("0.0.0.1");
			expect(result.entries[0].isIpLiteral).toBe(true);
		});

		it("accepts underscores and hyphens in labels", () => {
			const result = ReferrerMatcher.normalizeEntries(["my_app-1.example.net"]);
			expect(result.entries).toHaveLength(1);
			expect(result.entries[0].hostname).toBe("my_app-1.example.net");
		});

		it("keeps duplicates", () => {
			const result = ReferrerMatcher.normalizeEntries(["example.com", "example.com"]);
			expect(result.entries).toHaveLength(2);
		});
	});

	describe("empty items", () => {
		it("drops empty and whitespace-only items without a warning", () => {
			const result = ReferrerMatcher.normalizeEntries(["", "   "]);
			expect(result.entries).toHaveLength(0);
			expect(result.hasWildcard).toBe(false);
			expect(warnSpy).not.toHaveBeenCalled();
		});

		it("gives no entries for an empty array", () => {
			const result = ReferrerMatcher.normalizeEntries([]);
			expect(result.entries).toHaveLength(0);
			expect(result.hasWildcard).toBe(false);
			expect(warnSpy).not.toHaveBeenCalled();
		});
	});

	describe("ignored items", () => {
		// Each value is used once in this file. The memo is per distinct value for the module instance.
		const ignoredCases = [
			["number 42", 42, REASON_NOT_A_STRING],
			["null", null, REASON_NOT_A_STRING],
			["an object", {}, REASON_NOT_A_STRING],
			["a padded wildcard", " * ", REASON_WILDCARD],
			["a *. prefix", "*.example.com", REASON_NOT_BARE],
			["a scheme", "https://example.com", REASON_NOT_BARE],
			["a path", "example.com/path", REASON_NOT_BARE],
			["a port", "example.com:443", REASON_NOT_BARE],
			["user info", "user@example.com", REASON_NOT_BARE],
			["a percent escape", "ex%61mple.com", REASON_NOT_BARE],
			["a tab inside", "exa\tmple.com", REASON_NOT_BARE],
			["an empty label", "a..b", REASON_NOT_BARE],
			["a trailing dot", "example.com.", REASON_NOT_BARE],
			["a 64-character label", "a".repeat(64) + ".example.org", REASON_NOT_BARE],
			["an unclosed bracket", "[::1", REASON_NOT_BARE],
			["a lone dot", ".", REASON_NOT_BARE],
			["a leading dot on an IPv4 address", ".127.0.0.1", REASON_IP_DOT],
			["a leading dot on an IPv6 address", ".[::1]", REASON_IP_DOT]
		];

		it.each(ignoredCases)("ignores %s with one warning naming its index and the reason", (label, item, reason) => {
			const result = ReferrerMatcher.normalizeEntries(["example.com", item]);

			expect(result.entries).toHaveLength(1);
			expect(result.entries[0].hostname).toBe("example.com");
			expect(result.hasWildcard).toBe(false);
			expect(warnSpy).toHaveBeenCalledTimes(1);
			// The exact message names referrers[1] and the reason, so it cannot hold the item's text
			expect(warnSpy.mock.calls[0][0]).toBe(entryWarning(1, reason));
		});

		it("keeps an ignored item's text out of the warning", () => {
			const secretLooking = "https://leak-check-host.example.org:8443/path?token=abc";
			ReferrerMatcher.normalizeEntries([secretLooking]);

			expect(warnSpy).toHaveBeenCalledTimes(1);
			const message = String(warnSpy.mock.calls[0][0]);
			expect(message).toContain("referrers[0]");
			expect(message).not.toContain("leak-check-host");
			expect(message).not.toContain("token");
			expect(message).not.toContain("8443");
		});

		it("does not ignore a valid entry beside ignored ones", () => {
			const result = ReferrerMatcher.normalizeEntries(["ftp://mixed-one.example.net", "good.example.net", "mixed-two.example.net:81"]);
			expect(result.entries.map((entry) => entry.hostname)).toEqual(["good.example.net"]);
			expect(warnSpy).toHaveBeenCalledTimes(2);
			expect(warnSpy.mock.calls[0][0]).toBe(entryWarning(0, REASON_NOT_BARE));
			expect(warnSpy.mock.calls[1][0]).toBe(entryWarning(2, REASON_NOT_BARE));
		});
	});

	describe("string allow-list", () => {
		it("reads a string as a one-item list and warns once that it should be an array", () => {
			const result = ReferrerMatcher.normalizeEntries("example.com");

			expect(result.hasWildcard).toBe(false);
			expect(result.entries).toHaveLength(1);
			expect(result.entries[0].hostname).toBe("example.com");
			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(warnSpy.mock.calls[0][0]).toBe("ClientRequest.init(): referrers should be an array of hostnames. The string given is read as a one-item list.");
		});

		it("warns for the list and again for an ignored item when the string is not a bare hostname", () => {
			const result = ReferrerMatcher.normalizeEntries("https://string-list.example.org");

			expect(result.entries).toHaveLength(0);
			expect(warnSpy).toHaveBeenCalledTimes(2);
			expect(warnSpy.mock.calls[0][0]).toContain("should be an array of hostnames");
			expect(warnSpy.mock.calls[1][0]).toBe(entryWarning(0, REASON_NOT_BARE));
		});

		it("reads the string * as the wildcard", () => {
			const result = ReferrerMatcher.normalizeEntries("*");
			expect(result.hasWildcard).toBe(true);
			expect(result.entries).toHaveLength(0);
			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(warnSpy.mock.calls[0][0]).toContain("should be an array of hostnames");
		});

		it("warns about the same string only once across calls", () => {
			ReferrerMatcher.normalizeEntries("repeat-string.example.net");
			ReferrerMatcher.normalizeEntries("repeat-string.example.net");
			ReferrerMatcher.normalizeEntries("repeat-string.example.net");
			expect(warnSpy).toHaveBeenCalledTimes(1);
		});
	});

	describe("non-array, non-string allow-list", () => {
		const nonArrayCases = [
			["null", null, "null"],
			["undefined", undefined, "undefined"],
			["a number", 42, "number"],
			["an object", {}, "object"],
			["a Map", new Map(), "object"]
		];

		it.each(nonArrayCases)("gives no entries for %s and warns once with the type", (label, value, type) => {
			const result = ReferrerMatcher.normalizeEntries(value);

			expect(result.hasWildcard).toBe(false);
			expect(result.entries).toHaveLength(0);
			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(warnSpy.mock.calls[0][0]).toBe(`ClientRequest.init(): referrers is not an array (received ${type}). Every referrer will be rejected. Pass an array of hostnames, or ['*'] to allow every referrer.`);
		});

		it("warns once per distinct primitive and once per distinct object", () => {
			const sameObject = { distinct: true };
			ReferrerMatcher.normalizeEntries(true);
			ReferrerMatcher.normalizeEntries(true);
			ReferrerMatcher.normalizeEntries(sameObject);
			ReferrerMatcher.normalizeEntries(sameObject);
			expect(warnSpy).toHaveBeenCalledTimes(2);
		});
	});

	describe("one-time warnings", () => {
		it("warns once for the same ignored item in five calls, and once more for a distinct item", () => {
			for (let i = 0; i < 5; i++) {
				ReferrerMatcher.normalizeEntries(["memo-one.example.com:8081"]);
			}
			expect(warnSpy).toHaveBeenCalledTimes(1);

			ReferrerMatcher.normalizeEntries(["memo-one.example.com:8081", "memo-two.example.com:8082"]);
			expect(warnSpy).toHaveBeenCalledTimes(2);
			expect(warnSpy.mock.calls[1][0]).toBe(entryWarning(1, REASON_NOT_BARE));
		});
	});

	describe("input and result immutability", () => {
		it("accepts a frozen array and leaves it unchanged", () => {
			const input = Object.freeze(["Frozen.Example.com", " .sub.example.net "]);
			const before = [...input];

			const result = ReferrerMatcher.normalizeEntries(input);

			expect(result.entries.map((entry) => entry.hostname)).toEqual(["frozen.example.com", "sub.example.net"]);
			expect([...input]).toEqual(before);
		});

		it("returns a frozen result with frozen entries", () => {
			const result = ReferrerMatcher.normalizeEntries(["example.com", ".example.net"]);

			expect(Object.isFrozen(result)).toBe(true);
			expect(Object.isFrozen(result.entries)).toBe(true);
			for (const entry of result.entries) {
				expect(Object.isFrozen(entry)).toBe(true);
			}
		});

		it("returns a frozen empty result for a non-array", () => {
			const result = ReferrerMatcher.normalizeEntries(undefined);
			expect(Object.isFrozen(result)).toBe(true);
			expect(Object.isFrozen(result.entries)).toBe(true);
		});
	});
});
