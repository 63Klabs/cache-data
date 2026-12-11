# Implementation Plan

## Overview

Ordering follows [design.md](design.md). This spec adds a URL user-info rule to `sanitize()` in `src/lib/tools/utils.js`: one new private constant `SANITIZE_URL_USERINFO`, one alternative appended to `SANITIZE_SECRET_PATTERN_SOURCE`, and a loop head and `userinfo` branch in `maskJsonText()` with a one-match lookahead for label-rule precedence. It adds a Frozen oracle of the Current implementation, two new test files, one premise test, nine timing cases, JSDoc in `utils.js` and `types/lib/tools/index.d.ts`, three edits to `docs/features/tools/README.md`, one CHANGELOG Security entry, and closes GitHub issue #277. The label rules, value rules, Tail and Full modes, `obfuscate()`, the 200,000-character cap and the error objects are unchanged. The tests are written first and run red.

- **Task 1 records baselines** before anything changes, and checks the "Current" column of design.md "Pre-design measurements" against the unchanged code.
- **Task 2 adds the oracle and the tests** and runs them against the unchanged source. They must fail for the reasons in design.md "Fail-before checks".
- **Task 3 changes the source** (constants, `maskJsonText()`, the `sanitize()` JSDoc, the type declaration JSDoc) and runs the tests green.
- **Task 4 is a checkpoint:** documentation tests, the full suite, three `FC_SEED` runs and the timing measurement, with code and tests complete.
- **Task 5 writes the documentation** and runs the documentation tests.
- **Task 6 is the CHANGELOG, the final check and closing #277.** The CHANGELOG is the last file this spec writes outside its own directory (AGENTS.md 7.2), and the issue is closed only after every check of Requirement 12 passes (Requirement 13.1).

**Test execution:** use `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js <path>` for one file, `timeout 300` for several files or a directory, and `timeout 900 npm test` for the suite. Never write a test that runs `npm test`. Check for stray processes with `ps aux | grep jest | grep -v grep` before and after every run. The `timeout` matters here: if the held `null` of the lookahead is lost, `maskJsonText()` restarts the scan from 0 and loops (design.md "Held null").

**Probes:** run a throwaway probe as one plain `node -e '<script>'` command from the repository root, with no heredoc. `src/lib/tools/utils.js` is CommonJS, so `require("./src/lib/tools/utils.js")` works directly. To load the Frozen oracle, use `node --input-type=module -e '<script>'` with `await import("./test/helpers/sanitize-1e531ef.mjs")`. Write no probe file into the working tree. Use made-up values only (`EXAMPLE-pw`, `EXAMPLEpw`, `ghp_EXAMPLE123456`).

**Linting:** the repository is not lint-clean (Jest globals are undeclared in `eslint.config.js`). Lint only the files this spec touches, with `npx eslint <files>`, and compare against the baseline from task 1.2. Import `describe`, `it`, `expect`, `jest`, `beforeEach` and `afterEach` from `@jest/globals` in every new test file, as needed. The oracle file carries the `/* eslint-disable */` header of design.md and is not linted for errors. Ignore the `MODULE_TYPELESS_PACKAGE_JSON` warning, and do not add `"type": "module"` to `package.json`.

**No AWS or network access:** no task calls AWS. The `ApiRequest` test never calls `send()`. No task changes `package.json`, `package-lock.json`, `src/lib/tools/DebugAndLog.class.js`, `src/lib/tools/ApiRequest.class.js` or `test/types/consumer-tools.ts` (Requirement 5.4).

**Constraints that come from existing standards:**

