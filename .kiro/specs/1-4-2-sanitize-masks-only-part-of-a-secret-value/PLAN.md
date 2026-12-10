# sanitize() masks only part of a secret value that contains a character outside its pattern

> **Status**: Locked 2026-11-13
> **Issue**: [ISSUE.md](ISSUE.md)
> **Reviewed against**: main at a4a9b63 on 2026-11-13 (the issue was checked at 386c2f9). `package.json` is 1.4.2 and `CHANGELOG.md` has an `(unreleased)` heading for it, so the version check passes.

All values in this plan are made-up documentation values. Probes were run locally with Node 24.15.0 against `src/lib/tools/utils.js`, nothing deployed.

## 1. Summary

`sanitize()` finds the value after a `key`, `secret` or `token` label with a character allowlist (`utils.js:130`). The value group stops at the first character outside `a-z 0-9 + _ : . - /`, and everything after that character is printed unchanged. A value that starts with such a character is not masked at all. Secrets Manager passwords with punctuation, base64 with `=`, and values with `@` reach the logs nearly whole through `DebugAndLog`, which runs every logged object through `sanitize()` (`DebugAndLog.class.js:517`).

The recommended fix replaces the allowlist with two terminator-based rules (a JSON string member runs to its closing quote, a bare `label=value` pair runs to `&`, whitespace or a quote), keeps `obfuscate()` unchanged, and rewrites the replacement step so the wider capture cannot trip over `String.replace` special sequences. Per Decision 1, the output depends on the environment that `DebugAndLog` reports: in a non-production environment (`DEV` or `TEST`) the last few characters are still shown, and in production, or when the environment is not set, the whole value is masked. Reading the code turned up related defects in the same function. Some belong in this fix, and three are better as separate issues (Section 7).

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | The value group is `[a-z0-9+_:\.\-\/]{1,1024}` and ends at the first character outside it | Confirmed | `utils.js:130` |
| 2 | Part before the stop character is masked, the rest printed | Confirmed | Probe: `token:"abc!defghijklmnop0123456789"` gives `*********c!defghijklmnop0123456789` |
| 3 | All six rows of the issue's table | Confirmed | Re-ran each probe on a4a9b63 and got the same output, for example `{token:"abcdefghijklmnop0123456789=="}` gives `******6789==` |
| 4 | Fully-inside values show the last four characters, at most 25% and at most six | Confirmed | `utils.js:58-71`, `obfuscate()` |
| 5 | The Authorization branch matches to the closing quote and is not affected | Partially confirmed | `Bearer abcdefghij.klmnop=qrstuvwxyz` gives `Bearer ******wxyz`. Two defects exist in that branch, see rows 9 and 10 |
| 6 | `DebugAndLog` passes objects through `sanitize()` | Confirmed | `DebugAndLog.class.js:517`. The log message string is not sanitized, only the object |
| 7 | Existing tests pin current behavior (`********56`, `apiKey=******8E1D`, `Digest ******8f0e`) | Not verified by running | `test/utils/sanitize-obfuscate-tests.jest.mjs` also pins that the strings `"null"`, `"true"`, `"false"` and the literals `null`, `true`, `false` stay unmasked (lines 70-121). Any new rule must keep those |
| 8 | Impact: a last-resort control, not a primary leak. Debug logging in a production stage writes the value | Partially confirmed | The docs say it is a last resort (`docs/features/tools/README.md:226`, `:727`), and 1.4.1 documentation already warns of this exact gap (`README.md:1355`). In production, `DebugAndLog` caps the log level at 2 (`DebugAndLog.class.js:108`, `:357-361`), so DEBUG output is not written there. Objects passed to `error()`, `warn()`, `info()` and `log()` still go through `sanitize()` in production |
| 9 | (Not in issue) A value that starts outside the pattern is not masked at all | Confirmed | `{token:"!!!!!!!!!!!!!!!!!!!!"}` and `{token:"!abcdefghijklmnopqrstu"}` come back unchanged. Same for `é中文abc...` |
| 10 | (Not in issue) Authorization value ending in a backslash loses the whole object | Confirmed | `Bearer abcdefghij\` gives `{"message":"Error sanitizing object"}`. The lookbehind `(?<!\\)` at `utils.js:130` treats the `\\` before the closing quote as an escape |
| 11 | (Not in issue) A value that begins with `null`, `true` or `false` is not masked | Confirmed | `(?!null\|true\|false)` is a prefix check. `{token:"truesecretvalue1234567890"}`, `"nullabcdef..."` and `"falsettoABCDEFGH"` come back unchanged |
| 12 | (Not in issue) Values longer than 1024 characters leak the remainder | Confirmed | A 1500-character value followed by `!TAIL_LEAK` leaves `TAIL_LEAK` and about 480 of the characters in the output |
| 13 | (Not in issue) Arrays under a secret label leak when an element has punctuation | Confirmed | `{apiKeys:["abc!defghijklmnop0123456789"]}` is unchanged. `regex2` (`utils.js:198`) has the same allowlist |
| 14 | (Not in issue) `String.replace` special sequences are interpreted in the replacement text | Confirmed, reachable today only in the Authorization branch | `utils.js:177-178` pass `obf` as a replacement string. `Bearer abcdefghijklmnop$\`` gives `Error sanitizing object` and `...$'` gives a corrupted value. The key branch cannot hit it today because `$` is outside the allowlist. The fix makes `$` reachable there |
| 15 | (Not in issue) `match.segment.replace(match.secret, obf)` replaces the first occurrence of the value text, which may be inside the label | Confirmed | `{apikey:"key"}` becomes `{"api*********y":"key"}`: the key is corrupted and the value is not masked |
| 16 | (Not in issue) Input over 200,000 characters is returned unsanitized | Confirmed | `utils.js:83` puts the first 200,000 characters in `truncated_input` and the regexes then run on a string whose quotes are escaped, so nothing matches. Probe: a plain alphanumeric `token` in a 210,000-character object appears in full. The 1.1.5 changelog says such input is "returned with the message ... rather than sanitized output" (`CHANGELOG.md:572`) |
| 17 | (Not in issue) A JSON string inside a string value is not sanitized, even for plain values | Confirmed | `{body: JSON.stringify({token:"abcdefghijklmnop0123456789"})}` is unchanged. The label is followed by `\"`, which the pattern does not accept. API Gateway `event.body` is such a string |
| 18 | (Not in issue) Replacement is quadratic in the number of matches | Confirmed | `"key=".repeat(45000)` takes about 2.6 s. `matchAll` takes 4 ms, so the time is in the loop at `utils.js:177-178` that rescans the whole string for each match |
| 20 | (Not in issue) With no environment variable set, `DebugAndLog` reports `PROD` | Confirmed | `DebugAndLog.getEnv()` returns `PROD` and `isProduction()` returns `true` when run with no environment set (`DebugAndLog.class.js:198-206`, fails safe to PROD). The three "Sanitize Debug and Log" tests in `test/utils/sanitize-obfuscate-tests.jest.mjs` therefore run as production today and expect the tail |
| 21 | (Not in issue) `obfuscate(str, {keep: 0})` returns the whole string | Confirmed | `str.slice(-0)` is `str.slice(0)` (`utils.js:69`). Probe: `obfuscate("abcdefghijkl", {keep:0})` returns `abcdefghijkl`. Full masking cannot be built by passing `keep: 0` to `obfuscate()` |
| 19 | (Not in issue) The docs example is wrong | Confirmed | `docs/features/tools/README.md:732-742` says `password: 'secret123'` becomes `'******123'` and `apiKey: 'key-12345678'` becomes `'******5678'`. Actual: `password` is unchanged (the label list is key, secret, token only) and `apiKey` is `*******678` |

