# sanitize() does not mask common credential labels (password, credential, x-authorization, cookie)

> **Status**: Locked 2026-12-10
> **Issue**: [ISSUE.md](ISSUE.md) (GitHub [#274](https://github.com/63Klabs/cache-data/issues/274))
> **Reviewed against**: `dev` at 2c1ba82 (same commit as `main` and `origin/main`) on 2026-12-10. The issue was checked at a4a9b63 plus the 1.4.2 change in progress, which 2c1ba82 commits. `package.json` is 1.4.2 and `CHANGELOG.md` has `## v1.4.2 (unreleased)`, so the version check passes.

All values in this plan are made-up documentation values. Probes were run locally with Node 24.15.0 against `src/lib/tools/utils.js` and against prototype patterns. Nothing deployed was touched.

## 1. Summary

`sanitize()` masks a value when its label contains `key`, `secret` or `token`, and masks the part after the scheme word of a member named `Authorization` (case-insensitive). Labels such as `password`, `credential`, `cookie`, `x-authorization` and `proxy-authorization` contain none of those words, so their values reach the logs in full through `DebugAndLog`. The current docs say so, which makes this a gap in scope, not a defect in the value rules that 1.4.2 just rewrote.

The fix adds eight words to the existing substring label list (`password`, `passwd`, `pwd`, `passphrase`, `credential`, `cookie`, `session`, `jwt`), adds an exact-label rule for three short words (`pass`, `pin`, `otp`), and extends the `Authorization` rule to any member name that ends in `authorization`. Under that rule a value with no scheme word is masked whole, and an array is masked element by element. The value rules and the Tail and Full modes are reused unchanged. One property-test generator relies on a premise ("no `e`, so no label word") that the new words break, and is rebuilt safe by construction.

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | Only labels that contain `key`, `secret` or `token` are masked | Confirmed | `SANITIZE_LABEL` at `src/lib/tools/utils.js:86` is `[a-z0-9_\-]{0,256}(?:key\|secret\|token)[a-z0-9_\-]{0,256}`, flags `gid` (`:101`) |
| 2 | `password`, `passwd`, `pwd`, `credential`, `credentials`, `x-authorization`, `proxy-authorization`, `cookie`, `set-cookie` print the value in full | Confirmed | Probe with `"EXAMPLE-value-0123456789"`: all nine come back unchanged, with or without a `Bearer ` prefix |
| 3 | `client_secret`, `x-api-key`, `apiKey`, `accessKeyId` are masked | Confirmed | Probe: each gives `******6789` |
| 4 | `Authorization` is masked after the scheme word | Partially confirmed | `utils.js:100`. The member name match is case-insensitive (the `i` flag), so `authorization` is masked too. A value with no space after the first word is not masked at all: `{Authorization: "EXAMPLE-value-0123456789"}` and a raw JWT come back unchanged. This is documented (`docs/features/tools/README.md:235`) and pinned (`test/utils/sanitize-value-rules-unit-tests.jest.mjs:207`) |
| 5 | In `?password=...&token=...` the `token` value is masked and the `password` value printed | Confirmed | Probe output `?password=EXAMPLE-value-0123456789&token=******6789`. Same in Full mode |
| 6 | Impact: applications that log headers, form bodies or config write these values to CloudWatch Logs | Confirmed, with one package-internal path | `DebugAndLog` sanitizes every object it logs (`DebugAndLog.class.js:519`). The package itself logs upstream response headers at DEBUG (`ApiRequest.class.js:301`), and Node gives `set-cookie` there as an array, so an upstream session cookie is written in `DEV` and `TEST`. Production caps the level at 2, so that DEBUG line is not written in production |
| 7 | The docs say labels outside the list are not masked | Confirmed | `docs/features/tools/README.md:226` and `:786`, JSDoc at `utils.js:286-287`, type declaration at `types/lib/tools/index.d.ts:2234-2235`, and the example at `README.md:767-781` that shows `password` unmasked |
| 8 | A substring match on `pass` would also hit `passenger`, `bypass`, `compass` | Confirmed by reading | Substring false positives already exist for `key`: probes show `monkey`, `hockey`, `keyboard`, `primaryKey`, `cacheKey`, `secretary` and `tokenizer` are all masked today. `pin` and `otp` would be worse than `pass` (`spinner`, `shipping`, `mapping`, `footprint`). Decision 1 puts all three on an exact-label rule instead |
| 9 | Keep the `{0,256}` bounds and the linear-time property; add the doubling-input timing test | Confirmed feasible | Probe of the decided pattern shape (11 substring words plus the exact-label rule with its lookbehind) on a 190,000-character hostile input: 164 ms, and doubling the input doubles the time. The current 3-word pattern takes 124 ms on a comparable input. `test/utils/sanitize-performance-tests.jest.mjs` already asserts a doubling ratio under 4 for three hostile inputs; it needs more cases |
| 10 | More labels masked changes log output; AGENTS.md 2.2 classes a changed default behavior as MAJOR | Confirmed | AGENTS.md 2.2. The 1.4.2 Security entry for `sanitize()` and three Fixed entries ship as PATCH with a recorded departure (`CHANGELOG.md:13-15`). Decision 7 does the same |
| 11 | (Not in issue) `multiValueHeaders.Authorization` is printed in full | Confirmed | Probe: `{multiValueHeaders: {Authorization: ["Bearer EXAMPLE-value-0123456789"]}}` is unchanged. The Authorization rule needs `":"`, and `Authorization` is not in the label list, so the secret-array rule does not apply. API Gateway payload format 1.0 (REST API) events carry both `headers` and `multiValueHeaders` ([API Gateway docs, payload format differences](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-integrations-lambda.html#http-api-develop-integrations-lambda.proxy-format-differences)), so logging a whole REST event masks the header once and prints it once |
| 12 | (Not in issue) Payload format 2.0 puts cookies in a `cookies` array | Confirmed (same AWS page) | With `cookie` as a substring label, `cookies` matches and the secret-array rule masks each element. Probe today: `{cookies: ["theme=dark", "sid=..."]}` is unchanged |
| 13 | (Not in issue) A property-test generator relies on "no `e`, so no label word" | Confirmed | `neighborKey` at `test/utils/property/sanitize-property-tests.jest.mjs:57-58` uses `[a-df-z0-9_]`. `pwd`, `passwd`, `password`, `jwt`, `pass`, `pin` and `otp` have no `e`. Sampling 200,000 draws (seed 42) gave 2 keys containing `pwd` and 2 containing `pin`. P5 draws up to 500 keys per run, so with `pwd` on the list P5 would fail on roughly 1 suite run in 200, at random. This is the failure shape described in `.kiro/steering/test-execution-monitoring.md` |
| 14 | (Not in issue) A unit test pins a `cookie` string with only the inner `api_token` pair masked | Confirmed | `test/utils/sanitize-value-rules-unit-tests.jest.mjs:151-154`. Decision 5 changes its expected output |
| 15 | (Not in issue) A connection with Basic auth leaks the password through `Connections.get()` | Not confirmed | `Connections.classes.js:86` logs the `Connection` instance. Its authentication lives in private fields and serializes as `"_authentication":{}` (probe) |
| 16 | (Not in issue) A one-character lookbehind for the exact-label rule misses a bare pair right after a JSON escape | Confirmed on a prototype | In `{m: "line\npin=1234"}` the JSON text holds `\npin=`, so the character before `pin` is `n` and a plain `(?<![a-z0-9_\-])` blocks the match. Allowing a preceding `\n`, `\r` or `\t` escape fixes it. The cost is that the text `\\npin=` (an escaped backslash followed by the letter `n`) is also matched, which over-masks. The substring rule does not have this problem because its prefix absorbs the `n` |

Runtime verification: none needed beyond the unit, property and timing tests. The change is pure string processing inside the Lambda process.

## 3. Current state

- `sanitize()` (`utils.js:304`) stringifies the object, checks the 200,000-character cap, and runs `maskJsonText()` (`:225`), one left-to-right pass of `SANITIZE_SECRET_PATTERN_SOURCE` (`:93-100`). The pattern has two top-level alternatives:
  1. Label, then either a JSON member (`"<label>":"<string>"`, `"<label>":<number>`, `"<label>":[` for a secret array) or a bare pair inside a string (`<label>=<value>` or `<label>:<value>`).
  2. `"Authorization":"<scheme> <value>"`, where the scheme is `[a-z0-9+:_\-\/]{1,1024}` followed by one whitespace character.
- At any start position the label alternative is tried first. A label that matches both alternatives is handled by the label alternative, which masks the whole value including any scheme word.
- `maskSecretArray()` (`utils.js:195`) masks each string, number or literal element of an array under a label with `maskStringValue()`, and leaves an array that holds anything else alone.
- Value rules, Tail and Full modes, escape handling, literal handling and the error object are the work of spec `1-4-2-sanitize-masks-only-part-of-a-secret-value` (committed in 2c1ba82, unreleased). Its Decision 6 spun off this label-list work as S3. Its Decision 3 states that over-masking costs less than printing a credential.
- Why the list is short: the label list has been `key|secret|token` since `sanitize()` was added (commit `8ca7e85`, released in v1.0.18 per `CHANGELOG.md:763`). No commit explains the choice of words.
- Consumers: `DebugAndLog` (`DebugAndLog.class.js:519`, Full mode when `isProduction()`), and the public export `tools.sanitize` (`tools/index.js:636`, `types/lib/tools/index.d.ts:2251`). No signature change is needed.

## 4. Review

### 4.1 Security

- **Data exposure.** Passwords, PINs, one-time codes, session cookies, session identifiers, JWTs and alternative authorization headers are printed in full where a `key` label would be masked. Severity is low to medium for the same reasons as the 1.4.2 sibling: a last-resort control, logs are a smaller privilege than the secret store, and production writes no DEBUG lines. Objects passed to `error()`, `warn()`, `info()` and `log()` are written in production.
- **Session cookies are bearer credentials.** A logged `Cookie` or `Set-Cookie` value lets the reader act as the user until the session expires. The package's own DEBUG line for upstream response headers (`ApiRequest.class.js:301`) writes `set-cookie` in `DEV` and `TEST`. Decision 5 masks it.
- **REST API events.** Row 11: logging a whole REST event prints the Authorization header through `multiValueHeaders`. Decision 4 masks it the same way as `headers`.
- **No-scheme Authorization values.** Row 4: a raw JWT or API key in `Authorization` is printed whole. Decision 3 masks it.
- **Short values in Tail mode.** A 4-digit PIN keeps its last digit and a 6-digit OTP keeps its last 2 digits in Tail mode (`DEV` and `TEST`), as any short value does today under `obfuscate()`. Production uses Full mode and shows none. Accepted, recorded in Section 8.
- **Fail direction.** Every change masks more, never less. No path becomes fail-open. Literals (`null`, `true`, `false`), empty strings and the error object behave as today.
- **ReDoS.** The new substring words go inside the existing bounded alternation. The exact-label rule adds a constant-length lookbehind and a 3-word alternation with no quantifier. The authorization suffix rule reuses the `{0,256}` bound. Row 9 shows linear growth.
- **Disclosure.** `.kiro/specs/` is published and the issue is public. The gap is documented behavior and needs no coordinated disclosure. The CHANGELOG entry must contain no exploit detail, and should say that logs written by earlier versions may hold these values.
- **IAM and least privilege:** not applicable.

### 4.2 Software engineering

- **Where it fits.** The substring word list is one constant (`SANITIZE_LABEL`). The exact-label rule is a second alternative inside the label part of the pattern. The authorization rule is one fragment of `SANITIZE_SECRET_PATTERN_SOURCE`, and its array case reuses the array walker with a scheme-aware element mask. No new public function, class, option or export.
- **Exact-label rule (Decision 1).** `pass`, `pin` and `otp` match only when they are the whole label, case-insensitive. The start of the label must not follow a label character (`[a-z0-9_\-]`), except that a preceding JSON escape `\n`, `\r` or `\t` counts as a boundary (row 16). The end is fixed by what the pattern already requires after a label: `"` then `:` for a member, or optional spaces then `:` or `=` for a bare pair. So `{pin: "1234"}`, `{PIN: "1234"}` and `?a=1&pin=1234` are masked, and `spin`, `bypass`, `compass`, `user_pin`, `userPin` and `pin_code` are not. Prototype probes confirm each of these.
- **Over-masking from the exact-label rule.** A bare `pass:` or `pass=` in prose is masked: `"first pass: ok"` becomes `"first pass: *********k"` in Tail mode. A test-report object `{pass: 12, fail: 0}` has its `pass` count masked. Both are the accepted direction (Section 8).
- **Authorization family (Decisions 2 to 4).** The member name becomes `"[a-z0-9_\-]{0,256}authorization"`. Putting `authorization` in the label list instead would mask the scheme word and change today's output and the pinned tests at `sanitize-value-rules-unit-tests.jest.mjs:181-199`. With the suffix rule, `Authorization` output stays byte-identical when a scheme word is present. A value that the scheme rule does not match (no whitespace after a scheme word, or an empty remainder) is masked whole with the member string rule, keeping the existing exclusion of empty strings and of the whole literals `"null"`, `"true"` and `"false"`. An array under the same names has each string element masked by the same two rules. A label that both ends in `authorization` and contains a substring word, such as `cookie-authorization`, is taken by the label alternative first and masked whole.
- **Tests that change.**
  - `sanitize-value-rules-unit-tests.jest.mjs:151-154` (`cookie` string, row 14). Its purpose is "a bare pair does not end at `;` or `,`". Keep that purpose by changing the outer label to one that is not on either list, and add a separate test that a `cookie` value is masked whole.
  - `sanitize-value-rules-unit-tests.jest.mjs:207` (no-scheme Authorization unchanged). It now expects the whole value masked.
  - `neighborKey` in `sanitize-property-tests.jest.mjs:57-58` (row 13). Rebuild it safe by construction with digits and letters alternating (`d l d l ...`), so no two letters are adjacent. Every word on both lists has at least 3 letters and no digit, so no word can fit, and an exact-label word cannot be the whole key. Add a premise test that every word on both lists is at least 2 letters long and has no digit, so a future short word fails loudly instead of weakening the generator. Do not `.filter()` the generator on the label match, because P5 asserts that neighbors are left alone.
  - Run the whole suite once to find any other test that logs an object with one of the new words and asserts the output.
- **New tests** (AGENTS.md 2.3, `test-execution-monitoring.md`):
  - Unit: each substring word as a member, as a bare pair, in a secret array, as a prefix and suffix (`dbPassword`, `password_hash`), upper and mixed case, in both modes. Each exact word as a member, a bare pair after `?`, `&`, a space and a `\n` escape, and in an array, in both modes. Names that contain an exact word but are not it (`spin`, `bypass`, `compass`, `user_pin`, `userPin`, `pin_code`) stay unchanged. `{pass: 12, fail: 0}` and `"first pass: ok"` pin the accepted over-masking. `x-authorization`, `proxy-authorization` and `X-Forwarded-Authorization` with a scheme; no-scheme values, an empty remainder (`"Bearer "`) and a raw JWT; `multiValueHeaders.Authorization` with a scheme and without one; `cookies` and `set-cookie` arrays.
  - Property (fast-check, no `seed` option):
    - Substring-label equivalence: for a generated prefix, suffix and value, the masked value under `prefix + word + suffix` equals the masked value under `prefix + "key" + suffix`, for every new substring word, in both modes, for members, bare pairs and arrays. This oracle needs no knowledge of the value rules, so it cannot drift from them.
    - Exact-label equivalence: the masked value under an exact word in any case equals the masked value under `key`.
    - Exact-label boundary: a key made of an exact word with a prefix or suffix drawn from `[0-9_-]{1,4}` is left unchanged. The alphabet has no letters, so no substring word can form, safe by construction.
    - Authorization equivalence: the value under `prefix + "authorization"` equals the value under `Authorization`, for strings with a scheme, strings without one, and arrays.
  - Timing: add cases to `sanitize-performance-tests.jest.mjs` for the longer alternation (a long run of label characters and partial words such as `passwor`, `credentia`, `cooki`) and for the exact-label rule (a repeated `pinpinpi` run and a repeated `&pin=` run).
- **Documentation to change** in the same change set: `docs/features/tools/README.md` at lines 218, 226, 230-235 (word lists, the exact-label rule and the Authorization rule), 760-786 (the `password` example and the closing note), and the JSDoc and type declaration of `sanitize()` (`utils.js:266-287`, `types/lib/tools/index.d.ts:2215-2235`). The example shows `password` masked. The docs keep the "last resort" warning and list what is still not masked: names that only contain `pass`, `pin` or `otp`, URL user info, free text such as `Authorization: Bearer ...` inside a string, and JSON held in a string. Run `npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`.

### 4.3 Cloud engineering

- **Where it lands.** In the Lambda process, on every `DebugAndLog` call with an object and every direct `sanitize()` call. No template, IAM, KMS, stack or dependency change.
- **Stages.** Production uses Full mode, `DEV` and `TEST` use Tail mode, as today. The new labels follow the same modes.
- **Latency.** The longer pattern adds a constant factor per start position: 164 ms against 124 ms on a hostile 190,000-character input (row 9). No measurable change is expected on ordinary objects. The doubling-ratio test guards the shape, not the constant.
- **Observability.** Operators see more `*` in log lines that hold cookies, passwords, session fields and the new authorization headers, including some non-secret fields (`cookieDomain`, `sessionTimeout`, a `pass` count). Log queries that filtered on those values stop matching. The CHANGELOG entry says so.
- **Rollout and rollback.** Normal npm release. A consumer can pin the previous version.

## 5. Gaps and observations

- The issue says "the member is named `Authorization`". The match is case-insensitive (row 4), which matters because header case depends on the client and the event source.
- The issue does not mention no-scheme Authorization values (row 4), `multiValueHeaders` (row 11), payload format 2.0 `cookies` (row 12), the generator premise (row 13) or the escape boundary for exact labels (row 16). All are handled in Section 6.
- Names that contain a short word but are not exactly it (`userPin`, `user_pin`, `pin_code`) are not masked. Decision 1 accepts this.
- A free-text string such as `"Authorization: Bearer ..."` inside a value is not masked: the authorization rule applies to members only, and a bare pair stops at the space after `Bearer`. Section 7, N1.
- A URL with a password in its user part (`https://user:pass@host/`) is not masked. Section 7, S2, spun off as [#277](https://github.com/63Klabs/cache-data/issues/277).
- JSON held inside a string value (`event.body`) is still not masked. Section 7, N2 ([#273](https://github.com/63Klabs/cache-data/issues/273)).

## 6. Proposed approach

Files: `src/lib/tools/utils.js`, `types/lib/tools/index.d.ts`, `test/utils/sanitize-value-rules-unit-tests.jest.mjs`, `test/utils/property/sanitize-property-tests.jest.mjs`, `test/utils/sanitize-performance-tests.jest.mjs`, `docs/features/tools/README.md`, `CHANGELOG.md`. No new public function, class, option or export. `obfuscate()`, the value rules, the Tail and Full modes, the 200,000-character cap and the error behavior are unchanged.

1. **Substring labels** (Decisions 1 and 6). The alternation in `SANITIZE_LABEL` becomes `key`, `secret`, `token`, `password`, `passwd`, `pwd`, `passphrase`, `credential`, `cookie`, `session`, `jwt`, matched anywhere in the label as today. `credential` covers `credentials`, and `cookie` covers `cookies` and `set-cookie`. The `{0,256}` bounds stay.
2. **Exact labels** (Decision 1). A second alternative in the label part matches `pass`, `pin` or `otp` as the whole label, case-insensitive. It must not follow a label character (`[a-z0-9_\-]`) unless that character ends a `\n`, `\r` or `\t` escape. What follows is the same as for any label: a member (string, number or array) or a bare pair. Values are masked by the same value rules in the same mode.
3. **Authorization family** (Decision 2). The member name in the Authorization alternative becomes `"[a-z0-9_\-]{0,256}authorization"`, case-insensitive. When the value has a scheme word followed by whitespace and a non-empty remainder, the scheme word is kept and the remainder is masked with the member string rule, as today. `authorization` is not added to either label list.
4. **No scheme word** (Decision 3). Under an authorization-family name, a string value that the scheme rule does not match is masked whole with the member string rule. Empty strings and the whole literals `"null"`, `"true"` and `"false"` stay as they are.
5. **Authorization arrays** (Decision 4). An array under an authorization-family name has each string element masked by steps 3 and 4, in the same mode. Number and literal elements are handled as in a secret array today. An array that holds anything else is left alone, as for a secret array.
6. **Cookies** (Decision 5). A `cookie` label masks its whole value by the existing member, bare-pair and array rules. There is no per-pair rule.
7. **Tests** as in Section 4.2: the two changed unit tests, the rebuilt `neighborKey` with its premise test, the new unit and property tests, and the timing cases.
8. **Documentation** as in Section 4.2, in the same change set.
9. **CHANGELOG** in the final task of `tasks.md` (Decisions 7 and 8): a separate entry under `### Security` in `v1.4.2 (unreleased)`. It names the new substring labels, the exact labels, the authorization-family rule, the no-scheme rule and the array rule. It says that more values are masked in every environment, including some non-secret fields, and that names which only contain `pass`, `pin` or `otp` are not masked. It states the affected range (v1.0.18 through v1.4.1), says logs already written may hold these values, and links `[Spec: 1-4-2-sanitize-does-not-mask-common-credential-labels]` and [#274](https://github.com/63Klabs/cache-data/issues/274). It carries the sub-bullet "This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do." It contains no exploit detail.

Alternatives considered:

| Alternative | Why not chosen |
|-------------|----------------|
| A. Add `authorization` to the label list | Masks the scheme word and changes today's `Authorization` output and pinned tests (Section 4.2) |
| B. Substring match for `pass`, `pin`, `otp` | Matches `bypass`, `compass`, `spinner`, `shipping`, `footprint` |
| C. Leave the short words off entirely | Considered and recommended in the draft. Decision 1 chose to cover `{pass: ...}`, `{pin: ...}` and `{otp: ...}` with an exact-label rule |
| D. A caller-supplied label list (`options.labels` or an environment variable) | A new public option is MINOR, needs validation of caller input that goes into a regular expression, and does not fix the default. Spun off as S1 ([#276](https://github.com/63Klabs/cache-data/issues/276)) |
| E. Walk the object and match keys exactly | Rejected by the 1.4.2 sibling (its alternative B): it changes how `toJSON`, circular references and numbers behave |
| F. Chosen: extend the substring list, add an exact-label rule for three short words, extend the Authorization member name | Reuses the value rules and modes, keeps the linear-time pattern shape |

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| I1. Rebuild `neighborKey` safe by construction and add the word premise test (row 13) | Include | Required: with `pwd`, `jwt` or `pin` on the lists, P5 fails at random | S | Low |
| I2. Add timing cases for the longer alternation and the exact-label rule | Include | Asked for by the issue, guards the v1.1.5 property | S | Low |
| I3. Keep the purpose of the `cookie` unit test at line 151 under a label that is not on either list | Include | The test covers the bare-pair terminator, not `cookie` | S | Low |
| I4. Mask no-scheme Authorization values (row 4) | Include (Decision 3) | Same class of gap, one fragment of the same pattern | S | Low |
| I5. Mask Authorization arrays (row 11) | Include (Decision 4) | The common REST event case; uses the existing array walker | S | Low |
| I6. Treat a preceding `\n`, `\r` or `\t` escape as a boundary for exact labels (row 16) | Include | Without it, `pin=` after a line break in a string is missed | S | Low |
| S1. Caller-supplied extra labels | Spin off, created as [#276](https://github.com/63Klabs/cache-data/issues/276) (Decision 9) | New public option (MINOR) with its own validation design | M | Med |
| S2. Mask the password in URL user info (`scheme://user:pass@host`) | Spin off, created as [#277](https://github.com/63Klabs/cache-data/issues/277) (Decision 9) | Different rule shape (inside a string, keyed by `://` and `@`, not by a label) | S | Low |
| N1. Free-text `Authorization: Bearer ...` inside a string value is not masked | Note | The docs already say only the object is sanitized, not message text. A free-text rule would over-match prose | | |
| N2. JSON inside a string value (`event.body`) | Note | Spun off by the 1.4.2 sibling (its S2), tracked as [#273](https://github.com/63Klabs/cache-data/issues/273) | | |
| N3. Over-masking of non-secret fields (`cookieDomain`, `sessionTimeout`, `credentialType`, a `pass` count) | Note | Accepted direction per the 1.4.2 sibling's Decision 3. Booleans and `null` stay visible | | |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| Longer alternation or the lookbehind reintroduces super-linear time | Words stay inside the bounded label, the exact-label rule has no quantifier, no nested quantifier anywhere. New doubling-ratio cases in the performance test. Run the property suite under several `FC_SEED` values |
| A property generator draws a new word where the property assumes none (row 13) | I1: safe-by-construction generator and a premise test on both word lists |
| The exact-label rule misses a pair after a JSON escape (row 16) | I6, with unit tests for `\n`, `\r` and `\t`. The over-match on `\\n` followed by a word is accepted |
| Over-masking hides fields developers read in `DEV` and `TEST` logs (`sessionTimeout`, `{pass: 12, fail: 0}`, `"first pass: ok"`) | Accepted (Decisions 1 and 6). Tail mode keeps the last few characters outside production. Booleans and `null` are untouched. Unit tests pin the behavior so it is a known result, not a surprise |
| Users expect `userPin` or `pin_code` to be masked | Docs and the CHANGELOG entry say that only the exact names `pass`, `pin` and `otp` are covered |
| Tail mode shows 1 digit of a 4-digit PIN and 2 digits of a 6-digit OTP in `DEV` and `TEST` | Same as any short value under `obfuscate()` today. Production uses Full mode. The docs already say `TEST` stages print the tail |
| Log queries or tests in consumer code match on values that are now masked | CHANGELOG entry lists the new labels and says output changes in every environment |
| AGENTS.md 2.2 classes changed default behavior as MAJOR | Decision 7: PATCH with the recorded departure, as the other 1.4.2 entries |
| Users read the longer list as full coverage | Docs and JSDoc keep the "last resort, do not log secrets" wording and list what is still not masked |
| Logs already written hold these values | CHANGELOG says so. Users decide whether to rotate |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| 1 | (Q1, B) Substring match for `password`, `passwd`, `pwd`, `passphrase`, `credential`, `cookie`. Exact-label match, case-insensitive, for `pass`, `pin` and `otp`. `sid` is not added | User choice over the recommended A. Covers `{pass: ...}`, `{pin: ...}` and `{otp: ...}` without matching `bypass` or `spinner`. Consequences propagated: a second rule in the pattern (Section 6 step 2), the escape boundary (row 16, I6), accepted over-masking of prose and `pass` counts and the miss of `userPin` (Section 8), extra property and timing tests (Section 4.2) |
| 2 | (Q2, A) The Authorization rule applies to any member name that ends in `authorization`, scheme kept | Keeps `Authorization` output and pinned tests. The suffix form does not touch names such as `authorizationType` |
| 3 | (Q3, A) Under an authorization-family name, a value with no scheme word is masked whole with the member string rule | A credential sent without a scheme is still a credential. Changes the pinned test at line 207 and the docs at `README.md:235` |
| 4 | (Q4, A) An array under an authorization-family name is masked element by element with the scheme kept, and the Decision 3 rule for elements without a scheme | `headers` and `multiValueHeaders` of one REST event read the same |
| 5 | (Q5, A) A `cookie` label masks its whole value, with arrays masked per element | No new rule. Cookie values are usually session credentials |
| 6 | (Q6, B) Add `session` and `jwt` as substring words. `bearer` is not added | Session identifiers and JWTs are credentials. Over-masks `sessionTimeout` and similar, accepted |
| 7 | (Q7, A) Ship as PATCH in v1.4.2 with the "departs from AGENTS.md section 2.2" sub-bullet | Only hides more of values in log output, adds no API, matches the other 1.4.2 entries |
| 8 | (Q8, A) A separate Security entry under `v1.4.2 (unreleased)`, linking this spec and #274 | Keeps the existing `sanitize()` entry readable and carries the issue reference |
| 9 | (Q9, A) Spin off S1 (caller-supplied extra labels) and S2 (password in URL user info) as separate issues. Created on 2026-12-10 as [#276](https://github.com/63Klabs/cache-data/issues/276) and [#277](https://github.com/63Klabs/cache-data/issues/277) | Each needs its own design and tests |
| 10 | (Design review, 2026-12-10) Fix in this spec: when a Bare pair value ends at the closing quote of a member name, scan the Label-character run at the end of the name again, so `{ "pwd=xkey": … }` and `{ "token=xkey": … }` mask the member value | User choice. Without it the new words print values the current code masks (`design.md` R2). The rescan covers only the run, so time stays linear. Also changes output for Existing words in this shape, in the masking direction |
| 11 | (Design review, 2026-12-10) In an Authorization-family array, an empty string element and a whole `null`, `true` or `false` string element stay as they are, as Requirement 4.3 states for members | User choice over masking them as a Secret array does. JSON `null`, `true` and number elements are still masked (Requirement 5.2) |

## 10. Open questions and recommendations

No open questions.
