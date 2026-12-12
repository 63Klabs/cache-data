# Implementation Plan

## Overview

Ordering follows [design.md](design.md). This spec deletes two `headers: res.headers` properties from the Response handler of `src/lib/tools/ApiRequest.class.js`, adds one Jest test file and one non-Jest child fixture, updates `docs/features/tools/api-request-xray.md`, adds one CHANGELOG Security entry and closes GitHub issue #279. The tests are written first and run red against the unchanged source, so they prove they catch the defect (Requirement 6.16).

- **Task 1 records baselines** before anything changes.
- **Task 2 adds the fixture and the test file** and runs them against the unchanged source. They must fail where the trace response data is asserted.
- **Task 3 changes the source** and runs the new and related tests green.
- **Task 4 is a checkpoint:** the type test, the full suite, three `FC_SEED` runs and a process check.
- **Task 5 writes the documentation** and runs the documentation tests.
- **Task 6 is the CHANGELOG, the final check and the issue closure.** The CHANGELOG is the last task of this spec (AGENTS.md 7.2), so the final hygiene checks and the `gh` steps sit inside it.

**Test execution:** use `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js <path>` for one file, `timeout 300` for several files or a directory, and `timeout 900 npm test` for the suite. Never write a test that runs `npm test` or Jest. Check for stray processes with `ps aux | grep -E "jest|xray" | grep -v grep` before and after every run.

**Probes:** run a throwaway probe as one plain `node` command from the repository root. `src/lib/tools/*.js` is CommonJS. Write no probe file into the working tree. Use made-up values only, such as `EXAMPLE-not-a-real-session-0123456789`, and fake hosts only.

**Linting:** the repository is not lint-clean (Jest globals are undeclared in `eslint.config.js`), so `npm run lint:ci` can fail for reasons outside this spec. Lint only the files this spec touches, with `npx eslint <files>`, and compare against the baseline from task 1.2. Import `describe`, `it`, `expect`, `jest`, `beforeAll` and `afterEach` from `@jest/globals` in the new test file. Ignore the `MODULE_TYPELESS_PACKAGE_JSON` warning, and do not add `"type": "module"` to `package.json`.

**No AWS access:** no task calls AWS, contacts a network host or deploys anything. No task changes `package.json` or `package-lock.json`.

**Constraints that come from existing standards:**

- The test file starts child processes only through `execFileSync(process.execPath, [fixturePath, JSON.stringify(input)], options)`. It never runs `npm test`, Jest or a shell (Requirement 6.11, `test-execution-monitoring.md` Rules 1 and 2).
- Each child has a 10-second timeout; each test has at most a 120-second timeout (Requirement 6.11, Rule 5).
- The property test uses `numRuns: 3`, no `seed` option, and a generator that builds unique keys directly with no `.filter()` on the asserted predicate (Requirement 6.10, Rule 6).
- The fixture ends in `.cjs`, so the `testMatch` pattern `**/test/**/*.jest.mjs` does not collect it (Requirement 6.12).
- Do not edit any existing test file. If an existing test in `test/request/` or `test/tools/` fails, stop and report it to the user; do not edit or skip it (Requirement 6.15).
- Do not change any line of `ApiRequest.class.js` other than the two `response` literals in the `res.on("end", ...)` callback of `_httpGetExecute()`. Do not change `AWS.classes.js`, `src/index.js`, `src/lib/tools/index.js`, `types/` or any redirect, 304, DEBUG, retry or pagination code (Requirements 3.7, 4.4, 5.1 to 5.5).
- Do not call `sanitize()`, add a header list, add an option, an environment variable, a TestHarness or a production conditional (Requirements 1.4, 5.2).
- Edit source files by searching for text, not by line number.
- Tabs for indentation, double quotes, semicolons (AGENTS.md 4.1).
- Do not commit, tag, publish or push without explicit instruction. Open no GitHub issue. Close no issue other than #279.

## Tasks

