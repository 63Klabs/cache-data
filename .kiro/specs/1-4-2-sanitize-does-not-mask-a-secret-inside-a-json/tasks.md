# Implementation Plan

## Overview

Ordering follows [design.md](design.md). This spec makes `sanitize()` in `src/lib/tools/utils.js` parse a string value that holds a JSON object or array, mask it with the same rules and mode as a top-level object, and put the result back, up to 3 Levels deep. The change is private code in `utils.js`: two limit constants (`SANITIZE_JSON_STRING_DEPTH_LIMIT`, `SANITIZE_JSON_STRING_CANDIDATE_BUDGET`), the pattern constants `SANITIZE_JSON_STRING_TOKEN_SOURCE`, `SANITIZE_JSON_CANDIDATE_START_SOURCE`, `SANITIZE_WORD_LIST_GROUP` and `SANITIZE_SKIP_TEST_PATTERN`, the helpers `findJsonStringCandidates()`, `decodeJsonStringContent()`, `passesSkipTest()`, `planCandidateLevels()` and `maskJsonTextNested()`, the optional `parsed` parameter of `maskJsonText()`, and one call and one `// >!` comment in `sanitize()`. It adds a Frozen oracle of the Current implementation, two new test files, eleven timing cases, JSDoc in `utils.js` and `types/lib/tools/index.d.ts`, edits to three sections of `docs/features/tools/README.md`, and one CHANGELOG Security entry. The label rules, value rules, URL user-info rule, Tail and Full modes, `obfuscate()`, the 200,000-character limit and the two message objects are unchanged. The tests are written first and run red.

- **Task 1 is a gate, now closed.** The user chose the recommended option for each of the four "Open issues for the user" of design.md, and both design.md and requirements.md match.
- **Task 2 records baselines** before anything changes, and checks the "Current" column of design.md "Pre-design measurements" against the unchanged code.
- **Task 3 adds the oracle and the tests** and runs them against the unchanged source. They must fail as design.md "Fail-before checks" and Requirement 12.11 state.
- **Task 4 changes the source** in the order of design.md: constants, Phase 1 helpers, `maskJsonText()`, Phase 2 and `sanitize()`, then runs the tests green.
- **Task 5 is a checkpoint** after implementation: the full suite and the timing cases.
- **Task 6 writes the JSDoc, the type declaration JSDoc and the documentation.**
- **Task 7 is a checkpoint** after documentation: documentation tests, audit script, type test and the full suite.
- **Task 8 validates the change** against Requirement 15.
- **Task 9 is the CHANGELOG, the final check and closing #273.** The CHANGELOG is the last file this spec writes outside its own directory (AGENTS.md 7.2), and the issue is closed only after every check of Requirement 15 passes. Closing #273 was added at the user's request; no requirement names it.

**Test execution:** use `timeout 120 node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>` for one file (`timeout 300` for `test/utils/sanitize-performance-tests.jest.mjs`), `timeout 300` for several files or a directory, and `timeout 900 npm test` for the suite. Never write a test that runs `npm test` or starts a child process. Check for stray processes with `ps aux | grep -E "jest" | grep -v grep` before and after every run.

**Probes:** run a throwaway probe as one plain `node -e '<script>'` command from the repository root, with no heredoc. `src/lib/tools/utils.js` is CommonJS, so `require("./src/lib/tools/utils.js")` works directly. To load the Frozen oracle, use `node --input-type=module -e '<script>'` with `await import("./test/helpers/sanitize-6adcff3.mjs")`. Write no probe file into the working tree. Use made-up values only (`EXAMPLE-value-0123456789`, `EXAMPLE-pw-0123`, `EXAMPLEab`).

**Linting:** the repository is not lint-clean (Jest globals are undeclared in `eslint.config.js`). Lint only the files this spec touches, with `npx eslint <files>`, and compare against the baseline from task 2.2. Import `describe`, `it`, `expect`, `jest`, `beforeEach` and `afterEach` from `@jest/globals` in every new test file, as needed. The oracle file carries the `/* eslint-disable ... */` first line of design.md and is not linted for errors. Ignore the `MODULE_TYPELESS_PACKAGE_JSON` warning, and do not add `"type": "module"` to `package.json`.

**No AWS or network access:** no task calls AWS. No task changes `package.json`, `package-lock.json`, `src/lib/tools/DebugAndLog.class.js`, `src/lib/dao-cache.js`, `test/helpers/sanitize-v1-4-1.mjs` or `test/helpers/sanitize-1e531ef.mjs` (Requirements 8.4 and 9.4).

**Constraints that come from existing standards:**

- No test file starts a child process, calls `npm test` or calls AWS (Requirement 12.9).
- Do not pass a `seed` option to `fc.assert`; the global `FC_SEED` hook in `test/setup/fast-check-seed.mjs` seeds every call. Use `numRuns: 100` or more in each property. Build every generator safe by construction as in design.md "File Q", and do not `.filter()` any generator, least of all on the predicate a property asserts (Requirement 12.8).
- The only existing test file this spec edits is `test/utils/sanitize-performance-tests.jest.mjs`, and there only the `cases` list and the header comment. P5 in `test/utils/property/sanitize-property-tests.jest.mjs` and U2 in `test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs` stay unchanged (Requirement 9.3). If any existing test fails, stop and report it to the user; do not edit or skip it (Requirement 9.5).
- Do not change `SANITIZE_LABEL`, `SANITIZE_EXACT_LABEL`, `SANITIZE_URL_USERINFO`, `SANITIZE_SECRET_PATTERN_SOURCE`, `SANITIZE_ARRAY_ELEMENT_SOURCE`, `obfuscate()`, `keptTailLength()`, `maskPartialEscape()`, `maskStringValue()`, `maskNumberValue()`, `maskAuthorizationValue()`, `labelRunStart()`, `maskSecretArray()`, `module.exports` of `utils.js`, `src/lib/tools/index.js` or `src/index.js` (Requirements 8.1, 8.3 and 10.4). Inside `maskJsonText()`, only the four places named in design.md "`maskJsonText(text, shouldMaskAll, parsed)`" change. Inside `sanitize()`, only the masking call and its `// >!` comment change.
- No new export, option, class, environment variable, file under `src/` or dependency (Requirement 8.1). Every new constant and helper is module-private.
- No new code writes to a log, binds an error in a `catch`, or puts a value, mask, Candidate or input in an error (Requirements 7.6 and 11.2). Use `catch {` with no binding.
- Every mask is still inserted by position, never through `String.replace()` (Requirement 8.7).
- Edit source files by searching for text, not by line number, because earlier edits move the lines. At `6adcff3`, `SANITIZE_MAX_INPUT_LENGTH` is at line 72 of `utils.js`, `SANITIZE_LABEL_CHAR` at line 129, `maskJsonText` at line 284 and `sanitize` at line 429.
- Tabs for indentation, double quotes, semicolons (AGENTS.md 4.1). New helpers are `const name = function (...)` expressions with their own JSDoc block carrying `@private`. The closures inside `maskJsonText()` carry `//` comments, not JSDoc. `// >!` marks security-relevant comments, as elsewhere in the file.
- Documentation examples use made-up values and must run as written.
- Do not commit, tag, publish or push without explicit instruction. Open no GitHub issue. Close, comment on or edit no issue other than #273, and #273 only in task 9.4.

