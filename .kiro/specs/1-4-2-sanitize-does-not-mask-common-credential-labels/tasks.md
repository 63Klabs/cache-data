# Implementation Plan

## Overview

Ordering follows [design.md](design.md). This spec extends the label rules of `sanitize()` in `src/lib/tools/utils.js`: eight more Substring words, an Exact-label rule for `pass`, `pin` and `otp`, an Authorization-family member name with no-scheme, number and array branches, and a rescan of the label run at the end of a member name that holds a Bare pair. It adds two private helpers, one parameter on the private `maskSecretArray()`, two new test files, changes two existing unit tests, rebuilds one property-test generator with two premise tests, adds seven timing cases, updates the JSDoc, the type declaration JSDoc and two sections of `docs/features/tools/README.md`, adds one CHANGELOG Security entry and closes GitHub issue #274. The value rules, the Tail and Full modes, `obfuscate()` and the public surface are unchanged. The tests are written first and run red.

- **Task 1 records baselines** before anything changes, and checks the "Current" column of design.md "Pre-design measurements" against the unchanged code.
- **Task 2 adds and changes the tests** and runs them against the unchanged source. They must fail for the reasons in design.md "Fail-before checks".
- **Task 3 changes the source** (constants, helpers, `maskSecretArray()`, `maskJsonText()`, the `sanitize()` JSDoc, the type declaration JSDoc) and runs the tests green.
- **Task 4 is a checkpoint:** documentation tests, the full suite, three `FC_SEED` runs and the timing measurement, with code and tests complete.
- **Task 5 writes the documentation** and runs the documentation tests.
- **Task 6 is the CHANGELOG, the final check and closing #274.** The CHANGELOG is the last file this spec writes outside its own directory (AGENTS.md 7.2), and the issue is closed only after every check of Requirement 15 passes (Requirement 14.1).

**Test execution:** use `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js <path>` for one file, `timeout 300` for several files or a directory, and `timeout 900 npm test` for the suite. Never write a test that runs `npm test`. Check for stray processes with `ps aux | grep jest | grep -v grep` before and after every run.

**Probes:** run a throwaway probe as one plain `node -e '<script>'` command from the repository root, with no heredoc. `src/lib/tools/utils.js` is CommonJS, so `require("./src/lib/tools/utils.js")` works directly. Write no probe file into the working tree. Use made-up values only (`EXAMPLE-value-0123456789`, alphabet runs, `1234`).

**Linting:** the repository is not lint-clean (Jest globals are undeclared in `eslint.config.js`). Lint only the files this spec touches, with `npx eslint <files>`, and compare against the baseline from task 1.2. Import `describe`, `it`, `expect`, `jest`, `beforeEach` and `afterEach` from `@jest/globals` in every new test file. Ignore the `MODULE_TYPELESS_PACKAGE_JSON` warning, and do not add `"type": "module"` to `package.json`.

**No AWS access:** no task calls AWS. No task changes `package.json`, `package-lock.json` or `src/lib/tools/DebugAndLog.class.js` (Requirement 7.4).

**Constraints that come from existing standards:**

