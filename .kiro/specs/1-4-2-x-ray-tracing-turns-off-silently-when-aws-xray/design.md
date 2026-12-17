# Design Document

## Overview

This design covers the requirements in [requirements.md](requirements.md). Claims C1 to C14, gaps G1 to G7, decisions D1 to D10 and spin-offs S1 to S3 are in [PLAN.md](PLAN.md), which is locked. The issue is [ISSUE.md](ISSUE.md) ([#289](https://github.com/63klabs/cache-data/issues/289)).

A new internal module, `src/lib/utils/XRayUnavailableWarning.js`, holds one function, `warnXRayUnavailable(error)`. It writes at most one `console.warn` line per process. Both places that require `aws-xray-sdk-core` call it from their `catch`:

- `initializeXRay()` in `AWS.classes.js` (Direct path).
- The `RawXRayProvider` constructor in `TracingProvider.js` (Powertools path).

The other changes are small:

- `RawXRayProvider` gains a read-only getter, `isAvailable`, that is `true` only when the provider holds the SDK.
- `initTracer()` selects `RawXRayProvider` only when `isXRayEnvOn()` is `true` and the constructed provider's `isAvailable` is `true`. Otherwise it selects `NoOpTracingProvider`, so the start-up line reads `tracer=none`.
- `AWS.INFO` gains `AWSXRayLoaded`. `AWSXRayOn` is unchanged.
- `ApiRequest.class.js` builds `xRayProxy` as the mock object always and no longer calls `getSegment()` at load.
- `package.json` declares `aws-xray-sdk-core` `^3.3.0` as an optional peer dependency.
- The X-Ray setup pages list the install step, and the type comments of `XRay` and `AWSXRay` name the missing-SDK case.

When the SDK is present, nothing changes except the removed cold-start error line. No code path gains a throw.

> **Release (D3).** This feature ships in the v1.4.2 PATCH release and follows the release's documented departure from AGENTS.md section 2.2. The spec stays in this directory. No task starts before the [Version check](#version-check) passes.

## Design goals

1. A function that requests X-Ray without a usable SDK gets exactly one warning line per process, with no require stack, and keeps serving requests (Requirements 2, 3 and 4.6).
2. The Powertools start-up line and the selected provider match what the process can actually trace (Requirement 5).
3. The public surface grows by one field, `AWS.INFO.AWSXRayLoaded`. No export, signature, parameter, default or environment variable changes (Requirements 6 and 9).
4. Loading the package with X-Ray on and the SDK present writes nothing from the X-Ray SDK (Requirement 7).
5. Every behavior change has a test that fails on the Current implementation. Every property test follows `.kiro/steering/test-execution-monitoring.md` (Requirement 11).

## Version check

Requirement 1 is a procedure. The first task of `tasks.md` runs it and stops on any failure.

1. Read `version` from `package.json`. Continue only if it is `1.4.2`.
2. Run the lookup of `.kiro/steering/changelog-convention-package.md` on `CHANGELOG.md`, read-only. Stop and ask the user if `## v1.4.2` has a date, if there is more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`. On 2026-12-17 the only open heading is `## v1.4.2 (unreleased)` (`CHANGELOG.md:11`), so the check passes today.
3. The spec directory stays `1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray`.

The change is MINOR-class under AGENTS.md 2.2, because it adds a field and a peer declaration. It ships as a PATCH, and the CHANGELOG entries state that departure (D3).

## Findings

`node_modules` was installed with `npm ci` for this design (Node.js 24.13.0, npm 11.6.2, `aws-xray-sdk-core` 3.12.0). The findings below were observed in this checkout at `6247445`, not only read.

- **F1. The three symptoms reproduce on the Current implementation.**
  - Direct path, SDK blocked, `CACHE_DATA_AWS_X_RAY_ON=true`: loading the package and reading `AWS.s3` writes nothing. `AWS.INFO.AWSXRayOn` is `true` and `tools.AWSXRay` is `null`.
  - Opted in with `CACHE_DATA_POWERTOOLS_LOGGER=true`, SDK blocked, `CACHE_DATA_AWS_X_RAY_ON=true`: the start-up line is `[PowertoolsInit] tracer=raw-xray logger=on metrics=off`, and the first `AWS.s3` read writes `[WARN] RawXRayProvider.instrumentClient failed: Cannot read properties of null (reading 'captureAWSv3Client')`. This confirms C3.
  - `LAMBDA_TASK_ROOT=/var/task`, no `_X_AMZN_TRACE_ID`, SDK present, `CACHE_DATA_AWS_X_RAY_ON=true`: loading the package writes `Error: Missing AWS Lambda trace data for X-Ray. Ensure Active Tracing is enabled and no subsegments are created outside the function handler.` followed by a stack whose fifth line is `ApiRequest.class.js:137:49`. This confirms C10.
- **F2. The same call writes an error outside Lambda too.** Without `LAMBDA_TASK_ROOT`, loading with X-Ray on and the SDK present writes `[ERROR] Error: Failed to get the current sub/segment from the context.` and a stack (11 lines in total). Removing the module-level `getSegment()` call removes both lines. The CHANGELOG entry names both, and a child test covers both (test file D).
- **F3. The SDK binds `console.error` when it loads.** `createLoggerForLevel()` in `aws-xray-sdk-core/dist/lib/logger.js` stores `console[level]` at SDK load time. A `jest.spyOn(console, "error")` installed after the SDK loaded does not see the cold-start line. The stored function still writes through `process.stderr.write`. Child scenarios therefore record at the stream level, as `test/powertools/fixtures/powertools-load-child.cjs` already does.
- **F4. The `aws-classes-child` runner drops stderr on success.** `runChild()` in `test/helpers/aws-classes-child-runner.mjs` returns `stderr: ""` when the child exits 0, and `console.warn` writes to stderr. The child records its own output and returns it in the `RESULT:` line.
- **F5. The runner clears only the two X-Ray variables.** `buildChildEnv()` starts from `process.env`. A developer shell with `AWS_XRAY_CONTEXT_MISSING=IGNORE_ERROR` would hide the cold-start line, so the test of Requirement 11.4 would also pass against the Current implementation. A shell with `LAMBDA_TASK_ROOT` or a Powertools flag would change every child. Requirement 11.12 requires removing these variables, so `buildChildEnv()` is extended (test change C).
- **F6. The first line of a `MODULE_NOT_FOUND` message identifies the missing module.** On Node.js 24.13.0:
  - SDK missing: `Cannot find module 'aws-xray-sdk-core'\nRequire stack:\n- /tmp/[eval]`.
  - A dependency of the SDK missing: `Cannot find module 'cls-hooked-missing'\nRequire stack:\n- /tmp/xr-nested/node_modules/aws-xray-sdk-core/index.js\n- /tmp/xr-nested/[eval]`.

  Only the second error names the SDK, and only after the first line break. The `blockModules()` stub of the child fixture throws `Cannot find module 'aws-xray-sdk-core'` with no require stack, which is also classified as SDK missing.
- **F7. `jest.doMock()` can make the SDK unloadable in process.** A probe in this checkout called `jest.doMock("aws-xray-sdk-core", factory)` with a factory that throws a `MODULE_NOT_FOUND` error. After that call, `require("aws-xray-sdk-core")` inside an already-loaded CommonJS module (`TracingProvider.js`) threw that error with `code` and `message` intact, on every call. `jest.dontMock("aws-xray-sdk-core")` restored the real, cached module. The `initTracer()` property test therefore runs in process and can cover all 16 combinations. It needs no child process per run.
- **F8. The Powertools Tracer requires the SDK at its own top level.** `@aws-lambda-powertools/tracer/lib/cjs/Tracer.js:20` and `provider/ProviderService.js:7` require `aws-xray-sdk-core`. In a real function without the SDK, `tryImport("@aws-lambda-powertools/tracer")` fails, so the Powertools Tracer capability is not enabled and the branch of Requirement 5.1 applies. In the property test, the real Tracer must be loaded into the Jest registry before any SDK stub. Otherwise the "instance created" case cannot be produced.
- **F9. "Capability enabled, instance `null`" needs a Tracer that throws, not a missing package.** A missing `@aws-lambda-powertools/tracer` makes `tryImport()` return `false`, which disables the capability. The property test therefore stubs the package with a module whose `Tracer` constructor throws. `tryImport()` succeeds, and `PowertoolsTracerProvider.instance` is `null`.
- **F10. No existing assertion encodes `raw-xray` without the SDK.** These tests assert `raw-xray`: `tracer-provider-selection-property-tests`, `powertools-init-tests` (`:248`, `:257`), `powertools-opt-in-unit-tests` (`:301-304`) and `powertools-module-load-integration-tests` (`:206-207`). All of them run with the SDK installed as a devDependency, so after the change they still get `raw-xray`. The change clause of Requirement 11.16 does not apply. Baseline: these files plus `aws-xray-load-tests`, `tracing-provider-tests`, `aws-classes-tests` and the three `api-request-xray` files pass (9 suites, 250 tests).
- **F11. Observed `npm install` beside SDK 2.x (Requirement 8.5).** A tarball of this package with the new peer range was packed, then installed with npm 11.6.2 into three scratch projects under `/tmp`:

  | Project already has | Result |
  |---------------------|--------|
  | `aws-xray-sdk-core@2.5.0` | Exit 1, `ERESOLVE`: `Could not resolve dependency: peerOptional aws-xray-sdk-core@"^3.3.0" from @63klabs/cache-data@1.4.2` and `Conflicting peer dependency: aws-xray-sdk-core@3.12.0`. With `--legacy-peer-deps` it installs, and 2.5.0 stays. |
  | `aws-xray-sdk-core@3.3.0` | Exit 0 |
  | No SDK | Exit 0. No `aws-xray-sdk-core` is installed. |

  PLAN.md Section 8 expected a peer conflict. The conflict is confirmed and blocks the install.
- **F12. `npm install --package-lock-only` rewrites unrelated lock entries.** Run on a copy, it added the two root fields. It also removed `node_modules/@emnapi/core` and `node_modules/@emnapi/runtime`, and flipped seven `"peer": true` flags. That breaks Requirement 8.4. Editing only `packages[""].peerDependencies` and `packages[""].peerDependenciesMeta` by hand gives a lock that `npm ci` accepts (exit 0) and leaves byte-identical.
- **F13. `AWS` becomes unused in `ApiRequest.class.js`.** Line 4 destructures `{AWS, AWSXRay}`, and `AWS` is used only at line 137. The destructure becomes `{AWSXRay}`. ESLint already reports 19 errors in the four source files at baseline (none from this spec), so lint is not a gate. This change adds no lint error.
- **F14. Affected version ranges, from git history and `CHANGELOG.md`.**
  - The silent `catch` in `initializeXRay()` came in `1ce6f69` (2025-07-15, `package.json` 1.2.10, released as `## 1.2.10 (2025-07-15)`). Before it, `AWS.classes.js` required the SDK without a `try`, so a missing SDK threw at load. Silent loss affects v1.2.10 through v1.4.1.
  - The module-level `AWS.XRay.getSegment()` came in `b5853a5` (2025-03-18, 1.1.4, released as `## 1.1.4 (2025-03-18)`). The cold-start line affects v1.1.4 through v1.4.1.
  - The module-load call of `initPowertools()`, and with it the start-up line, came in `2723b8f` (2026-12-13). That is after v1.4.1 (2026-11-12). No released version selects a provider at load or writes the start-up line.
- **F15. `node scripts/audit-documentation.mjs` exits 1 at baseline.** It reports 23 critical errors: 12 invalid examples and 11 incomplete JSDoc blocks. Four are in files this spec touches: the `TestHarness` blocks of `TracingProvider.js` and `PowertoolsInit.js`, `flushMetrics` in `PowertoolsInit.js`, and the examples at `docs/features/tools/powertools-integration.md` lines 203, 213 and 254, which are not X-Ray sentences (D7). The documentation tests pass (16 suites, 96 tests) and `npm run test:types` passes. Resolved by Q1 (option A): no new critical error, and a count of 23 or fewer.
- **F16. An SDK that loads but fails in `captureHTTPsGlobal()` gives different Direct and Powertools outcomes.** `initializeXRay()` sets `AWSXRay = null` and writes the Initialization-failure warning. On the Powertools path, the later `require()` in `RawXRayProvider` returns the cached module, so `isAvailable` is `true` and `raw-xray` is selected. That is the Current implementation's selection, and Requirement 5.1 bases selection on loadability. One warning is written in total. The design keeps this behavior.
- **F17. The Warning helper reads the X-Ray variables itself.** `AWS.classes.js` requires the helper, and so do `TracingProvider.js` and, through it, `PowertoolsInit.js`. If the helper required `AWS.classes.js` (for `isTrue`) or `PowertoolsInit.js` (for `isTruthyEnvValue`), it would form a require cycle. The helper therefore has a small private check with the same rule for string values (`"true"` in any case, or `"1"`). It decides only which names appear in the warning text. Merging the parsers stays out of scope (PLAN.md Section 7).
- **F18. `instanceof Error` is not enough under Jest.** Jest runs modules in a `vm` context, so an error created in another realm fails `instanceof Error` in package code. The helper also accepts a value whose `Object.prototype.toString` tag is `[object Error]`.

## Architecture

```mermaid
flowchart TD
	A["require('@63klabs/cache-data')"] --> B["tools/index.js requires AWS.classes.js"]
	B --> C{"USE_XRAY?"}
	C -- no --> D["AWSXRay = null<br/>no require, no warning"]
	C -- yes --> E["initializeXRay(): require SDK,<br/>captureHTTPsGlobal x2"]
	E -- ok --> F["AWSXRay = SDK"]
	E -- throws --> G["AWSXRay = null<br/>warnXRayUnavailable(error)"]
	D --> H["ApiRequest.class.js loads:<br/>xRayProxy = mock object, no getSegment()"]
	F --> H
	G --> H
	H --> I["initPowertools() (last statement)"]
	I --> J{"Opted in?"}
	J -- no --> K["Early return (unchanged)"]
	J -- yes --> L["initTracer()"]
	L --> M{"Tracer capability on<br/>and instance created?"}
	M -- yes --> N["powertools-tracer"]
	M -- no --> O{"isXRayEnvOn()?"}
	O -- no --> P["none"]
	O -- yes --> Q["new RawXRayProvider()<br/>(require fails: warnXRayUnavailable)"]
	Q --> R{"provider.isAvailable?"}
	R -- yes --> S["raw-xray"]
	R -- no --> P
	G -.->|"first call writes"| W["one console.warn line per process"]
	Q -.->|"later call writes nothing"| W
```

`XRayUnavailableWarning.js` requires no module. `AWS.classes.js` and `TracingProvider.js` require it, so no cycle forms. Node.js caches the module under one resolved path, so both callers share one once-per-process flag. Under Jest, they share it within one test file's registry.

## Components and interfaces

### New module `src/lib/utils/XRayUnavailableWarning.js` (internal)

The module is not exported from `src/index.js` or `src/lib/tools/index.js` and is not declared in `types/` (Requirement 2.2). It follows the shape of the other modules in `src/lib/utils/`: a module JSDoc header marked `@private`, then the function, then `TestHarness`, then `module.exports`.

```javascript
"use strict";
/**
 * One-time warning written when X-Ray is requested and aws-xray-sdk-core cannot be used.
 *
 * Used by initializeXRay() in AWS.classes.js and by the RawXRayProvider constructor in
 * TracingProvider.js. Writes at most one console.warn line per process, whichever caller
 * is first. Uses console, not DebugAndLog, so AWS.classes.js gains no import of DebugAndLog.
 *
 * @private
 * @module src/lib/utils/XRayUnavailableWarning
 */

const XRAY_PACKAGE = "aws-xray-sdk-core";
const XRAY_VARIABLES = Object.freeze(["CacheData_AWSXRayOn", "CACHE_DATA_AWS_X_RAY_ON"]);
const FALLBACK_MESSAGE = "Unknown error";
const LINE_BREAK = /\r\n|\r|\n/;

let hasWarned = false;

function isErrorLike(value) { /* instanceof Error, or toString tag "[object Error]" (F18) */ }
function firstLine(text) { return String(text).split(LINE_BREAK)[0]; }
function isSdkMissing(error) {
	// >! Classify by the first line only: later lines are the require stack (F6)
	return isErrorLike(error)
		&& error.code === "MODULE_NOT_FOUND"
		&& typeof error.message === "string"
		&& firstLine(error.message).includes(`'${XRAY_PACKAGE}'`);
}
function requestingVariables() { /* names whose value is "true" (any case) or "1"; both names joined by " or " when none is (F17) */ }
function buildWarning(error) { /* see "Warning text" below */ }

/**
 * Write one warning that X-Ray tracing is off because aws-xray-sdk-core could not be
 * loaded or initialized. Only the first call in a process writes; later calls return
 * without writing. Never throws.
 *
 * @param {*} error - The value caught while requiring or initializing aws-xray-sdk-core
 * @returns {boolean} true when this call wrote the warning, false otherwise
 * @private
 * @example
 * try {
 *   AWSXRay = require("aws-xray-sdk-core");
 * } catch (error) {
 *   AWSXRay = null;
 *   warnXRayUnavailable(error);
 * }
 */
function warnXRayUnavailable(error) {
	if (hasWarned) {
		return false;
	}
	// Set first, so a failure below still counts as the one warning (Requirement 2.9)
	hasWarned = true;
	try {
		console.warn(buildWarning(error));
		return true;
	} catch {
		return false;
	}
}

class TestHarness {
	/** getInternals() returns { buildWarning, isSdkMissing, resetForTesting } (JSDoc per the steering file, with @example) */
}

module.exports = { warnXRayUnavailable, TestHarness };
```

- `buildWarning()` and its helpers run inside the `try`. A `message` or `code` getter that throws, or a `console.warn` that throws, makes the call return `false` without writing (Requirement 2.10).
- `resetForTesting()` sets `hasWarned = false`. No package code calls it (Requirement 2.12). The `TestHarness` JSDoc includes `@example`, so this module adds no audit error (F15).
- `getInternals()` exposes `buildWarning` and `isSdkMissing` so that unit tests can check the text without spying on `console`.

#### Warning text

The text is fixed, so docs and tests can quote it exactly.

| Kind | Condition | Line written |
|------|-----------|--------------|
| Missing-SDK warning | `isSdkMissing(error)` | `[WARN] X-Ray tracing is off. <variables> requested it, but aws-xray-sdk-core is not installed (<code>). Run npm install aws-xray-sdk-core in the function.` |
| Initialization-failure warning | Error-like with a string `message` whose first line is not empty | `[WARN] X-Ray tracing is off. aws-xray-sdk-core could not be initialized: <first line of message>` |
| Initialization-failure warning, fallback | Not error-like, no string `message`, or an empty first line | `[WARN] X-Ray tracing is off. aws-xray-sdk-core could not be initialized: Unknown error` |

- `<variables>` is `CACHE_DATA_AWS_X_RAY_ON`, `CacheData_AWSXRayOn`, or both joined by ` and `, depending on which variables hold a truthy value when the helper runs. If neither does, for example because a test changed `process.env` after load, both names are joined by ` or `.
- `<code>` is `String(error.code)`. That is always `MODULE_NOT_FOUND` for this kind, but the helper takes it from the error (Requirement 2.4).
- Every part is either a constant without a line break or a first line, so the warning is one line (Requirement 2.8). The require stack is always after the first line break (F6), so it never appears.
- Every line starts with `[WARN] X-Ray tracing is off.`. Tests count X-Ray warnings by this prefix.

The line that the docs quote, for `CACHE_DATA_AWS_X_RAY_ON=true` with the SDK not installed:

```text
[WARN] X-Ray tracing is off. CACHE_DATA_AWS_X_RAY_ON requested it, but aws-xray-sdk-core is not installed (MODULE_NOT_FOUND). Run npm install aws-xray-sdk-core in the function.
```

### `src/lib/tools/AWS.classes.js` (changed, public)

```javascript
const { warnXRayUnavailable } = require("../utils/XRayUnavailableWarning.js");
// ...
const initializeXRay = () => {
	if (!xrayInitialized && USE_XRAY) {
		try {
			AWSXRay = require("aws-xray-sdk-core");
			// captureOptions and both captureHTTPsGlobal() calls unchanged
		} catch (error) {
			AWSXRay = null;
			warnXRayUnavailable(error);
		}
		xrayInitialized = true;
	}
	return AWSXRay;
};
```

- The `require` of the helper goes at the top of the file. The helper requires nothing, so load order is unchanged. The module-load call `if (USE_XRAY) { initializeXRay(); }` stays before `module.exports` (Requirement 3.4).
- When `USE_XRAY` is `false`, `initializeXRay()` neither requires the SDK nor calls the helper (Requirement 3.2).
- `INFO` adds one property, after `AWSXRayOn`:

  ```javascript
  AWSXRayOn: USE_XRAY,
  AWSXRayLoaded: this.XRay !== null
  ```

  `this.XRay` calls `initializeXRay()`. That returns the stored value after the load-time call, and returns `null` without a `require` when `USE_XRAY` is `false` (Requirements 6.1 and 6.4).
- The `INFO` getter JSDoc gets a description that states both meanings in the words of Requirement 6.7, plus an `@example`. `@returns` stays `{object}`. The `AWS` class JSDoc gets `@property {object} INFO`, `@property {boolean} INFO.AWSXRayOn` and `@property {boolean} INFO.AWSXRayLoaded`, with the same wording.
- `captureHttp()` and `#XRayOn` are not touched (S1, Requirement 14.6).

### `src/lib/utils/TracingProvider.js` (changed, internal)

```javascript
const { warnXRayUnavailable } = require("./XRayUnavailableWarning.js");
// ...
class RawXRayProvider {
	#xray = null;

	constructor() {
		try {
			this.#xray = require("aws-xray-sdk-core");
		} catch (error) {
			this.#xray = null;
			warnXRayUnavailable(error);
		}
	}

	/**
	 * Whether this provider holds aws-xray-sdk-core.
	 * ...
	 * @returns {boolean} true when the X-Ray SDK was loaded by the constructor
	 * @example
	 * const provider = new RawXRayProvider();
	 * if (!provider.isAvailable) {
	 *   // aws-xray-sdk-core could not be loaded; one X-Ray warning was written
	 * }
	 */
	get isAvailable() { return this.#xray !== null; }
	// name, instrumentClient(), captureHttp(), openSubsegment(), closeSubsegment(), addError() unchanged
}
```

- **Name.** The getter is `isAvailable`. It follows the boolean prefix rule of the naming steering and `LoggerBridge.isActive`.
- **Read-only.** There is no setter, and the getter reads the private field only. It never requires the SDK again (Requirement 4.3).
- **JSDoc.** The class JSDoc replaces "the provider will simply have a null internal reference" with a statement that a failed `require` writes one X-Ray warning and leaves `isAvailable` `false`, and that `initTracer()` does not select a provider whose `isAvailable` is `false` (Requirement 4.5). The constructor comment "provider won't be selected if import fails" becomes true and stays.
- `NoOpTracingProvider` and `PowertoolsTracerProvider` do not get the getter. No caller needs it.

### `src/lib/tools/PowertoolsInit.js` (changed, internal)

A new private function holds the rule of Requirement 5.1, so both branches of `initTracer()` apply it the same way.

```javascript
/**
 * Create a RawXRayProvider when X-Ray env is on and aws-xray-sdk-core loads.
 *
 * @param {boolean} xrayOn - Result of isXRayEnvOn()
 * @returns {RawXRayProvider|null} The provider when it holds the X-Ray SDK, null otherwise
 * @private
 * @example
 * const provider = createAvailableRawXRayProvider(isXRayEnvOn());
 * // null when X-Ray env is off, or when aws-xray-sdk-core could not be loaded
 */
function createAvailableRawXRayProvider(xrayOn) {
	if (!xrayOn) {
		return null;
	}
	const provider = new RawXRayProvider();
	return provider.isAvailable ? provider : null;
}

function initTracer() {
	try {
		const xrayOn = isXRayEnvOn();
		const serviceName = process.env.POWERTOOLS_SERVICE_NAME || "@63klabs/cache-data";
		if (powertoolsState.tracer.enabled) {
			const provider = new PowertoolsTracerProvider(serviceName);
			if (provider.instance !== null) {
				powertoolsState.tracer.instance = provider;
				return;
			}
			console.warn("[PowertoolsInit] PowertoolsTracerProvider initialization failed, falling back");
			const rawProvider = createAvailableRawXRayProvider(xrayOn);
			if (rawProvider !== null) {
				powertoolsState.tracer.instance = rawProvider;
			} else {
				powertoolsState.tracer.instance = new NoOpTracingProvider();
				powertoolsState.tracer.enabled = false;
			}
			return;
		}
		powertoolsState.tracer.instance = createAvailableRawXRayProvider(xrayOn) ?? new NoOpTracingProvider();
	} catch (error) {
		// unchanged: warning, NoOpTracingProvider, tracer.enabled = false
	}
}
```

- When X-Ray env is off, no `RawXRayProvider` is built, as today. So no `require` and no warning happen (Requirements 5.1 and 9.5).
- The fallback branch keeps its existing warning and clears `tracer.enabled` when it selects `none` (Requirements 5.2 and 5.3). When it selects `raw-xray`, `tracer.enabled` stays `true`, as today.
- `isXRayEnvOn()` is unchanged. Selection reads nothing from `AWS.classes.js` (Requirement 5.4).
- The outer `catch` is unchanged (Requirement 5.8). `initPowertools()` and the Early return are unchanged (Requirement 5.9).
- The `initTracer()` JSDoc states the rule of Requirement 5.1 in its precedence list and in its fallback paragraph (Requirement 5.10). The pre-existing audit errors on `TestHarness` and `flushMetrics` in this file are not touched (Q1).
- `writeSummaryLine()` is unchanged. It prints `instance.name`, so the line reads `tracer=none` when `NoOpTracingProvider` is selected (Requirement 5.5). `NoOpTracingProvider.instrumentClient()` returns the client and writes nothing (Requirement 5.6).

### `src/lib/tools/ApiRequest.class.js` (changed, public)

```javascript
const {AWSXRay} = require('./AWS.classes.js');
// ...
/* Mock segment used when X-Ray is off. With X-Ray on, every request passes its own
   subsegment, so no X-Ray call is made when this module loads. */
const xRayProxy = {
	...xRayProxyFunc,
	addNewSubsegment: (mockString) => {
		DebugAndLog.debug(`Mocking XRay subsegment: ${mockString}`);
		return xRayProxyFunc;
	}
};
```

- `_httpGetExecute(options, requestObject, xRaySegment = xRayProxy)` is unchanged (Requirement 7.3).
- With X-Ray on, the request paths pass a subsegment from `captureAsyncFunc` (`:1082`, `:1349-1355`, `:1372`) and never read `xRayProxy` (C11). Subsegments, annotations and metadata are therefore unchanged (Requirement 7.4). The `else` branch at `:1413` passes `xRayProxy` only when `AWSXRay` is falsy, which was already the mock.
- `AWS` is dropped from the destructure (F13). `AWSXRay` stays, so the binding that `aws-xray-load-tests` checks through export identity is unchanged.

### `types/lib/tools/index.d.ts` (changed)

Comments only, at `:254-255` and `:263-267` (Requirement 10.9):

```typescript
/** AWS X-Ray SDK. null when X-Ray is not requested by CacheData_AWSXRayOn or CACHE_DATA_AWS_X_RAY_ON, or when aws-xray-sdk-core could not be loaded */
static readonly XRay: object | null;
/** Information about the current Node.js and AWS environment */
static readonly INFO: object;
```

```typescript
/**
 * AWS X-Ray SDK object. null when X-Ray is not requested, or when aws-xray-sdk-core could not be loaded.
 * Request X-Ray by setting CacheData_AWSXRayOn=true or CACHE_DATA_AWS_X_RAY_ON=true, and install
 * aws-xray-sdk-core in the function.
 */
export declare const AWSXRay: object | null;
```

`INFO` stays `object` (Requirement 6.8). `AwsXRay` is `typeof AWSXRay` and needs no change.

### `package.json` and `package-lock.json` (changed)

- `peerDependencies` gains `"aws-xray-sdk-core": "^3.3.0"` after the three Powertools entries. `peerDependenciesMeta` gains `"aws-xray-sdk-core": { "optional": true }` after the existing three. `devDependencies` keeps `^3.12.0`. Nothing goes into `dependencies` (Requirements 8.1 to 8.3).
- `package-lock.json`: the same two additions, by hand, in `packages[""]` only (F12). Verify with `npm ci` (exit 0, lock unchanged) and `git diff package-lock.json` (only the root entry changes) (Requirement 8.4).

## Data models

### Outcomes by configuration

"Requested" means an X-Ray variable is `true`. "Opted in" means opted in to the Powertools integration without the Powertools Tracer capability.

| Path | X-Ray | SDK | `AWSXRay` | `INFO.AWSXRayOn` / `AWSXRayLoaded` | Start-up line | X-Ray warnings | SDK error line at load |
|------|-------|-----|-----------|------------------------------------|---------------|----------------|------------------------|
| Direct | not requested | any | `null` | `false` / `false` | none | 0 | none |
| Direct | requested | loads | SDK | `true` / `true` | none | 0 | none (was 1, F1 and F2) |
| Direct | requested | missing | `null` | `true` / `false` | none | 1, Missing-SDK (was 0) | none |
| Direct | requested | fails to initialize | `null` | `true` / `false` | none | 1, Initialization-failure (was 0) | none |
| Opted in | not requested | any | `null` | `false` / `false` | `tracer=none` | 0 | none |
| Opted in | requested | loads | SDK | `true` / `true` | `tracer=raw-xray` | 0 | none (was 1) |
| Opted in | requested | missing | `null` | `true` / `false` | `tracer=none` (was `raw-xray`) | 1 in total (was 0) | none |

On the opted-in path with the SDK missing, `initializeXRay()` writes the warning first, because `AWS.classes.js` loads before `initPowertools()`. The `RawXRayProvider` constructor's call then writes nothing (Requirement 4.6).

### Selection table (Property 1)

| Tracer capability | Tracer instance | X-Ray env | SDK loadable | Provider | `getState().tracer` |
|-------------------|-----------------|-----------|--------------|----------|---------------------|
| on | created | any | any | `powertools-tracer` | `true` |
| on | `null` | on | yes | `raw-xray` | `true` |
| on | `null` | on | no | `none` (was `raw-xray`) | `false` |
| on | `null` | off | any | `none` | `false` |
| off | any | on | yes | `raw-xray` | `false` |
| off | any | on | no | `none` (was `raw-xray`) | `false` |
| off | any | off | any | `none` | `false` |

## Error handling

| Situation | Handling |
|-----------|----------|
| `require("aws-xray-sdk-core")` throws in `initializeXRay()` | `AWSXRay = null`, helper called, `xrayInitialized = true`, returns `null` |
| `captureHTTPsGlobal()` throws after the SDK loaded | Same as above. The warning is the Initialization-failure kind (F16) |
| `require()` throws in the `RawXRayProvider` constructor | `#xray = null`, helper called, no throw. `isAvailable` is `false` |
| Helper called again | Returns `false` and writes nothing |
| Building or writing the warning throws | Caught. Returns `false` and writes nothing |
| Anything in `initTracer()` throws | Existing outer `catch`: `NoOpTracingProvider`, `tracer.enabled = false`, existing warning |

No new code path throws (Requirement 3.5). The warning contains the variable names, the package name, `error.code` and the first line of `error.message` only. The require stack holds absolute paths such as `/var/task/...`, and it is never written (PLAN.md Section 4.1).

## Correctness properties

All property tests use fast-check, pass no `seed` option, and are seeded through the global `FC_SEED` hook. All three run in process, so the child-process limit of 10 runs does not apply (Requirement 11.11).

### Property 1: Tracer selection

File G. Validates Requirements 5.1 to 5.3 and 5.7.

- **Generator:** `fc.record({ capabilityOn: fc.boolean(), instanceCreated: fc.boolean(), xrayOn: fc.boolean(), sdkLoadable: fc.boolean() })` with `numRuns: 100`. An `it.each` over all 16 combinations runs alongside it, so every combination is checked on every run, whatever the seed.
- **Simulation (F7 to F9).** No generator is filtered (Requirement 11.9).
  - `capabilityOn`: `CACHE_DATA_POWERTOOLS=true`, plus `CACHE_DATA_POWERTOOLS_TRACER=false` when it is `false`.
  - `instanceCreated` is `false`: `jest.doMock("@aws-lambda-powertools/tracer", ...)` with a `Tracer` class whose constructor throws.
  - `xrayOn`: `CACHE_DATA_AWS_X_RAY_ON=true`.
  - `sdkLoadable` is `false`: `jest.doMock("aws-xray-sdk-core", ...)` with a factory that throws `Cannot find module 'aws-xray-sdk-core'` with `code` `MODULE_NOT_FOUND`.
- **Oracle** (written in the test, independent of `initTracer()`):
  - provider: `powertools-tracer` if `capabilityOn && instanceCreated`, else `raw-xray` if `xrayOn && sdkLoadable`, else `none`
  - `getState().tracer`: `capabilityOn && (instanceCreated || (xrayOn && sdkLoadable))`
  - start-up line contains `tracer=<provider>`
  - X-Ray warnings written: 1 if `xrayOn && !sdkLoadable && !(capabilityOn && instanceCreated)`, else 0
- **Isolation per run:** `resetForTesting()` of `PowertoolsInit` and of the helper, `envContext.clear()`, spies on `console.warn` and `console.info`. In `finally`: `jest.dontMock()` for both packages and restore the spies.
- **Precondition (F8):** `beforeAll` runs one opted-in `initPowertools()` with nothing stubbed, asserts `powertools-tracer`, then resets. That loads the real Tracer and SDK into the file's registry before any stub.

### Property 2: One warning per process

File F. Validates Requirements 2.3, 2.5, 2.7 and 2.9.

- **Generators**, built by construction (no `.filter()`):
  - `sdkMissing`: an `Error` whose message is `Cannot find module 'aws-xray-sdk-core'\nRequire stack:\n- ` plus a generated path, with `code` `MODULE_NOT_FOUND`.
  - `otherModuleMissing`: an `Error` whose message is `Cannot find module 'dep-<name>'\nRequire stack:\n- /var/task/node_modules/aws-xray-sdk-core/dist/lib/index.js`, with `code` `MODULE_NOT_FOUND`. The `dep-` prefix makes the name differ from the SDK's.
  - `otherError`: an `Error` with a generated message and a `code` drawn from `undefined`, `"EACCES"` and `"ERR_X"`.
  - `nonError`: one of `null`, `undefined`, a string, an integer, `{}`, `{ message: <string> }`, or an `Error` whose `message` was set to a number.
- **Sequence:** `fc.array(fc.oneof(...tagged generators), { minLength: 1, maxLength: 6 })`, with `numRuns: 100`. The expected kind is "missing" for `sdkMissing` and "failure" for every other tag.
- **Assert:** after calling the helper with each value in order, `console.warn` was called exactly once. Its line contains `is not installed` if the first value's kind is "missing", and `could not be initialized` otherwise.

### Property 3: No require stack in the warning

File F. Validates Requirements 2.6 and 2.8.

- **Generators:**
  - `first`: `fc.stringMatching(/^[a-z0-9 .:'\/_-]{0,40}$/)`. With no uppercase letter, `first` cannot contain `Require stack`, and it cannot contain the sentinel `§REST§`.
  - `separator`: `fc.constantFrom("\n", "\r\n", "\r")`.
  - `rest`: `Require stack:\n- /var/task/node_modules/§REST§` followed by two generated strings joined by `\n`.
  - kind: an SDK-missing error (first line fixed to `Cannot find module 'aws-xray-sdk-core'`), or a plain `Error` with message `first + separator + rest`.
- **Assert** on `buildWarning(error)`: no `\r` or `\n`, no `§REST§`, no `Require stack`, and, for a plain error with a non-empty `first`, `first` is included. Each generated rest contains the sentinel, so a warning that leaks text after the line break fails the property. The violating draw is reachable by construction.

## Testing strategy

### Common rules

- Child tests reuse `test/helpers/aws-classes-child-runner.mjs` and `test/tools/fixtures/aws-classes-child.cjs`. They start children only with `execFileSync(process.execPath, [...])`, with a 20-second child timeout and a 60-second test timeout. No shell, no `npm` and no Jest run in a child (Requirement 11.12). The fixture is `.cjs` and outside `testMatch` (Requirement 11.13).
- In-process tests restore `process.env` with `createEnvContext()` from `test/powertools/helpers/env-helper.mjs` or by saving keys themselves. They call `jest.restoreAllMocks()` and the helper's `resetForTesting()` in `afterEach`, and `jest.dontMock()` for any module they stubbed (Requirement 11.14).
- No test uses a real AWS service or the network. Reading `AWS.s3` in a child builds a client and sends nothing.
- An X-Ray warning is any recorded line that contains `[WARN] X-Ray tracing is off.`. The runner exports this as `X_RAY_WARNING_PREFIX`, plus `xrayWarningLines(lines)`.

### Test-support changes

#### C. `test/helpers/aws-classes-child-runner.mjs`

- `buildChildEnv()` also deletes these variables before applying overrides (F5):
  - the four `CACHE_DATA_POWERTOOLS*` flags
  - every key that starts with `POWERTOOLS_`, `AWS_XRAY_` or `AWS_LAMBDA_`
  - `LAMBDA_TASK_ROOT`, `_X_AMZN_TRACE_ID` and `AWS_EXECUTION_ENV`

  `AWS_REGION` stays as it is set today. The JSDoc of the function and of the module is updated. Existing callers set none of these variables, so their results do not change.
- New exports: `X_RAY_WARNING_PREFIX` and `xrayWarningLines(lines)`.

#### B. `test/tools/fixtures/aws-classes-child.cjs`

- New helper `recordOutput()`. It replaces `process.stdout.write` and `process.stderr.write` with a recorder that keeps one entry per non-empty line, and returns `{ lines, stop() }`. `stop()` restores both functions before `report()` prints `RESULT:` (F3, F4).
- `xrayExports` records output around `loadEntry()` and adds `lines` to its result. No existing field changes.
- New scenario `xray-output`, with args `{ blockXray?: boolean, read?: string }`. `read` is checked against `ACCESSORS`. Steps:
  1. Start recording. If `blockXray` is set, block `aws-xray-sdk-core`.
  2. `loadEntry()`, then read `tools.AWS[read]` once when `read` is set.
  3. Restore resolution and stop recording.
  4. Read `tools.AWS.INFO`, then compute `xraySdkLoaded`. That order proves that reading `INFO` with X-Ray off loads nothing (Requirement 6.4).
  5. Return `{ xrayEnv, entryLoaded, lines, info: { AWSXRayOn, AWSXRayLoaded }, provider, xraySdkLoaded, read }`, where `provider` is `getActiveTracingProvider()?.name ?? null`.

  It is registered in `SCENARIOS`, and the file header lists it.

### Changed test files

#### A. `test/tools/aws-xray-load-tests.jest.mjs`

- The Req 5.5 case also asserts that `xrayWarningLines(result.lines)` has length 1, that the line contains `aws-xray-sdk-core` and `CACHE_DATA_AWS_X_RAY_ON` and not `CacheData_AWSXRayOn`, and that no recorded line contains `Require stack` (Requirement 11.1). This fails on the Current implementation, which writes no warning.
- Both preservation cases with a variable set and the SDK loading, and the X-Ray-off case, assert that `xrayWarningLines(result.lines)` is empty (Requirement 11.2).
- The header comment adds this spec and the requirements it validates.

#### `test/powertools/unit/tracing-provider-tests.jest.mjs`

New `describe("RawXRayProvider.isAvailable")` (Requirements 4.1 to 4.3 and 11.6):

- `isAvailable` is `true` with the SDK loadable.
- `isAvailable` is `false` with `jest.doMock("aws-xray-sdk-core", throwing)`. The constructor does not throw, and exactly one Missing-SDK warning is written. A second blocked construction writes no further warning.
- The descriptor of `isAvailable` on `RawXRayProvider.prototype` has a `get` and no `set`.
- A provider built with the SDK keeps `isAvailable === true` after the SDK is stubbed as missing, which shows that the getter does not require again.

Each test resets the helper and calls `jest.dontMock()` in `afterEach`.

#### `test/tools/aws-classes-tests.jest.mjs`

The `AWS INFO Getter` test also asserts:

- `Object.keys(AWS.INFO)` is the previous 11 names plus `AWSXRayLoaded` (Requirement 6.3).
- `AWS.INFO.AWSXRayLoaded === (AWS.XRay !== null)`.

The value is not hard-coded, because the shell that runs Jest may set an X-Ray variable.

### New test files

#### D. `test/tools/aws-xray-diagnostics-tests.jest.mjs` (child tests)

| Case | Env and args | Asserts | Requirement |
|------|--------------|---------|-------------|
| Powertools path, SDK blocked | `CACHE_DATA_POWERTOOLS_LOGGER=true`, `CACHE_DATA_AWS_X_RAY_ON=true`; `{ blockXray: true, read: "s3" }` | One line equals `[PowertoolsInit] tracer=none logger=on metrics=off`; `provider` is `none`; exactly one X-Ray warning; no line contains `RawXRayProvider.instrumentClient failed`; `read.threw` is `false` | 11.3, 4.6, 5.5, 5.6 |
| Cold start in Lambda, SDK present | `LAMBDA_TASK_ROOT=/var/task`, `CACHE_DATA_AWS_X_RAY_ON=true`; `{}` | No line contains `Missing AWS Lambda trace data`; no X-Ray warning; `info.AWSXRayLoaded` is `true` | 11.4, 7.5 |
| Load outside Lambda, SDK present | `CACHE_DATA_AWS_X_RAY_ON=true`; `{}` | No line contains `Failed to get the current sub/segment from the context` | F2 (CHANGELOG claim) |
| `INFO`, X-Ray off | `{}` | `info` is `{ AWSXRayOn: false, AWSXRayLoaded: false }`; `xraySdkLoaded` is `false`; no X-Ray warning | 11.5, 6.4 |
| `INFO`, X-Ray on, SDK loads | `CacheData_AWSXRayOn=true`; `{}` | `{ AWSXRayOn: true, AWSXRayLoaded: true }` | 11.5, 6.5 |
| `INFO`, X-Ray on, SDK blocked | `CACHE_DATA_AWS_X_RAY_ON=true`; `{ blockXray: true, read: "s3" }` | `{ AWSXRayOn: true, AWSXRayLoaded: false }`; `read.threw` is `false`; one X-Ray warning | 11.5, 6.6, 3.6 |

The first three cases fail on the Current implementation (F1, F2). The header documents purpose, setup, teardown and related tests in the format of the existing child-test headers.

#### E. `test/tools/xray-unavailable-warning-unit-tests.jest.mjs`

Imports the helper module and its `TestHarness`. Covers Requirement 11.7 and Requirement 2:

- **Missing-SDK warning:** written for `Cannot find module 'aws-xray-sdk-core'\nRequire stack:\n- /var/task/index.js` with `MODULE_NOT_FOUND`. The test checks the exact line for `CACHE_DATA_AWS_X_RAY_ON=true`; with `CacheData_AWSXRayOn=1`, the line names that variable; with both set, both are named with ` and `.
- **Initialization-failure warning for another module's `MODULE_NOT_FOUND` (F6):** the line contains `Cannot find module 'cls-hooked'` and not `/node_modules/aws-xray-sdk-core/`.
- **Initialization-failure warning for a non-`MODULE_NOT_FOUND` error:** an `Error("boom")` with `code` `EACCES`.
- **A non-`Error` value:** `null`, `"text"` and `{ message: "x" }` each give the fallback line.
- **A second call writes nothing:** the second call returns `false`, whatever kind it is.
- **A multi-line message:** later lines are not written.
- **No throw:** `console.warn` that throws, and an error whose `message` getter throws, both return `false` without throwing.
- **Cross-realm error:** an error created with `vm.runInNewContext("new Error('x')")` is treated as an Error (F18).
- **Docs match:** the `[WARN] X-Ray tracing is off.` line in `docs/lambda-optimization/README.md` equals `buildWarning()` for `CACHE_DATA_AWS_X_RAY_ON=true` with the SDK missing (Requirement 10.7).
- **Not exported:** the helper is not exported from `src/index.js` or `src/lib/tools/index.js`, and its name is not in `types/` (Requirement 2.2).

#### F. `test/tools/property/xray-unavailable-warning-property-tests.jest.mjs`

Properties 2 and 3 (Requirement 11.10).

#### G. `test/powertools/property/tracer-selection-xray-sdk-property-tests.jest.mjs`

Property 1 and the exhaustive `it.each` (Requirements 11.8 and 11.9).

### Existing tests that must keep passing

`test/request/api-request-xray-tests.jest.mjs`, `test/request/property/api-request-xray-property-tests.jest.mjs`, `test/request/api-request-xray-trace-tests.jest.mjs`, `test/tools/aws-xray-load-tests.jest.mjs`, `test/powertools/property/tracer-provider-selection-property-tests.jest.mjs`, and the other `raw-xray` tests of F10. All of them pass at baseline. None needs an assertion change (Requirement 11.16).

### Requirement 11 coverage

| Criterion | Where |
|-----------|-------|
| 11.1 | A, Req 5.5 case |
| 11.2 | A, preservation cases |
| 11.3 | D, Powertools path case |
| 11.4 | D, cold-start case |
| 11.5 | D, three `INFO` cases; `aws-classes-tests` in process |
| 11.6 | `tracing-provider-tests` |
| 11.7 | E |
| 11.8, 11.9 | G |
| 11.10 | F |
| 11.11 | F and G: no `seed`, in process |
| 11.12, 11.13 | B, C, D |
| 11.14 | Common rules |
| 11.15 | A (11.1), D (11.3, 11.4). Run each against `git stash` of the source changes before committing |
| 11.16 | Existing tests above |

## Documentation plan

The three lines of Requirement 10.6 are:

1. The SDK can also come from a Lambda layer (`/opt/nodejs/node_modules`) or from the Powertools for AWS Lambda layer, which includes it.
2. [Lambda Managed Instances](https://docs.aws.amazon.com/xray/latest/devguide/xray-nodejs.html) need `aws-xray-sdk-core` 3.12.0 or later.
3. The AWS X-Ray SDKs are in maintenance mode, and [#290](https://github.com/63Klabs/cache-data/issues/290) tracks an OpenTelemetry provider for cache-data.

**Where the three lines go.** They go with each install step written as prose: the lambda-optimization step, the `api-request-xray.md` setup section and the `00-example-implementation/README.md` variable bullet. The checklist item, the template comments and the Powertools page carry a link to the lambda-optimization step instead. Repeating three lines in a YAML comment or a table cell would not read well. This is how the design applies Requirement 10.6. The user confirmed this placement on 2026-12-17, choosing it over putting the lines in every place and over keeping one copy in the lambda-optimization page.

### `docs/lambda-optimization/README.md`

- "Enable X-Ray in cache-data" becomes four steps:
  1. Enable tracing (unchanged).
  2. **New:** install the SDK in the function with a ` ```bash ` block `npm install aws-xray-sdk-core`, the sentence "The Lambda Node.js runtime does not include it, and cache-data does not install it", and the three lines as sub-bullets.
  3. Set the variable (the existing YAML).
  4. Grant permissions.
- After the steps, a paragraph and a ` ```text ` block quote the warning line exactly (see [Warning text](#warning-text)). The paragraph states that tracing then stays off and the line is written once per cold start.
- A short ` ```javascript ` example reads `tools.AWS.INFO` and explains `AWSXRayOn` ("requested by an X-Ray variable") and `AWSXRayLoaded` ("the X-Ray SDK loaded and tracing is active").
- Checklist item 5 (`:606`): add "and `aws-xray-sdk-core` installed in the function", with a link to `#aws-x-ray-tracing`.
- Template comment (`:670`): `# Enable X-Ray in cache-data. Also install aws-xray-sdk-core in the function`.

### `docs/features/tools/api-request-xray.md`

- "X-Ray in ApiRequest" (`:19`) and "Automatic X-Ray Tracking" (`:32`): replace "automatic when your Lambda function has X-Ray enabled". The new text says that `ApiRequest` creates subsegments on its own once three things are set: Active tracing, `CACHE_DATA_AWS_X_RAY_ON` (or `CacheData_AWSXRayOn`) set to `true`, and `aws-xray-sdk-core` installed (Requirement 10.2).
- "Enabling X-Ray in Lambda" gets two steps after the existing YAML: set the variable, and install the SDK, with the three lines. A sentence follows: without the SDK, tracing stays off, one warning is written and `AWS.INFO.AWSXRayLoaded` is `false`. It links to the lambda-optimization section for the warning text, so the text is quoted in one place only.

### `docs/00-example-implementation/README.md`

`:226` becomes: "`CACHE_DATA_AWS_X_RAY_ON`: Enable X-Ray tracing (default: false). Requires `aws-xray-sdk-core` in the function, which the Lambda Node.js runtime does not include. Without it, tracing stays off and cache-data writes one warning." It links to the lambda-optimization section and has the three lines as sub-bullets (Requirement 10.3).

`example-template-lambda-function.yml:53` and `example-template-parameters.yml:106` each get a comment that points to the install step. Nothing else in either file changes (Requirement 10.8).

### `docs/features/tools/powertools-integration.md` (X-Ray cells and sentences only, D7)

- **Precedence table (`:308-312`).**
  - Row 2's scenario becomes "The Powertools Tracer capability is off or not installed, X-Ray env is on, and `aws-xray-sdk-core` loads".
  - Row 3's scenario becomes "Otherwise, including X-Ray env on without `aws-xray-sdk-core`".
- **"No Powertools Tracer installed" (`:316`).**
  - Raw X-Ray is selected when `aws-xray-sdk-core` can be loaded. The sentence "You get the subsegments without installing a Powertools Tracer" becomes "You need `aws-xray-sdk-core` installed in the function, but not the Powertools Tracer", with a link to the lambda-optimization step.
  - Without the SDK, the start-up line shows `tracer=none` and one X-Ray warning is written.
- **"A Powertools Tracer that fails to start" (`:318`).** Raw X-Ray is used when X-Ray env is on and `aws-xray-sdk-core` loads. Otherwise tracing is off, and when X-Ray env is on, one X-Ray warning is written.
- **Start-up table, the `CacheData_AWSXRayOn=true` row (`:434`).** The start-up line cell becomes "`[PowertoolsInit] tracer=raw-xray logger=off metrics=on` (`tracer=none` and one X-Ray warning when `aws-xray-sdk-core` cannot be loaded)".
- **Not changed:** the `TASK-17-PLACEHOLDER` notes, the code blocks at 203, 213 and 254 that the audit flags, and every other sentence (Requirement 10.5).

### JSDoc

This section covers the JSDoc of `AWS`, `INFO`, `RawXRayProvider`, `isAvailable`, `initTracer()`, `createAvailableRawXRayProvider()` and the new module, all as described above. `AWS_XRAY_CONTEXT_MISSING` is not mentioned anywhere (Requirement 10.10).

## Test-stage checklist (for `tasks.md`, user-run)

The task is marked "USER runs this; the agent must not mark it complete" (Requirement 12.6). It may share the session of task 16 of `1-4-2-powertools-integration-never-starts-the-package` (Requirement 12.4). A result that does not match blocks the v1.4.2 release and reopens PLAN.md (Requirement 12.5).

- **Check 1.** `CACHE_DATA_AWS_X_RAY_ON=true`, `aws-xray-sdk-core` not packaged, Active tracing on. Force a cold start twice:
  - (a) Not opted in. Expect one line starting with `[WARN] X-Ray tracing is off.` per cold start, and no other X-Ray line.
  - (b) Opted in with `CACHE_DATA_POWERTOOLS_LOGGER=true` and no Powertools Tracer. Expect the same single warning, `[PowertoolsInit] tracer=none logger=on metrics=off`, and no `RawXRayProvider.instrumentClient failed` line after an invocation that reads DynamoDB or S3.

  Record each cold start's init log lines.
- **Check 2.** `CACHE_DATA_AWS_X_RAY_ON=true`, `aws-xray-sdk-core` packaged. Expect no `Missing AWS Lambda trace data` line at cold start. After an invocation that reads the cache and calls an endpoint through `ApiRequest`, expect DynamoDB, S3 and `ApiRequest/...` subsegments in the trace. Record the trace ID.

## CHANGELOG plan

The final task repeats the version lookup (Requirement 13.1). Entries go under `## v1.4.2 (unreleased)`, after the existing entries of each category. `### Dependencies` is new in this section and goes after `### Deprecated` (Requirement 13.2). The issue URL comes from `bugs.url` in `package.json`. If `bugs.url` is missing, it comes from `repository.url` (`https://github.com/63Klabs/cache-data`). The final task confirms which field exists before writing. `LINK` below stands for `[Spec: 1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray](.kiro/specs/1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray/) addresses [#289](https://github.com/63klabs/cache-data/issues/289)`. `PATCH` stands for the sub-bullet of Requirement 13.7.

Draft text. The final task may tighten the wording, but it keeps the ranges, which come from F14.

```markdown
### Fixed
- **X-Ray warns when `aws-xray-sdk-core` cannot be loaded** - With `CACHE_DATA_AWS_X_RAY_ON` or `CacheData_AWSXRayOn` set to `true`, cache-data loads `aws-xray-sdk-core` from the function. When the package was not installed, or failed to start, tracing turned off with no message, so no S3, DynamoDB, SSM, Secrets Manager or HTTP subsegments were recorded. cache-data now writes one warning per cold start. For a missing package, the warning names the variable and the package and gives `npm install aws-xray-sdk-core`. For a package that fails to start, it gives the first line of the error. The function keeps loading and serving requests. Affects v1.2.10 through v1.4.1. Install `aws-xray-sdk-core` in the function, or provide it from a layer. LINK
  - On a function opted in to the Powertools integration without the Powertools Tracer, the Raw X-Ray provider is selected only when `aws-xray-sdk-core` loads. Otherwise the start-up line shows `tracer=none`, and AWS clients no longer log `RawXRayProvider.instrumentClient failed`. The start-up line is new in this release, so no released version is affected.
  - The X-Ray setup steps in `docs/lambda-optimization/README.md`, `docs/features/tools/api-request-xray.md`, `docs/features/tools/powertools-integration.md` and `docs/00-example-implementation/README.md` now include installing `aws-xray-sdk-core`.
  - PATCH
- **No X-Ray error at cold start from `ApiRequest`** - With X-Ray on and `aws-xray-sdk-core` installed, loading `ApiRequest` asked the X-Ray SDK for the current segment before any trace existed. In Lambda the SDK logged `Missing AWS Lambda trace data for X-Ray` with a stack trace on every cold start. Outside Lambda it logged `Failed to get the current sub/segment from the context`. The call is removed. `ApiRequest` subsegments, annotations and metadata are unchanged. Affects v1.1.4 through v1.4.1. LINK

### Added
- **`AWS.INFO.AWSXRayLoaded`** - `true` when `aws-xray-sdk-core` loaded and X-Ray tracing is active, `false` otherwise. `AWSXRayOn` is unchanged and still reports whether an X-Ray variable requests tracing. So `AWSXRayOn: true` with `AWSXRayLoaded: false` means tracing was requested but the SDK did not load. LINK
  - PATCH

### Dependencies
- **`aws-xray-sdk-core` `^3.3.0` as an optional peer dependency** - npm now shows the supported range, and installs nothing for a function that does not trace. 3.3.0 is the first release with `captureAWSv3Client`, which cache-data calls. LINK
  - A function with `aws-xray-sdk-core` 2.x installed must upgrade to 3.3.0 or later. With npm 11, installing this release beside 2.x fails with `ERESOLVE` (conflicting peer dependency). SDK 2.x also has no `captureAWSv3Client`, so those functions record no AWS SDK subsegments today.
  - PATCH
```

The second Fixed entry corrects output only and adds no behavior, so it has no PATCH sub-bullet (Requirement 13.7). No other heading, dated section, intro or existing entry changes (Requirement 13.9).

## Spin-off issue drafts (final task, Requirement 14)

The drafts contain no credentials, account IDs or internal hostnames. The final task shows both drafts and creates an issue only after the user confirms the text. For S3, the user also names the repository. Creation uses `gh issue create --repo <repository> --title ... --body ...`. If `gh` is not installed, not authenticated, or the command fails, the final task stops and reports the error.

- **S1** (repository `63Klabs/cache-data`)
  - Title: `Remove the unused captureHttp() function and #XRayOn getter from AWS.classes.js`
  - Body: `captureHttp()` in `src/lib/tools/AWS.classes.js` has no caller, and the private static getter `#XRayOn` is never read. HTTP capture on the direct path happens in `initializeXRay()`, and the Powertools path uses its own provider. Both are private, so removing them changes no behavior. Found while working on #289 (spec `1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray`, PLAN.md Section 3).
- **S3** (repository named by the user)
  - Title: `Starters that set CACHE_DATA_AWS_X_RAY_ON should install aws-xray-sdk-core`
  - Body: cache-data needs `aws-xray-sdk-core` in the function for X-Ray tracing. The Lambda Node.js runtime does not include it, and cache-data declares it only as an optional peer dependency from v1.4.2. A starter or template that sets `CACHE_DATA_AWS_X_RAY_ON` (or `CacheData_AWSXRayOn`) to `true` without the package gets no X-Ray subsegments. From cache-data v1.4.2 it also gets one warning per cold start. Check each starter and template, and add `aws-xray-sdk-core` (3.3.0 or later; 3.12.0 or later for Lambda Managed Instances) where the variable is set. See 63Klabs/cache-data#289.

## Closing #289 (final task, Requirement 15)

1. Confirm that the CHANGELOG entries are written and every check of [Validation plan](#validation-plan) passed.
2. If the test-stage checklist has no recorded results, ask the user whether to close now or after the checks, and follow the answer.
3. Run `gh issue view 289 --repo 63Klabs/cache-data --json state,title`. Continue only if `state` is `OPEN` and `title` is exactly `X-Ray tracing turns off silently when aws-xray-sdk-core is not installed, and the docs never say to install it`. Otherwise report the state and stop.
4. Run `gh issue close 289 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`. The repository is named because `origin` is CodeCommit.
5. If any `gh` step fails, report the error and stop. Do not use another tool or API, and touch no other issue.

## Backwards compatibility

- **Exports, signatures, parameter names and defaults:** unchanged (Requirement 9.1). The one public addition is `AWS.INFO.AWSXRayLoaded`. `RawXRayProvider.isAvailable` and the new module are internal.
- **`AWSXRay`, `AwsXRay` and `AWS.XRay`:** same values in every case (Requirement 9.2).
- **No new environment variable, option, AWS call or IAM permission** (Requirement 9.3).
- **Start-up line:** changes only from `tracer=raw-xray` to `tracer=none`, and only where `RawXRayProvider` would have held no SDK (Requirement 9.4, selection table).
- **X-Ray not requested:** the only difference is `AWSXRayLoaded: false` in `AWS.INFO` (Requirement 9.5).
- **Optional peer:** an `npm install` beside SDK 2.x now fails (F11). The CHANGELOG Dependencies entry says so. Such functions get no AWS SDK subsegments today (G7).
- **Output with the SDK present:** one or more SDK error lines fewer at load. Nothing new is written.

## Files changed

| File | Change |
|------|--------|
| `src/lib/utils/XRayUnavailableWarning.js` | New internal module |
| `src/lib/tools/AWS.classes.js` | Helper call in `initializeXRay()`, `INFO.AWSXRayLoaded`, JSDoc |
| `src/lib/utils/TracingProvider.js` | Helper call, `isAvailable`, JSDoc |
| `src/lib/tools/PowertoolsInit.js` | `createAvailableRawXRayProvider()`, `initTracer()`, JSDoc |
| `src/lib/tools/ApiRequest.class.js` | `xRayProxy` always the mock; destructure `{AWSXRay}` |
| `types/lib/tools/index.d.ts` | Comments of `XRay` and `AWSXRay` |
| `package.json`, `package-lock.json` | Optional peer `aws-xray-sdk-core` `^3.3.0` |
| `docs/lambda-optimization/README.md`, `docs/features/tools/api-request-xray.md`, `docs/features/tools/powertools-integration.md`, `docs/00-example-implementation/README.md`, `example-template-lambda-function.yml`, `example-template-parameters.yml` | Install step, warning, `AWSXRayLoaded`, comments |
| `test/helpers/aws-classes-child-runner.mjs`, `test/tools/fixtures/aws-classes-child.cjs` | Env clearing, output recording, `xray-output` scenario |
| `test/tools/aws-xray-load-tests.jest.mjs`, `test/tools/aws-classes-tests.jest.mjs`, `test/powertools/unit/tracing-provider-tests.jest.mjs` | Extended |
| Test files D, E, F and G | New |
| `CHANGELOG.md` | Entries under `## v1.4.2 (unreleased)` |
| This spec directory | `design.md`, `tasks.md` |

This matches Requirements 9.6 and 16.7. `node_modules/` and the audit's `audit-report.json` are git-ignored.

## Validation plan

Requirement 16. Before running anything, run `ps aux | grep -E "jest" | grep -v grep` and confirm it shows nothing. Run the Jest commands with the four `CACHE_DATA_POWERTOOLS*` flags unset and an outer `timeout`.

| Check | Command | Expected |
|-------|---------|----------|
| Each new or changed test file alone | `timeout 300 node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>` | Pass |
| Fails on the Current implementation (11.15) | Stash the `src/` changes, run A and D, then restore | A's Req 5.5 case and D's first three cases fail |
| Property tests under three seeds | `FC_SEED=<n> timeout 300 node --experimental-vm-modules ./node_modules/jest/bin/jest.js <F> <G>` for three different `n` | Pass each time |
| Docs | `timeout 600 npm test -- test/documentation/` and `node scripts/audit-documentation.mjs` | Tests pass. Audit: 23 critical errors or fewer, and none in a line this spec adds (Q1). Exit 1 is expected |
| Types | `npm run test:types` | Exit 0 |
| Lockfile | `npm ci`, then `git diff package-lock.json` | Exit 0; root entry only |
| Full suite | `timeout 1500 npm test` | Exit 0 |
| No leftovers | `ps aux \| grep -E "jest\|child" \| grep -v grep` | Nothing |
| Scope | `git status` | Only the files of [Files changed](#files-changed), plus the pre-existing `1-4-2-powertools-integration-never-starts-the-package/tasks.md` change |

## Traceability

| Requirement | Design section |
|-------------|----------------|
| 1 Version check | [Version check](#version-check) |
| 2 One X-Ray warning per process | [New module](#new-module-srclibutilsxrayunavailablewarningjs-internal), [Warning text](#warning-text), Properties 2 and 3, file E |
| 3 Direct path | [`AWS.classes.js`](#srclibtoolsawsclassesjs-changed-public), [Error handling](#error-handling), files A and D |
| 4 `RawXRayProvider` availability | [`TracingProvider.js`](#srclibutilstracingproviderjs-changed-internal), `tracing-provider-tests`, file D |
| 5 Powertools tracer selection | [`PowertoolsInit.js`](#srclibtoolspowertoolsinitjs-changed-internal), [Selection table](#selection-table-property-1), Property 1, file D |
| 6 `AWS.INFO.AWSXRayLoaded` | [`AWS.classes.js`](#srclibtoolsawsclassesjs-changed-public), file D, `aws-classes-tests` |
| 7 No X-Ray call at load | [`ApiRequest.class.js`](#srclibtoolsapirequestclassjs-changed-public), F1, F2, file D |
| 8 Optional peer | [`package.json`](#packagejson-and-package-lockjson-changed), F11, F12 |
| 9 Backwards compatibility | [Backwards compatibility](#backwards-compatibility), [Files changed](#files-changed) |
| 10 Docs, JSDoc and types | [Documentation plan](#documentation-plan), [`index.d.ts`](#typeslibtoolsindexdts-changed), F15 |
| 11 Tests | [Testing strategy](#testing-strategy) |
| 12 Test-stage checklist | [Test-stage checklist](#test-stage-checklist-for-tasksmd-user-run) |
| 13 CHANGELOG | [CHANGELOG plan](#changelog-plan), F14 |
| 14 Spin-off drafts | [Spin-off issue drafts](#spin-off-issue-drafts-final-task-requirement-14) |
| 15 Close #289 | [Closing #289](#closing-289-final-task-requirement-15) |
| 16 Validation | [Validation plan](#validation-plan) |

## Open questions

No open questions. Q1 below is resolved and kept as a record.

### Q1. The documentation audit fails before any change (Requirements 10.11 and 16.3, F15)

**Decision (user, 2026-12-17): A.** The audit counts as passing when it reports 23 critical errors or fewer and none of them is in a line this spec adds. The audit's exit code 1 is expected and does not block this spec. The validation task records the count before and after the change.

`node scripts/audit-documentation.mjs` exits 1 on `dev` at `6247445` with 23 critical errors. This spec cannot make it exit 0 without editing content that is out of scope, including three code blocks of `powertools-integration.md` that D7 leaves alone.

- **A.** Treat the criterion as "no new critical error". Record the baseline of 23, re-run after the change, and require the count to be 23 or lower, with no error in a line this spec adds.
- **B.** As A, and also add the missing `@example` to the `TestHarness` blocks of `TracingProvider.js` and `PowertoolsInit.js`, and the missing `@returns` description of `flushMetrics`. Those files are in scope already. The count drops to 20, but the audit still exits 1.
- **C.** Fix all 23 in this spec. This touches files outside Requirement 9.6 and the pages D7 protects.

**Recommendation: A.** It meets the intent of the criterion, which is that this change adds no documentation fault, and it keeps the spec's scope. B is cheap, but it still does not reach exit 0, and it mixes unrelated JSDoc edits into this fix. The 23 pre-existing errors can go into a separate issue if you want them fixed.
