# Implementation Plan

> **Confidential**: This directory is excluded from git by its `.gitignore` (unpublished advisory GHSA-qvp2-w3p9-j6p7). Keep this file out of commits, PRs and issue text until the fix is released and the advisory is published.

## Overview

Ordering follows [design.md](design.md). This spec adds the internal class `ReferrerMatcher` (`src/lib/utils/ReferrerMatcher.class.js`) and routes every referrer decision and `Access-Control-Allow-Origin` (ACAO) value through it from `ClientRequest.isAuthorizedReferrer()`, `ClientRequest.requiresValidReferrer()`, `Response.finalize()` and `Cache.generateResponseForAPIGateway()`. It adds the optional `parameters.clientRequest`, two `.d.ts` declarations, one hostname arbitraries helper, eleven new test files and one type-consumer file, rewords one comment in an existing test, updates six documentation files, adds one CHANGELOG Security entry and writes a draft advisory.

- **Task 1 records baselines** and checks the current behavior and the parser facts of design.md "Pre-design measurements" before anything changes.
- **Task 2 builds `ReferrerMatcher` and its own tests.** It is a new file that nothing requires yet, so the tests can run green while the rest of the package is unchanged.
- **Task 3 writes the behavior tests** through `ClientRequest`, `Response` and `Cache`, and runs them red against the unwired code.
- **Task 4 wires the matcher** into the three files, updates the types and the one existing test comment, and runs everything green.
- **Task 5 is the checkpoint:** lint, diff, documentation tests on the JSDoc, the full suite, three `FC_SEED` runs and the package contents.
- **Task 6 writes the user documentation.**
- **Task 7 is the CHANGELOG, the final verification and the hygiene and confidentiality checks.**
- **Task 8 writes the advisory draft** (Requirement 12.5 makes it the final task) and reports to the user.

**Test execution:** use `timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js <path>` for one file, `timeout 300` for several files or a directory, and `timeout 900 npm test` for the suite. A bare `npx jest` fails on ESM. Never write a test that runs `npm test`. No test in this spec spawns a child process (Requirement 9.8). Check for stray processes with `ps aux | grep jest | grep -v grep` before and after every run.

**Probes:** run a throwaway probe as one plain `node -e '<script>'` command from the repository root, with no heredoc. The source is CommonJS, so `require("./src/lib/tools/index.js")`, `require("./src/lib/dao-cache.js")` and `require("./src/lib/utils/ReferrerMatcher.class.js")` work directly. Write no probe file into the working tree. Use reserved example domains only (`example.com`, `example.net`, `example.org`, `*.example`, `*.test`, `localhost`).

**Linting:** the repository is not lint-clean. Lint only the files this spec touches, with `npx eslint <files>`, and compare against the baseline from task 1.2. The two `.d.ts` files are outside the ESLint config; `npm run test:types` covers them. Import `describe`, `it`, `expect`, `jest`, `beforeAll`, `beforeEach` and `afterEach` from `@jest/globals` in every new test file, as needed. Ignore the `MODULE_TYPELESS_PACKAGE_JSON` warning, and do not add `"type": "module"` to `package.json`.

**No AWS or network access:** no task calls AWS or the network. The cache integration test uses `Cache.init({ inMemoryOnly: true })` and a stubbed origin, in-process (design.md "Pre-design measurements"). No task changes `package.json` or `package-lock.json`.

**Confidentiality:** this directory stays git-ignored. No file outside this directory, no test name, no code comment and no CHANGELOG text mentions the GHSA ID, the advisory, exploit steps or payloads (Requirement 12.3, D14). Do not edit this directory's `.gitignore`.

**Constraints that come from existing standards:**

- Edit source files by searching for text, not by line number, because earlier edits move the lines. Line numbers in design.md refer to `22ef999`.
- Tabs for indentation, double quotes, semicolons (AGENTS.md 4.1). `ClientRequest.class.js` and `Response.class.js` already use single-quoted `require` paths; match the quote style of the surrounding `require` lines in each file. `// >!` marks security-relevant comments, as elsewhere in the package.
- `ReferrerMatcher` is not exported from `src/index.js` or `src/lib/tools/index.js` and is not declared in `types/` (Requirement 1.2). No new dependency (Requirement 1.4).
- No matcher method logs per request. Only `normalizeEntries()` logs, and no message contains a referrer value, an allow-list entry or a header value (Requirements 1.6, 1.6.1).
- Do not change `getClientReferrer()`, `getClientReferer()`, `getReferrerWhiteList()`, `info()`, `hasNoAuthorization()`, `#validate()`, `RequestInfo` or the `RESPONSE` log line (Requirements 8.2, 10.2, 10.5).
- Edit only one existing test: the comment at lines 215 to 218 of `test/request/validation-reason-property-tests.jest.mjs` (Requirement 9.2). If any other existing test fails, stop and report it to the user as a behavior change; do not edit or skip it.
- Do not pass a `seed` option to `fc.assert`. Build look-alike and subdomain hosts by construction and do not `.filter()` any generator on the matcher (Requirement 9.5). Do not register the new arbitraries in `AUDITED_ARBITRARIES` (design.md "Decisions this design makes", 6).
- Tests that call `ClientRequest.init()` save the allow-list and parameter validations in `beforeAll` and restore them in `afterEach`. Tests that change `process.env` restore it in `afterEach` (Requirement 9.7).
- Do not commit, tag, publish or push without explicit instruction. Open, comment on or close no GitHub issue or advisory.

