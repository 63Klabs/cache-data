# Implementation Plan

## Overview

Ordering follows [design.md](design.md). This spec changes one block of `DebugAndLog.writeLog()`, the JSDoc of `LoggerBridge.log()`, one sentence of `docs/features/tools/README.md` and two places in `docs/features/tools/powertools-integration.md`, adds two test files and adds one CHANGELOG Security entry. The tests are written first and run red against the unchanged source, so they prove they catch the defect.

- **Task 1 records baselines** before anything changes.
- **Task 2 adds the two test files** and runs them against the unchanged source. They must fail as design.md "Fail-before checks" lists.
- **Task 3 changes the source** and runs the new and related tests green.
- **Task 4 is a checkpoint:** the type test, the documentation tests, the full suite and three `FC_SEED` runs.
- **Task 5 writes the documentation** and runs the documentation tests.
- **Task 6 is the CHANGELOG and the final check.** The CHANGELOG is the last task of this spec (AGENTS.md 7.2), so the final hygiene checks sit inside it.

**Test execution:** use `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js <path>` for one file, `timeout 300` for several files or a directory, and `timeout 900 npm test` for the suite. Never write a test that runs `npm test`. Check for stray processes with `ps aux | grep -E "jest" | grep -v grep` before and after every run.

**Probes:** run a throwaway probe as one plain `node -e '<script>'` command from the repository root. `src/lib/tools/*.js` and `src/lib/utils/*.js` are CommonJS, so `require("./src/lib/tools/DebugAndLog.class.js")` works directly. Write no probe file into the working tree. Use made-up values only, such as `EXAMPLE-not-a-real-token-0123456789`.

**Linting:** the repository is not lint-clean (Jest globals are undeclared in `eslint.config.js`), so `npm run lint:ci` can fail for reasons outside this spec. Lint only the files this spec touches, with `npx eslint <files>`, and compare against the baseline from task 1.2. Import `describe`, `it`, `expect`, `jest`, `beforeAll`, `beforeEach` and `afterEach` from `@jest/globals` in every new test file. Ignore the `MODULE_TYPELESS_PACKAGE_JSON` warning, and do not add `"type": "module"` to `package.json`.

**No AWS access:** no task calls AWS or deploys anything (D11). No task changes `package.json` or `package-lock.json`.

**Constraints that come from existing standards:**

- No test file starts a child process, calls `npm test` or makes a network call (Requirement 5.14).
- Do not pass a `seed` option to `fc.assert`; the global `FC_SEED` hook seeds every call. Build the generators as design.md "File B" shows, and do not `.filter()` a generator by the predicate its property asserts (Requirements 5.11 and 5.12).
- Do not edit any existing test file. If an existing test in `test/powertools/` or `test/logging/` fails, stop and report it to the user; do not edit or skip it (Requirement 4.8).
- Do not change any line of `DebugAndLog.class.js` other than the `if (shouldLog)` block of the Bridge path. Do not change any code in `LoggerBridge.js`, `PowertoolsInit.js`, `TracingProvider`, `MetricsHelper`, `src/index.js`, `src/lib/tools/index.js` or `types/` (Requirements 4.1 to 4.7).
- Do not call `initPowertools()` from package code (Requirement 4.4).
- Do not sanitize the message string (Requirement 4.5).
- The new `catch` has no binding and logs nothing (Requirement 3.3.3).
- Edit source files by searching for text, not by line number.
- Tabs for indentation, double quotes, semicolons (AGENTS.md 4.1).
- Do not commit, tag, publish or push without explicit instruction. Open no GitHub issue. Create no spec directory for #278 or #279.

## Tasks

