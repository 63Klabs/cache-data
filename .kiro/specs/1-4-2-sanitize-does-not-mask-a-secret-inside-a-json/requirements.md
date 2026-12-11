# Requirements Document

## Introduction

`sanitize()` in `src/lib/tools/utils.js` scans the text of `JSON.stringify(obj)` with one regular expression. A string value that holds JSON, such as the `body` of an API Gateway proxy event, appears in that text with every `"` escaped as `\"`. No label rule accepts `\"` after a label. So a `token`, `password`, `Authorization` or any other labelled member inside the string is printed in full, in both Tail mode and Full mode (ISSUE.md, PLAN.md Section 2, rows 1 to 7). The same gap applies to an SQS record `body` that holds an SNS envelope (row 14) and to the package's own debug log of an S3 cache item (row 15). Inside such a string, a Bare pair runs past the end of its own string value, hides the members that follow it and leaves the body unparseable (row 13).

This feature (1) parses a string value that holds a JSON object or array, masks it with the same rules and the same mode as a top-level object, and puts the result back; (2) follows up to 3 Levels of such strings; (3) keeps a string with nothing masked byte for byte, and writes a string that had something masked as compact canonical JSON; (4) ends a Bare pair inside such a string at the end of its own string; (5) bounds the cost with an exact Skip test and one Candidate budget of 1,000 per call; (6) falls back to today's handling for one string on any error; (7) adds unit, property and timing tests, a Frozen oracle of the Current implementation and a premise test; (8) updates the JSDoc, type declaration and documentation; and (9) records the change in `CHANGELOG.md`. The label rules, value rules, URL user-info rule, Tail and Full modes, `obfuscate()`, the 200,000-character limit and the two message objects are reused unchanged.

The change ships in v1.4.2, which is unreleased, as a PATCH, a documented exception to AGENTS.md section 2.2 (Decision 6). Decisions are recorded in [PLAN.md](PLAN.md). References such as (Decision 3), (row 13) or (step 5) point there. Step numbers are the items of PLAN.md Section 6. All decisions are locked, including Decisions 8 to 10, added after the first review of this document, and Decisions 11 and 12, added after its security hardening review. Four open issues found while writing design.md were resolved on 2026-12-11 with the recommended option of each (design.md "Open issues for the user"). The glossary entries "Skip test" and "Parsed Candidate" and Requirements 3.2, 4.3, 5.2, 5.3, 5.6, 9.2, 11.1, 12.2 and 13.1 reflect them.

Not in scope (PLAN.md Section 7 and Section 4.3):

- JSON inside free text, such as an error message that quotes a response: `"failed: {\"token\":...}"` (I4, row 18).
- Base64 bodies, where the event has `isBase64Encoded: true` (I5, row 18).
- Multipart form bodies, where `name="password"` is followed by the value (I6, row 18).
- The Bare-pair over-reach inside an escaped string that does not parse as JSON, such as a truncated body. It stays as today (I7).
- JSON string values deeper than Level 3 (Decision 2).
- The Powertools Logger integration, which does not apply `sanitize()` (Section 4.3), and the message string passed to `DebugAndLog`, which is not sanitized.
- Infrastructure, IAM, KMS and template changes (Section 4.3).
- An earlier member of a duplicated member name inside a JSON string value, when the last member with that name has nothing to mask. `JSON.parse()` keeps only the last one, so nothing is masked, the original text is kept (Requirement 3, criterion 1) and the earlier value is printed as today (Decision 12, row 23).

## Glossary