## Tasks

- [x] 1. Record the baselines (BEFORE any change)
  - [x] 1.1 Record the suite baseline
    - Confirm `git rev-parse --short HEAD` is `22ef999` and `git status --short` is empty. If not, stop and report it to the user, because design.md line numbers and lint counts come from `22ef999`
    - Confirm `git check-ignore -q` succeeds for `ISSUE.md`, `PLAN.md`, `requirements.md`, `design.md` and `tasks.md` in this directory
    - Run `node --version` and record it. design.md measured on 24.13.0
    - Run `ps aux | grep jest | grep -v grep` (expect nothing), then `timeout 900 npm test` on the unchanged tree. Record the suite and test counts and every failing test in this task's completion notes. A failure here is pre-existing; leave it for the checkpoint in task 5
    - Run `npm run test:types`. **EXPECTED OUTCOME:** passes
    - _Requirements: 9.1, 9.10_
  - [x] 1.2 Record the lint baseline
    - Run `npx eslint` on `src/lib/tools/ClientRequest.class.js`, `src/lib/tools/Response.class.js`, `src/lib/dao-cache.js`, `test/request/validation-reason-property-tests.jest.mjs` and `docs/00-example-implementation/example-validations.js`
    - **EXPECTED OUTCOME:** 0, 0, 20 (`no-async-promise-executor` 11, `no-undef` 5, `no-useless-assignment` 2, `no-case-declarations` 1, `no-unused-vars` 1), 0 and 1 (`no-useless-escape`) errors, matching design.md. Record any difference; tasks 5.1 and 7.2 compare against what you record
    - _Requirements: 9.10_
  - [x] 1.3 Check the current behavior and the parser facts
    - With `node -e` probes on the unchanged code, confirm the defects the tests in task 3 rely on. With `ClientRequest.init({ referrers: ["example.com"] })`: `https://evilexample.com/x` is accepted; a request with no `Referer` and no `Origin` makes the constructor throw; `["example.com", ""]` accepts `https://attacker.example.net/`; `Response.finalize()` for a rejected referrer still sends `Access-Control-Allow-Origin` with that referrer's host; `Cache.prototype.generateResponseForAPIGateway.call(stub, {})` sends `access-control-allow-origin: *` (stub as in design.md "Testing strategy")
    - Probe the parser rows of design.md "Pre-design measurements" on the installed Node.js: lowercasing and punycode, `hostname` versus `host` with ports 443, 8443 and 80, `127.1`, `0x7f.1`, `[0:0:0:0:0:0:0:1]:3000`, `[::ffff:127.0.0.1]`, the three F7 strings, `new URL("null")` and `new URL("example.com")` throwing, the trailing dot, the entry rows (`*.example.com`, `example.com:80`, `a..b`, `ex%61mple.com`, a tab, a 64-character label), `0.0.1` and `1.2.3`, and `isIP()` of `127.0.0.1`, `[::1]` and `::1`
    - **EXPECTED OUTCOME:** every value matches design.md. If any differs, stop and report it to the user before writing code, because the matcher's pre-checks and post-checks and the expected test values come from these rows
    - _Requirements: 3.3, 3.5, 4.8, 4.9_

