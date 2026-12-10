# Design Document

## Overview

`sanitize()` in `src/lib/tools/utils.js` masks a value only when its label contains `key`, `secret` or `token`, or when the member is named `Authorization` and the value has a scheme word. This design covers the requirements in [requirements.md](requirements.md). Decisions are in [PLAN.md](PLAN.md); references such as (Decision 3) and (row 16) point there.

The change is confined to private code in `utils.js`: the pattern constants, two new helpers, and small changes to `maskSecretArray()` and `maskJsonText()`:

- `SANITIZE_LABEL` gets eight more words in its existing bounded alternation (Requirement 1).
- A new `SANITIZE_EXACT_LABEL` matches `pass`, `pin` and `otp` as the whole label, with a fixed-length lookbehind for the boundary (Requirement 2).
- The `Authorization` alternative matches any member name that ends in `authorization` (Requirement 3). It gains three branches after the scheme branch: a whole string with no scheme word (Requirement 4), a number, and an array (Requirement 5).
- `maskSecretArray()` takes the element mask function as a parameter, so a Secret array and an Authorization array share the walker. A new private `maskAuthorizationValue()` applies the scheme rule to one array element and leaves `""` and whole `null`, `true` and `false` strings alone (Requirement 5.1, Decision 11).
- `maskJsonText()` scans the Label-character run at the end of a member name again when a Bare pair value ends at that name's closing quote, so a Label there still masks the member value (Requirement 9.5, Decision 10). A new private `labelRunStart()` finds the start of the run.

The value rules, the Tail and Full modes, `obfuscate()`, the 200,000-character cap and the error object are unchanged (Requirement 7). No export, option, class, file under `src/` or dependency is added.

## Design goals

1. The new words, exact labels and Authorization-family names are masked by the existing value rules, in the selected mode (Requirements 1 to 6).
2. Output for every label that holds an Existing word, and for `Authorization` with a Scheme value, is byte-identical to the Current implementation (Requirements 1.6 and 3.3).
3. No name that only contains `pass`, `pin` or `otp` is masked by the exact-label rule (Requirement 2.6).
4. Matching stays linear in the input length (Requirement 8).
5. The property-test generators stay safe by construction with the longer word lists (Requirement 10).
6. No input shows more characters of any value than the Current implementation shows (Requirement 9.1), including member names that hold a Bare pair (Requirement 9.5).

## Pre-design measurements

Probes on 2026-12-10 against `dev` at `2c1ba82`, Node 24.15.0. The design below was run as a prototype: a copy of `src/lib/tools/utils.js` in `/tmp`, edited, next to an unedited copy. Values are made up.

**Full suite against the prototype.** The prototype was copied over `src/lib/tools/utils.js`, `npm test` was run, and the file was restored with `git checkout` (`git diff` empty afterwards, no Jest process left). This was done twice.

- First run, without Decisions 10 and 11 and with no JSDoc on the new helper: 3 failing tests. The third was `test/documentation/property/jsdoc-no-hallucination-tests.jest.mjs` Property 5, because a helper with no JSDoc block was attributed the previous block. Every new helper gets its own JSDoc (see Components).
- Second run, the design as written here: 282 suites passed, 1 skipped, 1 failed, with exactly the 2 tests that the requirements change:

| Failing test | Cause | Disposition |
|--------------|-------|-------------|
| `sanitize-value-rules-unit-tests.jest.mjs` "does not end at ; or , (cookie values are over-masked)" | `cookie` is now a label | Changed by Requirement 6.3 |
| `sanitize-value-rules-unit-tests.jest.mjs` "leaves a value with no scheme word unchanged (scheme rule is unchanged)" | No-scheme values are now masked | Changed by Requirement 4.5 |

No other existing test asserts output that the change affects. That includes `test/utils/sanitize-obfuscate-tests.jest.mjs`, whose `secret-pin` and `pin-token` keys already contain Existing words, and its eight `Authorization` expectations.

**Probes** (Tail mode unless marked):

| Input | Current | New Tail | New Full |
|-------|---------|----------|----------|
| `{ password: "EXAMPLE-value-0123456789" }`, and the same for `passwd`, `pwd`, `passphrase`, `credential`, `credentials`, `cookie`, `cookies`, `set-cookie`, `dbPassword`, `password_hash`, `sessionId`, `jwt`, `PASSWORD`, `Cookie` | unchanged | `******6789` | `**********` |
| `{ u: "?password=EXAMPLE-value-0123456789&token=EXAMPLE-value-0123456789" }` | `?password=EXAMPLE-value-0123456789&token=******6789` | `?password=******6789&token=******6789` | `?password=**********&token=**********` |
| `{ pin: "1234" }`, `PIN`, `Pin`, `pass`, `otp` | unchanged | `*********4` | `**********` |
| `{ pin: 1234 }` | unchanged | `9999999994` | `9999999999` |
| `{ otp: ["123456", 42] }` | unchanged | `["********56", "*********2"]` | `["**********", "**********"]` |
| `?a=1&pin=1234`, `x pin=1234`, `line\npin=1234`, `line\rpin=1234`, `line\tpin=1234` | unchanged | `pin=*********4` | `pin=**********` |
| `OTP: 123456 rest` | unchanged | `OTP: ********56 rest` | `OTP: ********** rest` |
| `spin`, `bypass`, `compass`, `user_pin`, `userPin`, `pin_code`, `pins`, `otpCount`, `x-pin` as members and as bare pairs | unchanged | unchanged | unchanged |
| `{ pass: 12, fail: 0 }` | unchanged | `{ pass: 9999999992, fail: 0 }` | `{ pass: 9999999999, fail: 0 }` |
| `{ m: "first pass: ok" }` | unchanged | `first pass: *********k` | `first pass: **********` |
| `{ m: "C:\\npin=1234" }` (escaped backslash, then `n`) | unchanged | `C:\\npin=*********4` | `C:\\npin=**********` |
| `Authorization`, `authorization`, `AUTHORIZATION` with `"Bearer EXAMPLE-value-0123456789"` | `Bearer ******6789` | `Bearer ******6789` | `Bearer **********` |
| `x-authorization`, `proxy-authorization`, `X-Forwarded-Authorization` with the same value | unchanged | `Bearer ******6789` | `Bearer **********` |
| `authorizationType`, `authorizationUrl` | unchanged | unchanged | unchanged |
| `{ "cookie-authorization": "Bearer EXAMPLE-value-0123456789" }` | unchanged | `******6789` | `**********` |
| `{ Authorization: "EXAMPLE-value-0123456789" }` | unchanged | `******6789` | `**********` |
| `{ Authorization: "Bearer " }` | unchanged | `********r ` | `**********` |
| `{ Authorization: "eyJhbGciOi.eyJzdWIiOi.SflKxwRJSM" }` | unchanged | `******RJSM` | `**********` |
| `Authorization` holding `""`, `"null"`, `"true"`, `"false"`, JSON `null`, JSON `true` | unchanged | unchanged | unchanged |
| `{ Authorization: 123456789 }` | unchanged | `9999999789` | `9999999999` |
| `{ multiValueHeaders: { Authorization: ["Bearer EXAMPLE-value-0123456789"] } }` | unchanged | `["Bearer ******6789"]` | `["Bearer **********"]` |
| `{ multiValueHeaders: { Authorization: ["EXAMPLE-value-0123456789"] } }` | unchanged | `["******6789"]` | `["**********"]` |
| `{ Authorization: ["", "null", "TRUE", "false", null, true, 12, "Bearer abcdefghijkl", "abcdefghijkl"] }` | unchanged | `["", "null", "TRUE", "false", "*********l", "*********e", "*********2", "Bearer *******jkl", "*******jkl"]` | the four strings kept, `"Bearer **********"`, others `**********` |
| `{ "x-authorization": ["null", "Basic abcdefghijkl"] }` | unchanged | `["null", "Basic *******jkl"]` | `["null", "Basic **********"]` |
| `{ Authorization: [] }`, and `[{ token: "abcdefghijkl" }, "Bearer abcdefghijkl"]` | `token` member masked, rest unchanged | same as Current | same as Current |
| `{ cookies: ["theme=dark", "sid=EXAMPLE-value-0123456789"] }` | unchanged | `["*******ark", "******6789"]` | `["**********", "**********"]` |
| `{ "set-cookie": ["sid=EXAMPLE-value-0123456789; Path=/; HttpOnly"] }` | unchanged | `["******Only"]` | `["**********"]` |
| `{ cookie: "theme=dark; sid=EXAMPLE-value-0123456789; csrf=abc" }` | unchanged | `******=abc` | `**********` |
| `{ header: "x=1; api_token=abc;def,ghi; Path=/" }` | `x=1; api_token=*******hi; Path=/` | same as Current | `x=1; api_token=********** Path=/` |
| `{ cookieDomain: "example.com", sessionTimeout: 3600, credentialType: "basic", isSessionActive: true, sessionId: null }` | unchanged | `*******com`, `9999999990`, `********ic`, `true`, `null` | |
| `{ "pwd=xkey": "secretvalue123" }` (R2) | `{ "pwd=xkey": "******e123" }` | `{ "pwd=*********y": "******e123" }` | `{ "pwd=**********": "**********" }` |
| `{ "token=xkey": "secretvalue123" }` (R2; v1.4.1 gives the same as Current) | `{ "token=*********y": "secretvalue123" }` | `{ "token=*********y": "******e123" }` | `{ "token=**********": "**********" }` |
| `{ "token=abc": 1 }` (run `abc` holds no Label) | `{ "token=*********c": 1 }` | same as Current | `{ "token=**********": 1 }` |
| `{ "pwd=pin": "1234" }` | unchanged | `{ "pwd=*********n": "*********4" }` | `{ "pwd=**********": "**********" }` |
| `{ "pwd=xkey": ["secretvalue123", 5] }`, `{ "pwd=xkey": 123456789 }` | value masked through `xkey` | key masked, value as Current | |
| `{ "pwd=x\"key": "secretvalue123" }` (escaped quote in the name) | `{ "pwd=x\"key": "******e123" }` | `{ "pwd=********ey": "******e123" }` | |
| `{ "pwd=akey=bkey": "secretvalue123" }` | `{ "pwd=akey=*********y": "secretvalue123" }` | `{ "pwd=*******key": "******e123" }` | |
| `{ a: "pwd=xkey", b: "v" }` (string value, not a name) | unchanged | `{ a: "pwd=*********y", b: "v" }` | |

