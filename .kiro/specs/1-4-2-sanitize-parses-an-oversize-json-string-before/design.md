# Design Document

## Overview

`sanitize()` in `src/lib/tools/utils.js` parses a string argument and stringifies the result before it compares the JSON text with `SANITIZE_MAX_INPUT_LENGTH` (200,000). This design covers the requirements in [requirements.md](requirements.md). Decisions, claims, gaps and steps are in [PLAN.md](PLAN.md).

The code change is one `if` at the top of `sanitize()` and one shared constant. When `obj` is a string longer than 200,000 characters, `sanitize()` returns a new `{ message: "Input exceeds maximum allowed length" }` before it reads `options`, before `JSON.parse()` and before `JSON.stringify()` (Requirements 1, 3 and 4). Everything after that `if` stays as it is, including the Post-stringify check (Requirement 2).

Everything else is documentation and tests:

- The JSDoc and the `types/lib/tools/index.d.ts` comment state the new rule and the real return values. The declared TypeScript type stays `object` (Requirements 5, 6 and 8).
- `docs/features/tools/README.md` gets the same two facts (Requirement 8).
- A Frozen oracle, one unit test file and one property test file are added (Requirement 7).
- Two entries go in `CHANGELOG.md`, one under Changed and one under Fixed (Requirement 9).

No export, signature, option, environment variable, dependency or declared type changes (Requirement 5).

## Design goals

1. The cost of a rejected Oversize string does not depend on its length: one `typeof` and one length comparison (Requirement 1).
2. Every input that is not an Oversize string gives the result of the Frozen oracle (Requirement 2).
3. The two oversize return sites share one message text and each returns a new object (Requirement 4).
4. The documentation matches what the code returns, with no change to what the code returns for it (Requirement 6).
5. Every new test is deterministic, uses no timing assertion, and fails on the Current implementation where the behavior changes (Requirement 7).

## Pre-design measurements

Probes on 2026-12-11 against `dev` at `0e61ccd`, Node v24.15.0, run as `node -e` from the repository root against `src/lib/tools/utils.js`. No file was written. `git show 0e61ccd:src/lib/tools/utils.js` is identical to the working tree file, and the last commit to change it is `64c67e8`.

**Results of the Current implementation**, the same in no options, Tail mode and Full mode unless shown:

| Input | Raw length | Compact form | Result |
|-------|-----------:|-------------:|--------|
| `{"token":"` + `.` x (n - 12) + `"}`, n = 199,999 and 200,000 | n | n | Tail `{ token: "******...." }`, Full `{ token: "**********" }` |
| The same, n = 200,001 | 200,001 | 200,001 | Length message |
| `.` x 199,988 (non-JSON) | 199,988 | | `{ value: <input> }` |
| `.` x 199,989, 199,999, 200,000, 200,001 | | | Length message, through the Post-stringify check |
| `{\n  "note": "` + `.` x (n - 16) + `"\n}`, n = 200,005 | 200,005 | 200,000 | `{ note: <filler> }`, masked and returned |
| The same, n = 200,006 | 200,006 | 200,001 | Length message |
| `JSON.stringify(Array.from({ length: 5500 }, (_, i) => ({ id: i, token: "EXAMPLE-" + i })), null, 2)` | 289,282 | 190,281 | Masked array: Tail `token: "*******E-0"`, Full `token: "**********"` |
| `{"a":"b"}` + spaces to 200,001 | 200,001 | 9 | `{ a: "b" }` |
| `{"a":"` + `\u0041` x 33,335 + `"}` | 200,018 | 33,343 | `{ a: "AAA..." }` |
| `"[" + Array(10000).fill("1e20").join(",") + "]"` | 50,001 | 220,001 | Length message |
| `.` x 200,001 with an `options` whose `shouldMaskAll` getter throws | | | Error message |
| `"plain text"` with the same `options` | | | Error message |
| `.` x 200,001 with an `options` whose getter counts reads | | | 1 read |
| `"123"`, `"null"` | | | `123`, `null` |
| `'"token=abcdefghijk1234"'` | | | Tail `"token=******1234"`, Full `"token=**********"` |
| `new Date(0)` | | | `"1970-01-01T00:00:00.000Z"` |
| `new String("token=abcdefghijk1234")`, `new Number(7)` | | | `"token=******1234"`, `7` |
| `new String(".".repeat(200001))` | | | Length message (object path) |
| `5`, `true`, `null`, `{ toJSON() { return null; } }`, `[1, "a"]`, `{}` | | | `5`, `true`, `null`, `null`, `[1, "a"]`, `{}` |
| `undefined`, a function, a symbol, a circular object | | | Error message |
| `{ note: ... }` with JSON text 199,999 and 200,000 | | | The object; 200,001 gives the Length message |

**Cost of the mask scan by filler character**, mean of 5 calls on a value of about 200,000 characters:

| Filler | `{ note: <filler> }` | Non-JSON string | Pretty-printed `note` |
|--------|--------------------:|----------------:|----------------------:|
| `x` | 163 ms | 164 ms | 164 ms |
| `.`, ` `, `~`, `!`, `#` | 1.4 to 2.0 ms | 1.3 to 1.8 ms | 1.6 to 2.5 ms |

