import { describe, it, expect, jest } from "@jest/globals";
import { sanitize } from "../../src/lib/tools/index.js";
// Added by spec 1-4-2-sanitize-let-an-application-add-its-own-label for the describe at the caps
import { beforeEach, afterEach } from "@jest/globals";
// >! Loaded with a catch so that, before SanitizeLabels.class.js exists, this file still loads
const SanitizeLabelsModule = await import("../../src/lib/utils/SanitizeLabels.class.js").catch(() => null);
const SanitizeLabels = (SanitizeLabelsModule === null) ? null : SanitizeLabelsModule.default;

/**
 * Sanitize Performance Tests
 *
 * Purpose: Show that sanitize() time grows linearly with input size on the
 * hostile inputs listed in PLAN.md Section 8 (spec
 * 1-4-2-sanitize-masks-only-part-of-a-secret-value, Requirement 10.4):
 * "key" followed by 250 "a" repeated, `token="` repeated, and `key=` repeated.
 * Spec 1-4-2-sanitize-does-not-mask-common-credential-labels (Requirement 8.3)
 * adds cases for the longer word list (partial words such as "passwor"), the
 * exact-label rule ("pinpinpi", "&pin="), the Authorization-family name
 * ("x-authorizatio", an array of strings that end in "authorizatio") and member
 * names that hold a bare pair ("pwd=" then a long run).
 * Spec 1-4-2-sanitize-does-not-mask-the-password-in-a-url-s (Requirement 6.3)
 * adds cases for the URL user-info rule: "a://" then a long run with no "@",
 * a run of ":", a run of "@" and a run of JSON backslash pairs; a long letter
 * run before "://"; "a://x" and "a://key:" repeated; "a://apikey:" then a long
 * run, repeated (a label rule takes precedence, so every URL is dropped); and
 * "a://x@" repeated (every URL is accepted).
 * Spec 1-4-2-sanitize-does-not-mask-a-secret-inside-a-json (Requirements 10.3
 * and 10.7) adds cases for string values that hold JSON: many JSON strings
 * with a label word and many with no label word (skipped); many strings that
 * fail to parse; one large JSON string; nesting at the Depth limit; one string
 * value and many string values that hold a run of JSON whitespace, each with
 * and without a "{" after the run; JSON strings with a token past the
 * Candidate budget; and number literals that grow when made canonical ("1e20"
 * repeated in one body).
 * Spec 1-4-2-sanitize-let-an-application-add-its-own-label (Requirements 10.1
 * to 10.3) adds six cases with both Label variables at the caps, 50 words of 64
 * label characters each in CACHE_DATA_SANITIZE_LABELS and in
 * CACHE_DATA_SANITIZE_EXACT_LABELS: a long run of label characters; a custom
 * word minus its last character, repeated; "&" plus a custom word plus "=",
 * repeated; 250 label characters before a custom word, repeated; a custom exact
 * word then a label character, repeated; and many JSON strings that each hold a
 * custom word. The words share a long prefix with the "a" runs, a costly pairing
 * for the scan (that spec's design.md F2). Their describe sets both variables in
 * its beforeEach, before the measured calls, and restores or deletes them in its
 * afterEach. The cases above are unchanged and are meant to run with both
 * variables unset.
 * Doubling the input must take less than four times as long. The assertion is
 * a ratio of two timings taken on the same machine, with no absolute time
 * bound, so a slow shared CI runner does not fail it.
 *
 * Method: one warm-up call per size. The warm-up time sets the number of calls
 * per sample (up to 20, so a sample is not a sub-millisecond reading, and 1 for
 * an input that takes 20 ms or more) and the number of samples (5, or 3 when a
 * single call takes over 100 ms, so an input that is slow on an older
 * implementation does not run for many minutes). The median sample time is used.
 *
 * Setup: none. Inputs are built in the tests and are all under the 200,000
 * character limit, which is asserted before timing.
 *
 * Teardown: none.
 *
 * Related tests:
 * - test/utils/sanitize-value-rules-unit-tests.jest.mjs
 * - test/utils/property/sanitize-property-tests.jest.mjs
 */

jest.setTimeout(60000);

const MAX_LENGTH = 200000;
const MAX_RATIO = 4;

const nowMs = () => Number(process.hrtime.bigint()) / 1e6;

/**
 * Median time in milliseconds of one sanitize() call on an input.
 * @param {Object} input Object to sanitize
 * @returns {number} Median milliseconds per call
 */
