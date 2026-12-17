/**
 * Property tests for the X-Ray unavailable warning helper.
 *
 * Purpose: check two properties from design.md "Correctness properties":
 *
 * - Property 2, one warning per process: for any non-empty sequence of caught
 *   values, console.warn is called exactly once, and the line names the kind of
 *   the first value ("is not installed" for a missing SDK, "could not be
 *   initialized" for everything else).
 * - Property 3, no require stack in the warning: for any error whose message has
 *   a first line followed by a line break and a require stack, the warning is one
 *   line and holds nothing from after the first line break.
 *
 * Setup: both X-Ray variables are saved, then set to a known state, before each
 * test. console.warn is spied on with a no-op implementation, so nothing is
 * written. The helper's once-per-process flag is reset before each generated run.
 *
 * Teardown: afterEach restores both variables, restores the spies and resets the
 * helper state.
 *
 * Generators: every arbitrary is safe by construction. No `.filter()` is used.
 * - `first` draws only from a lowercase alphabet, so it cannot contain
 *   "Require stack" (capital R) and cannot contain the sentinel.
 * - Every `rest` carries the sentinel "§REST§" after the line break, so a warning
 *   that leaks text after the first line break contains the sentinel and fails
 *   Property 3. That violating draw is reachable.
 * - `otherModuleMissing` uses a "dep-" prefix, so its module name never equals
 *   the SDK's.
 *
 * Runs: 100 per property. Both run in process (no child process), so the limit
 * for child-spawning property tests does not apply. No `seed` option: the global
 * FC_SEED hook seeds every fc.assert in this file.
 *
 * Related tests:
 * - test/tools/xray-unavailable-warning-unit-tests.jest.mjs
 *
 * Spec: .kiro/specs/1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray (task 4.3)
 * Validates: Requirements 11.10, 11.11, 2.3, 2.5, 2.6, 2.7, 2.8, 2.9
 */

import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import fc from "fast-check";

const WarningModule = await import("../../../src/lib/utils/XRayUnavailableWarning.js");
const { warnXRayUnavailable, TestHarness } = WarningModule;
const { buildWarning, resetForTesting } = TestHarness.getInternals();

const XRAY_VARIABLES = ["CacheData_AWSXRayOn", "CACHE_DATA_AWS_X_RAY_ON"];
const SENTINEL = "§REST§";
const SDK_FIRST_LINE = "Cannot find module 'aws-xray-sdk-core'";
const PROPERTY_TEST_TIMEOUT_MS = 60000;

/**
 * Build an Error with a `code`.
 *
 * @param {string} message - Error message
 * @param {string|undefined} code - Error code
 * @returns {Error} The error
 */
function errorWithCode(message, code) {
	const error = new Error(message);
	if (code !== undefined) {
		error.code = code;
	}
	return error;
}

/** Paths for a require stack line: no line break possible. */
const stackPath = fc.stringMatching(/^\/[a-z0-9_./-]{0,30}$/);

/** Tagged generators for Property 2. `kind` is the expected warning kind. */
const sdkMissing = stackPath.map((path) => ({
	kind: "missing",
	value: errorWithCode(`${SDK_FIRST_LINE}\nRequire stack:\n- ${path}`, "MODULE_NOT_FOUND")
}));

const otherModuleMissing = fc.stringMatching(/^[a-z0-9-]{1,20}$/).map((name) => ({
	kind: "failure",
	value: errorWithCode(
		`Cannot find module 'dep-${name}'\nRequire stack:\n- /var/task/node_modules/aws-xray-sdk-core/dist/lib/index.js`,
		"MODULE_NOT_FOUND"
	)
}));

const otherError = fc.tuple(fc.string({ maxLength: 60 }), fc.constantFrom(undefined, "EACCES", "ERR_X")).map(
	([message, code]) => ({ kind: "failure", value: errorWithCode(message, code) })
);

const nonError = fc.oneof(
	fc.constantFrom(null, undefined, {}),
	fc.string({ maxLength: 40 }),
	fc.integer(),
	fc.string({ maxLength: 40 }).map((message) => ({ message })),
	fc.integer().map((number) => {
		const error = new Error("placeholder");
		error.message = number;
		return error;
	})
).map((value) => ({ kind: "failure", value }));

/** One caught value of any of the four kinds. */
const caughtValue = fc.oneof(sdkMissing, otherModuleMissing, otherError, nonError);

/** Property 3 inputs. `first` holds no uppercase letter, so it never holds "Require stack". */
const firstLineText = fc.stringMatching(/^[a-z0-9 .:'/_-]{0,40}$/);
const lineSeparator = fc.constantFrom("\n", "\r\n", "\r");
const restText = fc.tuple(fc.string({ maxLength: 40 }), fc.string({ maxLength: 40 })).map(
	([a, b]) => `Require stack:\n- /var/task/node_modules/${SENTINEL}${a}\n${b}`
);

/** A plain Error whose message is first + separator + rest, or an SDK-missing error with the same rest. */
const plainErrorInput = fc.tuple(firstLineText, lineSeparator, restText).map(([first, separator, rest]) => ({
	isSdkMissing: false,
	first,
	error: new Error(first + separator + rest)
}));
const sdkMissingInput = fc.tuple(lineSeparator, restText).map(([separator, rest]) => ({
	isSdkMissing: true,
	first: SDK_FIRST_LINE,
	error: errorWithCode(SDK_FIRST_LINE + separator + rest, "MODULE_NOT_FOUND")
}));

describe("XRayUnavailableWarning: properties", () => {
	let savedEnv;
	let warnSpy;

	beforeEach(() => {
		savedEnv = {};
		for (const name of XRAY_VARIABLES) {
			savedEnv[name] = process.env[name];
			delete process.env[name];
		}
		process.env.CACHE_DATA_AWS_X_RAY_ON = "true";
		resetForTesting();
		warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
	});

	afterEach(() => {
		for (const name of XRAY_VARIABLES) {
			if (savedEnv[name] === undefined) {
				delete process.env[name];
			} else {
				process.env[name] = savedEnv[name];
			}
		}
		jest.restoreAllMocks();
		resetForTesting();
	});

	it("Property 2: any sequence of caught values writes exactly one warning, of the first value's kind", () => {
		fc.assert(
			fc.property(fc.array(caughtValue, { minLength: 1, maxLength: 6 }), (sequence) => {
				resetForTesting();
				warnSpy.mockClear();

				for (const item of sequence) {
					warnXRayUnavailable(item.value);
				}

				expect(warnSpy).toHaveBeenCalledTimes(1);
				const line = String(warnSpy.mock.calls[0][0]);
				if (sequence[0].kind === "missing") {
					expect(line).toContain("is not installed");
				} else {
					expect(line).toContain("could not be initialized");
				}
			}),
			{ numRuns: 100 }
		);
	}, PROPERTY_TEST_TIMEOUT_MS);

	it("Property 3: the warning is one line and holds nothing from after the first line break", () => {
		fc.assert(
			fc.property(fc.oneof(plainErrorInput, sdkMissingInput), (input) => {
				const line = buildWarning(input.error);

				expect(line).not.toMatch(/[\r\n]/);
				expect(line).not.toContain(SENTINEL);
				expect(line).not.toContain("Require stack");
				if (!input.isSdkMissing && input.first !== "") {
					expect(line).toContain(input.first);
				}
			}),
			{ numRuns: 100 }
		);
	}, PROPERTY_TEST_TIMEOUT_MS);
});
