# Implementation Plan

## Overview

Ordering follows [design.md](design.md). This spec moves the one `ColdStart` record from `Endpoint.send()` to `initPowertools()`, records it only when `AWS_LAMBDA_INITIALIZATION_TYPE` is `on-demand`, gives it the `operation` dimension `lambda-init`, removes `MetricsHelper.markWarm()`, updates `docs/features/tools/powertools-integration.md` and the JSDoc, and adds one CHANGELOG entry under `## v1.4.2 (unreleased)` for [#283](https://github.com/63klabs/cache-data/issues/283).

> **Version check.** Task 1 is the version check of Requirement 1. **No later task may start before task 1 passes.** On 2026-12-18 the check passes: `package.json` is `1.4.2` and `## v1.4.2 (unreleased)` is the only `(unreleased)` heading in `CHANGELOG.md`.

- **Task 1 is the version check.**
- **Task 2 records baselines** before any change.
- **Task 3 adds the test helpers.**
- **Tasks 4 to 6 change the code**, each paired with its tests. Each task writes or updates its tests first, runs them red against the unchanged code, changes the code, then runs them green. Task 5 (Endpoint path) comes before task 6 (start-up record) on purpose: once the start-up record exists, the Metrics helper's guard hides a ColdStart from the Endpoint path, so file B can only fail red before task 6.
- **Task 7 is a checkpoint** after the code and tests.
- **Task 8 updates the docs page and checks the JSDoc.**
- **Task 9 is the validation of Requirement 13.**
- **Task 10 is the live-function verification.** The agent builds the automation (10.1 to 10.4). The Tester runs it (10.5). The agent never marks task 10 or item 10.5 complete.
- **Task 11 checks the recorded results** and decides whether the Final Task may start.
- **Task 12 updates CHANGELOG.md** and is the Final Task (AGENTS.md 7.2).

**Shell environment.** Run every test command with the Powertools flags and the variables of design.md F5 and F9 unset. Prefix each command with `env -u CACHE_DATA_POWERTOOLS -u CACHE_DATA_POWERTOOLS_TRACER -u CACHE_DATA_POWERTOOLS_LOGGER -u CACHE_DATA_POWERTOOLS_METRICS -u AWS_LAMBDA_INITIALIZATION_TYPE -u POWERTOOLS_DEV -u POWERTOOLS_METRICS_DISABLED`. Below, this prefix is written as `<clean-env>`. On 2026-12-18 none of these variables is set in the development shell, so the prefix changes nothing there, but it keeps the runs repeatable elsewhere.

**Test execution.** One file: `<clean-env> timeout 120 node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`. Several files or a directory: the same with `timeout 300`. The suite: `<clean-env> timeout 900 npm test`. Before and after every run, check that `ps aux | grep -E "jest" | grep -v grep` shows nothing (the "process check"). If it shows a process that keeps running, stop it with `pkill -f "jest"` and report it.

**Probes.** Run a throwaway probe as one plain `node -e '<script>'` command from the repository root. `src/lib/tools/*.js` and `src/lib/utils/*.js` are CommonJS. Write no probe file into the working tree. Use fictitious values only.

**Constraints from the spec and the standards:**

- No test runs `npm test`, an npm script or Jest. Child processes start only through the existing `runChild()` of the module-load test, `execFileSync(process.execPath, [FIXTURE_PATH, action], { ..., timeout: 15000 })`, with a 30,000 ms Jest timeout per case. No property test runs inside a child (Requirement 11.13; `test-execution-monitoring.md` Rules 1 and 2).
- No `seed` option in any `fc.assert`. No generator is filtered by the predicate its property asserts. The Property 1 oracle is `value.trim() === "on-demand"`, written in the test, and does not call `isOnDemandInitialization()`. Property tests use at least 100 runs and run in the Jest process (Requirements 11.9 to 11.11).
- Every new or changed test file restores `process.env` (and the original `process.env` object where a test replaced it), calls `TestHarness.getInternals().resetForTesting()` and calls `jest.restoreAllMocks()` in `afterEach` (Requirement 11.12).
- No network call. Every endpoint test mocks `ApiRequest.prototype.send`. Use fictitious values only, such as `api.example.com`, `example-service` and `example-init-type-7f3a` (Requirement 11.13).
- Do not change `src/index.js`, `src/lib/tools/index.js`, `types/`, `package.json`, `package-lock.json`, `jest.config.mjs`, `test/powertools/helpers/mock-powertools.mjs` or `test/powertools/fixtures/powertools-load-child.cjs` (Requirements 1.3 to 1.5; design.md "Files not changed").
- Do not change `MetricsHelper._emit()`, `writeSummaryLine()`, `initMetrics()`, `getState()`, the Early return or the Run-once guard of `initPowertools()`, or the tracing and latency code of `Endpoint.send()`.
- `docs/features/tools/powertools-integration.md` and `CHANGELOG.md` hold uncommitted edits by other specs. Make targeted edits only, and keep every other line (Requirements 9.10 and 10.7).
- Do not run any step of [VERIFICATION.md](VERIFICATION.md) against a live function, do not run `scripts/verify-coldstart.mjs` except with `--dry-run` or `--help`, and do not write in its results blocks, summary table or status line (Requirements 12.5 and 12.23).
- Edit source files by searching for text. Line numbers below are from `dev` at `a63cee3` and are for orientation only.
- Tabs for indentation, double quotes, semicolons (AGENTS.md 4.1).
- Do not commit, tag, publish or push without explicit instruction. Open, close or comment on no GitHub issue.

## Tasks

- [x] 1. Version check (before any other task)
  - **No later task may start before every sub-task of task 1 passes.** If any sub-task stops, report to the user and do nothing else
  - _Requirements: 1.1, 1.2_
  - [x] 1.1 Check the `package.json` version
    - Read `version` from `package.json`. **EXPECTED OUTCOME:** `1.4.2`
    - If it is anything other than `1.4.2`, stop and ask the user
    - _Requirements: 1.1_
  - [x] 1.2 Run the changelog-convention version lookup
    - Follow "Choosing the section to write to" in `.kiro/steering/changelog-convention-package.md`, read-only: look for a heading that starts with `## v1.4.2 `
    - **EXPECTED OUTCOME:** `## v1.4.2 (unreleased)`, and it is the only `(unreleased)` heading
    - Stop and ask the user if `## v1.4.2` has a date, if `CHANGELOG.md` has more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`
    - _Requirements: 1.1_
  - [x] 1.3 Keep the spec directory where it is
    - The spec stays in `.kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on/`. Do not rename or move it
    - _Requirements: 1.2_

- [x] 2. Record the baselines (BEFORE any code change)
  - _Requirements: 9.10, 10.7, 13.7_
  - [x] 2.1 Record pre-existing test failures
    - Run the process check, then `test/powertools/`, `test/endpoint/` and `test/documentation/` as directories with the direct Jest command and `timeout 300`
    - **EXPECTED OUTCOME:** every test passes. Record the name of any failing test in the completion notes. A recorded failure is not caused by this spec, but it must still be reported in task 9
    - _Requirements: 13.1, 13.3_
  - [x] 2.2 Snapshot the uncommitted edits of other specs
    - Run `git status --short` and record the output in the completion notes. On 2026-12-18 it shows `CHANGELOG.md`, `TODO.md`, `docs/features/tools/powertools-integration.md` and two other specs' `tasks.md` and `tasks.meta.json` as modified, and this spec directory as untracked
    - Save `git diff CHANGELOG.md` to `/tmp/coldstart-283-changelog-before.diff` and `git diff docs/features/tools/powertools-integration.md` to `/tmp/coldstart-283-docs-before.diff`. Tasks 8.6 and 12.4 compare against them. Write nothing into the working tree
    - _Requirements: 9.10, 10.7, 13.7_

- [x] 3. Test helpers
  - _Requirements: 11.8, 11.12_
  - [x] 3.1 Add `AWS_LAMBDA_INITIALIZATION_TYPE` to `POWERTOOLS_ENV_VARS`
    - In `test/powertools/helpers/env-helper.mjs`, append `"AWS_LAMBDA_INITIALIZATION_TYPE"` to the `POWERTOOLS_ENV_VARS` array (`:18-28`), so `saveEnv()`, `clearPowertoolsEnv()` and `restoreEnv()` cover it (design.md F5)
    - Change nothing else in the file
    - _Requirements: 11.8_
  - [x] 3.2 Create `test/powertools/helpers/emit-recorder.mjs`
    - Write `installEmitRecorder(MetricsHelper)` as in design.md "Test helper": it replaces `MetricsHelper.prototype._emit` with a `jest.spyOn(...).mockImplementation` that calls `fn` with an object holding only `addMetric`, writes nothing, and pushes `{ operation, metrics }`
    - Return `records`, `clear()`, `coldStartRecords()` and `metricCount(name)`, and expose the spy (for example as `spy`) so tests can read `mock.invocationCallOrder`
    - Import `jest` from `@jest/globals`. JSDoc with a `WARNING: For tests only` line and an `@example`
    - The file name does not end in `.jest.mjs`, so Jest does not run it as a test file
    - _Requirements: 11.12_
  - [x] 3.3 Run the Powertools tests with the changed env helper
    - Run `test/powertools/` as a directory. **EXPECTED OUTCOME:** the same result as task 2.1. Run the process check
    - _Requirements: 11.8, 13.4_

- [x] 4. `MetricsHelper`: `lambda-init`, guard first, `markWarm()` removed
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 6.1 to 6.5, 9.8, 11.1, 11.2, 11.9_
  - [x] 4.1 Update `test/powertools/unit/metrics-helper-tests.jest.mjs`
    - In "should emit ColdStart count once" (`:226`), expect `addDimension("operation", "lambda-init")` (`:236`)
    - Delete the `describe("markWarm()")` block (`:257-272`) and the `helper.markWarm()` line of the no-throw list (`:382`)
    - Add the six cases of design.md "New cases in `metrics-helper-tests.jest.mjs`" to the `recordColdStart()` block: one call emits `addDimension("operation", "lambda-init")`, `addMetric("ColdStart", "Count", 1)` and one `publishStoredMetrics()`, and a second and third call add nothing; the serialized document; the inactive helper; `addMetric` throwing `new Error("example emit failure")`; `typeof helper.markWarm === "undefined"` and `recordColdStart.length === 0`; the source check of `src/lib/utils/MetricsHelper.js` (no `markWarm`, no `#coldStart ` or `#coldStart=` field, contains `"lambda-init"`)
    - Mock `publishStoredMetrics()` with `mockImplementation`, so nothing is written to stdout
    - Update the header comment if it describes cold-start behavior that no longer holds. It lists "cold start recording" today, which still holds
    - _Requirements: 11.1, 11.2, 2.6, 4.1, 4.2, 6.1 to 6.4, 8.1, 11.12_
  - [x] 4.2 Update `test/powertools/integration/full-powertools-integration-tests.jest.mjs`
    - Delete "should not emit ColdStart after markWarm is called" (`:447-461`)
    - Rename "should emit ColdStart with operation dimension endpoint-request" (`:463`) to name `lambda-init`, and expect `addDimension("operation", "lambda-init")` (`:472`)
    - Header comment (`:11`): replace "Cold start metric is emitted once" with a line saying the cold-start metric is recorded once at start-up for on-demand environments
    - Leave the end-to-end case that calls `metrics.recordColdStart()` directly (`:507-514`) as it is. The environment helper clears `AWS_LAMBDA_INITIALIZATION_TYPE`, so `initPowertools()` makes no record and the direct call still emits
    - _Requirements: 11.1_
  - [x] 4.3 Update `test/powertools/property/operation-dimension-property-tests.jest.mjs`
    - Header comment (`:10`): `recordColdStart() → "lambda-init"`
    - The `recordColdStart` property (`:152-176`): describe name, JSDoc, test name and assertion use `lambda-init`
    - Add Property 4 of design.md: one property over all five record methods, a fresh `MetricsHelper` per run, spies with empty implementations on the instance's `addDimension`, `addMetric` and `publishStoredMetrics`, and a literal expected map in the test. `numRuns: 100`, no `seed`
    - _Requirements: 11.1, 11.9, 11.10, 4.1, 4.3_
  - [x] 4.4 Run the three files against the unchanged `MetricsHelper` (red)
    - Run each file of 4.1 to 4.3 alone
    - **EXPECTED OUTCOME:** these fail: the updated `:236` case, the one-call `lambda-init` case, the serialized-document case, the `markWarm`-is-undefined case, the source check, the `lambda-init` case of 4.2, the `recordColdStart` property of 4.3 and Property 4. The inactive-helper and throwing-`addMetric` cases pass on the Baseline. Record the failing names
    - _Requirements: 11.1, 11.2_
  - [x] 4.5 Change `src/lib/utils/MetricsHelper.js`
    - Replace `recordColdStart()` and its JSDoc (`:263-286`) with design.md "`src/lib/utils/MetricsHelper.js`": return when `#coldStartRecorded` is set, set it, then `_emit("lambda-init", ...)` with `addMetric("ColdStart", this.#MetricUnit.Count, 1)`
    - Delete `markWarm()` with its JSDoc (`:288-301`) and the field `#coldStart` (`:109`). Keep `#coldStartRecorded`
    - Module header (`:13`): replace the bullet "Cold start detection (emitted once per Lambda instance)" with the design's wording. Keep "cold starts" in the summary sentence (`:6`)
    - `_emit()` `@param operation` (`:340`): add `"lambda-init"` to the list of values. Do not change the body of `_emit()`
    - No comment or JSDoc in the file may mention `markWarm` (design.md F8)
    - Do not use `captureColdStartMetric()` or `singleMetric()` (Requirement 4.4)
    - _Requirements: 4.1, 4.2, 4.4, 6.1 to 6.5, 9.8_
  - [x] 4.6 Run the three files (green)
    - Run each file of 4.1 to 4.3 alone, then `test/powertools/` as a directory. **EXPECTED OUTCOME:** every test passes, or only failures recorded in task 2.1. Run the process check
    - Run `grep -c "markWarm" src/lib/utils/MetricsHelper.js` (**EXPECTED OUTCOME:** `0`) and `grep -c "lambda-init" src/lib/utils/MetricsHelper.js` (**EXPECTED OUTCOME:** 1 or more)
    - _Requirements: 6.1, 11.1, 11.2, 13.4, 13.6_

- [x] 5. Endpoint path: remove the ColdStart recording
  - _Requirements: 5.1 to 5.4, 11.5, 11.12, 11.13_
  - [x] 5.1 Create file B, `test/powertools/integration/endpoint-coldstart-integration-tests.jest.mjs`
    - Write the cases of design.md "B.": `endpoint.send()`, `endpoint.get()` and `endpoint.getDataDirectFromURI()` each make no ColdStart record on the first call and on three later calls, and each call records one `EndpointLatency` with `operation` `endpoint-request`; the fake tracing provider gets one `openSubsegment("endpoint-request")` and one `closeSubsegment` per call; the returned object for a 200 and a 503 response and for a transport throw (`success: false`, `statusCode: 500`); the source check that `src/lib/dao-endpoint.js` contains neither `_coldStartRecorded` nor `recordColdStart`
    - Import `PowertoolsInit.js`, `MetricsHelper.js`, `ApiRequest.class.js` and `dao-endpoint.js` with `await import()` in one registry (design.md F4). Use `installEmitRecorder()` from task 3.2. Mock `ApiRequest.prototype.send` in every case
    - `beforeEach`: save and clear the environment, set `CACHE_DATA_POWERTOOLS_METRICS=true` and `AWS_LAMBDA_INITIALIZATION_TYPE=on-demand`, call `resetForTesting()` and `initPowertools()`, then clear the recorder. Silence the console methods with spies
    - Save the original `powertoolsState.tracer.instance` before injecting the fake provider, and restore it in `afterEach`, before `resetForTesting()`
    - _Requirements: 11.5, 5.1, 5.2, 5.3, 5.4, 11.12, 11.13_
  - [x] 5.2 Run file B against the unchanged `dao-endpoint.js` (red)
    - **EXPECTED OUTCOME:** the source check fails, and the first case that calls the Endpoint path fails with one ColdStart record. Later cases may pass on the Baseline, because `_coldStartRecorded` is module state that `resetForTesting()` does not clear. Record the failing names
    - If no behavioral case fails, stop and report it: the test does not cover Requirement 5.1
    - _Requirements: 11.5_
  - [x] 5.3 Change `src/lib/dao-endpoint.js`
    - Delete the comment `/* Cold start tracking for endpoint metrics */` and `let _coldStartRecorded = false;` (`:72-73`)
    - Delete the comment `// Record cold start metric on first invocation` and its `try`/`catch` block (`:301-313`), so the `try` of `Endpoint.send()` starts with `// Open tracing subsegment for endpoint request`
    - Keep `_getPowertoolsInit()` (design.md F11). Change nothing else in the file
    - _Requirements: 5.2, 5.3, 5.4_
  - [x] 5.4 Run the endpoint tests (green)
    - Run file B alone, then `test/endpoint/` and `test/powertools/` as directories. **EXPECTED OUTCOME:** every test passes, or only failures recorded in task 2.1. Run the process check
    - _Requirements: 5.3, 5.4, 11.5, 13.4, 13.6_

- [x] 6. `PowertoolsInit`: record ColdStart at start-up for on-demand environments
  - _Requirements: 2.1 to 2.4, 2.6, 3.1 to 3.5, 7.1 to 7.6, 8.1 to 8.3, 9.8, 11.3, 11.4, 11.6, 11.7, 11.9 to 11.13_
  - [x] 6.1 Create file A, `test/powertools/unit/coldstart-init-unit-tests.jest.mjs`
    - Write the cases of design.md "A.": premise (`getMetricsHelper() instanceof MetricsHelper`); gate table for `isOnDemandInitialization()` from `TestHarness.getInternals()` with the eleven literal rows; one record; the no-record cases (`provisioned-concurrency`, `snap-start`, `""`, absent, Metrics off, helper not active, Not opted in, `CACHE_DATA_POWERTOOLS=false` with `CACHE_DATA_POWERTOOLS_METRICS=true`); second call; order against the Summary line; Summary line and state unchanged; read count through a `Proxy` over a copy of `process.env` (design.md F6); value not logged; throw during the record; not dependent on other calls
    - Import only `PowertoolsInit.js`, `MetricsHelper.js` and the test helpers, with `await import()`. Install the recorder in `beforeEach`
    - "Helper not active": `jest.spyOn(MetricsHelper.prototype, "isActive", "get").mockReturnValue(false)`
    - "Not dependent on other calls": also spy on `MetricsHelper.prototype.flush` and assert it was not called, so the case shows `flushMetrics()` played no part (see "Notes for the implementer")
    - "Throw during the record": the expected return value is taken from a control run without the mock, then compared with `{ tracer: false, logger: false, metrics: true }`
    - Restore the original `process.env` object in `afterEach` before restoring its values
    - _Requirements: 11.3, 11.4, 11.6, 2.1 to 2.4, 3.1, 3.2, 3.4, 3.5, 7.1 to 7.4, 8.1 to 8.3, 11.12_
  - [x] 6.2 Create file C, `test/powertools/property/coldstart-init-property-tests.jest.mjs`
    - Write the generators of design.md "Generators" and Properties 1 to 3 of design.md "Correctness properties". Property 1: `numRuns: 200`. Properties 2 and 3: `numRuns: 100`. Property 3 uses `fc.asyncProperty` and `fc.assert(...)` is awaited
    - Property 1 asserts the read-back premise of design.md F7 for every present draw. The oracle is `drawn.present && drawn.value.trim() === "on-demand"`, written in the test
    - Each run starts with `resetForTesting()` and `recorder.clear()`. Property 3 mocks `ApiRequest.prototype.send` with one `mockImplementationOnce` per outcome and resets that mock at the start of each run
    - `beforeEach`, `afterEach` and console spies as in design.md "Correctness properties"
    - _Requirements: 11.9, 11.10, 11.11, 11.12, 2.1, 2.3, 3.1, 3.2, 5.1, 5.3, 6.3_
  - [x] 6.3 Add the module-load cases (file D) to `test/powertools/integration/powertools-module-load-integration-tests.jest.mjs`
    - Add `"AWS_LAMBDA_INITIALIZATION_TYPE"`, `"POWERTOOLS_DEV"` and `"POWERTOOLS_METRICS_DISABLED"` to `CLEARED_VARIABLES` (`:58`) (design.md F5, F9)
    - Add a local `emfLines(lines)` helper that returns each parsed JSON line with an `_aws` key, with its index in `lines`
    - Add the four cases of design.md "D." with the fixture's existing `load` action: ColdStart at load with `on-demand` and `POWERTOOLS_SERVICE_NAME=example-service`; no EMF line without the variable; no EMF line for `provisioned-concurrency`; Not opted in with `on-demand` gives `expectNotStarted(output)`
    - Do not change `test/powertools/fixtures/powertools-load-child.cjs`
    - _Requirements: 11.7, 2.1, 2.2, 3.1, 4.1, 7.1, 11.13_
  - [x] 6.4 Run files A, C and D against the unchanged `PowertoolsInit.js` (red)
    - Run each file alone
    - **EXPECTED OUTCOME:**
      - File A: the gate table fails (`isOnDemandInitialization` is not in `getInternals()`); the one-record, second-call, order, Metrics-on read-count, throw-during-the-record and not-dependent cases fail. The premise, no-record, Summary-unchanged and zero-read cases pass
      - File C: Properties 1, 2 and 3 fail. Property 3 fails on its non-vacuity premise (one record after `initPowertools()`), because task 5 already removed the Endpoint path recording that its main assertion targets. File B covered that assertion red in task 5.2
      - File D: the ColdStart-at-load case fails. The other three new cases pass
    - Record the failing names
    - _Requirements: 11.3, 11.4, 11.6, 11.7_
  - [x] 6.5 Change `src/lib/tools/PowertoolsInit.js`
    - After `writeSummaryLine()` in the "Capability Initialization" section, add `ON_DEMAND_INITIALIZATION_TYPE`, `isOnDemandInitialization()` and `recordColdStartAtInit()` with their JSDoc, as in design.md. The variable is read only after the Metrics-on check, and its value is never logged
    - In `initPowertools()`, add the comment and the `recordColdStartAtInit();` call after `writeSummaryLine();` (`:487`), inside the `try`. Do not change the `catch`, the Early return or the Run-once guard
    - Add `isOnDemandInitialization` to the object returned by `TestHarness.getInternals()` (`:588`) and to its `@returns` type. Do not change `resetForTesting()`
    - Module header: add the design's paragraph. `initPowertools()` JSDoc: add step 6 to the Opted-in path list and the new `@example`
    - Do not call `Utility.getColdStart()` or any Powertools cold-start logic (Requirement 3.3)
    - _Requirements: 2.1, 2.2, 2.3, 2.6, 3.1 to 3.5, 7.1 to 7.5, 8.1 to 8.3, 9.8_
  - [x] 6.6 Run files A, C and D (green)
    - Run each file alone. **EXPECTED OUTCOME:** every test passes
    - Run `test/powertools/` as a directory. **EXPECTED OUTCOME:** every test passes, or only failures recorded in task 2.1. Existing opted-in tests see no extra EMF line, because the variable is cleared (Requirement 7.6). Run the process check
    - _Requirements: 7.6, 11.3, 11.4, 11.6, 11.7, 11.9, 13.4, 13.6_

- [x] 7. Checkpoint: code and tests complete
  - _Requirements: 1.3, 1.4, 1.5, 4.4, 6.5, 7.5, 13.4, 13.6_
  - [x] 7.1 Run each new and changed test file alone
    - `env-helper.mjs` has no tests of its own. Run: `metrics-helper-tests.jest.mjs`, `full-powertools-integration-tests.jest.mjs`, `operation-dimension-property-tests.jest.mjs`, `powertools-module-load-integration-tests.jest.mjs` and files A, B and C, each with `<clean-env> timeout 120 node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`. **EXPECTED OUTCOME:** each passes
    - _Requirements: 13.4_
  - [x] 7.2 Review the source diff and the public surface
    - `git diff --stat -- src/ types/` shows only `src/lib/tools/PowertoolsInit.js`, `src/lib/utils/MetricsHelper.js` and `src/lib/dao-endpoint.js`
    - `git diff -- src/index.js src/lib/tools/index.js types/ package.json package-lock.json jest.config.mjs test/powertools/helpers/mock-powertools.mjs test/powertools/fixtures/` is empty
    - `grep -rn "captureColdStartMetric\|singleMetric\|getColdStart" src/` finds nothing (Requirements 3.3, 4.4)
    - `grep -rn "AWS_LAMBDA_INITIALIZATION_TYPE" src/` finds only `isOnDemandInitialization()` and JSDoc or comments, and no line passes the value to `console`, a metric, a dimension or an error message (Requirement 3.5)
    - The Early return of `initPowertools()` has no new `require()` (Requirement 7.5). `MetricsHelper` is still `@private` and not exported from `src/lib/tools/index.js` or `src/index.js` (Requirement 6.5)
    - If a check fails, stop and report it
    - _Requirements: 1.3, 1.4, 1.5, 3.3, 3.5, 4.4, 6.5, 7.5_
  - [x] 7.3 Check for stray processes
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - _Requirements: 13.6_

- [x] 8. Documentation and JSDoc
  - _Requirements: 9.1 to 9.10, 12.4, 13.3_
  - [x] 8.1 Check that no other page mentions the old behavior
    - Run `grep -rn "ColdStart\|markWarm\|cold start" README.md docs/ --include=*.md`. **EXPECTED OUTCOME:** hits only in `docs/features/tools/powertools-integration.md`. If another page describes `ColdStart` as an endpoint metric or mentions `markWarm()`, stop and ask the user whether to edit it, because it is outside the files of Requirement 13.7
    - _Requirements: 9.9, 13.7_
  - [x] 8.2 Edit `docs/features/tools/powertools-integration.md`
    - Run `git diff docs/features/tools/powertools-integration.md` first, so you know which lines other specs changed
    - Make the five targeted edits of design.md "Documentation plan": the `ColdStart` row of the emitted metrics table; the new `#### When ColdStart is emitted` subsection after the table and before `### Cost`; the `operation` values sentence and the second `text` example under "Viewing metrics in CloudWatch"; the paragraph under "Functions that already use Powertools"; the bullet under "Metrics not appearing in CloudWatch"
    - New examples go in ` ```text ` fences. Do not mention `markWarm()`, `TestHarness` or the Endpoint path as a source of `ColdStart`
    - _Requirements: 9.1 to 9.7, 9.9, 9.10_
  - [x] 8.3 Check the JSDoc against the code
    - `MetricsHelper.js` module header, `recordColdStart()` and `_emit()` `@param operation`; `PowertoolsInit.js` module header, `initPowertools()` step 6 and `@example`, `isOnDemandInitialization()` and `recordColdStartAtInit()`
    - Each describes the behavior of Requirements 2 to 4 and 6, and each `@example` uses only `initPowertools()`, `recordColdStart()`, `recordColdStartAtInit()` and `isOnDemandInitialization()`
    - _Requirements: 9.8_
  - [x] 8.4 Check the values that VERIFICATION.md expects
    - Compare the code with the table of design.md "Live-function verification": the start-up line format, the EMF line's dimensions, metric, `operation` value and position after the start-up line, `tools.PowertoolsInit.getState()` and `endpoint.send()`, and the Early return
    - This is a reading of the source and the test results of tasks 4 to 6. Do not run any VERIFICATION.md step against a live function
    - If any value differs, update the expected values and instructions in VERIFICATION.md, leaving its results blocks, summary table and status line untouched, and report the change to the user
    - _Requirements: 12.4, 12.5_
  - [x] 8.5 Run the documentation tests
    - Run `<clean-env> timeout 300 npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`. **EXPECTED OUTCOME:** every test passes, and the audit reports no new finding for the three changed source files. Run the process check
    - _Requirements: 13.3, 13.6_
  - [x] 8.6 Review the docs diff
    - Compare `git diff docs/features/tools/powertools-integration.md` with `/tmp/coldstart-283-docs-before.diff`. **EXPECTED OUTCOME:** every hunk of the saved diff is still present, and the only new changes are the five edits of task 8.2
    - _Requirements: 9.10_

- [x] 9. Validation
  - _Requirements: 13.1 to 13.7_
  - [x] 9.1 Check for stray processes before the runs
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - _Requirements: 13.6_
  - [x] 9.2 Run each new and changed test file alone
    - The list of task 7.1, with the direct Jest command. **EXPECTED OUTCOME:** each passes
    - _Requirements: 13.4_
  - [x] 9.3 Run the property tests under three seeds
    - Run `test/powertools/property/coldstart-init-property-tests.jest.mjs` and `test/powertools/property/operation-dimension-property-tests.jest.mjs` on the Jest binary directly, three times, with `FC_SEED=101`, `FC_SEED=202` and `FC_SEED=303`, as in design.md "Validation plan", with the `<clean-env>` prefix and `timeout 300`
    - **EXPECTED OUTCOME:** all three runs pass. Record the seeds and the suite and test counts in the completion notes
    - _Requirements: 13.5_
  - [x] 9.4 Run the type tests
    - Run `npm run test:types`. **EXPECTED OUTCOME:** exit code 0
    - _Requirements: 13.2_
  - [x] 9.5 Run the documentation tests
    - Run `<clean-env> timeout 300 npm test -- test/documentation/`. **EXPECTED OUTCOME:** every test passes
    - _Requirements: 13.3_
  - [x] 9.6 Run the full suite
    - Run `<clean-env> timeout 900 npm test`. **EXPECTED OUTCOME:** exit code 0. Record the suite and test counts. A failure recorded in task 2.1 that still fails must be reported to the user; it does not count as passing
    - _Requirements: 13.1_
  - [x] 9.7 Check for stray processes after the runs
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - _Requirements: 13.6_
  - [x] 9.8 Check the changed paths
    - Run `git status --short` and `git diff --stat`, and compare with the snapshot of task 2.2
    - **EXPECTED OUTCOME:** this spec's new changes are only in the files of design.md "Files changed", without `CHANGELOG.md` yet. The other specs' changes recorded in task 2.2 are still present
    - If a check fails, stop and report it; do not start task 10
    - _Requirements: 13.7_

- [x] 10. Live-function verification (the agent builds the automation; the TESTER runs it; the agent must not mark task 10 complete)
  - **The agent must not mark task 10 or item 10.5 complete, must not run `scripts/verify-coldstart.mjs` except with `--dry-run` or `--help`, must not run `--cleanup`, must not call any `aws` command, must not run any step of [VERIFICATION.md](VERIFICATION.md) against a live function, and must not write in its results blocks, summary table or status line (Requirements 12.5, 12.6 and 12.23).** Tasks 11 and 12 wait on item 10.5
  - Preconditions: tasks 1 to 9 are complete and task 9.6 passed. Items 10.1 to 10.4 are agent work and end with the tester item 10.5 left open. Tell the user that the Implementation and the automation are ready for the Tester, give the one command and the path to VERIFICATION.md
  - Agent items follow [design.md](design.md) "Live-function verification". New code lives under `scripts/` and `test/scripts/verify-coldstart/`. It changes nothing in `src/`, `types/`, `package.json` or `package-lock.json` and adds no dependency. Node.js 20 or later. Every program starts through `execFile` or `spawn` with an argument array, never a shell string. Tabs, double quotes, semicolons and JSDoc (AGENTS.md 4.1)
  - _Requirements: 2.5, 12.1 to 12.23_
  - [x] 10.1 Create the evaluator module and its unit tests
    - Create `scripts/lib/verify-coldstart/log-analysis.mjs` and `scripts/lib/verify-coldstart/evaluators.mjs` (pure: no I/O, no process, no AWS), with `conditions.mjs` for the condition data they use
    - Create the unit tests in `test/scripts/verify-coldstart/` named `*-tests.jest.mjs`: each of `evaluateC1()` to `evaluateC6()` with a passing and a failing input, and these failing inputs: a `ColdStart` line after `START`; an `operation` value other than `lambda-init`; two `ColdStart` lines for one environment; a Query A and Query B count mismatch; a missing start-up line; unexpected EMF rows in C4 and C5; a C6 on-demand fallback that is not counted as a failure; plus `exitCodeFor()`, the log parsing, and the comparison of the Summary rows with the table of VERIFICATION.md
    - The tests start no process and make no AWS or network call. Run them with the direct Jest command, `<clean-env>` prefix and `timeout 120`. Run the process check before and after
    - _Requirements: 12.16, 12.20_
  - [x] 10.2 Create the CLI script and its modules
    - Create `scripts/verify-coldstart.mjs` and the other modules of design.md "Script layout": `options.mjs`, `plan.mjs`, `poll.mjs`, `zip.mjs`, `process-runner.mjs`, `aws-cli.mjs`, `build.mjs`, `lambda-handler.cjs` (the handler of the previous VERIFICATION.md, same behavior), `resources.mjs`, `logs.mjs`, `metrics.mjs`, `runner.mjs`, `report.mjs`
    - Implement the options, the identity gate and the confirmation, `--dry-run`, `--cleanup <runId>`, the cleanup in `finally` and on `SIGINT` and `SIGTERM`, the IAM-propagation retry, the polling, the report and the exit codes of the design
    - Add unit tests for the other pure modules and for `resources.mjs` with a fake `AwsCli` (options, plan, poll, zip, cleanup by exact name and order, report, redaction). No test starts a process or calls AWS
    - _Requirements: 12.10 to 12.15, 12.17 to 12.19, 12.21, 12.22_
  - [x] 10.3 Add `.verify-output/` to `.gitignore` and run the safe checks
    - Add `.verify-output/` to `.gitignore` with a one-line comment. Add a section for the script to `scripts/README.md`
    - Run `node --check` on every new `.mjs` and `.cjs` file, `bash -n` on any shell file (none expected), `node scripts/verify-coldstart.mjs --dry-run` (**EXPECTED OUTCOME:** exit code 0, the plan printed, zero AWS calls), `node scripts/verify-coldstart.mjs --help`, and the new Jest files one at a time
    - Run `<clean-env> timeout 300 npm test -- test/documentation/` and `git status --short`. **EXPECTED OUTCOME:** documentation tests pass, and new paths are only those of Requirement 13.7
    - Do not run the script without `--dry-run`, and do not call `aws`
    - _Requirements: 12.14, 12.19, 12.22, 12.23, 13.3, 13.7_
  - [x] 10.4 Rewrite the instructions of VERIFICATION.md
    - Rewrite the instructions and setup sections only: prerequisites (Node.js 20 or later, AWS CLI v2, credentials with the listed permissions and an example policy), the one command, what the script creates and deletes, how to read the report, how to copy the Summary rows and the Setup results values from the report, what to do when the script fails midway (`node scripts/verify-coldstart.mjs --cleanup <runId>`), and the exit codes
    - Replace the manual `aws` steps in each condition with a note that the script runs them. Keep each condition's purpose, environment variables, what to look for and pass rule. **Do not change any Results block, the Summary of results table, the Status line or the Setup results block**
    - Check that the environment variables, the start-up line and the EMF line in VERIFICATION.md still match `conditions.mjs` and the evaluators
    - _Requirements: 12.1, 12.2, 12.4, 12.5, 12.10, 12.19_
  - [x] 10.5 TESTER: run the command and paste the summary rows (the agent must not mark this item complete)
    - The Tester follows "How to run" in [VERIFICATION.md](VERIFICATION.md): `node scripts/verify-coldstart.mjs --region <region> --yes` (add `--with-c6` to include the optional provisioned-concurrency condition)
    - The Tester pastes the "Summary rows" block of the report into the Summary of results table, the "Setup results" block into the Setup results block, each condition's raw outputs into its results block, and sets the status line
    - _Requirements: 2.5, 12.1 to 12.3, 12.6, 12.10_

- [x] 11. Check the recorded verification results (before the Final Task)
  - _Requirements: 12.7, 12.8, 12.9_
  - [x] 11.1 Read the summary table of VERIFICATION.md
    - If any of C1 to C5 has no result recorded by the Tester, stop and ask the user. Do not guess a result, and do not start task 12
    - C6 is optional. A missing C6 result does not block
    - _Requirements: 12.7_
  - [x] 11.2 Act on a failed condition
    - If C5 failed: tell the user that the v1.4.2 release is blocked and that PLAN.md must be reopened, because the failure affects functions that are Not opted in. Do not start task 12
    - If C1, C2, C3 or C4 failed: report the recorded result to the user, stop, and do not change the Implementation until the user decides what to do
    - If C1 to C5 all passed, continue to task 12
    - _Requirements: 12.8, 12.9_

- [x] 12. Update CHANGELOG.md (Final Task)
  - _Requirements: 10.1 to 10.7_
  - [x] 12.1 Repeat the version lookup
    - Read `version` from `package.json` and find the heading that starts with `## v<version> ` in `CHANGELOG.md`, following `.kiro/steering/changelog-convention-package.md`. Do not reuse the result of task 1.2
    - Stop and ask the user if `package.json` is not `1.4.2`, if `## v1.4.2` has a date, if there is more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`
    - _Requirements: 10.1_
  - [x] 12.2 Confirm the spec link target and the issue URL
    - `ls .kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on/` succeeds
    - `bugs.url` in `package.json` is `https://github.com/63klabs/cache-data/issues`
    - _Requirements: 10.6_
  - [x] 12.3 Add the entry under `### Fixed` in `## v1.4.2 (unreleased)`
    - Run `git diff CHANGELOG.md` first
    - Insert the entry of design.md "CHANGELOG plan" after the entry that starts `- **Powertools Logger writes DEBUG and DIAG lines` and after its sub-bullet, so it is the last entry before `### Added`. Do not create a heading, and write no intro text
    - The entry ends with `[Spec: 1-4-2-powertools-metrics-coldstart-is-recorded-only-on](.kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on/) addresses [#283](https://github.com/63klabs/cache-data/issues/283)`. The separator after the bold title is ` - `
    - Do not add the "This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2 ..." sub-bullet that other v1.4.2 entries carry. This change is PATCH-class under AGENTS.md 2.2 (design.md "Version check"), so the sentence would be false here
    - _Requirements: 10.2 to 10.6_
  - [x] 12.4 Review the CHANGELOG diff
    - Compare `git diff CHANGELOG.md` with `/tmp/coldstart-283-changelog-before.diff`. **EXPECTED OUTCOME:** every hunk of the saved diff is still present, and the only new change is the added entry. No dated section, no other entry and no intro text changed
    - Run `test/config/node-support-changelog-structure-tests.jest.mjs` alone and `test/documentation/` as a directory with the direct Jest command. **EXPECTED OUTCOME:** both pass
    - Run the "Before finishing" checklist of `changelog-convention-package.md`
    - _Requirements: 10.7, 13.3_
  - [x] 12.5 Final check
    - Run `git status --short`. **EXPECTED OUTCOME:** this spec's changes only in the paths of Requirement 13.7, now including `CHANGELOG.md`
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - Report the results to the user, including the seeds of task 9.3, the counts of task 9.6, the VERIFICATION.md results and any pre-existing failure. Do not commit
    - Delete `/tmp/coldstart-283-changelog-before.diff` and `/tmp/coldstart-283-docs-before.diff`
    - _Requirements: 13.6, 13.7_

## Notes for the implementer

These are gaps and small conflicts found between design.md, requirements.md and the repository at `a63cee3`. Neither file was changed. Raise each one with the user if it affects your task.

- **Task order differs from the design's file order.** The design lists files A, B, C and D without an order. Task 5 (Endpoint path, file B) runs before task 6 (start-up record), because after task 6 the start-up record sets the helper's `#coldStartRecorded` guard, and the Endpoint path's `recordColdStart()` call would then be a no-op. File B would pass against the unchanged `dao-endpoint.js`, and its red step would show nothing.
- **Property 3 cannot fail red on its main assertion.** It needs the start-up record (task 6) for its non-vacuity premise, and the Endpoint path recording is already gone by then (task 5). File B is the red test for Requirement 5.1 (task 5.2), and task 6.4 records that Property 3 fails only on its premise.
- **File B's red step depends on test order.** `_coldStartRecorded` in `dao-endpoint.js` is module state that `resetForTesting()` does not clear, so only the first case to call the Endpoint path records ColdStart on the Baseline. Task 5.2 expects at least one behavioral failure and stops if there is none.
- **"Not dependent on other calls" (Requirement 2.4) has no direct spy target for `flushMetrics()`.** `flushMetrics()` is a module function of `PowertoolsInit.js` and cannot be spied from a test. Task 6.1 spies on `MetricsHelper.prototype.flush`, which `flushMetrics()` calls, and relies on file A importing no other module for the rest of the list.
- **Requirements 1.3 to 1.5, 3.3, 3.5, 4.4, 6.5 and 7.5 have no dedicated test.** The design checks them by reading the code. Task 7.2 checks them by diff review and `grep`.
- **Line numbers in design.md.** `metrics-helper-tests.jest.mjs:237` is the `addMetric` line; the `addDimension` line to change is `:236`. The cold-start block in `dao-endpoint.js` is `:301-313` (the design says `:303-315`). Find each by text.
- **The PATCH sub-bullet.** Other v1.4.2 entries carry "This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do." The design's entry has none, because this change is PATCH-class under 2.2. Task 12.3 follows the design. Ask the user if they want the sub-bullet for consistency.
- **Release timing.** Tasks 11 and 12 wait on the Tester's task 10. If `## v1.4.2` is dated by the time task 12 runs, task 12.1 stops and asks the user.

## Coverage

| Requirement | Tasks |
|---|---|
| 1. Version check and scope (1.1 to 1.5) | 1.1, 1.2, 1.3, 7.2, 12.1 |
| 2. ColdStart at start-up (2.1 to 2.6) | 4.1, 6.1, 6.2, 6.3, 6.5, 10 |
| 3. Initialization type gate (3.1 to 3.5) | 6.1, 6.2, 6.3, 6.5, 7.2 |
| 4. Dimension (4.1 to 4.4) | 4.1, 4.3, 4.5, 6.3, 7.2 |
| 5. No ColdStart from the Endpoint path (5.1 to 5.4) | 5.1 to 5.4, 6.2 |
| 6. MetricsHelper cold-start methods (6.1 to 6.5) | 4.1, 4.5, 4.6, 6.2, 7.2 |
| 7. Unchanged behavior (7.1 to 7.6) | 6.1, 6.3, 6.5, 6.6, 7.2 |
| 8. Errors (8.1 to 8.3) | 4.1, 6.1, 6.5 |
| 9. Documentation (9.1 to 9.10) | 4.5, 6.5, 8.1 to 8.6 |
| 10. Changelog (10.1 to 10.7) | 2.2, 12.1 to 12.4 |
| 11. Tests (11.1 to 11.13) | 3.1, 3.2, 4.1 to 4.4, 5.1, 5.2, 6.1 to 6.4 |
| 12. Live-function verification (12.1 to 12.23) | 8.4, 10.1 to 10.5, 11.1, 11.2 |
| 13. Validation (13.1 to 13.7) | 2.1, 2.2, 7.1, 7.3, 9.1 to 9.8, 10.3, 12.5 |
| Property 1: Gate | 6.2, 9.3 |
| Property 2: At most once | 6.2, 9.3 |
| Property 3: Endpoint path records no ColdStart | 6.2, 9.3 |
| Property 4: Operation dimension | 4.3, 9.3 |

## Related documentation

- [requirements.md](requirements.md) - the 13 requirements and the four correctness properties
- [design.md](design.md) - code sketches, findings F1 to F12, test files A to D, the documentation and CHANGELOG plans
- [VERIFICATION.md](VERIFICATION.md) - the live-function checks C1 to C6 and the one command that runs them, run by the Tester
- [PLAN.md](PLAN.md) - the locked plan, decisions D1 to D5 and check V1
- [ISSUE.md](ISSUE.md) - the original report, [#283](https://github.com/63klabs/cache-data/issues/283)