- [x] 2. Build `ReferrerMatcher` and its tests
  - **Do not edit any existing file under `src/` or `types/` in this task**
  - [x] 2.1 Create the matcher
    - **File:** `src/lib/utils/ReferrerMatcher.class.js` (new), following design.md "ReferrerMatcher"
    - Content: `"use strict"`; require `isIP` from `node:net` and `DebugAndLog` from `../tools/DebugAndLog.class.js`; the constants `WILDCARD`, `ACAO_HEADER_KEY`, `HOSTNAME_LABELS`, `BRACKETED_IPV6` and `NOT_IN_A_BARE_HOSTNAME`; the `parsedReferrers` `WeakMap`; the `warned` memo; the eleven static methods; `module.exports = ReferrerMatcher`
    - `normalizeEntries()` follows the eleven steps of the design in order, returns a frozen result with frozen entries, never modifies its input, and checks control characters by character code, not by regex (ESLint `no-control-regex`)
    - `getParsedReferrer()` calls `ReferrerMatcher.parseReferrer(...)` through the class, so a Jest spy sees the call, and wraps `getClientReferrer(true)` in `try`
    - `isAllowed()`, `accessControlAllowOrigin()` and the other methods use the code and tables of the design, with the `// >!` comments shown there. No method throws; none logs except `normalizeEntries()`, with the three warning messages of design.md "Warnings" word for word
    - JSDoc: the class carries `@private`; every method has a description, `@param` names matching the signature, `@returns` and an `@example`. No `@throws`
    - _Requirements: 1.1, 1.3, 1.4, 1.5, 1.6, 1.6.1, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 3.1, 3.2, 3.3, 3.4, 3.5, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.10, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6_
  - [x] 2.2 Add the hostname arbitraries
    - **File:** `test/helpers/referrer-host-arbitraries.mjs` (new), exporting `labelArb`, `tldArb`, `entryHostArb`, `prefixArb`, `subdomainHostArb`, `lookAlikeHostArb`, `portArb` and `caseVariant` exactly as in design.md "Arbitraries"
    - A comment above the generators states that they are valid by construction, that no generator is filtered on the matcher, and that the premise is asserted in the property file of task 2.6
    - _Requirements: 9.5_
  - [x] 2.3 Add the normalization unit tests
    - **File:** `test/request/referrer/unit/referrer-matcher-normalize-unit-tests.jest.mjs` (new), with the cases of design.md "Testing strategy" for this file
    - Spy on `DebugAndLog.warn` from `src/lib/tools/DebugAndLog.class.js`. For each ignored item, assert one warning that names `referrers[<index>]` and the reason, and assert that the message does not contain the item's text. Use values no other test in the file uses wherever a one-time warning is asserted, because the memo lives for the module instance
    - _Requirements: 1.6.1, 2.1 to 2.9, 9.3, 9.6_
  - [x] 2.4 Add the matching unit tests
    - **File:** `test/request/referrer/unit/referrer-matcher-match-unit-tests.jest.mjs` (new), with the cases of design.md "Testing strategy" for this file: the five rows of Requirement 4.9, ports, case, the trailing dot, leading-dot entries, IP literals, the IDN entry, `parseReferrer()` rejections and the F7 strings, `allowOriginFor()`, `accessControlAllowOrigin()` with stub objects, `setAllowOriginHeader()`, `appendVaryOrigin()`, and the no-throw inputs
    - Stubs only; this file does not construct a `ClientRequest`
    - _Requirements: 1.5, 3.2 to 3.5, 4.2 to 4.10, 5.1 to 5.6, 7.6, 9.3_
  - [x] 2.5 Add the module unit tests
    - **File:** `test/request/referrer/unit/referrer-matcher-module-unit-tests.jest.mjs` (new), with the checks of design.md "Testing strategy" for this file: no mention of `ReferrerMatcher` in `src/index.js`, `src/lib/tools/index.js` or any file under `types/`; exactly the eleven static methods; the JSDoc tags, parsed with `test/helpers/jsdoc-parser.mjs`; no `DebugAndLog` call through 1,000 calls each of `parseReferrer`, `isAllowed` and `accessControlAllowOrigin`
    - _Requirements: 1.1, 1.2, 1.3, 1.6, 10.1_
  - [x] 2.6 Add the matcher property tests
    - **File:** `test/request/referrer/property/referrer-matcher-property-tests.jest.mjs` (new), following design.md "Correctness properties"
    - A `describe("generator premises")` block with 20,000 draws each of `entryHostArb`, `subdomainHostArb` and `lookAlikeHostArb`, asserting `new URL("https://" + h + "/").hostname === h && isIP(h) === 0`
    - P1, P2, P4, P5 and P6 with `numRuns: 200`, no `seed` option. P1 and P2 each run on the matcher and, in a separate `describe("through ClientRequest")` block, through `new ClientRequest(event, context)`. P5 and P6 use real `ClientRequest` objects. Spy on `DebugAndLog.warn` and `DebugAndLog.log` with an empty implementation
    - _Requirements: 2.12, 4.2, 4.3, 4.4, 4.6, 4.7, 4.9, 5.3, 5.4, 5.6, 9.4, 9.5, 9.6, 9.7_
  - [x] 2.7 Run the matcher tests
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js test/request/referrer`
    - **EXPECTED OUTCOME:** the three unit files, the premise block and every matcher-level property pass. In the "through ClientRequest" block, P1 fails because `isAuthorizedReferrer()` still uses the suffix test; P2 and P6 pass because v1.4.1 accepts subdomains and P6 is a differential check against the v1.4.1 formula. Record the outcome of P5, which depends on the unwired `isAuthorizedReferrer()`. Any other failure is a defect in the matcher or a test; fix it before task 3
    - Run `npx eslint` on the matcher, the arbitraries helper and the four new test files. **EXPECTED OUTCOME:** 0 errors
    - `git status --short` shows no modified file, only the new files
    - _Requirements: 9.3, 9.4, 9.9, 9.10_

- [x] 3. Write the behavior tests (red)
  - **Do not edit any existing file under `src/` or `types/` in this task**
  - [x] 3.1 Add the `ClientRequest` referrer unit tests
    - **File:** `test/request/referrer/unit/client-request-referrer-unit-tests.jest.mjs` (new), with events built on `test/helpers/test-event.js` and the cases of design.md "Testing strategy" for this file
    - The file's first assertion checks `getReferrerWhiteList()` is `['*']` in a fresh module instance, before any `init()` call (Requirement 2.13)
    - The parse-once test spies on `ReferrerMatcher.parseReferrer` and counts one call across the constructor, `isAuthorizedReferrer()`, `hasNoAuthorization()` and `new Response(req).finalize()`
    - _Requirements: 2.2, 2.11, 2.12, 2.13, 3.6, 3.7, 4.1, 4.9, 4.11, 8.1, 8.2, 8.3, 8.4, 9.3, 9.7, 10.2, 10.5_
  - [x] 3.2 Add the `finalize()` unit tests
    - **File:** `test/response/response-referrer-cors-unit-tests.jest.mjs` (new), with the cases of design.md "Testing strategy" for this file, including an application-set `Access-Control-Allow-Origin` in both letter cases before `finalize()`
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 9.3_
  - [x] 3.3 Add the `finalize()` property test
    - **File:** `test/response/response-referrer-cors-property-tests.jest.mjs` (new), P3 through `finalize()` as in design.md "Properties", `numRuns: 100`, no `seed`. Each run calls `ClientRequest.init({ referrers: list })`. After `fc.assert`, assert that both accepted and rejected requests occurred
    - _Requirements: 5.2, 6.3, 9.4, 9.5, 9.7_
  - [x] 3.4 Add the `generateResponseForAPIGateway()` unit tests
    - **File:** `test/cache/cache-api-gateway-cors-unit-tests.jest.mjs` (new). Call `Cache.prototype.generateResponseForAPIGateway.call(stub, parameters)` with the stub of design.md "Testing strategy"; no `Cache.init()`. Cover the cases listed there on a 200 and on a 304
    - Every test that sets an allow-list and omits `clientRequest` belongs in task 3.5, not here, because the warning flag is one boolean per module instance. In this file, the allow-list cases always pass a `clientRequest`, except the no-throw checks of Requirement 7.1, which do not assert on the warning
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.6, 7.7, 7.8, 9.3_
  - [x] 3.5 Add the one-time warning test
    - **File:** `test/cache/cache-api-gateway-cors-warning-unit-tests.jest.mjs` (new): an allow-list, five calls without `clientRequest` and two with `{ clientRequest: {} }`, one `DebugAndLog.warn` call in total, whose message contains `clientRequest` and no header value, and no `access-control-allow-origin` on any response
    - _Requirements: 7.5, 9.3, 9.6_
  - [x] 3.6 Add the cache integration test
    - **File:** `test/cache/cache-api-gateway-cors-integration-tests.jest.mjs` (new), as in design.md "Testing strategy": `Cache.init({ inMemoryOnly: true })` once for the file, a stubbed origin with `vary: Accept-Encoding` retained through `headersToRetain: "vary"`, then accepted, rejected and accepted `ClientRequest` objects on 200 and 304
    - Assert the ACAO sequence (value, none, value), that `vary` stays `Accept-Encoding, Origin` across the calls, and the other headers. No AWS or network call; if the in-memory path reaches an AWS client, stop and report it
    - _Requirements: 7.3, 7.4, 7.6, 7.7, 7.8, 9.3, 9.11_
  - [x] 3.7 Add the cache property test
    - **File:** `test/cache/cache-api-gateway-cors-property-tests.jest.mjs` (new), P3 through `generateResponseForAPIGateway({ clientRequest: req })` for a cached 200 and a 304, with the generators of task 3.3. `numRuns: 100`, no `seed`. Assert afterwards that accepted and rejected requests both occurred
    - _Requirements: 7.4, 7.7, 9.4, 9.5, 9.7_
  - [x] 3.8 Add the type consumer
    - **File:** `test/types/consumer-referrer.ts` (new), following the style of `test/types/consumer-tools.ts`: `isAuthorizedReferrer(): boolean`, `ClientRequest.requiresValidReferrer(): boolean`, and `generateResponseForAPIGateway({ clientRequest })` compile, and a wrong type for `clientRequest` carries `// @ts-expect-error`
    - _Requirements: 7.9, 9.10, 10.4, 11.2_
  - [x] 3.9 Run the tests against the unwired code
    - Run `timeout 300 node --experimental-vm-modules node_modules/jest/bin/jest.js` on the seven new files of tasks 3.1 to 3.7, then `npm run test:types`
    - **EXPECTED OUTCOME, at least these failures:** in 3.1, the look-alike rows of Requirement 4.9, the missing-referrer case (the constructor throws), `["example.com", ""]`, the string `referrers`, uppercase and ported referrers, `Origin: null`, `requiresValidReferrer()` for `null`, and the parse-once count; in 3.2, every rejected, missing and `Origin: null` case, the lowercase application-set header and the `http://localhost:3000` value; P3 in 3.3 and 3.7; every allow-list case in 3.4; the warning in 3.5; the integration sequence in 3.6; and the `test:types` compile of 3.8. The wildcard cases, the unchanged `getReferrerWhiteList()`, `info()` and `getClientReferrer()` values, the parameter-failure reasons, `cache-control`, `x-cprxy-data-source`, status and body pass
    - A file that fails to load, or a failure for a reason other than the unwired behavior, is a defect in the test. Fix the test, not the source
    - Record the failing case names in the completion notes, and confirm no Jest process is left
    - _Requirements: 9.3_

