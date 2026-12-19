# Powertools metrics: ColdStart is recorded only on the endpoint path, and markWarm() is never called

> **Status**: Locked on 2026-12-18
> **Issue**: [ISSUE.md](ISSUE.md) ([#283](https://github.com/63Klabs/cache-data/issues/283)), spun off from [#278](https://github.com/63Klabs/cache-data/issues/278) as item 8c (O6, D8 of [that plan](../1-4-2-powertools-integration-never-starts-the-package/PLAN.md))
> **Reviewed against**: `dev` at `a63cee3` on 2026-12-18. `package.json` is `1.4.2` and `CHANGELOG.md` has `## v1.4.2 (unreleased)`, so the version check passes. The working tree has uncommitted edits by other specs to `CHANGELOG.md`, `TODO.md` and `docs/features/tools/powertools-integration.md`. Implementation must edit around them and must not revert them.
> **Dependency**: #278 (`1-4-2-powertools-integration-never-starts-the-package`) is implemented. 108 of its tasks are checked. The one open task, 16, is the user's test-stage verification checklist.
> **Manual verification**: [VERIFICATION.md](VERIFICATION.md) (D5)

## 1. Summary

When Powertools metrics are on, `ColdStart` is emitted only by `Endpoint.send()`, the first time it runs in the process, with `operation=endpoint-request`. A function that never calls an endpoint never emits it. A function whose first endpoint call comes on a later invocation emits it on a warm invocation. `MetricsHelper.markWarm()` has no caller.

No released version is affected for users who followed the documentation, because the package did not start the integration before v1.4.2 (#278). Only applications that required `PowertoolsInit` by its internal path and called `initPowertools()` themselves in v1.3.15 through v1.4.1 could have received the metric. So the metric's meaning and dimension can still be changed in v1.4.2 at almost no compatibility cost.

The fix: `initPowertools()` emits `ColdStart` once, during the Lambda Init phase, and only when `AWS_LAMBDA_INITIALIZATION_TYPE` is `on-demand`. The metric gets its own value, `operation=lambda-init`. The endpoint-path recording and the unused `markWarm()` are removed. A tester verifies it on a live test-stage function by following [VERIFICATION.md](VERIFICATION.md).

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | `dao-endpoint.js` records `ColdStart` on the first endpoint request in the container, under `operation=endpoint-request` | **Confirmed** | Module flag `_coldStartRecorded` at `src/lib/dao-endpoint.js:73`. Check and call inside `Endpoint.send()` at `:303-311`. `recordColdStart()` emits with `"endpoint-request"` at `src/lib/utils/MetricsHelper.js:278-286` |
| 2 | No other path records it | **Confirmed** | `grep recordColdStart src/` finds only `dao-endpoint.js:308` and the definition |
| 3 | A function without an endpoint call never records it; a first endpoint call on a later invocation records it on a warm invocation | **Confirmed** by reading | Follows from 1 and 2. The flag is per process and is not tied to any invocation boundary |
| 4 | `markWarm()` has no caller in `src/` | **Confirmed** | Defined at `MetricsHelper.js:297-299`. Called only by tests: `test/powertools/unit/metrics-helper-tests.jest.mjs:257-272, 382`, `test/powertools/integration/full-powertools-integration-tests.jest.mjs:447-461` |
| 5 | The docs list `ColdStart` as emitted on the "First invocation of Lambda instance" | **No longer true** | True when the issue was filed (2026-12-13 05:08Z). Commit `2723b8f` (2026-12-13 20:28Z, #278) changed the row to "First endpoint request of a Lambda instance" (`docs/features/tools/powertools-integration.md:374` in the working tree, `:346` at HEAD). The docs now describe the current behavior, which is the issue's fallback. The behavior is still the defect |
| 6 | It only matters once the integration starts, which #278 makes possible | **Confirmed**, with one caveat | `src/lib/tools/index.js:647` calls `initPowertools()` from v1.4.2. `git show v1.4.1:src/lib/tools/index.js` has no call. The package has no `exports` field (`package.json`), so a deep `require(".../PowertoolsInit.js").initPowertools()` was possible in v1.3.15 through v1.4.1. The #275 CHANGELOG entry already describes this group as "applications that start the Powertools integration themselves" |

Runtime verification:

- **V1.** On a live test-stage function, confirm that each new on-demand execution environment writes exactly one `ColdStart` EMF line with `operation=lambda-init` during Init, whether or not the handler uses any cache-data operation. Also confirm that endpoint calls no longer emit `ColdStart`, that provisioned-concurrency environments, metrics-off functions and functions that are not opted in emit none, and that the CloudWatch sum matches the number of new environments. The exact function setup, the conditions, what to look for and where to paste results are in [VERIFICATION.md](VERIFICATION.md) (D5). Run it after implementation and before the v1.4.2 release.

Local probe (read-only, 2026-12-18): with `CACHE_DATA_POWERTOOLS_METRICS=true` and `POWERTOOLS_SERVICE_NAME=verify-svc`, the current code writes `[PowertoolsInit] tracer=none logger=off metrics=on`, and `recordColdStart()` writes `{"_aws":{...,"CloudWatchMetrics":[{"Namespace":"verify-svc","Dimensions":[["service","operation"]],"Metrics":[{"Name":"ColdStart","Unit":"Count"}]}]},"service":"verify-svc","operation":"endpoint-request","ColdStart":1}`. VERIFICATION.md uses this shape, with `lambda-init` in place of `endpoint-request`.

## 3. Current state

- **Start-up.** `src/lib/tools/index.js:647` calls `initPowertools()` once at module load. On the opted-in path it creates one `MetricsHelper` in `initMetrics()` (`src/lib/tools/PowertoolsInit.js:356-374`), then writes the start-up line (`:441-493`). This code runs during the Lambda Init phase when the package is required at the top of the handler module, as the docs advise (`docs/lambda-optimization/README.md:82-96`).
- **Emission.** `MetricsHelper._emit()` sets the `operation` dimension, adds the metric and calls `publishStoredMetrics()` at once (`MetricsHelper.js:337-348`), so every recorded metric is its own EMF line. `flushMetrics()` (`PowertoolsInit.js:640-650`) only publishes leftovers. `Response.finalize()` calls it (`src/lib/tools/Response.class.js:1120`).
- **Per-invocation hooks.** The package has no hook that runs at the start or end of every invocation for every handler. `new ClientRequest(event, context)` calls `DebugAndLog.addLambdaContext(context)` (`ClientRequest.class.js:487`), and `Response.finalize()` calls `flushMetrics()`. Both run only for handlers that use those classes. The docs ask other handlers to call `addLambdaContext()` and `flushMetrics()` themselves.
- **Cold-start guards.** There are two: the module flag in `dao-endpoint.js:73` and `#coldStartRecorded` / `#coldStart` in `MetricsHelper` (`:109-110`). `markWarm()` sets `#coldStart = false`. Both came in `2b1e257` (#228, v1.3.15) with no recorded reason for `markWarm()` having no caller.
- **Powertools' own heuristic.** Installed `@aws-lambda-powertools/metrics` 2.36.0 has `captureColdStartMetric()`. It emits `ColdStart` in a separate single-metric document with the `service` dimension and, when a function name is known, `function_name`. Its `Utility.getColdStart()` returns `false` unless `AWS_LAMBDA_INITIALIZATION_TYPE` is `on-demand` (`node_modules/@aws-lambda-powertools/commons/lib/cjs/Utility.js:62-94`). Version 2.0.0, the lowest version the peer range `^2.0.0` allows, has no such check: its `getColdStart()` returns `true` once per instance ([unpkg 2.0.0 Utility.js](https://unpkg.com/@aws-lambda-powertools/commons@2.0.0/lib/cjs/Utility.js)). The package cannot rely on Powertools for that check.
- **Lambda behavior.** `AWS_LAMBDA_INITIALIZATION_TYPE` is immutable for the life of the environment. The provisioned-concurrency guide lists the values `on-demand` and `provisioned-concurrency` ([provisioned concurrency](https://docs.aws.amazon.com/lambda/latest/dg/provisioned-concurrency.html#pc-environment-variables)). Powertools 2.36 treats every other value as not a cold start. With provisioned concurrency or SnapStart, Init runs ahead of invocations. With on-demand concurrency, Lambda "might occasionally initialize execution environments ahead of invocation requests" ([execution environment, Init phase](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html#runtimes-lifecycle-ib)).

## 4. Review

### 4.1 Security

- No trust boundary is involved. The only new input is `AWS_LAMBDA_INITIALIZATION_TYPE`, a reserved variable set by Lambda. It is compared with a fixed string and never logged.
- The EMF line holds the metric name, value, namespace, `service` and `operation`. No request data, no PII, no secrets.
- Failure mode stays fail-safe: `_emit()` and `initPowertools()` already swallow and warn (`MetricsHelper.js:337-348`, `PowertoolsInit.js:488-491`). A metrics error cannot stop the package from loading.
- No IAM change. EMF needs only the log write permissions Lambda already has. The VERIFICATION.md test function needs only the basic Lambda execution role.
- Not a security weakness, so no disclosure handling is needed.

### 4.2 Software engineering

- **Correctness.** A per-request hook cannot tell which invocation is the first one, because the package does not see every invocation. Init-phase recording does not need to: module load happens once per runtime process. It also needs no endpoint, cache or `Response` call.
- **Fit.** The change stays inside `PowertoolsInit` and `MetricsHelper`, which already own start-up and metric emission. It removes metrics code from `dao-endpoint.js`, which AGENTS.md section 3.2 favors (no cross-cutting logic in the endpoint module).
- **Compatibility.** `MetricsHelper` is in `src/lib/utils/`, marked `@private`, and not exported (`src/lib/tools/index.js:640-642` exports only `flushMetrics` and a frozen `PowertoolsInit` holding `getState`). No TypeScript declaration mentions it. Removing `markWarm()` and changing `recordColdStart()` are not public API changes. The metric's dimension is observable output, handled by D3 and the CHANGELOG entry.
- **Tests that change.** `metrics-helper-tests.jest.mjs:224-272` (dimension and `markWarm`), `:381-382` and `:499` (no-throw lists), `full-powertools-integration-tests.jest.mjs:414-470, 508-514`, and `test/powertools/property/operation-dimension-property-tests.jest.mjs:10, 152-173` (asserts `endpoint-request`). Endpoint tests do not assert `ColdStart`.
- **Tests to add.** Init-phase emission with `AWS_LAMBDA_INITIALIZATION_TYPE=on-demand`. No emission for `provisioned-concurrency`, other values, unset, metrics off, and not opted in. Exactly one emission when `initPowertools()` is called again. No `ColdStart` from `Endpoint.send()`. Module-load tests need subprocess isolation or `TestHarness.resetForTesting()` with the variable set, as the #278 tests do. A property test over arbitrary `AWS_LAMBDA_INITIALIZATION_TYPE` strings: `ColdStart` is emitted if and only if the trimmed value is exactly `on-demand`.
- **Test-suite side effect.** Jest does not set `AWS_LAMBDA_INITIALIZATION_TYPE`, so existing opted-in tests write no extra EMF line.
- **Docs to update.** The `ColdStart` row and the "Viewing metrics" example in `docs/features/tools/powertools-integration.md`, the "Functions that already use Powertools" section (item 7b), and JSDoc in `MetricsHelper.js` (module header, `recordColdStart()`, removed `markWarm()`) and `PowertoolsInit.js` (`initPowertools()`).

### 4.3 Cloud engineering

- **Where it lands.** Compute only, in the Init phase of each execution environment. Init-phase stdout goes to the environment's log stream, and CloudWatch extracts EMF from any line in the log group. The data point carries the Init timestamp, not the first invocation's. For on-demand environments the gap is usually milliseconds.
- **Counting.** On-demand environments that Lambda initializes ahead of an invocation and never invokes would be counted (rare, by AWS's wording). An Init that times out and is retried at the first invocation would load the module twice and count twice. Both are edge cases. The first one is documented, the second one is noted as a risk.
- **Cost.** One custom metric per namespace and service either way (`ColdStart` with one dimension set). Functions that never call an endpoint start emitting it, which adds that one metric for them. One extra EMF log line per cold start. The optional provisioned-concurrency condition in VERIFICATION.md costs money while provisioned concurrency is configured, and its section ends with a cleanup step.
- **IaC, IAM, KMS.** None.
- **Stages.** Same behavior in every stage. Dashboards and alarms built on the pre-release `operation=endpoint-request` series would stop receiving data (D3).
- **Rollout and rollback.** Rollback is the existing switch: `CACHE_DATA_POWERTOOLS_METRICS=false` or `CACHE_DATA_POWERTOOLS=false`.

## 5. Gaps and observations

- The issue offers "or the docs describe what it actually counts". #278 already did that (claim 5). What is left is the behavior.
- The issue does not mention provisioned concurrency, SnapStart or proactive Init. D2 excludes every environment that is not `on-demand`.
- **Double counting with the user's own Powertools.** Docs advise setting `POWERTOOLS_SERVICE_NAME` so both use the same service (`powertools-integration.md`, "Functions that already use Powertools"). If the user also sets the same `POWERTOOLS_METRICS_NAMESPACE` and calls `captureColdStartMetric()` without `function_name`, a package `ColdStart` with only `service` as dimension would land in the same series and double the count. The `lambda-init` value (D3) keeps the two series apart.
- `test/powertools/helpers/mock-powertools.mjs:117` mocks `captureColdStartMetric` but nothing calls it. Note only.
- The CHANGELOG entry is a **Fixed** entry in `## v1.4.2 (unreleased)`. It states that the change affects only applications that started the integration themselves in v1.3.15 through v1.4.1, matching the wording of the #275 and #278 entries. That follows `changelog-convention-package.md`.
- **Unrecorded test-stage results.** The #278 test-stage task closed without recorded results (its tasks.md, task 17 deviation note). D5 puts this spec's manual checks in a file with a paste block per condition, so results are kept with the spec.

## 6. Proposed approach

1. **Record at start-up (D1).** In `initPowertools()`, on the opted-in path, after `initMetrics()` has created an active helper and after the start-up line is written, call `recordColdStart()` once. This runs at module load, which is the Init phase. It runs inside the existing `try`, so a failure warns and never stops the package from loading.
2. **Gate on initialization type (D2).** Record only when `process.env.AWS_LAMBDA_INITIALIZATION_TYPE`, trimmed, is exactly `on-demand`. Outside Lambda (unset), with provisioned concurrency, SnapStart or any other value, nothing is recorded. The check lives in the package and does not depend on the Powertools version.
3. **Dimension (D3).** `recordColdStart()` emits `ColdStart` (Count, 1) with `operation=lambda-init`. The other six metrics and their dimensions are unchanged.
4. **Remove the endpoint path.** Delete `_coldStartRecorded` and the recording block from `Endpoint.send()` (`dao-endpoint.js:72-73, 303-311`). Endpoint latency, error metrics and tracing are untouched.
5. **Remove `markWarm()` (D4).** Remove `markWarm()` and `#coldStart` from `MetricsHelper`. Keep the `#coldStartRecorded` guard so a second `recordColdStart()` call stays a no-op.
6. **Tests.** Update the tests listed in 4.2. Add unit, integration (subprocess or `resetForTesting()`) and property tests for the gate, the one-time emission and the absence of endpoint-path emission.
7. **Docs.** In `docs/features/tools/powertools-integration.md`, change the `ColdStart` row to say it is emitted once, when an on-demand execution environment initializes, with `operation` `lambda-init`. State that provisioned-concurrency and SnapStart environments and runs outside Lambda do not emit it, and name the two counting edge cases (proactive Init, Init retry). Add the note on the user's own Powertools `ColdStart` (7b). Update the JSDoc listed in 4.2.
8. **CHANGELOG.** One Fixed entry linked to this spec and #283, naming the dimension change and the affected group.
9. **Manual verification (D5).** [VERIFICATION.md](VERIFICATION.md) holds the live-function setup, one section per test condition with the exact Lambda environment variables, whether to add the Powertools package, the steps, what to look for in logs and metrics, and a results block that the tester fills in. The agent never fills in or marks results. The tasks.md for this spec includes a user-run task that points to VERIFICATION.md, and the release waits on its recorded results.

Alternatives considered and not chosen:

- **First call of `flushMetrics()`, then `markWarm()`** (end of the first invocation). This uses `markWarm()` as designed, but it records nothing for handlers that call neither `Response.finalize()` nor `flushMetrics()`. That omission is easy to make, because `_emit()` already publishes and the docs say an empty flush writes nothing. If the first invocation throws before `finalize()`, the metric moves to a later invocation.
- **`new ClientRequest()` or `addLambdaContext()`** (start of an invocation). This covers only handlers that use them. It cannot tell a first invocation from a later one without a hook on every invocation.
- **Any first instrumented operation** (first `_emit()`). This has the same flaw as today, spread over cache reads and writes.
- **Powertools `captureColdStartMetric()`.** It has the Powertools-native shape, but the 2.0.0 floor of the peer range lacks the initialization-type check, it drops the `operation` dimension that every other package metric has, and it can merge with a user's own cold-start series (Section 5).

## 7. Related improvements

| Item | Class (Include / Spin off / Note) | Rationale | Effort | Risk |
|------|-----------------------------------|-----------|--------|------|
| 7a. Remove the metrics block from `Endpoint.send()` | Include | Required by the fix. Takes metrics bookkeeping out of the endpoint module | S | L |
| 7b. Docs note on `ColdStart` next to the user's own Powertools metrics | Include | Tells users how the two series differ and how to keep them apart | S | L |
| 7c. `function_name` dimension on `ColdStart` | Note only | Powertools adds it. The package's other metrics do not, and namespace plus service already scope the series. YAGNI | S | L |
| 7d. Unused `captureColdStartMetric` in `mock-powertools.mjs` | Note only | Harmless test mock | S | L |
| 7e. Interaction with #282 (one EMF document per operation) | Note only | `ColdStart` at Init is its own document under either design. No conflict | — | — |

No spin-off issues.

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| Someone who started the integration themselves in v1.3.15 to v1.4.1 has an alarm on `operation=endpoint-request` `ColdStart` | The Fixed entry in CHANGELOG names the dimension change and the affected group. No supported release emitted it |
| Init-phase data point carries the Init timestamp, not the invocation's | Documented. The gap is usually small for on-demand environments |
| Proactive on-demand Init with no later invocation counts as a cold start | Documented as a known edge, with the AWS wording |
| Init timeout retry loads the module twice in one environment, counting two | Documented. Each attempt is a real Init cost |
| Lambda adds a new `AWS_LAMBDA_INITIALIZATION_TYPE` value | Exact match on `on-demand` means a new value emits nothing rather than overcounting |
| The metric behaves differently on a live function than in Jest | VERIFICATION.md conditions C1 to C6 on a test-stage function before release (D5) |
| Test-stage results are not recorded, as happened for #278 | Each VERIFICATION.md condition has a paste block and a pass or fail line. The release task checks that every required condition has a result |
| The optional provisioned-concurrency condition is left running and keeps costing money | Its section ends with a cleanup step and a "removed" checkbox |
| Edits to `CHANGELOG.md` and `powertools-integration.md` clobber uncommitted work of other specs | Targeted edits only. Check `git diff` on those files before and after |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| D1 (Q1: A) | Record `ColdStart` at start-up, in `initPowertools()`, during the Init phase | The only option that covers every function, whatever the handler does, without a per-invocation hook. The Init phase is the cold start that the metric counts |
| D2 (Q2: A) | Record only when `AWS_LAMBDA_INITIALIZATION_TYPE`, trimmed, is exactly `on-demand` | Matches Powertools 2.36. Excludes provisioned concurrency, SnapStart and unknown values. Emits nothing outside Lambda, so test output does not change |
| D3 (Q3: B) | `ColdStart` uses `operation=lambda-init` | Describes what the metric counts, keeps the package's `service` and `operation` dimension keys, and keeps it apart from a user's own Powertools `ColdStart`. No supported release emitted the old dimension |
| D4 (Q4: A) | Remove `markWarm()` and `#coldStart`; keep the `#coldStartRecorded` guard | Nothing needs `markWarm()` under D1. `MetricsHelper` is internal, so this is not an API change |
| D5 (user instruction, 2026-12-18) | Manual testing on a live function is specified in [VERIFICATION.md](VERIFICATION.md): one section per test condition with the exact Lambda environment variables, whether to add the Powertools packages, and what to look for in the logs. The tester pastes results into it. The agent never fills in results | The tester needs exact configurations, and results must stay with the spec |

## 10. Open questions and recommendations

No open questions.
