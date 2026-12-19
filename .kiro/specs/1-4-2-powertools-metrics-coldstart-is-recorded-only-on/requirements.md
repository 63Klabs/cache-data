# Requirements Document

## Introduction

When the Powertools metrics integration is on, the `ColdStart` metric is recorded only by `Endpoint.send()`, the first time it runs in the process, with the `operation` dimension `endpoint-request` (`src/lib/dao-endpoint.js:73, 303-311`). A function that never calls an endpoint never records it. A function whose first endpoint call comes on a later invocation records it on a warm invocation. `MetricsHelper.markWarm()` has no caller in `src/` (ISSUE.md; PLAN.md Section 2, claims 1 to 4).

This feature:

1. Records `ColdStart` once, from `initPowertools()`, while the package loads in the Lambda Init phase (D1).
2. Records it only when `AWS_LAMBDA_INITIALIZATION_TYPE` is `on-demand` (D2).
3. Gives it the `operation` dimension value `lambda-init` (D3).
4. Removes the recording from `Endpoint.send()` (step 4).
5. Removes `MetricsHelper.markWarm()` (D4).
6. Updates the docs, JSDoc and CHANGELOG, and adds a live-function verification in [VERIFICATION.md](VERIFICATION.md) (steps 7 to 9, D5).

Decisions are recorded in [PLAN.md](PLAN.md), which is locked. References such as (D3) or (step 4) point there. Step numbers are the items of PLAN.md Section 6.

