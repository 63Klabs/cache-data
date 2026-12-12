# Requirements Document

## Introduction

`sanitize()` in `src/lib/tools/utils.js` decides what to mask from label words built into the package. An application cannot add a name of its own, such as `x-acme-auth` or `accountNumber`, and `DebugAndLog`, which sanitizes every object it logs, cannot be given one. A value under such a name reaches CloudWatch Logs in full in every environment (ISSUE.md, PLAN.md Section 2, rows 1 to 4).

This feature (1) adds two opt-in environment variables, `CACHE_DATA_SANITIZE_LABELS` for Substring words and `CACHE_DATA_SANITIZE_EXACT_LABELS` for Exact words, that `sanitize()` itself reads on every call, so direct calls, the console path of `DebugAndLog` and the Powertools path all pick them up from cold start (Decisions 1 and 2); (2) accepts only names of 1 to 64 characters from `A-Z a-z 0-9 _ -`, at most 50 per variable, folded to lowercase; (3) drops an invalid entry, keeps the valid ones, and logs one warning that names the variable, the count and the positions of the rejected entries but never their text (Decision 3); (4) adds the accepted names to the existing Substring and Exact alternations and to the JSON-in-string Skip test, without changing any quantifier, bound or value rule (rows 13 and 14); (5) adds unit, property and timing tests; (6) updates the JSDoc, type declaration comment and documentation; (7) records the change in `CHANGELOG.md`; and (8) closes GitHub issue #276. With both variables unset or empty, output is unchanged byte for byte.

The change ships in v1.4.2, which is unreleased, as a PATCH, a documented exception to AGENTS.md section 2.2 (Decision 4). Decisions are recorded in [PLAN.md](PLAN.md). References such as (Decision 3) or (row 13) point there. All decisions are locked.

Requirement 9 corrects one statement of the plan. PLAN.md Sections 3 and 8 describe masking as monotone: adding a word can only mask more. Probing the Current implementation with an added word shows that this holds for Member-only input and not in general. A Bare pair under a custom label runs to the next space, `&` or quote and can cover the text of a later label (`zq=pin= XXXX`), exactly as `key=pin= XXXX` does today. A label inside URL user info makes the label rules replace the URL rule, as it does today for built-in words. More than 1,000 JSON strings that hold a custom word use up the Candidate budget sooner. Requirement 9 states the guarantee that holds, and Requirement 13 documents the exceptions.

Not in scope (PLAN.md Sections 6 and 7):

- An `options.labels` parameter on `sanitize()`, a `Config.init()` option, a `DebugAndLog.init()` option and a setter (Decision 1, alternatives A, B and C).
- Caller-supplied regular expressions (alternative E) and names with characters outside `A-Z a-z 0-9 _ -`.
- Changing the built-in word lists, the Authorization-family rule or the URL user-info rule. Custom words feed neither of those two rules.
- A custom label that keeps a scheme word the way `Authorization` does (N3).
- Preventing over-masking by short or broad words (Section 4.1).
- The message string passed to `DebugAndLog`. Only the object argument is sanitized, as today.

## Glossary

- **Sanitize**: the `sanitize()` function in `src/lib/tools/utils.js`, exported as `tools.sanitize`. Requirements name it as the actor for every behavior of that function.
- **DebugAndLog**: the `DebugAndLog` class in `src/lib/tools/DebugAndLog.class.js`.
- **SanitizeLabels**: the new internal class in `src/lib/utils/SanitizeLabels.class.js`. It parses the Label variables, builds the pattern sources and issues the warning. It is not exported.
- **Implementation**, **Documentation**, **Type Declarations**, **Changelog Entry** and **Final Task**: the code, docs, `types/lib/tools/index.d.ts` changes, `CHANGELOG.md` entry and last task of `tasks.md` that this feature produces. **Tests** are the new and changed tests named in Requirement 11.
- **JSON text**: the string `JSON.stringify(obj)` that Sanitize scans, as today.
- **Label character**: one of `a-z`, `0-9`, `_` and `-`, case-insensitive.
- **Substring variable**: `CACHE_DATA_SANITIZE_LABELS`. **Exact variable**: `CACHE_DATA_SANITIZE_EXACT_LABELS`. Together, the **Label variables**.
- **Raw value**: the string in `process.env` for a Label variable, or `undefined` when it is not set.
- **Piece**: one item of a Raw value split on `,`. The **Position** of a Piece is its 1-based index among all Pieces of that Raw value, empty Pieces included.
- **Entry**: a Piece that is not empty after `String.prototype.trim()`.
- **Valid entry**: a trimmed Entry that matches `^[A-Za-z0-9_-]{1,64}$`.
- **Rejected entry**: an Entry that is not a Valid entry, or a Valid entry that is new (not a duplicate after lowercase folding) and would be the 51st accepted entry of its variable.
- **Custom substring word** and **Custom exact word**: a Valid entry that was accepted from the Substring variable or the Exact variable, folded to lowercase.
- **Setting**: the two lists of accepted words, as resolved for one call of Sanitize.
- **Built-in word**: a Substring word or an Exact word of the Current implementation: `key`, `secret`, `token`, `password`, `passwd`, `pwd`, `passphrase`, `credential`, `cookie`, `session`, `jwt` and `pass`, `pin`, `otp`.
- **Substring label**, **Exact label** and **Label**: as defined in the glossary of `../1-4-2-sanitize-does-not-mask-common-credential-labels/requirements.md`, with each Custom word added to the word list of its kind. A Substring label allows at most 256 Label characters before and after the word.
- **Member value**, **Bare pair**, **Secret array**, **Tail mode**, **Full mode** and **Full mask**: as defined in the glossary of `../1-4-2-sanitize-masks-only-part-of-a-secret-value/requirements.md`.
- **Candidate**, **Skip test** and **Candidate budget**: as defined in the glossary of `../1-4-2-sanitize-does-not-mask-a-secret-inside-a-json/requirements.md`.
- **Member-only input**: an object whose member names and string values hold no `=` and no `:`, so no Bare pair and no URL can occur in it.
- **Current implementation**: `sanitize()` as of `dev` at `0edc81c`, the commit PLAN.md was reviewed against.