The `x` cost is linear: 21 ms at 25,000 characters, 41 ms at 50,000, 82 ms at 100,000 and 163 ms at 199,000. See F1.

## Findings

These do not conflict with the requirements. They change how the tests are written.

- **F1: a long run of Label characters is slow to scan, so the generators avoid it.** `SANITIZE_LABEL` starts with `[a-z0-9_\-]{0,256}` under the `i` flag, so the scan does up to 256 steps at each position of a run of letters, digits, `_` or `-`. A 200,000-character value of `x` costs about 164 ms; one of `.` costs about 2 ms. The work stays linear and bounded by the Limit, and it is existing behavior outside this spec. The property generators draw filler only from `.`, ` `, `~`, `!` and `#`, which are outside that class and need no JSON escape, so 100 runs in three modes against two implementations stay within a few seconds. The unit tests use `.` for the same reason. This is noted so the filler choice is not "simplified" to `x`.
- **F2: Jest restores mocks after each test.** `jest.config.mjs` sets `clearMocks: true` and `restoreMocks: true`. The spy test still calls `jest.restoreAllMocks()` in `afterEach` (Requirement 7.3), and installs its spies inside each test, never in `beforeAll`.
- **F3: no existing test spies on `JSON`.** The spy test therefore carries a control: a short JSON string must show a `JSON.parse` call with that exact argument. If the control fails, the spy does not see the calls `sanitize()` makes, and the negative assertions would be vacuous.
- **F4: the Frozen oracle is self-contained.** Lines 43 to 673 of `utils.js` at `0e61ccd` run from the JSDoc of `obfuscate()` to the closing `};` of `sanitize()`. Nothing in that range uses `require`, `DataHasher`, `safeClone`, `printMsg` or `module.exports`; the only `require` is inside a JSDoc example. The copy needs only an `export` line.
- **F5: a `String` object is not a String argument.** `typeof new String("...")` is `"object"`, so the new check does not apply and it keeps the object path (gap 6). A unit test pins this against the Frozen oracle.
- **F6: the throwing-getter result changes only for an Oversize string.** For a String argument of at most the Limit, `options` is still read inside the `try`, so a throwing getter still returns the Error message (Requirement 3.2).

## Architecture

```
sanitize(obj, options)
  ├─ typeof obj === "string" && obj.length > SANITIZE_MAX_INPUT_LENGTH   (new)
  │    └─ return { message: SANITIZE_OVERSIZE_MESSAGE }                  (new, options not read)
  ├─ typeof obj === "string": JSON.parse(obj), or wrap as { value: obj } (unchanged)
  └─ try
       ├─ read options.shouldMaskAll                                     (unchanged)
       ├─ strObj = JSON.stringify(obj)                                   (unchanged)
       ├─ typeof strObj !== "string" → Error message                     (unchanged)
       ├─ strObj.length > SANITIZE_MAX_INPUT_LENGTH                      (unchanged check)
       │    └─ return { message: SANITIZE_OVERSIZE_MESSAGE }             (literal replaced by the constant)
       ├─ return JSON.parse(maskJsonTextNested(strObj, shouldMaskAll))   (unchanged)
     catch → Error message                                               (unchanged)
```

## Components and interfaces

### Module constant (new)

Directly after the line `const SANITIZE_MAX_INPUT_LENGTH = 200000; // Adjustable`, which stays unchanged (Requirement 5.3), add:

```javascript
const SANITIZE_OVERSIZE_MESSAGE = "Input exceeds maximum allowed length";
```

It is not added to `module.exports` (Requirements 4.1 and 5.1).

### `sanitize()` (changed)

Today:

```javascript
const sanitize = function (obj, options) {
	// If obj is already a string, convert it to an object
	if (typeof obj === 'string') {
```

becomes:

```javascript
const sanitize = function (obj, options) {
	// >! A string longer than the limit is rejected before it is parsed, so the cost of a rejected string does not grow with its size.
	// >! The check on the JSON text below stays, because a JSON string can grow when it is parsed and written back
	if (typeof obj === "string" && obj.length > SANITIZE_MAX_INPUT_LENGTH) {
		return { "message": SANITIZE_OVERSIZE_MESSAGE };
	}
	// If obj is already a string, convert it to an object
	if (typeof obj === 'string') {
```

and, inside the `try`:

```javascript
		if (strObj.length > SANITIZE_MAX_INPUT_LENGTH) {
			return { "message": "Input exceeds maximum allowed length" };
		}
```

becomes:

```javascript
		if (strObj.length > SANITIZE_MAX_INPUT_LENGTH) {
			return { "message": SANITIZE_OVERSIZE_MESSAGE };
		}
```

Notes:

- The check is the first statement, so it runs before `options` is read and before any other work on `obj` (Requirements 1.3 and 3.3). `typeof` and `.length` on a primitive string cannot throw, so the check sits outside the `try` and `sanitize()` still never throws (Requirement 4.3).
- The comparison is `>` against `SANITIZE_MAX_INPUT_LENGTH`, with no second constant and no multiple (Requirement 1.5). A string of exactly 200,000 characters takes the old path (Requirement 1.6).
- Each return builds a new object literal, so a caller that changes one result does not change the next (Requirement 4.2).
- The returned object holds only the constant text. Nothing is logged (Requirement 4.4).
- The existing `// >!` comment above the Post-stringify check, the parse, the `{ value: obj }` wrap, the stringify, the mask, the final parse and the `catch` block are unchanged and keep their order (Requirements 2.3, 2.5 and 4.5).
- The existing line `if (typeof obj === 'string') {` keeps its single quotes. Only new lines use double quotes, so the diff stays small.
- The object path is not touched (Requirement 2.6).

### JSDoc of `sanitize()` in `src/lib/tools/utils.js` (changed)

Replace the limit paragraph:

```javascript
 * Input whose JSON text is longer than 200,000 characters is not sanitized.
 * The result is then `{ message: "Input exceeds maximum allowed length" }`.
 * If the object cannot be stringified or sanitized, the result is
 * `{ message: "Error sanitizing object" }`. sanitize() does not throw.
```

with:

```javascript
 * A string longer than 200,000 characters, or input whose JSON text is longer
 * than 200,000 characters, is not sanitized. The result is then
 * `{ message: "Input exceeds maximum allowed length" }`. A string is measured
 * before it is parsed, so a pretty-printed or padded JSON string longer than
 * 200,000 characters returns this message even when its compact form is
 * shorter. Pass the parsed object to have it masked.
 * If the object cannot be stringified or sanitized, the result is
 * `{ message: "Error sanitizing object" }`. sanitize() does not throw.
```

Replace the `@param obj` line with (Requirement 8.2):

```javascript
 * @param {Object|string} obj - Object to sanitize. A string longer than 200,000 characters is not parsed and returns `{ message: "Input exceeds maximum allowed length" }`. A shorter JSON string is parsed first; any other string is wrapped as `{ value: obj }`
```

Replace the `@returns` line with (Requirements 6.1 to 6.3):

```javascript
 * @returns {Object|Array.<*>|string|number|boolean|null} A sanitized copy of the input. It is an object or array for an object, an array, a string that holds a JSON object or array, or a string that is not JSON (wrapped as `{ value: obj }`). It is a string, number, boolean or `null` for a string that holds a JSON primitive, such as `"123"`, and for an object that serializes to one, such as a `Date`, a boxed primitive or an object whose `toJSON()` returns a primitive. A string result is still masked. Oversize input returns `{ message: "Input exceeds maximum allowed length" }`, and input that cannot be sanitized returns `{ message: "Error sanitizing object" }`
```

`Array.<*>` passes `hasProperArrayNotation()` in `test/documentation/property/jsdoc-return-type-format-tests.jest.mjs`, which rejects a bare `Array`. The `@param` name, its type and the `options` lines do not change. The four `@example` blocks do not change and still give the output they show (Requirement 8.6). No example is added.

### `types/lib/tools/index.d.ts` comment (changed)

In the comment above `export function sanitize(...)`, make the same limit paragraph change, and replace the two lines:

```typescript
 * @param obj - Object to sanitize. A JSON string is parsed first; any other string is wrapped as `{ value: obj }`
 ...
 * @returns A sanitized copy of the object, or one of the two message objects described above
```

with:

```typescript
 * @param obj - Object to sanitize. A string longer than 200,000 characters is not parsed and returns `{ message: "Input exceeds maximum allowed length" }`. A shorter JSON string is parsed first; any other string is wrapped as `{ value: obj }`
 ...
 * @returns A sanitized copy of the input. It is an object or array for an object, an array, a string that holds a JSON object or array, or a string that is not JSON (wrapped as `{ value: obj }`). It is a string, number, boolean or `null` for a string that holds a JSON primitive, such as `"123"`, and for an object that serializes to one, such as a `Date`, a boxed primitive or an object whose `toJSON()` returns a primitive. A string result is still masked. Oversize input returns `{ message: "Input exceeds maximum allowed length" }`, and input that cannot be sanitized returns `{ message: "Error sanitizing object" }`. The declared return type is `object` for compatibility; the result can also be a string, number, boolean or `null`, as listed here.
```

The declaration `export function sanitize(obj: object | string, options?: { shouldMaskAll?: boolean }): object;` does not change (Requirement 5.2), so `test/types/consumer-tools.ts` keeps compiling unchanged (Requirement 5.4).

## Behavior by input