**Timing, doubling ratio** (median of 5, same machine, Current then prototype):

| Input (half size, full size) | JSON length | Current | New |
|------------------------------|------------:|--------:|----:|
| `key` + 250 `a`, x 175 and x 350 | 44,287 / 88,562 | 65.6 → 131.6 ms (x2.01) | 73.4 → 146.6 ms (x2.00) |
| `token="` x 12,000 and x 24,000 | 96,012 / 192,012 | 0.54 → 1.07 ms (x1.98) | 0.49 → 0.88 ms (x1.80) |
| `key=` x 22,000 and x 44,000 | 88,012 / 176,012 | 0.35 → 0.73 ms (x2.11) | 0.33 → 0.71 ms (x2.16) |
| `passwor-credentia_cooki-sessio` + 220 `a`, x 175 and x 350 | 43,762 / 87,512 | 30.5 → 62.1 ms (x2.03) | 39.1 → 78.8 ms (x2.02) |
| `pinpinpi` x 11,000 and x 22,000 | 88,012 / 176,012 | 61.9 → 122.8 ms (x1.98) | 76.8 → 153.9 ms (x2.00) |
| `&pin=` x 18,000 and x 36,000 | 90,012 / 180,012 | 0.79 → 1.65 ms (x2.09) | 1.06 → 2.12 ms (x2.01) |
| `x-authorizatio` x 6,000 and x 12,000 | 84,012 / 168,012 | 57.8 → 118.4 ms (x2.05) | 70.4 → 140.7 ms (x2.00) |
| Array of 175 and 350 strings, each 240 `a` + `authorizatio` (every element starts at a raw `"`) | 44,641 / 89,266 | 15.6 → 31.0 ms (x1.99) | 19.8 → 39.4 ms (x2.00) |

The `x-authorizatio` run inside one string value has no raw `"`, so it only exercises the label alternatives. The array case is added because the Authorization alternative starts only at a raw `"`.

The rows above were measured before Decision 10. With the name-tail rescan added, the same eight inputs gave ratios of 1.98 to 2.21, and three inputs aimed at the rescan gave:

| Input (half size, full size) | JSON length | Current | New |
|------------------------------|------------:|--------:|----:|
| One member named `pwd=` + 90,000 and 180,000 `a` | 90,012 / 180,012 | 62.6 → 124.5 ms (x1.99) | 78.7 → 157.7 ms (x2.00) |
| 350 and 700 members named `pwd=` + 250 `a` + index | 91,591 / 183,291 | 31.1 → 62.2 ms (x2.00) | 41.3 → 82.6 ms (x2.00) |
| 450 and 900 members named `"pwd=x"` x 40 + index | 93,491 / 187,091 | 1.08 → 2.22 ms (x2.06) | 0.69 → 1.65 ms (x2.38) |

**Requirement 8.4 measurement** (median of 7, same machine, design as written):

| Input | JSON length | Current | New |
|-------|------------:|--------:|----:|
| `{ value: ("key" + "a".repeat(250)).repeat(755) }` | 191,027 | 277.3 ms | 319.1 ms (x1.15) |
| `{ value: ("passwor-credentia_cooki-sessio" + "a".repeat(220)).repeat(760) }` | 190,012 | 134.5 ms | 177.1 ms (x1.32) |
| `test/helpers/test-event.js` | 978 | 0.027 ms | 0.036 ms |

PLAN.md row 9 gave 124 ms against 164 ms on a different hostile input; these figures supersede it. The cost is a constant factor per start position from the longer alternation and the second label alternative. The doubling ratio stays at 2.

## Architecture

### Current

```
maskJsonText(text, shouldMaskAll)   one left-to-right exec() scan
  pattern = "?LABEL( member: str | num | arr  |  bare )
          | "Authorization":"<scheme> (?<auth>…)"
    str, bare, auth → maskStringValue
    num             → maskNumberValue
    arr             → maskSecretArray(…, elementPattern)   elements via maskStringValue
```

### New

```
maskJsonText(text, shouldMaskAll)   one left-to-right exec() scan (unchanged loop)
  pattern = "?(LABEL | EXACT_LABEL)( member: str | num | arr  |  bare )
          | "<0..256 label chars>authorization" : (  "<scheme> (?<auth>…)"
                                                   | "(?<authstr>…)"      whole literal excluded
                                                   | (?<authnum>…)
                                                   | (?<autharr>[) )
    str, bare, auth, authstr → maskStringValue
    num, authnum             → maskNumberValue
    arr                      → maskSecretArray(…, maskStringValue)
    autharr                  → maskSecretArray(…, maskAuthorizationValue)
    bare ending at `":`      → after the replacement, lastIndex = labelRunStart(…)   rescan the name's trailing run once
