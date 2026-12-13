# Design Document

## Overview

This design covers the requirements in [requirements.md](requirements.md). Decisions D1 to D9, observations O1 to O7, steps 1 to 10 and checks R1 to R3 are in [PLAN.md](PLAN.md), which is locked. The issue is [ISSUE.md](ISSUE.md) ([#278](https://github.com/63klabs/cache-data/issues/278)).

The Tools index (`src/lib/tools/index.js`) calls `initPowertools()` once, as its last statement. `initPowertools()` reads the four Powertools flags and takes the Early return unless the function is Opted in. The Early return calls no `require()`, selects no Tracer provider, creates no Logger bridge or Metrics helper and writes nothing. A function that sets no flag therefore behaves as the Baseline. On the Opted-in path, `initPowertools()` applies the new Enablement rule in `isCapabilityEnabled()`, selects one Tracer provider with the existing precedence, creates the enabled capabilities and writes one Summary line with `console.info`.

The other changes are small and additive:

- `tools.PowertoolsInit` is exported as `Object.freeze({ getState })`.
- `DebugAndLog.addLambdaContext(context)` is a new public static method, and the `ClientRequest` constructor calls it.
- `LoggerBridge` constructs the Powertools `Logger` with `logLevel: "DEBUG"`.
- `MetricsHelper.flush()` publishes only when `hasStoredMetrics()` returns `true`.
- `types/lib/tools/index.d.ts` declares `PowertoolsInit`, `flushMetrics` and `DebugAndLog.addLambdaContext()`.
- The docs page is rewritten around opt-in after the Test-stage verification, and `CHANGELOG.md` gets entries under `## v1.4.2 (unreleased)`.

> **Release (D2, D9).** This feature ships in the v1.4.2 PATCH release and follows the release's documented departure from AGENTS.md section 2.2. The spec stays in this directory. No task of this design starts before the [Version check](#version-check) passes.

## Design goals

1. A function that is Not opted in loads no `@aws-lambda-powertools/*` module, has a `null` Tracer provider, Logger bridge and Metrics helper, and writes no start-up line (Requirements 2 and 9).
2. One rule decides enablement, in one private function whose signature does not change (Requirement 3).
3. The public surface grows by exactly two members: `tools.PowertoolsInit` and `DebugAndLog.addLambdaContext()` (Requirement 9.3).
4. Every new code path keeps the never-throw contract of the module it is in (Requirements 2.10, 5.5 and 7.4).
5. Every behavior change has a test that fails on the Baseline code, and every property test follows `.kiro/steering/test-execution-monitoring.md` (Requirement 12).

## Version check

Requirement 1 is a procedure, not code. The first task of `tasks.md` runs it and stops on any failure.

1. Read `version` from `package.json`. Continue only if it is `1.4.2` (Requirement 1.1).
2. Run the lookup of `.kiro/steering/changelog-convention-package.md` on `CHANGELOG.md`, read-only. Stop and ask the user if `## v1.4.2` has a date, if there is more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json` (Requirement 1.1). On 2026-12-13 the only open heading is `## v1.4.2 (unreleased)` (`CHANGELOG.md:11`), so the check passes today.
3. The spec directory stays `1-4-2-powertools-integration-never-starts-the-package`. Nothing is moved and no link changes (Requirement 1.2).

The change is MINOR-class under AGENTS.md 2.2: new exports and new opt-in behavior, with no changed signature or default for a function that is Not opted in. It ships in the v1.4.2 PATCH release, as the release's other MINOR-class entries do, and each CHANGELOG entry states that departure (Requirements 1.3 and 1.4, and [Backwards compatibility](#backwards-compatibility)).

## Findings

These came from reading the code and the installed packages (`@aws-lambda-powertools/logger`, `metrics`, `tracer` and `commons` are all 2.36.0; `fast-check` is 4.10.2). Each one names how the design handles it.

- **F1. No require cycle forms.** `PowertoolsInit.js` requires only `../utils/TracingProvider.js`, `../utils/LoggerBridge.js` and `../utils/MetricsHelper.js` (`PowertoolsInit.js:22-24`). Those three require only Node built-ins and Powertools or X-Ray packages, and only inside constructors (`TracingProvider.js:99, 221`, `LoggerBridge.js:84`, `MetricsHelper.js:145`). None requires `tools/index.js` or `DebugAndLog`. The Tools index already requires `PowertoolsInit` at load (`index.js:39`), so the module-load call adds no module to the load graph. The call is placed after `module.exports`, so the exports are complete before it runs. The Summary line uses `console`, not `DebugAndLog` (Requirement 8.7).
- **F2. DebugAndLog's lazy getter does not start the integration.** `_getLoggerBridge()` (`DebugAndLog.class.js:13-22`) caches the `getLoggerBridge` function on first use and calls it. It never calls `initPowertools()`. An application that deep-requires only `DebugAndLog.class.js` never starts the integration, which is the Baseline behavior. The getter returns the bridge whether or not it is active, despite its JSDoc, so `addLambdaContext()` checks `isActive` itself.
- **F3. The Early return sets the Run-once guard.** Requirement 2.9 applies the guard on both paths, so the flags are read once, when the Tools index loads. Setting `process.env.CACHE_DATA_POWERTOOLS` in code after `require("@63klabs/cache-data")` has no effect. The docs say the flags belong in the function configuration. In tests, a file that imports the Tools index has already run the Early return, so a test must call `resetForTesting()` before it calls `initPowertools()`. All nine test files that call `initPowertools()`, all under `test/powertools/`, already call `resetForTesting()` in `beforeEach`, per property run, or in the child script. The module-load call itself cannot be re-run in-process, so it is tested in child processes.
- **F4. Jest gives each test file its own module registry.** `await import()` of `PowertoolsInit.js` and of `tools/index.js` in one file share one `PowertoolsInit` instance, which the existing bridge tests rely on. `createRequire()` loads a separate instance in Node's own cache (`node-support-export-surface-property-tests.jest.mjs` does this). The module-load call runs there too and takes the Early return, which is harmless. New tests that inject state use the same loader as the code under test.
- **F5. A flag set in the shell that runs Jest would opt in every suite.** Every test file that imports the Tools index would then start the integration at load and write JSON log lines, which would change console assertions in unrelated suites. No workflow in `.github/` and no script in `package.json` sets a Powertools flag. See [Open questions](#open-questions), Q2.
- **F6. No test asserts the per-capability start-up lines.** `grep` finds `Tracer provider selected`, `Logger initialized with service name` and `Metrics initialized with namespace` only in `PowertoolsInit.js`. Tests that spy on `console` around `initPowertools()` (`debugandlog-bridge-sanitize-tests.jest.mjs:151-161` and its property twin) spy on every console method and clear the spies after init, so the move from `console.warn` to one `console.info` line does not break them. Their comment "initLogger() writes a console.warn line" becomes stale and is updated.
- **F7. Two existing `MetricsHelper.flush()` tests use an empty store.** `metrics-helper-tests.jest.mjs:276` expects `publishStoredMetrics()` to be called once, and `:289` expects a warning when it throws, both on a fresh helper with no metric added. After the guard, neither call happens. Both tests add a metric first (Requirement 12.19).
- **F8. `logLevel: "DEBUG"` makes Powertools warn once when ALC is less verbose.** `Logger.awsLogLevelShortCircuit()` (`logger/lib/cjs/Logger.js:693-704`) writes `Current log level (DEBUG) does not match AWS Lambda Advanced Logging Controls minimum log level (INFO). This can lead to data loss, consider adjusting them.` as a WARN JSON line when `AWS_LAMBDA_LOG_LEVEL` is a valid level above DEBUG. A probe confirmed one such line at construction with `AWS_LAMBDA_LOG_LEVEL=INFO`, and `getLevelName()` then returned `INFO` with or without the option. That is one extra line per cold start for opted-in functions that use ALC. See [Open questions](#open-questions), Q1.
- **F9. Tests that read a provider after init with no truthy flag now get `null`.** In the Baseline code, `initTracer()` always ran, so `CACHE_DATA_POWERTOOLS=false` gave `NoOpTracingProvider` and `CACHE_DATA_POWERTOOLS_TRACER=false` gave `none` or `raw-xray`. Both are now Not opted in, so the provider is `null` (Requirement 2.4). The tests are listed in [Existing tests to update](#existing-tests-to-update).
- **F10. Child processes that print JSON on stdout break if a start-up line is written.** `test/tools/fixtures/aws-classes-child.cjs` prints one JSON document that `test/helpers/aws-classes-child-runner.mjs` parses. Its environment starts from `process.env`, so it is Not opted in and nothing is written (Requirement 12.5). A Summary line would also go to stdout, because `console.info` writes to stdout. The new child fixture records stream writes instead of relying on a clean stdout.
- **F11. The Powertools Logger and Metrics write through their own `Console`.** Both bind a `Console` to `process.stdout` and `process.stderr` (`metrics/lib/cjs/Metrics.js:866-871`), so `jest.spyOn(console, ...)` does not see their output. The child fixture replaces `process.stdout.write` and `process.stderr.write` to record every line. In-process tests observe them through spies on the Logger instance or the `Metrics` instance.
- **F12. Two lines can still be written before the bridge exists.** `checkNodeDeprecationNotices()` (defined at `index.js:86`, called at `:104`) and the production-cap warning in `DebugAndLog.getDefaultLogLevel()` run before the module-load call, so they go to `console` even when the function is opted in. No notice is active in `NODE_DEPRECATION_NOTICES` today. This design does not change either.
- **F13. A failed Powertools Tracer with X-Ray env on leaves `getState().tracer` `true`.** The `raw-xray (fallback)` branch of `initTracer()` (`PowertoolsInit.js:204-206`) does not clear `tracer.enabled`, while the `none` fallback does. Requirement 3.7 keeps today's fallback, so the Summary line then says `tracer=raw-xray` while `getState().tracer` is `true`. The docs describe `tracer=` as the provider name and `getState().tracer` as "the Powertools Tracer capability was enabled".
- **F14. Powertools reports `cold_start` from the first `addContext()` call.** `Logger.addContext()` (`Logger.js:210-219`) stores `coldStart: this.getColdStart()`. `Utility.getColdStart()` (`commons/lib/cjs/Utility.js:85-94`) returns `true` once per Logger instance when `AWS_LAMBDA_INITIALIZATION_TYPE` is `on-demand`, and `false` otherwise. A handler that builds two `ClientRequest` objects in its first invocation logs `cold_start: false` after the second one. The docs advise one `ClientRequest` or one `addLambdaContext()` call per invocation.
- **F15. `LoggerBridge.addContext()` checks only truthiness.** `LoggerBridge.js:130-138` passes any truthy value to `Logger.addContext()`, which reads properties from it. A string would add a context of `undefined` fields. `addLambdaContext()` accepts only a non-null object, as Requirement 5.4 requires.
- **F16. The type tests read `types/lib/tools/index.d.ts` as text.** `test/types/property/type-definitions-property-tests.jest.mjs` requires a JSDoc block before every `export function` and every class, and rejects `return` or `let`/`var` assignment lines. `export function flushMetrics(): void;` therefore gets JSDoc, and `PowertoolsInit` is declared as `export declare const`, which that file's `constPattern` matches.
- **F17. The docs tests read `powertools-integration.md`.** `test/documentation/property/bug-condition-exploration-tests.jest.mjs:188-262` fails if a code block on the page that starts with `{` and contains `"level"` is extracted as JavaScript, or if `[level](message, extra)` appears in a code block. JSON log samples stay in ` ```json ` fences, and ` ```javascript ` blocks must parse (`executable-example-validation-tests.jest.mjs`).
- **F18. `parseEnvFlag()` does not trim.** `" false"` parses as truthy and opts in. Requirement 2.11 keeps `parseEnvFlag()` as it is. The docs table says values are compared without trimming.
- **F19. Three tests pin the exact `tools` export list.** `test/config/property/node-support-export-surface-property-tests.jest.mjs` (`EXPECTED_TOOLS_EXPORTS`, sorted, and the snapshot `__snapshots__/node-support-export-surface-property-tests.jest.mjs.snap`, which holds the sorted names and a name-to-`typeof` map), `test/request/ingress/unit/ingress-not-exported-tests.jest.mjs` (`EXPECTED_TOOLS`, sorted) and `test/cache/time-utils/unit/time-utils-source-and-dependency-tests.jest.mjs` (a name-to-kind map, where a frozen object is `"object"`). In a default sort, `PowertoolsInit` goes between `ImmutableObject` and `RequestInfo`.
- **F20. The Opted-in path imports all three packages.** `initPowertools()` calls `tryImport()` for every package once opted in, as today. Requiring `@aws-lambda-powertools/tracer` loads `aws-xray-sdk-core` (`tracer/lib/cjs/Tracer.js:20`), but HTTP is patched only by the `Tracer` constructor (`Tracer.js:178`), which runs only when the tracer capability is enabled. The design keeps the three imports so that `available` stays a complete diagnostic, and the cost applies only to functions that opted in.

## Architecture

```mermaid
flowchart TD
	A["require('@63klabs/cache-data')"] --> B["src/index.js requires tools/index.js"]
	B --> C["tools/index.js: every require, NODE notices, module.exports"]
	C --> D["initPowertools() (last statement)"]
	D --> E{"Run-once guard set?"}
	E -- yes --> R["return getState()"]
	E -- no --> F["set guard; parse the 4 flags"]
	F --> G{"Opted in?<br/>master !== false AND<br/>any flag === true"}
	G -- no --> H["Early return: no require(), no provider,<br/>no bridge, no helper, no output"]
	H --> R
	G -- yes --> I["tryImport() x 3"]
	I --> J["isCapabilityEnabled() x 3"]
	J --> K["initTracer(): Powertools > raw X-Ray > none"]
	K --> L["initLogger() if logger enabled"]
	L --> M["initMetrics() if metrics enabled"]
	M --> N["console.info Summary line"]
	N --> R
	I -. "any throw" .-> W["console.warn '[WARN] PowertoolsInit.initPowertools failed: ...'"]
	W --> R
```

**Request time.** `new ClientRequest(event, context)` calls `DebugAndLog.addLambdaContext(context)`, which calls the Logger bridge's `addContext(context)` when the bridge is active and `context` is an object. `Response.finalize()` calls `flushMetrics()`, which calls `MetricsHelper.flush()`, which publishes only when metrics are stored. `AWS.classes.js`, `ApiRequest`, `dao-cache.js` and `dao-endpoint.js` read the Tracer provider through `getActiveTracingProvider()` and are unchanged. While it returns `null`, they keep their Baseline X-Ray behavior (Requirement 2.7).

## Components and interfaces

Code sketches follow the repository style: tabs, double quotes and semicolons. Line numbers refer to `dev` at the time of writing.

### `src/lib/tools/PowertoolsInit.js` (changed, internal)

#### New private function `isOptedIn()`

Placed after `isCapabilityEnabled()`. Added to `TestHarness.getInternals()` so the unit tests can enumerate it.

```javascript
/**
 * Determine whether the function opted in to the Powertools integration.
 *
 * Opted in means at least one Powertools flag is truthy and the master flag
 * (CACHE_DATA_POWERTOOLS) is not false. Every other combination is not opted in,
 * and initPowertools() then takes the early return.
 *
 * @param {boolean|null} globalFlag - Parsed value of CACHE_DATA_POWERTOOLS
 * @param {boolean|null} tracerFlag - Parsed value of CACHE_DATA_POWERTOOLS_TRACER
 * @param {boolean|null} loggerFlag - Parsed value of CACHE_DATA_POWERTOOLS_LOGGER
 * @param {boolean|null} metricsFlag - Parsed value of CACHE_DATA_POWERTOOLS_METRICS
 * @returns {boolean} True when the function is opted in
 * @private
 * @example
 * isOptedIn(true, null, null, null)    // true
 * isOptedIn(null, null, true, null)    // true
 * isOptedIn(null, null, null, null)    // false (nothing set)
 * isOptedIn(false, true, true, true)   // false (master switch off)
 * isOptedIn(null, false, false, false) // false (no flag is truthy)
 */
function isOptedIn(globalFlag, tracerFlag, loggerFlag, metricsFlag) {
	if (globalFlag === false) {
		return false;
	}
	return globalFlag === true || tracerFlag === true || loggerFlag === true || metricsFlag === true;
}
```

#### `isCapabilityEnabled(globalFlag, individualFlag, isImportable)` (Enablement rule)

The signature, the `@private` tag and the `TestHarness` access stay (Requirement 3.3). The body and JSDoc change (Requirement 10.19).

```javascript
/**
 * Determine if a specific capability is enabled based on environment variable flags
 * and package importability.
 *
 * A capability is enabled only when all of these hold:
 * - its package is importable
 * - globalFlag is not false
 * - individualFlag is not false
 * - globalFlag or individualFlag is true
 *
 * Unset (null) never enables a capability on its own.
 *
 * @param {boolean|null} globalFlag - Parsed value of CACHE_DATA_POWERTOOLS
 * @param {boolean|null} individualFlag - Parsed value of the capability's own variable
 * @param {boolean} isImportable - Whether the capability's package was successfully imported
 * @returns {boolean} Whether the capability should be enabled
 * @private
 * @example
 * isCapabilityEnabled(true, null, true)   // true (master switch on)
 * isCapabilityEnabled(null, true, true)   // true (capability switch on)
 * isCapabilityEnabled(null, null, true)   // false (nothing opts in)
 * isCapabilityEnabled(true, false, true)  // false (capability switched off)
 * isCapabilityEnabled(false, true, true)  // false (master switch off)
 * isCapabilityEnabled(true, true, false)  // false (package not available)
 */
function isCapabilityEnabled(globalFlag, individualFlag, isImportable) {
	if (globalFlag === false || individualFlag === false) {
		return false;
	}
	if (globalFlag !== true && individualFlag !== true) {
		return false;
	}
	return isImportable === true;
}
```

`isOptedIn()` and `isCapabilityEnabled()` are consistent: a capability can be enabled only when the function is opted in, because "master or own flag is truthy, and master is not `false`" implies `isOptedIn()`.

#### `initPowertools()`

The guard is set at the start instead of the end, so both paths set it (Requirement 2.9). The flags are parsed once and used by the opt-in check and the Enablement rule. The opt-in check comes before any `tryImport()` (Requirement 2.3).

```javascript
function initPowertools() {
	if (powertoolsInitialized) {
		return getState();
	}
	// Set before any work, so a later call on either path returns at once and reads nothing
	powertoolsInitialized = true;

	try {
		const globalFlag = parseEnvFlag(process.env.CACHE_DATA_POWERTOOLS);
		const tracerFlag = parseEnvFlag(process.env.CACHE_DATA_POWERTOOLS_TRACER);
		const loggerFlag = parseEnvFlag(process.env.CACHE_DATA_POWERTOOLS_LOGGER);
		const metricsFlag = parseEnvFlag(process.env.CACHE_DATA_POWERTOOLS_METRICS);

		// Early return: no require(), no Tracer provider, no Logger bridge, no Metrics helper, no output
		if (!isOptedIn(globalFlag, tracerFlag, loggerFlag, metricsFlag)) {
			return getState();
		}

		// Opted-in path. Each detection is isolated
		powertoolsState.tracer.available = tryImport("@aws-lambda-powertools/tracer");
		powertoolsState.logger.available = tryImport("@aws-lambda-powertools/logger");
		powertoolsState.metrics.available = tryImport("@aws-lambda-powertools/metrics");

		powertoolsState.tracer.enabled = isCapabilityEnabled(globalFlag, tracerFlag, powertoolsState.tracer.available);
		powertoolsState.logger.enabled = isCapabilityEnabled(globalFlag, loggerFlag, powertoolsState.logger.available);
		powertoolsState.metrics.enabled = isCapabilityEnabled(globalFlag, metricsFlag, powertoolsState.metrics.available);

		// Exactly one Tracer provider on the Opted-in path, whichever capabilities are enabled
		initTracer();

		if (powertoolsState.logger.enabled) {
			initLogger();
		}
		if (powertoolsState.metrics.enabled) {
			initMetrics();
		}

		writeSummaryLine();
	} catch (error) {
		// Never throw from initialization - log warning and continue
		console.warn(`[WARN] PowertoolsInit.initPowertools failed: ${error?.message || "Unknown error"}`);
	}

	return getState();
}
```

The Early return gives `{ tracer: false, logger: false, metrics: false }` (Requirement 2.2), because the `enabled` fields are written only on the Opted-in path, which has not run. When the Master flag is `false`, `isOptedIn()` returns `false` whatever the Capability flags hold (Requirement 3.4).

#### `initTracer()`, `initLogger()` and `initMetrics()`

Selection logic and fallbacks do not change (Requirements 3.6 and 3.7). Only output lines are removed (Requirement 8.1):

| Line | Text | Change |
|------|------|--------|
| `:197` | `Tracer provider selected: powertools-tracer` | removed |
| `:202` | `PowertoolsTracerProvider initialization failed, falling back` | kept, `console.warn` (Requirement 8.5) |
| `:206` | `Tracer provider selected: raw-xray (fallback)` | removed |
| `:210` | `Tracer provider selected: none (fallback)` | removed |
| `:218` | `Tracer provider selected: raw-xray` | removed |
| `:221` | `Tracer provider selected: none` | removed |
| `:224` | `[WARN] PowertoolsInit.initTracer failed: ...` | kept |
| `:248` | `Logger initialized with service name: ...` | removed |
| `:250` | `[WARN] PowertoolsInit.initLogger failed: ...` | kept |
| `:299` | `[WARN] PowertoolsInit.initMetrics: Invalid namespace ...` | kept |
| `:306` | `Metrics initialized with namespace: ...` | removed |
| `:308` | `[WARN] PowertoolsInit.initMetrics failed: ...` | kept |
| `:376` | `[WARN] PowertoolsInit.initPowertools failed: ...` | kept |

The JSDoc of `initTracer()` adds "Called only on the Opted-in path of initPowertools()" (Requirement 3.5).

#### New private function `writeSummaryLine()`

```javascript
/**
 * Write the one start-up line of the Opted-in path with console.info.
 * Format: [PowertoolsInit] tracer=<provider name> logger=<on|off> metrics=<on|off>
 *
 * Uses console, not DebugAndLog, so this module adds no import of DebugAndLog.
 *
 * @returns {void}
 * @private
 * @example
 * writeSummaryLine();
 * // [PowertoolsInit] tracer=powertools-tracer logger=on metrics=off
 */
function writeSummaryLine() {
	const state = getState();
	const providerName = powertoolsState.tracer.instance?.name || "none";
	console.info(`[PowertoolsInit] tracer=${providerName} logger=${state.logger ? "on" : "off"} metrics=${state.metrics ? "on" : "off"}`);
}
```

`initTracer()` always leaves an instance on the Opted-in path, including its own `catch` branch, so the `|| "none"` fallback is defensive. The Summary line is written only when the Opted-in path completes. If anything before it throws, the `initPowertools failed` warning is the only line from `initPowertools()` itself (Requirement 8.2).

#### `TestHarness.getInternals()`

Adds `isOptedIn` to the returned object and to the `@returns` type. `getInternals()` keeps no parameters, which `bug-condition-exploration-tests.jest.mjs:348-395` checks. `resetForTesting()` is unchanged: it already clears the guard and all nine state fields.

#### Module header and `initPowertools()` JSDoc (Requirement 10.18)

The header replaces "detects installed Powertools packages at module load time" with: the Tools index calls `initPowertools()` once at module load; the integration starts only when `CACHE_DATA_POWERTOOLS` or a capability flag is truthy and `CACHE_DATA_POWERTOOLS` is not `false`; otherwise the call returns at once with no `require()` and no output. The `initPowertools()` JSDoc lists the two paths, the Run-once guard on both, the Summary line, and the never-throw contract. Its `@example` shows `CACHE_DATA_POWERTOOLS=true` giving all three `true` with the devDependency packages, and an unset environment giving all three `false`.

### `src/lib/tools/index.js` (changed, public)

Line 39 imports two more names. The export object gains `PowertoolsInit`, and the call is the last statement, after every module-level `require` and after `module.exports` (Requirement 2.1). The `require` of `SecretsManagerLoader` at `:323` is inside an `AppConfig` method and runs at call time, so it is not a module-level `require`.

```javascript
const { flushMetrics, getState, initPowertools } = require("./PowertoolsInit");

// ... unchanged ...

module.exports = {
	// ... every existing export, unchanged ...
	flushMetrics,
	// Frozen: only getState. initPowertools, TestHarness and the other getters stay private
	PowertoolsInit: Object.freeze({ getState })
};

// Start the Powertools integration once, after every require and after the exports are set.
// Not opted in: returns at once with no require(), no output and no state change. Never throws.
initPowertools();
```

`initPowertools` is not added to the exports of the Tools index or `src/index.js` (Requirement 2.12). `getState` takes no `this`, so the detached reference in the frozen object works (Requirement 4.4).

### `src/lib/tools/DebugAndLog.class.js` (changed, public)

A new public static method, placed after `error()`, the last method of the class. It uses the existing lazy getter and adds no module-level `require` (Requirement 5.7).

```javascript
	/**
	 * Add the Lambda context to the Powertools Logger, so that its log entries for the
	 * current invocation include the request ID, function name, function ARN, memory size,
	 * function version and cold-start flag.
	 *
	 * Does nothing unless the Powertools Logger integration is active, which needs the
	 * function to opt in with CACHE_DATA_POWERTOOLS or CACHE_DATA_POWERTOOLS_LOGGER.
	 * Does nothing when context is null, undefined or not an object. Never throws.
	 *
	 * `new ClientRequest(event, context)` calls this method. A handler that does not
	 * construct a ClientRequest should call it once at the start of each invocation,
	 * because the Powertools Logger keeps the last context it was given.
	 *
	 * @param {Object} context - Lambda context object passed to the handler
	 * @returns {void}
	 * @example
	 * const { tools } = require("@63klabs/cache-data");
	 *
	 * exports.handler = async (event, context) => {
	 * 	// Refresh the context first, so every log entry carries this invocation's request ID
	 * 	tools.DebugAndLog.addLambdaContext(context);
	 * 	await tools.DebugAndLog.info("Processing scheduled job");
	 * 	return { statusCode: 200 };
	 * };
	 */
	static addLambdaContext(context) {
		try {
			if (context === null || typeof context !== "object") {
				return;
			}
			const bridge = _getLoggerBridge();
			if (bridge && bridge.isActive) {
				bridge.addContext(context);
			}
		} catch {
			// >! Context enrichment is best effort. Do not log the error: its message can quote the context
		}
	}
```

The method is synchronous and returns `undefined` on every path (Requirement 5.6). The `try` covers the getter, the `isActive` read and `addContext()`, so a throwing bridge or Logger cannot escape (Requirement 5.5).

### `src/lib/tools/ClientRequest.class.js` (changed, public)

One call, right after the context is stored and before `#authenticate()`, so that log entries written during construction already carry the current invocation's context (Requirement 5.8). `ClientRequest` already imports `DebugAndLog` (`ClientRequest.class.js:3`) and does not reference `LoggerBridge` or `PowertoolsInit` (Requirement 5.9).

```javascript
	constructor(event, context) {
		super(event);
		this.#timer = new Timer("ClientRequest", true);
		this.#event = event;
		this.#context = context;
		// Lambda context for Powertools Logger entries of this invocation. No-op unless the Logger integration is active
		DebugAndLog.addLambdaContext(context);
		this.#authenticate();
		// ... unchanged ...
```

The constructor JSDoc changes `@param {Object} context - Lambda context object` to `@param {Object} context - Lambda context object. Passed to DebugAndLog.addLambdaContext(), which adds it to Powertools Logger entries when that integration is active` (Requirement 10.21).

### `src/lib/utils/LoggerBridge.js` (changed, internal)

```javascript
			const { Logger } = require("@aws-lambda-powertools/logger");
			// DebugAndLog's level is the only package-side filter. AWS_LAMBDA_LOG_LEVEL (ALC) still takes precedence inside the Logger
			this.#logger = new Logger({ serviceName, logLevel: "DEBUG" });
```

The level is set only through the constructor option (Requirement 6.3). `LEVEL_MAP` and `mapLevel()` do not change (Requirement 6.5). `DebugAndLog`'s level filter and production cap do not change (Requirement 6.4).

Precedence inside the installed Logger, checked in `logger/lib/cjs/Logger.js`:

1. `AWS_LAMBDA_LOG_LEVEL` read at `:1040-1047`, applied first by `awsLogLevelShortCircuit()` at `:693-704`, called from `setInitialLogLevel()` at `:923-928`.
2. The `logLevel` constructor option (`:929-933`).
3. A custom config service, then `POWERTOOLS_LOG_LEVEL`, then `LOG_LEVEL` (`:934-956`), which the `logLevel` option now bypasses.

So with ALC unset, the Logger level is `DEBUG` whatever `POWERTOOLS_LOG_LEVEL` or `LOG_LEVEL` holds (Requirement 6.2). With ALC set, ALC wins (Requirement 6.3), and see F8.

The header (Requirement 10.20) gains two points: Lambda context reaches the bridge through `DebugAndLog.addLambdaContext()`, which `ClientRequest` calls, and the Logger is constructed with `logLevel: "DEBUG"` so that `DebugAndLog` does the level filtering.

### `src/lib/utils/MetricsHelper.js` (changed, internal)

`hasStoredMetrics()` is public in the installed package (`metrics/lib/cjs/Metrics.d.ts:331`, implemented at `Metrics.js:435`). `publishStoredMetrics()` writes the "No application metrics to publish" warning when the store is empty (`Metrics.js:534-538`). A probe confirmed `hasStoredMetrics()` returns `false` on a new instance and `true` after `addMetric()`.

```javascript
	/**
	 * Flush buffered metrics.
	 *
	 * Calls publishStoredMetrics() on the underlying Metrics instance only when
	 * hasStoredMetrics() reports at least one stored metric, so an empty store
	 * writes nothing. _emit() publishes after every metric, so the store is usually
	 * empty at the end of an invocation.
	 *
	 * If either call fails, a warning is logged and no exception is thrown.
	 *
	 * @returns {void}
	 * @example
	 * // At end of Lambda handler
	 * helper.flush();
	 */
	flush() {
		if (!this.#metrics) {
			return;
		}
		try {
			if (this.#metrics.hasStoredMetrics()) {
				this.#metrics.publishStoredMetrics();
			}
		} catch (error) {
			console.warn(`[WARN] MetricsHelper.flush failed: ${error?.message || "Unknown error"}`);
		}
	}
```

`_emit()` is unchanged (Requirement 7, and spin-off [#282](https://github.com/63Klabs/cache-data/issues/282)).

### `types/lib/tools/index.d.ts` (changed)

Inside `export class DebugAndLog`, after `static error(...)` (`:867`):

```typescript
	/**
	 * Adds the Lambda context to the Powertools Logger for the current invocation.
	 * Does nothing unless the Powertools Logger integration is active, or when context is
	 * null, undefined or not an object. Never throws. Called by the ClientRequest constructor.
	 *
	 * @param context - Lambda context object passed to the handler
	 */
	static addLambdaContext(context: object | null | undefined): void;
```

Next to the other exported functions (after `hashThisData`, `:2366`):

```typescript
/**
 * Flushes buffered Powertools metrics. Response.finalize() calls it. Does nothing unless the
 * Powertools metrics integration is active, publishes only when metrics are stored, and never throws.
 *
 * @example
 * tools.flushMetrics();
 */
export function flushMetrics(): void;

/**
 * State of the Powertools integration. The object is frozen and holds only getState().
 *
 * @example
 * const state = tools.PowertoolsInit.getState();
 * // { tracer: false, logger: false, metrics: false } unless the function opted in
 */
export declare const PowertoolsInit: Readonly<{
	/** Returns which Powertools capabilities started. All false unless the function opted in. */
	getState(): { tracer: boolean; logger: boolean; metrics: boolean };
}>;
```

Nothing declares `initPowertools`, `TestHarness`, `getActiveTracingProvider`, `getLoggerBridge` or `getMetricsHelper` (Requirement 4.8).

## Data models

### State object

`powertoolsState` (`PowertoolsInit.js:42-46`) is unchanged:

| Field | Type | Early return | Opted-in path |
|-------|------|--------------|---------------|
| `<cap>.available` | boolean | `false` (no `tryImport()`) | result of `tryImport()` |
| `<cap>.enabled` | boolean | `false` | Enablement rule, cleared by a failed `initLogger()`, `initMetrics()` or `none` fallback |
| `tracer.instance` | provider or `null` | `null` | exactly one of `PowertoolsTracerProvider`, `RawXRayProvider`, `NoOpTracingProvider` |
| `logger.instance` | `LoggerBridge` or `null` | `null` | a bridge when logger is enabled |
| `metrics.instance` | `MetricsHelper` or `null` | `null` | a helper when metrics is enabled and the namespace is valid |

`getState()` returns `{ tracer, logger, metrics }` from the three `enabled` fields. `tools.PowertoolsInit.getState` is that same function.

### Flag value classes

`parseEnvFlag()` is unchanged (Requirement 2.11):

| Class | Raw value | `parseEnvFlag()` |
|-------|-----------|------------------|
| unset | absent, or `""` | `null` |
| `false` | `0`, `false` or `no`, any letter case | `false` |
| truthy | any other non-empty string, including `" false"` (no trim, F18) | `true` |

### Enablement table

Per capability, with M the Master flag and C the capability's own flag (Requirement 3.2). The 18 combinations are 3 values of M × 3 values of C × Importable or not.

| Master flag | Capability flag | Importable | Enabled |
|-------------|-----------------|------------|---------|
| truthy | unset | yes | Yes |
| truthy | truthy | yes | Yes |
| truthy | `false` | yes | No |
| unset | truthy | yes | Yes |
| unset | unset | yes | No |
| unset | `false` | yes | No |
| `false` | any | yes | No |
| any | any | no | No |

### Start-up outcomes by configuration

With all three devDependency packages importable:

| Environment | Path | `getState()` | Provider | Summary line |
|-------------|------|--------------|----------|--------------|
| no flag set | Early return | all `false` | `null` | none |
| `CACHE_DATA_POWERTOOLS=false`, `CACHE_DATA_POWERTOOLS_TRACER=true` | Early return | all `false` | `null` | none |
| `CACHE_DATA_POWERTOOLS_TRACER=false` only | Early return | all `false` | `null` | none |
| `CACHE_DATA_POWERTOOLS=true` | Opted in | all `true` | `powertools-tracer` | `tracer=powertools-tracer logger=on metrics=on` |
| `CACHE_DATA_POWERTOOLS=true`, `CACHE_DATA_POWERTOOLS_METRICS=false` | Opted in | `{ true, true, false }` | `powertools-tracer` | `tracer=powertools-tracer logger=on metrics=off` |
| `CACHE_DATA_POWERTOOLS_LOGGER=true` | Opted in | `{ false, true, false }` | `none` | `tracer=none logger=on metrics=off` |
| `CACHE_DATA_POWERTOOLS_METRICS=true`, `CacheData_AWSXRayOn=true` | Opted in | `{ false, false, true }` | `raw-xray` | `tracer=raw-xray logger=off metrics=on` |

## Error handling

| Function | Contract | How |
|----------|----------|-----|
| `initPowertools()` | Never throws. Returns `getState()` on every path (Requirement 2.10) | One `try` around flag parsing, the opt-in check, imports, enablement, the three `init*` calls and the Summary line. The `catch` writes the existing `[WARN] PowertoolsInit.initPowertools failed: ...` line. Each `init*` function keeps its own `try`. The guard is set before the `try`, so a failed init is not retried |
| `tools.PowertoolsInit.getState()` | Never throws | Reads three booleans |
| `DebugAndLog.addLambdaContext(context)` | Never throws, returns `undefined`, logs nothing (Requirements 5.5 and 5.6) | Type check first, one `try` around the getter, `isActive` and `addContext()`, and an empty `catch`. `LoggerBridge.addContext()` also swallows errors from the Powertools Logger |
| `ClientRequest` constructor | Throws nothing new (Requirement 5.10) | The only new call is `addLambdaContext()`, which cannot throw |
| `MetricsHelper.flush()` | Never throws (Requirement 7.4) | One `try` around `hasStoredMetrics()` and `publishStoredMetrics()`, with the existing `[WARN] MetricsHelper.flush failed: ...` line |
| `flushMetrics()` | Never throws | Unchanged outer `try` |

No error text from `addLambdaContext()` is logged, because a Powertools error message can quote fields of the context. The other warnings are existing lines and keep their text.

## Correctness properties

Both properties live in `test/powertools/property/powertools-opt-in-property-tests.jest.mjs` and run in the Jest process. They pass no `seed` option, so `test/setup/fast-check-seed.mjs` applies `FC_SEED` (Requirement 12.22). The oracle is written in the test from the class labels, not from `isCapabilityEnabled()` or `isOptedIn()` (Requirement 12.24). No generator is filtered by the predicate its property asserts (Requirement 12.23).

### Generators

Each generator is safe by construction, so it needs no `.filter()`:

```javascript
// Unset: absent (deleted from process.env) or empty
const unsetValue = fc.constantFrom(undefined, "");

// false: case variants of the three words parseEnvFlag() maps to false
const falseValue = fc.mixedCase(fc.constantFrom("0", "false", "no"));

// Truthy: known spellings, or any string whose first character cannot start "0", "false" or "no".
// No false word starts with any character outside {0, f, F, n, N}, so no draw can parse as false or unset
const truthyHead = fc.constantFrom(..."abcdeghijklmopqrstuvwxyzABCDEGHIJKLMOPQRSTUVWXYZ123456789");
const truthyValue = fc.oneof(
	fc.constantFrom("true", "TRUE", "True", "1", "yes", "YES", "on", "enabled"),
	fc.tuple(truthyHead, fc.stringMatching(/^[A-Za-z0-9_.-]{0,11}$/)).map(([head, tail]) => head + tail)
);

// A labeled flag value: the label drives the oracle, the raw value drives the code
const labeledFlag = fc.oneof(
	unsetValue.map((raw) => ({ label: "unset", raw })),
	falseValue.map((raw) => ({ label: "false", raw })),
	truthyValue.map((raw) => ({ label: "truthy", raw }))
);
```

Premise tests, in the same file, guard the construction (Requirement 12.23 and the digit-lemma note of `test-execution-monitoring.md`): every `unsetValue` draw parses to `null`, every `falseValue` draw to `false`, and every `truthyValue` draw to `true`, over 1,000 draws each. A second premise asserts `tryImport()` returns `true` for all three Powertools packages, which Property 2 relies on.

### Property 1: Enablement truth table

For every labeled Master value, labeled Capability value and `importable` boolean:

```javascript
fc.assert(
	fc.property(labeledFlag, labeledFlag, fc.boolean(), (master, capability, importable) => {
		// Oracle from Requirement 3.1, written from the labels
		const expected = importable
			&& master.label !== "false"
			&& capability.label !== "false"
			&& (master.label === "truthy" || capability.label === "truthy");
		const actual = isCapabilityEnabled(parseEnvFlag(master.raw), parseEnvFlag(capability.raw), importable);
		expect(actual).toBe(expected);
	}),
	{ numRuns: 300 }
);
```

`parseEnvFlag()` maps both `undefined` and `""` to `null`, so this pure property passes the raw value directly. 300 runs make it near certain that all 18 label combinations occur in a run (about 18 × (17/18)^300 ≈ 6 × 10⁻⁷ chance that one is missed). The exhaustive unit test covers all 18 deterministically. Validates Requirement 3.1 to 3.3.

### Property 2: Not opted in is a no-op

The generator draws only Not-opted-in assignments, by construction, as one of two shapes:

```javascript
const nonTruthyFlag = fc.oneof(
	unsetValue.map((raw) => ({ label: "unset", raw })),
	falseValue.map((raw) => ({ label: "false", raw }))
);
const notOptedIn = fc.oneof(
	// No flag is truthy
	fc.record({ master: nonTruthyFlag, tracer: nonTruthyFlag, logger: nonTruthyFlag, metrics: nonTruthyFlag }),
	// The Master flag is false, capability flags anything
	fc.record({ master: falseValue.map((raw) => ({ label: "false", raw })), tracer: labeledFlag, logger: labeledFlag, metrics: labeledFlag })
);
```

Each run also draws `fc.boolean()` for X-Ray env, so X-Ray env is shown not to select a provider (Requirement 2.4 and 2.7). Per run: `resetForTesting()`, set or delete the four flags and `CacheData_AWSXRayOn`, spy on `console.log`, `info`, `warn`, `error` and `debug` with empty implementations, then call `initPowertools()`. Assert:

- the return value and `getState()` are `{ tracer: false, logger: false, metrics: false }`;
- `getActiveTracingProvider()`, `getLoggerBridge()` and `getMetricsHelper()` return `null`;
- `powertoolsState.<cap>.available` is `false` for all three capabilities, which shows `tryImport()` was not called, because the premise test shows it returns `true` for all three;
- no console spy was called.

`numRuns: 100`. The flags are restored and the spies cleared at the end of each run inside a `try`/`finally`, and `afterEach` restores `process.env` and calls `resetForTesting()` and `jest.restoreAllMocks()`. Validates Requirement 2.2 to 2.6 and 9.1. The `require.cache` side of Requirement 2.3 is checked in the child process tests, because Jest's module registry is not Node's `require.cache` (F4).

## Testing strategy

### Common rules

- Import from `@jest/globals`. Use `test/powertools/helpers/env-helper.mjs` (`saveEnv`, `restoreEnv`, `clearPowertoolsEnv`, `setEnvVars`) for the Powertools variables. Pass an explicit list when a test also sets `AWS_LAMBDA_LOG_LEVEL`, `POWERTOOLS_LOG_LEVEL`, `LOG_LEVEL`, `CACHE_DATA_ENV` or `CACHE_DATA_LOG_LEVEL`, as the bridge tests already do. `POWERTOOLS_ENV_VARS` itself does not change.
- `afterEach` restores `process.env`, calls `TestHarness.getInternals().resetForTesting()` and `jest.restoreAllMocks()` (Requirement 12.26).
- Child processes use `execFileSync(process.execPath, [fixturePath, action], { cwd, env, encoding: "utf8", timeout: 15000, stdio: ["pipe", "pipe", "pipe"] })`. No shell, no `npm`, no property test inside a child (Requirements 12.8 and 12.25). Each `it` that spawns a child sets a 30,000 ms Jest timeout.
- Lambda context objects come from `test/helpers/test-context.js` or are literal fictitious values such as `{ awsRequestId: "c0ffee00-0000-4000-8000-000000000001", functionName: "example-function" }` (Requirement 12.27).
- No network call. No `seed` option. File names follow AGENTS.md 5.3 (Requirement 12.27).

### Existing tests to update

| File | Change | Reason |
|------|--------|--------|
| `test/powertools/unit/powertools-init-tests.jest.mjs` | Rewrite "should return isImportable when neither flag is false" (`:113-119`) to the Enablement rule, including `isCapabilityEnabled(null, null, true)` is `false`. Set `CACHE_DATA_POWERTOOLS=true` in "should detect Powertools packages" (`:183`), `getActiveTracingProvider()` tests (`:210`, `:217`, `:254`), `getLoggerBridge()` (`:264`) and `getMetricsHelper()` (`:273`). "NoOpTracingProvider when all tracing is disabled" (`:224`) becomes "provider is null when CACHE_DATA_POWERTOOLS is false". The three `TRACER=false` tests (`:231`, `:239`, `:247`) add `CACHE_DATA_POWERTOOLS=true`. The TestHarness test also checks `isOptedIn` | Requirements 12.1, 12.3; F9 |
| `test/powertools/property/capability-enablement-property-tests.jest.mjs` | Property 3.3 becomes two properties: neither flag `false` and at least one `true` gives `isImportable`; both `null` gives `false`. The "Exhaustive enumeration: all 18 combinations" `it.each` (`:156-171`) computes its expected value with the new rule. Header comment updated | Requirement 12.2 |
| `test/powertools/property/detection-independence-property-tests.jest.mjs` | "disabling one capability ... does not affect others" (`:194`) and "any subset can be independently disabled" (`:233`) set `CACHE_DATA_POWERTOOLS=true` | Requirement 12.3 |
| `test/powertools/property/tracer-provider-selection-property-tests.jest.mjs` | "exactly one provider" draws an opt-in boolean and asserts one provider when opted in and `null` otherwise. The `PowertoolsTracerProvider`, `RawXRayProvider` and `NoOpTracingProvider` properties set `CACHE_DATA_POWERTOOLS=true`. The `disableVar` property drops `CACHE_DATA_POWERTOOLS` from its choices, and a new example asserts `CACHE_DATA_POWERTOOLS=false` with X-Ray on gives `null` | Requirement 12.3; F9 |
| `test/powertools/property/initialization-idempotence-property-tests.jest.mjs` | Review only. Its properties compare states between calls, which hold on both paths | Requirement 2.9 |
| `test/powertools/integration/full-powertools-integration-tests.jest.mjs` | `beforeEach` sets `CACHE_DATA_POWERTOOLS=true` after `clearPowertoolsEnv()` | Requirement 12.3 |
| `test/powertools/integration/partial-powertools-integration-tests.jest.mjs` | Each `envContext.set()` also sets the remaining capability's flag to `"true"` | Requirement 12.3 |
| `test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs` and `test/powertools/property/debugandlog-bridge-sanitize-property-tests.jest.mjs` | Set `CACHE_DATA_POWERTOOLS_LOGGER=true` before each `initPowertools()`, with the variable in the saved and restored list. Update the stale `console.warn` comment (F6) | Requirement 12.3 |
| `test/powertools/unit/metrics-helper-tests.jest.mjs` | `flush()` block: the two existing tests add a metric with `helper.instance.addMetric("CacheHit", "Count", 1)` first. New cases below | Requirement 12.19; F7 |
| `test/config/property/node-support-export-surface-property-tests.jest.mjs` and its `.snap` | Add `PowertoolsInit` to `EXPECTED_TOOLS_EXPORTS` in sorted position. In the snapshot, add `"PowertoolsInit"` to the sorted names and `"PowertoolsInit": "object"` to the type map, by hand, then run the file alone to confirm | Requirement 12.6; F19 |
| `test/request/ingress/unit/ingress-not-exported-tests.jest.mjs` | Add `"PowertoolsInit"` to `EXPECTED_TOOLS` in sorted position | Requirement 12.6 |
| `test/cache/time-utils/unit/time-utils-source-and-dependency-tests.jest.mjs` | Add `PowertoolsInit: "object"` to the `src/lib/tools/index.js` map | Requirement 12.6 |
| `test/types/property/type-definitions-property-tests.jest.mjs` | Add `'PowertoolsInit'` and `'flushMetrics'` to `toolsExports`, so the declaration coverage property checks them. This list names exports that need a declaration and is not an exact-list assertion, so Requirement 12.6's "no other change" does not apply to it | Requirement 4.7 |
| `test/types/consumer-tools.ts` | See [Type tests](#type-tests) | Requirement 12.21 |

Kept unchanged and expected to pass: `test/powertools/integration/backwards-compatibility-tests.jest.mjs` (it runs with `CACHE_DATA_POWERTOOLS=false`, and its scripts call `resetForTesting()` then `initPowertools()`, which now takes the Early return; Requirement 12.4), `test/tools/fixtures/aws-classes-child.cjs` and its three callers (the fixture swaps `powertoolsState.tracer.instance` after load and restores it; Requirement 12.5), and `test/powertools/unit/flush-metrics-tests.jest.mjs` (it injects mock helpers).

New cases in `metrics-helper-tests.jest.mjs` `flush()` block (Requirement 12.19):

- With one metric added, `flush()` calls `publishStoredMetrics()` once (spy with `mockImplementation`).
- With an empty store, `flush()` does not call `publishStoredMetrics()`.
- `hasStoredMetrics()` mocked to throw: no throw, one `console.warn` containing `MetricsHelper.flush failed`, and `publishStoredMetrics()` not called.
- `hasStoredMetrics()` mocked to return `true` and `publishStoredMetrics()` mocked to throw: no throw, one warning.

### New test files

#### A. `test/powertools/unit/powertools-opt-in-unit-tests.jest.mjs`

- **Enablement table (Requirement 12.11).** `it.each` over 18 rows written as literals from the table in [Enablement table](#enablement-table), expanded for "any", with `true`/`false`/`null` inputs and the expected boolean. The expected column is literal data, not computed.
- **`isOptedIn()`.** All 81 combinations of four flags in {`true`, `false`, `null`}, with the expected value computed by a test-local oracle: `master !== false && [master, tracer, logger, metrics].includes(true)`.
- **Early return, in process (Requirements 2.2 to 2.6, 3.4).** Cases: no flag; each flag `false` alone; `CACHE_DATA_POWERTOOLS=false` with all three capability flags `"true"`; `CACHE_DATA_POWERTOOLS=no` with `CacheData_AWSXRayOn=true`. Each asserts the all-`false` state, three `null` getters, `available` all `false`, and no console call.
- **Opted-in path and Summary line (Requirements 3.5 to 3.8, 8.1 to 8.4, 12.20).** Each row of [Start-up outcomes by configuration](#start-up-outcomes-by-configuration) marked "Opted in": `getState()`, provider name, bridge and helper presence, exactly one `console.info` call equal to the expected Summary line, and no `console.warn` or `console.info` argument containing `Tracer provider selected`, `Logger initialized with service name` or `Metrics initialized with namespace`.
- **Invalid namespace (Requirement 8.5).** `CACHE_DATA_POWERTOOLS=true` with `POWERTOOLS_METRICS_NAMESPACE="bad namespace!"`: the invalid-namespace warning is written, metrics is `off` in the Summary line.
- **Run-once guard (Requirement 2.9).** On each path, a second call after changing every flag returns the first state and writes no line.
- **Never throws (Requirement 2.10).** `CACHE_DATA_POWERTOOLS=true` with `console.info` mocked to throw `new Error("summary failed")`: `initPowertools()` does not throw, returns `getState()`, and writes one `console.warn` containing `PowertoolsInit.initPowertools failed: summary failed`.

#### B. `test/powertools/unit/powertools-state-export-unit-tests.jest.mjs`

Imports `src/lib/tools/index.js` and `src/index.js` (Requirements 4.1 to 4.6, 12.13):

- `Object.isFrozen(tools.PowertoolsInit)` is `true`, and `Object.keys(tools.PowertoolsInit)` equals `["getState"]`.
- `tools.PowertoolsInit.getState` is the `getState` exported by `PowertoolsInit.js`, and `"initPowertools" in tools.PowertoolsInit`, `"TestHarness" in ...` and the three getter names are all `false`. `tools.initPowertools` is `undefined`.
- Assigning a property in strict mode throws `TypeError`.
- Not opted in (the state after module load in this registry): `getState()` returns all `false`. After `resetForTesting()` and `initPowertools()` with `CACHE_DATA_POWERTOOLS=true`, `tools.PowertoolsInit.getState()` deep-equals the internal `getState()`.
- `typeof tools.flushMetrics` is `"function"` and is the same function as in `PowertoolsInit.js` (Requirement 4.6).

#### C. `test/powertools/unit/debugandlog-add-lambda-context-unit-tests.jest.mjs`

Injects a fake bridge through `TestHarness.getInternals().powertoolsState.logger.instance`, as `flush-metrics-tests.jest.mjs` does for metrics (Requirements 5.1 to 5.7, 12.14, 12.15):

- Active bridge `{ isActive: true, addContext: jest.fn() }`: `addLambdaContext(ctx)` calls `addContext` once with the same object, and returns `undefined`.
- Active bridge, argument `null`, `undefined`, `"ctx"`, `42`, `true`: `addContext` not called, return `undefined`, no throw.
- No bridge (`instance = null`) and inactive bridge (`isActive: false`): nothing called, `undefined`.
- Bridge whose `addContext` throws, whose `isActive` getter throws, and a real `LoggerBridge` whose Powertools Logger `addContext` is spied to throw: no throw, `undefined`, no console call.
- A real bridge after `resetForTesting()` and `initPowertools()` with `CACHE_DATA_POWERTOOLS_LOGGER=true`: `jest.spyOn(getLoggerBridge().instance, "addContext")` is called once with the same fictitious context. The written `function_request_id` field is checked in file G, because the Logger writes through its own `Console` (F11).
- Source check (Requirement 5.7): `DebugAndLog.class.js` contains no top-level `require` of `PowertoolsInit` or `LoggerBridge` outside the two existing lazy getters.

#### D. `test/request/client-request-lambda-context-unit-tests.jest.mjs`

Uses `ClientRequest.init({ validations: testValidationsA })` and an event built as in `client-request-getmethod-unit-tests.jest.mjs` (Requirements 5.8 to 5.10, 12.16):

- `jest.spyOn(DebugAndLog, "addLambdaContext")`: `new ClientRequest(event, testContextA)` calls it once with `testContextA`; two constructions call it twice.
- Contexts `null`, `undefined`, `"x"`, `7`: construction does not throw, `isValid()` and `getProps()` match a construction with `testContextA`, and the spy received the value passed.
- With an active fake bridge injected: the bridge's `addContext` is called for `testContextA` and not for the four non-object values.
- Source check (Requirement 5.9): `ClientRequest.class.js` contains neither `LoggerBridge` nor `PowertoolsInit`.

#### E. `test/powertools/unit/logger-bridge-log-level-unit-tests.jest.mjs`

Deletes `AWS_LAMBDA_LOG_LEVEL`, `POWERTOOLS_LOG_LEVEL` and `LOG_LEVEL` in `beforeEach` and restores them (Requirements 6.1 to 6.3, 6.5, 12.17 first half):

- `new LoggerBridge("example-service").instance.getLevelName()` is `"DEBUG"`.
- The same with `POWERTOOLS_LOG_LEVEL=ERROR`, and with `LOG_LEVEL=WARN`: still `"DEBUG"`.
- With `AWS_LAMBDA_LOG_LEVEL=WARN`: `"WARN"` (ALC precedence). The F8 warning goes to the Logger's own console; this test does not assert on it, pending Q1.
- `LoggerBridge.mapLevel()` returns the seven values of `LEVEL_MAP` unchanged.

#### F. `test/powertools/property/powertools-opt-in-property-tests.jest.mjs`

Property 1, Property 2 and their premise tests, as in [Correctness properties](#correctness-properties) (Requirements 12.12, 12.22 to 12.25).

#### G. `test/powertools/integration/powertools-module-load-integration-tests.jest.mjs` and fixture `test/powertools/fixtures/powertools-load-child.cjs`

The fixture is a `.cjs` file, so Jest's `testMatch` (`**/test/**/*.jest.mjs`) does not run it. It takes one argument, an action name from a fixed list, and reads nothing else from its arguments.

```javascript
"use strict";
// Records every line written to stdout and stderr while the package loads and acts, then
// prints one JSON document. Run with: node powertools-load-child.cjs <load|flush|log|context>
const path = require("node:path");
const ROOT = path.resolve(__dirname, "../../..");
const ACTIONS = new Set(["load", "flush", "log", "context"]);
// Fictitious Lambda context. No real account, function or request
const EXAMPLE_CONTEXT = {
	awsRequestId: "c0ffee00-0000-4000-8000-000000000001",
	functionName: "example-function",
	functionVersion: "$LATEST",
	invokedFunctionArn: "arn:aws:lambda:us-east-1:123456789012:function:example-function",
	memoryLimitInMB: "128"
};
const action = ACTIONS.has(process.argv[2]) ? process.argv[2] : "load";
const lines = [];
const originalStdoutWrite = process.stdout.write;
const originalStderrWrite = process.stderr.write;
function record(chunk) {
	for (const line of String(chunk).split("\n")) {
		if (line.length > 0) {
			lines.push(line);
		}
	}
	return true;
}
async function main() {
	process.stdout.write = record;
	process.stderr.write = record;
	let result = null;
	try {
		const { tools } = require(path.join(ROOT, "src/index.js"));
		const internals = require(path.join(ROOT, "src/lib/tools/PowertoolsInit.js"));
		if (action === "flush") {
			tools.flushMetrics();
		}
		if (action === "log") {
			await tools.DebugAndLog.debug("example debug line");
			await tools.DebugAndLog.diag("example diag line");
			await tools.DebugAndLog.info("example info line");
		}
		if (action === "context") {
			tools.DebugAndLog.addLambdaContext(EXAMPLE_CONTEXT);
			await tools.DebugAndLog.info("example context line");
		}
		const marker = path.sep + "@aws-lambda-powertools" + path.sep;
		result = {
			state: tools.PowertoolsInit.getState(),
			provider: internals.getActiveTracingProvider()?.name ?? null,
			hasLoggerBridge: internals.getLoggerBridge() !== null,
			hasMetricsHelper: internals.getMetricsHelper() !== null,
			powertoolsModulesLoaded: Object.keys(require.cache).some((key) => key.includes(marker))
		};
	} finally {
		process.stdout.write = originalStdoutWrite;
		process.stderr.write = originalStderrWrite;
	}
	process.stdout.write(JSON.stringify({ result, lines }) + "\n");
}
main();
```

The test builds each child environment from `process.env`, deletes the four Powertools flags, `CacheData_AWSXRayOn`, `CACHE_DATA_AWS_X_RAY_ON`, `POWERTOOLS_SERVICE_NAME`, `POWERTOOLS_METRICS_NAMESPACE`, `POWERTOOLS_LOG_LEVEL`, `LOG_LEVEL`, `AWS_LAMBDA_LOG_LEVEL`, `CACHE_DATA_ENV` and `CACHE_DATA_LOG_LEVEL`, then sets the case's variables. The parsed `lines` array is the recorded output.

| Case | Environment | Action | Assertions |
|------|-------------|--------|------------|
| Not opted in | none | `load` | state all `false`; provider `null`; no bridge or helper; `powertoolsModulesLoaded` `false`; no line starting `[PowertoolsInit]` or `[WARN] PowertoolsInit`; no line that parses as JSON with a `level` or `_aws` key (Requirement 12.9) |
| Master truthy | `CACHE_DATA_POWERTOOLS=true` | `load` | state all `true`; provider `powertools-tracer`; `powertoolsModulesLoaded` `true` (shows the probe is not vacuous); exactly one line matching `^\[PowertoolsInit\] tracer=\S+ logger=(on\|off) metrics=(on\|off)$`, equal to `[PowertoolsInit] tracer=powertools-tracer logger=on metrics=on`; no per-capability line (Requirements 12.10, 12.20) |
| One capability | `CACHE_DATA_POWERTOOLS_LOGGER=true` | `load` | state `{ false, true, false }`; provider `none`; Summary `tracer=none logger=on metrics=off` |
| One capability, X-Ray on | `CACHE_DATA_POWERTOOLS_METRICS=true`, `CacheData_AWSXRayOn=true` | `load` | state `{ false, false, true }`; provider `raw-xray`; Summary `tracer=raw-xray logger=off metrics=on` |
| Master false | `CACHE_DATA_POWERTOOLS=false`, `CACHE_DATA_POWERTOOLS_TRACER=true` | `load` | same assertions as Not opted in (Requirement 3.4) |
| Empty flush | `CACHE_DATA_POWERTOOLS_METRICS=true` | `flush` | no line contains `No application metrics to publish` (Requirement 7.3) |
| DEV level | `CACHE_DATA_POWERTOOLS_LOGGER=true`, `CACHE_DATA_ENV=DEV`, `CACHE_DATA_LOG_LEVEL=5` | `log` | a JSON line with `"level":"DEBUG"` and `"message":"example debug line"`, and one for the diag line (Requirement 12.17) |
| PROD cap | `CACHE_DATA_POWERTOOLS_LOGGER=true`, `CACHE_DATA_ENV=PROD`, `CACHE_DATA_LOG_LEVEL=5` | `log` | no JSON line with message `example debug line` or `example diag line`; a JSON line with `example info line` (Requirement 12.18) |
| Lambda context | `CACHE_DATA_POWERTOOLS_LOGGER=true` | `context` | the JSON line with message `example context line` has `function_request_id` `c0ffee00-0000-4000-8000-000000000001` and `function_name` `example-function` (Requirement 5.2) |
| Context, not opted in | none | `context` | no JSON line; one plain `[INFO] example context line` line, as in the Baseline (Requirement 5.10) |

The cases cover Requirement 12.7 (Not opted in, Master truthy, one Capability flag, Master `false` with a Capability flag truthy). Each child is one `execFileSync` with a 15,000 ms timeout.

### Type tests

`test/types/consumer-tools.ts` gains, inside a new `testPowertools()` function (Requirement 12.21):

```typescript
function testPowertools(): void {
	const state: { tracer: boolean; logger: boolean; metrics: boolean } = tools.PowertoolsInit.getState();
	const flushed: void = tools.flushMetrics();
	const added: void = tools.DebugAndLog.addLambdaContext({ awsRequestId: "c0ffee00-0000-4000-8000-000000000001" });
	tools.DebugAndLog.addLambdaContext(null);
	// @ts-expect-error initPowertools is private and not declared
	tools.PowertoolsInit.initPowertools();
	void state; void flushed; void added;
}
```

`npm run test:types` runs `tsc --noEmit -p test/types/tsconfig.json`, which compiles `test/types/*.ts` against `types/**/*.d.ts`.

### Requirement 12 coverage

| Criterion | Where |
|-----------|-------|
| 12.1 | `powertools-init-tests.jest.mjs` |
| 12.2 | `capability-enablement-property-tests.jest.mjs` |
| 12.3 | the updated files in [Existing tests to update](#existing-tests-to-update) |
| 12.4, 12.5 | kept unchanged, run in the full suite |
| 12.6 | the three export-list tests and the snapshot |
| 12.7 to 12.10 | file G |
| 12.11 | file A |
| 12.12, 12.22 to 12.25 | file F |
| 12.13 | file B |
| 12.14, 12.15 | file C |
| 12.16 | file D |
| 12.17 | files E and G |
| 12.18 | file G |
| 12.19 | `metrics-helper-tests.jest.mjs` |
| 12.20 | files A and G |
| 12.21 | `test/types/consumer-tools.ts` |
| 12.26, 12.27 | every new and changed file |

## Documentation plan

### `docs/features/tools/powertools-integration.md` (rewritten, Requirement 10.1 to 10.16, 10.23)

The page is drafted during implementation and finalized only after the user records R1, R2 and R3 in the Test-stage verification checklist of `tasks.md` (Requirements 10.16 and 13). Until then, the tracer-precedence result, the parallel-read note and the cost observations stay out of the page; no placeholder text is committed. The note at the top of the page is removed (Requirement 10.1). Outline:

1. **Overview.** The integration starts only when the function opts in with an environment variable. Installing the packages or adding the layer alone changes nothing (Requirement 10.2).
2. **Installation.** The three options of today (layer, all packages, a subset), each followed by "then turn it on" with the opt-in variable (Requirement 10.3).
3. **What you get.** The capability table, headed "when opted in". The Lambda context row points to the Lambda context section.
4. **Quick start.** Install, set `CACHE_DATA_POWERTOOLS: "true"` in YAML, keep the code unchanged, then check with `tools.PowertoolsInit.getState()` or the Summary line.
5. **Configuration.** The variable table states the Enablement rule: unset means off, a truthy master or capability flag turns on, `false` disables and the master `false` disables everything, values are compared without trimming (F18), and the flags are read once when the package loads (F3). Examples: everything on, logger only, everything except metrics, everything off. `POWERTOOLS_SERVICE_NAME` and `POWERTOOLS_METRICS_NAMESPACE` rows stay (Requirement 10.4).
6. **Structured logging.** Before and after samples in ` ```json ` fences (F17). **Log level** subsection: the mapping table with the `LOG` row mapped to `info`; `DebugAndLog`'s level is the only filter; `AWS_LAMBDA_LOG_LEVEL` (ALC) still applies; `POWERTOOLS_LOG_LEVEL` and `LOG_LEVEL` do not filter the package's Logger instance; and, depending on Q1, the one warning line per cold start when ALC is less verbose than DEBUG (Requirement 10.5).
7. **Lambda context.** `new ClientRequest(event, context)` adds it on every request. Handlers that do not use `ClientRequest` call `tools.DebugAndLog.addLambdaContext(context)` at the start of each invocation, because Powertools keeps the last context and would log the previous invocation's request ID. One call per invocation keeps `cold_start` correct (F14). Fields added: function name, ARN (which holds the account ID), memory size, version, request ID, cold start (Requirement 10.8).
8. **Enhanced tracing.** The three subsegments. **Tracer precedence** table, for opted-in functions only: Powertools Tracer enabled gives `powertools-tracer`; tracer not enabled and X-Ray env on gives `raw-xray`, which adds the `cache-read`, `cache-write` and `endpoint-request` subsegments for users without a Powertools Tracer; otherwise `none`. Not opted in: no provider, and `CacheData_AWSXRayOn` keeps its behavior from v1.4.1 and earlier. The R1 result replaces "No double-instrumentation occurs", which is kept only if R1 confirms it (Requirements 10.6 and 10.7). If R1 shows duplicate HTTP subsegments, the page advises one setting or the other (Requirement 13.6). If R2 shows mis-nesting, a known-limitation note links [#281](https://github.com/63Klabs/cache-data/issues/281) (Requirement 13.7). **Trace data** note: the X-Ray SDK keeps host and path of captured URLs and strips the query string, so IDs in paths reach X-Ray (Requirement 10.9).
9. **CloudWatch metrics.** The 7 metric names (`CacheHit`, `CacheMiss`, `ReadLatency`, `WriteLatency`, `EndpointLatency`, `EndpointError`, `ColdStart`), the `service` and `operation` dimensions, one EMF log line per cache read, cache write and endpoint call, the custom-metric billing note without prices, and `CACHE_DATA_POWERTOOLS_METRICS=false` to keep the rest on (Requirement 10.10). **Automatic flush** keeps the `flushMetrics()` example and says an empty flush writes nothing.
10. **Functions that already use Powertools.** Opting in adds a second `Logger` and `Tracer`; set `POWERTOOLS_SERVICE_NAME` so both write the same service (Requirement 10.11).
11. **Stages and rollback.** The same flag settings in every stage; rollback is removing the variable or setting `CACHE_DATA_POWERTOOLS=false` (Requirement 10.12).
12. **Programmatic access.** `tools.PowertoolsInit.getState()` with sample output, and the Summary line format (Requirement 10.14).
13. **CloudFormation example.** Adds `CACHE_DATA_POWERTOOLS: "true"` to the `Environment` block.
14. **Backwards compatibility.** While the function is Not opted in, the Powertools integration stays off, as in v1.4.1 and earlier. No "behaves identically to v1.3.14" claim (Requirement 10.13).
15. **Troubleshooting.** "Integration did not start": check the Summary line and `tools.PowertoolsInit.getState()`, check the flag is in the function configuration and not set in code after `require`. "Disable temporarily". "Metrics not appearing". `getState()` appears here too (Requirement 10.14).
16. **Related documentation.**

The page does not mention `TestHarness` or `initPowertools()` (Requirement 10.15). Every ` ```javascript ` block uses only `tools.PowertoolsInit.getState()`, `tools.flushMetrics()`, `tools.DebugAndLog.*`, `tools.ClientRequest`, `cache` and `endpoint` APIs that exist in v1.4.2, and must parse (Requirement 10.23, F17).

### `docs/features/tools/README.md` (Requirement 10.17)

- In the "DebugAndLog Class" section (`:520`), the sentence at `:524` "When the Powertools Logger integration is active, ..." becomes "When the Powertools Logger integration is active, which happens only when the function opts in (see [AWS Lambda Powertools Integration](./powertools-integration.md)), ...".
- A short subsection at the end of that section, before "Timer Class" (`:605`): `DebugAndLog.addLambdaContext(context)` adds the Lambda context to the Powertools Logger, does nothing unless the integration is active, never throws, is called by `ClientRequest`, and should be called at the start of each invocation by handlers that do not use `ClientRequest`. One short `javascript` example.

### JSDoc (Requirements 10.18 to 10.22, 5.11)

| File | Item | Change |
|------|------|--------|
| `src/lib/tools/PowertoolsInit.js` | module header, `initPowertools()` | module-load call, opt-in condition, Early return (Requirement 10.18) |
| `src/lib/tools/PowertoolsInit.js` | `isCapabilityEnabled()` | Enablement rule and examples (Requirement 10.19) |
| `src/lib/tools/PowertoolsInit.js` | `isOptedIn()`, `writeSummaryLine()`, `initTracer()`, `TestHarness.getInternals()` | new or updated, `@private` |
| `src/lib/utils/LoggerBridge.js` | header | `DebugAndLog.addLambdaContext()` and `logLevel: "DEBUG"` (Requirement 10.20) |
| `src/lib/tools/ClientRequest.class.js` | constructor `@param context` | passed to `DebugAndLog.addLambdaContext()` (Requirement 10.21) |
| `src/lib/utils/MetricsHelper.js` | `flush()` | publishes only when metrics are stored (Requirement 10.22) |
| `src/lib/tools/DebugAndLog.class.js` | `addLambdaContext()` | full JSDoc as shown above (Requirement 5.11) |

## CHANGELOG plan

The Final Task repeats the version lookup and stops in the cases of Requirements 11.1 and 11.2. Entries go under the existing `## v1.4.2 (unreleased)` heading, into its existing **Fixed**, **Added** and **Changed** lists (Requirement 11.3). No dated section changes, including v1.3.15 and v1.4.1, no intro text changes, and no other v1.4.2 entry changes except the #275 sentence below (Requirement 11.11). Categories in convention order, none empty (Requirement 11.8):

- **Fixed**
  - **Powertools documentation and the v1.3.15 entry corrected** - States as a correction that the integration did not start on its own and that `tools.PowertoolsInit.getState()` did not exist in v1.3.15 through v1.4.1, and names the rewritten `docs/features/tools/powertools-integration.md` (Requirement 11.5).
  - **DEBUG and DIAG lines reach the Powertools Logger**, **no warning on an empty metrics flush** and **`flushMetrics()` type declaration** - Either three entries or one merged entry. Each says who was affected: the first two only applications that started the integration themselves in v1.3.15 through v1.4.1, the third every TypeScript user of v1.3.15 through v1.4.1 (Requirement 11.6).
- **Added**
  - **Powertools integration starts when the function opts in** - `CACHE_DATA_POWERTOOLS` or a capability flag set to a truthy value, the Summary line, and that nothing changes without it (Requirement 11.4).
  - **`tools.PowertoolsInit.getState()`** (Requirement 11.4).
  - **`DebugAndLog.addLambdaContext()`, and Lambda context from `ClientRequest`** (Requirement 11.4).
- **Changed**
  - **An unset `CACHE_DATA_POWERTOOLS*` variable means off** - The docs described unset as auto-detect, which never took effect. Applications that deep-required `PowertoolsInit` and called `initPowertools()` must now set a flag (Requirement 11.7).

Every entry ends with `[Spec: 1-4-2-powertools-integration-never-starts-the-package](.kiro/specs/1-4-2-powertools-integration-never-starts-the-package/) addresses [#278](https://github.com/63klabs/cache-data/issues/278)`. The issues URL is `bugs.url` in `package.json` (`https://github.com/63klabs/cache-data/issues`). The spec directory exists, so the link resolves (Requirements 11.9 and 11.10).

Every entry carries the sub-bullet `  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.`, worded exactly as the release's other entries carry it (Requirement 11.12).

**The #275 sentence (Requirement 11.13).** The Security entry "**`DebugAndLog` sanitizes objects sent to the Powertools Logger**" (`CHANGELOG.md:25`) ends with: "`docs/features/tools/powertools-integration.md` now has a note saying so, since the page described the integration as starting automatically." The page rewrite removes that note, so this sentence is replaced with one that does not mention a note, for example "From this release, the integration starts only when the function opts in; see `docs/features/tools/powertools-integration.md`." The rest of the entry stays: "Affects v1.3.15 through v1.4.1, only for applications that start the Powertools integration themselves, because the package does not start it on its own" is still true for those versions, and the spec link, issue reference and PATCH sub-bullet are kept.

## Backwards compatibility

**While Not opted in (Requirement 9.1, 9.2).** A probe on the current tree loaded `src/index.js` with no Powertools flag set and found no `@aws-lambda-powertools` and no `aws-xray-sdk-core` module in `require.cache`. After this change the module-load call takes the Early return before any `require()`, so the loaded modules are the same, `getActiveTracingProvider()`, `getLoggerBridge()` and `getMetricsHelper()` return `null` as they do in the Baseline, and no line is written. `DebugAndLog.writeLog()` takes its console path because the bridge is `null`. `flushMetrics()` finds no helper and does nothing. `ClientRequest` calls `addLambdaContext()`, which finds no bridge and returns. `CACHE_DATA_POWERTOOLS=false` disables everything, and removing the opt-in variable rolls back (Requirement 9.6).

**Public surface (Requirements 9.3, 9.4).** Added: `tools.PowertoolsInit` and `DebugAndLog.addLambdaContext()`. No export is removed or renamed. No public signature, default or return value changes. `isCapabilityEnabled()` changes behavior but is `@private` and reachable only through `TestHarness`; `grep` finds no other caller in `src/`.

**Private-module users.** An application that deep-required `src/lib/tools/PowertoolsInit.js` and called `initPowertools()` with no flag set got every importable capability in v1.3.15 through v1.4.1. It now gets nothing, for two reasons: unset no longer enables, and the module-load call has already set the Run-once guard. Such an application sets `CACHE_DATA_POWERTOOLS=true`. The Changed entry of the CHANGELOG says this.

**Files that must not change (Requirement 9.5).** `src/lib/tools/AWS.classes.js`, `src/lib/tools/ApiRequest.class.js`, `src/lib/tools/Response.class.js`, `src/lib/dao-cache.js`, `src/lib/dao-endpoint.js` and `src/lib/utils/TracingProvider.js`. Also unchanged: `src/index.js`, `parseEnvFlag()`, `LEVEL_MAP`, `MetricsHelper._emit()` and `test/powertools/helpers/env-helper.mjs`.

## Files changed

| Path | Change |
|------|--------|
| `src/lib/tools/PowertoolsInit.js` | opt-in check, Enablement rule, `isOptedIn()`, `writeSummaryLine()`, removed lines, JSDoc |
| `src/lib/tools/index.js` | import, `PowertoolsInit` export, module-load call |
| `src/lib/tools/DebugAndLog.class.js` | `addLambdaContext()` |
| `src/lib/tools/ClientRequest.class.js` | one call, constructor JSDoc |
| `src/lib/utils/LoggerBridge.js` | `logLevel: "DEBUG"`, header |
| `src/lib/utils/MetricsHelper.js` | `flush()` guard and JSDoc |
| `types/lib/tools/index.d.ts` | three declarations |
| `docs/features/tools/powertools-integration.md` | rewrite |
| `docs/features/tools/README.md` | one sentence, one subsection |
| `test/...` | the files in [Testing strategy](#testing-strategy) |
| `CHANGELOG.md` | entries added under `## v1.4.2 (unreleased)`, and the last sentence of the #275 entry edited; no other section changed |
| `.kiro/specs/1-4-2-powertools-integration-never-starts-the-package/` | `tasks.md`; the directory is not renamed |

This matches the paths allowed by Requirement 14.7.

## Validation plan

Before each run, check that no Jest process is running (`ps aux | grep -E "jest" | grep -v grep`), and after each run, check again (Requirement 14.6).

1. Each new or changed test file alone: `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>` (Requirement 14.4).
2. The property files of this feature under three values, for example `FC_SEED=101`, `FC_SEED=202` and `FC_SEED=303`, run on the Jest binary directly (Requirement 14.5).
3. `npm run test:types` (Requirement 14.2).
4. `npm test -- test/documentation/` (Requirement 14.3).
5. `npm test`, exit code 0 (Requirement 14.1).
6. `git status` shows changes only under the paths of Requirement 14.7.

The Test-stage verification of Requirement 13 is a user checklist in `tasks.md`. The agent writes the checklist (Active tracing, the layer or packages, `CacheData_AWSXRayOn=true` and the Powertools Tracer, two parallel `CacheableDataAccess.getData()` calls and one endpoint call in one invocation; record R1, R2 and R3) and does not mark it complete (Requirement 13.9). The user runs it before v1.4.2 is released. A finding that affects a function that is Not opted in blocks the v1.4.2 release and reopens PLAN.md (Requirement 13.8).

## Traceability

| Requirement | Design sections |
|-------------|-----------------|
| 1 Version check | [Version check](#version-check) |
| 2 Opt-in start-up at module load | [Architecture](#architecture); `initPowertools()`, `isOptedIn()` and `src/lib/tools/index.js` in [Components and interfaces](#components-and-interfaces); F1, F3; Property 2; files A, G |
| 3 Enablement rule and tracer selection | `isCapabilityEnabled()`, `initPowertools()`, `initTracer()`; [Enablement table](#enablement-table); Property 1; files A, G |
| 4 State API | `src/lib/tools/index.js`, `types/lib/tools/index.d.ts`; file B; [Type tests](#type-tests) |
| 5 Lambda context | `DebugAndLog.class.js`, `ClientRequest.class.js`; F2, F14, F15; files C, D |
| 6 Logger level | `LoggerBridge.js`; F8; files E, G; Q1 |
| 7 Empty metrics flush | `MetricsHelper.js`; F7; `metrics-helper-tests.jest.mjs`; file G |
| 8 Start-up output | `writeSummaryLine()`, `initTracer()` table; F6, F10; files A, G |
| 9 Backwards compatibility | [Backwards compatibility](#backwards-compatibility); Property 2; file G |
| 10 Documentation and JSDoc | [Documentation plan](#documentation-plan) |
| 11 CHANGELOG | [CHANGELOG plan](#changelog-plan) |
| 12 Tests | [Testing strategy](#testing-strategy), [Requirement 12 coverage](#requirement-12-coverage) |
| 13 Test-stage verification | [Validation plan](#validation-plan); [Documentation plan](#documentation-plan) items 8 and 9 |
| 14 Validation | [Validation plan](#validation-plan); [Files changed](#files-changed) |
| Property 1 | [Property 1: Enablement truth table](#property-1-enablement-truth-table) |
| Property 2 | [Property 2: Not opted in is a no-op](#property-2-not-opted-in-is-a-no-op) |

## Open questions

### Q1. ALC warning from `logLevel: "DEBUG"` (Requirement 6.1, F8)

With `AWS_LAMBDA_LOG_LEVEL` set to `INFO`, `WARN`, `ERROR` or `FATAL`, constructing the Logger with `logLevel: "DEBUG"` makes Powertools write one WARN line, `Current log level (DEBUG) does not match AWS Lambda Advanced Logging Controls minimum log level (INFO). ...`, at every cold start of an opted-in function with the logger on. The effective level is the ALC level either way: the probe returned `INFO` from `getLevelName()` with and without the option.

- **A. Keep Requirement 6.1 as written.** Always pass `logLevel: "DEBUG"`. Document the line in the log-level section. Simplest code; one extra line per cold start for ALC users.
- **B. Pass `logLevel: "DEBUG"` only when ALC is not in effect.** When `AWS_LAMBDA_LOG_LEVEL` holds a level the Logger accepts, construct with `{ serviceName }` only. Filtering is identical in every case, and no warning is written. Needs Requirement 6.1 reworded to "when `AWS_LAMBDA_LOG_LEVEL` is unset or not a valid level", and one more test row in file E.
- **C. Pass `logLevel: "DEBUG"` and silence the warning.** Not possible through a public Logger option in 2.36.0.

**Recommendation: B.** It meets the goal of D5 with no new output, and ALC already makes `DebugAndLog` and Lambda filter at the same level. Until the user answers, the tasks follow Requirement 6.1 as written (A), and only the one constructor line and one test row change if B is chosen.

### Q2. A Powertools flag in the shell that runs Jest (F5)

If a developer exports `CACHE_DATA_POWERTOOLS=true` and runs `npm test`, every suite that imports the Tools index starts the integration at load, and unrelated console assertions may fail.

- **A. Accept and document.** State in the header of file G and in the Validation plan that the Powertools flags must be unset when running the suite. No workflow sets them.
- **B. Clear the four flags in a Jest setup file.** `test/setup/fast-check-seed.mjs` is the only registered setup file, and adding a second one changes `jest.config.mjs`, which is outside the paths of Requirement 14.7. Putting it in the seed hook mixes two concerns.
- **C. Clear them at the top of each affected test file.** Many files, and it misses new ones.

**Recommendation: A.** The risk is local to a developer shell, the failure is visible, and B needs a path that Requirement 14.7 does not allow.
