# Design Document

## Overview

`sanitize()` in `src/lib/tools/utils.js` finds the value after a `key`, `secret` or `token` label with a character allowlist, so the masked span ends at the first character outside `a-z 0-9 + _ : . - /` and the rest of the value is printed. The replacement step then sorts the matches and calls `String.replace(string, string)` twice per match, which interprets `$` sequences, can hit the label instead of the value, and rescans the whole text for every match.

This design covers the requirements in [requirements.md](requirements.md). Decisions are in [PLAN.md](PLAN.md); references such as (Decision 3) and (row 14) point there. The change is:

- `utils.js`: one combined pattern with terminator-based value rules (member string, number, Secret array start, bare pair, Authorization), a single left-to-right scan that writes each masked value at its own capture position, a small element scanner for Secret arrays, a Full mode, the oversize result with no `truncated_input`, and new JSDoc. `obfuscate()` is not touched.
- `DebugAndLog.class.js`: one call site passes `{ shouldMaskAll: DebugAndLog.isProduction() }`.
- `types/lib/tools/index.d.ts` and `test/types/consumer-tools.ts`: the optional `options` parameter.
- Four new test files, one test helper (the old implementation as an oracle), an environment fix in the "Sanitize Debug and Log" block of the existing test file, `docs/features/tools/README.md` and `CHANGELOG.md`.

No export, class, file under `src/` or dependency is added (Requirement 11.5).

## Design goals

1. A value under a Label, an Authorization value and a Secret array element are masked to their real end, whatever characters they hold (Requirements 1 to 4).
2. Values the old pattern handled in full keep byte-identical Tail mode output, so the existing direct tests pass unchanged (Requirements 1.4, 2.6, 3.4, 4.4, 5.1).
3. Each replacement is written at the position where it was matched, in one pass, with no replacement-string interpretation (Requirement 8).
4. Full mode shows no character of the value and not its length; `DebugAndLog` selects it in production (Requirements 6 and 7).
5. No path prints any part of an Oversize input (Requirement 9).
6. Matching time stays linear in the input length for a fixed Label bound (Requirement 10).

## Pre-design measurements

Probes on 2026-12-10 against `a4a9b63`, Node 24.15.0. The proposed code was run as a prototype from `/tmp`, next to a copy of the `a4a9b63` `sanitize()`, and deleted afterwards. No file in the repository changed.

**Existing tests.** A copy of `test/utils/sanitize-obfuscate-tests.jest.mjs` with its import pointed at the prototype passed all 11 tests outside the "Sanitize Debug and Log" block.

**Probes** (Tail mode unless marked; values are made-up):

| Input | Old | New Tail | New Full |
|-------|-----|----------|----------|
| `{token:"abcdefghijklmnop0123456789=="}` | `******6789==` | `******89==` | `**********` |
| `{token:"abc!defghijklmnop0123456789"}` | `*********c!defghijklmnop0123456789` | `******6789` | `**********` |
| `{token:"!!!!!!!!!!!!!!!!!!!!"}` (row 9) | unchanged | `******!!!!` | `**********` |
| `{Authorization:"Bearer abcdefghijklmnop$\`"}` (row 14) | error object | `Bearer ******op$\`` | `Bearer **********` |
| `{apikey:"key"}` (row 15) | `{"api*********y":"key"}` | `{"apikey":"*********y"}` | `**********` |
| `{token:"a".repeat(1500)+"!TAIL_LEAK"}` (row 12) | 508 characters printed | `******LEAK` | `**********` |
| `{apiKeys:["abc!defghijklmnop0123456789"]}` (row 13) | unchanged | `["******6789"]` | `["**********"]` |
| `{token:"truesecretvalue1234567890"}` (row 11) | unchanged | `******7890` | `**********` |
| `{u:"https://x.example.com/?a=1&token=ab!c=d@e#f&debug=true"}` | `token=*********b!c=d@e#f&debug=true` | `token=*******e#f&debug=true` | `token=**********&debug=true` |
| `{u:"token:abcdefghijkl0123 rest"}` | `token:9999990123 rest` | `token:******0123 rest` | `token:********** rest` |
| `{cookie:"x=1; api_token=abc;def,ghi; Path=/"}` | `api_token=*********c;def,ghi; Path=/` | `api_token=*******hi; Path=/` | `api_token=********** Path=/` |
| `{token:"abcdefghijklmnop\u0001"}` (tail inside `\u0001`) | `******mnop\u0001` | `**********` | `**********` |
| `{token:'abcdefghijklmnop"xyz'}` (tail inside `\"`) | `******mnop"xyz` | `*******xyz` | `**********` |
| `{apiKeys:["",123456789,null,true,"a,b]c"]}` | error object | `["","*******789","*********l","*********e","********]c"]` | `""` kept, others `**********` |
| `{token:1.2345e+21}` | error object (tail `+21` is not a number) | `9999999921` | `9999999999` |
| `{token:123.5}` | `99999999.5` | `99999999.5` | `9999999999` |
| `{token:"", a:{token:"null"}, secret:true}` | unchanged | unchanged | unchanged |
| `{apiKeys:["abc",{x:1}]}` | unchanged | unchanged | unchanged |
| `{"token=abc":1}` (bare pair inside a key) | `{"token=*********c":1}` | `{"token=*********c":1}` | `{"token=**********":1}` |
| 200,000-character JSON text | sanitized | sanitized | sanitized |
| over 200,000 characters | `message` and `truncated_input` | `message` only | `message` only |

**Timing** (median of 3 to 21 runs, same machine):

| Input | Old | New |
|-------|----:|----:|
| `{ value: "key=".repeat(45000) }` (Requirement 10.3) | 2663.1 ms | 1.39 ms (about 1900 times faster) |
| `key=` x 20,000 then x 40,000 | 228.0 ms then 2086.2 ms (ratio 9.15) | 0.40 ms then 0.77 ms (ratio 1.94) |
| `key` + 250 `a`, x 350 then x 700 | 141.0 ms then 280.9 ms (ratio 1.99) | 126.9 ms then 255.8 ms (ratio 2.02) |
| `token="` x 12,000 then x 24,000 | 1.64 ms then 3.65 ms | 0.40 ms then 0.98 ms |
| `test/helpers/test-event.js` event (963 characters) | 0.030 ms | 0.024 ms |