```

At any start position the label alternative is tried before the Authorization alternative, and within the label alternative `LABEL` is tried before `EXACT_LABEL`. A name that is both a Substring label and an Authorization-family name, such as `cookie-authorization`, is therefore masked whole, scheme word included (Requirement 3.7).

### Files

| File | Change |
|------|--------|
| `src/lib/tools/utils.js` | `SANITIZE_LABEL` word list; new `SANITIZE_EXACT_LABEL`, `SANITIZE_AUTH_SCHEME`, `SANITIZE_AUTH_SCHEME_PREFIX`, `SANITIZE_LABEL_CHAR` and `SANITIZE_WHOLE_LITERAL`; the Authorization alternative of `SANITIZE_SECRET_PATTERN_SOURCE`; new `maskAuthorizationValue()` and `labelRunStart()`; one parameter on `maskSecretArray()`; group dispatch and the name-tail rescan in `maskJsonText()`; `sanitize()` JSDoc |
| `types/lib/tools/index.d.ts` | `sanitize()` JSDoc only. Signature unchanged |
| `test/utils/sanitize-value-rules-unit-tests.jest.mjs` | The two tests named in Requirements 4.5 and 6.3 |
| `test/utils/property/sanitize-property-tests.jest.mjs` | `neighborKey` rebuilt; two premise tests; header comment |
| `test/utils/sanitize-performance-tests.jest.mjs` | Five timing cases; header comment |
| `test/utils/sanitize-credential-labels-unit-tests.jest.mjs` | New, file U |
| `test/utils/property/sanitize-credential-labels-property-tests.jest.mjs` | New, file Q |
| `docs/features/tools/README.md` | Two sections (see Documentation design) |
| `CHANGELOG.md` | One Security entry (final task) |

`DebugAndLog.class.js`, `package.json`, `package-lock.json` and `test/types/consumer-tools.ts` do not change (Requirement 7.4). `npm run test:types` still runs, because the `.d.ts` file changes.

## Components and interfaces

Style follows the file: tabs, double quotes, semicolons, `const` function expressions, `// >!` for security-relevant comments, `@private` JSDoc on every module-private helper.

### Constants

