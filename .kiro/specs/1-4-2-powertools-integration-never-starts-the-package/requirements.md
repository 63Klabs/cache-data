# Requirements Document

## Introduction

The Powertools integration added in v1.3.15 never starts. `initPowertools()` in `src/lib/tools/PowertoolsInit.js` has no caller in `src/`, so the logger bridge, the tracer provider and the metrics helper are never created. `src/lib/tools/index.js` imports only `flushMetrics` from that module. The docs page `docs/features/tools/powertools-integration.md` and the released v1.3.15 CHANGELOG entry say the integration starts on its own when the Powertools packages or the Lambda layer are present, and they show `tools.PowertoolsInit.getState()`, which throws because `tools` has no `PowertoolsInit` export. `LoggerBridge.addContext()` has no caller that an application can reach (ISSUE.md, PLAN.md Section 2 rows 1 to 7).

Starting the integration as written would also cause new problems: DEBUG and DIAG lines dropped by the Powertools Logger (O1), a Powertools warning on every `Response.finalize()` (O2), new subsegments for X-Ray users who have no Powertools packages (O3), and a `Tracer provider selected: none` line on every cold start (row 10).

This feature:

1. Starts the integration at module load only when the application opts in with `CACHE_DATA_POWERTOOLS` or a per-capability flag set to a truthy value (D1).
2. Exports `tools.PowertoolsInit` as a frozen object holding only `getState` (D3).
3. Adds `DebugAndLog.addLambdaContext(context)` and calls it from the `ClientRequest` constructor (D4).
4. Constructs the Powertools Logger with `logLevel: "DEBUG"`, so `DebugAndLog`'s level is the only filter (D5).
5. Stops `MetricsHelper.flush()` from publishing an empty metrics store (step 5).
6. Replaces the per-capability start-up lines with one summary line, written only when opted in (D6).
7. Rewrites the Powertools docs page around opt-in after a test-stage verification (step 7, D7).

Decisions are recorded in [PLAN.md](PLAN.md), which is locked. References such as (D3), (O2), (R1) or (step 4) point there. Step numbers are the items of PLAN.md Section 6.

> **Note (D2, D9)**: This feature ships in v1.4.2 as a PATCH. Its CHANGELOG entries state the departure from AGENTS.md section 2.2, as the release's other entries do. Requirement 1 states the version check.

## Glossary

- **PowertoolsInit**: the internal module `src/lib/tools/PowertoolsInit.js`.
- **Tools index**: `src/lib/tools/index.js`, the module that `src/index.js` exports as `tools`.
- **Master flag**: the environment variable `CACHE_DATA_POWERTOOLS`.
- **Capability flags**: the environment variables `CACHE_DATA_POWERTOOLS_TRACER`, `CACHE_DATA_POWERTOOLS_LOGGER` and `CACHE_DATA_POWERTOOLS_METRICS`. Each controls one **capability**: tracer, logger or metrics.
- **Powertools flags**: the Master flag and the three Capability flags.
- **Truthy**, **`false`** and **unset**: the three results of `parseEnvFlag()` in PowertoolsInit. A value is truthy when `parseEnvFlag()` returns `true` (any non-empty value other than `0`, `false` or `no`, case-insensitive). It is `false` when `parseEnvFlag()` returns `false`. It is unset when the variable is absent or empty and `parseEnvFlag()` returns `null`.
- **Opted in**: at least one Powertools flag is truthy and the Master flag is not `false`. **Not opted in** is every other combination.
- **Opted-in path**: the part of `initPowertools()` that runs when the function is Opted in.
- **Early return**: the part of `initPowertools()` that runs when the function is Not opted in.
- **Importable**: `tryImport()` in PowertoolsInit returns `true` for the capability's package (`@aws-lambda-powertools/tracer`, `@aws-lambda-powertools/logger` or `@aws-lambda-powertools/metrics`).
- **Enablement rule**: the rule of Requirement 3 that decides whether a capability is enabled.
- **Logger bridge**: the `LoggerBridge` instance (`src/lib/utils/LoggerBridge.js`) that `getLoggerBridge()` in PowertoolsInit returns. It is **active** when it exists and its `isActive` getter returns `true`.
- **Tracer provider**: the instance that `getActiveTracingProvider()` in PowertoolsInit returns: `PowertoolsTracerProvider`, `RawXRayProvider` or `NoOpTracingProvider` from `src/lib/utils/TracingProvider.js`. Its `name` getter returns `powertools-tracer`, `raw-xray` or `none`.
- **Metrics helper**: the `MetricsHelper` instance (`src/lib/utils/MetricsHelper.js`) that `getMetricsHelper()` in PowertoolsInit returns.
- **X-Ray env**: `CacheData_AWSXRayOn` or `CACHE_DATA_AWS_X_RAY_ON` set to `true` or `1`, as `isXRayEnvOn()` in PowertoolsInit reads them.
- **Run-once guard**: the `powertoolsInitialized` flag in PowertoolsInit, which makes later calls of `initPowertools()` return `getState()` without initializing again.
- **Summary line**: the single `console.info` line of Requirement 8.
- **State API**: the `tools.PowertoolsInit` export of Requirement 4.
- **Baseline**: the package as it is before this feature's changes are applied.
- **ALC**: Lambda Advanced Logging Controls, applied through `AWS_LAMBDA_LOG_LEVEL`.
- **Test-stage verification**: the user-run checklist of Requirement 13 that records R1, R2 and R3.
- **Implementation**, **Tests**, **Documentation**, **Changelog Entries** and **Final Task**: the code, the test files, the docs and JSDoc changes, the `CHANGELOG.md` entries and the last task of `tasks.md` that this feature produces.

