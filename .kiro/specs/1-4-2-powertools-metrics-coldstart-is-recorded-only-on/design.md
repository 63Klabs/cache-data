# Design Document

## Overview

This design covers the requirements in [requirements.md](requirements.md). Decisions D1 to D5, check V1 and steps 1 to 9 are in [PLAN.md](PLAN.md), which is locked. The issue is [ISSUE.md](ISSUE.md) ([#283](https://github.com/63klabs/cache-data/issues/283)). The live-function checks are in [VERIFICATION.md](VERIFICATION.md).

The change moves the one `ColdStart` record from the Endpoint path to start-up:

- `initPowertools()` gains one call, after `writeSummaryLine()` and inside its `try`, to a new private function `recordColdStartAtInit()`. That function returns unless Metrics is on, then reads `AWS_LAMBDA_INITIALIZATION_TYPE` once through a new private function `isOnDemandInitialization()`, and calls `recordColdStart()` on the Metrics helper only when the trimmed value is exactly `on-demand`.
- `MetricsHelper.recordColdStart()` emits with `operation` `lambda-init`. `markWarm()` and `#coldStart` are removed. The `#coldStartRecorded` guard stays.
- `Endpoint.send()` loses the module flag `_coldStartRecorded` and its recording block. Its tracing and latency code is unchanged.
- The docs page, the JSDoc and `CHANGELOG.md` describe the new behavior. A Tester runs [VERIFICATION.md](VERIFICATION.md) on a test-stage function before the Final Task.

No export, declaration, dependency or Summary line changes.

## Design goals

1. Every on-demand execution environment with Metrics on writes exactly one `ColdStart` EMF line during Init, whatever the handler does (Requirement 2).
2. Nothing else writes `ColdStart`: not the Endpoint path, not a later `initPowertools()` call, not a non-on-demand environment and not a test run (Requirements 3, 5 and 7.6).
3. A function that is Not opted in, or has metrics off, reads no new variable and writes nothing new (Requirement 7).
4. A failure while recording warns through an existing handler and never stops the package from loading (Requirement 8).
5. Every behavior change has a test that fails on the Baseline, and every property test follows `.kiro/steering/test-execution-monitoring.md` (Requirement 11).

## Version check

Requirement 1 is a procedure. The first task of `tasks.md` runs it and stops on any failure.

1. Read `version` from `package.json`. Continue only if it is `1.4.2`.
2. Run the lookup of `.kiro/steering/changelog-convention-package.md` on `CHANGELOG.md`, read-only. Stop and ask the user if `## v1.4.2` has a date, if there is more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`. On 2026-12-18 the only open heading is `## v1.4.2 (unreleased)`, so the check passes today.
3. The spec directory stays `1-4-2-powertools-metrics-coldstart-is-recorded-only-on` (Requirement 1.2).

The change is PATCH-class under AGENTS.md 2.2. `MetricsHelper` is internal (`src/lib/utils/`, `@private`, not exported), so removing `markWarm()` is not an API change. The metric's dimension is observable output, which the CHANGELOG entry names (Requirements 1.3 to 1.5, [Backwards compatibility](#backwards-compatibility)).

## Findings

These came from reading the code and the installed packages (`@aws-lambda-powertools/metrics` 2.36.0, `fast-check` 4.10.2, Node 24 locally) and from short probes. Each one names how the design handles it.

- **F1. Two guards make the record at most once per process.** The Run-once guard of `initPowertools()` (`PowertoolsInit.js:441-447`) means `recordColdStartAtInit()` runs at most once per process, and only one Metrics helper is ever created in production. `#coldStartRecorded` on the helper makes a second `recordColdStart()` call a no-op. `resetForTesting()` clears the helper, so the next `initPowertools()` creates a fresh helper with a fresh guard. That is how tests get a new record per case.
- **F2. `_emit()` publishes at once.** `_emit()` adds the `operation` dimension, adds the metrics and calls `publishStoredMetrics()` (`MetricsHelper.js:349-360`), which writes one EMF line and clears the metrics and dimensions. So the record is its own line with no `flushMetrics()` call (Requirement 2.6). A probe that captured `serializeMetrics()` from a helper with namespace `ex-ns` and service `example-service` produced `{"_aws":{"CloudWatchMetrics":[{"Namespace":"ex-ns","Dimensions":[["service","operation"]],"Metrics":[{"Name":"ColdStart","Unit":"Count"}]}]},"service":"example-service","operation":"endpoint-request","ColdStart":1}`, with only `service` and `operation` as dimensions. After this change the value is `lambda-init`.
- **F3. Metrics writes through its own `Console`.** The Powertools `Metrics` instance binds a `Console` to `process.stdout` (finding F11 of the #278 design), so `jest.spyOn(console, ...)` does not see EMF lines. In-process tests stub `MetricsHelper.prototype._emit` with a recorder (see [Test helper](#test-helper-testpowertoolshelpersemit-recordermjs)), and the child-process test reads the real line from the recorded stdout.
- **F4. Jest gives a test file one module registry.** `await import()` of `src/lib/utils/MetricsHelper.js`, `src/lib/tools/PowertoolsInit.js` and `src/lib/dao-endpoint.js` in one test file share the module instances that `require()` inside them uses (finding F4 of the #278 design). A stub on `MetricsHelper.prototype` therefore reaches the helper that `initMetrics()` creates. A premise test asserts `getMetricsHelper() instanceof MetricsHelper` so the tests cannot pass vacuously if this changes.
- **F5. Nothing in the test setup sets `AWS_LAMBDA_INITIALIZATION_TYPE`.** Jest, `package.json` scripts and `.github/` workflows do not set it, so existing opted-in tests make no record and see no new EMF line (Requirement 7.6). A developer shell could set it. The design adds it to `POWERTOOLS_ENV_VARS` (`test/powertools/helpers/env-helper.mjs`) and to `CLEARED_VARIABLES` of the module-load test, so the Powertools tests save, clear and restore it.
- **F6. Node rejects accessors on `process.env`.** `Object.defineProperty(process.env, name, { get })` throws `ERR_INVALID_OBJECT_DEFINE_PROPERTY`. The read-count test for Requirement 3.4 replaces `process.env` with a `Proxy` over a copy and restores the original object in `afterEach`.
- **F7. `process.env` truncates at a NUL character.** Assigning `"a\u0000b"` reads back as `"a"`. `fc.string()` in fast-check 4.10.2 draws only code points 0x20 to 0x7E (checked over 20,000 samples), and the whitespace pads come from a fixed list, so no draw contains NUL. Each Property 1 run also asserts that the value reads back unchanged, which guards that premise. Probes confirmed `" on-demand\t"`, `"\u00a0on-demand\ufeff"` and `"\u2028on-demand\r\n"` round-trip and trim to `on-demand`.
- **F8. VERIFICATION.md checks the built source text.** Setup step 2 expects `grep -c "markWarm"` on `MetricsHelper.js` to print `0` and `grep -c "lambda-init"` to print 1 or more. So `MetricsHelper.js` must not mention `markWarm` anywhere, including comments and JSDoc, and the literal `"lambda-init"` lives in `recordColdStart()`. A source test checks both.
- **F9. `POWERTOOLS_DEV` and `POWERTOOLS_METRICS_DISABLED` silence Metrics.** `Metrics.setDisabled()` (`metrics/lib/cjs/Metrics.js:932-939`) turns publishing off when either is truthy. The record is still made, but no line is written. This is existing Powertools behavior for every package metric and is not documented as new. The module-load test clears both variables so its EMF assertions are stable.
- **F10. The `Endpoint` class is not exported.** `dao-endpoint.js` exports `send`, `get` and `getDataDirectFromURI`, which all call `new Endpoint(...).send()`. Tests reach `Endpoint.send()` through them and mock the transport at `ApiRequest.prototype.send`. `_call()` catches a transport throw and returns a 500 response (`dao-endpoint.js:410-419`), so a thrown transport error records `EndpointLatency` and `EndpointError` through the `finally` block, as in the Baseline.
- **F11. `_getPowertoolsInit()` stays.** The lazy getter in `dao-endpoint.js:59-71` is still used by the tracing subsegment and the latency metrics. Only lines `:72-73` and `:303-315` are removed.
- **F12. The existing cold-start tests call `recordColdStart()` directly.** `metrics-helper-tests.jest.mjs:224-272`, `full-powertools-integration-tests.jest.mjs:414-470` and `operation-dimension-property-tests.jest.mjs:152-176` assert `endpoint-request` or call `markWarm()`. They are listed in [Existing tests to update](#existing-tests-to-update). No endpoint test asserts `ColdStart`.

## Architecture

```mermaid
flowchart TD
	A["require('@63klabs/cache-data') at module scope<br/>(Lambda Init phase)"] --> B["tools/index.js: initPowertools()"]
	B --> C{"Run-once guard set?"}
	C -- yes --> R["return getState()"]
	C -- no --> D{"Opted in?"}
	D -- no --> E["Early return: no require(),<br/>no read of AWS_LAMBDA_INITIALIZATION_TYPE"]
	E --> R
	D -- yes --> F["tryImport, enablement, initTracer,<br/>initLogger, initMetrics (unchanged)"]
	F --> G["writeSummaryLine() (unchanged)"]
	G --> H["recordColdStartAtInit()"]
	H --> I{"metrics.enabled AND<br/>helper active?"}
	I -- no --> R
	I -- yes --> J{"isOnDemandInitialization()<br/>trim() === 'on-demand'"}
	J -- no --> R
	J -- yes --> K["helper.recordColdStart()<br/>_emit('lambda-init'): one EMF line"]
	K --> R
	F -. "any throw" .-> W["console.warn '[WARN] PowertoolsInit.initPowertools failed: ...'"]
	H -. "any throw" .-> W
	W --> R
```

**Request time.** `Endpoint.send()` opens the `endpoint-request` subsegment, calls `_call()`, records `EndpointLatency` and, for a status of 400 or more, `EndpointError`, then closes the subsegment. It no longer touches `ColdStart`. No other request-time path changes.

## Components and interfaces

Code sketches follow the repository style: tabs, double quotes and semicolons. Line numbers refer to `dev` at `a63cee3`.

### `src/lib/tools/PowertoolsInit.js` (changed, internal)

#### New constant and private function `isOnDemandInitialization()`

Placed in the "Capability Initialization" section, after `writeSummaryLine()`.

```javascript
/**
 * The one AWS_LAMBDA_INITIALIZATION_TYPE value that records the ColdStart metric.
 * @type {string}
 * @private
 */
const ON_DEMAND_INITIALIZATION_TYPE = "on-demand";

/**
 * Whether Lambda initialized this execution environment on demand.
 * 
 * Reads AWS_LAMBDA_INITIALIZATION_TYPE once. Returns true only when the value, with
 * surrounding whitespace removed, is exactly "on-demand" in the same case. Every other
 * value, including an absent or empty variable, "provisioned-concurrency", "snap-start"
 * and values Lambda may add later, returns false.
 * 
 * The value is compared with a fixed string and is never logged.
 * 
 * @returns {boolean} True for an on-demand execution environment
 * @private
 * @example
 * // AWS_LAMBDA_INITIALIZATION_TYPE=on-demand
 * isOnDemandInitialization(); // true
 * 
 * // AWS_LAMBDA_INITIALIZATION_TYPE=provisioned-concurrency, or unset outside Lambda
 * isOnDemandInitialization(); // false
 */
function isOnDemandInitialization() {
	// >! Reserved variable set by Lambda. Compared with a fixed string, never logged
	const value = process.env.AWS_LAMBDA_INITIALIZATION_TYPE;
	return typeof value === "string" && value.trim() === ON_DEMAND_INITIALIZATION_TYPE;
}
```

The gate is the package's own code and does not call `Utility.getColdStart()` or any Powertools cold-start logic, because the peer floor 2.0.0 lacks the initialization-type check (Requirement 3.3, PLAN.md Section 3).

#### New private function `recordColdStartAtInit()`

```javascript
/**
 * Record the ColdStart metric once, while the package loads in the Lambda Init phase.
 * 
 * Does nothing unless Metrics is on: the metrics capability is enabled and the Metrics
 * helper exists and is active. Only then reads AWS_LAMBDA_INITIALIZATION_TYPE, and records
 * ColdStart (operation "lambda-init") only for an on-demand execution environment.
 * 
 * Called once, from initPowertools(), after the Summary line. Has no try/catch of its own:
 * an error goes to the handler of initPowertools(), and an emission error to the handler
 * of MetricsHelper._emit().
 * 
 * @returns {void}
 * @private
 * @example
 * // CACHE_DATA_POWERTOOLS_METRICS=true and AWS_LAMBDA_INITIALIZATION_TYPE=on-demand
 * recordColdStartAtInit();
 * // stdout: {"_aws":{...},"service":"my-service","operation":"lambda-init","ColdStart":1}
 */
function recordColdStartAtInit() {
	const helper = powertoolsState.metrics.instance;
	if (!powertoolsState.metrics.enabled || helper === null || !helper.isActive) {
		return;
	}
	if (!isOnDemandInitialization()) {
		return;
	}
	helper.recordColdStart();
}
```

The order of the two checks is deliberate: the variable is read only after Metrics is known to be on (Requirement 3.4). `metrics.enabled` is checked as well as the helper, because `initMetrics()` clears `enabled` on an invalid namespace without creating a helper, and a helper whose constructor failed stays inactive while `enabled` stays `true` (Requirements 7.2 and 7.3).

#### `initPowertools()`

One line is added after `writeSummaryLine()` (`:487`), inside the `try`:

```javascript
		writeSummaryLine();

		// ColdStart once per on-demand execution environment, after the Summary line
		recordColdStartAtInit();
	} catch (error) {
		// Never throw from initialization - log warning and continue
		console.warn(`[WARN] PowertoolsInit.initPowertools failed: ${error?.message || "Unknown error"}`);
	}

	return getState();
```

The Early return, the Run-once guard, the Summary line and the returned state do not change (Requirements 2.3, 7.1, 7.4 and 7.5). A throw from `recordColdStartAtInit()` cannot change `powertoolsState`, so the returned state equals the state without the error (Requirement 8.2). The existing warning text holds only the error message (Requirement 8.3).

#### `TestHarness.getInternals()`

Adds `isOnDemandInitialization` to the returned object and to the `@returns` type, so a unit test can check the gate with a literal table. `resetForTesting()` does not change: clearing `metrics.instance` already discards the helper and its guard (F1).

#### JSDoc (Requirement 9.8)

- **Module header.** Adds a paragraph: "When metrics are on, `initPowertools()` records the `ColdStart` metric once, after the start-up line, with the `operation` dimension `lambda-init`, and only when `AWS_LAMBDA_INITIALIZATION_TYPE` is `on-demand`. The package loads in the Lambda Init phase when it is required at module scope, so the record is written during Init."
- **`initPowertools()`.** The Opted-in path list gains step 6: "6. When metrics are on and `AWS_LAMBDA_INITIALIZATION_TYPE`, trimmed, is exactly `on-demand`, records `ColdStart` once with `operation` `lambda-init`. Other values, and an unset variable, record nothing." A new `@example`:

```javascript
 * @example
 * // CACHE_DATA_POWERTOOLS_METRICS=true, AWS_LAMBDA_INITIALIZATION_TYPE=on-demand,
 * // only @aws-lambda-powertools/metrics installed
 * const state = initPowertools();
 * // state is { tracer: false, logger: false, metrics: true }
 * // Console: [PowertoolsInit] tracer=none logger=off metrics=on
 * // Then one EMF line with "operation":"lambda-init" and "ColdStart":1
```

### `src/lib/utils/MetricsHelper.js` (changed, internal)

```javascript
class MetricsHelper {
	#metrics = null;
	#coldStartRecorded = false;
	#MetricUnit = null;

	// ... constructor, isActive, instance and the four record methods unchanged ...

	/**
	 * Record the ColdStart metric, at most once per MetricsHelper instance.
	 * 
	 * PowertoolsInit calls this once, while the package loads in the Lambda Init phase,
	 * and only for an on-demand execution environment. Later calls are no-ops. When the
	 * helper is not active, this method emits nothing.
	 * 
	 * Emits:
	 * - ColdStart (Count, 1)
	 * 
	 * Operation dimension: "lambda-init"
	 * 
	 * @returns {void}
	 * @example
	 * helper.recordColdStart(); // Emits ColdStart=1 with operation "lambda-init"
	 * helper.recordColdStart(); // No-op (already recorded)
	 */
	recordColdStart() {
		if (this.#coldStartRecorded) {
			return;
		}
		this.#coldStartRecorded = true;
		this._emit("lambda-init", (m) => {
			m.addMetric("ColdStart", this.#MetricUnit.Count, 1);
		});
	}
```

- `markWarm()` and `#coldStart` are deleted, with their JSDoc (Requirement 6.1). No comment mentions the removed method (F8).
- The guard is set before `_emit()`, so even an emission that throws past `_emit()` cannot lead to a second record. `_emit()` returns at once when the helper is not active, so an inactive helper emits nothing and does not throw (Requirements 6.3 and 6.4).
- The module header's summary sentence keeps "cold starts", and the bullet "Cold start detection (emitted once per Lambda instance)" becomes "ColdStart metric, once per on-demand execution environment, recorded by PowertoolsInit at start-up (operation dimension `lambda-init`)".
- The `_emit()` `@param operation` description lists `"lambda-init"` with the other values.
- `TestHarness` and `module.exports` do not change. The class stays `@private` and is not exported from `src/lib/tools/index.js` or `src/index.js` (Requirement 6.5).

### `src/lib/dao-endpoint.js` (changed, public module, no API change)

Removed:

- `:72-73`, the comment `/* Cold start tracking for endpoint metrics */` and `let _coldStartRecorded = false;`.
- `:303-315`, the comment `// Record cold start metric on first invocation` and its `try`/`catch` block.

After the change, the `try` of `Endpoint.send()` starts with `// Open tracing subsegment for endpoint request`. Return values, thrown errors, log lines, the subsegment and the `EndpointLatency` and `EndpointError` metrics are as in the Baseline (Requirements 5.2 to 5.4). No JSDoc in the file mentions cold starts, so none changes.

### Files not changed

`src/index.js`, `src/lib/tools/index.js`, `types/`, `package.json`, `test/powertools/helpers/mock-powertools.mjs` and `test/powertools/fixtures/powertools-load-child.cjs`. The child fixture's `load` action already records every stdout line, so the new module-load cases need no fixture change.

## Data models

### Outcomes by configuration

`CACHE_DATA_POWERTOOLS*` flags, `AWS_LAMBDA_INITIALIZATION_TYPE` and the result of the first `initPowertools()` in a process.

| Configuration | Variable read? | Summary line | ColdStart records |
|---------------|----------------|--------------|-------------------|
| Not opted in (no truthy flag, or `CACHE_DATA_POWERTOOLS=false`), any initialization type | No | None | 0 |
| Opted in, `getState().metrics` is `false` (for example `CACHE_DATA_POWERTOOLS_LOGGER=true` alone) | No | `... metrics=off` | 0 |
| Metrics on, invalid namespace | No | `... metrics=off`, plus the existing warning | 0 |
| `getState().metrics` is `true`, helper not active | No | `... metrics=on` | 0 |
| Metrics on, variable absent | Yes | `... metrics=on` | 0 |
| Metrics on, `on-demand` with any surrounding whitespace | Yes | `... metrics=on` | 1, after the Summary line |
| Metrics on, `provisioned-concurrency`, `snap-start`, `""`, `On-Demand`, `on-demand-x` or any other value | Yes | `... metrics=on` | 0 |
| Any second `initPowertools()` call | No | None | 0 |
| Any `Endpoint.send()` call | No | None | 0 |

### The ColdStart record

| Field | Value |
|-------|-------|
| Metric name | `ColdStart` |
| Unit | `Count` |
| Value | `1` |
| Dimension set | `["service", "operation"]`, no other |
| `operation` | `lambda-init` |
| `service` | `POWERTOOLS_SERVICE_NAME`, or `@63klabs/cache-data` |
| Namespace | `POWERTOOLS_METRICS_NAMESPACE`, or the service name |
| Emitted by | `MetricsHelper._emit()` → `publishStoredMetrics()`, one EMF line |
| When | During module load of the Tools index, which is the Init phase when the package is required at module scope |

## Error handling

| Failure | Handler | Output | Result |
|---------|---------|--------|--------|
| `addMetric()` or `publishStoredMetrics()` throws during the record | `MetricsHelper._emit()` catch | One `[WARN] MetricsHelper._emit failed: <message>` | No EMF line. Guard set. `initPowertools()` returns normally |
| `recordColdStartAtInit()` or `recordColdStart()` throws before `_emit()` | `initPowertools()` catch | One `[WARN] PowertoolsInit.initPowertools failed: <message>` | Returns `getState()`, same as without the error |
| `isActive` getter throws | `initPowertools()` catch | Same as above | Same as above |

No new handler is added (Requirement 8.1). Both warning formats hold only the error message. No code path logs the value of `AWS_LAMBDA_INITIALIZATION_TYPE`, puts it in a metric or dimension, or builds an error message from it (Requirement 3.5, 8.3). The Summary line is written before the record, so a recording failure never removes it.

## Correctness properties

Properties 1 to 3 live in a new file, `test/powertools/property/coldstart-init-property-tests.jest.mjs`. Property 4 extends `test/powertools/property/operation-dimension-property-tests.jest.mjs`. All run in the Jest process, with at least 100 runs, and pass no `seed` option, so `test/setup/fast-check-seed.mjs` applies `FC_SEED` (Requirements 11.9 and 11.10). No generator is filtered by the predicate its property asserts. The Property 1 oracle is `value.trim() === "on-demand"`, written in the test, and does not call `isOnDemandInitialization()` (Requirement 11.11).

Each property test installs the emit recorder in `beforeEach`, silences `console.info`, `console.warn`, `console.error`, `console.log` and `console.debug` with spies, and in `afterEach` restores `process.env`, calls `resetForTesting()` and `jest.restoreAllMocks()` (Requirement 11.12). Each run starts with `resetForTesting()` and clears the recorder.

### Generators

```javascript
// Whitespace that String.prototype.trim() removes. No NUL, so process.env round-trips (F7)
const trimmedWhitespace = fc.constantFrom(" ", "\t", "\n", "\r", "\u00a0", "\ufeff", "\u2028");
const pad = fc.array(trimmedWhitespace, { maxLength: 3 }).map((chars) => chars.join(""));

// Known values, the empty string and arbitrary printable-ASCII strings
const knownValue = fc.constantFrom("on-demand", "provisioned-concurrency", "snap-start", "");
const core = fc.oneof(
	{ weight: 3, arbitrary: knownValue },
	{ weight: 2, arbitrary: fc.mixedCase(knownValue) },
	{ weight: 2, arbitrary: fc.string({ maxLength: 30 }) }
);

// A labeled initialization type: absent, or a padded value
const initType = fc.oneof(
	fc.constant({ present: false }),
	fc.tuple(pad, core, pad).map(([before, value, after]) => ({ present: true, value: before + value + after }))
);
```

About 3/7 × 1/4 of the present draws are exactly `on-demand` before padding, and `fc.mixedCase` sometimes keeps the lower case, so both outcomes occur many times in 200 runs. The unit table covers both outcomes deterministically.

### Property 1: Gate

For every drawn `initType`, with `CACHE_DATA_POWERTOOLS_METRICS=true`:

```javascript
fc.assert(
	fc.property(initType, (drawn) => {
		resetForTesting();
		recorder.clear();
		if (drawn.present) {
			process.env.AWS_LAMBDA_INITIALIZATION_TYPE = drawn.value;
			// Premise: the value reads back unchanged (F7)
			expect(process.env.AWS_LAMBDA_INITIALIZATION_TYPE).toBe(drawn.value);
		} else {
			delete process.env.AWS_LAMBDA_INITIALIZATION_TYPE;
		}
		initPowertools();
		// Oracle written in the test, not the implementation's gate
		const expected = drawn.present && drawn.value.trim() === "on-demand" ? 1 : 0;
		expect(recorder.coldStartRecords()).toHaveLength(expected);
	}),
	{ numRuns: 200 }
);
```

Validates Requirement 2.1 and Requirement 3.1 and 3.2.

### Property 2: At most once

The generator draws 1 to 10 calls, each `"init"` or `"record"`:

```javascript
const callSequence = fc.array(fc.constantFrom("init", "record"), { minLength: 1, maxLength: 10 });
```

Per run: `resetForTesting()`, set `CACHE_DATA_POWERTOOLS_METRICS=true` and `AWS_LAMBDA_INITIALIZATION_TYPE=on-demand`, call `initPowertools()`, then make each drawn call (`initPowertools()` or `getMetricsHelper().recordColdStart()`). Assert that the recorder holds exactly one ColdStart record in total, with `operation` `lambda-init`. `numRuns: 100`. Validates Requirement 2.3 and 6.3.

### Property 3: Endpoint path records no ColdStart

The generator draws 1 to 5 outcomes:

```javascript
const outcome = fc.oneof(
	fc.integer({ min: 200, max: 399 }).map((statusCode) => ({ kind: "status", statusCode })),
	fc.integer({ min: 400, max: 599 }).map((statusCode) => ({ kind: "status", statusCode })),
	fc.constant({ kind: "throw" })
);
const outcomes = fc.array(outcome, { minLength: 1, maxLength: 5 });
```

Per run (`fc.asyncProperty`): `resetForTesting()`, set `CACHE_DATA_POWERTOOLS_METRICS=true` and `AWS_LAMBDA_INITIALIZATION_TYPE=on-demand`, call `initPowertools()`, assert one ColdStart record (so the run is not vacuous), then clear the recorder. Mock `ApiRequest.prototype.send` with one `mockImplementationOnce` per outcome: a status returns a fresh `ApiRequest.responseFormat(statusCode < 400, statusCode, "EXAMPLE", {}, "{\"ok\":true}")`, and `"throw"` rejects with `new Error("example transport failure")`. Call `endpoint.send({ host: "api.example.com", path: "/items" })` once per outcome, in order. Assert:

- the recorder holds no ColdStart record and no record with `operation` `lambda-init`;
- the number of `EndpointLatency` metrics equals the number of calls;
- the number of `EndpointError` metrics equals the number of outcomes with a status of 400 or more, plus the throws (which `_call()` turns into 500, F10).

`numRuns: 100`. No network call is made, because `ApiRequest.prototype.send` is mocked for every call. Validates Requirement 5.1 and 5.3.

### Property 4: Operation dimension

Added to `operation-dimension-property-tests.jest.mjs`. The generator draws a method name from all five record methods, with a duration from the file's existing `fc.double({ min: 0, max: 10000, noNaN: true, noDefaultInfinity: true })` and a status from `fc.integer({ min: 100, max: 599 })`. Each run creates a fresh `MetricsHelper` (so `recordColdStart()` is not already guarded), spies on its instance's `addDimension`, `addMetric` and `publishStoredMetrics` with empty implementations, calls the method and asserts `addDimension` was called once with `("operation", expected)`, where `expected` comes from a literal map in the test: `recordCacheHit` and `recordCacheMiss` → `cache-read`, `recordCacheWrite` → `cache-write`, `recordEndpointRequest` → `endpoint-request`, `recordColdStart` → `lambda-init`. The existing `recordColdStart` property (`:152-176`) is changed to `lambda-init`, and the header comment's `recordColdStart() → "endpoint-request"` line becomes `"lambda-init"`. `numRuns: 100`. Validates Requirement 4.1 to 4.3.

## Testing strategy

### Common rules

- Import from `@jest/globals`. Use `test/powertools/helpers/env-helper.mjs`. `afterEach` restores `process.env` (and the original `process.env` object where a test replaced it), calls `TestHarness.getInternals().resetForTesting()` and `jest.restoreAllMocks()` (Requirement 11.12).
- Child processes use the existing `runChild()` of the module-load test: `execFileSync(process.execPath, [FIXTURE_PATH, action], { ..., timeout: 15000 })`, with a 30,000 ms Jest timeout per case. No shell, no `npm`, no property test in a child (Requirement 11.13).
- No network call: every endpoint test mocks `ApiRequest.prototype.send`. No `seed` option. File names follow AGENTS.md 5.3.

### Test helper: `test/powertools/helpers/emit-recorder.mjs`

A new test-only module, used by the new unit, integration and property files:

```javascript
/**
 * Replace MetricsHelper.prototype._emit with a recorder that writes nothing.
 * Each record is { operation, metrics: [{ name, unit, value }] }.
 * 
 * WARNING: For tests only. Restore with jest.restoreAllMocks().
 * 
 * @param {Function} MetricsHelper - The MetricsHelper class from the test's module registry
 * @returns {{records: Array<Object>, clear: Function, coldStartRecords: Function, metricCount: Function}} The recorder
 * @example
 * const recorder = installEmitRecorder(MetricsHelper);
 * initPowertools();
 * expect(recorder.coldStartRecords()).toHaveLength(1);
 */
export function installEmitRecorder(MetricsHelper) {
	const records = [];
	jest.spyOn(MetricsHelper.prototype, "_emit").mockImplementation(function (operation, fn) {
		const metrics = [];
		fn({ addMetric: (name, unit, value) => metrics.push({ name, unit, value }) });
		records.push({ operation, metrics });
	});
	return {
		records,
		clear() { records.length = 0; },
		coldStartRecords() { return records.filter((r) => r.metrics.some((m) => m.name === "ColdStart")); },
		metricCount(name) { return records.flatMap((r) => r.metrics).filter((m) => m.name === name).length; }
	};
}
```

The record methods call `fn` with an arrow function, so `this.#MetricUnit` inside `fn` still resolves on the real, active helper. A spy's `mock.invocationCallOrder` gives the order relative to the `console.info` spy.

### Existing tests to update

| File | Change | Requirement |
|------|--------|-------------|
| `test/powertools/helpers/env-helper.mjs` | Add `"AWS_LAMBDA_INITIALIZATION_TYPE"` to `POWERTOOLS_ENV_VARS` | 11.8 |
| `test/powertools/unit/metrics-helper-tests.jest.mjs` | `:237` expects `("operation", "lambda-init")`. Delete the `markWarm()` block (`:257-272`) and the `markWarm` line of the no-throw list (`:382`). Header comment drops the stale wording. New cases below | 11.1, 11.2 |
| `test/powertools/integration/full-powertools-integration-tests.jest.mjs` | Delete "should not emit ColdStart after markWarm is called" (`:447-461`). "should emit ColdStart with operation dimension endpoint-request" (`:463-471`) becomes `lambda-init`. Header comment says the cold-start metric is recorded at start-up for on-demand environments | 11.1 |
| `test/powertools/property/operation-dimension-property-tests.jest.mjs` | `lambda-init` in the header and in the `recordColdStart` property, plus Property 4 | 11.1, 11.9 |
| `test/powertools/integration/powertools-module-load-integration-tests.jest.mjs` | Add `AWS_LAMBDA_INITIALIZATION_TYPE`, `POWERTOOLS_DEV` and `POWERTOOLS_METRICS_DISABLED` to `CLEARED_VARIABLES` (F5, F9). New cases below | 11.7 |

New cases in `metrics-helper-tests.jest.mjs` (`recordColdStart()` block):

- On an active helper with `addDimension`, `addMetric` and `publishStoredMetrics` spied: one call emits `addDimension("operation", "lambda-init")`, `addMetric("ColdStart", "Count", 1)` and exactly one `publishStoredMetrics()` (Requirement 2.6). A second and third call add nothing.
- The serialized document: `publishStoredMetrics` is replaced on the instance with a function that pushes `this.serializeMetrics()` and clears the store. The captured document has `Dimensions` `[["service", "operation"]]`, metric `{ Name: "ColdStart", Unit: "Count" }`, `operation` `lambda-init`, the test's `service`, `ColdStart` `1`, and no `endpoint-request` (Requirements 4.1 and 4.2).
- An inactive helper (`new MetricsHelper("", "")`, with `console.warn` silenced for the constructor): `recordColdStart()` does not throw and calls nothing (Requirement 6.4).
- `addMetric` mocked to throw `new Error("example emit failure")`: no throw, one `console.warn` containing `MetricsHelper._emit failed: example emit failure`, and a second call does not warn again (Requirements 6.3 and 8.1).
- `typeof helper.markWarm` is `"undefined"`, and `recordColdStart.length` is `0` (Requirements 6.1 and 6.2).
- Source check: the text of `src/lib/utils/MetricsHelper.js` contains no `markWarm` and no `#coldStart ` or `#coldStart=` field, and contains `"lambda-init"` (Requirement 6.1, F8).

### New test files

#### A. `test/powertools/unit/coldstart-init-unit-tests.jest.mjs`

Imports `PowertoolsInit.js` and `MetricsHelper.js` with `await import()`, installs the emit recorder in `beforeEach`, and spies on the console methods. Cases (Requirements 11.3, 11.4, 11.6, 2, 3, 7 and 8):

- **Premise (F4).** After `initPowertools()` with `CACHE_DATA_POWERTOOLS_METRICS=true`, `getMetricsHelper() instanceof MetricsHelper` is `true`.
- **Gate table.** `it.each` over literal rows for `isOnDemandInitialization()` from `TestHarness`: `"on-demand"` → `true`, `"  on-demand\n"` → `true`, `"\u00a0on-demand"` → `true`, `"On-Demand"` → `false`, `"ON-DEMAND"` → `false`, `"on-demand-x"` → `false`, `"on demand"` → `false`, `"provisioned-concurrency"` → `false`, `"snap-start"` → `false`, `""` → `false`, absent → `false`.
- **One record.** Metrics on and `on-demand`: one ColdStart record with `operation` `lambda-init` and metrics `[{ name: "ColdStart", unit: "Count", value: 1 }]`, and no other record.
- **No record.** `provisioned-concurrency`, `snap-start`, `""`, absent; Metrics off (`CACHE_DATA_POWERTOOLS_LOGGER=true` alone, with `on-demand`); helper not active (`MetricsHelper.prototype` getter `isActive` spied to return `false`, with `on-demand`); Not opted in (no flag, with `on-demand`); `CACHE_DATA_POWERTOOLS=false` with `CACHE_DATA_POWERTOOLS_METRICS=true` and `on-demand`. Each asserts zero ColdStart records (Requirements 3.1, 7.1 to 7.3).
- **Second call.** After one record, a second `initPowertools()` makes none and writes no console line (Requirement 2.3).
- **Order.** With `CACHE_DATA_POWERTOOLS_METRICS=true` alone and `on-demand`: `console.info` was called once, with `[PowertoolsInit] tracer=none logger=off metrics=on`, and `infoSpy.mock.invocationCallOrder[0]` is less than the recorder spy's `mock.invocationCallOrder[0]` (Requirements 2.2 and 11.4).
- **Summary and state unchanged.** For `CACHE_DATA_POWERTOOLS=true` and for `CACHE_DATA_POWERTOOLS_METRICS=true`, the Summary line and the return value of `initPowertools()` are the same with `on-demand` set as with the variable absent (Requirement 7.4).
- **Variable read only when Metrics is on (Requirement 3.4).** `process.env` is replaced with `new Proxy({ ...originalEnv }, { get })` that counts reads of `AWS_LAMBDA_INITIALIZATION_TYPE` (F6). Not opted in: 0 reads. Opted in with metrics off: 0 reads. Helper not active: 0 reads. Metrics on: exactly 1 read, which also shows the probe works.
- **Value not logged (Requirement 3.5).** With the variable set to `example-init-type-7f3a` and then to `on-demand`, no argument of any console spy contains the value, and no record's `operation` or metric name contains it.
- **Throw during the record (Requirements 8.1 to 8.3, 11.6).** `MetricsHelper.prototype.recordColdStart` mocked to throw `new Error("example cold start failure")`, with Metrics on and `on-demand`: `initPowertools()` does not throw, returns `{ tracer: false, logger: false, metrics: true }` (the value of a control run without the mock), writes the Summary line, and writes exactly one `console.warn` equal to `[WARN] PowertoolsInit.initPowertools failed: example cold start failure`.
- **Not dependent on other calls (Requirement 2.4).** The one-record case runs with no import of `dao-cache.js`, `dao-endpoint.js`, `ClientRequest` or `Response`, and with `flushMetrics` and `DebugAndLog.addLambdaContext` not called. The test file imports only `PowertoolsInit.js`, `MetricsHelper.js` and the helpers.

#### B. `test/powertools/integration/endpoint-coldstart-integration-tests.jest.mjs`

Imports `PowertoolsInit.js`, `MetricsHelper.js`, `ApiRequest.class.js` and `dao-endpoint.js` with `await import()`. `beforeEach` sets Metrics on and `on-demand`, calls `resetForTesting()` and `initPowertools()`, then clears the recorder (Requirements 5 and 11.5):

- For each of `endpoint.send()`, `endpoint.get()` and `endpoint.getDataDirectFromURI()`, with `ApiRequest.prototype.send` resolving a 200 response: first call and three later calls make no ColdStart record, and each call records one `EndpointLatency` with `operation` `endpoint-request`.
- A fake provider `{ name: "fake", openSubsegment: jest.fn(() => ({})), closeSubsegment: jest.fn(), addError: jest.fn() }` injected through `powertoolsState.tracer.instance`: one `openSubsegment("endpoint-request")` and one `closeSubsegment` per call (Requirement 5.3).
- The returned object equals the mocked response with its body parsed from JSON, for a 200 and a 503 response, and a transport throw returns `success: false` and `statusCode: 500` (Requirement 5.4).
- Source check: `src/lib/dao-endpoint.js` contains neither `_coldStartRecorded` nor `recordColdStart` (Requirement 5.2).

#### C. `test/powertools/property/coldstart-init-property-tests.jest.mjs`

Properties 1 to 3, as in [Correctness properties](#correctness-properties).

#### D. New cases in `powertools-module-load-integration-tests.jest.mjs`

Each uses the existing fixture's `load` action. `emfLines(lines)` returns the parsed JSON lines that have an `_aws` key, with their index in `lines`.

| Case | Environment | Assertions |
|------|-------------|------------|
| ColdStart at load, on-demand | `CACHE_DATA_POWERTOOLS_METRICS=true`, `AWS_LAMBDA_INITIALIZATION_TYPE=on-demand`, `POWERTOOLS_SERVICE_NAME=example-service` | Summary line `[PowertoolsInit] tracer=none logger=off metrics=on`; exactly one EMF line; its `CloudWatchMetrics[0].Dimensions` is `[["service","operation"]]`, its `Metrics` is `[{ "Name": "ColdStart", "Unit": "Count" }]`, `operation` is `lambda-init`, `service` is `example-service`, `ColdStart` is `1`; the raw line contains `"operation":"lambda-init"`; its index is after the Summary line's index |
| No ColdStart without the variable | `CACHE_DATA_POWERTOOLS_METRICS=true` | Same Summary line; no EMF line |
| No ColdStart for provisioned concurrency | `CACHE_DATA_POWERTOOLS_METRICS=true`, `AWS_LAMBDA_INITIALIZATION_TYPE=provisioned-concurrency` | Same Summary line; no EMF line |
| Not opted in, on-demand | `AWS_LAMBDA_INITIALIZATION_TYPE=on-demand` | `expectNotStarted(output)` |

The first two cases are the ones Requirement 11.7 names. The last two cover Requirement 3.1 and 7.1 on a real module load.

### Requirement 11 coverage

| Criterion | Where |
|-----------|-------|
| 11.1 | the three updated files |
| 11.2 | `metrics-helper-tests.jest.mjs` new cases |
| 11.3, 11.4, 11.6 | file A |
| 11.5 | file B, and Property 3 |
| 11.7 | file D |
| 11.8 | `env-helper.mjs` |
| 11.9 to 11.11 | file C and Property 4 |
| 11.12, 11.13 | every new and changed file |

## Documentation plan

### `docs/features/tools/powertools-integration.md` (Requirement 9.1 to 9.7, 9.10)

The working tree holds uncommitted edits to this page by other specs. The task runs `git diff docs/features/tools/powertools-integration.md` before and after editing, makes targeted replacements only in the parts listed here, and keeps every other line.

1. **Emitted metrics table.** The `ColdStart` row becomes:

   `| ColdStart | Count | Once per on-demand execution environment, when the package loads during Init | lambda-init |`

2. **New subsection `#### When ColdStart is emitted`**, directly after the table and before `### Cost`:
   - `ColdStart` is emitted once by each on-demand execution environment, when the package loads in the Lambda Init phase, whatever the handler does. It no longer depends on endpoint requests. The `endpoint-request` value is used only by `EndpointLatency` and `EndpointError`.
   - Require the package at module scope, as the Lambda optimization guide advises. If it is required inside the handler, the data point is written during the first invocation instead.
   - Lambda sets `AWS_LAMBDA_INITIALIZATION_TYPE`, and it decides whether the metric is emitted. Only `on-demand` emits it. Environments initialized for provisioned concurrency (`provisioned-concurrency`) or SnapStart (`snap-start`), any other value, and runs outside Lambda, where the variable is not set, emit no `ColdStart`. With provisioned concurrency, requests that spill over to on-demand environments do emit it.
   - The data point carries the time of the Init phase, not the time of the first invocation. For on-demand environments the gap is usually small.
   - Two edge cases add a count: Lambda can initialize an on-demand environment ahead of a request and never invoke it, and when Init times out Lambda retries it at the first invocation, which loads the package again.

   (Requirements 9.1 to 9.4)
3. **Viewing metrics in CloudWatch.** After the existing sentence, add: "The `operation` values are `cache-read`, `cache-write`, `endpoint-request` and `lambda-init`." Add a second example to the existing ` ```text ` block: `Dimensions: service = my-service, operation = lambda-init` / `Metrics: ColdStart` (Requirement 9.6).
4. **Functions that already use Powertools.** Add a paragraph: "If your function records its own `ColdStart` metric with Powertools `Metrics`, for example with `captureColdStartMetric()`, that series is separate from this package's. The package's `ColdStart` has the `operation` dimension `lambda-init`, and the Powertools one does not, so the two never land in the same series even with the same namespace and service. Both count the same cold starts, so do not add them together as one count." (Requirement 9.5)
5. **Metrics not appearing in CloudWatch.** Add a bullet: "`ColdStart` appears only for on-demand execution environments, once per environment, at Init. Provisioned-concurrency and SnapStart environments and local runs emit none." (Requirement 9.7)

The page does not mention the removed method, `TestHarness` or the Endpoint path as a source of `ColdStart` (Requirement 9.9). New examples go in ` ```text ` fences, so `test/documentation/property/bug-condition-exploration-tests.jest.mjs` and the executable-example tests read nothing new as JavaScript.

### JSDoc (Requirement 9.8)

As described under [`PowertoolsInit.js`](#jsdoc-requirement-98) and [`MetricsHelper.js`](#srclibutilsmetricshelperjs-changed-internal). Every `@example` uses only `initPowertools()`, `recordColdStart()`, `recordColdStartAtInit()` and `isOnDemandInitialization()`, which exist after the change. `npm test -- test/documentation/` checks parameter names, return types and examples.

## CHANGELOG plan

The Final Task repeats the version lookup, then adds one entry under `### Fixed` in `## v1.4.2 (unreleased)`, after the existing Powertools entry that starts `**Powertools Logger writes DEBUG and DIAG lines`, so the Powertools fixes stay grouped (Requirements 10.1, 10.2). It runs `git diff CHANGELOG.md` before and after and changes no other line (Requirement 10.7).

```markdown
- **`ColdStart` metric is recorded once per on-demand execution environment** - With Powertools metrics on, `ColdStart` was recorded by the first endpoint request in the process, with `operation` `endpoint-request`. A function that never called an endpoint never recorded it, and a first endpoint request on a later invocation recorded it on a warm invocation. `ColdStart` is now recorded once, when the package loads in the Lambda Init phase, whatever the handler does, with `operation` `lambda-init`. Endpoint requests no longer record it. It is recorded only when `AWS_LAMBDA_INITIALIZATION_TYPE` is `on-demand`, so provisioned-concurrency and SnapStart environments, and runs outside Lambda, record none. Affects v1.3.15 through v1.4.1 only for applications that started the Powertools integration themselves. Those applications must repoint any dashboard or alarm on `ColdStart` from `operation` `endpoint-request` to `lambda-init`. [Spec: 1-4-2-powertools-metrics-coldstart-is-recorded-only-on](.kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on/) addresses [#283](https://github.com/63klabs/cache-data/issues/283)
```

The issues URL uses the lowercase `63klabs` form of `bugs.url` in `package.json` and the other v1.4.2 entries (Requirements 10.3 to 10.6).

## Live-function verification

[VERIFICATION.md](VERIFICATION.md) holds the conditions C1 to C6 (Requirements 12.1 to 12.3). A script runs them, so the Tester runs one command and pastes the report instead of running the `aws` steps by hand (Requirements 12.10 to 12.23).

```bash
node scripts/verify-coldstart.mjs --region us-east-1 --yes
```

### Values the automation checks

This design keeps every value that VERIFICATION.md expects, so the Implementation needs no edit there (Requirement 12.4):

| VERIFICATION.md expects | Kept by |
|-------------------------|---------|
| `grep -c "markWarm"` on `MetricsHelper.js` prints `0`, `grep -c "lambda-init"` prints 1 or more | `MetricsHelper.js` changes (F8). The script counts lines the same way on the installed package and stops before it creates anything if the counts are wrong |
| Start-up line `[PowertoolsInit] tracer=none logger=off metrics=on` (C1 to C3, C6) and `... metrics=off` (C4) | `writeSummaryLine()` unchanged |
| EMF line `{"_aws":{...,"Dimensions":[["service","operation"]],"Metrics":[{"Name":"ColdStart","Unit":"Count"}]}]},"service":"coldstart-verify","operation":"lambda-init","ColdStart":1}`, after the start-up line and before `START RequestId:` | `recordColdStartAtInit()` after `writeSummaryLine()`, at module load (F2) |
| Handler uses `tools.PowertoolsInit.getState()` and `endpoint.send()` | Both unchanged |
| No `[PowertoolsInit]` and no EMF line when Not opted in (C5) | Early return unchanged |

If the Implementation changes any of these values, the task that changes it also updates the evaluators and VERIFICATION.md before the Tester runs it.

### Script layout

All files are plain ES modules for Node.js 20 or later. They add no dependency and touch nothing in `src/`, `types/` or `package.json`. `scripts/` is already in `.npmignore`, so none of it is published.

| File | Role | Pure |
|------|------|------|
| `scripts/verify-coldstart.mjs` | CLI entry: parse options, preflight, identity gate, plan, confirmation, build, create, run conditions, cleanup, report, exit code. Signal handlers | No |
| `scripts/lib/verify-coldstart/options.mjs` | `parseArgs()`, `USAGE`, `generateRunId()`, `resourceNames()`, `isValidRunId()` | Yes |
| `scripts/lib/verify-coldstart/conditions.mjs` | Data for C1 to C6: id, title, anchor, summary text, Required flag, environment variables, invocation plan | Yes |
| `scripts/lib/verify-coldstart/plan.mjs` | `buildPlan()` and `renderPlan()`: the text printed before confirmation and by `--dry-run` | Yes |
| `scripts/lib/verify-coldstart/log-analysis.mjs` | `analyzeStream()`, `parseEmfLine()`, `parseInsightsResults()`, `countLines()`, `isSettled()` | Yes |
| `scripts/lib/verify-coldstart/evaluators.mjs` | `evaluateC1()` to `evaluateC6()` and `exitCodeFor()`. Take collected data, return checks. No I/O | Yes |
| `scripts/lib/verify-coldstart/report.mjs` | `renderReport()`, `summaryRows()`, `setupResultsBlock()`, `redact()` | Yes |
| `scripts/lib/verify-coldstart/poll.mjs` | `pollUntil()` and `retryWhile()` with an injected `sleep` and `now` | Yes |
| `scripts/lib/verify-coldstart/zip.mjs` | `createZip()`: a small zip writer on `node:zlib`, so the script needs no `zip` program | Yes |
| `scripts/lib/verify-coldstart/process-runner.mjs` | `runProgram(file, args, options)`: `execFile` with an argument array, a timeout and a buffer limit. Throws `CommandError` | No |
| `scripts/lib/verify-coldstart/aws-cli.mjs` | `AwsCli`: adds `--region`, `--profile`, `--output json` and `--no-cli-pager` to every call, parses JSON, throws `AwsCliError` | No |
| `scripts/lib/verify-coldstart/build.mjs` | `buildPackage()`: `npm pack`, install into a temp directory, check the fix is present, write the handler, zip | No |
| `scripts/lib/verify-coldstart/lambda-handler.cjs` | The test handler of the previous VERIFICATION.md, copied unchanged in behavior to `index.js` in the build directory | No |
| `scripts/lib/verify-coldstart/resources.mjs` | `createRole()`, `createFunction()` (with the IAM retry), `cleanupRun()` (deletes by exact name, idempotent) | No |
| `scripts/lib/verify-coldstart/logs.mjs` | The Logs Insights queries A to D and R, `runQuery()`, `collectLogs()`: Insights rows and the events of the new log streams | No |
| `scripts/lib/verify-coldstart/metrics.mjs` | `pollColdStartMetric()`: `get-metric-statistics` for C3 | No |
| `scripts/lib/verify-coldstart/runner.mjs` | `runCondition()`: set environment, invoke, collect with polling, evaluate. C3 and C6 add steps | No |

The unit tests import only the pure modules, plus `resources.mjs` with a fake `AwsCli` object (no process, no network).

### What the script does

```text
parse options ──> preflight ──> identity gate ──> plan ──> confirm ──> build ──> create ──> C1..C5 [C6] ──> cleanup ──> report
   exit 2          exit 2          exit 2         dry-run     exit 2     exit 3     │            │            │ finally     │
                                                  stops here                        └─ any error ┴─ exit 3 ───┴─ exit 4 if a deletion failed
```

1. **Options.** `parseArgs()` accepts the options of Requirement 12.15. Defaults: `--runtime nodejs22.x`, `--arch x86_64`, `--out ./.verify-output`. `--cleanup <runId>` skips steps 3 to 8 and runs only `cleanupRun()`. `--dry-run` runs steps 1 and 4 only.
2. **Preflight.** Node.js 20 or later, `aws --version` starts with `aws-cli/2`, `npm --version` runs. The Region is `--region`, then `AWS_REGION`, then `AWS_DEFAULT_REGION`, then `aws configure get region` (a local read of the profile). With no Region, exit 2. The `--out` directory is checked with `git check-ignore -q`: inside the repository and not ignored means exit 2 (Requirement 12.19).
3. **Identity gate.** `aws sts get-caller-identity` gives the account id and the caller ARN. A failure is exit 2 with the AWS CLI message.
4. **Plan.** `renderPlan()` prints the account id, the Region, the profile, the caller ARN, the run id, the options, and the resources the script will create: the IAM role and its policy attachment, the function (runtime, architecture, 512 MB, 30 s, Text log format, X-Ray off, no layer, no VPC), the log group that Lambda creates on the first invocation, and with C6 a published version, the alias `verify-pc` and one provisioned-concurrency unit (billed while it exists). It lists C1 to C5 (and C6) with their environment variables, and the report path. It states that the script deletes all of it at the end. In a dry run the account id and the Region (when none is configured) print as `<resolved at run time>`, and the script exits 0 here.
5. **Confirm.** `--yes` proceeds. Otherwise, a terminal prompt asks for `yes`. Anything else, or no terminal, is exit 2.
6. **Build.** See [Deployment package](#deployment-package). A failed check is exit 3, before any AWS resource exists.
7. **Create.** Set `created = true`, then `createRole()` and `createFunction()`, and wait with `aws lambda wait function-active`. From this point the `finally` runs `cleanupRun()`.
8. **Run.** Each condition through `runCondition()`. An error inside a condition (an AWS CLI failure, a Logs Insights failure) is recorded as a failed `run` check of that condition and the next condition still runs. The run exits with 1 then, and the report names the error.
9. **Cleanup and report.** `cleanupRun()`, then the report is written, then the exit code is chosen (below).

**Exit codes.** `0` all required conditions passed. `1` at least one required check failed, or a condition stopped on an error. `2` refused to start (usage, preflight, identity, confirmation, output directory); nothing was created. `3` the build or the creation of the role or function failed; whatever was created was deleted. `4` a deletion failed; the message names the leftover resources and the command `node scripts/verify-coldstart.mjs --cleanup <runId>`. `130` and `143` for `SIGINT` and `SIGTERM`, after cleanup. `4` takes precedence over every other code. `exitCodeFor()` (pure) holds the rule for `0` and `1`: C1 to C5 always count, C6 counts only when `--with-c6` was given.

### Deployment package

`buildPackage()` works in a fresh `mkdtemp()` directory under `os.tmpdir()`, deleted in a `finally`.

1. `npm pack --json --pack-destination <tmp>` in the repository root. The tarball of the working tree, as in the previous VERIFICATION.md. The file name comes from the JSON output.
2. In `<tmp>/function`: write a `package.json` (`{"name":"coldstart-verify-function","version":"1.0.0","private":true}`), then `npm install --no-audit --no-fund <tarball>` and `npm install --no-audit --no-fund @aws-lambda-powertools/metrics@^2`. No Logger, Tracer or `aws-xray-sdk-core` package, no layer. The build stops if any of the three is present in `node_modules`.
3. Count lines of the installed `MetricsHelper.js` that contain `markWarm` (must be 0) and `lambda-init` (must be 1 or more), the same as `grep -c`. Otherwise the build stops: the tarball does not hold the fix.
4. Record: `git rev-parse --short HEAD`, `git status --short` (empty means clean), the two counts, the output of `npm ls @aws-lambda-powertools/metrics` and the installed `@aws-lambda-powertools/metrics` version from its `package.json`.
5. Copy `lambda-handler.cjs` to `index.js`. The handler is the one in the previous VERIFICATION.md. `VERIFY_MODE=none` makes no cache-data call, `VERIFY_MODE=endpoint` makes one `endpoint.send()` call to `VERIFY_ENDPOINT_URI`, and `event.delayMs` (0 to 10000) holds the environment. It logs `VERIFY {json}` and returns the same object.
6. `createZip()` over `index.js`, `package.json` and `node_modules/` (skipping `.bin` and symbolic links), with file mode `0644`. The zip is written to `<tmp>/function.zip` and passed to `create-function` as `--zip-file fileb://<path>`.

### Resources

| Resource | Created with | Settings |
|----------|--------------|----------|
| IAM role `coldstart-verify-<runId>` | `aws iam create-role` with the trust policy for `lambda.amazonaws.com`, and no tags | Nothing else |
| Policy attachment | `aws iam attach-role-policy` with `arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole` | The only policy. No DynamoDB, S3 or SSM access |
| Function `coldstart-verify-<runId>` | `aws lambda create-function`, with no tags | Runtime and architecture from the options, handler `index.handler`, 512 MB, 30 s, `LogFormat=Text`, tracing `PassThrough`, no layers, no VPC, environment `VERIFY_RUN=setup` |
| Log group `/aws/lambda/coldstart-verify-<runId>` | Lambda, on the first invocation | Default retention. Deleted by the script |
| C6 only: version, alias `verify-pc`, provisioned concurrency 1 | `publish-version`, `create-alias`, `put-provisioned-concurrency-config` | Deleted by C6's own `finally`, then again by `cleanupRun()` as a backstop |

**IAM propagation.** A new role can be refused by `create-function` with `InvalidParameterValueException: The role defined for the function cannot be assumed by Lambda`. `retryWhile()` retries `create-function` while the error text matches `cannot be assumed`, every 5 seconds, for up to 60 seconds. Any other error stops at once.

**Waiting for the function.** `aws lambda wait function-active` after `create-function`, and `aws lambda wait function-updated` after every `update-function-configuration` and `publish-version`. Each condition sets all environment variables in one call, so nothing carries over from the previous condition, and changing them starts new execution environments.

### Cleanup

`cleanupRun({ aws, runId })` is the only code that deletes anything. It is idempotent, collects failures instead of stopping at the first, and returns `{ ok, steps }` with one step per action (`deleted`, `absent`, `failed`; a failed step that IAM or Lambda refused carries `missingAction`). It runs in these cases: the `finally` of the run (once `created` is set), `SIGINT` and `SIGTERM`, and `--cleanup <runId>`.

1. Nothing is tagged, so the run id in the exact name `coldstart-verify-<runId>` is the only link between a run and its resources. No step lists, scans or reads tags, and every call names this run's resource. NotFound and NoSuchEntity mean `absent`, so a second run, or a run after a partial failure, ends with exit code 0 when nothing is left.
2. `list-aliases` for the function (NotFound is ignored). For each alias, `delete-provisioned-concurrency-config --qualifier <alias>` (not found is `absent`), then `delete-alias`. Then `delete-function` without a qualifier, which deletes the function and every version.
3. `aws logs delete-log-group` for `/aws/lambda/coldstart-verify-<runId>`. Not found is `absent`.
4. `aws iam detach-role-policy` for `AWSLambdaBasicExecutionRole` (the only policy the script attaches; NoSuchEntity means it was never attached or the role is gone), then `delete-role`. A role that was created but not yet attached is deleted too.

A name that does not match `coldstart-verify-` followed by 8 lowercase hexadecimal characters never reaches an `aws` call: `parseArgs()` and `cleanupRun()` both reject it.

`SIGINT` and `SIGTERM`: the handler sets a flag, runs `cleanupRun()` once, writes the report and exits with `130` or `143`. A second signal during cleanup only prints that cleanup is running. While cleanup runs, in-flight `aws` children have already received the terminal's signal and ended, and the script starts new ones for the deletions.

### Per-condition runner

`runCondition(definition, context)` does the same for every condition:

1. Record the start time (UTC, and in milliseconds).
2. `update-function-configuration` with the condition's environment variables, then `wait function-updated`.
3. Invoke as the condition says. `aws lambda invoke --cli-binary-format raw-in-base64-out --payload <json> <file>`. Read the output file and parse the handler's JSON. A `FunctionError` in the invoke output is recorded as a failed invocation.
4. `collectLogs()` in a `pollUntil()` loop, every 15 seconds, for up to 5 minutes.
5. `evaluateCn()` on the collected data. The result goes to the report with the raw data.

**`collectLogs()`** returns the Logs Insights rows and the log stream events:

- Insights: `start-query` with the group, the start time (epoch seconds) and now plus 60 seconds, then `get-query-results` every 2 seconds until `Complete` (a `Failed`, `Cancelled` or `Timeout` status is an error). A `ResourceNotFoundException` before the first log line is "no data yet".
- Log streams: `describe-log-streams`, keep the streams with `creationTime` at or after the start time, then `get-log-events --start-from-head` for each. The Init-phase checks read these events, because they depend on the order of lines inside a stream.

**Settling.** `isSettled()` is true when the new streams hold at least as many `REPORT RequestId:` lines as invocations, and Query R (`filter @type = "REPORT" | stats count() as reports`) returns at least that many. The loop stops when the data is settled and the Query A row count equals the Query B count, or when settled data is identical in two consecutive polls, or at the timeout. This keeps the negative checks (C4 and C5: no EMF row) from passing on logs that have not arrived, and ends a real failure after about two polls instead of the full timeout. At the timeout the runner evaluates what it has, and the evaluators fail the check that lacks data.

The start time is used as is, without a buffer. The first `Init` of a condition happens several seconds after the start, because `update-function-configuration` and the waiter come first. Between two conditions, an environment of the earlier condition is never invoked again, so it adds no line. The new streams are told apart by `creationTime`.

### Conditions

The environment variables are the ones of VERIFICATION.md. `POWERTOOLS_SERVICE_NAME` is `coldstart-verify` and `POWERTOOLS_METRICS_NAMESPACE` is `CacheDataVerify` in every condition. No other variable is set.

| ID | Environment variables (besides the two above) | Invocations | Expected `state` |
|----|-----------------------------------------------|-------------|------------------|
| C1 | `CACHE_DATA_POWERTOOLS_METRICS=true`, `VERIFY_MODE=none`, `VERIFY_RUN=c1` | 5, one after another, payload `{}` | `{tracer:false, logger:false, metrics:true}` |
| C2 | `CACHE_DATA_POWERTOOLS_METRICS=true`, `VERIFY_MODE=endpoint`, `VERIFY_ENDPOINT_URI=https://checkip.amazonaws.com/`, `VERIFY_RUN=c2` | 3, one after another | same as C1 |
| C3 | `CACHE_DATA_POWERTOOLS_METRICS=true`, `VERIFY_MODE=none`, `VERIFY_RUN=c3` | 3 at the same time, payload `{"delayMs":5000}` | same as C1 |
| C4 | `CACHE_DATA_POWERTOOLS=true`, `CACHE_DATA_POWERTOOLS_METRICS=false`, `VERIFY_MODE=none`, `VERIFY_RUN=c4` | 2, one after another | all `false` |
| C5 | `VERIFY_MODE=none`, `VERIFY_RUN=c5` (no `CACHE_DATA_POWERTOOLS*`) | 2, one after another | all `false` |
| C6 | same as C1 with `VERIFY_RUN=c6`, run on the alias `verify-pc` | 3, one after another, after provisioned concurrency is `READY` | same as C1 |

**Checks.** Each evaluator returns `{ id, status, checks: [{ id, pass, detail }], notes }`. `status` is `Pass` only when every check passed. "Query A" is the Insights query for `ColdStart` lines, "B" the count of `REPORT` lines with `@initDuration`, "C" the endpoint-request rows, "D" every EMF row, as in the previous VERIFICATION.md.

| Condition | Check id | Passes when |
|-----------|----------|-------------|
| C1 | `responses` | 5 responses, each with `run` `c1`, `initType` `on-demand` and the expected `state` |
| C1 | `init-order` | In every new log stream: `INIT_START`, then the start-up line `[PowertoolsInit] tracer=none logger=off metrics=on`, then exactly one `ColdStart` EMF line (`service` `coldstart-verify`, `operation` `lambda-init`, value 1), then the first `START RequestId:` line |
| C1 | `query-a-b` | Query A has at least one row, as many rows as Query B's `newEnvironments`, and every row has `operation` `lambda-init` and `ColdStart` `1` |
| C1 | `no-coldstart-after-start` | No stream has a `ColdStart` EMF line after its first `START RequestId:` |
| C2 | `responses` | 3 responses, each with `run` `c2`, `initType` `on-demand`, `endpointStatus` 200 and the expected `state` |
| C2 | `query-a-b` | As C1, and no row has `operation` `endpoint-request` |
| C2 | `query-c` | Query C has one row per invocation (3), each with an `EndpointLatency` value and an empty `ColdStart` |
| C2 | `no-coldstart-after-start` | As C1 |
| C3 | `responses` | 3 responses with `run` `c3` and 3 different `requestId` values |
| C3 | `query-a-b` | As C1, with one row per `@logStream` (no stream twice) |
| C3 | `metric-sum` | The `Sum` values of `ColdStart` with `operation=lambda-init` add up to Query B's `newEnvironments` |
| C3 | `no-endpoint-request-metric` | `ColdStart` with `operation=endpoint-request` has no data point since the start of C1 |
| C3 | `no-coldstart-after-start` | As C1 |
| C4 | `responses` | 2 responses with `run` `c4` and `state` all `false` |
| C4 | `logs-arrived` | The new streams and Query R each hold at least one `REPORT` line per invocation (2) |
| C4 | `start-up-line` | Every new stream has `[PowertoolsInit] tracer=none logger=off metrics=off` between `INIT_START` and the first `START RequestId:` |
| C4 | `no-emf` | Query D has no row, and no stream has an EMF line |
| C5 | `responses` | 2 responses with `run` `c5` and `state` all `false` |
| C5 | `logs-arrived` | As C4 |
| C5 | `no-start-up-line` | No new stream has a `[PowertoolsInit]` line |
| C5 | `no-emf` | As C4 |
| C6 | `responses` | 3 responses with `run` `c6`, each `initType` `provisioned-concurrency` or `on-demand`, and at least one `provisioned-concurrency`. A response with `on-demand` is noted and is not a failure |
| C6 | `start-up-line` | Every stream whose invocations ran on `provisioned-concurrency` has the start-up line `... metrics=on` between `INIT_START` and its first `START RequestId:` |
| C6 | `no-coldstart` | No such stream has a `ColdStart` EMF line, and no Query A row comes from such a stream. Streams of `on-demand` fallback invocations are not checked |

A stream belongs to an invocation when it holds `START RequestId: <requestId>` for that response's `requestId`. A C3 run that used fewer than 3 environments passes if the counts match, and the number is noted. `ColdStart` values from Insights arrive as strings and are compared as numbers.

The `logs-arrived` check of C4 and C5 is there because an empty result also looks like logs that have not arrived. `no-emf` and `no-start-up-line` only mean something when it passes.

**C3 metric polling.** `pollColdStartMetric()` waits until at least 70 seconds have passed since the last invocation of the previous condition, so that the minute in which C3 starts holds no earlier `ColdStart` data point. After the logs settle, it calls `aws cloudwatch get-metric-statistics --namespace CacheDataVerify --metric-name ColdStart --dimensions Name=service,Value=coldstart-verify Name=operation,Value=lambda-init --period 60 --statistics Sum` from C3's start time to now every 30 seconds, until the sum equals Query B's `newEnvironments` or 10 minutes pass. The `operation=endpoint-request` query runs once at the end, from the start of C1.

**C6 steps.** `wait function-updated`, `publish-version`, `create-alias verify-pc`, `put-provisioned-concurrency-config` with 1 unit, then `get-provisioned-concurrency-config` every 10 seconds until `READY` (`FAILED` or 10 minutes is an error), then three invocations with `--qualifier verify-pc`. A `finally` deletes the provisioned-concurrency configuration, the alias and the version, whatever happened, so the billing stops before the report is written.

### Report

`renderReport()` returns Markdown. `<out>/<runId>/report.md` is written in the `finally`, so a failed or interrupted run still leaves a report. `report.json` next to it holds the same data. Sections:

1. Header: run id, date, Region, runtime, architecture, exit code, overall verdict, and the options. The 12-digit account id is not in the report. `redact()` replaces it with `<account-id>` in every raw output.
2. **Verdict table**: one row per condition with Pass, Fail or Not run, and the failed check ids.
3. **Summary rows**: a fenced block with one row per condition in the format of the Summary of results table, for example `| [C1](#c1-metrics-on-handler-uses-no-cache-data-operation) | One ColdStart per new environment ... | Yes | Pass (run 3fa9c01b, 2026-12-18) |`. The first three cells come from `conditions.mjs` and a test compares them with the table of VERIFICATION.md.
4. **Setup results**: a fenced block with the labels of the Setup results block: commit, working tree clean, `markWarm` count, `lambda-init` count, `npm ls` output, function name, Region, runtime, architecture, log format.
5. **One section per condition**: start time, Pass or Fail, a table of checks with the detail of each, and the raw outputs in fenced `text` blocks, in the order of the condition's results block in VERIFICATION.md: responses, log stream lines from `INIT_START` through the first `START RequestId:`, Query A, B, C or D output, and for C3 the two `get-metric-statistics` outputs.
6. **Cleanup**: one line per step of `cleanupRun()`, and the command to run when a step failed.

### AWS permissions of the Tester's credentials

| Service | Actions |
|---------|---------|
| STS | `sts:GetCallerIdentity` |
| IAM | `iam:CreateRole`, `iam:AttachRolePolicy`, `iam:DetachRolePolicy`, `iam:DeleteRole`, and `iam:PassRole` on the created role (for `lambda.amazonaws.com`) |
| Lambda | `lambda:CreateFunction`, `lambda:GetFunction`, `lambda:GetFunctionConfiguration`, `lambda:UpdateFunctionConfiguration`, `lambda:InvokeFunction`, `lambda:DeleteFunction`; for C6 also `lambda:PublishVersion`, `lambda:CreateAlias`, `lambda:ListAliases`, `lambda:DeleteAlias`, `lambda:PutProvisionedConcurrencyConfig`, `lambda:GetProvisionedConcurrencyConfig`, `lambda:DeleteProvisionedConcurrencyConfig` |
| CloudWatch Logs | `logs:StartQuery`, `logs:GetQueryResults`, `logs:DescribeLogStreams`, `logs:GetLogEvents`, `logs:DeleteLogGroup` |
| CloudWatch | `cloudwatch:GetMetricStatistics` |

IAM, Lambda and Logs actions can be limited to the name pattern `coldstart-verify-*`. VERIFICATION.md gives an example policy. The role the script creates has only `AWSLambdaBasicExecutionRole`; the function's own permissions are not the Tester's.

### Tests of the automation

Unit tests in `test/scripts/verify-coldstart/` (Requirements 12.20 and 11.13 rules): they import the pure modules, start no process and make no AWS or network call. They cover each evaluator with a passing and a failing input, and the failing inputs listed in Requirement 12.20; the log parsing; `parseArgs()` (valid, invalid and unknown options, the run id pattern); `renderPlan()` (the account id, the Region and the resource names appear, and no `aws` call is needed); `pollUntil()` and `retryWhile()` with a fake clock; `createZip()` read back with `zlib.inflateRawSync`; `cleanupRun()` with a fake `AwsCli` (exact-name deletion with no list or tag call, absent resources, a role created but not attached, order of deletions, collected failures, the missing action of an access-denied step); `renderReport()` and `redact()`; and a comparison of the Summary rows with the table in VERIFICATION.md. They use no property test, because the inputs are structured log lines whose cases are listed above, and the Requirement 11 properties concern the package, not this script.

### Task gating

1. Task 10 has agent items (10.1 to 10.4) and one Tester item (10.5). The agent does not run the script without `--dry-run`, does not run `--cleanup`, calls no `aws` command, does not write in the results blocks, summary table or status line of VERIFICATION.md, and does not mark the Tester item or task 10 complete (Requirements 12.5, 12.6, 12.23).
2. The Final Task (CHANGELOG) starts only when the summary table has a result for each of C1 to C5. If one is missing, the agent stops and asks the user (Requirement 12.7).
3. If C5 failed, the agent reports that the v1.4.2 release is blocked and that PLAN.md must be reopened, and does not start the Final Task (Requirement 12.8).
4. If C1, C2, C3 or C4 failed, the agent reports the recorded result and does not change the Implementation until the user decides (Requirement 12.9).
## Backwards compatibility

- **Public API.** No export of `src/index.js` or `src/lib/tools/index.js`, and no TypeScript declaration, changes. `endpoint.send()`, `get()` and `getDataDirectFromURI()` keep their signatures, return values and errors (Requirements 1.3 and 5.4).
- **Internal API.** `MetricsHelper.markWarm()` is removed. `MetricsHelper` is in `src/lib/utils/`, marked `@private` and not exported. Only an application that deep-required it could notice, and nothing in the package called the method.
- **Environment.** The only new variable read is `AWS_LAMBDA_INITIALIZATION_TYPE`, reserved and set by Lambda, read only when Metrics is on (Requirement 1.4).
- **Observable output.** For opted-in functions with metrics on, `ColdStart` moves from `operation` `endpoint-request` at the first endpoint call to `operation` `lambda-init` at Init, on on-demand environments only. No supported release emitted the old series (PLAN.md Section 2, claim 6). The CHANGELOG entry tells the affected group what to repoint. The other six metrics keep their names, units, dimension keys and `operation` values (Requirement 4.3).
- **Not opted in, or metrics off.** No new read, line or metric (Requirement 7).
- **Rollback.** `CACHE_DATA_POWERTOOLS_METRICS=false` or `CACHE_DATA_POWERTOOLS=false`, as today.

## Files changed

| File | Change |
|------|--------|
| `src/lib/tools/PowertoolsInit.js` | `ON_DEMAND_INITIALIZATION_TYPE`, `isOnDemandInitialization()`, `recordColdStartAtInit()`, one call in `initPowertools()`, `TestHarness` entry, JSDoc |
| `src/lib/utils/MetricsHelper.js` | `recordColdStart()` uses `lambda-init` and sets its guard first; `markWarm()` and `#coldStart` removed; JSDoc |
| `src/lib/dao-endpoint.js` | `_coldStartRecorded` and the recording block removed |
| `docs/features/tools/powertools-integration.md` | Targeted edits listed in [Documentation plan](#documentation-plan) |
| `CHANGELOG.md` | One Fixed entry |
| `test/powertools/helpers/env-helper.mjs` | `AWS_LAMBDA_INITIALIZATION_TYPE` in `POWERTOOLS_ENV_VARS` |
| `test/powertools/helpers/emit-recorder.mjs` | New test helper |
| `test/powertools/unit/metrics-helper-tests.jest.mjs` | Updated and new cases |
| `test/powertools/unit/coldstart-init-unit-tests.jest.mjs` | New (file A) |
| `test/powertools/integration/full-powertools-integration-tests.jest.mjs` | Updated |
| `test/powertools/integration/endpoint-coldstart-integration-tests.jest.mjs` | New (file B) |
| `test/powertools/integration/powertools-module-load-integration-tests.jest.mjs` | `CLEARED_VARIABLES` and four cases (file D) |
| `test/powertools/property/coldstart-init-property-tests.jest.mjs` | New (file C) |
| `test/powertools/property/operation-dimension-property-tests.jest.mjs` | `lambda-init` and Property 4 |
| `test/migration/property/test-migration-completeness-property-tests.jest.mjs` | Property 7 (Source Code Immutability): `src/lib/dao-endpoint.js` removed from `sourceFiles` with a comment naming this spec, and an early return when the list is empty (same precedent as the x-ray spec's `ApiRequest.class.js`) |
| `scripts/verify-coldstart.mjs` | New: the one-command CLI of the live-function verification |
| `scripts/lib/verify-coldstart/` | New: the modules of [Script layout](#script-layout) and `lambda-handler.cjs` |
| `scripts/README.md` | A section for the new script |
| `test/scripts/verify-coldstart/` | New: unit tests of the pure modules and of `resources.mjs` with a fake `AwsCli` |
| `.gitignore` | `.verify-output/` |
| `.kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on/` | `design.md`, `tasks.md`, `requirements.md`, `VERIFICATION.md` (instructions and setup only) |

This matches the list of Requirement 13.7.

## Validation plan

Before any test run, check for leftover Jest processes with `ps aux | grep -E "jest" | grep -v grep`.

1. Each new or changed test file alone: `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>` (Requirement 13.4).
2. The property files under three seeds (Requirement 13.5):

   ```bash
   for seed in 101 202 303; do
     FC_SEED=$seed node --experimental-vm-modules ./node_modules/jest/bin/jest.js \
       test/powertools/property/coldstart-init-property-tests.jest.mjs \
       test/powertools/property/operation-dimension-property-tests.jest.mjs || break
   done
   ```

3. `npm test -- test/documentation/` (Requirement 13.3).
4. `npm run test:types` (Requirement 13.2).
5. `npm test`, exit code 0 (Requirement 13.1).
6. `ps aux | grep -E "jest" | grep -v grep` returns nothing (Requirement 13.6).
7. `git status` and `git diff --stat` show this feature's changes only in the files of [Files changed](#files-changed). `git diff` on `CHANGELOG.md` and the docs page shows the other specs' uncommitted edits still present (Requirement 13.7).

## Traceability

| Requirement | Design section |
|-------------|----------------|
| 1 Version check and scope | [Version check](#version-check), [Backwards compatibility](#backwards-compatibility) |
| 2 ColdStart at start-up | [`initPowertools()`](#initpowertools), [`recordColdStartAtInit()`](#new-private-function-recordcoldstartatinit), F1, F2 |
| 3 Initialization type gate | [`isOnDemandInitialization()`](#new-constant-and-private-function-isondemandinitialization), Property 1 |
| 4 Dimension | [`MetricsHelper.js`](#srclibutilsmetricshelperjs-changed-internal), [The ColdStart record](#the-coldstart-record), Property 4 |
| 5 No ColdStart from the Endpoint path | [`dao-endpoint.js`](#srclibdao-endpointjs-changed-public-module-no-api-change), Property 3, file B |
| 6 MetricsHelper cold-start methods | [`MetricsHelper.js`](#srclibutilsmetricshelperjs-changed-internal) |
| 7 Unchanged behavior | [Outcomes by configuration](#outcomes-by-configuration), file A, file D |
| 8 Errors | [Error handling](#error-handling) |
| 9 Documentation | [Documentation plan](#documentation-plan) |
| 10 Changelog | [CHANGELOG plan](#changelog-plan) |
| 11 Tests | [Testing strategy](#testing-strategy), [Correctness properties](#correctness-properties) |
| 12 Live-function verification | [Live-function verification](#live-function-verification) |
| 13 Validation | [Validation plan](#validation-plan) |

## Open questions

None. Every decision this design needed is locked in PLAN.md (D1 to D5).