> **Note**: No supported release emitted `ColdStart`, because the package did not start the Powertools integration before v1.4.2 ([#278](https://github.com/63Klabs/cache-data/issues/278)). Only applications that required `PowertoolsInit` by its internal path and called `initPowertools()` themselves in v1.3.15 through v1.4.1 could have received it (PLAN.md Section 2, claim 6). This feature ships in v1.4.2 as a PATCH, with no change to any public API.

## Glossary

- **PowertoolsInit**: the internal module `src/lib/tools/PowertoolsInit.js`.
- **Metrics helper**: the `MetricsHelper` instance (`src/lib/utils/MetricsHelper.js`) that `getMetricsHelper()` in PowertoolsInit returns. It is **active** when it exists and its `isActive` getter returns `true`.
- **Opted in**, **Opted-in path**, **Early return**, **Summary line** and **Run-once guard**: as defined in the requirements of `1-4-2-powertools-integration-never-starts-the-package`. The Summary line is the one `[PowertoolsInit] tracer=<name> logger=<on|off> metrics=<on|off>` line that `writeSummaryLine()` writes on the Opted-in path.
- **Metrics on**: the function is Opted in, `getState().metrics` is `true` and the Metrics helper is active.
- **Initialization type**: the value of the environment variable `AWS_LAMBDA_INITIALIZATION_TYPE`, which Lambda sets and which stays the same for the life of an execution environment.
- **On-demand**: the Initialization type with surrounding whitespace removed (`String.prototype.trim()`) equals the string `on-demand` exactly, with the same case. Every other value, including an absent or empty variable, `provisioned-concurrency` and `snap-start`, is **not on-demand**.
- **ColdStart metric**: the EMF metric named `ColdStart`, unit Count, value `1`.
- **ColdStart record**: one emission of the ColdStart metric through the Metrics helper.
- **Endpoint path**: `Endpoint.send()` in `src/lib/dao-endpoint.js`.
- **Verification file**: [VERIFICATION.md](VERIFICATION.md) in this spec directory.
- **Tester**: the person who runs the Verification file on a test-stage Lambda function.
- **Baseline**: the package at `dev` `a63cee3`, before this feature's changes.
- **Implementation**, **Tests**, **Documentation**, **Changelog Entry** and **Final Task**: the code, the test files, the docs and JSDoc changes, the `CHANGELOG.md` entry and the last task of `tasks.md` that this feature produces.

## Requirements

### Requirement 1: Version check and scope

**User Story:** As the maintainer, I want this fix to ship in the open v1.4.2 release with no public API change, so that its CHANGELOG entry lands in the `## v1.4.2 (unreleased)` section and no application has to change its code.

Traces to: PLAN.md header, Section 4.2 "Compatibility".

#### Acceptance Criteria

1. WHEN implementation is about to begin, THE Implementation SHALL run the version lookup of `.kiro/steering/changelog-convention-package.md`, and SHALL stop and ask the user if the `version` in `package.json` is not `1.4.2`, the `## v1.4.2` heading in `CHANGELOG.md` is dated, there is more than one `(unreleased)` heading, or the `(unreleased)` version differs from `package.json`.
2. THE spec directory SHALL stay `1-4-2-powertools-metrics-coldstart-is-recorded-only-on`.
3. THE Implementation SHALL NOT add, remove, rename or change the signature of any export of `src/index.js`, `src/lib/tools/index.js` or the TypeScript declarations.
4. THE Implementation SHALL NOT add a new environment variable that the package reads, other than `AWS_LAMBDA_INITIALIZATION_TYPE`, which Lambda sets.
5. THE Implementation SHALL NOT add a dependency or a peer dependency, and SHALL NOT change the version ranges in `package.json`.

### Requirement 2: ColdStart is recorded at start-up

**User Story:** As a developer with Powertools metrics on, I want one ColdStart data point for each new execution environment, whatever my handler does, so that the metric counts cold starts for functions that never call an endpoint.

Traces to: D1, step 1, PLAN.md Section 4.2 "Correctness".

#### Acceptance Criteria

1. WHEN `initPowertools()` runs for the first time in a process, and Metrics is on, and the Initialization type is On-demand, THE PowertoolsInit SHALL make exactly one ColdStart record.
2. THE ColdStart record of criterion 1 SHALL be made after the Summary line is written, inside the `try` block of `initPowertools()`.
3. WHEN `initPowertools()` is called again in the same process, THE PowertoolsInit SHALL make no further ColdStart record (Run-once guard).
4. THE ColdStart record SHALL NOT depend on any call to `Cache`, `CacheableDataAccess`, `endpoint`, `ClientRequest`, `Response`, `flushMetrics()` or `DebugAndLog.addLambdaContext()`.
5. WHEN the package is loaded at module scope of a Lambda handler, THE ColdStart record SHALL be written during the Init phase, before the first invocation starts. This criterion is checked on a live function (Requirement 12).
6. THE ColdStart record SHALL be published at once by the Metrics helper's existing `_emit()`, so that it is written as its own EMF line without a call to `flushMetrics()`.

### Requirement 3: Initialization type gate

**User Story:** As a developer who uses provisioned concurrency, or who runs the package outside Lambda, I want no ColdStart data point from environments that no request waited on, so that the metric is not inflated and local runs and test suites write nothing new.

Traces to: D2, step 2, PLAN.md Section 3 "Powertools' own heuristic" and "Lambda behavior".

#### Acceptance Criteria

1. IF the Initialization type is not On-demand, THEN THE PowertoolsInit SHALL make no ColdStart record.
2. THE gate SHALL compare the trimmed Initialization type with `on-demand` exactly, with the same case, and SHALL treat every other value, including unknown future values, as not On-demand.
3. THE gate SHALL be implemented in the package, and SHALL NOT rely on `Utility.getColdStart()` or any other cold-start logic of a Powertools package.
4. THE PowertoolsInit SHALL read `AWS_LAMBDA_INITIALIZATION_TYPE` only on the Opted-in path and only when Metrics is on. The Early return SHALL NOT read it.
5. THE Implementation SHALL NOT log, print or include the value of `AWS_LAMBDA_INITIALIZATION_TYPE` in any metric, dimension or error message.

### Requirement 4: Dimension of the ColdStart metric

**User Story:** As an operator who builds dashboards and alarms, I want ColdStart under a dimension that describes what it counts and that stays apart from my own Powertools ColdStart metric, so that the series is not mislabelled or double-counted.

Traces to: D3, step 3, PLAN.md Section 5 "Double counting".

#### Acceptance Criteria

1. THE ColdStart record SHALL carry the dimensions `service` and `operation`, with `operation` set to `lambda-init`, and no other dimension.
2. THE ColdStart record SHALL NOT carry `operation` set to `endpoint-request`.
3. THE Implementation SHALL NOT change the name, unit, dimension keys or `operation` value of the other six metrics: `CacheHit`, `CacheMiss` and `ReadLatency` (`cache-read`), `WriteLatency` (`cache-write`), and `EndpointLatency` and `EndpointError` (`endpoint-request`).
4. THE Implementation SHALL NOT use `Metrics.captureColdStartMetric()` or `Metrics.singleMetric()` to make the ColdStart record.

### Requirement 5: No ColdStart from the Endpoint path

**User Story:** As a developer, I want endpoint requests to stop recording ColdStart, so that a first endpoint call on a warm invocation is not counted as a cold start.

Traces to: step 4, item 7a, PLAN.md Section 2 claims 1 and 3.

#### Acceptance Criteria

1. THE Endpoint path SHALL make no ColdStart record, for any number of `Endpoint.send()`, `endpoint.send()`, `endpoint.get()` or `endpoint.getDataDirectFromURI()` calls, in any invocation.
2. THE Implementation SHALL remove the module variable `_coldStartRecorded` and the block that calls `recordColdStart()` from `src/lib/dao-endpoint.js`.
3. THE Endpoint path SHALL keep recording `EndpointLatency` and `EndpointError` and SHALL keep its tracing subsegments as in the Baseline.
4. THE Endpoint path's return values, thrown errors and log lines SHALL be the same as in the Baseline.

### Requirement 6: MetricsHelper cold-start methods

**User Story:** As a maintainer, I want the internal Metrics helper to hold only cold-start code that something uses, so that its JSDoc describes what the package does.

Traces to: D4, step 5.

#### Acceptance Criteria

1. THE Implementation SHALL remove `MetricsHelper.markWarm()` and the private field `#coldStart`.
2. THE `MetricsHelper.recordColdStart()` method SHALL keep its name and take no parameters.
3. WHEN `recordColdStart()` is called more than once on the same Metrics helper, THE Metrics helper SHALL emit the ColdStart metric only on the first call (`#coldStartRecorded` guard).
4. WHEN the Metrics helper is not active, THE `recordColdStart()` method SHALL emit nothing and SHALL NOT throw.
5. THE `MetricsHelper` class SHALL stay internal: in `src/lib/utils/`, marked `@private`, and not exported from `src/lib/tools/index.js` or `src/index.js`.

### Requirement 7: Unchanged behavior

**User Story:** As a developer whose function is not opted in, or has metrics off, I want nothing new in my logs or metrics, so that this fix changes only functions that asked for Powertools metrics.

Traces to: PLAN.md Section 4.2 "Compatibility" and "Test-suite side effect", Section 8.

#### Acceptance Criteria

1. WHILE the function is Not opted in, THE package SHALL write the same output as in the Baseline, and SHALL make no ColdStart record.
2. WHILE the function is Opted in and `getState().metrics` is `false`, THE PowertoolsInit SHALL make no ColdStart record.
3. WHILE the Metrics helper is not active, for example because `@aws-lambda-powertools/metrics` cannot be imported or the namespace is invalid, THE PowertoolsInit SHALL make no ColdStart record.
4. THE Summary line and the return value of `getState()` SHALL be the same as in the Baseline for every combination of Powertools flags.
5. THE Implementation SHALL NOT add a `require()` of any package to the Early return.
6. WHEN the Jest suite runs without `AWS_LAMBDA_INITIALIZATION_TYPE` set, THE package SHALL make no ColdStart record, so that the existing tests see no extra EMF line.

### Requirement 8: Errors never stop the package

**User Story:** As a developer, I want a failure in cold-start recording to be harmless, so that metrics can never stop my function from loading.

Traces to: PLAN.md Section 4.1.

#### Acceptance Criteria

1. IF making the ColdStart record throws, THEN THE PowertoolsInit SHALL catch the error, write one `console.warn` line through the existing handlers of `_emit()` or `initPowertools()`, and finish loading.
2. IF making the ColdStart record throws, THEN `initPowertools()` SHALL still return the same `getState()` value it would return without the error.
3. THE warning of criterion 1 SHALL contain only the error message, and SHALL NOT contain environment variable values or Lambda context data.

### Requirement 9: Documentation

**User Story:** As a developer reading the docs, I want them to say when ColdStart is emitted, with which dimension, and when it is not, so that I can build correct dashboards and alarms.

Traces to: step 7, item 7b, PLAN.md Section 4.2 "Docs to update", Section 8.

#### Acceptance Criteria

1. THE Documentation SHALL change the `ColdStart` row of the "Emitted metrics" table in `docs/features/tools/powertools-integration.md` to say that it is emitted once, when an on-demand execution environment initializes, with `operation` `lambda-init`.
2. THE Documentation SHALL state that environments initialized for provisioned concurrency or SnapStart, and runs outside Lambda, do not emit `ColdStart`, and that `AWS_LAMBDA_INITIALIZATION_TYPE` decides this.
3. THE Documentation SHALL state that the data point carries the time of the Init phase, and SHALL name the two counting edge cases: an on-demand environment that Lambda initializes ahead of a request and never invokes, and an Init that Lambda retries after a timeout.
4. THE Documentation SHALL state that `ColdStart` no longer depends on endpoint requests, and that the `endpoint-request` value is used only by `EndpointLatency` and `EndpointError`.
5. THE "Functions that already use Powertools" section SHALL say that the package's `ColdStart` uses `operation` `lambda-init`, so it is kept apart from a `ColdStart` that the application records with its own Powertools `Metrics`, and that the two should not be summed as one count.
6. THE "Viewing metrics in CloudWatch" section SHALL list `lambda-init` among the `operation` values.
7. THE "Metrics not appearing in CloudWatch" troubleshooting list SHALL say that `ColdStart` appears only for on-demand environments, at Init.
8. THE JSDoc of the `MetricsHelper.js` module header, of `recordColdStart()` and of the PowertoolsInit module header and `initPowertools()` SHALL describe the behavior of Requirements 2 to 4 and 6, with `@example` blocks that use only methods that exist.
9. THE Documentation SHALL NOT mention `markWarm()`, `TestHarness` or the Endpoint path as a source of `ColdStart`.
10. THE Documentation edits to `docs/features/tools/powertools-integration.md` SHALL change only the parts named in criteria 1 to 7, and SHALL keep every uncommitted edit that other specs made to that file.

### Requirement 10: Changelog

**User Story:** As a developer reading the release notes, I want to know that ColdStart changed and whether I must act, so that I can repoint an alarm if I had one.

Traces to: step 8, PLAN.md Section 5, Section 8 row 1.

#### Acceptance Criteria

1. THE Final Task SHALL repeat the version lookup of `.kiro/steering/changelog-convention-package.md` before it writes the Changelog Entry.
2. THE Changelog Entry SHALL be one entry under `### Fixed` in `## v1.4.2 (unreleased)`, in the format `- **Title** - Description. [Spec: ...](...) addresses [#283](...)`.
3. THE Changelog Entry SHALL say that `ColdStart` is now recorded once per on-demand execution environment at Init, whatever the handler does, with `operation` `lambda-init`, and that endpoint requests no longer record it.
4. THE Changelog Entry SHALL say that provisioned-concurrency and SnapStart environments, and runs outside Lambda, do not record it.
5. THE Changelog Entry SHALL say that it affects v1.3.15 through v1.4.1 only for applications that started the integration themselves, and that those applications must repoint any dashboard or alarm from `operation` `endpoint-request` to `lambda-init`.
6. THE Changelog Entry SHALL link `.kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on/` and `https://github.com/63klabs/cache-data/issues/283`, using the issues URL form of the other v1.4.2 entries.
7. THE Final Task SHALL NOT edit any other CHANGELOG entry, any dated section or any intro text, and SHALL keep every uncommitted edit that other specs made to `CHANGELOG.md`.

### Requirement 11: Tests

**User Story:** As the maintainer, I want tests that fail if ColdStart is recorded in the wrong place, the wrong number of times or under the wrong dimension, so that the fix cannot regress.

Traces to: step 6, PLAN.md Section 4.2 "Tests that change" and "Tests to add", `test-requirements.md`, `test-execution-monitoring.md`.

#### Acceptance Criteria

1. THE Tests SHALL update `test/powertools/unit/metrics-helper-tests.jest.mjs`, `test/powertools/integration/full-powertools-integration-tests.jest.mjs` and `test/powertools/property/operation-dimension-property-tests.jest.mjs` so that they assert `lambda-init` for `recordColdStart()` and no longer call `markWarm()`.
2. THE Tests SHALL include a unit test that `recordColdStart()` emits once, with `operation` `lambda-init`, and is a no-op on later calls and when the Metrics helper is not active.
3. THE Tests SHALL include tests of `initPowertools()` that check, after `TestHarness.getInternals().resetForTesting()`: one ColdStart record with Metrics on and an On-demand Initialization type; none for `provisioned-concurrency`, `snap-start`, an empty value, an absent variable, Metrics off, a Metrics helper that is not active, and Not opted in; and none on a second `initPowertools()` call.
4. THE Tests SHALL include a test that the ColdStart record comes after the Summary line.
5. THE Tests SHALL include a test that `Endpoint.send()` makes no ColdStart record on the first and later calls, with Metrics on and an On-demand Initialization type, and that it still records `EndpointLatency`.
6. THE Tests SHALL include a test that a throw during the ColdStart record writes a warning, does not throw from `initPowertools()`, and leaves its return value unchanged.
7. THE Tests SHALL include a module-load test, in a child process, in the pattern of `test/powertools/integration/powertools-module-load-integration-tests.jest.mjs` and `test/powertools/fixtures/powertools-load-child.cjs`, that loading `src/index.js` with `CACHE_DATA_POWERTOOLS_METRICS=true` and `AWS_LAMBDA_INITIALIZATION_TYPE=on-demand` writes one ColdStart EMF line with `"operation":"lambda-init"` after the Summary line, and that the same load without `AWS_LAMBDA_INITIALIZATION_TYPE` writes none.
8. THE Tests SHALL add `AWS_LAMBDA_INITIALIZATION_TYPE` to `POWERTOOLS_ENV_VARS` in `test/powertools/helpers/env-helper.mjs`, so that the tests save, clear and restore it.
9. THE Tests SHALL include the property tests of the Correctness properties section, each with at least 100 runs, run in-process.
10. THE property tests SHALL NOT pass a `seed` option to `fc.assert`, so that the global `FC_SEED` hook applies.
11. THE property test generators SHALL NOT be filtered by the predicate that the property asserts. The oracle for the gate SHALL be written in the test as `value.trim() === "on-demand"` and SHALL NOT call the Implementation's gate.
12. THE Tests SHALL restore `process.env`, the PowertoolsInit state and all Jest spies in `afterEach`.
13. THE Tests SHALL make no network calls, SHALL NOT run `npm test` from inside a test, SHALL invoke any child process with `execFile` or `spawn` and an argument array, with a timeout, and SHALL follow the file naming of AGENTS.md 5.3.

### Requirement 12: Live-function verification

**User Story:** As the maintainer, I want the fix checked on a real Lambda function with exact settings and recorded results, so that the release rests on observed behavior and the results stay with the spec.

Traces to: D5, V1, PLAN.md Section 6 step 9, Section 8 rows "behaves differently on a live function" and "results are not recorded".

#### Acceptance Criteria

1. THE live-function checks SHALL be specified in the Verification file, with a How to run section, a Setup results block and one section per test condition.
2. EACH condition section SHALL list the exact Lambda environment variables, whether to add the Powertools packages, the steps (which the automation of criteria 10 to 23 runs), what to look for in the logs and metrics, the pass rule, and an empty results block for the Tester.
3. THE Verification file SHALL cover at least: Metrics on with a handler that uses no cache-data operation (C1), Metrics on with an endpoint call (C2), several new environments at once with a CloudWatch Metrics check (C3), Opted in with metrics off (C4), Not opted in (C5), and, as optional, provisioned concurrency with a cleanup step (C6).
4. IF the Implementation changes the Summary line, the EMF line, the handler API or any other value that the Verification file expects, THEN THE Implementation SHALL update the expected values and instructions in the Verification file before the Tester runs it.
5. THE agent SHALL NOT run the Verification file's steps against a live function, SHALL NOT write in any results block or the summary table, and SHALL NOT change its status line.
6. THE `tasks.md` SHALL include a task for the Tester that points to the Verification file. THE agent SHALL NOT mark that task complete.
7. THE Final Task SHALL NOT start until the Verification file's summary table has a result for each of C1 to C5. IF a required result is missing, THEN the agent SHALL stop and ask the user.
8. IF C5 fails, THEN the v1.4.2 release SHALL be blocked and PLAN.md SHALL be reopened, because the failure affects functions that are Not opted in.
9. IF C1, C2, C3 or C4 fails, THEN the agent SHALL stop, report the recorded result to the user, and not change the Implementation until the user decides what to do.
10. THE Verification automation SHALL be one command, `node scripts/verify-coldstart.mjs`, that runs C1 to C5 (and C6 with `--with-c6`) from build to teardown with no manual step in between. The Verification file SHALL give the Tester that one command and SHALL NOT ask the Tester to run the individual `aws` commands of the conditions by hand.
11. THE Verification automation SHALL create its own throwaway IAM role and Lambda function, each named `coldstart-verify-<runId>` where `<runId>` is a random suffix of 8 lowercase hexadecimal characters, and SHALL NOT tag either of them, so the script needs no tagging permission. THE role SHALL have only the `AWSLambdaBasicExecutionRole` managed policy attached.
12. THE Verification automation SHALL delete only the resources it created, in a `finally` block and on `SIGINT` and `SIGTERM`: for C6 the provisioned-concurrency configuration, the alias and the published version; then the function, the log group `/aws/lambda/coldstart-verify-<runId>` and the role with its policy attachment. A resource that is already gone SHALL NOT count as a cleanup failure. IF a call fails with an access-denied error, THEN the Verification automation SHALL print the missing action named in the error and the `--cleanup <runId>` command, and SHALL delete what it created. IF a deletion fails, THEN the Verification automation SHALL print the failure and the `--cleanup <runId>` command, and SHALL exit with a non-zero code.
13. THE Verification automation SHALL NOT create anything before it has identified the target. IF `aws sts get-caller-identity` fails, or the Region cannot be determined, THEN it SHALL exit with code 2 and create nothing. Otherwise it SHALL print the account id, the Region, the profile (if any) and the list of resources it will create, and SHALL proceed only when the Tester passes `--yes` or types `yes` at an interactive prompt. WHEN standard input is not a terminal and `--yes` is absent, THEN it SHALL exit with code 2 and create nothing.
14. WHEN `--dry-run` is given, THE Verification automation SHALL print the plan (the resources, the options in effect, the conditions and the report path) and exit with code 0 after making zero AWS CLI calls, zero network calls and no change to the file system.
15. THE Verification automation SHALL accept these options and no others except `--help`: `--region <region>`, `--profile <profile>`, `--runtime nodejs22.x|nodejs24.x`, `--arch x86_64|arm64`, `--with-c6`, `--out <dir>`, `--yes`, `--dry-run` and `--cleanup <runId>`. An unknown option or an invalid value SHALL exit with code 2 and a usage message.
16. THE Verification automation SHALL run the conditions with the environment variables and checks of C1 to C6 in the Verification file, and SHALL exit with code 0 only when every check of C1 to C5 passed, and, with `--with-c6`, every check of C6. C6 SHALL NOT count when `--with-c6` is absent. A C6 invocation that Lambda ran on an on-demand environment SHALL be noted and SHALL NOT count as a failure.
17. THE Verification automation SHALL wait for logs and metrics by polling with a timeout, not by a fixed sleep: it SHALL retry `create-function` on `InvalidParameterValueException` ("role cannot be assumed") for up to 60 seconds, SHALL use `aws lambda wait function-active` and `function-updated`, SHALL poll CloudWatch Logs Insights until the expected rows are present or a timeout of 5 minutes passes, and SHALL poll `get-metric-statistics` for C3 for up to 10 minutes. A negative check (no row, no line) SHALL NOT be evaluated until the invocations' `REPORT` lines have been ingested, so that an empty result is not an unarrived result.
18. THE Verification automation SHALL write a Markdown report that holds, for each condition, the Pass or Fail of every check and the raw outputs (responses, log stream lines, Query output, `get-metric-statistics` output), and that also holds a block of rows ready to paste into the Summary of results table, a block with the values of the Setup results block (commit, working tree state, `markWarm` and `lambda-init` counts, Powertools metrics version, function name, Region, runtime, architecture, log format), and the cleanup outcome. THE report SHALL NOT contain the 12-digit account id.
19. THE Verification automation SHALL write the report to `<out>/<runId>/report.md` (default `./.verify-output/`), SHALL refuse an `--out` directory that is inside the repository and not ignored by Git, and `.gitignore` SHALL list `.verify-output/`.
20. THE pass or fail evaluation of every check SHALL be done by pure functions in a separate module that makes no AWS CLI call, starts no process and reads no file, and THE Tests SHALL cover each evaluator with at least one passing and one failing input, including: a `ColdStart` line after `START`; an `operation` value other than `lambda-init`; two `ColdStart` lines for one environment; a count mismatch between Query A and Query B; a missing start-up line; unexpected EMF rows in C4 and C5; and a C6 on-demand fallback.
21. WHEN `--cleanup <runId>` is given, THE Verification automation SHALL delete the leftover resources named `coldstart-verify-<runId>` and nothing else. It SHALL reject a `<runId>` that is not 8 lowercase hexadecimal characters, and SHALL address each resource by its exact name (`coldstart-verify-<runId>`, and the log group `/aws/lambda/coldstart-verify-<runId>`) and never by a prefix scan. A resource that does not exist SHALL NOT be an error, so the command exits with code 0 when nothing is left.
22. THE Verification automation SHALL call the AWS CLI and every other program with an argument array (never a shell string), SHALL add no dependency, SHALL run on Node.js 20 or later, and SHALL live under `scripts/` without any change to `src/`, `types/` or `package.json`.
23. Criteria 5 and 6 still apply to the automation. THE agent MAY run `node --check`, `--help`, `--dry-run` and the unit tests of the evaluators. THE agent SHALL NOT run the automation without `--dry-run`, SHALL NOT run `--cleanup`, SHALL NOT call any `aws` command, and SHALL NOT mark the Tester task complete. A report that the automation writes does not replace the Tester's results blocks: the Tester pastes from it.

### Requirement 13: Validation

**User Story:** As the maintainer, I want the full suite to pass before this change is committed, so that the npm publish pipeline is not blocked.

Traces to: `test-requirements.md`, `test-execution-monitoring.md`, AGENTS.md 13.2.

#### Acceptance Criteria

1. WHEN the change is complete, THE Implementation SHALL pass `npm test` with exit code 0.
2. WHEN the change is complete, THE Implementation SHALL pass `npm run test:types`.
3. WHEN the documentation tests run with `npm test -- test/documentation/`, they SHALL pass.
4. WHEN a new or changed test file is run alone with `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`, it SHALL pass.
5. WHEN the property tests of this feature run under three different `FC_SEED` values, they SHALL pass each time.
6. WHEN a test run ends, no Jest process SHALL be left running (`ps aux | grep -E "jest" | grep -v grep`).
7. WHEN the change is complete, `git status` SHALL show changes from this feature only in `src/lib/dao-endpoint.js`, `src/lib/tools/PowertoolsInit.js`, `src/lib/utils/MetricsHelper.js`, `docs/features/tools/powertools-integration.md`, `test/` (including `test/migration/property/test-migration-completeness-property-tests.jest.mjs`, which stops checking `src/lib/dao-endpoint.js` for uncommitted changes), `CHANGELOG.md`, `scripts/verify-coldstart.mjs`, `scripts/lib/verify-coldstart/`, `scripts/README.md`, `.gitignore` and this spec directory.

## Correctness properties

These properties are tested with fast-check (Requirement 11, criteria 9 to 11).

**Property 1: Gate.** For every string `value`, drawn from arbitrary strings and from `on-demand`, `provisioned-concurrency`, `snap-start` and the empty string, each with arbitrary leading and trailing whitespace and with case changes, and also for an absent variable: with `CACHE_DATA_POWERTOOLS_METRICS=true` and `AWS_LAMBDA_INITIALIZATION_TYPE` set to `value`, a fresh `initPowertools()` (after `resetForTesting()`) makes exactly one ColdStart record if `value.trim() === "on-demand"`, and none otherwise. For the absent variable it makes none. Validates Requirement 2, criterion 1, and Requirement 3, criteria 1 and 2.

**Property 2: At most once.** For every sequence of 1 to 10 calls, each one of `initPowertools()` or `getMetricsHelper().recordColdStart()`, made after a fresh `initPowertools()` with Metrics on and an On-demand Initialization type, the total number of ColdStart records in the process is exactly 1. Validates Requirement 2, criterion 3, and Requirement 6, criterion 3.

**Property 3: Endpoint path records no ColdStart.** For every sequence of 1 to 5 `Endpoint.send()` calls against a mocked transport, with any mix of success, error status and thrown error, made after a fresh `initPowertools()` with Metrics on and an On-demand Initialization type, the Endpoint path makes no ColdStart record, and the number of `EndpointLatency` records equals the number of calls. Validates Requirement 5, criteria 1 and 3.

**Property 4: Operation dimension.** For every Metrics helper method and its valid arguments, the `operation` dimension is `cache-read` for `recordCacheHit()` and `recordCacheMiss()`, `cache-write` for `recordCacheWrite()`, `endpoint-request` for `recordEndpointRequest()` and `lambda-init` for `recordColdStart()`. Validates Requirement 4, criteria 1 to 3.

## Out of scope

- A `function_name` dimension on `ColdStart` (item 7c).
- Changes to `test/powertools/helpers/mock-powertools.mjs` beyond what the Tests need (item 7d).
- One EMF document per invocation instead of per operation ([#282](https://github.com/63Klabs/cache-data/issues/282), item 7e).
- Tracer subsegment nesting ([#281](https://github.com/63Klabs/cache-data/issues/281)).
- Recording `ColdStart` at the start or end of an invocation, from `ClientRequest`, `Response.finalize()`, `flushMetrics()` or `DebugAndLog.addLambdaContext()` (PLAN.md Section 6, alternatives).
- Counting provisioned-concurrency or SnapStart environments (D2).
- Infrastructure, IAM and template changes (PLAN.md Section 4.3).
- Editing the specs of #278 or any released spec.

## Traceability

| Plan item | Requirements |
|-----------|--------------|
| D1 record at start-up, in `initPowertools()` | 2, 7, 8 |
| D2 only when the Initialization type is On-demand | 3, Property 1 |
| D3 `operation=lambda-init` | 4, Property 4 |
| D4 remove `markWarm()` and `#coldStart` | 6 |
| D5 live-function verification in VERIFICATION.md | 12 |
| V1 runtime verification | 2 (criterion 5), 12 |
| Step 4 remove the Endpoint path recording (item 7a) | 5, Property 3 |
| Step 6 tests | 11, Correctness properties |
| Step 7 docs (item 7b) | 9 |
| Step 8 CHANGELOG | 10 |
| Section 4.2 compatibility | 1, 6 (criterion 5), 7 |
| Section 4.1 fail-safe behavior | 3 (criterion 5), 8 |
| Section 8 risks | 7, 9 (criterion 3), 10 (criterion 5), 12 |
