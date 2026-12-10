# Implementation Plan

## Overview

Ordering follows [design.md](design.md). This spec changes three methods in `Response.class.js` (`set()`, `reset()` and `finalize()`), adds one private helper, updates JSDoc, adds four test files, updates two documentation files, and adds two CHANGELOG entries. The tests are written first and run red, so they prove they catch the defects.

- **Task 1 records baselines** before anything changes.
- **Task 2 adds the four test files** and runs them against the unchanged source. They must fail for the reasons in design.md "Fail-before checks".
- **Task 3 changes `Response.class.js`** in four small edits (helper and `reset()`, `set()`, `finalize()`, JSDoc), then runs the new tests green, the response suite, and lint.
- **Task 4 is a checkpoint:** the type test, the documentation tests and the full suite, with code and tests complete.
- **Task 5 writes the documentation** and runs the documentation tests.
- **Task 6 is the CHANGELOG and the final check.** The CHANGELOG is the last task of this spec (AGENTS.md 7.2), so the final hygiene checks sit inside it.

**Test execution:** use `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js <path>` for one file, `timeout 300` for several files or a directory, and `timeout 900 npm test` for the suite. Never write a test that runs `npm test`. Check for stray processes with `ps aux | grep jest | grep -v grep` before and after every run.

**Probes:** run a throwaway probe as one plain `node --input-type=module -e '<script>'` command, with no heredoc. Use `createRequire(import.meta.url)` to load `./src/lib/tools/index.js` and the CommonJS helpers in `./test/helpers/`. Write no probe file into the working tree.

**Linting:** the repository is not lint-clean (Jest globals are undeclared in `eslint.config.js`), so `npm run lint:ci` can fail for reasons outside this spec. Lint only the files this spec touches, with `npx eslint <files>`, and compare against the baseline from task 1.2. Import `describe`, `it`, `expect`, `jest` and the other Jest names from `@jest/globals` in every new test file. Ignore the `MODULE_TYPELESS_PACKAGE_JSON` warning, and do not add `"type": "module"` to `package.json`.

**No AWS access:** no task calls AWS. No task changes `package.json` or `package-lock.json` (Requirement 4, criterion 10).

**Constraints that come from existing standards:**

- Files A, B and C call `Response.init()` once at module level with the default `contentType`, and start no child process (Requirement 6, criterion 16). File D is the only file that starts child processes, because `Response.init()` takes effect once per process.
- File D starts each child with `spawnSync(process.execPath, ["-e", script, PROJECT_ROOT, caseId], { encoding: "utf8", timeout: 30000 })`: no shell, no npm, no Jest. `caseId` comes from a fixed list and selects a value from a fixed table inside the child. No value is interpolated into the script. `jest.setTimeout(120000)` at most (Requirement 6, criterion 10; `secure-coding-practices.md`; `test-execution-monitoring.md`).
- Do not pass a `seed` option to `fc.assert`; the global `FC_SEED` hook seeds every call. Do not filter a property generator by the predicate it asserts. Use `numRuns: 100` in each property (Requirement 6, criteria 8 and 9).
- Do not edit any existing test file. If an existing test fails, stop and report it to the user (Requirement 4, criteria 8 and 9).
- Do not change `inspectContentType()`, `inspectBodyContentType()`, `inspectHeaderContentType()` or their instance forms, `getGenericResponses()`, `Response.CONTENT_TYPE`, `Response.init()`, `Response.getContentType()`, `setStatusCode()`, `setHeaders()`, `setBody()` (code), `setBodyToNull()`, `addHeader()`, the generic response modules, `types/`, `src/lib/tools/index.js` or `src/index.js` (Requirement 4).
- Edit `Response.class.js` by searching for text, not by line number, because earlier edits move the lines.
- Tabs for indentation, double quotes in new code, semicolons (AGENTS.md 4.1). The new helper uses the `#` prefix and carries JSDoc with `@private`.
- Documentation never mentions `TestHarness`, a private field or a helper name. Code fences marked `javascript` must parse and every relative link must resolve.
- Write no `Content-Type` value or body to a log because of this change (Requirement 4, criterion 7).
- Do not commit, tag, publish or push without explicit instruction. Open no GitHub issue. Create no spin-off spec directory (Decision 5).

## Tasks