## Tasks

- [x] 1. Confirm the open issues with the user (gate, BEFORE any other task)
  - Resolved on 2026-12-11: the user chose the recommended option for each of the four "Open issues for the user" of design.md. design.md and requirements.md were updated to match before task 2
    - Issue 1, a Parsed Candidate with nothing masked: option A. Every Parsed Candidate is protected from the Outer pass, and one with nothing masked keeps its original text. requirements.md adds the glossary entry "Parsed Candidate" and uses it in Requirements 5.2, 5.3, 5.6 and 9.2
    - Issue 2, the text of a Handled string: option A. The replacement is `JSON.stringify(JSON.parse(masked))`, escaped back into the string. Requirement 3.2 says so
    - Issue 3, the exceptions of Requirement 11.1: reworded. The exception is now the class "text that the Frozen oracle hid only because it read a JSON escape as part of a value, where the new output equals the Level 0 output". The design is unchanged; Requirement 4.3 points to 11.1
    - Issue 4, the Skip test and a raw unpaired surrogate: option B. `SANITIZE_SKIP_TEST_PATTERN` gains two alternatives that match an unpaired surrogate, and the Skip test premise gains three cases. The glossary entry "Skip test" and Requirements 12.2 and 13.1 say so
  - No further confirmation is needed. Task 2 may start
  - _Requirements: 3.1, 3.2, 5.2, 5.6, 6.1, 9.2, 11.1_

- [x] 2. Record the baselines (BEFORE any change)
  - [x] 2.1 Record the suite baseline
    - Confirm `git rev-parse --short HEAD` is `6adcff3` and `git diff 6adcff3 -- src/lib/tools/utils.js` is empty. If not, stop and report it to the user, because the Frozen oracle and the "Current" column come from `6adcff3`
    - Run `ps aux | grep -E "jest" | grep -v grep` (expect nothing), then `time timeout 900 npm test` on the unchanged tree
    - Record the suite, test, pass, fail and skip counts, the wall time, and every failing test in this task's completion notes. A failure here is pre-existing; leave it for the checkpoint in task 5
    - Run each of these alone and record the test count and duration per file: `test/utils/property/sanitize-property-tests.jest.mjs`, `test/utils/property/sanitize-credential-labels-property-tests.jest.mjs`, `test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs`, `test/utils/sanitize-url-userinfo-unit-tests.jest.mjs` and `test/utils/sanitize-performance-tests.jest.mjs`. **EXPECTED OUTCOME:** all pass
    - `git status` shows only the untracked files of this spec directory
    - _Requirements: 9.3, 15.1, 15.3_
  - [x] 2.2 Record the lint baseline
    - Run `npx eslint src/lib/tools/utils.js test/utils/sanitize-performance-tests.jest.mjs`
    - Record the error and warning counts per file. Task 4.7 compares against them
    - _Requirements: 15.1_
  - [x] 2.3 Check the current behavior and timing against the design
    - Probe with `node -e` commands every row of the "Probes" table in design.md "Pre-design measurements", in Tail mode and in Full mode, on the unchanged `utils.js`
    - **EXPECTED OUTCOME:** every value matches the "Current" column. If any value differs, stop and report it to the user before writing tests, because the expected values of file U come from this table
    - Time, with `process.hrtime.bigint()`, one warm-up call and then the median of 5 runs: the `test/helpers/test-event.js` event (`require("./test/helpers/test-event.js").testEventA`), the same event with a 90-character JSON `body` that holds a `password`, and the `RangeError` input of Requirement 7.2. Record the medians in the completion notes. Task 5.2 measures the new code on the same machine
    - _Requirements: 1.4, 1.7, 1.8, 2.6, 3.3, 3.6, 4.2, 5.4, 5.5, 7.2, 11.5_

