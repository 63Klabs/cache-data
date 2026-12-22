# Implementation Plan

## Overview

Ordering follows [design.md](design.md). This spec makes three deletions in `src/lib/tools/AWS.classes.js` (the Target file): the module function `captureHttp()`, the private getter `#XRayOn`, and the unused `error` binding of one `catch` clause in `instrumentClient()`. It adds no test and no CHANGELOG entry, and it closes GitHub issue #292.

- **Task 1 checks the version and the working tree and records baselines** before anything changes.
- **Task 2 makes the three edits** and reviews the diff.
- **Task 3 is the validation checkpoint:** ESLint, `grep`, the diff scope, the documentation tests, the type test and the full suite.
- **Task 4 is the final task:** it repeats the version lookup, records that no CHANGELOG entry is added, and closes #292.

**No test is added and no test is edited (Requirement 7, D3).** The change deletes unreachable private code. Neither deleted member can be reached from outside the module, and no test reads either one. The behavior the file keeps is covered by `test/tools/aws-xray-load-tests.jest.mjs`, `test/tools/aws-xray-diagnostics-tests.jest.mjs` and `test/tools/aws-classes-tests.jest.mjs`. A test that read the source text or ran ESLint would test implementation details, which AGENTS.md section 5.4 advises against. No property-based test is added because the change adds no logic.

**No CHANGELOG entry is added (Requirement 8, D4).** The change has no user-facing effect, and `.kiro/steering/changelog-convention-package.md` keeps internal changes out of the changelog. Task 4.2 confirms this against the version lookup.

**Test execution:** run the documentation tests with `timeout 300 npm test -- test/documentation/` and the suite with `timeout 900 npm test`. Before each of those runs, check for stray processes with `ps aux | grep -E "jest" | grep -v grep` and make sure nothing is running. Never write a test that runs `npm test` or Jest.

**Constraints that come from existing standards:**

- Locate each edit by symbol, not by line number. Line numbers in PLAN.md have already moved once (Requirements 2.1, 3.1, 4.1).
- Search for `#XRayOn` with the `#`. `INFO.AWSXRayOn` is a public, unrelated property and must not be touched.
- Change no file other than the Target file. Specifically leave `src/lib/utils/TracingProvider.js` and its tests, `src/index.js`, `src/lib/tools/index.js`, `types/`, `test/`, `docs/`, `CHANGELOG.md` and `TODO.md` unchanged (Requirements 5, 6, 8.3).
- Leave `initializeXRay()`, the `xrayInitialized` JSDoc, `module.exports` and every other `catch` clause in the Target file unchanged (Requirements 4.4, 5.3, 6.1, 6.2).
- Tabs for indentation, double quotes, semicolons (AGENTS.md 4.1).
- If any check fails, find the cause and fix the code or report to the user. Do not skip, disable or weaken a test or lint rule (Requirement 10.5).
- Do not commit, tag, publish or push without explicit instruction. Close no issue other than #292.

## Tasks