- **Sanitize**: the `sanitize()` function in `src/lib/tools/utils.js`, exported as `tools.sanitize`. Requirements name it as the actor for every behavior of that function.
- **DebugAndLog**: the `DebugAndLog` class in `src/lib/tools/DebugAndLog.class.js`.
- **Implementation**, **Documentation**, **Type Declarations**, **Changelog Entry** and **Final Task**: the code, docs, `types/lib/tools/index.d.ts` changes, `CHANGELOG.md` entry and last task of `tasks.md` that this feature produces. **Tests** are the new and changed tests named in Requirement 12.
- **JSON text**: the string `JSON.stringify(obj)` that Sanitize scans, as today.
- **Label**, **Substring word**, **Exact word**, **Authorization-family name**, **Member value**, **Bare pair**, **Secret array**, **Literal**, **Tail mode**, **Full mode**, **Full mask**, **Member string rule** and **Credentialed URL**: as defined in the glossaries of `../1-4-2-sanitize-masks-only-part-of-a-secret-value/requirements.md`, `../1-4-2-sanitize-does-not-mask-common-credential-labels/requirements.md` and `../1-4-2-sanitize-does-not-mask-the-password-in-a-url-s/requirements.md`.
- **JSON whitespace**: the characters space, tab, line feed and carriage return, which `JSON.parse()` accepts around a value.
- **JSON string value**: a string in the JSON text that is not a member name (an object member value or an array element) and whose content, after any leading JSON whitespace, starts with `{` or `[`. Member names are never JSON string values (step 1).
- **Level**: the object passed to Sanitize, after a top-level JSON string argument is parsed as today, is at Level 0. A JSON string value anywhere inside it, at any depth of object and array nesting, is a **Level 1** string. A JSON string value inside the parsed value of a Level n string is a **Level n+1** string. For example, `event.body` is Level 1, and the SNS `Message` inside an SQS record `body` is Level 2 (Section 4.2 "Levels").
- **Depth limit**: 3, the deepest Level whose strings are Candidates (Decision 2).
- **Candidate**: a JSON string value at Level 1 to 3.
- **Decoded text**: the content of a string value after its JSON escapes are decoded, that is, the JavaScript string that `JSON.parse()` returns for it.
- **Skip test**: a Candidate passes the Skip test when its Decoded text holds no backslash and no unpaired surrogate (a UTF-16 high surrogate not followed by a low surrogate, or a low surrogate not preceded by a high surrogate), and contains none of the Substring words, none of the Exact words, not `authorization` and not `://`, compared case-insensitively (Decision 7, row 20, design.md Open issue 4).
- **Candidate budget**: 1,000 units per call of Sanitize, shared across all Levels. A Candidate that does not pass the Skip test uses one unit, whether its parse succeeds or fails (Decision 7).
- **Canonical text**: `JSON.stringify()` of the value that `JSON.parse()` returns for a Candidate's Decoded text. It is compact.
- **Inner pass**: the masking of a Candidate's Canonical text with the same rules and mode as Level 0, one Level deeper.
- **Masked canonical text**: the output of the Inner pass.
- **Handled string**: a Candidate whose Inner pass ran without error and whose Masked canonical text differs from its Canonical text.
- **Parsed Candidate**: a Candidate whose Decoded text parsed as an object or array and whose Inner pass ran without error, whether or not anything in it was masked. Every Handled string is a Parsed Candidate. A Parsed Candidate that is not a Handled string keeps its original text (Requirement 3, criterion 1) (design.md Open issue 1).
- **Outer pass**: the scan of the JSON text of one Level by the existing rules, as the Current implementation scans it.
- **Today's handling**: for one string value, the output that the Current implementation gives for it, which is the Outer pass of the Level that holds it.
- **Current implementation**: `sanitize()` as of `dev` at `6adcff3`, the commit PLAN.md was reviewed against.
- **Frozen oracle**: a copy of the Current implementation in the new file `test/helpers/sanitize-6adcff3.mjs`, used only by tests (I2).

## Requirements

### Requirement 1: Mask labelled values inside a JSON string value (Decisions 1 and 9, rows 2 to 5 and 9, steps 1, 3 and 6)

**User Story:** As a developer who logs an API Gateway event, I want a token or password inside `event.body` masked like the same member at the top level, so that a client's credentials do not reach CloudWatch Logs in full.

#### Acceptance Criteria

1. WHEN a Candidate does not pass the Skip test and the Candidate budget has a unit left, THE Sanitize SHALL parse its Decoded text with `JSON.parse()` and, when the result is an object or an array, run the Inner pass on its Canonical text.
2. THE Inner pass SHALL apply every existing rule: Substring labels, Exact labels, Authorization-family names, Member values, Number members, Secret arrays, Bare pairs and the URL user-info rule.
3. THE Inner pass SHALL use the mode of the call, Tail mode or Full mode, at every Level (step 6).
4. THE Sanitize SHALL give the body `{"token":"******6789"}` in Tail mode and `{"token":"**********"}` in Full mode for `{ body: JSON.stringify({ token: "EXAMPLE-value-0123456789" }) }`.
5. THE Sanitize SHALL mask, inside a Level 1 string, an `Authorization` member, a `tokens` array, a `pin` number, `password` and `otp` members and a Credentialed URL, giving for each the same text that Sanitize gives for the same member at Level 0.
6. WHEN a JSON string value is passed inside a top-level JSON string argument, such as `sanitize(JSON.stringify({ body: JSON.stringify({ token: "EXAMPLE-value-0123456789" }) }))`, THE Sanitize SHALL mask the token, because the parsed argument is Level 0.
7. WHEN a string value holds `{` or `[` only after text that is not JSON whitespace, such as `"failed: {\"token\":\"EXAMPLE-value-0123456789\"}"`, THE Sanitize SHALL give today's handling for it (I4).
8. WHEN `JSON.parse()` of a Candidate's Decoded text fails, as for `{"token":"EXAMPLE-value-0123456789"` with no closing brace, THE Sanitize SHALL give today's handling for that Candidate.
9. THE Sanitize SHALL return a JSON string value that it masked as a string, never as a parsed object or array.
10. THE Implementation SHALL NOT use a pre-check that can skip a JSON string value. WHEN a string value holds JSON whitespace before its `{` or `[`, as `{ body: " \n{\"token\":\"EXAMPLE-value-0123456789\"}" }` does, THE Sanitize SHALL treat it as a Candidate and give the body `{"token":"******6789"}` in Tail mode (Decision 9).

