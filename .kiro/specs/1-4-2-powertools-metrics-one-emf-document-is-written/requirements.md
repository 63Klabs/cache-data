# Requirements Document

## Introduction

When the Powertools metrics integration is on, `MetricsHelper._emit()` publishes after every cache read, cache write and endpoint request (`src/lib/utils/MetricsHelper.js:339-350`). Each operation writes its own EMF JSON line to the function's log stream, with the same `_aws` header each time, and `flushMetrics()`, which `Response.finalize()` calls, almost always finds nothing to publish (ISSUE.md; PLAN.md Section 2, claims 1 to 4).

This feature:

1. Gives `MetricsHelper` one Powertools `Metrics` instance per `operation` value, with `operation` as a default dimension, so a flush writes at most one EMF document per operation. Metric names and dimensions do not change (D1).
2. Publishes per operation, as today, until the first `flushMetrics()` call in the execution environment, and batches until the next flush after that. A handler that never flushes loses no metrics (D2).
3. Always publishes per operation when `AWS_LAMBDA_MAX_CONCURRENCY` is set (D2).
4. Changes the namespace length limit from 256 to 255 characters (D6).
5. Moves the generic modules of `scripts/verify-coldstart.mjs` to a shared library and adds a live-function verification script for this feature, `scripts/verify-metrics-batching.mjs`, specified in [VERIFICATION.md](VERIFICATION.md) (D4, D5, D7).
6. Updates the docs, JSDoc and CHANGELOG (D3).

Decisions are recorded in [PLAN.md](PLAN.md), which is locked. References such as (D2) or (G5) point there.

