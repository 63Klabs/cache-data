# Design Document

## Overview

`sanitize()` in `src/lib/tools/utils.js` finds a secret only by its label, so the user info of a URL such as `postgres://app:EXAMPLE-pw@db.example.com:5432/app` is logged in full under a key such as `databaseUrl`. This design covers the requirements in [requirements.md](requirements.md). Decisions are in [PLAN.md](PLAN.md); references such as (Decision 3) and (row 9) point there.

The change is confined to private code in `utils.js`:

- A new constant `SANITIZE_URL_USERINFO` holds the URL user-info rule, and `SANITIZE_SECRET_PATTERN_SOURCE` gets it as a third top-level alternative, after the Label rules (Requirement 1).
- `maskJsonText()` gets one new branch for the `userinfo` group. The branch masks the User info with `maskStringValue()` (Requirement 2), after a one-match lookahead that drops the URL match when a Label rule starts inside the URL span (Requirement 3). The match the lookahead finds is kept and processed next, so the check adds no scan past the span.

The Label rules, value rules, Tail and Full modes, `obfuscate()`, the 200,000-character cap and the error objects are unchanged (Requirement 5). No export, option, class, file under `src/` or dependency is added.

## Design goals

1. The User info of every Credentialed URL in any string value is masked as one value, in the selected mode, and every other character of the URL is copied unchanged (Requirements 1 and 2).
2. For any input, every character outside an accepted User info is identical to the output of the Current implementation (Requirements 3, 5.6 and 7.1).
3. Matching and the precedence check stay linear in the input length (Requirement 6).
4. The new property-test generators are safe by construction, and the Frozen oracle pins the precedence rule (Requirement 9).

## Pre-design measurements

Probes on 2026-12-10 against `main` at `1e531ef`, Node 24.15.0. The design below was run as a prototype: the repository was copied to `/tmp` (with `node_modules` linked, so the working tree was not touched), and `src/lib/tools/utils.js` in the copy was edited as described in Components. Values are made up.

**Full suite against the prototype.** `node --experimental-vm-modules node_modules/jest/bin/jest.js` in the copy: 285 suites passed, 1 skipped, 5,380 tests passed, 4 skipped, exit code 0. No existing test asserts output that the change affects. `sanitize-property-tests.jest.mjs` and `sanitize-credential-labels-property-tests.jest.mjs` also passed under `FC_SEED` 1, 42 and 20261210. No Jest process was left.

**Prototype properties.** The three properties of file Q (Testing Strategy) were run as a script against the prototype with 2,000 to 3,000 runs per mode: all passed. With the precedence check disabled (`if (false)` in place of the `held.index < atIndex` test), the precedence property failed on its third run with the counterexample `"a://pass:@0:1/"`, so the property detects a missing check.

**Probes** (Current is unchanged in both modes unless a value is shown):

| Input value (under the non-label key `u` unless shown) | Current | New Tail | New Full |
|---------------------------------------------------------|---------|----------|----------|
| `{ databaseUrl: "postgres://app:EXAMPLE-pw@db.example.com:5432/app" }` | unchanged | `postgres://******E-pw@db.example.com:5432/app` | `postgres://**********@db.example.com:5432/app` |
| `{ endpoint: "https://jane:EXAMPLE-pass@api.example.com/v1" }` | unchanged | `https://******pass@api.example.com/v1` | `https://**********@api.example.com/v1` |
| `postgresql://u:EXAMPLEpw@h/db`, `mongodb+srv://u:EXAMPLEpw@cluster0.example.net/db`, `amqps://u:EXAMPLEpw@mq.example.com/vh`, `HTTPS://U:EXAMPLEpw@H/`, `jdbc:postgresql://u:EXAMPLEpw@h:5432/db` | unchanged | user info `*******Epw` | user info `**********` |
| `redis://:EXAMPLEpw@cache.example.com:6379` | unchanged | `redis://*******Epw@cache.example.com:6379` | `redis://**********@cache.example.com:6379` |
| `rediss://default:EXAMPLEpw@h:6380` | unchanged | `rediss://******LEpw@h:6380` | `rediss://**********@h:6380` |
| `line1\nhttps://u:EXAMPLEpw@h/`, the same after `\r` and `\t`, `see https://u:EXAMPLEpw@h/x for details` | unchanged | user info `*******Epw` | user info `**********` |
| `https://u:p@ss@host/x` | unchanged | `https://********ss@host/x` | `https://**********@host/x` |
| `https://ghp_EXAMPLE123456@github.com/o/r.git` | unchanged | `https://******3456@github.com/o/r.git` | `https://**********@github.com/o/r.git` |
| `https://user:@host/` | unchanged | `https://********r:@host/` | `https://**********@host/` |
| `https://u:p:q@host/`, `https://u:p%40ss@host/` | unchanged | `https://********:q@host/`, `https://********ss@host/` | `https://**********@host/` |
| `a https://u1:EXAMPLEpw1@h1/ b postgres://u2:EXAMPLEpw2@h2/ c` | unchanged | `a https://******Epw1@h1/ b postgres://******Epw2@h2/ c` | both user infos `**********` |
| `https://jane:EXAMPLE-pass@api.example.com/v1?token=EXAMPLE-value-0123456789` | `…@api.example.com/v1?token=******6789` | `https://******pass@api.example.com/v1?token=******6789` | `https://**********@api.example.com/v1?token=**********` |
| `https://example.com,a@b.com` | unchanged | `https://******om,a@b.com` | `https://**********@b.com` |
| `https://host/a@b`, `https://example.com/?next=mailto:a@b`, `https://example.com`, `https://@host/`, `no scheme u:p@h`, 33 `x` then `://u:EXAMPLEpw@h/` | unchanged | unchanged | unchanged |
| 32 `a` then `://u:EXAMPLEpw@h/` | unchanged | user info `*******Epw` | user info `**********` |
| `{ tokenUrl: "https://u:EXAMPLEpw@h/" }` | `******w@h/`, `**********` | same as Current | same as Current |
| `https://apikey:EXAMPLEsecret@api.example.com/v1/path` | `https://apikey:******path`, `https://apikey:**********` | same as Current | same as Current |
| `https://x-access-token:ghp_EXAMPLE123@github.com/o/r.git` | `https://x-access-token:******.git`, `https://x-access-token:**********` | same as Current | same as Current |
| `https://u:x&key=v@host/p` | `https://u:x&key=********/p`, `https://u:x&key=**********` | same as Current | same as Current |
| `tokenstore://u:EXAMPLEpw@host/x` | `tokenstore:******st/x`, `tokenstore:**********` | same as Current | same as Current |
| `foo+token://u:EXAMPLEpw@host/x` | `foo+token:******st/x`, `foo+token:**********` | same as Current | same as Current |
| `https://pass:EXAMPLEsecret@host/x`, `a.token://u:EXAMPLEpw@h/x` | `https://pass:******st/x`, `a.token:******@h/x` | same as Current | same as Current |
| `x_pass://u:EXAMPLEpw@h/x` (`_` is not a Scheme character, and `pass` after `_` is not an Exact label) | unchanged | `x_pass://*******Epw@h/x` | `x_pass://**********@h/x` |
| `{ body: JSON.stringify({ db: "postgres://u:EXAMPLEpw@h/x" }) }` | unchanged | `{"db":"postgres://*******Epw@h/x"}` | `{"db":"postgres://**********@h/x"}` |
| `{ body: JSON.stringify({ url: "https://example.com", email: "a@b.com" }) }`, `https://u:pa"ss@h/` | unchanged | unchanged | unchanged |
| `https://u:EXAMPLE\u0001@h/` (control character, written `\u0001` in the JSON text) | unchanged | `https://**********@h/` (kept tail starts inside the escape and is starred) | `https://**********@h/` |
| `https://u:EXAMPLEp\u0001w@h/` | unchanged | `https://*********w@h/` | `https://**********@h/` |
| `https://u:EX\AM\PLE@h/` (backslashes, written `\\` in the JSON text) | unchanged | `https://*******PLE@h/` | `https://**********@h/` |
| `https://u:EXAMPLEpw@host:key=1/` (label pair after the `@`) | `…@host:key=*********/` | `https://*******Epw@host:key=*********/` | `https://**********@host:key=**********` |
| `{ urls: ["https://u:EXAMPLEpw@h/", 5] }` (not a Secret array) | unchanged | element user info `*******Epw` | element user info `**********` |
| `{ tokens: […] }`, `{ Authorization: "Basic https://u:EXAMPLEpw@h" }` | masked by the label rules | same as Current | same as Current |
| `{ "https://a:EXAMPLE1@h": 1, "https://c:EXAMPLE2@h": 2 }` (URLs in member names) | unchanged | both names masked | names become equal, `JSON.parse()` keeps `{ "https://**********@h": 2 }` (R5) |
| `"\n"` + 31 `a` + `://u:EXAMPLEpw@h/`, and the same with 32 `a` | unchanged | first masked, second unchanged (R3) | same |
| `new ApiRequest({ uri: "https://jane:EXAMPLEpw@api.example.com/v1/x" }).toObject()` | `request.uri` unchanged | `https://******LEpw@api.example.com/v1/x` | `https://**********@api.example.com/v1/x` |