Runtime verification: (a) behavior of the final regex on adversarial input. It is verified during implementation by a before-and-after run of the Section 8 probes, and by the timing test chosen in `design.md`. (b) Whether any consumer depends on the partial output cannot be known from this repository. Decision 1 accepts the risk and the CHANGELOG entry tells users.

## 3. Current state

- `sanitize()` (`utils.js:96`) stringifies the object, runs `sanitizeRoundOne` (key, query-string and Authorization values), runs `sanitizeRoundTwo` (arrays), and parses the result back. Any exception returns `{"message":"Error sanitizing object"}`, so a failure hides the entire object (fails closed for that log line).
- `regex1` has two alternatives. Alternative 1 is a label (`"?[a-z0-9_-]{0,256}(key|secret|token)[a-z0-9_-]{0,256}"?`), a `:` or `=`, optional spaces and an optional quote, a `null/true/false` lookahead, and the value group. Alternative 2 is `"Authorization":"<scheme> <value up to the closing quote>"`.
- `obfuscate()` (`utils.js:58`) keeps at most `min(ceil(25% of length), 6)` characters when the string is 6 characters or fewer, or when 4 is more than 25% of the length. Otherwise it keeps 4. A number is padded with `9` so the object still parses.
- Why it is this way: v1.1.5 (2025-04-08) rewrote `sanitize()` to fix a CodeQL "polynomial regular expression on uncontrolled data" alert, bounded every quantifier, and added the 200,000-character cap (`CHANGELOG.md:565-574`). The allowlist and the `{1,1024}` bound are part of that hardening. The new rule must not undo it.
- Environment detection: `DebugAndLog.isProduction()` is `getEnv() === "PROD"` (`DebugAndLog.class.js:393`). `getEnv()` reads the first set variable of `CACHE_DATA_ENV`, `DEPLOY_ENVIRONMENT`, `DEPLOY_ENV`, `ENV_TYPE` and similar names (`:81`, `:217`), accepts `PROD`, `TEST` or `DEV`, and falls back to `DEV` only when `NODE_ENV` is `development`, otherwise `PROD`. `DebugAndLog.class.js` imports `sanitize` from `utils.js` (line 1), so `utils.js` cannot import `DebugAndLog` at load time without a circular require.
- Consumers: `DebugAndLog` only (`DebugAndLog.class.js:517`), plus the public export `tools.sanitize` and `tools.obfuscate` (`tools/index.js:636-637`, `types/lib/tools/index.d.ts:2218`). No signature changes are needed.
- Prior art: `1-4-1-clientrequest-report-whether-a-request-came/PLAN.md` found this (C4) and spun it off (Decision 8). That spec's documentation (`README.md:1355`) states the current limit and must change when this fix ships.

