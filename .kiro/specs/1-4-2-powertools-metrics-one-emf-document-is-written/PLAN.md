# Powertools metrics: one EMF document is written per cache and endpoint operation instead of per invocation

> **Status**: Locked 2026-12-19. Q1 to Q7 answered, see Section 9 (D1 to D7)
> **Issue**: [ISSUE.md](ISSUE.md) ([#282](https://github.com/63Klabs/cache-data/issues/282))
> **Reviewed against**: `dev` at `32b4170` on 2026-12-19. Powertools packages installed: `@aws-lambda-powertools/metrics` and `commons` 2.36.0

## 1. Summary

With Powertools metrics on, `MetricsHelper._emit()` publishes after every cache read, cache write and endpoint request, so each operation writes its own EMF JSON line to the function's log stream. `flushMetrics()`, called by `Response.finalize()`, almost always finds an empty store. Only functions that opt in to the Powertools integration are affected, and the opt-in is new in the unreleased v1.4.2, so no released version emits these metrics through a supported path.

The fix keeps the metric names and the `service` and `operation` dimensions. `MetricsHelper` holds one Powertools `Metrics` instance per `operation` value, so each instance buffers its own operation and publishes one document per operation at the flush: at most three EMF lines per invocation, plus `ColdStart` at Init (D1). Each execution environment publishes per operation, as today, until its first `flushMetrics()` call, and batches from then on, so a handler that never flushes loses no metrics (D2). The change ships in v1.4.2 (D3). The fix is checked live by a new build, deploy, test and destroy script that shares a library with `scripts/verify-coldstart.mjs` (D4) and covers cache reads, cache writes and endpoint calls in one invocation (D5). Its resources are named `cachedata-verify-metrics-<runId>`, a prefix that later suites share (D7). The namespace length limit is corrected to 255 in the same change (D6).

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | `_emit()` sets the `operation` dimension, adds the metric and calls `publishStoredMetrics()` every time | Confirmed | `src/lib/utils/MetricsHelper.js:339-350`. Every `record*` method goes through `_emit()` (`:193`, `:283`, and the methods between) |
| 2 | `flushMetrics()`, called by `Response.finalize()`, almost always finds nothing | Confirmed | `Response.class.js:1120` calls `flushMetrics()` (`PowertoolsInit.js:727`), which calls `MetricsHelper.flush()` (`MetricsHelper.js:308`). The JSDoc at `:296-300` says the store is usually empty. The only path that leaves metrics in the store is a failure inside `_emit()` after `addMetric` |
| 3 | #278 added a guard so an empty flush writes no "No application metrics to publish" warning | Confirmed | `MetricsHelper.js:313` checks `hasStoredMetrics()` before publishing. Powertools writes the warning on an empty publish (`node_modules/@aws-lambda-powertools/metrics/lib/cjs/Metrics.js:534-539`) |
| 4 | Each EMF document is a log line, so lines grow with the number of operations and add CloudWatch Logs ingestion | Confirmed | Powertools writes one `console.log(JSON.stringify(emfOutput))` per publish (`Metrics.js:540-542`). The `ColdStart` line in the live run of the sibling spec is 245 bytes, most of it the repeated `_aws` header ([VERIFICATION.md](../1-4-2-powertools-metrics-coldstart-is-recorded-only-on/VERIFICATION.md), C1). Ingestion is billed by size, so the repeated header is the waste, not the line count itself |
| 5 | This only matters once the integration starts, which #278 makes possible through an opt-in | Confirmed | `CHANGELOG.md:58` (Added, v1.4.2 unreleased). `CHANGELOG.md:74` says applications that called `initPowertools()` themselves in v1.3.15 to v1.4.1 were the only earlier users |
| 6 | Powertools Metrics holds one dimension set at a time | Partially confirmed | Powertools 2.36 does support several dimension sets in one document (`addDimensions()`, `Metrics.js:232`). But a dimension value is a root member of the document, so one document can carry only one value of `operation` (EMF specification, "DimensionSet array" and "Target members"; `Metrics.js` `serializeMetrics()`). Batching across `operation` values in one document is impossible while `operation` stays a dimension, which is what the issue means |
| 7 | Per-operation publishing avoids loss of metrics when a handler never flushes | Confirmed | Each metric is written as it is recorded. With buffering, Powertools stores in a process-wide value outside Lambda Managed Instances (`@aws-lambda-powertools/commons/lib/cjs/InvocationScoped.js`, class comment), so an unflushed buffer survives to the next invocation and is lost only when the environment shuts down |
| 8 | Changing when and how metrics appear can break dashboards and alarms | Partially confirmed | True in general. No released version starts the integration through a supported path (claim 5), so only v1.4.2 users and the earlier self-starters can be affected. D1 keeps metric names and dimensions, so the CloudWatch series stay the same. Only the log lines and data point timestamps change |

Needs runtime verification. Both are checked by the live script (Section 6.5, D4, D5), run by the tester before the v1.4.2 release:

- **V1. Live output shape and counts.** On a real function: the number of EMF lines per invocation, the value arrays inside them, and that CloudWatch Metrics `SampleCount` and `Sum` match the number of operations made.
- **V2. Behavior when a handler never flushes.** No metric is lost, in logs and in CloudWatch Metrics.

## 3. Current state

**Recording.** `CacheData.read()` records `CacheHit` or `CacheMiss` with `ReadLatency` in its `finally` block (`src/lib/dao-cache.js:831-837`). `CacheData.write()` records `WriteLatency` (`dao-cache.js:1017-1019`). `Endpoint` records `EndpointLatency`, plus `EndpointError` for a status of 400 or more or for an exception (`src/lib/dao-endpoint.js:342-358`). `ColdStart` is recorded once at Init under `operation=lambda-init` (`PowertoolsInit.js:452`, `MetricsHelper.js:283`), from the sibling spec [1-4-2-powertools-metrics-coldstart-is-recorded-only-on](../1-4-2-powertools-metrics-coldstart-is-recorded-only-on/PLAN.md) (D1 to D4 of that spec).

**Metric names are already unique per operation.** `CacheHit`, `CacheMiss` and `ReadLatency` only appear with `cache-read`, `WriteLatency` with `cache-write`, `EndpointLatency` and `EndpointError` with `endpoint-request`, and `ColdStart` with `lambda-init` (`docs/features/tools/powertools-integration.md:366-374`).

**Why it publishes per operation.** The design of v1.3.15 required that "WHEN a Lambda invocation handler returns or throws, THE Metrics component SHALL flush all buffered metrics for that invocation" (`.kiro/specs/1-3-15-powertools-integration/requirements.md`, Requirement 10.3), so per-invocation buffering was the intent. The same design wrote `_emit()` with an immediate publish (`.kiro/specs/1-3-15-powertools-integration/design.md`, `MetricsHelper` listing). The likely reason is the one in claim 6: one shared `Metrics` instance cannot hold two `operation` values. No commit message or spec records the reason. #278 ([PLAN D8](../1-4-2-powertools-integration-never-starts-the-package/PLAN.md)) spun this issue off without changing it.

**Powertools behavior that the fix relies on** (2.36.0, `node_modules/@aws-lambda-powertools/metrics/lib/cjs/`):

- `publishStoredMetrics()` clears the stored metrics, the request dimensions and the metadata, but not the default dimensions (`Metrics.js:534-548`).
- A metric added more than once is stored as an array of values (`MetricsStore.js`, `setMetric`). `storeMetric()` publishes on its own when one metric reaches 100 values or the store holds 100 metric names (`Metrics.js:982-1004`). That matches the EMF limits of 100 values per array and 100 metric definitions per document (EMF specification, "MetricDirective object" and "Target members").
- Each `Metrics` instance has its own stores (`#metricsStore`, `#dimensionsStore`).
- Stores are process-wide unless `AWS_LAMBDA_MAX_CONCURRENCY` is set and an invocation context is active, in which case they are per invocation (`commons/lib/cjs/InvocationScoped.js`).

**Namespace validation is duplicated.** `MetricsHelper.isValidNamespace()` (`MetricsHelper.js:44`, `NAMESPACE_MAX_LENGTH = 256`) and `PowertoolsInit.isValidNamespace()` (`PowertoolsInit.js:336-342`, `namespace.length > 256`) both accept 256 characters. The EMF specification allows 1 to 255 ("MetricDirective object", Namespace). `docs/features/tools/powertools-integration.md:564` also says 1-256.

**Docs that describe today's behavior.** `docs/features/tools/powertools-integration.md:393` ("Every cache read, cache write, and endpoint call writes its own EMF log line"), `:411-425` ("Automatic flush"), the EMF sample near `:214`, and the namespace rule at `:564`.

**Tests that encode today's behavior.** `test/powertools/unit/metrics-helper-tests.jest.mjs` (31 references to `publishStoredMetrics`, including "should call publishStoredMetrics after adding metrics" at `:503`, and the `instance` getter tests at `:54-62`), the property tests `operation-dimension`, `latency-metric-accuracy`, `endpoint-error-metric`, `cache-hit-miss-exclusivity` and `namespace-validation`, and `test/powertools/integration/full-powertools-integration-tests.jest.mjs`. `test/powertools/helpers/emit-recorder.mjs` stubs `MetricsHelper.prototype._emit` as the test seam for several files.

**Live verification precedent.** `scripts/verify-coldstart.mjs` with `scripts/lib/verify-coldstart/` (15 modules, 2,918 lines) and its tests in `test/scripts/verify-coldstart/` (5 files, which import the modules by path). It packs the working tree, creates a throwaway IAM role and Lambda function named `coldstart-verify-<runId>`, runs conditions, polls CloudWatch Logs Insights and CloudWatch Metrics, writes a report to the Git-ignored `.verify-output/`, redacts the account id (`report.mjs` `redact()`), and deletes everything it created, including on error and Ctrl-C. Its procedure, permissions and results live in that spec's `VERIFICATION.md`, under decision D5 of that spec. Its IAM example policy is scoped to `coldstart-verify-*` (`VERIFICATION.md:52-79`), and it names its handler path, `scripts/lib/verify-coldstart/lambda-handler.cjs` (`VERIFICATION.md:119`). This method belongs to spec `1-4-2-powertools-metrics-coldstart-is-recorded-only-on`. Spec `1-4-2-powertools-integration-never-starts-the-package` used a manual test-stage checklist (its `tasks.md`, task 16) whose results were never recorded.

## 4. Review

### 4.1 Security

- **Data in metrics.** Values are integer durations and counts. Dimension values are fixed strings (`operation`) and the service name from `POWERTOOLS_SERVICE_NAME`. Buffering holds the same data in memory a little longer. No request data, key or secret enters a metric.
- **Memory.** Powertools bounds each buffer at 100 values per metric and 100 metric names (Section 3), so a long invocation cannot grow it without limit. Seven metric names over four instances bound the buffered data to a few kilobytes.
- **Fail-open.** Every metrics call is wrapped so it never throws into cache or endpoint code (`dao-cache.js:839-841`, `MetricsHelper.js:347-349`). The new code keeps that rule.
- **Namespace fix (D6).** A namespace of exactly 256 characters now turns metrics off with the existing warning instead of being sent to CloudWatch, which publishes nothing for it. Fail-closed on invalid configuration, which matches the existing handling of other invalid namespaces.
- **Live script.** The script makes real AWS calls, so it keeps the coldstart script's controls: prints the account and Region and asks for `yes`, creates only resources named with a fixed prefix and a run id, deletes them by exact name, uses a role with only `AWSLambdaBasicExecutionRole`, never commits a report, and redacts the account id in the report.
- **Unreachable cache (D5).** The function is pointed at a DynamoDB table and S3 bucket that it has no permission for. Neither resource is created. The role gets no DynamoDB or S3 permission, so the function cannot read or write any data in the account even if a resource with that name exists. The access-denied messages hold the account id inside the role and resource ARNs, so every captured log line must pass through `redact()` before it reaches the report. The names use the run's resource prefix, so they cannot collide with a real cache.
- **Disclosure.** Not a security weakness. Nothing needs holding back in this public repository.

### 4.2 Software engineering

- **Per-operation instances avoid reimplementing Powertools.** A `Metrics` instance per `operation` value, with `operation` as a default dimension, keeps the dimension after every publish. Powertools' own 100-value auto-publish then stays correct. A single shared instance with a hand-written buffer would have to re-add the dimension after each auto-publish and chunk arrays itself.
- **Auto-publish with request dimensions is a trap.** With the current single instance and `addDimension()`, a buffer that reaches 100 values auto-publishes and clears the request dimension, so the next value would land without `operation`. Default dimensions avoid this. The design must keep `operation` out of request dimensions.
- **Seam for tests.** `_emit(operation, fn)` stays the single entry point, so `emit-recorder.mjs` and the tests that use it keep working. `_emit()` changes from "publish now" to "add to the instance for this operation, and publish now only when in immediate mode".
- **`instance` getter.** It returns one Powertools instance today. With one instance per operation, the design must decide what it returns, for example the `lambda-init` instance created in the constructor, and update its JSDoc and the tests at `metrics-helper-tests.jest.mjs:54-62`. `MetricsHelper` is internal (`@private`), so this is not a public API change.
- **Tests to change.** Unit tests that expect a publish per record call must expect a buffer and a publish at `flush()` once batching is on. New property tests: for any sequence of record calls and flushes, the published values per operation and metric equal the recorded values (no loss, no duplication); each flush writes at most one document per operation that holds data, plus one more per 100 values of a metric; no document carries a metric under the wrong `operation`; before the first flush, each record call writes one document. These tests can parse real Powertools output by spying on `process.stdout.write`, as the comment in `emit-recorder.mjs` suggests.
- **Namespace validation (D6).** Change 256 to 255 in both validators, their JSDoc and the `initMetrics()` warning text, the property test `namespace-validation-property-tests.jest.mjs`, and the docs line. The two validators stay separate (Section 7, Note).
- **Public API.** No export, signature or type changes. `tools.flushMetrics()` keeps its signature. No new environment variable.
- **Shared verification library (D4).** The tests in `test/scripts/verify-coldstart/` import the modules by path, so moving the generic modules changes their import paths. Their assertions must stay unchanged. Suite-specific files (`conditions.mjs`, `evaluators.mjs`, `lambda-handler.cjs`, the `markWarm` check in the build) stay in `scripts/lib/verify-coldstart/`, so the handler path that the sibling spec's `VERIFICATION.md:119` names stays correct. The build gets a per-suite hook for its "fix is in the package" check.
- **Docs to update.** The Cost, Automatic flush, EMF sample and namespace parts of `docs/features/tools/powertools-integration.md`, the `MetricsHelper`, `_emit()`, `flush()` and `flushMetrics()` JSDoc, `scripts/README.md`, and the CHANGELOG.

### 4.3 Cloud engineering

- **CloudWatch Metrics.** The series stay the same: same namespace, names and dimension combinations, so the custom metric count is unchanged. An array of N values gives the same `Sum`, `SampleCount`, average and percentiles as N separate documents. Alarms and dashboards on these series need no change.
- **Timestamps.** A batched document carries the flush time, not the time of each operation. Data points move later by at most the invocation's duration. Metrics carried over from an invocation that did not flush carry the time of the next flush. Both are within the 14-day EMF window.
- **CloudWatch Logs.** Fewer bytes per invocation because the `_aws` header is written once per operation instead of once per call. The saving grows with the number of operations per invocation. No prices are given.
- **First invocation per environment.** Under D2 the first invocation in each environment writes one line per operation, and batching starts after its flush. Functions with frequent cold starts see less of the saving.
- **Lambda Managed Instances.** When `AWS_LAMBDA_MAX_CONCURRENCY` is set, Powertools stores are per invocation, so a buffer that the invocation does not flush is dropped when the invocation ends. The fix keeps immediate publishing in that mode.
- **Timeouts and crashes.** Once batching is on, metrics of an invocation that times out or crashes before its flush are not published in that invocation. They are lost if the environment is not reused. Today they would have been written as each operation finished.
- **Sibling verification stays valid.** The coldstart handler never calls `flushMetrics()`, so under D2 its environments stay in immediate mode and its C2 check (one `EndpointLatency` row per call) still holds. Its build check (`markWarm` count 0, `lambda-init` count 1 or more) still holds.
- **Rollout and rollback.** No infrastructure change in the package. Rolling back to the previous package version restores per-operation lines. Under D5 the live script needs the same AWS actions as the coldstart script, scoped to `cachedata-verify-*` instead of `coldstart-verify-*` (D7). A tester who already has the coldstart policy adds the same statements for the new prefix once.

## 5. Gaps and observations

- **G1. "Predictable number of EMF lines".** Defined as: once an environment has seen a flush, at most one document per `operation` that has data per flush, plus one more each time a metric reaches 100 values. A typical batched invocation writes at most 3 lines. Before the first flush in an environment, one line per operation, as today.
- **G2. The issue's two expectations conflict.** Batching until a flush and "no loss when the handler never flushes" cannot both hold for every handler without an end-of-invocation hook, and the package does not wrap the handler. D2 resolves it: no loss for handlers that never flush, batching for handlers that do.
- **G3. Handlers that flush on some paths only**, for example an error path that returns without `Response.finalize()`. Their unflushed metrics are published at the next flush in the same environment. They are lost only if the environment shuts down first. The docs say so.
- **G4. In-memory cache hits record no metric.** `Cache.read()` returns before `CacheData.read()` on an in-memory hit and in in-memory-only mode (`dao-cache.js:2158-2183`), so `CacheHit` undercounts when `CACHE_USE_IN_MEMORY` is on. Out of scope: spin-off S1 (D6).
- **G5. Live cache path to confirm.** D5 relies on `CacheableDataAccess.getData()` reaching `CacheData.read()`, the endpoint and `CacheData.write()` when DynamoDB refuses every call, and on what `Cache.init()` requires (for example a data key). Design confirms this with a local `node -e` probe that stubs the AWS clients to throw an access-denied error. If the probe shows a path that skips an operation, design stops and reports it before changing D5.
- **G6. Resource naming for future suites.** D4 makes the script method the standard. The coldstart script's IAM example policy covers only `coldstart-verify-*`, so each new suite with its own prefix would need its own policy statements. Resolved by D7: new suites share the `cachedata-verify-` prefix.

## 6. Proposed approach

### 6.1 Batching model (D1)

`MetricsHelper` keeps a Powertools `Metrics` instance for each `operation` value, created on first use with the same namespace and service name and with `defaultDimensions: { operation }`. `ColdStart` keeps its own `lambda-init` instance and publishes at Init, as D1 of the sibling spec requires. `_emit(operation, fn)` adds the metrics to that operation's instance. `flush()` publishes each instance whose `hasStoredMetrics()` is true, so an empty flush still writes nothing. Each instance's errors are caught separately, so one failure does not block the other operations. The EMF output stays `Dimensions: [["service","operation"]]` with the same metric names.

### 6.2 When batching applies (D2)

Each execution environment starts in immediate mode, which is today's behavior: `_emit()` publishes the operation's instance right after adding the metrics. The first call to `flushMetrics()`, directly or through `Response.finalize()`, switches the helper to batched mode for the rest of the environment's life. In batched mode `_emit()` only adds, and the next flush publishes. A handler that never flushes keeps per-operation lines and loses nothing. When `AWS_LAMBDA_MAX_CONCURRENCY` is set, the helper stays in immediate mode and a flush does not switch it.

### 6.3 Namespace limit (D6)

Both namespace validators accept 1 to 255 characters. The character rule is unchanged. A 256-character namespace turns metrics off with the existing warning.

### 6.4 Version, changelog and docs (D3)

Final task: entries under `## v1.4.2 (unreleased)`, after repeating the version lookup of `.kiro/steering/changelog-convention-package.md`. Under **Changed**, the batching, with who sees it (functions opted in with metrics on that call `Response.finalize()` or `tools.flushMetrics()`), that series and dimensions are unchanged, the first-invocation behavior and the timeout trade-off. Under **Fixed**, the namespace limit. Each entry gets the spec link, `addresses [#282](https://github.com/63klabs/cache-data/issues/282)` and the PATCH sub-bullet of the other v1.4.2 entries.

Update `docs/features/tools/powertools-integration.md`: the Cost section, the Automatic flush section (when batching starts, what a non-flushing handler gets, partial flushing, timeouts, Managed Instances), the EMF sample with a value array, and the namespace rule. Update the JSDoc of `MetricsHelper`, `_emit()`, `flush()`, the `instance` getter, both namespace validators and `flushMetrics()`. Update `scripts/README.md` for the shared library and the new script.

### 6.5 Live verification (D4, D5)

**Code layout.** Generic modules move from `scripts/lib/verify-coldstart/` to `scripts/lib/verify-live/`: the AWS CLI wrapper, process runner, zip, build (with a per-suite check hook), resources, polling, logs, metrics, report and the shared option parsing. Coldstart's conditions, evaluators, handler and `markWarm` check stay in `scripts/lib/verify-coldstart/`. `scripts/verify-coldstart.mjs` keeps its options, prompts, report format, exit codes and resource names. Its tests keep their assertions, with only import paths changed, and its `--dry-run` output is compared before and after the move. The tests of the generic modules may move to `test/scripts/verify-live/`.

**New script.** `scripts/verify-metrics-batching.mjs` with its conditions, evaluators and handler in `scripts/lib/verify-metrics-batching/`, and the same options, exit codes and cleanup mode as the coldstart script. Its procedure, IAM example policy and result blocks go in this spec's `VERIFICATION.md`. As in the sibling spec (D5 of that spec), agents may run only `--dry-run` and `--help`, never fill in results, never run `--cleanup` and never call `aws`. The tester runs it before the v1.4.2 release.

**Resource names.** The role and function are `cachedata-verify-metrics-<runId>` (33 characters, within the 64-character limit for role and function names), and the log group is `/aws/lambda/cachedata-verify-metrics-<runId>`. The run id is 8 lowercase hexadecimal characters (`options.mjs` `generateRunId()`). The cache table and bucket names that D5 uses, and that are never created, start with the same prefix. The IAM example policy in this spec's `VERIFICATION.md` is scoped to `cachedata-verify-*`, so it also covers later suites. `--cleanup` deletes by exact name, as the coldstart script does. The shared library takes the prefix from each suite, and the coldstart suite keeps `coldstart-verify-`.

**Handler.** Requires the package at module scope. Calls `Cache.init()` with a DynamoDB table and S3 bucket name that use the run's resource prefix and are never created. Each invocation runs a configurable number of `CacheableDataAccess.getData()` calls (cache-read miss, endpoint request, cache-write) and optional extra endpoint calls, including one to a 4xx URL chosen and checked in design. `VERIFY_FLUSH` selects `always`, `never`, or `skip-once`. It returns `tools.PowertoolsInit.getState()` and the operation counts it made.

**Conditions.**

| Id | Condition | Pass when |
|----|-----------|-----------|
| M1 | Metrics on, `VERIFY_FLUSH=always`, several `getData()` calls and endpoint calls per invocation | The first invocation in each environment writes one line per operation. Every later invocation writes at most one line each for `cache-read`, `cache-write` and `endpoint-request`, with value arrays whose lengths equal the operation counts the handler returned. CloudWatch `SampleCount` per metric equals the total operations made. No "No application metrics to publish" warning |
| M2 | Metrics on, `VERIFY_FLUSH=never` | One line per operation in every invocation. `SampleCount` per metric equals the total operations made |
| M3 | Metrics on, `VERIFY_FLUSH=skip-once` | The skipped invocation writes no metrics line, and its values appear in the next invocation's flush. `SampleCount` equals the total operations made |
| M4 | `ColdStart` regression | One `ColdStart` line at Init per new environment, before the first `START RequestId:`, as C1 of the sibling spec |
| M5 | Opted in with metrics off | No EMF line |
| M6 | Not opted in | No `[PowertoolsInit]` line and no EMF line |

**Redaction.** Every log line and SDK error the report captures passes through `redact()`. A report check fails the run if the account id appears in `report.md` or `report.json`.

## 7. Related improvements

| Item | Class (Include / Spin off / Note) | Rationale | Effort | Risk |
|------|-----------------------------------|-----------|--------|------|
| Keep immediate publishing when `AWS_LAMBDA_MAX_CONCURRENCY` is set | Include | Without it, batching loses unflushed metrics under Managed Instances (Section 4.3) | S | L |
| Per-instance error isolation in `flush()` | Include | One failing operation must not drop the others' metrics | S | L |
| Property tests that parse real Powertools output | Include | The no-loss and count properties are the core of the change | M | L |
| Shared live-verification library (D4) | Include | Second live script; avoids copying about 2,000 lines; standard method for later specs | M | M |
| S2. Namespace limit 256 to 255 (D6) | Include (folded in) | Touches `MetricsHelper.js` already; CloudWatch publishes nothing for a 256-character namespace | S | L |
| S1. In-memory cache hits and in-memory-only mode record no `CacheHit` (G4) | Spin off: create a separate issue (D6) | Real undercount, separate from batching, needs its own decision on whether an in-memory hit is a `CacheHit`. Not created by this skill | S | M |
| Merge the two namespace validators into one | Note | Duplicated logic (Section 3). D6 fixes both in place; merging them is a refactor nobody asked for | — | — |
| Data point timestamps move to flush time | Note | Within one invocation's duration. Setting the timestamp at the first record was considered and not chosen: a carried-over batch would then carry the older time for every value | — | — |
| `ApiRequest`-level metrics, `addMetadata`, high-resolution metrics | Note | Not asked for | — | — |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| Metrics lost when a batched invocation times out or crashes and the environment is not reused | D2 keeps immediate mode until a flush is seen. Docs state the trade-off. M3 checks carry-over |
| A buffer auto-publishes at 100 values without `operation` | `operation` is a default dimension of each instance, so it survives the auto-publish. A property test records more than 100 values of one metric |
| A flush writes the Powertools "No application metrics to publish" warning for an operation with no data | Publish only instances with `hasStoredMetrics()`. Unit test, and M1 checks for the warning |
| Users who parse the EMF log lines themselves, rather than CloudWatch Metrics, see arrays instead of single values | Changed entry and docs show the new sample |
| An application that set a 256-character namespace loses metrics it never received | CloudWatch already published nothing for it. Fixed entry names the change and the warning text |
| Moving modules breaks the already verified coldstart script | Coldstart tests keep their assertions, `--dry-run` output is compared before and after, and suite-specific files keep their paths |
| `getData()` does not record all three operations when DynamoDB refuses every call | Design probe (G5) before any script code is written. If it fails, design stops and reports it |
| Account id leaks into a report through an access-denied message | All captured text goes through `redact()`; a report check fails the run if the account id appears |
| Live verification costs money or leaves resources | Same controls as the coldstart script: confirmation prompt, exact-name deletion, `--cleanup <runId>`, no provisioned concurrency, and no table or bucket is created |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| D1 (Q1: A) | One Powertools `Metrics` instance per `operation` value, with `operation` as a default dimension, publishing one document per operation per flush. Metric names and dimensions unchanged | Removes the repeated header for repeated operations, keeps every series and alarm, and uses Powertools' own 100-value chunking |
| D2 (Q2: B) | Immediate publishing until the first `flushMetrics()` in the environment, batched after that. Immediate always when `AWS_LAMBDA_MAX_CONCURRENCY` is set | Meets the issue's no-loss expectation for handlers that never flush, batches `Response.finalize()` users with no setting, and adds no configuration |
| D3 (Q3: A) | Ship in v1.4.2 as a PATCH, batching under Changed and the namespace limit under Fixed, with the PATCH sub-bullet of the other v1.4.2 entries | No released version starts the integration through a supported path, so no v1.4.2 user sees the per-operation format change later |
| D4 (Q4: A) | The model is `scripts/verify-coldstart.mjs` from spec `1-4-2-powertools-metrics-coldstart-is-recorded-only-on`. Generic modules move to `scripts/lib/verify-live/`; the coldstart script keeps its behavior; a new `scripts/verify-metrics-batching.mjs` builds on the shared library | The script method becomes the standard for live testing, so shared code pays off from the second script and avoids about 2,000 duplicated lines |
| D5 (Q5: C) | The live function points the cache at a table and bucket that are never created and that its role cannot reach, so one invocation records `cache-read`, `endpoint-request` and `cache-write`. Fall back to endpoint calls only if the design probe (G5) shows a path that skips an operation | Checks the multi-operation case at the cost and permissions of the coldstart run |
| D6 (Q6) | S1 (in-memory hits record no `CacheHit`): separate issue, out of scope. S2 (namespace 256 to 255): folded in | S1 needs its own decision. S2 is a small fix in a file this change already edits |
| D7 (Q7: B) | New live-verification suites share the prefix `cachedata-verify-<suite>-<runId>`; this suite uses `cachedata-verify-metrics-<runId>`. Coldstart keeps `coldstart-verify-` | One IAM policy on `cachedata-verify-*` covers this suite and every later one, and nothing already verified changes. `--cleanup` deletes by exact name, so the shared prefix does not widen what a run deletes |

## 10. Open questions and recommendations

No open questions.