- [x] 1. Record the baselines (BEFORE any change)
  - [x] 1.1 Record the suite baseline
    - Run `ps aux | grep -E "jest|xray" | grep -v grep` (expect nothing), then `timeout 900 npm test` on the unchanged tree
    - Record the pass and fail counts and every failing test in this task's completion notes. A failure here is pre-existing; leave it for the checkpoint in task 4
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/request/api-request-xray-tests.jest.mjs test/request/property/api-request-xray-property-tests.jest.mjs test/tools/aws-xray-load-tests.jest.mjs`. Record the counts. **EXPECTED OUTCOME:** every test passes
    - `git status` shows only the untracked files of this spec directory
    - _Requirements: 6.15, 10.1, 10.6_
  - [x] 1.2 Record the lint baseline
    - Run `npx eslint src/lib/tools/ApiRequest.class.js`
    - Record the error and warning counts. Task 3.3 compares against them
    - _Requirements: 10.1_
  - [x] 1.3 Confirm the current behavior and the test seam
    - Search `ApiRequest.class.js` for `headers: res.headers`. **EXPECTED OUTCOME:** exactly two matches, both inside the `res.on('end', ...)` callback of `_httpGetExecute()`, one in the `addMetadata('http', ...)` argument and one in the `xRaySegment.http` assignment, as design.md "Current flow" shows. If there are more or fewer matches, or they are elsewhere, stop and report it to the user
    - Confirm that `ApiRequest.class.js` loads `https` with `require('https')` and calls `https.request(...)`, and that it destructures `AWSXRay` from `./AWS.classes.js` at load time. If either differs, stop and report it, because the fixture design depends on both
    - With one `node -e` command and `CACHE_DATA_AWS_X_RAY_ON=true` set only for that command, `require("./src/lib/tools/AWS.classes.js")` and print whether `AWSXRay` is non-null and has a `captureAsyncFunc` function. **EXPECTED OUTCOME:** both true. If not, stop and report it
    - Search JSDoc in `ApiRequest.class.js` and `docs/` for any statement that response headers are traced. Record the result in the completion notes. Task 5 corrects any statement found (Requirements 7.6, 7.9)
    - _Requirements: 1.1, 2.1, 6.1, 7.6, 7.9_

- [x] 2. Add the fixture and the tests (red)
  - **Do not edit any file under `src/`, `types/` or `docs/` in this task**
  - [x] 2.1 Write the trace fixture
    - Create `test/request/fixtures/api-request-xray-trace-fixture.cjs` as design.md "Trace fixture" describes
    - Read the JSON input `{ statusCode, headers, path }` from `process.argv[2]`
    - Require `AWS.classes.js` first. If `AWSXRay` is null, print a `RESULT:` line with a serializable load error and exit
    - Replace `AWSXRay.captureAsyncFunc` with an async mock that increments `captureAsyncFuncCalls`, passes the mock Subsegment to the callback and awaits its result
    - Replace `https.request` with an in-memory implementation: it calls the response callback with an object holding the supplied `statusCode`, the supplied `headers` object and `on("data")` / `on("end")` registrations that deliver a fixed body; the request object implements `on`, `write`, `end` and `destroy`. No socket, DNS lookup, timer or real endpoint
    - Only after both replacements, load `ApiRequest` through `src/lib/tools/index.js`, build an ordinary GET for a fixed fake host and the supplied path, and await `send()`
    - The mock Subsegment records `addAnnotation`, `addMetadata`, `addError` (as `{ name, message }`), `addErrorFlag`, `addFaultFlag` and `close` in call order, and has an ordinary writable `http` property
    - Print exactly one line: `RESULT:` followed by JSON with `captureAsyncFuncCalls`, `calls`, `http` and `callerResponse`. Catch any error and report it in the same line shape
    - Start the file with a comment stating that it is a child fixture, not a Jest test, and that it must not run Jest or `npm test`
    - _Requirements: 6.1 to 6.4, 6.12, 6.14_
  - [x] 2.2 Probe the fixture by hand
    - From the repository root, with an environment that sets only `CACHE_DATA_AWS_X_RAY_ON=true` on top of a minimal `PATH`, run `node test/request/fixtures/api-request-xray-trace-fixture.cjs '{"statusCode":200,"headers":{"content-type":"application/json"},"path":"/resource"}'`
    - **EXPECTED OUTCOME:** one `RESULT:` line; `captureAsyncFuncCalls` is greater than 0; `calls` contains an `addMetadata` call named `"http"`; `http.response` holds `status` and, on the unchanged source, `headers`. If the call count is 0 or the metadata call is missing, fix the fixture before continuing
    - _Requirements: 6.2, 6.3_
  - [x] 2.3 Write the test file
    - Create `test/request/api-request-xray-trace-tests.jest.mjs` with the local runner of design.md "Parent test runner": fixture path from `import.meta.url`, `cwd` at the repository root, `encoding: "utf8"`, piped stdio, a bounded `maxBuffer`, a 10-second child timeout and a 120-second test-timeout constant
    - Build the child environment from `process.env` after removing every key that begins `AWS`, `POWERTOOLS`, `XRAY` or `X_RAY`, plus `CacheData_AWSXRayOn`, `CACHE_DATA_AWS_X_RAY_ON` and `_X_AMZN_TRACE_ID`; then set only `CACHE_DATA_AWS_X_RAY_ON: "true"`. Do not change the parent's `process.env`
    - Parse the last stdout line that begins `RESULT:`. Fail on a non-zero exit, a missing result, a reported load error or `captureAsyncFuncCalls` of 0
    - Build the trace projection from `calls` and `http` only. Never serialize `callerResponse` into a trace-data assertion
    - Add the seven deterministic cases of design.md "Deterministic examples": 200 sensitive-labelled plus `content-type`; 200 harmless only (projection equal to the sensitive case); 404; 503; query string with a fake secret; `{}`; string-array values. Locate the metadata call by its name `"http"`, not by index
    - Add the property of design.md "Property: trace data is independent of response headers" with `fc.asyncProperty`, header names from lowercase letters, digits and hyphens, values that are bounded printable strings or bounded string arrays, unique keys built by construction, `numRuns: 3`, and no `seed` option. Compare each projection to a fixed-baseline projection and check that `callerResponse.headers` equals the generated map
    - Add `afterEach(() => { jest.restoreAllMocks(); })`
    - Start the file with a documentation comment: purpose, why a fresh child process is needed, setup, teardown, related tests (`test/request/api-request-xray-tests.jest.mjs`, `test/tools/aws-xray-load-tests.jest.mjs`) and the limit that `FC_SEED` seeds the generator in the parent, not code in the child
    - Use fake values only for every header, secret and host
    - _Requirements: 1.1 to 1.5, 2.1 to 2.4, 3.1 to 3.4, 4.1, 4.3, 6.1 to 6.14_
  - [x] 2.4 Run the test file against the unchanged source
    - Run `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js test/request/api-request-xray-trace-tests.jest.mjs`
    - **EXPECTED OUTCOME:** every test that asserts a trace response object equals `{ status }`, or that the trace projection is independent of the headers, fails, and the failure output shows `headers` in the `addMetadata("http", ...)` argument and in `http.response`. Assertions on `captureAsyncFuncCalls`, request URLs, the absent query value, error and fault flags, error messages and caller headers pass
    - If a test fails for any other reason, or a trace-response assertion passes, fix the test or fixture, not the source, and run again
    - Record the failing test names in the completion notes
    - Check `ps aux | grep -E "jest|xray" | grep -v grep` shows nothing
    - _Requirements: 6.16, 10.3, 10.5_

- [x] 3. Change the source (green)
  - [x] 3.1 Remove the response headers from both trace objects
    - In `src/lib/tools/ApiRequest.class.js`, inside the `res.on('end', ...)` callback of `_httpGetExecute()`, change both `response: { status: res.statusCode, headers: res.headers }` literals to `response: { status: res.statusCode }`, as design.md "Response-handler data minimization" shows
    - Review the diff with `git diff src/lib/tools/ApiRequest.class.js`: exactly two removed `headers: res.headers` lines and the trailing commas they require, nothing else. The DEBUG call and the `responseFormat(..., res.headers, body)` call are unchanged
    - Search the file for `res.headers`. **EXPECTED OUTCOME:** it remains only in the DEBUG call, the `responseFormat()` arguments and the redirect and 304 paths that already used it
    - _Requirements: 1.1 to 1.4, 2.1 to 2.3, 2.5, 3.1 to 3.7, 4.1 to 4.5, 5.1 to 5.5_
  - [x] 3.2 Run the new and related tests
    - Run the new test file alone. **EXPECTED OUTCOME:** every test passes, in under 30 seconds
    - Run the three files of task 1.1. **EXPECTED OUTCOME:** every test passes with the task 1.1 counts
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/request`. **EXPECTED OUTCOME:** every test passes, or only failures recorded in task 1.1
    - If an existing test fails, stop and report it to the user
    - _Requirements: 6.14, 6.15, 10.3_
  - [x] 3.3 Lint the changed files
    - Run `npx eslint src/lib/tools/ApiRequest.class.js test/request/api-request-xray-trace-tests.jest.mjs test/request/fixtures/api-request-xray-trace-fixture.cjs`
    - **EXPECTED OUTCOME:** no new error or warning in `ApiRequest.class.js` compared with task 1.2. Fix any error in the new files other than undeclared Jest globals
    - _Requirements: 10.1_