```javascript
// >! Every repetition below has disjoint alternatives and no nested quantifier, so matching is linear in the input.
// >! The Label keeps its {0,256} bounds, which are the v1.1.5 fix for the polynomial regular expression alert.
// Substring words: matched anywhere in the label
const SANITIZE_LABEL = String.raw`[a-z0-9_\-]{0,256}(?:key|secret|token|password|passwd|pwd|passphrase|credential|cookie|session|jwt)[a-z0-9_\-]{0,256}`;
// Exact words: only the whole label. The label must not follow a label character,
// unless that character ends a \n, \r or \t escape. The end is fixed by what follows a label
// >! No quantifier. Each lookbehind has a fixed length (1 and 2 characters)
const SANITIZE_EXACT_LABEL = String.raw`(?:(?<![a-z0-9_\-])|(?<=\\[nrt]))(?:pass|pin|otp)`;
// Scheme word of an Authorization value and the one whitespace character after it
const SANITIZE_AUTH_SCHEME = String.raw`[a-z0-9+:_\-\/]{1,1024}\s`;
const SANITIZE_JSON_STRING_BODY = String.raw`(?:[^"\\]|\\.)+`;      // unchanged
const SANITIZE_JSON_NUMBER = String.raw`-?\d+(?:\.\d+)?(?:e[+\-]?\d+)?`; // unchanged
const SANITIZE_LITERAL = "(?:null|true|false)";                   // unchanged
const SANITIZE_SECRET_PATTERN_SOURCE =
	String.raw`"?(?:${SANITIZE_LABEL}|${SANITIZE_EXACT_LABEL})(?:` +
		// Member: "<label>":"<value>" (whole literal excluded), "<label>":<number>, or "<label>":[ (secret array)
		String.raw`"\s{0,10}:\s{0,10}(?:"(?!${SANITIZE_LITERAL}")(?<str>${SANITIZE_JSON_STRING_BODY})"|(?<num>${SANITIZE_JSON_NUMBER})|(?<arr>\[))` +
		// Bare pair inside a string: <label>=<value> or <label>:<value>. Ends at a space, \n, \r, \t, & or the closing quote
		String.raw`|\s{0,10}[:=]\s{0,10}(?!${SANITIZE_LITERAL}(?:[ "&]|\\[nrt]))(?<bare>(?:[^ "&\\]|\\[^nrt])+)` +
	`)` +
	// Authorization-family member: a name of up to 256 label characters, then "authorization"
	String.raw`|"[a-z0-9_\-]{0,256}authorization"\s{0,10}:\s{0,10}(?:` +
		// Scheme value: the scheme word and whitespace stay, the rest uses the member string rule
		String.raw`"${SANITIZE_AUTH_SCHEME}(?<auth>${SANITIZE_JSON_STRING_BODY})"` +
		// No scheme word: the whole string (whole literal excluded), a number, or an array
		String.raw`|"(?!${SANITIZE_LITERAL}")(?<authstr>${SANITIZE_JSON_STRING_BODY})"|(?<authnum>${SANITIZE_JSON_NUMBER})|(?<autharr>\[)` +
	`)`;
const SANITIZE_SECRET_PATTERN_FLAGS = "gid";                       // unchanged
// Helpers for Authorization array elements and the name-tail rescan.
// No g or y flag, so exec() and test() keep no lastIndex state between calls
const SANITIZE_AUTH_SCHEME_PREFIX = new RegExp("^" + SANITIZE_AUTH_SCHEME, "i");
const SANITIZE_WHOLE_LITERAL = /^(?:null|true|false)$/i;
const SANITIZE_LABEL_CHAR = /[a-z0-9_\-]/i;
```

`SANITIZE_WHOLE_LITERAL` is case-insensitive because the member branches test `SANITIZE_LITERAL` under the pattern's `i` flag: `{ token: "NULL" }` is left unchanged today. An Authorization array element follows the same rule.

Notes on the pattern:

- **Exact-label boundary (Requirement 2.4).** `(?<![a-z0-9_\-])` passes at the start of the text, after a `"` (the start of a member name, whether or not `"?` consumed it), and after any other non-label character such as `?`, `&`, a space or a non-ASCII letter. The `i` flag makes it block `A-Z` too, so `userPin` and `XPIN` are not matched. `(?<=\\[nrt])` lets a label character through when it is the letter of a `\n`, `\r` or `\t` escape (row 16). The same lookbehind also passes after `\\n` (an escaped backslash, then the letter), which is the accepted over-masking of Requirement 2.8.
- **Exact-label end (Requirement 2.6).** The word must be followed by `"` and `:` (member) or by up to 10 whitespace characters and `:` or `=` (bare pair). `pins`, `pin_code` and `otpCount` fail there. `x-pin` and `user_pin` fail at the start, because `-` and `_` are label characters.
- **Authorization name (Requirements 3.1, 3.5, 3.8).** `"[a-z0-9_\-]{0,256}authorization"` requires the closing quote straight after `authorization`, so `authorizationType` and `authorizationUrl` are not matched. The `{0,256}` bound limits backtracking to 257 positions per raw `"`.
- **Separator.** The Authorization alternative now uses the member separator `"\s{0,10}:\s{0,10}`, where the current one used `":"`. `JSON.stringify()` never writes whitespace there, so the output is the same for every input `sanitize()` scans. The change makes the number and array branches read like the member branch (Requirement 4.4).
- **Branch order.** The scheme branch is tried first. A value it does not match (no whitespace after a run of scheme characters, an empty remainder such as `"Bearer "`, or a scheme run longer than 1,024 characters) falls to `authstr` and is masked whole (Requirement 4.1). `""` matches neither, because both bodies need at least one character. `"null"`, `"true"` and `"false"` are excluded by the same lookahead the member branch uses (Requirement 4.3). Unquoted JSON `null`, `true` and `false` match no branch and stay as they are.
- **Group names** are unique across the pattern: `str`, `num`, `arr`, `bare`, `auth`, `authstr`, `authnum`, `autharr`. Exactly one is defined per match.

### `maskAuthorizationValue(valueText, shouldMaskAll)`

```javascript
/**
 * Mask one string element of an array under an Authorization-family name.
 *
 * Leaves the whole words null, true and false (any case) as they are. Keeps
 * the scheme word and the whitespace after it when the element has a
 * non-empty remainder, and masks the remainder. Otherwise masks the whole element.
 *
 * @private
 * @param {string} valueText Element text as written in the JSON text (escapes not decoded)
 * @param {boolean} shouldMaskAll True for the Full mask
 * @returns {string} Masked element text
 */
const maskAuthorizationValue = function (valueText, shouldMaskAll) {
	if (SANITIZE_WHOLE_LITERAL.test(valueText)) { return valueText; }
	const scheme = SANITIZE_AUTH_SCHEME_PREFIX.exec(valueText);
	if (scheme !== null && scheme[0].length < valueText.length) {
		return scheme[0] + maskStringValue(valueText.slice(scheme[0].length), shouldMaskAll);
	}
	return maskStringValue(valueText, shouldMaskAll);
};
```

This gives the same result for an element as the `auth` and `authstr` branches give for a member, including Requirement 4.3 (Requirement 5.1, Decision 11). The scheme class holds no `\`, so the scheme run cannot split an escape, and the remainder always starts on an escape boundary, as `maskPartialEscape()` expects. `maskSecretArray()` keeps `""` elements before this function is called. JSON `null`, `true`, `false` and number elements never reach it: the walker masks them as in a Secret array (Requirement 5.2).

### `labelRunStart(text, start, end)`

```javascript
/**
 * Find where the run of label characters that ends just before `end` starts.
 *
 * @private
 * @param {string} text JSON text
 * @param {number} start Lowest index the run may start at
 * @param {number} end Index just after the run
 * @returns {number} Index of the first character of the run, or `end` when the run is empty
 */
const labelRunStart = function (text, start, end) {
	let i = end;
	while (i > start && SANITIZE_LABEL_CHAR.test(text[i - 1])) { i--; }
	return i;
};
```

The walk is bounded by `start`, the start of the Bare pair value, so it never reads text outside the span just replaced. The character before a Bare pair value is `=`, `:` or whitespace, none of which is a label character, so the bound is only reached when the whole value is label characters.

### `maskSecretArray(text, start, shouldMaskAll, elementPattern, maskElement)`

One new last parameter, `maskElement`, of type `(valueText: string, shouldMaskAll: boolean) => string`. The string-element line calls `maskElement(element[1], shouldMaskAll)` instead of `maskStringValue(…)`. Everything else is unchanged: `""` kept, number and literal elements become `"obfuscate(text)"` or `"**********"`, an empty array or one holding an object or array returns `null` and nothing is replaced (Requirements 5.2 to 5.4). The JSDoc gains `@param {function(string, boolean): string} maskElement Mask for one string element`.

### `maskJsonText(text, shouldMaskAll)`

The loop and the positional insert stay as they are (Requirement 7.5). The group dispatch changes, and one `lastIndex` move is added after a Bare pair that ends at a member name:

```javascript
const arrName = (groups.arr !== undefined) ? "arr" : (groups.autharr !== undefined) ? "autharr" : null;
if (arrName !== null) {
	const maskElement = (arrName === "arr") ? maskStringValue : maskAuthorizationValue;
	const masked = maskSecretArray(text, spans[arrName][1], shouldMaskAll, elementPattern, maskElement);
	// … unchanged: on success push and move lastIndex to the closing "]"; on null, continue inside the array
}
const numName = (groups.num !== undefined) ? "num" : (groups.authnum !== undefined) ? "authnum" : null;
if (numName !== null) {
	span = spans[numName];
	replacement = maskNumberValue(groups[numName], shouldMaskAll);
} else {
	const name = (groups.str !== undefined) ? "str"
		: (groups.bare !== undefined) ? "bare"
		: (groups.auth !== undefined) ? "auth"
		: "authstr";
	span = spans[name];
	replacement = maskStringValue(groups[name], shouldMaskAll);
	// >! A bare value that ends at the closing quote of a member name has consumed the end of the name.
	// >! Scan the label run at the end of the name again so a label there still masks the member value
	if (name === "bare" && text[span[1]] === "\"" && text[span[1] + 1] === ":") {
		rescanFrom = labelRunStart(text, span[0], span[1]);
	}
}
parts.push(text.slice(copiedTo, span[0]), replacement);
copiedTo = span[1];
if (rescanFrom !== -1) { pattern.lastIndex = rescanFrom; }
```

`rescanFrom` is declared as `-1` at the top of the loop body. Why the rescan is safe:

- **Which quote.** In `JSON.stringify()` output a raw `"` followed by `:` always closes a member name; a string value is followed by `,`, `}` or `]`. So the check never fires for a string value, and `{ a: "pwd=xkey" }` behaves as before. The check reads the two characters directly, because `JSON.stringify()` writes no whitespace before the colon.
- **What can match in the run.** The run holds only label characters and ends at the closing quote. A Bare pair needs `:` or `=` after its label, and the Authorization alternative needs a raw `"` at its start, so neither can match inside the run. Only a member match whose label ends at the closing quote can, and its replacement span (the value, number or array) starts after `copiedTo`. No replacement overlaps the one just written.
- **Progress and time.** `lastIndex` moves back by at most the length of the run, never before the start of the Bare pair value, and a rescan cannot trigger another rescan because no Bare pair matches in the run. Each character is scanned at most twice, so time stays linear (Requirement 9.6).
- **Old output kept.** When the run holds no Label, as in `{ "token=abc": 1 }`, the rescan finds nothing and the output is that of the Current implementation.

### `sanitize(obj, options)`

Body unchanged. JSDoc as in Documentation design.

## Design resolutions

Each point is where the requirements leave room or two requirements meet. R1 and R2 were settled with the user on 2026-12-10 (Decisions 11 and 10) and are written into requirements.md.

| # | Point | Resolution |
|---|-------|------------|
| R1 | Requirement 5.1 points to Requirement 4 for string elements, where 4.3 leaves `"null"`, `"true"` and `"false"` unchanged. Requirement 5.2 handles elements "as in a Secret array today", where those strings are masked | Requirement 4.3 applies to string elements (Decision 11, Requirements 5.1 and 5.6). `""` and the whole words `null`, `true` and `false` in any case stay as they are, as they do for a member. JSON `null`, `true`, `false` and number elements are masked, as in a Secret array. Secret arrays are unchanged and still mask those strings |
| R2 | Requirement 9.1 (never print more than the Current implementation) for a member name that itself holds a Bare pair, such as `{ "pwd=xkey": "secretvalue123" }`. Without a fix the Bare pair value `xkey` runs to the closing quote of the name, the scan continues after it, and the member value is printed. The Current implementation does not know `pwd` and masks the value through the `xkey` label | Fixed (Decision 10, Requirements 9.5 and 9.6). After such a Bare pair, `maskJsonText()` moves `lastIndex` back to the start of the label run at the end of the name, so the member match through `xkey` is found. The same fix masks `{ "token=xkey": … }`, which the Current implementation and v1.4.1 both print; Requirement 1.6 now names this exception. When the run holds no Label, output is unchanged |
| R3 | Requirement 2.4 lists the boundaries. A non-ASCII letter before an exact word, as in `épin=1234`, is not a Label character | It counts as a boundary and the value is masked. Over-masking, accepted direction |
| R4 | Requirement 5.4 leaves an Authorization array holding an object unchanged | The walker returns `null` and the scan continues inside the array, as for a Secret array. A member inside the object is masked by its own rule; a string element next to the object, such as `"Bearer abcdefghijkl"`, stays readable. The docs say so for Secret arrays already and will say it for Authorization arrays |
| R5 | Requirement 10.3 asks for a premise test on "every Substring word and every Exact word" | The test reads the word lists from the `SANITIZE_LABEL` and `SANITIZE_EXACT_LABEL` lines of `src/lib/tools/utils.js` rather than from a list in the test, so a word added to the source is checked without editing the test. It fails if either line or its word group cannot be found |
| R6 | Authorization separator | `"\s{0,10}:\s{0,10}`, as in the member branch. Same output for all `JSON.stringify()` text (see Constants) |

## Result matrix

Rows 1 to 5 of the matrix in the sibling `design.md` (member values, numbers, bare pairs) apply to every Label as defined here. The rows that change:

| Form | Tail mode | Full mode |
|------|-----------|-----------|
| Authorization-family member, Scheme value | `<scheme><ws>` + masked remainder | `<scheme><ws>**********` |
| Authorization-family member, other non-empty string, not a whole Literal | masked whole | `**********` |
| Authorization-family member, `""`, `"null"`, `"true"`, `"false"`, JSON literal | unchanged | unchanged |
| Authorization-family member, number | `obfuscate(numberText, { char: "9" })`, as a Number member | `9999999999` |
| Authorization-family array, string element | `""` and whole `null`, `true`, `false` (any case) kept; Scheme value as a member; anything else masked whole | same strings kept; `<scheme><ws>**********` or `**********` |
| Authorization-family array, number or Literal element | `"obfuscate(text)"` | `"**********"` |
| Authorization-family array, empty or holding an object or array | not replaced, scan continues inside | same |
| Name that is a Substring label and ends in `authorization` | masked whole, scheme word included | `**********` |
| Member name holding a Bare pair whose value ends at the name's closing quote | Bare pair value masked; if the label run at the end of the name is a Label, the member value is masked by the member rules | same, Full mask |

## Error handling

No change. The single `try` in `sanitize()` and its fixed error object cover the new code. `maskAuthorizationValue()` cannot throw on a string. No new code writes to a log or includes a value in an error (Requirement 9.2).

## Security design

- **Fail direction (Requirement 9.1).** Every change adds a match or widens one; no rule is narrowed. A new match masks its span to at most 4 visible characters (`obfuscate()` keeps at most 4 with its defaults) or none in Full mode. Any match of the Current implementation that falls inside a new span showed at least its label, a separator and one character, so the new span shows no more. A new bare span ends at the same terminators as an old one, so it cannot end before an old match that starts inside it. The one place a new span could hide an old match is a Bare pair that ends at the closing quote of a member name: the old member match through a label at the end of the name starts inside the new span. The name-tail rescan (R2) finds that member match again, so its value is masked as before.
- **Rescan bounds (Requirement 9.6).** The rescan starts no earlier than the Bare pair value it follows and covers only label characters, so it cannot rewrite text already written or match a second Bare pair. It adds at most one extra scan of each such run.
- **Unchanged output where required.** For Existing-word labels, `SANITIZE_LABEL` still starts and ends at the same positions: the prefix and suffix runs absorb any new word next to an old one. For `Authorization` with a Scheme value, the scheme branch is the current one. The full-suite run shows the existing expectations hold.
- **Short values.** Tail mode keeps 1 digit of a 4-digit PIN and 2 of a 6-digit code, as `obfuscate()` does for any short value. Production uses Full mode. The docs state this (Requirement 9.4).
- **ReDoS (Requirement 8.1).** The new words sit inside the existing alternation between the two `{0,256}` runs. `SANITIZE_EXACT_LABEL` has no quantifier and two fixed-length lookbehinds. The Authorization name has one `{0,256}` run before a fixed word, and its branches are the existing member, number and array shapes. No nested quantifier is added. The name-tail rescan is plain code that moves `lastIndex` back over one run of label characters. Doubling ratios in Pre-design measurements are 1.80 to 2.38, against the test's limit of 4.
- **No new state.** `SANITIZE_AUTH_SCHEME_PREFIX`, `SANITIZE_WHOLE_LITERAL` and `SANITIZE_LABEL_CHAR` are compiled once at module level without `g` or `y`, so `exec()` and `test()` neither read nor write `lastIndex` and nothing is shared between calls. The `lastIndex` move of the rescan is on the per-call `pattern` object.
- **Test data.** Made-up values only (`EXAMPLE-value-0123456789`, alphabet runs, `1234`). No exploit steps in tests, docs or CHANGELOG (Requirement 9.3).

## Performance

- On the hostile 190,000-character inputs the new code costs 15% to 32% more (277 → 319 ms, 135 → 177 ms). On a 978-character API Gateway event it costs about 0.01 ms more (0.027 → 0.036 ms).
- The cost comes from trying more words at each backtrack point of the label runs and trying the exact-label alternative at each position. The name-tail rescan adds about 26% on inputs built to trigger it (a 180,000-character member name: 124 → 158 ms). None of this grows faster than linear with input size.
- No new allocation per match except the dispatch strings already used.

## Documentation design

### JSDoc of `sanitize()` (`utils.js`)

The description paragraphs become:

```javascript
/**
 * Return a copy of an object with secret values masked, for logging.
 *
 * Masks the value of any object key, and of any `label=value` or `label:value`
 * pair inside a string, whose label contains `key`, `secret`, `token`,
 * `password`, `passwd`, `pwd`, `passphrase`, `credential`, `cookie`, `session`
 * or `jwt` (case-insensitive). It also masks the value of a key or pair whose
 * whole label is `pass`, `pin` or `otp`; a longer name such as `userPin` or
 * `pin_code` is not matched by this rule. An array under any of these labels
 * has each element masked.
 *
 * For a key whose name ends in `authorization` (case-insensitive), such as
 * `Authorization`, `x-authorization` or `proxy-authorization`, the scheme word
 * and the space after it are kept and the rest is masked. A value with no
 * scheme word is masked whole, and an array under such a key is masked element
 * by element by the same rule.
 *
 * A string value is masked up to its closing quote, whatever characters it
 * holds. A `label=value` pair is masked up to the next space, line break, tab,
 * `&` or the end of the string. Empty strings, `null`, `true` and `false` are
 * left as they are.
 *
 * (mode, size limit and error paragraphs unchanged)
 *
 * This is a last resort and can miss sensitive data. Names that only contain
 * `pass`, `pin` or `otp`, a password in a URL such as `https://user:pass@host`,
 * free text such as `Authorization: Bearer ...` inside a string, and JSON held
 * inside a string value are not masked. Some non-secret fields are masked, such
 * as `cookieDomain` and `sessionTimeout`.
 *
 * (tags unchanged; examples below)
 * @example
 * // Default (Tail mode): the last characters stay visible
 * const { tools: { sanitize } } = require("@63klabs/cache-data");
 * sanitize({ apiKey: "EXAMPLE!Key=Value@123", password: "EXAMPLE-password", user: "jane" });
 * // { apiKey: "******@123", password: "******word", user: "jane" }
 *
 * @example
 * // Full mode, as DebugAndLog uses in production
 * sanitize({ apiKey: "EXAMPLE!Key=Value@123", url: "/?a=1&token=EXAMPLE&b=2" }, { shouldMaskAll: true });
 * // { apiKey: "**********", url: "/?a=1&token=**********&b=2" }
 */
```

The implementation task runs both examples and pastes the actual output if it differs. `@param`, `@returns` and the signature are unchanged, so the JSDoc validation tests see the same parameters.

### Types (`types/lib/tools/index.d.ts`)

The JSDoc above `export function sanitize(...)` gets the same description paragraphs and the first example with `password`. The signature line is unchanged (Requirement 12.2).

### `docs/features/tools/README.md`

**"Sanitize and Obfuscate functions"** (line 216):

- First sentence: "These functions attempt to scrub values whose labels look like credentials (see the list below) and `Authorization`-style headers from objects for logging purposes."
- The **Warning** note: keep "last resort" and "Care should be taken"; replace the label sentence with the not-masked list of Requirement 12.5.
- The first bullet becomes: object keys that contain one of the eleven Substring words (listed), case-insensitive, and keys that are exactly `pass`, `pin` or `otp`. Sub-bullets for value rules stay.
- The `key=value` bullet names the same two rules and adds an example with `pin=` after `&`.
- The `Authorization` bullet becomes: keys whose name ends in `authorization` (`Authorization`, `x-authorization`, `proxy-authorization`, `X-Forwarded-Authorization`) keep the scheme word and mask the rest; a value with no scheme word, such as a raw API key or JWT, is masked whole; an array under such a key, such as `multiValueHeaders.Authorization`, is masked element by element. This replaces the sentence "A value with no scheme word ... is not masked" (Requirement 12.3).
- The arrays bullet adds `cookies` and `set-cookie` as examples, says that in an `Authorization` array the strings `""`, `"null"`, `"true"` and `"false"` stay as they are (R1), and says an `Authorization` array that holds an object is left as it is (R4).
- A new bullet: some non-secret fields are now masked, such as `cookieDomain`, `sessionTimeout` and a `pass` count in `{ pass: 12, fail: 0 }`; booleans and `null` stay visible (Requirement 12.6).
- Under "Mask modes" (existing table): one sentence that Tail mode shows 1 digit of a 4-digit PIN and 2 digits of a 6-digit code in `DEV` and `TEST`, and production shows none (Requirement 9.4). The existing sentence about `TEST` stages printing the tail stays.
- The existing example and its outputs are unchanged (it holds no new label).

**"sanitize() Function"** (line 760): the example becomes (output from the prototype):

```javascript
const { tools: {sanitize} } = require("@63klabs/cache-data");
const obj = {
  username: "jane",
  password: "EXAMPLE-password",
  apiKey: "EXAMPLE!Key=Value@123",
  data: "public info"
};
console.log(sanitize(obj));
// { username: 'jane', password: '******word', apiKey: '******@123', data: 'public info' }
// Production code that calls sanitize() directly can ask for a full mask
console.log(sanitize(obj, { shouldMaskAll: true }));
// { username: 'jane', password: '**********', apiKey: '**********', data: 'public info' }
```

The closing note "Only labels that contain `key`, `secret` or `token`, and `Authorization` values, are masked" becomes: "Only the labels listed in [Sanitize and Obfuscate functions](#sanitize-and-obfuscate-functions) are masked. Names that only contain `pass`, `pin` or `otp`, URL user info, free text inside a string and JSON held in a string value are not." The "may miss sensitive information" note stays.

Run `npm test -- test/documentation/` and `node scripts/audit-documentation.mjs` (Requirement 12.8).

### CHANGELOG (final task)

The final task repeats the version lookup of `changelog-convention-package.md`, stops if `## v1.4.2` carries a date or `package.json` is not 1.4.2, and adds one entry under the existing `### Security`, after the `sanitize()` entry. `bugs.url` in `package.json` is `https://github.com/63klabs/cache-data/issues`. Draft:

```markdown
- **`sanitize()` masks more credential labels** - Values under labels that contain `password`, `passwd`, `pwd`, `passphrase`, `credential`, `cookie`, `session` or `jwt` were printed in full. They are now masked like `key`, `secret` and `token`, as object keys, as `label=value` pairs in strings and as arrays, so `cookies` and `set-cookie` arrays are masked per element. Keys and pairs whose whole label is `pass`, `pin` or `otp` are masked too; names that only contain those words, such as `userPin`, are not. Every key whose name ends in `authorization`, such as `x-authorization` and `proxy-authorization`, is masked like `Authorization`: the scheme word stays and the rest is masked. An `Authorization` value with no scheme word is now masked whole, and an array such as `multiValueHeaders.Authorization` is masked per element. A key name that holds a `label=value` pair, such as `"token=id_key"`, no longer stops a label at the end of the name from masking the key's value. More values are masked in every environment, including some non-secret fields such as `cookieDomain` and `sessionTimeout`, so log queries that match those values need updating. Affects v1.0.18 through v1.4.1. Logs written by those versions may hold these values. [Spec: 1-4-2-sanitize-does-not-mask-common-credential-labels](.kiro/specs/1-4-2-sanitize-does-not-mask-common-credential-labels/) addresses [#274](https://github.com/63klabs/cache-data/issues/274)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
```

Nothing else in `CHANGELOG.md` changes (Requirement 13.10).

### Closing issue #274 (final task)

After the CHANGELOG entry and every check of Requirement 15:

1. `gh issue view 274 --repo 63Klabs/cache-data --json state,title`. Continue only if `state` is `OPEN` and `title` is exactly "sanitize() does not mask common credential labels (password, credential, x-authorization, cookie)". Otherwise report and stop.
2. `gh issue close 274 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`.
3. If `gh` is missing, unauthenticated or a command fails, stop and report. No retry through another tool. No other issue is touched.

## Testing Strategy

New files carry the suite's header comment (purpose, setup, teardown, related tests), import `sanitize` from `../../src/lib/tools/index.js` (`../../../` from `property/`), and use made-up values. No test starts a child process, calls `npm test` or calls AWS (Requirement 11.9). `FULL = { shouldMaskAll: true }` and `MASK = "**********"` as in the existing files.

Order: write files U and Q and the two premise tests first, run them against the unchanged `src/`, and record the fail-before cases. Then change `utils.js`.

### Changes to `test/utils/sanitize-value-rules-unit-tests.jest.mjs`

| Test | New name | New body |
|------|----------|----------|
| "does not end at ; or , (cookie values are over-masked)" | "does not end at ; or ," | `{ header: "x=1; api_token=abc;def,ghi; Path=/" }`. Expected values are the current ones: `x=1; api_token=*******hi; Path=/` and `x=1; api_token=********** Path=/` (probe). `header` is not a Label and not an Authorization-family name |
| "leaves a value with no scheme word unchanged (scheme rule is unchanged)" | "masks the whole value when there is no scheme word" | `{ Authorization: "abcdefghijklmnop" }` expects `******mnop`, and `**********` in Full mode |

No other test in the file changes (Requirement 7.6).

### Changes to `test/utils/property/sanitize-property-tests.jest.mjs`

```javascript
// Neighbor keys: a digit, then optionally one letter or "_", repeated. No two letters are adjacent,
// and every Substring word, Exact word and "authorization" has adjacent letters, so no neighbor key is a Label
// or an Authorization-family name. Safe by construction; do not replace with a .filter().
const neighborKey = fc.array(
	fc.tuple(DIGIT, fc.stringMatching(/^[a-zA-Z_]?$/)),
	{ minLength: 1, maxLength: 6 }
).map((pairs) => pairs.map(([digit, letter]) => digit + letter).join(""));
```

The old generator allowed up to 11 characters of `[a-df-z0-9_]`; the new one allows up to 12 characters and also draws `e` and upper-case letters, since the premise no longer rests on a missing letter.

Two premise tests in a new `describe("generator premises")` block:

- **Word lists (Requirement 10.3, R5).** Read `src/lib/tools/utils.js` with `fs.readFileSync`. Find the line that starts with `const SANITIZE_LABEL = ` and the line that starts with `const SANITIZE_EXACT_LABEL = `. From each, take the group that matches `/\(\?:((?:[a-z]+\|)+[a-z]+)\)/`. Assert both groups were found, then assert every word matches `/^[a-z]{2,}$/`. A word with a digit or of one letter would fit a neighbor key and fails here.
- **No Authorization-family neighbor (Requirement 10.4).** `fc.assert(fc.property(neighborKey, (k) => !/[a-z]{2}/i.test(k)))` with `numRuns: 1000`, plus `expect(/[a-z]{2}/i.test("authorization")).toBe(true)`. This checks the construction of the generator, not the predicate P5 asserts, so it is not vacuous.

The header comment adds the premise tests and names spec `1-4-2-sanitize-does-not-mask-common-credential-labels`. P1 to P7 are otherwise unchanged. The `label` generator keeps the Existing words, so P3 and P7 still compare against `sanitizeV141` only on labels both versions mask.

### File U: `test/utils/sanitize-credential-labels-unit-tests.jest.mjs`

`V = "EXAMPLE-value-0123456789"`. Expected outputs are those in Pre-design measurements.

| Block | Cases | Requirement |
|-------|-------|-------------|
| "substring words" | `it.each` over the eight New substring words: member, bare pair after `&` and before `&n=2`, Secret array of two strings and a number, prefix (`db` + capitalized word) and suffix (`word` + `_hash`), upper case and mixed case; each in both modes, each compared with the same input under `key` | 1.1, 1.2 |
| "issue table" | The twelve names of Requirement 1.3 with `V`: `******6789` and `**********`; the `?password=…&token=…` string with both values masked | 1.3, 1.4 |
| "exact labels" | `pass`, `pin`, `otp` as member string, number (`1234` gives `9999999994`), array; `PIN`, `Pin`; bare pair after `?`, `&`, a space and the `\n`, `\r`, `\t` escapes; both modes | 2.1 to 2.5 |
| "names that only contain an exact word" | `spin`, `bypass`, `compass`, `user_pin`, `userPin`, `pin_code`, `pins`, `otpCount` as members and as bare pairs, unchanged in both modes | 2.6 |
| "accepted over-masking" | `{ pass: 12, fail: 0 }` gives `9999999992`; `"first pass: ok"` gives `"first pass: *********k"`; `"C:\\npin=1234"`, `"\\rpin=1234"`, `"\\tpin=1234"` masked | 2.7, 2.8 |
| "authorization family" | `x-authorization`, `proxy-authorization`, `X-Forwarded-Authorization` with `"Bearer " + V`; `authorizationType`, `authorizationUrl` unchanged; `cookie-authorization` masked whole, scheme included | 3.2, 3.4, 3.5, 3.7 |
| "no scheme word" | `V`, `"Bearer "`, a three-part JWT; `""`, `"null"`, `"true"`, `"false"` unchanged; number masked; JSON `null` and `true` unchanged; both modes | 4.1 to 4.4 |
| "authorization arrays" | `multiValueHeaders.Authorization` with and without a scheme (Requirement 5.5 outputs); `["", "null", "TRUE", "false", null, true, 12, "a,b]c", "Basic x,y]z123456"]` keeps length 9 and order, the four strings unchanged and the rest masked (R1); `x-authorization: ["null", "Basic abcdefghijkl"]`; empty array; array with an object unchanged and its inner `token` masked (R4); both modes | 5.1 to 5.6 |
| "member names that hold a bare pair" | `{ "pwd=xkey": "secretvalue123" }` and `{ "token=xkey": "secretvalue123" }` give the Requirement 9.5 outputs and `**********` values in Full mode; `{ "pwd=pin": "1234" }` masks the value; `{ "pwd=xkey": ["secretvalue123", 5] }` and `{ "pwd=xkey": 123456789 }` mask the array and number; `{ "pwd=x\"key": … }` masks the value; `{ "token=abc": 1 }` keeps the Current output; `{ a: "pwd=xkey", b: "v" }` leaves `b` alone | 9.5, 9.6 |
| "cookies" | `cookies` and `set-cookie` arrays per element; a `cookie` member with three pairs masked whole in both modes | 6.1, 6.2, 6.4 |

### File Q: `test/utils/property/sanitize-credential-labels-property-tests.jest.mjs`

Generators, safe by construction, none filtered (Requirement 11.8). `DIGIT`, `anyChar`, `memberValue`, `bareChar`, `bareValue` and `scheme` are copied from `sanitize-property-tests.jest.mjs` (they are not exported there).

```javascript
const NEW_SUBSTRING_WORDS = ["password", "passwd", "pwd", "passphrase", "credential", "cookie", "session", "jwt"];
const EXACT_WORDS = ["pass", "pin", "otp"];
// Each letter upper- or lower-cased by a drawn boolean
const anyCase = (word) => fc.array(fc.boolean(), { minLength: word.length, maxLength: word.length })
	.map((flags) => word.split("").map((c, i) => (flags[i] ? c.toUpperCase() : c)).join(""));
const substringWord = fc.constantFrom(...NEW_SUBSTRING_WORDS).chain(anyCase);
const exactWord = fc.constantFrom(...EXACT_WORDS).chain(anyCase);
// Label characters around a word. At most 6 each side: cannot form "authorization", stays inside the 256 bound
const affix = fc.stringMatching(/^[a-z0-9_-]{0,6}$/);
// Boundary affix: no letter, so no Substring word can form
const boundaryAffix = fc.stringMatching(/^[0-9_-]{1,4}$/);
// Authorization prefix: no Substring word, by construction
const authPrefix = fc.tuple(fc.constantFrom("", "x-", "proxy-", "X-Forwarded-"), fc.stringMatching(/^[0-9_-]{0,4}$/))
	.map(([word, tail]) => word + tail);
const digitsValue = fc.stringMatching(/^[0-9]{1,12}$/);
const arrayElement = fc.oneof(memberValue, fc.integer({ min: 0 }));
```

| Property | Statement | Requirement |
|----------|-----------|-------------|
| Q1 substring equivalence | For `affix` p and s, `substringWord` w, `memberValue` v, `bareValue` b, and an array of 1 to 4 `arrayElement`: in both modes, the value under `p + w + s` equals the value under `p + "key" + s`, for a member, for `"?a=1&" + name + "=" + b + "&n=2"`, and for the array | 11.4, 1.2 |
| Q2 exact equivalence | For `exactWord` w, `memberValue` v, `bareValue` b and an integer n: in both modes, `{ [w]: v }`, `{ [w]: n }` and `"?a=1&" + w + "=" + b + "&n=2"` give the same value as under `key` | 11.5, 2.1 to 2.3 |
| Q3 exact boundary | For an Exact word w (any case), `boundaryAffix` a, and `digitsValue` d: `{ [a + w]: d }`, `{ [w + a]: d }`, `"?x=1&" + a + w + "=" + d` and `"?x=1&" + w + a + "=" + d` are unchanged in both modes. The value holds only digits, so no bare pair can form inside it | 11.6, 2.6 |
| Q4 authorization equivalence | For `authPrefix` p, `scheme` s, `memberValue` v and an array of 1 to 4 elements drawn from `s + " " + v`, `v` and integers: in both modes, the value under `p + "authorization"` (any case) equals the value under `Authorization`, for `s + " " + v`, for `v`, and for the array | 11.7, 3.2, 4.1, 5.1 |

| Q5 name tail | For a Label `l` built as `affix + w + affix` (w a Substring word, any case) or as an Exact word (any case), a prefix drawn from `substringWord`, `exactWord` or a fixed non-Label name (`"x"`, `"9"`), and a value drawn from `memberValue`, integers and arrays of `arrayElement`: in both modes, `sanitize({ [prefix + "=" + l]: v })[prefix + "=" + l]` deep-equals `sanitize({ [l]: v })[l]`. The member name is taken from `Object.keys()` of the output, because the name itself is masked when `prefix` is a Label | 11.13, 9.5 |

Each property uses `numRuns: 100` and no `seed` option. In Q1, Q2 and Q5 the oracle is `sanitize()` itself under `key`, so the properties carry no copy of the value rules and cannot drift from them. Q3 asserts "unchanged", not equality with another call, so it fails if the exact-label boundary widens.

### File D changes: `test/utils/sanitize-performance-tests.jest.mjs`

Add to `cases`, with the sizes measured above:

```javascript
["partial words followed by 220 a, repeated", (k) => ({ value: ("passwor-credentia_cooki-sessio" + "a".repeat(220)).repeat(k) }), 175, 350],
["pinpinpi repeated", (k) => ({ value: "pinpinpi".repeat(k) }), 11000, 22000],
["&pin= repeated", (k) => ({ value: "&pin=".repeat(k) }), 18000, 36000],
["x-authorizatio repeated", (k) => ({ value: "x-authorizatio".repeat(k) }), 6000, 12000],
["array of 240 a then authorizatio", (k) => ({ items: Array.from({ length: k }, () => "a".repeat(240) + "authorizatio") }), 175, 350],
["one member name pwd= then a long run of a", (k) => ({ ["pwd=" + "a".repeat(k)]: "v" }), 90000, 180000],
["member names pwd= then 250 a", (k) => Object.fromEntries(Array.from({ length: k }, (_, i) => ["pwd=" + "a".repeat(250) + i, 1])), 350, 700]
```

The ratio assertion (`< 4`) and the timing method are unchanged. The header comment adds this spec and Requirement 8.3. All inputs are under 200,000 characters, which the test already asserts.

### Fail-before checks (Requirement 11.11)

Run files U and Q against the unchanged `src/`. At least these fail:

| Requirement | Failing case on the Current implementation |
|-------------|--------------------------------------------|
| 1 | `{ password: V }` expects `******6789` |
| 2 | `{ pin: "1234" }` expects `*********4` |
| 3 | `{ "x-authorization": "Bearer " + V }` expects `Bearer ******6789` |
| 4 | `{ Authorization: V }` expects `******6789` |
| 5 | `multiValueHeaders.Authorization` expects `["Bearer ******6789"]` |
| 6 | `{ cookies: ["theme=dark", "sid=" + V] }` expects both elements masked |
| 9.5 | `{ "token=xkey": "secretvalue123" }` expects the value `******e123` |

The two premise tests pass before and after the change; they check the generator and the source text.

### Validation (Requirement 15)

- Each new or changed test file alone: `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`.
- `FC_SEED=1 …`, `FC_SEED=42 …` and `FC_SEED=20261210 …` on file Q and on `sanitize-property-tests.jest.mjs`.
- `npm test`, `npm run test:types`, `npm test -- test/documentation/`, `node scripts/audit-documentation.mjs`.
- `ps aux | grep -E "jest" | grep -v grep` returns nothing.
- `git status` shows only the files listed in Requirement 15.6.

## Correctness properties

| # | Property | Validated by |
|---|----------|--------------|
| C1 | A label holding a New substring word gives the same output as the same label with `key` | Q1, file U "substring words" |
| C2 | A whole-label Exact word, in any case, gives the same output as `key` | Q2, file U "exact labels" |
| C3 | An Exact word next to a label character is not matched by the exact-label rule | Q3, file U "names that only contain an exact word" |
| C4 | Any Authorization-family name gives the same output as `Authorization`, for Scheme values, other strings and arrays | Q4, file U "authorization family", "authorization arrays" |
| C5 | Under an Authorization-family name, a string that is not a Scheme value is masked whole, except `""` and whole Literals | File U "no scheme word" |
| C6 | Output for Existing-word labels and for `Authorization` with a Scheme value is unchanged | Existing tests in `sanitize-value-rules-unit-tests.jest.mjs`, `sanitize-obfuscate-tests.jest.mjs`, P3 |
| C7 | Neighbors of a secret are unchanged, with neighbor keys that cannot be a Label | P5 with the rebuilt `neighborKey`, premise tests |
| C8 | Time is linear in input length | File D |
| C9 | A Label at the end of a member name masks the member value even when the name holds a Bare pair before it | Q5, file U "member names that hold a bare pair" |

## Requirement coverage

| Requirement | Design section | Tests |
|-------------|----------------|-------|
| 1 New substring words | Constants | U "substring words", "issue table"; Q1 |
| 2 Exact labels | Constants (boundary and end notes), R3 | U "exact labels", "names that only contain…", "accepted over-masking"; Q2, Q3 |
| 3 Authorization-family names | Constants, Architecture (order) | U "authorization family"; Q4; existing Authorization tests |
| 4 No scheme word | Constants (branch order) | U "no scheme word"; changed test in file A; Q4 |
| 5 Authorization arrays | `maskAuthorizationValue`, `maskSecretArray`, R1, R4 | U "authorization arrays"; Q4 |
| 6 Cookies | Constants (word list) | U "cookies"; changed test in file A |
| 7 Unchanged surface | Files, `maskJsonText`, `sanitize()` | Full suite; `npm run test:types` |
| 8 Linear time | Security design (ReDoS), Performance, measurements | File D |
| 9 Security | Security design, R2, `maskJsonText` (rescan), `labelRunStart` | U "member names that hold a bare pair"; Q5; file D; docs review |
| 10 Neighbor keys | `sanitize-property-tests.jest.mjs` changes, R5 | P5, premise tests |
| 11 Tests | Testing Strategy | (the tests themselves) |
| 12 JSDoc, types, docs | Documentation design | `test/documentation/`, audit script, `test:types` |
| 13 CHANGELOG | CHANGELOG (final task) | Final task review |
| 14 Close #274 | Closing issue #274 | Final task |
| 15 Validation | Validation | Commands listed there |

## Findings outside scope

- **An Authorization or Secret array that holds an object leaves its string elements readable** (R4). Unchanged behavior, documented; not proposed for change here.