### Requirement 2: Levels (Decision 2, row 14, Section 4.2 "Levels")

**User Story:** As a developer who logs SQS records from an SNS subscription, I want a secret inside the SNS `Message` masked, so that one more layer of string JSON does not hide it from the masker.

#### Acceptance Criteria

1. THE Sanitize SHALL treat JSON string values at Level 1, 2 and 3 as Candidates.
2. THE Sanitize SHALL give today's handling to a JSON string value at Level 4 or deeper. Such a string is scanned by the Outer pass of the Level 3 Inner pass as escaped text.
3. THE Implementation SHALL hold the Depth limit 3 in a named constant next to `SANITIZE_MAX_INPUT_LENGTH`.
4. WHEN an SQS record `body` holds an SNS envelope whose `Message` string holds `{ apiKey: "EXAMPLE-value-0123456789" }`, THE Sanitize SHALL give `{"apiKey":"******6789"}` in Tail mode and `{"apiKey":"**********"}` in Full mode as the `Message` inside the masked body.
5. WHEN a `token` member is in the parsed value of a Level 3 string, THE Sanitize SHALL mask it.
6. WHEN a `token` member is in the parsed value of a Level 4 string, THE Sanitize SHALL give it today's handling, so its value is printed as the Current implementation prints it.

### Requirement 3: Output text of a JSON string value (Decisions 3 and 12, step 4)

**User Story:** As an operator with log queries on request bodies, I want a body with nothing to mask left exactly as it was, so that only bodies that held a secret change.

#### Acceptance Criteria

1. WHEN the Masked canonical text of a Candidate equals its Canonical text, THE Sanitize SHALL keep the original text of the string, byte for byte, including its whitespace, escape forms, member order and duplicate members.
2. WHEN the Masked canonical text of a Candidate differs from its Canonical text, THE Sanitize SHALL replace the string's content with the Masked canonical text, normalized by `JSON.stringify(JSON.parse())` as the output of Level 0 is (design.md Open issue 2).
3. THE Sanitize SHALL keep `{ body: "{\n  \"name\": \"caf\\u00e9\",\n  \"keyCount\": true\n}" }` unchanged in both modes. That Candidate holds a backslash and `key`, so it is parsed, and nothing in it is masked.
4. THE Sanitize SHALL give the body `{"token":"******6789"}` in Tail mode for `{ body: JSON.stringify({ token: "EXAMPLE-value-0123456789" }, null, 2) }`, so a pretty-printed body that held a secret becomes compact.
5. THE Sanitize SHALL limit the differences between a replaced string and its original text to what `JSON.stringify(JSON.parse(text))` changes (whitespace, escape forms such as `\u00e9` and `é`, duplicate members, where the last one is kept, and numbers beyond 2^53), plus the masked values.
6. WHEN a Candidate holds two members with the same name and the last one has nothing to mask, as in the body `{"token":"EXAMPLE-value-0123456789","token":null}`, THE Sanitize SHALL keep the original text, as criterion 1 requires, and give the same output as the Frozen oracle (Decision 12, row 23).

### Requirement 4: A Bare pair ends at the end of its own string (Decision 4, row 13)

**User Story:** As a developer who logs a JSON body with a query-like field, I want a Bare pair masked to the end of its own string and no further, so that the rest of the body stays readable and parseable.

#### Acceptance Criteria

1. WHEN a Bare pair is inside a Candidate that the Inner pass handles, THE Sanitize SHALL end the Bare pair value where the Bare pair rule ends it in the Canonical text, which is at the latest the end of the string value that holds it.
2. THE Sanitize SHALL give the body `{"q":"token=*******Eab","x":"plain","y":"keep"}` in Tail mode and `{"q":"token=**********","x":"plain","y":"keep"}` in Full mode for `{ body: JSON.stringify({ q: "token=EXAMPLEab", x: "plain", y: "keep" }) }`. The Current implementation gives `{"q":"token=******p"}` in Tail mode.
3. THE Documentation and design SHALL record this as an exception to the rule "masks more, never less" of the URL spec (Decision 3 of `1-4-2-sanitize-does-not-mask-the-password-in-a-url-s`), limited to Candidates that parse as JSON and covered by Requirement 11, criterion 1. The Tail-mode tail of Requirement 11, criterion 5 (Decision 8) SHALL be recorded the same way.