- [x] 3. Add the oracle and the tests (red)
  - **Do not edit any file under `src/` or `types/` in this task**
  - [x] 3.1 Add the Frozen oracle
    - **File:** `test/helpers/sanitize-6adcff3.mjs`, following design.md "Frozen oracle"
    - Content: the header comment of the design (with the `/* eslint-disable ... */` first line), then the output of `git show 6adcff3:src/lib/tools/utils.js | sed -n '43,463p'` unchanged (from the `/**` of the JSDoc of `obfuscate()` to the closing `};` of `sanitize()`), then `export { sanitize as sanitize6adcff3 };`. Match the layout of `test/helpers/sanitize-1e531ef.mjs`
    - Confirm the copied range holds no `require(` outside a JSDoc comment. The only hit is the `@example` line inside the `sanitize()` JSDoc
    - Probe with `node --input-type=module -e`: import the oracle and `require` the unchanged `utils.js` through `createRequire`, and check that both give the same output for every probe of task 2.3, in both modes. **EXPECTED OUTCOME:** identical. If not, the copied range is wrong; fix the oracle
    - Nothing under `src/` imports this file
    - _Requirements: 9.4, 12.7_
  - [x] 3.2 Add file U
    - **File:** `test/utils/sanitize-json-string-unit-tests.jest.mjs`, following design.md "File U"
    - Header comment in the format of the existing suite (purpose, setup, teardown, related tests). Import `sanitize` from `../../src/lib/tools/index.js` and `sanitize6adcff3` from `../helpers/sanitize-6adcff3.mjs`. `FULL = { shouldMaskAll: true }`, `MASK = "**********"`
    - Add the blocks of the design table, each with its cases, each case asserting the Tail and the Full output: "the issue example"; "every rule inside a body"; "top-level JSON string argument"; "not a Candidate"; "invalid JSON"; "leading JSON whitespace"; "Levels"; "output text"; "a Bare pair ends at its own string"; "covering match"; "masked once"; "Skip test and budget"; "errors"; "prototype"; "Tail-mode tail"
    - Expected outputs are the "New Tail" and "New Full" columns of design.md "Pre-design measurements", written as exact strings. "Oracle" in the design table means `sanitize6adcff3()` of the same input, asserted with `toEqual`
    - In "Levels", decode the Level 3 case level by level with `JSON.parse()` and assert the innermost text exactly; assert the Level 4 case with `toEqual` against the oracle
    - In "every rule inside a body", also assert that the body equals `JSON.stringify(sanitize(member, options))` of the same object
    - In "a Bare pair ends at its own string" and "output text", also assert that `JSON.parse()` of each masked body succeeds
    - In "Skip test and budget", build the inputs with `Array.from()` and `JSON.stringify()`, and assert that `JSON.stringify(input).length` is below 200,000 before calling `sanitize()`. Include the case that calls `sanitize()` once with 1,001 token Candidates and then again with 1,000, and asserts all 1,000 of the second call are masked (Requirement 6.12)
    - In "errors", spy on `console.log`, `console.error`, `console.warn` and `console.info` with `jest.spyOn`, assert none is called, and restore with `jest.restoreAllMocks()` in `afterEach`
    - In "prototype", assert that `Object.prototype` gains no own property and `({}).polluted` is `undefined`, and that the token is masked
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 2.1, 2.2, 2.4, 2.5, 2.6, 3.1, 3.3, 3.4, 3.5, 3.6, 4.1, 4.2, 5.3, 5.4, 5.5, 6.1, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.10, 6.11, 6.12, 6.14, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 8.9, 11.3, 11.5, 12.1, 12.10, 12.13_
  - [x] 3.3 Add file Q with properties J1 to J4
    - **File:** `test/utils/property/sanitize-json-string-property-tests.jest.mjs`, following design.md "File Q". Same header format. Import `fc` from `fast-check`, `sanitize` from `../../../src/lib/tools/index.js` and `sanitize6adcff3` from `../../helpers/sanitize-6adcff3.mjs`
    - Copy `DIGIT`, `anyChar`, `memberValue`, `bareChar`, `bareValue` and `neighborKey` from `sanitize-property-tests.jest.mjs`, `anyCase`, `substringWord`, `exactWord` and `authorizationWord` from `sanitize-credential-labels-property-tests.jest.mjs`, and `units`, `schemeGen`, `userInfoGen`, `hostGen` and `pathGen` from `sanitize-url-userinfo-property-tests.jest.mjs`, with a comment naming the source file of each. Do not export anything from the source files
    - Add the new generators of the design exactly: `labelName`, `memberName`, `leafValue`, `objectAt`, `plainUnit`, `plainText`, `plainValue`, `plainContainer`, `plainJsonText`, `noCandidateValue`, `anyName` and `noCandidateObject`, with their comments that say they are safe by construction. No `.filter()` on any of them
    - Properties J1 (equivalence), J2 (no secret, no change), J3 (Frozen oracle) and J4 (covering match) as in the design table, each in both modes. J1's oracle is `JSON.stringify(sanitize(o, options))`; copy no value rule into the test. J2 asserts the input is unchanged. J3 and J4 assert `toEqual(sanitize6adcff3(...))`. `numRuns: 100` in each, no `seed` option
    - Add `describe("generator premises")` with the J2 and J3 premise tests of the design, each over 1,000 draws (`numRuns: 1000`). They check the construction of the generators, not the property J2 or J3 asserts
    - _Requirements: 3.1, 3.2, 4.1, 5.3, 5.6, 6.10, 9.1, 9.2, 12.3, 12.4, 12.5, 12.6, 12.8, 12.9, 12.10_
  - [x] 3.4 Add the Skip test premise
    - **File:** `test/utils/property/sanitize-json-string-property-tests.jest.mjs`, block `describe("Skip test premise")`, following design.md "Skip test premise (Requirement 12.2)". The Skip test is private, so the premise is shown through `sanitize()`
    - Read the words of `SANITIZE_LABEL` and `SANITIZE_EXACT_LABEL` from the source of `src/lib/tools/utils.js` with a `wordsOf()` written as in `sanitize-property-tests.jest.mjs`, plus `authorization`. For each word in lower, upper and alternating case, pass the pretty-printed body of the design and assert that the returned body does not start with `"{ "` (45 cases)
    - Add the `://` cases with `postgres://` and `POSTGRES://`, checked the same way
    - Add the backslash property with `numRuns: 100`: draw a `plainText` that holds at least one `"`, `\n`, `\t` or `\\` by construction (for example by appending one drawn escape-producing character), not with a `.filter()`. Build 1,000 copies of `JSON.stringify([s])`, then one `{"token":"EXAMPLE-value-0123456789"}` Candidate, and assert that the last Candidate equals the oracle. Add the control case with `["1a2"]`, which must mask the last Candidate
    - Add the three unpaired-surrogate cases of design.md "Skip test premise" (Open issue 4, option B): a raw lone low surrogate before `ookie`, whose body must equal the Level 0 output in both modes; 1,000 raw lone high surrogate Candidates before a token Candidate, whose last Candidate must equal the oracle; and the surrogate-pair control, whose last Candidate is masked. Build each surrogate Candidate by string concatenation with a raw surrogate, not with `JSON.stringify()`, which would write a `\udXXX` escape that fails the Skip test by its backslash alone
    - _Requirements: 6.1, 6.2, 6.3, 12.2, 12.8_
  - [x] 3.5 Add the timing cases
    - **File:** `test/utils/sanitize-performance-tests.jest.mjs`
    - Add the eleven entries of design.md "File D changes" to `cases`, after the existing entries, with the comment naming this spec and Requirements 10.3 and 10.7. Do not change `MAX_RATIO` (4), `MAX_LENGTH`, the ratio assertion, the timing method, the sample counts or the existing cases
    - Update the header comment to name this spec and the new shapes: many JSON strings with and without a label word, strings that fail to parse, one large JSON string, nesting at the Depth limit, runs of JSON whitespace with and without `{`, strings past the Candidate budget and number literals that grow when made canonical
    - Confirm the file's existing assertion that each JSON text is under 200,000 characters covers the new inputs (the largest is 180,032)
    - _Requirements: 10.2, 10.3, 10.7, 12.9_
  - [x] 3.6 Run the new tests against the unchanged source
    - Run `timeout 300 node --experimental-vm-modules ./node_modules/jest/bin/jest.js test/utils/sanitize-json-string-unit-tests.jest.mjs test/utils/property/sanitize-json-string-property-tests.jest.mjs test/utils/sanitize-performance-tests.jest.mjs`
    - **EXPECTED OUTCOME:** at least one case fails for each of Requirements 1, 2, 3, 4 and 6, as listed in design.md "Fail-before checks". In file U the cases marked "yes" in the design table fail: "the issue example", "every rule inside a body", "top-level JSON string argument", "leading JSON whitespace", the 2.4 and 2.5 cases of "Levels", the 3.4 case of "output text", "a Bare pair ends at its own string", the 6.5, 6.8, 6.12 and 6.14 cases of "Skip test and budget" and "Tail-mode tail". The token assertion of "prototype" also fails, because the Current implementation does not mask it. In file Q, J1, the 45 word cases, the `://` cases, the `["1a2"]` control case, the lone low surrogate case and the surrogate-pair control fail; J2, J3, J4, both generator premises, the backslash property and the lone high surrogate case pass. Every timing case passes
    - "not a Candidate", "invalid JSON", "covering match", "masked once", "errors", the Level 4 case and the `Object.prototype` assertions pass. They pin what must not change
    - A file that fails to load, or a failure for any other reason, is a defect in the test. Fix the test, not the source
    - Record the failing case names in the completion notes, and confirm `ps aux | grep -E "jest" | grep -v grep` returns nothing
    - _Requirements: 12.11_