## Requirements

### Requirement 1: Version check

**User Story:** As the maintainer, I want implementation to start only after the version check passes, so that the change ships in the open v1.4.2 release and its CHANGELOG entries land in the `## v1.4.2 (unreleased)` section.

Traces to: D2, D9, PLAN.md Section 6 (opening paragraph), Section 8 rows 1 and 2.

#### Acceptance Criteria

1. WHEN implementation is about to begin, THE Implementation SHALL run the version lookup of `.kiro/steering/changelog-convention-package.md` and SHALL stop and ask the user if the `version` in `package.json` is not `1.4.2`, the `## v1.4.2` heading in `CHANGELOG.md` is dated, there is more than one `(unreleased)` heading, or the `(unreleased)` version differs from `package.json`.
2. THE spec directory SHALL stay `1-4-2-powertools-integration-never-starts-the-package`, and SHALL NOT be renamed or moved.
3. THE Implementation SHALL ship in the v1.4.2 PATCH release, with no breaking change to any public API.
4. EACH Changelog Entry SHALL state the departure from AGENTS.md section 2.2 that the PATCH release makes (Requirement 11, criterion 12).

### Requirement 2: Opt-in start-up at module load

**User Story:** As a developer with the Powertools packages or layer, I want the integration to start when I set an environment variable, so that I get it without deep-requiring a private module, and so that functions that do not ask for it are not changed.

Traces to: D1, step 1, PLAN.md Section 4.3 "Cold start", Section 8 row "Module-load call slows cold start".

#### Acceptance Criteria

1. THE Tools index SHALL call `initPowertools()` once, at the end of the module, after every `require` in the module.
2. WHEN `initPowertools()` runs and the function is Not opted in, THE PowertoolsInit SHALL take the Early return and return `{ tracer: false, logger: false, metrics: false }`.
3. WHEN the Early return is taken, THE PowertoolsInit SHALL NOT call `require()` for any `@aws-lambda-powertools/*` package.
4. WHEN the Early return is taken, THE PowertoolsInit SHALL NOT select a Tracer provider, so that `getActiveTracingProvider()` returns `null`.
5. WHEN the Early return is taken, THE PowertoolsInit SHALL NOT create a Logger bridge or a Metrics helper, so that `getLoggerBridge()` and `getMetricsHelper()` return `null`.
6. WHEN the Early return is taken, THE PowertoolsInit SHALL write nothing to `console`.
7. WHILE the Tracer provider is `null`, `AWS.classes.js` and `ApiRequest` SHALL keep their Baseline X-Ray behavior, which is driven by X-Ray env alone.
8. WHEN the function is Opted in, THE PowertoolsInit SHALL take the Opted-in path, which applies the Enablement rule of Requirement 3 and initializes the enabled capabilities.
9. THE PowertoolsInit SHALL keep the Run-once guard: after the first call of `initPowertools()`, on either path, a later call SHALL return `getState()` without reading the Powertools flags again, calling `require()` or writing output.
10. THE `initPowertools()` function SHALL keep its never-throw contract: an error on the Opted-in path is caught, the existing `[WARN] PowertoolsInit.initPowertools failed: ...` warning is written, and the call returns `getState()`.
11. THE Implementation SHALL NOT change `parseEnvFlag()`.
12. THE `initPowertools()` function SHALL stay private: it SHALL NOT be added to the exports of the Tools index or `src/index.js`.

### Requirement 3: Enablement rule and tracer selection

**User Story:** As a developer, I want a clear rule for which capability starts, so that I can turn on only what I want and turn everything off with one variable.

Traces to: D1, step 1, PLAN.md Section 4.2 "The env-var contract changes meaning", Section 4.3 "Existing X-Ray users without Powertools".

#### Acceptance Criteria

1. THE PowertoolsInit SHALL enable a capability only when all of these hold: its package is Importable, the Master flag is not `false`, its own Capability flag is not `false`, and either the Master flag or its own Capability flag is truthy.
2. THE Enablement rule SHALL give the results in this table for each capability, where "Yes" means enabled. Every combination not marked "Yes" SHALL be disabled, including every combination in which the package is not Importable.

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

3. THE Implementation SHALL apply the Enablement rule in `isCapabilityEnabled(globalFlag, individualFlag, isImportable)`, which SHALL keep its signature and stay private (reachable only through `TestHarness`).
4. WHEN the Master flag is `false`, THE PowertoolsInit SHALL take the Early return regardless of the Capability flags.
5. THE PowertoolsInit SHALL select a Tracer provider only on the Opted-in path.
6. WHEN the Opted-in path runs, THE PowertoolsInit SHALL select exactly one Tracer provider, whichever capabilities are opted in, using the existing precedence: `PowertoolsTracerProvider` when the tracer capability is enabled and the provider constructs, else `RawXRayProvider` when X-Ray env is on, else `NoOpTracingProvider`.
7. IF `PowertoolsTracerProvider` construction fails on the Opted-in path, THEN THE PowertoolsInit SHALL fall back to `RawXRayProvider` when X-Ray env is on, or to `NoOpTracingProvider` otherwise, as it does today.
8. WHEN the Opted-in path runs, THE PowertoolsInit SHALL create the Logger bridge only when the logger capability is enabled, and the Metrics helper only when the metrics capability is enabled.

