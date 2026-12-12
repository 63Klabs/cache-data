# sanitize() parses an oversize JSON string before applying its length limit

> **Status**: Locked on 2026-12-11
> **Issue**: [ISSUE.md](ISSUE.md) ([#280](https://github.com/63Klabs/cache-data/issues/280))
> **Reviewed against**: `dev` at `0e61ccd` on 2026-12-11. Timings were measured on Node v24.15.0 with throwaway scripts in `/tmp` that import `src/lib/tools/index.js`. No repository file was changed.

## 1. Summary

`sanitize()` accepts a string argument. It calls `JSON.parse()` on it, then `JSON.stringify()` on the result, and only then compares the length with `SANITIZE_MAX_INPUT_LENGTH` (200,000). A top-level string of several megabytes that holds JSON is therefore built into a full object graph and written out again before it is dropped. A 4.2 MB JSON string takes about 25 ms, against about 6 ms for a non-JSON string of the same size. About 18 ms of the 25 ms is the parse.

The cost reaches only a **top-level string argument**. A JSON string nested inside an object is already rejected by the length check before any parse, so that case costs one linear stringify pass (4.2 MB took 5.7 ms). The issue does not say this, and it narrows the exposure to applications that pass a raw body string directly, for example `DebugAndLog.debug("body", event.body)`.

The fix (Decision 1): in `sanitize()`, when the argument is a string longer than 200,000 characters, return `{ message: "Input exceeds maximum allowed length" }` before `JSON.parse()` and before `JSON.stringify()`. The existing post-stringify check stays, because a JSON string can grow when it is parsed and written back. One class of input changes: a JSON string longer than 200,000 characters whose compact form fits (pretty-printed JSON, or JSON padded with whitespace or `\uXXXX` escapes) is accepted today and is rejected after the fix. The change fails closed, since a rejected input returns a message and no log content. The issue's second option (a bounded `JSON.stringify()` for objects) is not taken (Decision 2), because a replacer function slows the common path by about 2.6 times.

The same change corrects the documented return value of `sanitize()` (Decision 4). The JSDoc and `types/lib/tools/index.d.ts` say it returns an object, but a string that holds a JSON primitive returns that primitive (`sanitize("123")` is `123`), and so does an object whose `toJSON()` returns one, such as a `Date`. The correction is to the documentation only: the declared TypeScript type stays `object` for compatibility, and no runtime behavior changes for it (Decision 5).

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | `sanitize()` runs `JSON.parse()` and `JSON.stringify()` before the length check when `obj` is a string | Confirmed | `src/lib/tools/utils.js:641-647` (parse), `:655` (stringify), `:661` (limit check) |
| 2 | A non-JSON string costs one linear pass | Confirmed | `JSON.parse` throws at the first bad token, then `{ value: obj }` is stringified once. 4.2 MB: 6.3 ms |
| 3 | A JSON string is parsed into a full graph, then stringified again, before the check | Confirmed | 4.2 MB array of small objects: 25.2 ms total, of which parse alone is 18.4 ms and stringify alone 7.0 ms |
| 4 | An object argument is stringified once before the check | Confirmed | `utils.js:655`. 4.2 MB object: 7.0 ms |
| 5 | Timings of 45 to 55 ms for 5.7 MB JSON, 4 to 6 ms for non-JSON, 277 ms and 81 ms at 26.9 MB | Partially confirmed | Same shape, lower absolute values on this machine: 13.0 MB JSON string 73.7 ms, non-JSON 17.2 ms, object 21.5 ms. The ratio of about 4 to 1 between JSON string and non-JSON string matches. Absolute numbers vary by machine and are not a test input |
| 6 | 5.7 MB is close to the Lambda synchronous payload limit | Confirmed | The Lambda quota is 6 MB for a synchronous request ([Lambda quotas](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html)) |
| 7 | "An application that logs a request body can be made to spend this time on each log call" | Partially confirmed | True only when the body string is the top-level argument. A body inside an event object is rejected before parsing (the "Object holding the JSON as a string member" row in Section 3). The package itself passes SDK response objects to `DebugAndLog`, not strings (`src/lib/dao-cache.js:278`, `:455`), so only application code can trigger it |
| 8 | `DebugAndLog` calls `sanitize()` on every object it writes; after #275 also on the Powertools path | Confirmed | `src/lib/tools/DebugAndLog.class.js:484` (Powertools path), `:530` (console path). `obj` is passed whatever its type |
| 9 | "Memory spent scales with the input" | Confirmed, small | A 5.5 MB array of small objects held 11 MB of heap once parsed. At the 6 MB payload limit that is about 12 MB, which is not an out-of-memory risk on a function of 512 MB or more |
| 10 | Checking raw length changes one edge case: whitespace padding | Partially confirmed | It changes more than padding. Pretty-printed JSON is the common case: a 317,782 character `JSON.stringify(x, null, 2)` that compacts to 197,781 is accepted today. `\uXXXX` escapes too: 450,001 raw compacts to 150,001 and is accepted today. See Section 5 |
| 11 | A string at or under the limit still needs the post-check | Confirmed (new) | `"[" + "1e20,"... + "]"` of 50,001 characters grows to 220,001 characters once parsed and written back, and is rejected today. The check at `utils.js:661` must stay |
| 12 | Constraint: same return values for inputs that fit; `sanitize()` never throws and never returns or logs error text | Confirmed as constraints | `utils.js:669-672` returns a fixed message and does not read `error`. The catch comment says why |
| 13 | Existing `sanitize()` unit and property tests must pass unchanged | Unverifiable by reading, verified at implementation | No test passes a top-level string over 200,000 characters (searched `test/utils`, `test/logging`, `test/powertools`). The final tasks run `npm test`, `npm test -- test/documentation/` and `npm run test:types`, and every existing test must pass unchanged |

## 3. Current state

**Code path** (`src/lib/tools/utils.js:638-675`):

1. If `obj` is a string, `JSON.parse(obj)` replaces it with the parsed value. A parse error wraps it as `{ value: obj }`. This is outside the `try` that guards the rest, so it relies on its own `try/catch` at `:642-647`.
2. Inside the main `try`, `shouldMaskAll` is read, then `JSON.stringify(obj)` builds `strObj`.
3. If `strObj.length > 200000`, return the length message.
4. Otherwise `maskJsonTextNested(strObj)` and a final `JSON.parse()`.

**Why the order exists.** The parse-first handling dates from v1.1.0 (`583eed7`, 2024-11-12). The length limit came later, in `8fe14df` (2025-04-08, v1.1.4 development), and was placed after the stringify because the limit is defined on the JSON text, which only exists after the stringify. Spec `1-4-2-sanitize-masks-only-part-of-a-secret-value` (Decision 8) later made the oversize result message-only. The sibling spec `1-4-2-sanitize-does-not-mask-a-secret-inside-a-json` says the limit bounds the work of the whole call ("bounded by the 200,000 character limit"), so a parse before the check is a gap in that argument, not a deliberate choice.

**What the measurements show about where the cost lands** (Node v24.15.0, `shouldMaskAll: true`, array of small objects, median of 5):

| Input | Size | `sanitize()` | `JSON.parse` alone | `JSON.stringify` alone |
|-------|-----:|-------------:|-------------------:|-----------------------:|
| JSON string | 0.8 MB | 4.6 ms | 2.9 ms | 1.5 ms |
| Non-JSON string, same length | 0.8 MB | 1.2 ms | | |
| Object | 0.8 MB | 1.5 ms | | |
| JSON string | 4.2 MB | 25.2 ms | 18.4 ms | 7.0 ms |
| Non-JSON string | 4.2 MB | 6.3 ms | | |
| Object | 4.2 MB | 7.0 ms | | |
| Object holding the JSON as a string member | 4.2 MB | 5.7 ms | | |
| JSON string | 13.0 MB | 73.7 ms | 42.9 ms | 21.8 ms |
| Valid 4.2 MB JSON followed by `x` (not JSON) | 4.2 MB | 27.6 ms | | |

The last row matters: a string that fails to parse only at its end costs the same as valid JSON, so an "is it JSON?" shortcut cannot avoid the parse.

**Behavior outside the issue's scope that the change must keep:**

- `sanitize()` can return a value that is not an object. JSDoc (`utils.js:616`) and `types/lib/tools/index.d.ts:2281` and `:2302` say the return is an object. Measured:

  | Input | Result |
  |-------|--------|
  | `"123"`, `"-1.5e3"` | `123`, `-1500` |
  | `"null"`, `"1e400"` | `null` (`Infinity` is written as `null`) |
  | `"true"`, `"false"` | `true`, `false` |
  | `'"token=abcdefghijk1234"'` (a JSON string literal) | `"token=******1234"`, masked |
  | `new Date(0)` | `"1970-01-01T00:00:00.000Z"` |
  | `new String("token=abcdefghijk1234")`, `new Number(7)` | `"token=******1234"`, `7` |
  | `{ toJSON() { return null; } }` | `null` |
  | `5`, `true`, `null` (outside the declared `object \| string` parameter type) | `5`, `true`, `null` |
  | `undefined`, a function, a symbol | `{ message: "Error sanitizing object" }`, as documented |

  Masking still applies to a primitive string result. Only the documented type is wrong.
- A non-JSON string of length `n` is accepted when `n + 12 <= 200000`: measured, 199,988 characters accepted and 199,989 rejected. The wrapper `{"value":""}` adds 12 characters and escapes add more, so a non-JSON string over 200,000 characters is always rejected today. A raw-length check at 200,000 changes nothing for non-JSON strings.

## 4. Review

### 4.1 Security

- **Weakness class.** CWE-400 (uncontrolled resource consumption) at low severity. Cost is linear in the input size: about 6 ms per megabyte for a JSON string, and about 12 MB of heap at the 6 MB Lambda payload limit. There is no amplification beyond a few times the input size and no hang. It needs an application that passes an attacker-influenced string straight to the logger.
- **Disclosure.** The issue is public and labelled `enhancement`, the repository and `.kiro/specs/` are published, and severity is low. No special handling is needed. The PLAN does not need to hold exploit detail beyond the table above.
- **Fail direction.** Rejecting earlier returns the same fixed message the oversize path returns today. It prints no part of the input and nothing is lost that was a secret, so the change is fail-closed. The one thing lost is that a pretty-printed oversize body that used to be masked and logged now logs as the length message.
- **Error text.** The new check is a length comparison on a string. It cannot throw and has no error value that could quote the input. The existing rule at `utils.js:669-672` (do not log or return the error) is unaffected.
- **Trust boundary.** `sanitize()` is exported as `tools.sanitize` and called by application code with arbitrary input. The check belongs in `sanitize()` itself, not in `DebugAndLog`, so direct callers get the bound.

### 4.2 Software engineering

- **Smallest change.** One `if` at the top of `sanitize()` for `typeof obj === "string"` and `obj.length > SANITIZE_MAX_INPUT_LENGTH`. It reuses the existing constant and the existing message literal. The literal appears once today (`utils.js:662`); a second use should share one constant rather than repeat the text.
- **The post-check must stay.** A JSON string can be smaller than the limit raw and larger once parsed and written back (claim 11). Removing the check at `:661` would let that input through to `maskJsonTextNested()`.
- **No whole-string scan is possible without a cost of its own.** The compact length of a JSON string is unknowable without tokenizing it. Whitespace is unbounded, so no multiple of the limit preserves every input that is accepted today. Any raw bound is a deliberate cut (Decision 1).
- **Option 2 (bounded `JSON.stringify` for objects).** A replacer function on a 118 KB object took 0.49 ms per call against 0.19 ms for plain `JSON.stringify` (2.6 times, 50-call batches: 24.6 ms against 9.3 ms). Under-limit objects are the normal case, so the common path would slow to save work on an input that the caller built in memory already. A replacer also cannot stop `JSON.stringify` without throwing a sentinel, which brings its own error-handling path in a function that must not throw. Not taken (Decision 2).
- **Tests that exist and are affected.**
  - `test/utils/sanitize-value-rules-unit-tests.jest.mjs:427-465` covers oversize for object input. It still passes and stays the home of object-input oversize cases.
  - `test/utils/sanitize-json-string-unit-tests.jest.mjs:364` covers oversize for a body inside an object. Unaffected.
  - `test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs:360` checks the Powertools path returns the message for oversize. Unaffected, but it confirms the user-visible result stays the same.
  - `test/helpers/sanitize-6adcff3.mjs`, `sanitize-1e531ef.mjs` and `sanitize-v1-4-1.mjs` are frozen copies of earlier versions used as comparison oracles. None is the current implementation, so a comparison for this change needs a new frozen copy of the current `sanitize()` (the existing pattern) or an in-test reference built from the old order.
  - `test/utils/sanitize-performance-tests.jest.mjs` times only inputs under the limit. It stays as is. The issue asks for a spy and no timing assertion for the new behavior.
- **The spy test.** A test that `JSON.parse` is not called with the oversize string needs to filter calls by argument (`spy.mock.calls.some(([arg]) => arg === input)`), because Jest and other code also call `JSON.parse`. A call count of zero would be flaky. It also needs `jest.restoreAllMocks()` in `afterEach`, per `test-requirements`.
- **Property tests.** `test-execution-monitoring` rules 9 and 10 apply: a generator for "strings around the limit" must not filter on the predicate under test. Build strings from a safe-by-construction shape (a length drawn from a range, a fixed filler) and assert the result against a reference, rather than filtering on `length > limit` and asserting `length > limit`.
- **Documentation to keep in sync.** JSDoc in `utils.js` (`:597-598`, `:613` and `:616` describe the limit, the string handling and the return value), the mirrored text in `types/lib/tools/index.d.ts:2262-2281`, `docs/features/tools/README.md:301` ("Large and unserializable input"), and `CHANGELOG.md`. The documentation tests (`test/documentation/`, including `property/jsdoc-return-type-format-tests.jest.mjs`, which checks the `@returns` format) and `scripts/audit-documentation.mjs` must pass.
- **Return-type correction (Decision 4).** `test/types/consumer-tools.ts:29-30` assigns the result of `sanitize()` on an object to a variable typed `object`, and `npm run test:types` compiles it with `strict: true`. The declared return type stays `object` (Decision 5), so that file and consumer code keep compiling.

### 4.3 Cloud engineering

- **Where it lands.** Lambda compute, inside the application's own logging call. No template, IAM, KMS or stack change.
- **Cost and scaling.** Lambda bills by duration. A request body of 5.7 MB logged at the top level adds about 30 ms of compute per log call today. With the recommended change it adds none for a string over 200,000 characters. The memory cost (about 2 times the input) goes away for rejected strings.
- **Stages.** `DebugAndLog` uses Full mode in production and Tail mode in `DEV` and `TEST`. The new check precedes mode selection, so behavior is the same in all stages.
- **Observability.** Callers that depend on seeing a pretty-printed body over 200,000 characters in CloudWatch will see the length message instead, in every stage. CloudWatch Logs Insights queries on the message text keep working; queries on the body's fields would stop matching.
- **Rollout and rollback.** Ships as a library release. Rollback is pinning the previous version. No stored data or contract is affected.

## 5. Gaps and observations

1. **The issue understates the behavior change.** It names whitespace padding. Pretty-printed JSON and `\uXXXX`-escaped JSON are accepted the same way today (claim 10). Both are realistic bodies: `JSON.stringify(body, null, 2)` indented output compacts to about 62% of its size in the measured case.
2. **No multiple of the limit preserves every accepted input.** Whitespace between tokens is unbounded, so a larger bound (the issue's second sub-option) only moves the line. It trades a bigger worst-case parse for fewer rejected inputs. A bound of `K` times the limit costs about `K` times 1 ms for the parse of a rejected input (parse measures 4.4 ms per megabyte).
3. **The bound is on the raw string, and growth is still possible.** A string at or below the limit can grow past it (claim 11), so the work for an accepted-then-rejected input is still bounded by the raw limit and not by zero. That is about 1 ms for 200,000 characters.
4. **The limit's meaning in the documentation changes slightly.** It now reads "the JSON text of the input is longer than 200,000", and would read "a string, or the JSON text, longer than 200,000". The docs and JSDoc need one added sentence.
5. **No test passes a top-level oversize string today.** The new tests are additions. Nothing existing needs to change unless the full suite shows otherwise.
6. **`String` objects.** A `String` object (`new String("...")`) has `typeof` `"object"`, so it takes the object path today and is stringified as a string value. The check does not touch it. The package does not produce one. Note only.
7. **Return type.** The documented return type is wrong for more than JSON primitive strings: `Date`, boxed primitives, and objects whose `toJSON()` returns a primitive do the same (Section 3 table). The corrected documentation covers them all (Decisions 4 and 5).
8. **Affected version range: v1.1.5 through v1.4.1.** The parse-first order dates from v1.1.0 (`583eed7`). The length limit was added in `8fe14df` on 2025-04-08, the date of the `## 1.1.5 (2025-04-08)` heading in `CHANGELOG.md`, which lists the `sanitize()` hardening of that commit. The sibling 1.4.2 entry for the same code also gives v1.1.5. Git tags start at v1.3.16, so the tags cannot confirm it. Resolved by reading; no decision needed.

## 6. Proposed approach

At the top of `sanitize()`, before the existing string handling at `utils.js:641`:

1. If `typeof obj === "string"` and `obj.length > SANITIZE_MAX_INPUT_LENGTH` (the bound is the limit itself, Decision 1), return the oversize message object. Do not call `JSON.parse()` or `JSON.stringify()`. Use one shared constant for the message so the two return sites cannot drift.
2. Keep everything else as is: the parse, the wrap for non-JSON, the stringify, the post-stringify check at `:661`, the masking and the final parse. The return values for every input that fits, and the fallback values for every input that does not, stay the same.
3. The new check is a string length comparison, so it cannot throw. It runs before `options` is read. The oversize message does not depend on `options` (Decision 8 of spec `1-4-2-sanitize-masks-only-part-of-a-secret-value`: the message is the same in both modes).

   One edge changes. Today, a string over the limit passed with an `options` object whose `shouldMaskAll` getter throws returns `{ message: "Error sanitizing object" }`, because `options` is read inside the `try` before the length check (`utils.js:652-655`). After the change it returns the length message. Only a hostile `options` reaches it. Requirements state it and a unit test pins it.
4. Do not bound the `JSON.stringify()` of an object argument (Decision 2).
5. Correct the documented return value (Decisions 4 and 5). Documentation only; no runtime behavior changes for this item.
   - In `utils.js`, the `@returns` type becomes `{Object|Array.<*>|string|number|boolean|null}`. `test/documentation/property/jsdoc-return-type-format-tests.jest.mjs:103` rejects a bare `Array`, so it is written `Array.<*>`. The text says the result is a sanitized copy: an object or array for object or JSON-object input, and a string, number, boolean or `null` when the input is a string that holds a JSON primitive, or an object that serializes to one, such as a `Date`, a boxed primitive, or an object whose `toJSON()` returns a primitive. A primitive string result is still masked. It also names the two message objects, as today.
   - In `types/lib/tools/index.d.ts`, the comment gets the same text, plus one sentence saying that the declared type is `object` for compatibility and that the result can be one of the primitives listed. The declaration at `:2302` does not change.
   - The `@param obj` line, in both files, names the new rule: a string longer than 200,000 characters is not parsed and returns the length message.
   - `docs/features/tools/README.md` gets the same two facts in its "Large and unserializable input" paragraph.

**Tests** (all `.jest.mjs`, in `test/utils/`):

- Unit tests for a JSON string and a non-JSON string at 199,999, 200,000 and 200,001 characters (raw), in both modes, with the expected result for each: the sanitized value, and the length message at the first rejected length (for non-JSON, 199,989 already rejects through the post-check, so the boundary test for non-JSON pins both 199,988 accepted and 199,989 rejected).
- A pretty-printed JSON string over 200,000 characters whose compact form is under the limit returns the length message (Decision 1).
- A padded string (`{"a":"b"}` followed by whitespace to over 200,000 characters) returns the length message (Decision 1).
- A spy test that `JSON.parse` and `JSON.stringify` are not called with an oversize string input (filtering calls by argument).
- A growth case (`1e20` repeated, raw under the limit, compact over) still returns the length message through the post-check.
- A throwing `options` getter with an oversize string returns the length message. With an in-range string it returns `{ message: "Error sanitizing object" }`, as before.
- Unit tests that pin the documented return values of Section 3's table (`"123"`, `"null"`, a JSON string literal holding a label pair, a `Date`), so the corrected documentation is backed by a test. These pass today, because no runtime behavior changes.
- A property test over generated strings and lengths around the limit, comparing the new function against a frozen copy of the current implementation for every input where the two must agree (every string at or under the limit, every non-JSON string, every object), and asserting the length message for strings over the limit.
- No existing test changes, including `test/types/consumer-tools.ts`. `npm test`, `npm test -- test/documentation/` and `npm run test:types` must pass.

**Documentation**: JSDoc for `sanitize()` (the limit paragraph, the `@param obj` line and the `@returns` line), the same text in `types/lib/tools/index.d.ts`, and the "Large and unserializable input" paragraph in `docs/features/tools/README.md`, which also gets one sentence on non-object results.

**CHANGELOG** (Decision 3), in `## v1.4.2 (unreleased)`:

- Under **Changed**: a string argument longer than 200,000 characters returns `{ message: "Input exceeds maximum allowed length" }` without being parsed. A JSON string that is longer than that but compacts to 200,000 or fewer, such as pretty-printed JSON, used to be masked and now returns the message. Affects v1.1.5 through v1.4.1. Pass the parsed object instead. A sub-bullet carries the PATCH-departure note used by the sibling entries. Spec link and `addresses [#280](https://github.com/63klabs/cache-data/issues/280)`.
- Under **Fixed**: the return-value documentation correction (Decisions 4 and 5). It says that `sanitize()` can return a string, number, boolean or `null` for the inputs listed in Section 3, that the declared TypeScript type stays `object`, and that no output changed. Documentation only. Spec link only, since #280 does not report it.

**Alternatives considered**

| Alternative | Why not chosen |
|-------------|----------------|
| Raw check at a multiple of the limit (issue sub-option) | Preserves more pretty-printed inputs but needs a second, arbitrary constant, and no multiple covers all (Gap 2). Rejected in Decision 1 |
| Bound `JSON.stringify()` of objects with a replacer (issue option 2) | 2.6 times slower on the common path, needs a sentinel throw. Rejected in Decision 2 |
| Leave the order and document the cost (issue option 3) | Zero compatibility risk, but leaves a roughly 4 times cost per rejected input and contradicts the limit's purpose of bounding the work. Rejected in Decision 1 |
| Tokenize the string to count compact length before parsing | A linear scan that still costs time proportional to the input, so it only bounds cost at the scan, not at the limit. Adds a hand-written scanner to a function with an existing scanner's worth of regex risk |
| Put the check in `DebugAndLog` instead | `sanitize()` is exported, and direct callers would stay exposed |

## 7. Related improvements

| Item | Class (Include / Spin off / Note) | Rationale | Effort | Risk |
|------|-----------------------------------|-----------|--------|------|
| 1. Share the length-message literal as one constant | Include | Two return sites would repeat the text. Small and needed to keep them in sync | S | Low |
| 2. JSDoc and `index.d.ts` say `sanitize()` returns an object, but a JSON primitive string, a `Date` and other objects that serialize to a primitive return a primitive | Include (Decisions 4 and 5) | Same function, same release, and the new JSDoc text sits next to the wrong `@returns`. Documentation only | S | Low |
| 3. Bounded stringify for object arguments | Note only (Decision 2) | Measured as a net loss on the common path | M | Medium |
| 4. Remaining linear cost of a nested oversize string (about 1.4 ms per megabyte for the escape-stringify) | Note only | Needs an object walk to avoid, which costs more than it saves | M | Medium |
| 5. `sanitize()` documentation lists limits in several places (JSDoc, `index.d.ts`, `docs/features/tools/README.md`) | Note only | Existing duplication, kept in sync by the documentation tests | | |
| 6. Widen the declared TypeScript return type of `sanitize()` to `object \| string \| number \| boolean \| null` | Note only, for the next major version | Accurate, but a changed return type is breaking under AGENTS.md sections 2.1 and 9.3 (Decision 5). No issue is created now | S | Medium |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| An application passes a pretty-printed or escaped JSON string over 200,000 characters and relied on seeing it masked | The change is documented as a behavior change in the CHANGELOG with the affected range. The result is the same fixed message the limit already returns, so no secret is printed. Applications can pass the parsed object instead |
| A throwing `options` getter plus an oversize string now returns the length message, not the error message | Pinned by a unit test. Documented in Section 6. Only reachable from a hostile `options` |
| A spy test on `JSON.parse` is flaky because Jest calls `JSON.parse` too | Filter calls by the input argument and restore mocks in `afterEach` |
| A generated property test is vacuous or violates the generator rule | Build inputs safe by construction and compare to a frozen copy of the current implementation, per `test-execution-monitoring` rules 9 and 10 |
| Release classification: a changed default for an edge input is MAJOR by AGENTS.md section 2.2 | Same disposition as the other 1.4.2 `sanitize()` entries, which ship as PATCH with an explicit note (Decision 3) |
| TypeScript users still see `object` for inputs that return a primitive | The `index.d.ts` comment states the real return values and why the declared type is kept. Widening the type is listed in Section 7, item 6, for the next major version |
| The new `@returns` union fails the JSDoc format test | Write `Array.<*>`, not a bare `Array` (`jsdoc-return-type-format-tests.jest.mjs:103`), and run `npm test -- test/documentation/` |
| `types/lib/tools/index.d.ts` and the JSDoc drift | The documentation validation tests and `npm run test:types` run in `npm test` and CI; run both before finishing |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| 1 | A string argument longer than 200,000 characters (`SANITIZE_MAX_INPUT_LENGTH`) returns the length message before `JSON.parse()` and `JSON.stringify()`. The post-stringify check stays (Q1: A) | The limit exists to bound the work of one call. No multiple of the limit keeps every accepted input, and a rejected input prints nothing, so the change fails closed |
| 2 | The `JSON.stringify()` of an object argument is not bounded (Q2: A) | A replacer made the common path about 2.6 times slower, and a nested body string is already rejected before any parse |
| 3 | Ships in v1.4.2 under **Changed**, with the PATCH-departure sub-bullet the sibling `sanitize()` entries use (Q3: A) | Labelled `enhancement`, low severity, and the user-visible effect is a changed result for one class of input |
| 4 | The return-value documentation correction is folded into this change, not spun off (Q4: B) | Small, in the same function and the same release |
| 5 | The correction is documentation only. The JSDoc and the `index.d.ts` comment state the real return values; the declared TypeScript type stays `object`; no runtime behavior changes (Q5: A) | Breaks no consumer and keeps Decision 4 small. A wider type is a breaking change, left for the next major version (Section 7, item 6) |

## 10. Open questions and recommendations

No open questions.
