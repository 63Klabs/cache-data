# Requirements Document

## Introduction

`sanitize()` in `src/lib/tools/utils.js` masks the value of an object key or query-string parameter whose name contains `key`, `secret` or `token`, and the value of an `Authorization` header. It finds the value with a character allowlist (`a-z 0-9 + _ : . - /`), so the masked span ends at the first character outside it and the rest of the value is printed unchanged. A value that starts with such a character is not masked at all. Secrets Manager passwords with punctuation, base64 with `=` padding and values with `@` reach the logs almost whole, because `DebugAndLog` runs every logged object through `sanitize()` (ISSUE.md, PLAN.md Section 2).

Reading the code found related defects in the same function, and this feature fixes them too: a value that begins with `null`, `true` or `false` is not masked (row 11), a value over 1024 characters leaks its remainder (row 12), arrays have the same allowlist (row 13), an Authorization value ending in a backslash or containing `$` sequences breaks the whole object (rows 10 and 14), the replacement can corrupt the key instead of the value (row 15), the replacement time is quadratic in the number of matches (row 18), and input over 200,000 characters is returned unsanitized (row 16).

This feature (1) replaces the allowlist with terminator-based value rules for JSON string members, bare `label=value` pairs, Authorization values and arrays; (2) replaces the sort-and-replace loop with a single pass; (3) adds an optional `options` parameter with a boolean `shouldMaskAll` that selects a full mask; (4) makes `DebugAndLog` pass `shouldMaskAll: true` in production; (5) returns only a message for oversize input; (6) adds tests, JSDoc, type declarations and documentation; and (7) records the change in `CHANGELOG.md`. `obfuscate()` is unchanged.

The change ships in v1.4.2, which is unreleased, as a PATCH, a documented exception to AGENTS.md section 2.2 (Decision 5). Decisions are recorded in [PLAN.md](PLAN.md). References such as (Decision 3) or (row 14) point there. All decisions are locked.

Three points are settled in this document where PLAN.md left them open. Each one masks more than today or the same, never less:

- A tail that would start inside a JSON escape sequence has the characters of that partial sequence replaced by `*` (Requirement 6, criterion 3). The PLAN.md oracle "output equals `obfuscate(value)`" would otherwise produce invalid JSON for such a tail, which already happens today in the Authorization branch.
- A bare pair written with `:` (`token:abc...` inside a string) is padded with `*`, not with `9` (Requirement 2, criterion 5). Today it is padded with `9`, which is meant only for JSON numbers.
- An escaped whitespace character (`\n`, `\r`, `\t` in the JSON text) ends a bare value, as a space does (Requirement 2, criterion 2).

Not in scope (Decision 6 and PLAN.md Section 7):

- A JSON string held inside a string value, such as API Gateway `event.body` (S2). It stays unsanitized and becomes a separate issue.
- The label list: `password`, `passwd`, `credential`, `x-authorization` and similar stay unmasked (S3). It becomes a separate issue.
- An `Authorization` value with no scheme word (for example `"Authorization":"abcdefghijklmnop"`) stays unmasked, because scheme handling is unchanged (Decision 2).
- `obfuscate(str, { keep: 0 })` returns the whole string (N3).
- `obfuscate()` shows 2 of 6 characters for a 6-character value (N1).
- `DebugAndLog.getEnvType()` re-reads the environment on every call (N4).
- The message string passed to `DebugAndLog` is not sanitized. Only the object argument is.
- Creating the spin-off issues for S2 and S3.

## Glossary

