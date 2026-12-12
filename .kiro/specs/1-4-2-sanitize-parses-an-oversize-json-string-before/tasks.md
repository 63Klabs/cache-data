# Implementation Plan

## Overview

Ordering follows [design.md](design.md). This spec adds one constant and one `if` to `sanitize()` in `src/lib/tools/utils.js`, makes the Post-stringify return use the constant, updates the JSDoc, the `types/lib/tools/index.d.ts` comment and one section of `docs/features/tools/README.md`, adds a Frozen oracle and two test files, and adds two CHANGELOG entries. The tests are written first and run red against the unchanged source, so they prove they catch the change.

- **Task 1 records baselines** before anything changes.
- **Task 2 adds the Frozen oracle and the two test files** and runs them against the unchanged source. They must fail as design.md "Fail-before checks" lists.
- **Task 3 changes the code** and runs the new and related tests green.
- **Task 4 is a checkpoint:** the type test, the full suite and three `FC_SEED` runs.
- **Task 5 writes the JSDoc, type comment and documentation** and runs the documentation tests.
- **Task 6 is the CHANGELOG and the final check.** The CHANGELOG is the last task of this spec (AGENTS.md 7.2), so the final checks sit inside it.

**Test execution:** use `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js <path>` for one file, `timeout 300` for several files or a directory, and `timeout 900 npm test` for the suite. Never write a test that runs `npm test`. Check for stray processes with `ps aux | grep -E "jest" | grep -v grep` before and after every run.

**Probes:** run a throwaway probe as one plain `node -e '<script>'` command from the repository root. `src/lib/tools/utils.js` is CommonJS, so `require("./src/lib/tools/utils.js")` works directly. Write no probe file into the working tree. Use made-up values only.

**Linting:** the repository is not lint-clean (Jest globals are undeclared in `eslint.config.js`), so `npm run lint:ci` can fail for reasons outside this spec. Lint only the files this spec touches, with `npx eslint <files>`, and compare against the baseline from task 1.2. Import `describe`, `it`, `expect`, `jest` and `afterEach` from `@jest/globals` in every new test file that uses them. Ignore the `MODULE_TYPELESS_PACKAGE_JSON` warning, and do not add `"type": "module"` to `package.json`.

**Constraints that come from existing standards:**

- No test starts a child process, calls `npm test`, calls AWS or asserts a timing (Requirement 7.12).
- Do not pass a `seed` option to `fc.assert`; the global `FC_SEED` hook seeds every call. Build the generators as design.md "File B" shows, and do not `.filter()` a generator, in particular not on `length > LIMIT` (Requirement 7.9).
- Use the filler characters design.md gives (`.`, ` `, `~`, `!`, `#`). Do not change them to letters or digits; a 200,000-character run of those costs about 164 ms per call (design.md F1).
- Do not edit any existing test file, `test/utils/sanitize-performance-tests.jest.mjs` or the three existing oracles. If an existing test fails, stop and report it to the user; do not edit or skip it (Requirements 7.11, 7.12 and 7.16).
- Do not change `SANITIZE_MAX_INPUT_LENGTH`, its value or its comment. Do not change the parse, the wrap, the stringify, the mask, the final parse or the `catch` block of `sanitize()` (Requirements 2.5, 4.5 and 5.3).
- Do not change the declaration of `sanitize()` in `types/lib/tools/index.d.ts`, `test/types/consumer-tools.ts`, `DebugAndLog.class.js`, `dao-cache.js`, `package.json` or `package-lock.json` (Requirements 5.2 and 5.4).
- Do not bound the `JSON.stringify()` of an object argument (Requirement 2.6).
- Edit source files by searching for text, not by line number.
- Tabs for indentation, double quotes, semicolons (AGENTS.md 4.1).
- Do not commit, tag, publish or push without explicit instruction. Open no GitHub issue.

## Tasks

