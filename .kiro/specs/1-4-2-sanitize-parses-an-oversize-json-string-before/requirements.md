# Requirements Document

## Introduction

`sanitize()` in `src/lib/tools/utils.js` takes a string argument, calls `JSON.parse()` on it, calls `JSON.stringify()` on the result, and only then compares the length with `SANITIZE_MAX_INPUT_LENGTH` (200,000 characters). A top-level JSON string of several megabytes is built into a full object graph and written out again before it is dropped. A 4.2 MB JSON string takes about 25 ms, against about 6 ms for a non-JSON string of the same length (ISSUE.md, PLAN.md Section 2, claims 1 to 5). Only a top-level string argument pays this cost. A JSON string nested inside an object is already rejected before any parse (claim 7).

This feature (1) returns the length message for a string argument longer than 200,000 characters before `JSON.parse()` and `JSON.stringify()`; (2) keeps the existing check on the JSON text, because a JSON string can grow when it is parsed and written back; (3) keeps one shared constant for the length message; (4) corrects the documented return value of `sanitize()`, which can be a string, number, boolean or `null`, while the declared TypeScript type stays `object`; (5) adds unit and property tests and a Frozen oracle of the Current implementation; (6) updates the JSDoc, type declaration comment and documentation; and (7) records both changes in `CHANGELOG.md`.

One class of input changes result: a string longer than 200,000 characters whose compact JSON text fits the limit, such as pretty-printed JSON, JSON padded with whitespace, or JSON with `\uXXXX` escapes, is masked and returned today and returns the length message after this change (Decision 1, claim 10, Section 5 gap 1). The change fails closed, because the length message holds no part of the input.

The change ships in v1.4.2, which is unreleased, as a PATCH, a documented exception to AGENTS.md section 2.2 (Decision 3). Decisions are recorded in [PLAN.md](PLAN.md). References such as (Decision 1), (claim 11), (gap 6) or (step 3) point there. Step numbers are the items of PLAN.md Section 6. All decisions are locked.

Not in scope (PLAN.md Sections 5 and 7):

- Bounding the `JSON.stringify()` of an object argument (Decision 2, Section 7 item 3).
- The remaining linear cost of an oversize JSON string nested inside an object (Section 7 item 4).
- A `String` object (`new String("...")`). Its `typeof` is `"object"`, so it keeps the object path (gap 6).
- Widening the declared TypeScript return type of `sanitize()`. That is a breaking change, left for the next major version (Decision 5, Section 7 item 6).
- `DebugAndLog`, the Powertools Logger path, and infrastructure, IAM, KMS and template changes (Section 4.3).

## Glossary

- **Sanitize**: the `sanitize()` function in `src/lib/tools/utils.js`, exported as `tools.sanitize`. Requirements name it as the actor for every behavior of that function.
- **Implementation**, **Documentation**, **Type Declarations**, **Changelog Entries** and **Final Task**: the code, docs, `types/lib/tools/index.d.ts` changes, `CHANGELOG.md` entries and last task of `tasks.md` that this feature produces. **Tests** are the new tests named in Requirement 7.
- **Limit**: `SANITIZE_MAX_INPUT_LENGTH`, 200,000, the existing constant at `src/lib/tools/utils.js:72`.
- **String argument**: an `obj` argument for which `typeof obj === "string"`.
- **Oversize string**: a String argument whose `length` is greater than the Limit.
- **JSON text**: the string that `JSON.stringify()` returns for the value Sanitize sanitizes, after a String argument is parsed or wrapped as `{ value: obj }`, as today.
- **Raw-length check**: the new comparison of a String argument's `length` with the Limit, made before any other work.
- **Post-stringify check**: the existing comparison of the JSON text's length with the Limit (`utils.js:661`).
- **Length message**: the object `{ message: "Input exceeds maximum allowed length" }`.
- **Error message**: the object `{ message: "Error sanitizing object" }`.
- **Tail mode** and **Full mode**: masking with `options.shouldMaskAll` falsy and truthy, as defined in `../1-4-2-sanitize-masks-only-part-of-a-secret-value/requirements.md`.
- **Compact form**: `JSON.stringify(JSON.parse(s))` for a string `s` that holds JSON.
- **Primitive result**: a return value of Sanitize that is a string, number, boolean or `null`.
- **Current implementation**: `sanitize()` as of `dev` at `0e61ccd`, the commit PLAN.md was reviewed against.
- **Frozen oracle**: a copy of the Current implementation in the new file `test/helpers/sanitize-0e61ccd.mjs`, used only by tests.