- [x] 4. Wire the matcher (green)
  - [x] 4.1 Change `ClientRequest`
    - **File:** `src/lib/tools/ClientRequest.class.js`, following design.md "`ClientRequest`"
    - Require the matcher; add `static #referrerRules` after `static #validations`; in `init()`, set `referrersChanged` wherever `referrers` is assigned and rebuild the rules once after both blocks. The existing assignments and the `else` branch that throws are unchanged, and the deprecated `validations.referrers` key still wins
    - Replace the body of `isAuthorizedReferrer()` with the design code, including the `catch` that logs the error name only and returns `false`. Replace the body of `requiresValidReferrer()` with `return !ClientRequest.#referrerRules.hasWildcard;`
    - JSDoc for `isAuthorizedReferrer()`, `requiresValidReferrer()`, `init()` `options.referrers` and `getValidationReason()` as listed in the design
    - Confirm no `endsWith` referrer test is left in the file, and that `getReferrerWhiteList()`, `info()`, `hasNoAuthorization()` and `#validate()` are unchanged
    - _Requirements: 1.7, 2.10, 2.11, 2.12, 2.13, 3.6, 3.7, 4.1, 4.2, 4.11, 8.1, 8.2, 8.3, 8.5, 10.2, 10.3, 11.1_
  - [x] 4.2 Change `Response.finalize()`
    - **File:** `src/lib/tools/Response.class.js`, following design.md "`Response.finalize()`": require the matcher; replace the ACAO line in the allow-list branch with the `setAllowOriginHeader(...)` call and its two `// >!` comments; keep `Referrer-Policy`, `Vary` and the wildcard branch as they are; add the one JSDoc sentence
    - _Requirements: 1.7, 6.1, 6.2, 6.3, 6.4, 6.5_
  - [x] 4.3 Change `Cache.generateResponseForAPIGateway()`
    - **File:** `src/lib/dao-cache.js`, following design.md "`Cache.generateResponseForAPIGateway()`": require the matcher; add `static #hasWarnedMissingClientRequest = false;`; send `*` only when no allow-list is set; run the CORS block after the 304 decision and the `Object.assign`; remove the old comment on the `*` line; keep the conditional-header logic, status codes and body as they are
    - JSDoc: `@param {tools.ClientRequest} [parameters.clientRequest]`, the paragraph on the three header outcomes and a second `@example` that passes `clientRequest`
    - _Requirements: 1.7, 7.1 to 7.9_
  - [x] 4.4 Update the type declarations
    - **File:** `types/lib/tools/index.d.ts`: declare `isAuthorizedReferrer(): boolean` and `static requiresValidReferrer(): boolean` inside `export class ClientRequest`, with the doc comments of design.md "Types"; doc comments only for `init()`, `getReferrerWhiteList()` and `getValidationReason()`
    - **File:** `types/lib/dao-cache.d.ts`: add `clientRequest?: tools.ClientRequest` to the `generateResponseForAPIGateway()` parameter type, with a doc comment. No other change in `types/`
    - _Requirements: 7.9, 10.3, 10.4, 11.2_
  - [x] 4.5 Reword the existing test comment
    - **File:** `test/request/validation-reason-property-tests.jest.mjs`: replace the comment at lines 215 to 218 with the four lines in design.md "Changes to existing tests". `git diff` of the file shows only those lines; no assertion changes
    - _Requirements: 8.5, 9.2_
  - [x] 4.6 Run the tests green
    - Re-run `test/request/referrer` and the seven files of task 3.9, unchanged since task 3.9. **EXPECTED OUTCOME:** all pass, including the "through ClientRequest" block of task 2.6. If a test must change to pass, stop and report which and why
    - Run `npm run test:types`, then `timeout 300 npm run test:request`, `timeout 300 npm run test:response` and `timeout 300 npm run test:cache`. **EXPECTED OUTCOME:** pass. `test/request/validation/property/preservation-property-tests.jest.mjs` still passes; its `https://allowed-domain.com` entry is now ignored with a warning and still rejects. Any other existing test that changes outcome stops the work and goes to the user (Requirement 9.2)
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.10_