> **Note**: No supported release emitted these metrics, because the package did not start the Powertools integration before v1.4.2 ([#278](https://github.com/63Klabs/cache-data/issues/278)). Only applications that required `PowertoolsInit` by its internal path and called `initPowertools()` themselves in v1.3.15 through v1.4.1 could have received them (PLAN.md Section 2, claim 5). This feature ships in v1.4.2 as a PATCH, with no change to any public API (D3).

## Glossary

- **PowertoolsInit**: the internal module `src/lib/tools/PowertoolsInit.js`.
- **Metrics helper**: the `MetricsHelper` instance (`src/lib/utils/MetricsHelper.js`) that `getMetricsHelper()` in PowertoolsInit returns. It is **active** when it exists and its `isActive` getter returns `true`.
- **Metrics on**: the function is opted in (as defined in the requirements of `1-4-2-powertools-integration-never-starts-the-package`), `getState().metrics` is `true` and the Metrics helper is active.
- **Operation**: one of the `operation` dimension values `cache-read`, `cache-write`, `endpoint-request` and `lambda-init`.
- **Operation instance**: the Powertools `Metrics` instance that the Metrics helper holds for one Operation.
- **Record call**: one call of `recordCacheHit()`, `recordCacheMiss()`, `recordCacheWrite()` or `recordEndpointRequest()` on the Metrics helper. `recordColdStart()` is not a Record call.
- **Flush**: one call of `MetricsHelper.flush()`, which `flushMetrics()` in PowertoolsInit makes, and which `Response.finalize()` and `tools.flushMetrics()` reach.
- **Immediate mode**: the Metrics helper publishes the Operation instance at the end of every Record call.
- **Batched mode**: the Metrics helper adds the metrics of a Record call to the Operation instance and publishes at the next Flush.
- **Multi-concurrency**: `process.env.AWS_LAMBDA_MAX_CONCURRENCY` is a string that is not empty after `String.prototype.trim()`. This mirrors `shouldUseInvokeStore()` in `@aws-lambda-powertools/commons/lib/cjs/envUtils.js:300-306`.
- **EMF document**: one JSON line with an `_aws` key that Powertools writes to standard output.
- **Recorded value**: one value passed to `addMetric()` by a Record call or by `recordColdStart()`.
- **Namespace rule**: a string of 1 to 255 characters that matches `/^[a-zA-Z0-9._\-/@]+$/`.
- **Shared library**: the directory `scripts/lib/verify-live/`.
- **Coldstart script**: `scripts/verify-coldstart.mjs` with `scripts/lib/verify-coldstart/`, from spec `1-4-2-powertools-metrics-coldstart-is-recorded-only-on`.
- **Batching script**: `scripts/verify-metrics-batching.mjs` with `scripts/lib/verify-metrics-batching/`.
- **Verification file**: [VERIFICATION.md](VERIFICATION.md) in this spec directory.
- **Tester**: the person who runs the Batching script in an AWS account that is not production and records the results in the Verification file.
- **Baseline**: the package at `dev` `32b4170`, before this feature's changes.
- **Implementation**, **Tests**, **Documentation**, **Changelog Entries** and **Final Task**: the code, the test files, the docs and JSDoc changes, the `CHANGELOG.md` entries and the last task of `tasks.md` that this feature produces.

## Requirements

### Requirement 1: Version check and scope

**User Story:** As the maintainer, I want this change to ship in the open v1.4.2 release with no public API change, so that its CHANGELOG entries land in the `## v1.4.2 (unreleased)` section and no application has to change its code.

Traces to: D3, PLAN.md Section 4.2 "Public API".

#### Acceptance Criteria

1. WHEN implementation is about to begin, THE Implementation SHALL run the version lookup of `.kiro/steering/changelog-convention-package.md`, and SHALL stop and ask the user if the `version` in `package.json` is not `1.4.2`, the `## v1.4.2` heading in `CHANGELOG.md` is dated, there is more than one `(unreleased)` heading, or the `(unreleased)` version differs from `package.json`.
2. THE spec directory SHALL stay `1-4-2-powertools-metrics-one-emf-document-is-written`.
3. THE Implementation SHALL NOT add, remove, rename or change the signature of any export of `src/index.js`, `src/lib/tools/index.js` or the TypeScript declarations.
4. THE Implementation SHALL NOT add an environment variable that the package reads, other than `AWS_LAMBDA_MAX_CONCURRENCY`, which Lambda sets.
5. THE Implementation SHALL NOT add a dependency or a peer dependency, and SHALL NOT change the version ranges in `package.json`.
6. THE Implementation SHALL NOT change the metric names, units, namespace resolution or service name resolution of the Baseline.

### Requirement 2: One Metrics instance per operation

**User Story:** As a developer with Powertools metrics on, I want the metrics of one operation published together, under the same names and dimensions as before, so that log volume drops and my dashboards and alarms keep working.

Traces to: D1, PLAN.md Section 6.1, Section 4.2 "Per-operation instances" and "Auto-publish with request dimensions is a trap".

#### Acceptance Criteria

1. THE Metrics helper SHALL hold at most one Operation instance per Operation, each created with the namespace and service name that the Baseline passes to its single `Metrics` instance, and with `defaultDimensions: { operation: <Operation> }`.
2. THE Metrics helper constructor SHALL create the Operation instance for `lambda-init`. `isActive` SHALL return `true` exactly when that instance exists. The `instance` getter SHALL return that instance.
3. THE Metrics helper SHALL create the Operation instances for `cache-read`, `cache-write` and `endpoint-request` on their first Record call. IF creating one throws, THEN THE Metrics helper SHALL write one warning with `console.warn`, SHALL drop the metrics of that Record call, and SHALL try again on the next Record call for that Operation.
4. THE Metrics helper SHALL add metrics only to the Operation instance of the Operation that the Baseline uses for that method: `cache-read` for `recordCacheHit()` and `recordCacheMiss()`, `cache-write` for `recordCacheWrite()`, `endpoint-request` for `recordEndpointRequest()` and `lambda-init` for `recordColdStart()`.
5. THE Metrics helper SHALL NOT call `addDimension()` or `addDimensions()` on any Operation instance.
6. EVERY EMF document that the Metrics helper causes SHALL have `Dimensions` equal to `[["service","operation"]]`, a root `service` value equal to the service name and a root `operation` value equal to the Operation of the instance that wrote it.
7. WHEN a metric of an Operation instance reaches 100 stored values, and Powertools publishes on its own, THE EMF document SHALL still meet criterion 6, and the next value SHALL be stored under the same Operation.
8. THE metric values SHALL be the Baseline values: `CacheHit`, `CacheMiss` and `EndpointError` are `1`, and `ReadLatency`, `WriteLatency` and `EndpointLatency` are `Math.round(durationMs)`. `EndpointError` SHALL be added only when `statusCode >= 400`.
9. `_emit(operation, fn)` SHALL stay the single entry point that every Record call and `recordColdStart()` uses, with the same parameters, so that `test/powertools/helpers/emit-recorder.mjs` still replaces all emission.

### Requirement 3: Immediate mode until the first flush

**User Story:** As a developer whose handler does not call `Response.finalize()` or `tools.flushMetrics()`, I want every metric written as before, so that I lose none.

Traces to: D2, PLAN.md Section 6.2, G2.

#### Acceptance Criteria

1. WHEN the Metrics helper is created, THE Metrics helper SHALL be in Immediate mode.
2. WHILE the Metrics helper is in Immediate mode, WHEN a Record call adds its metrics, THE Metrics helper SHALL publish that Operation instance before the Record call returns, so that one Record call writes one EMF document.
3. WHEN the first Flush runs on a Metrics helper that is not in Multi-concurrency, THE Metrics helper SHALL switch to Batched mode before it publishes, and SHALL stay in Batched mode for the life of the Metrics helper.
4. THE switch of criterion 3 SHALL happen even when no Operation instance holds stored metrics and even when publishing fails.
5. WHILE the Metrics helper is in Batched mode, THE Record calls SHALL add metrics and SHALL NOT publish, except when Powertools publishes on its own (Requirement 2, criterion 7).
6. THE `recordColdStart()` method SHALL publish the `lambda-init` instance before it returns, in either mode, so that `ColdStart` stays one EMF document at Init as D1 of spec `1-4-2-powertools-metrics-coldstart-is-recorded-only-on` requires.
7. THE mode SHALL belong to the Metrics helper instance. A new Metrics helper, for example after `TestHarness.getInternals().resetForTesting()` and a new `initPowertools()`, SHALL start in Immediate mode.

### Requirement 4: Publishing at a flush

**User Story:** As a developer whose handler calls `Response.finalize()`, I want each flush to write at most one EMF document per operation, so that the number of log lines per invocation is predictable.

Traces to: D1, D2, G1, G3, PLAN.md Section 6.1.

#### Acceptance Criteria

1. WHEN a Flush runs, THE Metrics helper SHALL call `publishStoredMetrics()` once on each Operation instance whose `hasStoredMetrics()` returns `true`, and SHALL NOT call it on any other Operation instance.
2. WHEN a Flush runs and no Operation instance holds stored metrics, THE Metrics helper SHALL write nothing, including no Powertools "No application metrics to publish" warning.
3. WHILE the Metrics helper is in Batched mode, FOR every sequence of Record calls between two Flushes, THE second Flush SHALL write at most one EMF document per Operation, plus one more for each time a metric of that Operation reached 100 stored values in that sequence.
4. WHEN a Flush runs, THE values that the Flush publishes SHALL be all the Recorded values stored since the previous publish of each Operation instance, including those of invocations that ended without a Flush.
5. THE Metrics helper SHALL NOT drop, duplicate or move to another Operation any Recorded value, except as Requirement 7, criterion 1 allows on an error.
6. IF publishing one Operation instance throws, THEN THE Flush SHALL write one warning with `console.warn` naming the Operation, SHALL still publish the other Operation instances, and SHALL NOT throw.
7. IF `hasStoredMetrics()` of one Operation instance throws, THEN THE Flush SHALL write one warning with `console.warn`, SHALL skip that Operation instance and SHALL still handle the others.
8. THE `flushMetrics()` function in PowertoolsInit SHALL keep its Baseline signature and its Baseline guard: it calls `flush()` only when the Metrics helper exists and is active, and it never throws.

### Requirement 5: Multi-concurrency stays in Immediate mode

**User Story:** As a developer on Lambda Managed Instances, I want no metrics dropped when an invocation ends without a flush, so that concurrent invocations do not lose data.

Traces to: D2, PLAN.md Section 4.3 "Lambda Managed Instances", Section 7 row 1.

#### Acceptance Criteria

1. THE Metrics helper SHALL read `AWS_LAMBDA_MAX_CONCURRENCY` once, in its constructor, and SHALL apply the Multi-concurrency rule of the Glossary to the value it read.
2. WHILE the Metrics helper was created under Multi-concurrency, THE Metrics helper SHALL stay in Immediate mode, and a Flush SHALL NOT switch it to Batched mode.
3. WHILE the Metrics helper was created under Multi-concurrency, a Flush SHALL still publish any Operation instance that holds stored metrics, as Requirement 4, criteria 1 and 2 describe.
4. THE Metrics helper SHALL NOT log the value of `AWS_LAMBDA_MAX_CONCURRENCY`.

### Requirement 6: ColdStart is unchanged

**User Story:** As a developer with Powertools metrics on, I want `ColdStart` recorded exactly as the coldstart fix defined it, so that this change does not regress it.

Traces to: D1, PLAN.md Section 3 "Recording", Section 4.3 "Sibling verification stays valid".

#### Acceptance Criteria

1. THE Implementation SHALL keep the behavior of Requirements 2 to 4 and 6 of spec `1-4-2-powertools-metrics-coldstart-is-recorded-only-on`: `ColdStart` is recorded once, from `initPowertools()`, only when the initialization type is on-demand, with `operation` `lambda-init`, and `recordColdStart()` is a no-op after its first call.
2. THE `ColdStart` EMF document SHALL hold only the `ColdStart` metric and SHALL have `Dimensions` equal to `[["service","operation"]]`.
3. THE Implementation SHALL NOT reintroduce `markWarm()` or a `#coldStart` field, so that the build check of the Coldstart script (`markWarm` count 0, `lambda-init` count 1 or more) still passes.

### Requirement 7: Metrics never interrupt the caller

**User Story:** As a developer, I want a metrics failure to stay a warning, so that my cache and endpoint calls always complete.

Traces to: PLAN.md Section 4.1 "Fail-open".

#### Acceptance Criteria

1. IF adding a metric to an Operation instance throws, THEN THE Metrics helper SHALL write one warning with `console.warn`, SHALL drop the remaining metrics of that Record call, and SHALL NOT throw.
2. THE Record calls, `recordColdStart()`, `flush()` and `flushMetrics()` SHALL NOT throw for any input or any error raised by Powertools.
3. THE warnings SHALL hold the error message and the Operation, and SHALL NOT hold a Recorded value, the namespace or the service name. The Baseline namespace warning of the constructor and of `initMetrics()` is exempt.
4. WHEN the Metrics helper is not active, THE Record calls, `recordColdStart()` and `flush()` SHALL do nothing and write nothing.

### Requirement 8: Namespace limit

**User Story:** As a developer, I want a namespace that CloudWatch cannot accept to turn metrics off with a warning, so that I am not paying for log lines whose metrics are never published.

Traces to: D6 (S2), PLAN.md Section 3 "Namespace validation is duplicated", Section 4.1 "Namespace fix", Section 6.3.

#### Acceptance Criteria

1. `isValidNamespace()` in `src/lib/utils/MetricsHelper.js` and `isValidNamespace()` in `src/lib/tools/PowertoolsInit.js` SHALL each return `true` exactly when the value meets the Namespace rule.
2. `NAMESPACE_MAX_LENGTH` in `MetricsHelper.js` SHALL be `255`.
3. WHEN the resolved namespace has 256 or more characters, THE PowertoolsInit SHALL turn metrics off with the Baseline warning of `initMetrics()`, with its text changed from `1-256` to `1-255`.
4. THE character pattern and the namespace resolution order (`POWERTOOLS_METRICS_NAMESPACE`, then the service name) SHALL NOT change.
5. THE JSDoc of both validators, of the `MetricsHelper.js` module header, of the constructor `@param namespace` and of `initMetrics()` SHALL say 1 to 255 characters.

### Requirement 9: Documentation

**User Story:** As a developer reading the docs, I want them to say when metrics are written and how many lines to expect, so that I can plan log cost and choose whether to call `flushMetrics()`.

Traces to: D3, PLAN.md Section 6.4, Section 4.2 "Docs to update", G1, G3.

#### Acceptance Criteria

1. THE "Cost" section of `docs/features/tools/powertools-integration.md` SHALL replace the statement that every cache read, cache write and endpoint call writes its own EMF line with the line counts of G1: one line per operation until the first flush in an execution environment, then at most one line per `operation` value per flush, plus one per 100 values of a metric.
2. THE "Automatic flush" section SHALL state: that `Response.finalize()` and `tools.flushMetrics()` flush; that the first flush in an execution environment turns batching on; that a handler that never flushes keeps one line per operation and loses no metrics; that a handler that flushes on some paths only has its unflushed metrics published at the next flush in the same environment and loses them if the environment shuts down first; that, once batching is on, an invocation that times out or crashes before its flush loses its stored metrics and any metrics stored by earlier unflushed invocations in that environment, because Lambda shuts down the runtime after such an invocation even when it reuses the execution environment; and that with `AWS_LAMBDA_MAX_CONCURRENCY` set the package always writes one line per operation.
3. THE Documentation SHALL show one EMF sample of a batched `cache-read` document in a ` ```json ` block, with a value array, and SHALL state that metric names, dimensions and CloudWatch series are the same as before, and that a batched data point carries the time of the flush.
4. THE troubleshooting text that states the namespace limit SHALL say 1 to 255 characters.
5. THE JSDoc of the `MetricsHelper.js` module header, the `MetricsHelper` class, `_emit()`, `flush()`, the `instance` getter and `flushMetrics()` in PowertoolsInit, and the comment above `flushMetrics()` in `types/lib/tools/index.d.ts`, SHALL describe the behavior of Requirements 2 to 5, with `@example` blocks that use only methods that exist.
6. THE Documentation SHALL NOT mention `TestHarness`, `_emit()` or the Operation instances by those names in `docs/`.
7. `scripts/README.md` SHALL describe the Shared library and the Batching script, with its usage, options, exit codes, report location and a link to the Verification file, in the form of its existing `verify-coldstart.mjs` section.
8. THE Documentation edits SHALL change only the parts named in criteria 1 to 7, and SHALL keep every uncommitted edit that other specs made to the same files.

### Requirement 10: Changelog

**User Story:** As a developer reading the release notes, I want to know that metrics are now batched and whether I must act, so that I can check any tool that parses the EMF lines.

Traces to: D3, D6, PLAN.md Section 6.4.

#### Acceptance Criteria

1. THE Final Task SHALL repeat the version lookup of `.kiro/steering/changelog-convention-package.md` before it writes the Changelog Entries.
2. THE Changelog Entries SHALL be one entry under `### Changed` and one under `### Fixed` in `## v1.4.2 (unreleased)`, each in the format `- **Title** - Description. [Spec: ...](...) addresses [#282](...)`, followed by the PATCH sub-bullet that the other v1.4.2 entries use.
3. THE Changed entry SHALL say: that functions with Powertools metrics on that call `Response.finalize()` or `tools.flushMetrics()` write at most one EMF line per `operation` value per flush, from the first flush in each execution environment on; that a handler that never flushes keeps one line per operation; that with `AWS_LAMBDA_MAX_CONCURRENCY` set the output is unchanged; that metric names, dimensions and CloudWatch series are unchanged; that batched data points carry the time of the flush; and that a tool that parses the EMF lines itself must accept value arrays.
4. THE Fixed entry SHALL say that a namespace of 256 characters, which CloudWatch does not accept, now turns metrics off with a warning, and that the documented limit is now 1 to 255 characters.
5. THE Changelog Entries SHALL link `.kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/` and `https://github.com/63klabs/cache-data/issues/282`, using the issues URL form of `bugs.url` in `package.json`.
6. THE Final Task SHALL NOT edit any other CHANGELOG entry, any dated section or any intro text, and SHALL keep every uncommitted edit that other specs made to `CHANGELOG.md`.

### Requirement 11: Tests

**User Story:** As the maintainer, I want tests that fail if a metric is lost, duplicated, published under the wrong operation or published at the wrong time, so that the change cannot regress.

Traces to: PLAN.md Section 4.2 "Tests to change", Section 7 row 3, `test-requirements.md`, `test-execution-monitoring.md`.

#### Acceptance Criteria

1. THE Tests SHALL update `test/powertools/unit/metrics-helper-tests.jest.mjs`, the property tests `operation-dimension`, `latency-metric-accuracy`, `endpoint-error-metric`, `cache-hit-miss-exclusivity` and `namespace-validation`, and `test/powertools/integration/full-powertools-integration-tests.jest.mjs`, so that they assert the behavior of Requirements 2 to 5 and 8 instead of a publish after every Record call and a 256-character limit.
2. THE Tests SHALL include unit tests that: a new Metrics helper is in Immediate mode and one Record call writes one EMF document; the first Flush switches to Batched mode with an empty store and when publishing throws; in Batched mode a Record call writes nothing and the next Flush writes one EMF document per Operation with data; an empty Flush writes nothing and no Powertools warning; a failing Operation instance does not stop the others from publishing; `recordColdStart()` publishes at once in both modes; and `instance` and `isActive` behave as Requirement 2, criterion 2 says.
3. THE Tests SHALL include unit tests that, with `AWS_LAMBDA_MAX_CONCURRENCY` set to `"10"`, a Flush does not switch to Batched mode; and that `""`, `"   "` and an absent variable are not Multi-concurrency.
4. THE Tests SHALL include a unit test that 101 `recordEndpointRequest()` calls in Batched mode followed by one Flush write two `endpoint-request` documents, holding 100 and 1 `EndpointLatency` values, both with `"operation":"endpoint-request"`.
5. THE tests of Requirements 2 to 5 SHALL read the EMF documents that the real `@aws-lambda-powertools/metrics` package writes, by spying on `process.stdout.write` or on the Powertools console, and SHALL parse each line as JSON. They SHALL NOT assert on `test/powertools/helpers/emit-recorder.mjs` records alone.
6. THE Tests SHALL include tests of the two `isValidNamespace()` functions at lengths 0, 1, 255 and 256, and a test that `initPowertools()` with a 256-character `POWERTOOLS_METRICS_NAMESPACE` turns metrics off and writes the warning with `1-255`.
7. THE Tests SHALL include a module-load test in a child process, in the pattern of `test/powertools/integration/powertools-module-load-integration-tests.jest.mjs` and `test/powertools/fixtures/powertools-load-child.cjs`, that loads `src/index.js` with `CACHE_DATA_POWERTOOLS_METRICS=true`, makes three `recordEndpointRequest()` calls through `getMetricsHelper()`, calls `tools.flushMetrics()`, makes three more, calls it again, and finds three `endpoint-request` documents before the first flush and one document with three values after it.
8. THE Tests SHALL add `AWS_LAMBDA_MAX_CONCURRENCY` to `POWERTOOLS_ENV_VARS` in `test/powertools/helpers/env-helper.mjs`, so that the tests save, clear and restore it.
9. THE Tests SHALL include the property tests of the Correctness properties section, each with at least 100 runs, run in-process.
10. THE property tests SHALL NOT pass a `seed` option to `fc.assert`, so that the global `FC_SEED` hook applies.
11. THE property tests SHALL compute their expected values from the generated sequence in the test itself, and SHALL NOT filter a generator by the predicate that the property asserts.
12. THE Tests SHALL restore `process.env`, the PowertoolsInit state and all Jest spies in `afterEach`.
13. THE Tests SHALL make no network calls, SHALL NOT run `npm test` from inside a test, SHALL invoke any child process with `execFile` or `spawn` and an argument array, with a timeout, and SHALL follow the file naming of AGENTS.md 5.3.

### Requirement 12: Shared live-verification library

**User Story:** As the maintainer, I want the build, deploy, test and destroy code shared by every live-verification script, so that a new script does not copy about 2,000 lines and the verified coldstart script keeps working.

Traces to: D4, D7, PLAN.md Section 6.5 "Code layout", Section 4.2 "Shared verification library", Section 8 row "Moving modules".

#### Acceptance Criteria

1. THE generic modules of `scripts/lib/verify-coldstart/` SHALL move to the Shared library: the AWS CLI wrapper (`aws-cli.mjs`), the process runner, the zip writer, the package build, the resource creation and deletion, polling, CloudWatch Logs access, CloudWatch Metrics access, report rendering and redaction, plan rendering, and the shared parts of option parsing and run ids.
2. THE Coldstart script's suite-specific files SHALL stay in `scripts/lib/verify-coldstart/` with their file names: `conditions.mjs`, `evaluators.mjs`, `lambda-handler.cjs` and the code that checks the installed `MetricsHelper.js` for `markWarm` and `lambda-init`.
3. THE Shared library SHALL take from each suite at least: the resource name prefix, the handler file, the packages to install with the packed working tree, the packages that must not be installed, the check that the installed package holds the fix, the conditions, the evaluators and the report sections.
4. THE Coldstart script SHALL keep its options, usage text, confirmation prompt, plan text, report format, exit codes, resource names (`coldstart-verify-<runId>`), cleanup mode and IAM actions.
5. WHEN `node scripts/verify-coldstart.mjs --dry-run --region us-east-1` runs before and after the move, THE two outputs SHALL be equal after the run id and the report path are replaced by placeholders.
6. THE tests in `test/scripts/verify-coldstart/` SHALL keep every assertion. Only their import paths MAY change, and the tests of the generic modules MAY move to `test/scripts/verify-live/` with their assertions unchanged.
7. THE resource name functions SHALL accept the prefix, and SHALL reject a run id that is not 8 lowercase hexadecimal characters.
8. THE Shared library and both scripts SHALL call the AWS CLI and every other program with an argument array, never a shell string, SHALL add no dependency, SHALL run on Node.js 20 or later, and SHALL change nothing in `src/`, `types/` or `package.json`.
9. THE Shared library and both scripts SHALL stay out of the published package (`.npmignore` lists `scripts`).

### Requirement 13: Live-function verification of batching

**User Story:** As the maintainer, I want batching checked on a real Lambda function with one command that cleans up after itself, so that the release rests on observed behavior and the results stay with the spec.

Traces to: D4, D5, D7, V1, V2, G5, PLAN.md Section 6.5, Section 4.1 "Live script" and "Unreachable cache".

#### Acceptance Criteria

1. THE Verification file SHALL hold a How to run section with the prerequisites, the AWS permissions and an IAM example policy, a Setup results block, one section per condition, a Summary of results table and a Status line, in the form of the Verification file of spec `1-4-2-powertools-metrics-coldstart-is-recorded-only-on`.
2. THE IAM example policy SHALL scope IAM, Lambda and CloudWatch Logs actions to names that start with `cachedata-verify-`, SHALL list only the actions that the Batching script calls, and SHALL grant no DynamoDB or S3 action.
3. EACH condition section SHALL list the exact Lambda environment variables, the invocation plan, what to look for in the logs and metrics, the pass rule, and an empty results block for the Tester.
4. THE Verification file and the Batching script SHALL cover the conditions M1 to M6 of PLAN.md Section 6.5: M1 flush on every invocation, M2 never flush, M3 skip the flush on one invocation, M4 the `ColdStart` regression, M5 opted in with metrics off, and M6 not opted in.
5. THE Batching script SHALL be one command, `node scripts/verify-metrics-batching.mjs`, that runs M1 to M6 from build to teardown with no manual step in between.
6. THE Batching script SHALL accept these options and no others except `--help`: `--region <region>`, `--profile <profile>`, `--runtime nodejs22.x|nodejs24.x`, `--arch x86_64|arm64`, `--out <dir>`, `--yes`, `--dry-run` and `--cleanup <runId>`. An unknown option or an invalid value SHALL exit with code 2 and a usage message.
7. THE Batching script SHALL use the exit codes of the Coldstart script: `0` every check of M1 to M6 passed, `1` a check failed or a condition stopped on an error, `2` refused to start and created nothing, `3` the run stopped on an error and deleted what it created, `4` a deletion failed, `130` and `143` after `SIGINT` and `SIGTERM`.
8. THE Batching script SHALL create only an IAM role and a Lambda function, each named `cachedata-verify-metrics-<runId>`, with no tag, and SHALL let Lambda create the log group `/aws/lambda/cachedata-verify-metrics-<runId>`. THE role SHALL have only the `AWSLambdaBasicExecutionRole` managed policy attached.
9. THE Batching script SHALL NOT create a DynamoDB table or an S3 bucket. THE handler SHALL call `Cache.init()` with a table name and a bucket name that start with `cachedata-verify-metrics-<runId>` and that the run never creates.
10. THE Batching script SHALL NOT create anything before it has identified the target, SHALL print the account id, the Region, the profile (if any) and the resources it will create, and SHALL proceed only on `--yes` or a typed `yes`, as Requirement 12, criterion 13 of spec `1-4-2-powertools-metrics-coldstart-is-recorded-only-on` describes for the Coldstart script.
11. WHEN `--dry-run` is given, THE Batching script SHALL print the plan and exit with code 0 after making zero AWS CLI calls, zero network calls and no change to the file system.
12. THE Batching script SHALL delete only what it created, by exact name, in a `finally` block and on `SIGINT` and `SIGTERM`. A resource that is already gone SHALL NOT count as a failure. WHEN `--cleanup <runId>` is given, it SHALL delete the role, function and log group named for that run id and nothing else, and SHALL exit with code 0 when nothing is left.
    12.1. SEC-REQ-13.12-SEM-20-1 [SECURITY: input-validation] WHEN the cleanup run identifier is supplied, THE BatchingScript SHALL reject the command before calling the AWS CLI unless the identifier matches `/^[a-f0-9]{8}$/`.
13. THE Batching script SHALL wait by polling with a timeout, never by a fixed sleep, and SHALL NOT evaluate a negative check until the `REPORT` lines of the condition's invocations have arrived.
14. EACH condition SHALL set a `POWERTOOLS_SERVICE_NAME` that holds the run id and the condition id, so that the CloudWatch Metrics checks count only the data points of that condition and that run.
15. THE handler SHALL require the package at module scope, SHALL run the number of `CacheableDataAccess.getData()` calls and extra endpoint calls that the invocation payload asks for, including at least one call to a URL that returns a status of 400 or more, SHALL flush according to `VERIFY_FLUSH` (`always`, `never` or `skip-once`), and SHALL return `tools.PowertoolsInit.getState()`, the counts of cache reads, cache writes and endpoint calls it made, and the endpoint status codes it received.
16. THE M1 to M3 checks SHALL compare the EMF documents of each invocation and the CloudWatch Metrics `SampleCount` and `Sum` of each metric with the counts and status codes that the handler returned. The `EndpointError` check SHALL fail with a detail that says so when no endpoint status of 400 or more was received.
17. THE M1 check SHALL fail when an invocation after the first flush in its environment writes more than one EMF document for an Operation without a metric having reached 100 values, or when any log line holds the Powertools "No application metrics to publish" warning.
18. THE pass or fail evaluation of every check SHALL be done by pure functions that make no AWS CLI call, start no process and read no file. THE Tests SHALL cover each evaluator with at least one passing and one failing input.
19. THE Batching script SHALL write a Markdown report and a JSON report to `<out>/<runId>/` (default `./.verify-output/`), SHALL refuse an `--out` directory inside the repository that Git does not ignore, and SHALL pass every log line, response and error message that it puts in a report through `redact()`. THE run SHALL fail with exit code 1 when the 12-digit account id appears in either report after redaction.
20. THE report SHALL hold a block of rows ready to paste into the Summary of results table and a block with the values of the Setup results block, including the commit, the working tree state, the result of the fix check and the installed `@aws-lambda-powertools/metrics` version.
21. THE build SHALL stop before it creates anything when the installed package does not hold this feature's change, by a check that the design defines.
22. BEFORE any code of the Batching script is written, THE design SHALL confirm with a local `node -e` probe, with the AWS clients stubbed to throw an access-denied error and no network call, that one `CacheableDataAccess.getData()` call records `cache-read`, `endpoint-request` and `cache-write`, and SHALL define the `Cache.init()` parameters that the handler uses. IF the probe shows a path that skips one of them, THEN the agent SHALL stop and report the finding to the user, and the conditions SHALL use endpoint calls only, with no `getData()` call, only if the user agrees (D5).
23. THE agent SHALL NOT run the Batching script except with `--help` or `--dry-run`, SHALL NOT run `--cleanup`, SHALL NOT call any `aws` command, SHALL NOT write in any results block, the Summary of results table or the Status line, and MAY run `node --check` and the unit tests of the script modules.
24. THE `tasks.md` SHALL include a task for the Tester that points to the Verification file. THE agent SHALL NOT mark that task complete.
25. THE Final Task SHALL NOT start until the Summary of results table has a result for each of M1 to M6. IF a result is missing, THEN the agent SHALL stop and ask the user.
26. IF M6 fails, THEN the v1.4.2 release SHALL be blocked and PLAN.md SHALL be reopened, because the failure affects functions that are not opted in. IF any of M1 to M5 fails, THEN the agent SHALL stop, report the recorded result to the user, and not change the Implementation until the user decides what to do.

### Requirement 14: Validation

**User Story:** As the maintainer, I want the full suite to pass before this change is committed, so that the npm publish pipeline is not blocked.

Traces to: `test-requirements.md`, `test-execution-monitoring.md`, AGENTS.md 13.2.

#### Acceptance Criteria

1. WHEN the change is complete, THE Implementation SHALL pass `npm test` with exit code 0.
2. WHEN the change is complete, THE Implementation SHALL pass `npm run test:types`.
3. WHEN the documentation tests run with `npm test -- test/documentation/`, they SHALL pass, and `node scripts/audit-documentation.mjs` SHALL report no new finding for the changed files.
4. WHEN a new or changed test file is run alone with `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`, it SHALL pass.
5. WHEN the property tests of this feature run under three different `FC_SEED` values, they SHALL pass each time.
6. WHEN a test run ends, no Jest process SHALL be left running (`ps aux | grep -E "jest" | grep -v grep`).
7. WHEN the change is complete, `git status` SHALL show changes from this feature only in `src/lib/utils/MetricsHelper.js`, `src/lib/tools/PowertoolsInit.js`, `types/lib/tools/index.d.ts` (comment only), `docs/features/tools/powertools-integration.md`, `test/`, `CHANGELOG.md`, `scripts/verify-coldstart.mjs`, `scripts/lib/verify-coldstart/`, `scripts/lib/verify-live/`, `scripts/verify-metrics-batching.mjs`, `scripts/lib/verify-metrics-batching/`, `scripts/README.md` and this spec directory.

## Correctness properties

These properties are tested with fast-check, in-process, against the real `@aws-lambda-powertools/metrics` package, by parsing the EMF documents written to standard output (Requirement 11, criteria 5 and 9 to 11). A **step** is one of: a Record call with a generated method, duration from 0 to 10,000 and status code from 100 to 599; or a Flush. Sequences hold 1 to 300 steps, so some reach 100 values of one metric.

**Property 1: No loss, no duplication.** For every sequence of steps on a new Metrics helper, followed by one final Flush, the multiset of values published for each pair of Operation and metric name equals the multiset of values that the test computes from the steps. Validates Requirement 2, criteria 4 and 8, Requirement 3, criteria 2 and 5, and Requirement 4, criteria 4 and 5.

**Property 2: Right operation.** For every sequence of steps, every published EMF document has `Dimensions` `[["service","operation"]]`, and every metric in it belongs to the document's `operation` value by the mapping of Requirement 2, criterion 4. Validates Requirement 2, criteria 4 to 7.

**Property 3: Immediate until the first flush.** For every sequence of steps, each Record call before the first Flush writes exactly one EMF document, and each Record call after it writes none unless a metric of that Operation reaches 100 stored values. Validates Requirement 3, criteria 1 to 3 and 5.

**Property 4: Bounded documents per flush.** For every sequence of steps, each Flush after the first writes, for each Operation, at most 1 plus the number of times a metric of that Operation reached 100 stored values since the previous Flush, and an Operation with no stored values writes nothing. Validates Requirement 4, criteria 1 to 3.

**Property 5: Multi-concurrency.** For every sequence of steps on a Metrics helper created with `AWS_LAMBDA_MAX_CONCURRENCY` set to a generated non-empty value, every Record call writes exactly one EMF document, whatever Flushes come before it. Validates Requirement 5, criteria 1 to 3.

**Property 6: Namespace rule.** For every string drawn from strings of the pattern's characters with lengths 0 to 300, and from arbitrary strings, both `isValidNamespace()` functions return the same result, and that result is `true` exactly when the length is 1 to 255 and the string matches `/^[a-zA-Z0-9._\-/@]+$/`. The oracle is written in the test. Validates Requirement 8, criteria 1 and 4.

## Out of scope

- In-memory cache hits and in-memory-only mode recording no `CacheHit` (spin-off S1, D6). A separate issue.
- Merging the two namespace validators into one (PLAN.md Section 7, Note).
- Setting EMF timestamps to the time of each operation (PLAN.md Section 7, Note).
- Dropping or renaming the `operation` dimension, or one EMF document per invocation across operations (PLAN.md D1, Q1 option B).
- A new environment variable to turn batching on or off (PLAN.md Q2 option C).
- Detecting invocation boundaries, or flushing at the start of the next invocation.
- Creating a DynamoDB table or S3 bucket for live verification (PLAN.md Q5 option B).
- Renaming the Coldstart script's resources or editing its spec's Verification file (D7).
- Tracer subsegment nesting ([#281](https://github.com/63Klabs/cache-data/issues/281)).
- Infrastructure, IAM and template changes in the package.
- Editing the specs of #278, #283 or any released spec.

## Traceability

| Plan item | Requirements |
|-----------|--------------|
| D1 one `Metrics` instance per operation | 2, 4, 6, Properties 1, 2, 4 |
| D2 immediate until the first flush; immediate under Multi-concurrency | 3, 5, Properties 3, 5 |
| D3 v1.4.2 PATCH, docs and changelog | 1, 9, 10 |
| D4 shared live-verification library | 12 |
| D5 unreachable cache in the live function, design probe | 13 (criteria 9, 15, 22) |
| D6 S1 out of scope; S2 namespace limit folded in | 8, Property 6, Out of scope |
| D7 `cachedata-verify-` prefix | 13 (criteria 2, 8, 9, 12) |
| V1, V2 runtime verification | 13 (criteria 4, 16, 17) |
| G1 predictable line count | 4 (criterion 3), 9 (criterion 1), Property 4 |
| G3 partial flushing | 4 (criterion 4), 9 (criterion 2), 13 (M3) |
| G5 live cache path probe | 13 (criterion 22) |
| Section 4.1 fail-open, redaction | 7, 13 (criterion 19) |
| Section 4.3 sibling verification stays valid | 6, 12 (criteria 4 to 6) |
| Section 8 risks | 2 (criterion 7), 4 (criterion 2), 10 (criterion 3), 12 (criteria 5, 6), 13 (criteria 19, 22) |

<!-- spec-it-safe:reviewed v1
Requirements already hardened by Specification Hardening Engine, as hashes of their text.
A re-run hardens only requirements whose hash is missing here.
ea459220dded 1a03cc583457 88d88b97b941 d3f46dec62f3 5c167c9f018a bfb2cff7c2d7 4222b01519ba 03d6a62f3077
5d38ace14fdd 73bea0e3afeb be32a0b8f63b 336d8897f90a b83ca44abc1a 4efadf1769b7 f3b5f267ec89 7e51e8849231
cefe70f39e8a f3231f7e837d 60d06b9ebd37 6a8e52a9a362 c06db31c1ebb e56b7592affb 3d45e381b736 fb6e3c6d8abe
33b06ff03ab5 a0d92d40c88c d99d997225ca 3f6111134e49 da984cbbe188 5541b6bfab6d e84b41418546 fd1493cc4a96
302c3dd621e4 dc9a53e695e1 06fe685c940e 2a36e82bb1ad ae432676f185 0217e9c71432 9336312f3320 5997ab5bf9e6
66294b85d516 0facca333bbc cb33e6613c78 cc1d0e1385db f11a1574d47f 47cd5ed45762 56a5c133d254 b0483c755500
0a5aa127fee2 c03648ddfc6f ccf50634fb72 ebacea577055 31bf80350f86 bad77e06d4b2 ad2fda31f77b 7828f772f896
ca0373faf04d 55226655b702 c46d2a1934ed 1a8b891b30f1 9b39ea191695 89bea333f6ea 5543045234d3 9f8c3bd36048
4f6db2058fdf b1cc4f24c029 5b8fbfaee098 83ff1a65c0d8 723108d312c5
-->