## Requirements

### Requirement 1: Reject an oversize string before parsing it (Decision 1, claims 1 to 3, step 1)

**User Story:** As an operator whose function logs request bodies, I want a string that cannot pass the length limit rejected without being parsed, so that a large body does not cost tens of milliseconds and twice its size in memory on every log call.

#### Acceptance Criteria

1. WHEN Sanitize is called with an Oversize string, THE Sanitize SHALL return the Length message.
2. WHEN Sanitize is called with an Oversize string, THE Sanitize SHALL NOT call `JSON.parse()` with that string, and SHALL NOT call `JSON.stringify()` with that string or with an object whose `value` member is that string.
3. THE Sanitize SHALL make the Raw-length check before it reads `options` and before any other work on `obj`.
4. THE Sanitize SHALL return the same Length message for an Oversize string in Tail mode, in Full mode and with no `options`.
5. THE Raw-length check SHALL compare `obj.length` with the Limit using the existing constant `SANITIZE_MAX_INPUT_LENGTH`, with no second constant and no multiple of the Limit (Decision 1).
6. WHEN Sanitize is called with a String argument whose `length` equals the Limit, THE Sanitize SHALL handle it as the Current implementation does.
7. THE Sanitize SHALL return the Length message for each of these Oversize strings, in both modes, although the Current implementation masks and returns each of them:
   1. A pretty-printed JSON string (`JSON.stringify(value, null, 2)`) longer than the Limit whose Compact form is 200,000 characters or fewer.
   2. `{"a":"b"}` followed by spaces to a total length greater than the Limit.
   3. A JSON string longer than the Limit, written with `\uXXXX` escapes, whose Compact form is 200,000 characters or fewer.

### Requirement 2: Keep every other result (Decision 1, claims 11 and 12, step 2)

**User Story:** As an existing user, I want every input that is not an Oversize string to give the result it gives today, so that upgrading changes nothing else in my logs.

#### Acceptance Criteria

1. WHEN Sanitize is called with a String argument whose `length` is at most the Limit, THE Sanitize SHALL return the same value as the Frozen oracle, in both modes.
2. WHEN Sanitize is called with an argument that is not a String argument, including an object, an array, a `Date`, a `String` object, `undefined` and a value outside the declared parameter type, THE Sanitize SHALL return the same value as the Frozen oracle, in both modes.
3. THE Implementation SHALL keep the Post-stringify check. WHEN a String argument of at most the Limit has a JSON text longer than the Limit, as `"[" + Array(10000).fill("1e20").join(",") + "]"` (50,001 characters, JSON text 220,001 characters) does, THE Sanitize SHALL return the Length message (claim 11).
4. WHEN Sanitize is called with a non-JSON String argument of 199,988 characters, THE Sanitize SHALL return `{ value: obj }` sanitized, and WHEN it is called with one of 199,989 characters, THE Sanitize SHALL return the Length message through the Post-stringify check, as the Current implementation does (Section 3).
5. THE Implementation SHALL keep the parse of a String argument, the `{ value: obj }` wrap for non-JSON, the stringify, the masking and the final parse in their current order after the Raw-length check.
6. THE Implementation SHALL NOT bound or replace the `JSON.stringify()` of an object argument (Decision 2).

### Requirement 3: The `options` edge (step 3, Section 8)

**User Story:** As a maintainer, I want the one result that changes for a hostile `options` object pinned, so that the change is deliberate and tested.

#### Acceptance Criteria

1. WHEN Sanitize is called with an Oversize string and an `options` object whose `shouldMaskAll` getter throws, THE Sanitize SHALL return the Length message. The Current implementation returns the Error message.
2. WHEN Sanitize is called with a String argument of at most the Limit and an `options` object whose `shouldMaskAll` getter throws, THE Sanitize SHALL return the Error message, as the Current implementation does.
3. THE Sanitize SHALL NOT read `options` when it returns the Length message from the Raw-length check.

### Requirement 4: Shared message constant and error handling (Section 4.1, Section 4.2 "Smallest change", Section 7 item 1)

**User Story:** As a maintainer, I want both oversize return sites to use one message, so that they cannot drift apart.

#### Acceptance Criteria