- No test file starts a child process, calls `npm test` or calls AWS (Requirement 9.9).
- Do not pass a `seed` option to `fc.assert`; the global `FC_SEED` hook seeds every call. Build every generator safe by construction as in design.md "File Q", and do not `.filter()` any generator. Use `numRuns: 100` in each property (Requirement 9.8).
- Edit only these existing tests: the header comment and the `describe("generator premises")` block of `test/utils/property/sanitize-property-tests.jest.mjs`, and the `cases` list and header comment of `test/utils/sanitize-performance-tests.jest.mjs`. If any other existing test fails, stop and report it to the user; do not edit or skip it (Requirement 5.7).
- Do not change the Label rules, `obfuscate()`, `keptTailLength()`, `maskPartialEscape()`, `maskStringValue()`, `maskNumberValue()`, `maskSecretArray()`, `maskAuthorizationValue()`, `labelRunStart()`, the body of `sanitize()`, `module.exports` of `utils.js`, `src/lib/tools/index.js` or `src/index.js` (Requirements 5.1 to 5.3). Inside `maskJsonText()`, only the loop head, the `held` variable and the new `userinfo` branch change (Requirement 5.5).
- No new export, option, class, file under `src/` or dependency (Requirement 5.3). `SANITIZE_URL_USERINFO` is a module-private `const`.
- No new code writes to a log or puts a value in an error (Requirement 7.2).
- Edit source files by searching for text, not by line number, because earlier edits move the lines. At `1e531ef`, `SANITIZE_SECRET_PATTERN_SOURCE` starts at line 98 of `utils.js`, `maskJsonText` at line 276, and the `while ((match = pattern.exec(text)) !== null)` loop head at line 282.
- Tabs for indentation, double quotes, semicolons (AGENTS.md 4.1). `// >!` marks security-relevant comments, as elsewhere in the file.
- Documentation examples use made-up values and must run as written.
- Do not commit, tag, publish or push without explicit instruction. Open no GitHub issue. Close, comment on or edit no issue other than #277, and #277 only in task 6.4 (Requirement 13.7).

## Tasks

- [x] 1. Record the baselines (BEFORE any change)
  - [x] 1.1 Record the suite baseline
    - Confirm `git rev-parse --short HEAD` is `1e531ef` and `git diff 1e531ef -- src/lib/tools/utils.js` is empty. If not, stop and report it to the user, because the Frozen oracle and the "Current" column come from `1e531ef`
    - Run `ps aux | grep jest | grep -v grep` (expect nothing), then `timeout 900 npm test` on the unchanged tree. design.md recorded 285 suites passed, 1 skipped, 5,380 tests passed, 4 skipped
    - Record the pass and fail counts and every failing test in this task's completion notes. A failure here is pre-existing; leave it for the checkpoint in task 4
    - Run each of `test/utils/property/sanitize-property-tests.jest.mjs`, `test/utils/property/sanitize-credential-labels-property-tests.jest.mjs` and `test/utils/sanitize-performance-tests.jest.mjs` alone. **EXPECTED OUTCOME:** all pass. Record the test count per file
    - `git status` shows only the untracked files of this spec directory
    - _Requirements: 12.1, 12.3_
  - [x] 1.2 Record the lint baseline
    - Run `npx eslint src/lib/tools/utils.js test/utils/property/sanitize-property-tests.jest.mjs test/utils/sanitize-performance-tests.jest.mjs`
    - Record the error and warning counts per file. Task 3.5 compares against them
    - _Requirements: 12.1_
  - [x] 1.3 Check the current behavior against the design
    - Probe with `node -e` commands the "Current" column of design.md "Pre-design measurements", in Tail mode and in Full mode where the table gives a Full value. Include at least: `databaseUrl` and `endpoint` from the issue; `https://ghp_EXAMPLE123456@github.com/o/r.git`; the `?token=` URL; `{ tokenUrl: "https://u:EXAMPLEpw@h/" }`; the five URLs of Requirement 3.3 (`apikey:`, `x-access-token:`, `u:x&key=v`, `tokenstore://`, `foo+token://`); `https://pass:EXAMPLEsecret@host/x`; `a.token://u:EXAMPLEpw@h/x`; `https://u:EXAMPLEpw@host:key=1/`; and `new ApiRequest({ uri: "https://jane:EXAMPLEpw@api.example.com/v1/x" }).toObject()` (require `./src/lib/tools/ApiRequest.class.js`, never call `send()`)
    - **EXPECTED OUTCOME:** every value matches the "Current" column, and every row marked "unchanged" is unchanged. If any value differs, stop and report it to the user before writing tests, because the expected values in file U come from these probes
    - _Requirements: 3.3, 5.6, 8.1_