### Requirement 5: The Outer pass and Handled strings (step 5, Section 4.2 "Correctness")

**User Story:** As a maintainer, I want the Outer pass kept out of a body that the Inner pass already masked, so that a value is not masked twice and the Bare-pair over-reach does not come back.

#### Acceptance Criteria

1. THE Sanitize SHALL find Candidates in the JSON text of a Level before the Outer pass of that Level changes it.
2. THE Outer pass SHALL NOT start a match inside a Parsed Candidate.
3. WHEN a match of the Outer pass starts before a Candidate and its value covers the whole Candidate, as for a member under a Label, a member with an Authorization-family name or an element of a Secret array, THE Sanitize SHALL mask that value as the Current implementation does, whether or not the Candidate is a Parsed Candidate.
4. THE Sanitize SHALL give `{ tokenPayload: "**********" }` in Full mode for `{ tokenPayload: JSON.stringify({ password: "EXAMPLE-pw-0123" }) }`, and in Tail mode the output of the Frozen oracle.
5. THE Sanitize SHALL NOT mask a Credentialed URL inside a Handled string a second time, so the kept tail of its user info in Tail mode is the one the Inner pass gives.
6. THE Outer pass SHALL give today's handling, unchanged, to a Candidate that is not a Parsed Candidate.

### Requirement 6: Skip test and Candidate budget (Decisions 5, 7, 10 and 11, rows 16, 19, 20 and 22, steps 2 and 3)

**User Story:** As an operator, I want a hostile body made of many small strings to cost no more than a few milliseconds, so that a request cannot make every logged event slow.

#### Acceptance Criteria

1. WHEN a Candidate passes the Skip test, THE Sanitize SHALL NOT parse it, SHALL NOT count it against the Candidate budget, and SHALL give it today's handling.
2. THE Implementation SHALL build the Skip test word list from the same word lists as the Substring label and the Exact label where possible, so the two cannot drift (Section 4.2 "Fit").
3. WHEN a Candidate does not pass the Skip test, THE Sanitize SHALL use one unit of the Candidate budget for it, whether its parse succeeds or fails and whatever its Level.
4. WHEN the Candidate budget has no unit left, THE Sanitize SHALL give today's handling to every later Candidate of the call, at every Level, where "later" is the order of criterion 11.
5. WHEN the JSON text holds 1,000 Level 1 Candidates that do not pass the Skip test, each holding a `token` member, THE Sanitize SHALL mask all 1,000.
6. WHEN the JSON text holds 1,001 such Candidates, THE Sanitize SHALL mask the first 1,000 in order of the JSON text and SHALL give the last one today's handling.
7. WHEN 1,000 Candidates whose parse fails, or 1,000 Candidates that parse and have nothing masked, come before one Candidate with a `token` member, THE Sanitize SHALL give that last Candidate today's handling.
8. WHEN any number of Candidates that pass the Skip test come before 1,000 Candidates with a `token` member, THE Sanitize SHALL mask all 1,000.
9. THE Implementation SHALL hold the budget 1,000 in a named constant next to `SANITIZE_MAX_INPUT_LENGTH`.
10. THE Implementation SHALL NOT parse a string value that is not a Candidate.
11. THE Sanitize SHALL give units of the Candidate budget level by level: first to every Level 1 Candidate, in the order of the Level 0 JSON text; then to every Level 2 Candidate; then to every Level 3 Candidate. Within Level 2 and Level 3, Candidates SHALL follow the order of the string that holds them at the Level above, then their position in its Canonical text (Decisions 10 and 11).
12. WHEN a call of Sanitize has used every unit of the Candidate budget, or has given a Candidate today's handling after an error, THE Sanitize SHALL start the next call with the full Candidate budget, so that the next call masks 1,000 Candidates as in criterion 5 (CWE-636).
13. THE Implementation SHALL keep the Candidate budget, and the `lastIndex` of any regular expression with the `g` or `y` flag that finds Candidates, local to one call of Sanitize, in the same way that `maskJsonText()` compiles its patterns inside each call (CWE-636).
14. WHEN a Level 1 Candidate holds 1,000 Level 2 Candidates that do not pass the Skip test, and another Level 1 Candidate with a `token` member comes after it in the Level 0 JSON text, as in `{ body: JSON.stringify(Array(1000).fill(JSON.stringify({ token: "EXAMPLE-value-0123456789" }))), upstreamResponse: JSON.stringify({ token: "EXAMPLE-value-0123456789" }) }`, THE Sanitize SHALL mask the token of `upstreamResponse` (Decision 11, row 22).

