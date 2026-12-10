# Requirements Document

## Introduction

`sanitize()` in `src/lib/tools/utils.js` masks a value when its label contains `key`, `secret` or `token`, and masks the part after the scheme word of a member named `Authorization` (case-insensitive). Labels such as `password`, `credential`, `cookie`, `x-authorization` and `proxy-authorization` contain none of those words, so their values reach CloudWatch Logs in full through `DebugAndLog`, which sanitizes every object it logs (ISSUE.md, PLAN.md Section 2, rows 1 to 7). The package itself logs upstream response headers at DEBUG, including `set-cookie` (row 6).

Reading the code found related gaps that this feature also closes: an `Authorization` value with no scheme word is printed whole (row 4), `multiValueHeaders.Authorization` is printed whole (row 11), and the payload format 2.0 `cookies` array is printed whole (row 12). One property-test generator rests on the premise "no `e`, so no label word", which the new words break (row 13).

This feature (1) adds eight words to the substring label list; (2) adds an exact-label rule for `pass`, `pin` and `otp`; (3) extends the `Authorization` rule to every member name that ends in `authorization`; (4) masks a value under such a name whole when it has no scheme word; (5) masks arrays under such a name element by element; (6) rebuilds the affected generator safe by construction and adds unit, property and timing tests; (7) updates the JSDoc, type declaration and documentation; (8) records the change in `CHANGELOG.md`; and (9) closes GitHub issue #274. The value rules, the Tail and Full modes, `obfuscate()`, the 200,000-character cap and the error object from spec `1-4-2-sanitize-masks-only-part-of-a-secret-value` are reused unchanged.

Design review found one more gap, which this feature also closes (Decision 10): when a member name itself holds a Bare pair, such as `"pwd=xkey"` or `"token=xkey"`, the Bare pair value runs to the closing quote of the name, and a Label at the end of the name no longer masks the member value. With the longer word list this would print values that the Current implementation masks.

The change ships in v1.4.2, which is unreleased, as a PATCH, a documented exception to AGENTS.md section 2.2 (Decision 7). Decisions are recorded in [PLAN.md](PLAN.md). References such as (Decision 3) or (row 14) point there. All decisions are locked.

Not in scope (PLAN.md Sections 5 and 7):