**Timing, doubling ratio** (median of 5, 3 calls per sample, same machine, Current then prototype):

| Input (half size, full size) | JSON length | Current | New |
|------------------------------|------------:|--------:|----:|
| `"a://" + "x".repeat(k)`, k = 90,000 and 180,000 | 90,016 / 180,016 | 76.9 → 155.5 ms (x2.02) | 73.8 → 147.2 ms (x1.99) |
| `"a://" + ":".repeat(k)`, same k | 90,016 / 180,016 | 0.46 → 0.98 ms (x2.14) | 0.68 → 1.42 ms (x2.10) |
| `"a://" + "@".repeat(k)`, same k | 90,016 / 180,016 | 0.88 → 1.82 ms (x2.06) | 1.33 → 2.67 ms (x2.01) |
| `"a://" + "\\".repeat(k)`, k = 45,000 and 90,000 (each `\` is a `\\` pair) | 90,016 / 180,016 | 1.03 → 2.10 ms (x2.03) | 1.35 → 2.66 ms (x1.98) |
| `"a".repeat(k) + "://u:p@h"`, k = 90,000 and 180,000 | 90,020 / 180,020 | 77.0 → 154.5 ms (x2.01) | 73.2 → 146.8 ms (x2.00) |
| `"a://x".repeat(k)`, k = 18,000 and 36,000 | 90,012 / 180,012 | 0.60 → 1.28 ms (x2.13) | 0.89 → 1.87 ms (x2.10) |
| `"a://key:".repeat(k)`, k = 11,000 and 22,000 | 88,012 / 176,012 | 0.35 → 0.67 ms (x1.91) | 0.33 → 0.69 ms (x2.09) |
| `("a://apikey:" + "b".repeat(250) + "@h/ ").repeat(k)`, k = 340 and 680 (precedence shape: every URL is dropped) | 90,112 / 180,212 | 0.54 → 1.00 ms (x1.88) | 0.76 → 1.59 ms (x2.09) |
| `"a://x@".repeat(k)`, k = 15,000 and 30,000 (every URL is accepted) | 90,012 / 180,012 | 0.60 → 1.27 ms (x2.12) | 12.2 → 24.6 ms (x2.03) |
| `("a://u:" + "b".repeat(250) + "@h/ ").repeat(k)`, k = 340 and 680 | 88,412 / 176,812 | 36.2 → 72.1 ms (x1.99) | 35.4 → 70.1 ms (x1.98) |
| `"a://" + "b:".repeat(k) + "@"`, k = 45,000 and 90,000 (a Scheme start after every `:`) | 90,017 / 180,017 | 0.58 → 1.23 ms (x2.10) | 0.97 → 2.05 ms (x2.11) |
| Existing case: `("key" + "a".repeat(250)).repeat(k)`, k = 150 and 300 | 37,962 / 75,912 | 62.3 → 124.5 ms (x2.00) | 55.6 → 112.0 ms (x2.01) |

**Requirement 6.4 measurement** (median of 7, same machine, design as written):

| Input | JSON length | Current | New |
|-------|------------:|--------:|----:|
| `{ value: "a://" + "x".repeat(180000) }` | 180,016 | 154.0 ms | 147.4 ms (x0.96) |
| `{ value: "a://x@".repeat(30000) }` (30,000 accepted URLs) | 180,012 | 1.29 ms | 25.7 ms (x19.8) |
| `{ value: ("a://u:" + "b".repeat(250) + "@h/ ").repeat(680) }` | 176,812 | 72.5 ms | 70.4 ms (x0.97) |
| `test/helpers/test-event.js` | 978 | 0.035 ms | 0.035 ms |

The first row is the measurement Requirement 6.4 asks for. The second row is the worst constant found: each accepted URL costs about 0.8 µs (a match object with indices, one `maskStringValue()` call and two array pushes). It stays linear, and it is below the 150 ms that Current already takes on the first row.

## Architecture

### Current

```
maskJsonText(text, shouldMaskAll)   one left-to-right exec() scan
  pattern = "?(LABEL | EXACT_LABEL)( member: str | num | arr  |  bare )
          | "<name>authorization" : ( auth | authstr | authnum | autharr )
    str, bare, auth, authstr → maskStringValue
    num, authnum             → maskNumberValue
    arr, autharr             → maskSecretArray(…)
    bare ending at `":`      → lastIndex = labelRunStart(…)
```

### New

```
maskJsonText(text, shouldMaskAll)   one left-to-right exec() scan, with one held match
  pattern = "?(LABEL | EXACT_LABEL)( member … | bare )          unchanged
          | "<name>authorization" : ( … )                       unchanged
          | <scheme>://(?<userinfo>…)@                          new, tried last at each position
    userinfo → lookahead: exec() again from the character after the scheme start, hold the result
               held starts before the "@"  → drop the URL match, process held next (label rules, as Current)
               otherwise                   → mask the user info with maskStringValue, process held next
    every other group                      → unchanged
```

At any start position the label alternative is tried first, then the Authorization alternative, then the URL alternative. A Label that starts at the first character of the Scheme, as in `tokenstore://`, therefore wins without the lookahead. A Label that starts later in the URL span, after `+` or `.` in the Scheme or anywhere in the User info, is found by the lookahead.

### Files

| File | Change |
|------|--------|
| `src/lib/tools/utils.js` | New `SANITIZE_URL_USERINFO`; one alternative appended to `SANITIZE_SECRET_PATTERN_SOURCE`; loop head and `userinfo` branch in `maskJsonText()`; `sanitize()` JSDoc |
| `types/lib/tools/index.d.ts` | `sanitize()` JSDoc only. Signature unchanged |
| `docs/features/tools/README.md` | Sections "Sanitize and Obfuscate functions" and "sanitize() Function", and one sentence at line 1399 (see Documentation design) |
| `test/helpers/sanitize-1e531ef.mjs` | New, Frozen oracle |
| `test/utils/sanitize-url-userinfo-unit-tests.jest.mjs` | New, file U |
| `test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs` | New, file Q |
| `test/utils/property/sanitize-property-tests.jest.mjs` | One premise test; header comment |
| `test/utils/sanitize-performance-tests.jest.mjs` | Nine timing cases; header comment |
| `CHANGELOG.md` | One Security entry (final task) |

`DebugAndLog.class.js`, `ApiRequest.class.js`, `package.json`, `package-lock.json` and `test/types/consumer-tools.ts` do not change (Requirement 5.4). `npm run test:types` still runs, because the `.d.ts` file changes.

## Components and interfaces

Style follows the file: tabs, double quotes, semicolons, `// >!` for security-relevant comments.

### Constants

```javascript
// URL user info: a scheme of 1 to 32 characters, "://", then the user info up to the last "@" of the run.
// The run ends at / ? # " or whitespace, or at a \n \r \t \" escape. Other escape pairs are consumed whole
// >! One start per scheme: the lookbehind rejects a start that follows a scheme character.
// >! The two user info alternatives are disjoint (only the second starts with \), and the run stops at /,
// >! so runs from different starts do not overlap and matching stays linear
const SANITIZE_URL_USERINFO = String.raw`(?<![a-z0-9+.\-])[a-z][a-z0-9+.\-]{0,31}://(?<userinfo>(?:[^/?#\s"\\]|\\[^nrt"])*)@`;
const SANITIZE_SECRET_PATTERN_SOURCE =
	// … label alternative and Authorization alternative unchanged …
		String.raw`|"(?!${SANITIZE_LITERAL}")(?<authstr>${SANITIZE_JSON_STRING_BODY})"|(?<authnum>${SANITIZE_JSON_NUMBER})|(?<autharr>\[)` +
	`)` +
	// URL user info in any string, tried after the label rules at the same position
	`|${SANITIZE_URL_USERINFO}`;
```

`SANITIZE_URL_USERINFO` is defined just above `SANITIZE_SECRET_PATTERN_SOURCE`. The flags stay `gid`, so `[a-z]` matches upper case (Requirement 1.3).

Notes on the pattern:

- **Scheme (Requirements 1.3, 1.4, 1.8).** `[a-z][a-z0-9+.\-]{0,31}` is RFC 3986 `ALPHA *( ALPHA / DIGIT / "+" / "-" / "." )`, 1 to 32 characters. The lookbehind `(?<![a-z0-9+.\-])` makes the Scheme start at the first character of a run of Scheme characters. In `jdbc:postgresql://` the run after `:` is `postgresql`. A run longer than 32 characters before `://` has no valid start, so it is left unchanged.
- **User info (Requirements 1.6, 1.9).** `[^/?#\s"\\]` takes any character except the authority delimiters, a raw quote, whitespace and a backslash. `\\[^nrt"]` takes one JSON escape pair other than `\n`, `\r`, `\t` and `\"`. The run may hold `:` and `@`. The greedy run backs off unit by unit to the last `@` it contains, which ends the User info. The host, port and path after that `@` are not part of the match.
- **Alignment.** `://` is raw text in `JSON.stringify()` output (`:` and `/` are never the second character of an escape), so the run starts on an escape boundary and consumes escape pairs as units. A `\uXXXX` escape is `\u` (one pair) then four hex characters. `JSON.stringify()` never writes `\@` or `\/`, so the `@` that ends the match is never the second character of a pair.
- **Empty User info.** `*` allows `https://@host/`. The branch leaves it unchanged (Requirement 2.6), but still runs the lookahead (see `maskJsonText`).
- **No match inside a span.** No URL match can start inside the URL span of another: positions inside the Scheme follow a Scheme character, and the User info holds no `/`, so it cannot hold a second `://`. The precedence argument below relies on this.
- **Group names** stay unique: `str`, `num`, `arr`, `bare`, `auth`, `authstr`, `authnum`, `autharr`, `userinfo`.

### `maskJsonText(text, shouldMaskAll)`

The loop changes from `while ((match = pattern.exec(text)) !== null)` to a loop that can process a match found ahead of time. The rest of the body, including the array branch, the rescan and the positional insert, is unchanged (Requirement 5.5):

```javascript
	let copiedTo = 0;
	// A match found ahead of time by the URL precedence check, or undefined when there is none.
	// >! A failed exec() resets lastIndex to 0, so a null result is held too, never thrown away
	let held;
	for (;;) {
		const match = (held !== undefined) ? held : pattern.exec(text);
		held = undefined;
		if (match === null) { break; }
		const groups = match.groups;
		const spans = match.indices.groups;
		if (groups.userinfo !== undefined) {
			// >! Precedence: find the next match from the character after the scheme start. If it starts
			// >! before the @ that ends the user info, a label rule starts inside the URL span, so the URL
			// >! match is dropped and the label rules give today's output. No URL can start inside the span
			const atIndex = spans.userinfo[1];
			pattern.lastIndex = match.index + 1;
			held = pattern.exec(text);
			if (held !== null && held.index < atIndex) { continue; }
			if (spans.userinfo[0] < atIndex) {
				parts.push(text.slice(copiedTo, spans.userinfo[0]), maskStringValue(groups.userinfo, shouldMaskAll));
				copiedTo = atIndex;
			}
			continue;
		}
		// … array branch, number and string branches, rescan and positional insert unchanged …
	}
	parts.push(text.slice(copiedTo));
	return parts.join("");
```

Why the lookahead is correct and bounded:

- **Same matches as Current.** The held match is the leftmost match at or after `match.index + 1`. At `match.index` the label and Authorization alternatives failed, or the URL alternative would not have been reached. No URL can start inside the span. So a held match that starts before `atIndex` is a Label-rule match, and it is the first match Current finds from the same `lastIndex` (Requirement 3.2). A held match that starts after `atIndex` (no match can start at `@`) is the match the main loop would find next from just after the `@`, because a match at a position does not depend on where the search started.
- **No text masked twice (Requirement 3.4).** An accepted URL is masked only when the held match starts after its `@`, so the two spans do not overlap. A dropped URL pushes nothing.
- **Bounded reads (Requirement 3.5).** The only text the check adds to the scan is the URL span after the Scheme's first character, which the main loop would otherwise skip after the match. Past the `@`, the lookahead is the main loop's own next search, and its result is used, not repeated. Spans do not overlap, so each character is read by the check at most once.
- **Held null.** When the URL is the last match in the text, `exec()` returns `null` and resets `lastIndex` to 0. The `null` is held, so the next iteration ends the loop instead of starting the scan again from 0. Every single-URL unit test exercises this path; a regression loops until the Jest timeout.

`maskStringValue()` is reused as it is, so the Full mask, `obfuscate()` and the partial-escape guard apply to the User info (Requirements 2.1 and 4.4). The User info ends on an escape boundary, as `maskPartialEscape()` expects.

### `sanitize(obj, options)`

Body unchanged. JSDoc as in Documentation design.

## Design resolutions

| # | Point | Resolution |
|---|-------|------------|
| R1 | Requirement 3.5 limits the precedence check to the URL span, and PLAN.md Section 4.2 describes "one search for the existing alternatives limited to the span" | A one-match lookahead with the full pattern, whose result is held and processed next. A separate label-only search would have to be bounded by hand (a sticky `exec()` per position, or a truncated copy of the text, whose result depends on the shape of every label rule). The held match reads no text that the main loop would not read anyway, apart from the span itself |
| R2 | Requirement 3.2 starts the span at the Scheme (requirements Introduction) | Covered by the alternative order and the lookahead together. A Label at the first character of the Scheme wins at that position. A Label after `+`, `.` or `-` in the Scheme, as in `foo+token://` or `a.token://`, starts after the URL match start and is found by the lookahead |
| R3 | A Scheme right after a `\n`, `\r` or `\t` escape (Requirement 1.5) | The escape letter is a Scheme character, so the Scheme of `\nhttps://` in the JSON text is `nhttps`. The output is the same, because the Scheme is copied unchanged. The one difference: a 32-character scheme right after such an escape counts as 33 characters and is not matched. This follows the Glossary definition of Scheme, which is written in terms of the JSON text. Real schemes are far shorter. Allowing a second start after an escape would need a second lookbehind and two starts per Scheme |
| R4 | Whitespace that ends the User info | `\s` under the pattern flags, which includes Unicode spaces such as U+2028. A User info that holds one is not a valid URL and is left unchanged |
| R5 | A URL in a member name | Masked like any other string text. In Full mode two names that differ only in their User info become equal, and `JSON.parse()` keeps the last one. Accepted: the alternative prints the credential. The existing label rules can already make two names equal (`pwd=…` names) |
| R6 | Short User info in Tail mode | `obfuscate()` keeps up to 25%, so `user:` shows `r:` and `u:p:q` shows `:q`, which is part of the password `p:q`. Same rule as any short labelled value. `DEV` and `TEST` print it, production does not (Requirement 7.4) |
| R7 | A kept tail that splits a percent-encoded `%40` | Shown as typed, such as `40ss`. The result is valid JSON, because `%` is not an escape |
| R8 | Frozen oracle name and export | `test/helpers/sanitize-1e531ef.mjs`, exporting `sanitize1e531ef`. Named by commit because the package version is the same before and after this change |
| R9 | Requirement 10.5 narrows the JSON-in-a-string statement. `README.md:1399` makes the same statement in the client IP section | Narrowed there too: it is about a labelled header value, which stays unmasked in `event.body`, so the sentence keeps its point with "labelled values in" added |
| R10 | Requirement 6.3 lists eight timing shapes, and none of them accepts many URLs | A ninth case, `a://x@` repeated, is added. It is the shape with the most accepted URLs and the largest per-match cost measured above |

## Result matrix

| Form | Tail mode | Full mode |
|------|-----------|-----------|
| Credentialed URL with non-empty User info, no Label match starting in the URL span | `<scheme>://` + `obfuscate()` of the User info text (partial escape starred) + `@<rest>` | `<scheme>://**********@<rest>` |
| Credentialed URL with empty User info | unchanged | unchanged |
| Credentialed URL whose span holds the start of a Label match | output of the Current implementation | output of the Current implementation |
| URL inside a value that a Label rule masks (member, Bare pair, Secret array, Authorization) | output of the Current implementation | output of the Current implementation |
| URL with no `@` in its authority, no `://`, a Scheme over 32 characters, or a literal `"` in the User info | unchanged | unchanged |
| Labelled pair after the host (`?token=…`) | masked by the label rules, as Current | same |

## Error handling

No change. The single `try` in `sanitize()` and its fixed error object cover the new branch. `maskStringValue()` cannot throw on a string. No new code writes to a log or puts a value in an error (Requirement 7.2).

## Security design

- **Never more than Current (Requirement 7.1).** By the argument under `maskJsonText`, the Label-rule matches applied by the new code are exactly the matches of the Current implementation, and the accepted URL spans hold no character of any of them. Every character outside an accepted User info is therefore identical to Current's output. Inside an accepted User info, Current printed every character; the new code prints at most 4 in Tail mode and none in Full mode.
- **Where the User info ends.** At the last `@` before `/`, `?`, `#`, `"`, whitespace or a `\n`, `\r`, `\t`, `\"` escape, as the WHATWG URL parser does (row 7). Ending at the first `@` would print the rest of a password that holds `@`.
- **What is masked (Decisions 1 and 6).** The whole User info as one value, so a token used as the user name is hidden, and Full mode shows no structure, no length and not whether a password is present.
- **Fail direction.** Text that does not match the URL rule is left as Current leaves it. The accepted over-masking (`https://example.com,a@b.com`) is pinned by a unit test.
- **JSON validity.** The replacement is either the Full mask or `obfuscate()` output with the partial-escape guard, and the User info starts and ends on escape boundaries, so `JSON.parse()` of the masked text cannot fail on the new branch.
- **ReDoS (Requirement 6.1).** Bounded Scheme repetition (`{0,31}`), disjoint User-info alternatives, no nested quantifier with overlapping alternatives, and one start per Scheme. User-info runs from different starts cannot overlap, because a run stops at `/` and a second start needs `://`. The doubling ratios of the new code in Pre-design measurements are 1.98 to 2.11, against the test's limit of 4.
- **No new state.** The lookahead uses the per-call `pattern` object. `held` is a local variable.
- **Test data.** Made-up values only (`EXAMPLE-pw`, `EXAMPLEpw`, `ghp_EXAMPLE123456`). No exploit steps in tests, docs or CHANGELOG (Requirement 7.3).

## Performance

- At each position the new alternative costs a lookbehind and a one-character class test. Of the hostile 180,000-character inputs measured, those that take under 3 ms on Current take up to 1.7 times as long (1.23 → 2.05 ms for a Scheme start after every `:`). Those that take 70 to 155 ms are within 5%. On the 978-character API Gateway event there is no measurable change.
- Each accepted URL costs about 0.8 µs. 30,000 URLs in 180,000 characters take 25.7 ms.
- A dropped URL costs one extra `exec()` result, which is then processed as the next match, so there is no repeated scan.

## Documentation design

### JSDoc of `sanitize()` (`utils.js`)

A new paragraph after the Authorization paragraph, and a rewritten "last resort" paragraph. The mode paragraph gets one sentence. Other paragraphs, `@param`, `@returns` and the signature are unchanged, so the JSDoc validation tests see the same parameters:

```javascript
/**
 * (first three paragraphs unchanged: labels, Authorization family, value rules)
 *
 * Masks the user info of a URL written as `scheme://user:password@host` in
 * any string value, whatever its key, including a URL inside free text or
 * inside JSON held in a string. Any scheme of up to 32 characters is matched,
 * such as `https`, `postgres`, `mongodb+srv` and `redis`. The user name and
 * the password are masked together as one value, up to the last `@` before
 * the host, in the selected mode. A user info with no `:`, such as a token
 * used as the user name, is masked too. The scheme, host, port, path, query
 * and fragment are kept. When the scheme or the user info holds a label pair
 * listed above, such as `apikey:` in `https://apikey:...@host`, the label rule
 * masks the URL instead, as it did before.
 *
 * By default each value keeps its last few characters, as obfuscate() does.
 * In a URL these are the last characters of the user info, which come from
 * the password when there is one. When `options.shouldMaskAll` is truthy,
 * every string value becomes `**********` and every number becomes
 * `9999999999`. DebugAndLog sets `shouldMaskAll` when
 * `DebugAndLog.isProduction()` is true.
 *
 * (size limit and error paragraph unchanged)
 *
 * This is a last resort and can miss sensitive data. Names that only contain
 * `pass`, `pin` or `otp`, URLs with no `scheme://` (such as `//user:pass@host`,
 * `user:pass@host` and `git@host:org/repo`), a URL user info that holds a
 * literal `"`, credentials in a URL path or fragment, free text such as
 * `Authorization: Bearer ...` inside a string, and labelled values in JSON
 * held inside a string value are not masked. Some non-secret values are
 * masked, such as `cookieDomain`, `sessionTimeout` and the user name in a
 * database URL.
 *
 * (tags unchanged; the two existing examples unchanged; one example added)
 * @example
 * // URL user info is masked under any key. The host and path stay readable
 * sanitize({ databaseUrl: "postgres://app:EXAMPLE-pw@db.example.com:5432/app" });
 * // { databaseUrl: "postgres://******E-pw@db.example.com:5432/app" }
 */
```

The output of the new example is from the prototype. The implementation task runs all three examples and pastes the actual output if it differs.

### Types (`types/lib/tools/index.d.ts`)

The JSDoc above `export function sanitize(...)` gets the same new and rewritten paragraphs and the added example. The signature line is unchanged (Requirement 10.3).

### `docs/features/tools/README.md`

**"Sanitize and Obfuscate functions"** (line 216):

- First sentence: "These functions attempt to scrub values whose labels look like credentials (see the list below), `Authorization`-style headers and the user info of URLs from objects for logging purposes."
- The **Warning** note keeps "last resort" and "Care should be taken" and lists what is not masked (Requirement 10.4): names that only contain `pass`, `pin` or `otp`; URLs with no `scheme://`, such as `//user:pass@host`, `user:pass@host` and `git@host:org/repo`; a URL user info that holds a literal `"`; credentials in a URL path or fragment; free text such as `Authorization: Bearer ...` inside a string; and labelled values in JSON held inside a string value, such as an API Gateway `event.body`. It adds: "URLs inside such a string are masked" (Requirement 10.5).
- A new bullet after the `key=value` bullet (Requirements 10.4 and 10.8): "It checks string values for URLs written as `scheme://user:password@host`, with any scheme such as `https`, `postgres`, `mongodb+srv` or `redis`, under any key and inside free text. The user name and password are masked together as one value, up to the last `@` before the host. The scheme, host, port, path, query and fragment are kept. For example `postgres://app:EXAMPLE-pw@db.example.com:5432/app` produces `postgres://******E-pw@db.example.com:5432/app`, and `postgres://**********@db.example.com:5432/app` in Full mode. A token used as the user name, as in `https://ghp_EXAMPLE123456@github.com/o/r.git`, is masked too. The database user name in a URL is masked in every environment. When the scheme or the user info holds a listed label pair, such as `https://apikey:...@host`, the `key=value` rule applies instead and masks from the label to the end of the pair, as before."
- The example object gets `databaseUrl: "postgres://app:EXAMPLE-pw@db.example.com:5432/app"` after `queryString`. Outputs from the prototype: `databaseUrl: 'postgres://******E-pw@db.example.com:5432/app'` in the first block and `databaseUrl: 'postgres://**********@db.example.com:5432/app'` in the second (Requirement 10.6). The other outputs are unchanged.
- Under "Mask modes", after the PIN sentence (Requirements 7.4 and 10.8): "In a URL, Tail mode keeps the last few characters of the user info, which come from the password when there is one, so `DEV` and `TEST` stages print them. Production (Full mode) shows none."

**"sanitize() Function"** (line 763): the closing note becomes "Only the labels and URL user info described in [Sanitize and Obfuscate functions](#sanitize-and-obfuscate-functions) are masked. Names that only contain `pass`, `pin` or `otp`, URLs with no `scheme://`, free text inside a string and labelled values in JSON held in a string value are not. That section also covers the value rules, the two mask modes and the input size limit." (Requirement 10.7). The example is unchanged.

**Line 1399** (R9): "It is a last resort and does not mask labelled values in JSON held inside a string, such as `event.body`, so do not log the value."

Run `npm test -- test/documentation/` and `node scripts/audit-documentation.mjs` (Requirement 10.9).

### CHANGELOG (final task)

The final task repeats the version lookup of `changelog-convention-package.md`, stops and asks if `## v1.4.2` carries a date or `package.json` is not 1.4.2, and adds one entry under the existing `### Security`, after the two `sanitize()` entries. `bugs.url` in `package.json` is `https://github.com/63klabs/cache-data/issues`. Draft:

```markdown
- **`sanitize()` masks the user info of URLs** - A password in the user info of a URL, such as a database connection string or a URL with Basic credentials, was printed in full unless the key that held the URL contained a masked label. This includes the request URI that `ApiRequest` logs when a request fails. `sanitize()` now masks the user info of any `scheme://` URL in any string value, user name and password together, up to the last `@` before the host, in the same mode as a labelled secret. The scheme, host, port and path stay readable. URLs that a label rule already masks, such as a URL under a `tokenUrl` key or one whose user info holds `apikey:`, keep their output. More values are masked in every environment, including database user names in URLs, so log queries that match them need updating. Affects v1.0.18 through v1.4.1. Logs written by those versions may hold such passwords. [Spec: 1-4-2-sanitize-does-not-mask-the-password-in-a-url-s](.kiro/specs/1-4-2-sanitize-does-not-mask-the-password-in-a-url-s/) addresses [#277](https://github.com/63klabs/cache-data/issues/277)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
```

Nothing else in `CHANGELOG.md` changes (Requirement 11.10).

### Closing issue #277 (final task)

After the CHANGELOG entry and every check of Requirement 12:

1. `gh issue view 277 --repo 63Klabs/cache-data --json state,title`. Continue only if `state` is `OPEN` and `title` is exactly "sanitize() does not mask the password in a URL's user info (scheme://user:password@host)". Otherwise report the state and stop.
2. `gh issue close 277 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`.
3. If `gh` is missing, unauthenticated or a command fails, stop and report. No retry through another tool or API. No other issue is touched, including #273, #274 and #276.

## Testing Strategy

New files carry the suite's header comment (purpose, setup, teardown, related tests), import `sanitize` from `../../src/lib/tools/index.js` (`../../../` from `property/`), and use made-up values. No test starts a child process, calls `npm test` or calls AWS (Requirement 9.9). `FULL = { shouldMaskAll: true }` and `MASK = "**********"` as in the existing files.

Order: write the Frozen oracle, files U and Q and the premise test first, run them against the unchanged `src/`, and record the fail-before cases. Then change `utils.js`.

### Frozen oracle: `test/helpers/sanitize-1e531ef.mjs`

Lines 42 to 416 of `git show 1e531ef:src/lib/tools/utils.js` (from the JSDoc of `obfuscate()` to the closing `};` of `sanitize()`), unchanged, followed by `export { sanitize as sanitize1e531ef };`. The range holds every helper `sanitize()` uses and no `require`. The prototype loaded it as an ES module and it gave the Current output. Header, as in `sanitize-v1-4-1.mjs`:

```javascript
/* eslint-disable -- verbatim copy of the pre-change implementation; it is an oracle and must not be edited to satisfy lint */
/**
 * Oracle: sanitize() before spec 1-4-2-sanitize-does-not-mask-the-password-in-a-url-s.
 *
 * Copied from src/lib/tools/utils.js at commit 1e531ef (v1.4.2 after spec
 * 1-4-2-sanitize-does-not-mask-common-credential-labels), lines 42 to 416,
 * with no change to the logic.
 *
 * Purpose: the reference output for property U3 in
 * test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs and for the
 * precedence cases in test/utils/sanitize-url-userinfo-unit-tests.jest.mjs.
 * This file must not change, and src/ must not import it.
 */
