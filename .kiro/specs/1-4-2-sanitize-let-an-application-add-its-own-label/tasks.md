# Implementation Plan

## Overview

Ordering follows [design.md](design.md). This spec adds the internal class `src/lib/utils/SanitizeLabels.class.js`, connects it to `sanitize()` in `src/lib/tools/utils.js`, updates the JSDoc, the `types/lib/tools/index.d.ts` comment and two documentation pages, adds three test files, extends three existing test files, adds one CHANGELOG entry and closes issue #276. The tests are written first and run red against the unchanged source, so they prove they catch the change.

- **Task 1 records baselines** before anything changes.
- **Task 2 writes the tests** and runs them against the unchanged source. They must fail as design.md "Fail-before checks" lists.
- **Task 3 changes the code** and runs the new and related tests green.
- **Task 4 writes the JSDoc, type comment and documentation.**
- **Task 5 is a checkpoint:** the type test, the full suite, each file alone and three `FC_SEED` runs.
- **Task 6 is the CHANGELOG, the final check and closing #276.** The CHANGELOG is the last task of this spec (AGENTS.md 7.2), so the final checks and the issue close sit inside it.

**Test execution:** use `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js <path>` for one file, `timeout 300` for several files or a directory, and `timeout 900 npm test` for the suite. Never write a test that runs `npm test`. Check for stray processes with `ps aux | grep -E "jest" | grep -v grep` before and after every run.

**Shell environment:** run every test command with both Label variables unset: `env -u CACHE_DATA_SANITIZE_LABELS -u CACHE_DATA_SANITIZE_EXACT_LABELS <command>` (Requirement 15.1).

**Probes:** run a throwaway probe as one plain `node -e '<script>'` command from the repository root. `src/lib/tools/utils.js` is CommonJS, so `require("./src/lib/tools/utils.js")` works directly. Set a Label variable for a probe on the command line (`CACHE_DATA_SANITIZE_LABELS=acct node -e '...'`). Write no probe file into the working tree. Use made-up values only.

**Linting:** the repository is not lint-clean (Jest globals are undeclared in `eslint.config.js`), so `npm run lint:ci` can fail for reasons outside this spec. Lint only the files this spec touches, with `npx eslint <files>`, and compare against the baseline from task 1.2. Ignore the `MODULE_TYPELESS_PACKAGE_JSON` warning, and do not add `"type": "module"` to `package.json`.

**Constraints that come from existing standards:**

- No test starts a child process, calls `npm test` or calls AWS (Requirement 11.9). The load-order test loads modules with `createRequire()`, which starts no process.
- Do not pass a `seed` option to `fc.assert`; the global `FC_SEED` hook seeds every call. Build the generators as design.md "File C" shows, and do not `.filter()` a generator on a predicate a property asserts (Requirement 11.7).
- Every test that sets a Label variable restores it in `afterEach`, deleting it when it was unset, and never replaces `process.env` (Requirement 11.8).
- Do not edit or skip any existing test, and do not change any file under `test/helpers/`. Add new `describe` blocks only. If an existing test fails, stop and report it to the user (Requirement 8.6).
- Do not change `src/lib/tools/DebugAndLog.class.js`, `src/index.js`, `src/lib/tools/index.js`, `package.json` or `package-lock.json` (Requirements 1.5, 8.4 and 8.5).
- Do not change the lines that define `SANITIZE_LABEL`, `SANITIZE_EXACT_LABEL`, `SANITIZE_SECRET_PATTERN_SOURCE`, `SANITIZE_SECRET_PATTERN_FLAGS`, `SANITIZE_WORD_LIST_GROUP` or `SANITIZE_MAX_INPUT_LENGTH`. A property test reads two of them as text (design.md F4, Requirement 6.3).
- Do not change the declaration of `sanitize()` in `types/lib/tools/index.d.ts` (Requirement 12.2).
- Edit source files by searching for text, not by line number.
- Tabs for indentation, double quotes, semicolons (AGENTS.md 4.1).
- Do not commit, tag, publish or push without explicit instruction. Open no GitHub issue, and close or comment on no issue other than #276.

## Tasks