- **Sanitize**: the `sanitize()` function in `src/lib/tools/utils.js`, exported as `tools.sanitize`. Requirements name it as the actor for every behavior of that function.
- **DebugAndLog**: the `DebugAndLog` class in `src/lib/tools/DebugAndLog.class.js`.
- **Implementation**, **Documentation**, **Type Declarations**, **Changelog Entry** and **Final Task**: the code, docs, `types/lib/tools/index.d.ts` changes, `CHANGELOG.md` entry and last task of `tasks.md` that this feature produces. **Test File** is any one of the new test files named in Requirement 13, and **Tests** are all of them.
- **JSON text**: the string `JSON.stringify(obj)` that Sanitize scans. When `obj` is a string, it is the stringified result of parsing it or of wrapping it as `{ value: obj }`, as today.
- **Label**: a run of the characters `a-z`, `0-9`, `_` and `-` (case-insensitive) that contains `key`, `secret` or `token`, with at most 256 characters before and after the word, as matched today. Which names count as a Label is unchanged.
- **Member value**: the string value of a JSON object member whose key ends with a Label, written in the JSON text as `"<label>":"<value>"`.
- **Number member**: a JSON object member whose key ends with a Label and whose value is a JSON number, written as `"<label>":<number>`.
- **Bare pair**: text inside a JSON string value of the form `<label>=<value>` or `<label>:<value>`, with up to 10 spaces on each side of the `=` or `:`, where the value does not start with a quote. A query-string parameter is a Bare pair.
- **Authorization value**: the part after the scheme word of a member named `Authorization` (case-insensitive), written as `"Authorization":"<scheme> <value>"`, where the scheme is 1 to 1024 characters of `a-z 0-9 + : _ - /` followed by one space, as matched today.
- **Secret array**: a JSON array that is the value of a member whose key ends with a Label, and whose elements are all strings, numbers, `null`, `true` or `false`.
- **Value text**: the characters of a value as they appear in the JSON text, with JSON escape sequences written out (`\"` is two characters).
- **Escape sequence**: one of `\"`, `\\`, `\/`, `\b`, `\f`, `\n`, `\r`, `\t` and `\uXXXX` in the JSON text.
- **Literal**: a value that is exactly `null`, `true` or `false`, either as a JSON literal or as the string `"null"`, `"true"` or `"false"`.
- **Old allowlist**: the characters `a-z`, `0-9`, `+`, `_`, `:`, `.`, `-` and `/`, case-insensitive. An **Old-allowlist value** is a value whose Value text is 1 to 1024 characters of the Old allowlist and is not a Literal and does not start with `null`, `true` or `false`.
- **Tail mode**: the output Sanitize produces when `shouldMaskAll` is not set: the value passed through `obfuscate()`, which keeps the last few characters.
- **Full mode**: the output Sanitize produces when `shouldMaskAll` is truthy: a fixed mask that shows no character of the value.
- **Full mask**: `**********` (ten `*`) for a string, and the number `9999999999` for a Number member.
- **Oversize input**: a JSON text longer than 200,000 characters.
- **Production**: `DebugAndLog.isProduction()` returns `true`. This includes an unset or unrecognized environment, which `DebugAndLog` reports as `PROD`.
- **Old implementation**: `sanitize()` as of `main` at `a4a9b63`, the commit PLAN.md was reviewed against.

## Requirements

### Requirement 1: A Member value is masked in full (issue table, rows 9 and 12, Decision 3)

**User Story:** As a developer who logs an object holding a password with punctuation, I want the whole value masked, so that no part of it after a `!` or `@` reaches CloudWatch Logs.

#### Acceptance Criteria

1. WHEN the JSON text contains a Member value, THE Sanitize SHALL mask the whole Value text, from the opening quote to the closing quote that is not part of an Escape sequence, whatever characters it contains, including spaces, punctuation, non-ASCII characters and Escape sequences.
2. THE Sanitize SHALL mask a Member value that starts with a character outside the Old allowlist.
3. THE Sanitize SHALL mask a Member value of any length up to the Oversize input limit, with no per-value length bound that leaves part of the value unmasked.
4. WHEN a Member value is an Old-allowlist value, THE Sanitize SHALL produce in Tail mode the same output as the Old implementation.
5. WHEN a Member value is the empty string, THE Sanitize SHALL leave it unchanged in both modes.
6. THE Sanitize SHALL leave every key, and every member whose key does not end with a Label, unchanged.
7. WHEN the rows of the ISSUE.md table are run in Tail mode, THE Sanitize SHALL produce: `secret: "abcdefghijklmnopqrstuvwxyz0123456789"` gives `******6789`; `token: "abcdefghijklmnop0123456789=="` gives `******89==`; `apiKey: "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo0NTY3ODk="` gives `******ODk=`; `token: "abc!defghijklmnop0123456789"` gives `******6789`; `clientSecret: "user@example.com-abcdefghijklmnopqrstuvwxyz"` gives `******wxyz`; and the header `x-atlantis-origin-secret: "Abcdefghij!klmnop#qrstuvwxyz$0123456789AB%CDEFGH"` gives `******EFGH`.

### Requirement 2: A Bare pair runs to whitespace, `&` or the end of its string (Decision 3)

**User Story:** As a developer who logs a request URL, I want a query-string secret masked up to the next parameter, so that a `=` or `!` inside the secret does not end the mask early, and the next parameter stays readable.

#### Acceptance Criteria