### Requirement 4: State API

**User Story:** As a developer, I want to check which capabilities started, so that the documented `tools.PowertoolsInit.getState()` call works.

Traces to: D3, step 2, PLAN.md Section 2 row 6, Section 4.2 "State export" and "Types".

#### Acceptance Criteria

1. THE Tools index SHALL export `PowertoolsInit` as `Object.freeze({ getState })`, where `getState` is the `getState` function of PowertoolsInit.
2. THE `tools.PowertoolsInit` object SHALL be frozen, and its only own property SHALL be `getState`.
3. THE `tools.PowertoolsInit` object SHALL NOT expose `initPowertools`, `TestHarness`, `getActiveTracingProvider`, `getLoggerBridge`, `getMetricsHelper` or any other member of PowertoolsInit.
4. WHEN `tools.PowertoolsInit.getState()` is called, it SHALL return the same `{ tracer, logger, metrics }` booleans that `getState()` in PowertoolsInit returns.
5. WHILE the function is Not opted in, `tools.PowertoolsInit.getState()` SHALL return `{ tracer: false, logger: false, metrics: false }`.
6. THE Tools index SHALL keep exporting `flushMetrics` unchanged.
7. THE file `types/lib/tools/index.d.ts` SHALL declare `PowertoolsInit` with a `getState()` method returning `{ tracer: boolean; logger: boolean; metrics: boolean }`, and SHALL declare `flushMetrics()` returning `void`.
8. THE type declarations SHALL NOT declare `initPowertools`, `TestHarness` or the other PowertoolsInit getters.

### Requirement 5: Lambda context

**User Story:** As an operator, I want Lambda context in Powertools log entries for the current invocation, so that `function_request_id` and related fields are correct.

Traces to: D4, step 3, PLAN.md Section 2 row 7, Section 4.1 "Lambda context", Section 4.2 "Separation of concerns", Section 8 row "A `ClientRequest` built with a missing or odd `context` throws".

#### Acceptance Criteria

1. THE DebugAndLog class SHALL have a new public static method `addLambdaContext(context)`.
2. WHEN `DebugAndLog.addLambdaContext(context)` is called, the Logger bridge is active, and `context` is a non-null object, THE DebugAndLog SHALL call the Logger bridge's `addContext(context)` with that `context`.
3. WHEN the Logger bridge is absent or not active, THE `DebugAndLog.addLambdaContext()` method SHALL do nothing.
4. WHEN `context` is `null`, `undefined` or not an object, THE `DebugAndLog.addLambdaContext()` method SHALL do nothing.
5. THE `DebugAndLog.addLambdaContext()` method SHALL NOT throw for any argument, including when the Logger bridge or the Powertools Logger throws.
6. THE `DebugAndLog.addLambdaContext()` method SHALL return `undefined` (`void`).
7. THE DebugAndLog SHALL reach the Logger bridge through its existing lazy getter, and SHALL NOT add a module-level `require` of PowertoolsInit or `LoggerBridge`.
8. THE `ClientRequest` constructor SHALL call `DebugAndLog.addLambdaContext(context)` with the `context` argument it receives, on every construction.
9. THE `ClientRequest` class SHALL NOT reference `LoggerBridge` or PowertoolsInit.
10. WHILE the Logger bridge is not active, THE `ClientRequest` constructor SHALL behave as in the Baseline, including when `context` is `null`, `undefined` or not an object.
11. THE `DebugAndLog.addLambdaContext()` method SHALL have complete JSDoc: a description, `@param {Object} context`, `@returns {void}` and at least one `@example`, following `documentation-standards-jsdoc.md`.
12. THE file `types/lib/tools/index.d.ts` SHALL declare `addLambdaContext` as a static method of `DebugAndLog` that returns `void`.

### Requirement 6: Logger level

**User Story:** As a developer who sets `CACHE_DATA_LOG_LEVEL`, I want the same DEBUG and DIAG lines whether or not the Powertools Logger is active, so that one setting controls what I see.

Traces to: D5, step 4, O1, PLAN.md Section 4.2 "Log-level mismatch (O1)", Section 8 row "`logLevel: \"DEBUG\"` lets through DEBUG lines".

#### Acceptance Criteria

1. THE `LoggerBridge` constructor SHALL construct the Powertools `Logger` with `logLevel: "DEBUG"` in addition to `serviceName`.
2. WHEN `DebugAndLog`'s level filter passes a DEBUG or DIAG entry and the Logger bridge is active, THE Powertools Logger SHALL write the entry, whatever `POWERTOOLS_LOG_LEVEL` or `LOG_LEVEL` holds, unless ALC applies (criterion 3).
3. WHEN `AWS_LAMBDA_LOG_LEVEL` is set, THE Powertools Logger SHALL keep its own ALC precedence. THE LoggerBridge SHALL set the level only through the `logLevel` constructor option.
4. THE Implementation SHALL keep `DebugAndLog`'s level filter and production log-level cap unchanged, so that `DebugAndLog` stays the only package-side filter.
5. THE Implementation SHALL NOT change the level that `LoggerBridge.mapLevel()` returns for a tag.