## Requirements

### Requirement 1: Two environment variables read by Sanitize (rows 1 to 3, 6 and 7, Decisions 1 and 2)

**User Story:** As a developer, I want to name my own labels once, in my function's environment, so that every `sanitize()` call, including the ones `DebugAndLog` makes, masks values under them.

#### Acceptance Criteria

1. THE Sanitize SHALL read `CACHE_DATA_SANITIZE_LABELS` and `CACHE_DATA_SANITIZE_EXACT_LABELS` from `process.env` on every call, before it scans, and SHALL use that one Setting for the whole call, including every Candidate Level, every rescan and the Skip test.
2. WHEN a Label variable is set before the first call, THE Sanitize SHALL apply it from that first call. WHEN a Raw value changes, THE Sanitize SHALL apply the new value from the next call.
3. THE Substring variable SHALL add Custom substring words. THE Exact variable SHALL add Custom exact words.
4. THE Implementation SHALL NOT add an `options.labels` parameter, a `Config.init()` option, a `DebugAndLog.init()` method, a setter or any other way to set labels. The signature of `sanitize()` and every export SHALL stay as they are.
5. THE DebugAndLog SHALL apply the labels on its console path and on its Powertools path with no change to `src/lib/tools/DebugAndLog.class.js`.
6. THE Sanitize SHALL keep only the most recent resolved Setting, keyed on the pair of Raw values. WHEN both Raw values equal those of the previous call, THE Sanitize SHALL reuse the parsed lists and the built pattern sources, and SHALL NOT parse or build again.
   6.1. SEC-REQ-1.6-SEM-1023-1 [SECURITY: complete-comparison] THE Sanitize SHALL compare the Raw value of each Label variable with the remembered Raw value of that same variable separately, by strict equality.
   6.2. SEC-REQ-1.6-SEM-1023-2 [SECURITY: complete-comparison] THE Sanitize SHALL NOT compare a concatenation of the two Raw values with a remembered concatenation.

### Requirement 2: Parsing the Raw value (row 8, Section 6 item 2)

**User Story:** As a developer, I want a plain comma-separated list, so that I can write it in a template without quoting rules.

#### Acceptance Criteria