1. WHEN a JSON string value contains a Bare pair, THE Sanitize SHALL mask the Bare pair's value from its first character to the first terminator.
2. THE Sanitize SHALL treat as a terminator: a space, an Escape sequence `\n`, `\r` or `\t`, the character `&`, and the closing quote of the containing JSON string.
3. THE Sanitize SHALL NOT treat `;`, `,`, `=`, `:`, `!`, `@`, `#`, `$`, `%`, `\"` or `\\` as a terminator. A cookie value or a value with an embedded quote is masked through those characters.
4. THE Sanitize SHALL leave the terminator and all text after it unchanged.
5. THE Sanitize SHALL pad a masked Bare pair value with `*` in Tail mode, whether the separator is `=` or `:`. Before this change a `:` separator padded with `9`.
6. WHEN a Bare pair value is an Old-allowlist value followed by a terminator, and the separator is `=`, THE Sanitize SHALL produce in Tail mode the same output as the Old implementation, including every expected value in the existing test "should sanitize strings with query parameters".
7. WHEN a Bare pair value is a Literal followed by a terminator, THE Sanitize SHALL leave it unchanged.

### Requirement 3: The Authorization value shares the Member value rule (rows 5, 10 and 14, Decision 2)

**User Story:** As a developer who logs request headers, I want an `Authorization` value masked up to its closing quote, so that a trailing backslash or a `$` in a token does not replace my whole log object with an error.

#### Acceptance Criteria

1. WHEN the JSON text contains an Authorization value, THE Sanitize SHALL mask the value by the rule of Requirement 1, criterion 1, and SHALL leave the scheme word and the space after it unchanged.
2. THE Sanitize SHALL keep the scheme matching unchanged: the key `Authorization` matched case-insensitively, a scheme of 1 to 1024 characters of `a-z 0-9 + : _ - /`, and one space.
3. WHEN an Authorization value ends in a backslash, contains `\"`, or contains `$&`, `` $` ``, `$'`, `$$` or `$1`, THE Sanitize SHALL return the object with the value masked, not `{"message":"Error sanitizing object"}`.
4. THE Sanitize SHALL produce in Tail mode every expected value in the existing test "should sanitize Authorization headers", including `Digest ******8f0e`, `Bearer ******9n==` and `Digest ******0e\"`.

### Requirement 4: A Secret array uses the same rule per element (row 13, Decision 4)

**User Story:** As a developer who logs `multiValueHeaders`, I want every element of a token array masked whatever it contains, so that an array is not a way around the mask.

#### Acceptance Criteria

1. WHEN the JSON text contains a Secret array, THE Sanitize SHALL mask each string element by the rule of Requirement 1, criterion 1, in the selected mode.
2. THE Sanitize SHALL keep the number of elements and their order. A `,` or `]` inside a string element SHALL NOT split or end the array.
3. THE Sanitize SHALL keep the existing treatment of number and Literal elements in a Secret array: each becomes a string element holding the masked text, in Tail mode `obfuscate()` of its JSON text and in Full mode the Full mask for a string.
4. WHEN every element of a Secret array is an Old-allowlist value or a number, and no element contains `,`, THE Sanitize SHALL produce in Tail mode the same output as the Old implementation, including every expected value in the existing test "should sanitize array of secrets".
5. THE Sanitize SHALL leave unchanged an empty array, and an array under a Label that holds an object or array element.

### Requirement 5: Numbers and Literals (row 11)

**User Story:** As a developer, I want numbers masked so the object still parses, and `null`, `true` and `false` left readable, so that log output keeps its shape.

#### Acceptance Criteria

1. WHEN the JSON text contains a Number member, THE Sanitize SHALL produce in Tail mode the same output as the Old implementation, padded with `9` so the result parses as a JSON number.
2. WHEN the JSON text contains a Number member, THE Sanitize SHALL produce in Full mode the number `9999999999`.
3. THE Sanitize SHALL leave a Literal unchanged in both modes, as a JSON literal and as a string.
4. THE Sanitize SHALL mask a Member value or Bare pair value that starts with `null`, `true` or `false` and has more characters, such as `"truesecretvalue1234567890"`, `"nullabcdef0123456789"` and `"falsettoABCDEFGH"`.

### Requirement 6: Mask modes and the `options` parameter (Decisions 1 and 7)

**User Story:** As a developer who calls `tools.sanitize()` directly in production, I want to ask for a full mask, so that my own logs show no part of a secret either.

#### Acceptance Criteria