- [x] 5. Checkpoint: code and tests complete
  - [x] 5.1 Lint and check the diff
    - Run `npx eslint` on the three modified source files, the modified test file, the matcher, the arbitraries helper and all eleven new test files. **EXPECTED OUTCOME:** no more errors per modified file than the baseline of task 1.2, and 0 errors in every new file
    - `git diff --stat` lists only `src/lib/tools/ClientRequest.class.js`, `src/lib/tools/Response.class.js`, `src/lib/dao-cache.js`, `types/lib/tools/index.d.ts`, `types/lib/dao-cache.d.ts` and `test/request/validation-reason-property-tests.jest.mjs`
    - `src/index.js` and `src/lib/tools/index.js` are unchanged. `grep -rn "ReferrerMatcher" src types` finds only the matcher file and the `require` and call sites in the three source files
    - In the matcher, `DebugAndLog` is called only inside `normalizeEntries()`. No new log line in the three source files contains a referrer, an entry or a header value
    - _Requirements: 1.2, 1.6, 1.6.1, 1.7, 9.10, 10.1_
  - [x] 5.2 Run the documentation tests on the JSDoc
    - Run `timeout 300 npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`
    - **EXPECTED OUTCOME:** both pass. If they fail on the new JSDoc, fix the JSDoc, not the test
    - _Requirements: 1.3, 11.1, 11.9_
  - [x] 5.3 Run the full suite
    - Run `ps aux | grep jest | grep -v grep`, then `timeout 900 npm test`
    - **EXPECTED OUTCOME:** exit code 0, or only the failures recorded in task 1.1. A new failure in an existing test goes to the user and is not edited or skipped. The suite must be green before task 6
    - _Requirements: 9.1, 9.2_
  - [x] 5.4 Run the property files under three seeds
    - Run each of `test/request/referrer/property/referrer-matcher-property-tests.jest.mjs`, `test/response/response-referrer-cors-property-tests.jest.mjs` and `test/cache/cache-api-gateway-cors-property-tests.jest.mjs` with `FC_SEED=1`, `FC_SEED=42` and `FC_SEED=20261222`, for example `FC_SEED=42 timeout 120 node --experimental-vm-modules node_modules/jest/bin/jest.js <file>`
    - **EXPECTED OUTCOME:** every run passes. A failure is a counterexample to investigate, not a flake. Confirm no Jest process is left
    - _Requirements: 9.4, 9.5_
  - [x] 5.5 Check the package contents
    - `npm pack --dry-run` lists `src/lib/utils/ReferrerMatcher.class.js` and no `.kiro/`, `test/`, `docs/` or `scripts/` path
    - _Requirements: 1.1_

