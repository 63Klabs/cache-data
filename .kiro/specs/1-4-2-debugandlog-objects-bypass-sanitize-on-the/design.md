# Design Document

## Overview

When the Powertools Logger bridge is active, `DebugAndLog.writeLog()` passes the caller's object to `LoggerBridge.log()` unchanged, and `LoggerBridge.log()` writes it to the log entry as `details`. This design covers the requirements in [requirements.md](requirements.md). Decisions (D1 to D11), rows and steps are in [PLAN.md](PLAN.md).

The code change is one block in one method. Inside the `if (shouldLog)` block of the Bridge path of `writeLog()` in `src/lib/tools/DebugAndLog.class.js`, the object is passed through the Mode call, `sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() })`, before `bridge.log()` is called. `null` and `undefined` pass through unchanged. A `try`/`catch` around the Mode call replaces the object with `{ message: "Error sanitizing object" }` if anything in the call throws, and logs nothing (Requirements 1, 2 and 3).

Everything else is documentation and tests:

- The JSDoc of `LoggerBridge.log()` says the caller passes sanitized data. No code in `LoggerBridge.js` changes (Requirements 4.3 and 6.1).
- Two new test files in `test/powertools/` drive `DebugAndLog` through an active Bridge built from the real `@aws-lambda-powertools/logger` package (Requirement 5).
- `docs/features/tools/README.md` and `docs/features/tools/powertools-integration.md` get the text in [Documentation changes](#documentation-changes) (Requirement 6).
- One Security entry goes in `CHANGELOG.md` (Requirement 7).

No export, signature, default, type declaration, dependency or Powertools construction changes (Requirement 4).

## Design goals

1. On the Bridge path, `details` is the same value the Console path passes to `util.inspect()` for the same object, level and environment (Requirements 1.1 to 1.4).
2. No path sends the caller's object, or anything derived from it other than the Sanitized details, to the Powertools Logger (Requirements 1.5 and 3.3).
3. A failure to sanitize drops the object, and the error is not logged or passed on (Requirements 3.1, 3.2 and 3.3).
4. A call that the Level filter suppresses costs no Mode call (Requirements 1.6 and 1.7).
5. An absent object still produces a log entry with no `details` property (Requirement 2.1).

## Pre-design measurements

Probes on 2026-12-11 against `dev` at `64c67e8`, Node v24.15.0, `@aws-lambda-powertools/logger` 2.36.0. Values are made up. The Jest probe was a throwaway file under `test/powertools/unit/` that was deleted after the run; `git status` showed only this spec directory afterwards. No file under `src/` was changed.

**Bridge path through Jest** (`TestHarness.getInternals().resetForTesting()`, `initPowertools()`, spies with `mockImplementation()` on `bridge.instance.info`, `error`, `warn` and `debug`, `CACHE_DATA_ENV=PROD`):

| Call | Observed |
|------|----------|
| `getLoggerBridge().isActive` after `initPowertools()` | `true`, with no `CACHE_DATA_POWERTOOLS` set (PLAN.md row 3) |
| `writeLog("INFO", "m", { token: "EXAMPLE-not-a-real-token-0123456789" })` | `info("m", { details: { token: "EXAMPLE-not-a-real-token-0123456789" } })`, the whole value (rows 1 and 2) |
| `writeLog("LOG", "m", "plain")` | `info("m", { details: "plain" })`, a bare string |
| `writeLog("DEBUG", "m", { token: "x" })` | no Logger call, returns `true` |
| `DebugAndLog.getLogLevel()` | `2` (INFO) |
| `process.env.NODE_ENV` | `"test"` |

This confirms three things the tests rely on. The `DebugAndLog` loaded through `src/lib/tools/index.js` and the `PowertoolsInit` imported by a test file share one module instance in Jest, so `initPowertools()` in a test activates the Bridge that `writeLog()` sees. The real Logger instance can be spied on per method. DEBUG is suppressed at the default level.

**`sanitize()` results** (plain `node`, `src/lib/tools/utils.js`):

| Input | Tail mode | Full mode |
|-------|-----------|-----------|
| `{ token: "EXAMPLE-not-a-real-token-0123456789" }` | `{ token: "******6789" }` | `{ token: "**********" }` |
| The same value under `apiKey`, `password`, `clientSecret`, `sessionId`, `jwt`, `credential`, `cookie`, `Authorization`, `x-api-key` and `pin`, at the top level and inside `nested.list[0]` | `******6789` for each | `**********` for each |
| `{ token: 12345678 }` | not probed | `{ token: 9999999999 }` |
| `"plain"` | `{ value: "plain" }` | `{ value: "plain" }` |
| `'{"token":"EXAMPLE-not-a-real-token-0123456789"}'` | not probed | `{ token: "**********" }` |
| `"null"`, `"123"` | `null`, `123` | same |
| `42`, `true`, `["a", 1]` | unchanged | unchanged |
| `new Error("x")` | `{}` | `{}` |
| A circular object | `{ message: "Error sanitizing object" }` | same |
| `{ note: "a".repeat(200001) }` | `{ message: "Input exceeds maximum allowed length" }` | same |

**Default parameters.** Replacing `writeLog` with a recorder showed that `DebugAndLog.error("m", undefined)`, `info("m", undefined)` and `log("m", undefined, undefined)` all reach `writeLog()` with `obj === null`. Every public method and `writeLog()` itself declare `obj = null`, and a default parameter replaces an explicit `undefined`. See [Findings](#findings).

## Findings

These do not conflict with the requirements. They change how the code and tests are written.

- **F1: `undefined` never reaches the Bridge path as `undefined`.** `writeLog(tag, message, obj = null)` turns an explicit `undefined` into `null`, so the `undefined` case of Requirement 2.1 is handled before the new code runs. The new code still tests for both values, as `LoggerBridge.log()` does, so it is correct if the default is ever removed. The unit test for `undefined` (U8) still runs, and asserts that no `details` property is present. PLAN.md Section 4.2 says the Console path prints `{ message: "Error sanitizing object" }` for `error(msg, err?.stack)` when the stack is missing. It does not: the default parameter turns the value into `null` on both paths. No requirement depends on that claim.
- **F2: the environment is read again on each call.** `getEnvType()` tests `DebugAndLog.nodeEnvHasChanged` without calling it, so the condition is always true and the environment variables are read on every `isProduction()` call (PLAN.md Section 7). The tests set `CACHE_DATA_ENV` per case and rely on this. Each test asserts `DebugAndLog.isProduction()` for its environment before it logs, so a later fix to `getEnvType()` that caches the value fails the precondition and does not pass silently.
- **F3: the log level is fixed at module load.** The Bridge path reads the private `#logLevel`, which `DebugAndLog.getLogLevel()` sets when the module loads. Setting `LOG_LEVEL` or `CACHE_DATA_LOG_LEVEL` in a test does not change it. Tests that need a tag to pass or to be suppressed assert the level first: `getLogLevel() >= INFO_LEVEL_NUM` for WARN and INFO, `getLogLevel() < DIAG_LEVEL_NUM` for DIAG and DEBUG. The property test uses only ERROR and LOG, which always pass.
- **F4: a JSON string that holds `null` produces no `details`.** `sanitize("null")` returns `null`, and `LoggerBridge.log()` omits `details` for `null`. The Console path prints `| null`. This follows Requirement 2.3 (the Sanitized details is what `sanitize()` returns) and is noted here only so it is not reported as a defect.
- **F5: Jest restores spies after each test.** `jest.config.mjs` sets `clearMocks: true` and `restoreMocks: true`, so spies are created in `beforeEach` or inside the test, never in `beforeAll`.
- **F6: `sanitize` cannot be spied on from a test.** `DebugAndLog.class.js` destructures `sanitize` from `./utils` when it loads, so a spy on the `utils` export does not reach the call. The tests observe the Mode call through `DebugAndLog.isProduction`, which is called on the Bridge path only as the argument of the Mode call. A spy that counts calls shows whether the Mode call ran (U15). A spy that throws exercises the `catch` (U14).

## Architecture

```
DebugAndLog.error() / warn() / info() / msg() / diag() / debug() / log()
  └─ writeLog(tag, message, obj = null)
       ├─ Bridge path (bridge && bridge.isActive && LoggerBridge class loaded)
       │    ├─ Level filter: switch on tag, sets shouldLog          (unchanged)
       │    ├─ if (shouldLog)
       │    │    ├─ level = LoggerBridge.mapLevel(tag)               (unchanged)
       │    │    ├─ details = obj when null or undefined             (new)
       │    │    │            else Mode call, or the fallback object (new)
       │    │    └─ bridge.log(level, message, details)              (argument changed)
       │    └─ return true                                           (unchanged)
       └─ Console path: baseLog() → util.inspect(Mode call)           (unchanged)
```

`DebugAndLog` owns the mode decision, and `LoggerBridge` stays a transport that does not require `DebugAndLog` or `utils.js` (D1). The Mode call is the Console path's exact expression (D2).

## Components and interfaces

### `DebugAndLog.writeLog()` (changed)

The `if (shouldLog)` block of the Bridge path, today:

```javascript
if (shouldLog) {
	const level = LoggerBridgeClass.mapLevel(tagUpper);
	bridge.log(level, message, obj);
}
```

becomes:

```javascript
if (shouldLog) {
	const level = LoggerBridgeClass.mapLevel(tagUpper);
	// >! Sanitize before the Powertools Logger, with the Console path's call and mode. Full mode in production,
	// >! and when the environment is unset or unrecognized (it fails safe to PROD). null and undefined pass through
	let details = obj;
	if (obj !== null && obj !== undefined) {
		try {
			details = sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() });
		} catch {
			// >! Fail closed: drop the object. Do not log or keep the error, because its message can quote the object
			details = { message: "Error sanitizing object" };
		}
	}
	bridge.log(level, message, details);
}
```

Notes:

- The block sits inside `if (shouldLog)`, after the Level filter, so a suppressed call makes no Mode call and no `bridge.log()` call, and `writeLog()` still returns `true` (Requirements 1.6 and 1.7).
- `let details = obj` is reached unchanged only when `obj` is `null` or `undefined`. For every other value, `details` is either the Mode call result or the fallback object (Requirements 1.5, 2.1 and 3.3).
- The `catch` has no binding, as `_getLoggerBridge()` in the same file already does, so the error cannot be logged, returned or passed on (Requirement 3.3.3). The fallback object is the same literal `sanitize()` returns for a value it cannot stringify (Requirement 3.3.2).
- `sanitize()` is documented not to throw, so in practice the `catch` runs only if something in the argument expression throws, such as `isProduction()`. Test U14 forces that case.
- The `sanitize` binding at the top of the file (`const { sanitize } = require("./utils")`) is reused. No new require, import or parse is added (Requirement 2.3.1).
- `sanitize()` returns a new value and does not change its input. It works on the text of `JSON.stringify(obj)` and parses the masked text, so the caller's object is not modified (Requirement 1.8).
- `message` is passed to `bridge.log()` as before and is not sanitized (Requirement 4.5).
- No other line of `DebugAndLog.class.js` changes, including the Console path, the Level filter, the `writeLog()` JSDoc and the production log-level cap in `getDefaultLogLevel()` (Requirements 3.4, 4.1, 4.6 and 6.2).

### `LoggerBridge.log()` (JSDoc only)

In the JSDoc of `log()` in `src/lib/utils/LoggerBridge.js`, after the line `When the Logger is inactive, this is a safe no-op.`, add:

```javascript
	 * 
	 * This method does not sanitize `obj`. The caller passes data that is
	 * already sanitized: `DebugAndLog.writeLog()` passes the result of
	 * `sanitize()`, in the same mode as its console output.
```

and change the `@param` line for `obj` to:

```javascript
	 * @param {Object|null} [obj=null] - Additional data to include as `details` property. Must already be sanitized by the caller
```

The `@param` type stays `{Object|null}`, so the documentation tests that compare JSDoc with signatures are not affected. The `@example` blocks stay as they are. No code in the file changes (Requirements 4.3 and 6.1).

## Behavior by Object argument

Mode is Full when `DebugAndLog.isProduction()` is `true` (`PROD`, no environment set, an unrecognized value) and Tail in `DEV` and `TEST`.

| Object argument | `details` before | `details` after | Requirement |
|-----------------|------------------|-----------------|-------------|
| `null`, or `undefined` turned into `null` by the default parameter | omitted | omitted | 2.1 |
| Object with a labelled value | the object itself, value in full | Mode call result, a new object | 1.1 to 1.5 |
| Non-JSON string | the string | `{ value: <string> }`, masked if it holds a `label=value` pair | 2.2 |
| JSON string | the string | the parsed, masked value (`null` for `"null"`, which omits `details`, F4) | 2.3 |
| Number, boolean, array | the value | `sanitize()` result: numbers and booleans unchanged, arrays masked by the array rules | 2.4 |
| `Error` | the `Error`, which Powertools serializes | `{}` | 2.4 |
| Circular object | the object | `{ message: "Error sanitizing object" }` | 3.1 |
| JSON text over 200,000 characters | the object | `{ message: "Input exceeds maximum allowed length" }` | 3.2 |
| The Mode call throws | not applicable | `{ message: "Error sanitizing object" }` | 3.3.2 |

For every row except `null` and `undefined`, `details` deep-equals the value the Console path passes to `util.inspect()` (Requirement 1.4). For `null` the Console path writes no object either. The Console path never sees `undefined` (F1).

## Error handling

- `sanitize()` catches its own errors and returns one of its two message objects. Those objects pass through as the Sanitized details (Requirements 3.1 and 3.2).
- The new `catch` covers anything else that throws in the Mode call. It sets the fallback object and does nothing else (Requirements 3.3.2 and 3.3.3).
- `LoggerBridge.log()` still catches and swallows its own errors, as today.
- `writeLog()` returns `true` on the Bridge path in every case, as today (Requirement 4.1).

## Correctness properties

- **Property 1: Bridge parity.** For every generated object `o` and every environment in `DEV`, `TEST`, `PROD`, unset and an unrecognized value, a call through `error()` or `log()` with the Bridge active makes exactly one Powertools Logger call. Its second argument has a `details` property that deep-equals `sanitize(o, { shouldMaskAll: DebugAndLog.isProduction() })` and is not `o` itself. After the call, `o` deep-equals a copy taken before the call. Validates Requirements 1.1 to 1.5, 1.8 and 5.10.
- **Property 2: no secret in Full mode.** For every generated object whose labelled values are strings, in `PROD`, unset and an unrecognized environment, no labelled value appears anywhere in `JSON.stringify()` of the arguments of any Powertools Logger call. Validates Requirements 1.2 and 5.3.1.

The unit tests cover the cases a generator does not reach: absent values, strings, non-object values, fallbacks, the throwing Mode call and the Level filter.

## Testing strategy

Both files follow the setup of `test/powertools/unit/powertools-init-tests.jest.mjs` and `test/logging/debug-and-log-sanitize-integration-tests.jest.mjs`. Neither starts a child process, calls `npm test` or makes a network call (Requirement 5.14). Secrets are made-up values such as `EXAMPLE-not-a-real-token-0123456789` (Requirement 5.15).

### Shared setup

```javascript
import { describe, it, expect, jest, beforeAll, beforeEach, afterEach } from "@jest/globals";
import util from "util";
import { saveEnv, restoreEnv, clearPowertoolsEnv, POWERTOOLS_ENV_VARS } from "../helpers/env-helper.mjs";

const PowertoolsInit = await import("../../../src/lib/tools/PowertoolsInit.js");
const { initPowertools, getLoggerBridge, TestHarness } = PowertoolsInit.default || PowertoolsInit;
const { resetForTesting } = TestHarness.getInternals();
const { DebugAndLog, sanitize } = await import("../../../src/lib/tools/index.js");
```

- `beforeEach`:
  1. `envSnapshot = saveEnv([...POWERTOOLS_ENV_VARS, "POWERTOOLS_LOG_LEVEL", ...DebugAndLog.ALLOWED_ENV_TYPE_VAR_NAMES])`.
  2. `clearPowertoolsEnv()`, and delete every name in `DebugAndLog.ALLOWED_ENV_TYPE_VAR_NAMES` and `POWERTOOLS_LOG_LEVEL`. `NODE_ENV` is left as Jest set it, as the existing logging tests do (F2).
  3. Spy on `console.log`, `console.info`, `console.warn`, `console.error` and `console.debug` with `mockImplementation()`. `initLogger()` writes a `console.warn` line.
  4. `resetForTesting()`, then `initPowertools()`. Assert `getLoggerBridge().isActive` is `true`.
  5. Spy on `info`, `warn`, `error` and `debug` of `getLoggerBridge().instance` with `mockImplementation()`, so the real Logger writes nothing to stdout.
  6. Clear the console spies, so later assertions see only calls made by the test.
- `afterEach`: `jest.restoreAllMocks()`, `resetForTesting()`, `restoreEnv(envSnapshot)` (Requirement 5.13).
- A helper `loggerCalls()` returns the calls of the four Logger spies in order, each as `{ method, args }`. A helper `onlyCall()` asserts there is exactly one and returns it.
- A helper `setEnv(label)` sets `CACHE_DATA_ENV` to `DEV`, `TEST`, `PROD` or `STAGING` (the unrecognized value), or leaves it deleted for `unset`, then asserts `DebugAndLog.isProduction()` is `false` for `DEV` and `TEST` and `true` for the others.

### File A: `test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs`

`SECRET = "EXAMPLE-not-a-real-token-0123456789"`. `secretObject()` returns a new `{ token: SECRET, user: "jane", count: 3, nested: { password: SECRET, list: [{ apiKey: SECRET }] } }` on each call.

Writers, with the Logger method each one reaches: `error()` to `error`, `warn()` to `warn`, `info()` to `info`, and `log(message, "LOG", obj)` to `info`. A `beforeAll` asserts `DebugAndLog.getLogLevel() >= DebugAndLog.INFO_LEVEL_NUM` (F3).

| ID | Test | Requirements |
|----|------|--------------|
| U1 to U3 | `describe.each` over `PROD`, `unset`, `STAGING` and each writer: `details.token`, `details.nested.password` and `details.nested.list[0].apiKey` are `"**********"`, `details.user` is `"jane"` and `details.count` is `3` | 1.2, 5.3 |
| U1s to U3s | In the same three environments, for each writer: `JSON.stringify()` of every Logger call's arguments contains neither `SECRET` nor `"6789"` | 5.3.1 |
| U4, U5 | `describe.each` over `DEV`, `TEST` and each writer: the three labelled values are `"******6789"` | 1.3, 5.3 |
| U6 | For each of the five environments: `details` deep-equals `sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() })`. Then `resetForTesting()` turns the Bridge off, the same writer logs the same object, and the console line equals `util.format("[%s] %s | %s", TAG, "My Object", util.inspect(details, { depth: null }))` | 1.4, 5.4 |
| U7 | `details` is not the object passed in (`not.toBe`), for an object and for an array | 1.5, 5.4 |
| U8 | `writeLog("INFO", "m", null)`, `writeLog("INFO", "m", undefined)`, `error("m")` and `error("m", undefined)` each make one Logger call whose second argument has no `details` property | 2.1, 5.5 |
| U9 | In `PROD`, `info("m", "plain text")` gives `details` equal to `{ value: "plain text" }` | 2.2, 5.6 |
| U10 | `info("m", JSON.stringify({ token: SECRET, user: "jane" }))` gives `{ token: "**********", user: "jane" }` in `PROD` and `{ token: "******6789", user: "jane" }` in `DEV` | 2.3, 5.6 |
| U11 | `42`, `true`, `[{ token: SECRET }, 1]` and `new Error(SECRET)` each give `details` equal to `sanitize(value, { shouldMaskAll: true })` in `PROD`. The array gives `[{ token: "**********" }, 1]` and the `Error` gives `{}` | 2.4 |
| U12 | A circular object gives `{ message: "Error sanitizing object" }`, and the serialized Logger arguments do not contain `SECRET` | 3.1, 5.7 |
| U13 | `{ note: "a".repeat(200001), token: SECRET }` gives `{ message: "Input exceeds maximum allowed length" }` | 3.2 |
| U14 | `jest.spyOn(DebugAndLog, "isProduction").mockImplementation(() => { throw new Error("EXAMPLE " + SECRET); })`: `info("m", secretObject())` resolves, `writeLog()` returns `true`, `details` is `{ message: "Error sanitizing object" }`, and neither the Logger arguments nor any console spy argument contains `SECRET` | 3.3.2, 3.3.3 |
| U15 | `POWERTOOLS_LOG_LEVEL=DEBUG` set before `initPowertools()` (re-run in the test after `resetForTesting()`), `getLogLevel() < DIAG_LEVEL_NUM` asserted, and `isProduction` spied on without a mock implementation: `writeLog("DEBUG", ...)`, `writeLog("DIAG", ...)`, `debug()` and `diag()` with `secretObject()` make no call on any of the four Logger spies, make no `isProduction()` call, and `writeLog()` returns `true` | 1.6, 1.7, 3.4, 5.8 |
| U16 | `structuredClone(obj)` taken before `error("m", obj)` deep-equals `obj` after the call, for `secretObject()` and for an object with a JSON string under `body` | 1.8, 5.9 |
| U17 | The `message` argument of the Logger call is the message passed in, unchanged, including a message that contains `token=EXAMPLE` | 4.5 |

In U15 the test calls `resetForTesting()`, sets `POWERTOOLS_LOG_LEVEL`, calls `initPowertools()` again and spies on the new Logger instance, because the `beforeEach` spies belong to the instance it replaced. U14 and U15 install the `isProduction` spy after `setEnv()`, whose own `isProduction()` assertion would otherwise throw (U14) or be counted (U15).

U15 relies on F6: on the Bridge path `isProduction()` is called only inside the Mode call, so no call means no Mode call. U15 also covers the production cap of Requirement 3.4: the Powertools level is set to DEBUG, and `DebugAndLog` still filters the call out first.

### File B: `test/powertools/property/debugandlog-bridge-sanitize-property-tests.jest.mjs`

Generators, built so every draw is a plain JSON value that `sanitize()` accepts (Requirement 5.11):

```javascript
const LABEL_KEYS = ["token", "apiKey", "password", "clientSecret", "sessionId", "jwt", "credential", "cookie", "x-api-key"];
// Secret values: an uppercase prefix and a run of letters and digits. No whitespace, so a scheme word
// cannot form, and the prefix cannot occur in a neighbor value, which is lowercase only
const secretValue = fc.stringMatching(/^[A-Za-z0-9]{12,24}$/).map((tail) => "EXAMPLE-" + tail);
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
```

- Labelled entries are spread last, so a neighbor key that equals a label key cannot replace a secret value.
- The generator is not filtered. Size is bounded by construction: at most 5 flat entry maps of at most 8 members, each well under 100 characters of JSON, so every draw is far below the 200,000-character limit. Values are strings, integers, booleans and `null`, so `JSON.stringify()` cannot fail and the round trip is exact.
- A neighbor key can itself be a label, such as `key` or `pin`, and get masked. That does not affect either property: Property 1 compares with `sanitize()` and Property 2 checks only the secret values.
- `environment = fc.constantFrom("DEV", "TEST", "PROD", "unset", "STAGING")` and `writer = fc.constantFrom("error", "log")`. ERROR and LOG always pass the Level filter (F3).

Each run sets the environment with `setEnv()`, calls `mockClear()` on the four Logger spies, takes `structuredClone(obj)`, awaits the writer, then asserts.

| ID | Property | `numRuns` |
|----|----------|-----------|
| P1 | Property 1. Inside each run, `onlyCall()` returns one call, `args[1].details` deep-equals `sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() })`, `args[1].details` is not `obj`, and `obj` deep-equals the copy | 200 |
| P2 | Property 2, with `environment = fc.constantFrom("PROD", "unset", "STAGING")`. For every value of every labelled entry in the draw, the serialized Logger arguments do not contain it | 100 |

Neither `fc.assert` call passes a `seed` option (Requirement 5.12). `numRuns` is 200 for P1 because it spans ten environment and writer pairs.

P2 is not vacuous: the generator is not filtered by the asserted predicate, and the current code fails it on the first draw.

### Fail-before checks

Run both new files against the unchanged source before the code change. Expected:

- **Fail:** U1 to U5, U1s to U3s, U6 (the first `toEqual`), U7, U9, U10, U11 for the array and the `Error`, U12, U13, U14, P1 and P2.
- **Pass:** U8 (absent values are already omitted), U11 for `42` and `true` (`sanitize()` returns them unchanged), U15 (the Level filter already suppresses), U16 (the current code does not modify the object either) and U17.

Each failure must show `details` holding the unsanitized value, or the caller's own reference. A test that fails for any other reason, or a test in the Fail list that passes, is looked at and fixed before the code change.

## Documentation changes

### `docs/features/tools/README.md`, "DebugAndLog Class"

Replace the sentence:

> When the Powertools Logger integration is active, the object is passed to the Powertools Logger as `details` and `sanitize()` is not applied.

with:

> When the Powertools Logger integration is active, the object is sanitized the same way and passed to the Powertools Logger as `details`.

The sentence before it, "Only the object argument is sanitized, not the message string, so do not put a secret in the message.", stays (Requirements 6.3 and 6.8).

### `docs/features/tools/powertools-integration.md`

Directly under the `# AWS Lambda Powertools Integration` heading, before `## Overview`, add (Requirements 6.5 and 6.6):

> **Important**: In v1.3.15 through v1.4.2, @63klabs/cache-data does not start the Powertools integration on its own. Adding the Powertools Layer or installing the packages does not enable it, so the automatic behavior described on this page and the `tools.PowertoolsInit` examples do not apply in these versions. See [#278](https://github.com/63Klabs/cache-data/issues/278).

In `## Structured logging`, after the second JSON example and before `### Log level mapping`, add (Requirement 6.4):

> The `details` property holds the object passed to `DebugAndLog`, after `sanitize()`, in the same mode as console output. In production, and when no environment is set, every matched value is fully masked. In `DEV` and `TEST` the last few characters are kept. A string becomes `{ "value": "..." }`, or the parsed and masked value when it holds JSON, and an `Error` object becomes `{}`. With no object, the entry has no `details` property. The message is not sanitized.

Nothing else on the page changes (Requirement 6.7). The rest of the page is rewritten under #278 (D8).

## CHANGELOG entry

Under `## v1.4.2 (unreleased)`, `### Security`, after the entry titled "`sanitize()` masks secrets inside JSON held in a string" and its sub-bullet, add (Requirement 7):

```markdown
- **`DebugAndLog` sanitizes objects sent to the Powertools Logger** - When the Powertools Logger integration was active, `DebugAndLog` passed the logged object to the Powertools Logger without `sanitize()`, so a value under a masked label was written in full to the `details` property of the log entry, in every environment. `details` is now masked in the same mode as console output: no character of a matched value in production or with no environment set, and the last few characters in `DEV` and `TEST`. A string `details` becomes `{ value: ... }`, or the parsed and masked value when it holds JSON, and an `Error` object becomes `{}`, as console output already shows. Log queries or metric filters that match raw `details.*` values may stop matching. The message string is still not sanitized. Affects v1.3.15 through v1.4.1, only for applications that start the Powertools integration themselves, because the package does not start it on its own. `docs/features/tools/powertools-integration.md` now has a note saying so, since the page described the integration as starting automatically. [Spec: 1-4-2-debugandlog-objects-bypass-sanitize-on-the](.kiro/specs/1-4-2-debugandlog-objects-bypass-sanitize-on-the/) addresses [#275](https://github.com/63klabs/cache-data/issues/275)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
```

The entry has no exploit steps, payloads or reproduction code (Requirement 7.6). No other line of `CHANGELOG.md` changes (Requirement 7.9).

## Files changed

| File | Change |
|------|--------|
| `src/lib/tools/DebugAndLog.class.js` | The `if (shouldLog)` block of the Bridge path |
| `src/lib/utils/LoggerBridge.js` | JSDoc of `log()` only |
| `test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs` | New |
| `test/powertools/property/debugandlog-bridge-sanitize-property-tests.jest.mjs` | New |
| `docs/features/tools/README.md` | One sentence |
| `docs/features/tools/powertools-integration.md` | The note and one paragraph |
| `CHANGELOG.md` | One Security entry |
| `.kiro/specs/1-4-2-debugandlog-objects-bypass-sanitize-on-the/` | This spec |

No other file changes, including `types/`, `package.json`, `package-lock.json`, `src/index.js`, `src/lib/tools/index.js` and `src/lib/tools/PowertoolsInit.js` (Requirements 4.2, 4.3, 4.7 and 8.7).

## Traceability

| Requirement | Design section | Tests |
|-------------|----------------|-------|
| 1.1 to 1.5 | `DebugAndLog.writeLog()`, Behavior by Object argument | U1 to U7, P1 |
| 1.6, 1.7 | `DebugAndLog.writeLog()` notes | U15 |
| 1.8 | `DebugAndLog.writeLog()` notes | U16, P1 |
| 1.9 | `DebugAndLog.writeLog()` code | Review in task 3.1 |
| 2.1 | Behavior by Object argument, F1 | U8 |
| 2.2, 2.3, 2.3.1 | Behavior by Object argument, F4 | U9, U10, review in task 3.1 |
| 2.4 | Behavior by Object argument | U11 |
| 3.1, 3.2 | Error handling | U12, U13 |
| 3.3, 3.3.1 | `DebugAndLog.writeLog()` notes | U1s to U3s, U12, U14, P2, review in task 3.1 |
| 3.3.2, 3.3.3 | Error handling | U14 |
| 3.4 | `DebugAndLog.writeLog()` notes | U15 |
| 4.1 to 4.8 | Files changed | Existing suites, task 4 |
| 5.1 to 5.15 | Testing strategy | Files A and B |
| 6.1 to 6.8 | `LoggerBridge.log()`, Documentation changes | Documentation tests, task 5 |
| 7.1 to 7.9 | CHANGELOG entry | Task 6 |
| 8.1 to 8.7 | Testing strategy | Tasks 4 and 6 |

## Open issues for the user

None. The findings above change no requirement and need no decision.