### Requirement 7: Empty metrics flush

**User Story:** As an operator, I want `Response.finalize()` to write no Powertools warning when there is nothing to publish, so that every invocation does not log noise.

Traces to: step 5, O2, PLAN.md Section 4.2 "Empty flush warning (O2)", Section 7 row 1.

#### Acceptance Criteria

1. WHEN `MetricsHelper.flush()` is called and the Powertools `Metrics` instance's `hasStoredMetrics()` returns `true`, THE MetricsHelper SHALL call `publishStoredMetrics()` once.
2. WHEN `MetricsHelper.flush()` is called and `hasStoredMetrics()` returns `false`, THE MetricsHelper SHALL NOT call `publishStoredMetrics()`.
3. WHEN `flushMetrics()` runs with an empty metrics store, no "No application metrics to publish" warning from Powertools SHALL be written.
4. IF `hasStoredMetrics()` or `publishStoredMetrics()` throws, THEN THE `MetricsHelper.flush()` method SHALL catch the error and write the existing `[WARN] MetricsHelper.flush failed: ...` warning, and SHALL NOT throw.
5. WHEN `MetricsHelper` has no `Metrics` instance, THE `MetricsHelper.flush()` method SHALL return without action, as it does today.

### Requirement 8: Start-up output

**User Story:** As an operator, I want one line that says what started when I opt in, and nothing when I do not, so that cold-start logs are clear and quiet.

Traces to: D6, step 6, PLAN.md Section 2 row 10.

#### Acceptance Criteria

1. THE PowertoolsInit SHALL NOT write the per-capability lines `[PowertoolsInit] Tracer provider selected: ...` (including the `(fallback)` variants), `[PowertoolsInit] Logger initialized with service name: ...` or `[PowertoolsInit] Metrics initialized with namespace: ...`.
2. WHEN the Opted-in path completes initialization, THE PowertoolsInit SHALL write exactly one Summary line with `console.info`, in the format `[PowertoolsInit] tracer=<provider name> logger=<on|off> metrics=<on|off>`.
3. THE `<provider name>` in the Summary line SHALL be the `name` of the selected Tracer provider: `powertools-tracer`, `raw-xray` or `none`.
4. THE `logger` and `metrics` values in the Summary line SHALL be `on` when `getState()` reports the capability as enabled, and `off` otherwise.
5. THE PowertoolsInit SHALL keep writing its failure and fallback warnings with `console.warn`: the `PowertoolsTracerProvider initialization failed, falling back` warning, the `initTracer failed`, `initLogger failed` and `initMetrics failed` warnings, the invalid-namespace warning of `initMetrics()`, and the `initPowertools failed` warning.
6. WHEN the function is Not opted in, THE PowertoolsInit SHALL write no line at all (Requirement 2, criterion 6).
7. THE PowertoolsInit SHALL write the Summary line with `console`, and SHALL NOT import `DebugAndLog` to write it.

### Requirement 9: Backwards compatibility

**User Story:** As a maintainer of an application that does not use Powertools, I want upgrading to v1.4.2 to change nothing, so that I can upgrade without testing the integration.

Traces to: D1, D2, PLAN.md Section 4.2 "Backward compatibility", Section 4.3 "Who is affected", AGENTS.md 2.1.

#### Acceptance Criteria

1. WHILE no Powertools flag is truthy, or the Master flag is `false`, THE package SHALL behave as the Baseline: no `@aws-lambda-powertools/*` import attempts, no Tracer provider, no Logger bridge, no Metrics helper, and no start-up output.
2. WHILE the function is Not opted in, `DebugAndLog` SHALL write the same console output as in the Baseline, `flushMetrics()` SHALL do nothing, and `ClientRequest` SHALL behave as in the Baseline.
3. THE Implementation SHALL add only these public exports: `tools.PowertoolsInit` and `DebugAndLog.addLambdaContext()`.
4. THE Implementation SHALL NOT remove or rename any export, and SHALL NOT change the signature, default parameters or return value of any existing public function or method.
5. THE Implementation SHALL NOT change the code of `src/lib/tools/AWS.classes.js`, `src/lib/tools/ApiRequest.class.js`, `src/lib/tools/Response.class.js`, `src/lib/dao-cache.js`, `src/lib/dao-endpoint.js` or `src/lib/utils/TracingProvider.js`.
6. WHEN the Master flag is set to `false`, THE package SHALL disable every capability, so that setting `CACHE_DATA_POWERTOOLS=false` or removing the opt-in variable rolls the integration back.

### Requirement 10: Documentation and JSDoc

**User Story:** As a developer reading the docs, I want the Powertools page to describe how the integration starts in v1.4.2 and what it costs, so that I can decide whether to opt in and check that it started.

Traces to: step 7, O5, PLAN.md Section 2 rows 3, 6 and 7, Section 4.1 "Lambda context" and "Traces", Section 4.3, Section 5 "Docs to update", Section 8.

#### Acceptance Criteria