const medianTimePerCall = (input) => {
	const warmStart = nowMs();
	sanitize(input);
	const warmMs = Math.max(nowMs() - warmStart, 0.001);

	const callsPerSample = Math.max(1, Math.min(20, Math.floor(20 / warmMs)));
	const sampleCount = (warmMs > 100) ? 3 : 5;

	const samples = [];
	for (let s = 0; s < sampleCount; s++) {
		const start = nowMs();
		for (let c = 0; c < callsPerSample; c++) { sanitize(input); }
		samples.push((nowMs() - start) / callsPerSample);
	}
	samples.sort((a, b) => a - b);
	return samples[Math.floor(samples.length / 2)];
};

const jsonLength = (input) => JSON.stringify(input).length;

describe("sanitize() time grows linearly with input size", () => {

	const cases = [
		["key followed by 250 a, repeated", (k) => ({ value: ("key" + "a".repeat(250)).repeat(k) }), 150, 300],
		["token=\" repeated", (k) => ({ value: "token=\"".repeat(k) }), 12000, 24000],
		["key= repeated", (k) => ({ value: "key=".repeat(k) }), 22000, 44000],
		// Added by spec 1-4-2-sanitize-does-not-mask-common-credential-labels (Requirement 8.3)
		["partial words followed by 220 a, repeated", (k) => ({ value: ("passwor-credentia_cooki-sessio" + "a".repeat(220)).repeat(k) }), 175, 350],
		["pinpinpi repeated", (k) => ({ value: "pinpinpi".repeat(k) }), 11000, 22000],
		["&pin= repeated", (k) => ({ value: "&pin=".repeat(k) }), 18000, 36000],
		["x-authorizatio repeated", (k) => ({ value: "x-authorizatio".repeat(k) }), 6000, 12000],
		["array of 240 a then authorizatio", (k) => ({ items: Array.from({ length: k }, () => "a".repeat(240) + "authorizatio") }), 175, 350],
		["one member name pwd= then a long run of a", (k) => ({ ["pwd=" + "a".repeat(k)]: "v" }), 90000, 180000],
		["member names pwd= then 250 a", (k) => Object.fromEntries(Array.from({ length: k }, (_, i) => ["pwd=" + "a".repeat(250) + i, 1])), 350, 700],
		// Added by spec 1-4-2-sanitize-does-not-mask-the-password-in-a-url-s (Requirement 6.3)
		["a:// then a long run with no @", (k) => ({ value: "a://" + "x".repeat(k) }), 90000, 180000],
		["a:// then a run of :", (k) => ({ value: "a://" + ":".repeat(k) }), 90000, 180000],
		["a:// then a run of @", (k) => ({ value: "a://" + "@".repeat(k) }), 90000, 180000],
		["a:// then a run of JSON backslash pairs", (k) => ({ value: "a://" + "\\".repeat(k) }), 45000, 90000],
		["a long letter run before ://", (k) => ({ value: "a".repeat(k) + "://u:p@h" }), 90000, 180000],
		["a://x repeated", (k) => ({ value: "a://x".repeat(k) }), 18000, 36000],
		["a://key: repeated", (k) => ({ value: "a://key:".repeat(k) }), 11000, 22000],
		["a://apikey: then a long run, repeated (precedence)", (k) => ({ value: ("a://apikey:" + "b".repeat(250) + "@h/ ").repeat(k) }), 340, 680],
		["a://x@ repeated (every URL accepted)", (k) => ({ value: "a://x@".repeat(k) }), 15000, 30000],
		// Added by spec 1-4-2-sanitize-does-not-mask-a-secret-inside-a-json (Requirements 10.3 and 10.7)
		["many JSON strings with a label word", (k) => ({ items: Array.from({ length: k }, () => "{\"key\":1}") }), 450, 900],
		["many JSON strings with no label word (skipped)", (k) => ({ items: Array.from({ length: k }, () => "[1]") }), 15000, 30000],
		["many strings that fail to parse", (k) => ({ items: Array.from({ length: k }, () => "{key") }), 12000, 24000],
		["one large JSON string", (k) => ({ body: JSON.stringify({ token: "EXAMPLE-" + "a".repeat(k), x: "b".repeat(k) }) }), 40000, 80000],
		["nesting at the Depth limit", (k) => ({ body: JSON.stringify({ inner: JSON.stringify({ inner: JSON.stringify({ token: "EXAMPLE-" + "a".repeat(k) }) }) }) }), 10000, 20000],
		["one run of JSON whitespace", (k) => ({ value: " \n\t\r".repeat(k) }), 12000, 24000],
		["one run of JSON whitespace then {", (k) => ({ value: " \n\t\r".repeat(k) + "{" }), 12000, 24000],
		["many runs of JSON whitespace", (k) => ({ items: Array.from({ length: k }, () => " \n\t ") }), 9000, 18000],
		["many runs of JSON whitespace then {", (k) => ({ items: Array.from({ length: k }, () => " \n\t {") }), 9000, 18000],
		["JSON strings with a token past the Candidate budget", (k) => ({ items: Array.from({ length: k }, () => "{\"token\":\"EXAMPLE-value-0123456789\"}") }), 1500, 3000],
		["number literals that grow when made canonical", (k) => ({ body: "{\"token\":1,\"n\":[" + Array(k).fill("1e20").join(",") + "]}" }), 18000, 36000]
	];

	it.each(cases)("%s: doubling the input takes less than four times as long", (name, build, small, large) => {
		const smallInput = build(small);
		const largeInput = build(large);
		expect(jsonLength(smallInput)).toBeLessThan(MAX_LENGTH);
		expect(jsonLength(largeInput)).toBeLessThan(MAX_LENGTH);

		const smallMs = medianTimePerCall(smallInput);
		const largeMs = medianTimePerCall(largeInput);
		const ratio = largeMs / smallMs;

		expect(ratio).toBeLessThan(MAX_RATIO);
	}, 60000);
});