- [x] 1. Record the baselines (BEFORE any change)
  - [x] 1.1 Record the suite baseline
    - Run `ps aux | grep -E "jest" | grep -v grep` (expect nothing), then `timeout 900 npm test` on the unchanged tree, with both Label variables unset
    - Record the pass and fail counts and every failing test in this task's completion notes. A failure here is pre-existing; leave it for the checkpoint in task 5
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/utils test/logging test/powertools`. Record the counts. **EXPECTED OUTCOME:** every test passes
    - `git status` shows only the untracked files of this spec directory
    - _Requirements: 8.6, 15.1, 15.6_
  - [x] 1.2 Record the lint baseline
    - Run `npx eslint src/lib/tools/utils.js test/utils/sanitize-performance-tests.jest.mjs test/logging/debug-and-log-sanitize-integration-tests.jest.mjs test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs`
    - Record the error and warning counts per file. Task 3.4 compares against them
    - _Requirements: 15.6_
  - [x] 1.3 Confirm the current behavior
    - Confirm `git diff 0edc81c -- src/lib/tools/utils.js` prints nothing, and that `git diff 0e61ccd 0edc81c -- src/lib/tools/utils.js` changes only the raw-length check and `SANITIZE_OVERSIZE_MESSAGE` (design.md F6)
    - With one `node -e` command, with both Label variables set as each row says, confirm the "none (Current implementation)" row of design.md "Pre-design measurements": the `body` holding `accountNumber` is unchanged. Confirm that `x-acme-auth`, `accountNumber` and `acct` members are printed in full with the variables set, because the Current implementation ignores them
    - Confirm `DebugAndLog.warn.constructor.name` is `"AsyncFunction"` (design.md F1)
    - Time one call of the Current implementation on `{ value: "a".repeat(190000) }` (median of 3 after one warm-up). **EXPECTED OUTCOME:** within 25% of the 157 ms in design.md. Record the value and the Node.js version. If it differs by more, note it; the doubling ratios, not the absolute time, are asserted
    - If any value differs from design.md, stop and report it to the user before writing tests, because the expected values come from these probes
    - _Requirements: 8.2, 10.4_

- [x] 2. Write the tests (red)
  - **Do not edit any file under `src/`, `types/` or `docs/` in this task**
  - [x] 2.1 Write File A: `test/utils/sanitize-labels-parser-unit-tests.jest.mjs`
    - Start the file with a documentation comment: purpose, setup, teardown, related tests, and design.md F1 and F7 as known constraints
    - Write the `parse()`, `escapeWord()`, `formatWarning()` and `warnOnce()`, load-order and `getSetting()` tests of design.md "File A", with the inputs and expected values of its table
    - Assert the exact warning message for `apikey=EXAMPLE-value-0123456789,ok`, and that it contains none of `EXAMPLE`, `apikey` and `ok` in any letter case
    - For the load-order tests, use `createRequire(import.meta.url)`, delete the `require.cache` entries of the three modules before each order and again in `afterEach`
    - Use the common `beforeEach` and `afterEach` of design.md "Testing strategy", including `SanitizeLabels.resetForTesting()`
    - _Requirements: 1.6, 1.6.1, 1.6.2, 2.1 to 2.9, 2.7.1, 3.1 to 3.8, 3.6.1, 3.6.2, 10.5, 11.1, 11.2, 11.8, 11.9_
  - [x] 2.2 Write File B: `test/utils/sanitize-custom-labels-unit-tests.jest.mjs`
    - Start the file with a documentation comment: purpose, setup, teardown, related tests, and design.md F3 as a known behavior
    - Load `SanitizeLabels` with `await import(...).catch(() => null)`, so that before task 3 the behavior tests fail on their assertions instead of the file failing at import
    - Write every case of design.md "File B", with the expected values of design.md "Pre-design measurements", in both modes
    - _Requirements: 1.1 to 1.3, 2.9, 4.1 to 4.5, 5.1 to 5.5, 6.1 to 6.4, 7.1 to 7.5, 8.1, 9.3, 11.3, 11.4, 11.8, 11.9_
  - [x] 2.3 Write File C: `test/utils/property/sanitize-custom-labels-property-tests.jest.mjs`
    - Start the file with a documentation comment that states P-a to P-e and G1 to G4, the requirements they validate, why every generator is safe by construction, and the `FC_SEED` hook
    - Load `SanitizeLabels` with `await import(...).catch(() => null)`, as in File B, so only the tests that need it fail before task 3
    - Write the generators exactly as design.md "File C" shows. Copy `neighborKey`, `anyChar` and `memberValue` from `test/utils/property/sanitize-property-tests.jest.mjs` with their comments
    - Write G1 to G4 and P-a to P-e. Use `numRuns: 100`, no `seed` option and no `.filter()`. Pass a 60,000 ms timeout as the third argument of each `it()` that runs a property
    - P-a imports `sanitize0e61ccd` from `test/helpers/sanitize-0e61ccd.mjs` and compares with it for object input only. Do not edit that helper
    - Mock `DebugAndLog.warn` to do nothing in this file
    - _Requirements: 8.2, 9.2, 11.6, 11.7, 11.8, 11.9_
  - [x] 2.4 Extend Files D, E and F
    - In `test/utils/sanitize-performance-tests.jest.mjs`, add the header paragraph and the new `describe` of design.md "File D". Do not change the existing `cases`, `describe` or helpers
    - In `test/logging/debug-and-log-sanitize-integration-tests.jest.mjs`, add the `describe` of design.md "File E"
    - In `test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs`, add the `describe` of design.md "File F" inside the existing top-level `describe`, so it uses the active bridge and the Logger spies
    - Each new `describe` saves the two Label variables in its own `beforeEach` and restores or deletes them in its own `afterEach`
    - Review the diff of the three files: only additions
    - _Requirements: 10.1, 10.2, 10.3, 11.5, 11.8_
  - [x] 2.5 Run the tests against the unchanged source
    - Run each of the six files alone
    - **EXPECTED OUTCOME:** the results match design.md "Fail-before checks": File A fails at import; in File B the tests of Requirements 1.2, 4, 5, 6.2 to 6.4 and 7 fail and the tests that expect the Current output pass; in File C, P-c, P-d and the `parse()` part of G1 fail and the rest pass; in File D every case passes, old and new; in Files E and F the custom-label tests fail and every existing test passes
    - Each failure shows a value printed in full where a mask is expected, or a missing module. If a test fails for any other reason, or a test listed as failing passes, fix the test, not the source, and run again
    - Record the failing test names in the completion notes
    - Check `ps aux | grep -E "jest" | grep -v grep` shows nothing
    - _Requirements: 11.10, 15.5_

- [x] 3. Change the code (green)
  - [x] 3.1 Create `src/lib/utils/SanitizeLabels.class.js`
    - Write the constants, module state and the methods `parse`, `escapeWord`, `insertWords`, `buildSources`, `formatWarning`, `warnOnce`, `getSetting` and `resetForTesting` as design.md "`src/lib/utils/SanitizeLabels.class.js`" shows, with their JSDoc
    - Add a class JSDoc marked `@private` that describes the two variables and the Setting, with an `@example` that calls `parse()`. End the file with `module.exports = SanitizeLabels;`
    - Review: no top-level `require`; `DebugAndLog` is required only inside `warnOnce()`; every internal call goes through `SanitizeLabels.`; no error message holds a Raw value, an entry or a source
    - _Requirements: 1.6, 1.6.1, 1.6.2, 2.1 to 2.9, 2.7.1, 3.1 to 3.7, 3.6.1, 3.6.2, 6.1, 6.2, 8.4, 9.4_
  - [x] 3.2 Connect it in `src/lib/tools/utils.js`
    - Make edits 1 to 11 of design.md "`src/lib/tools/utils.js` (changed)" in file order. Do not change the JSDoc of `sanitize()` yet
    - Review the diff: the six constant lines named in the constraints are unchanged; `SANITIZE_SKIP_TEST_PATTERN` no longer exists and nothing refers to it; `module.exports` is unchanged; inside `sanitize()` only the first statement and the `maskJsonTextNested` call changed; every `maskJsonText` call passes a pattern source
    - _Requirements: 1.1 to 1.5, 3.6, 3.6.1, 6.1 to 6.6, 7.1, 7.4, 7.5, 8.1 to 8.5_
  - [x] 3.3 Run the new and related tests
    - Run each of the six files alone. **EXPECTED OUTCOME:** every test passes
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/utils test/logging test/powertools test/cache`. **EXPECTED OUTCOME:** every test passes, and the counts are the task 1.1 counts plus the new tests
    - With one `node -e` command per Setting, confirm the rows of design.md "Pre-design measurements" and the outputs of the README example in design.md "Documentation changes"
    - Time one call on `{ value: "a".repeat(190000) }` with both variables unset and with the realistic caps set of design.md. **EXPECTED OUTCOME:** unset within 10% of the task 1.3 value. Record both values
    - If an existing test fails, stop and report it to the user
    - _Requirements: 8.2, 8.6, 10.1, 10.2, 11.10, 15.3_
  - [x] 3.4 Lint the changed files
    - Run `npx eslint` on `src/lib/tools/utils.js`, `src/lib/utils/SanitizeLabels.class.js` and the six test files
    - **EXPECTED OUTCOME:** no new error or warning in `utils.js` or the three extended test files compared with task 1.2, and none in `SanitizeLabels.class.js`. Fix any error in the new test files other than undeclared Jest globals
    - _Requirements: 15.6_

