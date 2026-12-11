# Requirements Document

## Introduction

`sanitize()` in `src/lib/tools/utils.js` finds a secret by its label: an object key, or the name in a `label=value` or `label:value` pair. A password in the user-info part of a URL, such as `postgres://app:EXAMPLE-pw@db.example.com:5432/app`, has no label. A URL under a key such as `databaseUrl` or `endpoint` therefore reaches CloudWatch Logs in full, in both modes (ISSUE.md, PLAN.md Section 2, rows 1 to 3). The package does this itself: `ApiRequest` logs `toObject()` with `DebugAndLog.error()`, which is written in production, and a `uri` with user info keeps the password (row 4).

This feature (1) adds a URL user-info rule to the one-pass pattern for any `scheme://` URL; (2) masks the whole user info, user name and password, as one value with the existing value rules and mode; (3) keeps today's output where a label rule already masks part of the URL; (4) adds unit, property and timing tests, a frozen oracle of the current implementation and one premise test; (5) updates the JSDoc, type declaration and documentation; (6) records the change in `CHANGELOG.md`; and (7) closes GitHub issue #277. The label rules, value rules, Tail and Full modes, `obfuscate()`, the 200,000-character cap and the error objects are reused unchanged.

The change ships in v1.4.2, which is unreleased, as a PATCH, a documented exception to AGENTS.md section 2.2 (Decision 4). Decisions are recorded in [PLAN.md](PLAN.md). References such as (Decision 3) or (row 9) point there. All decisions are locked.

Requirement 3 states the precedence span of Decision 3 as starting at the first character of the scheme, not at the first character of the user info. PLAN.md Section 4.2 assumes that a label in the scheme is always taken first. That holds for `tokenstore://`, but not when the label starts after a `+` or `.` inside the scheme: the Current implementation gives `foo+token:******st/x` for `foo+token://u:EXAMPLEpw@host/x`, and applying the URL rule there would print the last 4 characters of the password in Tail mode. Starting the span at the scheme keeps Decision 3's rule that no URL shows more than it does today.

Not in scope (PLAN.md Sections 5 and 7):