1. THE Sanitize SHALL accept an optional second parameter `options`. WHEN `options` is missing, `null`, not an object, or an object whose `shouldMaskAll` property is falsy, THE Sanitize SHALL use Tail mode. WHEN `options.shouldMaskAll` is truthy, THE Sanitize SHALL use Full mode.
   1.1. SEC-REQ-6.1-SEM-636-1 [SECURITY: fail-closed] IF reading `options.shouldMaskAll` throws, THEN THE Sanitize SHALL return `{"message":"Error sanitizing object"}`.
   1.2. SEC-REQ-6.1-SEM-636-2 [SECURITY: fail-closed] IF reading `options.shouldMaskAll` throws, THEN THE Sanitize SHALL NOT throw to its caller.
2. WHILE Sanitize uses Tail mode, THE Sanitize SHALL replace a string value with `obfuscate()` of its Value text, with the default options of `obfuscate()`.
3. IF the tail that `obfuscate()` keeps begins inside an Escape sequence that starts before the tail, THEN THE Sanitize SHALL replace each character of that partial Escape sequence at the start of the tail with `*`, so the output is valid JSON and shows no more of the value than `obfuscate()` would.
4. WHILE Sanitize uses Full mode, THE Sanitize SHALL replace a Member value, a Bare pair value and a Secret array element with `**********`, an Authorization value with `**********` after the unchanged scheme word and space, and a Number member with `9999999999`.
5. THE Full mask SHALL be the same for every value, so it shows no character of the value and not its length.
6. THE Implementation SHALL produce Full mode without calling `obfuscate()` with `keep: 0` (row 21).
7. THE Sanitize SHALL NOT modify the `options` object or the input object.
8. THE Sanitize SHALL NOT read environment variables or call `DebugAndLog`, and `utils.js` SHALL NOT import `DebugAndLog.class.js`.

### Requirement 7: `DebugAndLog` masks fully in production (Decision 1)

**User Story:** As an operator, I want production logs to show no part of a secret, and I want non-production logs to keep the last few characters, so that developers can still tell values apart while testing.

#### Acceptance Criteria

1. WHEN `DebugAndLog` writes a log entry with an object, THE DebugAndLog SHALL call `sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() })`.
2. WHILE the environment is Production, THE DebugAndLog SHALL write objects in Full mode, for `log()`, `error()`, `warn()`, `info()` and every other level method that takes an object.
3. WHILE the environment is `DEV` or `TEST`, THE DebugAndLog SHALL write objects in Tail mode.
4. WHEN no environment variable named in `DebugAndLog.ALLOWED_ENV_TYPE_VAR_NAMES` holds `PROD`, `TEST` or `DEV`, and `NODE_ENV` is not `development`, THE DebugAndLog SHALL write objects in Full mode.
5. THE DebugAndLog SHALL decide the mode on each call, so a change of environment between calls takes effect on the next call.
6. THE Implementation SHALL change only this call site in `DebugAndLog.class.js`, plus JSDoc that describes sanitization.

### Requirement 8: Single-pass replacement and error behavior (rows 14, 15 and 18)

**User Story:** As a maintainer, I want each match replaced at its own position, so that a `$` in a value or a value that also appears in its key cannot corrupt the output.

#### Acceptance Criteria

1. THE Implementation SHALL replace each matched value at the position where it was matched, in one left-to-right pass over the JSON text, and SHALL NOT search the JSON text again for the matched text.
2. THE Implementation SHALL NOT pass masked or value text to `String.prototype.replace()` or `replaceAll()` as a replacement string. THE Implementation SHALL insert replacement text literally, so `$&`, `` $` ``, `$'`, `$$` and `$1` in a value have no effect.
3. WHEN a value's text also appears in its key, as in `{ apikey: "key" }`, THE Sanitize SHALL leave the key unchanged and mask the value.
4. THE Sanitize SHALL produce the same output whatever the order of the members in the input object, apart from the member order itself.
5. IF an exception occurs while Sanitize builds the result, THEN THE Sanitize SHALL return `{"message":"Error sanitizing object"}`, as before this change.
   5.1. SEC-REQ-8.5-SEM-209-1 [SECURITY: error-message-hygiene] IF an exception occurs while Sanitize builds the result, THEN THE Sanitize SHALL NOT include the exception's `message`, `stack` or `cause` in the returned object.
   5.2. SEC-REQ-8.5-SEM-532-1 [SECURITY: log-redaction] IF an exception occurs while Sanitize builds the result, THEN THE Sanitize SHALL NOT write the exception's `message`, `stack` or `cause` to `console`, `DebugAndLog` or any other log.