```

### File U: `test/utils/sanitize-url-userinfo-unit-tests.jest.mjs`

Each case asserts the Tail and the Full output. Expected values are those in Pre-design measurements.

| Block | Cases | Requirement |
|-------|-------|-------------|
| "any key, any scheme" | `databaseUrl` and `endpoint` from the issue; `postgresql`, `mongodb+srv`, `redis` with an empty user, `rediss`, `amqps`, `HTTPS` upper case; free text around the URL | 1.2, 1.3, 2.3 |
| "scheme boundaries" | `jdbc:postgresql://`; a 32-character scheme masked; a 33-character scheme and text with no `://` unchanged | 1.4, 1.8 |
| "after a JSON escape" | the URL after `\n`, `\r` and `\t` | 1.5 |
| "where the user info ends" | `https://u:p@ss@host/x` (host `host` kept); `\u0001`, `\b`, `\\` inside the user info, result parses | 1.6, 1.9 |
| "no user info" | `https://host/a@b`, `https://example.com/?next=mailto:a@b`, `https://example.com`, `https://@host/` unchanged | 1.7, 2.6 |
| "what is masked" | the `postgres://app:EXAMPLE-pw@…` outputs of Requirement 2.3 as exact strings; scheme, `@`, host, port, path, query and fragment copied (`#frag@x`); `ghp_EXAMPLE123456@`; `user:@`; `u:p:q@`; `u:p%40ss@`; two URLs in one value; the `?token=` URL with both values masked; `https://example.com,a@b.com` (over-masking) | 2.1 to 2.5, 2.7 to 2.9 |
| "label rules keep precedence" | `{ tokenUrl: … }`; the five URLs of Requirement 3.3 as exact strings in Tail mode and as `sanitize1e531ef()` output in Full mode; `https://pass:…@host/x`; `a.token://…`; `{ tokens: [url] }` and an `Authorization` value holding a URL equal to the oracle | 3.1 to 3.3 |
| "JSON held in a string" | `JSON.stringify({ db: "postgres://u:EXAMPLEpw@h/x" })` masked; the `url`/`email` body unchanged; a user info with a literal `"` unchanged; `u:EXAMPLE\u0001` and `u:EXAMPLEp\u0001w` with the starred tail, and `JSON.parse()` of `JSON.stringify(result)` succeeds | 4.1 to 4.4 |
| "ApiRequest" | `sanitize(new ApiRequest({ uri: "https://jane:EXAMPLEpw@api.example.com/v1/x" }).toObject()).request.uri` is `https://******LEpw@api.example.com/v1/x` and `https://**********@api.example.com/v1/x`. `ApiRequest` is imported from `../../src/lib/tools/ApiRequest.class.js`. `send()` is never called, so there is no network call | 8.1, 8.2 |