- [x] 4. Change the source (green)
  - [x] 4.1 Add the constants
    - **File:** `src/lib/tools/utils.js`, following design.md "Constants"
    - Add `SANITIZE_JSON_STRING_DEPTH_LIMIT = 3` and `SANITIZE_JSON_STRING_CANDIDATE_BUDGET = 1000` directly after `SANITIZE_MAX_INPUT_LENGTH`, each with its `// >!` comment line
    - Add `SANITIZE_JSON_STRING_TOKEN_SOURCE`, `SANITIZE_JSON_CANDIDATE_START_SOURCE`, `SANITIZE_WORD_LIST_GROUP` and `SANITIZE_SKIP_TEST_PATTERN` directly after `SANITIZE_LABEL_CHAR`, with every comment line of the design, including the `// >!` lines that state why each new regular expression that finds Candidates, steps over JSON whitespace or applies the Skip test is linear. `SANITIZE_SKIP_TEST_PATTERN` has the `i` flag only, no `g`, `y` or `u`, and holds the two unpaired-surrogate alternatives of design.md (Open issue 4, option B)
    - Do not change the source lines of `SANITIZE_LABEL` or `SANITIZE_EXACT_LABEL`; the Skip test reads its words from them at module load
    - Probe: `node -e 'require("./src/lib/tools/utils.js")'` loads without error, which shows that `SANITIZE_WORD_LIST_GROUP` found both word lists
    - _Requirements: 2.3, 6.2, 6.9, 6.13, 10.4, 10.5, 10.6_
  - [x] 4.2 Add the Phase 1 helpers
    - **File:** `src/lib/tools/utils.js`
    - Add `findJsonStringCandidates(text, tokenPattern, startPattern)`, `decodeJsonStringContent(content)`, `passesSkipTest(decodedText)` and `planCandidateLevels(text)` with the code, JSDoc blocks (each with `@private`) and `// >!` comments of design.md "Components and interfaces". Place them before the JSDoc of `sanitize()`
    - In `planCandidateLevels()`, compile `tokenPattern` (flag `g`) and `startPattern` (flag `y`) inside the function and keep `budget` a local `let`, so no `lastIndex` or budget state survives a call. A unit is spent before the parse, so a failed parse and a successful one cost the same. The `catch` has no binding
    - None of the new names is added to `module.exports`
    - _Requirements: 1.1, 1.7, 1.8, 1.10, 2.1, 2.2, 6.1, 6.3, 6.4, 6.10, 6.11, 6.13, 7.1, 7.6, 8.2, 8.5, 8.9, 10.5, 10.6_
  - [x] 4.3 Add the `parsed` parameter to `maskJsonText()`
    - **File:** `src/lib/tools/utils.js`, following design.md "`maskJsonText(text, shouldMaskAll, parsed)`"
    - Change the signature to `function (text, shouldMaskAll, parsed = [])` and add the `@param {Array.<{start: number, end: number, replacement: string}>} [parsed=[]]` line of the design to its JSDoc
    - Add `nextParsed`, `writeParsedBefore()` and `writeMask()` with their `//` comments after `let copiedTo = 0;`
    - After `if (match === null) { break; }`, add `writeParsedBefore(match.index);` and the check, with its two `// >!` comment lines, that writes a Parsed Candidate and moves `lastIndex` to its end when the match starts inside it
    - Replace the three `parts.push(...)` and `copiedTo = ...` pairs of the URL branch, the array branch and the string and number branches with the `writeMask()` calls of the design. Add `writeParsedBefore(text.length);` before the final `parts.push(text.slice(copiedTo));`
    - Keep the URL precedence lookahead, `held`, the array branch logic, the rescan, the positional insert and the zero-length-match guard as they are
    - Re-run `test/utils/sanitize-value-rules-unit-tests.jest.mjs`, `test/utils/sanitize-credential-labels-unit-tests.jest.mjs` and `test/utils/sanitize-url-userinfo-unit-tests.jest.mjs`. **EXPECTED OUTCOME:** all pass, because `maskJsonText()` with no third argument gives today's output
    - _Requirements: 4.1, 5.1, 5.2, 5.3, 5.5, 5.6, 8.3, 8.7, 9.1, 10.4_
  - [x] 4.4 Add `maskJsonTextNested()` and change the call in `sanitize()`
    - **File:** `src/lib/tools/utils.js`, following design.md "`maskJsonTextNested(text, shouldMaskAll)` (Phase 2)" and "`sanitize(obj, options)`"
    - Add `maskJsonTextNested()` with its JSDoc (`@private`) and comments. Phase 2 runs Level 3, then 2, then 1. A node whose Masked canonical text equals its Canonical text gets its original content; otherwise its replacement is `JSON.stringify(JSON.stringify(JSON.parse(masked))).slice(1, -1)`. A node whose Phase 2 throws keeps `replacement` as `null`. The outer `catch` returns `maskJsonText(text, shouldMaskAll)`. Neither `catch` has a binding
    - In `sanitize()`, replace `return JSON.parse(maskJsonText(strObj, shouldMaskAll));` with `return JSON.parse(maskJsonTextNested(strObj, shouldMaskAll));`, and replace the `// >!` comment above it with the two `// >!` lines of the design, which state that `JSON.parse()` with no reviver is the only parser, used on Candidates and on the masked text. Change nothing else in `sanitize()`; the 200,000-character check still runs before any Candidate is parsed
    - _Requirements: 1.1, 1.3, 1.9, 2.1, 2.2, 3.1, 3.2, 3.5, 7.1, 7.3, 7.4, 7.5, 7.6, 8.5, 8.6, 10.1_
  - [x] 4.5 Run the probes on the new code
    - Probe with `node -e` every row of design.md "Pre-design measurements" in both modes. **EXPECTED OUTCOME:** every value matches the "New Tail" and "New Full" columns. If a value differs, fix the source to match the design, or stop and report it to the user if the design itself appears wrong
    - Probe the Requirement 8.9 input and check that `({}).polluted` is `undefined` and `Object.getOwnPropertyNames(Object.prototype)` is unchanged
    - _Requirements: 1.4, 1.5, 2.4, 3.3, 3.4, 4.2, 5.4, 5.5, 8.9, 11.5_
  - [x] 4.6 Run the tests green
    - Re-run the command from task 3.6. **EXPECTED OUTCOME:** all three files pass
    - Run `test/utils/property/sanitize-property-tests.jest.mjs`, `test/utils/property/sanitize-credential-labels-property-tests.jest.mjs`, `test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs` and `test/utils/sanitize-obfuscate-tests.jest.mjs` alone, then `timeout 300 npm run test:utils` and `timeout 300 npm run test:logging`. **EXPECTED OUTCOME:** pass, including P5 and U2 unchanged. A failing existing test stops the work and goes to the user (Requirement 9.5)
    - Run `npm run test:types`. **EXPECTED OUTCOME:** passes; the `sanitize()` signature is unchanged
    - _Requirements: 8.8, 9.3, 9.5, 12.12, 15.2_
  - [x] 4.7 Lint and check the diff
    - Run `npx eslint` on `src/lib/tools/utils.js`, `test/utils/sanitize-performance-tests.jest.mjs` and the two new test files. **EXPECTED OUTCOME:** no more errors per existing file than the baseline in 2.2, and 0 errors in the two new files
    - Check `git diff src/lib/tools/utils.js`: the only code changes are the six constants, the five helpers, the four places in `maskJsonText()` and its JSDoc `@param`, and the call and comment in `sanitize()`. No change to the constants and helpers listed under "Constraints", and `module.exports` is unchanged
    - `grep -n "process.env\|DebugAndLog\|console\.\|\.replace(" src/lib/tools/utils.js` finds nothing new. `grep -n "catch (" src/lib/tools/utils.js` finds no new `catch` that binds its error
    - Check `git diff --stat`: only `src/lib/tools/utils.js` and `test/utils/sanitize-performance-tests.jest.mjs` are modified, besides the three new test files and this spec directory
    - _Requirements: 7.6, 8.1, 8.2, 8.3, 8.4, 8.7, 10.4, 11.2_