6. THE Sanitize SHALL NOT return `{"message":"Error sanitizing object"}` for an object that `JSON.stringify` and `JSON.parse` can round-trip, whatever the values under a Label contain.
   6.1. SEC-REQ-8.6-EC-502-1-3 [SECURITY: safe-deserialization] THE Sanitize SHALL NOT parse the JSON text with `eval()`, `new Function()`, a `JSON.parse()` reviver or any parser other than `JSON.parse()`.

### Requirement 9: Oversize input returns only a message (row 16, Decisions 6 and 8)

**User Story:** As an operator who logs a large API Gateway event at debug level, I want an input too large to sanitize to be dropped from the log, so that its secrets are not printed in full.

#### Acceptance Criteria

1. WHEN the JSON text is an Oversize input, THE Sanitize SHALL return `{ message: "Input exceeds maximum allowed length" }` and no other property, in both modes.
2. THE Sanitize SHALL NOT include any part of an Oversize input in its result. The `truncated_input` property is removed.
3. WHEN the JSON text is exactly 200,000 characters, THE Sanitize SHALL sanitize it.
4. THE Sanitize SHALL apply the limit to the JSON text before masking. WHEN masking makes the text longer than 200,000 characters, THE Sanitize SHALL return the sanitized result.
5. THE Implementation SHALL keep the limit at 200,000 characters.

### Requirement 10: Linear time and bounded backtracking (Section 4.1 "ReDoS", Section 8)

**User Story:** As an operator, I want `sanitize()` to stay fast on hostile input, so that a request-derived value cannot make my function slow.

#### Acceptance Criteria

1. THE Implementation SHALL use patterns with no nested quantifiers and with disjoint alternatives inside a repetition (for example `[^"\\]` and `\\.`), and SHALL keep the `{0,256}` bounds of the Label.
2. THE Implementation SHALL keep the Oversize input limit as the bound on the length of a value.
3. WHEN the input is the 45,000-match string `"key=".repeat(45000)` wrapped in an object, THE Sanitize SHALL finish at least ten times faster than the Old implementation on the same machine, as measured once during implementation and recorded in `design.md`.
4. WHEN the inputs of PLAN.md Section 8 (`key` followed by 250 `a`, repeated; `token="` repeated; `key=` repeated) are doubled in size, THE Sanitize SHALL take less than four times as long, as measured by the timing test of Requirement 13.

### Requirement 11: Everything else is unchanged (Section 6, AGENTS.md 2.1)

**User Story:** As an existing user, I want every other output of `sanitize()` and `obfuscate()` to stay as it was, so that upgrading changes only what this document names.

#### Acceptance Criteria

1. THE Implementation SHALL leave `obfuscate()`, its signature, defaults and output unchanged.
2. THE Implementation SHALL keep the name, export path and first parameter of `sanitize()` unchanged, and SHALL return an object, as before this change.
3. THE Sanitize SHALL keep the handling of a string argument: parsed as JSON when it is JSON, else wrapped as `{ value: obj }`.
4. THE Implementation SHALL leave the Label rule, the `Authorization` scheme rule and the list of words (`key`, `secret`, `token`) unchanged.
5. THE Implementation SHALL add no export, class, file under `src/` or dependency, and SHALL leave `package.json` and `package-lock.json` unchanged.
6. IF an existing test outside the "Sanitize Debug and Log" block of `test/utils/sanitize-obfuscate-tests.jest.mjs` fails because of this change, THEN THE Implementation SHALL stop and report the failing test to the user, and SHALL NOT edit the test to pass.

### Requirement 12: Security considerations (Section 4.1)

**User Story:** As a maintainer, I want the change to print no more of any value than before, and I want users told what earlier versions may have written.

#### Acceptance Criteria

1. THE Sanitize SHALL NOT print, for any input, more characters of a value under a Label or of an Authorization value than the Old implementation printed.
2. THE Implementation SHALL NOT write a value, a mask, the input object or the options to a log, an error message or a thrown error.
3. THE Implementation SHALL keep Full mode as the result of an unset or unrecognized environment in `DebugAndLog`.
4. THE Documentation SHALL state that `sanitize()` is a last resort that can miss sensitive data, that a `TEST` stage prints the last few characters, and that labels outside `key`, `secret`, `token` and `Authorization`, and JSON held inside a string value, are not masked.
5. THE Tests, Documentation and Changelog Entry SHALL use made-up documentation values only, and SHALL contain no exploit steps.

