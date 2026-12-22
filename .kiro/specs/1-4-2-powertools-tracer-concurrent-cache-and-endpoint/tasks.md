# Implementation Plan

## Overview

Ordering follows [design.md](design.md). This spec adds `captureOperation(name, fn)` to the three tracing providers in `src/lib/utils/TracingProvider.js`, adds the internal helper `runTracedOperation(provider, name, fn)`, moves the bodies of `CacheData.read()`, `CacheData.write()` and `Endpoint.send()` into callbacks passed to that helper, and removes the `setSegment()` calls from the Powertools Retained methods. It adds four test files and one test helper, updates the Mock Tracer and one existing test, and adds one CHANGELOG entry under `## v1.4.2 (unreleased)` for [#281](https://github.com/63klabs/cache-data/issues/281).

> **Version check.** Task 1 is the version check of Requirement 1. **No later task may start before task 1 passes.**

- **Task 1 is the version check** and confirms the base commit.
- **Task 2 records baselines** (lint, tests, working tree) before any change.
- **Task 3 adds the test helpers.**
- **Task 4 writes the provider tests** (files A, B and C) and runs them red against the unchanged providers.
- **Task 5 changes `TracingProvider.js`** and runs the provider tests green.
- **Task 6 changes the call sites**, with file D and the updated cold-start test written first and run red.
- **Task 7 is a checkpoint** after the code and tests.
- **Task 8 checks the JSDoc and the documentation tests.**
- **Task 9 is the validation of Requirement 14.**
- **Task 10 is the optional test-stage check.** The user runs it. It does not block the release, and the agent never marks it complete.
- **Task 11 updates CHANGELOG.md** and is the Final Task (AGENTS.md 7.2). It does not wait for task 10.

**Base commit.** design.md and PLAN.md were written against `dev` at `97addac`. `HEAD` is now `160419b`, which committed the `1-4-2-remove-the-unused-capturehttp-function-and-xrayon` spec, including its `src/lib/tools/AWS.classes.js` change. That commit does not touch `TracingProvider.js`, `dao-cache.js`, `dao-endpoint.js` or `test/powertools/`, so the design's line numbers still hold. The design's note about an uncommitted `AWS.classes.js` change no longer applies. Task 1.4 confirms this.

**Shell environment.** Run every test command with the tracing variables unset. Prefix each command with `env -u CACHE_DATA_POWERTOOLS -u CACHE_DATA_POWERTOOLS_TRACER -u CACHE_DATA_POWERTOOLS_LOGGER -u CACHE_DATA_POWERTOOLS_METRICS -u CacheData_AWSXRayOn -u CACHE_DATA_AWS_X_RAY_ON -u _X_AMZN_TRACE_ID -u AWS_EXECUTION_ENV -u AWS_SAM_LOCAL -u POWERTOOLS_TRACE_ENABLED -u POWERTOOLS_TRACER_CAPTURE_HTTPS_REQUESTS -u AWS_XRAY_CONTEXT_MISSING -u AWS_LAMBDA_MAX_CONCURRENCY`. Below, this prefix is written as `<clean-env>`. None of these variables is set in the development shell today, so the prefix changes nothing there, but it keeps the runs repeatable.

**Test execution.** One file: `<clean-env> timeout 120 node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`. Several files: the same with `timeout 300`. `test/powertools/`: `<clean-env> timeout 600s npm test -- test/powertools/`. The suite: `<clean-env> timeout 1200s npm test`. Before and after every run, check that `ps aux | grep -E "jest" | grep -v grep` shows nothing (the "process check"). If a process keeps running, stop it with `pkill -f "jest"` and report it.

**Probes.** Run a throwaway probe as one plain `node -e '<script>'` command from the repository root. Write no probe file into the working tree. A probe that loads `aws-xray-sdk-core` must replace `SegmentEmitter.send` with a no-op first and must never close a root segment.

**Constraints from the spec and the standards:**

- No test spawns a child process or runs `npm test`, an npm script or Jest (`test-execution-monitoring.md` Rules 1 and 2).
- No `seed` option in any `fc.assert`, no `Math.random()`, and no generator filter. Property tests use the default `numRuns` (100). The expected parent is the root object the test created, compared with `toBe` (Requirements 9.6, 9.7).
- Every new or changed test file saves and restores `process.env` with `saveEnv()` and `restoreEnv()` from `test/powertools/helpers/env-helper.mjs`, passing `POWERTOOLS_ENV_VARS` plus `AWS_EXECUTION_ENV`, `AWS_SAM_LOCAL`, `POWERTOOLS_TRACE_ENABLED`, `POWERTOOLS_TRACER_CAPTURE_HTTPS_REQUESTS` and `AWS_XRAY_CONTEXT_MISSING`, and calls `jest.restoreAllMocks()` in `afterEach` (Requirements 9.2, 10.7).
- Every file that loads the real SDK replaces `SegmentEmitter.send` with a no-op spy in `beforeEach`, asserts in `afterEach` that it has no calls, and never closes a root segment (Requirement 9.3, design.md F4).
- Every file that uses the real Tracer sets `AWS_EXECUTION_ENV=AWS_Lambda_nodejs20.x` and `POWERTOOLS_TRACER_CAPTURE_HTTPS_REQUESTS=false`, deletes `AWS_SAM_LOCAL`, `POWERTOOLS_TRACE_ENABLED` and `AWS_LAMBDA_MAX_CONCURRENCY`, and constructs the provider inside the test after that (design.md F3).
- No network call. Endpoint tests mock `ApiRequest.prototype.send`; cache tests mock `tools.AWS.dynamo` with the getter spy pattern. Use fictitious values only, such as `api.example.com` and `/example-path-a`.
- Do not change `src/index.js`, `src/lib/tools/index.js`, `src/lib/tools/PowertoolsInit.js`, `src/lib/tools/AWS.classes.js`, `src/lib/tools/ApiRequest.class.js`, `types/`, `docs/`, `package.json`, `package-lock.json` or `jest.config.mjs` (Requirements 11.1 to 11.4).
- Do not change the cache, S3, DynamoDB, encryption, expiration, HTTP or response-parsing logic of the moved bodies, their `DebugAndLog` calls or their metrics blocks (Requirements 6.6, 6.7).
- Keep the outer `new Promise(async (resolve) => …)` of `CacheData.read()` and `CacheData.write()` and the JSON-parse `catch (error)` of `Endpoint.send()`, so the lint counts stay the same (design.md F8). Do not fix any of the 27 baseline lint findings (Requirement 14.3).
- No subsegment name other than the string literals `"cache-read"`, `"cache-write"` and `"endpoint-request"` (SEC-REQ-6.2-SEM-532-1). No warning line prints anything after the prefix except the tracing library's `error.message` (SEC-REQ-2.5-SEM-532-1). No module variable or provider field holds a subsegment, callback or result (SEC-REQ-7.1-SEM-488-1). No annotation or metadata is added (SEC-BASELINE-1).
- Edit source files by searching for text. Line numbers below are from `97addac` and are for orientation only.
- Tabs for indentation, double quotes, semicolons (AGENTS.md 4.1).
- If any check fails, find the cause and fix the code or the test, or report to the user. Do not skip, disable or weaken a test or a lint rule (Requirement 14.6).
- Do not commit, tag, publish or push without explicit instruction. Open, close or comment on no GitHub issue.

## Tasks

- [x] 1. Version check (before any other task)
  - **No later task may start before every sub-task of task 1 passes.** If any sub-task stops, report to the user and do nothing else
  - _Requirements: 1.1, 1.2, 1.3_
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
    - The spec stays in `.kiro/specs/1-4-2-powertools-tracer-concurrent-cache-and-endpoint/`. Do not rename or move it
    - _Requirements: 1.2_
  - [x] 1.4 Confirm the base commit and the working tree
    - Run `git log --oneline -3`, `git status --short` and `git diff --stat 97addac..HEAD -- src/lib/utils/TracingProvider.js src/lib/dao-cache.js src/lib/dao-endpoint.js test/powertools/`
    - **EXPECTED OUTCOME:** `HEAD` is `160419b` or a later commit; the only working-tree entry is this spec's `tasks.md` (and `tasks.meta.json` if Kiro created it); the `git diff --stat` output is empty
    - If the three source files or `test/powertools/` changed after `97addac`, or the working tree holds other changes, stop and ask the user, because the design's line numbers and baselines may no longer hold
    - _Requirements: 1.3_

- [x] 2. Record the baselines (BEFORE any code change)
  - _Requirements: 14.3, 14.7_
  - [x] 2.1 Record the lint baseline per file and rule
    - Run `npx eslint --format json -o /tmp/tracer-281-eslint-before.json src/lib/utils/TracingProvider.js src/lib/dao-cache.js src/lib/dao-endpoint.js`. ESLint exits 1 because of the existing errors; that is expected
    - Summarize it with `node -e 'const r=require("/tmp/tracer-281-eslint-before.json");for(const f of r){const c={};for(const m of f.messages){c[m.ruleId]=(c[m.ruleId]||0)+1;}console.log(f.filePath.split("/").pop(),f.errorCount,f.warningCount,JSON.stringify(c));}'`
    - **EXPECTED OUTCOME:** 27 errors and 0 warnings, as in design.md F8: `dao-cache.js` 20 (`no-async-promise-executor` 11, `no-undef` 5, `no-useless-assignment` 2, `no-case-declarations` 1, `no-unused-vars` 1), `dao-endpoint.js` 2 (`no-unused-vars` 1, `no-useless-assignment` 1), `TracingProvider.js` 5 (`no-unused-vars` 5)
    - Record the summary in the completion notes. If the counts differ, stop and report to the user
    - _Requirements: 14.3_
  - [x] 2.2 Record pre-existing test failures
    - Run the process check, then `<clean-env> timeout 600s npm test -- test/powertools/`, then `test/cache/` and `test/endpoint/` with the direct Jest command and `timeout 300`
    - **EXPECTED OUTCOME:** every test passes. Record the name of any failing test in the completion notes. A recorded failure is not caused by this spec, but it must still be reported in task 9
    - _Requirements: 14.7_
  - [x] 2.3 Confirm the tracing libraries
    - Run `npm ls aws-xray-sdk-core @aws-lambda-powertools/tracer fast-check` and `find node_modules -type d -name aws-xray-sdk-core`
    - **EXPECTED OUTCOME:** `aws-xray-sdk-core` 3.12.0, `@aws-lambda-powertools/tracer` 2.36.0, `fast-check` 4.10.2, and exactly one `aws-xray-sdk-core` directory (design.md F2). If a version differs or there are two copies, stop and report to the user, because design.md F1 to F5 were read from these versions
    - _Requirements: 9.1_

- [x] 3. Test helpers
  - _Requirements: 9.2, 10.6_
  - [x] 3.1 Create `test/powertools/helpers/overlap-harness.mjs`
    - Write `deferred()`, `withRoot(AWSXRay, fn)`, `currentSegmentReader(kind, provider, AWSXRay)` and `runOverlap({ start, names, completionOrder, readCurrent })` as in design.md "Test helper"
    - `withRoot()` runs `fn(root)` inside `AWSXRay.getNamespace().run()`, after creating `new AWSXRay.Segment("overlap-test")`, setting it current, adding a `## handler` subsegment and setting that current. `root` is the `## handler` subsegment. It returns `fn`'s promise and never closes the segment
    - `runOverlap()` starts every operation in order, waits for every entry signal, then releases the gates in `completionOrder`, awaiting each operation before releasing the next. Each callback records the subsegment it received, adds an inner subsegment from `readCurrent()` before and after its gate, closes both inner subsegments and returns its index. It returns the observations, the results and `readCurrent()` read after all operations settle
    - Timing comes only from promises: no `setTimeout`, no timers, no `Math.random()`
    - Module JSDoc with `@private` and a `WARNING: For tests only` line; JSDoc with `@param`, `@returns` and `@example` on each export. The file name does not end in `.jest.mjs`, so Jest does not run it as a test file
    - _Requirements: 9.2, 9.4_
  - [x] 3.2 Update `test/powertools/helpers/mock-powertools.mjs`
    - Add a local `createMockSubsegment(name)` that returns the object `getSegment().addNewSubsegment(name)` returns today, and make `getSegment` use it
    - Add `provider: { captureAsyncFunc: (name, fcn) => fcn(createMockSubsegment(name)) }` to the Tracer instance that `createMockTracer()` builds. It does not use `setSegment`
    - Keep `setSegment` on the mock, because `helpers-tests.jest.mjs` checks that it is defined
    - Mention `provider.captureAsyncFunc` in the JSDoc of `createMockTracer()`
    - _Requirements: 10.6_
  - [x] 3.3 Run the helper tests and the Powertools tests
    - Run `test/powertools/unit/helpers-tests.jest.mjs` alone, then `test/powertools/` as a directory
    - **EXPECTED OUTCOME:** the same result as task 2.2. Run the process check
    - _Requirements: 10.5, 10.6_

- [x] 4. Provider tests (written before the provider change)
  - _Requirements: 2.1 to 2.7, 3.1 to 3.4, 3.7, 4.1 to 4.5, 5.1 to 5.5, 7.1 to 7.4, 8.2, 8.3, 8.6, 9.1 to 9.8, 10.1, 10.2, 10.6, 10.7, 11.6_
  - [x] 4.1 Create file A, `test/powertools/unit/capture-operation-unit-tests.jest.mjs`
    - Write the cases of design.md "A.", one `describe` per provider. Raw: `jest.spyOn(AWSXRay, "captureAsyncFunc")` on the imported SDK. Powertools: `jest.spyOn(provider.instance.provider, "captureAsyncFunc")` and `jest.spyOn(provider.instance, "isTracingEnabled")`. Spies supply a mock subsegment with `jest.fn()` for `close`, `addError`, `addAnnotation` and `addMetadata`. Each case asserts that its spy was called, so a module-registry change cannot make it pass vacuously (design.md F9)
    - One `it` per case of design.md "Outcomes of `captureOperation()`": success, rejection, synchronous throw, library throw before start, library throw after start, no current segment (the spy calls `fcn()` with no argument), tracing off, library not loaded, close failure with a resolved callback, close failure with a rejected callback, callback called twice by the library, and close only after the callback settles
    - Every case asserts the call count of `fn`, the argument it received, the value or error identity (`toBe`), the `close` count and the exact `[WARN] <Provider>.captureOperation failed: <message>` lines
    - Every case asserts that no console argument and no warning line contains the sentinel strings in the callback's result and error (SEC-REQ-2.5-SEM-532-1), and that `addAnnotation` and `addMetadata` were not called (SEC-BASELINE-1)
    - Powertools cases assert that `provider.instance.setSegment` and `provider.instance.provider.setSegment` are never called; Raw cases assert the same for `AWSXRay.setSegment` (Requirements 4.3, 5.3)
    - "Tracer not loaded": `jest.doMock("@aws-lambda-powertools/tracer", …)` throwing `MODULE_NOT_FOUND`, then `new PowertoolsTracerProvider()`, with `instance === null` as premise. "SDK not loaded": the `blockXRaySdk()` pattern of `tracing-provider-tests.jest.mjs:149-155` and the warning reset of `XRayUnavailableWarning.js`, with `isAvailable === false` as premise
    - `runTracedOperation()`: `null` and `undefined` provider, a provider without `captureOperation`, a provider whose `captureOperation` throws synchronously, a provider that calls `fn` and then rejects with another error, a provider that never calls `fn`, and a rejecting `fn`. Each asserts one call of `fn`, the value or error identity, and no console output
    - Mock Tracer premise: `new (createMockTracer().Tracer)().provider.captureAsyncFunc("x", fn)` calls `fn` once with an object whose `name` is `"x"` and returns `fn`'s value
    - Source checks on `src/lib/utils/TracingProvider.js`: no line at column 0 starts with `let ` or `var `; the only `#` fields are `#xray` and `#tracer`; `setSegment(` appears in no code line (comments and JSDoc excluded); the JSDoc of each `captureOperation` has `@private`. A check on `src/index.js` and `src/lib/tools/index.js` asserts neither contains `captureOperation` or `runTracedOperation`
    - _Requirements: 2.1 to 2.7, 3.1 to 3.4, 3.7, 4.1 to 4.5, 5.1 to 5.5, 7.1.1, 10.1, 10.2, 10.6, 11.6, SEC-BASELINE-1_
  - [x] 4.2 Create file B, `test/powertools/unit/capture-operation-concurrency-tests.jest.mjs`
    - Real libraries only, no Mock Tracer. Write the cases of design.md "B.": premises (Powertools tracing enabled; `provider.instance.provider.getNamespace() === AWSXRay.getNamespace()`); defect reproduction; examples; nested start; no current segment with the real SDK; Retained methods
    - Defect reproduction: a test-local `legacyOpenClose(tracer)` copies the v1.4.1 Powertools `openSubsegment()` and `closeSubsegment()`, with `setSegment()`. Through `runOverlap()` with A finishing first, assert B's parent is A and A is current afterwards. Name the test so it is clear this is a fixture showing the harness detects the defect, not the code under test
    - Examples: `describe.each` over both providers and both completion orders of two operations. Assert each parent is `root`, each inner subsegment's parent is its own operation subsegment, `root` is current afterwards, both operation subsegments are closed, and the results are `[0, 1]`
    - Retained methods: inside `withRoot()`, for the Powertools provider, after `openSubsegment("retained")` the current segment is `root` and the subsegment's parent is `root`; after `closeSubsegment(sub)` the current segment is `root` and `sub.isClosed()` is `true`; spies on `provider.instance.setSegment` and `provider.instance.provider.setSegment` have no calls. Run the same open-then-close check for the Raw provider
    - _Requirements: 2.6, 7.1 to 7.4, 8.2, 8.3, 8.6, 9.1 to 9.4, 9.8_
  - [x] 4.3 Create file C, `test/powertools/property/capture-operation-property-tests.jest.mjs`
    - Write the generators of design.md "Generators" and Properties 1 to 4 of design.md "Correctness properties", one `fc.asyncProperty` per property, each `fc.assert(...)` awaited, with default `numRuns` and no `seed`
    - Properties 1 to 3 use the real libraries and construct the provider for each run inside `withRoot()`. Property 4 uses mocked capture functions over `{ noop, raw, powertools }` × the applicable faults × `{ resolve, reject, throwSync }`
    - Map each generated fault to the provider's applicable list (design.md "Outcomes"); do not filter
    - _Requirements: 3.7, 7.1 to 7.3, 9.5 to 9.7_
  - [x] 4.4 Run files A, B and C against the unchanged providers (red)
    - Run each file alone
    - **EXPECTED OUTCOME:**
      - File A: every `captureOperation` and `runTracedOperation` case fails (the method and the export do not exist), the `setSegment(` source check fails, and the `@private` source check fails. The Mock Tracer premise, the `let`/`var` check, the `#` field check and the public-export check pass
      - File B: the premises and the defect reproduction pass. The examples, nested start and no-current-segment cases fail. The Powertools Retained-method case fails (`setSegment` is called and the subsegment is left current). The Raw Retained-method case passes
      - File C: Properties 1 to 4 fail
    - Record the failing names. If the defect reproduction fails, or a premise fails, stop and report: the harness or the environment set-up does not match design.md F2, F3 or F5
    - _Requirements: 9.4, 10.1_

- [x] 5. `TracingProvider.js`: Operation method, helper and Retained methods
  - **Change only `src/lib/utils/TracingProvider.js` in this task**
  - _Requirements: 2.1 to 2.7, 3.1 to 3.4, 4.1 to 4.5, 5.1 to 5.5, 7.1.1, 8.1 to 8.5, 11.6, SEC-BASELINE-1_
  - [x] 5.1 Add `createOnceRunner()` and `captureInSubsegment()`
    - Add both as module-private functions after the `require` of `XRayUnavailableWarning.js` and before `NoOpTracingProvider`, with the code and JSDoc of design.md "Module-private `createOnceRunner(fn)`" and "Module-private `captureInSubsegment(label, fn, startCapture)`"
    - Keep the `// >!` comments on both `console.warn` lines. The warning prints only `error?.message || "Unknown error"`
    - `outcome` and `subsegment` are locals of one call. No module-level `let` or `var` is added
    - _Requirements: 2.2 to 2.5, 2.5.1, 3.1 to 3.4, 7.1.1_
  - [x] 5.2 Add `captureOperation()` to the three providers
    - `NoOpTracingProvider.captureOperation(_name, fn)`: `return fn(null);` in an `async` method, with the design's JSDoc
    - `RawXRayProvider.captureOperation(name, fn)`: calls `captureInSubsegment("RawXRayProvider.captureOperation", fn, …)`, which calls `this.#xray.captureAsyncFunc(name, callback)` only when `this.#xray !== null`
    - `PowertoolsTracerProvider.captureOperation(name, fn)`: calls `captureInSubsegment("PowertoolsTracerProvider.captureOperation", fn, …)`, which calls `this.#tracer.provider.captureAsyncFunc(name, callback)` only when `this.#tracer !== null && this.#tracer.isTracingEnabled()`
    - JSDoc of the Raw and Powertools methods: description, `@private`, `@param {string} name`, `@param {function((Object|null)): *} fn`, `@returns {Promise<*>}` and an `@example` that runs a subsegment-scoped operation. State that the subsegment is current only for work started inside `fn`, that `fn` runs exactly once, and that `fn` records its own errors with `addError()`
    - No method calls `setSegment()`, `addAnnotation()` or `addMetadata()`
    - _Requirements: 2.1, 4.1 to 4.5, 5.1 to 5.5, 11.6, SEC-BASELINE-1_
  - [x] 5.3 Add `runTracedOperation()` and update the exports and `TestHarness`
    - Add the module function `runTracedOperation(provider, name, fn)` with the code and JSDoc of design.md, before `TestHarness`. It writes no log line
    - `module.exports` becomes `{ NoOpTracingProvider, RawXRayProvider, PowertoolsTracerProvider, runTracedOperation, TestHarness }`
    - `TestHarness.getInternals()` also returns `createOnceRunner` and `captureInSubsegment`; update its `@returns` type to list them
    - _Requirements: 3.5, 3.6, 6.1, 6.5_
  - [x] 5.4 Change the Retained methods
    - `PowertoolsTracerProvider.openSubsegment(name)`: replace the body with design.md "Retained methods": add the subsegment to `this.#tracer.getSegment()` and return it, without `setSegment()`. Keep the `catch`, its warning line and `return null`
    - `PowertoolsTracerProvider.closeSubsegment(subsegment)`: close the subsegment when it is non-null, without `setSegment()`. Keep the `catch` and its warning line. Remove "and restore the parent segment" from its description
    - Add the paragraph of design.md "Retained methods" to the JSDoc of `openSubsegment()` and `closeSubsegment()` on all three providers. Do not change the code of the Raw and NoOp Retained methods
    - _Requirements: 8.1 to 8.5_
  - [x] 5.5 Update the module JSDoc
    - Add one paragraph to the module JSDoc at the top of the file describing `captureOperation()` and `runTracedOperation()`
    - _Requirements: 11.6_
  - [x] 5.6 Run the provider tests (green)
    - Run files A, B and C alone, then `test/powertools/unit/tracing-provider-tests.jest.mjs`, `test/powertools/property/error-resilience-property-tests.jest.mjs` and `test/powertools/integration/full-powertools-integration-tests.jest.mjs` alone
    - **EXPECTED OUTCOME:** every test passes, with no change to the three existing files (design.md F10). If one of them fails, find the cause, fix the code or, if the test asserted the removed `setSegment()` behavior, update only that test, and record the cause in the completion notes
    - Run `grep -n "setSegment(" src/lib/utils/TracingProvider.js`. **EXPECTED OUTCOME:** no code line; a hit in a comment or JSDoc is allowed only if it says the method does not call it
    - Run the process check
    - _Requirements: 4.3, 5.3, 8.2, 8.3, 10.5_

- [x] 6. Call sites: `CacheData.read()`, `CacheData.write()` and `Endpoint.send()`
  - _Requirements: 3.5, 3.6, 6.1 to 6.7, 7.5, 10.3, 10.4, 10.5, 11.5_
  - [x] 6.1 Create file D, `test/powertools/integration/tracer-concurrency-call-site-integration-tests.jest.mjs`
    - Follow `test-harness-for-private-classes-and-methods.md`: import `src/lib/tools/index.js` first, then `dao-cache.js`, `dao-endpoint.js`, `ApiRequest.class.js` and `PowertoolsInit.js`, and call `Cache.init()` once at file level with a test table, bucket and key. Take `powertoolsState` from `PowertoolsInit`'s `TestHarness`. Each test sets `powertoolsState.tracer.instance` and restores the original in `afterEach`
    - Write the cases of design.md "D.": cache reads (`describe.each` over both providers and both completion orders, gated `get` on `jest.spyOn(tools.AWS, "dynamo", "get")` returning the full mock object, two `CacheableDataAccess.getData()` calls with different `pathId` values under `Promise.all` inside `withRoot()`); endpoint requests (gated `jest.spyOn(ApiRequest.prototype, "send")` returning 200 responses, two `endpoint.send()` calls with different paths); not opted in; NoOp provider; lookup throws
    - Cache-read assertions: exactly two `cache-read` subsegments, each with `parent === root`; no `cache-read`, `cache-write` or `endpoint-request` subsegment anywhere under `root` has a parent with one of those names; `root` is current afterwards; `get` was called exactly twice
    - Endpoint assertions: exactly two `endpoint-request` subsegments with `parent === root`; `root` is current afterwards; `send` was called exactly twice; each response is the mocked 200 with its parsed body
    - Lookup throws: `jest.spyOn(PowertoolsInitModule.default, "getActiveTracingProvider")` throws. One `getData()` and one `endpoint.send()` each run their body once and return the same result as with no provider; the spy's call count is at least 1
    - _Requirements: 3.5, 3.6, 6.1, 6.2, 7.5, 10.3, 10.4, 10.7, 11.5_
  - [x] 6.2 Update `test/powertools/integration/endpoint-coldstart-integration-tests.jest.mjs`
    - Replace the fake provider (`:143-156`) with `{ name: "fake", captureOperation: jest.fn(async (_name, fn) => fn({})), openSubsegment: jest.fn(), closeSubsegment: jest.fn(), addError: jest.fn() }`
    - Per call, assert `captureOperation` was called once more, with first argument `"endpoint-request"`. Assert `openSubsegment`, `closeSubsegment` and `addError` were never called
    - Change the test title and the file header line (`:8`) to "one `endpoint-request` operation per call". Change nothing else in the file
    - _Requirements: 10.5_
  - [x] 6.3 Run file D and the cold-start test against the unchanged call sites (red)
    - Run each file alone
    - **EXPECTED OUTCOME:**
      - File D: the Powertools cache-read and endpoint-request cases fail in both completion orders (the second operation's parent is the first, and a closed subsegment is left current). The Raw cases pass, because the v1.4.1 Raw `openSubsegment()` does not change the current segment. The not-opted-in, NoOp and lookup-throws cases pass
      - `endpoint-coldstart-integration-tests.jest.mjs`: the updated per-call case fails (`captureOperation` is not called)
    - Record the failing names. If no Powertools case in file D fails, stop and report: the test does not reproduce the defect
    - _Requirements: 10.3, 10.4_
  - [x] 6.4 Change `src/lib/dao-cache.js`
    - Add `const { runTracedOperation } = require("./utils/TracingProvider.js");` after the `TimeUtils` require (`:45`) (design.md F7)
    - `CacheData.read()` (`:783-851`): follow design.md "`src/lib/dao-cache.js`". Keep the outer `new Promise(async (resolve) => …)`, `cache` and `startTime`. Replace `let subsegment = null;` and the open block with one `provider` lookup in a `try { … } catch { }`. Move the existing `try` body, `catch` and the metrics part of `finally` unchanged into the callback passed to `runTracedOperation(provider, "cache-read", async (subsegment) => { … })`. In the `catch`, use the `provider` from the start instead of a second lookup, guarded by `provider && subsegment` and its `try { … } catch { }`. Remove the close block. Call `resolve(cache)` after `await runTracedOperation(…)` returns
    - `CacheData.write()` (`:893-1033`): the same shape with `"cache-write"`. `cacheData` and `taskList` stay where they are. The callback holds the existing `try` body (`:914-999`), the `catch` (`:1000-1011`) and the `finally` up to the write-latency metric (`:1012-1023`), including `await Promise.all(taskList)`. Call `resolve(cacheData)` after `runTracedOperation()` returns
    - Neither method may call `openSubsegment()`, `closeSubsegment()` or `setSegment()`
    - Run `git diff src/lib/dao-cache.js` and confirm the moved lines differ only in indentation, the `provider` lookup, the `addError` guard and the removed open and close blocks
    - _Requirements: 6.1 to 6.7_
  - [x] 6.5 Change `src/lib/dao-endpoint.js`
    - Add `const { runTracedOperation } = require("./utils/TracingProvider.js");` after the `ApiRequest` require (`:57`)
    - `Endpoint.send()` (`:290-377`): follow design.md "`src/lib/dao-endpoint.js`". Keep `startTime` before the lookup. Move the existing `try` body (with the JSON-parse block and its `catch (error)`), `catch` and the metrics part of `finally` unchanged into an arrow-function callback passed to `runTracedOperation(provider, "endpoint-request", async (subsegment) => { … })`, so `this` stays the `Endpoint` instance. Use the `provider` from the start in the `addError` guard. Remove the open and close blocks. `return this.response;` stays after the `if`
    - Do not call `openSubsegment()`, `closeSubsegment()` or `setSegment()`
    - Run `git diff src/lib/dao-endpoint.js` and confirm the same limits as task 6.4
    - _Requirements: 6.1 to 6.7_
  - [x] 6.6 Run the call-site tests (green)
    - Run file D and `endpoint-coldstart-integration-tests.jest.mjs` alone. **EXPECTED OUTCOME:** every test passes
    - Run `test/cache/` and `test/endpoint/` with the direct Jest command and `timeout 300`, then `test/powertools/` as a directory. **EXPECTED OUTCOME:** every test passes, or only failures recorded in task 2.2. Run the process check
    - _Requirements: 6.6, 10.3, 10.4, 10.5, 14.1_

- [x] 7. Checkpoint: code and tests complete
  - _Requirements: 6.2, 6.3, 11.1 to 11.4, 14.1_
  - [x] 7.1 Run each new and changed test file alone
    - Files A, B, C and D, `endpoint-coldstart-integration-tests.jest.mjs` and `helpers-tests.jest.mjs`, each with the direct Jest command. **EXPECTED OUTCOME:** each passes
    - _Requirements: 14.1_
  - [x] 7.2 Review the source diff and the public surface
    - `git diff --stat -- src/ types/` shows only `src/lib/utils/TracingProvider.js`, `src/lib/dao-cache.js` and `src/lib/dao-endpoint.js`
    - `git diff -- src/index.js src/lib/tools/ types/ docs/ package.json package-lock.json jest.config.mjs` is empty
    - `grep -n "openSubsegment\|closeSubsegment\|setSegment" src/lib/dao-cache.js src/lib/dao-endpoint.js` finds nothing (Requirement 6.3)
    - `grep -n "runTracedOperation(" src/lib/dao-cache.js src/lib/dao-endpoint.js` shows exactly three calls, with the literals `"cache-read"`, `"cache-write"` and `"endpoint-request"` (Requirement 6.2, SEC-REQ-6.2-SEM-532-1)
    - `grep -n "addAnnotation\|addMetadata" src/lib/utils/TracingProvider.js` shows no new call inside `captureOperation()`, `captureInSubsegment()` or `runTracedOperation()` (SEC-BASELINE-1)
    - If a check fails, stop and report it
    - _Requirements: 6.2, 6.3, 11.1, 11.2, 11.4, SEC-BASELINE-1_
  - [x] 7.3 Check the test rules in the new and changed files
    - `grep -n "seed\|Math.random\|\.filter(" test/powertools/property/capture-operation-property-tests.jest.mjs` finds no `seed` option, no `Math.random()` and no generator filter
    - `grep -n "execSync\|execFile\|spawn\|npm test" test/powertools/helpers/overlap-harness.mjs` and the four new test files find nothing
    - Each new test file restores the environment and mocks in `afterEach`, and each file that loads the real SDK asserts that the `SegmentEmitter.send` spy has no calls
    - _Requirements: 9.2, 9.3, 9.6, 10.7_
  - [x] 7.4 Check for stray processes
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - _Requirements: 14.5_

- [x] 8. Documentation and JSDoc
  - _Requirements: 2.1, 8.5, 11.3, 11.4, 11.6, 14.2_
  - [x] 8.1 Check the JSDoc against the code
    - `captureOperation()` on the three providers, `runTracedOperation()`, `createOnceRunner()` and `captureInSubsegment()`: description, `@private`, `@param` names matching the signatures exactly, `@returns`, and an `@example` that uses only these functions
    - `openSubsegment()` and `closeSubsegment()` on the three providers carry the paragraph of design.md "Retained methods". The Powertools `closeSubsegment()` no longer says it restores the parent segment
    - `TestHarness.getInternals()` `@returns` lists `createOnceRunner` and `captureInSubsegment`. The module JSDoc has the new paragraph
    - The JSDoc of `CacheData.read()`, `CacheData.write()` and `Endpoint.send()` is unchanged
    - _Requirements: 2.1, 8.5, 11.6_
  - [x] 8.2 Confirm the user documentation needs no change
    - Read `docs/features/tools/powertools-integration.md:326-331` and confirm it still describes `cache-read`, `cache-write` and `endpoint-request` as wrapping the cache lookups and HTTP requests (design.md F11)
    - Run `grep -rn "openSubsegment\|closeSubsegment\|setSegment\|captureOperation" README.md docs/`. **EXPECTED OUTCOME:** no hit. If a page describes the Retained methods or the old current-segment behavior, stop and ask the user whether to edit it, because Requirement 11.3 keeps `docs/` unchanged
    - _Requirements: 11.3, 11.4_
  - [x] 8.3 Run the documentation tests and the audit
    - Run `<clean-env> timeout 600s npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`. **EXPECTED OUTCOME:** every test passes, and the audit reports no new finding for the three changed source files. Run the process check
    - _Requirements: 14.2_

- [x] 9. Validation
  - _Requirements: 14.1 to 14.7_
  - [x] 9.1 Check for stray processes before the runs
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - _Requirements: 14.5_
  - [x] 9.2 Run the Powertools tests
    - Run `<clean-env> timeout 600s npm test -- test/powertools/`. **EXPECTED OUTCOME:** every test passes, including files A to D
    - _Requirements: 14.1_
  - [x] 9.3 Run the documentation tests and the audit
    - Run `<clean-env> timeout 600s npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`. **EXPECTED OUTCOME:** both pass
    - _Requirements: 14.2_
  - [x] 9.4 Compare the lint result with the baseline
    - Run the command and the summary of task 2.1, writing to `/tmp/tracer-281-eslint-after.json`
    - **EXPECTED OUTCOME:** the counts per file and rule equal the baseline of task 2.1: 27 errors, 0 warnings. Line numbers may differ. A new finding is fixed in the new code; none of the 27 baseline findings is fixed in this change
    - _Requirements: 14.3_
  - [x] 9.5 Run the full suite
    - Run `<clean-env> timeout 1200s npm test`. **EXPECTED OUTCOME:** exit code 0. Record the suite and test counts in the completion notes
    - _Requirements: 14.4_
  - [x] 9.6 Handle a failure, if any
    - If task 9.2, 9.3 or 9.5 failed, check whether the failure is pre-existing: run `git stash push -- src/lib/utils/TracingProvider.js src/lib/dao-cache.js src/lib/dao-endpoint.js test/powertools/helpers/mock-powertools.mjs test/powertools/integration/endpoint-coldstart-integration-tests.jest.mjs`, run only the failing file with the direct Jest command, then `git stash pop`, and confirm with `git status --short` that every change is back
    - A failure that also happens with the changes stashed is pre-existing. Report it to the user under "Handling Pre-Existing Failures" in `.kiro/steering/test-requirements.md`; do not edit the steering file or work around the failure without the user's agreement
    - A failure that happens only with the changes is caused by this spec. Find the cause and fix the code or the test, then repeat task 9 from 9.1
    - If nothing failed, record "no failure" in the completion notes
    - _Requirements: 14.6, 14.7_
  - [x] 9.7 Check for stray processes after the runs
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - _Requirements: 14.5_
  - [x] 9.8 Check the changed paths
    - Run `git status --short` and `git diff --stat`
    - **EXPECTED OUTCOME:** the only changes are the files of design.md "Files changed", without `CHANGELOG.md` yet: the three source files, `mock-powertools.mjs`, `endpoint-coldstart-integration-tests.jest.mjs`, the new `overlap-harness.mjs`, the four new test files and this spec's `tasks.md`
    - If a check fails, stop and report it; do not start task 11
    - _Requirements: 11.1 to 11.4, 14.7_

- [x] 10. **Optional, user-run, does not block the v1.4.2 release.** In a test-stage function with Active tracing, `@aws-lambda-powertools/tracer` installed and `CACHE_DATA_POWERTOOLS=true`, run two `CacheableDataAccess.getData()` calls under `Promise.all` in one invocation. In the X-Ray trace, record the parent of each `cache-read` subsegment and where each one's DynamoDB subsegments appear. Expected: both `cache-read` subsegments under the handler segment, each with its own DynamoDB subsegment inside. The automated tests in `test/powertools/` are the release gate. Result: **Passed**, script run `a5fee056` on 2026-12-22 by Chad Kluck (us-east-2, nodejs22.x, x86_64, commit `0f485af`, `@aws-lambda-powertools/tracer` 2.37.0). T1, T2 and T3 passed. In every sampled trace, each `cache-read`, `cache-write` and `endpoint-request` subsegment is a child of the expected parent (the handler subsegment in T1, the Lambda function segment in T2), and each `cache-read` and `cache-write` holds its own DynamoDB subsegment tree. T3 created no package subsegment. Details are in [VERIFICATION.md](VERIFICATION.md). Run `e1f7c3b0` is not counted (see task 10.4)
  - **The agent must not mark task 10 complete, must not run it against live AWS infrastructure, must not call any `aws` command for it, and must not fill in the result.** Task 11 does not wait for it. Lambda Managed Instances is out of scope (D4)
  - _Requirements: 12.1 to 12.4_
  - [x] 10.1 Automation for the check (agent work, added at the user's request after task 11)
    - `scripts/verify-tracer-concurrency.mjs` and `scripts/lib/verify-tracer-concurrency/` build the package from the working tree, create a throwaway role and function `cachedata-verify-tracer-<runId>` with Active tracing, run conditions T1 to T3 (two parallel `getData()` calls per invocation, with and without a handler subsegment, and not opted in), read each sampled trace with `aws xray batch-get-traces`, write a report, and delete what they created. It follows `1-4-2-powertools-metrics-one-emf-document-is-written` tasks 10 and 11
    - `scripts/lib/verify-live/` gained three opt-in suite settings (`tracingMode`, `extraPolicyArns`, `build.versionPackage`). The ColdStart and batching scripts print the same `--help`, `--dry-run` and cleanup plan as before
    - Tests: `test/scripts/verify-tracer-concurrency/` (trace parser, evaluators with the v1.4.1 defect shape as a failing input, support modules, and a handler integration test that runs the real handler with the X-Ray SDK in Lambda mode and the network blocked) and `test/scripts/verify-live/tracing-and-policy-options-tests.jest.mjs`
    - [VERIFICATION.md](VERIFICATION.md) holds the tester's instructions. The shared procedure is in `docs/technical/live-verification.md`
    - The agent ran the script only with `--help` and `--dry-run` and called no `aws` command
  - [x] 10.2 Hand over to the tester
    - Command: `node scripts/verify-tracer-concurrency.mjs --region <region> --profile <profile>`, about 10 to 20 minutes, a few cents or less. Instructions and permissions: [VERIFICATION.md](VERIFICATION.md)
  - [x] 10.3 TESTER: run the command and record the results (the agent must not mark this item complete)
    - Done: run `a5fee056` by Chad Kluck, Passed. Results recorded in [VERIFICATION.md](VERIFICATION.md), and items 10 and 10.3 marked complete, by the agent at the tester's explicit request
    - Follow "How to run" in [VERIFICATION.md](VERIFICATION.md) in an AWS account that is not production, paste the report's blocks, set the Status line, and fill in the Result of task 10
    - If the script stops midway, run `node scripts/verify-tracer-concurrency.mjs --cleanup <runId> --region <region>`
    - Run `e1f7c3b0` does not count. It failed `dynamodb-inside` because of the evaluator defect that task 10.4 corrects. Use a new run made after task 10.4
  - [x] 10.4 Correct the `dynamodb-inside` evaluator (agent work, after run `e1f7c3b0`)
    - Cause: `analyzeTrace()` in `scripts/lib/verify-tracer-concurrency/traces.mjs` required every node named `DynamoDB` to be a direct child of a `cache-read` or `cache-write`. In the live trace, X-Ray adds an inferred `AWS::DynamoDB::Table` segment named `DynamoDB` under each SDK `DynamoDB` subsegment, so the check reported 4 stray nodes per invocation in T1 and T2. The trace trees of that run have the expected shape, and every other check passed
    - Fix: each DynamoDB node now belongs to its nearest package-operation ancestor, found by a parent walk that stops on a loop. It passes only when that ancestor is a `cache-read` or `cache-write`. `strayDynamo` entries gained `ownerId` and `ownerName`, and the `dynamodb-inside` detail names the owning `endpoint-request` or says that no cache operation is above the node
    - Tests: the sample trace now has the two-level DynamoDB tree of the live run. New cases cover both levels assigned to one cache operation, a DynamoDB tree under an `endpoint-request` or the handler, a parent loop, the outer operation of the v1.4.1 nested shape reported as holding none, and `isTraceComplete()` with the two-level tree. Applied to the new sample trace, the old rule reports 4 stray nodes, the same count as the live failure. `test/scripts/verify-tracer-concurrency/` passes (73 tests), and the full suite passes (334 suites, 7007 tests, exit 0)
    - No change to `src/`, the public API or `CHANGELOG.md`. The agent ran no `aws` command

- [x] 11. Update CHANGELOG.md (final task)
  - Preconditions: tasks 1 to 9 are complete, and tasks 9.2 to 9.5 passed
  - _Requirements: 13.1 to 13.8_
  - [x] 11.1 Repeat the version lookup
    - Read `version` from `package.json` and find the heading that starts with `## v1.4.2 ` in `CHANGELOG.md`, following `.kiro/steering/changelog-convention-package.md`. Do not carry over the result of task 1
    - **EXPECTED OUTCOME:** `package.json` says `1.4.2` and `## v1.4.2 (unreleased)` exists once, with no other `(unreleased)` heading. If `package.json` is not `1.4.2`, the heading is dated, there is more than one `(unreleased)` heading, or the `(unreleased)` version differs from `package.json`, stop and ask the user
    - _Requirements: 13.1_
  - [x] 11.2 Confirm the link targets
    - Confirm `.kiro/specs/1-4-2-powertools-tracer-concurrent-cache-and-endpoint/` exists, and read `bugs.url` from `package.json`. **EXPECTED OUTCOME:** the issues URL is `https://github.com/63klabs/cache-data/issues`, so the issue link is `https://github.com/63klabs/cache-data/issues/281`. If `bugs.url` differs, use its form and report the difference to the user
    - _Requirements: 13.7_
  - [x] 11.3 Add the entry under `### Fixed`
    - In `## v1.4.2 (unreleased)`, add the entry of design.md "CHANGELOG plan" verbatim, on one line, directly after the entry that starts `**A 256-character metrics namespace turns metrics off**`
    - If `### Fixed` is absent, create it after `### Security` and before any later category. If the anchor entry is absent, add the entry at the end of the Powertools entries under `### Fixed` and report the placement to the user
    - Title: `Powertools Tracer concurrent cache and endpoint subsegments have the correct parent`. The entry ends with `[Spec: 1-4-2-powertools-tracer-concurrent-cache-and-endpoint](.kiro/specs/1-4-2-powertools-tracer-concurrent-cache-and-endpoint/) addresses [#281](https://github.com/63klabs/cache-data/issues/281)`
    - Do not write a release date, change intro prose, edit another entry or touch a dated section
    - _Requirements: 13.2 to 13.8_
  - [x] 11.4 Review the CHANGELOG diff
    - Run `git diff CHANGELOG.md`. **EXPECTED OUTCOME:** one added line under `### Fixed` in `## v1.4.2 (unreleased)`, and no other change
    - Check the entry against the "Before finishing" list of `.kiro/steering/changelog-convention-package.md`
    - _Requirements: 13.2, 13.8_
  - [x] 11.5 Final check and report
    - Run `git status --short`. **EXPECTED OUTCOME:** the paths of task 9.8 plus `CHANGELOG.md`
    - Report to the user: the red and green results of tasks 4.4, 5.6, 6.3 and 6.6, the lint comparison of task 9.4, the suite counts of task 9.5, any pre-existing failure from task 9.6, and that task 10 is left for the user
    - Do not commit. When the user asks for a commit, stage only the paths of task 9.8 and `CHANGELOG.md`
    - _Requirements: 13.1, 14.7_

## Notes

### Requirement to task map

| Requirement | Tasks |
|---|---|
| 1. Version and release checks | 1.1 to 1.4, 11.1 |
| 2. Operation method on all providers | 4.1, 4.2, 5.1, 5.2, 8.1 |
| 3. The operation runs exactly once | 4.1, 4.3, 5.1, 5.3, 6.1 |
| 4. Powertools Tracer provider behavior | 4.1, 4.2, 5.2 |
| 5. Raw X-Ray provider behavior | 4.1, 4.2, 5.2 |
| 6. Call sites use the Operation method | 6.1, 6.4, 6.5, 6.6, 7.2 |
| 7. Trace tree correctness under concurrency | 4.2, 4.3, 5.1, 6.1 |
| 8. Retained methods do not change the current segment | 4.2, 5.4, 5.6, 8.1 |
| 9. Concurrency and property tests with the real libraries | 2.3, 3.1, 4.2, 4.3, 4.4, 7.3 |
| 10. Unit and call-site tests | 3.2, 4.1, 6.1, 6.2, 6.3, 6.6 |
| 11. Documentation and compatibility | 5.2, 7.2, 8.1, 8.2 |
| 12. Optional test-stage verification | 10 |
| 13. CHANGELOG entry | 11.1 to 11.5 |
| 14. Validation before commit | 2.1, 2.2, 7.4, 8.3, 9.1 to 9.8, 11.5 |
| SEC-BASELINE-1 | 4.1, 5.2, 7.2 |

### Decision to task map

| Decision | Tasks |
|---|---|
| D1 (Operation method through `captureAsyncFunc()`, call sites moved to it) | 5.1, 5.2, 6.4, 6.5 |
| D2 (same method on the Raw X-Ray provider; docs page unchanged) | 5.2, 8.2 |
| D3 (keep the Retained methods without `setSegment()`, document their limits) | 5.4, 8.1 |
| D4 (automated tests are the release gate; optional test-stage check; Lambda Managed Instances out of scope) | 4.2, 4.3, 6.1, 10 |

### Related documentation

- [requirements.md](requirements.md) - the 14 requirements and the security constraints
- [design.md](design.md) - findings F1 to F11, code sketches, correctness properties, test files A to D and the CHANGELOG plan
- [PLAN.md](PLAN.md) - the locked plan and decisions D1 to D4
- [ISSUE.md](ISSUE.md) - the original report, [#281](https://github.com/63klabs/cache-data/issues/281)