- No test file starts a child process, calls `npm test` or calls AWS (Requirement 11.9).
- Do not pass a `seed` option to `fc.assert`; the global `FC_SEED` hook seeds every call. Build every generator safe by construction as in design.md "File Q" and the `neighborKey` section, and do not `.filter()` a generator by the predicate its property asserts. Use `numRuns: 100` or more in each property (Requirements 10.2, 11.8).
- Edit only these existing tests: the two unit tests named in Requirements 4.5 and 6.3, `neighborKey` and the header comment of `test/utils/property/sanitize-property-tests.jest.mjs` plus its new premise block, and the `cases` list and header comment of `test/utils/sanitize-performance-tests.jest.mjs`. If any other existing test fails, stop and report it to the user; do not edit or skip it (Requirement 7.6).
- Do not change `obfuscate()`, `keptTailLength()`, `maskPartialEscape()`, `maskStringValue()`, `maskNumberValue()`, the body of `sanitize()`, `module.exports` of `utils.js`, `src/lib/tools/index.js` or `src/index.js` (Requirements 7.1 to 7.3).
- No new helper or constant is exported (Requirement 7.3). Every new helper is a `const` function expression with its own JSDoc block carrying `@private`, because a helper without JSDoc breaks Property 5 of `test/documentation/property/jsdoc-no-hallucination-tests.jest.mjs` (design.md "Pre-design measurements").
- No new code writes to a log or puts a value in an error (Requirement 9.2).
- Edit source files by searching for text, not by line number, because earlier edits move the lines. design.md and PLAN.md give line numbers from `2c1ba82`; some have already moved (`neighborKey` is now at line 66, not 57).
- Tabs for indentation, double quotes, semicolons (AGENTS.md 4.1). `// >!` marks security-relevant comments, as elsewhere in the file.
- Documentation examples use made-up values, no host name or credential, and must run as written.
- Do not commit, tag, publish or push without explicit instruction. Open no GitHub issue. Close, comment on or edit no issue other than #274, and #274 only in task 6.4 (Requirement 14.7).

## Tasks

- [x] 1. Record the baselines (BEFORE any change)
  - [x] 1.1 Record the suite baseline
    - Run `ps aux | grep jest | grep -v grep` (expect nothing), then `timeout 900 npm test` on the unchanged tree
    - Record the pass and fail counts and every failing test in this task's completion notes. A failure here is pre-existing; leave it for the checkpoint in task 4
    - Run `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js test/utils/sanitize-value-rules-unit-tests.jest.mjs` and the same for `test/utils/sanitize-obfuscate-tests.jest.mjs`, `test/utils/property/sanitize-property-tests.jest.mjs` and `test/utils/sanitize-performance-tests.jest.mjs`. **EXPECTED OUTCOME:** all pass. Record the test count per file
    - `git status` shows only the untracked files of this spec directory
    - _Requirements: 15.1_
  - [x] 1.2 Record the lint baseline
    - Run `npx eslint src/lib/tools/utils.js test/utils/sanitize-value-rules-unit-tests.jest.mjs test/utils/property/sanitize-property-tests.jest.mjs test/utils/sanitize-performance-tests.jest.mjs`
    - Record the error and warning counts per file. Task 3.6 compares against them
    - _Requirements: 15.1_
  - [x] 1.3 Check the current behavior against the design
    - Probe with `node -e` commands the "Current" column of design.md "Pre-design measurements" in Tail mode, and in Full mode where the table gives a Full value: one name from each row of substring words, the `?password=…&token=…` string, `{ pin: "1234" }`, `{ pin: 1234 }`, `{ otp: ["123456", 42] }`, the bare `pin=` rows, `OTP: 123456 rest`, the names that only contain an Exact word, `{ pass: 12, fail: 0 }`, `x-authorization`, `authorizationType`, `{ Authorization: "EXAMPLE-value-0123456789" }`, `{ Authorization: "Bearer " }`, `multiValueHeaders.Authorization`, the `cookies` and `set-cookie` arrays, `{ header: "x=1; api_token=abc;def,ghi; Path=/" }`, and the six member-name rows (`"pwd=xkey"`, `"token=xkey"`, `"token=abc"`, `"pwd=pin"`, `"pwd=x\"key"`, `"pwd=akey=bkey"`)
    - **EXPECTED OUTCOME:** every value matches the "Current" column. If any value differs, stop and report it to the user before writing tests, because the expected values come from these probes
    - _Requirements: 1.6, 3.3, 7.1, 9.1_