### Requirement 13: Tests (AGENTS.md 2.3, `test-execution-monitoring.md`)

**User Story:** As a maintainer, I want tests that fail on the old behavior and pin the new rules, so that the partial mask cannot return.

#### Acceptance Criteria

1. THE Test File `test/utils/sanitize-value-rules-unit-tests.jest.mjs` (file A) SHALL assert Requirements 1 to 6, 8 and 9, including every row of the ISSUE.md table, rows 9 to 15 of PLAN.md, URL and query-string forms, a Number member, the Literals, the empty string, values of length 1, 6, 7 and 1025, `$&`, `` $` ``, `$'` and `$$` in a value, a value ending in a backslash, a tail that would start inside `\"`, `\\` and `\u0001`, and an object that holds a secret and neighbor keys whose values stay unchanged.
2. THE Test File A SHALL assert Requirement 9 with JSON texts of exactly 200,000 and of 200,001 characters, with a secret placed before and after the 200,000th character.
3. THE Test File `test/utils/property/sanitize-property-tests.jest.mjs` (file B) SHALL include a property that, for any Member value, Tail mode output differs from `obfuscate()` of its Value text only at positions that Requirement 6, criterion 3 replaces with `*`, so no character before the kept tail survives.
4. THE Test File B SHALL include a property that, for any Member value, Bare pair value and Authorization value, Full mode output is exactly the Full mask.
5. THE Test File B SHALL include a property that, for any Old-allowlist Member value, Bare pair value with `=`, and Secret array of Old-allowlist strings, Tail mode output equals the output of the Old implementation.
6. THE Test File B SHALL include a property that, for any generated object of Member values, Sanitize never returns `{"message":"Error sanitizing object"}` in either mode.
7. THE Test File B SHALL include a property that, for any Bare pair followed by `&` and another parameter, the text from the `&` onward is unchanged and no character of the value before the kept tail survives.
8. THE Test File B SHALL include a property that neighbor members of a secret are unchanged.
9. THE Test File B SHALL build its inputs safe by construction: Member values from `fc.string()` with full Unicode, prefixed with a digit so no draw is empty or a Literal; Bare pair values from an alphabet without whitespace, `&`, `"` and `\`, prefixed with a digit; neighbor keys that start with a digit and contain no `e`, so they cannot hold `key`, `secret` or `token` or equal `Authorization`; neighbor values without `=` and `:`. It SHALL NOT filter a generator by the predicate that the property asserts.
10. THE Test File B SHALL use a `numRuns` of at least 100 in each property and SHALL NOT pass a `seed` option to `fc.assert`.
11. THE Old implementation used as an oracle by criterion 5 SHALL be a copy of the pre-change `sanitize()` and `obfuscate()` in `test/helpers/sanitize-v1-4-1.mjs`, with a header comment giving the commit it was copied from and its purpose. It SHALL NOT be imported by `src/`.
12. THE Test File `test/logging/debug-and-log-sanitize-integration-tests.jest.mjs` (file C) SHALL assert Requirement 7 for `log()`, `warn()` and `error()` with the environment set to `DEV`, `TEST` and `PROD` through `CACHE_DATA_ENV`, and with no environment variable set, and SHALL restore `process.env` in `afterEach`.
13. THE Test File `test/utils/sanitize-performance-tests.jest.mjs` (file D) SHALL assert Requirement 10, criterion 4 as a ratio of two timings on the same machine, with no absolute time bound, a test timeout of no more than 60 seconds, and the median of at least three runs per size.
14. THE Implementation SHALL change the "Sanitize Debug and Log" block of `test/utils/sanitize-obfuscate-tests.jest.mjs` only to set `CACHE_DATA_ENV` to `DEV` before each test and restore its previous value after, and SHALL keep its expected values unchanged. File C holds the production versions of these tests.
15. THE Test File SHALL carry a header comment with purpose, setup, teardown and related tests, and SHALL call `jest.restoreAllMocks()` in `afterEach` when it uses a spy.
16. No Test File SHALL start a child process, call `npm test` or call AWS.
17. WHEN the new tests run before the code change, THE Tests SHALL fail for at least one case of each of Requirements 1, 2, 3, 4, 5 (criterion 4), 6, 7, 8 and 9.
18. WHEN the new tests run after the code change, THE Tests SHALL pass.

### Requirement 14: JSDoc, type declarations and documentation (Section 4.2, R5, N2)

**User Story:** As a developer, I want the documentation to say what `sanitize()` masks in each environment and how to ask for a full mask, so that I do not have to read the source.

#### Acceptance Criteria

1. THE JSDoc of `sanitize()` SHALL describe the value rules, both modes, the `options.shouldMaskAll` parameter, the Oversize input result and the error object, and SHALL include `@param` tags for `obj`, `options` and `options.shouldMaskAll`, a `@returns` tag, at least one `@example` of each mode, and a statement that it throws nothing because errors return the error object.
2. THE Implementation SHALL remove the `regex101` links at `utils.js:128` and `utils.js:196`, or replace them with links to the new patterns.
3. THE Type Declarations SHALL declare `sanitize(obj: object | string, options?: { shouldMaskAll?: boolean }): object` with JSDoc that matches criterion 1, and `test/types/consumer-tools.ts` SHALL call `sanitize()` with and without `options`.
4. THE Documentation `docs/features/tools/README.md`, section "Sanitize and Obfuscate functions", SHALL describe the value rules, both modes, which environment `DebugAndLog` treats as production, and the Oversize input result, and SHALL remove or replace the `regex101` link.
5. THE Documentation section "sanitize() Function" SHALL replace the wrong example (`password: 'secret123'` and `apiKey: 'key-12345678'`, row 19) with output that the code produces, and SHALL show a direct call with `{ shouldMaskAll: true }`.
6. THE Documentation section "DebugAndLog Class" SHALL state that objects are written in Full mode in production and in Tail mode in `DEV` and `TEST`, and that only the object argument is sanitized, not the message.
7. THE Documentation SHALL replace the "Never log the header or the secret" bullet text about `sanitize()` (around line 1355) with a statement that matches the new behavior and keeps the instruction not to log the value.
8. THE Documentation SHALL include the statements of Requirement 12, criterion 4.
9. THE Documentation examples SHALL follow `documentation-standards-markdown.md`, SHALL run as written, and SHALL contain no credentials, account identifiers or real host names.
10. THE documentation tests under `test/documentation/` and `node scripts/audit-documentation.mjs` SHALL pass.

### Requirement 15: CHANGELOG (Decision 5, Section 6 item 8)

**User Story:** As a developer who upgrades, I want to know that secrets are now masked in full and that earlier logs may hold them, so that I can decide whether to rotate.

#### Acceptance Criteria

1. THE Final Task of `tasks.md` SHALL repeat the version lookup in `.kiro/steering/changelog-convention-package.md`.
2. IF the `## v1.4.2` heading of `CHANGELOG.md` carries a date, or `package.json` is no longer 1.4.2, THEN THE Final Task SHALL stop and ask the user.
3. THE Changelog Entry SHALL be one entry under `### Security` in `## v1.4.2 (unreleased)`, in the format `- **Title** - Description. [Spec: ...](...)`, with the `### Security` heading added before `### Fixed` if it does not exist.
4. THE Changelog Entry SHALL state that a value under a `key`, `secret` or `token` label, an `Authorization` value and a secret array element are masked in full whatever characters they contain, and that values made only of the old characters keep their output outside production.
5. THE Changelog Entry SHALL state that `DebugAndLog` output in production, or with no environment set, now shows no character of a matched value, and that `DEV` and `TEST` keep the last few characters.
6. THE Changelog Entry SHALL state that an input over 200,000 characters returns only the message and no longer carries `truncated_input`, and that a bare `label:value` pair inside a string is now padded with `*`.
7. THE Changelog Entry SHALL state "Affects v1.1.5 through v1.4.1", that logs written by those versions may hold such values, and that secrets containing punctuation are worth rotating where debug logging was on.
8. THE Changelog Entry SHALL carry a sub-bullet stating that `sanitize()` takes an optional `options` parameter with `shouldMaskAll`, and a sub-bullet stating that this ships as a PATCH and departs from AGENTS.md section 2.2, as the existing entries of this release do.
9. THE Changelog Entry SHALL link `[Spec: 1-4-2-sanitize-masks-only-part-of-a-secret-value](.kiro/specs/1-4-2-sanitize-masks-only-part-of-a-secret-value/)` and SHALL NOT contain an `addresses [#N]` reference, because no GitHub issue exists.
10. THE Changelog Entry SHALL contain no exploit steps.
11. THE Implementation SHALL leave every other heading, dated section, intro text and existing entry of `CHANGELOG.md` unchanged.