- [x] 2. Add the oracle and the tests (red)
  - **Do not edit any file under `src/` or `types/` in this task**
  - [x] 2.1 Add the Frozen oracle
    - **File:** `test/helpers/sanitize-1e531ef.mjs`, following design.md "Frozen oracle"
    - Content: the header comment of the design (with the `/* eslint-disable ... */` first line), then the output of `git show 1e531ef:src/lib/tools/utils.js | sed -n '42,416p'` unchanged (from the blank line before the JSDoc of `obfuscate()` to the blank line after the closing `};` of `sanitize()`), then `export { sanitize as sanitize1e531ef };`
    - Confirm the copied range holds no `require(` outside a JSDoc comment (the only hit is the `@example` line inside the `sanitize()` JSDoc)
    - Probe with `node --input-type=module -e`: import the oracle and `require` the unchanged `utils.js` via `createRequire`, and check that both give the same output for the probes of task 1.3, in both modes. **EXPECTED OUTCOME:** identical. If not, the copied range is wrong; fix the oracle
    - Nothing under `src/` imports this file
    - _Requirements: 9.6_
  - [x] 2.2 Add the premise test
    - **File:** `test/utils/property/sanitize-property-tests.jest.mjs`
    - Add the test "no neighborValue string contains \":\", so P5 cannot draw a URL" to the existing `describe("generator premises")` block, as in design.md "Changes to `test/utils/property/sanitize-property-tests.jest.mjs`", with `numRuns: 1000`
    - Update the header comment: add this premise and name this spec. Change nothing else; P1 to P7 and every generator stay as they are. `git diff` of the file shows only the header and the new test
    - _Requirements: 9.7, 9.8_
  - [x] 2.3 Add file U
    - **File:** `test/utils/sanitize-url-userinfo-unit-tests.jest.mjs`, following design.md "File U"
    - Header comment in the format of the existing suite (purpose, setup, teardown, related tests). Import `sanitize` from `../../src/lib/tools/index.js`, `sanitize1e531ef` from `../helpers/sanitize-1e531ef.mjs` and `ApiRequest` from `../../src/lib/tools/ApiRequest.class.js`. `FULL = { shouldMaskAll: true }`, `MASK = "**********"`
    - Blocks, each with the cases in the design table, each asserting the Tail and the Full output: "any key, any scheme"; "scheme boundaries"; "after a JSON escape"; "where the user info ends"; "no user info"; "what is masked"; "label rules keep precedence"; "JSON held in a string"; "ApiRequest"
    - Expected outputs are the "New Tail" and "New Full" columns of design.md "Pre-design measurements", written as exact strings. Build the 32- and 33-character schemes with `"a".repeat(32)` and `"x".repeat(33)`, and the escape cases with `"\n"`, `"\r"`, `"\t"`, `"\u0001"`, `"\b"` and `"\\"` in the JavaScript value
    - In "label rules keep precedence", assert the Requirement 3.3 Tail strings exactly, and assert the Full output with `toEqual(sanitize1e531ef(obj, FULL))`. Assert the `tokens` array and the `Authorization` cases with `toEqual(sanitize1e531ef(obj, options))` in both modes
    - In "JSON held in a string" and for the `\u0001`, `\b` and `\\` cases, also assert that `JSON.parse(JSON.stringify(result))` does not throw
    - In "what is masked", pin the accepted over-masking `https://example.com,a@b.com` with a comment naming Requirement 2.9
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 3.1, 3.2, 3.3, 4.1, 4.2, 4.3, 4.4, 7.3, 8.1, 8.2, 9.1, 9.9, 9.10_
  - [x] 2.4 Add file Q
    - **File:** `test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs`, following design.md "File Q". Same header format. Import `sanitize` from `../../../src/lib/tools/index.js` and `sanitize1e531ef` from `../../helpers/sanitize-1e531ef.mjs`
    - Add the generators of the design exactly: `DIGIT`, `LETTER`, `units`, `schemeGen`, `userInfoGen`, `hostGen`, `pathGen`, `keyGen`, `noUrlUnit`, `noSchemeText`, `authorityNoAt`, `pathWithAt`, `SUBSTRING_WORDS`, `EXACT_WORDS`, `anyCase`, `substringWord`, `exactWord`, `schemeLabel`, `schemePrefix`, `labelInScheme`, `userInfoLabel`, `userInfoPrefix` and `userInfoWithLabel`. Keep the comments that say they are safe by construction. No `.filter()` on any of them
    - Properties U1 (equivalence), U2 (boundary) and U3 (precedence) as in the design table, each in both modes. U1's oracle is `sanitize({ key: ui }, options).key`; do not copy any value rule into the test. U2 asserts the input is unchanged. U3 asserts `toEqual(sanitize1e531ef(obj, options))`. `numRuns: 100` in each, no `seed` option
    - _Requirements: 2.1, 2.2, 1.7, 3.2, 9.2, 9.3, 9.4, 9.5, 9.8, 9.9, 9.10_
  - [x] 2.5 Add the timing cases
    - **File:** `test/utils/sanitize-performance-tests.jest.mjs`
    - Add the nine entries of design.md "File D changes" to `cases`, after the existing entries, with the comment naming this spec and Requirement 6.3. Do not change `MAX_RATIO` (4), the ratio assertion, the timing method, the sample counts or the existing cases. Update the header comment to name this spec and the new shapes
    - Confirm the file's existing assertion that each JSON text is under 200,000 characters covers the new inputs (largest is 180,017)
    - _Requirements: 6.2, 6.3, 9.9_
  - [x] 2.6 Run the tests against the unchanged source
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/utils/sanitize-url-userinfo-unit-tests.jest.mjs test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs test/utils/property/sanitize-property-tests.jest.mjs test/utils/sanitize-performance-tests.jest.mjs`
    - **EXPECTED OUTCOME:** each row of design.md "Fail-before checks" has at least one failing case (Requirements 1, 2, 4 and 8). In file U, "any key, any scheme", "after a JSON escape", "where the user info ends", "what is masked", "ApiRequest", the 32-character scheme case and the masked cases of "JSON held in a string" fail. "no user info", "label rules keep precedence", the 33-character and no-`://` cases, the `url`/`email` body and the literal-`"` case pass. In file Q, U1 fails; U2 and U3 pass. The premise test, P1 to P7 and every timing case pass
    - A file that fails to load, or a failure for any other reason, is a defect in the test. Fix the test, not the source
    - Record the failing case names in the completion notes, and confirm `ps aux | grep jest | grep -v grep` returns nothing
    - _Requirements: 9.11_