1. THE Documentation SHALL rewrite `docs/features/tools/powertools-integration.md` around opt-in, and SHALL remove the note at the top of the page that says the package does not start the integration on its own.
2. THE rewritten page SHALL NOT state or imply that installing the packages or adding the Powertools layer is enough to start the integration, in any section or example, including the Overview, "What you get", Quick start and CloudFormation example.
3. THE rewritten page SHALL describe installation followed by the opt-in variable.
4. THE rewritten page SHALL contain an environment-variable table that states the Enablement rule of Requirement 3, that unset means off, and that `false` disables.
5. THE rewritten page SHALL contain a log-level section whose mapping table includes the `LOG` row, and that states the D5 behavior: `DebugAndLog`'s level is the only filter, ALC still applies, and `POWERTOOLS_LOG_LEVEL` does not filter the package's Logger instance.
6. THE rewritten page SHALL contain a tracer-precedence section that states the R1 result from the Test-stage verification, and the opted-in case in which no Powertools Tracer is installed and X-Ray env is on, where `RawXRayProvider` is selected and `cache-read`, `cache-write` and `endpoint-request` subsegments are added.
7. THE rewritten page SHALL NOT contain the claim "No double-instrumentation occurs" unless R1 confirms it.
8. THE rewritten page SHALL contain a Lambda context section that covers the automatic context from `new ClientRequest(event, context)` and `DebugAndLog.addLambdaContext(context)`, and that advises handlers which do not use `ClientRequest` to call `DebugAndLog.addLambdaContext(context)` at the start of each invocation, because Powertools keeps the last context and would log the previous invocation's request ID.
9. THE rewritten page SHALL contain a trace-data note stating that the X-Ray SDK keeps the host and path of captured URLs and strips the query string, so paths that carry IDs reach X-Ray.
10. THE rewritten page SHALL contain a metrics cost section that lists the 7 metric names, the `service` and `operation` dimensions, the fact that every cache read, cache write and endpoint call writes its own EMF log line, and the `CACHE_DATA_POWERTOOLS_METRICS=false` setting.
11. THE rewritten page SHALL state that a function which already uses Powertools and opts in gets a second `Logger` and `Tracer`, and SHALL recommend setting `POWERTOOLS_SERVICE_NAME`.
12. THE rewritten page SHALL recommend the same Powertools flag settings in every stage, and SHALL state that rollback is removing the variable or setting `CACHE_DATA_POWERTOOLS=false`.
13. THE rewritten page SHALL contain a backwards-compatibility section that states that, while the function is Not opted in, the Powertools integration stays off as in v1.4.1 and earlier, and SHALL NOT contain the claim that the package "behaves identically to v1.3.14".
14. THE rewritten page SHALL show `tools.PowertoolsInit.getState()` in the programmatic-access section and in the troubleshooting section.
15. THE rewritten page SHALL NOT mention `TestHarness` or `initPowertools()`.
16. THE Documentation SHALL be finalized with the results of the Test-stage verification (Requirement 13).
17. THE Documentation SHALL update the Powertools sentence in the "DebugAndLog Class" section of `docs/features/tools/README.md` so that it says the integration is active only when opted in, and SHALL add a short entry for `DebugAndLog.addLambdaContext()` in that section.
18. THE Documentation SHALL update the JSDoc of `initPowertools()` and the PowertoolsInit module header so that they describe the module-load call from the Tools index, the opt-in condition and the Early return, and no longer describe start-up as automatic detection.
19. THE Documentation SHALL update the JSDoc of `isCapabilityEnabled()` so that its description and examples match the Enablement rule.
20. THE Documentation SHALL update the `LoggerBridge.js` header so that it names `DebugAndLog.addLambdaContext()` as the way Lambda context reaches the bridge and states the `logLevel: "DEBUG"` construction.
21. THE Documentation SHALL update the JSDoc of the `ClientRequest` constructor so that the `context` parameter states it is passed to `DebugAndLog.addLambdaContext()`.
22. THE Documentation SHALL update the JSDoc of `MetricsHelper.flush()` so that it states it publishes only when metrics are stored.
23. THE Documentation SHALL follow `documentation-standards-markdown.md`, and every code example on the rewritten page SHALL use only APIs that exist in v1.4.2.

### Requirement 11: CHANGELOG

**User Story:** As a user of the package, I want CHANGELOG entries that say what changed, who is affected and what to set, so that I can decide whether to opt in and know the v1.3.15 entry was wrong.

Traces to: step 8, D2, D9, PLAN.md Section 5 "v1.4.2 text", Section 8 row 2, `changelog-convention-package.md`.

#### Acceptance Criteria