- [x] 1. Record the baselines (BEFORE any change)
  - [x] 1.1 Record the suite baseline
    - Run `ps aux | grep -E "jest" | grep -v grep` (expect nothing), then `timeout 900 npm test` on the unchanged tree
    - Record the pass and fail counts and every failing test in this task's completion notes. A failure here is pre-existing; leave it for the checkpoint in task 4
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/utils test/logging test/powertools`. Record the counts. **EXPECTED OUTCOME:** every test passes
    - `git status` shows only the untracked files of this spec directory
    - _Requirements: 7.16, 10.1_
  - [x] 1.2 Record the lint baseline
    - Run `npx eslint src/lib/tools/utils.js`
    - Record the error and warning counts. Task 3.3 compares against them
    - _Requirements: 10.1_
  - [x] 1.3 Confirm the current behavior
    - With one `node -e` command, probe the rows of design.md "Pre-design measurements" that the tests depend on: the compact rows at 199,999, 200,000 and 200,001; the non-JSON rows at 199,988 and 199,989; the 5,500-item pretty-printed array; the padded and escaped strings; the growth string; the throwing and counting `options`; `"123"`, `"null"`, `'"token=abcdefghijk1234"'` and `new Date(0)`
    - **EXPECTED OUTCOME:** every value matches the table, and the counting getter is read once. If any value differs, stop and report it to the user before writing tests, because the expected values come from these probes
    - Confirm `git show 0e61ccd:src/lib/tools/utils.js | diff - src/lib/tools/utils.js` prints nothing
    - _Requirements: 1.7, 2.3, 2.4, 3.1, 3.2, 6.6_

- [x] 2. Add the Frozen oracle and the tests (red)
  - **Do not edit any file under `src/`, `types/` or `docs/` in this task**
  - [x] 2.1 Create the Frozen oracle
    - Create `test/helpers/sanitize-0e61ccd.mjs` from `git show 0e61ccd:src/lib/tools/utils.js | sed -n 43,673p`, between the header comment and the `export { sanitize as sanitize0e61ccd };` line in design.md "Frozen oracle"
    - Check that line 43 of the source is the `/**` that opens the JSDoc of `obfuscate()` and line 673 is the `};` that closes `sanitize()`. If either differs, stop and report it, because the range in design.md would be wrong
    - Verify the body with `diff` against the same `sed` output, after removing the header and the export line. **EXPECTED OUTCOME:** no difference
    - With `node --input-type=module -e`, import the file and call `sanitize0e61ccd("{\"token\":\"" + ".".repeat(199987) + "\"}")`. **EXPECTED OUTCOME:** `{ token: "******...." }`
    - Confirm `git diff --stat -- test/helpers/sanitize-6adcff3.mjs test/helpers/sanitize-1e531ef.mjs test/helpers/sanitize-v1-4-1.mjs` prints nothing
    - _Requirements: 7.10, 7.11_
  - [x] 2.2 Write the unit test file
    - Create `test/utils/sanitize-oversize-string-unit-tests.jest.mjs` with the constants and helpers of design.md "Testing strategy" and tests U1 to U10 of "File A", including the three parts of the spy test U7
    - Start the file with a documentation comment: purpose, setup, teardown, related tests, and findings F1 and F3 as known constraints
    - Add one top-level `afterEach(() => { jest.restoreAllMocks(); })`. Install every spy inside the test that uses it, never in `beforeAll`
    - Filter spy calls by argument as design.md shows. Do not assert a call count
    - _Requirements: 1.1 to 1.7, 2.2 to 2.4, 3.1 to 3.3, 4.2 to 4.4, 6.6, 7.1 to 7.4, 7.12, 7.13_
  - [x] 2.3 Write the property test file
    - Create `test/utils/property/sanitize-oversize-string-property-tests.jest.mjs` with the generators exactly as design.md "File B" shows, the premise tests G1 and G2, and properties O1, O2 and O3
    - Use `numRuns: 100` for G1, O1, O2 and O3, no `seed` option and no `.filter()`. Pass a 60,000 ms timeout as the third argument of `it()` for O1, O2 and O3
    - Start the file with a documentation comment that states O1 to O3, the requirements they validate, the shapes, why no generator needs a filter, F1, and the `FC_SEED` hook
    - _Requirements: 7.5 to 7.9, 7.12, 7.13_
  - [x] 2.4 Run both files against the unchanged source
    - Run each file alone with `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js <file>`
    - **EXPECTED OUTCOME:** the tests in the "Fail" list of design.md "Fail-before checks" fail, and the tests in the "Pass" list pass. Each failure shows the masked value or the Error message where the Length message is expected, a read count of 1, or a recorded `JSON.parse` or `JSON.stringify` call with the input
    - If a test fails for any other reason, or a test in the "Fail" list passes, fix the test, not the source, and run again. If the U7c control fails, the spy does not see `sanitize()`'s calls; stop and report it to the user
    - Record the failing test names in the completion notes
    - Check `ps aux | grep -E "jest" | grep -v grep` shows nothing
    - _Requirements: 7.14, 10.3, 10.5_

- [x] 3. Change the code (green)
  - [x] 3.1 Add the constant and the Raw-length check
    - In `src/lib/tools/utils.js`, add `SANITIZE_OVERSIZE_MESSAGE` directly after the `SANITIZE_MAX_INPUT_LENGTH` line, as design.md "Module constant" shows
    - Add the two `// >!` comment lines and the `if` as the first statements of `sanitize()`, and replace the message literal of the Post-stringify return with the constant, as design.md "`sanitize()` (changed)" shows
    - Review the diff: the `SANITIZE_MAX_INPUT_LENGTH` line is unchanged; the constant is not in `module.exports`; the text `Input exceeds maximum allowed length` appears once in the code of `utils.js` (JSDoc aside); no other line of `sanitize()` changed; no JSDoc changed yet
    - _Requirements: 1.1 to 1.6, 2.3, 2.5, 2.6, 3.3, 4.1 to 4.6, 5.1, 5.3_
  - [x] 3.2 Run the new and related tests
    - Run each new file alone. **EXPECTED OUTCOME:** every test passes
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/utils test/logging test/powertools`. **EXPECTED OUTCOME:** every test passes, and the counts are the task 1.1 counts plus the new tests
    - If an existing test fails, stop and report it to the user
    - _Requirements: 7.15, 7.16, 10.3_
  - [x] 3.3 Lint the changed files
    - Run `npx eslint src/lib/tools/utils.js test/utils/sanitize-oversize-string-unit-tests.jest.mjs test/utils/property/sanitize-oversize-string-property-tests.jest.mjs`
    - **EXPECTED OUTCOME:** no new error or warning in `utils.js` compared with task 1.2. Fix any error in the new test files other than undeclared Jest globals
    - _Requirements: 10.1_

- [x] 4. Checkpoint: code and tests complete
  - [x] 4.1 Run the type test
    - Run `npm run test:types`. **EXPECTED OUTCOME:** exit code 0
    - _Requirements: 5.2, 10.2_
  - [x] 4.2 Run the full suite
    - Run `timeout 900 npm test`. **EXPECTED OUTCOME:** exit code 0, or only the pre-existing failures recorded in task 1.1
    - If a failure is new, find the cause and fix it. If it is in an existing test, stop and report it to the user
    - _Requirements: 7.16, 10.1_
  - [x] 4.3 Run the property tests under three seeds
    - Run `test/utils/property/sanitize-oversize-string-property-tests.jest.mjs` and `test/utils/property/sanitize-property-tests.jest.mjs` together three times, with `FC_SEED=1`, `FC_SEED=271828` and `FC_SEED=1171791119`, using the direct Jest command
    - **EXPECTED OUTCOME:** all three runs pass. Record the seeds in the completion notes
    - _Requirements: 7.9, 10.4_
  - [x] 4.4 Check for stray processes
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - _Requirements: 10.5_

- [x] 5. Write the JSDoc, type comment and documentation
  - [x] 5.1 Update the JSDoc of `sanitize()`
    - In `src/lib/tools/utils.js`, replace the limit paragraph, the `@param obj` line and the `@returns` line with the text in design.md "JSDoc of `sanitize()`"
    - Review the diff: only those JSDoc lines changed in this task; the `@param` name and type, the `options` lines and the four `@example` blocks are unchanged
    - _Requirements: 6.1 to 6.3, 6.5, 8.1 to 8.3, 8.6_
  - [x] 5.2 Update the type declaration comment
    - In `types/lib/tools/index.d.ts`, in the comment above `export function sanitize(`, make the same limit paragraph change and replace the `@param obj` and `@returns` lines with the text in design.md "`types/lib/tools/index.d.ts` comment"
    - Review the diff: the declaration line is unchanged, and nothing outside that comment changed
    - _Requirements: 5.2, 6.4, 8.4_
  - [x] 5.3 Update the tools README
    - In `docs/features/tools/README.md`, under "Large and unserializable input", replace the paragraph and add the second paragraph shown in design.md "Documentation changes"
    - Keep the admonition that follows. Review the diff: nothing else on the page changed
    - _Requirements: 8.5_
  - [x] 5.4 Run the documentation and type tests
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/documentation/`. **EXPECTED OUTCOME:** every test passes, or only failures recorded in task 1.1
    - Run `node scripts/audit-documentation.mjs` and confirm it reports no new problem for `utils.js` or `sanitize()`
    - Run `npm run test:types`. **EXPECTED OUTCOME:** exit code 0
    - With one `node -e` command, call the four `@example` inputs of `sanitize()` and confirm each gives the output its comment shows
    - _Requirements: 8.6, 8.7, 10.2_

- [x] 6. Update CHANGELOG.md and finish
  - [x] 6.1 Repeat the version lookup
    - Read `version` from `package.json` and find the heading that starts with `## v<version> ` in `CHANGELOG.md`, following `.kiro/steering/changelog-convention-package.md`
    - **EXPECTED OUTCOME:** `package.json` says `1.4.2` and `## v1.4.2 (unreleased)` exists once. If the heading is dated or missing, if there is more than one `(unreleased)` heading, or if the version differs, stop and ask the user
    - _Requirements: 9.1, 9.2_
  - [x] 6.2 Add the entries
    - Under `## v1.4.2 (unreleased)`, append the Changed entry of design.md "CHANGELOG entries" to the end of `### Changed`, and the Fixed entry to the end of `### Fixed`, after the last entry's sub-bullet
    - Check the issue URL against `bugs.url` in `package.json`
    - Check that the Changed entry states the new rule, the pretty-printed and padded case, "Affects v1.1.5 through v1.4.1", the advice to pass the parsed object, the spec and #280 links at the end and the PATCH sub-bullet; that the Fixed entry states the primitive results, the unchanged TypeScript type, that no output changed, "Affects the documentation of v1.1.0 through v1.4.1" and the spec link with no issue link; and that neither holds exploit steps, payloads or code that reproduces the cost
    - Review the diff: only the two new entries were added
    - _Requirements: 9.3 to 9.10_
  - [x] 6.3 Final check
    - Run `timeout 900 npm test`. **EXPECTED OUTCOME:** exit code 0, or only the pre-existing failures recorded in task 1.1
    - Run `ps aux | grep -E "jest" | grep -v grep`. **EXPECTED OUTCOME:** nothing
    - Run `git status`. **EXPECTED OUTCOME:** changes only in `src/lib/tools/utils.js`, `types/lib/tools/index.d.ts`, `docs/features/tools/README.md`, `CHANGELOG.md`, `test/helpers/sanitize-0e61ccd.mjs`, the two new test files and this spec directory
    - Report the results to the user. Do not commit
    - _Requirements: 10.1, 10.5, 10.6_

## Notes

### Requirement to task map

| Requirement | Tasks |
|---|---|
| 1. Reject an oversize string before parsing it | 1.3, 2.2, 2.3, 3.1, 3.2 |
| 2. Keep every other result | 1.3, 2.2, 2.3, 3.1, 3.2 |
| 3. The `options` edge | 1.3, 2.2, 3.1 |
| 4. Shared message constant and error handling | 2.2, 3.1 |
| 5. Public surface unchanged | 3.1, 4.1, 5.2, 6.3 |
| 6. Documented return value | 1.3, 2.2, 5.1, 5.2, 5.4 |
| 7. Tests | 2.1 to 2.4, 3.2, 4.3 |
| 8. JSDoc, type declaration comment and documentation | 5.1 to 5.4 |
| 9. CHANGELOG | 6.1, 6.2 |
| 10. Validation | 1.1, 1.2, 2.4, 3.2, 3.3, 4.1 to 4.4, 5.4, 6.3 |

### Decision to task map

| Decision | Tasks |
|---|---|
| 1 (Raw-length check at the Limit, Post-stringify check kept) | 2.2, 2.3, 3.1 |
| 2 (object stringify not bounded) | 3.1 |
| 3 (PATCH in v1.4.2, Changed entry with sub-bullet) | 6.2 |
| 4 (return-value correction folded in) | 5.1 to 5.3, 6.2 |
| 5 (documentation only, declared type stays `object`) | 5.2, 4.1 |

### Related documentation

- [requirements.md](requirements.md) - the 10 requirements these tasks satisfy
- [design.md](design.md) - the code change, test design, documentation text and CHANGELOG entries
- [PLAN.md](PLAN.md) - the assessment and Decisions 1 to 5
- [ISSUE.md](ISSUE.md) - the original report (#280)
