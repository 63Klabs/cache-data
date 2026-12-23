# Implementation Plan

## Overview

Ordering follows [design.md](design.md). Requirements are in [requirements.md](requirements.md), decisions D1 to D10 in [PLAN.md](PLAN.md), and the issue is [#289](https://github.com/63klabs/cache-data/issues/289).

- **Task 1 is a gate.** It runs the version check and records baselines. No later task starts until every sub-task of task 1 passes.
- **Task 2 extends the test support** (runner C and fixture B) and shows that the existing child tests still pass.
- **Task 3 writes the child tests A and D first** and runs them red against the Current implementation. That run is the evidence for Requirement 11.15.
- **Tasks 4 to 8 change the source** one module at a time, each with its own tests. Where a test can run before its source change, it runs red first.
- **Task 9 adds the optional peer.** Task 10 changes the type comments.
- **Task 11 is a checkpoint:** code and tests complete, full suite green.
- **Task 12 writes the documentation and JSDoc checks.**
- **Task 13 is the test-stage checklist. The user runs it.** The agent never marks it complete.
- **Task 14 is the CHANGELOG and the final task** (AGENTS.md 7.2). It also holds the final validation, the spin-off drafts and the closing of #289.

**Test commands.** Run Jest with the four Powertools flags unset. `<unset-flags>` below stands for `env -u CACHE_DATA_POWERTOOLS -u CACHE_DATA_POWERTOOLS_TRACER -u CACHE_DATA_POWERTOOLS_LOGGER -u CACHE_DATA_POWERTOOLS_METRICS`.

- One file or a few files: `<unset-flags> timeout 300 node --experimental-vm-modules ./node_modules/jest/bin/jest.js <files>`
- Full suite: `<unset-flags> timeout 1500 npm test`
- Before and after every suite run: `ps aux | grep -E "jest" | grep -v grep` shows nothing (`test-execution-monitoring.md`)

**Probes.** Run a throwaway probe as one plain `node -e '<script>'` command. Write no probe file into the working tree. Scratch projects go under `/tmp` and are removed afterwards.

**Linting.** ESLint reports 19 errors in the four source files at baseline (F13), so lint is not a gate. Lint only the files this spec touches with `npx eslint <files>`, and compare against the baseline from task 1.4.

**Constraints from the design and the standards:**

- Never write a test that runs `npm test` or Jest in a child. Children are started with `execFileSync(process.execPath, [...])`, a 20-second child timeout and a 60-second test timeout (Requirement 11.12).
- Do not pass a `seed` option to `fc.assert`. Do not filter a generator by the predicate the property asserts (Requirement 11.9, 11.11).
- Restore `process.env`, mocks, `jest.doMock()` stubs and the helper state in `afterEach` (Requirement 11.14). No real AWS call and no network.
- Change no source file outside the five of Requirement 9.6. Do not touch `captureHttp()` or `#XRayOn` (S1, Requirement 14.6). Do not edit the `TASK-17-PLACEHOLDER` notes or non-X-Ray sentences of `powertools-integration.md` (D7).
- Do not mention `AWS_XRAY_CONTEXT_MISSING` anywhere (Requirement 10.10).
- Do not commit, tag, publish or push without explicit instruction. Do not open, comment on or close any GitHub issue except as task 14 describes, and only after the user confirms.
- Leave the pre-existing uncommitted change to `.kiro/specs/1-4-2-powertools-integration-never-starts-the-package/tasks.md` alone.

## Tasks

- [x] 1. Version check and baselines (gate, BEFORE any change)
  - **No later task may start before every sub-task of task 1 passes.** If a sub-task stops, report to the user and do nothing else
  - [x] 1.1 Run the version check
    - Read `version` from `package.json`. Continue only if it is `1.4.2`. Otherwise stop and ask the user
    - Run the lookup of `.kiro/steering/changelog-convention-package.md` on `CHANGELOG.md`, read-only. Stop and ask the user if `## v1.4.2` has a date, if there is more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`
    - Confirm the spec directory is `1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray`. Do not rename or move it
    - _Requirements: 1.1, 1.2, 1.3_
  - [x] 1.2 Record the targeted test baseline
    - Run these files together with the one-file command: `test/powertools/property/tracer-provider-selection-property-tests.jest.mjs`, `test/powertools/unit/powertools-init-tests.jest.mjs`, `test/powertools/unit/powertools-opt-in-unit-tests.jest.mjs`, `test/powertools/integration/powertools-module-load-integration-tests.jest.mjs`, `test/tools/aws-xray-load-tests.jest.mjs`, `test/powertools/unit/tracing-provider-tests.jest.mjs`, `test/tools/aws-classes-tests.jest.mjs`, `test/request/api-request-xray-tests.jest.mjs`, `test/request/property/api-request-xray-property-tests.jest.mjs`, `test/request/api-request-xray-trace-tests.jest.mjs`
    - **EXPECTED OUTCOME:** 9 or 10 suites pass, about 250 tests (F10). Record the counts in the completion notes
    - Also run the other consumers of the child runner: `test/tools/aws-lazy-loading-tests.jest.mjs` and `test/tools/property/aws-lazy-accessor-property-tests.jest.mjs`. Record the counts. Task 2.3 compares against them
    - _Requirements: 11.16_
  - [x] 1.3 Record the full suite, documentation and types baselines
    - Run the full suite. Record the pass and fail counts and every failing test. A failure here is pre-existing; leave it for task 11
    - Run `<unset-flags> timeout 600 npm test -- test/documentation/` (expect 16 suites, 96 tests pass) and `npm run test:types` (expect exit 0)
    - Run `node scripts/audit-documentation.mjs`. **EXPECTED OUTCOME:** exit 1 with 23 critical errors (F15, Q1). Record the count and the list of files and lines it reports
    - _Requirements: 10.11, 16.1, 16.2, 16.3_
  - [x] 1.4 Record the lint baseline
    - Run `npx eslint src/lib/tools/AWS.classes.js src/lib/tools/PowertoolsInit.js src/lib/tools/ApiRequest.class.js src/lib/utils/TracingProvider.js`
    - Record the error and warning counts per file (19 errors in total expected, F13)
    - `git status` shows only this spec directory and the pre-existing `1-4-2-powertools-integration-never-starts-the-package/tasks.md` change
    - _Requirements: 16.7_

- [x] 2. Test support: child runner and fixture
  - **Do not edit any source file in this task**
  - [x] 2.1 Extend `test/helpers/aws-classes-child-runner.mjs` (design.md "C")
    - `buildChildEnv()` also deletes, before overrides are applied: the four `CACHE_DATA_POWERTOOLS*` flags; every key starting with `POWERTOOLS_`, `AWS_XRAY_` or `AWS_LAMBDA_`; `LAMBDA_TASK_ROOT`, `_X_AMZN_TRACE_ID` and `AWS_EXECUTION_ENV`. `AWS_REGION` stays as it is set today
    - New exports: `X_RAY_WARNING_PREFIX` (`"[WARN] X-Ray tracing is off."`) and `xrayWarningLines(lines)`, which returns the lines that contain the prefix
    - Update the JSDoc of the module and of `buildChildEnv()`
    - _Requirements: 11.12_
  - [x] 2.2 Extend `test/tools/fixtures/aws-classes-child.cjs` (design.md "B")
    - Add `recordOutput()`: replaces `process.stdout.write` and `process.stderr.write` with a recorder that keeps one entry per non-empty line, and returns `{ lines, stop() }`. `stop()` restores both functions and runs before `report()` prints `RESULT:` (F3, F4)
    - `xrayExports` records output around `loadEntry()` and adds `lines` to its result. No existing field changes
    - Add the `xray-output` scenario with args `{ blockXray?: boolean, read?: string }`, `read` checked against `ACCESSORS`, following the five steps in design.md. Read `tools.AWS.INFO` before computing `xraySdkLoaded`. Return `{ xrayEnv, entryLoaded, lines, info: { AWSXRayOn, AWSXRayLoaded }, provider, xraySdkLoaded, read }`, with `provider` from `getActiveTracingProvider()?.name ?? null`
    - Register it in `SCENARIOS` and list it in the file header. The fixture stays `.cjs` and outside `testMatch`
    - _Requirements: 11.12, 11.13_
  - [x] 2.3 Show that the existing child tests are unchanged
    - Run `test/tools/aws-xray-load-tests.jest.mjs`, `test/tools/aws-lazy-loading-tests.jest.mjs` and `test/tools/property/aws-lazy-accessor-property-tests.jest.mjs`
    - **EXPECTED OUTCOME:** the same counts as task 1.2, all passing. A new failure is a bug in 2.1 or 2.2: fix the support code, not the tests
    - Lint the two support files: 0 new errors
    - _Requirements: 11.12, 11.16_

- [x] 3. Child tests A and D (red)
  - **Do not edit any source file in this task**
  - [x] 3.1 Extend file A, `test/tools/aws-xray-load-tests.jest.mjs`
    - Req 5.5 case: `xrayWarningLines(result.lines)` has length 1; the line contains `aws-xray-sdk-core` and `CACHE_DATA_AWS_X_RAY_ON` and not `CacheData_AWSXRayOn`; no recorded line contains `Require stack`
    - Both preservation cases with a variable set and the SDK loading, and the X-Ray-off case: `xrayWarningLines(result.lines)` is empty
    - Header comment adds this spec and the requirements it validates
    - _Requirements: 11.1, 11.2_
  - [x] 3.2 Add file D, `test/tools/aws-xray-diagnostics-tests.jest.mjs`
    - The six cases of design.md "D" through the `xray-output` scenario, with the exact env, args and assertions of the table. The Powertools case asserts the line `[PowertoolsInit] tracer=none logger=on metrics=off` exactly
    - Header documents purpose, setup, teardown and related tests, in the format of the existing child-test headers
    - _Requirements: 11.3, 11.4, 11.5, 3.6, 4.6, 5.5, 5.6, 6.4, 6.5, 6.6, 7.5_
  - [x] 3.3 Run A and D against the Current implementation
    - Run both files with the one-file command
    - **EXPECTED OUTCOME:** in A, the Req 5.5 case fails (no warning is written) and the other cases pass. In D, the Powertools-path case (`tracer=raw-xray`, no warning, `instrumentClient failed` line), the cold-start case (`Missing AWS Lambda trace data`) and the outside-Lambda case (`Failed to get the current sub/segment`) fail. The three `INFO` cases also fail, because `AWSXRayLoaded` does not exist yet
    - A failure for any other reason (fixture error, timeout, a `RESULT:` parse error) is a test bug: fix the test or the support code, not the source
    - Record the failing case names and their messages in the completion notes. This is the evidence for Requirement 11.15
    - _Requirements: 11.15_

- [x] 4. Warning helper `src/lib/utils/XRayUnavailableWarning.js`
  - [x] 4.1 Create the module
    - Follow design.md "New module" and "Warning text" exactly: the constants, `hasWarned`, `isErrorLike()` (also accepts the `[object Error]` tag, F18), `firstLine()`, `isSdkMissing()` (first line only, F6), `requestingVariables()` (`"true"` in any case or `"1"`; joined by ` and `, or both names joined by ` or ` when none is truthy, F17), `buildWarning()`, `warnXRayUnavailable()` and `TestHarness`
    - `hasWarned` is set before the warning is built. Building and writing run inside the `try`, so a throwing getter or `console.warn` returns `false` without writing
    - The module requires no other module, uses `console.warn`, and does not import `DebugAndLog`
    - JSDoc: module header with `@private`; `warnXRayUnavailable()` with description, `@param`, `@returns`, `@example` and `@private`; `TestHarness` and `getInternals()` with `@example`, following `.kiro/steering/test-harness-for-private-classes-and-methods.md`. `getInternals()` returns `{ buildWarning, isSdkMissing, resetForTesting }`
    - Do not export it from `src/index.js` or `src/lib/tools/index.js`, and do not declare it in `types/`
    - _Requirements: 2.1 to 2.13_
  - [x] 4.2 Add file E, `test/tools/xray-unavailable-warning-unit-tests.jest.mjs`
    - Every case of design.md "E" except "Docs match", which task 12.5 adds after the docs exist
    - The Missing-SDK case checks the exact line for `CACHE_DATA_AWS_X_RAY_ON=true`, the line for `CacheData_AWSXRayOn=1`, and the line with both set
    - Save and restore both X-Ray variables, spy on `console.warn`, and call `resetForTesting()` in `afterEach`
    - _Requirements: 11.7, 2.2 to 2.10_
  - [x] 4.3 Add file F, `test/tools/property/xray-unavailable-warning-property-tests.jest.mjs`
    - Property 2 and Property 3, with the generators of design.md built by construction, `numRuns: 100`, no `seed`, no `.filter()`
    - Property 3 uses the `§REST§` sentinel in every generated rest, so a leak after the line break is reachable and fails
    - _Requirements: 11.10, 11.11, 2.3, 2.5 to 2.9_
  - [x] 4.4 Run E and F
    - Run both files. **EXPECTED OUTCOME:** pass
    - Run F three more times with `FC_SEED=<n>` for three different integers. Record the seeds. All pass
    - Lint the module and both files: 0 errors
    - _Requirements: 16.4, 16.5_

- [x] 5. `RawXRayProvider.isAvailable` in `src/lib/utils/TracingProvider.js`
  - [x] 5.1 Add the `isAvailable` tests (red)
    - In `test/powertools/unit/tracing-provider-tests.jest.mjs`, add `describe("RawXRayProvider.isAvailable")` with the four cases of design.md: `true` with the SDK loadable; `false` with `jest.doMock("aws-xray-sdk-core", throwing)`, no throw, exactly one Missing-SDK warning, and no second warning from a second blocked construction; a getter with no setter on `RawXRayProvider.prototype`; a provider built with the SDK keeps `true` after the SDK is stubbed as missing
    - `afterEach`: the helper's `resetForTesting()`, `jest.dontMock("aws-xray-sdk-core")`, `jest.restoreAllMocks()`
    - Run the file. **EXPECTED OUTCOME:** the new cases fail (no `isAvailable`, no warning); existing cases pass. Record the result
    - _Requirements: 11.6, 4.1 to 4.3_
  - [x] 5.2 Change `RawXRayProvider`
    - Require `warnXRayUnavailable` from `./XRayUnavailableWarning.js`. In the constructor's `catch`, keep `#xray = null` and call the helper with the error
    - Add the read-only getter `isAvailable` (`this.#xray !== null`) with the JSDoc of design.md, including `@example`
    - Replace "the provider will simply have a null internal reference" in the class JSDoc as design.md describes. Leave `name`, `instrumentClient()`, `captureHttp()`, `openSubsegment()`, `closeSubsegment()` and `addError()` unchanged. Do not add the getter to the other providers
    - Do not touch the existing `TestHarness` block of this file (Q1)
    - _Requirements: 4.1 to 4.5_
  - [x] 5.3 Run the provider tests green
    - Run `test/powertools/unit/tracing-provider-tests.jest.mjs`. **EXPECTED OUTCOME:** all pass
    - Lint `TracingProvider.js`: no more errors than its baseline
    - _Requirements: 4.4, 11.6_

- [x] 6. Tracer selection in `src/lib/tools/PowertoolsInit.js`
  - [x] 6.1 Add file G, `test/powertools/property/tracer-selection-xray-sdk-property-tests.jest.mjs` (red)
    - Property 1 and the exhaustive `it.each` over all 16 combinations, simulated as design.md "Property 1" describes: env flags for capability and X-Ray; `jest.doMock("@aws-lambda-powertools/tracer", ...)` with a throwing `Tracer` constructor for "instance `null`" (F9); `jest.doMock("aws-xray-sdk-core", ...)` throwing `MODULE_NOT_FOUND` for "not loadable" (F7)
    - The oracle is written in the test, independent of `initTracer()`: provider, `getState().tracer`, `tracer=<provider>` in the start-up line, and the X-Ray warning count
    - `beforeAll` runs one opted-in `initPowertools()` with nothing stubbed, asserts `powertools-tracer`, then resets, so the real Tracer and SDK are in the registry before any stub (F8)
    - Isolation per run: `resetForTesting()` of `PowertoolsInit` and of the helper, an env context from `test/powertools/helpers/env-helper.mjs`, spies on `console.warn` and `console.info`; in `finally`, `jest.dontMock()` for both packages and restore the spies
    - `numRuns: 100`, no `seed`, no `.filter()`. The header states that the four Powertools flags must be unset when the suite runs
    - Run the file against the unchanged `PowertoolsInit.js`. **EXPECTED OUTCOME:** the rows "on, `null`, on, no" and "off, any, on, no" fail with `raw-xray` instead of `none`; every other row passes. If the `beforeAll` precondition fails, fix the test setup first. Record the result
    - _Requirements: 11.8, 11.9, 11.11, 5.1 to 5.3, 5.7_
  - [x] 6.2 Change `initTracer()`
    - Add the private `createAvailableRawXRayProvider(xrayOn)` with the JSDoc of design.md, including `@example`
    - Rewrite `initTracer()` as the design sketch shows. Keep the existing fallback warning, clear `tracer.enabled` only when the fallback selects `none`, and keep the outer `catch` unchanged. `isXRayEnvOn()`, `initPowertools()`, the Early return and `writeSummaryLine()` stay unchanged. Selection reads nothing from `AWS.classes.js`
    - Update the `initTracer()` JSDoc precedence list and fallback paragraph with the rule of Requirement 5.1. Do not touch the `TestHarness` or `flushMetrics` blocks (Q1)
    - _Requirements: 5.1 to 5.4, 5.7 to 5.10_
  - [x] 6.3 Run the selection tests green
    - Run file G and the four existing `raw-xray` files of F10 (`tracer-provider-selection-property-tests`, `powertools-init-tests`, `powertools-opt-in-unit-tests`, `powertools-module-load-integration-tests`). **EXPECTED OUTCOME:** all pass with no assertion changed. If an existing assertion fails because it encodes `raw-xray` without the SDK, stop and report it to the user before changing it (Requirement 11.16)
    - Run G three more times with three different `FC_SEED` values. Record the seeds. All pass
    - Lint `PowertoolsInit.js` and G: no new errors
    - _Requirements: 5.7, 11.16, 16.5_

- [x] 7. Direct path and `AWS.INFO` in `src/lib/tools/AWS.classes.js`
  - [x] 7.1 Add the `INFO` assertions (red)
    - In `test/tools/aws-classes-tests.jest.mjs`, the `AWS INFO Getter` test also asserts that `Object.keys(AWS.INFO)` is the previous 11 names plus `AWSXRayLoaded`, and that `AWS.INFO.AWSXRayLoaded === (AWS.XRay !== null)`. Do not hard-code the value
    - Run the file. **EXPECTED OUTCOME:** the extended test fails; other tests pass
    - _Requirements: 11.5, 6.1, 6.3_
  - [x] 7.2 Change `AWS.classes.js`
    - Require `warnXRayUnavailable` from `../utils/XRayUnavailableWarning.js` at the top of the file. In the `catch` of `initializeXRay()`, keep `AWSXRay = null` and call the helper with the error. Keep the module-load call before `module.exports`
    - Add `AWSXRayLoaded: this.XRay !== null` to `INFO`, after `AWSXRayOn`. `AWSXRayOn` stays `USE_XRAY`
    - JSDoc: the `INFO` getter gets the description of Requirement 6.7 and an `@example`, `@returns` stays `{object}`; the `AWS` class gets `@property {object} INFO`, `@property {boolean} INFO.AWSXRayOn` and `@property {boolean} INFO.AWSXRayLoaded`
    - Do not touch `captureHttp()` or `#XRayOn`
    - _Requirements: 3.1 to 3.6, 6.1 to 6.7, 14.6_
  - [x] 7.3 Run the `AWS` tests green
    - Run `test/tools/aws-classes-tests.jest.mjs`, file A, `test/tools/aws-lazy-loading-tests.jest.mjs` and `test/tools/property/aws-lazy-accessor-property-tests.jest.mjs`. **EXPECTED OUTCOME:** all pass, including A's Req 5.5 case
    - Lint `AWS.classes.js`: no more errors than its baseline
    - _Requirements: 3.4, 11.1, 11.2_

- [x] 8. No X-Ray call at load in `src/lib/tools/ApiRequest.class.js`
  - [x] 8.1 Change `xRayProxy`
    - Build `xRayProxy` as the mock object always, with the comment of design.md, and remove the module-level `getSegment()` call
    - Change the destructure from `{AWS, AWSXRay}` to `{AWSXRay}` (F13)
    - Leave `_httpGetExecute(options, requestObject, xRaySegment = xRayProxy)` and every request path unchanged
    - _Requirements: 7.1 to 7.4_
  - [x] 8.2 Run the request and child tests green
    - Run file D, file A and the three `api-request-xray` files. **EXPECTED OUTCOME:** all pass. All six D cases now pass, and the three `api-request-xray` files pass with no assertion changed
    - Lint `ApiRequest.class.js`: no more errors than its baseline
    - _Requirements: 7.4, 7.5, 11.3, 11.4, 11.5, 11.16_

- [x] 9. Optional peer dependency
  - [x] 9.1 Edit `package.json`
    - Add `"aws-xray-sdk-core": "^3.3.0"` to `peerDependencies` after the three Powertools entries, and `"aws-xray-sdk-core": { "optional": true }` to `peerDependenciesMeta` after the existing three. Keep `devDependencies` at `^3.12.0`. Add nothing to `dependencies`. Keep the file's indentation
    - _Requirements: 8.1 to 8.3_
  - [x] 9.2 Edit `package-lock.json` by hand
    - Add the same two fields to `packages[""]` only. Do not run `npm install --package-lock-only` (F12)
    - Run `npm ci`. **EXPECTED OUTCOME:** exit 0
    - Run `git diff package-lock.json`. **EXPECTED OUTCOME:** only the root entry changes, and `npm ci` left the lock byte-identical to the hand edit
    - The `npm install` result beside SDK 2.x is already recorded in design.md F11 (Requirement 8.5). Do not re-run it unless the npm version differs from 11.6.2; if it does, repeat the three scratch installs under `/tmp`, update F11, and tell the user
    - _Requirements: 8.4, 8.5_

- [x] 10. Type comments in `types/lib/tools/index.d.ts`
  - Replace the comments of `XRay` and `AWSXRay` with the text of design.md. Change comments only. `INFO` stays `object`, and `AwsXRay` is unchanged
  - Run `npm run test:types`. **EXPECTED OUTCOME:** exit 0
  - _Requirements: 6.8, 10.9_

- [x] 11. Checkpoint: code and tests complete
  - Run `ps aux | grep -E "jest" | grep -v grep`, then the full suite
  - **EXPECTED OUTCOME:** exit 0, or only the failures recorded in task 1.3. Any new failure blocks the documentation work. Fix the code or the test; do not skip a test
  - Run each new or changed test file alone once more: A, D, E, F, G, `tracing-provider-tests`, `aws-classes-tests`
  - `git diff --stat src/` lists only the five source files of Requirement 9.6
  - _Requirements: 9.1 to 9.6, 16.1, 16.4, 16.6_

- [x] 12. Documentation
  - Follow design.md "Documentation plan". The three lines of Requirement 10.6 go with each prose install step (lambda-optimization step, `api-request-xray.md` setup section, `00-example-implementation/README.md` bullet). The checklist item, the template comments and the Powertools page link to the lambda-optimization step instead (placement confirmed by the user on 2026-12-17)
  - [x] 12.1 `docs/lambda-optimization/README.md`
    - "Enable X-Ray in cache-data" becomes four steps, with the new install step 2: a `bash` block `npm install aws-xray-sdk-core`, the sentence about the runtime and cache-data, and the three lines as sub-bullets
    - After the steps: the paragraph and the `text` block that quote the warning line exactly as in design.md "Warning text"; the `javascript` example of `tools.AWS.INFO` with `AWSXRayOn` and `AWSXRayLoaded`
    - Checklist item 5 and the template comment, as design.md states
    - _Requirements: 10.1, 10.6, 10.7_
  - [x] 12.2 `docs/features/tools/api-request-xray.md`
    - Correct "automatic when your Lambda function has X-Ray enabled" in "X-Ray in ApiRequest" and "Automatic X-Ray Tracking"
    - Add the two steps after the existing YAML in "Enabling X-Ray in Lambda", with the three lines and the sentence about the warning and `AWSXRayLoaded`, linking to the lambda-optimization section for the warning text
    - _Requirements: 10.2, 10.6, 10.7_
  - [x] 12.3 `docs/00-example-implementation/`
    - Replace the `CACHE_DATA_AWS_X_RAY_ON` bullet of `README.md` with the text of design.md, the link and the three lines
    - In `example-template-lambda-function.yml` and `example-template-parameters.yml`, add one comment each beside the X-Ray variable that points to the install step. Change nothing else in either file
    - _Requirements: 10.3, 10.6, 10.8_
  - [x] 12.4 `docs/features/tools/powertools-integration.md`
    - Change only the four places of design.md: precedence table rows 2 and 3, "No Powertools Tracer installed", "A Powertools Tracer that fails to start", and the `CacheData_AWSXRayOn=true` row of the start-up table
    - `git diff` of this file shows no change to a `TASK-17-PLACEHOLDER` note, to the code blocks at lines 203, 213 and 254, or to any sentence that is not about X-Ray
    - _Requirements: 10.4, 10.5_
  - [x] 12.5 Add the "Docs match" case to file E
    - The `[WARN] X-Ray tracing is off.` line in `docs/lambda-optimization/README.md` equals `buildWarning()` for `CACHE_DATA_AWS_X_RAY_ON=true` with the SDK missing
    - Run file E. **EXPECTED OUTCOME:** pass
    - _Requirements: 10.7, 11.7_
  - [x] 12.6 Check the documentation set
    - Re-read every changed page: no `AWS_XRAY_CONTEXT_MISSING`, no feature that does not exist, no credential, account ID or internal hostname, every relative link resolves, every `javascript` fence parses
    - Run `<unset-flags> timeout 600 npm test -- test/documentation/`. **EXPECTED OUTCOME:** pass
    - Run `node scripts/audit-documentation.mjs`. **EXPECTED OUTCOME:** exit 1 is expected (Q1). The critical-error count is 23 or fewer, and no error is in a line this spec added. Compare against the list from task 1.3 and record both counts
    - _Requirements: 10.10, 10.11, 16.3_

- [x] 13. Test-stage verification checklist (USER runs this; the agent must not mark it complete)
  - **The agent must not mark task 13 or any of its items complete, and must not fill in results (Requirement 12.6).** The user runs every item in a test-stage Lambda before v1.4.2 is released and records the results below
  - It may share the session of task 16 of `1-4-2-powertools-integration-never-starts-the-package` (Requirement 12.4)
  - A result that does not match its expected result blocks the v1.4.2 release and reopens PLAN.md (Requirement 12.5)
  - Preconditions: tasks 1 to 12 are complete and task 11 passed. The user deploys the working tree to a test-stage function, not production
  - _Requirements: 12.1 to 12.6_
  - [x] 13.1 Check 1a: SDK not packaged, not opted in
    - `CACHE_DATA_AWS_X_RAY_ON=true`, `aws-xray-sdk-core` not packaged, Active tracing on, no Powertools flag. Force a cold start twice
    - Expected: one line starting with `[WARN] X-Ray tracing is off.` per cold start, and no other X-Ray line
    - Result: 2026-12-18T16:13:53.094Z	-	WARN	[WARN] X-Ray tracing is off. CACHE_DATA_AWS_X_RAY_ON requested it, but aws-xray-sdk-core is not installed (MODULE_NOT_FOUND). Run npm install aws-xray-sdk core in the function.

    - _Requirements: 12.2_
  - [x] 13.2 Check 1b: SDK not packaged, opted in without the Powertools Tracer
    - As 13.1, plus `CACHE_DATA_POWERTOOLS_LOGGER=true` and no Powertools Tracer. Force a cold start twice, and invoke once with a DynamoDB or S3 read
    - Expected: the same single warning per cold start, `[PowertoolsInit] tracer=none logger=on metrics=off`, and no `RawXRayProvider.instrumentClient failed` line
    - Result: 2026-12-18T16:13:53.094Z	-	WARN	[WARN] X-Ray tracing is off. CACHE_DATA_AWS_X_RAY_ON requested it, but aws-xray-sdk-core is not installed (MODULE_NOT_FOUND). Run npm install aws-xray-sdk core in the function.
    2026-12-18T17:48:53.643Z	-	INFO	[PowertoolsInit] tracer=none logger=off metrics=off

    - _Requirements: 12.2_
  - [x] 13.3 Check 2: SDK packaged
    - `CACHE_DATA_AWS_X_RAY_ON=true`, `aws-xray-sdk-core` packaged. Force a cold start, then invoke once with a cache read and an endpoint call through `ApiRequest`
    - Expected: no `Missing AWS Lambda trace data` line at cold start; DynamoDB, S3 and `ApiRequest/...` subsegments in the trace
    - Result: None found
    - _Requirements: 12.3_

- [ ] 14. CHANGELOG, final validation, spin-offs and #289 (last task)
  - [x] 14.1 Repeat the version lookup
    - Repeat the lookup of `.kiro/steering/changelog-convention-package.md` now, not from earlier notes. `package.json` reads `1.4.2` and `## v1.4.2 (unreleased)` is the only open heading
    - **Stop and tell the user** if the heading has a date, if there is more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`
    - _Requirements: 13.1_
  - [x] 14.2 Add the CHANGELOG entries
    - Confirm which of `bugs.url` and `repository.url` exists in `package.json`, and take the issues URL from `bugs.url` when it exists
    - Add the entries of design.md "CHANGELOG plan" under `## v1.4.2 (unreleased)`: two under `### Fixed`, one under `### Added`, after the existing entries of each category, and a new `### Dependencies` category after `### Deprecated`. Wording may be tightened; keep the affected ranges of F14 (v1.2.10 through v1.4.1; v1.1.4 through v1.4.1) and the `ERESOLVE` sub-bullet
    - Replace `LINK` with the spec and issue links of Requirement 13.8, and `PATCH` with the sub-bullet of Requirement 13.7. The second Fixed entry has no PATCH sub-bullet
    - Check: separator ` - `; links at the end; category order Security, Fixed, Breaking Changes, Added, Changed, Deprecated, Removed, Dependencies; no empty category; no dated section, intro or existing entry changed
    - _Requirements: 13.2 to 13.9_
  - [x] 14.3 Run the final validation
    - Run the checks of design.md "Validation plan" in this order, with `ps aux | grep -E "jest" | grep -v grep` first:
      - Each new or changed test file alone: pass
      - F and G under three `FC_SEED` values: pass each time. Record the seeds
      - `<unset-flags> timeout 600 npm test -- test/documentation/`: pass (the CHANGELOG links are scanned). `node scripts/audit-documentation.mjs`: 23 critical errors or fewer, none in a line this spec added
      - `npm run test:types`: exit 0
      - `npm ci`, then `git diff package-lock.json`: exit 0, root entry only
      - Full suite: exit 0
      - `ps aux | grep -E "jest|child" | grep -v grep`: nothing
      - `git status`: only the files of design.md "Files changed", plus the pre-existing `1-4-2-powertools-integration-never-starts-the-package/tasks.md` change. No probe or scratch file in the tree
    - Confirm the export names of `src/index.js` and `src/lib/tools/index.js` are unchanged
    - Requirement 11.15 is met by the red runs recorded in task 3.3; the `git stash` re-run in design.md is not needed, and avoids stashing a tree that holds another spec's uncommitted change
    - If any check fails, fix it and re-run, or stop and report. Do not continue to 14.4 with a failing check
    - _Requirements: 16.1 to 16.7, 11.15_
  - [x] 14.4 Draft the spin-off issues and create them only after the user confirms
    - Show the user the S1 and S3 drafts from design.md "Spin-off issue drafts". Check that they contain no credentials, account IDs or internal hostnames
    - Create S1 in `63Klabs/cache-data` only after the user confirms its text. Create S3 only after the user confirms its text and names the repository. Use `gh issue create --repo <repository> --title ... --body ...`
    - If `gh` is not installed, not authenticated, or the command fails, stop and report the error. Do not retry through another tool or API
    - Change no code for S1 or S3
    - _Requirements: 14.1 to 14.6_
  - [x] 14.5 Close #289
    - Continue only if 14.2 and 14.3 are complete
    - If task 13 has no recorded results, ask the user whether to close now or after the checks, and follow the answer
    - Run `gh issue view 289 --repo 63Klabs/cache-data --json state,title`. Continue only if `state` is `OPEN` and `title` is exactly `X-Ray tracing turns off silently when aws-xray-sdk-core is not installed, and the docs never say to install it`. Otherwise report the state and stop
    - Run `gh issue close 289 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`
    - If any `gh` step fails, report the error and stop. Touch no other issue
    - _Requirements: 15.1 to 15.7_
  - [x] 14.6 Report to the user, and ask before any commit, tag or publish
    - Summarize the changes, the red results from tasks 3.3, 5.1, 6.1 and 7.1, the green results, the seeds used, the audit counts before and after, and the full-suite result
    - State what remains: task 13 is user-run and blocks the release until its results are recorded; S1 and S3 are tracked separately; the 23 pre-existing audit errors are unchanged (Q1)
    - Do not commit, tag, publish or push without explicit instruction

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "1.4"] },
    { "id": 2, "tasks": ["2.1", "2.2"] },
    { "id": 3, "tasks": ["2.3"] },
    { "id": 4, "tasks": ["3.1", "3.2"] },
    { "id": 5, "tasks": ["3.3"] },
    { "id": 6, "tasks": ["4.1"] },
    { "id": 7, "tasks": ["4.2", "4.3"] },
    { "id": 8, "tasks": ["4.4"] },
    { "id": 9, "tasks": ["5.1"] },
    { "id": 10, "tasks": ["5.2"] },
    { "id": 11, "tasks": ["5.3"] },
    { "id": 12, "tasks": ["6.1"] },
    { "id": 13, "tasks": ["6.2"] },
    { "id": 14, "tasks": ["6.3", "7.1"] },
    { "id": 15, "tasks": ["7.2"] },
    { "id": 16, "tasks": ["7.3", "8.1"] },
    { "id": 17, "tasks": ["8.2", "9.1", "10"] },
    { "id": 18, "tasks": ["9.2"] },
    { "id": 19, "tasks": ["11"] },
    { "id": 20, "tasks": ["12.1", "12.2", "12.3", "12.4"] },
    { "id": 21, "tasks": ["12.5", "12.6"] },
    { "id": 22, "tasks": ["13"] },
    { "id": 23, "tasks": ["14.1"] },
    { "id": 24, "tasks": ["14.2"] },
    { "id": 25, "tasks": ["14.3"] },
    { "id": 26, "tasks": ["14.4", "14.5"] },
    { "id": 27, "tasks": ["14.6"] }
  ]
}
```

**Critical path:** 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9 → 11 → 12 → 14.

**Ordering constraints:**

- Task 1 finishes before anything changes, so the baselines describe the Current implementation.
- Task 3.3 runs before any source change. A test that passes before the fix does not prove the fix, so the red run is a gate.
- Task 4 comes before tasks 5 and 7, because `TracingProvider.js` and `AWS.classes.js` require the helper.
- Task 5 comes before task 6, because `createAvailableRawXRayProvider()` reads `isAvailable`.
- Task 11 is a hard gate: the suite must be green before the documentation work, because the documentation tests scan the edited source.
- Task 12.5 comes after 12.1, because it reads the warning line from the docs.
- Task 13 is user-run. The agent can run task 14 without it, but task 14.5 asks the user before closing #289 if task 13 has no results.
- Task 14.1 stops if the version lookup fails. Task 14.2 is the last task that writes a repository file.

## Notes

### Requirement to task map

| Requirement | Tasks |
|---|---|
| 1. Version check | 1.1, 14.1 |
| 2. One X-Ray warning per process | 4.1, 4.2, 4.3, 4.4 |
| 3. Direct path | 3.1, 3.2, 7.2, 7.3 |
| 4. `RawXRayProvider` availability | 5.1, 5.2, 5.3, 3.2 |
| 5. Powertools tracer selection | 6.1, 6.2, 6.3, 3.2 |
| 6. `AWS.INFO.AWSXRayLoaded` | 7.1, 7.2, 3.2, 10 |
| 7. No X-Ray call at load | 8.1, 8.2, 3.2 |
| 8. Optional peer | 9.1, 9.2 |
| 9. Backwards compatibility | 11, 14.3 |
| 10. Docs, JSDoc and types | 4.1, 5.2, 6.2, 7.2, 10, 12 |
| 11. Tests | 2, 3, 4.2, 4.3, 5.1, 6.1, 7.1, 12.5 |
| 12. Test-stage checklist | 13 |
| 13. CHANGELOG | 14.1, 14.2 |
| 14. Spin-off drafts | 14.4 |
| 15. Close #289 | 14.5 |
| 16. Validation | 1.3, 4.4, 6.3, 11, 12.6, 14.3 |

### Related documentation

- [requirements.md](requirements.md) - the 16 requirements and Properties 1 to 3
- [design.md](design.md) - findings F1 to F18, the module and code sketches, test files A to G and support changes B and C, the documentation, CHANGELOG and validation plans, and Q1
- [PLAN.md](PLAN.md) - the locked plan, claims C1 to C14, gaps G1 to G7, decisions D1 to D10 and spin-offs S1 to S3
- [ISSUE.md](ISSUE.md) - the original report, [#289](https://github.com/63klabs/cache-data/issues/289)