1. WHEN the Final Task runs, THE Final Task SHALL repeat the version lookup of `changelog-convention-package.md`, and SHALL stop and ask the user if the `package.json` version is not `1.4.2` or the `## v1.4.2` heading is dated.
2. WHEN the Final Task runs, THE Final Task SHALL also stop and ask the user if there is more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`.
3. THE Changelog Entries SHALL be added under `## v1.4.2 (unreleased)`.
4. THE Changelog Entries SHALL include, under **Added**: the opt-in start-up, `tools.PowertoolsInit.getState()`, and `DebugAndLog.addLambdaContext()` with Lambda context from `ClientRequest`.
5. THE Changelog Entries SHALL include, under **Fixed**, a correction of the released v1.3.15 entry's claims that the integration starts on its own and that `tools.PowertoolsInit.getState()` exists, stated as a correction, and naming the rewritten `docs/features/tools/powertools-integration.md`.
6. THE Changelog Entries SHALL include, under **Fixed**: the dropped DEBUG and DIAG lines, the empty-flush warning, and the missing `flushMetrics` type declaration.
7. THE Changelog Entries SHALL include, under **Changed**: the meaning of an unset `CACHE_DATA_POWERTOOLS*` variable, from documented auto-detect to off.
8. THE Changelog Entries SHALL use the categories in the order of the convention, and SHALL NOT create an empty category.
9. EACH Changelog Entry SHALL end with `[Spec: 1-4-2-powertools-integration-never-starts-the-package](.kiro/specs/1-4-2-powertools-integration-never-starts-the-package/) addresses [#278](https://github.com/63klabs/cache-data/issues/278)`, using the issues URL from `bugs.url` in `package.json`.
10. THE spec link SHALL point to a directory that exists when the entry is written.
11. THE Implementation SHALL NOT edit any dated section of `CHANGELOG.md`, including the v1.3.15 and v1.4.1 sections, SHALL NOT edit any other v1.4.2 entry except the #275 sentence of criterion 13, and SHALL NOT write or change intro text under any version heading.
12. EACH Changelog Entry SHALL carry a sub-bullet, indented two spaces, that reads `This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.`, worded exactly as the release's other entries carry it.
13. THE Final Task SHALL edit the last sentence of the v1.4.2 entry "**`DebugAndLog` sanitizes objects sent to the Powertools Logger**" (#275), which says `docs/features/tools/powertools-integration.md` now has a note, so that it no longer says the page has a note. The edit SHALL keep the entry's spec link, its issue reference and its "Affects v1.3.15 through v1.4.1" range, as "Editing existing unreleased entries" in `changelog-convention-package.md` requires.

### Requirement 12: Tests

**User Story:** As a maintainer, I want tests that load the package with and without opt-in, so that a regression in start-up, the Enablement rule, the State API or the context pass-through fails the suite.

Traces to: step 9, PLAN.md Section 4.2 "Tests that encode current semantics" and "New tests needed", `test-execution-monitoring.md`, `test-requirements.md`, AGENTS.md 2.3.

#### Acceptance Criteria

Existing tests:

1. THE Tests SHALL update the "should return isImportable when neither flag is false" block in `test/powertools/unit/powertools-init-tests.jest.mjs`, including `isCapabilityEnabled(null, null, true)`, to the Enablement rule.
2. THE Tests SHALL update Property 3.3 in `test/powertools/property/capability-enablement-property-tests.jest.mjs` to the Enablement rule.
3. WHERE an existing test calls `initPowertools()` and relies on unset Powertools flags enabling a capability, THE Tests SHALL set an opt-in flag in that test.
4. THE Tests SHALL keep `test/powertools/integration/backwards-compatibility-tests.jest.mjs` passing.
5. THE Tests SHALL keep `test/tools/fixtures/aws-classes-child.cjs`, which swaps `powertoolsState.tracer.instance`, working.
6. WHERE an existing test asserts the exact list of `tools` exports, THE Tests SHALL add `PowertoolsInit` to that list and make no other change to it.

New tests:

7. THE Tests SHALL include subprocess tests of the module-load call, with the devDependency Powertools packages present, for at least these cases: Not opted in, Master flag truthy, one Capability flag truthy, and Master flag `false` with a Capability flag truthy.
8. THE subprocess tests SHALL call `node` directly with `execFileSync`, as `backwards-compatibility-tests.jest.mjs` does, SHALL set a `timeout` on each call, and SHALL NOT run `npm test` or any npm script.
9. WHEN Not opted in, THE subprocess tests SHALL assert that `tools.PowertoolsInit.getState()` is all `false`, that no `@aws-lambda-powertools/*` module was loaded (for example, no such path is in `require.cache`), and that the load wrote no line beginning with `[PowertoolsInit]` or `[WARN] PowertoolsInit` and no Powertools Logger or EMF output.
10. WHEN Opted in, THE subprocess tests SHALL assert the expected `getState()` result, the Tracer provider name, and exactly one Summary line in the format of Requirement 8.
11. THE Tests SHALL include a unit test that enumerates all 18 combinations of the Enablement rule (3 Master flag values × 3 Capability flag values × Importable or not) and asserts the result of `isCapabilityEnabled()` against the table of Requirement 3.
12. THE Tests SHALL include the property tests of the Correctness properties section below.
13. THE Tests SHALL assert that `tools.PowertoolsInit` is frozen, that `Object.keys(tools.PowertoolsInit)` is `["getState"]`, and that it does not expose `initPowertools` or `TestHarness`.
14. THE Tests SHALL assert that `DebugAndLog.addLambdaContext(context)` calls the Logger bridge's `addContext()` with `context` when the Logger bridge is active, and does not call it for `null`, `undefined`, a string, a number and a boolean.
15. THE Tests SHALL assert that `DebugAndLog.addLambdaContext()` returns `undefined` and does not throw when the Logger bridge is absent, inactive, or throws.
16. THE Tests SHALL assert that `new ClientRequest(event, context)` passes `context` to `DebugAndLog.addLambdaContext()`, and does not throw when `context` is `null`, `undefined` or not an object.
17. THE Tests SHALL assert that the Powertools Logger created by `LoggerBridge` has level `DEBUG` when ALC is not set, and that with `CACHE_DATA_ENV=DEV`, `CACHE_DATA_LOG_LEVEL=5` and no `POWERTOOLS_LOG_LEVEL`, `DebugAndLog.debug()` reaches the Powertools Logger output.
18. THE Tests SHALL assert that, in production, DIAG and DEBUG calls that `DebugAndLog`'s production cap filters out still do not reach the Powertools Logger.
19. THE Tests SHALL assert that `MetricsHelper.flush()` calls `publishStoredMetrics()` once when metrics are stored, does not call it when the store is empty, and does not throw when either Powertools method throws.
20. THE Tests SHALL assert that on the Opted-in path the per-capability lines of Requirement 8, criterion 1, are not written.
21. THE type tests run by `npm run test:types` SHALL use `tools.PowertoolsInit.getState()`, `tools.flushMetrics()` and `DebugAndLog.addLambdaContext()`.

Test rules:

22. THE property tests SHALL NOT pass a `seed` option to `fc.assert`, so that the global `FC_SEED` hook applies.
23. THE property test generators SHALL match the acceptance rule of the code under test, and SHALL NOT be filtered by the predicate the property asserts. A generator of raw flag strings MAY gate on `parseEnvFlag()`, because the properties assert enablement and start-up, not `parseEnvFlag()`.
24. THE property tests SHALL compare against an oracle written in the test from the Enablement rule, and SHALL NOT use `isCapabilityEnabled()` as their own oracle.
25. THE property tests that run in-process SHALL use at least 100 runs. THE Tests SHALL NOT run a property test inside a subprocess.
26. THE Tests SHALL restore `process.env`, the PowertoolsInit state (`TestHarness.getInternals().resetForTesting()`) and all Jest spies in `afterEach`, using `test/powertools/helpers/env-helper.mjs` where it applies.
27. THE Tests SHALL make no network calls, SHALL use only fictitious values in Lambda context objects, and SHALL follow the file naming of AGENTS.md 5.3.

### Requirement 13: Test-stage runtime verification

**User Story:** As the maintainer, I want the tracing and cost claims checked in a real Lambda before release, so that the docs state measured behavior.

Traces to: D7, step 10, PLAN.md Section 2 "Runtime verification" (R1, R2, R3), Section 8 rows R1 and "Metrics cost surprise".

#### Acceptance Criteria

1. THE `tasks.md` SHALL include a checklist for the user to run in a test-stage Lambda before v1.4.2 is released.
2. THE checklist SHALL cover a function with Active tracing, the Powertools layer or packages, both X-Ray settings (`CacheData_AWSXRayOn=true` and the Powertools Tracer), two parallel cache reads and one endpoint call in one invocation.
3. THE checklist SHALL record R1: the number of subsegments per outbound HTTPS call with both X-Ray settings on.
4. THE checklist SHALL record R2: the trace tree for two parallel `CacheableDataAccess.getData()` calls in one invocation.
5. THE checklist SHALL record R3: the lines written at init, the EMF documents per invocation, and the custom metrics that appear in CloudWatch.
6. IF R1 shows duplicate HTTP subsegments, THEN THE Documentation SHALL advise using one setting or the other, and any code fix SHALL go to a new spin-off issue, not this spec.
7. IF R2 shows mis-nested subsegments, THEN THE Documentation SHALL state it as a known limitation that links [#281](https://github.com/63Klabs/cache-data/issues/281).
8. IF any finding affects a function that is Not opted in, THEN the finding SHALL block the v1.4.2 release and reopen PLAN.md.
9. THE agent SHALL NOT mark the checklist complete; the user records the results.

### Requirement 14: Validation

**User Story:** As the maintainer, I want the full suite to pass before this change is committed, so that the npm publish pipeline is not blocked.

Traces to: `test-requirements.md`, `test-execution-monitoring.md`, AGENTS.md 13.2.

#### Acceptance Criteria

1. WHEN the change is complete, THE Implementation SHALL pass `npm test` with exit code 0.
2. WHEN the change is complete, THE Implementation SHALL pass `npm run test:types`.
3. WHEN the documentation tests run with `npm test -- test/documentation/`, they SHALL pass.
4. WHEN a new or changed test file is run alone with `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`, it SHALL pass.
5. WHEN the property tests of this feature run under three different `FC_SEED` values, they SHALL pass each time.
6. WHEN a test run ends, no Jest process SHALL be left running (`ps aux | grep -E "jest" | grep -v grep`).
7. WHEN the change is complete, `git status` SHALL show changes only under `src/lib/tools/`, `src/lib/utils/`, `types/`, `docs/features/tools/`, `test/`, `CHANGELOG.md` and this spec directory.

## Correctness properties

These properties are tested with fast-check (Requirement 12, criteria 12 and 22 to 25).

**Property 1: Enablement truth table.** For every Master flag value in {unset, truthy, `false`}, every Capability flag value in {unset, truthy, `false`} and every Importable value in {`true`, `false`} (18 combinations), `isCapabilityEnabled(parseEnvFlag(master), parseEnvFlag(capability), importable)` is `true` if and only if `importable` is `true`, the Master flag is not `false`, the Capability flag is not `false`, and the Master flag or the Capability flag is truthy. Truthy values are drawn from strings that `parseEnvFlag()` maps to `true`, and `false` values from case variants of `0`, `false` and `no`. Validates Requirement 3, criteria 1 to 3.

**Property 2: Not opted in is a no-op.** For every assignment of the four Powertools flags in which no flag is truthy, or the Master flag is `false`, a fresh `initPowertools()` (after `resetForTesting()`) returns `{ tracer: false, logger: false, metrics: false }`, leaves `getActiveTracingProvider()`, `getLoggerBridge()` and `getMetricsHelper()` returning `null`, and writes nothing to `console`. Validates Requirement 2, criteria 2 to 6, and Requirement 9, criterion 1.

## Out of scope

- Spin-off 8a, tracer subsegment mis-nesting under concurrency in `PowertoolsTracerProvider` (R2): [#281](https://github.com/63Klabs/cache-data/issues/281) (D8).
- Spin-off 8b, one EMF document per operation instead of per invocation (O4): [#282](https://github.com/63Klabs/cache-data/issues/282) (D8).
- Spin-off 8c, `ColdStart` recorded only on the endpoint path and the unused `MetricsHelper.markWarm()` (O6): [#283](https://github.com/63Klabs/cache-data/issues/283) (D8).
- A code fix for duplicate HTTP subsegments if R1 finds them. That goes to a new spin-off (step 10).
- A public init function. `initPowertools()` stays private (D1, D3).
- Editing the released 1.3.15 spec, including task 8.1 marked done without code (O7).
- Editing any v1.4.2 CHANGELOG entry other than the last sentence of the #275 entry (Requirement 11, criterion 13).
- Sanitizing the message string passed to `DebugAndLog`, which stays as it is on both paths (PLAN.md Section 4.1).
- Infrastructure, IAM and template changes (PLAN.md Sections 4.1 and 4.3).

## Traceability

| Plan item | Requirements |
|-----------|--------------|
| D1 opt-in by environment variable | 2, 3, 9 |
| D2 (revised) PATCH in v1.4.2, departure from AGENTS.md 2.2 stated per entry | 1, 9, 11 |
| D3 frozen `tools.PowertoolsInit` with `getState` only | 4 |
| D4 context from `ClientRequest` and `DebugAndLog.addLambdaContext()` | 5 |
| D5 Logger `logLevel: "DEBUG"` | 6 |
| D6 one `console.info` summary line | 8 |
| D7 test-stage verification of R1 to R3 | 10 (criteria 6, 7, 16), 13 |
| D8 spin-offs #281, #282, #283 | Out of scope, 13 (criterion 7) |
| D9 (revised) no wait and no rename; version lookup before implementation and in the final task | 1, 11 |
| Step 1 start-up at module load | 2, 3 |
| Step 2 State API and types | 4 |
| Step 3 Lambda context | 5 |
| Step 4 Logger level | 6 |
| Step 5 empty flush | 7 |
| Step 6 start-up output | 8 |
| Step 7 docs | 10 |
| Step 8 CHANGELOG | 11 |
| Step 9 tests | 12, Correctness properties |
| Step 10 runtime verification | 13 |
| Section 4.2 backward compatibility | 9 |

<!-- spec-it-safe:reviewed v1
Requirements already hardened by Specification Hardening Engine, as hashes of their text.
A re-run hardens only requirements whose hash is missing here.
0a2ede60ab99 b682e0e0f942 9719b0211a27 d8b18ccdc769 5eeae6ac46d7 8d496654fb8f bb2d68c8f1d4 2a5422dca208
5b731e45726f 43b939d23c41 3549cf457200 27b5e6d55883 1f6feaa78634 b788186b0db3 fb7491bef4d8 1516fc3fa7f1
42b03159a54f e0df3ad45614 919e38f806c6 1ae604cc9700 adae6e20b83e c115d3a8249c dbb2f7be4c68 30ade09ab1f8
8c8d8e507228 7f28a6b201a0 7fed83192c3e f143c38be89a 3fcdb8a20c3f a8b50d99ae16 04efc1f9fd1f c7ce44e3b342
e9755a47db0c c5636c7e6035 067e5dda5bb9 64ac2b7595f5 e7bce8c54e6b 6628da23acea ae61db4fd235 3370c63a326c
bcd21e5bd946 bea95738be28 4fa12346bc4c 5f06712bd4ed 1bc97bd08e99 f72681c9d84c 118fe821d9b2 d43b6d06ee66
3479bdca5d2b 14b67254a6fa 04ccb0a2ca04 221179d39d51 8be1e2843da2 04142b729e9c 27522c0ea948 522a4b6b612a
918c8b8dcbf6 ff14535c5f4b 0a6fd7129fdc fa9b0c54a78a 0dc406fef700 3f5844f85834 57e6fb649d4e d25cadc2857e
ea5cdd200cc6 356532aa6ece c99fe309a156 7fe5e71afd11 36167c86ccde b94de8882409 333b0c263c64 35d085d821bb
93397d81da18 4e81822b1a42 3b4b76a18796 da91f182c8aa 2493388a5b27 fa86d2a88f8f c98225f9bba8 258c6dd0e547
c774bff536bf 9cb3e2e9b7da e900af06bf57 91118e5580a0 19993e0f2051 6e6f9d6a06be b2519abb06bc acc0eeb8c092
b544ba791f04 20b295aa59fa e7955a443b24 3f6ead0c08d1 83eadf3dbae5 595b035946f7 5543045234d3 9f8c3bd36048
2dc2f7ca6c74 b1cc4f24c029 5b8fbfaee098 83ff1a65c0d8 3690cfb9e6a6
-->