### Requirement 7: Per-string fallback and error handling (Section 4.1 "Fail-open versus fail-closed", row 17, I1)

**User Story:** As an operator, I want one malformed or very deep string to leave the rest of the log line sanitized, so that the whole object is not replaced by an error message.

#### Acceptance Criteria

1. IF parsing, stringifying or masking a Candidate throws, THEN THE Sanitize SHALL give today's handling to that Candidate and SHALL continue with the rest of the input.
2. WHEN `{ body: "[".repeat(10000) + "\"token\"" + "]".repeat(10000) }` is passed, for which `JSON.stringify()` of the parsed body throws `RangeError`, THE Sanitize SHALL return an object whose `body` is the Current implementation's output for it, and SHALL NOT return `{"message":"Error sanitizing object"}`.
3. THE Sanitize SHALL NOT throw, for any input.
4. THE Sanitize SHALL keep the 200,000-character limit on the JSON text of Level 0, checked before any Candidate is parsed, with the result `{"message":"Input exceeds maximum allowed length"}`.
5. THE Sanitize SHALL return `{"message":"Error sanitizing object"}` only in the cases where the Current implementation returns it.
6. THE Implementation SHALL NOT log, return or throw an error raised while handling a Candidate.

### Requirement 8: Public surface and parser rule unchanged (Section 4.2 "Fit", Section 4.1 "Parser safety", I3, AGENTS.md 2.1)

**User Story:** As an existing user, I want the call, the options and the logging behavior to stay as they are, so that upgrading changes only what is masked inside JSON string values.

#### Acceptance Criteria

1. THE Implementation SHALL keep the name, export path, parameters and options of `sanitize()` unchanged, and SHALL add no export, class, option, environment variable, file under `src/` or dependency.
2. THE Implementation SHALL place the new logic in private helpers in `src/lib/tools/utils.js`.
3. THE Implementation SHALL leave `obfuscate()`, the label rules, the value rules, the URL user-info rule, the Tail and Full modes and the Full mask unchanged.
4. THE Implementation SHALL leave `src/lib/tools/DebugAndLog.class.js`, `src/lib/dao-cache.js`, `package.json` and `package-lock.json` unchanged.
5. THE Implementation SHALL parse every Candidate and the final masked text with `JSON.parse()` and no reviver, and SHALL NOT merge a parsed value into another object.
6. THE Implementation SHALL update the `// >!` comment on `JSON.parse()` in `sanitize()` so that it states that `JSON.parse()` with no reviver is the only parser, used on Candidates and on the masked text (I3).
7. THE Sanitize SHALL keep inserting each mask by position, never through `String.replace()`.
8. THE Type Declarations SHALL keep the signature `sanitize(obj: object | string, options?: { shouldMaskAll?: boolean }): object` unchanged.
9. WHEN a Candidate holds a member named `__proto__` or `constructor`, THE Sanitize SHALL leave `Object.prototype` unchanged (CWE-1321).

### Requirement 9: Backward compatibility (I2, Section 4.2 "Compatibility", Section 3)

**User Story:** As an existing user, I want every output that this document does not name to stay as it was, so that upgrading does not change other log lines.

#### Acceptance Criteria

1. WHEN no string value in the JSON text of Level 0 is a JSON string value, THE Sanitize SHALL give the same output as the Frozen oracle, in both modes.
2. THE Sanitize SHALL change output only for a Candidate that becomes a Parsed Candidate. That covers the Bare-pair shape of Requirement 4, the Tail-mode tail of Requirement 11, criterion 5, and a Parsed Candidate with nothing masked whose escaped text the Current implementation masked, such as the body `{"q":"token=null"}` (design.md Open issue 1).
3. THE existing properties P5 (neighbors of a secret unchanged) in `test/utils/property/sanitize-property-tests.jest.mjs` and U2 (text with no `://` unchanged) in `test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs` SHALL keep passing unchanged.
4. THE existing Frozen oracles `test/helpers/sanitize-v1-4-1.mjs` and `test/helpers/sanitize-1e531ef.mjs` SHALL stay unchanged.
5. IF an existing test fails because of this change, THEN THE Implementation SHALL stop and report the failing test to the user, and SHALL NOT edit the test to pass.

### Requirement 10: Linear time (row 10, Section 4.2 "Tests", Section 8)

**User Story:** As an operator, I want `sanitize()` to stay fast on hostile request bodies, so that a request-derived value cannot make my function slow.

#### Acceptance Criteria