- [x] 5. Checkpoint: implementation complete
  - [x] 5.1 Run the full suite
    - Run `ps aux | grep -E "jest" | grep -v grep`, then `timeout 900 npm test`
    - **EXPECTED OUTCOME:** exit code 0, or only the failures recorded in 2.1. design.md "Existing tests" expects no existing test to be affected. If an existing test fails, stop and report the test and its output to the user. Do not edit or skip it (Requirement 9.5). Any new failure blocks the documentation work
    - _Requirements: 9.3, 9.5, 15.1_
  - [x] 5.2 Check the timing on the implemented code
    - Run `timeout 300 node --experimental-vm-modules ./node_modules/jest/bin/jest.js test/utils/sanitize-performance-tests.jest.mjs` while no other test runs. **EXPECTED OUTCOME:** every case passes with a doubling ratio below 4
    - Time the three inputs of task 2.3 on the new code the same way. Record the medians next to the baseline. The design measured 0.034 ms against 0.037 ms for the test event, and 0.20 ms against 3.6 ms for the `RangeError` input. If the new medians are far above the design's figures, report it to the user; do not edit design.md
    - _Requirements: 10.1, 10.2, 10.3, 10.7_

- [x] 6. Documentation
  - [x] 6.1 Update the JSDoc of `sanitize()`
    - **File:** `src/lib/tools/utils.js`, following design.md "JSDoc of `sanitize()` (`utils.js`)"
    - Add the new paragraph on JSON held in a string after the URL paragraph, replace the "This is a last resort" paragraph with the design text, and add the fourth `@example`. Keep the other paragraphs, `@param`, `@returns`, the other tags and the three existing examples as they are
    - Run all four `@example` blocks as `node -e` probes and paste the real output if it differs from the design
    - _Requirements: 11.4, 13.1, 13.2, 13.3_
  - [x] 6.2 Update the type declaration JSDoc
    - **File:** `types/lib/tools/index.d.ts`, the JSDoc above `export function sanitize(...)`
    - Give it the same new paragraph, the same rewritten "last resort" paragraph and the same added example as task 6.1. The signature line `sanitize(obj: object | string, options?: { shouldMaskAll?: boolean }): object` does not change
    - _Requirements: 8.8, 13.4_
  - [x] 6.3 Update "Sanitize and Obfuscate functions"
    - **File:** `docs/features/tools/README.md`, section "Sanitize and Obfuscate functions", following design.md "Documentation design"
    - In the **Warning** note, keep "last resort" and "Care should be taken". Remove "and labelled values in JSON held inside a string value, such as an API Gateway `event.body`," and "URLs inside such a string are masked.", and add the items of the design: JSON inside free text, base64 bodies (`isBase64Encoded: true`), multipart form bodies, JSON strings deeper than 3 levels or past the 1,000-string limit of a call, and an earlier member of a duplicated member name inside a JSON string
    - Add the new bullet of the design after the URL bullet (the one that starts "It checks string values for URLs written as"). It holds the `event.body` example with its Tail and Full outputs, the 3-level limit, the byte-for-byte and compact-JSON rules, and the 1,000-string limit: shared by the whole call, used by top-level strings first, not used by a string with no listed word, `authorization`, `://`, backslash or unpaired UTF-16 surrogate, and advice to log request data in a separate call
    - Under "Mask modes", add the two design sentences after the URL sentence that ends "Production (Full mode) shows none.". Confirm the section still states that `DEV` and `TEST` print the last few characters and production shows none, and the Warning still says `sanitize()` is a last resort and secrets should not be logged
    - Run the bullet's example as a `node -e` probe in both modes and paste the real output if it differs. The existing example object and its two output blocks do not change
    - Requirement 4.3: the new bullet carries the two `key=value` sentences of the design ("Inside such a string, a `key=value` pair is masked as at the top level, ..." and "Earlier versions could mask from the pair to the end of the whole body, ..."), which record the Bare-pair exception. The added "Mask modes" text carries both design sentences; the second ("For a value that ends in a character JSON escapes, such as `\`, ...") records the Tail-mode tail exception of Requirement 11.5. Probe the Requirement 4.2 input in both modes and confirm that `x` and `y` are shown, as the sentence states
    - _Requirements: 4.3, 11.3, 11.4, 11.5, 13.5, 13.8, 13.10_
  - [x] 6.4 Update "sanitize() Function" and "Ingress verification limits"
    - **File:** `docs/features/tools/README.md`
    - In section "sanitize() Function", replace the closing note that starts "Only the labels and URL user info described in" with the design text. The example does not change
    - In section "Ingress verification limits", bullet "Never log the header or the secret.", replace the sentence "It is a last resort and does not mask labelled values in JSON held inside a string, such as `event.body`, so do not log the value." with the design sentence. Change nothing else in that bullet
    - _Requirements: 13.6, 13.7_
  - [x] 6.5 Check the documentation set
    - Re-read the JSDoc of tasks 6.1 and 6.2 and the sections of tasks 6.3 and 6.4: they state the same limits (JSON inside free text, base64 bodies, multipart bodies, deeper than 3 levels, past the 1,000-string limit, an earlier duplicated member), every example runs as written and uses made-up values, and every relative link resolves
    - `grep -n "JSON held inside a string\|JSON held in a string value are not" docs/features/tools/README.md src/lib/tools/utils.js types/lib/tools/index.d.ts` finds no statement that labelled values in JSON held in a string are not masked
    - _Requirements: 11.3, 13.3, 13.6, 13.7_