## 4. Review

### 4.1 Security

- **Data exposure.** The defect is a log-leak of credentials in a control that is documented as last-resort. Severity is low to medium: a non-production stage with debug logging, or an `error`, `warn`, `info` or `log` call with an object in any stage, and reading logs is a smaller privilege than reading the secret. Passwords from `GenerateSecretString` with punctuation are the most likely victims.
- **Fail-open.** Rows 9, 11, 12, 13 and 16 are the same failure shape as the issue: the control silently prints the value. Row 16 is the most serious of the extras, because a secret with only allowed characters is printed in full. It needs a size over 200,000 characters, which a debug log of a large API Gateway event can reach.
- **Production masks fully (Decision 1).** In production the tail is no longer printed, which removes the documented "last four characters" exposure for every value, not only for the punctuated ones. A `TEST` stage still prints the tail, because `isProduction()` is false there. That is accepted in Decision 1. If a `TEST` stage holds production-grade secrets, those tails reach its logs.
- **Fail-safe direction.** An unset or unrecognized environment is `PROD` (`DebugAndLog.class.js:201`), so a mis-set environment masks fully.
- **Fail-closed behavior to keep.** Any exception returns the generic error object. The fix should keep that, and should also remove the cases where valid input triggers it (rows 10 and 14).
- **Wider capture creates new hazards.** Row 14 becomes reachable from the key branch once `$` can be captured. The fix must not pass the obfuscated text to `String.replace` as a replacement string.
- **ReDoS.** The 1.1.5 fix exists because of a polynomial-regex alert. A negated character class that is followed by a terminator, with disjoint alternatives for escapes (`[^"\\]` and `\\.`), is linear. The label prefix `[a-z0-9_-]{0,256}` scanned from every start position is the existing quadratic risk and stays as it is. I could not tell from the repository whether CodeQL runs (`.github/workflows` has no CodeQL workflow, so it may be GitHub default setup).
- **Disclosure.** `.kiro/specs/` is published and `ISSUE.md` is already committed, so the weakness is already public. It is generic, low severity, and needs no coordinated disclosure. Report any later finding through the advisory path in `SECURITY.md`. This plan uses fake values only. The CHANGELOG entry should say that logs written by earlier versions may hold the value, so users with debug logging enabled in a stage should consider rotating secrets that contain punctuation.
- **Least privilege/IAM:** not applicable, no AWS resources change.