- [x] 1. Record the baselines (BEFORE any change)
  - [x] 1.1 Record the suite baseline
    - Run `ps aux | grep jest | grep -v grep` (expect nothing), then `timeout 900 npm test` on the unchanged tree
    - Record the pass and fail counts and every failing test in this task's completion notes. A failure here is pre-existing; leave it for the checkpoint in task 4
    - `git status` shows only the untracked files of this spec directory
    - _Requirements: 9.1_
  - [x] 1.2 Record the lint baseline
    - Run `npx eslint src/lib/tools/Response.class.js`
    - Record the error and warning counts. Task 3.5 compares against them
    - _Requirements: 4.10, 9.1_
  - [x] 1.3 Record the current behavior
    - Probe with one `node --input-type=module -e` command that runs the ISSUE.md reproduction and adds the rows of design.md "Pre-design measurements" for default settings: `setBody(html)` then `setStatusCode(404)`; `setBody({ k: 1 })` then `setBody("")` then `finalize()`; `new Response(req, {}, Response.CONTENT_TYPE.HTML)` then `setStatusCode(404)`; `reset()` with no argument; `set(null)`
    - **EXPECTED OUTCOME:** `application/json` with body `["<html><body>Hello</body></html>"]`; `200`, `text/plain`, `[object Object]`; `application/json`; `TypeError` reading `body`; `TypeError` reading `headers`
    - If any value differs, stop and report it to the user before writing tests, because the design's expected values come from these probes
    - _Requirements: 1.7, 1.8, 1.11, 2.7, 4.5_