- [x] 6. Documentation
  - [x] 6.1 Rewrite "Referrer Validation"
    - **File:** `docs/01-advanced-implementation-for-web-service/request-validation.md`: change the comment on line 15 and rewrite the "Referrer Validation" section with the nine points and the code block of design.md "Documentation design". Remove "matches from right to left". Describe behavior, not the matcher
    - _Requirements: 11.3, 11.6, 11.7, 11.8_
  - [x] 6.2 Update the other advanced pages and the example
    - `configuration-options.md` lines 12 to 13, `best-practices.md` line 241, `response-management.md` line 374 and the sentence after the list, and the JSDoc at lines 32 to 38 of `docs/00-example-implementation/example-validations.js`, as in design.md "Other pages"
    - Lint `example-validations.js`. **EXPECTED OUTCOME:** no more than the 1 error of task 1.2
    - _Requirements: 11.3, 11.4, 9.10_
  - [x] 6.3 Update the feature page
    - **File:** `docs/features/tools/request-validation.md`: one paragraph after the Quick Start code block, linking the advanced page, as in design.md "Other pages". Confirm the page describes no other referrer matching
    - _Requirements: 11.5, 11.6_
  - [x] 6.4 Check the documentation set
    - Re-read the edited pages against the JSDoc of tasks 4.1 to 4.3: they state the same rule, examples use reserved example domains, and every relative link resolves
    - `grep -rni "right to left" docs src types` finds no referrer description
    - Run `timeout 300 npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`. **EXPECTED OUTCOME:** both pass
    - _Requirements: 11.3 to 11.9_