### 4.2 Software engineering

- **Correctness.** The text being scanned is `JSON.stringify` output, so a quoted value is JSON-escaped (`\"`, `\\`, `\n`, `\uXXXX`). A "to the closing quote" rule must skip an escaped pair (`\\.`) or it stops at the backslash and leaks the rest. A bare `label=value` inside a string value ends at `&`, whitespace, or the string's closing quote.
- **Two forms need two rules.** A JSON member value may contain spaces and any other character. A bare pair cannot contain spaces, or `?a=1&token=abc def` would swallow text that is not part of the secret. The issue's single rule ("closing quote, `&`, whitespace, or end") would leave the part of a spaced JSON value after the first space (probe: `{token:"abc def ghijklmnopqrstuvwxyz"}` today prints `*********c def ghijklmnopqrstuvwxyz`), so it is not enough on its own (Q3).
- **Numbers and literals.** `{token:12345678901234}` becomes `9999991234` to keep the object parseable. That branch stays, with a narrow numeric class. `null`, `true` and `false` (bare and as the strings `"null"`, `"true"`, `"false"`) stay unmasked because existing tests pin it, so the lookahead must test the whole literal, not a prefix (row 11).
- **Replacement step.** Replace the loop at `utils.js:160-180` (sort, `replace(secret)`, `replace(segment)`) with a single `replace()` call using a replacer function (or `matchAll` indices). That fixes rows 14, 15 and 18 together and makes the result independent of match order. `obfuscate()` is unchanged.
- **Existing tests.** `test/utils/sanitize-obfuscate-tests.jest.mjs` passes today (14 tests, run 2026-11-13). The 11 tests that call `sanitize()` and `obfuscate()` directly should pass unchanged, because the default mode keeps the tail. The three "Sanitize Debug and Log" tests (`log`, `warn`, `error`) run as production today (row 20) and expect tails, so Decision 1 changes them. They must set a non-production environment and restore it afterward, and each gets a production twin that expects the full mask. `test/logging/debug-and-log-tests.jest.mjs:10-110` already switches `NODE_ENV` this way. Run the whole suite once to find any other test that asserts masked `DebugAndLog` output. No existing test pins the leaking behavior.
- **New tests** (AGENTS.md 2.3 and the steering in `test-execution-monitoring.md`):
  - Unit: every row of the issue's table, plus rows 9 to 15 and 17, URL and query-string forms, a number, `null`, `true` and `false`, empty string, length 1, 6, 7 and over 1024, `$&`, `` $` ``, `$'`, `$$` in values, a value ending in a backslash, and an object that holds both a secret and neighbor keys (neighbors unchanged).
  - Property (fast-check, jest, no `seed` option): for generated values, in tail mode the output equals `obfuscate(value)` and no character before the kept tail survives (the strongest oracle uses the unchanged `obfuscate()`), and in full mode the output is exactly the fixed mask. A separate integration test covers `DebugAndLog` in `DEV`, `TEST`, `PROD` and unset environments. Generators are safe by construction: for the JSON-member form, `fc.string()` through `JSON.stringify` covers every character with no filter; for the bare form, the alphabet excludes whitespace, `&`, `"`, and `\`, so no draw can hit a terminator; each value starts with a digit so it cannot equal `null`, `true` or `false`. No `.filter()` on the predicate the property asserts. Add a second property that `sanitize()` never returns the error object for any generated value.
  - Timing: no wall-clock assertion on shared CI. Use a size-ratio check (double the input, time stays well below four times) with generous bounds, or assert on a counted-operations proxy. Decide in design.