- [x] 7. Checkpoint: documentation complete
  - [x] 7.1 Run the documentation tests and the audit
    - Run `timeout 300 npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`
    - **EXPECTED OUTCOME:** both pass. The JSDoc validation reads the JSDoc of `sanitize()` and of each new `@private` helper. If either fails, fix the JSDoc or the documentation, not the test
    - Run `npm run test:types`. **EXPECTED OUTCOME:** passes
    - _Requirements: 13.9, 15.2_
  - [x] 7.2 Run the full suite
    - Run `ps aux | grep -E "jest" | grep -v grep`, then `timeout 900 npm test`
    - **EXPECTED OUTCOME:** exit code 0. If an existing test fails, stop and report it to the user; do not edit or skip it
    - _Requirements: 9.5, 15.1_

- [x] 8. Validate the change (Requirement 15)
  - [x] 8.1 Run each new or changed test file alone
    - Run each of `test/utils/sanitize-json-string-unit-tests.jest.mjs`, `test/utils/property/sanitize-json-string-property-tests.jest.mjs` and `test/utils/sanitize-performance-tests.jest.mjs` alone with `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>` inside a `timeout`. **EXPECTED OUTCOME:** each passes
    - _Requirements: 15.3_
  - [x] 8.2 Run the property tests under three seeds
    - Run `test/utils/property/sanitize-json-string-property-tests.jest.mjs`, `test/utils/property/sanitize-property-tests.jest.mjs`, `test/utils/property/sanitize-credential-labels-property-tests.jest.mjs` and `test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs` with `FC_SEED=1`, `FC_SEED=42` and `FC_SEED=20261211`, for example `FC_SEED=42 timeout 120 node --experimental-vm-modules ./node_modules/jest/bin/jest.js test/utils/property/sanitize-json-string-property-tests.jest.mjs`
    - **EXPECTED OUTCOME:** each of the 12 runs passes. A failure is a counterexample to investigate, not a flake. Record the seeds and results in the completion notes
    - _Requirements: 15.4_
  - [x] 8.3 Run the suite and the type test
    - Run `timeout 900 npm test` and `npm run test:types`. **EXPECTED OUTCOME:** both exit with code 0
    - _Requirements: 15.1, 15.2_
  - [x] 8.4 Check hygiene
    - `ps aux | grep -E "jest" | grep -v grep` returns nothing. No probe file or temp file from this work is left in the working tree or in `/tmp`
    - `git status` shows only `src/lib/tools/utils.js`, `types/lib/tools/index.d.ts`, `docs/features/tools/README.md`, `test/utils/sanitize-performance-tests.jest.mjs`, `test/helpers/sanitize-6adcff3.mjs`, `test/utils/sanitize-json-string-unit-tests.jest.mjs`, `test/utils/property/sanitize-json-string-property-tests.jest.mjs` and this spec directory. `CHANGELOG.md` follows in task 9
    - `git diff --quiet 6adcff3 -- src/lib/tools/DebugAndLog.class.js src/lib/dao-cache.js package.json package-lock.json test/helpers/sanitize-v1-4-1.mjs test/helpers/sanitize-1e531ef.mjs` exits with code 0
    - _Requirements: 8.4, 9.4, 15.5, 15.6_