- [x] 4. Write the JSDoc, type comment and documentation
  - [x] 4.1 Update the JSDoc of `sanitize()`
    - In `src/lib/tools/utils.js`, insert the paragraph of design.md "JSDoc of `sanitize()`" after the JSON-in-string paragraph and before "By default each value keeps its last few characters"
    - Review the diff: only that paragraph was added; every `@param`, `@returns` and `@example` is unchanged
    - _Requirements: 12.1_
  - [x] 4.2 Update the type declaration comment
    - In `types/lib/tools/index.d.ts`, insert the same paragraph in the same place of the comment above `export function sanitize(`
    - Review the diff: the declaration line is unchanged, and nothing outside that comment changed
    - _Requirements: 12.2_
  - [x] 4.3 Update the tools README
    - In `docs/features/tools/README.md`, insert the subsection "Adding your own labels" of design.md directly before `##### Large and unserializable input`
    - Reword the sentence at line 295 and add the sentence at the end of the DebugAndLog paragraph at line 461, as design.md shows. Find both by their text
    - Review the diff: nothing else on the page changed; the anchor `#adding-your-own-labels` resolves to the new heading
    - _Requirements: 9.3, 12.3, 12.4, 12.5, 12.7_
  - [x] 4.4 Update the configuration options page
    - In `docs/01-advanced-implementation-for-web-service/configuration-options.md`, add the block of design.md after `CACHE_DATA_ENV=DEV` in the "Environment Variables" block
    - _Requirements: 12.6_
  - [x] 4.5 Run the documentation and type tests
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/documentation/`. **EXPECTED OUTCOME:** every test passes, or only failures recorded in task 1.1
    - Run `node scripts/audit-documentation.mjs` and confirm it reports no new problem for `utils.js`, `sanitize()` or `SanitizeLabels.class.js`
    - Run `npm run test:types`. **EXPECTED OUTCOME:** exit code 0
    - With one `node -e` command and both variables unset, call the four `@example` inputs of `sanitize()` and confirm each gives the output its comment shows
    - _Requirements: 12.2, 12.8, 15.2_

- [x] 5. Checkpoint: code, tests and documentation complete
  - [x] 5.1 Run the type test
    - Run `npm run test:types`. **EXPECTED OUTCOME:** exit code 0
    - _Requirements: 12.2, 15.2_
  - [x] 5.2 Run the full suite
    - Run `env -u CACHE_DATA_SANITIZE_LABELS -u CACHE_DATA_SANITIZE_EXACT_LABELS timeout 900 npm test`. **EXPECTED OUTCOME:** exit code 0, or only the pre-existing failures recorded in task 1.1
    - If a failure is new, find the cause and fix it. If it is in an existing test, stop and report it to the user
    - _Requirements: 8.6, 15.1_
  - [x] 5.3 Run each new and changed test file alone
    - Run each of the six files with `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js <file>`. **EXPECTED OUTCOME:** each passes
    - _Requirements: 15.3_
  - [x] 5.4 Run the property tests under three seeds
    - Run `test/utils/property/sanitize-custom-labels-property-tests.jest.mjs` and `test/utils/property/sanitize-property-tests.jest.mjs` together three times, with `FC_SEED=1`, `FC_SEED=271828` and `FC_SEED=1171791119`, using the direct Jest command
    - **EXPECTED OUTCOME:** all three runs pass. Record the seeds in the completion notes
    - _Requirements: 11.7, 15.4_
  - [x] 5.5 Check for stray processes
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - _Requirements: 15.5_

- [x] 6. Update CHANGELOG.md, finish and close #276
  - [x] 6.1 Repeat the version lookup
    - Read `version` from `package.json` and find the heading that starts with `## v<version> ` in `CHANGELOG.md`, following `.kiro/steering/changelog-convention-package.md`
    - **EXPECTED OUTCOME:** `package.json` says `1.4.2` and `## v1.4.2 (unreleased)` exists once. If the heading is dated or missing, if there is more than one `(unreleased)` heading, or if the version differs, stop and ask the user
    - _Requirements: 13.1, 13.2_
  - [x] 6.2 Add the entry
    - Under `## v1.4.2 (unreleased)`, append the entry of design.md "CHANGELOG entry" to the end of `### Added`, after the sub-bullets of the "Generic response templates" entry
    - Check the issue URL against `bugs.url` in `package.json`
    - Check that the entry names both variables and the kind of match each adds, gives the allowed characters, the lowercase folding and the limits, says an invalid entry is dropped with a warning that omits its text, says nothing changes when both are unset, says to set the same lists in every stage, ends with the spec and #276 links, carries the PATCH sub-bullet, and holds no exploit steps
    - Review the diff: only the new entry was added; no heading, dated section, intro text or other entry changed
    - _Requirements: 13.3 to 13.9_
  - [x] 6.3 Final check
    - Run `env -u CACHE_DATA_SANITIZE_LABELS -u CACHE_DATA_SANITIZE_EXACT_LABELS timeout 900 npm test`. **EXPECTED OUTCOME:** exit code 0, or only the pre-existing failures recorded in task 1.1
    - Run `npm run test:types`. **EXPECTED OUTCOME:** exit code 0
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - Run `git status`. **EXPECTED OUTCOME:** changes only in the files of design.md "Files changed" and this spec directory
    - If any of these fails, stop and report it to the user, and do not do task 6.4
    - _Requirements: 15.1, 15.2, 15.5, 15.6_
  - [x] 6.4 Close GitHub issue #276
    - Run `gh issue view 276 --repo 63Klabs/cache-data --json state,title`
    - **EXPECTED OUTCOME:** `state` is `OPEN` and `title` is `sanitize(): let an application add its own label names to mask`. If the issue is closed or the title differs, do not comment or close; report the state to the user
    - Run `gh issue close 276 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`
    - If `gh` is not installed, not authenticated, or a command fails, stop and report the error to the user. Do not retry through another tool or the API
    - Close, comment on or edit no other issue
    - Report the results to the user. Do not commit
    - _Requirements: 14.1 to 14.7_