- [x] 7. CHANGELOG and final verification
  - [x] 7.1 Add the CHANGELOG entry
    - Repeat the version lookup in `.kiro/steering/changelog-convention-package.md` now, not from earlier notes: read `version` in `package.json` (expected `1.4.2`) and find the heading that starts `## v1.4.2 ` in `CHANGELOG.md`
    - **Stop and ask the user** if that heading has a date, if `package.json` is not `1.4.2`, if there is no `## v1.4.2 (unreleased)` heading, if there is more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`. Do not create a heading or write the entry anywhere else
    - Otherwise add the entry and sub-bullets of design.md "CHANGELOG" at the end of `### Security` in `## v1.4.2 (unreleased)`, after the existing entries and their sub-bullets. Change no dated section, heading, intro text or existing entry
    - Check: separator ` - `; "Affects v1.2.2 through v1.4.1"; the operator step for suffix-matching allow-lists; the `clientRequest` call; the exact PATCH departure sentence; the spec link at the end of the first line, pointing to this directory; no GHSA ID, advisory link, exploit steps or payloads
    - _Requirements: 10.6, 12.1, 12.2, 12.3, 12.4_
  - [x] 7.2 Run the final verification
    - Re-run `timeout 300 npm test -- test/documentation/`, `node scripts/audit-documentation.mjs` (it validates `CHANGELOG.md` links) and `npm run test:types`
    - Repeat the ESLint check of task 5.1 and the one of task 6.2
    - Run `timeout 900 npm test`. **EXPECTED OUTCOME:** exit code 0, same result as task 5.3
    - Confirm `package.json` still reads `1.4.2` and `package-lock.json` is unchanged
    - _Requirements: 9.1, 9.10, 11.9, 12.4_
  - [x] 7.3 Check hygiene and confidentiality
    - `ps aux | grep jest | grep -v grep` returns nothing. No probe file or temp file from this work is left in the working tree or in `/tmp`
    - `git status --short` shows only the six files of task 5.1, the six documentation files of task 6, `CHANGELOG.md`, and the new files: the matcher, `test/helpers/referrer-host-arbitraries.mjs`, `test/types/consumer-referrer.ts`, the five files under `test/request/referrer/`, the two under `test/response/` and the four under `test/cache/`. Report anything else to the user rather than reverting it
    - `git check-ignore -q` still succeeds for every file in this directory, and its `.gitignore` is unchanged
    - `grep -rniE "GHSA|qvp2|advisory" ` over every changed and new file outside this directory finds nothing new
    - Every new test file is under `test/request/referrer/unit/`, `test/request/referrer/property/`, `test/response/` or `test/cache/`, and is named `*-tests.jest.mjs` or `*-property-tests.jest.mjs`
    - _Requirements: 9.9, 12.3_