- [ ] 4. Checkpoint: code and tests complete
  - [x] 4.1 Run the type test
    - Run `npm run test:types`. **EXPECTED OUTCOME:** exit code 0
    - _Requirements: 5.1, 10.2_
  - [-] 4.2 Run the full suite
    - Run `timeout 900 npm test`. **EXPECTED OUTCOME:** exit code 0, or only the pre-existing failures recorded in task 1.1
    - If a failure is new, find the cause and fix it. If it is in an existing test, stop and report it to the user
    - _Requirements: 6.15, 10.1_
  - [~] 4.3 Run the property test under three seeds
    - Run the new test file alone three times, with `FC_SEED=1`, `FC_SEED=271828` and `FC_SEED=1171791119`, using the direct Jest command
    - **EXPECTED OUTCOME:** all three runs pass. Record the seeds in the completion notes
    - _Requirements: 6.10, 10.4_
  - [~] 4.4 Check for stray processes
    - Run `ps aux | grep -E "jest|xray" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - _Requirements: 10.5_

- [ ] 5. Write the documentation
  - [~] 5.1 Update the X-Ray guide
    - In `docs/features/tools/api-request-xray.md`, "X-Ray in ApiRequest", change the **Response metadata** bullet to say that package-created response trace data records the status code and does not include upstream response headers, and that `ApiRequest.send()` still returns those headers to the application
    - In "Metadata", after the opening sentence and before "Configuration Metadata", add the response-data paragraph and the `> **Important**:` security note of design.md "Documentation design": `note`, `request_note`, the host and path, and retry and pagination configuration are written to traces as given; applications must not put credentials, session values or personal data in them; the package does not filter them; data captured on its own by the AWS X-Ray SDK or the Powertools Tracer is outside `ApiRequest` control
    - Do not describe what the SDK or Powertools capture, a header allowlist, a masking option or a response-header example
    - Correct any statement recorded in task 1.3. Change no other file under `docs/` unless task 1.3 found a wrong statement there
    - Review the diff: headings, section order and examples are unchanged
    - _Requirements: 7.1 to 7.7, 7.9_
  - [~] 5.2 Run the documentation tests
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/documentation/`. **EXPECTED OUTCOME:** every test passes, or only failures recorded in task 1.1
    - Run `node scripts/audit-documentation.mjs` and confirm it reports no new problem for `ApiRequest.class.js` or `api-request-xray.md`
    - _Requirements: 7.8_