- [x] 1. Record the baselines (BEFORE any change)
  - [x] 1.1 Record the suite baseline
    - Run `ps aux | grep -E "jest" | grep -v grep` (expect nothing), then `timeout 900 npm test` on the unchanged tree
    - Record the pass and fail counts and every failing test in this task's completion notes. A failure here is pre-existing; leave it for the checkpoint in task 4
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/powertools test/logging`. Record the counts. **EXPECTED OUTCOME:** every test passes
    - `git status` shows only the untracked files of this spec directory
    - _Requirements: 4.8, 8.1_
  - [x] 1.2 Record the lint baseline
    - Run `npx eslint src/lib/tools/DebugAndLog.class.js src/lib/utils/LoggerBridge.js`
    - Record the error and warning counts per file. Task 3.4 compares against them
    - _Requirements: 8.1_
  - [x] 1.3 Confirm the current behavior
    - With one `node -e` command: `require` `PowertoolsInit.js` and `DebugAndLog.class.js`, call `initPowertools()`, replace `getLoggerBridge().instance.info` with a recorder, set `CACHE_DATA_ENV=PROD`, and call `DebugAndLog.info("m", { token: "EXAMPLE-not-a-real-token-0123456789" })`
    - **EXPECTED OUTCOME:** the recorded `details.token` is the whole value, as in design.md "Pre-design measurements". If it is masked, stop and report it to the user, because the fix may already be in place
    - Probe the `sanitize()` rows of the same table, including `"plain"`, `new Error("x")`, a circular object and `{ note: "a".repeat(200001) }`. **EXPECTED OUTCOME:** every value matches the table. If any value differs, stop and report it to the user before writing tests, because the expected values come from these probes
    - _Requirements: 1.1, 2.2, 2.4, 3.1, 3.2_

- [x] 2. Add the tests (red)
  - **Do not edit any file under `src/`, `types/` or `docs/` in this task**
  - [x] 2.1 Write the unit test file
    - Create `test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs` with the shared setup of design.md "Testing strategy" and tests U1 to U17 of "File A"
    - Start the file with a documentation comment: purpose, setup, teardown, related tests (`test/logging/debug-and-log-sanitize-integration-tests.jest.mjs`, `test/powertools/integration/full-powertools-integration-tests.jest.mjs`), and findings F2, F3 and F6 of design.md as known constraints
    - Save and restore the environment with `saveEnv()` and `restoreEnv()` from `test/powertools/helpers/env-helper.mjs`, over `POWERTOOLS_ENV_VARS`, `POWERTOOLS_LOG_LEVEL` and `DebugAndLog.ALLOWED_ENV_TYPE_VAR_NAMES`. Leave `NODE_ENV` as Jest set it
    - Create every spy in `beforeEach` or inside the test, never in `beforeAll`, because `jest.config.mjs` restores mocks after each test (F5)
    - Assert the preconditions the tests rely on: `getLoggerBridge().isActive`, `isProduction()` per environment, and the log level checks of F3
    - _Requirements: 1.2 to 1.8, 2.1 to 2.4, 3.1 to 3.4, 4.5, 5.1 to 5.9, 5.13 to 5.15_
  - [x] 2.2 Write the property test file
    - Create `test/powertools/property/debugandlog-bridge-sanitize-property-tests.jest.mjs` with the same setup and properties P1 and P2 of design.md "File B"
    - Use the generators exactly as the design shows. Do not add a `.filter()`
    - Use `numRuns: 200` for P1 and `numRuns: 100` for P2, and no `seed` option
    - Start the file with a documentation comment that states both properties, the requirements they validate, and why the generators need no filter
    - _Requirements: 1.1 to 1.5, 1.8, 5.1, 5.2, 5.10 to 5.15_
  - [x] 2.3 Run both files against the unchanged source
    - Run each file alone with `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js <file>`
    - **EXPECTED OUTCOME:** the tests in the "Fail" list of design.md "Fail-before checks" fail, and the tests in the "Pass" list pass. Each failure shows `details` holding the unsanitized value or the caller's own reference
    - If a test fails for any other reason, or a test in the "Fail" list passes, fix the test, not the source, and run again
    - Record the failing test names in the completion notes
    - Check `ps aux | grep -E "jest" | grep -v grep` shows nothing
    - _Requirements: 5.1, 8.3, 8.6_

- [x] 3. Change the source (green)
  - [x] 3.1 Sanitize on the Bridge path
    - In `src/lib/tools/DebugAndLog.class.js`, find `bridge.log(level, message, obj);` inside `if (shouldLog)` and replace the block with the code in design.md "`DebugAndLog.writeLog()` (changed)", including both `// >!` comments
    - Review the diff: only that block changed; the `catch` has no binding; no new `require`, `JSON.parse` or other parse; `message` is passed unchanged; no other value reaches `bridge.log()` and no other Powertools Logger method is called
    - _Requirements: 1.1, 1.5 to 1.9, 2.1, 2.3.1, 3.3, 3.3.1 to 3.3.3, 3.4, 4.1, 4.5, 4.6_
  - [x] 3.2 Update the JSDoc of `LoggerBridge.log()`
    - In `src/lib/utils/LoggerBridge.js`, add the paragraph and change the `obj` `@param` line as design.md "`LoggerBridge.log()` (JSDoc only)" shows
    - Review the diff: only JSDoc lines of `log()` changed
    - _Requirements: 4.3, 6.1_
  - [x] 3.3 Run the new and related tests
    - Run each new file alone. **EXPECTED OUTCOME:** every test passes
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/powertools test/logging`. **EXPECTED OUTCOME:** every test passes, and the counts are the task 1.1 counts plus the new tests
    - If an existing test fails, stop and report it to the user
    - _Requirements: 4.8, 8.3_
  - [x] 3.4 Lint the changed files
    - Run `npx eslint src/lib/tools/DebugAndLog.class.js src/lib/utils/LoggerBridge.js test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs test/powertools/property/debugandlog-bridge-sanitize-property-tests.jest.mjs`
    - **EXPECTED OUTCOME:** no new error or warning in the two source files compared with task 1.2. Fix any error in the new test files other than undeclared Jest globals
    - _Requirements: 8.1_

- [x] 4. Checkpoint: code and tests complete
  - [x] 4.1 Run the type test
    - Run `npm run test:types`. **EXPECTED OUTCOME:** exit code 0
    - _Requirements: 4.7, 8.2_
  - [x] 4.2 Run the full suite
    - Run `timeout 900 npm test`. **EXPECTED OUTCOME:** exit code 0, or only the pre-existing failures recorded in task 1.1
    - If a failure is new, find the cause and fix it. If it is in an existing test, stop and report it to the user
    - _Requirements: 4.8, 8.1_
  - [x] 4.3 Run the property test under three seeds
    - Run the property file alone three times, with `FC_SEED=1`, `FC_SEED=271828` and `FC_SEED=1171791119`, using the direct Jest command
    - **EXPECTED OUTCOME:** all three runs pass. Record the seeds in the completion notes
    - _Requirements: 5.12, 8.4_
  - [x] 4.4 Check for stray processes
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - _Requirements: 8.6_

- [x] 5. Write the documentation
  - [x] 5.1 Update the tools README
    - In `docs/features/tools/README.md`, "DebugAndLog Class", replace the sentence that ends "`sanitize()` is not applied." with the sentence in design.md "Documentation changes"
    - Keep the sentence about the message string
    - _Requirements: 6.3, 6.8_
  - [x] 5.2 Update the Powertools integration page
    - In `docs/features/tools/powertools-integration.md`, add the `> **Important**:` note directly under the `#` heading, and the `details` paragraph at the end of `## Structured logging`, before `### Log level mapping`, as design.md "Documentation changes" shows
    - Review the diff: nothing else on the page changed
    - _Requirements: 6.4 to 6.7_
  - [x] 5.3 Run the documentation tests
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/documentation/`. **EXPECTED OUTCOME:** every test passes, or only failures recorded in task 1.1
    - Run `node scripts/audit-documentation.mjs` and confirm it reports no new problem for `DebugAndLog.class.js` or `LoggerBridge.js`
    - _Requirements: 6.1, 8.5_

- [x] 6. Update CHANGELOG.md and finish
  - [x] 6.1 Repeat the version lookup
    - Read `version` from `package.json` and find the heading that starts with `## v<version> ` in `CHANGELOG.md`, following `.kiro/steering/changelog-convention-package.md`
    - **EXPECTED OUTCOME:** `package.json` says `1.4.2` and `## v1.4.2 (unreleased)` exists once. If the heading is dated or missing, if there is more than one `(unreleased)` heading, or if the version differs, stop and ask the user
    - _Requirements: 7.1_
  - [x] 6.2 Add the entry
    - Under `## v1.4.2 (unreleased)`, `### Security`, add the entry in design.md "CHANGELOG entry" directly after the entry titled "`sanitize()` masks secrets inside JSON held in a string" and its sub-bullet
    - Check that the entry states the affected applications and versions, the masked `details`, the `{ value: ... }` shape, the effect on log queries and metric filters, the docs note, the spec link and issue link at the end, and the PATCH sub-bullet, and that it holds no exploit steps, payloads or reproduction code
    - Review the diff: only the new entry was added
    - _Requirements: 7.2 to 7.9_
  - [x] 6.3 Final check
    - Run `timeout 900 npm test`. **EXPECTED OUTCOME:** exit code 0, or only the pre-existing failures recorded in task 1.1
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - Run `git status`. **EXPECTED OUTCOME:** changes only in `src/lib/tools/DebugAndLog.class.js`, `src/lib/utils/LoggerBridge.js`, `docs/features/tools/README.md`, `docs/features/tools/powertools-integration.md`, `CHANGELOG.md`, the two new test files and this spec directory
    - Report the results to the user. Do not commit
    - _Requirements: 8.1, 8.6, 8.7_

