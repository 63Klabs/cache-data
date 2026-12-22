/**
 * Unit tests for the metrics namespace length limit (1 to 255 characters).
 *
 * Covers the boundary lengths 0, 1, 255 and 256 for both namespace validators
 * (MetricsHelper.js and PowertoolsInit.js), and the behavior of `initPowertools()`
 * when the namespace, or the service name it falls back to, is 255 or 256
 * characters long.
 *
 * Test: Namespace length limit
 *
 * Setup: Powertools environment variables are saved and cleared, the
 * PowertoolsInit state is reset, and console.warn and console.info are spied on.
 *
 * Teardown: The environment, the PowertoolsInit state and all spies are restored.
 *
 * **Validates: Requirements 8.1, 8.3, 8.4, 11.6, 11.12**
 */
import { describe, it, expect, beforeEach, afterEach, jest } from "@jest/globals";
import {
	saveEnv,
	restoreEnv,
	clearPowertoolsEnv
} from "../helpers/env-helper.mjs";

const PowertoolsInitModule = await import("../../../src/lib/tools/PowertoolsInit.js");
const MetricsHelperModule = await import("../../../src/lib/utils/MetricsHelper.js");

const { initPowertools, getState, getMetricsHelper, TestHarness } = PowertoolsInitModule.default || PowertoolsInitModule;
const { TestHarness: MetricsTestHarness } = MetricsHelperModule.default || MetricsHelperModule;

const { isValidNamespace: initIsValidNamespace, resetForTesting } = TestHarness.getInternals();
const { isValidNamespace: metricsIsValidNamespace } = MetricsTestHarness.getInternals();

describe("Namespace length limit (1-255)", () => {
	let envSnapshot;
	let warnSpy;
	let infoSpy;

	beforeEach(() => {
		envSnapshot = saveEnv();
		clearPowertoolsEnv();
		resetForTesting();
		warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
		infoSpy = jest.spyOn(console, "info").mockImplementation(() => {});
	});

	afterEach(() => {
		restoreEnv(envSnapshot);
		resetForTesting();
		jest.restoreAllMocks();
	});

	describe("isValidNamespace() boundaries", () => {
		const rows = [
			[0, false],
			[1, true],
			[255, true],
			[256, false]
		];

		it.each(rows)("PowertoolsInit validator: length %i returns %s", (length, expected) => {
			expect(initIsValidNamespace("a".repeat(length))).toBe(expected);
		});

		it.each(rows)("MetricsHelper validator: length %i returns %s", (length, expected) => {
			expect(metricsIsValidNamespace("a".repeat(length))).toBe(expected);
		});
	});

	describe("initPowertools() with POWERTOOLS_METRICS_NAMESPACE", () => {
		it("should turn metrics off and warn once for a 256-character namespace", () => {
			process.env.CACHE_DATA_POWERTOOLS_METRICS = "true";
			process.env.POWERTOOLS_METRICS_NAMESPACE = "a".repeat(256);

			initPowertools();

			expect(getState().metrics).toBe(false);
			expect(getMetricsHelper()).toBeNull();
			expect(warnSpy).toHaveBeenCalledTimes(1);
			const message = String(warnSpy.mock.calls[0][0]);
			expect(message).toContain("Invalid namespace");
			expect(message).toContain("must be 1-255 chars");
			expect(infoSpy).toHaveBeenCalled();
		});

		it("should turn metrics on for a 255-character namespace", () => {
			process.env.CACHE_DATA_POWERTOOLS_METRICS = "true";
			process.env.POWERTOOLS_METRICS_NAMESPACE = "a".repeat(255);

			initPowertools();

			expect(getState().metrics).toBe(true);
			expect(getMetricsHelper()).not.toBeNull();
			expect(warnSpy).not.toHaveBeenCalled();
		});
	});

	describe("initPowertools() with POWERTOOLS_SERVICE_NAME as the namespace fallback", () => {
		it("should turn metrics off for a 256-character service name and no namespace", () => {
			process.env.CACHE_DATA_POWERTOOLS_METRICS = "true";
			process.env.POWERTOOLS_SERVICE_NAME = "a".repeat(256);

			initPowertools();

			expect(getState().metrics).toBe(false);
			expect(getMetricsHelper()).toBeNull();
			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(String(warnSpy.mock.calls[0][0])).toContain("Invalid namespace");
		});
	});
});