| Input | Before | After | Requirement |
|-------|--------|-------|-------------|
| String argument longer than 200,000, any content | Parsed or wrapped, stringified, then usually the Length message | Length message, no parse, no stringify, `options` not read | 1.1 to 1.4 |
| Pretty-printed, padded or `\uXXXX`-escaped JSON string longer than 200,000 whose Compact form fits | Masked and returned | Length message | 1.7 |
| Oversize string with a throwing `shouldMaskAll` getter | Error message | Length message | 3.1 |
| String argument of at most 200,000 | Frozen oracle result | Same | 2.1, 2.4 |
| Growth string of at most 200,000 whose JSON text exceeds the Limit | Length message, through the Post-stringify check | Same | 2.3 |
| String argument of at most 200,000 with a throwing getter | Error message | Same | 3.2 |
| Object, array, `Date`, `String` object, boxed primitive, `undefined`, value outside the parameter type | Frozen oracle result | Same | 2.2, F5 |

## Error handling

- The new check cannot throw. It returns only the constant text (Requirements 4.3 and 4.4).
- The `catch` block and its comment are unchanged (Requirement 4.5).
- No logging is added.

## Correctness properties

- **Property O1: agreement at or under the Limit.** For every generated String argument `s` with `s.length <= 200000`, built as compact JSON, pretty-printed JSON, whitespace-padded JSON, `\uXXXX`-escaped JSON, a growth array or non-JSON text, `sanitize(s, o)` deep-equals `sanitize0e61ccd(s, o)` for each `o` in no options, Tail mode and Full mode. Validates Requirements 1.6, 2.1, 2.3 and 7.6.
- **Property O2: rejection over the Limit.** For every generated String argument `s` with `s.length > 200000`, in the same shapes, `sanitize(s, o)` deep-equals the Length message for each mode. Validates Requirements 1.1, 1.4, 1.7 and 7.7.
- **Property O3: objects unchanged.** For every generated object, array or `String` object, including ones whose JSON text is 199,999, 200,000 and 200,001 characters and nearby, `sanitize(v, o)` deep-equals `sanitize0e61ccd(v, o)` for each mode. Validates Requirements 2.2, 2.6 and 7.8.

The unit tests cover what a generator does not reach: the spy test, the `options` getters, the fresh-object rule, the pinned return values, fixed non-string arguments and console silence.

## Testing strategy

No test starts a child process, calls `npm test`, calls AWS or asserts a timing. `test/utils/sanitize-performance-tests.jest.mjs` and the three existing oracles are not changed (Requirements 7.11 and 7.12). Every new file imports `describe`, `it`, `expect` and, where used, `jest` and `afterEach` from `@jest/globals`. Values are made up, such as `EXAMPLE-not-a-real-token-0123456789`.

Shared constants in both test files:

```javascript
const LIMIT = 200000;
const LENGTH_MESSAGE = { message: "Input exceeds maximum allowed length" };
const ERROR_MESSAGE = { message: "Error sanitizing object" };
const MODES = [["no options", undefined], ["Tail mode", { shouldMaskAll: false }], ["Full mode", { shouldMaskAll: true }]];
```

### Frozen oracle: `test/helpers/sanitize-0e61ccd.mjs`

Built from `git show 0e61ccd:src/lib/tools/utils.js`, lines 43 to 673, with no change (F4), between this header and footer:

```javascript
/* eslint-disable -- verbatim copy of the pre-change implementation; it is an oracle and must not be edited to satisfy lint */
/**
 * Oracle: sanitize() before spec 1-4-2-sanitize-parses-an-oversize-json-string-before.
 *
 * Copied from src/lib/tools/utils.js at commit 0e61ccd (v1.4.2 after spec
 * 1-4-2-debugandlog-objects-bypass-sanitize-on-the), lines 43 to 673,
 * with no change to the logic.
 *
 * Purpose: the reference output for properties O1 and O3 in
 * test/utils/property/sanitize-oversize-string-property-tests.jest.mjs and for the
 * "Current implementation" cases in test/utils/sanitize-oversize-string-unit-tests.jest.mjs.
 * This file must not change, and src/ must not import it.
 */
// ... lines 43 to 673 of src/lib/tools/utils.js at 0e61ccd ...
export { sanitize as sanitize0e61ccd };
```

The task that creates it checks the copy with `diff` against `git show 0e61ccd:src/lib/tools/utils.js | sed -n 43,673p`, and runs `node -e` to confirm that the export loads and gives `{ token: "******...." }` for the 199,999-character compact row above.

### File A: `test/utils/sanitize-oversize-string-unit-tests.jest.mjs`

Header comment: purpose (Requirements 1 to 4 and 6.6 of this spec), setup (no mocks except the spies in U7 and the console spies in U10; all values made up), teardown (`jest.restoreAllMocks()` in `afterEach`), related tests (`test/utils/sanitize-value-rules-unit-tests.jest.mjs` for object-input oversize, `test/utils/sanitize-json-string-unit-tests.jest.mjs`, `test/utils/property/sanitize-oversize-string-property-tests.jest.mjs`, `test/helpers/sanitize-0e61ccd.mjs`), and F1 and F3 as known constraints.

Imports: `sanitize` from `../../src/lib/tools/index.js`, `sanitize0e61ccd` from `../helpers/sanitize-0e61ccd.mjs`. The file has one top-level `afterEach(() => { jest.restoreAllMocks(); })`.

Helpers:

```javascript
// Compact JSON string of exactly `length` characters. Filler "." is outside the Label class (F1)
const compactJson = (length) => "{\"token\":\"" + ".".repeat(length - 12) + "\"}";
const nonJson = (length) => ".".repeat(length);
```

Every case in U1, U2 and U4 to U6 runs in all three `MODES` with `describe.each` or `it.each`.

| ID | Test | Requirements |
|----|------|--------------|
| U1 | `compactJson(199999)` and `compactJson(200000)` give `{ token: "******...." }` with no options and in Tail mode, `{ token: "**********" }` in Full mode, and equal `sanitize0e61ccd()`. `compactJson(200001)` gives `LENGTH_MESSAGE` | 1.1, 1.6, 2.1, 7.1.1 |
| U2 | `nonJson(199988)` gives `{ value: nonJson(199988) }` and equals `sanitize0e61ccd()`. `nonJson(199989)`, `nonJson(199999)`, `nonJson(200000)` and `nonJson(200001)` give `LENGTH_MESSAGE` | 1.1, 2.4, 7.1.2 |
| U3a | `pretty = JSON.stringify(Array.from({ length: 5500 }, (_, i) => ({ id: i, token: "EXAMPLE-" + i })), null, 2)`. Premise: `pretty.length > LIMIT` and `JSON.stringify(JSON.parse(pretty)).length <= LIMIT`. Premise: `sanitize0e61ccd(pretty)` is an array of 5,500 items. Assert: `sanitize(pretty, o)` is `LENGTH_MESSAGE` in each mode | 1.7.1, 7.1.3 |
| U3b | `padded = "{\"a\":\"b\"}" + " ".repeat(LIMIT + 1 - 9)`. Premise: length 200,001, and `sanitize0e61ccd(padded)` is `{ a: "b" }`. Assert: `LENGTH_MESSAGE` in each mode | 1.7.2, 7.1.3 |
| U3c | `escaped = "{\"a\":\"" + "\\u0041".repeat(33335) + "\"}"`. Premise: length 200,018, Compact form 33,343, and `sanitize0e61ccd(escaped).a` is `"A".repeat(33335)`. Assert: `LENGTH_MESSAGE` in each mode | 1.7.3, 7.1.3 |
| U4 | `growth = "[" + Array(10000).fill("1e20").join(",") + "]"`. Premise: length 50,001, Compact form 220,001. Assert: `LENGTH_MESSAGE` in each mode, equal to `sanitize0e61ccd()` | 2.3, 7.1.4 |
| U5a | `throwing = { get shouldMaskAll() { throw new Error("EXAMPLE"); } }`. `sanitize(nonJson(200001), throwing)` and `sanitize(compactJson(200001), throwing)` do not throw and give `LENGTH_MESSAGE` | 3.1, 4.3, 7.1.5 |
| U5b | `sanitize("plain text", throwing)` and `sanitize(compactJson(100), throwing)` give `ERROR_MESSAGE`, equal to `sanitize0e61ccd()` | 3.2, 7.1.5 |
| U5c | A counting `options` (`get shouldMaskAll() { reads++; return true; }`). `sanitize(nonJson(200001), counting)` leaves `reads` at 0. Control: `sanitize("plain text", counting)` makes `reads` at least 1, so the counter works | 1.3, 3.3 |
| U6 | For the Raw-length path (`nonJson(200001)`) and the Post-stringify path (`nonJson(199989)`): take `first`, set `first.message = "changed"` and `first.extra = 1`, call again. `second` equals `LENGTH_MESSAGE` and is not `first` (`not.toBe`) | 4.2, 7.1.6 |
| U7 | See "Spy test" below | 1.2, 7.2, 7.3 |
| U8 | Pinned returns: `sanitize("123")` is `123`, `sanitize("null")` is `null`, `sanitize('"token=abcdefghijk1234"')` is `"token=******1234"`, `sanitize(new Date(0))` is `"1970-01-01T00:00:00.000Z"`. Each also equals `sanitize0e61ccd()` | 6.6, 7.4 |
| U9 | Non-String arguments, in each mode, equal `sanitize0e61ccd()`: `{}`, `{ token: "EXAMPLE-not-a-real-token-0123456789" }`, `[1, "a"]`, `new Date(0)`, `new String("token=abcdefghijk1234")`, `new String(".".repeat(200001))`, `new Number(7)`, `undefined`, `5`, `true`, `null`, `() => 1`, `Symbol("s")`, `10n`, a circular object and `{ toJSON() { return null; } }` | 2.2, F5 |
| U10 | Console spies on `log`, `info`, `warn`, `error` and `debug` with `mockImplementation()`. `sanitize("{\"token\":\"EXAMPLE-not-a-real-token-0123456789\",\"pad\":\"" + ".".repeat(LIMIT) + "\"}", o)` makes no console call, and `JSON.stringify()` of the result does not contain `EXAMPLE` | 4.4 |

**Spy test (U7).** Inside each test, after the input is built:

```javascript
const parseSpy = jest.spyOn(JSON, "parse");
const stringifySpy = jest.spyOn(JSON, "stringify");
const result = sanitize(input, options);
const parsedInput = parseSpy.mock.calls.some(([arg]) => arg === input);
const stringifiedInput = stringifySpy.mock.calls.some(([arg]) =>
	arg === input ||
	(arg !== null && typeof arg === "object" && Object.getOwnPropertyDescriptor(arg, "value")?.value === input));
```

- U7a: `input = compactJson(200001)`, in each mode. `parsedInput` and `stringifiedInput` are `false`, and `result` equals `LENGTH_MESSAGE`.
- U7b: `input = nonJson(200001)`, in each mode. Same assertions.
- U7c (control, F3): `input = "{\"a\":\"b\"}"`. `parsedInput` is `true`.

The spies keep their real implementations. Calls are filtered by argument, never counted, because Jest and other code also call `JSON.parse` and `JSON.stringify` (Requirement 7.2). `Object.getOwnPropertyDescriptor()` reads the `value` member without running a getter on an object some other code passed in. `jest.restoreAllMocks()` runs in the file's `afterEach` (Requirement 7.3).

### File B: `test/utils/property/sanitize-oversize-string-property-tests.jest.mjs`

Header comment: properties O1 to O3, the requirements they validate, the construction of each shape and why no generator needs a filter, F1, and that no `seed` is passed because the global `FC_SEED` hook seeds every call (Requirement 7.13).

Imports: `fc` from `fast-check`, `sanitize` from `../../../src/lib/tools/index.js`, `sanitize0e61ccd` from `../../helpers/sanitize-0e61ccd.mjs`.

Generators, safe by construction. Every builder returns exactly `length` characters, so no draw is filtered:

```javascript
// Filler characters are outside the Label class [a-z0-9_-] (F1) and need no JSON escape
const FILLERS = [".", " ", "~", "!", "#"];
const KEYS = ["note", "token", "password", "user"];
// The four JSON whitespace characters
const PADS = [" ", "\n", "\t", "\r"];
// Each prefix makes JSON.parse() fail at its first or second character
const NON_JSON_PREFIXES = ["plain ", "token=", "#"];
const SHAPES = ["compact", "pretty", "padded", "escaped", "growth", "nonJson"];
// Longest fixed part of any shape: padded with an 8-character key is 27 characters
const MIN_LENGTH = 64;

const escapeOf = (character) => "\\u" + character.charCodeAt(0).toString(16).padStart(4, "0");

const buildString = ({ shape, length, filler, key, pad, split, prefix }) => {
	switch (shape) {
		case "compact":
			return "{\"" + key + "\":\"" + filler.repeat(length - key.length - 7) + "\"}";
		case "pretty":
			return "{\n  \"" + key + "\": \"" + filler.repeat(length - key.length - 12) + "\"\n}";
		case "padded": {
			const core = "{\"" + key + "\":\"EXAMPLE-0123\"}";
			const total = length - core.length;
			const lead = Math.floor((total * split) / 100);
			return pad.repeat(lead) + core + pad.repeat(total - lead);
		}
		case "escaped": {
			const body = length - key.length - 7;
			return "{\"" + key + "\":\"" + escapeOf(filler).repeat(Math.floor(body / 6)) + filler.repeat(body % 6) + "\"}";
		}
		case "growth": {
			const text = "[" + Array(Math.floor((length - 1) / 5)).fill("1e20").join(",") + "]";
			return text + " ".repeat(length - text.length);
		}
		default:
			return prefix + filler.repeat(length - prefix.length);
	}
};

const stringArgument = (lengthArbitrary) => fc
	.record({
		shape: fc.constantFrom(...SHAPES),
		length: lengthArbitrary,
		filler: fc.constantFrom(...FILLERS),
		key: fc.constantFrom(...KEYS),
		pad: fc.constantFrom(...PADS),
		split: fc.integer({ min: 0, max: 100 }),
		prefix: fc.constantFrom(...NON_JSON_PREFIXES)
	})
	.map((fields) => ({ ...fields, text: buildString(fields) }));

const lengthAtMostLimit = fc.oneof(
	fc.constantFrom(LIMIT - 1, LIMIT),
	fc.integer({ min: LIMIT - 64, max: LIMIT }),
	fc.integer({ min: MIN_LENGTH, max: LIMIT })
);
// Minimum is LIMIT + 1 in every branch, so no draw is at or under the Limit (Requirement 7.9)
const oversizeLength = fc.oneof(
	fc.constant(LIMIT + 1),
	fc.integer({ min: LIMIT + 1, max: LIMIT + 64 }),
	fc.integer({ min: LIMIT + 1, max: 3 * LIMIT })
);

const smallValue = fc.oneof(fc.stringMatching(/^[a-zA-Z0-9 .~=-]{0,24}$/), fc.integer(), fc.boolean(), fc.constant(null));
const smallObject = fc.dictionary(fc.constantFrom(...KEYS, "apiKey", "Authorization"), smallValue, { maxKeys: 5 });
const jsonTextLength = fc.oneof(
	fc.constantFrom(LIMIT - 1, LIMIT, LIMIT + 1),
	fc.integer({ min: LIMIT - 64, max: LIMIT + 64 })
);
// JSON text of exactly `length` characters: {"key":"..."} adds key + 7, [".."] adds 4, a String object adds 2
const sizedValue = fc
	.record({ kind: fc.constantFrom("member", "array", "boxed"), key: fc.constantFrom(...KEYS), filler: fc.constantFrom(...FILLERS), length: jsonTextLength })
	.map(({ kind, key, filler, length }) => ({
		length,
		value: kind === "member" ? { [key]: filler.repeat(length - key.length - 7) }
			: kind === "array" ? [filler.repeat(length - 4)]
			: new String(filler.repeat(length - 2))
	}));
const objectArgument = fc.oneof(smallObject, fc.array(smallObject, { maxLength: 3 }), sizedValue.map(({ value }) => value));
```