- [ ] 6. Update CHANGELOG.md, finish and close the issue
  - [~] 6.1 Repeat the version lookup
    - Read `version` from `package.json` and find the heading that starts with `## v<version> ` in `CHANGELOG.md`, following `.kiro/steering/changelog-convention-package.md`
    - **EXPECTED OUTCOME:** `package.json` says `1.4.2` and `## v1.4.2 (unreleased)` exists once. If the heading is dated or missing, if there is more than one `(unreleased)` heading, or if the version differs, stop and ask the user
    - _Requirements: 8.1, 8.2_
  - [~] 6.2 Add the entry
    - Under `## v1.4.2 (unreleased)`, `### Security`, add one entry after the last existing entry of that section and its sub-bullets
    - The entry states that `ApiRequest` no longer adds upstream response headers to its X-Ray metadata or to the HTTP data of its subsegment; the response status is kept; the response returned to the application is unchanged; traces written by v1.1.4 through v1.4.1 with X-Ray enabled may contain response-header values, so upgrade and review the retention and access of those traces; data captured by the X-Ray SDK or the Powertools Tracer is not changed
    - End it with `[Spec: 1-4-2-apirequest-adds-unsanitized-upstream-response](.kiro/specs/1-4-2-apirequest-adds-unsanitized-upstream-response/) addresses [#279](https://github.com/63klabs/cache-data/issues/279)`, using the issues URL from `bugs.url` in `package.json`
    - Add the sub-bullet `  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.`
    - Check that it holds no header-value example and no reproduction steps
    - Review the diff: only the new entry was added
    - _Requirements: 8.3 to 8.10_
  - [~] 6.3 Final check
    - Run `timeout 900 npm test`. **EXPECTED OUTCOME:** exit code 0, or only the pre-existing failures recorded in task 1.1
    - Run `npm run test:types`. **EXPECTED OUTCOME:** exit code 0
    - Run `ps aux | grep -E "jest|xray" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - Run `git status --short`. **EXPECTED OUTCOME:** changes only in `src/lib/tools/ApiRequest.class.js`, `test/request/api-request-xray-trace-tests.jest.mjs`, `test/request/fixtures/api-request-xray-trace-fixture.cjs`, `docs/features/tools/api-request-xray.md`, `CHANGELOG.md` and this spec directory
    - If any check fails, stop and report it; do not continue to task 6.4
    - _Requirements: 9.1, 10.1, 10.2, 10.5, 10.6_
  - [~] 6.4 Close GitHub issue #279
    - Run `gh issue view 279 --repo 63Klabs/cache-data --json state,title`
    - **EXPECTED OUTCOME:** `state` is `OPEN` and `title` is `ApiRequest adds unsanitized upstream response headers to X-Ray metadata`. If the issue is closed or the title differs, do not comment or close; report the state to the user
    - Run exactly `gh issue close 279 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`
    - If `gh` is not installed, not authenticated, or a command fails, stop and report the error. Do not retry through another tool or API
    - Close, comment on or edit no other issue
    - Report the results to the user. Do not commit
    - _Requirements: 9.1 to 9.7_

## Notes

### Requirement to task map

| Requirement | Tasks |
|---|---|
| 1. Metadata object | 1.3, 2.3, 2.4, 3.1, 3.2 |
| 2. HTTP object | 1.3, 2.3, 2.4, 3.1, 3.2 |
| 3. Request side and rest of trace | 2.3, 3.1, 3.2 |
| 4. Caller response | 2.3, 3.1, 3.2 |
| 5. Public surface | 3.1, 4.1 |
| 6. Tests | 1.1, 1.3, 2.1 to 2.4, 3.2, 4.2, 4.3 |
| 7. Documentation | 1.3, 5.1, 5.2 |
| 8. CHANGELOG | 6.1, 6.2 |
| 9. Close #279 | 6.3, 6.4 |
| 10. Validation | 1.1, 1.2, 2.4, 3.2, 3.3, 4.1 to 4.4, 6.3 |

### Decision to task map

| Decision | Tasks |
|---|---|
| D1 (only package-created trace data) | 3.1, 5.1 |
| D2 (caller response unchanged) | 2.3, 3.1 |
| D3 (isolated direct-X-Ray tests) | 2.1 to 2.4 |
| D4 (PATCH in v1.4.2) | 6.2 |
| D5 (drop all response headers, keep status) | 3.1 |
| D6 (caller-controlled trace data unchanged, warning only) | 3.1, 5.1 |

### Related documentation

- [requirements.md](requirements.md) - the 10 requirements these tasks satisfy
- [design.md](design.md) - the code change, fixture and test design, documentation text and CHANGELOG design
- [PLAN.md](PLAN.md) - the assessment and decisions D1 to D6
- [ISSUE.md](ISSUE.md) - the original report