// Added by spec 1-4-2-sanitize-let-an-application-add-its-own-label (Requirements 10.2 and 10.3)
describe("sanitize() time grows linearly with input size, with both label variables at the caps", () => {
	const SUBSTRING_VARIABLE = "CACHE_DATA_SANITIZE_LABELS";
	const EXACT_VARIABLE = "CACHE_DATA_SANITIZE_EXACT_LABELS";
	const CAP_TAGS = "bcdefghijklmnopqrstuvwxyz";
	const capTag = (i) => CAP_TAGS[Math.floor(i / 25)] + CAP_TAGS[i % 25];
	// 50 distinct words of 64 label characters each. They share a long prefix with the "a" runs below, which
	// is a costly pairing for the scan (design.md F2), so the ratio is measured where it matters
	const CAP_SUBSTRING_WORDS = Array.from({ length: 50 }, (_, i) => "a".repeat(62) + capTag(i));
	const CAP_EXACT_WORDS = Array.from({ length: 50 }, (_, i) => "a".repeat(61) + "x" + capTag(i));
	const W = CAP_SUBSTRING_WORDS[0];
	const E = CAP_EXACT_WORDS[0];
	const capCases = [
		["a long run of label characters", (k) => ({ value: "a".repeat(k) }), 45000, 90000],
		["a custom word minus its last character, repeated", (k) => ({ value: W.slice(0, 63).repeat(k) }), 1400, 2800],
		["& + custom word + =, repeated", (k) => ({ value: ("&" + W + "=").repeat(k) }), 1400, 2800],
		["250 label characters before a custom word, repeated", (k) => ({ value: ("a".repeat(250) + W + " ").repeat(k) }), 300, 600],
		["a custom exact word then a label character, repeated", (k) => ({ value: (E + "b").repeat(k) }), 1400, 2800],
		["many JSON strings that each hold a custom word", (k) => ({ items: Array.from({ length: k }, () => "{\"" + W + "\":1}") }), 450, 900]
	];

	let savedRaw;

	beforeEach(() => {
		savedRaw = {
			[SUBSTRING_VARIABLE]: process.env[SUBSTRING_VARIABLE],
			[EXACT_VARIABLE]: process.env[EXACT_VARIABLE]
		};
		SanitizeLabels?.resetForTesting?.();
		// Set before the measured calls, so the warm-up call already resolves the Setting
		process.env[SUBSTRING_VARIABLE] = CAP_SUBSTRING_WORDS.join(",");
		process.env[EXACT_VARIABLE] = CAP_EXACT_WORDS.join(",");
	});

	afterEach(() => {
		for (const name of [SUBSTRING_VARIABLE, EXACT_VARIABLE]) {
			if (savedRaw[name] === undefined) {
				delete process.env[name];
			} else {
				process.env[name] = savedRaw[name];
			}
		}
		SanitizeLabels?.resetForTesting?.();
		jest.restoreAllMocks();
	});

	it.each(capCases)("%s: doubling the input takes less than four times as long", (name, build, small, large) => {
		const smallInput = build(small);
		const largeInput = build(large);
		expect(jsonLength(smallInput)).toBeLessThan(MAX_LENGTH);
		expect(jsonLength(largeInput)).toBeLessThan(MAX_LENGTH);

		const smallMs = medianTimePerCall(smallInput);
		const largeMs = medianTimePerCall(largeInput);
		const ratio = largeMs / smallMs;

		expect(ratio).toBeLessThan(MAX_RATIO);
	}, 60000);
});