- [x] 9. CHANGELOG and final check (last task)
  - [x] 9.1 Repeat the version lookup
    - Repeat the lookup in `.kiro/steering/changelog-convention-package.md` now, not from earlier notes: read `version` in `package.json` (expected `1.4.2`) and find the heading that starts `## v1.4.2 ` in `CHANGELOG.md`
    - **Stop and ask the user** if that heading carries a date, if `package.json` is no longer 1.4.2, if there is more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`. Do not write the entry anywhere else
    - _Requirements: 14.1, 14.2_
  - [x] 9.2 Add the CHANGELOG entry
    - **File:** `CHANGELOG.md`
    - Add the entry of design.md "CHANGELOG (final task)" with its sub-bullet as one new, separate entry under the existing `### Security` of `## v1.4.2 (unreleased)`, directly after the existing `sanitize()` entries and their sub-bullets (the last is "`sanitize()` masks the user info of URLs"). Change no dated section, heading, intro text or existing entry
    - Check: the separator is ` - `; the entry says that labelled values inside a string value that holds a JSON object or array, such as an API Gateway `event.body`, were printed in full and are now masked with the same rules and mode as a top-level object, up to 3 levels deep; that a body with something masked is written as compact JSON, so a log query or metric filter on its exact text may stop matching, and a body with nothing masked is unchanged; "Affects v1.0.18 through v1.4.1"; it ends with `[Spec: 1-4-2-sanitize-does-not-mask-a-secret-inside-a-json](.kiro/specs/1-4-2-sanitize-does-not-mask-a-secret-inside-a-json/) addresses [#273](https://github.com/63klabs/cache-data/issues/273)`, with the issues URL taken from `bugs.url` in `package.json`; the sub-bullet is exactly "This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do."; it contains no exploit steps, payloads or code that reproduces the gap
    - _Requirements: 11.3, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9, 14.10_
  - [x] 9.3 Run the final verification
    - Re-run `timeout 300 npm test -- test/documentation/` (the CHANGELOG link is scanned), `node scripts/audit-documentation.mjs` and `npm run test:types`
    - Run `timeout 900 npm test`. **EXPECTED OUTCOME:** exit code 0, same result as task 8.3
    - `ps aux | grep -E "jest" | grep -v grep` returns nothing. `git status` shows only the files of task 8.4, `CHANGELOG.md` and this spec directory
    - _Requirements: 13.9, 15.1, 15.2, 15.5, 15.6_
  - [x] 9.4 Close GitHub issue #273
    - Only when tasks 9.1 to 9.3 have passed
    - Run `gh issue view 273 --repo 63Klabs/cache-data --json state,title`. Continue only if `state` is `OPEN` and `title` is exactly "sanitize() does not mask a secret inside a JSON string value (e.g. API Gateway event.body)", the title recorded in ISSUE.md. Otherwise do not comment or close, and report the state to the user
    - Run `gh issue close 273 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`. Name the repository explicitly, because `origin` is CodeCommit and the GitHub remote is `github`
    - If `gh` is missing, not authenticated or a command fails, stop and report the error. Do not retry through another tool or API. Touch no other issue
    - Added at the user's request; no requirement names it. See design.md "GitHub issue #273 (final task)"
  - [x] 9.5 Report to the user, and ask before any commit, tag or publish
    - Summarize what changed, the answers of task 1, the red and green results of 3.6 and 4.6, the timing figures of 5.2, the three seeds of 8.2, the suite result and the state of #273
    - State the residual limits: JSON inside free text, base64 bodies and multipart bodies are not masked; JSON strings deeper than 3 Levels or past the 1,000-string limit keep today's handling, and many Level 1 strings such as header values that hold JSON can use up the limit; an earlier member of a duplicated member name is printed; a masked body is written as compact JSON; `DEV` and `TEST` print the tail of a value inside a body as at Level 0 (Decision 8); values that the Frozen oracle hid only by reading a JSON escape as part of a value now print as they do at Level 0 (Requirement 11.1, Open issue 3); a string with an unpaired surrogate now uses a unit of the 1,000-string limit (Open issue 4); logs written by earlier versions are unchanged
    - Do not commit, tag, publish or push without explicit instruction
    - _Requirements: 15.6_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3"] },
    { "id": 2, "tasks": ["3.1", "3.5"] },
    { "id": 3, "tasks": ["3.2", "3.3"] },
    { "id": 4, "tasks": ["3.4"] },
    { "id": 5, "tasks": ["3.6"] },
    { "id": 6, "tasks": ["4.1"] },
    { "id": 7, "tasks": ["4.2"] },
    { "id": 8, "tasks": ["4.3"] },
    { "id": 9, "tasks": ["4.4"] },
    { "id": 10, "tasks": ["4.5"] },
    { "id": 11, "tasks": ["4.6"] },
    { "id": 12, "tasks": ["4.7"] },
    { "id": 13, "tasks": ["5.1"] },
    { "id": 14, "tasks": ["5.2"] },
    { "id": 15, "tasks": ["6.1", "6.3"] },
    { "id": 16, "tasks": ["6.2", "6.4"] },
    { "id": 17, "tasks": ["6.5"] },
    { "id": 18, "tasks": ["7.1"] },
    { "id": 19, "tasks": ["7.2"] },
    { "id": 20, "tasks": ["8.1", "8.2"] },
    { "id": 21, "tasks": ["8.3"] },
    { "id": 22, "tasks": ["8.4"] },
    { "id": 23, "tasks": ["9.1"] },
    { "id": 24, "tasks": ["9.2"] },
    { "id": 25, "tasks": ["9.3"] },
    { "id": 26, "tasks": ["9.4"] },
    { "id": 27, "tasks": ["9.5"] }
  ]
}
```

**Critical path:** 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9.

**Ordering constraints:**

- Task 1 is a gate. It is closed: the user confirmed all four open issues on 2026-12-11, and design.md and requirements.md match the confirmed options.
- Task 2 finishes before anything changes, so the baselines describe the current tree. Task 2.3 is a gate: a probe that disagrees with the design stops the work.
- Task 3.1 comes before 3.2 to 3.4, because they import the Frozen oracle, and its equivalence probe must run while `utils.js` is still at `6adcff3`. Tasks 3.3 and 3.4 write the same file, so 3.4 follows 3.3.
- Task 3.6 runs before task 4.1. A test that passes before the change does not prove the change, so the red run is a gate.
- Tasks 4.1 to 4.4 all edit `utils.js`, so they run one after the other. Task 4.3 runs the existing unit files before 4.4 changes the call in `sanitize()`, so a fault in the `parsed` handling shows up on its own.
- Task 5.1 is a hard gate: the suite must be green before the documentation work. Task 5.2 times code while no other test runs.
- Tasks 6.1 and 6.2 write different files from 6.3 and 6.4, so they can run side by side. Tasks 6.3 and 6.4 edit the same file, so they run one after the other.
- Task 9.1 stops if the version lookup fails. Task 9.2 is the last edit outside this spec directory. Task 9.4 closes #273 only after 9.3 passes.

## Notes

### Requirement to task map

| Requirement | Tasks |
|---|---|
| 1. Mask inside a JSON string value | 2.3, 3.2, 3.3, 4.2, 4.4, 4.5 |
| 2. Levels | 2.3, 3.2, 4.1, 4.2, 4.4, 4.5 |
| 3. Output text | 1, 2.3, 3.2, 3.3, 4.4, 4.5 |
| 4. Bare pair ends at its own string | 2.3, 3.2, 3.3, 4.3, 4.5, 6.3 |
| 5. Outer pass and Handled strings | 1, 2.3, 3.2, 3.3, 4.3, 4.5 |
| 6. Skip test and Candidate budget | 1, 3.2, 3.3, 3.4, 4.1, 4.2 |
| 7. Per-string fallback | 2.3, 3.2, 4.2, 4.4, 4.7 |
| 8. Public surface and parser rule | 3.2, 4.1 to 4.7, 6.2, 8.4 |
| 9. Backward compatibility | 1, 2.1, 3.1, 3.3, 4.3, 4.6, 5.1, 7.2, 8.4 |
| 10. Linear time | 3.5, 4.1, 4.2, 4.3, 4.4, 5.2 |
| 11. Security | 1, 2.3, 3.2, 4.5, 4.7, 6.1, 6.3, 6.5, 9.2 |
| 12. Tests | 3.1 to 3.6, 4.6 |
| 13. JSDoc, types and docs | 6.1 to 6.5, 7.1, 9.3 |
| 14. CHANGELOG | 9.1, 9.2 |
| 15. Validation | 2.1, 2.2, 4.6, 5.1, 7.1, 7.2, 8.1 to 8.4, 9.3, 9.5 |
| Close #273 (user request, no requirement) | 9.4 |

### Decision to task map

| Decision | Tasks |
|---|---|
| 1 (parse and recurse, no escaped-form pattern) | 3.2, 3.3, 4.2, 4.4 |
| 2 (up to 3 Levels, named constant) | 3.2, 4.1, 4.2 |
| 3 (nothing masked is byte for byte, masked is compact) | 3.2, 3.3, 4.4 |
| 4 (Bare pair ends at its own string, recorded exception) | 3.2, 4.3, 6.3 |
| 5 and 7 (exact Skip test, one budget of 1,000 per call) | 3.2, 3.4, 4.1, 4.2 |
| 6 (PATCH in v1.4.2, separate Security entry linking #273) | 9.2 |
| 8 (Tail-mode tail as at Level 0) | 3.2, 6.3, 9.5 |
| 9 (no pre-check that can skip a JSON string value) | 3.2, 4.2 |
| 10 and 11 (budget spent level by level) | 3.2, 4.2 |
| 12 (earlier duplicated member printed as today) | 3.2, 6.3, 9.5 |

### Related documentation

- [requirements.md](requirements.md) - the 15 requirements these tasks satisfy
- [design.md](design.md) - the two-phase algorithm, helpers, correctness argument, test design, documentation text and CHANGELOG content, and the record of the four open issues resolved in task 1
- [PLAN.md](PLAN.md) - the assessment, probes and Decisions 1 to 12
- [ISSUE.md](ISSUE.md) - the original report