- **Documentation to change** (same change set): `docs/features/tools/README.md` sections "Sanitize and Obfuscate functions" (line 216), "sanitize() Function" (line 725, including the wrong example, row 19), the `DebugAndLog` section that mentions "automatic sanitization" (line 414, which must say what each environment prints), and the "never log the header" bullet (line 1355) which describes the leak. Update the JSDoc of `sanitize()` (`utils.js:87-95`), which lacks `@example` and `@throws`, to meet AGENTS.md 2.4. Update the `regex101` link or remove it, since it will describe the old pattern (`utils.js:128`, `README.md:226`).
- **Types.** `sanitize()` gains an optional parameter (Decision 7), so `types/lib/tools/index.d.ts:2218` and `test/types/consumer-tools.ts` need the new signature.
- **Environment cache.** `getEnvType()` tests `DebugAndLog.nodeEnvHasChanged` without calling it (`DebugAndLog.class.js:200`), so the condition is always true and the environment is read again on every call. Tests can therefore change the environment between calls. Do not "fix" this here, and do not cache the result in `sanitize()` callers.

### 4.3 Cloud engineering

- **Where it lands.** In the Lambda process, on every `DebugAndLog` call that has an object. No template, IAM, KMS or stack change, and no new dependency.
- **Stages.** The log level and the environment are set per stage (`LOG_LEVEL`, `DEPLOY_ENVIRONMENT` and the other names listed in Section 3). Production caps the level at 2. Non-production stages can log at DEBUG and keep printing the tail. An operator who finds production log lines with fewer characters of a secret than before is seeing Decision 1, not a fault.
- **Latency and cost.** `sanitize()` runs inside the invocation, so a slow pattern costs billed time. Row 18 shows 2.6 s for a hostile 200 KB input. A request-derived value (query string) reaches debug logs, so an unauthenticated caller can influence this. The single-pass replace removes the quadratic part. A before and after measurement of the 45,000-match probe and a typical event belongs in the design.
- **Observability.** The leaked values already sit in CloudWatch Logs. The fix does not remove them. The CHANGELOG entry and the documentation should say so.
- **Rollout and rollback.** Normal npm release. A consumer can pin the previous version. The only visible change is more characters masked in log output.

## 5. Gaps and observations

- The issue does not say what to do with arrays, the lookahead prefix bug, the oversize path, nested JSON in strings, or the label list. Rows 11, 13, 16, 17 and 19 and Section 7 cover them.
- The issue's "Possible fix" says to keep an explicit upper bound. A bound lower than the value length leaves the tail visible (row 12), so the bound must not truncate the masked span. A negated class followed by a terminator is linear without a bound, and the input cap of 200,000 already limits it. The plan uses the input cap as the bound (Section 6).
- The `Authorization` branch and key branch both capture "to the closing quote" in spirit, but have two different implementations with different bugs (rows 10, 14).
- The issue lists `Digest ******8f0e` as a pinned test. That is the Authorization branch.
- The code comment at `utils.js:130` and docs link a regex101 page for the old pattern.
- `x-authorization` (a header other than exactly `Authorization`) and labels like `password` are not masked. Out of scope here (Section 7, S3).

## 6. Proposed approach

