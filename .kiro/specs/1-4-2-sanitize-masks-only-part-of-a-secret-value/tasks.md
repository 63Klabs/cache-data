# Implementation Plan

## Overview

Ordering follows [design.md](design.md). This spec rewrites the body of `sanitize()` in `src/lib/tools/utils.js` with module-private constants and helpers, changes one call site in `DebugAndLog.class.js`, adds the optional `options` parameter to the type declarations, adds four test files and one test helper, changes the environment setup of one existing test block, updates four sections of `docs/features/tools/README.md`, and adds one CHANGELOG Security entry. `obfuscate()` is not touched. The tests are written first and run red, so they prove they catch the defects.

- **Task 1 records baselines** before anything changes, including the old timing that Requirement 10.3 compares against.
- **Task 2 adds the oracle helper and the four test files**, sets `CACHE_DATA_ENV=DEV` in the existing "Sanitize Debug and Log" block, and runs the new files against the unchanged source. They must fail for the reasons in design.md "Fail-before checks".
- **Task 3 changes the source** (helpers, `sanitize()` and its JSDoc, the `DebugAndLog` call site, the type declarations), runs the new tests green, and records the Requirement 10.3 timing in design.md.
- **Task 4 is a checkpoint:** the type test, the documentation tests, the full suite and three `FC_SEED` runs, with code and tests complete.
- **Task 5 writes the documentation** and runs the documentation tests.
- **Task 6 is the CHANGELOG and the final check.** The CHANGELOG is the last task of this spec (AGENTS.md 7.2), so the final hygiene checks sit inside it.

**Test execution:** use `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js <path>` for one file, `timeout 300` for several files or a directory, and `timeout 900 npm test` for the suite. Never write a test that runs `npm test`. Check for stray processes with `ps aux | grep jest | grep -v grep` before and after every run.

**Probes:** run a throwaway probe as one plain `node -e '<script>'` command from the repository root, with no heredoc. `src/lib/tools/utils.js` is CommonJS, so `require("./src/lib/tools/utils.js")` works directly. Write no probe file into the working tree. Use made-up values only (`EXAMPLE`, alphabet runs).

**Linting:** the repository is not lint-clean (Jest globals are undeclared in `eslint.config.js`), so `npm run lint:ci` can fail for reasons outside this spec. Lint only the files this spec touches, with `npx eslint <files>`, and compare against the baseline from task 1.2. Import `describe`, `it`, `expect`, `jest`, `beforeEach` and `afterEach` from `@jest/globals` in every new test file. Ignore the `MODULE_TYPELESS_PACKAGE_JSON` warning, and do not add `"type": "module"` to `package.json`.

**No AWS access:** no task calls AWS. No task changes `package.json` or `package-lock.json` (Requirement 11.5).

**Constraints that come from existing standards:**

- No test file starts a child process, calls `npm test` or calls AWS (Requirement 13.16).
- Do not pass a `seed` option to `fc.assert`; the global `FC_SEED` hook seeds every call. Build every generator safe by construction as in design.md "File B", and do not `.filter()` a generator by the predicate its property asserts. Use `numRuns: 100` in each property (Requirements 13.9, 13.10).
- Do not edit any existing test file except the "Sanitize Debug and Log" block of `test/utils/sanitize-obfuscate-tests.jest.mjs`, and there only the environment setup (Requirement 13.14). If any other existing test fails, stop and report it to the user; do not edit or skip it (Requirement 11.6).
- Do not change `obfuscate()`, `safeClone()`, `hashThisData()`, `printMsg()`, `module.exports` of `utils.js`, `src/lib/tools/index.js`, `src/index.js`, `src/lib/utils/LoggerBridge.js`, or any line of `DebugAndLog.class.js` other than the `sanitize(obj)` call and the `writeLog()` JSDoc (Requirements 7.6, 11.1, 11.5).
- `utils.js` reads no environment variable and does not require `DebugAndLog.class.js` (Requirement 6.8).
- No masked text or value text is passed to `String.prototype.replace()` or `replaceAll()` as a replacement string (Requirement 8.2).
- The `catch` of `sanitize()` returns the fixed error object and logs nothing (Requirements 8.5.1, 8.5.2, 12.2).
- Edit source files by searching for text, not by line number, because earlier edits move the lines.
- Tabs for indentation, double quotes, semicolons (AGENTS.md 4.1). New helpers are `const` function expressions with JSDoc carrying `@private`, as design.md "Components and interfaces" states.
- Documentation examples use made-up values, no host name or credential, and must run as written.
- Do not commit, tag, publish or push without explicit instruction. Open no GitHub issue. Create no spin-off spec directory for S2, S3 or S4 (Decision 6).