### File Q: `test/utils/property/sanitize-url-userinfo-property-tests.jest.mjs`

Generators are safe by construction and none is filtered (Requirement 9.8). Every letter is drawn alone between digits or separators, as in `neighborKey`, so no two letters are adjacent. Every Substring word and Exact word has at least two adjacent letters (premise test in `sanitize-property-tests.jest.mjs`), so no Label can form and no Label rule can match.

```javascript
const DIGIT = fc.constantFrom(..."0123456789");
const LETTER = fc.constantFrom(..."abcxyzABCXYZ");
// Units of a digit, then an optional single letter, then an optional separator. No two letters are adjacent.
// Safe by construction; do not replace with a .filter()
const units = (minLength, maxLength, separators) => fc.array(
	fc.tuple(DIGIT, fc.oneof(fc.constant(""), LETTER), fc.constantFrom("", ...separators)),
	{ minLength, maxLength }
).map((list) => list.map(([digit, letter, separator]) => digit + letter + separator).join(""));
// A letter first, as RFC 3986 requires. At most 1 + 7 * 3 = 22 characters, inside the 32 bound
const schemeGen = fc.tuple(LETTER, units(0, 7, ["+", ".", "-"])).map(([letter, rest]) => letter + rest);
// Draws ":", "%" and "@". May be empty
const userInfoGen = units(0, 8, [":", "%", "@", ".", "-", "_", "~"]);
// No "@" in host or path
const hostGen = fc.tuple(units(1, 4, [".", "-"]), fc.oneof(fc.constant(""), fc.integer({ min: 1, max: 65535 }).map((port) => ":" + port)))
	.map(([host, port]) => host + port);
const pathGen = fc.oneof(
	fc.constant(""),
	units(0, 5, ["/", ".", "-"]).map((path) => "/" + path),
	fc.tuple(units(0, 3, ["/"]), units(1, 3, ["="])).map(([path, query]) => "/" + path + "?" + query)
);
const keyGen = units(1, 4, ["_"]);
// ":" is always followed by a digit, so "://" cannot occur
const noUrlUnit = fc.oneof(
	fc.tuple(DIGIT, fc.oneof(fc.constant(""), LETTER)).map(([digit, letter]) => digit + letter),
	DIGIT.map((digit) => ":" + digit)
);
const noSchemeText = fc.array(fc.oneof(noUrlUnit, fc.constantFrom("/", "@", "%", " ", ".")), { maxLength: 30 })
	.map((list) => list.join(""));
const authorityNoAt = units(0, 4, [".", "-", ":", "%"]);
const pathWithAt = fc.array(fc.oneof(noUrlUnit, fc.constantFrom("/", "@", "?", "#", "=", "&")), { maxLength: 12 })
	.map((list) => "/" + list.join(""));
```