- A caller-supplied label list (S1, [#276](https://github.com/63Klabs/cache-data/issues/276)).
- A password in URL user info, `scheme://user:pass@host` (S2, [#277](https://github.com/63Klabs/cache-data/issues/277)).
- Free text such as `"Authorization: Bearer ..."` inside a string value (N1).
- JSON held inside a string value, such as API Gateway `event.body` (N2, [#273](https://github.com/63Klabs/cache-data/issues/273)).
- Names that contain `pass`, `pin` or `otp` but are not exactly that word, such as `userPin`, `user_pin` and `pin_code` (Decision 1).
- The words `sid` and `bearer` (Decisions 1 and 6).
- The message string passed to `DebugAndLog`. Only the object argument is sanitized, as today.

## Glossary

- **Sanitize**: the `sanitize()` function in `src/lib/tools/utils.js`, exported as `tools.sanitize`. Requirements name it as the actor for every behavior of that function.
- **DebugAndLog**: the `DebugAndLog` class in `src/lib/tools/DebugAndLog.class.js`.
- **Implementation**, **Documentation**, **Type Declarations**, **Changelog Entry** and **Final Task**: the code, docs, `types/lib/tools/index.d.ts` changes, `CHANGELOG.md` entry and last task of `tasks.md` that this feature produces. **Tests** are the new and changed tests named in Requirement 11.
- **JSON text**: the string `JSON.stringify(obj)` that Sanitize scans, as today.
- **Label character**: one of `a-z`, `0-9`, `_` and `-`, case-insensitive.
- **Substring word**: one of `key`, `secret`, `token`, `password`, `passwd`, `pwd`, `passphrase`, `credential`, `cookie`, `session` and `jwt`. The first three are the **Existing words**; the other eight are the **New substring words**.
- **Exact word**: one of `pass`, `pin` and `otp`.
- **Substring label**: a run of Label characters that contains a Substring word, with at most 256 Label characters before and after the word. This is today's Label rule with a longer word list.
- **Exact label**: an Exact word, case-insensitive, that is the whole label. Its first character does not follow a Label character, except a Label character that ends a JSON escape `\n`, `\r` or `\t`.
- **Label**: a Substring label or an Exact label.
- **Authorization-family name**: a JSON member name made of at most 256 Label characters followed by `authorization`, case-insensitive. `Authorization`, `x-authorization`, `proxy-authorization` and `X-Forwarded-Authorization` are Authorization-family names. `authorizationType` is not.
- **Scheme value**: a string under an Authorization-family name that matches today's scheme rule: 1 to 1024 characters of `a-z 0-9 + : _ - /`, one whitespace character, and a non-empty remainder.
- **Member value**, **Number member**, **Bare pair**, **Secret array**, **Literal**, **Value text**, **Tail mode**, **Full mode** and **Full mask**: as defined in the glossary of `../1-4-2-sanitize-masks-only-part-of-a-secret-value/requirements.md`, with "Label" read as defined here.
- **Current implementation**: `sanitize()` as of `dev` at `2c1ba82`, the commit PLAN.md was reviewed against.

## Requirements

### Requirement 1: New substring words (rows 1, 2 and 12, Decisions 1 and 6)

**User Story:** As a developer who logs request headers, form bodies or configuration objects, I want passwords, credentials, cookies, session values and JWTs masked like a `key`, so that they do not reach CloudWatch Logs in full.

#### Acceptance Criteria

1. THE Implementation SHALL add `password`, `passwd`, `pwd`, `passphrase`, `credential`, `cookie`, `session` and `jwt` to the word list of the Substring label, matched anywhere in the label and case-insensitively, as the Existing words are matched today.
2. WHEN a member name, Bare pair label or Secret array name is a Substring label that holds a New substring word, THE Sanitize SHALL produce the same masked value, in both modes, as it produces when that word is replaced by `key`.
3. THE Sanitize SHALL mask `password`, `passwd`, `pwd`, `credential`, `credentials`, `cookie`, `cookies`, `set-cookie`, `dbPassword`, `password_hash`, `sessionId` and `jwt` members holding `"EXAMPLE-value-0123456789"`, giving `******6789` in Tail mode and `**********` in Full mode.
4. WHEN a JSON string holds `?password=EXAMPLE-value-0123456789&token=EXAMPLE-value-0123456789`, THE Sanitize SHALL mask both values (issue row 5).
5. THE Implementation SHALL keep the `{0,256}` bounds before and after the word.
6. THE Sanitize SHALL produce, for every label that holds an Existing word, the same output as the Current implementation, except where Requirement 9, criterion 5 masks a member value that the Current implementation printed.

### Requirement 2: Exact labels `pass`, `pin` and `otp` (rows 8 and 16, Decision 1)

**User Story:** As a developer who logs a login or verification form, I want `pass`, `pin` and `otp` masked, so that a PIN or one-time code is not printed, without masking names such as `bypass` or `spinner`.

#### Acceptance Criteria

1. WHEN a member name is an Exact label, THE Sanitize SHALL mask its string value, number value or Secret array by the same value rules and in the same mode as for a member named `key`.
2. WHEN a JSON string holds a Bare pair whose label is an Exact label, THE Sanitize SHALL mask its value by the same value rules and in the same mode as for a Bare pair labeled `key`.
3. THE Sanitize SHALL match an Exact label in any letter case, so `pin`, `PIN` and `Pin` are masked.
4. THE Sanitize SHALL treat as a boundary before an Exact label: the start of a JSON member name, the start of the JSON text, any character that is not a Label character, and a Label character that ends a JSON escape `\n`, `\r` or `\t`.
5. THE Sanitize SHALL mask a Bare pair with an Exact label after `?`, after `&`, after a space and after each of the escapes `\n`, `\r` and `\t`, for example `{ u: "?a=1&pin=1234" }` and `{ m: "line\npin=1234" }`.
6. THE Sanitize SHALL leave unchanged the values under `spin`, `bypass`, `compass`, `user_pin`, `userPin`, `pin_code`, `pins` and `otpCount`, as members and as Bare pairs.
7. THE Sanitize SHALL mask, as accepted over-masking, the `pass` count in `{ pass: 12, fail: 0 }` (Tail mode `9999999992`) and the text after `pass:` in `"first pass: ok"` (Tail mode `"first pass: *********k"`).
8. THE Sanitize SHALL mask, as accepted over-masking, an Exact label that follows the text `\\n`, `\\r` or `\\t` in the JSON text (an escaped backslash followed by the letter).
9. THE Implementation SHALL NOT add a quantifier to the Exact label rule. Its lookbehind SHALL have a bounded, constant length.

### Requirement 3: Authorization-family names (rows 2, 4 and 11, Decision 2)

**User Story:** As a developer who logs headers from a proxy or gateway, I want `x-authorization`, `proxy-authorization` and similar headers masked like `Authorization`, so that the header name does not decide whether a credential is printed.

#### Acceptance Criteria

1. THE Implementation SHALL change the member name in the Authorization alternative from `"Authorization"` to an Authorization-family name, matched case-insensitively.
2. WHEN a member with an Authorization-family name holds a Scheme value, THE Sanitize SHALL keep the scheme word and the whitespace after it unchanged and mask the remainder with the member string rule, in the selected mode.
3. WHEN a member named `Authorization` in any letter case holds a Scheme value, THE Sanitize SHALL produce the same output as the Current implementation, including every expected value in the existing "Authorization" tests of `test/utils/sanitize-value-rules-unit-tests.jest.mjs` and `test/utils/sanitize-obfuscate-tests.jest.mjs`, apart from the test changed by Requirement 4, criterion 5.
4. THE Sanitize SHALL mask `x-authorization`, `proxy-authorization` and `X-Forwarded-Authorization` members holding `"Bearer EXAMPLE-value-0123456789"`, giving `Bearer ******6789` in Tail mode and `Bearer **********` in Full mode.
5. THE Sanitize SHALL leave a member named `authorizationType` or `authorizationUrl` unchanged when its name holds no Substring word.
6. THE Implementation SHALL NOT add `authorization` to the Substring word list or the Exact word list.
7. WHEN a member name is both a Substring label and an Authorization-family name, such as `cookie-authorization`, THE Sanitize SHALL mask the whole value, scheme word included, by the member string rule.
8. THE Implementation SHALL keep the `{0,256}` bound on the characters before `authorization`.

### Requirement 4: Authorization values with no scheme word (row 4, Decision 3)

**User Story:** As a developer whose clients send a raw API key or JWT in `Authorization`, I want that value masked, so that a credential without a scheme word is not printed.

#### Acceptance Criteria

1. WHEN a member with an Authorization-family name holds a string that is not a Scheme value, THE Sanitize SHALL mask the whole string with the member string rule, in the selected mode.
2. THE Sanitize SHALL mask `{ Authorization: "EXAMPLE-value-0123456789" }`, a value with an empty remainder such as `"Bearer "`, and a value that is a JWT written as three dot-separated parts.
3. THE Sanitize SHALL leave unchanged, under an Authorization-family name, the empty string and the whole strings `"null"`, `"true"` and `"false"`.
4. THE Sanitize SHALL handle a Number member and a JSON literal under an Authorization-family name as it handles them under a Substring label.
5. THE Implementation SHALL change the existing test "leaves a value with no scheme word unchanged (scheme rule is unchanged)" in `test/utils/sanitize-value-rules-unit-tests.jest.mjs` to expect the whole value masked, and SHALL rename it to say so.

### Requirement 5: Authorization arrays (row 11, Decision 4)

**User Story:** As a developer who logs a whole REST API event, I want `multiValueHeaders.Authorization` masked like `headers.Authorization`, so that the same header is not masked once and printed once.

#### Acceptance Criteria

1. WHEN a member with an Authorization-family name holds an array whose elements are all strings, numbers or Literals, THE Sanitize SHALL mask each string element by Requirement 3, criterion 2 when it is a Scheme value and by Requirement 4 when it is not, in the selected mode. Requirement 4, criterion 3 applies to string elements: an empty string element and a string element that is the whole word `null`, `true` or `false`, in any letter case, stay as they are (Decision 11).
2. THE Sanitize SHALL handle number and Literal elements of such an array as it handles them in a Secret array today.
3. THE Sanitize SHALL keep the number and order of the elements, and a `,` or `]` inside a string element SHALL NOT split or end the array.
4. THE Sanitize SHALL leave unchanged an empty array, and an array that holds an object or an array element, under an Authorization-family name.
5. THE Sanitize SHALL produce `{ multiValueHeaders: { Authorization: ["Bearer ******6789"] } }` in Tail mode for `{ multiValueHeaders: { Authorization: ["Bearer EXAMPLE-value-0123456789"] } }`, and `["**********"]` in Full mode for an element with no scheme word.
6. THE Sanitize SHALL leave the string elements of `{ Authorization: ["", "null", "TRUE", "false"] }` unchanged in both modes, and SHALL mask the JSON `null`, `true` and number elements of an Authorization array as criterion 2 states.

### Requirement 6: Cookie values are masked whole (rows 6, 12 and 14, Decision 5)

**User Story:** As an operator, I want session cookies masked, so that a log reader cannot act as a user with a cookie copied from a log line.

#### Acceptance Criteria

1. WHEN a member, Bare pair or Secret array has a label that holds `cookie`, THE Sanitize SHALL mask its whole value by the existing member, Bare pair and array rules, with no per-pair rule.
2. THE Sanitize SHALL mask each element of a `set-cookie` array and of a `cookies` array, such as `{ cookies: ["theme=dark", "sid=EXAMPLE-value-0123456789"] }`.
3. THE Implementation SHALL change the existing test "does not end at ; or , (cookie values are over-masked)" in `test/utils/sanitize-value-rules-unit-tests.jest.mjs` to use an outer member name that is not a Label and not an Authorization-family name, and SHALL keep its purpose: a Bare pair value does not end at `;` or `,`.
4. THE Tests SHALL include a separate test that a `cookie` member holding several pairs is masked whole in both modes.

### Requirement 7: Value rules, modes and the public surface are unchanged (Section 6, AGENTS.md 2.1)

**User Story:** As an existing user, I want every output that this document does not name to stay as it was, so that upgrading changes only which labels are masked.

#### Acceptance Criteria

1. THE Implementation SHALL reuse unchanged the member string, Number member, Bare pair, Secret array, Literal and escape rules, the Tail and Full modes, the Full mask, the 200,000-character cap and the error object `{"message":"Error sanitizing object"}`.
2. THE Implementation SHALL leave `obfuscate()`, its signature, defaults and output unchanged.
3. THE Implementation SHALL keep the name, export path and parameters of `sanitize()` unchanged, and SHALL add no export, class, option, environment variable, file under `src/` or dependency.
4. THE Implementation SHALL leave `src/lib/tools/DebugAndLog.class.js`, `package.json` and `package-lock.json` unchanged.
5. THE Sanitize SHALL keep replacing each match in one left-to-right pass at the position where it was matched, as today.
6. IF an existing test other than the two named in Requirement 4, criterion 5 and Requirement 6, criterion 3 fails because of this change, THEN THE Implementation SHALL stop and report the failing test to the user, and SHALL NOT edit the test to pass.

### Requirement 8: Linear time (row 9, Section 4.1 "ReDoS")

**User Story:** As an operator, I want `sanitize()` to stay fast on hostile input with the longer word list, so that a request-derived value cannot make my function slow.

#### Acceptance Criteria

1. THE Implementation SHALL keep every repetition in the pattern with disjoint alternatives and no nested quantifier, and SHALL place the New substring words inside the existing bounded alternation.
2. WHEN each hostile input of `test/utils/sanitize-performance-tests.jest.mjs` is doubled in size, THE Sanitize SHALL take less than four times as long.
3. THE Implementation SHALL add timing cases for a long run of Label characters and partial words (`passwor`, `credentia`, `cooki`, `sessio`), a repeated `pinpinpi` run, a repeated `&pin=` run, a repeated `x-authorizatio` run, and member names that hold a Bare pair followed by a long run of Label characters (Requirement 9, criterion 5), each asserted with the same doubling ratio.
4. THE Implementation SHALL record in `design.md` one measurement of the current and the new pattern on the same hostile input of about 190,000 characters.

### Requirement 9: Security considerations (Section 4.1)

**User Story:** As a maintainer, I want this change to mask more and never less, and I want users told what earlier versions may have written.

#### Acceptance Criteria

1. THE Sanitize SHALL NOT print, for any input, more characters of any value than the Current implementation printed.
2. THE Implementation SHALL NOT write a value, a mask or the input object to a log, an error message or a thrown error.
3. THE Tests, Documentation and Changelog Entry SHALL use made-up documentation values only, and SHALL contain no exploit steps.
4. THE Documentation SHALL state that `sanitize()` is a last resort that can miss sensitive data, that `DEV` and `TEST` stages print the last few characters, which for a 4-digit PIN is 1 digit and for a 6-digit code is 2 digits, and that production shows none.
5. WHEN a Bare pair value ends at the closing quote of a JSON member name, THE Sanitize SHALL mask the Bare pair value as today and SHALL then scan the run of Label characters at the end of that name again, so that a Label there masks the member value by the member rules, as it does for a member whose whole name is that Label. For example, `{ "pwd=xkey": "secretvalue123" }` and `{ "token=xkey": "secretvalue123" }` SHALL give `{ "pwd=*********y": "******e123" }` and `{ "token=*********y": "******e123" }` in Tail mode (Decision 10).
6. THE Implementation SHALL scan again only that run, which holds no `=`, `:`, space or quote, so no Bare pair can match inside it and no character is scanned more than twice. Matching time SHALL stay linear in the input length.

### Requirement 10: Safe-by-construction neighbor keys (row 13, I1)

**User Story:** As a maintainer, I want the property tests to stay deterministic in outcome with the longer word lists, so that a random draw of `pwd` or `pin` cannot block a release build.

#### Acceptance Criteria

1. THE Implementation SHALL rebuild `neighborKey` in `test/utils/property/sanitize-property-tests.jest.mjs` so that digits and letters alternate, starting with a digit, so no two letters are adjacent.
2. THE Implementation SHALL NOT filter `neighborKey` by the label match or by any predicate that a property asserts.
3. THE Tests SHALL include a premise test that every Substring word and every Exact word has at least 2 letters and no digit, so a future word that would fit an alternating key fails this test.
4. THE Tests SHALL include a premise test that no generated neighbor key is an Authorization-family name, established by construction: a key with no two adjacent letters cannot end in `authorization`.

### Requirement 11: Tests (AGENTS.md 2.3, `test-execution-monitoring.md`)

**User Story:** As a maintainer, I want tests that fail on the current label list and pin the new rules, so that a removed word or a widened match is caught.

#### Acceptance Criteria

1. THE Tests SHALL include unit tests in `test/utils/sanitize-value-rules-unit-tests.jest.mjs`, or a new file `test/utils/sanitize-credential-labels-unit-tests.jest.mjs`, for each New substring word as a member, as a Bare pair, in a Secret array, as a prefix and a suffix, and in upper and mixed case, in both modes.
2. THE Tests SHALL include unit tests for each Exact word as a member, as a number, in an array, as a Bare pair in each position of Requirement 2, criterion 5, in both modes, and for each name of Requirement 2, criterion 6, and SHALL pin the over-masking of Requirement 2, criteria 7 and 8.
3. THE Tests SHALL include unit tests for Requirements 3 to 6 and Requirement 9, criterion 5, including the examples named in their criteria.
4. THE Tests SHALL include, in `test/utils/property/sanitize-property-tests.jest.mjs` or a new property file under `test/utils/property/`, a substring-label equivalence property: for a generated prefix, suffix and value, the output under `prefix + word + suffix` equals the output under `prefix + "key" + suffix`, for every New substring word, in both modes, for members, Bare pairs and arrays.
5. THE Tests SHALL include an exact-label equivalence property: the output under an Exact word in any letter case equals the output under `key`, for members and Bare pairs, in both modes.
6. THE Tests SHALL include an exact-label boundary property: a member or Bare pair whose name is an Exact word with a prefix or a suffix drawn from `[0-9_-]{1,4}` is left unchanged. The alphabet has no letter, so no Substring word can form.
7. THE Tests SHALL include an authorization equivalence property: the output under `prefix + "authorization"` equals the output under `Authorization`, for Scheme values, strings that are not Scheme values, and arrays, in both modes, with `prefix` drawn so it holds no Substring word.
8. THE property tests SHALL use a `numRuns` of at least 100, SHALL NOT pass a `seed` option to `fc.assert`, and SHALL build their inputs safe by construction without filtering on a predicate that the property asserts.
9. No test SHALL start a child process, call `npm test` or call AWS.
10. A new test file SHALL carry a header comment with purpose, setup, teardown and related tests.
11. WHEN the new tests run before the code change, THE Tests SHALL fail for at least one case of each of Requirements 1 to 6 and of Requirement 9, criterion 5.
12. WHEN the new tests run after the code change, THE Tests SHALL pass.
13. THE Tests SHALL include a name-tail property: for a Label `l` built from a word and Label-character affixes, a prefix that is a Label or a non-Label name, and a member value `v`, the member value under the name `prefix + "=" + l` equals the member value under `l`, in both modes.

### Requirement 12: JSDoc, type declarations and documentation (Section 4.2 "Documentation to change")

**User Story:** As a developer, I want the documentation to list exactly which names are masked and which are not, so that I do not read the longer list as full coverage.

#### Acceptance Criteria

1. THE JSDoc of `sanitize()` in `src/lib/tools/utils.js` SHALL list the Substring words, the Exact words with the statement that they match only as the whole label, the Authorization-family rule with the scheme word kept, the no-scheme rule and the array rule.
2. THE Type Declarations SHALL carry JSDoc for `sanitize()` that matches criterion 1. The signature SHALL stay unchanged.
3. THE Documentation `docs/features/tools/README.md`, section "Sanitize and Obfuscate functions", SHALL describe the rules of criterion 1 and SHALL replace the statement that an `Authorization` value with no scheme word is not masked.
4. THE Documentation section "sanitize() Function" SHALL show `password` masked in its example, with output that the code produces, and SHALL replace the closing note about unmasked labels.
5. THE Documentation SHALL list what is still not masked: names that only contain `pass`, `pin` or `otp`, URL user info, free text such as `Authorization: Bearer ...` inside a string, and JSON held in a string value.
6. THE Documentation SHALL state that some non-secret fields are now masked, such as `cookieDomain`, `sessionTimeout` and a `pass` count, and that booleans and `null` stay visible.
7. THE Documentation SHALL include the statements of Requirement 9, criterion 4.
8. THE documentation tests under `test/documentation/` and `node scripts/audit-documentation.mjs` SHALL pass.

### Requirement 13: CHANGELOG (Decisions 7 and 8, Section 6 item 9)

**User Story:** As a developer who upgrades, I want to know which names are now masked and that earlier logs may hold these values, so that I can update log queries and decide whether to rotate.

#### Acceptance Criteria

1. THE Final Task SHALL repeat the version lookup in `.kiro/steering/changelog-convention-package.md`.
2. IF the `## v1.4.2` heading of `CHANGELOG.md` carries a date, or `package.json` is no longer 1.4.2, THEN THE Final Task SHALL stop and ask the user.
3. THE Changelog Entry SHALL be one new entry under `### Security` in `## v1.4.2 (unreleased)`, after the existing `sanitize()` entry, in the format `- **Title** - Description. [Spec: ...](...) addresses [#274](...)`.
4. THE Changelog Entry SHALL name the New substring words, the Exact words, the Authorization-family rule, the no-scheme rule, the array rule, and the fix of Requirement 9, criterion 5 for member names that hold a `label=value` pair.
5. THE Changelog Entry SHALL state that more values are masked in every environment, including some non-secret fields, and that names which only contain `pass`, `pin` or `otp` are not masked.
6. THE Changelog Entry SHALL state "Affects v1.0.18 through v1.4.1" and that logs written by those versions may hold these values.
7. THE Changelog Entry SHALL link `[Spec: 1-4-2-sanitize-does-not-mask-common-credential-labels](.kiro/specs/1-4-2-sanitize-does-not-mask-common-credential-labels/)` followed by `addresses [#274](https://github.com/63klabs/cache-data/issues/274)`, with the issues URL taken from `bugs.url` in `package.json`.
8. THE Changelog Entry SHALL carry the sub-bullet "This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do."
9. THE Changelog Entry SHALL contain no exploit steps.
10. THE Implementation SHALL leave every other heading, dated section, intro text and existing entry of `CHANGELOG.md` unchanged.

### Requirement 14: Close GitHub issue #274

**User Story:** As the maintainer, I want issue #274 closed with a note that names the release, so that the reporter and watchers know where the fix ships.

#### Acceptance Criteria

1. THE Final Task SHALL close the issue only after the Changelog Entry is written and every criterion of Requirement 15 passes.
2. THE Final Task SHALL close the issue with `gh issue close 274 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`, naming the repository explicitly because the `origin` remote is CodeCommit and the GitHub remote is `github`.
3. THE comment on the issue SHALL be exactly `Addressed in v1.4.2`.
4. BEFORE closing, THE Final Task SHALL check with `gh issue view 274 --repo 63Klabs/cache-data --json state,title` that the issue is open and that its title is "sanitize() does not mask common credential labels (password, credential, x-authorization, cookie)".
5. IF the issue is already closed, or its title differs, THEN THE Final Task SHALL NOT comment or close, and SHALL report the state to the user.
6. IF `gh` is not installed, not authenticated, or the command fails, THEN THE Final Task SHALL stop and report the error to the user, and SHALL NOT retry through another tool or API.
7. THE Final Task SHALL NOT close, comment on or edit any other issue, including #273, #276 and #277.

### Requirement 15: Validation

**User Story:** As a maintainer, I want the full suite to pass before this change is committed, so that the npm publish pipeline is not blocked.

#### Acceptance Criteria

1. WHEN the change is complete, THE Implementation SHALL pass `npm test` with exit code 0.
2. WHEN the change is complete, THE Implementation SHALL pass `npm run test:types`.
3. WHEN a new or changed test file is run alone with `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`, THE test file SHALL pass.
4. WHEN the property tests of Requirement 11 and the existing file `test/utils/property/sanitize-property-tests.jest.mjs` run under three different `FC_SEED` values, they SHALL pass each time.
5. WHEN a test run ends, THE Implementation SHALL leave no Jest process running (`ps aux | grep -E "jest" | grep -v grep`).
6. WHEN the change is complete, THE Implementation SHALL show changes in `git status` only in `src/lib/tools/utils.js`, `types/lib/tools/index.d.ts`, `test/utils/sanitize-value-rules-unit-tests.jest.mjs`, `test/utils/property/sanitize-property-tests.jest.mjs`, `test/utils/sanitize-performance-tests.jest.mjs`, any new test file named in Requirement 11, `docs/features/tools/README.md`, `CHANGELOG.md` and this spec directory.

## Traceability

| Requirement | Plan decisions and findings |
|-------------|-----------------------------|
| 1 New substring words | Decisions 1 and 6, rows 1, 2, 5 and 12, Section 6 item 1 |
| 2 Exact labels | Decision 1, rows 8 and 16, I6, Section 6 item 2 |
| 3 Authorization-family names | Decision 2, rows 2 and 4, alternative A, Section 6 item 3 |
| 4 No scheme word | Decision 3, row 4, I4, Section 6 item 4 |
| 5 Authorization arrays | Decision 4, row 11, I5, Section 6 item 5; Decision 11 (criteria 1 and 6) |
| 6 Cookies | Decision 5, rows 6, 12 and 14, I3, Section 6 item 6 |
| 7 Unchanged surface | Section 6, AGENTS.md 2.1 |
| 8 Linear time | Row 9, I2, Section 4.1 "ReDoS", Section 8 |
| 9 Security | Section 4.1, Section 8; Decision 10 (criteria 5 and 6) |
| 10 Neighbor keys | Row 13, I1, Section 8 |
| 11 Tests | Section 4.2 "Tests that change" and "New tests" |
| 12 JSDoc, types and docs | Row 7, Section 4.2 "Documentation to change", N3 |
| 13 CHANGELOG | Decisions 7 and 8, Section 6 item 9 |
| 14 Close #274 | User request on 2026-12-10 |
| 15 Validation | Sections 4.2 and 8 |
| Not in scope | Decisions 1, 6 and 9: S1, S2; N1, N2 |