1. THE Implementation SHALL hold the text `Input exceeds maximum allowed length` in one module-private constant in `src/lib/tools/utils.js`, next to `SANITIZE_MAX_INPUT_LENGTH`, and SHALL use it at the Raw-length check and at the Post-stringify check.
2. THE Sanitize SHALL return a new Length message object on each call, so that a caller that changes a returned object does not change a later result.
3. THE Sanitize SHALL NOT throw, for any input.
4. THE Raw-length check SHALL NOT log, return or throw any part of the input.
5. THE Implementation SHALL keep the catch block of Sanitize, which does not log or return the error (`utils.js:669-672`), unchanged.
6. THE Implementation SHALL add a `// >!` comment at the Raw-length check stating that an Oversize string is rejected before it is parsed, so that the cost of a rejected string does not grow with its size, and that the Post-stringify check stays because a JSON string can grow when it is written back.

### Requirement 5: Public surface unchanged (AGENTS.md 2.1, Decision 5)

**User Story:** As an existing user, I want the call, its options and its types to stay as they are, so that upgrading needs no code change.

#### Acceptance Criteria

1. THE Implementation SHALL keep the name, export path, parameters and options of `sanitize()` unchanged, and SHALL add no export, class, option, environment variable, file under `src/` or dependency.
2. THE Type Declarations SHALL keep the signature `sanitize(obj: object | string, options?: { shouldMaskAll?: boolean }): object` unchanged (Decision 5).
3. THE Implementation SHALL leave `SANITIZE_MAX_INPUT_LENGTH`, its value and its current comment unchanged.
4. THE Implementation SHALL leave `src/lib/tools/DebugAndLog.class.js`, `src/lib/dao-cache.js`, `package.json`, `package-lock.json` and `test/types/consumer-tools.ts` unchanged.

### Requirement 6: Documented return value (Decisions 4 and 5, Section 3, gap 7, step 5)

**User Story:** As a developer who calls `sanitize()` directly, I want the documentation to state every kind of value it can return, so that I do not treat a number or `null` as an object.

#### Acceptance Criteria

1. THE JSDoc of `sanitize()` SHALL use the `@returns` type `{Object|Array.<*>|string|number|boolean|null}`, written with `Array.<*>` and not a bare `Array`, as `test/documentation/property/jsdoc-return-type-format-tests.jest.mjs` requires.
2. THE `@returns` text SHALL state that the result is a sanitized copy: an object or array for an object, array or JSON object or array string; and a string, number, boolean or `null` for a String argument that holds a JSON primitive, or for an object that serializes to one, such as a `Date`, a boxed primitive or an object whose `toJSON()` returns a primitive.
3. THE `@returns` text SHALL state that a string Primitive result is still masked, and SHALL name the Length message and the Error message.
4. THE Type Declarations comment for `sanitize()` SHALL carry the text of criteria 2 and 3, and SHALL add one sentence stating that the declared return type is `object` for compatibility and that the result can be one of the Primitive results listed.
5. THE Implementation SHALL NOT change any runtime behavior for this requirement.
6. THE Sanitize SHALL return, as it does today: `123` for `"123"`, `null` for `"null"`, `"token=******1234"` for `'"token=abcdefghijk1234"'` in Tail mode, and `"1970-01-01T00:00:00.000Z"` for `new Date(0)`. Requirement 7, criterion 4 pins these.

### Requirement 7: Tests (Section 4.2 "Tests", Section 6 "Tests", AGENTS.md 2.3, `test-execution-monitoring.md`)

**User Story:** As a maintainer, I want tests that fail on the Current implementation and pin the new behavior, so that a regression in the oversize path is caught without a timing assertion.

#### Acceptance Criteria

1. THE Tests SHALL include a new file `test/utils/sanitize-oversize-string-unit-tests.jest.mjs` with unit tests, in both modes, for:
   1. A compact JSON String argument of 199,999, 200,000 and 200,001 characters, with the sanitized value for the first two and the Length message for the third.
   2. A non-JSON String argument of 199,988 and 199,989 characters (Requirement 2, criterion 4), and of 199,999, 200,000 and 200,001 characters, each giving the Length message.
   3. Each input of Requirement 1, criterion 7.
   4. The growth case of Requirement 2, criterion 3.
   5. Both cases of Requirement 3.
   6. A Length message that the caller changes does not change the next result (Requirement 4, criterion 2).
