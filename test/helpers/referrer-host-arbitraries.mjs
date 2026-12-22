/**
 * Shared fast-check arbitraries for the referrer allow-list property tests.
 *
 * Every hostname these arbitraries produce is valid by construction. No
 * generator is filtered on the matcher (`ReferrerMatcher`), because the
 * properties that consume them assert the matcher's verdict, and a filter on
 * that verdict would make those properties vacuous. The premise the generators
 * rely on is a parser property, not a matcher property: every draw of
 * `entryHostArb`, `subdomainHostArb` and `lookAlikeHostArb` satisfies
 * `new URL("https://" + h + "/").hostname === h && isIP(h) === 0`. That
 * premise is asserted in the property file of task 2.6
 * (`test/request/referrer/property/referrer-matcher-property-tests.jest.mjs`).
 *
 * These arbitraries are deliberately not registered in `AUDITED_ARBITRARIES`
 * (`test/helpers/parameter-key-arbitraries.mjs`), because that would change an
 * existing test file.
 *
 * Not a test file: the name ends in `.mjs` rather than `.jest.mjs`, so Jest's
 * `testMatch` does not collect it as a suite.
 *
 * @module test/helpers/referrer-host-arbitraries
 * @see .kiro/specs/1-4-2-referrer-allow-list-uses-a-string-suffix-match-so/design.md "Arbitraries"
 */
import fc from "fast-check";

/**
 * A single hostname label of 1 to 21 characters. It starts with `q`, so it
 * never begins `xn--` and is never all digits.
 *
 * @type {import("fast-check").Arbitrary<string>}
 */
export const labelArb = fc.stringMatching(/^[a-z0-9-]{0,20}$/).map((s) => "q" + s);

/**
 * A top-level label of 2 to 10 letters. Letters only, so a hostname ending
 * with it is never parsed as an IPv4 address.
 *
 * @type {import("fast-check").Arbitrary<string>}
 */
export const tldArb = fc.stringMatching(/^[a-z]{2,10}$/);

/**
 * An allow-list entry host: 0 to 3 labels followed by one top-level label,
 * joined with `.`.
 *
 * @type {import("fast-check").Arbitrary<string>}
 */
export const entryHostArb = fc
	.tuple(fc.array(labelArb, { minLength: 0, maxLength: 3 }), tldArb)
	.map(([labels, tld]) => [...labels, tld].join("."));

/**
 * A prefix of 1 to 4 labels joined with `.`. Labels are non-empty, so the
 * prefix never ends with `.`.
 *
 * @type {import("fast-check").Arbitrary<string>}
 */
export const prefixArb = fc
	.array(labelArb, { minLength: 1, maxLength: 4 })
	.map((labels) => labels.join("."));

/**
 * A real subdomain of an entry: `host` is `prefix + "." + entry`.
 *
 * @type {import("fast-check").Arbitrary<{entry: string, host: string}>}
 */
export const subdomainHostArb = fc
	.tuple(prefixArb, entryHostArb)
	.map(([prefix, entry]) => ({ entry, host: prefix + "." + entry }));

/**
 * A look-alike of an entry: `host` is `prefix + entry` with no `.` between
 * them, so it ends with the entry as a string but is not a subdomain of it.
 *
 * @type {import("fast-check").Arbitrary<{entry: string, host: string}>}
 */
export const lookAlikeHostArb = fc
	.tuple(prefixArb, entryHostArb)
	.map(([prefix, entry]) => ({ entry, host: prefix + entry }));

/**
 * A TCP port number.
 *
 * @type {import("fast-check").Arbitrary<number>}
 */
export const portArb = fc.integer({ min: 1, max: 65535 });

/**
 * An arbitrary that uppercases a generated subset of the characters of `host`.
 *
 * @param {string} host Hostname to produce case variants of
 * @returns {import("fast-check").Arbitrary<string>} A string equal to `host` ignoring case
 * @example
 * fc.assert(fc.property(caseVariant("example.com"), (v) => v.toLowerCase() === "example.com"));
 */
export const caseVariant = (host) =>
	fc
		.array(fc.boolean(), { minLength: host.length, maxLength: host.length })
		.map((flags) => [...host].map((ch, i) => (flags[i] ? ch.toUpperCase() : ch)).join(""));