- [x] 2. Add and change the tests (red)
  - **Do not edit any file under `src/` or `types/` in this task**
  - [x] 2.1 Change the two existing unit tests
    - **File:** `test/utils/sanitize-value-rules-unit-tests.jest.mjs`. Find each test by its name
    - Rename "does not end at ; or , (cookie values are over-masked)" to "does not end at ; or ,". Its input becomes `{ header: "x=1; api_token=abc;def,ghi; Path=/" }` with the expected values `x=1; api_token=*******hi; Path=/` (Tail) and `x=1; api_token=********** Path=/` (Full), as in design.md "Changes to `test/utils/sanitize-value-rules-unit-tests.jest.mjs`"
    - Rename "leaves a value with no scheme word unchanged (scheme rule is unchanged)" to "masks the whole value when there is no scheme word". Its input becomes `{ Authorization: "abcdefghijklmnop" }` with the expected values `******mnop` (Tail) and `**********` (Full)
    - Change nothing else in the file. `git diff` of the file shows only these two tests
    - _Requirements: 4.5, 6.3, 7.6_
  - [x] 2.2 Rebuild `neighborKey` and add the premise tests
    - **File:** `test/utils/property/sanitize-property-tests.jest.mjs`
    - Replace `neighborKey` with the generator in design.md "Changes to `test/utils/property/sanitize-property-tests.jest.mjs`": an array of 1 to 6 pairs of `DIGIT` and `fc.stringMatching(/^[a-zA-Z_]?$/)`, joined. Keep the comment that says it is safe by construction and must not be replaced with a `.filter()`
    - Add `describe("generator premises")` with the two premise tests of the design. The word-list test reads `src/lib/tools/utils.js` with `fs.readFileSync`, finds the lines that start with `const SANITIZE_LABEL = ` and `const SANITIZE_EXACT_LABEL = `, takes the word group with `/\(\?:((?:[a-z]+\|)+[a-z]+)\)/`, asserts both groups were found, and asserts every word matches `/^[a-z]{2,}$/`. The second test checks with `numRuns: 1000` that no `neighborKey` has two adjacent letters, and that `"authorization"` does have two adjacent letters
    - Resolve the path to `utils.js` from the test file's own location (`import.meta.url`), not from the working directory
    - Update the header comment: name this spec and the premise tests. P1 to P7 and the other generators stay as they are
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 11.8, 11.10_
  - [x] 2.3 Add file U
    - **File:** `test/utils/sanitize-credential-labels-unit-tests.jest.mjs`, following design.md "File U"
    - Header comment in the format of the existing suite (purpose, setup, teardown, related tests). Import `sanitize` from `../../src/lib/tools/index.js`. `V = "EXAMPLE-value-0123456789"`, `FULL = { shouldMaskAll: true }`, `MASK = "**********"`
    - Blocks, each with the cases in the design table: "substring words" (`it.each` over the eight New substring words, compared with the same input under `key`); "issue table"; "exact labels"; "names that only contain an exact word"; "accepted over-masking"; "authorization family"; "no scheme word"; "authorization arrays"; "member names that hold a bare pair"; "cookies"
    - Expected outputs are the "New Tail" and "New Full" columns of design.md "Pre-design measurements". Where a row gives no Full value, assert the Full output is `MASK` (or `9999999999` for a number) for every masked value
    - In "member names that hold a bare pair", read the output member name from `Object.keys()` of the result, because the name itself is masked
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 3.2, 3.4, 3.5, 3.7, 4.1, 4.2, 4.3, 4.4, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 6.1, 6.2, 6.4, 9.3, 9.5, 11.1, 11.2, 11.3, 11.9, 11.10_
  - [x] 2.4 Add file Q
    - **File:** `test/utils/property/sanitize-credential-labels-property-tests.jest.mjs`, following design.md "File Q". Same header format. Import from `../../../src/lib/tools/index.js`
    - Copy `DIGIT`, `anyChar`, `memberValue`, `bareChar`, `bareValue` and `scheme` from `test/utils/property/sanitize-property-tests.jest.mjs` (they are not exported there), with a comment naming the source. Add `NEW_SUBSTRING_WORDS`, `EXACT_WORDS`, `anyCase`, `substringWord`, `exactWord`, `affix`, `boundaryAffix`, `authPrefix`, `digitsValue` and `arrayElement` exactly as in the design. No `.filter()` on any of them
    - Properties Q1 to Q5 as in the design tables, each in both modes. The oracle for Q1, Q2, Q4 and Q5 is `sanitize()` under `key` or `Authorization`; do not copy any value rule into the test. Q3 asserts the input is unchanged. `numRuns: 100` in each, no `seed` option
    - _Requirements: 1.2, 2.1, 2.2, 2.3, 2.6, 3.2, 4.1, 5.1, 9.5, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9, 11.10, 11.13_
  - [x] 2.5 Add the timing cases
    - **File:** `test/utils/sanitize-performance-tests.jest.mjs`
    - Add the seven entries of design.md "File D changes" to `cases`. Do not change the ratio assertion (`< 4`), the timing method, the sample counts or the existing cases. Update the header comment to name this spec and Requirement 8.3
    - Confirm the file's existing assertion that each JSON text is under 200,000 characters covers the new inputs
    - _Requirements: 8.2, 8.3, 11.9_
  - [x] 2.6 Run the tests against the unchanged source
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/utils/sanitize-value-rules-unit-tests.jest.mjs test/utils/property/sanitize-property-tests.jest.mjs test/utils/sanitize-credential-labels-unit-tests.jest.mjs test/utils/property/sanitize-credential-labels-property-tests.jest.mjs test/utils/sanitize-performance-tests.jest.mjs`
    - **EXPECTED OUTCOME:** each row of design.md "Fail-before checks" has at least one failing case (Requirements 1 to 6 and 9.5). In file Q, Q1, Q2, Q4 and Q5 fail; Q3 passes, because it pins names the Current implementation already leaves alone. In file A, "masks the whole value when there is no scheme word" fails and "does not end at ; or ," passes. P1 to P7 and the `neighborKey` construction test pass. The timing cases pass
    - **Known difference from the design:** design.md says both premise tests pass before the change. The word-list premise test fails before the change, because `const SANITIZE_EXACT_LABEL = ` does not exist in `utils.js` yet, and the test asserts that both word groups are found. This failure is expected. Any other failure of the premise block is a defect in the test
    - A file that fails to load, or a failure for any other reason, is a defect in the test. Fix the test, not the source
    - Record the failing case names in the completion notes, and confirm `ps aux | grep jest | grep -v grep` returns nothing
    - _Requirements: 11.11_
- [x] 3. Change the source (green)
  - [x] 3.1 Change the pattern constants
    - **File:** `src/lib/tools/utils.js`
    - Extend the word group of `SANITIZE_LABEL` to `key|secret|token|password|passwd|pwd|passphrase|credential|cookie|session|jwt`, keeping both `{0,256}` runs
    - Add `SANITIZE_EXACT_LABEL`, `SANITIZE_AUTH_SCHEME`, `SANITIZE_AUTH_SCHEME_PREFIX`, `SANITIZE_WHOLE_LITERAL` and `SANITIZE_LABEL_CHAR` as in design.md "Constants". Each line of `SANITIZE_LABEL` and `SANITIZE_EXACT_LABEL` starts with `const <NAME> = `, as the premise test of task 2.2 expects
    - Replace `SANITIZE_SECRET_PATTERN_SOURCE` with the design text: the label part becomes `(?:${SANITIZE_LABEL}|${SANITIZE_EXACT_LABEL})`, and the Authorization alternative becomes the Authorization-family name with the `auth`, `authstr`, `authnum` and `autharr` branches. `SANITIZE_SECRET_PATTERN_FLAGS` stays `gid`
    - Add the `// >!` comments of the design: linear time and disjoint alternatives, the `{0,256}` bounds, the fixed-length lookbehinds, no `g` or `y` flag on the helper patterns
    - _Requirements: 1.1, 1.5, 2.3, 2.4, 2.9, 3.1, 3.6, 3.8, 4.1, 4.3, 4.4, 8.1_
  - [x] 3.2 Add the helpers and change `maskSecretArray()`
    - **File:** `src/lib/tools/utils.js`
    - Add `maskAuthorizationValue(valueText, shouldMaskAll)` and `labelRunStart(text, start, end)` as in design.md "Components and interfaces", each with the JSDoc block given there, including `@private`
    - Add the last parameter `maskElement` to `maskSecretArray()` and call it for string elements in place of `maskStringValue()`. Add `@param {function(string, boolean): string} maskElement Mask for one string element` to its JSDoc. Change nothing else in it
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.6, 9.6_
  - [x] 3.3 Change the dispatch and add the rescan in `maskJsonText()`
    - **File:** `src/lib/tools/utils.js`
    - Apply the code of design.md "`maskJsonText(text, shouldMaskAll)`": `arr` passes `maskStringValue` and `autharr` passes `maskAuthorizationValue` to `maskSecretArray()`; `num` and `authnum` use `maskNumberValue()`; `str`, `bare`, `auth` and `authstr` use `maskStringValue()`
    - Declare `rescanFrom = -1` at the top of the loop body. After a `bare` replacement whose span ends at a `"` followed by `:`, set it with `labelRunStart(text, span[0], span[1])`, and after `copiedTo` is updated, set `pattern.lastIndex = rescanFrom` when it is not `-1`. Add the two `// >!` comment lines of the design
    - Keep the loop, the positional insert and the zero-length-match guard as they are
    - _Requirements: 3.7, 5.1, 7.5, 9.1, 9.5, 9.6_
  - [x] 3.4 Update the JSDoc and the type declaration JSDoc
    - **File:** `src/lib/tools/utils.js`: replace the description paragraphs and the examples of the `sanitize()` JSDoc with the text in design.md "JSDoc of `sanitize()`". Keep the mode, size-limit and error paragraphs and the `@param`, `@returns` and other tags as they are
    - **File:** `types/lib/tools/index.d.ts`: give the JSDoc above `export function sanitize(...)` the same description paragraphs and the first example with `password`. The signature line does not change
    - Run both `@example` blocks as `node -e` probes and paste the real output into both files if it differs from the design
    - _Requirements: 7.3, 12.1, 12.2_
  - [x] 3.5 Run the tests green
    - Re-run the command from task 2.6. **EXPECTED OUTCOME:** all five files pass, including the word-list premise test
    - Run `timeout 300 npm run test:utils` and `timeout 300 npm run test:logging`. **EXPECTED OUTCOME:** pass, with `test/utils/sanitize-obfuscate-tests.jest.mjs` unchanged. A failing existing test outside task 2.1 stops the work and goes to the user (Requirement 7.6)
    - Run `npm run test:types`. **EXPECTED OUTCOME:** passes
    - _Requirements: 3.3, 7.6, 11.12, 15.2, 15.3_
  - [x] 3.6 Lint and check the diff
    - Run `npx eslint` on `src/lib/tools/utils.js` and the five test files of task 2.6. **EXPECTED OUTCOME:** no more errors per existing file than the baseline in 1.2, and 0 errors in the two new files
    - Check `git diff src/lib/tools/utils.js`: no change inside `obfuscate()`, `keptTailLength()`, `maskPartialEscape()`, `maskStringValue()`, `maskNumberValue()` or the body of `sanitize()`, and `module.exports` is unchanged. `grep -n "process.env\|DebugAndLog\|console\." src/lib/tools/utils.js` finds nothing new
    - Check `git diff --stat`: only `src/lib/tools/utils.js`, `types/lib/tools/index.d.ts` and the three existing test files are modified, besides the two new test files and this spec directory
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 9.2, 15.6_
- [x] 4. Checkpoint: code and tests complete
  - [x] 4.1 Run the documentation tests
    - Run `timeout 300 npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`
    - **EXPECTED OUTCOME:** both pass. The JSDoc validation reads the new helpers and the `sanitize()` JSDoc. If it fails, fix the JSDoc, not the test
    - _Requirements: 12.8_
  - [x] 4.2 Run the full suite
    - Run `ps aux | grep jest | grep -v grep`, then `timeout 900 npm test`
    - **EXPECTED OUTCOME:** exit code 0, or only the failures recorded in 1.1. design.md "Pre-design measurements" found no other existing test affected. Any new failure blocks the documentation work; a failure in an existing test goes to the user, and is not edited or skipped
    - _Requirements: 7.6, 15.1_
  - [x] 4.3 Run each new or changed file alone and under three seeds
    - Run each of the five files of task 2.6 alone with `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js <file>`. **EXPECTED OUTCOME:** each passes
    - Run file Q and `test/utils/property/sanitize-property-tests.jest.mjs` with `FC_SEED=1`, `FC_SEED=42` and `FC_SEED=20261210`, for example `FC_SEED=42 timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js test/utils/property/sanitize-credential-labels-property-tests.jest.mjs`. **EXPECTED OUTCOME:** each run passes. A failure is a counterexample to investigate, not a flake
    - Confirm no Jest process is left
    - _Requirements: 15.3, 15.4, 15.5_
  - [x] 4.4 Measure the timing on the implemented code
    - With `node -e` probes, time the two hostile inputs and the test event of design.md "Requirement 8.4 measurement" on the new code: one warm-up call, then the median of 7 runs with `process.hrtime.bigint()`. Time the Current implementation on the same machine with `git show HEAD:src/lib/tools/utils.js` written to a file under `/tmp` and required from there; delete that file afterwards
    - **EXPECTED OUTCOME:** the new median is within twice the current median on each hostile input (design measured x1.15 and x1.32). If it is not, stop and report to the user
    - Record the figures in the completion notes. design.md already holds the Requirement 8.4 measurement; do not edit design.md
    - _Requirements: 8.2, 8.4_