For the precedence property, Labels are built from the word lists. A Substring word may have Label-character affixes; an Exact word has none, because an affix would make it a longer name that the exact rule does not match:

```javascript
const SUBSTRING_WORDS = ["key", "secret", "token", "password", "passwd", "pwd", "passphrase", "credential", "cookie", "session", "jwt"];
const EXACT_WORDS = ["pass", "pin", "otp"];
const anyCase = (word) => fc.array(fc.boolean(), { minLength: word.length, maxLength: word.length })
	.map((flags) => word.split("").map((c, i) => (flags[i] ? c.toUpperCase() : c)).join(""));
const substringWord = fc.constantFrom(...SUBSTRING_WORDS).chain(anyCase);
const exactWord = fc.constantFrom(...EXACT_WORDS).chain(anyCase);
// Scheme characters only. Longest: 1 + 2 * 3 + 1 prefix, 4 + 10 + 4 label, so at most 26 characters
const schemeLabel = fc.oneof(
	fc.tuple(fc.stringMatching(/^[a-z0-9-]{0,4}$/), substringWord, fc.stringMatching(/^[a-z0-9-]{0,4}$/)).map(([a, w, b]) => a + w + b),
	exactWord
);
// Empty, or a letter, units and a "+" or "." so the Label starts after a non-label character
const schemePrefix = fc.oneof(fc.constant(""), fc.tuple(LETTER, units(0, 2, ["-"]), fc.constantFrom("+", ".")).map(([l, u, s]) => l + u + s));
// A Scheme must start with a letter: a label that starts with a digit or "-" gets the prefix "x+"
const labelInScheme = fc.tuple(schemePrefix, schemeLabel)
	.map(([prefix, label]) => prefix + label)
	.map((scheme) => (/^[a-z]/i.test(scheme) ? scheme : "x+" + scheme));
const userInfoLabel = fc.oneof(
	fc.tuple(fc.stringMatching(/^[a-z0-9_-]{0,4}$/), substringWord, fc.stringMatching(/^[a-z0-9_-]{0,4}$/)).map(([a, w, b]) => a + w + b),
	exactWord
);
// Empty, or units then a non-label character, so the Label is not joined to a label character before it
const userInfoPrefix = fc.oneof(fc.constant(""), fc.tuple(units(0, 3, [":"]), fc.constantFrom(":", "&", ".", "%", "~", "!")).map(([u, s]) => u + s));
const userInfoWithLabel = fc.tuple(userInfoPrefix, userInfoLabel, fc.constantFrom(":", "="), units(0, 4, [":", "%", "@", ".", "&", "="]))
	.map(([prefix, label, separator, value]) => prefix + label + separator + value);
```

