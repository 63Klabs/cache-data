# Powertools integration never starts: the package does not call initPowertools(), and documented state and context APIs are unreachable

> **Status**: Locked on 2026-12-12. D2 and D9 were revised by the user after locking.
> **Issue**: [ISSUE.md](ISSUE.md) ([#278](https://github.com/63Klabs/cache-data/issues/278))
> **Reviewed against**: `dev` at `6b4bec8` on 2026-12-12. The working tree is clean apart from this spec directory. `package.json` is `1.4.2` and `CHANGELOG.md` has `## v1.4.2 (unreleased)`, so the version check passes. The dependency, #275 (`1-4-2-debugandlog-objects-bypass-sanitize-on-the`), is implemented: all 26 tasks are checked and its CHANGELOG entry is in the v1.4.2 section.
> **Target release**: v1.4.2, shipped in the v1.4.2 PATCH release (D2). It follows the release's documented departure from AGENTS.md section 2.2. The spec stays in this directory (D9).

## 1. Summary

The Powertools integration added in v1.3.15 is dead code. Nothing in `src/` calls `initPowertools()`, so the logger bridge, the Powertools tracer provider and the EMF metrics helper are never created. The docs page and the released v1.3.15 CHANGELOG entry say that the integration starts on its own when the packages or the Lambda layer are present, and they show a `tools.PowertoolsInit.getState()` call that throws. Today no application gets the integration unless it deep-requires a private module.

Reading the code also showed that starting the integration as written would cause new problems. DEBUG and DIAG lines would be dropped by the Powertools Logger. Every `Response.finalize()` would write a Powertools warning line. Existing X-Ray users who have no Powertools packages would get new subsegments. A `Tracer provider selected: none` line would be written on every cold start of every function.

The fix, shipped in the v1.4.2 PATCH release (D2):
- Start the integration at module load only when the application opts in with `CACHE_DATA_POWERTOOLS=true` or a per-capability `=true`.
- Export `tools.PowertoolsInit.getState()`.
- Pass the Lambda context in from `ClientRequest` and from a new `DebugAndLog.addLambdaContext(context)`.
- Make `DebugAndLog`'s level the only log filter.
- Stop the empty-flush warning.
- Write one start-up line, and only when opted in.
- Rewrite the docs page after a test-stage verification.

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | Nothing in `src/` calls `initPowertools()` | **Confirmed** | `grep` finds only the definition (`src/lib/tools/PowertoolsInit.js:336`) and the export (`:544`). `git log -S initPowertools -- src/lib/tools/index.js src/index.js` returns no commits, so it was never added and later removed |
| 2 | `tools/index.js` imports only `flushMetrics` | **Confirmed** | `src/lib/tools/index.js:39`, exported at `:640` |
| 3 | JSDoc says "Called from tools/index.js at module load time" | **Confirmed** | `src/lib/tools/PowertoolsInit.js:319` |
| 4 | The 1.3.15 spec planned the call | **Confirmed**, and the task is marked done | `.kiro/specs/1-3-15-powertools-integration/design.md:76` (sequence diagram), `recommendations.md:276` (locked answer "Automatically at module load"), `requirements.md` Requirement 13. `tasks.md:232` marks 8.1 "Wire initPowertools() into tools/index.js module load" as `[x]`, but commit `2b1e257` added only the `flushMetrics` import |
| 5 | With the packages installed, `DebugAndLog` writes plain console output, `getActiveTracingProvider()` returns `null`, no EMF is emitted | **Confirmed by local probe** | Loading `src/index.js` with the devDependency packages installed (v2.36.0): `getState()` is `{tracer:false,logger:false,metrics:false}` and the provider is `null`. `DebugAndLog.writeLog()` only uses the bridge when `getLoggerBridge()` returns one (`src/lib/tools/DebugAndLog.class.js:441-443`) |
| 6 | `tools.PowertoolsInit.getState()` throws | **Confirmed** | `typeof tools.PowertoolsInit` is `undefined` (probe). Shown at `docs/features/tools/powertools-integration.md:244` and `:307`, and in the released v1.3.15 entry (`CHANGELOG.md:246`) |
| 7 | `LoggerBridge.addContext()` has no reachable caller | **Confirmed** | Defined in `src/lib/utils/LoggerBridge.js` (`addContext`), no caller in `src/`. The docs table claims Lambda context in logs (`powertools-integration.md:59`) |
| 8 | Auto-start changes log format, tracer provider and starts billed EMF metrics | **Confirmed**, and the change is wider than stated | See Section 4.3 and observations O1 to O4 in Section 5 |
| 9 | Auto-start is MAJOR under AGENTS.md 2.2; opt-in could be MINOR | **Confirmed** as a reading of AGENTS.md 2.2 ("Changed default behaviors: MAJOR", "New optional parameters with defaults: MINOR") | Opt-in was chosen (D1). It ships in the v1.4.2 PATCH release, and each CHANGELOG entry states the departure from AGENTS.md 2.2 (D2) |
| 10 | `initTracer()` writes a `console.warn` on every cold start, including "none" | **Confirmed** | `src/lib/tools/PowertoolsInit.js:186-226`. Logger and metrics write one more line each (`:248`, `:306`). Replaced by one line when opted in (D6) |
| 11 | Depends on #275 | **Confirmed, and resolved** | `DebugAndLog.writeLog()` now sanitizes `details` before `bridge.log()` (`src/lib/tools/DebugAndLog.class.js:479-488`). The probe showed `{"password":"**********"}` in the Powertools output |

**Runtime verification.** These are checked in a test-stage Lambda that the user runs before v1.4.2 is released (D7). Results go into the docs. Section 6 step 10 says how a defect found here is handled.

- **R1.** HTTP capture with both `CacheData_AWSXRayOn=true` and the Powertools Tracer. `AWS.classes.js:636-639` patches `http`/`https` at its module load, and the Powertools `Tracer` constructor patches them again when tracing is enabled (`node_modules/@aws-lambda-powertools/tracer/lib/cjs/Tracer.js:177-180`). Both use the same `aws-xray-sdk-core` 3.12.0. The SDK skips a request that already carries `X-Amzn-Trace-Id` (`aws-xray-sdk-core/dist/lib/patchers/http_p.js:73-75`), so duplicate subsegments are unlikely, but the docs claim "No double-instrumentation occurs" (`powertools-integration.md:194`). Check: one outbound HTTPS call in a Lambda with Active tracing, both settings on; count subsegments per call in the trace.
- **R2.** Subsegment nesting with the Powertools Tracer when several cache reads run concurrently. `PowertoolsTracerProvider.openSubsegment()` calls `tracer.setSegment(subsegment)` (`src/lib/utils/TracingProvider.js:277-278`) and `closeSubsegment()` restores `subsegment.parent` (`:295`). Under `Promise.all`, a second subsegment may be parented to the first. Check: two parallel `CacheableDataAccess.getData()` calls in one invocation; inspect the trace tree. A fix, if needed, is spin-off 8a ([#281](https://github.com/63Klabs/cache-data/issues/281)).
- **R3.** Cold-start output and cost in a real function: the lines written at init, the EMF documents per invocation, and the custom metrics that appear in CloudWatch.

## 3. Current state

**Module wiring.** `src/index.js` loads `tools/index.js`, which loads `AWS.classes.js` first. `AWS.classes.js` reads `CacheData_AWSXRayOn`/`CACHE_DATA_AWS_X_RAY_ON` at load (`USE_XRAY`) and patches HTTP when it is on (`:636-639`). `PowertoolsInit.js` is loaded by `tools/index.js:39` (for `flushMetrics`), by `Response.class.js:9`, and lazily by `DebugAndLog`, `AWS.classes.js:64-74`, `dao-cache.js:30-40` and `dao-endpoint.js:59-69`. Every consumer reads state through getters that return `null` until init runs, so nothing breaks when init never runs. That is why the missing call went unnoticed.

**What `initPowertools()` does when called** (`PowertoolsInit.js:336-380`):
1. Parses the four `CACHE_DATA_POWERTOOLS*` flags. Unset means "auto-detect" (`isCapabilityEnabled`, `:107-114`).
2. `require()`s each of the three packages.
3. Always runs `initTracer()`, which selects `PowertoolsTracerProvider`, else `RawXRayProvider` when X-Ray env is on, else `NoOpTracingProvider`, and logs the choice.
4. Creates `LoggerBridge` and `MetricsHelper` when enabled.

**Consumers once a provider exists.**
- `AWS.classes.js:91-104`: `instrumentClient()` uses the provider instead of the direct `AWSXRay` path.
- `dao-cache.js:794-1026` and `dao-endpoint.js:300-387`: open `cache-read`, `cache-write` and `endpoint-request` subsegments and record metrics.
- `DebugAndLog.writeLog()` (`:441-490`): applies its own level filter, sanitizes, then calls `bridge.log()`.
- `Response.finalize()` (`Response.class.js:1120`): calls `flushMetrics()`.
- `ClientRequest` stores the Lambda `context` it is given (`ClientRequest.class.js:479-485`) but passes it to nothing.

**Why it is this way.** The 1.3.15 design chose automatic start "like current X-Ray, zero user code needed" (`recommendations.md:272-276`). The #275 plan kept start-up out of scope on purpose and filed this issue (`1-4-2-debugandlog-objects-bypass-sanitize-on-the/PLAN.md` D7, D8). It added the docs note at `powertools-integration.md:3` ("In v1.3.15 through v1.4.2 … does not start the Powertools integration on its own"), and its CHANGELOG entry says the package "does not start it on its own" (`CHANGELOG.md:25`). This change ships in v1.4.2 (D2), so the page rewrite removes the note, and the final task edits the last sentence of the #275 entry, which says the page has the note. The entry's "Affects v1.3.15 through v1.4.1" range and its statement that the package "does not start it on its own" stay true for those versions.

**Atlantis usage.** A search of the indexed Atlantis repositories (starters at v0.0.48 and earlier, templates v0.0.47) found Powertools only in the cache-data docs. No indexed starter adds the layer or sets `CACHE_DATA_POWERTOOLS*`. External consumers are unknown.

## 4. Review

### 4.1 Security

- **Logged objects.** #275 closed the main exposure: `details` is sanitized in the same mode as console output (probe confirmed Full mode in production, Tail in `DEV`). The message string is still not sanitized, which is the same as the console path and is documented.
- **Lambda context.** `Logger.addContext()` adds the function name, ARN (which contains the account ID), memory size, version, request ID and cold-start flag. These already appear in Lambda's own log lines, so nothing new is exposed. The forensic risk is a **stale request ID**. Powertools keeps the last context until it is replaced, so an invocation that does not refresh it logs the previous invocation's `function_request_id`. `ClientRequest` refreshes it on every request (D4). Handlers that do not use `ClientRequest` are told to call `DebugAndLog.addLambdaContext(context)` at the start of each invocation.
- **Traces.** Enabling the Powertools Tracer adds automatic capture of AWS SDK calls and outbound HTTP. The X-Ray SDK strips query strings from captured URLs (`aws-xray-sdk-core/dist/lib/segments/attributes/remote_request_data.js:16`), but host and path are kept, and paths can carry IDs. The docs say this, the way `api-request-xray.md:215` already does for data the SDK captures.
- **Metrics.** Dimension values are fixed strings (`operation`, `service`). No request data reaches EMF.
- **Fail-safe.** `initPowertools()` never throws (`:375-377`). Every bridge method swallows errors. With opt-in (D1), an unset environment fails closed: nothing starts. `addLambdaContext()` never throws.
- **IAM.** No change. EMF goes to stdout. X-Ray needs `xray:PutTraceSegments` and `xray:PutTelemetryRecords`, which Lambda Active tracing already requires.
- **Disclosure.** This is a functional defect, not an exploitable weakness. ISSUE.md and this plan can be published as they are.

### 4.2 Software engineering

- **Backward compatibility.** With opt-in, a function that sets no `CACHE_DATA_POWERTOOLS*` variable to a truthy value behaves exactly as it does without this change: no import attempts, no provider, no output. New exports (`tools.PowertoolsInit`, `DebugAndLog.addLambdaContext()`) are additive. MINOR-class under AGENTS.md 2.2, shipped as a PATCH in v1.4.2 as the release's other MINOR-class entries are (D2).
- **The env-var contract changes meaning.** Docs say unset means "auto-detect" (`powertools-integration.md:97-100`). That never worked, so no user depends on it. A user who already set `CACHE_DATA_POWERTOOLS=true` gets the integration they asked for. `false` keeps its meaning.
- **Log-level mismatch (O1).** `LoggerBridge` creates `new Logger({ serviceName })` (`LoggerBridge.js:85`) with no `logLevel`. Powertools then uses `POWERTOOLS_LOG_LEVEL`, else `LOG_LEVEL` if it is a Powertools level name, else `INFO` (`node_modules/@aws-lambda-powertools/logger/lib/cjs/Logger.js:923-958`). The package's usual setting is numeric (`CACHE_DATA_LOG_LEVEL=5`), so Powertools stays at `INFO`. Probe, with `CACHE_DATA_ENV=DEV` and `CACHE_DATA_LOG_LEVEL=5`: `DebugAndLog.debug()` passed DebugAndLog's filter and was dropped by Powertools. It appeared only after `POWERTOOLS_LOG_LEVEL=DEBUG` was added. Fixed by D5.
- **Empty flush warning (O2).** `MetricsHelper._emit()` publishes after every metric (`MetricsHelper.js:351`), so the store is almost always empty when `flushMetrics()` runs. Powertools then logs "No application metrics to publish…" (`node_modules/@aws-lambda-powertools/metrics/lib/cjs/Metrics.js:536-538`). Probe confirmed the line. `Metrics.hasStoredMetrics()` is public (`Metrics.d.ts:331`), so a guard is a one-line fix.
- **State export.** Exporting the whole `PowertoolsInit` module would expose `TestHarness` and `initPowertools`, which the test-harness steering forbids. `tools.PowertoolsInit` is a frozen object with only `getState` (D3).
- **Separation of concerns.** `ClientRequest` calls `DebugAndLog.addLambdaContext()`, not `LoggerBridge` or `PowertoolsInit`, so the request class knows nothing about Powertools. `DebugAndLog` reaches the bridge through its existing lazy getter (`DebugAndLog.class.js:13-24`).
- **Types.** `types/lib/tools/index.d.ts` declares neither `flushMetrics` nor `PowertoolsInit`, although `flushMetrics` has been exported since v1.3.15. Both are added, with `DebugAndLog.addLambdaContext()`.
- **Circularity.** `PowertoolsInit.js` requires only `src/lib/utils/*` (`:22-24`). Calling it at the end of `tools/index.js` adds no cycle. The start-up line is written with `console`, not `DebugAndLog` (D6), so no new import is added.
- **Tests that encode current semantics.** `test/powertools/unit/powertools-init-tests.jest.mjs:114` (`isCapabilityEnabled(null, null, true)` is `true`) and `test/powertools/property/capability-enablement-property-tests.jest.mjs` Property 3.3 ("returns isImportable when neither flag is false") change. `test/powertools/integration/backwards-compatibility-tests.jest.mjs` runs with `CACHE_DATA_POWERTOOLS=false` and stays valid. There are 140 direct `initPowertools()` calls across the Powertools tests. They call it explicitly, so they do not depend on module-load wiring, but those that rely on unset-means-enabled must set an opt-in flag. `test/tools/fixtures/aws-classes-child.cjs:328-352` swaps `powertoolsState.tracer.instance` and must keep working. Three tests pin the exact list of `tools` exports and must add `PowertoolsInit`: `test/config/property/node-support-export-surface-property-tests.jest.mjs` (with its snapshot), `test/request/ingress/unit/ingress-not-exported-tests.jest.mjs` and `test/cache/time-utils/unit/time-utils-source-and-dependency-tests.jest.mjs`. These were found while writing `requirements.md`.
- **New tests needed.**
  - Module-load wiring in a subprocess, with and without opt-in, packages present.
  - The 18-combination enablement truth table (3 master values × 3 capability values × importable or not) under the new rule, as a property test.
  - The state export: frozen, `getState` only.
  - Context pass-through from `ClientRequest` and from `addLambdaContext()`, including `null`, `undefined` and non-object context.
  - The logger level.
  - The flush guard.
  - No start-up output and no Powertools module loaded when not opted in.

### 4.3 Cloud engineering

- **Topology.** All changes are inside the Lambda runtime: stdout (JSON logs and EMF), the X-Ray daemon (subsegments), and global `http`/`https` patching by the Tracer constructor at module load. No infrastructure is created.
- **Who is affected.** Only functions that set an opt-in flag. A function that already uses Powertools for its own code and opts in gets a second `Tracer` and patching pass. It also gets a second `Logger` writing JSON under service `@63klabs/cache-data` unless `POWERTOOLS_SERVICE_NAME` is set, and EMF metrics under the namespace `@63klabs/cache-data` by default.
- **Existing X-Ray users without Powertools.** Unconditional init would select `RawXRayProvider` for `CacheData_AWSXRayOn=true` (`PowertoolsInit.js:216-218`), and `dao-cache` and `dao-endpoint` would add `cache-read`, `cache-write` and `endpoint-request` subsegments (O3). With opt-in the provider stays `null` unless the user opts in, so `AWS.classes.js` keeps its current path. A user who opts in with no Powertools Tracer installed and X-Ray env on gets `RawXRayProvider` and these subsegments. The docs state this.
- **Cost.** EMF metrics are billed as CloudWatch custom metrics, one per metric name and dimension set. `MetricsHelper` defines 7 metric names. Each is published with `service` and `operation` dimensions, per namespace. Every cache read, cache write and endpoint call also writes its own EMF log line (O4, spin-off 8b), which adds CloudWatch Logs ingestion. Pricing was not checked for this plan, so no figures are given. R3 measures the actual output.
- **Cold start.** No `require()` of a Powertools package happens unless a flag opts in.
- **Stages.** The flags are environment variables, so they can differ per stage. The docs recommend the same setting in every stage, as the v1.4.2 sanitize-label entry does.
- **Rollout and rollback.** Rollback is removing the variable, or setting `CACHE_DATA_POWERTOOLS=false`.

## 5. Gaps and observations

- **O1.** The Powertools Logger level does not follow `DebugAndLog`'s level. Fixed by D5.
- **O2.** `flushMetrics()` writes a Powertools warning on every call because the store is empty. Fixed in this spec.
- **O3.** Unconditional init changes tracing for X-Ray users with no Powertools packages. Avoided by D1.
- **O4.** One EMF document per operation instead of one per invocation. Spin-off 8b, [#282](https://github.com/63Klabs/cache-data/issues/282) (D8).
- **O5.** The docs page has further claims that are wrong or unverified: "No double-instrumentation occurs" (`:194`, R1), "Existing log level filtering is preserved" (`:172`, O1, true after D5), and "behaves identically to v1.3.14" (`:280`), which holds only when the integration is off. The log-level table omits `LOG`. All are corrected in the rewrite.
- **O6.** `MetricsHelper.markWarm()` has no caller, and the `ColdStart` metric is recorded only on the endpoint path (`dao-endpoint.js:303-311`), so a function that only reads cache never records it. Spin-off 8c, [#283](https://github.com/63Klabs/cache-data/issues/283) (D8).
- **O7.** Task 8.1 of the 1.3.15 spec is marked done without the code. Note only: released specs are history and are not edited.
- **v1.4.2 text.** The docs rewrite removes the note at `powertools-integration.md:3`. The last sentence of the #275 CHANGELOG entry (`CHANGELOG.md:25`) says the page has that note, so the final task edits that sentence. It keeps the entry's spec link, issue reference and "Affects v1.3.15 through v1.4.1" range, as "Editing existing unreleased entries" in `changelog-convention-package.md` allows.
- **Docs to update.**
  - `docs/features/tools/powertools-integration.md`: the whole page.
  - `docs/features/tools/README.md:524`: the Powertools sentence, plus a short entry for `DebugAndLog.addLambdaContext()` in the `DebugAndLog` section.
  - JSDoc: `PowertoolsInit.js` (`:319`), the `LoggerBridge.js` header, the `ClientRequest` constructor, and the new `DebugAndLog.addLambdaContext()`.
  - `types/lib/tools/index.d.ts`.

## 6. Proposed approach

Implementation starts after the version lookup of `changelog-convention-package.md` confirms that `package.json` is `1.4.2` and `## v1.4.2` is still `(unreleased)`. The spec stays in this directory, and the lookup runs again in the final task (D9).

1. **Opt-in start-up at module load.** At the end of `src/lib/tools/index.js`, after every `require`, call `initPowertools()` once.
   - **Early return.** `initPowertools()` returns `{tracer:false, logger:false, metrics:false}` with no `require()`, no provider selection and no output unless at least one of `CACHE_DATA_POWERTOOLS`, `CACHE_DATA_POWERTOOLS_TRACER`, `CACHE_DATA_POWERTOOLS_LOGGER` or `CACHE_DATA_POWERTOOLS_METRICS` parses as truthy and `CACHE_DATA_POWERTOOLS` is not `false`.
   - **Enablement rule.** A capability is enabled when all of these hold: its package can be imported, `CACHE_DATA_POWERTOOLS` is not `false`, its own flag is not `false`, and either `CACHE_DATA_POWERTOOLS` or its own flag is truthy.
   - **Tracer selection.** It runs only on the opted-in path, with the existing precedence (Powertools Tracer, else raw X-Ray when X-Ray env is on, else none). It runs whenever any capability is opted in, so an opted-in function has one defined provider.
   - **Not opted in.** The tracer provider stays `null`, so `AWS.classes.js` and `ApiRequest` keep their current X-Ray behavior.
   - **Unchanged.** `parseEnvFlag()`, the initialization guard and the never-throw contract stay as they are.
2. **State API.** `tools.PowertoolsInit` is exported as `Object.freeze({ getState })`. `initPowertools`, `TestHarness` and the other getters stay private. `getState()` returns the same `{tracer, logger, metrics}` booleans. `PowertoolsInit` and `flushMetrics` are declared in `types/lib/tools/index.d.ts`.
3. **Lambda context.**
   - **New method.** `DebugAndLog.addLambdaContext(context)`, a public static method. When the logger bridge is active and `context` is a non-null object, it calls `LoggerBridge.addContext(context)`. Otherwise it does nothing. It never throws and returns `void`.
   - **`ClientRequest`.** The constructor calls `DebugAndLog.addLambdaContext(context)`. With the logger off this does nothing, so `ClientRequest` behaves as before.
   - **Types and docs.** The method gets complete JSDoc, a type declaration and a docs entry.
4. **Logger level.** `LoggerBridge` constructs the Powertools `Logger` with `logLevel: "DEBUG"`, so `DebugAndLog`'s filter is the only filter. Lambda Advanced Logging Controls still take precedence inside Powertools (`Logger.js:693-704`), as they do for `DebugAndLog`, which reads `AWS_LAMBDA_LOG_LEVEL`.
5. **Empty flush.** `MetricsHelper.flush()` calls `publishStoredMetrics()` only when `hasStoredMetrics()` is true.
6. **Start-up output.**
   - **Lines removed.** The per-capability `console.warn` lines in `initTracer()`, `initLogger()` and `initMetrics()`.
   - **One summary line.** On the opted-in path, after initialization, write one line with `console.info`: `[PowertoolsInit] tracer=<provider name> logger=<on|off> metrics=<on|off>`.
   - **Warnings kept.** Failure and fallback warnings (construction failures, invalid namespace, `initPowertools failed`) stay as `console.warn`.
   - **Not opted in.** Nothing is written.
7. **Docs.**
   - **Page rewrite.** Rewrite `powertools-integration.md` around opt-in, and remove the note at the top of the page. The rewrite covers:
     - installation followed by the opt-in variable;
     - the environment-variable table with the new rule;
     - the log-level section, with the `LOG` row and the D5 behavior;
     - the tracer-precedence section, with the R1 result and the opted-in `RawXRayProvider` case;
     - a Lambda context section covering `ClientRequest` and `DebugAndLog.addLambdaContext()`, and the stale-context advice;
     - a trace-data note (host and path kept, query string stripped);
     - a metrics cost section (metric names, dimensions, one log line per operation);
     - the backwards-compatibility section;
     - `tools.PowertoolsInit.getState()` in the programmatic-access and troubleshooting sections.
   - **Other docs.** Update `docs/features/tools/README.md:524`, the `initPowertools()` JSDoc and the `LoggerBridge` header.
8. **CHANGELOG**, under `## v1.4.2 (unreleased)`:
   - **Added**: the opt-in start-up, `tools.PowertoolsInit.getState()`, `DebugAndLog.addLambdaContext()` and Lambda context from `ClientRequest`.
   - **Fixed**:
     - the released v1.3.15 claims that the integration starts on its own and that `tools.PowertoolsInit.getState()` exists, stated as a correction, since released sections are not edited;
     - the dropped DEBUG and DIAG lines;
     - the empty-flush warning;
     - the missing `flushMetrics` type.
   - **Changed**: the meaning of an unset `CACHE_DATA_POWERTOOLS*`, from documented auto-detect to off.
   - Each entry ends with the spec link (this directory) and [#278](https://github.com/63Klabs/cache-data/issues/278).
   - Each entry carries the sub-bullet of the release's other entries that states the PATCH departure from AGENTS.md section 2.2 (D2).
   - The last sentence of the #275 entry, which says the page has a note, is edited so it no longer says so. Its spec link, issue reference and "Affects v1.3.15 through v1.4.1" range stay.
9. **Tests.** Update the two enablement tests and any `initPowertools()` test that relies on unset-means-enabled. Add the new tests listed in Section 4.2. Subprocess tests call `node` directly with `execFileSync`, as `backwards-compatibility-tests.jest.mjs` does, with timeouts. Property tests omit `seed` and follow the generator-precondition rules in `.kiro/steering/test-execution-monitoring.md`.
10. **Runtime verification.** `tasks.md` includes a checklist for the user to run in a test-stage Lambda before v1.4.2 is released. The checklist covers Active tracing, the layer or packages, both X-Ray settings, two parallel cache reads and one endpoint call, and it records R1 to R3. The docs are finalized with the results.
    - If R1 shows duplicate HTTP subsegments, the docs advise one setting or the other. A code fix goes to a new spin-off, not this spec.
    - If R2 shows mis-nesting, the docs state it as a known limitation that points to [#281](https://github.com/63Klabs/cache-data/issues/281).
    - A finding that affects a function that is not opted in would contradict D1. It blocks release and reopens this plan.

## 7. Related improvements

| Item | Class (Include / Spin off / Note) | Rationale | Effort | Risk |
|------|-----------------------------------|-----------|--------|------|
| Guard `MetricsHelper.flush()` with `hasStoredMetrics()` (O2) | Include | Otherwise every `Response.finalize()` writes a warning once metrics start | S | L |
| Declare `flushMetrics`, `PowertoolsInit` and `DebugAndLog.addLambdaContext()` in `types/lib/tools/index.d.ts` | Include | `flushMetrics` has been missing from the types since v1.3.15; the new exports need declarations | S | L |
| Fix `initPowertools()` JSDoc and the `LoggerBridge` header | Include | Required by the issue; keeps the JSDoc accurate | S | L |
| Docs note on trace data captured by the Tracer (host and path kept, query string stripped) | Include | Users enabling the Tracer should know what reaches X-Ray | S | L |
| 8a. `PowertoolsTracerProvider` `setSegment` mis-nesting under concurrency (R2) | Spin off: filed as [#281](https://github.com/63Klabs/cache-data/issues/281) (D8) | Separate tracing defect; needs its own design (for example `captureAsyncFunc`) | M | M |
| 8b. One EMF document per operation instead of per invocation (O4) | Spin off: filed as [#282](https://github.com/63Klabs/cache-data/issues/282) (D8) | Log volume and cost. Changing it alters when metrics appear, which is a separate decision | M | M |
| 8c. `ColdStart` only on the endpoint path; `markWarm()` unused (O6) | Spin off: filed as [#283](https://github.com/63Klabs/cache-data/issues/283) (D8) | Metric accuracy; independent of start-up | S | L |
| Task 8.1 of the 1.3.15 spec marked done without code (O7) | Note | Released spec history is not edited | – | – |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| v1.4.2's security fixes are delayed until this feature and its test-stage verification are done (D2) | The test-stage checklist (D7) is the only release blocker the user controls. All other tasks are local and run before it |
| The final task finds `## v1.4.2` dated, because v1.4.2 was released before this feature was done | D9: the version lookup runs before implementation and again in the final task, and stops and asks the user |
| Opted-in users get duplicate HTTP subsegments with X-Ray env also on (R1) | Test-stage verification (D7). Docs state the result; a code fix is a spin-off |
| A second Powertools `Logger` in a function that already has its own writes JSON lines with a different `service` | Docs recommend `POWERTOOLS_SERVICE_NAME`. Happens only when opted in |
| `logLevel: "DEBUG"` lets through DEBUG lines a user had silenced with `POWERTOOLS_LOG_LEVEL` for their own logger | Our `Logger` instance is separate. `DebugAndLog`'s level still filters, and ALC still applies. Documented |
| Stale Lambda context on invocations that skip `ClientRequest` and `addLambdaContext()` | `ClientRequest` refreshes it on every request. Docs tell other handlers to call `addLambdaContext()` at the start of each invocation |
| Metrics cost surprise | Opt-in. Docs list the 7 metric names, the dimensions and the per-operation log line, and show `CACHE_DATA_POWERTOOLS_METRICS=false` |
| Changing `isCapabilityEnabled` semantics breaks a hidden caller | It is private (`@private`) and reachable only through `TestHarness`. A `grep` of `src/` shows no other caller |
| Module-load call slows cold start for users who are not opted in | The early return happens before any `require()`. A subprocess test asserts that no Powertools module is loaded when not opted in |
| A `ClientRequest` built with a missing or odd `context` throws | `addLambdaContext()` checks for a non-null object and swallows errors. Unit tests cover `null`, `undefined` and non-object values |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| D1 (Q1: B) | Opt-in start-up by environment variable. Init runs at module load and does nothing unless `CACHE_DATA_POWERTOOLS` or a capability flag is truthy. `false` still disables | Matches the package's `CACHE_DATA_*` configuration pattern, changes nothing for users who do not ask, and avoids O3 |
| D2 (Q2: B, revised by the user) | Ship in v1.4.2 as a PATCH, as other v1.4.2 entries do, with the departure from AGENTS.md 2.2 stated in each CHANGELOG entry. Previously: ship as MINOR in v1.5.0, after v1.4.2 is released | The user decided to work in 1.4.2 and move nothing to 1.5. The release already ships MINOR-class changes as a PATCH with that departure stated per entry. Trade-off: v1.4.2's security fixes now wait for this feature and its test-stage verification (D7). The docs note is removed, so the last sentence of the #275 entry is edited |
| D3 (Q3: A) | Export `tools.PowertoolsInit` as a frozen object holding only `getState` | Makes the published example work with the smallest public surface; keeps `TestHarness` and `initPowertools` private |
| D4 (Q4: A) | Lambda context from `new ClientRequest(event, context)` automatically, plus `DebugAndLog.addLambdaContext(context)` | The Atlantis handler pattern gets fresh context with no code change; the method covers other handlers |
| D5 (Q5: A) | Construct the Powertools `Logger` with `logLevel: "DEBUG"` | One filter (`DebugAndLog`), one set of variables; ALC still applies |
| D6 (Q6: B) | One `console.info` summary line when opted in; failure warnings stay; nothing when not opted in | Confirms what started without noise for other users; no new import cycle |
| D7 (Q7: A) | The user runs the test-stage verification of R1 to R3 before v1.4.2 is released, using a checklist in `tasks.md` | Only a real Lambda can confirm the tracing and cost claims |
| D8 (Q8: 8a, 8b, 8c create) | File three separate issues: tracer subsegment nesting ([#281](https://github.com/63Klabs/cache-data/issues/281)), per-operation EMF documents ([#282](https://github.com/63Klabs/cache-data/issues/282)), `ColdStart` coverage and `markWarm()` ([#283](https://github.com/63Klabs/cache-data/issues/283)). Filed 2026-12-12, without the `approved for development` label | Each is separable from start-up and needs its own decisions |
| D9 (follows D2, revised by the user) | No wait and no rename. The spec stays in the `1-4-2-powertools-integration-never-starts-the-package` directory. The version lookup of `changelog-convention-package.md` runs before implementation and again in the final task | The spec-naming convention ties the directory to the version, and the CHANGELOG convention writes to the current version's section. Both are `1.4.2` |

## 10. Open questions and recommendations

No open questions.