- The O2 generator is not filtered on `length > LIMIT`; every branch of `oversizeLength` starts at `LIMIT + 1` (Requirement 7.9).
- The pretty, padded and escaped shapes reach JSON whose Compact form fits: pretty drops 5 characters when compacted, so it fits from `LIMIT + 1` to `LIMIT + 5`; padded compacts to at most 27; escaped compacts to about one sixth of its length (Requirement 7.7).
- `fc.stringMatching(/^[a-zA-Z0-9 .~=-]{0,24}$/)` values are at most 24 characters, so a small object stays far below the Limit and the long-Label-run cost of F1 does not apply.

| ID | Test | `numRuns` |
|----|------|-----------|
| G1 | Generator premise: for every draw of `stringArgument(lengthAtMostLimit)` and `stringArgument(oversizeLength)`, `text.length === length`. For every draw of `sizedValue`, `JSON.stringify(value).length === length`. These check the construction, not O1 to O3 | 100 each |
| G2 | Generator premise, fixed draws: pretty at `LIMIT + 1` and `LIMIT + 5`, padded at `LIMIT + 1` and escaped at `LIMIT + 1` each have a Compact form of at most `LIMIT`, and `sanitize0e61ccd()` does not return `LENGTH_MESSAGE` for them. This shows O2 covers inputs whose result changes | |
| O1 | For each draw of `stringArgument(lengthAtMostLimit)`, in each mode, `sanitize(text, o)` equals `sanitize0e61ccd(text, o)` | 100 |
| O2 | For each draw of `stringArgument(oversizeLength)`, in each mode, `sanitize(text, o)` equals `LENGTH_MESSAGE` | 100 |
| O3 | For each draw of `objectArgument`, in each mode, `sanitize(value, o)` equals `sanitize0e61ccd(value, o)` | 100 |

No `fc.assert` passes a `seed` option (Requirement 7.9). O1, O2 and O3 pass a 60,000 ms timeout as the third argument of `it()`. At about 2 ms per call (F1), O1 costs about 1.2 seconds per 100 runs.

### Fail-before checks

Run both new files against the unchanged source before the code change (Requirement 7.14). Expected:

- **Fail:** U3a, U3b and U3c (the `LENGTH_MESSAGE` assertion; the premises pass), U5a, U5c (the 0-read assertion), U7a, U7b and O2.
- **Pass:** U1, U2, U4, U5b, the U5c control, U6, U7c, U8, U9, U10, G1, G2, O1 and O3.

Each failure must show the masked value or the Error message where the Length message is expected, a read count of 1, or a recorded `JSON.parse` or `JSON.stringify` call with the input. A test that fails for any other reason, or a test in the Fail list that passes, is fixed in the test before the code change.

## Documentation changes

### `docs/features/tools/README.md`, "Large and unserializable input"

Replace the paragraph:

> If the JSON text of the object is longer than 200,000 characters, `sanitize()` does not sanitize it. It returns `{ message: "Input exceeds maximum allowed length" }` and nothing else, in both modes. If the object cannot be converted to JSON (for example a circular reference or a `BigInt`), it returns `{ message: "Error sanitizing object" }`. `sanitize()` does not throw.

with:

> If a string passed to `sanitize()` is longer than 200,000 characters, or the JSON text of the input is longer than 200,000 characters, `sanitize()` does not sanitize it. It returns `{ message: "Input exceeds maximum allowed length" }` and nothing else, in both modes. A string is measured before it is parsed, so a pretty-printed or whitespace-padded JSON string longer than 200,000 characters returns this message even when its compact form is shorter. Pass the parsed object instead to have it masked. If the object cannot be converted to JSON (for example a circular reference or a `BigInt`), it returns `{ message: "Error sanitizing object" }`. `sanitize()` does not throw.
>
> `sanitize()` can return a string, number, boolean or `null` instead of an object: for a string that holds a JSON primitive, such as `"123"`, and for an object that serializes to one, such as a `Date`, a boxed primitive or an object whose `toJSON()` returns a primitive.

The admonition that follows the paragraph stays (Requirement 8.5).

## CHANGELOG entries