### Requirement 16: Validation

**User Story:** As a maintainer, I want the full suite to pass before this change is committed, so that the npm publish pipeline is not blocked.

#### Acceptance Criteria

1. WHEN the change is complete, THE Implementation SHALL pass `npm test` with exit code 0.
2. WHEN the change is complete, THE Implementation SHALL pass `npm run test:types`.
3. WHEN a new test file is run alone with `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`, THE Test File SHALL pass.
4. WHEN the property tests of file B run under three different `FC_SEED` values, THE Test File SHALL pass each time.
5. WHEN a test run ends, THE Implementation SHALL leave no Jest process running (`ps aux | grep -E "jest" | grep -v grep`).
6. WHEN the change is complete, THE Implementation SHALL show changes in `git status` only in `src/lib/tools/utils.js`, `src/lib/tools/DebugAndLog.class.js`, `types/lib/tools/index.d.ts`, `test/types/consumer-tools.ts`, `test/utils/sanitize-obfuscate-tests.jest.mjs`, the four new test files, `test/helpers/sanitize-v1-4-1.mjs`, `docs/features/tools/README.md`, `CHANGELOG.md` and this spec directory.

## Traceability

| Requirement | Plan decisions and findings |
|-------------|-----------------------------|
| 1 Member value | Decision 3, issue table, rows 1 to 4, 9 and 12 |
| 2 Bare pair | Decision 3, Section 4.2 "Two forms need two rules" |
| 3 Authorization value | Decision 2, rows 5, 10 and 14, R3 |
| 4 Secret array | Decision 4, row 13, R4 |
| 5 Numbers and Literals | Row 11, R2, Section 4.2 "Numbers and literals" |
| 6 Mask modes | Decisions 1 and 7, row 21, Section 6 item 3 |
| 7 `DebugAndLog` | Decision 1, rows 6, 8 and 20 |
| 8 Single pass | Rows 14, 15 and 18, R1 |
| 9 Oversize input | Decisions 6 and 8, row 16, S1 |
| 10 Linear time | Section 4.1 "ReDoS", Section 4.3, Section 8 |
| 11 Unchanged surface | Section 6, AGENTS.md 2.1 |
| 12 Security | Section 4.1 |
| 13 Tests | Section 4.2 "Existing tests" and "New tests" |
| 14 JSDoc, types and docs | Section 4.2 "Documentation" and "Types", R5, N2, row 19 |
| 15 CHANGELOG | Decision 5, Section 6 item 8 |
| 16 Validation | Sections 4.2 and 8 |
| Not in scope | Decision 6: S2, S3; N1, N3, N4 |

