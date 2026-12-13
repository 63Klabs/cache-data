/**
 * DebugAndLog Bridge Path Sanitize Property Tests
 *
 * Purpose: Verify, over generated objects, that when the Powertools Logger
 * bridge is active DebugAndLog passes the object argument through sanitize()
 * before it reaches the Powertools Logger as `details`, with the same call and
 * mode the console path makes: sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() }).
 * (Spec 1-4-2-debugandlog-objects-bypass-sanitize-on-the, design.md "File B".)
 *
 * Properties:
 * - P1 (Property 1, Bridge parity): For every generated object `o` and every
 *   environment in DEV, TEST, PROD, unset and an unrecognized value, a call
 *   through error() or log() with the Bridge active makes exactly one Powertools
 *   Logger call. Its second argument has a `details` property that deep-equals
 *   sanitize(o, { shouldMaskAll: DebugAndLog.isProduction() }) and is not `o`
 *   itself. After the call, `o` deep-equals a copy taken before the call.
 *   numRuns: 200.
 *   **Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5, 1.8, 5.10**
 * - P2 (Property 2, no secret in Full mode): For every generated object whose
 *   labelled values are strings, in PROD, unset and an unrecognized environment,
 *   no labelled value appears anywhere in JSON.stringify() of the arguments of
 *   any Powertools Logger call. numRuns: 100.
 *   **Validates: Requirements 1.2, 5.3.1**
 *
 * Why the generators have no .filter(): the property asserts a downstream
 * behavior of DebugAndLog, so a filter on a predicate would be a tautology risk,
 * and none is needed because every draw is safe by construction. Values are
 * strings, integers, booleans and null, so JSON.stringify() cannot fail and the
 * round trip inside sanitize() is exact. Size is bounded: at most five flat
 * entry maps of at most eight members, each well under 100 characters of JSON,
 * far below the 200,000-character input limit. Secret values start with an
 * uppercase "EXAMPLE-" prefix and hold only letters and digits, so no scheme word
 * or whitespace can form, and the prefix cannot occur in a neighbor value, which
 * is lowercase only. Labelled entries are spread last, so a neighbor key equal
 * to a label key cannot replace a secret value. A neighbor key that is itself a
 * label (such as "key" or "pin") may be masked; that affects neither property,
 * because P1 compares with sanitize() and P2 checks only the secret values.
 * Neither fc.assert call passes a `seed` option, so the global FC_SEED hook
 * applies (Requirement 5.12).
 *
 * Setup: beforeEach saves the Powertools variables (POWERTOOLS_ENV_VARS, which
 * include CACHE_DATA_POWERTOOLS_LOGGER), POWERTOOLS_LOG_LEVEL and every name in
 * DebugAndLog.ALLOWED_ENV_TYPE_VAR_NAMES with saveEnv(), deletes them, sets
 * CACHE_DATA_POWERTOOLS_LOGGER=true to opt in to the Logger bridge, spies on the console methods, then calls
 * resetForTesting() and initPowertools() so the real @aws-lambda-powertools/logger
 * is behind an active bridge. The info, warn, error and debug methods of the
 * Logger instance are spied on with an empty implementation so nothing is
 * written to stdout. Each run sets CACHE_DATA_ENV itself with setEnv().
 * NODE_ENV is left as Jest set it.
 *
 * Teardown: afterEach calls jest.restoreAllMocks() and resetForTesting(), then
 * restoreEnv() with the saved snapshot.
 *
 * Known constraints (design.md "Findings"):
 * - F2: DebugAndLog.getEnvType() reads the environment variables again on every
 *   call, so setEnv() asserts isProduction() for its environment on every run.
 * - F3: the log level is fixed when DebugAndLog loads. ERROR and LOG always pass
 *   the Level filter, so only those writers are used.
 * - F6: sanitize cannot be spied on from a test, because DebugAndLog destructures
 *   it when it loads. The expected value is computed by calling sanitize directly.
 *
 * Related tests:
 * - test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs (unit tests)
 * - test/logging/debug-and-log-sanitize-integration-tests.jest.mjs (console path modes)
 *
 * All secrets here are fictitious. No child processes, no network.
 */

import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import fc from "fast-check";
import {
	saveEnv,
	restoreEnv,
	clearPowertoolsEnv,
	POWERTOOLS_ENV_VARS
} from "../helpers/env-helper.mjs";

const PowertoolsInit = await import("../../../src/lib/tools/PowertoolsInit.js");
const { initPowertools, getLoggerBridge, TestHarness } = PowertoolsInit.default || PowertoolsInit;
const { resetForTesting } = TestHarness.getInternals();
const { DebugAndLog, sanitize } = await import("../../../src/lib/tools/index.js");

const LOGGER_METHODS = ["info", "warn", "error", "debug"];
const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"];
const SECRET_PREFIX = "EXAMPLE-";

const WRITERS = {
	error: (obj) => DebugAndLog.error("My Object", obj),
	log: (obj) => DebugAndLog.log("My Object", "LOG", obj)
};