- [x] 1. Check the version and working tree, and record baselines (BEFORE any change)
  - [x] 1.1 Run the version lookup
    - Read `version` from `package.json` and find the heading that starts with `## v1.4.2 ` in `CHANGELOG.md`, following `.kiro/steering/changelog-convention-package.md`. The check is read-only
    - **EXPECTED OUTCOME:** `package.json` says `1.4.2`, `## v1.4.2 (unreleased)` exists once, and no other `(unreleased)` heading exists. If the heading is dated, if there is more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`, stop and ask the user
    - Confirm that this spec directory is still named `1-4-2-remove-the-unused-capturehttp-function-and-xrayon`
    - _Requirements: 1.1, 1.3, 1.4_
  - [x] 1.2 Check the Target file for other work
    - Run `git status --short` and `git log 97addac..HEAD --oneline -- src/lib/tools/AWS.classes.js`
    - **EXPECTED OUTCOME:** `git status` lists only the untracked spec directory, and the `git log` output is empty. If the Target file has uncommitted changes or commits after `97addac`, stop and ask the user
    - _Requirements: 1.2_
  - [x] 1.3 Record the lint and search baselines
    - Run `npx eslint src/lib/tools/AWS.classes.js`. **EXPECTED OUTCOME:** 3 errors: `'error' is defined but never used` in `instrumentClient()`, `'captureHttp' is defined but never used`, and `'#XRayOn' is defined but never used`. If the count or the messages differ, stop and report it to the user
    - Run `grep -rn "#XRayOn" src test types docs`. **EXPECTED OUTCOME:** one hit, the getter definition in the Target file
    - Run `grep -rn "captureHttp" src test types docs` and set aside the hits in `src/lib/utils/TracingProvider.js` and in `test/powertools/unit/tracing-provider-tests.jest.mjs` and `test/powertools/property/error-resilience-property-tests.jest.mjs`. **EXPECTED OUTCOME:** the remaining hits are three, all inside the Module function and its JSDoc in the Target file. If a caller exists anywhere else, stop and report it to the user
    - Record the results in this task's completion notes
    - _Requirements: 2.1, 3.1, 4.1, 10.1_
  - [x] 1.4 Record the suite baseline
    - Run `ps aux | grep -E "jest" | grep -v grep` (expect nothing), then `timeout 900 npm test` on the unchanged tree
    - Record the pass and fail counts and every failing test in this task's completion notes. A failure here is pre-existing; compare against it in task 3.7
    - _Requirements: 10.4_

- [x] 2. Make the three edits
  - **Change only `src/lib/tools/AWS.classes.js` in this task**
  - [x] 2.1 Delete the Module function
    - Find the JSDoc block that opens with "Capture HTTP/HTTPS using the active TracingProvider or direct AWSXRay." and the `function captureHttp() {` below it
    - Delete the whole JSDoc block and the whole function, through its closing `}`, and nothing else
    - The line above must remain the closing `}` of `instrumentClient()`. The line below must remain the `/**` that opens the `AWS` class JSDoc ("AWS Helper Functions - ..."). Leave no blank line behind
    - Keep the "TracingProvider Integration" banner comment, `getTracingProvider()` and `instrumentClient()`
    - _Requirements: 2.1 to 2.4_
  - [x] 2.2 Delete the Getter
    - Find the JSDoc block that contains `@returns {boolean} True if X-Ray is enabled and initialized` and the getter `static get #XRayOn()` directly below it
    - Delete the whole JSDoc block and the whole getter, and nothing else
    - **EXPECTED OUTCOME:** `static #secretsSdk = null;` and its JSDoc block are unchanged and are the last declaration before `constructor() {}`. No JSDoc block ends directly before `constructor() {}`
    - _Requirements: 3.1 to 3.5_
  - [x] 2.3 Drop the Catch binding
    - In `instrumentClient()`, in the `try` around `AWSXRay.captureAWSv3Client(client)`, change `} catch (error) {` to `} catch {`
    - Leave the body, `return client;`, unchanged
    - Do not change the `catch (error)` clauses in `initializeXRay()` and in the `secrets` accessor, which use `error`
    - _Requirements: 4.1 to 4.4_
  - [x] 2.4 Review the diff
    - Run `git diff src/lib/tools/AWS.classes.js`
    - **EXPECTED OUTCOME:** only removed lines for the Module function and its JSDoc, the Getter and its JSDoc, and one changed `catch` line. No added line other than the changed `catch`. No whitespace-only change
    - Run `git diff --stat`. **EXPECTED OUTCOME:** only `src/lib/tools/AWS.classes.js` is listed
    - _Requirements: 2.2, 3.2, 4.2, 4.4, 5.1_

- [x] 3. Checkpoint: validate the change
  - Run these in order. Any failure is investigated, and the code fixed or reported. No test or lint rule is skipped, disabled or weakened
  - [x] 3.1 Lint the Target file
    - Run `npx eslint src/lib/tools/AWS.classes.js`
    - **EXPECTED OUTCOME:** 0 errors (baseline in task 1.3 was 3)
    - _Requirements: 10.1_
  - [x] 3.2 Confirm the removed symbols are gone
    - Run `grep -n "function captureHttp\|#XRayOn\|called during initializeXRay" src/lib/tools/AWS.classes.js`
    - **EXPECTED OUTCOME:** no output and exit code 1
    - Run `grep -n "INFO.AWSXRayOn\|AWSXRayOn" src/lib/tools/AWS.classes.js` and confirm any hit is unchanged from `git show HEAD:src/lib/tools/AWS.classes.js`
    - _Requirements: 2.4, 3.5_
  - [x] 3.3 Confirm the scope of the change
    - Run `git diff --stat` and `git status --short`
    - **EXPECTED OUTCOME:** the only tracked change is `src/lib/tools/AWS.classes.js`, and the only untracked path is this spec directory. `module.exports` of the Target file, `src/index.js`, `src/lib/tools/index.js`, `types/`, `test/`, `docs/`, `src/lib/utils/TracingProvider.js`, `CHANGELOG.md` and `TODO.md` show no change
    - _Requirements: 5.1 to 5.5, 6.1, 8.3_
  - [x] 3.4 Run the focused tests
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/tools/aws-xray-load-tests.jest.mjs test/tools/aws-xray-diagnostics-tests.jest.mjs test/tools/aws-classes-tests.jest.mjs test/powertools/unit/tracing-provider-tests.jest.mjs test/powertools/property/error-resilience-property-tests.jest.mjs`
    - **EXPECTED OUTCOME:** every test passes. The first three cover load-time HTTP patching and `instrumentClient()`; the last two cover the `TracingProvider` `captureHttp()` methods, which stay as they are
    - _Requirements: 5.2, 6.2, 6.3, 10.4_
  - [x] 3.5 Run the documentation tests and the audit
    - Check `ps aux | grep -E "jest" | grep -v grep` shows nothing, then run `timeout 300 npm test -- test/documentation/`. **EXPECTED OUTCOME:** every test passes. This also confirms that no function-matching regex now matches a new JSDoc block before `constructor() {}`
    - Run `node scripts/audit-documentation.mjs`. **EXPECTED OUTCOME:** it passes and reports no new problem for `AWS.classes.js`
    - _Requirements: 3.4, 10.2_
  - [x] 3.6 Run the type test
    - Run `npm run test:types`. **EXPECTED OUTCOME:** exit code 0
    - _Requirements: 6.1, 10.3_
  - [x] 3.7 Run the full suite
    - Check `ps aux | grep -E "jest" | grep -v grep` shows nothing, then run `timeout 900 npm test`
    - **EXPECTED OUTCOME:** exit code 0, with no edits to existing tests. If it fails only on tests recorded in task 1.4, report them to the user and do not continue to task 4. If a failure is new, find the cause and fix the code, or report to the user. Do not edit an existing test to make it pass
    - _Requirements: 10.4, 10.5_
  - [x] 3.8 Check for stray processes
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing. If a process remains, kill it with `pkill -f "jest"` and check again
    - _Requirements: 10.4_

- [x] 4. Confirm there is no CHANGELOG entry, finish and close the issue
  - [x] 4.1 Repeat the version lookup
    - Read `version` from `package.json` and find the heading that starts with `## v1.4.2 ` in `CHANGELOG.md`, following `.kiro/steering/changelog-convention-package.md`
    - **EXPECTED OUTCOME:** `package.json` says `1.4.2` and `## v1.4.2 (unreleased)` exists once, with no other `(unreleased)` heading. If the heading is dated, if there is more than one `(unreleased)` heading, if the `(unreleased)` version differs from `package.json`, or if `package.json` is not `1.4.2`, stop and ask the user
    - _Requirements: 8.1_
  - [x] 4.2 Record that no CHANGELOG entry is added
    - When task 4.1 finds `## v1.4.2 (unreleased)`, add a completion note to this task: no CHANGELOG entry is added because the change deletes unreachable private code and has no user-facing effect
    - Do not touch `CHANGELOG.md`. Run `git diff --stat -- CHANGELOG.md`. **EXPECTED OUTCOME:** no output
    - **Completion note:** Task 4.1 found `## v1.4.2 (unreleased)`. No CHANGELOG entry is added because the change deletes unreachable private code and has no user-facing effect.
    - _Requirements: 8.2, 8.3_
  - [x] 4.3 Final check
    - Confirm tasks 3.1 to 3.8 all passed. If any did not, stop and report it; do not continue to task 4.4
    - Run `git status --short`. **EXPECTED OUTCOME:** the only tracked change is `src/lib/tools/AWS.classes.js`, and the only untracked path is this spec directory
    - _Requirements: 9.1, 10.1 to 10.4_
  - [x] 4.4 Close GitHub issue #292
    - Run `gh issue view 292 --repo 63Klabs/cache-data --json state,title`
    - **EXPECTED OUTCOME:** `state` is `OPEN` and `title` is `Remove the unused captureHttp() function and #XRayOn getter from AWS.classes.js`. If the issue is closed or the title differs, do not comment or close; report the state to the user
    - Run exactly `gh issue close 292 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`. The `--repo` flag is required because `origin` is CodeCommit
    - If `gh` is not installed, not authenticated, or a command fails, stop and report the error. Do not retry through another tool or API
    - Close, comment on or edit no other issue
    - Report the results to the user. Do not commit
    - _Requirements: 9.1 to 9.6_

## Notes

### Requirement to task map

| Requirement | Tasks |
|---|---|
| 1. Version and working-tree check | 1.1, 1.2 |
| 2. Remove the Module function | 1.3, 2.1, 2.4, 3.2 |
| 3. Remove the Getter | 1.3, 2.2, 2.4, 3.2, 3.5 |
| 4. Drop the Catch binding | 1.3, 2.3, 2.4 |
| 5. Scope of the change | 2.4, 3.3, 3.4 |
| 6. Backwards compatibility | 3.3, 3.4, 3.6 |
| 7. Tests (none added) | Overview, 3.4, 3.7 |
| 8. CHANGELOG (no entry) | 3.3, 4.1, 4.2 |
| 9. Close #292 | 4.3, 4.4 |
| 10. Validation | 1.3, 1.4, 3.1 to 3.8, 4.3 |

### Decision to task map

| Decision | Tasks |
|---|---|
| D1 (also drop the unused `catch` binding; `xrayInitialized` JSDoc not included) | 2.3 |
| D2 (leave `TracingProvider` `captureHttp()` methods and tests; revisit under #290) | 1.3, 3.4 |
| D3 (no new test) | Overview, 3.4, 3.7 |
| D4 (no CHANGELOG entry) | 4.1, 4.2 |

### Follow-ups (outside this spec)

- The `TracingProvider` implementations' `captureHttp()` methods also have no caller in `src/`. Revisit under [#290](https://github.com/63Klabs/cache-data/issues/290). No spin-off issue (D2, R2).
- The `xrayInitialized` JSDoc documents `@returns {object|null}` on a boolean (R4).
- The `TODO.md` entry for #292 is the maintainer's to tick (R3).

### Related documentation

- [requirements.md](requirements.md) - the 10 requirements these tasks satisfy
- [design.md](design.md) - the three edits, correctness properties and validation plan
- [PLAN.md](PLAN.md) - the assessment and decisions D1 to D4
- [ISSUE.md](ISSUE.md) - the original report