1. THE Sanitize SHALL run at most 4 masking passes over any part of the input: the Outer pass of Level 0 and the Inner passes of Levels 1 to 3.
2. WHEN each hostile input of `test/utils/sanitize-performance-tests.jest.mjs` is doubled in size, THE Sanitize SHALL take less than `MAX_RATIO` (4) times as long.
3. THE Implementation SHALL add timing cases, each asserted with the same doubling ratio, for: many small JSON string values that hold a label word, many that hold no label word (skipped), many that fail to parse, one large JSON string value, and nesting at the Depth limit.
4. THE Implementation SHALL NOT change the regular expressions of the existing rules, so their linear-time argument (`// >!` comments) still applies.
5. THE Implementation SHALL write every new regular expression that finds Candidates, steps over JSON whitespace or applies the Skip test with no nested quantifier and with disjoint alternatives inside each repetition (CWE-1333).
6. THE Implementation SHALL mark each regular expression of criterion 5 with a `// >!` comment that states why its matching is linear in the input (CWE-1333).
7. THE Implementation SHALL add timing cases, each asserted with the same doubling ratio as criterion 2, for one string value and for many string values whose content is a run of JSON whitespace, each with and without a `{` after the run (CWE-407).

### Requirement 11: Security considerations (Section 4.1, Decisions 4 and 8)

**User Story:** As a maintainer, I want this change to mask more, with one recorded exception, and I want users told what is still not masked.

#### Acceptance Criteria

1. THE Sanitize SHALL NOT print, for any input, more characters of any labelled value or URL user info than the Frozen oracle printed, except text inside a Candidate that parses as JSON which the Frozen oracle hid only because it read a JSON escape of that Candidate as part of a value, where the new output equals the Level 0 output of the same value. This covers the Bare-pair over-reach (Decision 4), the Tail-mode tail of criterion 5 (Decision 8), and a value that ran past an escaped terminator in the Frozen oracle, such as a URL user info that holds a tab (design.md Open issue 3).
2. THE Implementation SHALL NOT write a value, a mask, a Candidate or the input object to a log, an error message or a thrown error.
3. THE Tests, Documentation and Changelog Entry SHALL use made-up documentation values only, and SHALL contain no exploit steps.
4. THE Documentation SHALL keep stating that `sanitize()` is a last resort that can miss sensitive data and that secrets should not be logged, that `DEV` and `TEST` stages print the last few characters of a masked value, and that production shows none.
5. WHILE Tail mode is used, THE Sanitize SHALL give a value inside a Handled string the tail it gets at Level 0, even where the Frozen oracle masked that value inside the escaped text and showed fewer of its characters, as it does for a URL user info or a Bare pair value that ends in characters JSON escapes (Decision 8, row 21). For `{ body: JSON.stringify({ db: "postgres://app:EXAMPLEpw12\\@db.example.com/x" }) }`, the body SHALL equal `JSON.stringify(sanitize({ db: "postgres://app:EXAMPLEpw12\\@db.example.com/x" }))`, whose user info shows `12\` where the Frozen oracle shows `\`. In Full mode the output SHALL be the Full mask, as today.

### Requirement 12: Tests (Section 4.2 "Tests", AGENTS.md 2.3, `test-execution-monitoring.md`)

**User Story:** As a maintainer, I want tests that fail on the Current implementation and pin the new behavior, so that a regression in body masking is caught.

#### Acceptance Criteria

1. THE Tests SHALL include a new file `test/utils/sanitize-json-string-unit-tests.jest.mjs` with unit tests, in both modes, for: the issue example, `Authorization`, arrays, numbers, Exact labels, a URL inside a body, a pretty-printed body, two Levels (the SQS and SNS shape), the Level 3 and Level 4 boundary, invalid JSON, JSON inside free text (unchanged), the Bare-pair shape of Requirement 4, the covering match of Requirement 5, the `RangeError` case of Requirement 7, the Candidate budget at 1,000 and 1,001 Candidates counting failed and successful parses, Candidates that the Skip test leaves without a parse (Requirement 6, criterion 8), a Candidate with leading JSON whitespace (Requirement 1, criterion 10), and the Tail-mode tail example of Requirement 11, criterion 5.
2. THE Tests SHALL include a premise test that the Skip test rejects every Substring word, every Exact word, `authorization` and `://`, each in lower, upper and mixed case, and never passes a Decoded text that holds a backslash or an unpaired surrogate, and that it passes a Decoded text that holds a surrogate pair and nothing else that the Skip test rejects (design.md Open issue 4).
3. THE Tests SHALL include a new file `test/utils/property/sanitize-json-string-property-tests.jest.mjs` with the properties of criteria 4 to 6.
4. J1 equivalence: for a generated object `o` that holds JSON string values at most 2 Levels deep and fewer than 1,000 Candidates in all, `sanitize({ body: JSON.stringify(o) }, options).body` SHALL equal `JSON.stringify(sanitize(o, options))`, in both modes. The generators SHALL draw Labels and values from the existing safe generators, so `o` holds values to mask.
5. J2 no secret, no change: a JSON string value whose text holds no Label and no `://` SHALL be returned byte for byte, including pretty-printed text. Its generator SHALL alternate digits and single letters, as `neighborKey` does, so no two letters are adjacent in the JSON text at any Level, and SHALL NOT draw `/`.
6. J3 Frozen oracle: an input in which no string value can start with `{` or `[`, after leading JSON whitespace, SHALL give the output of the Frozen oracle, in both modes. The generators SHALL be unable to produce such a string by construction.
7. THE Frozen oracle SHALL be a copy of `sanitize()` and its helpers from `src/lib/tools/utils.js` at `6adcff3`, with a header comment that names the commit and states that it must not change and that `src/` must not import it, in the same way as `test/helpers/sanitize-1e531ef.mjs`.
8. THE property tests SHALL use a `numRuns` of at least 100, SHALL NOT pass a `seed` option to `fc.assert`, and SHALL NOT filter a generator on a predicate that the property asserts.
9. No test SHALL start a child process, call `npm test` or call AWS.
10. A new test file SHALL carry a header comment with purpose, setup, teardown and related tests.
11. WHEN the new tests run against the Current implementation, THE Tests SHALL fail for at least one case of each of Requirements 1, 2, 3, 4 and 6.
12. WHEN the new tests run after the code change, THE Tests SHALL pass.
13. THE Tests SHALL include, in `test/utils/sanitize-json-string-unit-tests.jest.mjs`, unit tests for Requirement 6, criteria 12 and 14, Requirement 8, criterion 9, and the duplicate-member case of Requirement 3, criterion 6.