- [x] 3. Change the source (green)
  - [x] 3.1 Add the URL user-info constant and alternative
    - **File:** `src/lib/tools/utils.js`
    - Add `SANITIZE_URL_USERINFO` just above `SANITIZE_SECRET_PATTERN_SOURCE`, with the pattern and the four comment lines (two of them `// >!`) of design.md "Constants"
    - Append `` `|${SANITIZE_URL_USERINFO}` `` as the last top-level alternative of `SANITIZE_SECRET_PATTERN_SOURCE`, after the closing `` `)` `` of the Authorization alternative, with the comment "URL user info in any string, tried after the label rules at the same position". The label and Authorization alternatives do not change. `SANITIZE_SECRET_PATTERN_FLAGS` stays `gid`
    - Probe: `new RegExp(SANITIZE_SECRET_PATTERN_SOURCE, "gid")` compiles (check with a `node -e` that requires the module), and group names are unique
    - _Requirements: 1.1, 1.3, 1.4, 1.6, 1.8, 1.9, 6.1_
  - [x] 3.2 Change the loop and add the `userinfo` branch in `maskJsonText()`
    - **File:** `src/lib/tools/utils.js`
    - Apply the code of design.md "`maskJsonText(text, shouldMaskAll)`": declare `let held;` with its two comment lines after `let copiedTo = 0;`; replace the `while ((match = pattern.exec(text)) !== null)` head with `for (;;)`, `const match = (held !== undefined) ? held : pattern.exec(text);`, `held = undefined;` and `if (match === null) { break; }`; add the `userinfo` branch with its `// >!` comments as the first branch after `groups` and `spans` are read
    - Check that every use of `match` in the unchanged body still refers to the new `const match`, and that no other `let match` is left
    - Keep the array branch, the number and string branches, the `rescanFrom` rescan, the positional insert and the zero-length-match guard as they are. The empty User info (`https://@host/`) runs the lookahead and pushes nothing
    - _Requirements: 2.1, 2.2, 2.6, 2.7, 3.2, 3.4, 3.5, 5.5_
  - [x] 3.3 Update the JSDoc and the type declaration JSDoc
    - **File:** `src/lib/tools/utils.js`: in the `sanitize()` JSDoc, add the URL paragraph after the Authorization paragraph, add the URL sentence to the mode paragraph, replace the "last resort" paragraph, and add the third `@example`, all as in design.md "JSDoc of `sanitize()`". Keep the other paragraphs, `@param`, `@returns`, the other tags and the two existing examples as they are
    - **File:** `types/lib/tools/index.d.ts`: give the JSDoc above `export function sanitize(...)` the same new and rewritten paragraphs and the added example. The signature line does not change
    - Run all three `@example` blocks as `node -e` probes and paste the real output into both files if it differs from the design
    - _Requirements: 7.4, 10.1, 10.2, 10.3_
  - [x] 3.4 Run the tests green
    - Re-run the command from task 2.6. **EXPECTED OUTCOME:** all four files pass
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/utils/sanitize-value-rules-unit-tests.jest.mjs test/utils/sanitize-credential-labels-unit-tests.jest.mjs test/utils/property/sanitize-credential-labels-property-tests.jest.mjs test/utils/sanitize-obfuscate-tests.jest.mjs`, then `timeout 300 npm run test:utils` and `timeout 300 npm run test:logging`. **EXPECTED OUTCOME:** pass. A failing existing test stops the work and goes to the user (Requirement 5.7)
    - Run `npm run test:types`. **EXPECTED OUTCOME:** passes
    - _Requirements: 5.6, 5.7, 9.12, 12.2, 12.3_
  - [x] 3.5 Lint and check the diff
    - Run `npx eslint` on `src/lib/tools/utils.js`, `test/utils/property/sanitize-property-tests.jest.mjs`, `test/utils/sanitize-performance-tests.jest.mjs` and the two new test files. **EXPECTED OUTCOME:** no more errors per existing file than the baseline in 1.2, and 0 errors in the two new files
    - Check `git diff src/lib/tools/utils.js`: the only code changes are the new constant, the appended alternative, the `held` variable, the loop head and the `userinfo` branch, plus the `sanitize()` JSDoc. No change inside the label alternative, the Authorization alternative, the helpers listed under "Constraints" or the body of `sanitize()`, and `module.exports` is unchanged. `grep -n "process.env\|DebugAndLog\|console\." src/lib/tools/utils.js` finds nothing new
    - Check `git diff --stat`: only `src/lib/tools/utils.js`, `types/lib/tools/index.d.ts` and the two existing test files are modified, besides the three new test files and this spec directory
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 7.2, 12.6_

- [x] 4. Checkpoint: code and tests complete
  - [x] 4.1 Run the documentation tests
    - Run `timeout 300 npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`
    - **EXPECTED OUTCOME:** both pass. The JSDoc validation reads the `sanitize()` JSDoc. If it fails, fix the JSDoc, not the test
    - _Requirements: 10.9_
  - [x] 4.2 Run the full suite
    - Run `ps aux | grep jest | grep -v grep`, then `timeout 900 npm test`
    - **EXPECTED OUTCOME:** exit code 0, or only the failures recorded in 1.1. design.md "Pre-design measurements" found no existing test affected. Any new failure blocks the documentation work; a failure in an existing test goes to the user, and is not edited or skipped
    - _Requirements: 5.7, 12.1_
  - [x] 4.3 Run each new or changed file alone and under three seeds
    - Run each of the four files of task 2.6 alone with `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js <file>`. **EXPECTED OUTCOME:** each passes
    - Run file Q, `test/utils/property/sanitize-property-tests.jest.mjs` and `test/utils/property/sanitize-credential-labels-property-tests.jest.mjs` with `FC_SEED=1`, `FC_SEED=42` and `FC_SEED=20261210`, for example `FC_SEED=42 timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs`. **EXPECTED OUTCOME:** each run passes. A failure is a counterexample to investigate, not a flake
    - Confirm no Jest process is left
    - _Requirements: 12.3, 12.4, 12.5_
  - [x] 4.4 Measure the timing on the implemented code
    - With `node -e` probes, time the three hostile inputs and the test event of design.md "Requirement 6.4 measurement" on the new code: one warm-up call, then the median of 7 runs with `process.hrtime.bigint()`. Time the Current implementation on the same machine through the Frozen oracle (`node --input-type=module -e`)
    - **EXPECTED OUTCOME:** on `"a://" + "x".repeat(180000)` and the `a://u:` repeated input, the new median is within 1.5 times the Current median (design measured x0.96 and x0.97). On `"a://x@".repeat(30000)`, the new median is below the Current median of the first input (design measured 25.7 ms against 154.0 ms). If any check fails, stop and report to the user
    - Record the figures in the completion notes. design.md already holds the Requirement 6.4 measurement; do not edit design.md
    - _Requirements: 6.2, 6.4_