The `key` + 250 `a` input is the Label's existing `{0,256}` backtracking (PLAN.md Section 4.1). It is linear in the input length and unchanged by this design. At the 200,000-character cap it costs about 290 ms on this machine.

The implementation task repeats the Requirement 10.3 measurement on the final code and adds a row here:

| Measured on | Old | New | Ratio |
|-------------|----:|----:|------:|
| 2026-12-10, `a4a9b63` plus the uncommitted implementation, Node 24.15.0, `{ value: "key=".repeat(45000) }` | 2696.3 ms (median of 3) | 0.73 ms (median of 21) | about 3,700 times faster (Requirement 10.3 asks for at least 10) |

## Architecture

### Current

```
sanitize(obj)
  ├─ string obj → JSON.parse or { value: obj }
  ├─ strObj = JSON.stringify(obj)
  ├─ sanitizeRoundOne(strObj)
  │    ├─ sanitizeInput: > 200,000 → JSON of { message, truncated_input }   (quotes escaped, nothing matches after)
  │    ├─ regex1: label …(?!null|true|false)([a-z0-9+_:.\-/]{1,1024})       stops at first other character
  │    │          | "Authorization":"<scheme> (.{1,1024}?(?<!\\)(?="))       breaks on a trailing backslash
  │    ├─ sort matches by segment length
  │    └─ per match: segment.replace(secret, obf); strObj.replace(segment, …)  $-sequences, first occurrence, O(n·m)
  ├─ sanitizeRoundTwo(strObj)
  │    ├─ sanitizeInput again
  │    └─ regex2: "label":[ ([allowlist ",]{1,1024}) ]  split on , and "       same allowlist
  └─ JSON.parse, or { message: "Error sanitizing object" } on any exception
```

### New

```
sanitize(obj, options)
  ├─ string obj → JSON.parse or { value: obj }                                  (unchanged)
  └─ try
       ├─ shouldMaskAll = options is a non-null object && Boolean(options.shouldMaskAll)
       ├─ strObj = JSON.stringify(obj); not a string → error object
       ├─ strObj.length > 200,000 → { message: "Input exceeds maximum allowed length" }
       ├─ maskJsonText(strObj, shouldMaskAll)                                    one left-to-right scan
       │    exec(SECRET_PATTERN) until null:
       │      str  → maskStringValue(valueText)       member string, to its unescaped closing quote
       │      num  → maskNumberValue(numberText)      member number
       │      arr  → maskSecretArray(text, after "[") sticky element scanner; on failure, nothing replaced
       │      bare → maskStringValue(valueText)       to space, \n, \r, \t, & or closing quote
       │      auth → maskStringValue(valueText)       scheme word and space kept
       │    copy text between matches; push masked text in place of each capture
       └─ JSON.parse(result)
     catch → { message: "Error sanitizing object" }                              (no logging)
```

### Files

| File | Change |
|------|--------|
| `src/lib/tools/utils.js` | New private constants and helpers, new `sanitize()` body and JSDoc. `sanitizeInput` removed. `obfuscate()`, `safeClone()`, `hashThisData()`, `printMsg()` and `module.exports` unchanged |
| `src/lib/tools/DebugAndLog.class.js` | `sanitize(obj)` at line 517 becomes `sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() })`. The `writeLog()` JSDoc gains one sentence on masking |
| `types/lib/tools/index.d.ts` | `sanitize` signature and JSDoc |
| `test/types/consumer-tools.ts` | One call with `options` |
| `test/utils/sanitize-obfuscate-tests.jest.mjs` | "Sanitize Debug and Log" block sets `CACHE_DATA_ENV=DEV` |
| `test/utils/sanitize-value-rules-unit-tests.jest.mjs` | New, file A |
| `test/utils/property/sanitize-property-tests.jest.mjs` | New, file B |
| `test/logging/debug-and-log-sanitize-integration-tests.jest.mjs` | New, file C |
| `test/utils/sanitize-performance-tests.jest.mjs` | New, file D |
| `test/helpers/sanitize-v1-4-1.mjs` | New, old implementation oracle |
| `docs/features/tools/README.md` | Four sections (see Documentation design) |
| `CHANGELOG.md` | One Security entry (final task) |

## Components and interfaces

All new names in `utils.js` are module-private (not in `module.exports`) and carry `@private` JSDoc. Style follows the file: tabs, double quotes, semicolons, `const` function expressions.

### Constants

