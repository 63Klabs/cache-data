# sanitize(): let an application add its own label names to mask

> **Status**: Locked on 2026-12-11
> **Issue**: [ISSUE.md](ISSUE.md) ([#276](https://github.com/63Klabs/cache-data/issues/276))
> **Reviewed against**: `dev` at `0edc81c` on 2026-12-11

## 1. Summary

`sanitize()` masks values only under the label words built into `src/lib/tools/utils.js`. An application cannot add a name of its own, such as `x-acme-auth` or `accountNumber`, and `DebugAndLog`, which calls `sanitize()` for every object it logs, has no way to receive one. A value under such a name is printed in full in every environment. The fix is an opt-in setting in two environment variables, `CACHE_DATA_SANITIZE_LABELS` and `CACHE_DATA_SANITIZE_EXACT_LABELS`, read by `sanitize()` itself, so every call (direct, console `DebugAndLog`, and the Powertools Logger path) picks it up from cold start. Names are restricted to `[A-Za-z0-9_-]`, bounded in length and count, and added to the existing substring and exact rule slots, so the value rules, the Tail and Full modes, the 200,000-character cap and the linear-time shape stay as they are. With nothing set, output is unchanged byte for byte.

## 2. Assessment of the issue

The issue was checked against `main` at `2c1ba82`. Since then `dev` has gained #274 (exact labels, Authorization family, `1e531ef`), #277 (URL user info, `6adcff3`), #273 (JSON inside strings, `64c67e8`), #275 (Powertools path, `0e61ccd`) and `0edc81c`. Every claim below was rechecked on `0edc81c`.

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | `sanitize()` decides what to mask from a fixed, built-in list of label words | **Confirmed** | `SANITIZE_LABEL` (`utils.js:92`) and `SANITIZE_EXACT_LABEL` (`utils.js:96`) are module constants compiled into `SANITIZE_SECRET_PATTERN_SOURCE` (`utils.js:109-123`). The Authorization-family and URL rules are not label lists and are not affected |
| 2 | An application cannot add labels without wrapping or replacing `sanitize()` | **Confirmed** | The only option read is `shouldMaskAll` (`utils.js:663`). Nothing reads a label list from options, environment or state |
| 3 | `DebugAndLog` calls `sanitize()` internally and cannot be given extra labels | **Confirmed** | Console path `DebugAndLog.class.js:530`, Powertools path `DebugAndLog.class.js:484`, both pass only `shouldMaskAll`. `DebugAndLog` has no `init()` method (no match in `src/`) |
| 4 | Values under application-specific labels reach CloudWatch Logs in full when logged at a level the stage writes | **Confirmed by reading, partially** | No rule matches such a name. A name that happens to contain a built-in word (`acmeApiKey`) or a value holding a `scheme://user@` URL is already masked. That stdout reaches CloudWatch Logs is standard Lambda behavior, not re-measured |
| 5 | `sanitize()` is documented as a last resort | **Confirmed** | `docs/features/tools/README.md:226`, `:774`, `:796` |
| 6 | Possible fix: a `DebugAndLog.init()` or `Config.init()` option | **Partially confirmed** | `DebugAndLog.init()` does not exist. `Config.init()` exists (`src/lib/tools/index.js:229`) but runs in handler module code, after the package has loaded, so objects logged before it would not get the labels. Not chosen (Decision 1) |
| 7 | An `options.labels` parameter alone would not reach `DebugAndLog` | **Confirmed** | Claim 3 |
| 8 | Accept only `[a-z0-9_-]`, bounded length and count, and escape names before they go into a pattern | **Partially confirmed** | The character set matches `SANITIZE_LABEL_CHAR` (`utils.js:134`), which `labelRunStart()` (`utils.js:269-273`) uses for the name rescan, so the allowlist must be this set and no wider. The issue's own example `accountNumber` is uppercase; the pattern runs with the `i` flag (`utils.js:125`), so the allowlist should accept `A-Z` and fold to lowercase. With this allowlist no name can hold a pattern metacharacter; escaping is kept as a second guard |
| 9 | Keep the 200,000-character limit, the `{0,256}` label bounds, linear time, and add the doubling-input timing test | **Confirmed** | Limit `utils.js:72`, bounds `utils.js:92`, timing test `test/utils/sanitize-performance-tests.jest.mjs:52-53, 82-130` (`MAX_RATIO = 4`) |
| 10 | Property tests need generators safe by construction | **Confirmed** | `.kiro/steering/test-execution-monitoring.md`. The existing `neighborKey` generators draw no two adjacent letters (`test/utils/property/sanitize-property-tests.jest.mjs:80`, premise test `:264`) |
| 11 | Update `docs/features/tools/README.md`, the JSDoc and the type declaration | **Confirmed, incomplete** | Also affected: `README.md:295` states "`sanitize()` does not read the environment", which becomes false under Decision 1; the environment variable list in `docs/01-advanced-implementation-for-web-service/configuration-options.md:267-282`; the DebugAndLog section `README.md:461` |
| 12 | #274 plans two rule kinds | **Confirmed, now merged** | Substring words `utils.js:92`, exact words `utils.js:96`, shipped in `1e531ef` |

Not raised by the issue, found while reading:

| # | Finding | Evidence |
|---|---------|----------|
| 13 | The JSON-in-string Skip test would skip a body that holds only a custom label. A `{"accountNumber":"..."}` inside `event.body` would not be parsed and not masked | `SANITIZE_SKIP_TEST_PATTERN` is built from the built-in word lists only (`utils.js:152-163`), `passesSkipTest()` `utils.js:464-466` |
| 14 | The Skip test reads its words out of the pattern source with `/\(\?:((?:[a-z]+\|)+[a-z]+)\)/` (`utils.js:145`). Adding a word with a digit or hyphen to `SANITIZE_LABEL` makes that `exec()` return `null` and the module throws at load | Reproduced in memory with a patched copy of `utils.js` (no file changed): `TypeError: Cannot read properties of null (reading '1')` at `utils.js:159`. Custom names must not be spliced into the built-in constants |
| 15 | Cost of a longer word list | Measured on Node 24.15, this machine, real `sanitize()` loaded from a patched in-memory copy. Worst case today, a 199,000-character run of label characters: about 165 ms per call. With 256 extra 64-character words: 171 to 192 ms (+4% to +21%). An object with 6,000 keys: about 6 ms either way. The alternation of literals does not change the growth rate |
| 16 | Lambda caps all environment variables of a function at 4 KB in aggregate | [Lambda quotas](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html). Any count or length limit chosen here sits well inside that |

Needs runtime verification: none that blocks planning. The timing in row 15 is one machine; the doubling-ratio test in the design is what guards it.

## 3. Current state

- `sanitize()` (`utils.js:643-695`) parses a string input, applies `shouldMaskAll`, stringifies, enforces the 200,000-character cap, and calls `maskJsonTextNested()` (`utils.js:523`). That plans JSON-in-string Candidates (`planCandidateLevels()`, `utils.js:479`, gated by the Skip test) and runs `maskJsonText()` (`utils.js:320`) per level.
- `maskJsonText()` compiles `SANITIZE_SECRET_PATTERN_SOURCE` with flags `gid` on every call (`utils.js:321`) so no `lastIndex` state is shared. Matches are replaced by position, never by `String.replace()`.
- Label part of the pattern: `"?(?:SUBSTRING_LABEL|EXACT_LABEL)` followed by a member value (string, number, array) or a bare `label=value` / `label:value` pair. Substring: `[a-z0-9_\-]{0,256}(?:words)[a-z0-9_\-]{0,256}`. Exact: a fixed-length lookbehind boundary, then `(?:pass|pin|otp)`; the end is fixed by what must follow (`"` or `[:=]`).
- The `{0,256}` bounds are the v1.1.5 fix for a polynomial regular expression alert (comment `utils.js:89-90`). Every repetition has disjoint alternatives and no nested quantifier.
- The masking direction is monotone: a label match masks a whole value, so adding a word can only mask more, never print what was masked before. A custom substring word that occurs in `authorization` (for example `auth`) would mask the scheme word of an `Authorization` value too, because the label branch is tried first at the same position.
- Environment settings are read with the `CACHE_DATA_` prefix across the package (about 15 variables). The closest pattern is `ClientIpResolver.getTrustedProxyHops()` (`src/lib/utils/ClientIpResolver.class.js:158-176`): read `process.env` on use, memoize on the raw value, parse with a pure function, fall back on invalid input, warn once per distinct raw value.
- `DebugAndLog.class.js:1` requires `./utils`. If `utils.js` required `DebugAndLog` at top level to warn, the two modules would form a require cycle.

## 4. Review

### 4.1 Security

- **Trust boundary.** The label list comes from the function's own configuration (environment variables set in the application's template), not from request data. It is still treated as untrusted input to a regular expression: a wrong or careless value must not inject pattern syntax, slow the scan, or stop masking of the built-in labels.
- **Injection.** The allowlist `[A-Za-z0-9_-]` contains no regular expression metacharacter outside a character class, so no accepted name can change the pattern's shape. Names are also escaped when the source is built, as defense in depth, and a unit test pins that the built source has the expected shape.
- **ReDoS.** Custom words go only inside the existing bounded groups; no new quantifier is added. Row 15 shows the cost per word is small. A count and length cap bounds the pattern size regardless of what is configured.
- **Fail-safe direction.** Custom labels only add masking (Section 3). An invalid entry must not disable the valid ones or the built-in labels (Decision 3).
- **Data exposure through the warning.** An invalid entry can be a mistake such as pasting `apikey=EXAMPLE` into the variable. The warning must not echo rejected entries; it reports the variable name, the number of rejected entries and their positions. This departs from `ClientIpResolver`, which echoes its raw value, because a hop count cannot be a secret and a label entry can.
- **Disclosure.** This is a coverage gap in an opt-in feature, not an exploitable weakness. No special handling of ISSUE.md or PLAN.md is needed.
- **Over-masking.** A short or broad substring word (`id`, `a`) masks many non-secret values. That hides data from developers but leaks nothing. Documented, not prevented.

### 4.2 Software engineering

- **Where the code goes.** The parser and memo are internal. A new `src/lib/utils/SanitizeLabels.class.js` (`@private`, not exported), used by `utils.js`. It must not require `DebugAndLog` at top level (Section 3). It can require it lazily inside the warning path, which runs only after both modules have loaded.
- **Pattern construction.** Build the pattern source from the built-in words plus the parsed custom words, and build a matching Skip test pattern (row 13) with the custom words appended as escaped literals, not through `SANITIZE_WORD_LIST_GROUP` (row 14). Cache both sources by the raw environment values so the strings are built once per distinct setting. `maskJsonText()` keeps compiling per call, as today.
- **Backward compatibility.** No signature, export or default changes. With both variables unset or empty, the pattern source and Skip test must equal today's constants exactly, which a unit test can assert directly.
- **Interaction with built-ins.** Custom words that duplicate or contain a built-in word are accepted and deduplicated after case folding. They change nothing.
- **Tests.**
  - Unit: parsing (valid, empty, whitespace, trailing comma, mixed case, duplicates, too long, too many, invalid characters, non-string), warning once per distinct value with no rejected entry in the message, member, bare pair and array masking under a custom substring and a custom exact word, Tail and Full modes, the JSON-in-string case (row 13), the `DebugAndLog` console and Powertools paths, and unset equals today.
  - Property: (P-a) unset or empty is a no-op on any input; (P-b) monotonicity, every value masked without custom labels is still masked with them; (P-c) any value under a drawn custom label is masked. Custom words drawn in tests must contain two adjacent letters so the existing `neighborKey` generators stay safe by construction, with a premise test. No `seed` option at call sites.
  - Timing: doubling-ratio cases in `sanitize-performance-tests.jest.mjs` with the maximum count of maximum-length words set.
  - Environment isolation: every test that sets the variables restores `process.env` in `afterEach`.
- **Documentation.** JSDoc of `sanitize()`, the type declaration comment in `types/lib/tools/index.d.ts` (no type change, Decision 1), `docs/features/tools/README.md` (Sanitize section, `:295`, DebugAndLog section `:461`), the environment variable list in `configuration-options.md`, and CHANGELOG.

### 4.3 Cloud engineering

- **Topology.** The change is inside the Lambda function's process. No infrastructure, IAM, KMS or network change. The application sets the variables in its own template (`Environment.Variables` on the function); the package ships no template.
- **Stages.** The same list should be set in every stage. A list set only in `PROD` means `TEST` prints the tails of those values while also being the stage people debug in. The docs should say to set it the same everywhere.
- **Quotas.** The 4 KB aggregate environment limit (row 16) applies to all of a function's variables together. Two lists at the proposed caps (50 entries of 64 characters each) would be about 6.5 KB, so on Lambda the quota binds before the caps do. The caps still bound the pattern size outside Lambda (tests, local runs, containers) and when a value is set by mistake.
- **Cost and performance.** No AWS calls. Per-call cost is one `process.env` read and a string comparison when the setting has not changed, plus the small pattern growth in row 15.
- **Observability.** An invalid entry logs one `warn` line per cold start per distinct value. That line can back a CloudWatch metric filter if the application wants an alarm.
- **Rollout and rollback.** Opt-in. Removing the variables restores today's output on the next cold start or configuration update. No data migration.

## 5. Gaps and observations

- The issue does not say how a list is written in one setting. Section 6 step 2 settles it: comma-separated, whitespace around entries trimmed, empty entries ignored.
- The issue's example `accountNumber` conflicts with its suggested lowercase-only allowlist (row 8).
- The issue does not mention the JSON-in-string Skip test (row 13), which would silently skip bodies holding only custom labels.
- "Exact" means the whole run of label characters, as for `pass`, `pin` and `otp` today. `my.pin` matches the exact word `pin` because `.` is not a label character. This should be stated in the docs.
- Tests that encode current behavior: none needs to change when the variables are unset. `README.md:295` is the only documentation sentence that becomes false (Decision 1).

## 6. Proposed approach

Files: `src/lib/tools/utils.js`, new `src/lib/utils/SanitizeLabels.class.js` (internal), `types/lib/tools/index.d.ts` (comment only), new unit and property test files under `test/utils/`, `test/utils/sanitize-performance-tests.jest.mjs`, `test/logging/debug-and-log-sanitize-integration-tests.jest.mjs`, `docs/features/tools/README.md`, `docs/01-advanced-implementation-for-web-service/configuration-options.md`, `CHANGELOG.md`.

1. **Setting** (Decisions 1 and 2). Two environment variables, read by `sanitize()` on each call and memoized on their raw values: `CACHE_DATA_SANITIZE_LABELS` adds substring words, `CACHE_DATA_SANITIZE_EXACT_LABELS` adds exact words.
2. **Parsing.** Split on commas, trim, drop empty entries, fold to lowercase, deduplicate. Accept an entry only if it matches `^[A-Za-z0-9_-]{1,64}$`. Keep at most 50 accepted entries per variable; entries past 50 are rejected. Measured cost (row 15) allows more, but 50 is far above any realistic list and keeps the pattern small.
3. **Invalid input** (Decision 3). Rejected entries are dropped, accepted entries apply, and one `DebugAndLog.warn` per distinct raw value names the variable, the number of rejected entries and their 1-based positions, never their text. `sanitize()` still never throws.
4. **Pattern.** Custom substring words are appended, escaped, to the substring alternation; custom exact words to the exact alternation. The `{0,256}` bounds, lookbehinds, value rules, Authorization-family rule, URL rule and flags are unchanged. With nothing accepted, the source equals `SANITIZE_SECRET_PATTERN_SOURCE`.
5. **Skip test.** Custom words of both kinds are appended, escaped, to the Skip test pattern, so a JSON string holding only a custom label is parsed and masked.
6. **Modes.** Values under custom labels use the same mode as every other value: whatever `shouldMaskAll` says for the call, and for `DebugAndLog` Full mode in production and Tail mode otherwise.
7. **Tests** as in Section 4.2.
8. **Documentation** as in Section 4.2. `README.md:295` is reworded to say that `sanitize()` does not choose the mode from the environment but does read the two label variables.
9. **CHANGELOG** (Decision 4) in the final task of `tasks.md`: an entry under `### Added` in `v1.4.2 (unreleased)`. It names both variables, says which kind of match each adds, and gives the allowed characters, the case folding, the limits (50 entries of 1 to 64 characters per variable), the invalid-entry behavior (dropped, warning without the entry text) and that unset means no change. It says to set the same list in every stage, and links `[Spec: 1-4-2-sanitize-let-an-application-add-its-own-label]` and [#276](https://github.com/63Klabs/cache-data/issues/276). It carries the sub-bullet "This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do." The spec directory keeps its `1-4-2` name.

Alternatives considered:

| Alternative | Why not chosen |
|-------------|----------------|
| A. `options.labels` on `sanitize()` only | Does not reach `DebugAndLog` (claim 7) |
| B. `options.labels`, with `DebugAndLog` reading the environment and passing it | Keeps `sanitize()` free of environment reads, but direct callers must pass the list on every call, which the issue's expected behavior rules out. Not chosen (Decision 1) |
| C. `Config.init()` option or a setter | Global state set from handler code, after the package loads, so earlier log lines miss the labels. `Config.init()` is the application config surface, not the logging one |
| D. Splice custom words into `SANITIZE_LABEL` at load | Breaks the Skip test word extraction and crashes the module for a word with a digit or hyphen (row 14). Load-time reads also make tests need module isolation |
| E. Accept caller regular expressions | Gives up the linear-time guarantee and the injection guard |

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| I1. Add custom words to the JSON-in-string Skip test (row 13) | Include | Without it, the feature misses `event.body`, the main thing logged | S | Low |
| I2. Monotonicity property test (P-b) | Include | Guards the fail-safe direction for every future word | S | Low |
| I3. Do not echo rejected entries in the warning | Include | A mis-pasted secret must not be logged by the code meant to hide it | S | Low |
| N1. `SANITIZE_WORD_LIST_GROUP` throws at module load if a built-in word ever gets a digit or hyphen (row 14) | Note | Loud failure that every test would catch. No built-in word has one today | | |
| N2. Custom words that occur in `authorization` (such as `auth`) mask the scheme word of an `Authorization` value | Note | More masking, not less. Documented rather than prevented | | |
| N3. A custom label that keeps a scheme word, like the Authorization family | Note | Not requested. Would need its own rule kind | | |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| A configured name changes the pattern's shape or slows it | Allowlist without metacharacters, escaping, caps of 50 entries of 64 characters, no new quantifier, doubling-ratio timing test at the caps |
| An invalid entry turns off masking | Only that entry is dropped (Decision 3); built-in and other custom labels still apply. P-b guards it |
| The warning logs a mis-pasted secret | It reports counts and positions only |
| Require cycle between `utils.js` and `DebugAndLog` | Lazy require inside the warning path; a test loads `utils.js` first and `DebugAndLog` first and checks both work |
| Tests leak `process.env` changes into other tests in the same worker | Restore in `afterEach`; memo keyed on the raw value so a restored value takes effect immediately |
| Property generators draw a custom word by accident | Test custom words contain two adjacent letters; `neighborKey` draws none; premise test |
| Over-masking from broad words hides debug data | Documented. Tail mode outside production keeps the last characters |
| Teams set the list in `PROD` only, and `TEST` prints tails | Docs say to set the same list in every stage |
| A new public setting ships in a PATCH, against AGENTS.md section 2.2 (Decision 4, user choice over the recommended C) | The setting is opt-in and changes nothing when unset, so a `~1.4.x` consumer sees no difference until it sets a variable. The CHANGELOG entry records the departure. Residual: tools that read semver to detect new features will not see one |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| 1 | (Q1, A) `sanitize()` itself reads the label settings from environment variables on each call, memoized on the raw values. No `options.labels` parameter, no `Config.init()` option, no setter | Every call gets the labels from cold start: direct callers, console `DebugAndLog` and the Powertools path. Follows the `CACHE_DATA_*` convention and the `ClientIpResolver` read-and-memoize pattern. `README.md:295` is reworded, since `sanitize()` now reads the environment for labels (it still does not choose the mode from it). No type declaration change |
| 2 | (Q2, A) Two variables: `CACHE_DATA_SANITIZE_LABELS` adds substring words, `CACHE_DATA_SANITIZE_EXACT_LABELS` adds exact (whole-name) words | Uses the two rule slots #274 created. Each kind covers a case the other cannot |
| 3 | (Q3, A) An invalid entry is dropped and the valid ones apply. One `DebugAndLog.warn` per distinct raw value gives the variable name, the count and the 1-based positions of rejected entries, never their text. `sanitize()` never throws | Keeps as much masking as possible and the never-throws contract `DebugAndLog` relies on. Not echoing entries keeps a mis-pasted secret out of the logs |
| 4 | (Q4, A) Ship in v1.4.2 as PATCH, under `### Added`, with the "departs from AGENTS.md section 2.2" sub-bullet. The spec directory keeps its `1-4-2` name | User choice over the recommended C: one release carries all the `sanitize()` enhancements. Residual risk recorded in Section 8 |

Spin-offs: none. N1 to N3 in Section 7 are notes and need no issue.

## 10. Open questions and recommendations

No open questions.