| Property | Statement | Requirement |
|----------|-----------|-------------|
| U1 equivalence | For `keyGen` k, `schemeGen` s, `userInfoGen` ui, `hostGen` h, `pathGen` p and a boolean `framed`: with `url = s + "://" + ui + "@" + h + p` and the value `url`, or `"1 " + url + " 2"` when `framed`, in both modes, `sanitize({ [k]: value }, options)[k]` equals the same value with `ui` replaced by `sanitize({ key: ui }, options).key`. An empty `ui` gives `""` on both sides | 9.3, 2.1, 2.2 |
| U2 boundary | In both modes: `{ [k]: noSchemeText }` is unchanged; and `{ [k]: s + "://" + authorityNoAt + p }`, with `p` empty or drawn from `pathWithAt`, is unchanged | 9.4, 1.7 |
| U3 precedence | For `keyGen` k, a URL drawn as `labelInScheme + "://" + userInfoGen + "@" + host + path` or as `schemeGen + "://" + userInfoWithLabel + "@" + host + path`, and `framed` as in U1: in both modes, `sanitize(obj, options)` deep-equals `sanitize1e531ef(obj, options)` | 9.5, 3.2 |

Each property uses `numRuns: 100` and no `seed` option. U1 uses `sanitize()` under `key` as its oracle, so it carries no copy of the value rules. U2 asserts "unchanged", not equality with another call. U3 compares with the Frozen oracle, and the mutation run in Pre-design measurements shows it fails when the check is removed.