<!-- spec-it-safe:reviewed v1
Requirements already hardened by Specification Hardening Engine, as hashes of their text.
A re-run hardens only requirements whose hash is missing here.
272458d78986 e7552bd023b3 d33510443fde d61fa47b1b9f ad3061f414e6 78dba536c580 d6ba83de1662 f5f1d6d7f8e9
9c5a6c31c799 905c47debc04 d00804512739 f6f6d0f251e1 ddf7bd34bd70 45d16c68e50f bbaf91b2fa85 e7393c369105
834e8de198cd 87358c0ff971 7a273e863811 bef13988e515 15006d2cf5ce 421db52908c5 35120e2358ca 9c0eeb902615
f83ffec82307 7bb7b4107029 a52e9d77b57a ab72fdccaec3 9c4de1986c30 f0152ce0cec3 d52e503edcca 097e365143e9
fe642f7080c5 72285d51eab4 6691224e377e 6d1c8a307ecb 34e2e9bf7d30 d463693bed1a 5e161e2ac8bc b85b02a484aa
f41ef138f6e1 5d32be349a20 b501e919bc2c bf9df33bd045 e3f775f7d424 9286bf699ca3 85200d01d7a7 63b03d103eae
2036eb345d42 17da858dec9c 814e118107a1 91716928fc5d 271a7d3d5463 7c61d787fd5f f5d2576f97bf ee98f89efa6e
a9a34116d002 f080c46b2c45 2c642b276c4d e14122d7318f a086161b48a8 67f6b797131a 112414500644 e915d779bc97
8187669ae902 ab353aa544a3 447c51776323 575340127f49 7256eac142b6 24f2ca6ebbd2 bd82109ee8b9 9de751d3b89c
f241c23b52e5 2b209520072e cbd2e5c688a3 5543045234d3 9f8c3bd36048 33d914a1ff67 4f36eeb8fcc8 7c06bf8ba0ae
ceeb9425235a
-->