2. THE Tests SHALL include a spy test that installs `jest.spyOn(JSON, "parse")` and `jest.spyOn(JSON, "stringify")` with their real implementations, calls Sanitize with a JSON Oversize string and with a non-JSON Oversize string, and asserts the conditions of Requirement 1, criterion 2 by filtering the recorded calls by argument (`mock.calls.some(([arg]) => arg === input)`), never by call count.
3. EVERY test file that installs a spy SHALL call `jest.restoreAllMocks()` in `afterEach`.
4. THE Tests SHALL include unit tests that pin the values of Requirement 6, criterion 6, and SHALL pass on the Current implementation and after the change.
5. THE Tests SHALL include a new file `test/utils/property/sanitize-oversize-string-property-tests.jest.mjs` with the properties of criteria 6 to 8.
6. O1 agreement: for a generated String argument of at most the Limit, Sanitize SHALL return the same value as the Frozen oracle, in both modes. The generators SHALL draw a length from a range that includes the Limit and lengths just under it, and SHALL build compact JSON, pretty-printed JSON, whitespace-padded JSON, growth arrays and non-JSON text of that length by construction.
7. O2 rejection: for a generated Oversize string, Sanitize SHALL return the Length message, in both modes. The generators SHALL draw the length from an integer range whose minimum is the Limit plus 1, and SHALL build the shapes of criterion 6, including JSON whose Compact form is at most the Limit.
8. O3 objects: for a generated object, including objects whose JSON text is just under, at and just over the Limit, Sanitize SHALL return the same value as the Frozen oracle, in both modes.
9. THE property tests SHALL use a `numRuns` of at least 100, SHALL NOT pass a `seed` option to `fc.assert`, and SHALL NOT filter a generator on a predicate that the property asserts, such as `length > SANITIZE_MAX_INPUT_LENGTH` in O2.
10. THE Frozen oracle SHALL be a copy of `sanitize()` and its helpers from `src/lib/tools/utils.js` at `0e61ccd`, with a header comment that names the commit and states that it must not change and that `src/` must not import it, in the same way as `test/helpers/sanitize-6adcff3.mjs`.
11. THE existing oracles `test/helpers/sanitize-6adcff3.mjs`, `test/helpers/sanitize-1e531ef.mjs` and `test/helpers/sanitize-v1-4-1.mjs` SHALL stay unchanged.
12. No test SHALL start a child process, call `npm test`, call AWS or assert a timing. `test/utils/sanitize-performance-tests.jest.mjs` SHALL stay unchanged.
13. A new test file SHALL carry a header comment with purpose, setup, teardown and related tests.
14. WHEN the new tests run against the Current implementation, THE Tests SHALL fail for the spy test, at least one case of Requirement 1, criterion 7, the case of Requirement 3, criterion 1, and property O2.
15. WHEN the new tests run after the code change, THE Tests SHALL pass.
16. IF an existing test fails because of this change, THEN THE Implementation SHALL stop and report the failing test to the user, and SHALL NOT edit the test to pass.

### Requirement 8: JSDoc, type declaration comment and documentation (Section 4.2 "Documentation to keep in sync", gap 4, step 5)

**User Story:** As a developer, I want the documentation to say that a long string is rejected before it is parsed, so that I know to pass a parsed object when I need a large pretty-printed body masked.

#### Acceptance Criteria

1. THE JSDoc limit paragraph of `sanitize()` in `src/lib/tools/utils.js` SHALL state that a string longer than 200,000 characters, or input whose JSON text is longer than 200,000 characters, is not sanitized and returns the Length message.
2. THE JSDoc `@param obj` line SHALL state that a string longer than 200,000 characters is not parsed and returns the Length message, and SHALL keep the statements that a JSON string is parsed first and any other string is wrapped as `{ value: obj }`.
3. THE JSDoc SHALL meet Requirement 6, criteria 1 to 3.
4. THE Type Declarations comment for `sanitize()` SHALL carry the text of criteria 1 and 2 and Requirement 6, criterion 4.
5. THE Documentation paragraph under "Large and unserializable input" in `docs/features/tools/README.md` SHALL state the rule of criterion 1, SHALL state that a pretty-printed or padded JSON string over the Limit returns the Length message even when its compact form fits, and that passing the parsed object avoids this, and SHALL add one sentence stating that `sanitize()` can return a string, number, boolean or `null` for the inputs of Requirement 6, criterion 2.
6. THE JSDoc examples of `sanitize()` SHALL stay correct; an example added by this feature SHALL give the output the code produces.
7. THE documentation tests under `test/documentation/` and `node scripts/audit-documentation.mjs` SHALL pass.

### Requirement 9: CHANGELOG (Decisions 3 and 4, Section 6 "CHANGELOG", gap 8)