- [x] 8. Advisory draft and report (last task)
  - [x] 8.1 Write the security advisory draft
    - **File:** `.kiro/specs/1-4-2-referrer-allow-list-uses-a-string-suffix-match-so/security-advisory.md` (new), laid out by the fields of design.md "Security advisory draft": title, CVE ID left for GitHub, npm `@63klabs/cache-data`, affected `>= 1.2.2, <= 1.4.1`, patched `1.4.2`, severity Low with its reasons, CWE-346, description, workarounds for earlier versions and what operators should check. Use `.kiro/specs/1-4-1-trusted-client-ip/security-advisory.md` as the layout precedent
    - Reserved example domains only; no account IDs or endpoint identifiers. Confirm `git check-ignore -q` succeeds for the new file
    - Publishing it is the developer's step. Open, edit or publish no advisory or GitHub item
    - _Requirements: 12.5, 12.6_
  - [x] 8.2 Report to the user, and ask before any commit, tag or publish
    - Summarize what changed, the red results of tasks 2.7 and 3.9, the green results of task 4.6, the three seeds of task 5.4, the lint counts and the suite result
    - State the known limitations of design.md "Known limitations" and the follow-ups listed there
    - State that the CHANGELOG spec link points to this git-ignored directory, so `node scripts/audit-documentation.mjs` passes locally but would report a broken link on a fresh clone until the directory is committed after the advisory is published, as with `1-4-1-trusted-client-ip`
    - Remind the user that the fix becomes public when pushed to `dev`, so commit messages stay neutral and name no advisory
    - Don't commit, tag, publish, or push without explicit instruction

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3"] },
    { "id": 1, "tasks": ["2.1", "2.2"] },
    { "id": 2, "tasks": ["2.3", "2.4", "2.5", "2.6"] },
    { "id": 3, "tasks": ["2.7"] },
    { "id": 4, "tasks": ["3.1", "3.2", "3.3", "3.4", "3.5", "3.6", "3.7", "3.8"] },
    { "id": 5, "tasks": ["3.9"] },
    { "id": 6, "tasks": ["4.1", "4.2", "4.3", "4.4", "4.5"] },
    { "id": 7, "tasks": ["4.6"] },
    { "id": 8, "tasks": ["5.1", "5.2", "5.5"] },
    { "id": 9, "tasks": ["5.3"] },
    { "id": 10, "tasks": ["5.4"] },
    { "id": 11, "tasks": ["6.1", "6.2", "6.3"] },
    { "id": 12, "tasks": ["6.4"] },
    { "id": 13, "tasks": ["7.1"] },
    { "id": 14, "tasks": ["7.2", "7.3"] },
    { "id": 15, "tasks": ["8.1"] },
    { "id": 16, "tasks": ["8.2"] }
  ]
}
```

**Critical path:** 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8.

**Ordering constraints:**

- Task 1 finishes before anything changes, so the baselines describe `22ef999`. Task 1.3 is a gate: a probe that disagrees with design.md stops the work.
- Task 2.1 comes before 2.3 to 2.6, which import the matcher. Task 2.2 comes before 2.6, 3.3 and 3.7, which import the arbitraries.
- Task 3 follows task 2 because 3.1 spies on `ReferrerMatcher.parseReferrer`, so the matcher must exist for the file to load.
- Task 3.9 runs before task 4. A test that passes before the wiring does not prove the wiring, so the red run is a gate.
- Tasks 4.1 to 4.5 touch different files and can run in any order, but 4.6 needs all of them.
- Task 5.3 is a hard gate: the suite must be green before the documentation work.
- Tasks 6.1 to 6.3 touch different files. Task 6.4 needs all three.
- Task 7.1 stops if the version lookup fails. Task 8.1 is the last file this spec writes (Requirement 12.5).

## Notes

### Property to task map

| Property | Written in | Verified in |
|---|---|---|
| Generator premise | 2.6 | 2.7, 4.6, 5.4 |
| P1 — Look-alike hosts are rejected | 2.6 | Matcher passes in 2.7; through `ClientRequest` fails in 2.7, passes in 4.6 |
| P2 — Subdomains are accepted | 2.6 | 2.7, 4.6, 5.4 |
| P3 — No ACAO without acceptance | 3.3, 3.7 | Fails in 3.9; passes in 4.6, 5.4 |
| P4 — Case and port don't change the decision | 2.6 | 2.7, 4.6, 5.4 |
| P5 — ACAO shape | 2.6 | Recorded in 2.7; passes in 4.6, 5.4 |
| P6 — `requiresValidReferrer()` matches v1.4.1 for arrays | 2.6 | 2.7, 4.6, 5.4 |

### Requirement to task map

| Requirement | Tasks |
|---|---|
| 1. Internal ReferrerMatcher class | 2.1, 2.5, 4.1, 4.2, 4.3, 5.1, 5.5 |
| 2. Allow-list normalization | 2.1, 2.3, 2.6, 3.1, 4.1 |
| 3. Referrer parsing | 1.3, 2.1, 2.4, 3.1, 4.1 |
| 4. Matching rule | 1.3, 2.1, 2.4, 2.6, 3.1, 4.1 |
| 5. Access-Control-Allow-Origin value | 2.1, 2.4, 2.6, 3.3, 3.7 |
| 6. Response.finalize() headers | 3.2, 3.3, 4.2 |
| 7. Cache.generateResponseForAPIGateway() headers | 3.4 to 3.8, 4.3, 4.4 |
| 8. Validation result and status | 3.1, 4.1, 4.5 |
| 9. Verification and tests | 1.1, 1.2, 2.2 to 2.7, 3, 4.6, 5.1, 5.3, 5.4, 7.2, 7.3 |
| 10. Backwards compatibility | 2.5, 3.1, 4.1, 4.4, 5.1, 7.1 |
| 11. Documentation | 4.1, 4.4, 5.2, 6 |
| 12. Changelog and advisory | 7.1, 7.3, 8.1 |

### Design decision to task map

| Decision (design.md "Decisions this design makes") | Tasks |
|---|---|
| 1. The `entry` warning names the item by index | 2.1, 2.3 |
| 2. ACAO in any letter case is removed before the value is set | 2.1, 2.4, 3.2, 3.4, 4.2, 4.3 |
| 3. Only the parse is cached, not the decision | 2.1, 3.1, 4.1 |
| 4. The parse is cached in a `WeakMap` in the matcher | 2.1, 3.1 |
| 5. `finalize()` keeps setting `Vary: Origin` with `addHeader()` | 3.2, 4.2 |
| 6. The arbitraries are not registered in `AUDITED_ARBITRARIES` | 2.2, 2.6 |

### Related documentation

- [requirements.md](requirements.md) - the 12 requirements these tasks satisfy
- [design.md](design.md) - components, the test design and the six correctness properties
- [PLAN.md](PLAN.md) - findings F1 to F13, claims C1 to C9 and decisions D1 to D17
- [ISSUE.md](ISSUE.md) - the imported advisory draft