- [x] 2. Add the tests (red)
  - **Do not edit the source or any existing test file in this task**
  - [x] 2.1 Add file A
    - **File:** `test/response/response-set-content-type-unit-tests.jest.mjs`, following design.md "File A"
    - Header comment in the format of `test/response/response-set-body-to-null-unit-tests.jest.mjs` (purpose, setup, teardown, related tests), stating that `Response.init()` is called once per file with the default `contentType`
    - Module level: `ClientRequest.init({ validations: testValidationsA })` and `Response.init({ settings: { errorExpirationInSeconds: 180, routeExpirationInSeconds: 0 } })`. Spies on `DebugAndLog.log`, `warn` and `error` in `beforeEach`, `jest.restoreAllMocks()` in `afterEach`
    - Blocks, each with the cases in the design table: "ISSUE.md table"; "status and headers keep the type"; "template-built responses" (HTML and TEXT); "application-set Content-Type" (`application/atom+xml`); "after setBodyToNull()" (`setStatusCode(204)` and `setHeaders()`); "falsy setBody()" (`null`, `undefined`, `""`, `0`, `false`, `NaN` on an HTML and on a JSON object response); "supplied Content-Type"; "set() edge cases" (`set({})`, `set({ statusCode: 0 })`, `set({ headers: {} })`, existing `""` gives the JSON setting, existing `null` gives the body type, an explicit `contentType` argument); "JSON responses unchanged"; "characterization" (`Response.inspectBodyContentType(undefined)` is the JSON constant and `(null)` is `null`; `set(null)` and `set(undefined)` throw `TypeError`; `set(null, "text/plain")` does not throw)
    - Use the literal `text/html; charset=utf-8` and `text/plain; charset=utf-8` for the expected HTML and TEXT types
    - No child process, no `npm test`, no AWS call
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11, 1.12, 1.13, 1.14, 4.1, 4.5, 6.1, 6.2, 6.14, 6.15, 6.16_
  - [x] 2.2 Add file B
    - **File:** `test/response/response-set-content-type-integration-tests.jest.mjs`, following design.md "File B". Same header format and module-level setup as file A
    - Cases through `finalize()`, asserting the status code, `headers["Content-Type"]` and the body string: the four ISSUE.md rows (including status first, and `X-Custom: "1"` present for the `setHeaders()` row); an HTML response with `setBodyToNull()` then `setStatusCode(204)` (body `null`); `setBody({ a: 1 })` then `setStatusCode(201)` and `setHeaders({ "X-A": "1" })` (JSON, `'{"a":1}'`)
    - Do not assert `x-exec-ms`, `Expires` or `Cache-Control` values, which depend on time
    - _Requirements: 1.7, 1.10, 1.13, 1.14, 6.3, 6.14, 6.15, 6.16_
  - [x] 2.3 Add file C
    - **File:** `test/response/response-set-content-type-property-tests.jest.mjs`, following design.md "File C". Same header format and module-level setup as file A
    - Generators exactly as in the design: `assignedBody` (non-empty strings, strings containing `</html>`, `</rss>` or `<?xml`, plain objects, non-empty arrays, non-zero finite numbers), `statusCode` 100 to 599, `extraHeaders` with keys `X-` plus `[a-z0-9-]`, `customType` as `application/x-` plus `[a-z0-9.+-]`, `falsyBody`. No `.filter()` on any of them
    - P1 status order (with `finalize()` status, `Content-Type` and body string), P2 headers order (a fresh copy of the header object for each order), P3 invariance over an array of 0 to 10 `setStatusCode()` and `setHeaders()` calls, starting from either an assigned body or `addHeader("Content-Type", t)`, P4 falsy `setBody()`
    - `numRuns: 100` in each property, no `seed` option
    - _Requirements: 1.1, 1.11, 1.13, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.14, 6.15, 6.16_
  - [x] 2.4 Add file D
    - **File:** `test/response/response-default-content-type-unit-tests.jest.mjs`, following design.md "File D" and the child-process pattern of `test/response/generic-response-deprecation-427-tests.jest.mjs`. Header comment states why each value runs in its own child
    - The child is CommonJS. It reads the root from `process.argv[1]` and the case id from `process.argv[2]`, builds every path with `path.join`, requires `src/lib/tools/index.js`, `DebugAndLog.class.js` and the three test helpers, replaces `DebugAndLog.log`, `warn` and `error` with recorders, applies the setting for the case id from a fixed table, and prints one `RESULT:` line of JSON. An unknown case id exits with a non-zero status
    - Case ids: `html`, `xml`, `rss`, `text`, `json`, `html-code`, `text-html`, `csv`, `undefined` (key present), `number` (`42`), `omitted` (key absent)
    - Scenarios 1 to 7 of the design, each reporting status, `Content-Type`, body and a `threw` message. Scenario 6 builds the header-block error with a stub client request whose `getFinalExecutionTime()` throws
    - Assertions per the design: body-less scenarios match the template of the expected default format (literal `text/html; charset=utf-8` for HTML cases) with no throw; overrides win; `getContentType()` returns the configured value; zero `warn` and `error` calls in scenarios 1 to 4; the `Error` body gives the default format's 500 sent as a string; the body `404`, the BigInt body and the header-block error give `application/json` and a JSON body in every case; `json` and `omitted` match the default-settings measurements
    - Check the child's exit status and that a `RESULT:` line exists before reading it, so a crash fails with a clear message
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.11, 3.1, 3.2, 3.3, 3.4, 6.10, 6.11, 6.12, 6.13, 6.14, 6.16_
  - [x] 2.5 Run the four files against the unchanged source
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/response/response-set-content-type-unit-tests.jest.mjs test/response/response-set-content-type-integration-tests.jest.mjs test/response/response-set-content-type-property-tests.jest.mjs test/response/response-default-content-type-unit-tests.jest.mjs`
    - **EXPECTED OUTCOME:** the files fail for the reasons in design.md "Fail-before checks": `Content-Type` becomes JSON (A "ISSUE.md table" rows 1, 3, 4, "status and headers", "template-built", "after setBodyToNull()"; B; C P1 to P3); `application/atom+xml` is replaced (A); falsy `setBody()` changes the type for `undefined`, `""`, `0` and `false` (A, C P4); JSON templates under an HTML default (D); `body: null` throws for `csv`, `text-html`, `undefined` and `number` (D); `reset()` and `reset(null)` throw `TypeError` (D). Cases that pin unchanged behavior (`setBody(null)`, status first, JSON bodies, characterization, File D scenario 6 except the `Error` body under a non-JSON default) pass
    - A file that fails to load, or a failure for any other reason, is a defect in the test. Fix the test, not the source
    - Record the failing case names in the completion notes, and confirm `ps aux | grep jest | grep -v grep` returns nothing
    - _Requirements: 6.17_
- [x] 3. Change `Response.class.js` (green)
  - [x] 3.1 Add `#defaultFormatContentType()` and change `reset()`
    - **File:** `src/lib/tools/Response.class.js`
    - Add `static #defaultFormatContentType()` with the JSDoc from design.md "`#defaultFormatContentType()`", next to `#formatCodeOf()`. It reads `Response.#settings.contentType`, returns the constant of the code that `#formatCodeOf()` finds, else `Response.CONTENT_TYPE.JSON`. No log, no state
    - In `reset()`, change only the body-less branch of format selection to `Response.inspectBodyContentType(obj?.body ?? null)` and the fallback to `Response.#defaultFormatContentType()`, as in design.md "`reset()`"
    - `git diff` for this task touches only `reset` and the new helper
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11, 4.4_
  - [x] 3.2 Change `set()`
    - **File:** `src/lib/tools/Response.class.js`. Replace the body of `set` with the code in design.md "`set()`"
    - `isBodyAssigned = Boolean(obj?.body)` is used by both the inspection and the body assignment. Keep `obj.headers` without `?.` in the inspection, so `set(null)` still throws `TypeError`. Keep `thisResult` before the assignments
    - Do not edit `setStatusCode()`, `setHeaders()` or `setBody()` code
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 4.5_
  - [x] 3.3 Change `finalize()`
    - **File:** `src/lib/tools/Response.class.js`
    - Pass `Response.CONTENT_TYPE.JSON` as the second argument of the `reset({statusCode: 404})` for the body `404`, and of the two `reset({statusCode: 500})` calls that are followed by `JSON.stringify(this._body)` in the `catch` blocks
    - Leave the `reset({statusCode: 500})` for an `Error` body unchanged. Change nothing else in the method
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_
  - [x] 3.4 Update the JSDoc
    - **File:** `src/lib/tools/Response.class.js`
    - Constructor, `reset()`, `set()`, `setStatusCode()`, `setHeaders()`, `setBody()` and `finalize()` as in design.md "JSDoc"
    - Replace the constructor sentence "`setBody()`, `setStatusCode()` and `setHeaders()` can set `Content-Type` again from what they receive". Replace "and then from the default content type in settings" in the constructor and `reset()` text and `@param contentType` descriptions with the default-format rule
    - `reset()`: mark `obj` optional (`[obj]`), state that no argument or `null` resets to status 200 and the 200 template of the default format, add an `@example` of `response.reset()`
    - `setStatusCode()`: add the `@example` of `setBody('<html><body>Hello</body></html>')` then `setStatusCode(404)`, with the header in a comment
    - Keep every `@param` name equal to the signature and keep the `@throws` of the constructor and `reset()` for an unsupported `contentType` argument. Examples must run
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_
  - [x] 3.5 Run the new tests, the response suite, and lint
    - Re-run the command from 2.5. **EXPECTED OUTCOME:** all four files pass
    - Run `timeout 300 npm run test:response`. **EXPECTED OUTCOME:** passes with no existing test changed. A failing existing test stops the work and goes to the user
    - Run `npx eslint src/lib/tools/Response.class.js` and the four new test files. **EXPECTED OUTCOME:** no more errors for the source file than the baseline in 1.2, and 0 errors in the four new files
    - Check `git diff --stat`: only `src/lib/tools/Response.class.js` and the four new test files besides this spec directory
    - _Requirements: 4.8, 4.9, 6.18, 9.3_