- AWS X-Ray metadata and `xRaySegment.http.url`, which carry the full URL (row 15, S1, Decision 5).
- A redirect `Location` in a debug message string (N1). Message strings passed to `DebugAndLog` are not sanitized, as today.
- URLs with no `scheme://`, such as `//u:p@h`, `u:p@h` and `git@host:org/repo`, and credentials in a URL path or fragment (N2).
- Labelled values inside JSON held in a string value, such as API Gateway `event.body` (N3, [#273](https://github.com/63Klabs/cache-data/issues/273)). URLs inside such strings are masked by this feature.

## Glossary

- **Sanitize**: the `sanitize()` function in `src/lib/tools/utils.js`, exported as `tools.sanitize`. Requirements name it as the actor for every behavior of that function.
- **DebugAndLog**: the `DebugAndLog` class in `src/lib/tools/DebugAndLog.class.js`.
- **Implementation**, **Documentation**, **Type Declarations**, **Changelog Entry** and **Final Task**: the code, docs, `types/lib/tools/index.d.ts` changes, `CHANGELOG.md` entry and last task of `tasks.md` that this feature produces. **Tests** are the new and changed tests named in Requirement 9.
- **JSON text**: the string `JSON.stringify(obj)` that Sanitize scans, as today.
- **Scheme character**: one of `a-z`, `0-9`, `+`, `.` and `-`, case-insensitive (RFC 3986).
- **Scheme**: a letter followed by 0 to 31 Scheme characters, so 1 to 32 characters in all, case-insensitive, whose first character does not follow a Scheme character in the JSON text.
- **User-info character**: any character except `/`, `?`, `#`, `"`, `\` and whitespace (as matched by `\s`), or a JSON escape pair `\` followed by any character except `n`, `r`, `t` and `"`. An escape pair counts as one unit.
- **User info**: the run of User-info characters that follows `<Scheme>://` and ends just before the last `@` in that run. The run may contain `:` and `@`.
- **Credentialed URL**: text of the form `<Scheme>://<User info>@` in the JSON text. The text after the `@` (host, port, path, query and fragment) is not part of the match.
- **URL span**: the text of a Credentialed URL from the first character of its Scheme to the `@` that ends its User info.
- **Label rules**: the label alternative (Substring label or Exact label, then a member, number, secret array or Bare pair) and the Authorization-family alternative of the Current implementation.
- **Label, Member value, Bare pair, Secret array, Value text, Tail mode, Full mode** and **Full mask**: as defined in the glossaries of `../1-4-2-sanitize-masks-only-part-of-a-secret-value/requirements.md` and `../1-4-2-sanitize-does-not-mask-common-credential-labels/requirements.md`.
- **Member string rule**: `maskStringValue()` in `src/lib/tools/utils.js`: `obfuscate()` with the partial-escape guard in Tail mode, the Full mask in Full mode.
- **Current implementation**: `sanitize()` as of `main` at `1e531ef`, the commit PLAN.md was reviewed against.
- **Frozen oracle**: a copy of the Current implementation in a new file under `test/helpers/`, used only by tests.

## Requirements

### Requirement 1: URL user-info rule (rows 7, 8 and 12, Decision 2)

**User Story:** As a developer who logs configuration, connection objects or errors that quote a URL, I want the credentials in a URL's user info masked, so that a database or API password does not reach CloudWatch Logs under a key that holds no label.

#### Acceptance Criteria

1. THE Implementation SHALL add a URL user-info alternative to `SANITIZE_SECRET_PATTERN_SOURCE`, tried after the Label rules at the same position, that matches a Credentialed URL in the JSON text.
2. THE Sanitize SHALL match a Credentialed URL in any string value, whatever its key, including free text that holds the URL among other words.
3. THE Sanitize SHALL match any Scheme, including `https`, `postgres`, `postgresql`, `mongodb+srv`, `redis`, `rediss`, `amqps` and an upper-case scheme such as `HTTPS`, with no fixed scheme list.
4. WHEN a Scheme is written after other text with no Scheme character between them, such as `jdbc:postgresql://`, THE Sanitize SHALL match the Credentialed URL starting at the Scheme that follows the `:`.
5. WHEN a Credentialed URL follows a JSON escape `\n`, `\r` or `\t` in the JSON text, THE Sanitize SHALL mask its User info.
6. THE Sanitize SHALL end the User info at the last `@` before the first `/`, `?`, `#`, `"`, whitespace or JSON escape `\n`, `\r`, `\t` or `\"` that follows `://`, so `https://u:p@ss@host/x` has the User info `u:p@ss` and the host `host`.
7. THE Sanitize SHALL leave unchanged text whose authority has no `@`, such as `https://host/a@b`, `https://example.com/?next=mailto:a@b` and `https://example.com`.
8. THE Sanitize SHALL leave unchanged a Scheme longer than 32 characters, and text with no `://`.
9. THE Implementation SHALL consume JSON escape pairs inside the User info as units, so a match never ends inside an escape sequence.

### Requirement 2: What is masked (Decisions 1 and 6, rows 8 and 11)

**User Story:** As an operator, I want the whole user info hidden, so that a password, or a token used as the user name, is not printed, while the host, port and path stay readable for debugging.

#### Acceptance Criteria

1. WHEN the User info of a Credentialed URL is not empty, THE Sanitize SHALL replace it with the output of the Member string rule for the User info as one value, in the selected mode.
2. THE Sanitize SHALL copy unchanged the Scheme, `://`, the `@` that ends the User info, and the host, port, path, query and fragment that follow it.
3. THE Sanitize SHALL give `postgres://**********@db.example.com:5432/app` in Full mode and `postgres://******E-pw@db.example.com:5432/app` in Tail mode for `postgres://app:EXAMPLE-pw@db.example.com:5432/app`.
4. THE Sanitize SHALL mask a User info that holds no `:`, such as the token in `https://ghp_EXAMPLE123456@github.com/o/r.git`, and a User info that ends in `:`, such as `user:` in `https://user:@host/`.
5. THE Sanitize SHALL mask a User info that holds `:` in the password, a percent-encoded character such as `%40`, or an unencoded `@`, as one value up to the last `@`.
6. WHEN the User info is empty, as in `https://@host/`, THE Sanitize SHALL leave the URL unchanged.
7. WHEN one string value holds several Credentialed URLs, THE Sanitize SHALL mask the User info of each.
8. WHEN a Credentialed URL is followed by a labelled query pair, such as `https://jane:EXAMPLE-pass@api.example.com/v1?token=EXAMPLE-value-0123456789`, THE Sanitize SHALL mask both the User info and the query value.
9. THE Sanitize SHALL mask, as accepted over-masking, the text `example.com,a` in `https://example.com,a@b.com`.

### Requirement 3: Precedence of the label rules (rows 9 and 10, Decision 3)

**User Story:** As a maintainer, I want URLs that a label rule already masks to keep their output, so that this change masks more and never shows more of a credential than the Current implementation.

#### Acceptance Criteria

1. WHEN a URL is the value of a member whose key is a Label, such as `{ tokenUrl: "https://u:EXAMPLEpw@h/" }`, THE Sanitize SHALL mask the whole value by the member string rule, as the Current implementation does (`******w@h/` in Tail mode).
2. WHEN a match of the Label rules would start at or after the first character of a URL span and before the `@` that ends it, THE Sanitize SHALL NOT apply the URL user-info rule to that Credentialed URL, and the Label rules SHALL mask it as the Current implementation does.
3. THE Sanitize SHALL give, in Tail mode, `https://apikey:******path` for `https://apikey:EXAMPLEsecret@api.example.com/v1/path`, `https://x-access-token:******.git` for `https://x-access-token:ghp_EXAMPLE123@github.com/o/r.git`, `https://u:x&key=********/p` for `https://u:x&key=v@host/p`, `tokenstore:******st/x` for `tokenstore://u:EXAMPLEpw@host/x` and `foo+token:******st/x` for `foo+token://u:EXAMPLEpw@host/x`, and in Full mode the output of the Current implementation for each.
4. THE Sanitize SHALL NOT mask any character twice, and SHALL NOT scan a masked replacement again.
5. THE Implementation SHALL limit the precedence check to the URL span, so the check reads each character of the JSON text a bounded number of times.

### Requirement 4: JSON escapes and JSON held in a string (row 13, Section 4.2 "Escapes")

**User Story:** As a developer who logs a request event, I want a URL inside `event.body` masked like any other URL, without false matches that run across the members of that body.

#### Acceptance Criteria

1. WHEN a string value holds JSON text with a Credentialed URL in one of its strings, such as `JSON.stringify({ db: "postgres://u:EXAMPLEpw@h/x" })`, THE Sanitize SHALL mask the User info.
2. THE Sanitize SHALL end the User info at a JSON escape `\"`, so `\"url\":\"https://example.com\",\"email\":\"a@b.com\"` inside a string value is left unchanged.
3. THE Sanitize SHALL leave unchanged, as a documented gap, a URL whose User info holds a literal `"`, which RFC 3986 requires to be percent-encoded.
4. WHEN the kept tail in Tail mode would start inside a JSON escape sequence of the User info, THE Sanitize SHALL apply the partial-escape guard of the Member string rule, so the result parses as JSON.

### Requirement 5: Value rules, modes and the public surface are unchanged (Section 6, AGENTS.md 2.1)

**User Story:** As an existing user, I want every output that this document does not name to stay as it was, so that upgrading changes only how URL user info is masked.

#### Acceptance Criteria

1. THE Implementation SHALL reuse unchanged the Label rules, the member string, number, Bare pair, secret array, Literal and escape rules, the Tail and Full modes, the Full mask, the 200,000-character cap, the message `{"message":"Input exceeds maximum allowed length"}` and the error object `{"message":"Error sanitizing object"}`.
2. THE Implementation SHALL leave `obfuscate()`, its signature, defaults and output unchanged.
3. THE Implementation SHALL keep the name, export path and parameters of `sanitize()` unchanged, and SHALL add no export, class, option, environment variable, file under `src/` or dependency.
4. THE Implementation SHALL leave `src/lib/tools/DebugAndLog.class.js`, `src/lib/tools/ApiRequest.class.js`, `package.json` and `package-lock.json` unchanged.
5. THE Sanitize SHALL keep replacing each match in one left-to-right pass at the position where it was matched, and SHALL NOT pass a masked value to `String.replace()`.
6. THE Sanitize SHALL produce, for JSON text that holds no Credentialed URL, the same output as the Current implementation.
7. IF an existing test fails because of this change, THEN THE Implementation SHALL stop and report the failing test to the user, and SHALL NOT edit the test to pass.

### Requirement 6: Linear time (row 12, Section 4.1 "ReDoS")

**User Story:** As an operator, I want `sanitize()` to stay fast on hostile input with the new rule, so that a request-derived value cannot make my function slow.

#### Acceptance Criteria

1. THE Implementation SHALL write the URL user-info alternative with bounded Scheme repetition, disjoint alternatives in the User-info repetition, no nested quantifier with overlapping alternatives, and a lookbehind that allows one start per Scheme.
2. WHEN each hostile input of `test/utils/sanitize-performance-tests.jest.mjs` is doubled in size, THE Sanitize SHALL take less than `MAX_RATIO` (4) times as long.
3. THE Implementation SHALL add timing cases, each asserted with the same doubling ratio, for: a long run with no `@` after `a://`, a run of `:`, a run of `@`, a run of JSON backslash pairs, a long letter run before `://`, `a://x` repeated, `a://key:` repeated, and `a://apikey:` followed by a long run, repeated (the precedence shape).
4. THE Implementation SHALL record in `design.md` one measurement of the Current implementation and the new pattern on the same hostile input of about 180,000 characters.

### Requirement 7: Security considerations (Section 4.1)

**User Story:** As a maintainer, I want this change to mask more and never less, and I want users told what earlier versions may have written.

#### Acceptance Criteria

1. THE Sanitize SHALL NOT print, for any input, more characters of any User info or labelled value than the Current implementation printed.
2. THE Implementation SHALL NOT write a value, a mask or the input object to a log, an error message or a thrown error.
3. THE Tests, Documentation and Changelog Entry SHALL use made-up documentation values only, and SHALL contain no exploit steps.
4. THE Documentation SHALL state that `sanitize()` is a last resort that can miss sensitive data, that `DEV` and `TEST` stages print the last few characters of the User info, which come from the password when there is one, and that production shows none.

### Requirement 8: The package's own `ApiRequest` log path (row 4, I3)

**User Story:** As a developer whose `ApiRequest` fails in production, I want the error log line to hide the credentials in the request URI.

#### Acceptance Criteria

1. WHEN `sanitize()` is given `new ApiRequest({ uri: "https://jane:EXAMPLEpw@api.example.com/v1/x" }).toObject()`, THE Sanitize SHALL mask the User info of `request.uri` and leave its host and path unchanged, in both modes.
2. THE Tests SHALL pin criterion 1 without a network call.

### Requirement 9: Tests (AGENTS.md 2.3, `test-execution-monitoring.md`)

**User Story:** As a maintainer, I want tests that fail on the Current implementation and pin the new rule, so that a widened or narrowed match is caught.

#### Acceptance Criteria

1. THE Tests SHALL include a new file `test/utils/sanitize-url-userinfo-unit-tests.jest.mjs` with unit tests, in both modes, for every example in Requirements 1 to 4 and Requirement 8.
2. THE Tests SHALL include a new file `test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs` with the properties of criteria 3 to 5.
3. THE Tests SHALL include an equivalence property: for a generated Scheme, User info, host and path, the masked User info inside the URL equals the value `sanitize({ key: userInfo }, options).key` for the same mode, and every character outside the User info is unchanged. The Scheme, User info, host and path generators SHALL alternate digits and single letters, as `neighborKey` does, so no Label can form and no Label rule can match. The User info generator SHALL be able to draw `:`, `%` and `@`, and the host and path generators SHALL NOT draw `@`.
4. THE Tests SHALL include a boundary property: text built so that `://` cannot occur is unchanged, and a URL whose authority is built with no `@` is unchanged. Both SHALL be built safe by construction.
5. THE Tests SHALL include a precedence property: a Credentialed URL whose URL span holds a generated Label pair, in the Scheme or in the User info, gives the same output as the Frozen oracle, in both modes.
6. THE Frozen oracle SHALL be a copy of `sanitize()` and its helpers from `src/lib/tools/utils.js` at `1e531ef`, with a header comment that names the commit and states that it must not change and that `src/` must not import it, in the same way as `test/helpers/sanitize-v1-4-1.mjs`.
7. THE Tests SHALL include, in `test/utils/property/sanitize-property-tests.jest.mjs`, a premise test that `neighborValue` cannot produce a string that contains `:`, so property P5 cannot draw a URL (row 14, I1).
8. THE property tests SHALL use a `numRuns` of at least 100, SHALL NOT pass a `seed` option to `fc.assert`, and SHALL NOT filter a generator on a predicate that the property asserts.
9. No test SHALL start a child process, call `npm test` or call AWS.
10. A new test file SHALL carry a header comment with purpose, setup, teardown and related tests.
11. WHEN the new tests run against the Current implementation, THE Tests SHALL fail for at least one case of each of Requirements 1, 2, 4 and 8.
12. WHEN the new tests run after the code change, THE Tests SHALL pass.

### Requirement 10: JSDoc, type declarations and documentation (Section 4.2 "Documentation")

**User Story:** As a developer, I want the documentation to say which URLs are masked and which are not, so that I do not read the new rule as full URL coverage.

#### Acceptance Criteria

1. THE JSDoc of `sanitize()` in `src/lib/tools/utils.js` SHALL describe the URL user-info rule: any `scheme://` URL in a string value, the whole user info masked as one value up to the last `@` before the host, the selected mode, and the precedence of the label rules when the scheme or user info holds a listed label pair.
2. THE JSDoc SHALL remove the statement that a password in a URL such as `https://user:pass@host` is not masked, and SHALL list what is still not masked: URLs with no `scheme://`, a user info that holds a literal `"`, credentials in a path or fragment, and labelled values in JSON held inside a string value.
3. THE Type Declarations SHALL carry JSDoc for `sanitize()` that matches criteria 1 and 2. The signature SHALL stay unchanged.
4. THE Documentation `docs/features/tools/README.md`, section "Sanitize and Obfuscate functions", SHALL add a bullet for URL user info and SHALL update the warning so it states what criterion 2 lists.
5. THE Documentation SHALL narrow the statement that JSON held inside a string is not masked: URLs inside such a string are masked, labelled values are not.
6. THE Documentation SHALL add a URL to the examples of that section, with output that the code produces in both modes.
7. THE Documentation note in section "sanitize() Function" SHALL no longer list URL user info as not masked.
8. THE Documentation SHALL state that the database user name in a URL is masked in every environment, and SHALL include the statements of Requirement 7, criterion 4.
9. THE documentation tests under `test/documentation/` and `node scripts/audit-documentation.mjs` SHALL pass.

### Requirement 11: CHANGELOG (Decision 4, Section 6 item 6)

**User Story:** As a developer who upgrades, I want to know that URL user info is now masked and that earlier logs may hold these passwords, so that I can update log queries and decide whether to rotate.

#### Acceptance Criteria

1. THE Final Task SHALL repeat the version lookup in `.kiro/steering/changelog-convention-package.md`.
2. IF the `## v1.4.2` heading of `CHANGELOG.md` carries a date, or `package.json` is no longer 1.4.2, THEN THE Final Task SHALL stop and ask the user.
3. THE Changelog Entry SHALL be one new entry under `### Security` in `## v1.4.2 (unreleased)`, after the existing `sanitize()` entries, in the format `- **Title** - Description. [Spec: ...](...) addresses [#277](...)`.
4. THE Changelog Entry SHALL state that the user info of a `scheme://` URL in any string value, user name and password, is now masked up to the last `@`, in the same mode as a labelled secret, and that URLs a label rule already masks keep their output.
5. THE Changelog Entry SHALL state that more values are masked in every environment, including database user names in URLs, so log queries that match them need updating.
6. THE Changelog Entry SHALL state "Affects v1.0.18 through v1.4.1" and that logs written by those versions may hold such passwords.
7. THE Changelog Entry SHALL link `[Spec: 1-4-2-sanitize-does-not-mask-the-password-in-a-url-s](.kiro/specs/1-4-2-sanitize-does-not-mask-the-password-in-a-url-s/)` followed by `addresses [#277](https://github.com/63klabs/cache-data/issues/277)`, with the issues URL taken from `bugs.url` in `package.json`.
8. THE Changelog Entry SHALL carry the sub-bullet "This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do."
9. THE Changelog Entry SHALL contain no exploit steps.
10. THE Implementation SHALL leave every other heading, dated section, intro text and existing entry of `CHANGELOG.md` unchanged.

### Requirement 12: Validation

**User Story:** As a maintainer, I want the full suite to pass before this change is committed, so that the npm publish pipeline is not blocked.

#### Acceptance Criteria

1. WHEN the change is complete, THE Implementation SHALL pass `npm test` with exit code 0.
2. WHEN the change is complete, THE Implementation SHALL pass `npm run test:types`.
3. WHEN a new or changed test file is run alone with `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`, THE test file SHALL pass.
4. WHEN the property tests of Requirement 9 and the existing files `test/utils/property/sanitize-property-tests.jest.mjs` and `test/utils/property/sanitize-credential-labels-property-tests.jest.mjs` run under three different `FC_SEED` values, they SHALL pass each time.
5. WHEN a test run ends, THE Implementation SHALL leave no Jest process running (`ps aux | grep -E "jest" | grep -v grep`).
6. WHEN the change is complete, THE Implementation SHALL show changes in `git status` only in `src/lib/tools/utils.js`, `types/lib/tools/index.d.ts`, `docs/features/tools/README.md`, `CHANGELOG.md`, `test/utils/sanitize-performance-tests.jest.mjs`, `test/utils/property/sanitize-property-tests.jest.mjs`, the new files named in Requirement 9 and this spec directory.

### Requirement 13: Close GitHub issue #277

**User Story:** As the maintainer, I want issue #277 closed with a note that names the release, so that the reporter and watchers know where the fix ships.

#### Acceptance Criteria

1. THE Final Task SHALL close the issue only after the Changelog Entry is written and every criterion of Requirement 12 passes.
2. THE Final Task SHALL close the issue with `gh issue close 277 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`, naming the repository explicitly because the `origin` remote is CodeCommit and the GitHub remote is `github`.
3. THE comment on the issue SHALL be exactly `Addressed in v1.4.2`.
4. BEFORE closing, THE Final Task SHALL check with `gh issue view 277 --repo 63Klabs/cache-data --json state,title` that the issue is open and that its title is "sanitize() does not mask the password in a URL's user info (scheme://user:password@host)".
5. IF the issue is already closed, or its title differs, THEN THE Final Task SHALL NOT comment or close, and SHALL report the state to the user.
6. IF `gh` is not installed, not authenticated, or the command fails, THEN THE Final Task SHALL stop and report the error to the user, and SHALL NOT retry through another tool or API.
7. THE Final Task SHALL NOT close, comment on or edit any other issue, including #273, #274 and #276.

## Traceability

| Requirement | Plan decisions and findings |
|-------------|-----------------------------|
| 1 URL user-info rule | Decision 2, rows 1 to 3, 7, 8 and 12, Section 6 item 1 |
| 2 What is masked | Decisions 1 and 6, rows 8 and 11, Section 6 item 2 |
| 3 Precedence | Decision 3, rows 9 and 10, Section 6 item 3, Section 8; span starts at the Scheme (Introduction) |
| 4 Escapes and JSON in a string | Row 13, Section 4.2 "Escapes", Section 8 |
| 5 Unchanged surface | Section 6, AGENTS.md 2.1 |
| 6 Linear time | Row 12, I2, Section 4.1 "ReDoS", Section 8 |
| 7 Security | Section 4.1, Section 8 |
| 8 `ApiRequest` log path | Row 4, I3 |
| 9 Tests | Section 4.2 "New tests", rows 14, I1, I5 |
| 10 JSDoc, types and docs | Row 5, Section 4.2 "Documentation", I4 |
| 11 CHANGELOG | Decision 4, Section 6 item 6 |
| 12 Validation | Sections 4.2 and 8 |
| 13 Close #277 | User request on 2026-12-10 |
| Not in scope | Decision 5: S1; N1, N2, N3 |