Files: `src/lib/tools/utils.js`, `src/lib/tools/DebugAndLog.class.js` (one call site), `types/lib/tools/index.d.ts`, `test/utils/` (unit, `property/`), `test/logging/` or `test/utils/` (environment integration), `docs/features/tools/README.md`, `CHANGELOG.md`. No new file, no new class, no change to `obfuscate()` or to any export name.

1. **Value rules in `regex1`** (Decisions 2 and 3):
   - JSON string member, `"<label>":"<value>"`: the value is `(?:[^"\\]|\\.)+` up to the closing quote, whitespace and punctuation included. The lookahead rejects only the exact literals `null`, `true`, `false` followed by the closing quote.
   - JSON number member, `"<label>":<number>`: unchanged (digits, then `9` padding).
   - Bare pair inside a string, `<label>=<value>` or `<label>:<value>`: the value is `(?:[^\s"&\\]|\\.)+`, stopping at whitespace, `&` or the string's closing quote. `;` and `,` do not end it, so a cookie value is over-masked, which is the accepted direction.
   - Authorization: keep `"Authorization":"<scheme> <value>"`, with the value using the JSON string member rule in place of the lazy `.{1,1024}?(?<!\\)(?=")`.
   - The label prefix and suffix, their `{0,256}` bounds and the `i` and `g` flags stay.
2. **Replacement.** One pass with a replacer function that writes the masked value at the capture's own position. Remove the sort and the two `String.replace(string, string)` calls. Numbers are still padded with `9` so the object parses.
3. **Mask mode** (Decisions 1 and 7):
   - `sanitize(obj, options)` gains an optional second parameter. `options` is an object with one boolean, `shouldMaskAll`. When `options` is missing, is not an object, or `shouldMaskAll` is falsy, `sanitize()` behaves as it does today (tail mode, `obfuscate()` unchanged). A truthy `shouldMaskAll` selects full mode. The direction of the default for a non-boolean value is the safe one: any truthy value masks fully.
   - Full mode prints a fixed-width mask that does not depend on the value's length: ten `*` for a string (`Bearer **********` for an Authorization value) and `9999999999` for a number. The width matches the ten-character default of `obfuscate()` and shows no part of the value or its length. This is a proposal, and `design.md` may adjust the width.
   - Full mode must not call `obfuscate()` with `keep: 0` (row 21). It is a separate small code path.
   - `DebugAndLog` picks the mode at its single call site (`DebugAndLog.class.js:517`): `sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() })`. An unset or unrecognized environment is production, so it masks fully. `utils.js` does not import `DebugAndLog`.
   - A direct caller of `tools.sanitize()` gets tail mode unless it passes `shouldMaskAll: true`. The documentation says so and shows the production pattern.
4. **Arrays (`regex2`)** (Decision 4): the same JSON string rule per element, in the same mode.
5. **Oversize input** (Decisions 6 and 8): input whose stringified form is over 200,000 characters returns `{ message: "Input exceeds maximum allowed length" }` and nothing else, in every environment and both modes. `truncated_input` is removed (`utils.js:74-86`). Input of exactly 200,000 characters is still sanitized. Add unit tests for both sides of the limit and for a secret placed before and after the cut, and document the behavior in `docs/features/tools/README.md`, where it is not described today.
6. **Error behavior.** Keep `{"message":"Error sanitizing object"}` on exception. Rows 10 and 14 no longer reach it.
7. **Tests and docs** as in Section 4.2. Run `test/documentation/` and `node scripts/audit-documentation.mjs`.
8. **CHANGELOG** entry in the final task of `tasks.md` (Decision 5): a Security entry under `### Security` in `v1.4.2 (unreleased)`, with the same "ships as a PATCH, departs from AGENTS.md 2.2" sub-bullet as its siblings. It must say that production output now shows no characters of a matched value, that `sanitize()` takes an optional `options` parameter (a sub-bullet, which is a new optional parameter that AGENTS.md 2.2 would class as MINOR and that the departure note covers), that an input over 200,000 characters returns only the message and no longer carries `truncated_input`, that the affected range starts at v1.1.5 (the release that introduced the pattern), that logs already written may hold values, and that secrets containing punctuation are worth rotating where debug logging was on. It must contain no exploit steps.

