/**
 * Property 3: Capability Enablement Logic - Property-Based Tests
 * 
 * Tests the isCapabilityEnabled function which determines whether a specific
 * Powertools capability should be enabled based on the combination of:
 * - globalFlag (CACHE_DATA_POWERTOOLS parsed value)
 * - individualFlag (individual capability env var parsed value)
 * - isImportable (whether the package was successfully imported)
 * 
 * Enablement rule (Requirement 3.1): a capability is enabled only when its
 * package is importable, neither flag is false, and at least one of the two
 * flags is true. An unset (null) flag never enables a capability on its own.
 * 
 * **Validates: Requirements 3.1, 3.2**
 * 
 * Properties tested:
 * 1. globalFlag=false always disables regardless of other inputs
 * 2. individualFlag=false always disables regardless of isImportable
 * 3a. When neither flag is false and at least one flag is true, result equals isImportable
 * 3b. When both flags are null (unset), result is false regardless of isImportable
 * 4. isCapabilityEnabled never throws for any combination of inputs
 * 
 * @module test/powertools/property/capability-enablement-property-tests
 */

import { describe, it, expect } from "@jest/globals";
import fc from "fast-check";

// Import PowertoolsInit and use TestHarness to access isCapabilityEnabled directly
import { TestHarness } from "../../../src/lib/tools/PowertoolsInit.js";

const { isCapabilityEnabled } = TestHarness.getInternals();

/**
 * Arbitrary for flag values: true, false, or null (representing enabled, disabled, unset)
 */
const flagArbitrary = fc.oneof(
	fc.constant(true),
	fc.constant(false),
	fc.constant(null)
);

describe("Property 3: Capability Enablement Logic", () => {

	describe("Property 3.1: globalFlag=false always disables", () => {
		/**
		 * **Validates: Requirements 3.1, 3.2**
		 * 
		 * For any (globalFlag=false, individualFlag, isImportable): result is always false.
		 * When the master switch is off, no capability can be enabled.
		 */
		it("should always return false when globalFlag is false, regardless of other inputs", () => {
			fc.assert(
				fc.property(
					flagArbitrary,
					fc.boolean(),
					(individualFlag, isImportable) => {
						const result = isCapabilityEnabled(false, individualFlag, isImportable);
						expect(result).toBe(false);
					}
				),
				{ numRuns: 100 }
			);
		});
	});

	describe("Property 3.2: individualFlag=false always disables", () => {
		/**
		 * **Validates: Requirements 3.1, 3.2**
		 * 
		 * For any (globalFlag≠false, individualFlag=false, isImportable): result is always false.
		 * When an individual capability is explicitly disabled, it stays disabled.
		 */
		it("should always return false when individualFlag is false, regardless of isImportable", () => {
			fc.assert(
				fc.property(
					fc.oneof(fc.constant(true), fc.constant(null)),
					fc.boolean(),
					(globalFlag, isImportable) => {
						const result = isCapabilityEnabled(globalFlag, false, isImportable);
						expect(result).toBe(false);
					}
				),
				{ numRuns: 100 }
			);
		});
	});

	describe("Property 3.3a: Neither flag false and at least one flag true gives isImportable", () => {
		/**
		 * **Validates: Requirements 3.1, 3.2**
		 * 
		 * For any (globalFlag, individualFlag) where neither is false and at least one is true,
		 * and any isImportable: result equals isImportable.
		 * 
		 * The generator can only produce this case by construction: the pair is either
		 * (true, true|null) or (null, true). No draw is false and no draw is (null, null).
		 */
		const optedInFlagPair = fc.oneof(
			fc.tuple(fc.constant(true), fc.constantFrom(true, null)),
			fc.tuple(fc.constant(null), fc.constant(true))
		);

		it("should return isImportable when neither flag is false and at least one flag is true", () => {
			fc.assert(
				fc.property(
					optedInFlagPair,
					fc.boolean(),
					([globalFlag, individualFlag], isImportable) => {
						const result = isCapabilityEnabled(globalFlag, individualFlag, isImportable);
						expect(result).toBe(isImportable);
					}
				),
				{ numRuns: 100 }
			);
		});
	});

	describe("Property 3.3b: Both flags unset gives false", () => {
		/**
		 * **Validates: Requirements 3.1, 3.2**
		 * 
		 * For any isImportable with globalFlag=null and individualFlag=null: result is false.
		 * Installing a package does not enable a capability without an opt-in flag.
		 * 
		 * The generator can only produce this case by construction: both flags are the
		 * constant null and only isImportable varies.
		 */
		it("should return false when both globalFlag and individualFlag are null, regardless of isImportable", () => {
			fc.assert(
				fc.property(
					fc.constant(null),
					fc.constant(null),
					fc.boolean(),
					(globalFlag, individualFlag, isImportable) => {
						const result = isCapabilityEnabled(globalFlag, individualFlag, isImportable);
						expect(result).toBe(false);
					}
				),
				{ numRuns: 100 }
			);
		});
	});

	describe("Property 3.4: isCapabilityEnabled never throws", () => {
		/**
		 * **Validates: Requirements 3.1, 3.2**
		 * 
		 * isCapabilityEnabled never throws for any combination of inputs.
		 * The function must be total (defined for all valid input combinations).
		 */
		it("should never throw for any combination of (globalFlag, individualFlag, isImportable)", () => {
			fc.assert(
				fc.property(
					flagArbitrary,
					flagArbitrary,
					fc.boolean(),
					(globalFlag, individualFlag, isImportable) => {
						expect(() => {
							isCapabilityEnabled(globalFlag, individualFlag, isImportable);
						}).not.toThrow();
					}
				),
				{ numRuns: 100 }
			);
		});
	});

	describe("Exhaustive enumeration: all 18 combinations", () => {
		/**
		 * **Validates: Requirements 3.1, 3.2**
		 * 
		 * There are exactly 18 combinations (3 globalFlag × 3 individualFlag × 2 isImportable).
		 * Test all of them exhaustively to ensure complete coverage.
		 */
		const flagValues = [true, false, null];
		const importableValues = [true, false];

		// Generate all 18 combinations
		const allCombinations = [];
		for (const globalFlag of flagValues) {
			for (const individualFlag of flagValues) {
				for (const isImportable of importableValues) {
					allCombinations.push({ globalFlag, individualFlag, isImportable });
				}
			}
		}

		it("should cover exactly 18 combinations", () => {
			expect(allCombinations.length).toBe(18);
		});

		it.each(allCombinations)(
			"isCapabilityEnabled($globalFlag, $individualFlag, $isImportable) follows the Enablement rule",
			({ globalFlag, individualFlag, isImportable }) => {
				const result = isCapabilityEnabled(globalFlag, individualFlag, isImportable);

				// Expected result written from Requirement 3.1, not from isCapabilityEnabled()
				const expected = isImportable === true
					&& globalFlag !== false
					&& individualFlag !== false
					&& (globalFlag === true || individualFlag === true);

				expect(result).toBe(expected);
			}
		);

		it("should return boolean for all combinations", () => {
			for (const { globalFlag, individualFlag, isImportable } of allCombinations) {
				const result = isCapabilityEnabled(globalFlag, individualFlag, isImportable);
				expect(typeof result).toBe("boolean");
			}
		});
	});
});
