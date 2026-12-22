import { describe, it, expect } from "@jest/globals";
import fc from "fast-check";
import { TestHarness } from "../../../src/lib/tools/PowertoolsInit.js";
import { TestHarness as MetricsTestHarness } from "../../../src/lib/utils/MetricsHelper.js";

/**
 * Property 14: Namespace Validation
 * 
 * For any string s used as a metrics namespace, the system SHALL accept s if and
 * only if 1 <= s.length <= 255 and s conforms to CloudWatch namespace character
 * rules (alphanumeric, hyphens, underscores, periods, forward slashes, @ symbol).
 * 
 * The 1-255 limit is Property 6 (Namespace rule) of spec
 * 1-4-2-powertools-metrics-one-emf-document-is-written. The expected value of
 * every draw comes from an oracle written in this file, not from the validators.
 * 
 * **Validates: Requirements 8.1, 8.4, 11.1, 11.6, 11.9, 11.10, 11.11**
 */
describe("Property 14: Namespace Validation", () => {

	const { isValidNamespace } = TestHarness.getInternals();
	const { isValidNamespace: metricsIsValidNamespace } = MetricsTestHarness.getInternals();

	/** Valid characters for CloudWatch namespaces */
	const VALID_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-/@";

	/**
	 * Candidate values: valid characters only, any characters, and runs of "a"
	 * at the lengths around both ends of the 1-255 range.
	 */
	const candidate = fc.oneof(
		fc.string({ unit: fc.constantFrom(...VALID_CHARS.split("")), minLength: 0, maxLength: 300 }),
		fc.string({ maxLength: 300 }),
		fc.constantFrom(0, 1, 254, 255, 256, 257).map((length) => "a".repeat(length))
	);

	/** Oracle for the namespace rule, written in the test. */
	const oracle = (value) => value.length >= 1 && value.length <= 255 && /^[a-zA-Z0-9._\-/@]+$/.test(value);

	describe("Namespace rule", () => {
		/**
		 * Both validators return the oracle's answer for every candidate.
		 */
		it("should return the oracle's answer from both validators for any candidate", () => {
			fc.assert(
				fc.property(
					candidate,
					(value) => {
						const expected = oracle(value);
						expect(metricsIsValidNamespace(value)).toBe(expected);
						expect(isValidNamespace(value)).toBe(expected);
					}
				),
				{ numRuns: 200 }
			);
		});
	});

	describe("Valid namespaces are accepted", () => {
		it("should accept common namespace patterns", () => {
			const commonNamespaces = fc.constantFrom(
				"CacheData",
				"my-app/cache",
				"@63klabs/cache-data",
				"MyService",
				"my_namespace",
				"app.metrics",
				"a",
				"A".repeat(255),
				"my-app/v2.0/metrics",
				"@scope/package-name"
			);

			fc.assert(
				fc.property(
					commonNamespaces,
					(namespace) => {
						expect(isValidNamespace(namespace)).toBe(true);
						expect(metricsIsValidNamespace(namespace)).toBe(true);
					}
				),
				{ numRuns: 100 }
			);
		});
	});

	describe("Invalid namespaces are rejected", () => {
		/**
		 * Empty strings are rejected (length < 1).
		 */
		it("should reject empty strings", () => {
			expect(isValidNamespace("")).toBe(false);
			expect(metricsIsValidNamespace("")).toBe(false);
		});

		/**
		 * Strings containing invalid characters (spaces, special chars) are rejected.
		 */
		it("should reject strings containing spaces", () => {
			const namespaceWithSpace = fc.tuple(
				fc.string({ unit: fc.constantFrom(...VALID_CHARS.split("")), minLength: 0, maxLength: 100 }),
				fc.string({ unit: fc.constantFrom(...VALID_CHARS.split("")), minLength: 0, maxLength: 100 })
			).map(([before, after]) => `${before} ${after}`);

			fc.assert(
				fc.property(
					namespaceWithSpace,
					(namespace) => {
						expect(isValidNamespace(namespace)).toBe(false);
					}
				),
				{ numRuns: 100 }
			);
		});

		it("should reject strings containing special characters like !, #, $, etc.", () => {
			const invalidChars = "!#$%^&*()+=[]{}|\\:;\"'<>,?`~ \t\n";
			const namespaceWithInvalidChar = fc.tuple(
				fc.string({ unit: fc.constantFrom(...VALID_CHARS.split("")), minLength: 0, maxLength: 50 }),
				fc.constantFrom(...invalidChars.split("")),
				fc.string({ unit: fc.constantFrom(...VALID_CHARS.split("")), minLength: 0, maxLength: 50 })
			).map(([before, invalidChar, after]) => `${before}${invalidChar}${after}`);

			fc.assert(
				fc.property(
					namespaceWithInvalidChar,
					(namespace) => {
						expect(isValidNamespace(namespace)).toBe(false);
					}
				),
				{ numRuns: 100 }
			);
		});

		/**
		 * Non-string inputs are rejected.
		 */
		it("should reject non-string inputs", () => {
			const nonStringInputs = fc.oneof(
				fc.constant(undefined),
				fc.constant(null),
				fc.integer(),
				fc.boolean(),
				fc.constant({}),
				fc.constant([])
			);

			fc.assert(
				fc.property(
					nonStringInputs,
					(input) => {
						expect(isValidNamespace(input)).toBe(false);
					}
				),
				{ numRuns: 100 }
			);
		});
	});

	describe("Boundary conditions", () => {
		/**
		 * Exactly 1 character (minimum valid length) is accepted if valid char.
		 */
		it("should accept single valid characters (length = 1)", () => {
			const singleValidChar = fc.constantFrom(...VALID_CHARS.split(""));

			fc.assert(
				fc.property(
					singleValidChar,
					(char) => {
						expect(isValidNamespace(char)).toBe(true);
					}
				),
				{ numRuns: 100 }
			);
		});

		/**
		 * Exactly 255 characters (maximum valid length, 1-255) is accepted if all valid chars.
		 */
		it("should accept strings of exactly 255 valid characters", () => {
			const exactMax = fc.string({
				unit: fc.constantFrom(...VALID_CHARS.split("")),
				minLength: 255,
				maxLength: 255
			});

			fc.assert(
				fc.property(
					exactMax,
					(namespace) => {
						expect(isValidNamespace(namespace)).toBe(true);
					}
				),
				{ numRuns: 100 }
			);
		});

		/**
		 * Exactly 256 characters (one over the 1-255 maximum) is rejected even if all valid chars.
		 */
		it("should reject strings of exactly 256 valid characters", () => {
			const oneOverMax = fc.string({
				unit: fc.constantFrom(...VALID_CHARS.split("")),
				minLength: 256,
				maxLength: 256
			});

			fc.assert(
				fc.property(
					oneOverMax,
					(namespace) => {
						expect(isValidNamespace(namespace)).toBe(false);
					}
				),
				{ numRuns: 100 }
			);
		});
	});
});