- [x] 5. Documentation
  - [x] 5.1 Update "Sanitize and Obfuscate functions"
    - **File:** `docs/features/tools/README.md`, section "Sanitize and Obfuscate functions"
    - Make the changes listed in design.md "Documentation design": the first sentence; the Warning note with "last resort" kept and the not-masked list; the label bullet with the eleven Substring words and the three Exact words; the `key=value` bullet with the `pin=` example; the Authorization bullet, which replaces the sentence that a value with no scheme word is not masked; the arrays bullet with `cookies`, `set-cookie`, the four kept strings in an `Authorization` array and the array that holds an object; the new over-masking bullet; the PIN and one-time code sentence under "Mask modes"
    - Leave the existing example and its outputs as they are
    - _Requirements: 9.4, 12.3, 12.5, 12.6, 12.7_
  - [x] 5.2 Update "sanitize() Function"
    - **File:** `docs/features/tools/README.md`, section "sanitize() Function"
    - Replace the example with the one in design.md, which shows `password` masked in Tail and Full mode. Run it as a `node -e` probe and paste the real output if it differs
    - Replace the closing note about unmasked labels with the design text. Keep the "may miss sensitive information" note
    - _Requirements: 12.4, 12.5_
  - [x] 5.3 Check the documentation set
    - Re-read the two edited sections and the JSDoc of task 3.4: they state the same rules, every example runs as written and uses made-up values, and every relative link resolves
    - Run `timeout 300 npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`
    - **EXPECTED OUTCOME:** both pass. If a fence does not parse or a link does not resolve, fix the documentation
    - _Requirements: 9.3, 12.1, 12.8_