Under `## v1.4.2 (unreleased)`, append to the end of `### Changed`, after the entry titled "XML and RSS render 2xx as success" (Requirements 9.3 to 9.6):

```markdown
- **`sanitize()` rejects a string longer than 200,000 characters before parsing it** - A string argument longer than 200,000 characters now returns `{ message: "Input exceeds maximum allowed length" }` without being parsed, so the time and memory spent on a rejected string no longer grow with its size. This includes a string passed to `DebugAndLog`. A JSON string longer than 200,000 characters whose compact form is 200,000 characters or fewer, such as pretty-printed JSON or JSON padded with whitespace or `\uXXXX` escapes, used to be masked and logged, and now returns the message. Strings of 200,000 characters or fewer and objects give the same result as before. Affects v1.1.5 through v1.4.1. To have such a body masked, pass the parsed object instead of the string. [Spec: 1-4-2-sanitize-parses-an-oversize-json-string-before](.kiro/specs/1-4-2-sanitize-parses-an-oversize-json-string-before/) addresses [#280](https://github.com/63klabs/cache-data/issues/280)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
```

Append to the end of `### Fixed`, after the entry titled "`settings.contentType` is used for a response with no body" and its sub-bullet (Requirements 9.7 and 9.8):

```markdown
- **`sanitize()` return value documentation** - The JSDoc and the type declaration comment of `sanitize()` said it returns an object. It can also return a string, number, boolean or `null`: for a string that holds a JSON primitive, such as `"123"` or `"null"`, and for an object that serializes to one, such as a `Date`. The JSDoc, the type declaration comment and the tools documentation now list these results. The declared TypeScript return type stays `object`, and no output changed. Affects the documentation of v1.1.0 through v1.4.1. [Spec: 1-4-2-sanitize-parses-an-oversize-json-string-before](.kiro/specs/1-4-2-sanitize-parses-an-oversize-json-string-before/)
```

Neither entry has exploit steps, payloads or code that reproduces the cost (Requirement 9.9). No other line of `CHANGELOG.md` changes (Requirement 9.10).

## Files changed

| File | Change |
|------|--------|
| `src/lib/tools/utils.js` | `SANITIZE_OVERSIZE_MESSAGE`, the Raw-length check, the Post-stringify return, and the JSDoc limit paragraph, `@param obj` and `@returns` of `sanitize()` |
| `types/lib/tools/index.d.ts` | The comment above `sanitize()` only |
| `docs/features/tools/README.md` | The "Large and unserializable input" paragraph and one new paragraph |
| `CHANGELOG.md` | One Changed entry, one Fixed entry |
| `test/helpers/sanitize-0e61ccd.mjs` | New Frozen oracle |
| `test/utils/sanitize-oversize-string-unit-tests.jest.mjs` | New |
| `test/utils/property/sanitize-oversize-string-property-tests.jest.mjs` | New |
| `.kiro/specs/1-4-2-sanitize-parses-an-oversize-json-string-before/` | This spec |

No other file changes, including `src/lib/tools/DebugAndLog.class.js`, `src/lib/dao-cache.js`, `package.json`, `package-lock.json`, `test/types/consumer-tools.ts`, the three existing oracles and `test/utils/sanitize-performance-tests.jest.mjs` (Requirements 5.4, 7.11, 7.12 and 10.6).

## Traceability

| Requirement | Design section | Tests |
|-------------|----------------|-------|
| 1.1 to 1.6 | `sanitize()` (changed) | U1, U2, U5c, U7a, U7b, O2 |
| 1.7 | Behavior by input | U3a to U3c, O2, G2 |
| 2.1, 2.3, 2.4 | `sanitize()` notes | U1, U2, U4, O1 |
| 2.2, 2.6 | `sanitize()` notes, F5 | U9, O3 |
| 2.5 | Architecture | O1, O3 |
| 3.1 to 3.3 | `sanitize()` notes, F6 | U5a to U5c |
| 4.1, 4.5, 4.6 | Module constant, `sanitize()` (changed) | Diff review in task 3.1 |
| 4.2 to 4.4 | `sanitize()` notes, Error handling | U5a, U6, U10 |
| 5.1 to 5.4 | Components, Files changed | `npm run test:types`, `git status` in task 6.3 |
| 6.1 to 6.5 | JSDoc, `index.d.ts` comment | `npm test -- test/documentation/` |
| 6.6 | Pre-design measurements | U8 |
| 7.1 to 7.16 | Testing strategy, Fail-before checks | Files A and B, task 2.4 |
| 8.1 to 8.7 | JSDoc, `index.d.ts` comment, Documentation changes | Documentation tests, audit script |
| 9.1 to 9.10 | CHANGELOG entries | Task 6 review |
| 10.1 to 10.6 | Files changed | Tasks 4 and 6.3 |

## Related documentation

- [requirements.md](requirements.md) - the 10 requirements this design covers
- [tasks.md](tasks.md) - the implementation steps
- [PLAN.md](PLAN.md) - the assessment, Decisions 1 to 5 and the measurements behind them
- [ISSUE.md](ISSUE.md) - the original report (#280)