- [x] 5. Documentation
  - [x] 5.1 Update "Sanitize and Obfuscate functions"
    - **File:** `docs/features/tools/README.md`, section "Sanitize and Obfuscate functions"
    - Make the changes listed in design.md "Documentation design": the first sentence; the Warning note, which keeps "last resort" and "Care should be taken", removes `https://user:pass@host` from the not-masked list, lists what is still not masked and adds "URLs inside such a string are masked"; the new URL bullet after the `key=value` bullet; `databaseUrl` added to the example object after `queryString`, with its output in both output blocks; the URL sentence under "Mask modes" after the PIN sentence
    - Run the edited example as a `node -e` probe and paste the real output if it differs. The other outputs of the example must not change
    - _Requirements: 7.4, 10.4, 10.5, 10.6, 10.8_
  - [x] 5.2 Update "sanitize() Function" and the client IP section
    - **File:** `docs/features/tools/README.md`
    - In section "sanitize() Function", replace the closing note that starts "Only the labels listed in" with the design text. The example does not change
    - Find the sentence "It is a last resort and does not mask JSON held inside a string, such as `event.body`, so do not log the value." in the "Never log the header or the secret." bullet and replace it with the design text (R9). Change nothing else in that bullet
    - _Requirements: 10.5, 10.7_
  - [x] 5.3 Check the documentation set
    - Re-read the edited sections and the JSDoc of task 3.3: they state the same rules, every example runs as written and uses made-up values, and every relative link resolves. `grep -n "user:pass@host" docs/features/tools/README.md src/lib/tools/utils.js types/lib/tools/index.d.ts` finds the string only in the "no `scheme://`" lists, never as a URL that is "not masked"
    - Run `timeout 300 npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`
    - **EXPECTED OUTCOME:** both pass. If a fence does not parse or a link does not resolve, fix the documentation
    - _Requirements: 7.3, 10.2, 10.9_