## Tasks

- [ ] 1. Record the baselines (BEFORE any change)
  - [ ] 1.1 Record the suite baseline
    - Run `ps aux | grep jest | grep -v grep` (expect nothing), then `timeout 900 npm test` on the unchanged tree
    - Record the pass and fail counts and every failing test in this task's completion notes. A failure here is pre-existing; leave it for the checkpoint in task 4
    - Run `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js test/utils/sanitize-obfuscate-tests.jest.mjs`. **EXPECTED OUTCOME:** 14 tests pass
    - `git status` shows only the untracked files of this spec directory
    - _Requirements: 16.1_
  - [ ] 1.2 Record the lint baseline
    - Run `npx eslint src/lib/tools/utils.js src/lib/tools/DebugAndLog.class.js`
    - Record the error and warning counts per file. Task 3.6 compares against them
    - _Requirements: 16.1_
  - [ ] 1.3 Record the current behavior
    - Probe with `node -e` commands the "Old" column of design.md "Pre-design measurements": the ISSUE.md table, rows 9 to 15 (including `{ apikey: "key" }` and the Authorization value with a trailing backslash and with `` $` ``), `{ token: "truesecretvalue1234567890" }`, the URL with `token=ab!c=d@e#f&debug=true`, `token:abcdefghijkl0123 rest`, `{ token: 1.2345e+21 }`, `{ token: 123.5 }`, and an object over 200,000 characters (`message` and `truncated_input` present)
    - Probe `DebugAndLog.getEnv()` and `DebugAndLog.isProduction()` with no environment variable set. **EXPECTED OUTCOME:** `PROD` and `true` (row 20)
    - **EXPECTED OUTCOME:** every value matches the design table. If any value differs, stop and report it to the user before writing tests, because the expected values come from these probes
    - _Requirements: 1.7, 3.3, 5.4, 7.4, 8.3, 9.2_
  - [ ] 1.4 Record the old timing
    - With one `node -e` command, time `sanitize({ value: "key=".repeat(45000) })` on the unchanged `utils.js`: one warm-up call, then the median of 3 runs with `process.hrtime.bigint()`
    - Record the median in the completion notes. Task 3.7 measures the new code on the same machine
    - _Requirements: 10.3_
- [ ] 2. Add the tests (red)
  - **Do not edit any file under `src/` or `types/` in this task**
  - [ ] 2.1 Add the old-implementation oracle
    - **File:** `test/helpers/sanitize-v1-4-1.mjs`, following design.md "Helper"
    - Copy `obfuscate`, `sanitizeInput` and `sanitize` from `git show a4a9b63:src/lib/tools/utils.js` into an ES module with the `DataHasher` require removed and no other change to their logic. Export them as `obfuscateV141` and `sanitizeV141`
    - Header comment: copied from `src/lib/tools/utils.js` at commit `a4a9b63`; the oracle for property P3 and P7 of `test/utils/property/sanitize-property-tests.jest.mjs`; must not change; must not be imported by `src/`
    - Check with one `node --input-type=module -e` probe that `sanitizeV141` gives the same output as the current `sanitize()` for three rows from task 1.3
    - _Requirements: 13.11_
  - [ ] 2.2 Add file A
    - **File:** `test/utils/sanitize-value-rules-unit-tests.jest.mjs`, following design.md "File A"
    - Header comment in the format of the existing suite (purpose, setup, teardown, related tests). Import `sanitize` and `obfuscate` from `../../src/lib/tools/index.js` (the exported `tools`)
    - Blocks, each with the cases in the design table: "ISSUE.md table" (the six outputs of Requirement 1.7); "member values"; "bare pairs"; "Authorization"; "secret arrays"; "numbers and literals"; "mask modes" (including the throwing getter, and `options` and input deep-equal to copies taken before the call); "escape at tail start" (each value length 7 to 30, output parses, no character of the partial sequence shown); "replacement"; "errors" (exactly `{ message: "Error sanitizing object" }` with no other key, `console.log`, `console.warn` and `console.error` spies not called); "oversize"
    - Build inputs of an exact JSON text length by measuring `JSON.stringify` of the skeleton and padding a neutral `pad` member, then assert the length before calling `sanitize()`
    - Spies are restored with `jest.restoreAllMocks()` in `afterEach`
    - _Requirements: 1.1, 1.2, 1.3, 1.5, 1.6, 1.7, 2.1, 2.2, 2.3, 2.4, 2.5, 2.7, 3.1, 3.3, 4.1, 4.2, 4.3, 4.5, 5.1, 5.2, 5.3, 5.4, 6.1, 6.3, 6.4, 6.5, 6.7, 8.3, 8.4, 8.5, 8.6, 9.1, 9.2, 9.3, 9.4, 12.5, 13.1, 13.2, 13.15, 13.16_
  - [ ] 2.3 Add file B
    - **File:** `test/utils/property/sanitize-property-tests.jest.mjs`, following design.md "File B". Same header format. Import from `../../../src/lib/tools/index.js` and `../../helpers/sanitize-v1-4-1.mjs`
    - Generators exactly as in the design: `DIGIT`, `label`, `anyChar`, `memberValue`, `bareChar`, `bareValue`, `oldAllowValue`, `oldArrayElement`, `neighborKey`, `neighborValue`, `scheme`. No `.filter()` on any of them. A comment above `neighborValue` states that its `map` is construction, not a filter on the asserted predicate
    - The P1 oracle is written in the test file and does not call any helper of `utils.js`: split `JSON.stringify(v).slice(1, -1)` into escape units, get `keep` from the trailing `x` count of `obfuscate("x".repeat(n))`, apply `obfuscate()`, replace with `*` the characters of a unit that starts before the tail and ends inside it, decode with `JSON.parse('"' + text + '"')`
    - Properties P1 to P7 as in the design table. `numRuns: 100` in each, no `seed` option
    - _Requirements: 1.1, 1.4, 1.6, 2.1, 2.4, 2.6, 4.4, 6.2, 6.3, 6.4, 6.5, 8.6, 12.1, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.15, 13.16_
  - [ ] 2.4 Add file C
    - **File:** `test/logging/debug-and-log-sanitize-integration-tests.jest.mjs`, following design.md "File C". Same header format
    - `beforeEach` saves `NODE_ENV` and every name in `DebugAndLog.ALLOWED_ENV_TYPE_VAR_NAMES`, deletes those names, and spies on `console.log`, `console.warn` and `console.error`. `afterEach` restores each saved value, deletes the ones that were unset, and calls `jest.restoreAllMocks()`
    - `describe.each` over `DEV`, `TEST`, `PROD` (through `CACHE_DATA_ENV`) and unset, each with `log()`, `warn()` and `error()`. Find the line by its tag in the spy calls and strip ANSI codes before asserting
    - `DEV` and `TEST` expect the tail strings of the existing block (`********56`, `******3332`, `9999992345`) and `******6789`. `PROD` and unset expect `**********` and `9999999999`, and no tail string and no run of 4 or more characters of any secret value
    - One case switches `CACHE_DATA_ENV` from `DEV` to `PROD` between two calls and asserts that the second line is in Full mode
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 12.3, 13.12, 13.15, 13.16_
  - [ ] 2.5 Add file D
    - **File:** `test/utils/sanitize-performance-tests.jest.mjs`, following design.md "File D". Same header format
    - Inputs: `{ value: ("key" + "a".repeat(250)).repeat(k) }` with k = 150 and 300; `{ value: 'token="'.repeat(k) }` with k = 12,000 and 24,000; `{ value: "key=".repeat(k) }` with k = 22,000 and 44,000. Assert that each JSON text is under 200,000 characters before timing
    - Per size: one warm-up call, then 5 samples of `r` calls each (`r` = 1 for the first input, 20 for the other two), timed with `process.hrtime.bigint()`, median used
    - Assert `median(2k) / median(k) < 4`. No absolute time bound. `jest.setTimeout(60000)`
    - _Requirements: 10.4, 13.13, 13.16_
  - [ ] 2.6 Set the environment in the existing "Sanitize Debug and Log" block
    - **File:** `test/utils/sanitize-obfuscate-tests.jest.mjs`, block `describe("Sanitize Debug and Log", ...)` only
    - Add a `beforeEach` that stores `process.env.CACHE_DATA_ENV` and sets it to `DEV`, and an `afterEach` that restores it or deletes it if it was unset. Do not change any expected value or any other block
    - Re-run the file. **EXPECTED OUTCOME:** 14 tests pass (the old code ignores the environment)
    - _Requirements: 13.14_
  - [ ] 2.7 Run the new files against the unchanged source
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/utils/sanitize-value-rules-unit-tests.jest.mjs test/utils/property/sanitize-property-tests.jest.mjs test/logging/debug-and-log-sanitize-integration-tests.jest.mjs test/utils/sanitize-performance-tests.jest.mjs`
    - **EXPECTED OUTCOME:** at least one failing case for each row of design.md "Fail-before checks" (Requirements 1, 2, 3, 4, 5.4, 6, 7, 8 and 9). File B P1, P2 and P4 fail; P3 and P7 compare the old code with itself and pass. File D fails on the `key=` input. Cases that pin unchanged behavior (Literals, empty strings, the existing URL and Authorization expectations, `123.5`, neighbors) pass
    - A file that fails to load, or a failure for any other reason, is a defect in the test. Fix the test, not the source
    - Record the failing case names in the completion notes, and confirm `ps aux | grep jest | grep -v grep` returns nothing
    - _Requirements: 13.17_
- [ ] 3. Change the source (green)
  - [ ] 3.1 Add the constants and private helpers to `utils.js`
    - **File:** `src/lib/tools/utils.js`
    - Add the constants of design.md "Constants" (`SANITIZE_FULL_MASK`, `SANITIZE_FULL_MASK_NUMBER`, `SANITIZE_LABEL`, `SANITIZE_JSON_STRING_BODY`, `SANITIZE_JSON_NUMBER`, `SANITIZE_LITERAL`, `SANITIZE_SECRET_PATTERN_SOURCE`, `SANITIZE_SECRET_PATTERN_FLAGS`, `SANITIZE_ARRAY_ELEMENT_SOURCE`, `SANITIZE_VALID_JSON_NUMBER`) and keep the 200,000 limit as `SANITIZE_MAX_INPUT_LENGTH`
    - Add `keptTailLength()`, `maskPartialEscape()`, `maskStringValue()`, `maskNumberValue()`, `maskSecretArray()` and `maskJsonText()` as in design.md "Components and interfaces". `keptTailLength()` carries a comment pointing to the two `keep` lines of `obfuscate()` it repeats
    - Add the `// >!` security comments the design names: the pattern bounds and the positional insert
    - None of the new names is added to `module.exports`
    - _Requirements: 1.1, 1.2, 1.3, 2.1, 2.2, 2.3, 2.5, 2.7, 3.1, 3.2, 4.1, 4.2, 4.3, 4.5, 5.1, 5.2, 5.3, 5.4, 6.2, 6.3, 6.4, 6.5, 6.6, 8.1, 8.2, 8.3, 8.4, 10.1, 10.2, 11.4, 11.5_
  - [ ] 3.2 Replace the body and JSDoc of `sanitize()`
    - **File:** `src/lib/tools/utils.js`
    - Replace `sanitize()` with the code in design.md "`sanitize(obj, options)`": options read inside the `try`, the oversize check before masking, one `maskJsonText()` call, `JSON.parse` with no reviver, a silent `catch`. Add the `// >!` comments for the options read, the oversize drop and the silent `catch`. Do not give `options` a default value, so `sanitize.length` stays 1
    - Remove `sanitizeInput`, `sanitizeRoundOne`, `sanitizeRoundTwo`, `regex1`, `regex2` and both `regex101` links
    - Replace the JSDoc with the text in design.md "JSDoc of `sanitize()`". Run both `@example` blocks as a probe and paste the real output if it differs
    - Check `grep -n "replace" src/lib/tools/utils.js`: only `maskNumberValue`'s constant replacement remains in the sanitize code, and `grep -n "process.env\|DebugAndLog" src/lib/tools/utils.js` finds nothing new
    - _Requirements: 6.1, 6.1.1, 6.1.2, 6.7, 6.8, 8.5, 8.5.1, 8.5.2, 8.6, 8.6.1, 9.1, 9.2, 9.3, 9.4, 9.5, 11.2, 11.3, 12.2, 14.1, 14.2_
  - [ ] 3.3 Change the `DebugAndLog` call site
    - **File:** `src/lib/tools/DebugAndLog.class.js`
    - Change `util.inspect(sanitize(obj), { depth: null })` to `util.inspect(sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() }), { depth: null })`
    - Add the one sentence of design.md "`DebugAndLog`" to the `writeLog()` JSDoc
    - `git diff src/lib/tools/DebugAndLog.class.js` shows only these two changes
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 12.3_
  - [ ] 3.4 Update the type declarations
    - **File:** `types/lib/tools/index.d.ts`: change the `sanitize` declaration to `sanitize(obj: object | string, options?: { shouldMaskAll?: boolean }): object` with JSDoc that matches the source JSDoc
    - **File:** `test/types/consumer-tools.ts`: keep the existing call without `options` and add the call with `{ shouldMaskAll: true }` from design.md "Types"
    - _Requirements: 14.3_
  - [ ] 3.5 Run the new tests and the affected suites
    - Re-run the command from 2.7. **EXPECTED OUTCOME:** all four files pass
    - Run `timeout 300 npm run test:utils` and `timeout 300 npm run test:logging`. **EXPECTED OUTCOME:** pass, with `test/utils/sanitize-obfuscate-tests.jest.mjs` unchanged apart from task 2.6. A failing existing test stops the work and goes to the user
    - Run `npm run test:types`. **EXPECTED OUTCOME:** passes
    - _Requirements: 11.1, 11.6, 13.18, 16.2, 16.3_
  - [ ] 3.6 Lint and check the diff
    - Run `npx eslint src/lib/tools/utils.js src/lib/tools/DebugAndLog.class.js` and the five new test and helper files. **EXPECTED OUTCOME:** no more errors per source file than the baseline in 1.2, and 0 errors in the new files
    - Check `git diff --stat`: only `src/lib/tools/utils.js`, `src/lib/tools/DebugAndLog.class.js`, `types/lib/tools/index.d.ts`, `test/types/consumer-tools.ts` and `test/utils/sanitize-obfuscate-tests.jest.mjs` are modified, besides the new files and this spec directory
    - Confirm `obfuscate()` is byte-identical: `git diff src/lib/tools/utils.js` shows no change inside it
    - _Requirements: 11.1, 11.5, 16.6_
  - [ ] 3.7 Record the Requirement 10.3 timing
    - Repeat the measurement of task 1.4 on the new code, on the same machine
    - **EXPECTED OUTCOME:** the old median divided by the new median is at least 10. If it is not, stop and report to the user
    - Fill the "(implementation task)" row of the timing table in design.md "Pre-design measurements" with the date, commit, Node version, old and new medians and the ratio. Change nothing else in design.md
    - _Requirements: 10.3_
- [ ] 4. Checkpoint: code and tests complete
  - [ ] 4.1 Run the documentation tests
    - Run `timeout 300 npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`
    - **EXPECTED OUTCOME:** both pass. The JSDoc validation reads the new `sanitize()` JSDoc and the private helpers. If it fails, fix the JSDoc, not the test
    - _Requirements: 14.1, 14.10_
  - [ ] 4.2 Run the full suite
    - Run `ps aux | grep jest | grep -v grep`, then `timeout 900 npm test`
    - **EXPECTED OUTCOME:** exit code 0, or only the failures recorded in 1.1. Any new failure blocks the documentation work. A failure in an existing test goes to the user; do not edit or skip it
    - Search the output for any other test that asserted masked `DebugAndLog` output and now fails (design.md "Existing tests"). If one exists, stop and report it
    - _Requirements: 11.6, 16.1_
  - [ ] 4.3 Run each new file alone and under three seeds
    - Run each of the four new test files alone with `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js <file>`. **EXPECTED OUTCOME:** each passes
    - Run file B three times with `FC_SEED` set to three different integers, for example `FC_SEED=1 timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js test/utils/property/sanitize-property-tests.jest.mjs`. **EXPECTED OUTCOME:** each run passes. Record the seeds in the completion notes. A failure is a counterexample to investigate, not a flake
    - Confirm no Jest process is left
    - _Requirements: 16.3, 16.4, 16.5_
- [ ] 5. Documentation
  - [ ] 5.1 Update "Sanitize and Obfuscate functions"
    - **File:** `docs/features/tools/README.md`, section "Sanitize and Obfuscate functions"
    - Make the changes listed in design.md "Documentation design": fix "labled" and the `Authentication` wording, replace the bullets with the value rules, replace the `regex101` note with the last-resort note, add the "Mask modes" table, state which environment `DebugAndLog` treats as production and that a `TEST` stage prints the last few characters, describe the oversize result, keep the existing example and add its Full output
    - Run the existing example and the Full output as a probe and paste the real output if it differs
    - _Requirements: 12.4, 14.4, 14.8, 14.9_
  - [ ] 5.2 Update "DebugAndLog Class"
    - **File:** `docs/features/tools/README.md`, section "DebugAndLog Class"
    - After the first sentence, state that objects are written in Full mode in production and in Tail mode in `DEV` and `TEST`, that only the object argument is sanitized and the message string is not, and that with the Powertools Logger active the object is passed to it as `details` without `sanitize()` (design.md "Findings outside scope", S4). Link to "Sanitize and Obfuscate functions"
    - _Requirements: 14.6, 14.8_
  - [ ] 5.3 Update "sanitize() Function"
    - **File:** `docs/features/tools/README.md`, section "sanitize() Function"
    - Replace the wrong example (row 19) with the example in design.md, including the direct call with `{ shouldMaskAll: true }`. Run it as a probe and paste the real output if it differs. Keep both existing notes
    - _Requirements: 14.5, 14.9_
  - [ ] 5.4 Update the "Never log the header or the secret" bullet
    - **File:** `docs/features/tools/README.md`, the bullet around line 1355 (find it by its text)
    - Keep the first two sentences and the last sentence. Replace the `sanitize()` sentence with the text in design.md
    - _Requirements: 14.7_
  - [ ] 5.5 Check the documentation set
    - Re-read the edited sections: every example runs as written, uses made-up values, and contains no credential, account ID or real host name; every relative link resolves; no `regex101` link is left in `utils.js` or the README sections
    - Run `timeout 300 npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`
    - **EXPECTED OUTCOME:** both pass. If a fence does not parse or a link does not resolve, fix the documentation
    - _Requirements: 12.5, 14.2, 14.4, 14.9, 14.10_
- [ ] 6. CHANGELOG and final check (last task)
  - [ ] 6.1 Add the CHANGELOG entry
    - Repeat the version lookup in `.kiro/steering/changelog-convention-package.md` now, not from earlier notes: read `version` in `package.json` (expected `1.4.2`) and find the heading that starts `## v1.4.2 ` in `CHANGELOG.md`
    - **Stop and tell the user** if that heading has a date, if `package.json` is no longer 1.4.2, if there is more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`. Do not write the entry anywhere else
    - Otherwise add `### Security` directly under `## v1.4.2 (unreleased)` and above `### Fixed` (it does not exist yet), with the one entry from design.md "CHANGELOG (final task)" and its two sub-bullets. Change no dated section, no heading other than the new one, no intro text and no existing entry
    - Check: separator is ` - `; the entry ends with `[Spec: 1-4-2-sanitize-masks-only-part-of-a-secret-value](.kiro/specs/1-4-2-sanitize-masks-only-part-of-a-secret-value/)` and has no `addresses [#N]`; it states "Affects v1.1.5 through v1.4.1", the rotation advice, the production and unset-environment Full mode, `DEV` and `TEST` tails, the oversize result without `truncated_input`, and the `*` padding of a bare `label:value` pair; it contains no exploit steps
    - _Requirements: 12.5, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 15.10, 15.11_
  - [ ] 6.2 Run the final verification
    - Re-run `timeout 300 npm test -- test/documentation/` (the CHANGELOG link is scanned), `node scripts/audit-documentation.mjs` and `npm run test:types`
    - Run `timeout 900 npm test`. **EXPECTED OUTCOME:** exit code 0, same result as task 4.2
    - Confirm `package.json` still reads `1.4.2`, `package-lock.json` is unchanged, and the export names of `src/lib/tools/index.js` and of `utils.js` are unchanged
    - _Requirements: 11.2, 11.5, 14.10, 16.1, 16.2_
  - [ ] 6.3 Check hygiene
    - `ps aux | grep jest | grep -v grep` returns nothing. No probe file or temp file is left in the working tree or in `/tmp` from this work
    - `git status` shows only: `src/lib/tools/utils.js`, `src/lib/tools/DebugAndLog.class.js`, `types/lib/tools/index.d.ts`, `test/types/consumer-tools.ts`, `test/utils/sanitize-obfuscate-tests.jest.mjs`, the four new test files, `test/helpers/sanitize-v1-4-1.mjs`, `docs/features/tools/README.md`, `CHANGELOG.md` and this spec directory
    - _Requirements: 16.5, 16.6_
  - [ ] 6.4 Report to the user, and ask before any commit, tag or publish
    - Summarize what changed, the red and green results from 2.7 and 3.5, the timing ratio from 3.7, the three seeds from 4.3, and the suite result
    - State the residual limits: JSON held inside a string value such as `event.body` is not masked (S2); labels such as `password`, `credential` and `x-authorization` are not masked (S3); the Powertools Logger path skips `sanitize()` (S4); an `Authorization` value with no scheme word is not masked; the message string passed to `DebugAndLog` is not sanitized; a `TEST` stage and direct callers of `tools.sanitize()` without `shouldMaskAll` still print the last few characters; `obfuscate(str, { keep: 0 })` returns the whole string (N3); logs written by earlier versions are unchanged
    - Recommend opening separate issues for S2, S3 and S4, but do not open them
    - Don't commit, tag, publish, or push without explicit instruction
    - _Requirements: 16.6_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3", "1.4"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "2.4", "2.5", "2.6"] },
    { "id": 3, "tasks": ["2.7"] },
    { "id": 4, "tasks": ["3.1"] },
    { "id": 5, "tasks": ["3.2"] },
    { "id": 6, "tasks": ["3.3", "3.4"] },
    { "id": 7, "tasks": ["3.5"] },
    { "id": 8, "tasks": ["3.6", "3.7"] },
    { "id": 9, "tasks": ["4.1", "4.2"] },
    { "id": 10, "tasks": ["4.3"] },
    { "id": 11, "tasks": ["5.1", "5.2", "5.3", "5.4"] },
    { "id": 12, "tasks": ["5.5"] },
    { "id": 13, "tasks": ["6.1"] },
    { "id": 14, "tasks": ["6.2", "6.3"] },
    { "id": 15, "tasks": ["6.4"] }
  ]
}
```

**Critical path:** 1 → 2 → 3 → 4 → 5 → 6.

**Ordering constraints:**

- Task 1 finishes before anything changes, so the baselines and the old timing describe the current tree. Task 1.3 is a gate: a probe that disagrees with the design stops the work.
- Task 2.1 comes before file B (2.3), which imports the oracle. The oracle is copied from `a4a9b63` with `git show`, so it does not depend on the working tree, but it is written before any source edit to keep that obvious.
- Task 2.7 runs before task 3.1. A test that passes before the change does not prove the change, so the red run is a gate.
- Tasks 3.1 and 3.2 both edit `utils.js`, so they run one after the other. Tasks 5.1 to 5.4 edit separate sections of one file; run them one after another if the agent cannot edit a file in parallel safely.
- Task 3.4 adds the `options` call to `test/types/consumer-tools.ts` together with the declaration, so `npm run test:types` never runs against a call the declaration does not allow.
- Task 4.2 is a hard gate: the suite must be green before the documentation work, because the documentation tests scan the edited source and docs.
- Task 6.1 stops if the version lookup fails. It is the last task that writes a file outside this spec directory.

## Notes

### Requirement to task map

| Requirement | Tasks |
|---|---|
| 1. Member value | 1.3, 2.2, 2.3, 3.1, 3.5 |
| 2. Bare pair | 2.2, 2.3, 3.1, 3.5 |
| 3. Authorization value | 1.3, 2.2, 2.3, 3.1, 3.5 |
| 4. Secret array | 2.2, 2.3, 3.1, 3.5 |
| 5. Numbers and Literals | 1.3, 2.2, 3.1, 3.5 |
| 6. Mask modes | 2.2, 2.3, 3.1, 3.2, 3.5 |
| 7. `DebugAndLog` | 1.3, 2.4, 3.3, 3.5 |
| 8. Single pass, errors | 1.3, 2.2, 2.3, 3.1, 3.2 |
| 9. Oversize input | 1.3, 2.2, 3.2 |
| 10. Linear time | 1.4, 2.5, 3.1, 3.7 |
| 11. Unchanged surface | 3.5, 3.6, 4.2, 6.2 |
| 12. Security | 2.2, 2.3, 2.4, 3.2, 3.3, 5.1, 5.5, 6.1 |
| 13. Tests | 2.1 to 2.7, 3.5 |
| 14. JSDoc, types and docs | 3.2, 3.4, 4.1, 5.1 to 5.5, 6.2 |
| 15. CHANGELOG | 6.1 |
| 16. Validation | 1.1, 1.2, 3.5, 3.6, 4.2, 4.3, 6.2, 6.3, 6.4 |

### Decision to task map

| Decision | Tasks |
|---|---|
| 1 (Tail outside production, Full in production) | 2.4, 2.6, 3.3, 5.1, 5.2 |
| 2 (Authorization shares the member rule) | 2.2, 3.1 |
| 3 (two terminator rules) | 2.2, 2.3, 3.1 |
| 4 (arrays use the same rule) | 2.2, 2.3, 3.1 |
| 5 (Security entry, PATCH) | 6.1 |
| 6 (fold in S1; S2 and S3 spun off, not created) | 2.2, 3.2, 6.4 |
| 7 (`options.shouldMaskAll`) | 2.2, 3.2, 3.4, 5.3 |
| 8 (oversize returns only the message) | 2.2, 3.2, 5.1, 6.1 |

### Related documentation

- [requirements.md](requirements.md) - the 16 requirements these tasks satisfy
- [design.md](design.md) - the pattern, helpers, result matrix, test design, documentation text and CHANGELOG content
- [PLAN.md](PLAN.md) - the assessment, probes and Decisions 1 to 8
- [ISSUE.md](ISSUE.md) - the original report
