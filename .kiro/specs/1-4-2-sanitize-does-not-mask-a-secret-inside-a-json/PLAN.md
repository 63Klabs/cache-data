# sanitize() does not mask a secret inside a JSON string value (e.g. API Gateway event.body)

> **Status**: Locked 2026-12-11. Reopened twice the same day: after the `requirements.md` review (Decisions 8 to 10) and after the security hardening review (Decisions 11 and 12). Locked again
> **Issue**: [ISSUE.md](ISSUE.md) (GitHub [#273](https://github.com/63klabs/cache-data/issues/273))
> **Reviewed against**: `dev` at 6adcff3 (same commit as `main` and `origin/main`) on 2026-12-11. The issue was checked at a4a9b63 plus the 1.4.2 change in progress. Since then 2c1ba82, 1e531ef and 6adcff3 committed three `sanitize()` specs, so the code has moved. Every claim below was re-checked at 6adcff3. `package.json` is 1.4.2 and `CHANGELOG.md` has `## v1.4.2 (unreleased)`, so the version check passes.

All values in this plan are made-up documentation values. Probes were run locally with Node 24.15.0 against `src/lib/tools/utils.js`. Nothing deployed was touched.

## 1. Summary

`sanitize()` scans the text of `JSON.stringify(obj)` with one regular expression. A string value that holds JSON, such as the `body` of an API Gateway proxy event, appears in that text with every `"` escaped as `\"`. None of the label rules accept `\"` after a label, so a `token`, `password`, `Authorization` or any other labelled member inside the string is printed in full, in both Tail and Full mode. This affects every caller that logs an event through `DebugAndLog`, and the package's own debug log of an S3 cache item.

The fix parses a string value that holds a JSON object or array, masks it with the same rules and mode as a top-level object, and puts the result back (Decision 1). It follows up to 3 levels of nesting (Decision 2). A string with nothing to mask stays byte for byte as it was, and a string that held a secret is written back as compact JSON (Decision 3). A bare pair inside such a string is masked to the end of its own string, no further (Decision 4). A string that cannot hold a match is skipped without a parse, and at most 1,000 other strings are parsed per call (Decisions 5 and 7). The change ships as a Security entry in v1.4.2 (Decision 6).

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | `sanitize()` masks an object key or `label=value` pair whose label contains `key`, `secret` or `token` | Confirmed, out of date | The label list is now longer: `password`, `passwd`, `pwd`, `passphrase`, `credential`, `cookie`, `session`, `jwt`, the exact words `pass`, `pin`, `otp`, the `*authorization` family and URL user info (`utils.js:83-125`). All of them share the gap |
| 2 | It does not look inside a string value that holds JSON | Confirmed | Probe at 6adcff3: `sanitize({body: JSON.stringify({token:"abcdefghijklmnop0123456789"})})` returns the body unchanged. Same for `Authorization`, a `tokens` array, a `pin` number and a pretty-printed body. A URL user info inside the body **is** masked, by the URL rule added in 6adcff3 (`utils.js:103`) |
| 3 | API Gateway proxy events deliver `body` as a string | Confirmed | AWS documentation, "Input format of a Lambda function for proxy integration" (`https://docs.aws.amazon.com/apigateway/latest/developerguide/set-up-lambda-proxy-integrations.html`): `"body": "..."` with `isBase64Encoded` |
| 4 | Both modes print the token in full; the same key at the top level is masked | Confirmed | Probe output: Tail and Full both print the body unchanged; `{token:...}` gives `******6789` |
| 5 | Cause: the label is followed by `\"`; the member rule needs `"` and the bare-pair rule needs `=` or `:` | Confirmed | Member branch `utils.js:106-107` requires `"` after the label; bare branch `utils.js:108-109` requires `\s{0,10}[:=]` |
| 6 | A form-encoded body (`a=1&token=...`) is not affected | Confirmed | Probe gives `a=1&token=******mnop` |
| 7 | Impact: logs written at debug in non-production, or `info`, `warn`, `error`, `log` in any stage | Confirmed | `DebugAndLog.class.js:100-108` (log and error 0, warn 1, info 2, debug 5) and `:356-360` (production caps the level at 2). Objects are sanitized at `:519` |
| 8 | Fix option: add a rule for the escaped form `\"label\":\"value\"` | Not adopted (Decision 1) | The pattern cannot tell an inner JSON delimiter `\"` from a literal quote in free text, and every rule would need a copy per nesting depth (Section 6, alternatives) |
| 9 | Fix option: parse string values that are JSON and sanitize the parsed value | Adopted (Decision 1) | `sanitize()` already does this for a top-level string argument (`utils.js:432-438`) |
| 10 | Keep the 200,000 character limit and the linear-time property; add the doubling timing test | Confirmed as constraints | `utils.js:72`, `:452`; `test/utils/sanitize-performance-tests.jest.mjs` asserts a ratio below 4 when the input doubles |
| 11 | The docs say JSON inside a string value is not masked | Confirmed, plus two more places | `docs/features/tools/README.md:226`, `:794`, `:1404`; JSDoc `utils.js` (the "This is a last resort" paragraph); `types/lib/tools/index.d.ts:2235-2262` |
| 12 | Not checked on a deployed function | No runtime check needed | `sanitize()` is a pure function. The event shape is from AWS documentation (row 3) |

**Not in the issue:**

| # | Finding | Verdict | Evidence |
|---|---------|---------|----------|
| 13 | A bare pair inside a JSON string value over-reaches | Confirmed | `sanitize({body: JSON.stringify({q:"token=abcdefgh", x:"plain", y:"keep"})})` gives `{"q":"token=******p"}` as the body text. The bare value class `\\[^nrt]` (`utils.js:109`) consumes the escaped closing quote, so the value runs to the end of the outer string. The `x` and `y` members are lost and the body no longer parses. Resolved by Decisions 1 and 4 |
| 14 | Two levels of nesting occur in AWS events | Confirmed from documentation | An SQS record `body` from an SNS subscription without raw message delivery is a JSON envelope whose `Message` is a string (SNS "raw message delivery" docs). Probe: an `apiKey` at that depth is printed in full |
| 15 | The package itself logs a string body | Confirmed | `dao-cache.js:720` logs the S3 cache item at debug. Its body is a string. For a `public` cache entry it is plain text, so a JSON response that holds a token is printed |
| 16 | A failed `JSON.parse` costs about 2.5 µs | Measured, figure corrected in the second pass | About 25,000 strings like `"{x}"` fit in a body array under the 200,000 character limit once the body is escaped. Unbounded, they add about 65 ms per logged event, against about 2 ms for today's `sanitize()` of the same object. The first draft said 33,000 strings and 80 ms; it did not count the second escape. Bounded by Decisions 5 and 7 |
| 17 | `JSON.stringify` throws `RangeError` for nesting near 10,000 levels | Measured | `JSON.parse` accepted 100,000 levels, `JSON.stringify` of the parsed value threw at 10,000. A string that holds such JSON must not make the whole call return the error object |
| 18 | JSON inside free text (`"failed: {\"token\":...}"`), base64 bodies (`isBase64Encoded: true`) and multipart bodies are not masked | Confirmed | Probes. Not JSON as a whole string, so the fix does not reach them. Section 7 |
| 19 | Valid small JSON strings cost about as much as failed ones, and Decision 5 does not count them | Measured | Each one needs a parse, a stringify and an inner mask pass, about 2 to 3 µs. Prototype using `sanitize()` per string: about 25,000 strings like `"[1]"` fit and add about 50 ms; about 10,000 like `"{\"key\":1}"` fit and add about 30 ms. Resolved by Decision 7 |
| 20 | The skip test of Decision 7 is exact | Probed | A string whose JSON text has no backslash and none of the words `key`, `secret`, `token`, `pwd`, `credential`, `cookie`, `session`, `jwt`, `pass`, `pin`, `otp`, `authorization` or `://` (case-insensitive) cannot produce a match: every branch of the pattern needs one of them (`utils.js:83-125`), and `pass` covers `password`, `passwd` and `passphrase`. A letter can be hidden in JSON text only by a `\uXXXX` escape, and `:\/\/` only by `\/`, both of which have a backslash. Fuzz probe: 73,148 random objects that pass the test were all returned unchanged by today's `sanitize()` |
| 21 | In Tail mode, a value that today is masked inside the escaped text can show more of its characters after the fix | Probed (found in the `requirements.md` review) | Today the URL rule and a Bare pair that ends before the end of its string also run inside a JSON body, where the kept tail is counted on the doubly escaped text. The URL `postgres://app:EXAMPLEpw12\@db.example.com/x`, whose password ends in one backslash, shows the tail `\` inside a body today and `12\` after the fix, which is what the same URL shows at Level 0 today. It needs a value that ends in characters JSON escapes. Full mode is not affected. Resolved by Decision 8 |
| 22 | Strings inside a request body could use up the shared budget before the app's own JSON strings in the same log call | Found in the security hardening review | In a log call such as `{ event, upstreamResponse }`, strings nested in `event.body` are Candidates the client writes. With the budget spent in text order across levels, they could use all 1,000 units before `upstreamResponse`, which then keeps today's handling and is printed. Not a regression: it is printed today. Resolved by Decision 11 |
| 23 | A duplicated member name inside a body can print an earlier value | Found in the security hardening review, probed | For the body `{"token":"EXAMPLE-value-0123456789","token":null}`, `JSON.parse` keeps the last member. Its value is a Literal, so nothing is masked, the original text is kept (Decision 3), and the first token is printed as it is today. Accepted by Decision 12 |

## 3. Current state

- `sanitize()` (`utils.js:429-461`): a string argument that is JSON is parsed first, else wrapped as `{value}`. The object is stringified once, rejected whole above 200,000 characters (Decision 8 of spec `1-4-2-sanitize-masks-only-part-of-a-secret-value`), passed through `maskJsonText()` and parsed with no reviver. Any exception returns `{message: "Error sanitizing object"}`.
- `maskJsonText()` (`utils.js:284-376`) is one left-to-right pass of one `gid` pattern. It inserts masks by position, never through `String.replace()`. It assumes `JSON.stringify()` output: compact, canonical escapes. Arrays are read by a sticky element pattern that needs `,` or `]` right after each element, so it does not handle pretty-printed arrays.
- The pattern is built for linear time: disjoint alternatives, no nested quantifiers, `{0,256}` label bounds from the v1.1.5 ReDoS fix (`// >!` comments at `utils.js:79-81`).
- The JSON-inside-a-string gap was found as row 17 and spun off as S2 by Decision 6 of spec `1-4-2-sanitize-masks-only-part-of-a-secret-value` ("needs its own design"). The two later specs documented it as a known limitation. The URL spec made its rule work inside escaped JSON on purpose (`\\[^nrt"]` in the user info class).
- Rules carried by the earlier 1.4.2 specs that this change must keep: Tail mode outside production and Full mode in production, chosen by `DebugAndLog`; `sanitize()` masks more and never less than before (URL spec Decision 3, held by frozen oracles in `test/helpers/sanitize-v1-4-1.mjs` and `test/helpers/sanitize-1e531ef.mjs`), with the two exceptions recorded in Decisions 4 and 8; property generators are safe by construction and `fc.assert` takes no `seed`.

## 4. Review

### 4.1 Security

- **Trust boundary.** `event.body` is written by the client. The secrets at risk are a legitimate client's own credentials in its request body (login, token exchange, webhook signing secrets), and upstream API responses held as strings. An attacker can only shape their own body, so a crafted body can hide only the attacker's own data, with two limits: strings in the body could use up the shared budget before other JSON strings of the same log call (row 22, closed by Decision 11 for strings nested in the body), and many header values that hold JSON can still use it up. The concern with attacker input is cost (rows 16, 17 and 19), not bypass.
- **Exposure.** Rows 2, 14 and 15. Reading CloudWatch Logs is a smaller privilege than reading the secret, so the gap widens who can see a credential. `sanitize()` stays documented as a last resort.
- **Fail-open versus fail-closed.** A string that cannot be parsed, is deeper than 3 levels, is past the candidate budget, or fails during the inner pass falls back to today's handling for that string only. It does not return the error object for the whole log line. That fallback is today's behavior, not a new leak. Decision 2 chose this over masking deep strings whole.
- **Decision 4.** Text that today is hidden by the bare-pair over-reach becomes readable. That text is not under any label, and every labelled value in it is masked by the inner pass. A secret written with no label next to a bare pair was hidden only by accident before and is printed after. The CHANGELOG entry does not need to call this out as a weakening, because the old output also destroyed the body.
- **Decision 8.** In Tail mode, which runs in `DEV` and `TEST`, a URL user info or Bare pair value inside a parsed JSON string keeps the tail it gets at Level 0. That can be a few more characters than today, never more than the 6-character cap of `obfuscate()` and never more than the same value shows at Level 0. Production uses Full mode and shows none.
- **Parser safety.** The inner pass uses `JSON.parse` with no reviver on unmasked text. `__proto__` becomes an own property and nothing is merged, so there is no prototype pollution. Keep the `// >!` comment about the reviver accurate.
- **Disclosure.** The repository and issue #273 are public, and the README already states the gap (`README.md:226`). This plan adds nothing that is not already public. The CHANGELOG entry needs no exploit detail.

### 4.2 Software engineering

- **Fit.** The fix stays in `utils.js` as private helpers next to `maskJsonText()`. No new module, export or dependency. The signature `sanitize(obj, options)` does not change, so `types/lib/tools/index.d.ts` changes only in its doc comment. Two named constants sit next to `SANITIZE_MAX_INPUT_LENGTH`: the depth limit (3) and the candidate budget (1,000). The skip-test word list is built from the same word lists as `SANITIZE_LABEL` and `SANITIZE_EXACT_LABEL` where possible, so the two cannot drift.
- **Levels.** The object passed to `sanitize()` is level 0, after a top-level JSON string argument is parsed as today. `event.body` is level 1, the SNS `Message` inside an SQS `body` is level 2. Levels 1 to 3 get the inner pass. A JSON string at level 4 or deeper is masked by the level 3 pass as escaped text, which is today's handling.
- **Correctness.** Finding JSON string values has to happen on the unmasked text, before the outer pass, because the outer pass corrupts them (row 13). The outer pass must then not start a match inside a string that the inner pass handled, or the bare rule over-reaches again and the URL rule masks a second time (in Tail mode a second mask shortens the kept tail). A label match that starts before such a string and covers it, such as `{"tokenPayload": "{...}"}`, still masks the whole value as today.
- **Output.** When the inner pass masks something, the string is replaced by masked canonical JSON. Canonical JSON can differ from the original in whitespace, escapes (`\u00e9` and `é`), duplicate keys (last one kept) and numbers beyond 2^53. Those differences appear only in a string that had something masked (Decision 3).
- **Compatibility.** Output changes only for string values that hold a JSON object or array with something to mask, for the row 13 shape (Decision 4), and for the Tail-mode tail of row 21 (Decision 8). Existing properties P5 (neighbors unchanged) and U2 (text with no `://` unchanged) hold, because a neighbor that happens to parse as JSON has nothing to mask and stays byte for byte.
- **Tests.** Unit tests for the issue example in both modes, `Authorization`, arrays, numbers, exact labels, URL inside the body, pretty-printed body, two levels (SQS and SNS shape), the level 3 and level 4 boundary, invalid JSON, JSON in free text (unchanged), the row 13 shape, the `RangeError` case, the candidate budget at 1,000 and 1,001 candidates (counting failed and successful parses), and strings that the skip test leaves without a parse. Premise test: every substring word, exact word, `authorization` and `://` is caught by the skip test, and a string with a backslash is never skipped. Property tests, safe by construction:
  - J1 equivalence: for a generated object `o` with nesting below the limit, `sanitize({body: JSON.stringify(o)}, m).body === JSON.stringify(sanitize(o, m))`. The oracle is `sanitize()` itself, so no rule is copied.
  - J2 no secret, no change: a JSON string value with no label and no `://` (letters never adjacent, as `neighborKey` already does) is returned byte for byte, including pretty-printed text.
  - J3 frozen oracle: an input with no string value that starts with `{` or `[` gives the output of a frozen copy of `sanitize()` at 6adcff3.
  - Doubling timing cases: many small JSON strings that hold a label word, many with no label word (skipped), many strings that fail to parse, one large JSON string, nesting at the depth limit.
- **Docs.** `README.md:226`, `:794`, `:1404`, the `sanitize()` JSDoc in `utils.js` and its copy in `types/lib/tools/index.d.ts`. They state the 3-level limit, the 1,000-string limit per call, the compact output when something is masked, and what is still not masked (row 18).

### 4.3 Cloud engineering

- **Topology.** API Gateway (REST or HTTP API) delivers the body as a string to Lambda (row 3). SQS, SNS and S3 cache items add more string payloads (rows 14 and 15). No infrastructure, IAM, KMS or template changes.
- **Stages.** Full mode in production and Tail mode in `DEV` and `TEST` apply inside the body in the same way.
- **Cost.** One extra `JSON.parse` and `JSON.stringify` per JSON string value, bounded by the 200,000 character limit and at most 4 passes over the input. Measured: 0.7 ms for a 185,000-character body, against 3.8 ms for today's `sanitize()` of the same object. Decisions 5 and 7 bound the hostile cases of rows 16 and 19 at about 1,000 parses, about 2.5 ms. JSON strings with no label word cost only the skip test.
- **Observability.** CloudWatch Logs Insights queries and metric filters that read fields inside a logged body still match when nothing is masked. A body that had something masked is written as compact JSON, so a filter on its exact text may stop matching. The CHANGELOG entry says so. When the Powertools Logger integration is active, `sanitize()` is not applied (`README.md:457`). This fix does not change that.
- **Rollout.** Ships with the other `sanitize()` changes of 1.4.2. Rollback is pinning the previous version.

## 5. Gaps and observations

- All issue open points are decided: approach (Decision 1), levels (Decision 2), unchanged text (Decision 3), CHANGELOG (Decision 6).
- Decision 5 counted failed parses only. Row 19 showed that valid small JSON strings cost about the same. Decision 7 replaces the count with one budget for every parsed candidate, after an exact skip test (row 20).
- A frozen oracle at 6adcff3 is needed for J3. The earlier oracles stay as they are.
- Tests that pin current behavior: none found that assert a JSON body stays unmasked. The docs and JSDoc assert it (row 11).

## 6. Proposed approach

1. After the length check, look for string values in the stringified text whose content, after leading JSON whitespace (space, tab, line feed, carriage return), starts with `{` or `[`. Keys are ignored. A cheap test may skip this step only when it cannot miss such a string, for example when the text holds no `{` and no `[` at all (Decision 9).
2. For each candidate at levels 1 to 3, apply the skip test first. A candidate whose decoded text has no backslash and contains none of the substring words, exact words, `authorization` or `://` (case-insensitive) is left as it is, with no parse, and is not counted (row 20).
3. Every other candidate uses one unit of a budget of 1,000 per `sanitize()` call, shared across all levels, whether its parse fails or succeeds. Once the budget is used up, later candidates keep today's handling. Candidates use units level by level (Decision 11): every Level 1 candidate in the order of the Level 0 text, then every Level 2 candidate, then every Level 3 candidate. Within a level, candidates follow the order of the string that holds them at the level above, then their position in its canonical text. So strings nested in a request body cannot use units before another Level 1 string of the same call. Within the budget: `JSON.parse` the decoded string. Continue only if the result is an object or array. Produce its canonical text with `JSON.stringify`, and mask that text with the same procedure, one level deeper. Any exception leaves the candidate to today's handling.
4. If the masked text equals the canonical text, the string is kept as it was, byte for byte. Otherwise the string becomes the masked canonical text.
5. The outer pass runs as today, except it does not start a match inside a candidate that step 3 parsed and masked. A match that starts before such a string and covers it wins, so a secret label above a JSON string still masks the whole string.
6. Mode (Tail or Full) is the same at every level.
7. Unit, property (J1 to J3) and timing tests from Section 4.2. Docs from Section 4.2.
8. Final task: a separate `### Security` entry in `## v1.4.2 (unreleased)`, linking `[Spec: 1-4-2-sanitize-does-not-mask-a-secret-inside-a-json]` and `addresses [#273](https://github.com/63klabs/cache-data/issues/273)`, stating "Affects v1.0.18 through v1.4.1", the compact output of a masked body, and the "departs from AGENTS.md section 2.2" sub-bullet.

Alternatives considered:

- **A. Escaped-form pattern.** Add `\"label\":\"value\"` branches. Works for simple members at one level, with no parse. It cannot tell whether `\"` closes an inner JSON string or is a literal quote in free text. A bare value `password=\"hunter2\"` in free text depends on running past `\"`, while JSON bodies need it to stop there (row 13). Every branch (member, number, array, exact label, `*authorization`, array elements, the name-tail rescan) would need a copy per depth, with backslashes doubling at each depth. Each copy needs its own linear-time argument. It would mask JSON inside free text, which the chosen approach does not.
- **C. Both.** Parse where possible, pattern for the rest. Has the cost and ambiguity of A.

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| I1. Per-string fallback on `RangeError` and other errors (row 17) | Include | Keeps one bad string from replacing the whole log object with the error message | S | Low |
| I2. Frozen oracle `test/helpers/sanitize-6adcff3.mjs` for J3 | Include | Shows that output does not change outside JSON strings | S | Low |
| I3. Update the `// >!` comment about `JSON.parse` and the reviver | Include | The comment would otherwise be wrong | S | Low |
| I4. JSON inside free text, such as an error message that quotes a response | Note | Not JSON as a whole string. Alternative A or C would reach it. The docs keep saying it is not masked | M | Med |
| I5. Base64 bodies (`isBase64Encoded: true`) | Note | Decoding and guessing content types is outside a log masker. The docs say it is not masked | M | Med |
| I6. Multipart form bodies (`name="password"` then the value) | Note | A different format. The docs say it is not masked | M | Med |
| I7. Bare-pair over-reach in an escaped string that does not parse, such as a truncated body | Note | Stays as today. It masks more, not less | - | - |

No spin-off issues are proposed.

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| Hostile body with many strings that fail to parse adds about 65 ms per logged event (row 16) | Decisions 5 and 7 cap parses at 1,000 per call, about 2.5 ms. Timing test with such an input |
| Hostile body with many valid small JSON strings adds about 30 to 50 ms per logged event (row 19) | Decision 7 counts them against the same budget. Timing test with such an input |
| A legitimate log call with more than 1,000 JSON strings that hold a label word leaves the later ones unmasked | Accepted. No such event shape was found; an SQS batch holds at most 10 records. The docs state the limit |
| Strings in a request body use up the budget before the app's own JSON strings in the same log call (row 22) | Decision 11 spends the budget on all Level 1 strings first. Many header values that hold JSON can still use it up. The docs advise logging request data in a separate call |
| A duplicated member name in a body prints an earlier value that is under a Label (row 23) | Accepted (Decision 12). Same as today. Usually the client's own data, and duplicate members are rare in legitimate JSON. The docs list it as not masked |
| The skip test drifts from the label list and skips a string that holds a match | Built from the same word lists, plus the premise test in Section 4.2 |
| Deep nesting throws in `JSON.stringify` (row 17) | Decision 2 stops at level 3, and I1 falls back per string |
| Outer pass masks inside an already masked JSON string (bare-pair over-reach, second URL mask) | Step 4: no match may start inside a handled string. Unit tests for both shapes |
| An unlabelled secret next to a bare pair inside a JSON body was hidden by accident and is now printed (Decision 4) | Accepted. Labelled values are masked by the inner pass. The docs keep the "do not log secrets" wording |
| In `DEV` and `TEST`, a few more characters of a URL password or Bare pair value inside a body can be printed than today (Decision 8, row 21) | Accepted. Never more than the same value shows at Level 0. Full mode in production shows none. Unit test pins the row 21 example |
| A log filter on the exact text of a logged body stops matching when something in it is masked (Decision 3) | Changes only bodies that held a masked value. CHANGELOG entry says so |
| False confidence: JSON in free text, base64 and multipart are still not masked | Docs list them in place of the current JSON sentence. "Last resort, do not log secrets" wording stays |
| Existing properties break because a generated neighbor parses as JSON | Decision 3 keeps such a neighbor byte for byte. Run the full property suite with `FC_SEED` sweeps during implementation |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| 1 | (Q1, B) Parse and recurse. A string value that holds a JSON object or array is parsed and masked with the existing rules, then put back. No escaped-form pattern | Reuses the rules three 1.4.2 specs hardened, and knows where an inner string ends (row 13). `sanitize()` already parses a top-level JSON string. JSON inside free text stays unmasked (I4) |
| 2 | (Q2, B) Up to 3 levels below the object passed in. A JSON string deeper than that keeps today's handling. The limit is a named constant | Covers API Gateway bodies and SQS with SNS envelopes with one level to spare. At most 4 passes over the input. Deeper data is the attacker's own |
| 3 | (Q3, A) A JSON string with nothing masked in it is returned byte for byte. One with something masked becomes compact masked canonical JSON | Only a string that held a secret changes. Whitespace, escapes, duplicate keys and large numbers may differ in that string only |
| 4 | (Q4, A) Inside a parsed JSON string, a bare pair is masked to the end of its own string. This is a recorded exception to "masks more, never less" (URL spec Decision 3), limited to strings that parse as JSON | The over-reach was a side effect that also destroyed the body. Every labelled value in the body is masked after the fix |
| 5 | (Q5, B) At most 1,000 failed parses per `sanitize()` call. Later candidates keep today's handling | Bounds the row 16 hostile case at about 2.5 ms. A legitimate event has a handful of candidates. Amended by Decision 7, which counts successful parses too |
| 6 | (Q6, A) A separate `### Security` entry in `v1.4.2 (unreleased)`, PATCH, linking this spec and #273, "Affects v1.0.18 through v1.4.1", with the "departs from AGENTS.md section 2.2" sub-bullet | Matches the three other `sanitize()` entries of 1.4.2. `sanitize()` first appears in the 1.0.18 changelog section (`CHANGELOG.md:769`) |
| 7 | (Q7, B) An exact skip test first: a candidate with no backslash and none of the substring words, exact words, `authorization` or `://` is left as it is with no parse and is not counted. Every other candidate uses one unit of a single budget of 1,000 per call, whether its parse fails or succeeds. Replaces the failed-only count of Decision 5 | Bounds rows 16 and 19 at about 2.5 ms. JSON strings with no label word never use the budget. The skip test is exact (row 20) and is held by a premise test |
| 8 | (Q8, A, from the `requirements.md` review) Second recorded exception to "masks more, never less": in Tail mode, a value inside a parsed JSON string keeps the tail it gets at Level 0, even where today's mask inside the escaped text showed fewer characters (row 21). Property J1 holds exactly | Tail mode exists to show the last few characters, and the result matches top-level output. Keeping today's tail would need a rule that exists only for this case |
| 9 | (Q9, from the `requirements.md` review) A candidate is a string value whose content starts with `{` or `[` after leading JSON whitespace. Any cheap pre-check must never skip a candidate | The first wording allowed a `"{` test that misses `" {...}"`, which `JSON.parse` accepts |
| 10 | (Q10, from the `requirements.md` review) `requirements.md` fixes only the flat case of the budget order: the first 1,000 Level 1 candidates in JSON text order. The order across Levels is left to `design.md`, which must make it deterministic | Does not change what users see in any realistic event. An SQS batch holds at most 10 records |
| 11 | (Q11, from the security hardening review) The budget is spent level by level: all Level 1 candidates in Level 0 text order, then all Level 2, then all Level 3. Within a level, by the order of the holding string at the level above, then by position in its canonical text. Amends Decision 10, which left the order across levels to `design.md` | Strings nested in a request body cannot use units before other Level 1 strings of the same call (row 22). Deterministic. Same cost |
| 12 | (Q12, from the security hardening review) Accept the duplicate-member case (row 23). "Nothing masked" is still judged on the canonical text, so a dropped earlier member is not treated as a change | Closing it would mean rewriting every body that is not already compact JSON, which gives up Decision 3. Same output as today. Recorded as a risk and listed in the docs as not masked |

## 10. Open questions and recommendations

No open questions.