- [x] 6. CHANGELOG, final check and issue #277 (last task)
  - [x] 6.1 Add the CHANGELOG entry
    - Repeat the version lookup in `.kiro/steering/changelog-convention-package.md` now, not from earlier notes: read `version` in `package.json` (expected `1.4.2`) and find the heading that starts `## v1.4.2 ` in `CHANGELOG.md`
    - **Stop and tell the user** if that heading has a date, if `package.json` is no longer 1.4.2, if there is more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`. Do not write the entry anywhere else
    - Otherwise add the entry of design.md "CHANGELOG (final task)" with its sub-bullet under the existing `### Security` of `## v1.4.2 (unreleased)`, directly after the existing `sanitize()` entries and their sub-bullets. Change no dated section, heading, intro text or existing entry
    - Check: separator is ` - `; the entry says the user info of a `scheme://` URL in any string value, user name and password, is masked up to the last `@` in the same mode as a labelled secret; that URLs a label rule already masks keep their output; that more values are masked in every environment, including database user names in URLs, so log queries that match them need updating; "Affects v1.0.18 through v1.4.1" and that logs written by those versions may hold such passwords; it ends with `[Spec: 1-4-2-sanitize-does-not-mask-the-password-in-a-url-s](.kiro/specs/1-4-2-sanitize-does-not-mask-the-password-in-a-url-s/) addresses [#277](https://github.com/63klabs/cache-data/issues/277)`, using `bugs.url` from `package.json`; the sub-bullet is the exact PATCH sentence; it contains no exploit steps
    - _Requirements: 7.3, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9, 11.10_
  - [x] 6.2 Run the final verification
    - Re-run `timeout 300 npm test -- test/documentation/` (the CHANGELOG link is scanned), `node scripts/audit-documentation.mjs` and `npm run test:types`
    - Run `timeout 900 npm test`. **EXPECTED OUTCOME:** exit code 0, same result as task 4.2
    - Confirm `package.json` still reads `1.4.2`, and `package-lock.json`, `src/lib/tools/DebugAndLog.class.js`, `src/lib/tools/ApiRequest.class.js` and `test/types/consumer-tools.ts` are unchanged
    - _Requirements: 5.4, 10.9, 12.1, 12.2_
  - [x] 6.3 Check hygiene
    - `ps aux | grep jest | grep -v grep` returns nothing. No probe file or temp file from this work is left in the working tree or in `/tmp`
    - `git status` shows only: `src/lib/tools/utils.js`, `types/lib/tools/index.d.ts`, `docs/features/tools/README.md`, `CHANGELOG.md`, `test/utils/sanitize-performance-tests.jest.mjs`, `test/utils/property/sanitize-property-tests.jest.mjs`, `test/helpers/sanitize-1e531ef.mjs`, `test/utils/sanitize-url-userinfo-unit-tests.jest.mjs`, `test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs` and this spec directory
    - _Requirements: 12.5, 12.6_
  - [x] 6.4 Close GitHub issue #277
    - Only when tasks 6.1 to 6.3 have passed (Requirement 13.1)
    - Run `gh issue view 277 --repo 63Klabs/cache-data --json state,title`. Continue only if `state` is `OPEN` and `title` is exactly "sanitize() does not mask the password in a URL's user info (scheme://user:password@host)". Otherwise do not comment or close, and report the state to the user
    - Run `gh issue close 277 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`. Name the repository explicitly, because `origin` is CodeCommit and the GitHub remote is `github`
    - If `gh` is missing, not authenticated or a command fails, stop and report the error. Do not retry through another tool or API. Touch no other issue, including #273, #274 and #276
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7_
  - [x] 6.5 Report to the user, and ask before any commit, tag or publish
    - Summarize what changed, the red and green results from 2.6 and 3.4, the timing figures from 4.4, the three seeds from 4.3, the suite result and the state of #277
    - State the residual limits: URLs with no `scheme://` (`//user:pass@host`, `user:pass@host`, `git@host:org/repo`) are not masked; a user info that holds a literal `"` is not masked; credentials in a URL path or fragment are not masked; labelled values in JSON held in a string value are not masked (#273); X-Ray metadata still carries the full URL (Decision 5); `DEV` and `TEST` print up to 4 characters of the user info; in Full mode, member names that differ only in their URL user info collapse (R5); some non-secret text is masked, such as the database user name and `example.com,a` in `https://example.com,a@b.com`; logs written by earlier versions are unchanged
    - Don't commit, tag, publish, or push without explicit instruction
    - _Requirements: 12.6_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.5"] },
    { "id": 2, "tasks": ["2.3", "2.4"] },
    { "id": 3, "tasks": ["2.6"] },
    { "id": 4, "tasks": ["3.1"] },
    { "id": 5, "tasks": ["3.2"] },
    { "id": 6, "tasks": ["3.3"] },
    { "id": 7, "tasks": ["3.4"] },
    { "id": 8, "tasks": ["3.5"] },
    { "id": 9, "tasks": ["4.1", "4.2"] },
    { "id": 10, "tasks": ["4.3", "4.4"] },
    { "id": 11, "tasks": ["5.1"] },
    { "id": 12, "tasks": ["5.2"] },
    { "id": 13, "tasks": ["5.3"] },
    { "id": 14, "tasks": ["6.1"] },
    { "id": 15, "tasks": ["6.2", "6.3"] },
    { "id": 16, "tasks": ["6.4"] },
    { "id": 17, "tasks": ["6.5"] }
  ]
}
```

**Critical path:** 1 → 2 → 3 → 4 → 5 → 6.

**Ordering constraints:**

- Task 1 finishes before anything changes, so the baselines describe the current tree. Task 1.3 is a gate: a probe that disagrees with the design stops the work.
- Task 2.1 comes before 2.3 and 2.4, because both import the Frozen oracle, and its equivalence probe must run while `utils.js` is still at `1e531ef`.
- Task 2.6 runs before task 3.1. A test that passes before the change does not prove the change, so the red run is a gate.
- Tasks 3.1 to 3.3 all edit `utils.js`, so they run one after the other. Tasks 5.1 and 5.2 edit the same file, so they run one after the other.
- Task 4.2 is a hard gate: the suite must be green before the documentation work, because the documentation tests scan the edited source and docs.
- Task 4.4 times code while no other test runs, so it runs after 4.2 and alone if the machine is busy.
- Task 6.1 stops if the version lookup fails. Task 6.4 runs only after 6.1 to 6.3 pass, and it is the only task that acts outside the working tree.

## Notes

### Requirement to task map

| Requirement | Tasks |
|---|---|
| 1. URL user-info rule | 2.3, 2.4, 3.1, 3.4 |
| 2. What is masked | 2.3, 2.4, 3.2, 3.4 |
| 3. Precedence | 1.3, 2.1, 2.3, 2.4, 3.2 |
| 4. Escapes and JSON in a string | 2.3, 3.1 |
| 5. Unchanged surface | 1.3, 3.2, 3.4, 3.5, 4.2, 6.2 |
| 6. Linear time | 2.5, 3.1, 4.4 |
| 7. Security | 2.3, 3.3, 3.5, 5.1, 5.3, 6.1 |
| 8. `ApiRequest` log path | 1.3, 2.3 |
| 9. Tests | 2.1 to 2.6, 3.4 |
| 10. JSDoc, types and docs | 3.3, 4.1, 5.1, 5.2, 5.3, 6.2 |
| 11. CHANGELOG | 6.1 |
| 12. Validation | 1.1, 1.2, 3.4, 3.5, 4.2, 4.3, 6.2, 6.3 |
| 13. Close #277 | 6.4 |

### Decision to task map

| Decision | Tasks |
|---|---|
| 1 (mask the whole user info, user name and password) | 2.3, 2.4, 3.2, 5.1 |
| 2 (any RFC 3986 scheme, 1 to 32 characters) | 2.3, 2.4, 3.1 |
| 3 (label rules keep precedence, Frozen oracle) | 2.1, 2.3, 2.4, 3.2, 3.3, 5.1 |
| 4 (PATCH in v1.4.2, separate Security entry linking #277) | 6.1 |
| 5 (no X-Ray spin-off) | 6.5 |
| 6 (one value up to the last `@`, empty user info unchanged) | 2.3, 2.4, 3.1, 3.2 |

### Related documentation

- [requirements.md](requirements.md) - the 13 requirements these tasks satisfy
- [design.md](design.md) - the pattern, the lookahead, the result matrix, test design, documentation text and CHANGELOG content
- [PLAN.md](PLAN.md) - the assessment, probes and Decisions 1 to 6
- [ISSUE.md](ISSUE.md) - the original report
