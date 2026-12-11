# Requirements Document

## Introduction

When the Powertools Logger bridge is active, `DebugAndLog.writeLog()` in `src/lib/tools/DebugAndLog.class.js` passes the caller's object to `LoggerBridge.log()` unchanged. `LoggerBridge.log()` writes it to CloudWatch as `details`, so `sanitize()` is never applied on that path and a value under any masked label is printed in full, in every environment. The console path masks the same object with `sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() })` (ISSUE.md, PLAN.md Section 2 rows 1 and 2).

This feature (1) sends the object to the Powertools Logger after the same `sanitize()` call the console path makes, (2) keeps an absent object absent, (3) corrects the documentation that says `sanitize()` is not applied on the Powertools path, and (4) adds a note to the Powertools integration page saying that the package does not start the integration on its own in v1.3.15 through v1.4.2.

The change ships in v1.4.2, which is unreleased, as a PATCH (Decision D6). Decisions are recorded in [PLAN.md](PLAN.md). References such as (D3), (row 4) or (step 2) point there. Step numbers are the items of PLAN.md Section 6. All decisions are locked.

Not in scope (PLAN.md Sections 4.1, 7 and 9):

- Starting the Powertools integration automatically, the missing `tools.PowertoolsInit` export, a caller for `LoggerBridge.addContext()`, and the rest of the rewrite of `powertools-integration.md`. These are issue [#278](https://github.com/63Klabs/cache-data/issues/278) (D7).
- Upstream response headers that `ApiRequest` adds to X-Ray metadata. This is issue [#279](https://github.com/63Klabs/cache-data/issues/279) (D10).
- The message string passed to `DebugAndLog`, which stays unsanitized on both paths (D5).
- How the Powertools Logger, Tracer and Metrics are constructed or configured, and what those services capture on their own (D4).
- `Error` objects passed as the object argument, which `sanitize()` turns into `{}` on both paths (PLAN.md Section 7).
- The stale "Called from tools/index.js" JSDoc of `initPowertools()`, which belongs with #278.
- A runtime check on a deployed function with the Powertools Lambda Layer (D11).
- Infrastructure, IAM, KMS and template changes (PLAN.md Section 4.3).

## Glossary

- **DebugAndLog**: the `DebugAndLog` class in `src/lib/tools/DebugAndLog.class.js`.
- **Sanitize**: the `sanitize()` function in `src/lib/tools/utils.js`, exported as `tools.sanitize`.
- **LoggerBridge**: the internal `LoggerBridge` class in `src/lib/utils/LoggerBridge.js`.
- **Bridge**: the `LoggerBridge` instance that `getLoggerBridge()` in `src/lib/tools/PowertoolsInit.js` returns.
- **Bridge path**: the branch of `writeLog()` taken when the Bridge exists and its `isActive` is `true`.
- **Console path**: the branch of `writeLog()` that writes through `baseLog()` to `console`.
- **Level filter**: the `switch` on the upper-cased tag in the Bridge path that sets `shouldLog` from the current log level. ERROR, LOG and unknown tags always pass.
- **Object argument**: the `obj` parameter of `writeLog()`, and the `obj` parameter that `error()`, `warn()`, `info()`, `msg()`, `diag()`, `debug()` and `log()` pass on to it.
- **Mode call**: `sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() })`, the call the Console path makes today.
- **Sanitized details**: the value the Bridge path passes to `LoggerBridge.log()` as its third argument.
- **Full mode** and **Tail mode**: as defined in the glossary of `../1-4-2-sanitize-masks-only-part-of-a-secret-value/requirements.md`. Full mode replaces a matched value with `**********` (or `9999999999` for a number). Tail mode keeps the last few characters.
- **Implementation**, **Tests**, **Documentation**, **Changelog Entry** and **Final Task**: the code, the new test files named in Requirement 5, the docs and JSDoc changes, the `CHANGELOG.md` entry and the last task of `tasks.md` that this feature produces.

## Requirements

### Requirement 1: Sanitize the Object argument on the Bridge path (D1, D2, step 1, rows 1 and 2)

**User Story:** As an operator of a Lambda function that starts the Powertools integration, I want objects logged through `DebugAndLog` to be masked before they reach CloudWatch, so that a secret in a logged object is not written in full.

#### Acceptance Criteria

1. WHEN the Bridge path is taken, the Level filter passes, and the Object argument is neither `null` nor `undefined`, THE DebugAndLog SHALL pass the result of the Mode call to `LoggerBridge.log()` as the third argument, in place of the Object argument.
2. WHILE `DebugAndLog.isProduction()` returns `true`, which includes `CACHE_DATA_ENV=PROD`, no environment set, and an unrecognized environment value, THE DebugAndLog SHALL produce Sanitized details in Full mode.
3. WHILE the environment is `DEV` or `TEST`, THE DebugAndLog SHALL produce Sanitized details in Tail mode.
4. WHEN the same Object argument is logged at the same level in the same environment, THE Sanitized details SHALL deep-equal the value the Console path passes to `util.inspect()`.
5. WHEN the Object argument is neither `null` nor `undefined`, THE DebugAndLog SHALL NOT pass the Object argument's own reference to `LoggerBridge.log()`.
6. WHEN the Level filter does not pass, THE DebugAndLog SHALL call neither Sanitize nor `LoggerBridge.log()`, and SHALL return `true` as it does today.
7. THE DebugAndLog SHALL call Sanitize on the Bridge path only after the Level filter has passed, so that a suppressed call costs no Sanitize call.
8. THE DebugAndLog SHALL leave the caller's Object argument unmodified.
9. THE Implementation SHALL mark the new Sanitize call with a `// >!` comment, as the Console path does at its Sanitize call.

### Requirement 2: Absent and non-object values (D3, row 8)

**User Story:** As a developer, I want the Bridge path to treat each kind of Object argument the way the Console path does, so that log output does not depend on which path is active.

#### Acceptance Criteria

1. WHEN the Bridge path is taken and the Object argument is `null` or `undefined`, THE DebugAndLog SHALL pass that value to `LoggerBridge.log()` unchanged, so that the log line has no `details` property.
2. WHEN the Object argument is a string that is not JSON, THE Sanitized details SHALL be `{ value: <string> }`, as Sanitize returns it.
3. WHEN the Object argument is a string that holds JSON, THE Sanitized details SHALL be the parsed and masked value that Sanitize returns.
   3.1. SEC-REQ-2.3-EC-502-1-3 [SECURITY: safe-deserialization] THE Implementation SHALL NOT parse a string Object argument on the Bridge path by any means other than the Sanitize call.
4. WHEN the Object argument is a number, a boolean, an array or an `Error`, THE Sanitized details SHALL be the value Sanitize returns for it.

### Requirement 3: Fail closed (PLAN.md Section 4.1)

**User Story:** As a security reviewer, I want a failure to sanitize to drop the object, so that an error never sends the unmasked object to the Powertools Logger.

#### Acceptance Criteria

1. IF Sanitize cannot stringify or sanitize the Object argument, such as a circular object, THEN THE DebugAndLog SHALL pass Sanitize's fallback value `{ message: "Error sanitizing object" }` as the Sanitized details, and SHALL NOT pass the Object argument.
2. IF the Object argument exceeds Sanitize's maximum input length, THEN THE DebugAndLog SHALL pass Sanitize's fallback value `{ message: "Input exceeds maximum allowed length" }` as the Sanitized details, and SHALL NOT pass the Object argument.
3. THE Implementation SHALL NOT add a code path on which the Object argument reaches `LoggerBridge.log()` without passing through Sanitize, other than the `null` and `undefined` values of Requirement 2, criterion 1.
   3.1. SEC-REQ-3.3-SEM-532-1 [SECURITY: sensitive-data-logging] THE Implementation SHALL NOT pass the Object argument, or any value derived from it other than the Sanitized details, to the Powertools Logger through the message argument, persistent or appended keys, or any other Powertools Logger method.
   3.2. SEC-REQ-3.3-SEM-532-2 [SECURITY: fail-closed] IF the Sanitize call on the Bridge path throws, THEN THE DebugAndLog SHALL pass `{ message: "Error sanitizing object" }` to `LoggerBridge.log()` as the Sanitized details.
   3.3. SEC-REQ-3.3-SEM-209-1 [SECURITY: error-message-exposure] IF the Sanitize call on the Bridge path throws, THEN THE DebugAndLog SHALL NOT log, return or pass on the thrown error or its message, because the message can quote the Object argument.
4. THE Implementation SHALL keep the production log-level cap that DebugAndLog applies before the Bridge path, so that Powertools settings such as `POWERTOOLS_LOG_LEVEL` cannot surface DIAG or DEBUG calls that the cap filters out.

### Requirement 4: Unchanged surface and behavior (D4, D5, D6, PLAN.md Section 4.2 "Backward compatibility", AGENTS.md 2.1)

**User Story:** As a maintainer of an application that uses the package, I want only the masked `details` values to change, so that upgrading to 1.4.2 does not break anything else.

#### Acceptance Criteria

1. THE Implementation SHALL NOT change the signature, default parameters or return value of `writeLog()`, `error()`, `warn()`, `info()`, `msg()`, `diag()`, `debug()` or `log()`.
2. THE Implementation SHALL NOT add, remove or rename an export of `src/index.js`, `src/lib/tools/index.js`, `src/lib/tools/PowertoolsInit.js` or `src/lib/utils/LoggerBridge.js`.
3. THE Implementation SHALL NOT change the code of `LoggerBridge`, `PowertoolsInit`, `TracingProvider` or `MetricsHelper`, or how the Powertools Logger, Tracer and Metrics are constructed. Only the JSDoc of `LoggerBridge.log()` changes (Requirement 6).
4. THE Implementation SHALL NOT call `initPowertools()` from package code.
5. THE Implementation SHALL NOT sanitize the message string on either path.
6. THE Implementation SHALL NOT change the Console path, the Level filter, or the level that `LoggerBridge.mapLevel()` returns for a tag.
7. THE Implementation SHALL NOT change `types/`.
8. WHEN the existing tests in `test/powertools/` and `test/logging/` run, they SHALL pass without changes.

### Requirement 5: Tests (step 2, PLAN.md Section 4.2 "Tests to add", AGENTS.md 2.3, `test-execution-monitoring.md`)

**User Story:** As a maintainer, I want tests that drive `DebugAndLog` through an active Bridge, so that a regression on the Bridge path fails the suite.

#### Acceptance Criteria

1. THE Tests SHALL include a unit test file `test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs` and a property test file `test/powertools/property/debugandlog-bridge-sanitize-property-tests.jest.mjs`.
2. THE Tests SHALL activate the Bridge with `TestHarness.getInternals().resetForTesting()` followed by `initPowertools()`, using the real `@aws-lambda-powertools/logger` package from devDependencies, and SHALL observe the Powertools Logger call through a Jest spy.
3. THE unit tests SHALL assert, for an object with a secret under a masked label, that `details` holds the Full mask under `PROD`, under no environment set and under an unrecognized environment value, and holds a Tail mask under `DEV` and `TEST`.
   3.1. SEC-REQ-5.3-SEM-532-1 [SECURITY: sensitive-data-logging] WHILE the environment is `PROD`, unset or unrecognized, THE Tests SHALL assert that the fictitious secret value appears nowhere in the serialized arguments of any Powertools Logger call.
4. THE unit tests SHALL assert that `details` deep-equals the Mode call result for the same object (Requirement 1, criterion 4) and is not the Object argument's own reference (Requirement 1, criterion 5).
5. THE unit tests SHALL assert that `null` and `undefined` produce a Powertools Logger call with no `details` property.
6. THE unit tests SHALL assert that a non-JSON string produces `{ value: <string> }`, and that a JSON string with a labelled value produces a masked object.
7. THE unit tests SHALL assert that a circular object produces `{ message: "Error sanitizing object" }` (Requirement 3, criterion 1).
8. THE unit tests SHALL assert that a call whose level the Level filter suppresses makes no Powertools Logger call, and that `writeLog()` returns `true` for it.
9. THE unit tests SHALL assert that the Object argument is unchanged after the call.
10. THE property test SHALL assert, for generated objects that carry values under masked labels and for each environment in `DEV`, `TEST`, `PROD`, unset and an unrecognized value, that `details` deep-equals `sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() })`.
11. THE property test generators SHALL NOT be filtered by the predicate the property asserts, and SHALL produce values that Sanitize accepts by construction.
12. THE property test SHALL NOT pass a `seed` option to `fc.assert`, so that the global `FC_SEED` hook applies.
13. THE Tests SHALL restore `process.env`, the Powertools state and all Jest spies in `afterEach`, using `test/powertools/helpers/env-helper.mjs` where it applies.
14. THE Tests SHALL NOT spawn child processes and SHALL NOT make network calls.
15. THE Tests SHALL use only fictitious secret values, such as `EXAMPLE-not-a-real-token-0123456789`.

### Requirement 6: JSDoc and documentation (steps 3 and 4, D8, rows 5 and 6)

**User Story:** As a developer reading the documentation, I want it to say what the package does on the Powertools path in this version, so that I neither rely on masking that is missing nor expect an integration that does not start.

#### Acceptance Criteria

1. THE Documentation SHALL add to the JSDoc of `LoggerBridge.log()` that the caller passes data that is already sanitized and that `LoggerBridge.log()` does not sanitize it.
2. THE Documentation SHALL leave the JSDoc of `writeLog()` unchanged, because it already says objects are passed through Sanitize.
3. THE Documentation SHALL replace, in the "DebugAndLog Class" section of `docs/features/tools/README.md`, the sentence saying `sanitize()` is not applied when the Powertools Logger integration is active, with a sentence saying the object is sanitized the same way and passed to the Powertools Logger as `details`.
4. THE Documentation SHALL state, in the "Structured logging" section of `docs/features/tools/powertools-integration.md`, that `details` is sanitized as console output is, in the same mode, and that a string becomes `{ value: ... }`.
5. THE Documentation SHALL add a note near the top of `docs/features/tools/powertools-integration.md` saying that in v1.3.15 through v1.4.2 the package does not start the integration on its own, so the automatic behavior and the `tools.PowertoolsInit` examples on the page do not apply in these versions. The note SHALL link [#278](https://github.com/63Klabs/cache-data/issues/278).
6. THE Documentation SHALL use the admonition format of `documentation-standards-markdown.md` for the note.
7. THE Documentation SHALL leave the rest of `powertools-integration.md` unchanged (D8).
8. THE Documentation SHALL keep the README statement that the message string is not sanitized.

### Requirement 7: CHANGELOG (D9, step 5, `changelog-convention-package.md`)

**User Story:** As a user of the package, I want one changelog entry that says what changed, who is affected and what to check, so that I can judge the upgrade.

#### Acceptance Criteria

1. WHEN the Final Task runs, THE Final Task SHALL repeat the version lookup of `changelog-convention-package.md` and SHALL stop and ask the user if the `v1.4.2` heading is dated, missing, or does not match `package.json`.
2. THE Changelog Entry SHALL be one new entry under `## v1.4.2 (unreleased)`, `### Security`, placed after the existing `sanitize()` entries, titled along the lines of "`DebugAndLog` sanitizes objects sent to the Powertools Logger".
3. THE Changelog Entry SHALL state that affected applications are those that start the Powertools integration themselves, and that v1.3.15 through v1.4.1 are affected.
4. THE Changelog Entry SHALL state that `details` values are now masked in the same mode as console output, that a string `details` becomes `{ value: ... }`, and that log queries or metric filters matching raw `details.*` values may stop matching.
5. THE Changelog Entry SHALL mention the new note on `docs/features/tools/powertools-integration.md` in the same entry, with no separate Fixed entry (D9).
6. THE Changelog Entry SHALL contain no exploit steps, payloads or reproduction code.
7. THE Changelog Entry SHALL end with `[Spec: 1-4-2-debugandlog-objects-bypass-sanitize-on-the](.kiro/specs/1-4-2-debugandlog-objects-bypass-sanitize-on-the/) addresses [#275](https://github.com/63klabs/cache-data/issues/275)`.
8. THE Changelog Entry SHALL carry the sub-bullet "This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do."
9. THE Implementation SHALL leave every other heading, dated section, intro text and existing entry of `CHANGELOG.md` unchanged.

### Requirement 8: Validation

**User Story:** As a maintainer, I want the full suite to pass before this change is committed, so that the npm publish pipeline is not blocked.

#### Acceptance Criteria

1. WHEN the change is complete, THE Implementation SHALL pass `npm test` with exit code 0.
2. WHEN the change is complete, THE Implementation SHALL pass `npm run test:types`.
3. WHEN a new test file is run alone with `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`, THE test file SHALL pass.
4. WHEN the property test of Requirement 5 runs under three different `FC_SEED` values, it SHALL pass each time.
5. WHEN the documentation tests run with `npm test -- test/documentation/`, they SHALL pass.
6. WHEN a test run ends, THE Implementation SHALL leave no Jest process running (`ps aux | grep -E "jest" | grep -v grep`).
7. WHEN the change is complete, THE Implementation SHALL show changes in `git status` only in `src/lib/tools/DebugAndLog.class.js`, `src/lib/utils/LoggerBridge.js`, `docs/features/tools/README.md`, `docs/features/tools/powertools-integration.md`, `CHANGELOG.md`, the new files named in Requirement 5 and this spec directory.

## Traceability

| Requirement | Plan decisions and findings |
|-------------|-----------------------------|
| 1 Sanitize on the Bridge path | D1, D2, step 1, rows 1 and 2, Section 4.2 "Where to sanitize" |
| 2 Absent and non-object values | D3, row 8, Section 4.2 "`null` and `undefined`" and "Non-object values" |
| 3 Fail closed | Section 4.1 "Fail-safe mode" and "Production log-level cap holds" |
| 4 Unchanged surface and behavior | D4, D5, D6, D7, Section 4.2 "Backward compatibility", "Tests that change" |
| 5 Tests | Step 2, Section 4.2 "Tests to add", Section 8 |
| 6 JSDoc and documentation | D8, steps 3 and 4, rows 5 and 6, Section 4.2 "Docs to update" |
| 7 CHANGELOG | D6, D9, step 5, Section 4.3, Section 5 "Affected versions" |
| 8 Validation | Section 8 |
| Not in scope | D4, D5, D7, D10, D11, Section 7 |

<!-- spec-it-safe:reviewed v1
Requirements already hardened by Specification Hardening Engine, as hashes of their text.
A re-run hardens only requirements whose hash is missing here.
a48070e8ff72 08be908e232b 0e2869d9187c 339d99908a9b fa3e0d906d74 fe0e35112450 c30038ee5393 0284904d245a
bc21c27f4d83 0288a2bd62d3 c940014e0479 c7b20955f579 38d770d0dccf 6c0d9e387cfd 9c2d8f5fc300 d66eac478c97
281d297bb27b aaf996019393 c0f5f8eb41f7 4b8474d39e27 baff7f167bbd e498b3e57980 c04033850304 13dd38304ce9
81c219178d7c 91696168ef93 2aabc1e89e7b 4ee38750a8a1 d1d6da3f415c d9ed50d465d0 1bf3970f910c 93ef8e6e3ac6
467a8c208fbb 65621520abb7 d49eb9fbff35 d409c4a8876c 0c10cea257d7 a6a9ea876d39 fe3c611fbc78 cbd2e5c688a3
5543045234d3 9f8c3bd36048 e4bff422d0ef d105be854a96 2dc2f7ca6c74 7c06bf8ba0ae cde535b3c0f5
-->