```javascript
const SANITIZE_MAX_INPUT_LENGTH = 200000; // kept
const SANITIZE_FULL_MASK = "**********";
const SANITIZE_FULL_MASK_NUMBER = "9999999999";

// >! Every repetition below has disjoint alternatives and no nested quantifier,
// >! so matching is linear in the input. The Label keeps its {0,256} bounds (v1.1.5 ReDoS fix).
const SANITIZE_LABEL = String.raw`[a-z0-9_\-]{0,256}(?:key|secret|token)[a-z0-9_\-]{0,256}`;
const SANITIZE_JSON_STRING_BODY = String.raw`(?:[^"\\]|\\.)+`;
const SANITIZE_JSON_NUMBER = String.raw`-?\d+(?:\.\d+)?(?:e[+\-]?\d+)?`;
const SANITIZE_LITERAL = "(?:null|true|false)";

const SANITIZE_SECRET_PATTERN_SOURCE =
	String.raw`"?${SANITIZE_LABEL}(?:` +
		// Member: "<label>":"<value>" | "<label>":<number> | "<label>":[
		String.raw`"\s{0,10}:\s{0,10}(?:"(?!${SANITIZE_LITERAL}")(?<str>${SANITIZE_JSON_STRING_BODY})"|(?<num>${SANITIZE_JSON_NUMBER})|(?<arr>\[))` +
		// Bare pair inside a string: <label>=<value> or <label>:<value>
		String.raw`|\s{0,10}[:=]\s{0,10}(?!${SANITIZE_LITERAL}(?:[ "&]|\\[nrt]))(?<bare>(?:[^ "&\\]|\\[^nrt])+)` +
	`)` +
	// Authorization: scheme rule unchanged, value uses the member string rule
	String.raw`|"Authorization":"[a-z0-9+:_\-\/]{1,1024}\s(?<auth>${SANITIZE_JSON_STRING_BODY})"`;
const SANITIZE_SECRET_PATTERN_FLAGS = "gid";

const SANITIZE_ARRAY_ELEMENT_SOURCE = String.raw`"((?:[^"\\]|\\.)*)"|(-?\d+(?:\.\d+)?(?:[eE][+\-]?\d+)?|null|true|false)`;
const SANITIZE_VALID_JSON_NUMBER = /^-?\d+(?:\.\d+)?(?:[eE][+\-]?\d+)?$/;
```

Notes on the pattern:

- The Label, its `"?` prefix, the `i` flag, the `\s{0,10}` separators, the scheme class and the word list are the old ones (Requirement 11.4). The old pattern's `"?` after the Label is split into the member branch (closing quote present) and the bare branch (absent). That split is what lets the two forms have different terminators (Decision 3).
- `d` (`hasIndices`) gives each named group's `[start, end]`, so the replacement uses positions and never searches for text (Requirement 8.1).
- The member literal check is `(?!(?:null|true|false)")`, which tests the whole value, not a prefix (row 11). The bare check is the same with a terminator after the literal (Requirement 2.7).
- Outside JSON strings, a Label run is never followed directly by `\s*[:=]`, because keys are quoted. So the bare branch only matches inside a string.
- The pattern and the sticky element pattern are built with `new RegExp()` inside each `sanitize()` call, as the old code did. No `lastIndex` state is shared between calls (V8 caches the compiled source).

### `maskJsonText(text, shouldMaskAll)`

```javascript
const maskJsonText = function (text, shouldMaskAll) {
	const pattern = new RegExp(SANITIZE_SECRET_PATTERN_SOURCE, SANITIZE_SECRET_PATTERN_FLAGS);
	const elementPattern = new RegExp(SANITIZE_ARRAY_ELEMENT_SOURCE, "y");
	const parts = [];
	let copiedTo = 0;
	let match;
	while ((match = pattern.exec(text)) !== null) {
		const groups = match.groups;
		const spans = match.indices.groups;
		if (groups.arr !== undefined) {
			const masked = maskSecretArray(text, spans.arr[1], shouldMaskAll, elementPattern);
			if (masked !== null) {
				parts.push(text.slice(copiedTo, spans.arr[1]), masked.text);
				copiedTo = masked.end;
				pattern.lastIndex = masked.end;
			}
			continue; // not a Secret array: scanning continues inside it
		}
		let span;
		let replacement;
		if (groups.num !== undefined) {
			span = spans.num;
			replacement = maskNumberValue(groups.num, shouldMaskAll);
		} else {
			const name = (groups.str !== undefined) ? "str" : (groups.bare !== undefined) ? "bare" : "auth";
			span = spans[name];
			replacement = maskStringValue(groups[name], shouldMaskAll);
		}
		// >! Insert masked text by position. It is never passed to String.replace(),
		// >! so "$&", "$`", "$'", "$$" and "$1" in a value have no effect.
		parts.push(text.slice(copiedTo, span[0]), replacement);
		copiedTo = span[1];
	}
	parts.push(text.slice(copiedTo));
	return parts.join("");
};
```

Every match consumes at least one character, so `exec` always advances. Matches are non-overlapping and processed in text order, so the result does not depend on member order (Requirement 8.4).

### `maskSecretArray(text, start, shouldMaskAll, elementPattern)`

Reads elements from `start` (just after `[`) with the sticky pattern. After each element the next character must be `,` (continue) or `]` (done). Anything else, including `]` as the first character, an object or an array element, returns `null`, and nothing in the array is replaced (Requirement 4.5). JSON text from `JSON.stringify` has no whitespace between elements.

- String element: `""` stays `""` (Requirement 1.5). Otherwise `"` + `maskStringValue(valueText)` + `"`.
- Number, `null`, `true` or `false` element: `"` + (Full: `SANITIZE_FULL_MASK`; Tail: `obfuscate(elementText)`) + `"`, a string element as before (Requirement 4.3). The text holds only digits, `-`, `.`, `e`, `E`, `+` or letters, so no escaping is needed.

Returns `{ text, end }`, where `text` is the masked elements joined by `,` and `end` is the index of `]`. The element count and order are kept, and a `,` or `]` inside a string element is part of that element (Requirement 4.2).

When an array is not a Secret array, the main scan continues after the `[`. A member inside an object element, as in `{ apiKeys: [{ token: "…" }] }`, is then masked by its own rule. A string element next to an object element, as in `["abc", { x: 1 }]`, stays readable, as Requirement 4.5 states.

### `maskStringValue(valueText, shouldMaskAll)`

```javascript
const maskStringValue = function (valueText, shouldMaskAll) {
	if (shouldMaskAll) { return SANITIZE_FULL_MASK; }
	return maskPartialEscape(valueText, obfuscate(valueText));
};
```

`obfuscate()` is called with its default options and a fresh options object (Requirement 6.2). `SANITIZE_FULL_MASK` is a constant, so Full mode never calls `obfuscate()` with `keep: 0` (Requirement 6.6).

### `maskPartialEscape(valueText, obfuscated)` and `keptTailLength(length)`

`keptTailLength(length)` returns the number of trailing characters `obfuscate()` keeps with default options. It repeats the two lines of `obfuscate()` that compute `keep`, with a comment that points to them:

```javascript
let keep = 4;
if ((keep / length) > .25 || length <= 6) { keep = Math.min(Math.ceil(length * .25), 6); }
```

`maskPartialEscape` walks `valueText` by escape sequence (`\u` plus four characters is 6 long, any other `\x` is 2, everything else is 1) up to `tailStart = valueText.length - keep`. If a sequence starts before `tailStart` and ends after it, the characters of that sequence that fall in the tail are replaced with `*` in `obfuscated` (Requirement 6.3). The value text always starts and ends on a sequence boundary, because every value starts after a raw `"`, `=`, `:` or space and ends before a raw terminator. The walk is linear in the value length.

Property P1 (file B) compares the whole output against `obfuscate()` with an independent oracle, so any drift between `keptTailLength` and `obfuscate()` fails the suite.

### `maskNumberValue(numberText, shouldMaskAll)`

- Full: `SANITIZE_FULL_MASK_NUMBER`.
- Tail: `obfuscated = obfuscate(numberText, { char: "9" })`. If it matches `SANITIZE_VALID_JSON_NUMBER`, return it. This is the old output. Otherwise replace every non-digit with `9`. See resolution R2.

### `sanitize(obj, options)`

```javascript
const sanitize = function (obj, options) {
	if (typeof obj === "string") {
		try {
			obj = JSON.parse(obj);
		} catch (e) {
			obj = { value: obj };
		}
	}
	try {
		// >! Read options inside the try: a throwing getter returns the error object (fail-closed)
		const shouldMaskAll = (options !== null && typeof options === "object" && Boolean(options.shouldMaskAll));
		const strObj = JSON.stringify(obj);
		if (typeof strObj !== "string") {
			return { message: "Error sanitizing object" };
		}
		// >! Oversize input is dropped whole. No part of it is returned (row 16)
		if (strObj.length > SANITIZE_MAX_INPUT_LENGTH) {
			return { message: "Input exceeds maximum allowed length" };
		}
		return JSON.parse(maskJsonText(strObj, shouldMaskAll));
	} catch (error) {
		// >! Do not include or log the error: its message can quote the input
		return { message: "Error sanitizing object" };
	}
};
```

- `options` is not given a default, so `sanitize.length` stays 1, and the object is only read (Requirement 6.7).
- `JSON.stringify(undefined)` and `JSON.stringify(function)` return `undefined`. The old code reached the error object through `throw new Error("Invalid input")`. The new code returns it directly, so `sanitize()` contains no `throw` (Requirement 14.1).
- `JSON.parse` has no reviver, and nothing else parses the text (Requirement 8.6.1).

### `DebugAndLog`

```javascript
util.inspect(sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() }), { depth: null })
```

`isProduction()` reads the environment on every call (N4), so a change between calls takes effect on the next call (Requirement 7.5). An unset or unrecognized environment is `PROD` (Requirement 7.4). The `writeLog()` JSDoc gains: "Objects are passed through `sanitize()`, in Full mode when `isProduction()` is true and in Tail mode otherwise." No other line changes (Requirement 7.6).

### Types

```typescript
/**
 * (JSDoc matching the source, see Documentation design)
 */
export function sanitize(obj: object | string, options?: { shouldMaskAll?: boolean }): object;
```

`test/types/consumer-tools.ts` adds:

```typescript
const sanitizedFull: object = tools.sanitize({ apiKey: "EXAMPLE-not-a-key" }, { shouldMaskAll: true });
```

## Design resolutions

Each point is where the requirements leave room, or two requirements meet. Each one masks more than the old code or the same.

| # | Point | Resolution |
|---|-------|------------|
| R1 | Glossary: a Bare pair value "does not start with a quote" | Read as an unescaped quote, which inside a JSON string cannot occur. A bare value may start with an Escape sequence, including `\"`, so `token=\"abc\" rest` is masked up to the space. The old code left it unmasked |
| R2 | Requirement 5.1 (Tail output of a Number member equals the old output) and Requirement 8.6 (no error object for a round-trippable object) | Where the old tail parses as a JSON number, the output is identical. Where it does not (for example `1.2345e+21` keeps `+21`, and `1.5e-7` keeps `-7`), the old code returned the error object for the whole input. The new code replaces each non-digit with `9` (`9999999921`) |
| R3 | Requirement 1.6 (keys unchanged) for a key that itself holds a Bare pair, such as `{ "token=abc": 1 }` | The bare rule masks inside that key, as the old code did. Requirement 1.6 holds for every key whose text is not itself a `label=value` or `label:value` pair. The neighbor generator of file B cannot produce such a key |
| R4 | Requirement 12.1 (never print more than the old code) where the old code returned the error object | The old code printed nothing of any value in those inputs. Requirements 3.3 and 8.6 require the masked object there, so 12.1 is read against inputs where the old code returned an object. Property P7 checks it on that set |
| R5 | Where the escape fix gets the tail length | `keptTailLength()` repeats `obfuscate()`'s two `keep` lines. The alternative, padding with a character that JSON text never holds raw (NUL) and counting it, avoids the copy but depends on an unstated property of `JSON.stringify` output. P1 guards the copy |
| R6 | Whitespace terminators of a Bare pair | Exactly a raw space and the escapes `\n`, `\r`, `\t` (Requirement 2.2). Other whitespace such as U+00A0 is masked through, which over-masks |

## Result matrix

| Form | Tail mode | Full mode |
|------|-----------|-----------|
| Member value, non-empty, not a Literal | `obfuscate(valueText)`, partial escape at tail start → `*` | `**********` |
| Member value `""`, Literal string or JSON literal | unchanged | unchanged |
| Number member | `obfuscate(numberText, { char: "9" })`, non-digits → `9` if not a valid number | `9999999999` |
| Bare pair (`=` or `:`), not a Literal before a terminator | `*`-padded `obfuscate(valueText)` up to the terminator | `**********` up to the terminator |
| Authorization value with scheme | `<scheme> ` + masked value | `<scheme> **********` |
| Authorization value with no scheme | unchanged (Decision 2) | unchanged |
| Secret array, string element | masked like a member value, `""` kept | `**********`, `""` kept |
| Secret array, number or Literal element | `"obfuscate(text)"` (a string) | `"**********"` |
| Empty array, or array with an object or array element | not replaced, scan continues inside | same |
| JSON text over 200,000 characters | `{ message: "Input exceeds maximum allowed length" }` | same |
| Not serializable (circular, BigInt, `undefined`) or a throwing `options` getter | `{ message: "Error sanitizing object" }` | same |

## Error handling

- One `try` around option reading, stringify, the length check, masking and parse. Its `catch` returns the fixed error object, with no `message`, `stack` or `cause`, and writes nothing to any log (Requirements 8.5, 8.5.1, 8.5.2, 12.2). `sanitize()` runs inside `DebugAndLog`, so logging from here would recurse and could print the input.
- The first `try` (string argument) is unchanged.
- The rows that used to reach the error object for valid input (10 and 14) no longer do. P6 checks that no generated Member value reaches it (Requirement 8.6).

## Security design

- **Fail direction.** Every rule ends a value at a structural terminator or later, never at a content character. Ambiguous cases (R1, R2, R6, Requirement 2.3) mask more.
- **No more output than before (Requirement 12.1).** For a value the old code cut at position `n` and left `r` characters after the cut, the old code printed the last `keep(n)` characters of the cut part plus the remainder, which is the last `keep(n) + r` characters. The new code prints the last `keep(n + r)`. `keep` never decreases and grows by at most 1 per character, so `keep(n + r) ≤ keep(n) + r`, and the new tail is a suffix of what the old code printed. The escape fix and the number fallback only replace characters. P7 tests this.
- **Production.** `DebugAndLog` passes `isProduction()`, which is `true` when no environment is set (Requirement 12.3). `utils.js` reads no environment variable and does not import `DebugAndLog` (Requirement 6.8).
- **Replacement strings.** No masked or value text reaches `String.prototype.replace` or `replaceAll` (Requirement 8.2). Review check: `grep -n "replace" src/lib/tools/utils.js` shows only `maskNumberValue`'s `replace(/[^0-9]/g, "9")`, whose replacement is a constant.
- **ReDoS.** See the notes under Constants. There is no per-value bound to tune. The 200,000-character input cap bounds every value (Requirement 10.2).
- **Security comments.** `// >!` comments mark the pattern bounds, the positional insert, the options read inside the `try`, the oversize drop and the silent `catch`.
- **Test data.** Fake values only (`EXAMPLE`, alphabet runs), no exploit steps (Requirement 12.5).

## Performance

- One `exec` scan plus one `join`, instead of `matchAll`, sort and two `replace` scans per match. The 45,000-match input drops from 2.66 s to 1.4 ms (pre-design measurement).
- The second round (arrays) and its second length check are gone. Arrays are handled in the same scan.
- The `d` flag adds an indices array per match. On the typical event the new code is not slower (0.024 ms against 0.030 ms).
- `DebugAndLog` adds one `isProduction()` call per object log. It reads at most the ten names in `ALLOWED_ENV_TYPE_VAR_NAMES`.

## Documentation design

### JSDoc of `sanitize()` (`utils.js`)

```javascript
/**
 * Return a copy of an object with secret values masked, for logging.
 *
 * Masks the value of any object key, and of any `label=value` or `label:value`
 * pair inside a string, whose label contains `key`, `secret` or `token`
 * (case-insensitive). It also masks the value after the scheme word of an
 * `Authorization` member, and each element of an array under such a key.
 * A string value is masked up to its closing quote, whatever characters it
 * holds. A `label=value` pair is masked up to the next space, line break, tab,
 * `&` or the end of the string. Empty strings, `null`, `true` and `false` are
 * left as they are.
 *
 * By default each value keeps its last few characters, as obfuscate() does.
 * When `options.shouldMaskAll` is truthy, every string value becomes
 * `**********` and every number becomes `9999999999`. DebugAndLog sets
 * `shouldMaskAll` when `DebugAndLog.isProduction()` is true.
 *
 * Input whose JSON text is longer than 200,000 characters is not sanitized.
 * The result is then `{ message: "Input exceeds maximum allowed length" }`.
 * If the object cannot be stringified or sanitized, the result is
 * `{ message: "Error sanitizing object" }`. sanitize() does not throw.
 *
 * This is a last resort and can miss sensitive data. Labels such as
 * `password`, and JSON held inside a string value, are not masked.
 *
 * @param {Object|string} obj - Object to sanitize. A JSON string is parsed first; any other string is wrapped as `{ value: obj }`
 * @param {Object} [options] - Masking options
 * @param {boolean} [options.shouldMaskAll=false] - Mask every matched value in full instead of keeping its last characters
 * @returns {Object} A sanitized copy of the object, or one of the two message objects described above
 * @example
 * // Default (Tail mode): the last characters stay visible
 * const { tools: { sanitize } } = require("@63klabs/cache-data");
 * sanitize({ apiKey: "EXAMPLE!Key=Value@123", user: "jane" });
 * // { apiKey: "******@123", user: "jane" }
 *
 * @example
 * // Full mode, as DebugAndLog uses in production
 * sanitize({ apiKey: "EXAMPLE!Key=Value@123", url: "/?a=1&token=EXAMPLE&b=2" }, { shouldMaskAll: true });
 * // { apiKey: "**********", url: "/?a=1&token=**********&b=2" }
 */
```

The `regex101` links at `utils.js:128` and `:196` go with the code they describe. The pattern constants carry inline comments instead (Requirement 14.2). The private helpers get short JSDoc with `@private`.

### `docs/features/tools/README.md`

**"Sanitize and Obfuscate functions"** (line 216):

- Fix "labled" and "'Authentication' object keys" (the code matches `Authorization`).
- Replace the bullets with the value rules (string value to its closing quote; `label=value` up to space, line break, tab, `&` or end of string; Authorization after the scheme word; arrays per element; `null`, `true`, `false` and empty strings unchanged).
- Replace the `regex101` note with the last-resort note of Requirement 12.4: can miss data; labels other than `key`, `secret`, `token` and `Authorization` are not masked; JSON inside a string value (such as API Gateway `event.body`) is not masked.
- A "Mask modes" table: Tail (default, last few characters, at most 25% and at most 6) and Full (`shouldMaskAll: true`, `**********` and `9999999999`).
- Which environment is production for `DebugAndLog`: `isProduction()` is true when the first set variable of `CACHE_DATA_ENV`, `DEPLOY_ENVIRONMENT` and the other names in `DebugAndLog.ALLOWED_ENV_TYPE_VAR_NAMES` is `PROD`, or when none holds `PROD`, `TEST` or `DEV` and `NODE_ENV` is not `development`. A `TEST` stage prints the last few characters.
- The oversize result.
- Keep the existing example. Its Tail outputs are unchanged (pre-design probe). Add the Full output: every value `'**********'`, `queryString: '?site=456&secret=**********&b=1'`, `Authorization: 'Basic **********'`.

**"DebugAndLog Class"** (line 414): after the first sentence, state that objects are written in Full mode in production and in Tail mode in `DEV` and `TEST`, that only the object argument is sanitized and the message string is not, and that with the Powertools Logger active the object is passed to it as `details` without `sanitize()` (see Findings). Link to "Sanitize and Obfuscate functions".

**"sanitize() Function"** (line 725): replace the example (row 19) with output the code produces (pre-design probe):

```javascript
const { tools: { sanitize } } = require("@63klabs/cache-data");

const obj = {
	username: "jane",
	password: "EXAMPLE-password",     // "password" is not a masked label
	apiKey: "EXAMPLE!Key=Value@123",
	data: "public info"
};

console.log(sanitize(obj));
// { username: 'jane', password: 'EXAMPLE-password', apiKey: '******@123', data: 'public info' }

// Production code that calls sanitize() directly can ask for a full mask
console.log(sanitize(obj, { shouldMaskAll: true }));
// { username: 'jane', password: 'EXAMPLE-password', apiKey: '**********', data: 'public info' }
```

The implementation task runs the example and pastes the actual output if it differs. Keep both notes.

**"Never log the header or the secret"** (line 1355): keep the first two sentences and the last sentence. Replace the `sanitize()` sentence with: "`sanitize()` masks a value under a `secret` label in full when `DebugAndLog` runs in production, and prints its last few characters in `DEV` and `TEST`. It is a last resort and does not mask JSON held inside a string, such as `event.body`, so do not log the value."

Run `npm test -- test/documentation/` and `node scripts/audit-documentation.mjs` (Requirement 14.10).

### CHANGELOG (final task)

The final task repeats the version check of `changelog-convention-package.md` and stops if `## v1.4.2` is dated or `package.json` is not 1.4.2 (Requirements 15.1, 15.2). It adds `### Security` above `### Fixed` in `## v1.4.2 (unreleased)` with one entry. Draft:

```markdown
### Security
- **`sanitize()` masks the whole secret value** - A value under a `key`, `secret` or `token` label, an `Authorization` value and a secret array element were masked only up to the first character outside `a-z 0-9 + _ : . - /`, and the rest was printed. Values starting with such a character, starting with `null`, `true` or `false`, or longer than 1,024 characters were printed too. They are now masked in full whatever characters they contain. Values made only of the old characters keep their output outside production. `DebugAndLog` output in production, or with no environment set, now shows no character of a matched value; `DEV` and `TEST` keep the last few characters. An input over 200,000 characters returns only the message and no longer carries `truncated_input`. A bare `label:value` pair inside a string is now padded with `*`. Affects v1.1.5 through v1.4.1. Logs written by those versions may hold such values; secrets containing punctuation are worth rotating where debug logging was on. [Spec: 1-4-2-sanitize-masks-only-part-of-a-secret-value](.kiro/specs/1-4-2-sanitize-masks-only-part-of-a-secret-value/)
  - `sanitize()` takes an optional `options` parameter with `shouldMaskAll`.
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
```

No `addresses [#N]` (Requirement 15.9). Nothing else in `CHANGELOG.md` changes.

## Testing Strategy

Every file carries the header comment format of the existing suite (purpose, setup, teardown, related tests), imports `sanitize` and `obfuscate` from `../../src/lib/tools/index.js` (`../../../` from `property/`), and uses made-up values. None starts a child process, calls `npm test` or calls AWS (Requirement 13.16). Files that spy on the console call `jest.restoreAllMocks()` in `afterEach` (Requirement 13.15).

### Helper: `test/helpers/sanitize-v1-4-1.mjs`

An ESM copy of `obfuscate`, `sanitizeInput` and `sanitize` from `src/lib/tools/utils.js` at `a4a9b63`, with the `DataHasher` require removed. It exports `sanitizeV141` and `obfuscateV141`. Its header names the commit, states that it is the oracle for property P3 and must not change, and says that `src/` must not import it (Requirement 13.11).

### File A: `test/utils/sanitize-value-rules-unit-tests.jest.mjs`

| Block | Cases | Requirement |
|-------|-------|-------------|
| "ISSUE.md table" | The six rows with the outputs of Requirement 1.7 | 1.7 |
| "member values" | Rows 9 (`!!!!…`, `é中文…`), 12 (1,500 characters then `!TAIL_LEAK`: no `TAIL` in output), spaces, `@`, `=`, lengths 1, 6, 7, 1025, empty string unchanged in both modes, neighbors unchanged | 1.1 to 1.6 |
| "bare pairs" | Query string with `!`, `=`, `@`, `#`, `$`, `%` in the value; `&`, space, `\n`, `\t`, `\r` and end of string as terminators; `;` and `,` not terminators (cookie); `\"` and `\\` inside the value; `token:value` padded with `*`; `token=true&x=1` unchanged; the 14 existing URL expectations | 2.1 to 2.7 |
| "Authorization" | Trailing backslash, `\"`, `$&`, `` $` ``, `$'`, `$$`, `$1` give a masked object; the 8 existing expectations; no scheme stays unchanged | 3.1 to 3.4 |
| "secret arrays" | Row 13; `["", 123456789, null, true, "a,b]c"]`; order and length kept; empty array; `["abc", { x: 1 }]` unchanged; nested `[{ token }]` member masked | 4.1 to 4.5 |
| "numbers and literals" | Number member Tail and Full; `123.5`; `1.2345e+21` and `1.5e-7` give an all-digit number; `null`, `true`, `false` as literals and strings unchanged; `truesecret…`, `nullabc…`, `falsetto…` masked | 5.1 to 5.4 |
| "mask modes" | `options` missing, `null`, `"yes"`, `1`, `{}`, `{ shouldMaskAll: 0 }` give Tail; `{ shouldMaskAll: true }` and `{ shouldMaskAll: "yes" }` give Full; a throwing getter gives the error object and does not throw; `options` and input deep-equal their copies after the call | 6.1, 6.1.1, 6.1.2, 6.7 |
| "escape at tail start" | Values whose tail would start inside `\"`, `\\` and `\u0001`, for each value length 7 to 30; output parses and shows no character of the partial sequence | 6.3 |
| "replacement" | `$&`, `` $` ``, `$'`, `$$` in a member value; `{ apikey: "key" }`; same output for two member orders | 8.1 to 8.4 |
| "errors" | Circular object, BigInt and `undefined` give exactly `{ message: "Error sanitizing object" }` with no other key, and `console.*` spies are not called | 8.5, 8.5.1, 8.5.2 |
| "oversize" | JSON text of exactly 200,000 characters is sanitized; 200,001 returns only the message in both modes; a secret before and after the 200,000th character never appears; an input of 199,990 characters whose masked text grows past 200,000 is still returned sanitized | 9.1 to 9.4 |

Inputs of an exact JSON text length are built by computing `JSON.stringify` of the skeleton and padding a neutral member (`{ pad: "x".repeat(n) }`).

### File B: `test/utils/property/sanitize-property-tests.jest.mjs`

Generators, safe by construction (Requirement 13.9). None is filtered.

```javascript
const DIGIT = fc.constantFrom(..."0123456789");
const label = fc.tuple(
	fc.stringMatching(/^[a-z_-]{0,6}$/),
	fc.constantFrom("key", "secret", "token", "Key", "SECRET", "Token"),
	fc.stringMatching(/^[a-z_-]{0,6}$/)
).map(([before, word, after]) => before + word + after);       // no digits, never "Authorization"
const anyChar = fc.oneof(
	{ weight: 4, arbitrary: fc.string({ unit: "binary", minLength: 1, maxLength: 1 }) },
	{ weight: 1, arbitrary: fc.constantFrom('"', "\\", "\u0001", "\u001f", "\n", "\t", " ", "&", "=", "!", "@", "$", "\ud800", "\udc00", "\u2028") }
);
const memberValue = fc.tuple(DIGIT, fc.string({ unit: anyChar, maxLength: 64 })).map(([d, s]) => d + s);
const bareChar = fc.constantFrom(..."!#$%'()*+,-./0123456789:;<=>?@ABCXYZ[]^_`abcxyz{|}~é中");   // no whitespace, &, " or \
const bareValue = fc.tuple(DIGIT, fc.string({ unit: bareChar, maxLength: 40 })).map(([d, s]) => d + s);
const oldAllowValue = fc.tuple(DIGIT, fc.stringMatching(/^[a-zA-Z0-9+_:.\/-]{0,200}$/)).map(([d, s]) => d + s);
const oldArrayElement = fc.tuple(DIGIT, fc.stringMatching(/^[a-df-zA-DF-Z0-9+_.\/-]{0,40}$/)).map(([d, s]) => d + s); // no "e", ":" or ","
const neighborKey = fc.tuple(DIGIT, fc.stringMatching(/^[a-df-z0-9_]{0,10}$/)).map(([d, s]) => d + s);       // no "e": cannot hold a Label
const neighborValue = fc.oneof(fc.string({ unit: anyChar, maxLength: 20 }).map((s) => s.replace(/[=:]/g, "")), fc.integer(), fc.boolean(), fc.constant(null));
const scheme = fc.stringMatching(/^[A-Za-z]{1,10}$/);
```

`neighborValue` removes `=` and `:` with a `map`. That is construction, not a filter on the asserted predicate. Lone surrogates come from the explicit `\ud800` and `\udc00` units, because `unit: "binary"` produced none in 2,000 samples. `oldAllowValue` is at most 201 characters, inside the old 1,024 bound. Old arrays are at most 4 elements of at most 41 characters, so their content stays inside the old `regex2` 1,024 bound.

The oracle for P1 is written in the test file, independent of the implementation: it splits the Value text `JSON.stringify(v).slice(1, -1)` into escape units, gets `keep` by counting the trailing `x` characters of `obfuscate("x".repeat(n))`, applies `obfuscate()`, replaces with `*` the characters of a unit that starts before the tail and ends inside it, and decodes with `JSON.parse('"' + text + '"')`.

| Property | Statement | Requirement |
|----------|-----------|-------------|
| P1 tail equals obfuscate | For `label` l and `memberValue` v, `sanitize({ [l]: v })[l]` equals the oracle. Every character before the tail is `*` | 13.3, 1.1, 6.2, 6.3 |
| P2 full mask | For a member, a bare pair (`"x ?a=1&" + l + "=" + b + "&n=2"`) and `{ Authorization: s + " " + v }`, Full output is exactly `**********`, `"x ?a=1&" + l + "=**********&n=2"` and `s + " **********"` | 13.4, 6.4, 6.5 |
| P3 old equality | For `oldAllowValue` members, bare pairs with `=` followed by `&n=2`, and arrays of `oldArrayElement`, Tail output deep-equals `sanitizeV141` output | 13.5, 1.4, 2.6, 4.4 |
| P4 bare boundary | For a bare pair followed by `&` and a parameter, the text from `&` on is unchanged, and between `=` and `&` every character before the kept tail is `*` | 13.7, 2.1, 2.4 |
| P5 neighbors | For a dictionary of `neighborKey` to `neighborValue` plus one secret member, every neighbor is deep-equal in both modes | 13.8, 1.6 |
| P6 no error object | For a dictionary of `label` to `memberValue`, nested one level, neither mode returns `{ message: "Error sanitizing object" }` | 13.6, 8.6 |
| P7 no more than before | For `label` and `memberValue`, where `sanitizeV141` returns an object holding the key, the number of non-`*` characters in the new value is at most that in the old value | 12.1 (R4) |

Each property uses `numRuns: 100` and no `seed` option (Requirement 13.10). Run under three `FC_SEED` values before completion (Requirement 16.4).

### File C: `test/logging/debug-and-log-sanitize-integration-tests.jest.mjs`

- `beforeEach` saves `NODE_ENV` and every name in `DebugAndLog.ALLOWED_ENV_TYPE_VAR_NAMES`, deletes those names, and spies on `console.log`, `console.warn` and `console.error`. `afterEach` restores each saved value (deleting the ones that were unset) and calls `jest.restoreAllMocks()` (Requirement 13.12).
- The object is the one from the existing "Sanitize Debug and Log" tests, plus `{ token: "abc!defghijklmnop0123456789" }`.
- `describe.each` over `DEV`, `TEST` and `PROD` (set through `CACHE_DATA_ENV`) and "unset" (no variable; `NODE_ENV` stays as Jest set it, `test`), each with `log()`, `warn()` and `error()`. The line is the spy call that contains the tag, with ANSI codes removed.
- `DEV` and `TEST`: the existing tail strings (`********56`, `******3332`, `9999992345`, `******6789`) appear.
- `PROD` and unset: `**********` and `9999999999` appear, and no tail string and no character run of 4 or more from any secret value appears.
- One case changes `CACHE_DATA_ENV` from `DEV` to `PROD` between two calls and asserts that the second line is in Full mode (Requirement 7.5).

### File D: `test/utils/sanitize-performance-tests.jest.mjs`

- Inputs: `{ value: ("key" + "a".repeat(250)).repeat(k) }` with k = 150 and 300; `{ value: 'token="'.repeat(k) }` with k = 12,000 and 24,000; `{ value: "key=".repeat(k) }` with k = 22,000 and 44,000. All JSON texts are under 200,000 characters.
- For each size: one warm-up call, then 5 samples. A sample times `r` calls with `process.hrtime.bigint()`, where `r` is 1 for the first input and 20 for the other two, so a sample is not a sub-millisecond reading. The median is used.
- Assert `median(2k) / median(k) < 4`. No absolute bound. `jest.setTimeout(60000)` (Requirement 13.13).
- The pre-design figures give ratios near 2, and the old code gives 9.15 on the `key=` input, so the test separates linear from quadratic with margin.

### Existing tests

`test/utils/sanitize-obfuscate-tests.jest.mjs`, block "Sanitize Debug and Log": `beforeEach` stores `process.env.CACHE_DATA_ENV` and sets it to `DEV`; `afterEach` restores or deletes it. Expected values do not change (Requirement 13.14). These three tests run as production today (row 20), so without this change they would fail on the Full mask.

A search of `test/` for `sanitize(`, `obfuscate` and `Error sanitizing` found no other test that asserts `sanitize()` output or masked `DebugAndLog` output. (`response-log-field-sanitization-*` tests a different function, `sanitizeLogField`.) The implementation task runs the whole suite to confirm. If any test outside that block fails, the task stops and reports it (Requirement 11.6).

### Fail-before checks (Requirement 13.17)

Run files A to C against the unchanged `src/` first. At least these cases fail:

| Requirement | Failing case on the old code |
|-------------|------------------------------|
| 1 | `token: "abc!defghijklmnop0123456789"` expects `******6789` |
| 2 | `token=ab!c=d@e#f&debug=true` expects the mask to reach `&` |
| 3 | `Bearer abcdefghijklmnop$\`` expects a masked object, old returns the error object |
| 4 | `apiKeys: ["abc!defghijklmnop0123456789"]` expects `******6789` |
| 5.4 | `token: "truesecretvalue1234567890"` expects `******7890` |
| 6 | `{ shouldMaskAll: true }` expects `**********` |
| 7 | File C, `PROD`, expects `**********` |
| 8 | `{ apikey: "key" }` expects the key unchanged |
| 9 | 200,001 characters expects no `truncated_input` |

## Correctness properties

| # | Property | Validated by |
|---|----------|--------------|
| C1 | A matched value is masked to its terminator: closing quote for members, Authorization and array elements; space, `\n`, `\r`, `\t`, `&` or closing quote for bare pairs | P1, P2, P4, file A |
| C2 | In Tail mode, the output is `obfuscate()` of the Value text, except that characters of an escape split by the tail start are `*` | P1 |
| C3 | In Full mode, every matched value is the same fixed mask | P2, file A |
| C4 | Values inside the old pattern keep the old Tail output | P3, existing tests |
| C5 | Text outside matched values, including keys and neighbors, is unchanged | P4, P5 |
| C6 | `sanitize()` returns an object and never throws. It returns the error object only for input that cannot be stringified or a throwing `options` getter | P6, file A |
| C7 | No input yields more visible characters of a value than the old code printed, where the old code returned an object | P7, Security design |
| C8 | Time is linear in input length | File D |
| C9 | `DebugAndLog` masks fully exactly when `isProduction()` is true | File C |

## Requirement coverage

| Requirement | Design section | Tests |
|-------------|----------------|-------|
| 1 Member value | Constants, `maskStringValue` | A "ISSUE.md table", "member values"; P1, P3, P5 |
| 2 Bare pair | Constants (bare branch), R1, R6 | A "bare pairs"; P2, P3, P4 |
| 3 Authorization | Constants (auth branch) | A "Authorization"; P2 |
| 4 Secret array | `maskSecretArray` | A "secret arrays"; P3 |
| 5 Numbers and Literals | `maskNumberValue`, R2 | A "numbers and literals" |
| 6 Mask modes | `sanitize()`, `maskStringValue`, `maskPartialEscape` | A "mask modes", "escape at tail start"; P1, P2 |
| 7 `DebugAndLog` | `DebugAndLog` | File C, existing block |
| 8 Single pass, errors | `maskJsonText`, Error handling | A "replacement", "errors"; P6 |
| 9 Oversize | `sanitize()` | A "oversize" |
| 10 Linear time | Constants, Performance, measurements | File D |
| 11 Unchanged surface | Files, Types | Existing tests, `npm run test:types` |
| 12 Security | Security design, R4 | P7, file C, file A "errors" |
| 13 Tests | Testing Strategy | (the tests themselves) |
| 14 JSDoc, types, docs | Documentation design, Types | `test/documentation/`, audit script, `test:types` |
| 15 CHANGELOG | CHANGELOG (final task) | Final task review |
| 16 Validation | Testing Strategy | `npm test`, `npm run test:types`, single-file runs, three `FC_SEED` runs, `ps` check, `git status` |

## Findings outside scope

- **S4. The Powertools Logger path skips `sanitize()`.** When the Powertools Logger bridge is active, `DebugAndLog.writeLog()` passes `obj` to `LoggerBridge.log()` (`DebugAndLog.class.js:443-478`), which sends it as `details` with no `sanitize()` call (`src/lib/utils/LoggerBridge.js:165-183`). Neither Tail nor Full mode applies there. Requirement 7.6 limits this change to the console call site, so the design only documents the gap (DebugAndLog section) and records it as a spin-off candidate next to S2 and S3. Folding it in would need a change to Requirement 7.
