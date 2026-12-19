# Implementation Plan

## Overview

Ordering follows [design.md](design.md). This spec makes the Powertools integration start at module load only when the function opts in, exports a frozen `tools.PowertoolsInit` holding `getState`, adds `DebugAndLog.addLambdaContext()` and calls it from the `ClientRequest` constructor, constructs the Powertools Logger with `logLevel: "DEBUG"`, stops `MetricsHelper.flush()` from publishing an empty store, adds three type declarations, rewrites `docs/features/tools/powertools-integration.md` and adds CHANGELOG entries under `## v1.4.2 (unreleased)` for [#278](https://github.com/63klabs/cache-data/issues/278).

> **Version check.** Task 1 is the version check of Requirement 1. **No later task may start before task 1 passes.** On 2026-12-13 the check passes: `package.json` is `1.4.2` and `CHANGELOG.md` has `## v1.4.2 (unreleased)`. This spec ships in the v1.4.2 PATCH release.

- **Task 1 is the version check:** the `package.json` version and the changelog lookup. The spec directory stays where it is.
- **Task 2 resolves open questions Q1 and Q2** with the user.
- **Task 3 records baselines** before any change.
- **Tasks 4 to 10 change the code**, each paired with its tests. Each task writes or updates its tests first, runs them red against the unchanged code, changes the code, then runs them green.
- **Task 11 is a checkpoint** after the core code.
- **Tasks 12 and 13 add the property tests and the module-load subprocess tests.**
- **Task 14 is a checkpoint** after the tests.
- **Task 15 drafts the documentation and checks the JSDoc.**
- **Task 16 is the test-stage verification checklist. The user runs it.** The agent never marks it complete.
- **Task 17 finalizes the docs page** from the results the user recorded in task 16.
- **Task 18 is the validation of Requirement 14.**
- **Task 19 updates CHANGELOG.md** and is the final task (AGENTS.md 7.2).

**Shell environment.** Run every test command with the four Powertools flags unset (design.md F5, Q2). Prefix each command with `env -u CACHE_DATA_POWERTOOLS -u CACHE_DATA_POWERTOOLS_TRACER -u CACHE_DATA_POWERTOOLS_LOGGER -u CACHE_DATA_POWERTOOLS_METRICS`. Below, this prefix is written as `<unset-flags>`.

**Test execution.** One file: `<unset-flags> timeout 120 node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`. Several files or a directory: the same with `timeout 300`. The suite: `<unset-flags> timeout 900 npm test`. Before and after every run, check `ps aux | grep -E "jest" | grep -v grep` shows nothing. If it shows a process that keeps running, stop it with `pkill -f "jest"` and report it.

**Probes.** Run a throwaway probe as one plain `node -e '<script>'` command from the repository root. `src/lib/tools/*.js` and `src/lib/utils/*.js` are CommonJS. Write no probe file into the working tree. Use fictitious values only.

**Constraints from the spec and the standards:**

- No test runs `npm test`, an npm script or Jest. Child processes start only through `execFileSync(process.execPath, [fixturePath, action], { ..., timeout: 15000 })`. No property test runs inside a child (Requirements 12.8, 12.25; `test-execution-monitoring.md` Rules 1 and 2).
- No `seed` option in any `fc.assert`. No generator is filtered by the predicate its property asserts. Property oracles are written in the test, not taken from `isCapabilityEnabled()` or `isOptedIn()`. In-process property tests use at least 100 runs (Requirements 12.22 to 12.25).
- Every new or changed test file restores `process.env` (with `test/powertools/helpers/env-helper.mjs` where it applies), calls `TestHarness.getInternals().resetForTesting()` and calls `jest.restoreAllMocks()` in `afterEach` (Requirement 12.26).
- Lambda context objects come from `test/helpers/test-context.js` or are fictitious literals such as `{ awsRequestId: "c0ffee00-0000-4000-8000-000000000001", functionName: "example-function" }`. No network call (Requirement 12.27).
- Do not change `src/lib/tools/AWS.classes.js`, `src/lib/tools/ApiRequest.class.js`, `src/lib/tools/Response.class.js`, `src/lib/dao-cache.js`, `src/lib/dao-endpoint.js`, `src/lib/utils/TracingProvider.js`, `src/index.js`, `parseEnvFlag()`, `LEVEL_MAP`, `MetricsHelper._emit()` or `test/powertools/helpers/env-helper.mjs` (Requirements 2.11, 6.5, 9.5; design.md "Backwards compatibility").
- Do not change `package.json`, `package-lock.json` or `jest.config.mjs` (Requirement 14.7).
- Edit source files by searching for text. Line numbers below are from `dev` on 2026-12-13 and are for orientation only.
- Tabs for indentation, double quotes, semicolons (AGENTS.md 4.1).
- Do not commit, tag, publish or push without explicit instruction. Open, close or comment on no GitHub issue.

## Tasks

- [x] 1. Version check (before any other task)
  - **No later task may start before every sub-task of task 1 passes.** If any sub-task stops, report to the user and do nothing else
  - _Requirements: 1.1, 1.2, 1.3_
  - [x] 1.1 Check the `package.json` version
    - Read `version` from `package.json`. **EXPECTED OUTCOME:** `1.4.2`
    - If it is anything other than `1.4.2`, stop and ask the user. Another version changes the CHANGELOG section and the release this spec ships in
    - This spec ships in the v1.4.2 PATCH release and follows the release's documented departure from AGENTS.md section 2.2
    - _Requirements: 1.1, 1.3_
  - [x] 1.2 Run the changelog-convention version lookup
    - Follow "Choosing the section to write to" in `.kiro/steering/changelog-convention-package.md`, read-only: look for a heading that starts with `## v1.4.2 `
    - **EXPECTED OUTCOME:** `## v1.4.2 (unreleased)`, and it is the only `(unreleased)` heading
    - Stop and ask the user if `## v1.4.2` has a date, if `CHANGELOG.md` has more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`
    - _Requirements: 1.1_
  - [x] 1.3 Keep the spec directory where it is
    - The spec stays in `.kiro/specs/1-4-2-powertools-integration-never-starts-the-package/`. Do not rename or move it, and do not change any link to it
    - _Requirements: 1.2_

- [x] 2. Resolve open questions Q1 and Q2 with the user
  - **Do not start a dependent task before its answer is recorded in this task's completion notes**
  - _Requirements: 6.1, 6.3, 10.5, 10.20, 14.1, 14.7_
  - [x] 2.1 Ask the user to decide Q1 (ALC warning with `logLevel: "DEBUG"`)
    - Present options A, B and C from design.md "Open questions", Q1, with finding F8: with `AWS_LAMBDA_LOG_LEVEL` set above DEBUG, `logLevel: "DEBUG"` makes Powertools write one WARN line per cold start of an opted-in function with the logger on. Give the design's recommendation, B, and say that the tasks are written for A
    - Follow A only if the user confirms A. If the user chooses B, stop: B changes Requirement 6.1, so the user must amend `requirements.md` 6.1 and design.md file E first. Then task 8.3 passes `logLevel: "DEBUG"` only when `AWS_LAMBDA_LOG_LEVEL` is unset or not a level the Logger accepts, task 8.1 adds the extra row, and task 15.1 drops the warning line from the log-level section. C is not possible in Powertools 2.36.0
    - Dependent tasks: 8.1, 8.3 (constructor line and `LoggerBridge.js` header), 15.1 (log-level section) and 15.3 (the 10.20 JSDoc check)
    - **Q1 decision (recorded): Option A, accept and document.** The user confirmed A. The Logger is always constructed with `logLevel: "DEBUG"` (Requirement 6.1 unchanged). The log-level section of the docs page documents the one WARN line per cold start when `AWS_LAMBDA_LOG_LEVEL` is set above DEBUG. Tasks 8.1, 8.3, 15.1 and 15.3 proceed as written. Requirement 6.1 and design.md file E need no amendment
    - _Requirements: 6.1, 6.3, 10.5, 10.20_
  - [x] 2.2 Ask the user to decide Q2 (Powertools flags set in the shell running Jest)
    - Present options A, B and C from design.md "Open questions", Q2, with finding F5, and the recommendation A (accept and document)
    - If the user confirms A: the `<unset-flags>` prefix of this file stays, and task 13.3 states in the header of file G that the four flags must be unset when running the suite
    - If the user chooses B: stop. B needs a second Jest setup file registered in `jest.config.mjs`, which is outside the paths of Requirement 14.7, so the user must amend Requirement 14.7 first. If the user chooses C, ask which files to change and record the list
    - Dependent tasks: 3, 11, 13.3, 14, 18
    - **Q2 decision (recorded): Option A, accept and document.** The user confirmed A. The `<unset-flags>` prefix (`env -u CACHE_DATA_POWERTOOLS -u CACHE_DATA_POWERTOOLS_TRACER -u CACHE_DATA_POWERTOOLS_LOGGER -u CACHE_DATA_POWERTOOLS_METRICS`) stays on every test command in this file. Task 13.3 states in the header of file G that the four flags must be unset when running the suite. No second Jest setup file is added, and `jest.config.mjs` is unchanged (Requirement 14.7 needs no amendment). Tasks 3, 11, 13.3, 14 and 18 proceed as written
    - _Requirements: 14.1, 14.7_

- [x] 3. Record the baselines (BEFORE any code change)
  - _Requirements: 2.3, 7.1, 8.1, 9.1, 12.6, 14.1, 14.2, 14.3, 14.6_
  - [x] 3.1 Record the suite baseline
    - Run the process check (expect nothing), then `<unset-flags> timeout 900 npm test` on the unchanged tree
    - Record the pass and fail counts and every failing test in this task's completion notes. A failure here is pre-existing; leave it for the checkpoints
    - Run `npm run test:types` and `<unset-flags> timeout 300 node --experimental-vm-modules ./node_modules/jest/bin/jest.js test/documentation/`. Record both results
    - Run the process check again
    - **Baseline recorded (unchanged tree, four Powertools flags unset):**
      - Process check before: no Jest process. Process check after: no Jest process.
      - `npm test`: exit 0. Test Suites: 297 passed, 1 skipped, 298 total. Tests: 5938 passed, 4 skipped, 5942 total. Snapshots: 1 passed, 1 total. Time 25.9 s. **Failing tests: none.**
      - `npm run test:types` (`tsc --noEmit -p test/types/tsconfig.json`): exit 0, no errors.
      - `test/documentation/` (direct Jest binary): exit 0. Test Suites: 16 passed, 16 total. Tests: 96 passed, 96 total.
      - No code changes were made. The only working-tree change is this spec directory (untracked).
    - _Requirements: 14.1, 14.2, 14.3, 14.6_
  - [x] 3.2 Confirm the code facts the design relies on
    - In `src/lib/tools/PowertoolsInit.js`, confirm the 13 output lines of the table in design.md "`initTracer()`, `initLogger()` and `initMetrics()`" (the `Tracer provider selected`, `Logger initialized with service name` and `Metrics initialized with namespace` lines, and the kept warnings), that `powertoolsInitialized = true` is set at the end of `initPowertools()` (`:379`), and that `tryImport()` runs before any flag is read
    - In `src/lib/tools/index.js`, confirm `const { flushMetrics } = require('./PowertoolsInit')` (`:39`) and that `module.exports` (`:598`) ends with `flushMetrics`
    - Confirm `hasStoredMetrics()` is declared in `node_modules/@aws-lambda-powertools/metrics/lib/cjs/Metrics.d.ts` and that the three Powertools packages are installed
    - Confirm the three export-list tests of design.md F19 and the snapshot file exist and pin the current `tools` export list
    - With a `node -e` probe and no Powertools flag set, load `./src/index.js` and print whether any key of `require.cache` contains `/@aws-lambda-powertools/`. **EXPECTED OUTCOME:** `false`, as design.md "Backwards compatibility" reports
    - If any fact differs, stop and report it to the user
    - _Requirements: 2.3, 7.1, 8.1, 9.1, 12.6_

- [x] 4. PowertoolsInit: opt-in check, Early return, Enablement rule, tracer selection, Summary line and Run-once guard
  - _Requirements: 2.2 to 2.6, 2.8 to 2.12, 3.1 to 3.8, 8.1 to 8.7, 10.18, 10.19, 12.1, 12.2, 12.3, 12.11, 12.20_
  - [x] 4.1 Update `test/powertools/unit/powertools-init-tests.jest.mjs`
    - Rewrite the "should return isImportable when neither flag is false" block (`:113-119`) to the Enablement rule. Include `isCapabilityEnabled(null, null, true)` is `false`, and `(true, null, true)` and `(null, true, true)` are `true`
    - Set `CACHE_DATA_POWERTOOLS=true` in "should detect Powertools packages" (`:183`), in the `getActiveTracingProvider()` tests (`:210`, `:217`, `:254`), in `getLoggerBridge()` (`:264`) and in `getMetricsHelper()` (`:273`)
    - Change "NoOpTracingProvider when all tracing is disabled" (`:224`) to "provider is null when CACHE_DATA_POWERTOOLS is false", asserting `getActiveTracingProvider()` returns `null`
    - Add `CACHE_DATA_POWERTOOLS=true` to the three `CACHE_DATA_POWERTOOLS_TRACER=false` tests (`:231`, `:239`, `:247`)
    - Extend the TestHarness test so it also checks that `getInternals()` returns an `isOptedIn` function
    - _Requirements: 12.1, 12.3, 2.4, 3.3_
  - [x] 4.2 Update `test/powertools/property/capability-enablement-property-tests.jest.mjs`
    - Replace Property 3.3 with two properties: neither flag `false` and at least one flag `true` gives `isImportable`; both flags `null` gives `false`. Build each generator so it can only produce its own case. Do not filter on `isCapabilityEnabled()`
    - Change the expected value of the "Exhaustive enumeration: all 18 combinations" `it.each` (`:156-171`) to the Enablement rule, written as a test-local expression from Requirement 3.1
    - Keep at least 100 runs and no `seed` option. Update the header comment to the Enablement rule
    - _Requirements: 12.2, 12.22, 12.23, 12.24, 12.25, 3.1, 3.2_
  - [x] 4.3 Update the other existing tests that relied on unset flags enabling a capability
    - `test/powertools/property/detection-independence-property-tests.jest.mjs`: set `CACHE_DATA_POWERTOOLS=true` in "disabling one capability ... does not affect others" (`:194`) and "any subset can be independently disabled" (`:233`)
    - `test/powertools/property/tracer-provider-selection-property-tests.jest.mjs`: "exactly one provider" draws an opt-in boolean and asserts one provider when opted in and `null` otherwise. The `PowertoolsTracerProvider`, `RawXRayProvider` and `NoOpTracingProvider` properties set `CACHE_DATA_POWERTOOLS=true`. The `disableVar` property drops `CACHE_DATA_POWERTOOLS` from its choices. Add one example: `CACHE_DATA_POWERTOOLS=false` with `CacheData_AWSXRayOn=true` gives `null`
    - `test/powertools/integration/full-powertools-integration-tests.jest.mjs`: `beforeEach` sets `CACHE_DATA_POWERTOOLS=true` after `clearPowertoolsEnv()`
    - `test/powertools/integration/partial-powertools-integration-tests.jest.mjs`: each `envContext.set()` also sets the remaining capability's flag to `"true"`
    - `test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs` and `test/powertools/property/debugandlog-bridge-sanitize-property-tests.jest.mjs`: set `CACHE_DATA_POWERTOOLS_LOGGER=true` before each `initPowertools()`, add the variable to the saved and restored list, and update the stale comment "initLogger() writes a console.warn line" (F6)
    - `test/powertools/property/initialization-idempotence-property-tests.jest.mjs`: review only. Change nothing unless a property relies on unset flags enabling a capability; record the result
    - Keep `test/powertools/unit/flush-metrics-tests.jest.mjs` unchanged; it injects mock helpers
    - _Requirements: 12.3, 2.9, 3.6, 12.26_
  - [x] 4.4 Write file A: `test/powertools/unit/powertools-opt-in-unit-tests.jest.mjs`
    - Follow design.md "New test files", A. Reach private functions through `TestHarness.getInternals()` only
    - **Enablement table:** `it.each` over the 18 rows written as literal data from design.md "Enablement table", with "any" expanded and inputs `true`, `false`, `null`. The expected column is literal, not computed
    - **`isOptedIn()`:** all 81 combinations of four flags in {`true`, `false`, `null`}, against the test-local oracle `master !== false && [master, tracer, logger, metrics].includes(true)`
    - **Early return, in process:** no flag; each flag `false` alone; `CACHE_DATA_POWERTOOLS=false` with all three capability flags `"true"`; `CACHE_DATA_POWERTOOLS=no` with `CacheData_AWSXRayOn=true`. Each asserts the all-`false` return and `getState()`, `null` from the three getters, `available` `false` for all three capabilities, and no call on spies of `console.log`, `info`, `warn`, `error` and `debug`
    - **Opted-in path and Summary line:** each "Opted in" row of design.md "Start-up outcomes by configuration": `getState()`, provider `name`, bridge and helper presence, exactly one `console.info` call equal to the expected Summary line, and no `console` argument containing `Tracer provider selected`, `Logger initialized with service name` or `Metrics initialized with namespace`
    - **Invalid namespace:** `CACHE_DATA_POWERTOOLS=true` with `POWERTOOLS_METRICS_NAMESPACE="bad namespace!"` writes the invalid-namespace `console.warn` line, and the Summary line says `metrics=off`
    - **Run-once guard:** on each path, a second call after changing every flag returns the first state and writes no line
    - **Never throws:** `CACHE_DATA_POWERTOOLS=true` with `console.info` mocked to throw `new Error("summary failed")`: no throw, the return equals `getState()`, and one `console.warn` contains `PowertoolsInit.initPowertools failed: summary failed`
    - `afterEach` restores `process.env` (with an explicit list that includes `CacheData_AWSXRayOn` and `POWERTOOLS_METRICS_NAMESPACE`), calls `resetForTesting()` and `jest.restoreAllMocks()`
    - _Requirements: 12.11, 12.20, 2.2, 2.4, 2.5, 2.6, 2.9, 2.10, 3.2, 3.4, 3.5, 3.6, 3.8, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 9.6, 12.26, 12.27_
  - [x] 4.5 Run the tests of 4.1 to 4.4 against the unchanged code (red)
    - Run file A, `powertools-init-tests.jest.mjs` and `capability-enablement-property-tests.jest.mjs` alone with the direct Jest command
    - **EXPECTED OUTCOME:** the `(null, null, true)` and other unset-rows fail; every `isOptedIn()` test fails because `getInternals()` has no `isOptedIn`; the Early return cases fail (a provider is selected and lines are written); the Summary line cases fail. Tests that only add an opt-in flag (4.3) pass. If a test fails for another reason, fix the test, not the code
    - Record the failing test names in the completion notes
    - _Requirements: 12.1, 12.2, 12.11_
  - [x] 4.6 Add `isOptedIn()` and change `isCapabilityEnabled()` in `src/lib/tools/PowertoolsInit.js`
    - Add the private `isOptedIn(globalFlag, tracerFlag, loggerFlag, metricsFlag)` after `isCapabilityEnabled()`, with the body and JSDoc of design.md "New private function `isOptedIn()`"
    - Replace the body and JSDoc of `isCapabilityEnabled(globalFlag, individualFlag, isImportable)` with the design's version. Keep the signature and the `@private` tag. Do not add it to `module.exports`
    - _Requirements: 3.1, 3.2, 3.3, 10.19_
  - [x] 4.7 Restructure `initPowertools()`
    - Follow design.md "`initPowertools()`": return `getState()` when the guard is set; set `powertoolsInitialized = true` before the `try`; parse the four flags once with `parseEnvFlag()`; take the Early return when `isOptedIn()` is `false`, before any `tryImport()`; on the Opted-in path call `tryImport()` for the three packages, apply `isCapabilityEnabled()` to each, call `initTracer()` once, then `initLogger()` only when the logger is enabled and `initMetrics()` only when metrics is enabled, then `writeSummaryLine()`
    - Remove the `powertoolsInitialized = true` line that sat after the `try`/`catch` (`:379`)
    - Keep the `catch` and its `[WARN] PowertoolsInit.initPowertools failed: ...` text unchanged, and return `getState()` on every path
    - _Requirements: 2.2, 2.3, 2.4, 2.5, 2.6, 2.8, 2.9, 2.10, 3.4, 3.5, 3.8_
  - [x] 4.8 Remove the per-capability start-up lines
    - Delete the five `Tracer provider selected: ...` lines in `initTracer()` (`:197`, `:206`, `:210`, `:218`, `:221`), `Logger initialized with service name: ...` in `initLogger()` (`:248`) and `Metrics initialized with namespace: ...` in `initMetrics()` (`:306`)
    - Keep, with their text unchanged: `PowertoolsTracerProvider initialization failed, falling back`, `[WARN] PowertoolsInit.initTracer failed`, `initLogger failed`, `initMetrics failed`, and the invalid-namespace warning of `initMetrics()`
    - Do not change the provider selection or fallback logic of `initTracer()`. Add "Called only on the Opted-in path of initPowertools()" to its JSDoc
    - _Requirements: 3.5, 3.6, 3.7, 8.1, 8.5_
  - [x] 4.9 Add `writeSummaryLine()`
    - Add the private function of design.md "New private function `writeSummaryLine()`", with its JSDoc. It writes `[PowertoolsInit] tracer=<provider name> logger=<on|off> metrics=<on|off>` with `console.info`, using `getState()` for `logger` and `metrics` and the selected provider's `name` for `tracer`
    - Do not import `DebugAndLog`
    - _Requirements: 8.2, 8.3, 8.4, 8.6, 8.7_
  - [x] 4.10 Extend `TestHarness.getInternals()`
    - Add `isOptedIn` to the returned object and to the `@returns` type. Keep `getInternals()` without parameters (`test/documentation/property/bug-condition-exploration-tests.jest.mjs:348-395` checks this). Leave `resetForTesting()` unchanged
    - _Requirements: 3.3_
  - [x] 4.11 Update the module header and the `initPowertools()` JSDoc
    - Module header: replace "detects installed Powertools packages at module load time" with the text of design.md "Module header and `initPowertools()` JSDoc": the Tools index calls `initPowertools()` once at module load; the integration starts only when `CACHE_DATA_POWERTOOLS` or a capability flag is truthy and `CACHE_DATA_POWERTOOLS` is not `false`; otherwise the call returns at once with no `require()` and no output
    - `initPowertools()` JSDoc: the two paths, the Run-once guard on both, the Summary line and the never-throw contract. `@example` shows `CACHE_DATA_POWERTOOLS=true` giving all three `true` with the devDependency packages, and an unset environment giving all three `false`
    - _Requirements: 10.18_
  - [x] 4.12 Review the PowertoolsInit diff
    - `git diff src/lib/tools/PowertoolsInit.js`: `parseEnvFlag()` is unchanged; `module.exports` is unchanged; no `require` of `DebugAndLog` was added; the only `console.info` call is in `writeSummaryLine()`
    - `grep -n "console\." src/lib/tools/PowertoolsInit.js` shows only the kept warnings, `flushMetrics()`'s warning and the Summary line
    - _Requirements: 2.11, 2.12, 8.1, 8.7_
  - [x] 4.13 Run the PowertoolsInit tests (green)
    - Run file A and each file of 4.1 to 4.3 alone. **EXPECTED OUTCOME:** every test passes
    - Run `test/powertools/` as a directory with `timeout 300`. **EXPECTED OUTCOME:** every test passes, or only failures recorded in task 3.1
    - If an existing test outside the files of 4.1 to 4.3 fails, stop and report it to the user
    - Run the process check
    - **Deviation (user-approved):** the directory run failed on 3 tests in `test/powertools/integration/backwards-compatibility-tests.jest.mjs`, section 4 ("All existing environment variables still work"). They ran with `CACHE_DATA_POWERTOOLS=false` and expected `RawXRayProvider` or `NoOpTracingProvider`, but the Early return (Requirement 2.4) leaves the provider `null`. With the user's approval, only those 3 tests were updated: their names now say the tracing provider stays `null`, and their subprocess scripts assert `provider === null`. X-Ray env var handling stays in `AWS.classes.js` (Requirement 2.7). This is a documented deviation from Requirement 12.4's "unchanged". Tasks 5.5 and 14.2 should treat this file as "updated for null provider, otherwise unchanged".
    - _Requirements: 12.1, 12.2, 12.3, 12.11, 14.4, 14.6_

- [x] 5. Tools index: frozen `tools.PowertoolsInit` export and module-load call
  - _Requirements: 2.1, 2.7, 2.12, 4.1 to 4.6, 9.3, 9.4, 12.4, 12.5, 12.6, 12.13_
  - [x] 5.1 Add `PowertoolsInit` to the three exact export-list tests (F19)
    - `test/config/property/node-support-export-surface-property-tests.jest.mjs`: add `"PowertoolsInit"` to `EXPECTED_TOOLS_EXPORTS` in sorted position, between `ImmutableObject` and `RequestInfo`. In `test/config/property/__snapshots__/node-support-export-surface-property-tests.jest.mjs.snap`, add `"PowertoolsInit"` to the sorted names and `"PowertoolsInit": "object"` to the type map, by hand. Do not run Jest with `-u`
    - `test/request/ingress/unit/ingress-not-exported-tests.jest.mjs`: add `"PowertoolsInit"` to `EXPECTED_TOOLS` in sorted position
    - `test/cache/time-utils/unit/time-utils-source-and-dependency-tests.jest.mjs`: add `PowertoolsInit: "object"` to the `src/lib/tools/index.js` map
    - Make no other change to these files
    - _Requirements: 12.6, 9.4_
  - [x] 5.2 Write file B: `test/powertools/unit/powertools-state-export-unit-tests.jest.mjs`
    - Follow design.md "New test files", B. Import `src/lib/tools/index.js` and `src/index.js` with the same loader as `PowertoolsInit.js` (F4)
    - Assert `Object.isFrozen(tools.PowertoolsInit)`, `Object.keys(tools.PowertoolsInit)` equals `["getState"]`, `tools.PowertoolsInit.getState` is the `getState` exported by `PowertoolsInit.js`, and `"initPowertools"`, `"TestHarness"`, `"getActiveTracingProvider"`, `"getLoggerBridge"` and `"getMetricsHelper"` are not `in` the object. `tools.initPowertools` is `undefined`
    - Assigning a property in strict mode throws `TypeError`
    - The state after module load is all `false`. After `resetForTesting()` and `initPowertools()` with `CACHE_DATA_POWERTOOLS=true`, `tools.PowertoolsInit.getState()` deep-equals the internal `getState()`
    - `typeof tools.flushMetrics` is `"function"` and is the same function as `flushMetrics` in `PowertoolsInit.js`
    - `afterEach` restores `process.env`, calls `resetForTesting()` and `jest.restoreAllMocks()`
    - _Requirements: 12.13, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 2.12, 12.26_
  - [x] 5.3 Run 5.1 and 5.2 against the unchanged index (red)
    - **EXPECTED OUTCOME:** file B fails where it reads `tools.PowertoolsInit`; the three export-list tests fail because `PowertoolsInit` is missing. Record the names
    - _Requirements: 12.6, 12.13_
  - [x] 5.4 Change `src/lib/tools/index.js`
    - Change the import at `:39` to `const { flushMetrics, getState, initPowertools } = require("./PowertoolsInit");`
    - Add `PowertoolsInit: Object.freeze({ getState })` to `module.exports` after `flushMetrics`, with the comment of design.md "`src/lib/tools/index.js`". Keep `flushMetrics` unchanged
    - Add `initPowertools();` with the design's two-line comment as the last statement of the file, after `module.exports` and after every module-level `require`
    - Do not export `initPowertools`. Do not change `src/index.js`
    - _Requirements: 2.1, 2.12, 4.1, 4.2, 4.3, 4.6, 9.3_
  - [x] 5.5 Run the index tests and the unchanged compatibility tests (green)
    - Run file B and the three files of 5.1 alone. **EXPECTED OUTCOME:** every test passes, and the snapshot test reports no written or obsolete snapshot
    - Run, unchanged, `test/powertools/integration/backwards-compatibility-tests.jest.mjs`, and the callers of `test/tools/fixtures/aws-classes-child.cjs`: `test/tools/aws-lazy-loading-tests.jest.mjs`, `test/tools/aws-xray-load-tests.jest.mjs` and `test/tools/property/aws-lazy-accessor-property-tests.jest.mjs`. **EXPECTED OUTCOME:** every test passes. If one fails, stop and report it; do not edit it
    - Run `test/powertools/` as a directory. Run the process check
    - _Requirements: 12.4, 12.5, 12.6, 2.7, 9.1, 14.4, 14.6_

- [x] 6. `DebugAndLog.addLambdaContext()`
  - _Requirements: 5.1 to 5.7, 5.11, 12.14, 12.15_
  - [x] 6.1 Write file C: `test/powertools/unit/debugandlog-add-lambda-context-unit-tests.jest.mjs`
    - Follow design.md "New test files", C. Inject a fake bridge through `TestHarness.getInternals().powertoolsState.logger.instance`, as `flush-metrics-tests.jest.mjs` does for metrics
    - Active bridge `{ isActive: true, addContext: jest.fn() }`: `addLambdaContext(ctx)` calls `addContext` once with the same object and returns `undefined`
    - Active bridge with `null`, `undefined`, `"ctx"`, `42` and `true`: `addContext` is not called, the return is `undefined`, no throw
    - No bridge (`instance = null`) and an inactive bridge (`isActive: false`): nothing called, `undefined`
    - A bridge whose `addContext` throws, one whose `isActive` getter throws, and a real `LoggerBridge` whose Powertools Logger `addContext` is spied to throw: no throw, `undefined`, no `console` call
    - A real bridge after `resetForTesting()` and `initPowertools()` with `CACHE_DATA_POWERTOOLS_LOGGER=true`: a spy on `getLoggerBridge().instance.addContext` is called once with the same fictitious context
    - Source check: `src/lib/tools/DebugAndLog.class.js` has no top-level `require` of `PowertoolsInit` or `LoggerBridge` outside `_getLoggerBridge()` and `_getLoggerBridgeClass()`
    - `afterEach` restores `process.env`, calls `resetForTesting()` and `jest.restoreAllMocks()`
    - _Requirements: 12.14, 12.15, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 12.26, 12.27_
  - [x] 6.2 Run file C against the unchanged class (red)
    - **EXPECTED OUTCOME:** every test that calls `addLambdaContext` fails with a `TypeError` (not a function). The source check passes. Record the names
    - _Requirements: 12.14, 12.15_
  - [x] 6.3 Add `static addLambdaContext(context)` to `src/lib/tools/DebugAndLog.class.js`
    - Place it after `static async error(...)`, the last method of the class, with the body and JSDoc of design.md "`src/lib/tools/DebugAndLog.class.js`": description, `@param {Object} context`, `@returns {void}` and the handler `@example`
    - Synchronous. Return early for `null` or a non-object. One `try` around `_getLoggerBridge()`, the `isActive` read and `addContext()`; an empty `catch` with the `>!` comment that the error is not logged
    - Add no module-level `require`
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.11_
  - [x] 6.4 Run the DebugAndLog tests (green)
    - Run file C alone, then `test/logging/` and `test/powertools/` as directories. **EXPECTED OUTCOME:** every test passes, or only failures recorded in task 3.1. Run the process check
    - _Requirements: 12.14, 12.15, 9.2, 14.4, 14.6_

- [x] 7. `ClientRequest` passes the Lambda context
  - _Requirements: 5.8, 5.9, 5.10, 10.21, 12.16_
  - [x] 7.1 Write file D: `test/request/client-request-lambda-context-unit-tests.jest.mjs`
    - Follow design.md "New test files", D. Use `ClientRequest.init({ validations: testValidationsA })` from `test/helpers/test-validations.js`, `testContextA` from `test/helpers/test-context.js`, and an event built as in `test/request/client-request-getmethod-unit-tests.jest.mjs`
    - `jest.spyOn(DebugAndLog, "addLambdaContext")`: one construction calls it once with `testContextA`; two constructions call it twice
    - Contexts `null`, `undefined`, `"x"` and `7`: construction does not throw, `isValid()` and `getProps()` match a construction with `testContextA`, and the spy received the value passed
    - With an active fake bridge injected: the bridge's `addContext` is called for `testContextA` and not for the four non-object values
    - Source check: `src/lib/tools/ClientRequest.class.js` contains neither `LoggerBridge` nor `PowertoolsInit`
    - `afterEach` calls `resetForTesting()` and `jest.restoreAllMocks()`
    - _Requirements: 12.16, 5.8, 5.9, 5.10, 12.26, 12.27_
  - [x] 7.2 Run file D against the unchanged constructor (red)
    - **EXPECTED OUTCOME:** the spy and fake-bridge assertions fail; the no-throw and source checks pass. Record the names
    - _Requirements: 12.16_
  - [x] 7.3 Change the `ClientRequest` constructor and its JSDoc
    - In `src/lib/tools/ClientRequest.class.js`, add `DebugAndLog.addLambdaContext(context);` with the design's comment right after `this.#context = context;` and before `this.#authenticate();`
    - Change the constructor's `@param {Object} context - Lambda context object` to the text of design.md "`src/lib/tools/ClientRequest.class.js`", which says the context is passed to `DebugAndLog.addLambdaContext()`
    - Add no `require`
    - _Requirements: 5.8, 5.9, 10.21_
  - [x] 7.4 Run the ClientRequest tests (green)
    - Run file D alone, then `test/request/` as a directory. **EXPECTED OUTCOME:** every test passes, or only failures recorded in task 3.1. Run the process check
    - _Requirements: 12.16, 5.10, 9.2, 14.4, 14.6_

- [x] 8. LoggerBridge constructs the Logger with `logLevel: "DEBUG"` (waits on task 2.1)
  - _Requirements: 6.1 to 6.5, 10.20, 12.17_
  - [x] 8.1 Write file E: `test/powertools/unit/logger-bridge-log-level-unit-tests.jest.mjs`
    - Follow design.md "New test files", E. Delete `AWS_LAMBDA_LOG_LEVEL`, `POWERTOOLS_LOG_LEVEL` and `LOG_LEVEL` in `beforeEach`; restore them in `afterEach` with `jest.restoreAllMocks()`
    - `new LoggerBridge("example-service").instance.getLevelName()` is `"DEBUG"`; also with `POWERTOOLS_LOG_LEVEL=ERROR`, and with `LOG_LEVEL=WARN`
    - With `AWS_LAMBDA_LOG_LEVEL=WARN`: `"WARN"`. Do not assert on the F8 warning line (Q1 option A). If the user chose B in task 2.1, add the extra row the amended design defines
    - `LoggerBridge.mapLevel()` returns the seven values of `LEVEL_MAP` unchanged
    - _Requirements: 12.17, 6.1, 6.2, 6.3, 6.5, 12.26_
  - [x] 8.2 Run file E against the unchanged constructor (red)
    - **EXPECTED OUTCOME:** the three `"DEBUG"` cases fail; the ALC and `mapLevel()` cases pass. Record the names
    - _Requirements: 12.17_
  - [x] 8.3 Change `src/lib/utils/LoggerBridge.js`
    - Change `new Logger({ serviceName })` (`:85`) to `new Logger({ serviceName, logLevel: "DEBUG" })`, with the design's comment. Set the level only through this option
    - Add two points to the file header: Lambda context reaches the bridge through `DebugAndLog.addLambdaContext()`, which `ClientRequest` calls; the Logger is constructed with `logLevel: "DEBUG"` so that `DebugAndLog` does the level filtering
    - Do not change `LEVEL_MAP` or `mapLevel()`
    - _Requirements: 6.1, 6.3, 6.5, 10.20_
  - [x] 8.4 Run the logger tests (green) and review
    - Run file E, `test/powertools/unit/logger-bridge-tests.jest.mjs`, `test/powertools/property/log-level-filtering-property-tests.jest.mjs`, `test/powertools/property/log-level-mapping-property-tests.jest.mjs` and the two `debugandlog-bridge-sanitize` files alone. **EXPECTED OUTCOME:** every test passes
    - `git diff src/lib/tools/DebugAndLog.class.js` shows only the method of task 6.3: the level filter in `writeLog()` and `getDefaultLogLevel()` are unchanged
    - Run the process check
    - _Requirements: 6.4, 6.5, 14.4, 14.6_

- [x] 9. `MetricsHelper.flush()` publishes only stored metrics
  - _Requirements: 7.1, 7.2, 7.4, 7.5, 10.22, 12.19_
  - [x] 9.1 Update the `flush()` block of `test/powertools/unit/metrics-helper-tests.jest.mjs`
    - In "should call publishStoredMetrics()" and "should handle errors gracefully (never throws)" (`:272` and `:279`; design.md F7 cites the `expect` lines `:276` and `:289`), add `helper.instance.addMetric("CacheHit", "Count", 1)` before `flush()`. Find them by name
    - Add the four cases of design.md "New cases in `metrics-helper-tests.jest.mjs`": one stored metric calls `publishStoredMetrics()` once; an empty store does not call it; `hasStoredMetrics()` mocked to throw gives no throw, one `console.warn` containing `MetricsHelper.flush failed` and no `publishStoredMetrics()` call; `hasStoredMetrics()` mocked to `true` with `publishStoredMetrics()` mocked to throw gives no throw and one warning
    - Mock `publishStoredMetrics()` with `mockImplementation`, so nothing is written
    - _Requirements: 12.19, 7.1, 7.2, 7.4, 7.5, 12.26_
  - [x] 9.2 Run the metrics tests against the unchanged `flush()` (red)
    - **EXPECTED OUTCOME:** the empty-store case and the `hasStoredMetrics()`-throws case fail. The two updated tests and the other new cases pass. Record the names
    - _Requirements: 12.19_
  - [x] 9.3 Change `flush()` in `src/lib/utils/MetricsHelper.js`
    - Replace `flush()` (`:315`) and its JSDoc with design.md "`src/lib/utils/MetricsHelper.js`": return when there is no `Metrics` instance; inside one `try`, call `publishStoredMetrics()` only when `hasStoredMetrics()` returns `true`; keep the `[WARN] MetricsHelper.flush failed: ...` text
    - Do not change `_emit()`
    - _Requirements: 7.1, 7.2, 7.4, 7.5, 10.22_
  - [x] 9.4 Run the metrics tests (green)
    - Run `metrics-helper-tests.jest.mjs` and `test/powertools/unit/flush-metrics-tests.jest.mjs` alone, then `test/powertools/` and `test/response/` as directories. **EXPECTED OUTCOME:** every test passes, or only failures recorded in task 3.1. Run the process check
    - _Requirements: 12.19, 7.5, 14.4, 14.6_

- [x] 10. Type declarations and type tests
  - _Requirements: 4.7, 4.8, 5.12, 12.21, 14.2_
  - [x] 10.1 Add `testPowertools()` to `test/types/consumer-tools.ts`
    - Add the function of design.md "Type tests": `tools.PowertoolsInit.getState()` typed as `{ tracer: boolean; logger: boolean; metrics: boolean }`, `tools.flushMetrics()` typed as `void`, `tools.DebugAndLog.addLambdaContext()` with a fictitious context and with `null`, and `// @ts-expect-error` on `tools.PowertoolsInit.initPowertools()`. Declare it without calling it, as the other `test*` functions in that file are
    - _Requirements: 12.21, 4.7, 4.8, 5.12_
  - [x] 10.2 Add `'PowertoolsInit'` and `'flushMetrics'` to `toolsExports` in `test/types/property/type-definitions-property-tests.jest.mjs`
    - This list names exports that need a declaration; it is not an exact-list assertion (design.md "Existing tests to update")
    - _Requirements: 4.7_
  - [x] 10.3 Run the type tests against the unchanged declarations (red)
    - Run `npm run test:types` and the type-definitions property file alone. **EXPECTED OUTCOME:** `tsc` reports the three missing members; the property file fails for `PowertoolsInit` and `flushMetrics`
    - _Requirements: 12.21_
  - [x] 10.4 Add the declarations to `types/lib/tools/index.d.ts`
    - Inside `export class DebugAndLog`, after `static error(...)` (`:867`), add `static addLambdaContext(context: object | null | undefined): void;` with the design's JSDoc
    - After `export function hashThisData(...)` (`:2366`), add `export function flushMetrics(): void;` and `export declare const PowertoolsInit: Readonly<{ getState(): { tracer: boolean; logger: boolean; metrics: boolean } }>;`, each with a JSDoc block (F16)
    - Declare nothing for `initPowertools`, `TestHarness`, `getActiveTracingProvider`, `getLoggerBridge` or `getMetricsHelper`
    - _Requirements: 4.7, 4.8, 5.12_
  - [x] 10.5 Run the type tests (green)
    - Run `npm run test:types` (**EXPECTED OUTCOME:** exit code 0, and the `@ts-expect-error` line is used) and `test/types/` as a directory with the direct Jest command. Run the process check
    - _Requirements: 12.21, 14.2, 14.4, 14.6_

- [x] 11. Checkpoint: core code complete
  - _Requirements: 1.3, 9.3, 9.4, 9.5, 14.4, 14.6_
  - [x] 11.1 Run each new and changed test file of tasks 4 to 10 alone
    - Files A to E, the files of 4.1 to 4.3, 5.1, 9.1 and 10.2, each with `<unset-flags> timeout 120 node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`. **EXPECTED OUTCOME:** each passes
    - _Requirements: 14.4_
  - [x] 11.2 Review the source diff and the public surface
    - `git diff --stat -- src/ types/` shows only `src/lib/tools/PowertoolsInit.js`, `src/lib/tools/index.js`, `src/lib/tools/DebugAndLog.class.js`, `src/lib/tools/ClientRequest.class.js`, `src/lib/utils/LoggerBridge.js`, `src/lib/utils/MetricsHelper.js` and `types/lib/tools/index.d.ts`
    - `git diff -- src/lib/tools/AWS.classes.js src/lib/tools/ApiRequest.class.js src/lib/tools/Response.class.js src/lib/dao-cache.js src/lib/dao-endpoint.js src/lib/utils/TracingProvider.js src/index.js` is empty
    - The only new public members are `tools.PowertoolsInit` and `DebugAndLog.addLambdaContext()`. No export was removed or renamed, and no public signature, default or return value changed
    - If a check fails, stop and report it
    - _Requirements: 1.3, 2.7, 2.11, 9.3, 9.4, 9.5_
  - [x] 11.3 Check for stray processes
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - _Requirements: 14.6_

- [x] 12. Property tests: file F, `test/powertools/property/powertools-opt-in-property-tests.jest.mjs`
  - _Requirements: Property 1, Property 2, 12.12, 12.22 to 12.25_
  - [x] 12.1 Write the generators and the premise tests
    - Copy the generators of design.md "Generators": `unsetValue`, `falseValue` (`fc.mixedCase` over `"0"`, `"false"`, `"no"`), `truthyValue` (known spellings, or a head character outside {`0`, `f`, `F`, `n`, `N`} plus a bounded tail) and `labeledFlag`. Each is safe by construction, with no `.filter()`
    - Premise tests over 1,000 draws each: every `unsetValue` draw parses to `null`, every `falseValue` draw to `false`, every `truthyValue` draw to `true` with `parseEnvFlag()`. A second premise: `tryImport()` returns `true` for the three Powertools packages
    - Header comment: purpose, the safe-by-construction premise and a warning not to replace it with a `.filter()` on the asserted predicate
    - _Requirements: 12.23, 12.25, 12.27_
  - [x] 12.2 Write Property 1: Enablement truth table
    - `fc.property(labeledFlag, labeledFlag, fc.boolean(), ...)` with the oracle written from the labels in the test, exactly as design.md "Property 1" shows. Compare with `isCapabilityEnabled(parseEnvFlag(master.raw), parseEnvFlag(capability.raw), importable)`
    - `{ numRuns: 300 }`, no `seed` option
    - Validates Property 1, Requirement 3, criteria 1 to 3
    - _Requirements: Property 1, 3.1, 3.2, 3.3, 12.12, 12.22, 12.23, 12.24, 12.25_
  - [x] 12.3 Write Property 2: Not opted in is a no-op
    - Use the `nonTruthyFlag` and `notOptedIn` generators of design.md "Property 2", which draw only Not-opted-in assignments, plus `fc.boolean()` for `CacheData_AWSXRayOn`
    - Per run: `resetForTesting()`; set or delete the four flags and `CacheData_AWSXRayOn`; spy on `console.log`, `info`, `warn`, `error` and `debug` with empty implementations; call `initPowertools()`. Assert the all-`false` return and `getState()`, `null` from the three getters, `powertoolsState.<cap>.available` `false` for all three, and no console spy called. Restore the variables and clear the spies in a `try`/`finally`
    - `{ numRuns: 100 }`, no `seed` option. `afterEach` restores `process.env` and calls `resetForTesting()` and `jest.restoreAllMocks()`
    - Validates Property 2, Requirement 2, criteria 2 to 6, and Requirement 9, criterion 1. The `require.cache` side of 2.3 is in file G (F4)
    - _Requirements: Property 2, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 9.1, 12.12, 12.22, 12.23, 12.24, 12.25, 12.26_
  - [x] 12.4 Run file F and check it is not vacuous
    - Run file F alone. **EXPECTED OUTCOME:** every test passes in under 60 seconds
    - Non-vacuity check: temporarily change the second `if` of `isCapabilityEnabled()` so that unset flags enable again (the Baseline rule), run file F and confirm Property 1 fails; then restore the line and confirm `git diff src/lib/tools/PowertoolsInit.js` matches the state after task 4. Do the same once for the `isOptedIn()` check in `initPowertools()` and Property 2
    - Run the process check
    - _Requirements: Property 1, Property 2, 14.4, 14.6_

- [x] 13. Module-load subprocess tests: file G and its fixture
  - _Requirements: 12.7 to 12.10, 12.17, 12.18, 12.20, 7.3_
  - [x] 13.1 Write the child fixture `test/powertools/fixtures/powertools-load-child.cjs`
    - Copy the fixture of design.md "G": it records every `process.stdout.write` and `process.stderr.write` line while it loads `src/index.js` and runs one action from the fixed set `load`, `flush`, `log` and `context`, then prints one JSON document `{ result, lines }`
    - The `context` action uses the fictitious `EXAMPLE_CONTEXT` of the design. The fixture reads nothing from its arguments except the action name
    - Start the file with a comment: it is a child fixture, not a Jest test; it must not run Jest, `npm test` or any npm script. The `.cjs` extension keeps it out of `testMatch`
    - _Requirements: 12.7, 12.8, 12.27_
  - [x] 13.2 Probe the fixture by hand
    - From the repository root run `env -i PATH="$PATH" node test/powertools/fixtures/powertools-load-child.cjs load`. **EXPECTED OUTCOME:** one JSON document; `result.state` is all `false`; `result.powertoolsModulesLoaded` is `false`; `lines` holds no `[PowertoolsInit]` line
    - Run it again with `CACHE_DATA_POWERTOOLS=true` added. **EXPECTED OUTCOME:** `result.state` is all `true`; `powertoolsModulesLoaded` is `true`; `lines` holds `[PowertoolsInit] tracer=powertools-tracer logger=on metrics=on`. If not, fix the fixture before continuing
    - _Requirements: 12.9, 12.10_
  - [x] 13.3 Write `test/powertools/integration/powertools-module-load-integration-tests.jest.mjs`
    - A local runner calls `execFileSync(process.execPath, [fixturePath, action], { cwd: <repository root>, env, encoding: "utf8", timeout: 15000, stdio: ["pipe", "pipe", "pipe"] })`. No shell, no `npm`. Each `it` that spawns a child has a 30,000 ms Jest timeout
    - Build each child `env` from a copy of `process.env`: delete the four Powertools flags, `CacheData_AWSXRayOn`, `CACHE_DATA_AWS_X_RAY_ON`, `POWERTOOLS_SERVICE_NAME`, `POWERTOOLS_METRICS_NAMESPACE`, `POWERTOOLS_LOG_LEVEL`, `LOG_LEVEL`, `AWS_LAMBDA_LOG_LEVEL`, `CACHE_DATA_ENV` and `CACHE_DATA_LOG_LEVEL`, then set the case's variables. Never change the parent's `process.env`
    - Add the ten cases of the table in design.md "G": Not opted in; Master truthy; one capability (`CACHE_DATA_POWERTOOLS_LOGGER=true`); one capability with X-Ray on; Master `false` with `CACHE_DATA_POWERTOOLS_TRACER=true`; empty flush; DEV level; PROD cap; Lambda context; context not opted in. Use the assertions in that table, including the Summary line regex `^\[PowertoolsInit\] tracer=\S+ logger=(on|off) metrics=(on|off)$`, no per-capability line, and no line that parses as JSON with a `level` or `_aws` key when Not opted in
    - Before writing the "Context, not opted in" assertion, read `DebugAndLog.writeLog()` and assert the exact console line that the Baseline writes for `DebugAndLog.info("example context line")`
    - File header: purpose, why children are needed (the module-load call cannot run twice in one process, F3 and F4), setup, teardown, related tests (`backwards-compatibility-tests.jest.mjs`, file A, file B), and, per Q2, that the four Powertools flags must be unset when the suite runs
    - `afterEach` calls `jest.restoreAllMocks()`
    - _Requirements: 12.7, 12.8, 12.9, 12.10, 12.17, 12.18, 12.20, 2.1, 2.3, 2.6, 3.4, 5.2, 5.10, 6.2, 6.4, 7.3, 8.1, 8.2, 8.6, 9.1, 9.2, 9.6, 12.26, 12.27_
  - [x] 13.4 Run file G
    - Run it alone. **EXPECTED OUTCOME:** every case passes in under 120 seconds
    - Run the process check. Also check `ps aux | grep powertools-load-child | grep -v grep` shows nothing
    - _Requirements: 14.4, 14.6_

- [x] 14. Checkpoint: tests complete
  - _Requirements: 12.4, 12.5, 12.22 to 12.27, 14.1, 14.4, 14.6_
  - [x] 14.1 Run every new and changed test file alone
    - Files A to G and every existing file changed in tasks 4, 5, 9 and 10, each with the direct Jest command. **EXPECTED OUTCOME:** each passes
    - _Requirements: 14.4_
  - [x] 14.2 Run the affected directories and the full suite
    - Run `test/powertools/`, `test/request/`, `test/logging/`, `test/config/`, `test/tools/`, `test/types/` and `test/cache/time-utils/` with `timeout 300`, then `<unset-flags> timeout 900 npm test`
    - **EXPECTED OUTCOME:** exit code 0, or only failures recorded in task 3.1. `backwards-compatibility-tests.jest.mjs` and the three callers of `aws-classes-child.cjs` pass unchanged
    - If a failure is new, find the cause. If it is in a test this spec did not plan to change, stop and report it to the user
    - _Requirements: 12.4, 12.5, 14.1_
  - [x] 14.3 Check the test rules in the new and changed files
    - Search the added and changed property files for `seed`. **EXPECTED OUTCOME:** no `seed` option in any `fc.assert`
    - File F and the property generators of 4.2: no `.filter()` on `isCapabilityEnabled()`, `isOptedIn()` or the asserted result. Every in-process `fc.assert` has `numRuns` of at least 100
    - File G: every `execFileSync` call passes `timeout`; no `npm`, `npx` or `jest` string in a command
    - Every new file restores `process.env`, the PowertoolsInit state and spies in `afterEach`; context objects are fictitious; file names follow AGENTS.md 5.3
    - _Requirements: 12.22, 12.23, 12.24, 12.25, 12.26, 12.27_
  - [x] 14.4 Check for stray processes
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - _Requirements: 14.6_

- [x] 15. Documentation and JSDoc
  - _Requirements: 10.1 to 10.15, 10.17 to 10.23, 5.11_
  - [x] 15.1 Draft the rewrite of `docs/features/tools/powertools-integration.md`
    - Follow the 16-item outline of design.md "Documentation plan". Remove the note at the top of the page
    - No section or example says or implies that installing the packages or adding the layer starts the integration: Overview, "What you get", Quick start and the CloudFormation example all show the opt-in variable
    - Configuration table: the Enablement rule, unset means off, `false` disables, master `false` disables everything, values are compared without trimming (F18), and the flags are read once when the package loads (F3)
    - Log level: the mapping table with the `LOG` row; `DebugAndLog`'s level is the only filter; ALC still applies; `POWERTOOLS_LOG_LEVEL` and `LOG_LEVEL` do not filter the package's Logger. Under Q1 option A, add the one warning line per cold start when ALC is less verbose than DEBUG
    - Enhanced tracing: the three subsegments; the tracer-precedence table for opted-in functions, including the case with no Powertools Tracer and X-Ray env on, where `RawXRayProvider` adds `cache-read`, `cache-write` and `endpoint-request`; the not-opted-in case; the trace-data note on host, path and stripped query string. Explain that `getState().tracer` reports the Powertools Tracer capability while `tracer=` in the Summary line is the provider name (F13)
    - **Waits on task 16:** the R1 result (Requirement 10.6), any "No double-instrumentation occurs" claim (10.7, left out of the draft), the R2 limitation note and the R3 observations (10.16). Commit no placeholder text for them
    - Lambda context, metrics cost (7 metric names, `service` and `operation` dimensions, one EMF line per cache read, cache write and endpoint call, `CACHE_DATA_POWERTOOLS_METRICS=false`), functions that already use Powertools, stages and rollback, programmatic access and troubleshooting with `tools.PowertoolsInit.getState()`, and backwards compatibility without "behaves identically to v1.3.14"
    - Do not mention `TestHarness` or `initPowertools()`. JSON samples go in ` ```json ` fences (F17). Every ` ```javascript ` block parses and uses only v1.4.2 APIs
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11, 10.12, 10.13, 10.14, 10.15, 10.23, 9.6_
  - [x] 15.2 Update `docs/features/tools/README.md`
    - In "DebugAndLog Class" (`:520`), change the sentence "When the Powertools Logger integration is active, ..." (`:524`) to say the integration is active only when the function opts in, with a link to `./powertools-integration.md`
    - Add a short `DebugAndLog.addLambdaContext(context)` subsection at the end of that section, before "Timer Class" (`:605`), with one `javascript` example, as design.md "`docs/features/tools/README.md`" describes
    - _Requirements: 10.17, 10.23_
  - [x] 15.3 Check the JSDoc items against the design
    - Compare each row of design.md "JSDoc (Requirements 10.18 to 10.22, 5.11)" with the code: the PowertoolsInit module header and `initPowertools()` (task 4.11), `isCapabilityEnabled()` (4.6), `isOptedIn()`, `writeSummaryLine()`, `initTracer()` and `TestHarness.getInternals()` (4.6 to 4.10), the `LoggerBridge.js` header (8.3, per the Q1 answer), the `ClientRequest` constructor `@param context` (7.3), `MetricsHelper.flush()` (9.3) and `DebugAndLog.addLambdaContext()` (6.3)
    - Fix any gap. Run `node scripts/audit-documentation.mjs` and confirm no new finding for the changed files
    - _Requirements: 10.18, 10.19, 10.20, 10.21, 10.22, 5.11_
  - [x] 15.4 Run the documentation tests
    - Run `<unset-flags> timeout 300 node --experimental-vm-modules ./node_modules/jest/bin/jest.js test/documentation/`. **EXPECTED OUTCOME:** every test passes, or only failures recorded in task 3.1. Run the process check
    - _Requirements: 10.23, 14.3, 14.6_

- [ ] 16. Test-stage verification checklist (USER runs this; the agent must not mark it complete)
  - **The agent must not mark task 16 or any of its items complete, and must not fill in results (Requirement 13.9).** The user runs every item in a test-stage Lambda before v1.4.2 is released and records the results below. Tasks 17 to 19 wait on it
  - Preconditions: tasks 1 to 15 are complete and task 14.2 passed. The user deploys the working tree to a test-stage function, not production
  - _Requirements: 13.1 to 13.9_
  - [x] 16.1 Set up the test-stage function
    - Active tracing on; the Powertools layer or the three packages installed; `CacheData_AWSXRayOn=true` and `CACHE_DATA_POWERTOOLS=true`, so both X-Ray settings are on and the Powertools Tracer is selected
    - One invocation runs two parallel `CacheableDataAccess.getData()` calls (for example with `Promise.all`) and one endpoint call
    - _Requirements: 13.1, 13.2_
  - [x] 16.2 Record R1: subsegments per outbound HTTPS call with both X-Ray settings on
    - Result: _(user records the count per call and a trace ID)_
    - _Requirements: 13.3_
  - [x] 16.3 Record R2: the trace tree for the two parallel `CacheableDataAccess.getData()` calls
    - Result: _(user records whether each `cache-read` subsegment is parented to the handler segment or to the other subsegment)_
    - _Requirements: 13.4_
  - [x] 16.4 Record R3: init output and metrics
    - Result: _(user records the lines written at init, including the Summary line and any Powertools warning; the EMF documents per invocation; the custom metrics that appear in CloudWatch)_
    - _Requirements: 13.5_
  - [x] 16.5 Check a function that is Not opted in
    - Remove the four Powertools flags from the same function and invoke it. Result: _(user records whether any `[PowertoolsInit]` line or Powertools JSON line appears, and whether the trace matches a deployment of the Baseline, for example v1.4.1)_
    - If any finding affects a function that is Not opted in, the v1.4.2 release is blocked and PLAN.md is reopened (Requirement 13.8)
    - _Requirements: 13.8, 9.1_
  - [x] 16.6 Decide what the results mean for the docs
    - If R1 shows duplicate HTTP subsegments, the docs advise one setting or the other, and a code fix goes to a new spin-off issue, not this spec (13.6)
    - If R2 shows mis-nested subsegments, the docs state it as a known limitation that links [#281](https://github.com/63Klabs/cache-data/issues/281) (13.7)
    - _Requirements: 13.6, 13.7, 13.9_

- [x] 17. Finalize the Powertools docs page from the recorded results
  - _Requirements: 10.6, 10.7, 10.16, 13.6, 13.7, 13.8_
  - **Deviation (user-directed):** The user ran the test-stage function and reported that "everything works as expected". The user did not record R1, R2, R3 or 16.5 results and will not re-run the test. The user directed that the docs only need to list how to enable and disable the integration and where to find the Powertools metrics and logs. So Requirement 10.6 (state the R1 result) and 10.16 (finalize with the Test-stage results) are met only to that extent. No measured count or observation was written to the page. Requirement 10.7 still holds: the page does not claim "No double-instrumentation occurs". The agent did not mark task 16 complete and did not fill in its results (Requirement 13.9)
  - [x] 17.1 Check the results are recorded
    - Results are not recorded in task 16. The user reported that everything works as expected, including no reported effect on a function that is Not opted in, so Requirement 13.8 does not block the release. See the deviation note above
    - Read task 16. If R1, R2, R3 or 16.5 has no user-recorded result, stop and ask the user. Do not guess a result
    - If 16.5 found an effect on a function that is Not opted in, stop. Tell the user the release is blocked and PLAN.md must be reopened (Requirement 13.8). Do not continue to task 18
    - _Requirements: 10.16, 13.8, 13.9_
  - [x] 17.2 Add the R1 result to the tracer-precedence section
    - The R1 placeholder was removed. No subsegment count is stated, because none was recorded. No "No double-instrumentation occurs" claim was added. No duplicates were reported, so no spin-off issue is needed
    - State the measured subsegment count. Add "No double-instrumentation occurs" only if R1 confirms it
    - If R1 shows duplicates, advise using `CacheData_AWSXRayOn` or the Powertools Tracer, not both, and tell the user a spin-off issue is needed. Do not open it
    - _Requirements: 10.6, 10.7, 13.6_
  - [x] 17.3 Add the R2 note
    - No mis-nesting was reported. The R2 placeholder was removed and nothing was added
    - If R2 shows mis-nesting, add a known-limitation note that links [#281](https://github.com/63Klabs/cache-data/issues/281). If not, add nothing about it
    - _Requirements: 13.7_
  - [x] 17.4 Add the R3 observations
    - Both R3 placeholders were removed. Per the user, the page now has a "Where to find logs, metrics, and traces" section (log group, EMF lines, metrics namespace and dimensions, X-Ray traces, two Logs Insights queries) and an on/off summary in the Overview. No prices
    - Update the start-up output and metrics cost sections with the observed init lines, EMF documents per invocation and custom metrics. Give no prices
    - _Requirements: 10.10, 10.16_
  - [x] 17.5 Run the documentation tests again
    - `test/documentation/`: 16 suites, 96 tests passed. No Jest process before or after
    - Run `test/documentation/` with the direct Jest command. **EXPECTED OUTCOME:** every test passes. Run the process check
    - _Requirements: 10.23, 14.3, 14.6_

- [x] 18. Validation
  - _Requirements: 14.1 to 14.7_
  - [x] 18.1 Check for stray processes before the runs
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - _Requirements: 14.6_
  - [x] 18.2 Run each new and changed test file alone
    - All 21 files of task 14.1 passed alone (files A to G and the changed existing files)
    - The list of task 14.1, with the direct Jest command. **EXPECTED OUTCOME:** each passes
    - _Requirements: 14.4_
  - [x] 18.3 Run the property tests under three seeds
    - Seeds recorded: `FC_SEED=101`, `FC_SEED=202`, `FC_SEED=303`. Each run: 6 suites, 61 tests passed
    - Run `test/powertools/property/powertools-opt-in-property-tests.jest.mjs`, `capability-enablement-property-tests.jest.mjs`, `detection-independence-property-tests.jest.mjs`, `tracer-provider-selection-property-tests.jest.mjs`, `initialization-idempotence-property-tests.jest.mjs` and `debugandlog-bridge-sanitize-property-tests.jest.mjs` on the Jest binary directly, three times, with `FC_SEED=101`, `FC_SEED=202` and `FC_SEED=303`
    - **EXPECTED OUTCOME:** all three runs pass. Record the seeds in the completion notes
    - _Requirements: 14.5_
  - [x] 18.4 Run the type tests
    - `npm run test:types`: exit 0
    - Run `npm run test:types`. **EXPECTED OUTCOME:** exit code 0
    - _Requirements: 14.2_
  - [x] 18.5 Run the documentation tests
    - 16 suites, 96 tests passed
    - Run `<unset-flags> timeout 300 npm test -- test/documentation/`. **EXPECTED OUTCOME:** every test passes
    - _Requirements: 14.3_
  - [x] 18.6 Run the full suite
    - Exit 0. Test Suites: 308 passed, 1 skipped, 309 total. Tests: 6208 passed, 4 skipped, 6212 total. Snapshots: 1 passed. No failure; task 3.1 recorded none
    - Run `<unset-flags> timeout 900 npm test`. **EXPECTED OUTCOME:** exit code 0. A failure recorded in task 3.1 that still fails must be reported to the user; it does not count as passing
    - _Requirements: 14.1_
  - [x] 18.7 Check for stray processes after the runs
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - _Requirements: 14.6_
  - [x] 18.8 Check the changed paths
    - Changes only in this spec's `tasks.md` and `docs/features/tools/powertools-integration.md`; the code of tasks 4 to 15 was already committed. `CHANGELOG.md`, `.kiro/specs/1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray/tasks.md` and its `tasks.meta.json` were already modified by the #289 spec before this task, not by this spec. None of the files of Requirement 9.5 appears
    - Run `git status --short`. **EXPECTED OUTCOME:** changes only under `src/lib/tools/`, `src/lib/utils/`, `types/`, `docs/features/tools/`, `test/` and this spec directory. `CHANGELOG.md` is not yet changed. None of the files of Requirement 9.5 appears
    - If a check fails, stop and report it; do not start task 19
    - _Requirements: 14.7, 9.5_

- [x] 19. Update CHANGELOG.md (final task)
  - _Requirements: 1.4, 11.1 to 11.13_
  - [x] 19.1 Repeat the version lookup
    - `package.json` is `1.4.2`. `## v1.4.2 (unreleased)` is the only `(unreleased)` heading
    - Read `version` from `package.json` and find the heading that starts with `## v<version> ` in `CHANGELOG.md`, following `.kiro/steering/changelog-convention-package.md`. Do not reuse the result of task 1.2
    - Stop and ask the user if `package.json` is not `1.4.2`, or if `## v1.4.2` has a date
    - Stop and ask the user if there is more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`
    - _Requirements: 11.1, 11.2_
  - [x] 19.2 Confirm the spec link target and the issue URL
    - The spec directory exists. `bugs.url` is `https://github.com/63klabs/cache-data/issues`
    - `ls .kiro/specs/1-4-2-powertools-integration-never-starts-the-package/` succeeds
    - `bugs.url` in `package.json` is `https://github.com/63klabs/cache-data/issues`
    - _Requirements: 11.9, 11.10_
  - [x] 19.3 Add the entries under `## v1.4.2 (unreleased)`
    - Added two Fixed entries, three Added entries and one Changed entry, each with the spec link, the #278 reference and the PATCH sub-bullet. No heading or intro text written
    - The heading exists. Add the entries to its existing **Fixed**, **Added** and **Changed** lists. Do not create a heading, and write no intro text
    - **Fixed:** a correction of the released v1.3.15 entry, stated as a correction: the integration did not start on its own and `tools.PowertoolsInit.getState()` did not exist in v1.3.15 through v1.4.1; name the rewritten `docs/features/tools/powertools-integration.md`. Then the dropped DEBUG and DIAG lines, the empty-flush warning and the missing `flushMetrics` type declaration, as three entries or one merged entry. Say who was affected: the first two only applications that started the integration themselves in v1.3.15 through v1.4.1; the third every TypeScript user of those versions
    - **Added:** the opt-in start-up with `CACHE_DATA_POWERTOOLS` or a capability flag, the Summary line, and that nothing changes without a flag; `tools.PowertoolsInit.getState()`; `DebugAndLog.addLambdaContext()` with Lambda context from `ClientRequest`
    - **Changed:** an unset `CACHE_DATA_POWERTOOLS*` variable now means off, where the docs described auto-detect. Applications that deep-required `PowertoolsInit` and called `initPowertools()` must now set a flag
    - Categories in convention order (Fixed, Added, Changed here), none empty. Separator ` - ` after each bold title
    - End every entry with exactly `[Spec: 1-4-2-powertools-integration-never-starts-the-package](.kiro/specs/1-4-2-powertools-integration-never-starts-the-package/) addresses [#278](https://github.com/63klabs/cache-data/issues/278)`
    - Under every entry, add the sub-bullet `  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.`, copied from an existing v1.4.2 entry so the wording is exact
    - _Requirements: 1.4, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9, 11.12_
  - [x] 19.4 Edit the last sentence of the #275 entry
    - Replaced the sentence with "From this release, the integration starts only when the function opts in. See `docs/features/tools/powertools-integration.md`." The rest of the entry is unchanged
    - Find the v1.4.2 Security entry "**`DebugAndLog` sanitizes objects sent to the Powertools Logger**". Its last sentence before the links says `docs/features/tools/powertools-integration.md` now has a note. Task 15.1 removed that note
    - Replace that sentence with one that does not say the page has a note (design.md "CHANGELOG plan" gives an example). Keep "Affects v1.3.15 through v1.4.1, only for applications that start the Powertools integration themselves, because the package does not start it on its own", the spec link, the issue reference and the PATCH sub-bullet
    - Change nothing else in any other v1.4.2 entry
    - _Requirements: 11.11, 11.13_
  - [x] 19.5 Review the CHANGELOG diff
    - The diff of this task adds lines only under `## v1.4.2 (unreleased)` and changes only the #275 sentence. `test/config/node-support-changelog-structure-tests.jest.mjs` and `test/documentation/` pass (17 suites, 108 tests)
    - `git diff CHANGELOG.md` shows additions only under `## v1.4.2 (unreleased)`, plus the edited #275 sentence. No dated section changed, including v1.3.15 and v1.4.1, no other v1.4.2 entry changed, and no intro text under any heading changed
    - Run the "Before finishing" checklist of `changelog-convention-package.md`
    - _Requirements: 11.8, 11.10, 11.11, 11.12, 11.13_
  - [x] 19.6 Final check
    - No Jest process. Not committed
    - Run `git status --short`. **EXPECTED OUTCOME:** changes only under the paths of Requirement 14.7, now including `CHANGELOG.md`
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - Report the results to the user, including the Q1 and Q2 answers and any pre-existing failure. Do not commit
    - _Requirements: 14.6, 14.7_

## Notes for the implementer

These are gaps and conflicts found between design.md and requirements.md, or between them and the repository. Neither file was changed. Raise each one with the user if it affects your task.

- **Q1 option B conflicts with Requirement 6.1.** The design recommends B, but Requirement 6.1 says the Logger is always constructed with `logLevel: "DEBUG"`. B needs Requirement 6.1 and design.md file E amended first (task 2.1).
- **Q2 option B conflicts with Requirement 14.7.** A second Jest setup file needs a change to `jest.config.mjs`, which is outside the allowed paths (task 2.2).
- **Requirement 3.7 has no test in the design.** No existing test makes `PowertoolsTracerProvider` construction fail, and design.md adds none. The tasks keep the fallback code unchanged (task 4.8) and check it by diff review (task 11.2). Ask the user whether a test is wanted.
- **Requirement 8.7 and 9.5 have no dedicated test.** They are checked by grep and diff review (tasks 4.12 and 11.2).
- **Line numbers in design.md F7.** `:276` and `:289` in `metrics-helper-tests.jest.mjs` are `expect` lines. The tests start at `:272` and `:279`. Task 9.1 finds them by name.
- **Release timing.** This spec ships in v1.4.2 (PLAN.md D2), so v1.4.2's security fixes wait for it, including the user's task 16. If `## v1.4.2` is dated by the time task 19 runs, task 19.1 stops and asks the user.
- **Task order and the user checklist.** Requirement 10.16 needs the user's test-stage results before the docs are final, and the CHANGELOG task must be last. Tasks 17 to 19 therefore wait on the user's task 16.

## Coverage

| Requirement | Tasks |
|---|---|
| 1. Version check (1.1 to 1.4) | 1.1, 1.2, 1.3, 11.2, 19.3 |
| 2. Opt-in start-up at module load (2.1 to 2.12) | 4.4, 4.7, 4.12, 5.2, 5.4, 5.5, 11.2, 12.3, 13.3 |
| 3. Enablement rule and tracer selection (3.1 to 3.8) | 4.1, 4.2, 4.3, 4.4, 4.6, 4.7, 4.8, 4.10, 12.2, 13.3 |
| 4. State API (4.1 to 4.8) | 5.2, 5.4, 10.1, 10.2, 10.4 |
| 5. Lambda context (5.1 to 5.12) | 6.1, 6.3, 7.1, 7.3, 7.4, 10.1, 10.4, 13.3, 15.3 |
| 6. Logger level (6.1 to 6.5) | 2.1, 8.1, 8.3, 8.4, 13.3 |
| 7. Empty metrics flush (7.1 to 7.5) | 9.1, 9.3, 9.4, 13.3 |
| 8. Start-up output (8.1 to 8.7) | 4.4, 4.8, 4.9, 4.12, 13.3 |
| 9. Backwards compatibility (9.1 to 9.6) | 4.4, 5.4, 5.5, 6.4, 7.4, 11.2, 12.3, 13.3, 15.1, 16.5, 18.8 |
| 10. Documentation and JSDoc (10.1 to 10.23) | 4.6, 4.11, 7.3, 8.3, 9.3, 15.1, 15.2, 15.3, 15.4, 17.2, 17.3, 17.4, 17.5 |
| 11. CHANGELOG (11.1 to 11.13) | 19.1, 19.2, 19.3, 19.4, 19.5 |
| 12. Tests (12.1 to 12.27) | 4.1 to 4.5, 5.1 to 5.3, 5.5, 6.1, 7.1, 8.1, 9.1, 10.1, 12.1 to 12.3, 13.1 to 13.3, 14.2, 14.3 |
| 13. Test-stage verification (13.1 to 13.9) | 16, 17.1, 17.2, 17.3 |
| 14. Validation (14.1 to 14.7) | 3.1, 11.1, 11.3, 14.1, 14.2, 14.4, 18.1 to 18.8, 19.6 |
| Property 1: Enablement truth table | 12.2, 12.4 |
| Property 2: Not opted in is a no-op | 12.3, 12.4 |

## Related documentation

- [requirements.md](requirements.md) - the 14 requirements and the two correctness properties
- [design.md](design.md) - code sketches, findings F1 to F20, test files A to G, the fixture, the documentation and CHANGELOG plans and open questions Q1 and Q2
- [PLAN.md](PLAN.md) - the locked plan, decisions D1 to D9 and checks R1 to R3
- [ISSUE.md](ISSUE.md) - the original report, [#278](https://github.com/63klabs/cache-data/issues/278)