Alternatives considered:

| Alternative | Why not chosen |
|-------------|----------------|
| A. The issue's one-line change (`[^"&\s]` for the value group) | Stops at a backslash-quote and at spaces inside a JSON value, so `ab"cd!ef` and `abc def ghi` still leak. Leaves rows 10, 14, 15, 18 and the `$` hazard, which the wider capture makes reachable |
| B. Walk the object tree and mask by key, then run the bare-pair regex on string values only | Most precise and avoids escape handling, but it changes how non-JSON-safe input, `toJSON`, circular references and numbers behave, and it rewrites `sanitize()` for a PATCH release in a package with a "no breaking changes" priority. Worth a separate look if the regex route proves fragile |
| C. Chosen: two terminator rules, single-pass replacer, `obfuscate()` untouched | Fixes the reported leak and the related defects with the smallest change that keeps the stringify and parse model, the error behavior and every existing output |

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| R1. Single-pass replacer instead of the sort and double `replace` (rows 14, 15, 18) | Include | Required: the wider capture makes the `$` hazard reachable from the key branch. Also removes the quadratic time and the corrupted-label case | S | Low |
| R2. Lookahead tests the whole literal (row 11) | Include | Same value group. A one-token change with a test | S | Low |
| R3. Authorization value shares the JSON string rule (rows 10, 5) | Include (Decision 2) | Removes the trailing-backslash failure and the second value rule | S | Low |
| R4. Arrays use the same rule (row 13) | Include (Decision 4) | Same defect, same documented feature | S | Low |
| R5. Fix the wrong docs example and the leak statement at `README.md:1355` (row 19) | Include | The docs sections are edited anyway | S | Low |
| S1. Input over 200,000 characters is returned unsanitized (row 16) | Include (Decisions 6 and 8) | Fail-open on a security control, small change, same release. Highest severity of the extras | S | Low |
| S2. A JSON string held in a string value, such as `event.body`, is not sanitized (row 17) | Spin off, confirmed (Decision 6) | Needs a rule for `\"label\":\"value\"` and recursion or unescape. Larger design, own tests | M | Med |
| S3. Label list: `password`, `passwd`, `credential`, `x-authorization` and similar are not masked | Spin off, confirmed (Decision 6) | Changes what is masked, so it is a decision about scope, not a fix to the value rule | S | Low |
| N1. `obfuscate()` shows 2 of 6 characters for a 6-character value | Note | Pinned by `********56` and documented. Production no longer prints it through `DebugAndLog` (Decision 1) | | |
| N3. `obfuscate(str, {keep: 0})` returns the whole string (row 21) | Note | Public export. Not reachable from `sanitize()` or `DebugAndLog`. A fix changes a public result, so it is its own issue if wanted | S | Low |
| N4. `getEnvType()` always re-reads the environment (`DebugAndLog.class.js:200`, missing parentheses) | Note | Harmless, tests rely on it | | |
| N2. `sanitize()` JSDoc lacks `@example`, `@throws` | Include | Brought up to AGENTS.md 2.4 when the doc comment is touched | S | Low |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| New pattern reintroduces polynomial or exponential backtracking (the reason for v1.1.5) | Disjoint alternatives (`[^"\\]` and `\\.`), no nested quantifiers, input cap kept. Probe the old adversarial inputs (`key`+`a`*250 repeated, `token="` repeated, `key=` repeated) before and after. Run the repository's property suite under several `FC_SEED` values |
| More masking changes output users parse in tests or log filters | Output changes only for values that were leaking. Values fully inside the old pattern keep byte-identical output. Say so in the CHANGELOG |
| A bare-pair rule that stops at the wrong place hides too much or too little | Terminators are fixed in Decision 3. Property tests cover the terminators with generators built to include and to exclude them |
| Version rules: AGENTS.md 2.2 calls changed default behavior MAJOR | Decision 5 chooses PATCH with the recorded departure that the sibling 1.4.2 entries use. Decision 1 widens the change: production output changes for every matched value, not only the leaking ones. The CHANGELOG entry says so |
| An operator or tool relied on the last characters in production logs to tell secrets apart | Accepted in Decision 1. Say it in the CHANGELOG. Non-production stages keep the tail |
| A `TEST` stage with real secrets still prints tails | Accepted in Decision 1. Documentation says the tail is printed outside production |
| Direct callers of `tools.sanitize()` in production keep the tail (Decision 7) | Documentation says only `DebugAndLog` selects the mode by environment, and shows how a direct caller selects full mode |
| A consumer reads `truncated_input` from the oversize result (Decision 8) | None found in `src/`, tests or docs. The CHANGELOG entry says the field is gone |
| Single-pass replacer changes the order or overlap handling of matches | A replacer runs left to right on non-overlapping matches, which is what `matchAll` found. Compare old and new output on the existing test corpus and on the random property corpus for values inside the old pattern |
| Logs already written still hold the leaked values | Document it. Users decide whether to rotate |
| Fix gives false confidence while S2 and S3 stay open | Section 7 and the documentation keep the "last resort, do not log secrets" wording. S2 and S3 become separate issues |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| 1 | (Q1, user redirect) Keep today's tail output (Option A) in non-production environments, as `DebugAndLog.isProduction()` reports them. Mask the whole value in production. `DebugAndLog` makes the choice. The change is treated as non-breaking because the output is for testing. Tests must cover both states | Production logs should show no part of a secret. Non-production keeps the tail that developers use to tell values apart. An unset environment is `PROD` (`DebugAndLog.class.js:198-206`), so it fails safe. Consequences recorded in Sections 4 and 6 and in the Section 8 risks: production output changes for every matched value, a `TEST` stage still prints tails, and three existing `DebugAndLog` tests must set a non-production environment |
| 2 | (Q2, A) The Authorization branch shares the JSON string value rule. Scheme word handling is unchanged | Removes the trailing-backslash failure and the second rule |
| 3 | (Q3, A) Two rules. A JSON string member runs to its unescaped closing quote. A bare pair runs to whitespace, `&`, or the closing quote. `;` and `,` do not end a bare value | Over-masking costs less than printing a credential. `&` must hold (the pinned `apiKey=...&debug=true` test) |
| 4 | (Q4, A) Arrays under a secret label use the same rule | Same defect, same documented feature |
| 5 | (Q5, A) A Security entry in `v1.4.2 (unreleased)`, shipped as PATCH, with the "departs from AGENTS.md 2.2" sub-bullet | Hardening of a credential-masking control. Siblings in 1.4.2 shipped the same way. See the Decision 1 risk about its wider effect |
| 6 | (Q6, B) Fold S1 (input over 200,000 characters returned unsanitized) into this spec. Spin off S2 (JSON inside a string value) and S3 (label list) as separate issues. The spin-off issues are not created here | S1 is a fail-open in the same function and release. S2 needs its own design. S3 changes what is masked |
| 7 | (Q7, A) `sanitize(obj, options)` takes an optional second parameter with a boolean `shouldMaskAll`. The default is today's tail output. `DebugAndLog` passes `isProduction()`. Direct callers choose for themselves | No change for existing callers, no environment read inside a utility, no circular require. Direct callers in production can opt in. Name follows the `is`/`has`/`can`/`should` boolean convention |
| 8 | (Q8, A) Input over 200,000 characters returns only `{ message: "Input exceeds maximum allowed length" }`. `truncated_input` is removed | Matches the behavior announced in the 1.1.5 changelog. Cannot leak. No use of the field found in the repository |

## 10. Open questions and recommendations

No open questions.