### Requirement 13: JSDoc, type declarations and documentation (row 11, Section 4.2 "Docs")

**User Story:** As a developer, I want the documentation to say how far masking reaches inside request bodies and what it still misses, so that I do not read the change as full body coverage.

#### Acceptance Criteria

1. THE JSDoc of `sanitize()` in `src/lib/tools/utils.js` SHALL describe the new behavior: a string value that holds a JSON object or array is masked with the same rules and mode as a top-level object, up to 3 Levels deep, for at most 1,000 such strings per call that hold a listed word, `://`, a backslash or an unpaired surrogate.
2. THE JSDoc SHALL state that a string with nothing masked is kept byte for byte, and that a string with something masked is written as compact JSON.
3. THE JSDoc SHALL remove the statement that labelled values in JSON held inside a string value are not masked, and SHALL list what is still not masked: JSON inside free text, base64 bodies, multipart bodies, strings deeper than 3 Levels, strings past the 1,000-string limit, and an earlier member of a duplicated member name inside a JSON string (Decision 12).
4. THE Type Declarations SHALL carry JSDoc for `sanitize()` that matches criteria 1 to 3.
5. THE Documentation `docs/features/tools/README.md`, section "Sanitize and Obfuscate functions", SHALL add a bullet for JSON held in a string value with an `event.body` example whose output the code produces in both modes, and SHALL update the warning so it lists what criterion 3 lists.
6. THE Documentation note in section "sanitize() Function" SHALL no longer list labelled values in JSON held in a string value as not masked, and SHALL name the limits of criterion 3.
7. THE Documentation bullet "Never log the header or the secret." in section "Ingress verification limits" SHALL no longer say that `sanitize()` does not mask labelled values in JSON held inside a string, and SHALL keep the instruction not to log the value.
8. THE Documentation SHALL include the statements of Requirement 11, criterion 4.
9. THE documentation tests under `test/documentation/` and `node scripts/audit-documentation.mjs` SHALL pass.
10. THE Documentation SHALL state that the 1,000-string limit is shared by the whole call, that top-level strings such as `event.body` use it before strings nested inside them, that request data such as many header values holding JSON can still use it up and leave later JSON strings of the same log call unmasked, and that request data is best logged in a separate call from other data (CWE-636, Decision 11).

### Requirement 14: CHANGELOG (Decision 6, step 8, Section 4.3 "Observability")

**User Story:** As a developer who upgrades, I want to know that secrets inside request bodies are now masked and that masked bodies change shape, so that I can update log queries.

#### Acceptance Criteria

