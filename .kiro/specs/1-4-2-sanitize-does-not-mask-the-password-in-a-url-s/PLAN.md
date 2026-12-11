# sanitize() does not mask the password in a URL's user info

> **Status**: Locked 2026-12-10
> **Issue**: [ISSUE.md](ISSUE.md) (GitHub [#277](https://github.com/63Klabs/cache-data/issues/277))
> **Reviewed against**: `main` at 1e531ef (same commit as `dev` and `origin/main`) on 2026-12-10. The issue was checked at 2c1ba82. Commit 1e531ef adds spec `1-4-2-sanitize-does-not-mask-common-credential-labels` (#274) on top of it. `package.json` is 1.4.2 and `CHANGELOG.md` has `## v1.4.2 (unreleased)`, so the version check passes.

All values in this plan are made-up documentation values. Probes were run locally with Node 24.15.0 against `src/lib/tools/utils.js` and against prototype patterns. Nothing deployed was touched.

## 1. Summary

`sanitize()` finds secrets by their label: an object key, or the name in a `label=value` pair. A password in the user-info part of a URL (`postgres://app:EXAMPLE-pw@db.example.com:5432/app`) has no label, so a URL under a key such as `databaseUrl` or `endpoint` is logged in full. The package hits this itself: `ApiRequest` logs `toObject()` at error level (written in production), and a `uri` with user info keeps the password in it.

The fix adds one more alternative to the existing one-pass pattern. It matches `<scheme>://<user info>@` for any URI scheme (Decision 2) and masks the whole user info, user name and password, with the existing value rules and mode (Tail or Full) (Decision 1). Like the WHATWG URL parser, it ends the user info at the last `@` before the host, not the first. When a label rule would match starting inside the user info, the label rules keep today's output (Decision 3). A prototype of the pattern runs in linear time on hostile inputs. It ships as PATCH in v1.4.2 (Decision 4). X-Ray is out of scope (Decision 5).

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | `sanitize()` leaves a URL user-info password unmasked, in both modes | Confirmed at 1e531ef | Probe with `{databaseUrl: "postgres://app:EXAMPLEpw123@db.example.com:5432/app", endpoint: "https://jane:EXAMPLE-pass@api.example.com/v1"}`: both values come back unchanged in Tail and Full mode. #274 (commit 1e531ef) did not change this |
| 2 | Secrets are found only by label; the user-info password has none | Confirmed | `SANITIZE_SECRET_PATTERN_SOURCE` (`src/lib/tools/utils.js:98-111`) has two top-level alternatives, both keyed by a label or an `authorization` member name |
| 3 | Neither `databaseUrl` nor `endpoint` contains a masked word | Confirmed | `SANITIZE_LABEL` (`utils.js:87`) and `SANITIZE_EXACT_LABEL` (`utils.js:91`) |
| 4 | Impact: logged config, connection objects and errors put the password in CloudWatch Logs | Confirmed, including one package-internal path | `ApiRequest` keeps a `uri` with user info as given (probe: `new ApiRequest({uri: "https://jane:EXAMPLEpw@api.example.com/v1/x"}).toObject().request.uri` is unchanged). `ApiRequest.class.js:1464` logs `{ApiRequest: this.toObject()}` with `DebugAndLog.error()`, which is written in production. `ApiRequest.class.js:301` logs `url: getURI(false)` at debug level. `dao-endpoint.js:326` logs `this.request` at debug level |
| 5 | `sanitize()` is documented as a last resort and lists this case as not masked | Confirmed | `docs/features/tools/README.md:226` and `:789`, JSDoc `utils.js:361`, type declaration `types/lib/tools/index.d.ts:2245` |
| 6 | Expected: mask the password with the same value rules and mode as a labelled secret; scheme, user, host, port and path unchanged | Adopted with two changes | The user name is masked with the password (Decision 1). URLs that a label rule already masks keep today's output (row 9, Decision 3). Scheme, host, port, path, query and fragment are unchanged |
| 7 | The password must end at `@` and "must not run past the first `@`" | Not confirmed as written | Node's WHATWG `URL` ends the user info at the **last** `@` before the host: `https://u:p@ss@host/x` gives password `p%40ss`, host `host`. Stopping at the first `@` would mask `p` and print `ss@host`, leaking part of the password. The host cannot contain `@`, so ending at the last `@` before `/`, `?`, `#`, whitespace or a quote never runs into the host or path. `https://host/a@b` has no user info (the `/` comes first) and the prototype leaves it alone |
| 8 | A password can hold `:` and percent-encoded characters | Confirmed | `new URL("https://u:p:q@host/").password` is `p%3Aq`. Because the whole user info is masked as one value (Decisions 1 and 6), the rule does not need to find the `:` between user and password |
| 9 | (Not in issue) Some URLs are masked today, from the password to the end of the URL | Confirmed | When the user name is itself a label, the bare-pair rule takes `<user>:` as `label:value` and masks up to the next space, `&` or quote. Probes in Tail mode: `https://apikey:EXAMPLEsecret@api.example.com/v1/path` gives `https://apikey:******path`, `https://pass:EXAMPLEsecret@host/x` gives `https://pass:******st/x`, and `https://x-access-token:ghp_EXAMPLE123@github.com/o/r.git` gives `https://x-access-token:******.git`. The host, path and every character of the password are hidden. Decision 3 keeps this output |
| 10 | (Not in issue) A URL under a masked label is masked whole today | Confirmed | `{tokenUrl: "https://u:EXAMPLEpw@h/"}` gives `******w@h/`. The label alternative starts at the member name, before the URL, so the new rule never sees that value. No double masking |
| 11 | (Not in issue) A token held as the user name with no password is printed | Confirmed | `https://ghp_EXAMPLE123456@github.com/o/r.git` is unchanged today. Git hosting and some APIs accept a token as the user name. Decision 1 masks it |
| 12 | Keep the 200,000-character limit and the linear-time property; add the doubling-input timing test | Confirmed feasible on a prototype | Prototype `(?<![a-z0-9+.\-])[a-z][a-z0-9+.\-]{0,31}://(?<ui>(?:[^/?#\s"\\]\|\\[^nrt"])*)@` with `gid`. At 90,000 and 180,000 characters the time ratio is 1.4 to 2.1 for seven hostile shapes: a long run with no `@`, a run of `:`, a run of `@`, a run of JSON backslash pairs, a long letter run before `://`, `a://x` repeated and `a://key:` repeated. An earlier variant that split user and password gave 1.6 to 2.0. The lookbehind allows one start per scheme, and the user info stops at `/`, so runs from different starts do not overlap. `test/utils/sanitize-performance-tests.jest.mjs` has the harness; it needs new cases |
| 13 | (Not in issue) A URL inside JSON held in a string value (`event.body`) would be masked too | Confirmed on the prototype | `JSON.stringify(JSON.stringify({db: "postgres://u:p@h/x"}))` holds the URL raw inside the outer string, and the prototype matches it. The docs say JSON in a string is not masked; they will need a narrower wording |
| 14 | (Not in issue) Existing property tests could draw a URL where they assert "unchanged" | Checked, safe today | P5 in `test/utils/property/sanitize-property-tests.jest.mjs:82-87` asserts neighbor values are unchanged. `neighborValue` removes `=` and `:` by construction, so it cannot form `://`. `neighborKey` holds only digits, letters and `_`. Other properties put URL-shaped draws only under a label, where the label rule masks the whole value first. That premise has no test yet (Section 7, I1) |
| 15 | (Not in issue) The URL with user info also goes to AWS X-Ray | Confirmed by reading, out of scope | `ApiRequest.class.js:271-294` writes `url: requestObject.getURI(false)` to X-Ray metadata and to `xRaySegment.http`. `sanitize()` is not involved. Decision 5: not pursued |

Runtime verification: none needed beyond unit, property and timing tests. The change is string processing inside the Lambda process.

## 3. Current state

- `sanitize()` (`utils.js:381`) stringifies the object, enforces the 200,000-character cap (`utils.js:405`), and runs `maskJsonText()` (`utils.js:276`). That is one left-to-right pass of `SANITIZE_SECRET_PATTERN_SOURCE`, flags `gid`. Each match is replaced by position, never through `String.replace()` (`utils.js:317-320`).
- The pattern alternatives, in the order JavaScript tries them at one position:
  1. Label (substring or exact word), then a JSON member (`"<label>":"<string>"`, a number, or `[`) or a bare pair (`<label>=` or `<label>:` up to a space, `\n`, `\r`, `\t`, `&` or the closing quote).
  2. A member name ending in `authorization`, with the scheme word kept.
- Masked text comes from `maskStringValue()` (`utils.js:176`): `obfuscate()` with the partial-escape guard in Tail mode, the constant `**********` in Full mode. `DebugAndLog` selects Full mode when `isProduction()` is true.
- Why there is no URL rule: the label list has been the only mechanism since `sanitize()` was added in v1.0.18. Spec `1-4-2-sanitize-does-not-mask-common-credential-labels` (PLAN Section 7, S2, Decision 9) spun this case off because it is "a different rule shape (inside a string, keyed by `://` and `@`, not by a label)".
- Decisions from the two 1.4.2 sibling specs that apply here: over-masking costs less than printing a credential (masks-only-part Decision 3); every `sanitize()` change in 1.4.2 masks more, never less (credential-labels Section 4.1); `sanitize()` changes ship as PATCH with a recorded departure from AGENTS.md 2.2 (credential-labels Decision 7).

## 4. Review

### 4.1 Security

- **Data exposure.** Database, cache and message-broker connection strings, and URLs with Basic credentials, reach logs when they sit under an unlabelled key or in free text. Row 4 shows the package itself does this on the `ApiRequest` error path, in production. Severity is low to medium, as for the siblings: a last-resort control, and logs are a smaller privilege than the secret store. The password is a long-lived credential in the common case (database URL), not a short session value.
- **Where the user info ends.** Ending at the first `@` leaks the rest of a password that contains an unencoded `@` (row 7). Ending at the last `@` before the authority delimiters follows WHATWG and Node, and cannot reach the host.
- **User name** (Decision 1). The whole user info is masked, so a token used as the user name (row 11) is covered, and Full mode does not show the user name or whether a password is present (Decision 6).
- **Precedence** (Decision 3). When a label rule would match starting inside the user info, today's output is kept, so no URL shows more than it does today. The URL rule alone would print the last 4 characters of a Git token in `DEV` and `TEST` where today's output prints none (row 9). Residual cases are in Section 8.
- **Fail direction.** Every change masks more, or keeps today's output. Text that does not match the URL rule is left alone, as today.
- **ReDoS.** Row 12. The new alternative has no nested quantifier with overlapping alternatives, one start per scheme, and stops at `/`. The precedence check runs only over a user-info span, and spans do not overlap. Add timing cases for each hostile shape and for the deferred shape.
- **What stays outside `sanitize()`.** Message strings are not sanitized, which is documented (`README.md:452`). `ApiRequest.class.js:227` and `:231` put a redirect `Location` into a debug message string. X-Ray gets the full URL (row 15, Decision 5).
- **Disclosure.** The issue and `.kiro/specs/` are public, and the gap is already documented. No coordinated disclosure is needed. The CHANGELOG entry must not contain exploit detail. It should say that logs written by earlier versions may hold these passwords.
- **IAM, KMS:** not applicable.

### 4.2 Software engineering

- **Where it fits.** Add a third top-level alternative to `SANITIZE_SECRET_PATTERN_SOURCE`, after the label and authorization alternatives, with a named group for the user info. `maskJsonText()` already dispatches on named groups, so it needs one more branch. No new function, class, option or export, and no signature change.
- **Rule shape (from the prototype):**
  - Scheme (Decision 2): RFC 3986 `ALPHA *( ALPHA / DIGIT / "+" / "-" / "." )`, 1 to 32 characters, case-insensitive. A lookbehind requires that no scheme character comes before it. That allows one start per scheme and makes `jdbc:postgresql://` match at `postgresql`.
  - User info: any characters except `/`, `?`, `#`, whitespace, `"` and `\`, plus JSON escape pairs other than `\n`, `\r`, `\t` and `\"`. It may contain `:` and `@`. The greedy match backs off to the last `@`, and that `@` ends the user info.
  - The user info may be empty (`https://@host/`). An empty user info is left as it is, like an empty string value.
- **Escapes.** The text is JSON. Backslash pairs are consumed as units, so a match cannot end inside an escape. This uses the same alignment rule as `SANITIZE_JSON_STRING_BODY`. A `\n`, `\r` or `\t` escape ends the URL like a space. A `\"` ends it too. Without that, a URL with no path inside JSON held in a string, such as `\"url\":\"https://example.com\",\"email\":\"a@b.com\"`, would match across the inner strings. The cost is that a user info that holds a literal `"` is not masked. RFC 3986 requires `"` to be percent-encoded there (Section 8).
- **Masking** (Decisions 1 and 6). The user info goes through `maskStringValue()` as one value, so Tail and Full modes and the partial-escape guard apply unchanged. Full mode gives `postgres://**********@db.example.com:5432/app`. Tail mode keeps the last few characters of the user info, which come from the password when there is one: `postgres://******E-pw@db.example.com:5432/app`. A percent-encoded `%40` split by the kept tail is shown as typed. That is cosmetic, because the result is not JSON-escaped text.
- **Precedence** (Decision 3). If a label or authorization match would start inside the user-info span, the URL match is not applied, and scanning resumes just after `://` so the main loop finds the label match and masks it as today. In code that is one search for the existing alternatives limited to the span. Spans of different URLs do not overlap, so the time stays linear. A label in the scheme itself (`tokenstore://…`) is already taken first, because the label alternative is tried first at the same position.
- **Scanning after the match.** The URL match ends at `@`, so labelled query pairs later in the same URL (`?token=…`) are still masked by the label rule. The prototype confirms this.
- **Tests that change.** No existing test pins URL user info (grep of `test/utils`, `test/logging`, `test/response`, `test/helpers` for `://…@`). Run the whole suite once to find any test that logs an `ApiRequest` with a credentialed `uri`.
- **New tests** (AGENTS.md 2.3, `test-execution-monitoring.md`):
  - Unit, both modes: `https`, `postgres`, `postgresql`, `mongodb+srv`, `redis` with an empty user, `rediss`, `amqps`, `jdbc:postgresql://`, an upper-case scheme. User info with `:` in the password, `%40`, and an unencoded `@` (masked to the last `@`). A user with no password (`<token>@host`), `user:@host`, and `@host` (unchanged). No user info. `https://host/a@b` and `?next=mailto:a@b`, both unchanged. Several URLs in one value. A URL followed by `?token=` (both masked). A URL under a masked label (masked whole, as today). Row 9 URLs (today's output kept). A label pair that starts later in the user info, such as `u:x&key=v@host` (today's output kept). A JSON escape inside the user info. A URL inside JSON held in a string. `https://example.com,a@b.com` (over-masking, pinned). `ApiRequest.toObject()` with a credentialed `uri`.
  - Property (fast-check, no `seed` option, generators safe by construction):
    - Equivalence. For a generated scheme, user info, host and path, the masked user info inside the URL equals `sanitize({ key: userInfo })` for the same mode, and everything outside the user info is byte-identical. The user-info generator alternates digits and single letters, as `neighborKey` does, so no label word can form and no label pair can start inside it. Host and path come from an alphabet with no `@`. This oracle does not need to know the value rules.
    - Boundary. Text with no `://` is unchanged, and so is a URL whose authority has no `@`. Both are built by construction, not by `.filter()`.
    - Precedence (Decision 3). A URL whose user info holds a generated label pair gives the same output as the pre-change implementation. That needs a frozen copy of the current implementation as an oracle, in the same way `test/helpers/sanitize-v1-4-1.mjs` freezes v1.4.1.
  - Premise test: `neighborValue` in `sanitize-property-tests.jest.mjs` cannot contain `:`, so P5 cannot draw a URL (row 14).
  - Timing: the seven shapes from row 12, plus a deferred shape (`a://apikey:` followed by a long run, repeated), added to `sanitize-performance-tests.jest.mjs`.
- **Documentation**, in the same change set:
  - `docs/features/tools/README.md:218-238`: a new bullet for URL user info.
  - `:226` and `:789`: remove URL user info from the "not masked" lists and narrow the JSON-in-a-string wording. List what is still missed: URLs with no `scheme://` (such as `//u:p@h`, `u:p@h` and `git@host:org/repo`), user info that holds a literal `"`, and credentials in a path or fragment.
  - The examples at `:240-272`.
  - The JSDoc at `utils.js:328-380` and the declaration at `types/lib/tools/index.d.ts:2212-2264`.
  - State the precedence rule: when the user name or password holds a listed label pair, the label rule applies as before.
  - Then run `npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`.

### 4.3 Cloud engineering

- **Where it lands.** In the Lambda process, on every `DebugAndLog` call with an object and every direct `sanitize()` call. No template, IAM, KMS, stack or dependency change.
- **Stages.** Production uses Full mode (the user info becomes `**********`), and `DEV` and `TEST` use Tail mode, as for labelled values.
- **Latency.** One more alternative, tried at each position, whose first step is a one-character class test. The prototype alone scans 180,000 characters in about 1 ms. Expect no measurable change on ordinary objects. The doubling tests guard the shape.
- **Observability.** Log lines with credentialed URLs show `**********` (or a tail) in place of the user info. Host, port and path stay readable, except for row 9 URLs, which keep today's output. The database user name is no longer visible (Decision 1). Log queries that match a full connection string or a user name in a URL stop matching.
- **X-Ray** (row 15) is a separate data path and is not changed (Decision 5).
- **Rollout and rollback.** Normal npm release. A consumer can pin the previous version.

## 5. Gaps and observations

- The issue's "first `@`" rule would leak part of a password (row 7). The plan uses the last `@`, as WHATWG does.
- The issue does not mention row 9 (URLs already partly masked), row 11 (token as user name), row 13 (URLs inside JSON in a string), the package's own `ApiRequest` error path (row 4), or X-Ray (row 15).
- The issue's open point "the label rule masks the whole value first" is confirmed (row 10) and needs no decision.
- Not covered: URLs with no `scheme://` (`//u:p@h`, `u:p@h`, scp-style `git@host:org/repo`), and credentials in a URL path or fragment. These go in the docs' "not masked" list.
- `obfuscate()` keeps 1 character of a 1-to-4-character value in Tail mode, as it does for any short labelled value. With the whole user info masked as one value, the value is rarely that short. Full mode shows none.
- Decisions 1 and 3 interact: in a row 9 URL, the label rule keeps today's output, so the user name (which is the label word, such as `x-access-token`) stays visible. That user name is a label, not a secret.

## 6. Proposed approach

Files: `src/lib/tools/utils.js`, `types/lib/tools/index.d.ts`, `docs/features/tools/README.md`, `test/utils/sanitize-url-userinfo-unit-tests.jest.mjs` (new), `test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs` (new), a frozen oracle of the pre-change implementation in `test/helpers/` (new), `test/utils/sanitize-performance-tests.jest.mjs`, `test/utils/property/sanitize-property-tests.jest.mjs` (premise test only), and `CHANGELOG.md`. No new public function, class, option or export. `obfuscate()`, the label rules, the value rules, the modes, the 200,000-character cap and the error behavior are unchanged.

1. **URL user-info rule** (Decision 2). A third top-level alternative in `SANITIZE_SECRET_PATTERN_SOURCE`, tried after the label and authorization alternatives. It matches a URI scheme of 1 to 32 characters (RFC 3986 characters, case-insensitive) that does not follow a scheme character, then `://`, then user info that ends at the last `@` before `/`, `?`, `#`, whitespace, a quote, or a `\n`, `\r`, `\t` or `\"` escape. JSON escape pairs inside the user info are consumed as units.
2. **What is masked** (Decisions 1 and 6). A non-empty user info, user name and password together, is masked as one value with `maskStringValue()` in the current mode. Full mode gives `postgres://**********@db.example.com:5432/app`, and Tail mode keeps the last few characters of the user info, such as `postgres://******E-pw@db.example.com:5432/app`. The scheme, `://`, `@`, host, port, path, query and fragment are copied unchanged. An empty user info is left as it is. Labelled pairs later in the URL are still masked by the label rule.
3. **Precedence** (Decision 3). A URL under a masked label is masked whole, as today. When a label or authorization match would start inside the user-info span, the URL match is not applied and the label rules produce today's output.
4. **Tests** as in Section 4.2.
5. **Documentation** as in Section 4.2.
6. **CHANGELOG** in the final task of `tasks.md` (Decision 4). A separate entry under `### Security` in `v1.4.2 (unreleased)`. It says that the user info of a `scheme://` URL in any string value is now masked, user name and password, in the same mode as a labelled secret, ending at the last `@`, and that URLs a label rule already masks keep their output. It says that more values are masked in every environment, including database user names, so log queries that match them need updating. It states the affected range (v1.0.18 through v1.4.1) and that logs written by those versions may hold such passwords. It links `[Spec: 1-4-2-sanitize-does-not-mask-the-password-in-a-url-s]` and [#277](https://github.com/63Klabs/cache-data/issues/277). It carries the sub-bullet "This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do." It contains no exploit detail.

Alternatives considered:

| Alternative | Why not chosen |
|-------------|----------------|
| A. Parse each string value with `new URL()` | Needs an object walk, which the 1.4.2 sibling rejected (its alternative B). It also misses URLs inside free text and inside JSON in a string, and it throws on many partial URLs |
| B. A second regular-expression pass after the label pass | The masked output from the first pass would be scanned again. A Tail-mode tail could then match, and positions would need to be mapped between the passes |
| C. End the user info at the first `@` (the issue's suggestion) | Leaks the rest of a password that holds `@` (row 7) |
| D. Add `url`, `uri`, `dsn` or `connection` as label words | Masks the whole URL, including host and path, misses URLs under any other key and in free text, and over-masks every `url` field |
| E. A fixed scheme list | Misses schemes left off the list (Decision 2) |
| F. Mask only the password, or the user name only when there is no password | Q1 options A and B; the user chose to mask the whole user info (Decision 1) |
| G. Mask the user name and password as two values with the `:` kept | Q6 option B. Shows the structure in Full mode and a user-name character in Tail mode (Decision 6) |
| H. Chosen: one more alternative in the one-pass pattern, last-`@` rule, whole user info masked as one value, label rules keep precedence inside the user info | Fits `maskJsonText()`, keeps the linear-time pattern shape, covers free text and JSON in a string, and never shows more than today |

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| I1. Premise test that P5's `neighborValue` cannot contain `:` (row 14) | Include | Keeps P5 from failing at random if someone edits the generator | S | Low |
| I2. Timing cases for the hostile shapes and the deferred shape (row 12) | Include | Requested by the issue. Guards the linear-time property | S | Low |
| I3. Unit test that `sanitize(apiRequest.toObject())` masks a credentialed `uri` (row 4) | Include | Pins the package's own production log path | S | Low |
| I4. Narrow the docs' "JSON held inside a string is not masked" wording (row 13) | Include | The docs would otherwise be wrong once URLs in such strings are masked | S | Low |
| I5. Frozen oracle of the pre-change implementation in `test/helpers/` | Include (Decision 3) | Needed for the precedence property | S | Low |
| S1. X-Ray metadata and `xRaySegment.http.url` carry the URL with user info (`ApiRequest.class.js:271-294`) | Dropped (Decision 5) | Not a practical use case for Lambda functions behind API Gateway | | |
| N1. Redirect `Location` in debug message strings (`ApiRequest.class.js:227`, `:231`) | Note | Message strings are documented as not sanitized. A redirect with user info is rare | | |
| N2. URLs with no `scheme://`, and credentials in a path or fragment | Note | No reliable anchor. Listed in the docs as not masked | | |
| N3. JSON inside a string value (`event.body`) | Note | Tracked as [#273](https://github.com/63Klabs/cache-data/issues/273). This change masks URLs inside such strings, but not their labelled values | | |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| The new alternative or the precedence check adds super-linear time | One start per scheme (lookbehind), the user info stops at `/`, escapes are consumed as aligned pairs, no nested quantifier with overlapping alternatives, and the precedence check is limited to a non-overlapping span. Timing cases I2. Run the property suite under several `FC_SEED` values |
| Over-masking: text that looks like user info but is not, such as `https://example.com,a@b.com` with no space | Accepted direction (masks-only-part Decision 3). Pinned by a unit test so the behavior is known |
| Debugging loses the database user name in every environment | Accepted (Decision 1). Host, port and path stay visible |
| A user info that holds a literal `"` (JSON `\"`) is not masked | RFC 3986 requires `"` to be percent-encoded there, so such a URL is invalid. Documented as not masked. Ending at `\"` prevents false matches across JSON held in a string |
| Under Decision 3, a label pair that starts after other text in the user info (`u:x&key=v@host`) keeps today's output, which shows `u:x&` | No new exposure: today's output shows the same characters. Pinned by a unit test and covered by the precedence property. Documented with the precedence rule |
| A property generator draws a URL where a property asserts "unchanged" | Generators for the new tests are built safe by construction. Premise test I1 for P5 |
| Users read the change as full URL coverage | Docs and JSDoc keep the "last resort" wording and list what is still missed (Section 5) |
| AGENTS.md 2.2 classes changed default behavior as MAJOR | Decision 4: PATCH with the recorded departure, as the other 1.4.2 entries |
| Logs already written hold these passwords | The CHANGELOG entry says so. Users decide whether to rotate |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| 1 | (Q1, C) Mask the whole user info, user name and password, whenever it is present | User choice over the recommended B. Hides the most and covers a token held as the user name. Consequences propagated: the rule no longer needs to find the `:` between user and password (row 8, Section 4.2), the database user name is masked in every environment (Sections 4.3, 8), and the output shape is Decision 6 |
| 2 | (Q2, A) Any RFC 3986 scheme, 1 to 32 characters, case-insensitive, not preceded by a scheme character | A missed scheme prints a password. A false match needs `x://…@` with no `/` before the `@`. Linear time on the prototype |
| 3 | (Q3, B) When a label or authorization match would start inside the user info, the URL match is not applied and the label rules give today's output | Keeps the 1.4.2 rule that `sanitize()` masks more, never less. Needs a frozen oracle (I5) and one sentence in the docs |
| 4 | (Q4, A) PATCH in v1.4.2, as a separate `### Security` entry linking this spec and #277, with the "departs from AGENTS.md section 2.2" sub-bullet | Matches credential-labels Decisions 7 and 8. Adds no API |
| 5 | (Q5, C) Drop the X-Ray spin-off (S1). No issue is created | User: not a practical use case for this package, which serves Lambda functions behind API Gateway. The URL fix is provided as a courtesy and is not extended to X-Ray |
| 6 | (Q6, A) Mask the user info as one value, from just after `://` to the last `@`. An empty user info is left as it is | Matches Decision 1. Full mode shows no structure and no length, as for labelled values, and the rule does not need to find the `:` between user and password (row 12 prototype) |

## 10. Open questions and recommendations

No open questions.