The `pathWithAt` generator can draw `@` after `/`, `?` or `#`, so U2 checks that an `@` in the path does not end a User info. In `noSchemeText` and `pathWithAt` every `:` is followed by a digit, and the U1 host and path hold no `:` other than the port separator, so no second Credentialed URL can form after the authority.

### Changes to `test/utils/property/sanitize-property-tests.jest.mjs`

One premise test in the existing `describe("generator premises")` block (Requirement 9.7):

```javascript
	it("no neighborValue string contains \":\", so P5 cannot draw a URL", () => {
		fc.assert(
			fc.property(neighborValue, (value) => typeof value !== "string" || !value.includes(":")),
			{ numRuns: 1000 }
		);
	});
```

It checks the generator's construction (the `.map()` that removes `=` and `:`), not the predicate P5 asserts, so it is not vacuous. The header comment adds this premise and names this spec. P1 to P7 are unchanged.

### File D changes: `test/utils/sanitize-performance-tests.jest.mjs`

Add to `cases`, with the sizes measured above:

```javascript
		// Added by spec 1-4-2-sanitize-does-not-mask-the-password-in-a-url-s (Requirement 6.3)
		["a:// then a long run with no @", (k) => ({ value: "a://" + "x".repeat(k) }), 90000, 180000],
		["a:// then a run of :", (k) => ({ value: "a://" + ":".repeat(k) }), 90000, 180000],
		["a:// then a run of @", (k) => ({ value: "a://" + "@".repeat(k) }), 90000, 180000],
		["a:// then a run of JSON backslash pairs", (k) => ({ value: "a://" + "\\".repeat(k) }), 45000, 90000],
		["a long letter run before ://", (k) => ({ value: "a".repeat(k) + "://u:p@h" }), 90000, 180000],
		["a://x repeated", (k) => ({ value: "a://x".repeat(k) }), 18000, 36000],
		["a://key: repeated", (k) => ({ value: "a://key:".repeat(k) }), 11000, 22000],
		["a://apikey: then a long run, repeated (precedence)", (k) => ({ value: ("a://apikey:" + "b".repeat(250) + "@h/ ").repeat(k) }), 340, 680],
		["a://x@ repeated (every URL accepted)", (k) => ({ value: "a://x@".repeat(k) }), 15000, 30000]
```