## Notes

### Requirement to task map

| Requirement | Tasks |
|---|---|
| 1. Two environment variables read by Sanitize | 2.1, 2.2, 2.4, 3.1, 3.2, 3.3 |
| 2. Parsing the Raw value | 2.1, 2.3, 3.1 |
| 3. Invalid entries and the warning | 2.1, 3.1, 3.2 |
| 4. Custom substring words | 2.2, 2.3, 2.4, 3.1, 3.2 |
| 5. Custom exact words | 2.2, 2.3, 3.1, 3.2 |
| 6. Pattern shape and linear time | 2.2, 3.1, 3.2 |
| 7. Skip test | 2.2, 3.2 |
| 8. Unchanged surface | 1.3, 2.3, 3.2, 3.3, 5.2 |
| 9. Never switch off a built-in rule | 2.2, 2.3, 3.1, 4.3 |
| 10. Linear time with the caps | 1.3, 2.1, 2.4, 3.3 |
| 11. Tests | 2.1 to 2.5, 5.4 |
| 12. JSDoc, type declaration and documentation | 4.1 to 4.5 |
| 13. CHANGELOG | 6.1, 6.2 |
| 14. Close #276 | 6.4 |
| 15. Validation | 1.1, 2.5, 3.3, 3.4, 4.5, 5.1 to 5.5, 6.3 |

### Decision to task map

| Decision | Tasks |
|---|---|
| 1 (`sanitize()` reads the environment, no option or setter) | 3.1, 3.2, 4.3 |
| 2 (two variables, substring and exact) | 2.2, 2.3, 3.1, 3.2 |
| 3 (drop invalid entries, warn without their text, never throw) | 2.1, 3.1 |
| 4 (PATCH in v1.4.2, Added entry with sub-bullet) | 6.2 |

### Related documentation

- [requirements.md](requirements.md) - the 15 requirements these tasks satisfy
- [design.md](design.md) - the code, test design, documentation text and CHANGELOG entry
- [PLAN.md](PLAN.md) - the assessment and Decisions 1 to 4
- [ISSUE.md](ISSUE.md) - the original request (#276)