// Generators: every draw is a plain JSON value that sanitize() accepts (Requirement 5.11)
const LABEL_KEYS = ["token", "apiKey", "password", "clientSecret", "sessionId", "jwt", "credential", "cookie", "x-api-key"];
// Secret values: an uppercase prefix and a run of letters and digits. No whitespace, so a scheme word
// cannot form, and the prefix cannot occur in a neighbor value, which is lowercase only
const secretValue = fc.stringMatching(/^[A-Za-z0-9]{12,24}$/).map((tail) => SECRET_PREFIX + tail);
const neighborKey = fc.stringMatching(/^[a-z]{1,8}$/);
const neighborValue = fc.oneof(fc.stringMatching(/^[a-z]{0,8}$/), fc.integer(), fc.boolean(), fc.constant(null));
const flatEntries = fc.tuple(
	fc.dictionary(fc.constantFrom(...LABEL_KEYS), secretValue, { minKeys: 1, maxKeys: 4 }),
	fc.dictionary(neighborKey, neighborValue, { maxKeys: 4 })
).map(([labelled, neighbors]) => ({ ...neighbors, ...labelled }));
const labelledObject = fc.record({
	top: flatEntries,
	nested: fc.record({ inner: flatEntries, list: fc.array(flatEntries, { maxLength: 3 }) })
}).map(({ top, nested }) => ({ ...top, nested }));

const environment = fc.constantFrom("DEV", "TEST", "PROD", "unset", "STAGING");
const fullEnvironment = fc.constantFrom("PROD", "unset", "STAGING");
const writer = fc.constantFrom("error", "log");

// Collect every labelled secret value in a draw. Neighbor values are lowercase only,
// so a string that starts with the prefix is always a labelled value
const collectSecrets = (value, found = []) => {
	if (typeof value === "string") {
		if (value.startsWith(SECRET_PREFIX)) {
			found.push(value);
		}
	} else if (Array.isArray(value)) {
		value.forEach((item) => collectSecrets(item, found));
	} else if (value !== null && typeof value === "object") {
		Object.values(value).forEach((item) => collectSecrets(item, found));
	}
	return found;
};

describe("DebugAndLog Bridge path sanitize properties", () => {
	let envSnapshot;
	let loggerSpies;
	let consoleSpies;

	const spyOnLogger = () => {
		const instance = getLoggerBridge().instance;
		loggerSpies = {};
		for (const method of LOGGER_METHODS) {
			loggerSpies[method] = jest.spyOn(instance, method).mockImplementation(() => {});
		}
	};

	const loggerCalls = () => {
		const calls = [];
		for (const method of LOGGER_METHODS) {
			loggerSpies[method].mock.calls.forEach((args, index) => {
				calls.push({ method, args, order: loggerSpies[method].mock.invocationCallOrder[index] });
			});
		}
		return calls.sort((a, b) => a.order - b.order).map(({ method, args }) => ({ method, args }));
	};

	const clearLoggerCalls = () => {
		for (const method of LOGGER_METHODS) {
			loggerSpies[method].mockClear();
		}
	};

	const onlyCall = () => {
		const calls = loggerCalls();
		expect(calls).toHaveLength(1);
		return calls[0];
	};

	const setEnv = (label) => {
		if (label === "unset") {
			delete process.env.CACHE_DATA_ENV;
		} else {
			process.env.CACHE_DATA_ENV = label;
		}
		const expectProduction = !(label === "DEV" || label === "TEST");
		expect(DebugAndLog.isProduction()).toBe(expectProduction);
	};

	beforeEach(() => {
		envSnapshot = saveEnv([
			...POWERTOOLS_ENV_VARS,
			"CACHE_DATA_POWERTOOLS_LOGGER",
			"POWERTOOLS_LOG_LEVEL",
			...DebugAndLog.ALLOWED_ENV_TYPE_VAR_NAMES
		]);
		clearPowertoolsEnv();
		clearPowertoolsEnv(["POWERTOOLS_LOG_LEVEL", ...DebugAndLog.ALLOWED_ENV_TYPE_VAR_NAMES]);

		// The Logger bridge starts only when the function opts in
		process.env.CACHE_DATA_POWERTOOLS_LOGGER = "true";

		// An opted-in initPowertools() writes one console.info summary line,
		// so the console is spied on before init
		consoleSpies = {};
		for (const method of CONSOLE_METHODS) {
			consoleSpies[method] = jest.spyOn(console, method).mockImplementation(() => {});
		}

		resetForTesting();
		initPowertools();
		expect(getLoggerBridge().isActive).toBe(true);
		spyOnLogger();

		for (const method of CONSOLE_METHODS) {
			consoleSpies[method].mockClear();
		}
	});

	afterEach(() => {
		jest.restoreAllMocks();
		resetForTesting();
		restoreEnv(envSnapshot);
	});

	describe("P1: Bridge parity", () => {
		it("details deep-equals the Mode call result, is not the caller's object, and the object is unchanged", async () => {
			await fc.assert(
				fc.asyncProperty(labelledObject, environment, writer, async (obj, label, writerName) => {
					setEnv(label);
					clearLoggerCalls();
					const copy = globalThis.structuredClone(obj);

					await WRITERS[writerName](obj);

					const details = onlyCall().args[1].details;
					expect(details).toEqual(sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() }));
					expect(details).not.toBe(obj);
					expect(obj).toEqual(copy);
				}),
				{ numRuns: 200 }
			);
		}, 60000);
	});

	describe("P2: no secret in Full mode", () => {
		it("no labelled value appears in the serialized Logger arguments in PROD, unset and unrecognized environments", async () => {
			await fc.assert(
				fc.asyncProperty(labelledObject, fullEnvironment, writer, async (obj, label, writerName) => {
					setEnv(label);
					clearLoggerCalls();
					const secrets = collectSecrets(obj);
					expect(secrets.length).toBeGreaterThan(0);

					await WRITERS[writerName](obj);

					const serialized = JSON.stringify(loggerCalls().map((call) => call.args));
					for (const secret of secrets) {
						expect(serialized).not.toContain(secret);
					}
				}),
				{ numRuns: 100 }
			);
		}, 60000);
	});
});
