# Implementation Plan

## Overview

Ordering follows [design.md](design.md). This spec gives `MetricsHelper` one Powertools `Metrics` instance per `operation` value, with `operation` as a default dimension. The helper publishes at every record call until the first `flush()`, then batches until each later flush, and always publishes at once when `AWS_LAMBDA_MAX_CONCURRENCY` is set. The namespace limit becomes 1 to 255 characters. The generic modules of the coldstart script move to `scripts/lib/verify-live/`, and a new script, `scripts/verify-metrics-batching.mjs`, runs conditions M1 to M6 on a throwaway function. The spec adds one Changed and one Fixed entry under `## v1.4.2 (unreleased)` for [#282](https://github.com/63klabs/cache-data/issues/282).

> **Version check.** Task 1 is the version check of Requirement 1. **No later task may start before task 1 passes.** On 2026-12-19 the check passes: `package.json` is `1.4.2` and `## v1.4.2 (unreleased)` (`CHANGELOG.md:11`) is the only `(unreleased)` heading.

- **Task 1 is the version check.**
- **Task 2 records baselines** before any change, including the coldstart dry-run hash of design.md F18.
- **Task 3 adds the test helpers.**
- **Task 4 changes the namespace limit**, with its tests.
- **Tasks 5 to 7 change `MetricsHelper`.** Task 5 writes the new tests and task 6 updates the existing ones, both run red against the unchanged code. Task 7 changes the code and runs them green.
- **Task 8 is a checkpoint** after the code and tests.
- **Task 9 updates the docs page, the `flushMetrics()` JSDoc and the TypeScript comment.**
- **Task 10 moves the generic coldstart modules to the shared library** and proves the coldstart script's output did not change.
- **Task 11 builds the batching script, its tests and VERIFICATION.md.**
- **Task 12 is the validation of Requirement 14.**
- **Task 13 is the Tester's live run.** The agent never marks task 13 or item 13.2 complete.
- **Task 14 checks the recorded results** and decides whether the Final Task may start.
- **Task 15 updates CHANGELOG.md** and is the Final Task (AGENTS.md 7.2).

**Shell environment.** Run every test command with the Powertools flags and the variables of design.md F5 and F13 unset. Prefix each command with `env -u CACHE_DATA_POWERTOOLS -u CACHE_DATA_POWERTOOLS_TRACER -u CACHE_DATA_POWERTOOLS_LOGGER -u CACHE_DATA_POWERTOOLS_METRICS -u AWS_LAMBDA_INITIALIZATION_TYPE -u AWS_LAMBDA_MAX_CONCURRENCY -u POWERTOOLS_DEV -u POWERTOOLS_METRICS_DISABLED`. Below, this prefix is written as `<clean-env>`.

**Test execution.** One file: `<clean-env> timeout 120 node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`. Several files or a directory: the same with `timeout 300`. The suite: `<clean-env> timeout 900 npm test`. Before and after every run, check that `ps aux | grep -E "jest" | grep -v grep` shows nothing (the "process check"). If it shows a process that keeps running, stop it with `pkill -f "jest"` and report it.

**Probes.** Run a throwaway probe as one plain `node -e '<script>'` command from the repository root. `src/lib/tools/*.js` and `src/lib/utils/*.js` are CommonJS. Write no probe file into the working tree. Use fictitious values only.

**Constraints from the spec and the standards:**

- No test runs `npm test`, an npm script or Jest. Child processes start only with `execFileSync(process.execPath, [file, ...args], { timeout })` or `execFile` with an argument array, with a Jest timeout of 30,000 ms per case. No property test runs inside a child (Requirement 11.13; `test-execution-monitoring.md` Rules 1 and 2).
- No `seed` option in any `fc.assert`. No generator is filtered by the predicate its property asserts. Every expected value of a property comes from an oracle written in the test, not from the helper's code. Property tests use at least 100 runs and run in the Jest process (Requirements 11.9 to 11.11).
- Tests of Requirements 2 to 5 read the EMF documents that the real `@aws-lambda-powertools/metrics` writes, through `test/powertools/helpers/emf-capture.mjs` or a child's recorded stdout (Requirement 11.5). Each case that asserts when documents are written creates its own helper (design.md F12).
- Every new or changed test file restores `process.env`, `globalThis.awslambda.InvokeStore`, the PowertoolsInit state (`TestHarness.getInternals().resetForTesting()`) and all spies (`jest.restoreAllMocks()`) in `afterEach` (Requirement 11.12).
- No network call and no AWS call from any test. Use fictitious values only, such as `ExampleNamespace`, `example-service` and `example-concurrency-7f3a` (Requirement 11.13).
- Do not change the files of design.md "Files not changed": `src/index.js`, `src/lib/tools/index.js`, `src/lib/dao-cache.js`, `src/lib/dao-endpoint.js`, `src/lib/tools/Response.class.js`, `package.json`, `package-lock.json`, `.gitignore`, `.npmignore`, `test/powertools/helpers/emit-recorder.mjs` and `test/powertools/helpers/mock-powertools.mjs`. In `types/`, change only the comment above `flushMetrics()` (Requirements 1.3 to 1.5).
- Do not change `recordColdStartAtInit()`, `resetForTesting()`, the Run-once guard of `initPowertools()`, or the code of `flushMetrics()` (Requirement 4.8, 6.1).
- Do not edit `.kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on/` or its VERIFICATION.md (requirements.md "Out of scope").
- `docs/features/tools/powertools-integration.md` and `CHANGELOG.md` have no uncommitted edits on 2026-12-19, but other specs may add some. Make targeted edits only, and keep every other line (Requirements 9.8 and 10.6).
- Do not run `scripts/verify-coldstart.mjs` or `scripts/verify-metrics-batching.mjs` except with `--dry-run` or `--help`. Do not run `--cleanup`, do not call any `aws` command, and do not write in any Results block, the Summary of results table or the Status line of any VERIFICATION.md (Requirement 13.23).
- Edit source files by searching for text. Line numbers below are from `dev` at `32b4170` and are for orientation only.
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
    - The spec stays in `.kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/`. Do not rename or move it
    - _Requirements: 1.2_

- [x] 2. Record the baselines (BEFORE any code change)
  - _Requirements: 9.8, 10.6, 12.5, 14.7_
  - [x] 2.1 Record pre-existing test failures
    - Run the process check, then `test/powertools/`, `test/scripts/` and `test/documentation/` as directories with the direct Jest command and `timeout 300`
    - **EXPECTED OUTCOME:** every test passes. Record the name of any failing test in the completion notes. A recorded failure is not caused by this spec, but it must still be reported in task 12
    - _Requirements: 14.1, 14.3_
  - [x] 2.2 Snapshot the working tree
    - Run `git status --short` and record the output in the completion notes. On 2026-12-19 it shows only this spec directory as untracked
    - Save `git diff CHANGELOG.md` to `/tmp/metrics-282-changelog-before.diff` and `git diff docs/features/tools/powertools-integration.md scripts/README.md` to `/tmp/metrics-282-docs-before.diff`. Tasks 9.6, 11.6 and 15.4 compare against them. Write nothing into the working tree
    - _Requirements: 9.8, 10.6, 14.7_
  - [x] 2.3 Record the coldstart script's output before the move
    - Run the equality check of design.md "Equality check (Requirement 12.5)" from the repository root. **EXPECTED OUTCOME:** `206a7120c712e1da936419db34bf43884bcddedac4eb0bfbf31ed66380f9f48d` (design.md F18)
    - Save the output with the run id replaced to `/tmp/metrics-282-coldstart-dryrun-before.txt`, and `node scripts/verify-coldstart.mjs --help` (stdout, stderr and exit code) to `/tmp/metrics-282-coldstart-help-before.txt`
    - If the hash differs, keep the saved file as the baseline, record the new hash in the completion notes and tell the user. Task 10.8 compares against the saved file, not against the design's hash
    - The dry run makes no AWS call and writes no file. Run `git status --short` after it. **EXPECTED OUTCOME:** the output of task 2.2
    - _Requirements: 12.5, 13.11_

- [x] 3. Test helpers
  - _Requirements: 11.5, 11.8, 11.12_
  - [x] 3.1 Add `AWS_LAMBDA_MAX_CONCURRENCY` to `POWERTOOLS_ENV_VARS`
    - In `test/powertools/helpers/env-helper.mjs`, append `"AWS_LAMBDA_MAX_CONCURRENCY"` to the `POWERTOOLS_ENV_VARS` array (`:18-29`), so `saveEnv()`, `clearPowertoolsEnv()` and `restoreEnv()` cover it
    - Change nothing else in the file
    - _Requirements: 11.8_
  - [x] 3.2 Create `test/powertools/helpers/emf-capture.mjs`
    - Write `installEmfCapture()`, `valuesOf(document, name)` and `metricNamesOf(document)` as in design.md "Test helper: `test/powertools/helpers/emf-capture.mjs`"
    - `installEmfCapture()` spies on `process.stdout.write` and `process.stderr.write` with `jest.spyOn(...).mockImplementation` that records the chunk and returns `true`. It returns `documents()` (each captured stdout line parsed with `JSON.parse` in a `try`, kept when it is an object with an `_aws` key, in write order), `stderrLines()` and `clear()`
    - `valuesOf()` returns an array for an array value, `[value]` for a single value and `[]` when absent. `metricNamesOf()` returns the `Name` of each entry of `_aws.CloudWatchMetrics[0].Metrics`
    - Import `jest` from `@jest/globals`. JSDoc on each export, with a `WARNING: For tests only` line and an `@example`
    - The file name does not end in `.jest.mjs`, so Jest does not run it as a test file
    - _Requirements: 11.5, 11.12_
  - [x] 3.3 Check the capture seam with a probe
    - Run one `node -e` probe from the repository root that creates `new MetricsHelper("ExampleNamespace", "example-service")` from `src/lib/utils/MetricsHelper.js`, then replaces `process.stdout.write`, calls `recordCacheHit(12)` and prints how many `_aws` lines it captured to `process.stderr`. **EXPECTED OUTCOME:** `1` (design.md F4)
    - If the probe captures nothing, stop and report it: the tests of Requirement 11.5 cannot read EMF this way
    - _Requirements: 11.5_
  - [x] 3.4 Run the Powertools tests with the changed env helper
    - Run `test/powertools/` as a directory. **EXPECTED OUTCOME:** the same result as task 2.1. Run the process check
    - _Requirements: 11.8, 14.4_

- [x] 4. Namespace limit: 1 to 255 characters
  - _Requirements: 8.1 to 8.5, 11.1, 11.6, 11.9 to 11.11_
  - [x] 4.1 Create file B, `test/powertools/unit/namespace-limit-unit-tests.jest.mjs`
    - Write the cases of design.md "B.": `it.each` over lengths 0, 1, 255 and 256 of `"a".repeat(n)` for both validators (`TestHarness.getInternals()` of `MetricsHelper.js` and of `PowertoolsInit.js`), expecting `false`, `true`, `true`, `false`; `initPowertools()` with `CACHE_DATA_POWERTOOLS_METRICS=true` and a 256-character `POWERTOOLS_METRICS_NAMESPACE` turns metrics off, `getMetricsHelper()` is `null`, and one `console.warn` contains `Invalid namespace` and `must be 1-255 chars`; with 255 characters metrics are on; a 256-character `POWERTOOLS_SERVICE_NAME` with no namespace turns metrics off
    - Import with `await import()`. Use `saveEnv()`, `clearPowertoolsEnv()` and `restoreEnv()` from the env helper, spy on `console.warn` and `console.info`, and call `resetForTesting()` in `beforeEach` and `afterEach`
    - _Requirements: 8.1, 8.3, 8.4, 11.6, 11.12_
  - [x] 4.2 Update `test/powertools/property/namespace-validation-property-tests.jest.mjs`
    - Replace the length cases with Property 6 of design.md: the `VALID_CHARS` string, the `candidate` generator and the `oracle` written in the test. Both validators return `oracle(value)` for every draw. `numRuns: 200`, no `seed`
    - Keep the existing cases for non-string inputs, spaces and special characters. Change the boundary cases at 256 and 257 to 255 and 256, and change their names and the header comment to say 1-255
    - _Requirements: 8.1, 8.4, 11.1, 11.6, 11.9 to 11.11_
  - [x] 4.3 Run files 4.1 and 4.2 against the unchanged validators (red)
    - Run each file alone
    - **EXPECTED OUTCOME:** the length 256 rows of file B, the 256-character `initPowertools()` cases, the `1-255` warning text case and Property 6 fail. Lengths 0, 1 and 255 pass. Record the failing names
    - _Requirements: 11.6_
  - [x] 4.4 Change the limit in both source files
    - `src/lib/utils/MetricsHelper.js`: `NAMESPACE_MAX_LENGTH = 255` (`:44`); `isValidNamespace()` JSDoc says 1-255 characters (`:61`) and its last length example becomes `isValidNamespace("a".repeat(256)); // false (too long)`; the module header bullet (`:16`), the constructor `@param namespace` (`:120`) and the constructor warning (`:140`) say `1-255`
    - `src/lib/tools/PowertoolsInit.js`: `isValidNamespace()` uses `namespace.length > 255` (`:337`) and its JSDoc says 1-255 characters (`:329`); the `initMetrics()` JSDoc line (`:356`), inline comment (`:369`) and warning (`:371`) say `1-255`, with the warning text of design.md "`src/lib/tools/PowertoolsInit.js`"
    - Do not change the character pattern, `NAMESPACE_MIN_LENGTH` or the resolution order (Requirement 8.4)
    - _Requirements: 8.1 to 8.5_
  - [x] 4.5 Run the namespace tests (green)
    - Run files 4.1 and 4.2 alone, then `test/powertools/` as a directory. **EXPECTED OUTCOME:** every test passes, or only failures recorded in task 2.1. Run the process check
    - Run `grep -n "256" src/lib/utils/MetricsHelper.js src/lib/tools/PowertoolsInit.js`. **EXPECTED OUTCOME:** only the `"a".repeat(256)` example
    - _Requirements: 8.1 to 8.3, 14.4_

- [x] 5. New batching tests (written first, run red)
  - _Requirements: 2.2, 2.3, 2.5, 2.7, 3.1 to 3.7, 4.1 to 4.8, 5.1 to 5.4, 6.2, 7.1 to 7.4, 11.2 to 11.5, 11.7, 11.9 to 11.13_
  - [x] 5.1 Create file A, `test/powertools/unit/metrics-batching-unit-tests.jest.mjs`
    - Write every case of design.md "A.": Immediate at start; first flush switches with an empty store; first flush switches when publishing throws; batched flush writes one document per operation with data, in the order `cache-read`, `cache-write`, `endpoint-request`; empty flush writes nothing and no `No application metrics to publish` line on stderr; one failing operation does not stop the others (`publishStoredMetrics` and `hasStoredMetrics`); ColdStart publishes at once in both modes; `instance` and `isActive`; creation failure warns, drops and retries; `addMetric` failure drops the rest of the call; warnings hold no value, namespace or service; Multi-concurrency; the variable is read once, in the constructor; 101 values in Batched mode; new helper after reset; `flushMetrics()` guard; source checks
    - Import `MetricsHelper.js` and `PowertoolsInit.js` with `await import()`. Install the capture in `beforeEach`, after saving and clearing the environment (including `POWERTOOLS_DEV` and `POWERTOOLS_METRICS_DISABLED`, design.md F13) and saving `globalThis.awslambda?.InvokeStore`. Silence `console.warn` and `console.info` with spies, and read warnings from the `console.warn` spy
    - Inject Powertools failures with spies on `Object.getPrototypeOf(helper.instance)`, which reach every Operation instance (design.md F11). A spy that fails for one operation reads `this.serializeMetrics().operation` only when the store is not empty, and otherwise calls the original
    - Multi-concurrency cases install the fake store `globalThis.awslambda = { ...globalThis.awslambda, InvokeStore: { hasContext: () => false } }` before creating the helper (design.md F5). The creation-failure case sets `AWS_LAMBDA_MAX_CONCURRENCY=1` with no `InvokeStore` after the helper exists, and deletes it before the retry
    - The read-count case replaces `process.env` with a `Proxy` over a copy, and restores the original object in `afterEach` before restoring its values. Powertools reads `AWS_LAMBDA_MAX_CONCURRENCY` itself, 3 times per `new Metrics()` and more per publish, so count only the reads whose calling frame (`new Error().stack.split("\n")[2]`) is in `src/lib/utils/MetricsHelper.js`. **EXPECTED OUTCOME:** 1 such read during `new MetricsHelper(...)`, 0 during record calls and flushes. Add a behavior case: a helper created with the variable absent, then the variable set to `"10"` with the fake `InvokeStore`, still switches to Batched mode at its first `flush()` (see "Notes for the implementer")
    - _Requirements: 11.2 to 11.5, 2.2, 2.3, 2.5, 2.7, 3.1 to 3.7, 4.1, 4.2, 4.6 to 4.8, 5.1 to 5.4, 6.2, 7.1 to 7.4, 8.2, 11.12_
  - [x] 5.2 Create file C, `test/powertools/property/metrics-batching-property-tests.jest.mjs`
    - Write the generators (`duration`, `statusCode`, `recordStep`, `flushStep`, `mixed`, `neverFlushed`, `longBatch`, `steps`, and for Property 5 `pad` and `concurrency`) and the oracle of design.md "Correctness properties", then Properties 1 to 5. Properties 1 to 4: `numRuns: 150`. Property 5: `numRuns: 100`. No `seed`
    - The oracle maps each record kind to its operation and metrics with literal tables, tracks the mode and a per-operation map of metric name to stored count, and counts one automatic publish when a count reaches 100 in Batched mode (design.md F2). It does not call any function of `MetricsHelper.js`
    - Each run sets its environment, creates `new MetricsHelper("ExampleNamespace", "example-service")`, asserts `helper.isActive`, clears the capture, then applies the steps in order, reading the document count before and after each step. Property 1 ends with one final `flush()`
    - Property 5 installs the fake `InvokeStore`, sets `AWS_LAMBDA_MAX_CONCURRENCY` to the drawn value, asserts it reads back unchanged, and removes both at the end of the run
    - Add the counter of runs in which a metric reached 100 values, and a test after the properties that asserts it is greater than 0
    - Set a Jest timeout of 60,000 ms on each property test. If a property needs more, reduce `maxLength` of the step arrays no lower than 250 for `longBatch` draws, and report it
    - _Requirements: 11.9 to 11.12, 2.4 to 2.8, 3.1 to 3.3, 3.5, 4.1 to 4.5, 5.1 to 5.3_
  - [x] 5.3 Add the module-load case (file D)
    - In `test/powertools/fixtures/powertools-load-child.cjs`, add `"batching"` to `ACTIONS` (`:22`) and to the usage comment, and add the `batching` branch of design.md "D." after `src/index.js` is loaded. It pushes the `[fixture] flush 1` and `[fixture] flush 2` markers to the same output the fixture already records
    - In `test/powertools/integration/powertools-module-load-integration-tests.jest.mjs`, add `"AWS_LAMBDA_MAX_CONCURRENCY"` to `CLEARED_VARIABLES` (`:58`), and add the case of design.md "D." with the existing `runChild()` helper, `CACHE_DATA_POWERTOOLS_METRICS=true` and `POWERTOOLS_SERVICE_NAME=example-service`: the Summary line `[PowertoolsInit] tracer=none logger=off metrics=on`; three `endpoint-request` lines with one `EndpointLatency` value each (10, 20, 30) before `[fixture] flush 1`; none between the markers; one after `[fixture] flush 2` with `EndpointLatency` `[40,50,60]`; and no `No application metrics to publish` line
    - Do not change the existing actions or cases
    - _Requirements: 11.7, 11.13_
  - [x] 5.4 Run files A, C and D against the unchanged `MetricsHelper.js` (red)
    - Run each file alone
    - **EXPECTED OUTCOME:**
      - File A: the cases that expect a record after a first flush to write nothing, the batched-flush, failing-operation, 101-values, creation-failure, read-count and `instance` serialize cases fail, and the source check fails (`addDimension(` is present, `defaultDimensions` and `AWS_LAMBDA_MAX_CONCURRENCY` are absent). Immediate at start, the inactive helper, ColdStart, the `flushMetrics()` guard and the Multi-concurrency "writes one document per record" case pass on the Baseline
      - File C: Properties 3 and 4 fail. Properties 1, 2 and 5 may pass on the Baseline, because it publishes every record call at once
      - File D: the new case fails, because the Baseline writes three lines after `[fixture] flush 1` and none after `[fixture] flush 2`. The existing cases pass
    - Record the failing names. If no behavioral case of file A fails, stop and report it
    - _Requirements: 11.2 to 11.4, 11.7_

- [x] 6. Update the existing tests (run against the Baseline)
  - The case lists keep every behavior they checked that still holds: values, units, rounding, the 400 boundary, hit and miss exclusivity, the no-op when inactive, and the no-throw guarantees (design.md "Existing tests to update")
  - _Requirements: 11.1, 11.5, 11.12_
  - [x] 6.1 Update `test/powertools/unit/metrics-helper-tests.jest.mjs`
    - Make the changes of the `metrics-helper-tests.jest.mjs` row of design.md "Existing tests to update": the `instance` getter cases (serialize check of `operation` `lambda-init`, then `clearMetrics()`); the record-method cases (`:71-226`) read EMF through the capture; the `recordColdStart()` cases drop the `addDimension` expectations; the `flush()` cases record through the helper after a first `flush()`, with failures injected on the prototype; the `_emit()` block (`:486-528`) and the error block (`:530-592`) as described. Keep the source check (`:353-363`)
    - Create a fresh helper per case that asserts when documents are written
    - _Requirements: 11.1, 11.5_
  - [x] 6.2 Update `test/powertools/property/operation-dimension-property-tests.jest.mjs`
    - Each property records through a fresh helper and asserts that the one document written carries the expected `operation` and `Dimensions` `[["service","operation"]]`
    - Replace "addDimension before addMetric" with "no instance's `addDimension` or `addDimensions` is called", spied on `Object.getPrototypeOf(helper.instance)` with a call-through. Update the header comment. Keep `numRuns` at 100 or more, no `seed`
    - _Requirements: 11.1, 11.5, 11.9, 11.10, 2.5, 2.6_
  - [x] 6.3 Update the three value properties
    - `latency-metric-accuracy-property-tests.jest.mjs`: read the latency from the written document, `valuesOf(doc, "ReadLatency")` equals `[Math.round(d)]`, and the same for the other latency metrics the file covers
    - `endpoint-error-metric-property-tests.jest.mjs`: read `EndpointError` and `EndpointLatency` from the written document
    - `cache-hit-miss-exclusivity-property-tests.jest.mjs`: read `CacheHit` and `CacheMiss` from the written document
    - Keep each file's generators and run counts, and add no `seed`
    - _Requirements: 11.1, 11.5, 11.9, 11.10, 2.8_
  - [x] 6.4 Update `test/powertools/integration/full-powertools-integration-tests.jest.mjs`
    - The metrics cases (`:283-460`) read EMF through the capture, after `resetForTesting()` and `initPowertools()` in `beforeEach`, so each case starts in Immediate mode
    - "should flush metrics without throwing" asserts that a record after the flush writes nothing and that a second flush writes one document. The end-to-end case asserts the documents instead of `addMetric` calls
    - _Requirements: 11.1, 11.5_
  - [x] 6.5 Run the updated files against the unchanged `MetricsHelper.js`
    - Run each file of 6.1 to 6.4 alone
    - **EXPECTED OUTCOME:** the `instance` serialize case, the `_emit()` unknown-operation case, the no-`addDimension` property and the record-after-flush case of 6.4 fail. The value, unit, rounding and boundary cases pass, because Immediate mode writes the Baseline output. Record the failing names
    - If a case fails for a reason other than the Baseline's per-call publish, `addDimension()` or missing default dimension, fix the test before task 7
    - _Requirements: 11.1_

- [x] 7. `MetricsHelper`: one instance per operation, Immediate and Batched modes
  - _Requirements: 2.1 to 2.9, 3.1 to 3.7, 4.1 to 4.7, 5.1 to 5.4, 6.1 to 6.3, 7.1 to 7.4, 9.5_
  - [x] 7.1 Add the constants and `isMultiConcurrency()`
    - In `src/lib/utils/MetricsHelper.js`, after `NAMESPACE_MAX_LENGTH`, add `OPERATIONS`, `COLD_START_OPERATION` and `isMultiConcurrency(value)` with the JSDoc of design.md "Constants and a private function"
    - _Requirements: 5.1, 2.4_
  - [x] 7.2 Replace the fields, the constructor, `isActive` and `instance`
    - Replace the single `#metrics` field with `#namespace`, `#serviceName`, `#Metrics`, `#MetricUnit`, `#instances`, `#isMultiConcurrency` and `#isBatched`. Keep `#coldStartRecorded`
    - Write the constructor, `isActive` and `instance` of design.md "Fields, constructor, `isActive` and `instance`". The constructor reads `AWS_LAMBDA_MAX_CONCURRENCY` once, with the `>!` comment, and never logs it. The failure path clears the map and writes nothing
    - Update every reference to the old field. `recordCacheHit()`, `recordCacheMiss()`, `recordCacheWrite()`, `recordEndpointRequest()` and `recordColdStart()` keep their bodies, except a `#MetricUnit` reference if the field name changed
    - _Requirements: 2.1, 2.2, 3.1, 3.7, 5.1, 5.4, 6.1, 6.3_
  - [x] 7.3 Add the private methods, `_emit()` and `flush()`
    - Add `#createInstance()`, `#instanceFor()` and `#publishIfStored()`, and replace `_emit()` and `flush()` with the code of design.md "Private methods", "`_emit(operation, fn)`" and "`flush()`"
    - No line calls `addDimension()` or `addDimensions()`. No `throw`. Warnings start with `MetricsHelper._emit failed:` or `MetricsHelper.flush failed`, hold the error message and `(operation <op>)`, and hold no recorded value, namespace or service name
    - _Requirements: 2.3 to 2.7, 2.9, 3.2 to 3.6, 4.1, 4.2, 4.5 to 4.7, 5.2, 5.3, 7.1 to 7.3_
  - [x] 7.4 Extend `TestHarness.getInternals()`
    - Add `OPERATIONS` and `isMultiConcurrency` to the returned object and to its `@returns` type
    - _Requirements: 5.1_
  - [x] 7.5 Update the JSDoc of `MetricsHelper.js`
    - Write the module header paragraph, the class description and `@example`, the constructor description, and the JSDoc of `instance`, `flush()`, `_emit()` and `recordColdStart()` of design.md "JSDoc (Requirements 8.5 and 9.5)"
    - Every `@example` uses only `new MetricsHelper()`, the five record methods, `flush()`, `isActive` and `instance`. No comment names `markWarm` or a `#coldStart` field
    - _Requirements: 6.3, 8.5, 9.5_
  - [x] 7.6 Run the tests (green)
    - Run each file of tasks 4, 5 and 6 alone. **EXPECTED OUTCOME:** every test passes
    - Run `test/powertools/` as a directory. **EXPECTED OUTCOME:** every test passes, or only failures recorded in task 2.1. `flush-metrics-tests.jest.mjs`, `coldstart-init-unit-tests.jest.mjs`, `coldstart-init-property-tests.jest.mjs` and `endpoint-coldstart-integration-tests.jest.mjs` pass unchanged. Run the process check
    - If a test outside tasks 4 to 6 fails, read why before changing anything. Fix the code if it breaks a requirement. Change the test only if it asserted the per-call publish or `addDimension()`, and record each such change in the completion notes
    - Run `grep -c "addDimension" src/lib/utils/MetricsHelper.js` (**EXPECTED OUTCOME:** `0`) and `grep -c "markWarm" src/lib/utils/MetricsHelper.js` (**EXPECTED OUTCOME:** `0`)
    - _Requirements: 2.5, 6.3, 11.1 to 11.7, 14.4, 14.6_

- [x] 8. Checkpoint: code and tests complete
  - _Requirements: 1.3 to 1.6, 5.4, 14.4, 14.6_
  - [x] 8.1 Run each new and changed test file alone
    - Run files A, B, C, `metrics-helper-tests.jest.mjs`, the five property files of 4.2, 6.2 and 6.3, `full-powertools-integration-tests.jest.mjs` and `powertools-module-load-integration-tests.jest.mjs`, each with the direct Jest command and `timeout 120`. **EXPECTED OUTCOME:** each passes
    - _Requirements: 14.4_
  - [x] 8.2 Review the source diff and the public surface
    - `git diff --stat -- src/ types/` shows only `src/lib/utils/MetricsHelper.js` and `src/lib/tools/PowertoolsInit.js`
    - `git diff -- src/index.js src/lib/tools/index.js src/lib/dao-cache.js src/lib/dao-endpoint.js src/lib/tools/Response.class.js package.json package-lock.json test/powertools/helpers/emit-recorder.mjs test/powertools/helpers/mock-powertools.mjs` is empty
    - `git diff src/lib/tools/PowertoolsInit.js` changes only `isValidNamespace()`, `initMetrics()` text and comments so far
    - `grep -rn "AWS_LAMBDA_MAX_CONCURRENCY" src/` finds only the constructor read, `isMultiConcurrency()` JSDoc and comments, and no line passes the value to `console`, a metric, a dimension or an error message (Requirement 5.4)
    - `grep -rn "process.env" src/lib/utils/MetricsHelper.js` finds only the `AWS_LAMBDA_MAX_CONCURRENCY` read (Requirement 1.4)
    - `MetricsHelper` is still `@private` and not exported from `src/lib/tools/index.js` or `src/index.js`. Metric names and units in the record methods match the Baseline (`git diff` shows no change to their bodies) (Requirement 1.6)
    - If a check fails, stop and report it
    - _Requirements: 1.3 to 1.6, 5.4_
  - [x] 8.3 Check for stray processes
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - _Requirements: 14.6_

- [x] 9. Documentation, `flushMetrics()` JSDoc and the TypeScript comment
  - _Requirements: 1.3, 9.1 to 9.6, 9.8, 14.2, 14.3_
  - [x] 9.1 Check that no other page states the old behavior
    - Run `grep -rn "own EMF\|1-256\|256 char" README.md docs/ --include=*.md`. **EXPECTED OUTCOME:** hits only at `docs/features/tools/powertools-integration.md:393` and `:564`
    - If another page says every operation writes its own EMF line or states a 256-character limit, stop and ask the user whether to edit it, because it is outside the files of Requirement 14.7
    - _Requirements: 9.1, 9.4, 14.7_
  - [x] 9.2 Edit `docs/features/tools/powertools-integration.md`
    - Run `git diff docs/features/tools/powertools-integration.md` first, so you know which lines other specs changed
    - Make the three targeted edits of design.md "Documentation plan": the Log lines bullet under "Cost" (`:393`); the first and closing sentences of "Automatic flush" (`:411-427`), keeping its code block, with the bullet list and the ` ```json ` sample of design.md "A batched document" (timestamp `1797708039379`); and `1-255 characters` under "Metrics not appearing in CloudWatch" (`:564`)
    - Do not mention `TestHarness`, `_emit()` or the Operation instances. Change no other line
    - _Requirements: 9.1 to 9.4, 9.6, 9.8_
  - [x] 9.3 Update the `flushMetrics()` JSDoc and the TypeScript comment
    - Replace the JSDoc of `flushMetrics()` in `src/lib/tools/PowertoolsInit.js` (`:727`) with the JSDoc of design.md. Do not change its code
    - Replace the comment above `export function flushMetrics(): void;` in `types/lib/tools/index.d.ts` (`:2384-2390`) with the comment of design.md. Do not change the declaration line
    - _Requirements: 1.3, 4.8, 9.5_
  - [x] 9.4 Check the JSDoc against the code
    - Read the JSDoc of the `MetricsHelper.js` module header, the class, the constructor, `instance`, `_emit()`, `flush()`, `recordColdStart()`, `isMultiConcurrency()` and both `isValidNamespace()` functions, `initMetrics()` and `flushMetrics()`
    - Each describes the behavior of Requirements 2 to 5 and 8, `@param` names match the signatures, and each `@example` uses only functions and getters that exist
    - _Requirements: 8.5, 9.5_
  - [x] 9.5 Run the documentation and type tests
    - Run `<clean-env> timeout 300 npm test -- test/documentation/`, `node scripts/audit-documentation.mjs` and `npm run test:types`. **EXPECTED OUTCOME:** the tests pass, the audit reports no new finding for `MetricsHelper.js`, `PowertoolsInit.js` and `index.d.ts`, and `test:types` exits 0. Run the process check
    - _Requirements: 14.2, 14.3_
  - [x] 9.6 Review the docs diff
    - Compare `git diff docs/features/tools/powertools-integration.md` with `/tmp/metrics-282-docs-before.diff`. **EXPECTED OUTCOME:** every hunk of the saved diff is still present, and the only new changes are the three edits of task 9.2
    - _Requirements: 9.8_

- [x] 10. Shared live-verification library (`scripts/lib/verify-live/`)
  - Follow design.md "Shared library (Requirement 12)". Move files with `git mv` so their history follows them. Every program runs through `runProgram()` (`execFile` with an argument array). No dependency is added, and nothing in `src/`, `types/` or `package.json` changes. Node.js 20 or later. Tabs, double quotes, semicolons and JSDoc
  - After each sub-task that moves or splits code, run `test/scripts/verify-coldstart/` as a directory. **EXPECTED OUTCOME:** every test passes. Keep the coldstart exports that the tests import with their Baseline names and signatures (see "Notes for the implementer")
  - _Requirements: 12.1 to 12.9_
  - [x] 10.1 Move the unchanged modules
    - `git mv` `aws-cli.mjs`, `process-runner.mjs`, `zip.mjs` and `poll.mjs` from `scripts/lib/verify-coldstart/` to `scripts/lib/verify-live/`, unchanged
    - Update every import of them in `scripts/lib/verify-coldstart/` and `scripts/verify-coldstart.mjs` to `../verify-live/` or `./lib/verify-live/`
    - In `test/scripts/verify-coldstart/`, change only the import paths of design.md "Coldstart tests" for these four modules
    - _Requirements: 12.1, 12.6, 12.8_
  - [x] 10.2 Move `log-analysis.mjs` and add two functions
    - `git mv` `log-analysis.mjs` to `scripts/lib/verify-live/`. Add `segmentByInvocation()` and `valueCount()` with JSDoc. Both are pure
    - Change the import in `scripts/lib/verify-coldstart/evaluators.mjs` to `../verify-live/log-analysis.mjs`. Change nothing else in `evaluators.mjs`
    - Change the `log-analysis.mjs` import of `support-modules-tests.jest.mjs` only
    - _Requirements: 12.1, 12.2, 12.6_
  - [x] 10.3 Split the generic parts of the other modules
    - Create `logs.mjs`, `metrics.mjs`, `options.mjs`, `build.mjs`, `resources.mjs`, `runner.mjs`, `plan.mjs` and `report.mjs` in `scripts/lib/verify-live/` with the exports of design.md "Layout of `scripts/lib/verify-live/`". `logs.mjs` takes the queries as a parameter. `build.mjs` takes `build.checkFix` and throws `new Error(failure)` before anything is created. `resourceNames(prefix, runId)` rejects an invalid run id and an invalid or too long prefix. `cleanupRun({ aws, names, listAliases })` keeps the Baseline order and `absent` rule, and skips `list-aliases` and the alias steps when `listAliases` is `false`
    - `git mv` `logs.mjs`, `build.mjs` and `runner.mjs` first, then edit them, so their history follows. They do not stay in `scripts/lib/verify-coldstart/`
    - In `scripts/lib/verify-coldstart/`, reduce `options.mjs`, `plan.mjs`, `report.mjs`, `resources.mjs` and `metrics.mjs` to the coldstart bindings of design.md "What stays in `scripts/lib/verify-coldstart/`", built on the shared code and re-exporting the shared names the tests import
    - Change the imports of `build-and-cli-args-tests.jest.mjs` for `build.mjs`, `logs.mjs` and `runner.mjs` only
    - _Requirements: 12.1 to 12.4, 12.6, 12.7_
  - [x] 10.4 Add the suite definition and the shared CLI
    - Create `scripts/lib/verify-live/suite.mjs` (the `LiveSuite` typedef and `assertSuite()`) and `scripts/lib/verify-live/cli.mjs` (`runLiveVerification(suite, { argv, env, deps })`) from the body of `scripts/verify-coldstart.mjs`, as design.md "Suite definition" describes, including `deps` defaults, the report model key order with `suite.reportExtras(options)` after `accountId`, and the `failOnAccountIdInReport` rule
    - Create `scripts/lib/verify-coldstart/suite.mjs` (`COLDSTART_SUITE`, queries A, B, C, D and R, `QUERIES_BY_CONDITION` and `checkFix()` with the Baseline message) and `scripts/lib/verify-coldstart/steps.mjs` (the C3 quiet gap, the C3 metric polling and the C6 steps, moved from `runner.mjs` with their log lines). `COLDSTART_SUITE` sets `failOnAccountIdInReport` to keep the Baseline behavior
    - Reduce `scripts/verify-coldstart.mjs` to its header comment and a call of `runLiveVerification(COLDSTART_SUITE)`
    - `conditions.mjs` and `lambda-handler.cjs` do not change
    - _Requirements: 12.2 to 12.4, 12.8_
  - [x] 10.5 Add the tests of the shared library
    - Create `test/scripts/verify-live/` files named `*-tests.jest.mjs` with the cases of design.md "Tests of the automation", item `test/scripts/verify-live/`: `resourceNames(prefix, runId)` (prefix rule, 64-character limit, run id rule); `cleanupRun()` with `listAliases: false` and a fake `AwsCli` (no `list-aliases` call, exact names, `absent`); `segmentByInvocation()` and `valueCount()`; `getMetricStatistics()` arguments; `accountIdLeaks()`; `runLiveVerification()` with `--dry-run` and `--help` and dependencies that throw on use (exit 0, plan printed, no call); `assertSuite()` on `COLDSTART_SUITE`
    - `assertSuite()` on `BATCHING_SUITE` is added in task 11.4
    - No test starts a process or makes an AWS or network call. Run each file alone
    - _Requirements: 12.3, 12.7, 13.18_
  - [x] 10.6 Check the coldstart tests kept every assertion
    - Run `git diff -- test/scripts/verify-coldstart/`. **EXPECTED OUTCOME:** only import lines change, in `build-and-cli-args-tests.jest.mjs`, `support-modules-tests.jest.mjs` and `resources-and-report-tests.jest.mjs`, and only to `../../../scripts/lib/verify-live/`. `evaluators-tests.jest.mjs` and `sample-data.mjs` do not change
    - Run `test/scripts/` as a directory. **EXPECTED OUTCOME:** every test passes. Run the process check
    - _Requirements: 12.6_
  - [x] 10.7 Run the safe checks on the scripts
    - Run `node --check` on every file in `scripts/lib/verify-live/`, `scripts/lib/verify-coldstart/` and on `scripts/verify-coldstart.mjs`. **EXPECTED OUTCOME:** no output, exit 0
    - Run `grep -rn "exec(\|execSync(\|shell: true" scripts/lib/verify-live/ scripts/lib/verify-coldstart/ scripts/verify-coldstart.mjs`. **EXPECTED OUTCOME:** nothing (Requirement 12.8)
    - _Requirements: 12.8_
  - [x] 10.8 Compare the coldstart script's output with the baseline
    - Run the equality check of design.md "Equality check (Requirement 12.5)" again. **EXPECTED OUTCOME:** the same hash as task 2.3, and the output equal to `/tmp/metrics-282-coldstart-dryrun-before.txt` (`diff` prints nothing)
    - Run `node scripts/verify-coldstart.mjs --help` and compare stdout, stderr and the exit code byte for byte with `/tmp/metrics-282-coldstart-help-before.txt`. **EXPECTED OUTCOME:** equal
    - Run an invalid option, `node scripts/verify-coldstart.mjs --bogus`. **EXPECTED OUTCOME:** exit code 2 and the usage text, as on the Baseline
    - Run `git status --short`. **EXPECTED OUTCOME:** the dry run wrote no file
    - If any comparison differs, stop and fix the shared library before task 11
    - _Requirements: 12.4, 12.5_

- [x] 11. Batching script, its tests and VERIFICATION.md (agent work)
  - Follow design.md "Batching script (Requirement 13)". New code lives under `scripts/verify-metrics-batching.mjs`, `scripts/lib/verify-metrics-batching/`, `test/scripts/verify-metrics-batching/` and `test/scripts/verify-live/`. Same code rules as task 10
  - **Do not run the script except with `--help` or `--dry-run`, do not run `--cleanup` and do not call any `aws` command (Requirement 13.23)**
  - _Requirements: 9.7, 13.1 to 13.24_
  - [x] 11.1 Re-run the design probe before writing script code
    - Run the probe of design.md "Design probe (G5)" from the repository root. It blocks the network, refuses every AWS SDK call and writes nothing to the working tree
    - **EXPECTED OUTCOME:** `metrics: true`; both calls `status "original"`, `statusCode 200`, ops `cache-read:CacheMiss+ReadLatency`, `endpoint-request:EndpointLatency`, `cache-write:WriteLatency`; `networkCalls: []`; one `Dimensions` value `[["service","operation"]]`
    - If a call skips one of the three operations, stop and report the finding to the user. Do not change the conditions to endpoint calls only unless the user agrees (Requirement 13.22, D5)
    - _Requirements: 13.22_
  - [x] 11.2 Create VERIFICATION.md (instructions only)
    - Create `.kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/VERIFICATION.md` with the structure of design.md "VERIFICATION.md structure", in the form of the sibling's file `.kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on/VERIFICATION.md`
    - Status line `Not run`. The Summary of results table has rows M1 to M6, all Required `Yes`, Result empty. The How to run section holds the prerequisites, the AWS permissions table and the example policy of design.md "AWS permissions of the Tester's credentials", the command, the options and exit-code tables, what the script creates and deletes, how to read the report, how to copy the results, `--cleanup <runId>`, and the query and handler reference
    - Each of M1 to M6 has the heading of design.md "Conditions" (anchors `m1-flush-on-every-invocation` to `m6-not-opted-in`), the exact variables, the invocation plan and payload, what to look for in the logs and metrics, the pass rule (the checks of design.md "Checks"), and an empty **Results** block. Add the empty Setup results block with the labels of the report's Setup results, and the Cleanup and After all conditions sections
    - Write nothing in a Results block, the Summary of results table or the Status line beyond the empty structure
    - _Requirements: 13.1 to 13.4, 13.20, 13.23_
  - [x] 11.3 Create the pure modules and their tests
    - Create `conditions.mjs`, `evaluators.mjs`, `invocations.mjs`, `options.mjs`, `plan.mjs`, `report.mjs` and the pure `expectedStatistics()` of `metrics.mjs` in `scripts/lib/verify-metrics-batching/`, as design.md "Layout of `scripts/lib/verify-metrics-batching/`", "Options and exit codes", "Conditions", "Checks" and "Report" describe. `parseArgs()` checks `--cleanup` against `/^[0-9a-f]{8}$/` before any AWS CLI call and rejects `--with-c6`. Evaluators make no AWS call, start no process and read no file
    - Create `test/scripts/verify-metrics-batching/evaluators-tests.jest.mjs` and `support-modules-tests.jest.mjs` with the cases of design.md "Tests of the automation": a passing input and at least one failing input per check of `evaluateM1()` to `evaluateM6()` and `evaluateFixCheck()`, including every failing input the design lists, and `exitCodeFor()`; `attributeInvocations()`, `parseArgs()`, the name functions, `renderPlan()`, `expectedStatistics()`, `summaryRows()` compared with the table in VERIFICATION.md, `setupResultsBlock()`, and `renderReport()` with an account id in a raw log line (redacted)
    - Run each file alone
    - _Requirements: 13.4, 13.6, 13.7, 13.12.1, 13.14, 13.16 to 13.20_
  - [x] 11.4 Create the handler, the fix check, the suite and the entry script
    - Create `lambda-handler.cjs` (design.md "Handler"), `fix-check-child.cjs` (design.md "Deployment package and fix check"), `suite.mjs` (`BATCHING_SUITE` with `listAliases: false`, queries A, B, D, R and W, `checkFix()` with the text and behavior checks), and the polling part of `metrics.mjs` in `scripts/lib/verify-metrics-batching/`
    - Create `scripts/verify-metrics-batching.mjs`: a header comment with the exit codes, then `runLiveVerification(BATCHING_SUITE)`
    - The handler logs no event content and no environment value other than `VERIFY_RUN` and the flush mode. Polling uses `pollUntil()` with the timeouts of design.md "Flow", never a fixed sleep
    - Add the `assertSuite(BATCHING_SUITE)` case to the tests of task 10.5
    - _Requirements: 13.5, 13.8 to 13.10, 13.12, 13.13, 13.15, 13.19, 13.21_
  - [x] 11.5 Create the handler integration test
    - Create `test/scripts/verify-metrics-batching/fixtures/handler-child.cjs` and `test/scripts/verify-metrics-batching/lambda-handler-integration-tests.jest.mjs` as design.md "Tests of the automation" describes. The test runs the child with `execFileSync(process.execPath, [...], { timeout: 30000 })` and a Jest timeout of 30,000 ms per case. The child blocks the network and refuses AWS calls as the design probe does
    - Assert the returned counts (3, 3, 5), the statuses, `flushed` `true`, `false`, `true`, and the EMF documents per invocation (11, 0, 3). Run the fix-check child against the repository and assert that `evaluateFixCheck()` passes
    - Create the temporary directory with `mkdtempSync` under `os.tmpdir()` and remove it in `afterEach`
    - Run the file alone. Run the process check
    - _Requirements: 13.15, 13.18, 13.21, 11.13_
  - [x] 11.6 Add the two sections to `scripts/README.md`
    - Run `git diff scripts/README.md` first
    - After `### verify-coldstart.mjs` and its subsections, add `### Live-verification library (scripts/lib/verify-live/)` and `### verify-metrics-batching.mjs` with the content of design.md "`scripts/README.md` (Requirement 9.7)", in the form of the `verify-coldstart.mjs` section. Link VERIFICATION.md with a relative path
    - Do not change the `verify-coldstart.mjs` section. Compare the diff with `/tmp/metrics-282-docs-before.diff`
    - _Requirements: 9.7, 9.8_
  - [x] 11.7 Run the safe checks on the batching script
    - Run `node --check` on every new `.mjs` and `.cjs` file under `scripts/` and `test/scripts/verify-metrics-batching/fixtures/`
    - Run `node scripts/verify-metrics-batching.mjs --help` (**EXPECTED OUTCOME:** usage, exit 0), `node scripts/verify-metrics-batching.mjs --dry-run --region us-east-1` (**EXPECTED OUTCOME:** the plan with `<resolved at run time>` for the account, the role and function `cachedata-verify-metrics-<runId>`, the table and bucket name `cachedata-verify-metrics-<runId>-cache` marked as never created, M1 to M6, exit 0), `--with-c6` and `--cleanup not-a-run` (**EXPECTED OUTCOME:** exit 2 with the usage, before any AWS CLI call)
    - Run `git status --short` before and after the dry run. **EXPECTED OUTCOME:** unchanged (Requirement 13.11)
    - Run `grep -rn "exec(\|execSync(\|shell: true" scripts/lib/verify-metrics-batching/ scripts/verify-metrics-batching.mjs`. **EXPECTED OUTCOME:** nothing
    - Run `test/scripts/` as a directory. **EXPECTED OUTCOME:** every test passes. Run the process check
    - _Requirements: 12.8, 13.6, 13.11, 13.12.1, 13.23_

- [x] 12. Validation
  - _Requirements: 14.1 to 14.7_
  - [x] 12.1 Check for stray processes before the runs
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - _Requirements: 14.6_
  - [x] 12.2 Run each new and changed test file alone
    - The list of task 8.1, plus every file in `test/scripts/verify-live/` and `test/scripts/verify-metrics-batching/` and the changed files in `test/scripts/verify-coldstart/`, with the direct Jest command. **EXPECTED OUTCOME:** each passes
    - _Requirements: 14.4_
  - [x] 12.3 Run the property tests under three seeds
    - Run the loop of design.md "Validation plan", step 3, with the `<clean-env>` prefix and `timeout 300` on each Jest run, with `FC_SEED=101`, `FC_SEED=202` and `FC_SEED=303`
    - **EXPECTED OUTCOME:** all three runs pass. Record the seeds and the suite and test counts in the completion notes
    - _Requirements: 14.5_
  - [x] 12.4 Run the script checks
    - Repeat task 10.8 (coldstart equality and `--help`) and the `--help` and `--dry-run` runs of task 11.7. **EXPECTED OUTCOME:** the same results, and `git status --short` unchanged by the dry runs
    - _Requirements: 12.5, 13.11_
  - [x] 12.5 Run the documentation and type tests
    - Run `<clean-env> timeout 300 npm test -- test/documentation/`, `node scripts/audit-documentation.mjs` and `npm run test:types`. **EXPECTED OUTCOME:** the tests pass, no new audit finding for the changed files, and `test:types` exits 0
    - _Requirements: 14.2, 14.3_
  - [x] 12.6 Run the full suite
    - Run `<clean-env> timeout 900 npm test`. **EXPECTED OUTCOME:** exit code 0. Record the suite and test counts. A failure recorded in task 2.1 that still fails must be reported to the user; it does not count as passing
    - _Requirements: 14.1_
  - [x] 12.7 Check for stray processes after the runs
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - _Requirements: 14.6_
  - [x] 12.8 Check the changed paths
    - Run `git status --short` and `git diff --stat`, and compare with the snapshot of task 2.2
    - **EXPECTED OUTCOME:** this spec's changes are only in the files of design.md "Files changed", without `CHANGELOG.md` yet. Changes of other specs recorded in task 2.2 are still present
    - If a check fails, stop and report it; do not start task 13
    - _Requirements: 14.7_

- [x] 13. Live-function verification (the TESTER runs it; the agent must not mark task 13 complete)
  - **The agent must not mark task 13 or item 13.2 complete, must not run `scripts/verify-metrics-batching.mjs` except with `--dry-run` or `--help`, must not run `--cleanup`, must not call any `aws` command, and must not write in a Results block, the Summary of results table, the Setup results block or the Status line of [VERIFICATION.md](VERIFICATION.md) (Requirements 13.23 and 13.24).** Tasks 14 and 15 wait on item 13.2
  - Preconditions: tasks 1 to 12 are complete and task 12.6 passed
  - _Requirements: 13.1 to 13.26_
  - [x] 13.1 Hand over to the Tester
    - Tell the user that the Implementation and the automation are ready for the Tester. Give the command `node scripts/verify-metrics-batching.mjs --region <region> --yes`, the path to VERIFICATION.md, the expected duration of 25 to 45 minutes, and the cost note
    - The agent may mark this item complete after telling the user
    - _Requirements: 13.5, 13.24_
  - [x] 13.2 TESTER: run the command and record the results (the agent must not mark this item complete)
    - The Tester follows "How to run" in [VERIFICATION.md](VERIFICATION.md) in an AWS account that is not production
    - The Tester pastes the "Summary rows" block of the report into the Summary of results table, the "Setup results" block into the Setup results block, each condition's raw outputs into its Results block, and sets the Status line
    - If the script stops midway, the Tester runs `node scripts/verify-metrics-batching.mjs --cleanup <runId> --region <region>`
    - _Requirements: 13.1, 13.3 to 13.5, 13.12, 13.20, 13.24_

- [x] 14. Check the recorded verification results (before the Final Task)
  - _Requirements: 13.25, 13.26_
  - [x] 14.1 Read the Summary of results table of VERIFICATION.md
    - If any of M1 to M6 has no result recorded by the Tester, stop and ask the user. Do not guess a result, and do not start task 15
    - _Requirements: 13.25_
  - [x] 14.2 Act on a failed condition
    - If M6 failed: tell the user that the v1.4.2 release is blocked and that PLAN.md must be reopened, because the failure affects functions that are not opted in. Do not start task 15
    - If any of M1 to M5 failed: report the recorded result to the user, stop, and do not change the Implementation until the user decides what to do
    - If M1 to M6 all passed, continue to task 15
    - _Requirements: 13.26_

- [x] 15. Update CHANGELOG.md (Final Task)
  - _Requirements: 10.1 to 10.6_
  - [x] 15.1 Repeat the version lookup
    - Read `version` from `package.json` and find the heading that starts with `## v<version> ` in `CHANGELOG.md`, following `.kiro/steering/changelog-convention-package.md`. Do not reuse the result of task 1.2
    - Stop and ask the user if `package.json` is not `1.4.2`, if `## v1.4.2` has a date, if there is more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`
    - _Requirements: 10.1_
  - [x] 15.2 Confirm the spec link target and the issue URL
    - `ls .kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/` succeeds
    - `bugs.url` in `package.json` is `https://github.com/63klabs/cache-data/issues`
    - _Requirements: 10.5_
  - [x] 15.3 Add the two entries in `## v1.4.2 (unreleased)`
    - Run `git diff CHANGELOG.md` first
    - Under `### Changed`, insert the "Powertools metrics are written once per operation per flush" entry of design.md "CHANGELOG plan", with its PATCH sub-bullet, after the entry that starts `**An unset \`CACHE_DATA_POWERTOOLS*\` variable means off**` and its sub-bullets
    - Under `### Fixed`, insert the "A 256-character metrics namespace turns metrics off" entry, with its PATCH sub-bullet, after the entry that starts `**\`ColdStart\` metric is recorded once per on-demand execution environment**` and its sub-bullet
    - If either anchor entry is missing, stop and ask the user where to put the entry. Do not create a category heading unless the user agrees, and write no intro text
    - Each entry ends with `[Spec: 1-4-2-powertools-metrics-one-emf-document-is-written](.kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/) addresses [#282](https://github.com/63klabs/cache-data/issues/282)`. The separator after the bold title is ` - `
    - _Requirements: 10.2 to 10.5_
  - [x] 15.4 Review the CHANGELOG diff
    - Compare `git diff CHANGELOG.md` with `/tmp/metrics-282-changelog-before.diff`. **EXPECTED OUTCOME:** every hunk of the saved diff is still present, and the only new changes are the two entries. No dated section, no other entry and no intro text changed
    - Run `test/config/node-support-changelog-structure-tests.jest.mjs` alone and `test/documentation/` as a directory with the direct Jest command. **EXPECTED OUTCOME:** both pass
    - Run the "Before finishing" checklist of `changelog-convention-package.md`
    - _Requirements: 10.6, 14.3_
  - [x] 15.5 Final check
    - Run `git status --short`. **EXPECTED OUTCOME:** this spec's changes only in the paths of Requirement 14.7, now including `CHANGELOG.md`
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - Report the results to the user, including the seeds of task 12.3, the counts of task 12.6, the VERIFICATION.md results and any pre-existing failure. Do not commit
    - Delete the `/tmp/metrics-282-*` files of tasks 2.2 and 2.3
    - _Requirements: 14.6, 14.7_

## Notes for the implementer

These are gaps and small conflicts found between design.md, requirements.md and the repository at `32b4170`. Neither file was changed. Raise each one with the user if it affects your task.

- **The read-count case of file A cannot count every read.** design.md "A." expects one read of `AWS_LAMBDA_MAX_CONCURRENCY` during `new MetricsHelper(...)` and none during record calls and flushes. A probe on 2026-12-19 showed that Powertools 2.36.0 reads the variable itself: 3 reads per `new Metrics()` and 15 per `addMetric()` plus `publishStoredMetrics()`. Counting every read would fail after the change, because the helper creates Operation instances on their first record call. Task 5.1 counts only reads whose calling frame is in `MetricsHelper.js` (the same probe counted 0 such reads and 23 others on the Baseline), and adds a behavior case showing that setting the variable after construction does not change the mode. Ask the user if the design should be amended to match.
- **The Tester task is separate from the agent's script work.** design.md "Task gating" puts the agent items and the Tester item in one live-verification task. Here the agent items are task 11 and the Tester item is task 13, so the full validation (task 12) runs between them and the Tester never runs a build that failed `npm test`. The gating rules of the design apply to tasks 11 and 13 unchanged.
- **Some red runs pass in part.** In Immediate mode the new code writes the Baseline output, so many rewritten cases of task 6 and Properties 1, 2 and 5 of file C pass on the Baseline. Design goal 7 is met by the cases that task 5.4 and 6.5 expect to fail: Properties 3 and 4, the batched cases of file A, file D and the no-`addDimension` property.
- **The coldstart test files import more than the design's import table lists.** `build-and-cli-args-tests.jest.mjs` also imports `getColdStartDatapoints` from `metrics.mjs`, `resourceNames` from `options.mjs`, and `cleanupProvisioned`, `createFunction` and `createRole` from `resources.mjs` of `scripts/lib/verify-coldstart/`. `resources-and-report-tests.jest.mjs` imports `BASIC_EXECUTION_POLICY_ARN`, `cleanupProvisioned`, `cleanupRun`, `createFunction`, `createRole`, `isRolePropagationError` and `setEnvironment` from there, and `fence`, `rawBlocks`, `redact`, `renderReport`, `setupResultsBlock` and `summaryRows` from `report.mjs`. The design keeps those imports. So the coldstart `resources.mjs` must keep the Baseline signatures, `createFunction({ aws, names, roleArn, zipPath, runtime, arch, sleep, now })`, `createRole({ aws, names })` and `cleanupRun({ aws, runId })`, and re-export the other names. The coldstart `options.mjs` keeps `resourceNames(runId)`, `parseArgs(argv, env)`, `isValidRunId()` and `generateRunId()`.
- **`build.mjs`, `logs.mjs` and `runner.mjs` leave the coldstart directory.** The design's "What stays" table does not list them, and its import table moves their test imports to `verify-live/`. Task 10.3 moves them with `git mv` before editing.
- **The sibling VERIFICATION.md names only `scripts/lib/verify-coldstart/lambda-handler.cjs`** (`:119`), which stays. Its design.md names the moved modules, but that design describes the state at its own time and is not edited.
- **The design probe was already run** on 2026-12-19 (design.md F14). Task 11.1 runs it again before script code is written, because Requirement 13.22 orders the probe before the code and the source may have moved since.
- **`--with-c6` rejection.** design.md "Tests of the automation" tests that the batching `parseArgs()` rejects `--with-c6`. Requirement 13.6 already rejects every option not listed, so this is one case of that rule.
- **Property test time.** File C runs 4 × 150 + 100 runs of up to 300 steps against the real Powertools package. Task 5.2 sets a 60,000 ms Jest timeout per property, the limit of `test-execution-monitoring.md` Rule 5. If that is not enough, report it before lowering any `numRuns`, which may not go below 100 (Requirement 11.9).
- **Release timing.** Tasks 14 and 15 wait on the Tester's item 13.2. If `## v1.4.2` is dated by the time task 15 runs, task 15.1 stops and asks the user.

## Coverage

| Requirement | Tasks |
|---|---|
| 1. Version check and scope (1.1 to 1.6) | 1.1 to 1.3, 8.2, 9.3, 15.1 |
| 2. One Metrics instance per operation (2.1 to 2.9) | 5.1, 5.2, 6.1 to 6.3, 7.1 to 7.3, 7.6 |
| 3. Immediate mode until the first flush (3.1 to 3.7) | 5.1 to 5.3, 6.4, 7.2, 7.3 |
| 4. Publishing at a flush (4.1 to 4.8) | 5.1 to 5.3, 7.3, 9.3 |
| 5. Multi-concurrency (5.1 to 5.4) | 3.1, 5.1, 5.2, 7.1, 7.2, 8.2 |
| 6. ColdStart is unchanged (6.1 to 6.3) | 5.1, 6.1, 7.2, 7.6, 13.2 (M4) |
| 7. Metrics never interrupt the caller (7.1 to 7.4) | 5.1, 6.1, 7.3 |
| 8. Namespace limit (8.1 to 8.5) | 4.1 to 4.5, 7.5 |
| 9. Documentation (9.1 to 9.8) | 7.5, 9.1 to 9.6, 11.6 |
| 10. Changelog (10.1 to 10.6) | 2.2, 15.1 to 15.4 |
| 11. Tests (11.1 to 11.13) | 3.1, 3.2, 4.1, 4.2, 5.1 to 5.4, 6.1 to 6.5 |
| 12. Shared live-verification library (12.1 to 12.9) | 2.3, 10.1 to 10.8, 12.4 |
| 13. Live-function verification (13.1 to 13.26) | 11.1 to 11.7, 13.1, 13.2, 14.1, 14.2 |
| 14. Validation (14.1 to 14.7) | 2.1, 8.1, 8.3, 12.1 to 12.8, 15.5 |
| Property 1: No loss, no duplication | 5.2, 12.3 |
| Property 2: Right operation | 5.2, 12.3 |
| Property 3: Immediate until the first flush | 5.2, 12.3 |
| Property 4: Bounded documents per flush | 5.2, 12.3 |
| Property 5: Multi-concurrency | 5.2, 12.3 |
| Property 6: Namespace rule | 4.2, 12.3 |

## Related documentation

- [requirements.md](requirements.md) - the 14 requirements and the six correctness properties
- [design.md](design.md) - code sketches, findings F1 to F18, test files A to D, the documentation and CHANGELOG plans, the shared library and the batching script
- [VERIFICATION.md](VERIFICATION.md) - the live-function checks M1 to M6 and the one command that runs them, created in task 11.2 and run by the Tester
- [PLAN.md](PLAN.md) - the locked plan, decisions D1 to D7, gaps G1 to G6 and checks V1 and V2
- [ISSUE.md](ISSUE.md) - the original report, [#282](https://github.com/63klabs/cache-data/issues/282)
