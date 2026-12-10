import { describe, it, expect, jest } from "@jest/globals";
import { sanitize } from "../../src/lib/tools/index.js";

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
		["member names pwd= then 250 a", (k) => Object.fromEntries(Array.from({ length: k }, (_, i) => ["pwd=" + "a".repeat(250) + i, 1])), 350, 700]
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