- [x] 4. Checkpoint: code and tests complete
  - [x] 4.1 Run the type test
    - Run `npm run test:types`. **EXPECTED OUTCOME:** passes (no type declaration changed)
    - _Requirements: 4.3, 9.2_
  - [x] 4.2 Run the documentation tests
    - Run `timeout 300 npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`
    - **EXPECTED OUTCOME:** both pass. The JSDoc validation reads the changed methods. If it fails, fix the JSDoc, not the test
    - _Requirements: 7.5, 7.12_
  - [x] 4.3 Run the full suite
    - Run `ps aux | grep jest | grep -v grep`, then `timeout 900 npm test`
    - **EXPECTED OUTCOME:** exit code 0, or only the failures recorded in 1.1. Any new failure blocks the documentation work. A failure in an existing test goes to the user; do not edit or skip it
    - Run each new test file alone once more to confirm it passes in isolation, and confirm no Jest or child process is left
    - _Requirements: 4.9, 9.1, 9.3, 9.4_
- [x] 5. Documentation
  - [x] 5.1 Update `response-management.md`
    - **File:** `docs/01-advanced-implementation-for-web-service/response-management.md`
    - "Content Types": after the code block, add the paragraph on the type a string body implies, the paragraph that `setStatusCode()`, `setHeaders()` and `set()` without a body keep the `Content-Type`, a complete example (`setBody(html)`, `setStatusCode(404)`, `finalize()`, with the resulting header in a comment), and the Security Note on escaping request data in HTML bodies, as in design.md
    - "Custom Response Templates": replace "(JSON when there is no body)" with the default-format wording and link to `./configuration-options.md#response-configuration`; replace the paragraph ending "is being decided in `1-4-2-response-set-status-code-resets-content-type-to-json`" with the text in design.md, which names exactly which calls keep a template header
    - The text must not say that `setBody()` with a body keeps a custom type. It mentions no private field, no `TestHarness` and no helper name. Examples use `clientRequest` as the surrounding examples do and contain no host name or credential
    - _Requirements: 5.3, 7.6, 7.7, 7.9, 7.11_
  - [x] 5.2 Update `configuration-options.md`
    - **File:** `docs/01-advanced-implementation-for-web-service/configuration-options.md`, section "Response Configuration"
    - Change the comment `// Default content type` to the wording in design.md, and add the paragraph after the code block: when the setting applies, the five accepted values and the codes, that another value is ignored and JSON is used, and that the 404 for a body of `404` and the 500 after a serialization error are JSON
    - _Requirements: 7.8, 7.11_
  - [x] 5.3 Check `docs/features/tools/README.md`
    - Read the Response section. If it describes which calls keep `Content-Type` or what `settings.contentType` does, update that text to match. If not, change nothing and record "no change needed" in the completion notes
    - _Requirements: 7.10_
  - [x] 5.4 Check the documentation set
    - Re-read the edited examples: they run as written, use static string bodies, contain no credential, account ID or real host name, and put no request-derived value in a body or `Content-Type`
    - Run `timeout 300 npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`
    - **EXPECTED OUTCOME:** both pass. If a fence does not parse or a link does not resolve, fix the documentation
    - _Requirements: 7.11, 7.12_