The ratio assertion (`< 4`) and the timing method are unchanged. The header comment adds this spec and the shapes. All inputs are under 200,000 characters, which the test already asserts.

### Fail-before checks (Requirement 9.11)

Run files U and Q against the unchanged `src/`. At least these fail:

| Requirement | Failing case on the Current implementation |
|-------------|--------------------------------------------|
| 1 | `{ databaseUrl: "postgres://app:EXAMPLE-pw@db.example.com:5432/app" }` expects the user info masked |
| 2 | `https://ghp_EXAMPLE123456@github.com/o/r.git` expects `https://******3456@github.com/o/r.git`; U1 fails on its first draw with a non-empty user info |
| 4 | `JSON.stringify({ db: "postgres://u:EXAMPLEpw@h/x" })` expects `postgres://*******Epw@h/x` inside the string |
| 8 | `request.uri` of `ApiRequest.toObject()` expects `https://******LEpw@api.example.com/v1/x` |

U2, U3, the "no user info" and "label rules keep precedence" blocks, and the premise test pass before and after the change. They pin what must not change.

### Validation (Requirement 12)

- Each new or changed test file alone: `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`.
- `FC_SEED=1`, `FC_SEED=42` and `FC_SEED=20261210` on file Q, `sanitize-property-tests.jest.mjs` and `sanitize-credential-labels-property-tests.jest.mjs`.
- `npm test`, `npm run test:types`, `npm test -- test/documentation/`, `node scripts/audit-documentation.mjs`.
- `ps aux | grep -E "jest" | grep -v grep` returns nothing.
- `git status` shows only the files listed in Requirement 12.6. The new files of Requirement 9 are file U, file Q and `test/helpers/sanitize-1e531ef.mjs`.

## Correctness properties

| # | Property | Validated by |
|---|----------|--------------|
| C1 | The User info of a Credentialed URL with no Label in its span is masked exactly as the same text under `key`, and every other character is unchanged | U1, file U "what is masked" |
| C2 | Text with no `://`, and a URL with no `@` in its authority, is unchanged | U2, file U "no user info" |
| C3 | A URL whose span holds the start of a Label match gives the output of the Current implementation | U3, file U "label rules keep precedence" |
| C4 | The User info ends at the last `@` before the first delimiter, and the match never ends inside an escape | File U "where the user info ends", "JSON held in a string" |
| C5 | Output for JSON text with no Credentialed URL is unchanged | Full suite, P1 to P7, the credential-labels properties |
| C6 | Time is linear in input length | File D |
| C7 | P5 cannot draw a URL | Premise test |

## Requirement coverage

| Requirement | Design section | Tests |
|-------------|----------------|-------|
| 1 URL user-info rule | Constants (pattern notes), R3, R4 | U "any key, any scheme", "scheme boundaries", "after a JSON escape", "where the user info ends", "no user info"; U1, U2 |
| 2 What is masked | `maskJsonText`, Result matrix, R6, R7 | U "what is masked"; U1 |
| 3 Precedence | Architecture (order), `maskJsonText` (lookahead), R1, R2 | U "label rules keep precedence"; U3 |
| 4 Escapes and JSON in a string | Constants (alignment), `maskJsonText` | U "JSON held in a string" |
| 5 Unchanged surface | Files, `maskJsonText` | Full suite; `npm run test:types` |
| 6 Linear time | Security design (ReDoS), Performance, measurements, R10 | File D |
| 7 Security | Security design | U, U3, docs review |
| 8 `ApiRequest` log path | Probes | U "ApiRequest" |
| 9 Tests | Testing Strategy, R8 | (the tests themselves) |
| 10 JSDoc, types, docs | Documentation design, R9 | `test/documentation/`, audit script, `test:types` |
| 11 CHANGELOG | CHANGELOG (final task) | Final task review |
| 12 Validation | Validation | Commands listed there |
| 13 Close #277 | Closing issue #277 | Final task |

## Findings outside scope

- **Member names that differ only in their URL user info collapse in Full mode** (R5). Accepted; no change proposed.
- **A 32-character scheme right after a `\n`, `\r` or `\t` escape is not matched** (R3). Follows the Glossary definition; no change proposed.