1. THE SanitizeLabels SHALL split a Raw value on `,`, trim each Piece, and ignore every Piece that is empty after trimming. An ignored empty Piece is not a Rejected entry and causes no warning.
2. THE SanitizeLabels SHALL accept an Entry only when it is a Valid entry, and SHALL fold an accepted Entry to lowercase, so `accountNumber` and `accountnumber` are the same word.
3. THE SanitizeLabels SHALL ignore a Valid entry that repeats an earlier accepted word of the same variable after lowercase folding. A repeat is neither accepted a second time nor Rejected.
4. THE SanitizeLabels SHALL accept at most 50 words per variable. WHEN 50 words are accepted, a further new Valid entry SHALL be a Rejected entry. Rejected entries do not count toward the 50.
5. WHEN a Raw value is `undefined`, empty, only whitespace and commas, or not a string, THE SanitizeLabels SHALL return no words and SHALL cause no warning.
6. THE SanitizeLabels SHALL reject an Entry that is longer than 64 characters, and an Entry that holds any character outside `A-Z a-z 0-9 _ -`, including a space inside the name, `.`, `*`, `?`, `\`, `/`, `(`, `)`, `[`, `{`, `|`, `=`, `:`, `"`, a newline, a NUL character and any non-ASCII character.
7. THE parsing function SHALL be a pure function of the Raw value that logs nothing and never throws, whatever the input.
   7.1. SEC-REQ-2.7-SEM-400-1 [SECURITY: bounded-processing] THE SanitizeLabels SHALL parse a Raw value in one pass whose cost is linear in the length of the Raw value, with no regular expression that backtracks without bound.
8. THE SanitizeLabels SHALL parse each variable on its own. An Entry rejected in one variable has no effect on the other.
9. THE SanitizeLabels SHALL accept a word that equals or contains a Built-in word, such as `key` or `mykey`. THE Sanitize SHALL then give the same output as when the word is absent.

### Requirement 3: Invalid entries are dropped and reported without their text (Section 4.1, Decision 3)

**User Story:** As an operator, I want a wrong entry to cost me only that entry, and I want to learn about it, without the log line quoting what I may have pasted by mistake.

#### Acceptance Criteria

1. WHEN an Entry is rejected, THE Sanitize SHALL drop it, SHALL apply every accepted word of both variables, and SHALL apply every Built-in word. A Rejected entry SHALL NOT turn off any other word.
2. WHEN a Raw value yields at least one Rejected entry, THE SanitizeLabels SHALL call `DebugAndLog.warn` once for that variable and that Raw value, and SHALL NOT call it again for the same variable and Raw value in the same process, however many times Sanitize runs.
3. THE warning SHALL name the variable, the number of Rejected entries and their Positions. WHEN there are more than 20 Rejected entries, THE warning SHALL list the first 20 Positions and the number of the rest.
4. THE warning SHALL NOT contain the text of any Entry, accepted or rejected, or any other part of the Raw value. For example, a Raw value of `apikey=EXAMPLE-value-0123456789,ok` SHALL produce a warning that names the variable, one Rejected entry and Position 1, and SHALL NOT contain `EXAMPLE`, `apikey` or `ok`.
5. THE SanitizeLabels SHALL call `DebugAndLog.warn` with a message string only and no object argument, so the warning does not call Sanitize again.
6. THE Sanitize SHALL NOT throw, and SHALL NOT return the error object `{"message":"Error sanitizing object"}`, because of the value of a Label variable. IF `DebugAndLog.warn` throws, THEN THE Sanitize SHALL swallow the error, SHALL log nothing about it and SHALL mask as if the warning had succeeded.
   6.1. SEC-REQ-3.6-SEM-636-1 [SECURITY: fail-safe-defaults] IF the Setting cannot be resolved for any reason, THEN THE Sanitize SHALL mask with every Built-in word and no Custom word.
   6.2. SEC-REQ-3.6-EC-209-1-2 [SECURITY: safe-error-messages] THE Sanitize SHALL NOT include a Raw value, an Entry or the message of an internal error in any error it throws or any error object it returns.
7. THE SanitizeLabels SHALL load `DebugAndLog` lazily, inside the warning path only, because `DebugAndLog.class.js` requires `./utils` and a top-level require would form a cycle. Loading `utils.js` first and loading `DebugAndLog` first SHALL both work.
8. WHEN a Raw value of `a b, ,x.y,ok` is read, THE SanitizeLabels SHALL accept `ok`, ignore the empty Piece at Position 2, and report two Rejected entries at Positions 1 and 3.

### Requirement 4: Custom substring words (row 1, Decision 2)

**User Story:** As a developer with a vendor header or a field of my own, I want a name I add to be matched like `key` is, so that its value is masked by the same rules.

#### Acceptance Criteria

1. THE Implementation SHALL add each Custom substring word, escaped, to the word list of the Substring label, matched anywhere in the label, case-insensitively, with at most 256 Label characters before and after the word.
2. WHEN a member name, Bare pair label or Secret array name is a Substring label that holds a Custom substring word, THE Sanitize SHALL produce the same output, in both modes, as it produces when that word is replaced by `key`.
3. WHEN `CACHE_DATA_SANITIZE_LABELS` is `x-acme-auth,accountNumber`, THE Sanitize SHALL mask `{ "x-acme-auth": "EXAMPLE-value-0123456789" }`, `{ "X-Acme-Auth": ... }`, `{ "x-acme-auth-id": ... }` and `{ accountNumber: ... }` giving `******6789` in Tail mode and `**********` in Full mode. It SHALL mask an `accountNumber` Secret array element by element, mask `{ accountNumber: 1234567890 }` as `9999999999` in Full mode, and mask `{ u: "/?x-acme-auth=EXAMPLE-value-0123456789&b=2" }` as `{ u: "/?x-acme-auth=******6789&b=2" }` in Tail mode.
4. WHEN `CACHE_DATA_SANITIZE_LABELS` is `x-acme-auth,accountNumber`, THE Sanitize SHALL leave `{ user: "jane", region: "us-east-1" }` unchanged.
5. WHEN a Custom substring word occurs in `authorization`, such as `auth`, THE Sanitize SHALL mask the whole value of an `Authorization` member, scheme word included, because the Substring label is tried first at the same position. THE Documentation SHALL state this as accepted over-masking (N2).

### Requirement 5: Custom exact words (rows 12 and 13, Decision 2)

**User Story:** As a developer with a short name that must not match inside longer names, I want an exact word, so that `acct` is masked and `spacct` is not.

#### Acceptance Criteria

1. THE Implementation SHALL add each Custom exact word, escaped, to the word list of the Exact label. THE Exact label rule SHALL keep its lookbehind boundary and SHALL NOT gain a quantifier.
2. WHEN a member name or Bare pair label is a Custom exact word in any letter case, THE Sanitize SHALL produce the same output, in both modes, as it produces under `key`, for a string value, a number value and a Secret array.
3. THE Sanitize SHALL treat as a boundary before a Custom exact word the same positions as for a Built-in exact word: the start of a JSON member name, the start of the JSON text, any character that is not a Label character, and a Label character that ends a JSON escape `\n`, `\r` or `\t`.
4. WHEN `CACHE_DATA_SANITIZE_EXACT_LABELS` is `acct`, THE Sanitize SHALL mask the values under `acct`, `ACCT` and `my.acct` and under a Bare pair `?acct=`, and SHALL leave unchanged the values under `spacct`, `acct_id` and `acctNumber`. The Documentation SHALL state that `.` is not a Label character, so `my.acct` is an exact match.
5. WHEN a Custom exact word is also a prefix of another Custom exact word, such as `pin` and `pins`, THE Sanitize SHALL match each only as a whole label.

### Requirement 6: The pattern keeps its shape and its linear-time property (row 9, Sections 4.1 and 4.2)

**User Story:** As an operator, I want a setting that I or a typo configured to be unable to change the pattern's structure or slow it down, so that a request-derived value cannot make my function slow.

#### Acceptance Criteria

1. THE Implementation SHALL place Custom words only inside the two existing alternations. The `{0,256}` bounds, the Exact label lookbehind, the value rules, the Authorization-family rule, the URL user-info rule and the flags SHALL stay as they are, and no quantifier SHALL be added.
2. THE Implementation SHALL escape every word for use in a regular expression, in addition to the allowlist of Requirement 2. A unit test SHALL pin that, for a Setting at the caps, removing the added words from the built source gives `SANITIZE_SECRET_PATTERN_SOURCE` exactly.
3. THE Implementation SHALL NOT splice Custom words into `SANITIZE_LABEL`, `SANITIZE_EXACT_LABEL` or the text that `SANITIZE_WORD_LIST_GROUP` reads (row 14). A Custom word that holds a digit or a hyphen, such as `x-acme-auth` or `acct2`, SHALL NOT stop `utils.js` from loading.
4. WHEN no word is accepted, THE Sanitize SHALL use a pattern source and a Skip test source equal, character for character, to those of the Current implementation.
5. THE Sanitize SHALL keep compiling its pattern per call, so no regular expression object with `lastIndex` state is shared between calls. Only source strings are kept between calls.
6. THE Implementation SHALL keep the 200,000-character limit, its order of checks, and the `{ message: "Input exceeds maximum allowed length" }` result as they are.

### Requirement 7: The JSON-in-string Skip test knows the Custom words (row 13, I1)

**User Story:** As a developer who logs an API Gateway `event.body`, I want a body that holds only my own label to be parsed and masked, so that the feature covers the main thing I log.

#### Acceptance Criteria

1. THE Implementation SHALL append every Custom word of both kinds, escaped, to the Skip test pattern as a literal, matched case-insensitively, and SHALL build the Skip test from the Setting of the call.
2. WHEN `CACHE_DATA_SANITIZE_LABELS` is `accountNumber`, THE Sanitize SHALL mask `{ body: JSON.stringify({ accountNumber: "EXAMPLE-value-0123456789", user: "jane" }) }` as `{ body: '{"accountNumber":"******6789","user":"jane"}' }` in Tail mode, and `**********` in Full mode.
3. WHEN `CACHE_DATA_SANITIZE_EXACT_LABELS` is `acct`, THE Sanitize SHALL mask `acct` inside a JSON string the same way.
4. THE Implementation SHALL keep the Candidate depth limit and the Candidate budget unchanged. A Candidate that passes the Skip test because of a Custom word SHALL use the budget as any other Candidate does.
5. WHEN no word is accepted, THE Skip test SHALL be the Skip test of the Current implementation.

### Requirement 8: Value rules, modes and the public surface are unchanged (Section 6 item 6, AGENTS.md 2.1)

**User Story:** As an existing user, I want nothing to change until I set a variable, so that upgrading is safe.

#### Acceptance Criteria

1. THE Sanitize SHALL mask a value under a Custom word by the member string, Number member, Bare pair, Secret array, Literal and escape rules, in the mode that `shouldMaskAll` selects for the call. DebugAndLog SHALL keep choosing Full mode when `DebugAndLog.isProduction()` is true and Tail mode otherwise.
2. WHEN both Label variables are unset or empty, or every Entry of both is rejected or ignored, THE Sanitize SHALL give, for every input and both modes, the same output as the Current implementation, byte for byte.
3. THE Implementation SHALL leave `obfuscate()`, the 200,000-character cap, the error object, the Candidate depth and budget, and the one-pass left-to-right replacement by position as they are.
4. THE Implementation SHALL add one file under `src/`, `src/lib/utils/SanitizeLabels.class.js`, marked `@private` and not exported from `src/index.js` or `src/lib/tools/index.js`. It SHALL add no other file under `src/`, no export, no option, no dependency, and no change to `package.json` or `package-lock.json`.
5. THE Implementation SHALL leave `src/lib/tools/DebugAndLog.class.js` unchanged.
6. IF an existing test fails because of this change, THEN THE Implementation SHALL stop and report the failing test to the user, and SHALL NOT edit the test to pass.

### Requirement 9: Custom labels never switch off a built-in rule (Section 4.1 "Fail-safe direction")

**User Story:** As a maintainer, I want a setting to be unable to make `sanitize()` print something it masks today, within the limits this document states, so that an opt-in feature is not a way to lose masking.

#### Acceptance Criteria

1. THE Sanitize SHALL apply every Built-in word, the Authorization-family rule and the URL user-info rule with a Setting of any content exactly as it applies them with none, except where criterion 3 says otherwise.
2. FOR Member-only input and any Setting, THE Sanitize SHALL NOT print, in either mode, more characters of any value than the Current implementation printed.
3. THE Sanitize MAY print more of a value than the Current implementation in three cases that already exist for Built-in words: (a) a Bare pair under a Label runs to the next space, `&` or quote, so it can cover a later Label and keep the tail of the covering value (`zq=pin= XXXX`); (b) in URL user info that holds a Label, the label rules replace the URL rule, so the part before the Label is printed (PLAN.md Section 3, Requirement 3 of `../1-4-2-sanitize-does-not-mask-the-password-in-a-url-s/requirements.md`); (c) more than 1,000 JSON strings in one call that pass the Skip test because of a Custom word use the Candidate budget sooner, so a later Candidate stays a string. THE Documentation SHALL state cases (b) and (c).
4. THE Implementation SHALL NOT write a Raw value, an Entry, a masked value or the input object to a log, an error message or a thrown error. The warning of Requirement 3 is the only output of this feature.
5. THE Tests, Documentation and Changelog Entry SHALL use made-up documentation values only, and SHALL contain no exploit steps.

### Requirement 10: Linear time with the caps (row 15, Section 8)

**User Story:** As an operator, I want `sanitize()` to stay fast with the longest allowed list, so that a request-derived value cannot make my function slow.

#### Acceptance Criteria

1. WHEN each existing hostile input of `test/utils/sanitize-performance-tests.jest.mjs` is doubled in size with both Label variables unset, THE Sanitize SHALL take less than four times as long. The existing cases SHALL NOT change.
2. THE Tests SHALL add timing cases with both Label variables at the caps, 50 words of 64 Label characters each, with the same doubling ratio of less than four, for: a long run of Label characters; a Custom word of 64 characters minus its last character, repeated; `&` plus a Custom word plus `=`, repeated; a long run of Label characters before a Custom word, repeated; a Custom exact word repeated with a Label character after it; and a body of many JSON strings that each hold a Custom word.
3. THE timing cases SHALL set the variables before the measured calls, SHALL restore `process.env` in `afterEach`, and SHALL keep every input under 200,000 characters of JSON text, asserted before timing.
4. THE `design.md` SHALL record one measurement of the Current implementation and of the Setting at the caps on the same hostile input of about 190,000 characters, on one machine, with the Node.js version.
5. WHEN a Setting is already resolved, THE per-call cost of this feature SHALL be two `process.env` reads and string comparisons. A unit test SHALL assert that repeated calls with unchanged Raw values parse and build once (Requirement 1, criterion 6).

### Requirement 11: Tests (AGENTS.md 2.3, `test-execution-monitoring.md`)

**User Story:** As a maintainer, I want tests that fail without the feature and pin its limits, so that a loosened allowlist or a lost fail-safe is caught.

#### Acceptance Criteria

1. THE Tests SHALL include unit tests for the parsing function in a new file `test/utils/sanitize-labels-parser-unit-tests.jest.mjs`: valid, empty, whitespace-only, trailing comma, empty Pieces, mixed case, duplicates, a 64-character and a 65-character Entry, the 50th and 51st word, every rejected character of Requirement 2, criterion 6, regular-expression metacharacters (`a.b`, `(a|b)`, `a{1,99999}`, `[a-z]`, `.*`, `(?<=x)`), a non-string input, and the example of Requirement 3, criterion 8.
2. THE Tests SHALL include unit tests, in the same file, for the warning: one call per distinct variable and Raw value, a new call for a changed Raw value, no entry text in the message (Requirement 3, criterion 4), more than 20 Positions, a message-only call, a throwing `DebugAndLog.warn`, and loading `utils.js` first and `DebugAndLog` first.
3. THE Tests SHALL include unit tests in a new file `test/utils/sanitize-custom-labels-unit-tests.jest.mjs` for Requirements 4, 5 and 7, with the examples named in their criteria: members, numbers, Secret arrays, Bare pairs, upper, lower and mixed case, a prefix and a suffix, both modes, the JSON-in-string case, and a Custom word that equals or contains a Built-in word.
4. THE Tests SHALL include a unit test that, for a Setting at the caps, the built pattern source with the added words removed equals `SANITIZE_SECRET_PATTERN_SOURCE`, and that no accepted word gives a source equal to it (Requirement 6, criteria 2 and 4).
5. THE Tests SHALL include unit tests for DebugAndLog: the console path in production (Full mode) and outside production (Tail mode), in `test/logging/debug-and-log-sanitize-integration-tests.jest.mjs`, and the Powertools path, in `test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs` or a new file beside it. Both SHALL set the variable before the first logged object.
6. THE Tests SHALL include, in a new file `test/utils/property/sanitize-custom-labels-property-tests.jest.mjs`, these properties, each with a `numRuns` of at least 100:
   - (P-a) with each Label variable unset, empty, whitespace and commas only, or holding only Rejected entries, the output equals the output with the variables deleted, for any input and both modes;
   - (P-b) for Member-only input and any accepted Setting, the number of visible characters of each value is not more than without the Setting, in both modes (Requirement 9, criterion 2);
   - (P-c) the output under `prefix + word + suffix` equals the output under `prefix + "key" + suffix` for a Custom substring word, for members, Bare pairs and arrays, in both modes;
   - (P-d) the output under a Custom exact word in any letter case equals the output under `key`, for members and Bare pairs, in both modes;
   - (P-e) a member or Bare pair whose name is a Custom exact word with a prefix or a suffix drawn from `[0-9_-]{1,4}` is left unchanged.
7. THE property generators SHALL be safe by construction:
   - A generated Entry for a Valid-entry property SHALL be built from the allowlist alphabet, with length 2 to 64 and at least two adjacent letters, so it cannot occur in a `neighborKey` of `test/utils/property/sanitize-property-tests.jest.mjs` (no two adjacent letters).
   - A generated Entry for a rejection property SHALL be built to hold at least one character outside the allowlist, or to be longer than 64 characters.
   - A Custom exact word for (P-e) SHALL be drawn from letters that occur in no Built-in word and not in `authorization` (for example `[bfgmqvx]`), so no Substring word and no Authorization-family name can form.
   - THE Tests SHALL NOT filter a generator by the predicate a property asserts, SHALL NOT pass a `seed` option to `fc.assert`, and SHALL include premise tests for the two lemmas above.
8. EVERY test that sets a Label variable SHALL save `process.env` before the test and restore it in `afterEach`, delete a variable that was unset, call `jest.restoreAllMocks()`, and reset the state of SanitizeLabels that a test changed. No test SHALL leave a Label variable set for another test.
9. No test SHALL start a child process, call `npm test` or call AWS. A new test file SHALL carry a header comment with purpose, setup, teardown and related tests.
10. WHEN the new tests run before the code change, THE Tests SHALL fail for at least one case of each of Requirements 1 to 5 and 7. WHEN they run after it, THE Tests SHALL pass.

### Requirement 12: JSDoc, type declaration and documentation (row 11, Section 4.2 "Documentation")

**User Story:** As a developer, I want the documentation to say how to add labels, what is accepted, and what stays unmasked, so that I do not read the feature as full coverage.

#### Acceptance Criteria

1. THE JSDoc of `sanitize()` in `src/lib/tools/utils.js` SHALL describe the two variables, the allowed characters and lowercase folding, the limits (50 words of 1 to 64 characters per variable), that an invalid entry is dropped with a warning that omits its text, and that nothing changes when they are unset. It SHALL keep every `@param` name as it is.
2. THE Type Declarations SHALL carry JSDoc for `sanitize()` that matches criterion 1. The signature SHALL stay unchanged and `npm run test:types` SHALL pass.
3. THE Documentation `docs/features/tools/README.md`, section "Sanitize and Obfuscate functions", SHALL gain a subsection for the two variables with: when to use each; the substring and exact meanings, with `x-acme-auth` and `accountNumber` for the first and `acct` for the second, using the outputs of Requirements 4 and 5; the allowed characters, case folding and limits; the invalid-entry behavior and the warning; a Lambda `Environment.Variables` example; and that the list is read on every call, so it applies from cold start to every `sanitize()` call, to `DebugAndLog` and to the Powertools path.
4. THE Documentation SHALL reword the sentence at `docs/features/tools/README.md:295` ("`sanitize()` does not read the environment") to say that `sanitize()` does not choose the mode from the environment but does read the two label variables.
5. THE Documentation SHALL add one sentence to the DebugAndLog section of `docs/features/tools/README.md` (near line 461) that points to the new subsection.
6. THE Documentation `docs/01-advanced-implementation-for-web-service/configuration-options.md` SHALL list the two variables in its "Environment Variables" block.
7. THE Documentation SHALL state: set the same list in every stage, because a list set only in `PROD` makes `TEST` print the tails of those values; `sanitize()` remains a last resort that can miss sensitive data; `DEV` and `TEST` print the last few characters and production none; a short or broad word, such as `id`, masks many non-secret values; Lambda caps all environment variables of a function at 4 KB in aggregate, so on Lambda that quota binds before the 50-word caps; and the exceptions of Requirement 9, criterion 3, cases (b) and (c), and Requirement 4, criterion 5.
8. THE documentation tests under `test/documentation/` and `node scripts/audit-documentation.mjs` SHALL pass.

### Requirement 13: CHANGELOG (Decision 4, Section 6 item 9)

**User Story:** As a developer who upgrades, I want to know the two variables exist and that they change nothing until set, so that I can adopt them when I need them.

#### Acceptance Criteria

1. THE Final Task SHALL repeat the version lookup in `.kiro/steering/changelog-convention-package.md`.
2. IF the `## v1.4.2` heading of `CHANGELOG.md` carries a date, or `package.json` is no longer 1.4.2, THEN THE Final Task SHALL stop and ask the user.
3. THE Changelog Entry SHALL be one new entry under `### Added` in `## v1.4.2 (unreleased)`, after the existing entry of that section, in the format `- **Title** - Description. [Spec: ...](...) addresses [#276](...)`.
4. THE Changelog Entry SHALL name both variables and say which kind of match each adds, give the allowed characters, the lowercase folding and the limits (50 entries of 1 to 64 characters per variable), say that an invalid entry is dropped and logged as a warning without the entry text, and say that with both unset nothing changes.
5. THE Changelog Entry SHALL say to set the same list in every stage.
6. THE Changelog Entry SHALL link `[Spec: 1-4-2-sanitize-let-an-application-add-its-own-label](.kiro/specs/1-4-2-sanitize-let-an-application-add-its-own-label/)` followed by `addresses [#276](https://github.com/63klabs/cache-data/issues/276)`, with the issues URL taken from `bugs.url` in `package.json`.
7. THE Changelog Entry SHALL carry the sub-bullet "This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do."
8. THE Changelog Entry SHALL contain no exploit steps.
9. THE Implementation SHALL leave every other heading, dated section, intro text and existing entry of `CHANGELOG.md` unchanged.

### Requirement 14: Close GitHub issue #276

**User Story:** As the maintainer, I want issue #276 closed with a note that names the release, so that the reporter and watchers know where the feature ships.

#### Acceptance Criteria

1. THE Final Task SHALL close the issue only after the Changelog Entry is written and every criterion of Requirement 15 passes.
2. THE Final Task SHALL close the issue with `gh issue close 276 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`, naming the repository explicitly because the `origin` remote is CodeCommit and the GitHub remote is `github`.
3. THE comment on the issue SHALL be exactly `Addressed in v1.4.2`.
4. BEFORE closing, THE Final Task SHALL check with `gh issue view 276 --repo 63Klabs/cache-data --json state,title` that the issue is open and that its title is "sanitize(): let an application add its own label names to mask".
5. IF the issue is already closed, or its title differs, THEN THE Final Task SHALL NOT comment or close, and SHALL report the state to the user.
6. IF `gh` is not installed, not authenticated, or the command fails, THEN THE Final Task SHALL stop and report the error to the user, and SHALL NOT retry through another tool or API.
7. THE Final Task SHALL NOT close, comment on or edit any other issue.

### Requirement 15: Validation

**User Story:** As a maintainer, I want the full suite to pass before this change is committed, so that the npm publish pipeline is not blocked.

#### Acceptance Criteria

1. WHEN the change is complete, THE Implementation SHALL pass `npm test` with exit code 0, with both Label variables unset in the shell.
2. WHEN the change is complete, THE Implementation SHALL pass `npm run test:types`.
3. WHEN a new or changed test file is run alone with `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`, THE test file SHALL pass.
4. WHEN `test/utils/property/sanitize-custom-labels-property-tests.jest.mjs` and the existing `test/utils/property/sanitize-property-tests.jest.mjs` run under three different `FC_SEED` values, they SHALL pass each time.
5. WHEN a test run ends, THE Implementation SHALL leave no Jest process running (`ps aux | grep -E "jest" | grep -v grep`).
6. WHEN the change is complete, THE Implementation SHALL show changes in `git status` only in `src/lib/tools/utils.js`, `src/lib/utils/SanitizeLabels.class.js`, `types/lib/tools/index.d.ts`, `test/utils/sanitize-labels-parser-unit-tests.jest.mjs`, `test/utils/sanitize-custom-labels-unit-tests.jest.mjs`, `test/utils/property/sanitize-custom-labels-property-tests.jest.mjs`, `test/utils/sanitize-performance-tests.jest.mjs`, `test/logging/debug-and-log-sanitize-integration-tests.jest.mjs`, `test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs` or a new file beside it, `docs/features/tools/README.md`, `docs/01-advanced-implementation-for-web-service/configuration-options.md`, `CHANGELOG.md` and this spec directory.

## Traceability

| Requirement | Plan decisions and findings |
|-------------|-----------------------------|
| 1 Two environment variables | Decisions 1 and 2, rows 1 to 3, 6 and 7, Section 6 item 1, alternatives A to C |
| 2 Parsing | Row 8, row 16, Section 6 item 2, Section 4.2 "Interaction with built-ins" |
| 3 Invalid entries and the warning | Decision 3, Section 4.1 "Data exposure through the warning", Section 4.2 "Where the code goes", I3, Section 6 item 3 |
| 4 Custom substring words | Decision 2, Section 6 item 4, N2 |
| 5 Custom exact words | Decision 2, rows 12, Section 5 ("Exact" means the whole run), Section 6 item 4 |
| 6 Pattern shape and linear time | Rows 8, 9, 14 and 15, Section 4.1 "Injection" and "ReDoS", alternatives D and E |
| 7 Skip test | Row 13, I1, Section 6 item 5 |
| 8 Unchanged surface | Decision 1, Section 4.2 "Backward compatibility", Section 6 item 6, AGENTS.md 2.1 |
| 9 Never switch off a built-in rule | Section 4.1 "Fail-safe direction", I2; corrects the monotone statement of Sections 3 and 8 (Introduction) |
| 10 Linear time with the caps | Rows 9 and 15, Section 4.2 "Tests", Section 8 |
| 11 Tests | Section 4.2 "Tests", row 10, I2, Section 8 |
| 12 JSDoc, types, docs | Row 11, Section 4.2 "Documentation", Section 4.3 "Stages" and "Quotas", Section 6 item 8 |
| 13 CHANGELOG | Decision 4, Section 6 item 9 |
| 14 Close #276 | Convention of the other 1-4-2 sanitize specs. Not in PLAN.md |
| 15 Validation | Sections 4.2 and 8 |
| Not in scope | Decision 1 (alternatives A to C), alternative E, N3, Section 4.1 "Over-masking" |

<!-- spec-it-safe:reviewed v1
Requirements already hardened by Specification Hardening Engine, as hashes of their text.
A re-run hardens only requirements whose hash is missing here.
76f6b18e17ad d7c26657545c 4c6f410720b7 5b5c4a56722e dfaa28b070ac bbd0ba2090f2 6005cd98fc1a dbc5e434d56e
8980a47d8061 23cc627fcd32 1d7417262f2f f8dcaf68025f 49a3ef9dcb19 f71aa439951c a6c49dcaaaa7 b8ec7b6d4241
87449445e19d a05cf0c9b493 47dbbab4b723 d69bb793c4f6 f8feec6fa687 f7aee9b4df9d 95528fc085c7 d816e3159258
beef68c54ba5 6c809ee031b1 26d84e16bfee a58fa6f7b6e0 7bea96c0fcb6 e6f8de7ce3e0 1c4aa3c50e77 64ddfc97ea9e
ec9e091549cc 0c08451633e9 c0fef9590090 be02cb6c1b2e c3e0047dded1 4362472c3dbb ad3e78d6a781 cd7f79234729
a0f3740212a6 2eb33c076c44 e8eceaa3d2f5 e27274e86ec7 e328182cb1fb fb05fac9766f e32a932b249f 95f44dd707e2
faf4e9c836e9 4c808da0a548 ef8c5df35250 bfb2bc500be9 a111f1f104d3 29ef4653aeb0 5703cc4e7f5d b03d6177f671
7aec2f4348cc da76a0a36a29 dca74f483b47 6fdc6054273c 2de6b98ca437 9f0052e70c71 ac2e69f2c115 cf05f4fbf303
0ea989c390e7 e70c2334bf68 583f8618aa8f 1d44cc3a32f1 dca777671a03 f241c23b52e5 cbd2e5c688a3 8ee9109c5ed8
b165ad7bc4f6 59bf4b43850d a0e1f7611c2d 9f8c3bd36048 dc680c640627 bfb2539003fc 7c06bf8ba0ae fe8a7db385b9
-->