- [x] 6. CHANGELOG, final check and issue #274 (last task)
  - [x] 6.1 Add the CHANGELOG entry
    - Repeat the version lookup in `.kiro/steering/changelog-convention-package.md` now, not from earlier notes: read `version` in `package.json` (expected `1.4.2`) and find the heading that starts `## v1.4.2 ` in `CHANGELOG.md`
    - **Stop and tell the user** if that heading has a date, if `package.json` is no longer 1.4.2, if there is more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`. Do not write the entry anywhere else
    - Otherwise add the entry of design.md "CHANGELOG (final task)" with its sub-bullet under the existing `### Security` of `## v1.4.2 (unreleased)`, directly after the existing `sanitize()` entry and its sub-bullets. Change no dated section, heading, intro text or existing entry
    - Check: separator is ` - `; the entry names the eight New substring words, the three Exact words, the Authorization-family rule, the no-scheme rule, the array rule and the member-name fix; it says more values are masked in every environment, including some non-secret fields, and that names which only contain `pass`, `pin` or `otp` are not masked; it states "Affects v1.0.18 through v1.4.1" and that earlier logs may hold these values; it ends with `[Spec: 1-4-2-sanitize-does-not-mask-common-credential-labels](.kiro/specs/1-4-2-sanitize-does-not-mask-common-credential-labels/) addresses [#274](https://github.com/63klabs/cache-data/issues/274)`, using `bugs.url` from `package.json`; the sub-bullet is the exact PATCH sentence; it contains no exploit steps
    - _Requirements: 9.3, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10_
  - [x] 6.2 Run the final verification
    - Re-run `timeout 300 npm test -- test/documentation/` (the CHANGELOG link is scanned), `node scripts/audit-documentation.mjs` and `npm run test:types`
    - Run `timeout 900 npm test`. **EXPECTED OUTCOME:** exit code 0, same result as task 4.2
    - Confirm `package.json` still reads `1.4.2`, and `package-lock.json` and `src/lib/tools/DebugAndLog.class.js` are unchanged
    - _Requirements: 7.4, 12.8, 15.1, 15.2_
  - [x] 6.3 Check hygiene
    - `ps aux | grep jest | grep -v grep` returns nothing. No probe file or temp file from this work is left in the working tree or in `/tmp`
    - `git status` shows only: `src/lib/tools/utils.js`, `types/lib/tools/index.d.ts`, `test/utils/sanitize-value-rules-unit-tests.jest.mjs`, `test/utils/property/sanitize-property-tests.jest.mjs`, `test/utils/sanitize-performance-tests.jest.mjs`, `test/utils/sanitize-credential-labels-unit-tests.jest.mjs`, `test/utils/property/sanitize-credential-labels-property-tests.jest.mjs`, `docs/features/tools/README.md`, `CHANGELOG.md` and this spec directory
    - _Requirements: 15.5, 15.6_
  - [x] 6.4 Close GitHub issue #274
    - Only when tasks 6.1 to 6.3 have passed (Requirement 14.1)
    - Run `gh issue view 274 --repo 63Klabs/cache-data --json state,title`. Continue only if `state` is `OPEN` and `title` is exactly "sanitize() does not mask common credential labels (password, credential, x-authorization, cookie)". Otherwise do not comment or close, and report the state to the user
    - Run `gh issue close 274 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`. Name the repository explicitly, because `origin` is CodeCommit and the GitHub remote is `github`
    - If `gh` is missing, not authenticated or a command fails, stop and report the error. Do not retry through another tool or API. Touch no other issue, including #273, #276 and #277
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7_
  - [x] 6.5 Report to the user, and ask before any commit, tag or publish
    - Summarize what changed, the red and green results from 2.6 and 3.5, the timing figures from 4.4, the three seeds from 4.3, the suite result and the state of #274
    - State the residual limits: names that only contain `pass`, `pin` or `otp` are not masked; a password in URL user info is not masked (#277); free text such as `Authorization: Bearer ...` inside a string is not masked; JSON held in a string value is not masked (#273); a Secret or Authorization array that holds an object leaves its string elements readable; some non-secret fields are now masked; `DEV` and `TEST` print the last digit of a 4-digit PIN; logs written by earlier versions are unchanged
    - Don't commit, tag, publish, or push without explicit instruction
    - _Requirements: 15.6_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3", "2.4", "2.5"] },
    { "id": 2, "tasks": ["2.6"] },
    { "id": 3, "tasks": ["3.1"] },
    { "id": 4, "tasks": ["3.2"] },
    { "id": 5, "tasks": ["3.3"] },
    { "id": 6, "tasks": ["3.4"] },
    { "id": 7, "tasks": ["3.5"] },
    { "id": 8, "tasks": ["3.6"] },
    { "id": 9, "tasks": ["4.1", "4.2"] },
    { "id": 10, "tasks": ["4.3", "4.4"] },
    { "id": 11, "tasks": ["5.1", "5.2"] },
    { "id": 12, "tasks": ["5.3"] },
    { "id": 13, "tasks": ["6.1"] },
    { "id": 14, "tasks": ["6.2", "6.3"] },
    { "id": 15, "tasks": ["6.4"] },
    { "id": 16, "tasks": ["6.5"] }
  ]
}
```

**Critical path:** 1 → 2 → 3 → 4 → 5 → 6.

**Ordering constraints:**

- Task 1 finishes before anything changes, so the baselines describe the current tree. Task 1.3 is a gate: a probe that disagrees with the design stops the work.
- Task 2.6 runs before task 3.1. A test that passes before the change does not prove the change, so the red run is a gate.
- Tasks 3.1 to 3.4 all edit `utils.js`, so they run one after the other. Tasks 5.1 and 5.2 edit separate sections of one file; run them one after the other if the agent cannot edit a file in parallel safely.
- Task 4.2 is a hard gate: the suite must be green before the documentation work, because the documentation tests scan the edited source and docs.
- Task 4.4 times code while no other test runs, so it runs after 4.2 and alone if the machine is busy.
- Task 6.1 stops if the version lookup fails. Task 6.4 runs only after 6.1 to 6.3 pass, and it is the only task that acts outside the working tree.

## Notes

### Requirement to task map

| Requirement | Tasks |
|---|---|
| 1. New substring words | 1.3, 2.3, 2.4, 3.1, 3.5 |
| 2. Exact labels | 2.3, 2.4, 3.1, 3.5 |
| 3. Authorization-family names | 1.3, 2.3, 2.4, 3.1, 3.3, 3.5 |
| 4. No scheme word | 2.1, 2.3, 2.4, 3.1 |
| 5. Authorization arrays | 2.3, 2.4, 3.2, 3.3 |
| 6. Cookies | 2.1, 2.3 |
| 7. Unchanged surface | 1.3, 2.1, 3.3, 3.4, 3.5, 3.6, 4.2, 6.2 |
| 8. Linear time | 2.5, 3.1, 4.4 |
| 9. Security | 1.3, 2.3, 2.4, 3.2, 3.3, 3.6, 5.1, 5.3, 6.1 |
| 10. Neighbor keys | 2.2 |
| 11. Tests | 2.1 to 2.6, 3.5 |
| 12. JSDoc, types and docs | 3.4, 4.1, 5.1, 5.2, 5.3, 6.2 |
| 13. CHANGELOG | 6.1 |
| 14. Close #274 | 6.4 |
| 15. Validation | 1.1, 1.2, 3.5, 3.6, 4.2, 4.3, 6.2, 6.3 |

### Decision to task map

| Decision | Tasks |
|---|---|
| 1 (substring words, exact labels for `pass`, `pin`, `otp`) | 2.3, 2.4, 3.1, 5.1 |
| 2 (names ending in `authorization`, scheme kept) | 2.3, 2.4, 3.1 |
| 3 (no scheme word masked whole) | 2.1, 2.3, 3.1 |
| 4 (Authorization arrays per element) | 2.3, 2.4, 3.2, 3.3 |
| 5 (`cookie` masked whole) | 2.1, 2.3 |
| 6 (`session`, `jwt`; no `bearer`) | 2.3, 2.4, 3.1 |
| 7 (PATCH with the recorded departure) | 6.1 |
| 8 (separate Security entry linking #274) | 6.1 |
| 9 (S1 and S2 spun off as #276 and #277) | 6.4, 6.5 |
| 10 (member-name rescan) | 2.3, 2.4, 2.5, 3.2, 3.3 |
| 11 (four strings kept in Authorization arrays) | 2.3, 3.2 |

### Related documentation

- [requirements.md](requirements.md) - the 15 requirements these tasks satisfy
- [design.md](design.md) - the pattern, helpers, result matrix, test design, documentation text and CHANGELOG content
- [PLAN.md](PLAN.md) - the assessment, probes and Decisions 1 to 11
- [ISSUE.md](ISSUE.md) - the original report