**User Story:** As a developer who upgrades, I want to know that a long JSON string is now rejected before parsing and that the return value is documented correctly, so that I can pass a parsed object where I need the body logged.

#### Acceptance Criteria

1. THE Final Task SHALL repeat the version lookup in `.kiro/steering/changelog-convention-package.md`.
2. IF the `## v1.4.2` heading of `CHANGELOG.md` carries a date, or `package.json` is no longer 1.4.2, THEN THE Final Task SHALL stop and ask the user.
3. THE Changelog Entries SHALL be two new entries in `## v1.4.2 (unreleased)`, each in the format `- **Title** - Description. [Spec: ...](...)`, one appended to the existing `### Changed` category and one appended to the existing `### Fixed` category.
4. THE `### Changed` entry SHALL state that a string argument longer than 200,000 characters returns `{ message: "Input exceeds maximum allowed length" }` without being parsed; that a JSON string longer than that whose compact form fits, such as pretty-printed JSON, used to be masked and now returns the message; "Affects v1.1.5 through v1.4.1"; and that callers should pass the parsed object instead.
5. THE `### Changed` entry SHALL end with `[Spec: 1-4-2-sanitize-parses-an-oversize-json-string-before](.kiro/specs/1-4-2-sanitize-parses-an-oversize-json-string-before/) addresses [#280](https://github.com/63klabs/cache-data/issues/280)`, with the issues URL taken from `bugs.url` in `package.json`.
6. THE `### Changed` entry SHALL carry the sub-bullet "This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do."
7. THE `### Fixed` entry SHALL state that the documentation of `sanitize()` said it returns an object, that it can return a string, number, boolean or `null` for a string that holds a JSON primitive and for an object that serializes to one, such as a `Date`, that the declared TypeScript type stays `object`, and that no output changed. It SHALL state "Affects the documentation of v1.1.0 through v1.4.1".
8. THE `### Fixed` entry SHALL end with the spec link of criterion 5 and no issue link, because #280 does not report it.
9. THE Changelog Entries SHALL contain no exploit steps, payloads or code that reproduces the cost.
10. THE Implementation SHALL leave every other heading, dated section, intro text and existing entry of `CHANGELOG.md` unchanged.

### Requirement 10: Validation (Section 8)

**User Story:** As a maintainer, I want the full suite to pass before this change is committed, so that the npm publish pipeline is not blocked.

#### Acceptance Criteria

1. WHEN the change is complete, THE Implementation SHALL pass `npm test` with exit code 0.
2. WHEN the change is complete, THE Implementation SHALL pass `npm test -- test/documentation/` and `npm run test:types`.
3. WHEN a new test file is run alone with `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`, THE test file SHALL pass.
4. WHEN the property tests of Requirement 7 and the existing file `test/utils/property/sanitize-property-tests.jest.mjs` run under three different `FC_SEED` values, they SHALL pass each time.
5. WHEN a test run ends, THE Implementation SHALL leave no Jest process running (`ps aux | grep -E "jest" | grep -v grep`).
6. WHEN the change is complete, THE Implementation SHALL show changes in `git status` only in `src/lib/tools/utils.js`, `types/lib/tools/index.d.ts`, `docs/features/tools/README.md`, `CHANGELOG.md`, the new files named in Requirement 7 and this spec directory.

## Traceability

| Requirement | Plan decisions and findings |
|-------------|-----------------------------|
| 1 Reject an oversize string before parsing | Decision 1, claims 1 to 3 and 10, gaps 1 and 2, step 1 |
| 2 Keep every other result | Decisions 1 and 2, claims 11 and 12, gap 3, Section 3, step 2 |
| 3 The `options` edge | Step 3, Section 8 |
| 4 Shared message constant and error handling | Section 4.1, Section 4.2 "Smallest change", Section 7 item 1 |
| 5 Public surface unchanged | AGENTS.md 2.1, Decision 5, Section 4.2 "Return-type correction" |
| 6 Documented return value | Decisions 4 and 5, Section 3, gap 7, step 5, Section 7 item 2 |
| 7 Tests | Section 4.2 "Tests that exist", "The spy test", "Property tests", Section 6 "Tests", claim 13 |
| 8 JSDoc, types and docs | Section 4.2 "Documentation to keep in sync", gap 4, step 5 |
| 9 CHANGELOG | Decisions 3 and 4, Section 6 "CHANGELOG", gap 8 |
| 10 Validation | Section 8, claim 13 |
| Not in scope | Decisions 2 and 5, gap 6, Section 7 items 3, 4 and 6, Section 4.3 |