- [x] 6. CHANGELOG and final check (last task)
  - [x] 6.1 Add the CHANGELOG entries
    - Repeat the version lookup in `.kiro/steering/changelog-convention-package.md` now, not from earlier notes: read `version` in `package.json` (expected `1.4.2`) and find the heading that starts `## v1.4.2 ` in `CHANGELOG.md`
    - **Stop and tell the user** if that heading has a date, if `package.json` is no longer 1.4.2, if there is more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`. Do not write the entries anywhere else
    - Otherwise add the two entries from design.md "CHANGELOG (final task)" at the end of `### Fixed` under `## v1.4.2 (unreleased)`, after the existing template entry and its sub-bullet. The PATCH sub-bullet goes under the second entry. Change no dated section, no heading, no intro text and no existing entry
    - Check: separator is ` - `; each entry ends with `[Spec: 1-4-2-response-set-status-code-resets-content-type-to-json](.kiro/specs/1-4-2-response-set-status-code-resets-content-type-to-json/)` and has no `addresses [#N]`; each states "Affects v1.1.6 through v1.4.1"; the first gives the `setBody(html)` then `setStatusCode(404)` example, the falsy `setBody()` values, the escaping and client advice, and the `RESPONSE` log line change; the second covers the five formats, the unaffected JSON default, the ignored value where `body: null` used to throw, the JSON 404 and 500 from `finalize()`, and `reset()` with no argument; neither claims that `setBody()` with a truthy value keeps a custom `Content-Type`
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9, 8.10, 8.11_
  - [x] 6.2 Run the final verification
    - Re-run `timeout 300 npm test -- test/documentation/` (the CHANGELOG link is scanned), `node scripts/audit-documentation.mjs` and `npm run test:types`
    - Run `timeout 900 npm test`. **EXPECTED OUTCOME:** exit code 0, same result as task 4.3
    - Confirm `package.json` still reads `1.4.2`, `package-lock.json` is unchanged, and the export names of `src/lib/tools/index.js` are unchanged
    - _Requirements: 4.3, 4.10, 9.1, 9.2_
  - [x] 6.3 Check hygiene
    - `ps aux | grep jest | grep -v grep` returns nothing, and no child process from file D is running. No probe file or temp file is left in the working tree
    - `git status` shows only: `src/lib/tools/Response.class.js`, the four new test files, `docs/01-advanced-implementation-for-web-service/response-management.md`, `docs/01-advanced-implementation-for-web-service/configuration-options.md`, optionally `docs/features/tools/README.md`, `CHANGELOG.md` and this spec directory
    - _Requirements: 9.4, 9.5_
  - [x] 6.4 Report to the user, and ask before any commit, tag or publish
    - Summarize what changed, the red and green results from 2.5 and 3.5, and the suite result
    - State the residual limits: `setBody()` with a truthy value still takes `Content-Type` from the body and replaces a custom type (X2); `setHeaders()` still replaces the header object and writes `Content-Type` into the caller's object (X1); `set(null)` still throws (X3); a status change does not swap the template body (X4); `settings.contentType` is still not validated in `Response.init()`, and an unrecognized value is ignored silently; an existing `Content-Type` of `""` falls through to `settings.contentType`, not the body type (design.md "Pre-design measurements"); how the Atlantis starter apps order these calls was not checked (C13)
    - Don't commit, tag, publish, or push without explicit instruction
    - _Requirements: 9.5_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3", "2.4"] },
    { "id": 2, "tasks": ["2.5"] },
    { "id": 3, "tasks": ["3.1"] },
    { "id": 4, "tasks": ["3.2"] },
    { "id": 5, "tasks": ["3.3"] },
    { "id": 6, "tasks": ["3.4"] },
    { "id": 7, "tasks": ["3.5"] },
    { "id": 8, "tasks": ["4.1", "4.2"] },
    { "id": 9, "tasks": ["4.3"] },
    { "id": 10, "tasks": ["5.1", "5.2", "5.3"] },
    { "id": 11, "tasks": ["5.4"] },
    { "id": 12, "tasks": ["6.1"] },
    { "id": 13, "tasks": ["6.2", "6.3"] },
    { "id": 14, "tasks": ["6.4"] }
  ]
}
```

**Critical path:** 1 → 2 → 3 → 4 → 5 → 6.

**Ordering constraints:**

- Task 1 finishes before anything changes, so the baselines describe the current tree. Task 1.3 is a gate: a probe that disagrees with the design stops the work.
- Task 2.5 runs before task 3.1. A test that passes before the change does not prove the change, so the red run is a gate.
- Tasks 3.1 to 3.4 each edit `Response.class.js`, so they run one after another, one per wave.
- Task 4.3 is a hard gate: the suite must be green before the documentation work, because the documentation tests scan the edited source and docs.
- Task 6.1 stops if the version lookup fails. It is the last task that writes a file.

## Notes

### Requirement to task map

| Requirement | Tasks |
|---|---|
| 1. `set()` keeps the existing type | 1.3, 2.1, 2.2, 2.3, 3.2, 3.5 |
| 2. Default format for an absent body | 1.3, 2.4, 3.1, 3.5 |
| 3. `finalize()` JSON resets | 2.4, 3.3, 3.5 |
| 4. Everything else unchanged | 1.2, 2.1, 3.1, 3.2, 3.5, 4.1, 4.3, 6.2 |
| 5. Security | 5.1, 6.1 |
| 6. Tests | 2.1, 2.2, 2.3, 2.4, 2.5, 3.5 |
| 7. JSDoc and documentation | 3.4, 4.2, 5.1, 5.2, 5.3, 5.4 |
| 8. CHANGELOG | 6.1 |
| 9. Validation | 1.1, 3.5, 4.1, 4.3, 6.2, 6.3, 6.4 |

### Decision to task map

| Decision | Tasks |
|---|---|
| 1 (fix in `set()`, public inspectors unchanged) | 2.1, 3.2 |
| 2 (truthy means assigned) | 2.1, 2.3, 3.2 |
| 3 (existing header wins on a body-less call) | 2.1, 2.3, 3.2 |
| 4 (PATCH, Fixed entries) | 6.1 |
| 5 (no spin-offs; X1 to X4 as notes) | 6.4 |
| 6 and 7 (fix F3 in `reset()`) | 2.4, 3.1, 5.2 |
| 8 (unrecognized setting keeps JSON) | 2.4, 3.1, 5.2 |
| 9 (C13 does not gate the fix) | 6.4 |
| 10 (`finalize()` JSON resets) | 2.4, 3.3 |

### Related documentation

- [requirements.md](requirements.md) - the 9 requirements these tasks satisfy
- [design.md](design.md) - the code change, result matrix, test design, documentation text and CHANGELOG content
- [PLAN.md](PLAN.md) - the assessment, probes and Decisions 1 to 10
- [ISSUE.md](ISSUE.md) - the original report