## Notes

### Requirement to task map

| Requirement | Tasks |
|---|---|
| 1. Sanitize on the Bridge path | 1.3, 2.1, 2.2, 3.1, 3.3 |
| 2. Absent and non-object values | 1.3, 2.1, 3.1, 3.3 |
| 3. Fail closed | 1.3, 2.1, 3.1, 3.3 |
| 4. Unchanged surface and behavior | 1.1, 3.1, 3.2, 3.3, 4.1, 4.2 |
| 5. Tests | 2.1, 2.2, 2.3, 4.3 |
| 6. JSDoc and documentation | 3.2, 5.1, 5.2, 5.3 |
| 7. CHANGELOG | 6.1, 6.2 |
| 8. Validation | 1.1, 1.2, 2.3, 3.3, 3.4, 4.1 to 4.4, 5.3, 6.3 |

### Decision to task map

| Decision | Tasks |
|---|---|
| D1 (sanitize in `writeLog()`, after the Level filter) | 3.1 |
| D2 (the Console path's exact call) | 3.1 |
| D3 (`null` and `undefined` pass through) | 2.1, 3.1 |
| D4 (no Powertools construction change) | 3.1, 3.2 |
| D5 (message not sanitized) | 2.1, 3.1, 5.1 |
| D6 (PATCH in v1.4.2) | 6.2 |
| D7, D10 (#278 and #279 out of scope) | none |
| D8 (short note on the Powertools page) | 5.2 |
| D9 (one Security entry) | 6.2 |
| D11 (no deployed check) | none |

### Related documentation

- [requirements.md](requirements.md) - the 8 requirements these tasks satisfy
- [design.md](design.md) - the code change, test design, documentation text and CHANGELOG entry
- [PLAN.md](PLAN.md) - the assessment and decisions D1 to D11
- [ISSUE.md](ISSUE.md) - the original report