1. THE Final Task SHALL repeat the version lookup in `.kiro/steering/changelog-convention-package.md`.
2. IF the `## v1.4.2` heading of `CHANGELOG.md` carries a date, or `package.json` is no longer 1.4.2, THEN THE Final Task SHALL stop and ask the user.
3. THE Changelog Entry SHALL be one new, separate entry under `### Security` in `## v1.4.2 (unreleased)`, after the existing `sanitize()` entries, in the format `- **Title** - Description. [Spec: ...](...) addresses [#273](...)`.
4. THE Changelog Entry SHALL state that labelled values inside a string value that holds a JSON object or array, such as an API Gateway `event.body`, were printed in full, and are now masked with the same rules and mode as a top-level object, up to 3 Levels deep.
5. THE Changelog Entry SHALL state that a body with something masked is written as compact JSON, so a log query or metric filter on its exact text may stop matching, and that a body with nothing masked is unchanged.
6. THE Changelog Entry SHALL state "Affects v1.0.18 through v1.4.1".
7. THE Changelog Entry SHALL link `[Spec: 1-4-2-sanitize-does-not-mask-a-secret-inside-a-json](.kiro/specs/1-4-2-sanitize-does-not-mask-a-secret-inside-a-json/)` followed by `addresses [#273](https://github.com/63klabs/cache-data/issues/273)`, with the issues URL taken from `bugs.url` in `package.json`.
8. THE Changelog Entry SHALL carry the sub-bullet "This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do."
9. THE Changelog Entry SHALL contain no exploit steps, payloads or code that reproduces the gap.
10. THE Implementation SHALL leave every other heading, dated section, intro text and existing entry of `CHANGELOG.md` unchanged.

### Requirement 15: Validation

**User Story:** As a maintainer, I want the full suite to pass before this change is committed, so that the npm publish pipeline is not blocked.

#### Acceptance Criteria

1. WHEN the change is complete, THE Implementation SHALL pass `npm test` with exit code 0.
2. WHEN the change is complete, THE Implementation SHALL pass `npm run test:types`.
3. WHEN a new or changed test file is run alone with `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`, THE test file SHALL pass.
4. WHEN the property tests of Requirement 12 and the existing files `test/utils/property/sanitize-property-tests.jest.mjs`, `test/utils/property/sanitize-credential-labels-property-tests.jest.mjs` and `test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs` run under three different `FC_SEED` values, they SHALL pass each time (Section 8).
5. WHEN a test run ends, THE Implementation SHALL leave no Jest process running (`ps aux | grep -E "jest" | grep -v grep`).
6. WHEN the change is complete, THE Implementation SHALL show changes in `git status` only in `src/lib/tools/utils.js`, `types/lib/tools/index.d.ts`, `docs/features/tools/README.md`, `CHANGELOG.md`, `test/utils/sanitize-performance-tests.jest.mjs`, the new files named in Requirement 12 and this spec directory.

## Traceability

| Requirement | Plan decisions and findings |
|-------------|-----------------------------|
| 1 Mask inside a JSON string value | Decisions 1 and 9, rows 2 to 5, 9 and 18, steps 1, 3 and 6 |
| 2 Levels | Decision 2, row 14, Section 4.2 "Levels" |
| 3 Output text | Decisions 3 and 12, row 23, step 4, Section 4.2 "Output" |
| 4 Bare pair ends at its own string | Decision 4, row 13, Section 4.1 "Decision 4" |
| 5 Outer pass and Handled strings | Step 5, Section 4.2 "Correctness", Section 8 |
| 6 Skip test and Candidate budget | Decisions 5, 7, 10 and 11, rows 16, 19, 20 and 22, steps 2 and 3, Section 8 |
| 7 Per-string fallback | Section 4.1 "Fail-open versus fail-closed", row 17, I1 |
| 8 Public surface and parser rule | Section 4.2 "Fit", Section 4.1 "Parser safety", I3 |
| 9 Backward compatibility | Decisions 4 and 8, I2, Section 3, Section 4.2 "Compatibility" |
| 10 Linear time | Row 10, Section 4.2 "Tests", Section 4.3 "Cost", Section 8 |
| 11 Security | Section 4.1, Decisions 4 and 8, row 21, Section 8 |
| 12 Tests | Section 4.2 "Tests", Decisions 8 and 9, I2 |
| 13 JSDoc, types and docs | Row 11, Section 4.2 "Docs", Section 8 |
| 14 CHANGELOG | Decision 6, step 8, Section 4.3 "Observability" |
| 15 Validation | Section 8 |
| Security hardening: 6.12, 6.13, 6.14, 13.10 | CWE-636, Section 4.1 "Fail-open versus fail-closed", Decisions 7 and 11, row 22 |
| Security hardening: 8.9 | CWE-1321, Section 4.1 "Parser safety" |
| Security hardening: 10.5 to 10.7 | CWE-1333, CWE-407, Decision 9, Section 8 |
| Security hardening: 12.13 | Tests for 6.12 and 8.9 |
| Design open issues 1 to 4 (resolved 2026-12-11) | Glossary "Skip test" and "Parsed Candidate"; 3.2, 4.3, 5.2, 5.3, 5.6, 9.2, 11.1, 12.2, 13.1 |
| Not in scope | Decisions 2 and 12, I4 to I7, row 23, Section 4.3 |
