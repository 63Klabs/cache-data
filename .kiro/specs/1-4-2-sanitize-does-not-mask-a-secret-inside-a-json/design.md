# Design Document

## Overview

`sanitize()` in `src/lib/tools/utils.js` scans the text of `JSON.stringify(obj)` with one regular expression. A string value that holds JSON, such as an API Gateway `event.body`, appears in that text with every `"` escaped as `\"`, so no label rule matches inside it. This design covers the requirements in [requirements.md](requirements.md). Decisions, rows and steps are in [PLAN.md](PLAN.md); references such as (Decision 3), (row 13) and (step 5) point there.

The change is confined to private code in `utils.js`:

- Two named constants next to `SANITIZE_MAX_INPUT_LENGTH` hold the Depth limit (3) and the Candidate budget (1,000) (Requirements 2.3 and 6.9).
- Four new pattern constants. Three are used on each call: `SANITIZE_JSON_STRING_TOKEN_SOURCE` finds JSON string tokens, `SANITIZE_JSON_CANDIDATE_START_SOURCE` recognizes the start of a Candidate, and `SANITIZE_SKIP_TEST_PATTERN` applies the Skip test. The fourth, `SANITIZE_WORD_LIST_GROUP`, runs only at module load, where it reads the Skip test's words from `SANITIZE_LABEL` and `SANITIZE_EXACT_LABEL`, whose source lines do not change (Requirements 6.2 and 10.4).
- Four new private helpers: `findJsonStringCandidates()`, `decodeJsonStringContent()`, `passesSkipTest()` and `planCandidateLevels()`. A fifth, `maskJsonTextNested()`, replaces the call to `maskJsonText()` in `sanitize()`.
- `maskJsonText()` takes an optional third parameter, the Parsed Candidates of the text it scans. It writes their text in place and starts no match inside them. With no third argument it behaves exactly as today.

The work runs in two phases. Phase 1 finds, Skip-tests and parses Candidates level by level, top Level first, so the Candidate budget is spent in the order of Requirement 6.11. Phase 2 masks bottom-up, Level 3 first, so the result for a Level n+1 string exists before the Inner pass of the Level n string that holds it.

The label rules, value rules, URL user-info rule, Tail and Full modes, `obfuscate()`, the 200,000-character limit and the two message objects are unchanged (Requirement 8.3). No export, option, class, file under `src/` or dependency is added (Requirement 8.1).

Four points in the first version of the requirements conflicted with each other or with measured behavior. They are listed in [Open issues for the user](#open-issues-for-the-user). The user chose the recommended option for all four on 2026-12-11. The design below implements them, and requirements.md was reworded to match (Requirements 3.2, 4.3, 5.2, 5.3, 5.6, 9.2, 11.1 and 12.2, and the glossary entries "Skip test" and "Parsed Candidate").

### Terms added by this design

- **Parsed Candidate**: a Candidate that was parsed in Phase 1 and whose Inner pass ran without error in Phase 2. Every Handled string is a Parsed Candidate. A Parsed Candidate whose Masked canonical text equals its Canonical text is not a Handled string, and its original text is kept (Open issue 1).
- **Candidate node**: the record Phase 1 keeps for one parsed Candidate: its content span in the text of the Level above, its original content, its Canonical text, its own parsed Candidates and, after Phase 2, its replacement text.

## Design goals

1. A labelled value or URL user info inside a JSON string value at Levels 1 to 3 gets the same output as the same member at Level 0, in the mode of the call (Requirements 1, 2 and 11.5).
2. A JSON string value with nothing masked keeps its text byte for byte (Requirement 3.1).
3. Every character outside the Parsed Candidates of Level 0 is identical to the output of the Frozen oracle (Requirements 5.3, 9.1 and 11.1).
4. The Outer pass never starts a match inside a Parsed Candidate, so no value is masked twice and a Bare pair ends at the end of its own string (Requirements 4 and 5).
5. The Candidate budget bounds the parses, is spent level by level and is local to each call (Requirement 6).
6. One bad Candidate falls back to today's handling for that Candidate only, and nothing is logged (Requirement 7).
7. Time stays linear in the input length (Requirement 10).

## Pre-design measurements

Probes on 2026-12-11 against `dev` at `6adcff3`, Node 24.15.0. The design below was run as an in-memory prototype: a Node process read `src/lib/tools/utils.js` as text, spliced in the code shown in [Components and interfaces](#components-and-interfaces), and evaluated the result with `vm`. No file was written and `src/` was not changed. The full Jest suite was not run against the prototype; the implementation task runs it (Requirement 9.5). Values are made up.

**Probes** (Current is the same in both modes unless two values are shown):

| Input | Current | New Tail | New Full |
|-------|---------|----------|----------|
| `{ body: JSON.stringify({ token: "EXAMPLE-value-0123456789" }) }` (Requirement 1.4) | body unchanged | `{"token":"******6789"}` | `{"token":"**********"}` |
| The issue's example, value `abcdefghijklmnop0123456789` | body unchanged | `{"token":"******6789"}` | `{"token":"**********"}` |
| A body with `Authorization: "Bearer EXAMPLE-value-0123456789"`, `tokens: ["EXAMPLE-a-123456", 42]`, `pin: 1234`, `password: "EXAMPLE-pw-0123"`, `otp: "123456"` and a `postgres://` URL (Requirement 1.5) | only the URL user info masked | `{"Authorization":"Bearer ******6789","tokens":["******3456","*********2"],"pin":9999999994,"password":"******0123","otp":"********56","db":"postgres://******E-pw@db.example.com:5432/app"}`, equal to `JSON.stringify()` of the Level 0 output | `Bearer **********`, `["**********","**********"]`, `9999999999`, `**********` for the others |
| `sanitize(JSON.stringify({ body: JSON.stringify({ token: … }) }))` (Requirement 1.6) | body unchanged | `{"token":"******6789"}` | `{"token":"**********"}` |
| `{ m: "failed: {\"token\":\"EXAMPLE-value-0123456789\"}" }` (Requirement 1.7) | unchanged | unchanged | unchanged |
| `{ body: "{\"token\":\"EXAMPLE-value-0123456789\"" }`, no closing brace (Requirement 1.8) | unchanged | unchanged | unchanged |
| `{ body: " \n{\"token\":\"EXAMPLE-value-0123456789\"}" }` (Requirement 1.10) | unchanged | `{"token":"******6789"}` | `{"token":"**********"}` |
| SQS record whose `body` is an SNS envelope whose `Message` holds `{ apiKey: … }` (Requirement 2.4) | unchanged | `Message` is `{"apiKey":"******6789"}` | `Message` is `{"apiKey":"**********"}` |
| A `token` member at Level 3 (Requirement 2.5) | unchanged | masked | masked |
| A `token` member at Level 4 (Requirement 2.6) | unchanged | unchanged | unchanged |
| `{ body: "{\n  \"name\": \"caf\\u00e9\",\n  \"keyCount\": true\n}" }` (Requirement 3.3) | unchanged | unchanged | unchanged |
| `{ body: JSON.stringify({ token: … }, null, 2) }` (Requirement 3.4) | unchanged | `{"token":"******6789"}` | `{"token":"**********"}` |
| `{ body: "{\"token\":\"EXAMPLE-value-0123456789\",\"token\":null}" }` (Requirement 3.6) | unchanged | unchanged | unchanged |
| `{ body: JSON.stringify({ q: "token=EXAMPLEab", x: "plain", y: "keep" }) }` (Requirement 4.2) | `{"q":"token=******p"}`, `{"q":"token=**********` | `{"q":"token=*******Eab","x":"plain","y":"keep"}` | `{"q":"token=**********","x":"plain","y":"keep"}` |
| `{ tokenPayload: JSON.stringify({ password: "EXAMPLE-pw-0123" }) }` (Requirement 5.4) | `******3"}`, `**********` | same as Current | same as Current |
| `{ body: JSON.stringify({ u: "see https://u:EXAMPLEpw@h/x" }) }` (Requirement 5.5) | `see https://*******Epw@h/x`, `see https://**********@h/x` | same as Current, masked once | same as Current |
| `{ body: JSON.stringify({ db: "postgres://app:EXAMPLEpw12\\@db.example.com/x" }) }` (Requirement 11.5) | `db` decodes to `postgres://******\@db.example.com/x` | `postgres://******12\@db.example.com/x`, equal to the Level 0 output | `postgres://**********@db.example.com/x` |
| `{ body: "[".repeat(10000) + "\"token\"" + "]".repeat(10000) }` (Requirement 7.2) | body unchanged | same as Current, not the error object | same as Current |
| A body with `"__proto__": { "polluted": "yes" }` and a `token` (Requirement 8.9) | unchanged | token masked, `__proto__` kept as an own member, `({}).polluted` is `undefined` | same |
| 1,000 Level 1 Candidates with a `token`, then 1,001 (Requirements 6.5, 6.6) | unchanged | all 1,000 masked; first 1,000 masked, the last unchanged | same |
| 1,000 Candidates that fail to parse (`{"key"`) or have nothing masked (`{"keyCount":true}`), then one with a `token` (Requirement 6.7) | unchanged | the last unchanged | same |
| 3,000 skipped Candidates (`{"a":1}`), then 1,000 with a `token` (Requirement 6.8) | unchanged | all 1,000 masked | same |
| The input of Requirement 6.14 | unchanged | `upstreamResponse` is `{"token":"******6789"}`; 998 of the 1,000 Level 2 strings masked | same |
| `{ body: JSON.stringify({ q: "a=1&token=", x: "plain" }) }` (Open issue 1) | `{"q":"a=1&token=******n"}`, `{"q":"a=1&token=**********` | unchanged | unchanged |
| `{ body: JSON.stringify({ key: -1.0000000000000002e-99 }) }` (Open issue 2) | unchanged | `{"key":9.99999e-94}`, as Level 0 gives | `{"key":9999999999}` |

**Fuzz runs against the prototype** (fast-check in a plain Node process, both modes per run):

- J1 equivalence, with generators like those in [Testing Strategy](#testing-strategy) plus doubles, astral characters, member names that hold a Bare pair and the Open issue 1 shapes: 30,000 runs under 3 seeds passed on the final design. With the replacement written as the Masked canonical text itself (no normalization), J1 failed on `{ key: "0\u{10000}" }` (Tail mode keeps a lone `\udc00`) and on `{ key: { key: -1.0000000000000002e-99 } }` (Tail mode keeps the exponent). This is Open issue 2.
- J2 (no Label, no `://`, compact and pretty-printed, leading JSON whitespace): 3,000 runs passed. J3 (no string can start with `{` or `[`): 5,000 runs passed, output deep-equal to the Current implementation.
- P5 of `sanitize-property-tests.jest.mjs` run against the prototype with `{` and `[` added to the character weights: 20,000 runs passed. In an earlier 20,000-run sweep, 207 drawn neighbor values were Candidates and all stayed unchanged.
- J4, covering match: a Label member whose value is `JSON.stringify(o)` gave the Current output in 5,000 runs.
- A biased near-miss generator (labels next to `=`, `:`, literals and line breaks) found Candidates whose Inner pass masks nothing while today's handling of the escaped text masks something, such as `["secret = ",[]]` and `{"q":"token=null"}`. This is Open issue 1.

**Timing, doubling ratio** (median of 5, or 3 when a call takes over 100 ms, same method as `test/utils/sanitize-performance-tests.jest.mjs`, Tail mode):

| Input (k is the half size, then the full size) | k | JSON length | Current | New |
|------------------------------------------------|---|------------:|--------:|----:|
| Many JSON strings with a label word, `"{\"key\":1}"` | 450, 900 | 6,311 / 12,611 | 0.11 → 0.22 ms (x1.98) | 1.71 → 3.40 ms (x1.99) |
| Many JSON strings with no label word (skipped), `"[1]"` | 15,000, 30,000 | 90,011 / 180,011 | 1.18 → 2.54 ms (x2.15) | 2.63 → 5.17 ms (x1.97) |
| Many strings that fail to parse, `"{key"` | 12,000, 24,000 | 84,011 / 168,011 | 1.45 → 2.99 ms (x2.06) | 6.51 → 8.86 ms (x1.36) |
| One large JSON string, `{ token: "EXAMPLE-" + "a".repeat(k), x: "b".repeat(k) }` | 40,000, 80,000 | 80,046 / 160,046 | 65.5 → 131.1 ms (x2.00) | 99.2 → 197.9 ms (x2.00) |
| Nesting at the Depth limit (a `token` value of k `a` at Level 3) | 10,000, 20,000 | 10,099 / 20,099 | 8.08 → 16.25 ms (x2.01) | 24.5 → 49.5 ms (x2.02) |
| One string value, `" \n\t\r".repeat(k)` | 12,000, 24,000 | 84,012 / 168,012 | 1.13 → 2.41 ms (x2.14) | 1.29 → 2.66 ms (x2.07) |
| The same with `{` after the run | 12,000, 24,000 | 84,013 / 168,013 | 1.13 → 2.36 ms (x2.09) | 1.43 → 2.92 ms (x2.04) |
| Many string values `" \n\t "` | 9,000, 18,000 | 81,011 / 162,011 | 1.24 → 2.52 ms (x2.03) | 1.71 → 3.38 ms (x1.98) |
| Many string values `" \n\t {"` | 9,000, 18,000 | 90,011 / 180,011 | 1.30 → 2.65 ms (x2.04) | 2.67 → 5.56 ms (x2.08) |
| Strings with a `token` member past the budget | 1,500, 3,000 | 64,511 / 129,011 | 2.19 → 4.38 ms (x2.00) | 5.79 → 7.97 ms (x1.38) |
| Number literals that grow when made canonical, `1e20` repeated in one body | 18,000, 36,000 | 90,032 / 180,032 | 0.97 → 2.04 ms (x2.11) | 17.3 → 34.7 ms (x2.01) |
| Existing case: `("key" + "a".repeat(250)).repeat(k)` | 150, 300 | 37,962 / 75,912 | 56.0 → 112.2 ms (x2.00) | 56.0 → 112.3 ms (x2.00) |

The `test/helpers/test-event.js` event (978 characters) took 0.034 ms on Current and 0.037 ms on the prototype. The same event with a 90-character JSON `body` that holds a `password` took 0.037 and 0.045 ms. The `RangeError` input of Requirement 7.2 took 0.20 ms on Current and 3.6 ms on the prototype, which is the cost of `JSON.parse()` on 10,000 levels and the failed `JSON.stringify()`.

The rows with a ratio near 1.4 have more Candidates than the budget at both sizes, so the half-size input already pays for 1,000 parses. Per parsed Candidate the cost is about 4 µs (3.40 ms for 900), so a full budget costs about 4 ms.

## Architecture

### Current

```
sanitize(obj, options)
  strObj = JSON.stringify(obj)          rejected whole above 200,000 characters
  JSON.parse(maskJsonText(strObj, mode))
maskJsonText(text, mode)                one left-to-right exec() scan of SANITIZE_SECRET_PATTERN_SOURCE
```

### New

```
sanitize(obj, options)
  strObj = JSON.stringify(obj)          unchanged, including the 200,000-character check
  JSON.parse(maskJsonTextNested(strObj, mode))

maskJsonTextNested(text, mode)
  Phase 1  planCandidateLevels(text)    top-down, breadth-first; spends the Candidate budget
             Level n text → findJsonStringCandidates → decodeJsonStringContent → passesSkipTest
                          → budget → JSON.parse → JSON.stringify → Candidate node at Level n+1
  Phase 2  for Level 3, 2, 1:           bottom-up; spends nothing
             maskJsonText(node.text, mode, Parsed Candidates of node) → replacement text
           maskJsonText(text, mode, Parsed Candidates of Level 0)
  any error outside a Candidate → maskJsonText(text, mode), today's output

maskJsonText(text, mode, parsed = [])   same scan; writes each Parsed Candidate's text in place,
                                        starts no match inside one, drops one that a mask covers
```

### Files

| File | Change |
|------|--------|
| `src/lib/tools/utils.js` | Two limit constants; four pattern constants; four new helpers and `maskJsonTextNested()`; optional third parameter of `maskJsonText()`; one call and one `// >!` comment in `sanitize()`; `sanitize()` JSDoc |
| `types/lib/tools/index.d.ts` | `sanitize()` JSDoc only. Signature unchanged (Requirement 8.8) |
| `docs/features/tools/README.md` | Sections "Sanitize and Obfuscate functions", "sanitize() Function" and "Ingress verification limits" (see [Documentation design](#documentation-design)) |
| `test/helpers/sanitize-6adcff3.mjs` | New, Frozen oracle |
| `test/utils/sanitize-json-string-unit-tests.jest.mjs` | New, file U |
| `test/utils/property/sanitize-json-string-property-tests.jest.mjs` | New, file Q |
| `test/utils/sanitize-performance-tests.jest.mjs` | Eleven timing cases; header comment |
| `CHANGELOG.md` | One Security entry (final task) |

`DebugAndLog.class.js`, `dao-cache.js`, `package.json`, `package-lock.json` and the two existing Frozen oracles do not change (Requirements 8.4 and 9.4).

## Algorithm

### Where Candidates are found

Every Level text is the output of `JSON.stringify()`: the Level 0 text is `JSON.stringify(obj)`, and the text of a Level n node is its Canonical text, which is `JSON.stringify()` of a parsed value. Such text is compact (no whitespace between tokens), every string is a token `"…"` with canonical escapes, and a raw `"` appears only as a string delimiter. Three facts follow:

1. A global scan with `"(?:[^"\\]|\\.)*"` from index 0 visits the string tokens in order. Each match starts at an opening quote and ends at its closing quote, because no raw `"` sits outside a string except as a delimiter.
2. A token is a member name exactly when the character after its closing quote is `:`. A value string is followed by `,`, `]` or `}`.
3. JSON.stringify writes a tab, line feed and carriage return inside a string as `\t`, `\n` and `\r`, and a space as itself. So the content of a value string starts with JSON whitespace and then `{` or `[` exactly when the content as written matches `(?: |\\[nrt])*[{[]` at its first character. Because the test starts at the content start, escape pairs are aligned: `\\n{` (an escaped backslash, then `n{`) fails at its first pair, as it should.

Candidates of a Level are found in that Level's text before its Outer pass runs (Requirement 5.1), and member names are never Candidates (step 1).

### Decoding and the Skip test

The content of a Candidate token with no backslash is its own Decoded text. Content with a backslash is decoded with `JSON.parse("\"" + content + "\"")`, which reads one JSON string literal (R4). The Skip test then runs on the Decoded text with one case-insensitive pattern that matches a backslash, `://`, `authorization`, an unpaired surrogate, any Substring word or any Exact word (Open issue 4, option B). A Candidate passes the Skip test when the pattern does not match. It is then left to today's handling, is not parsed as JSON and uses no unit (Requirement 6.1).

### Budget and order

The budget is a local variable of `planCandidateLevels()`. Phase 1 visits Level 1 Candidates in the order of the Level 0 text, then every Level 2 Candidate in the order of the Level 1 nodes that hold them and their position in each Canonical text, then Level 3 the same way (Requirement 6.11). Each Candidate that fails the Skip test uses one unit before its parse, so a failed parse and a successful one cost the same (Requirement 6.3). When the budget reaches 0, Phase 1 stops; every later Candidate keeps today's handling (Requirement 6.4).

### Why two phases

The budget order is breadth-first: every Level 1 Candidate must be offered a unit before any Level 2 Candidate (Decision 11). The output order is depth-first in the other direction: the Inner pass of a Level 1 string needs the finished text of every Level 2 string inside it, because those strings are written into its Masked canonical text. One recursive pass cannot do both. A depth-first recursion would spend Level 2 units inside the first body before the second Level 1 string is reached, which is the row 22 case that Requirement 6.14 pins.

The design separates the two concerns:

- **Phase 1, plan (top-down).** Decide which Candidates are parsed and record a Candidate node for each. Only Phase 1 parses and only Phase 1 spends units. Its decisions depend only on the unmasked texts, which do not change.
- **Phase 2, assemble (bottom-up).** For Level 3, then 2, then 1, run the Inner pass of each node with its finished children written in. Phase 2 parses no Candidate and spends no unit, so it cannot change which Candidates Phase 1 chose.

The cost is memory: all Canonical texts are held until Phase 2 ends. Their total length is bounded by a constant times the input (see [Linear time](#linear-time)).

### Inner pass, keep rule and replacement

For one node, Phase 2 computes `masked = maskJsonText(node.text, mode, parsedChildren)`. Then:

- If `masked === node.text`, nothing was masked. The replacement is the original content, byte for byte (Requirement 3.1). The node is a Parsed Candidate but not a Handled string.
- Otherwise the node is a Handled string. The replacement is `JSON.stringify(JSON.stringify(JSON.parse(masked))).slice(1, -1)`: the masked text is normalized as `sanitize()` normalizes its own output at Level 0, then escaped back into the content of the string that held it (Requirement 3.2, Open issue 2).

`JSON.stringify(s).slice(1, -1)` of a string `s` is exactly the content that `JSON.stringify()` writes for `s` inside any larger JSON text, so the replacement uses the same escape forms as the text around it.

### Outer pass and Parsed Candidates

`maskJsonText(text, mode, parsed)` receives the Parsed Candidates of `text` as content spans `{ start, end, replacement }` in text order. The scan is today's scan of the unchanged `text`, with three additions:

1. Before a match at index `i` is applied, every Parsed Candidate that ends at or before `i` is written: the text up to its start, then its replacement.
2. A match that starts inside a Parsed Candidate's content is not applied. The Candidate is written and `lastIndex` moves to its closing quote (Requirement 5.2).
3. When a mask replaces a span, every Parsed Candidate that starts inside the span is dropped, because the mask covers it whole (Requirement 5.3). The mask is computed from the original text, so it equals today's mask.

### Pseudocode

```text
maskJsonTextNested(text0, mode):
	try:
		levels = planCandidateLevels(text0)                  # Phase 1
		for n = 3 down to 1:                                  # Phase 2
			for node in levels[n]:
				try:
					masked = maskJsonText(node.text, mode, children of node with a replacement)
					if masked == node.text: node.replacement = node.original
					else: node.replacement = escape(JSON.stringify(JSON.parse(masked)))
				catch:
					node.replacement = null                      # today's handling for this node
		return maskJsonText(text0, mode, children of the root with a replacement)
	catch:
		return maskJsonText(text0, mode)                      # today's output for the whole call

planCandidateLevels(text0):
	budget = 1000                                             # local to this call
	levels = [[root with text0]]
	for n = 1 to 3, while budget > 0:
		levels[n] = []
		for parent in levels[n - 1], in order:
			for span in findJsonStringCandidates(parent.text), in text order:
				if budget == 0: stop
				content = parent.text[span]
				decoded = decodeJsonStringContent(content)
				if passesSkipTest(decoded): continue           # no unit, today's handling
				budget = budget - 1
				try:
					value = JSON.parse(decoded)                  # no reviver
					if value is an object or array:
						node = { span, original: content, text: JSON.stringify(value), children: [] }
						add node to parent.children and to levels[n]
				catch:
					continue                                     # today's handling, nothing logged
	return levels
```

## Components and interfaces

Style follows the file: tabs, double quotes, semicolons, `const name = function (…)`, `// >!` for security-relevant comments. Every new helper has its own JSDoc block with `@private`, because `test/documentation/property/jsdoc-no-hallucination-tests.jest.mjs` attributes a JSDoc block to the next function declaration (finding of spec `1-4-2-sanitize-does-not-mask-common-credential-labels`). The two small closures inside `maskJsonText()` carry `//` comments, not JSDoc.

### Constants

Next to `SANITIZE_MAX_INPUT_LENGTH` (`utils.js:72`):

```javascript
const SANITIZE_MAX_INPUT_LENGTH = 200000; // Adjustable
// >! Deepest Level whose JSON string values are parsed and masked. A deeper one keeps today's handling
const SANITIZE_JSON_STRING_DEPTH_LIMIT = 3;
// >! Most Candidates parsed in one sanitize() call, across all Levels, whether the parse succeeds or fails
const SANITIZE_JSON_STRING_CANDIDATE_BUDGET = 1000;
const SANITIZE_FULL_MASK = "**********";
```

After `SANITIZE_LABEL_CHAR` (`utils.js:129`), so the label patterns they read are already defined:

```javascript
// One JSON string token in JSON.stringify() output: a quote, the content as written, a quote
// >! The two alternatives are disjoint (only the second starts with \) and nothing is nested. Run with the g flag
// >! from index 0 over JSON.stringify() output, each match starts at an opening quote and ends at its closing
// >! quote, so every character is read once
const SANITIZE_JSON_STRING_TOKEN_SOURCE = String.raw`"(?:[^"\\]|\\.)*"`;
// Start of a Candidate's content as written in JSON text: JSON whitespace (a space or a \n, \r or \t escape), then { or [
// >! Disjoint alternatives (only the second starts with \), no nested quantifier, one sticky attempt per token.
// >! The run cannot pass the closing quote, so a failed attempt backs off over at most the run it read
const SANITIZE_JSON_CANDIDATE_START_SOURCE = String.raw`(?: |\\[nrt])*[{\[]`;
// The word list of a label pattern: its (?:word|word|...) group
const SANITIZE_WORD_LIST_GROUP = /\(\?:((?:[a-z]+\|)+[a-z]+)\)/;
// Skip test: a Candidate passes when its Decoded text matches none of these. The words are read from
// SANITIZE_LABEL and SANITIZE_EXACT_LABEL so the lists cannot drift. "pass" also covers password, passwd and passphrase
// >! An unpaired surrogate fails the Skip test too: JSON.stringify() writes it as a \udXXX escape whose last hex
// >! letters can join the letters after it into a listed word, such as "c" + "ookie" (Open issue 4, option B)
// >! Fixed literals and two one-unit classes, each with one fixed-length lookaround, and no quantifier, so each
// >! position is read a bounded number of times. No g or y flag, so test() keeps no lastIndex state between calls
const SANITIZE_SKIP_TEST_PATTERN = new RegExp(
	[
		String.raw`\\`,
		"://",
		"authorization",
		String.raw`[\uD800-\uDBFF](?![\uDC00-\uDFFF])`,
		String.raw`(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]`,
		SANITIZE_WORD_LIST_GROUP.exec(SANITIZE_LABEL)[1],
		SANITIZE_WORD_LIST_GROUP.exec(SANITIZE_EXACT_LABEL)[1]
	].join("|"),
	"i"
);
```

The prototype built the pattern `\\|:\/\/|authorization|key|secret|token|password|passwd|pwd|passphrase|credential|cookie|session|jwt|pass|pin|otp` with flag `i`. With the two surrogate alternatives of Open issue 4 option B, the pattern is `\\|:\/\/|authorization|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]|key|...|otp`. A probe on 2026-12-11 confirmed that it rejects `{"<U+DC0C>ookie":"abcdefgh"}` and a lone high surrogate at the end of a string, passes a properly paired emoji with no listed word, and runs in about 2 ms over 10,000,000 characters with no match. The pattern has no `u` flag, so it reads UTF-16 code units, which is what an unpaired surrogate is. In `SANITIZE_EXACT_LABEL` the first `(?:` is followed by a lookbehind, so `exec()` finds `(?:pass|pin|otp)`. If a later edit changed either label constant so that the group is not found, `exec()` returns `null` and the module fails to load, which every test run shows at once. The premise test of Requirement 12.2 and the existing premise test in `sanitize-property-tests.jest.mjs` read the same lines.

### `findJsonStringCandidates(text, tokenPattern, startPattern)`

```javascript
/**
 * Find the Candidates in the JSON text of one Level: string values, not member names,
 * whose content starts with { or [ after any leading JSON whitespace.
 *
 * @private
 * @param {string} text JSON text from JSON.stringify(): compact, with no whitespace between tokens
 * @param {RegExp} tokenPattern Pattern from SANITIZE_JSON_STRING_TOKEN_SOURCE with the g flag
 * @param {RegExp} startPattern Pattern from SANITIZE_JSON_CANDIDATE_START_SOURCE with the y flag
 * @returns {Array.<{start: number, end: number}>} Content span of each Candidate, without its quotes, in text order
 */
const findJsonStringCandidates = function (text, tokenPattern, startPattern) {
	const spans = [];
	tokenPattern.lastIndex = 0;
	for (;;) {
		const token = tokenPattern.exec(text);
		if (token === null) { break; }
		const after = tokenPattern.lastIndex;
		// >! A member name is followed by ":" in JSON.stringify() output. Member names are never Candidates
		if (text[after] === ":") { continue; }
		startPattern.lastIndex = token.index + 1;
		if (startPattern.test(text)) { spans.push({ start: token.index + 1, end: after - 1 }); }
	}
	return spans;
};
```

A string token is at least `""`, so the global scan never makes a zero-length match.

### `decodeJsonStringContent(content)`

```javascript
/**
 * Decoded text of a string value, from its content as written in JSON text.
 *
 * @private
 * @param {string} content Content of a JSON string token, without its quotes
 * @returns {string} The JavaScript string the token stands for
 * @throws {SyntaxError} When content is not the content of a JSON string token. Not reachable for JSON.stringify() output
 */
const decodeJsonStringContent = function (content) {
	// >! JSON.parse() with no reviver decodes the escapes of one string literal. Content with no backslash has none
	return content.includes("\\") ? JSON.parse("\"" + content + "\"") : content;
};
```

### `passesSkipTest(decodedText)`

```javascript
/**
 * Skip test of a Candidate: true when its Decoded text holds no backslash, no unpaired
 * surrogate and none of the Substring words, Exact words, "authorization" or "://" in any
 * letter case. Such a Candidate is not parsed, uses no unit of the Candidate budget and
 * keeps today's handling.
 *
 * @private
 * @param {string} decodedText Decoded text of a Candidate
 * @returns {boolean} True when the Candidate passes the Skip test and is skipped
 */
const passesSkipTest = function (decodedText) {
	return !SANITIZE_SKIP_TEST_PATTERN.test(decodedText);
};
```

### `planCandidateLevels(text)` (Phase 1)

```javascript
/**
 * Phase 1 of masking JSON string values: find, Skip-test and parse the Candidates of every
 * Level, top Level first. The Candidate budget is spent level by level, then in the order of
 * the string that holds a Candidate, then by its position in that string's Canonical text.
 *
 * @private
 * @param {string} text JSON text of Level 0
 * @returns {Array.<Array.<Object>>} levels[0] holds the root node. levels[n] holds the Candidate nodes of Level n,
 *   each with start, end (content span in the text of its parent), original (that content), text (Canonical text),
 *   children (Candidate nodes inside it) and replacement (null until Phase 2)
 */
const planCandidateLevels = function (text) {
	// >! Patterns, budget and nodes are local to this call, so no lastIndex or budget state is shared between calls
	const tokenPattern = new RegExp(SANITIZE_JSON_STRING_TOKEN_SOURCE, "g");
	const startPattern = new RegExp(SANITIZE_JSON_CANDIDATE_START_SOURCE, "y");
	const levels = [[{ text, children: [] }]];
	let budget = SANITIZE_JSON_STRING_CANDIDATE_BUDGET;
	for (let level = 1; level <= SANITIZE_JSON_STRING_DEPTH_LIMIT && budget > 0; level++) {
		const nodes = [];
		for (const parent of levels[level - 1]) {
			for (const span of findJsonStringCandidates(parent.text, tokenPattern, startPattern)) {
				if (budget === 0) { break; }
				try {
					const content = parent.text.slice(span.start, span.end);
					const decoded = decodeJsonStringContent(content);
					if (passesSkipTest(decoded)) { continue; }
					budget--;
					// >! JSON.parse() with no reviver: a "__proto__" member becomes an own property and nothing is merged
					const value = JSON.parse(decoded);
					if (value === null || typeof value !== "object") { continue; }
					const node = { start: span.start, end: span.end, original: content, text: JSON.stringify(value), children: [], replacement: null };
					parent.children.push(node);
					nodes.push(node);
				} catch {
					// >! Today's handling for this Candidate. The error is not logged, returned or thrown: it can quote the input
				}
			}
			if (budget === 0) { break; }
		}
		levels.push(nodes);
	}
	return levels;
};
```

`JSON.stringify(value)` throws `RangeError` for the input of Requirement 7.2. The `catch` gives that Candidate today's handling, after its unit is spent.

### `maskJsonText(text, shouldMaskAll, parsed)`

The signature gains an optional third parameter. The JSDoc adds:

```javascript
 * @param {Array.<{start: number, end: number, replacement: string}>} [parsed=[]] Parsed Candidates of the text: content
 *   spans in text order and the text to write for each. No match starts inside one
```

The body changes in four places. Everything else, including the URL precedence lookahead, the array branch, the rescan and the positional insert, is unchanged (Requirements 8.3 and 8.7):

```javascript
const maskJsonText = function (text, shouldMaskAll, parsed = []) {
	const pattern = new RegExp(SANITIZE_SECRET_PATTERN_SOURCE, SANITIZE_SECRET_PATTERN_FLAGS);
	const elementPattern = new RegExp(SANITIZE_ARRAY_ELEMENT_SOURCE, "y");
	const parts = [];
	let copiedTo = 0;
	// Index of the next Parsed Candidate that is not yet written or dropped
	let nextParsed = 0;
	// Write every Parsed Candidate that ends at or before index
	const writeParsedBefore = (index) => {
		while (nextParsed < parsed.length && parsed[nextParsed].end <= index) {
			const candidate = parsed[nextParsed++];
			parts.push(text.slice(copiedTo, candidate.start), candidate.replacement);
			copiedTo = candidate.end;
		}
	};
	// Replace text[from, to) with a mask. A Parsed Candidate inside the span is covered by the mask and dropped
	const writeMask = (from, to, replacement) => {
		writeParsedBefore(from);
		while (nextParsed < parsed.length && parsed[nextParsed].start < to) { nextParsed++; }
		parts.push(text.slice(copiedTo, from), replacement);
		copiedTo = to;
	};
	// A match found ahead of time by the URL precedence check, or undefined when there is none.
	// >! A failed exec() resets lastIndex to 0, so a null result is held too, never thrown away
	let held;
	for (;;) {
		const match = (held !== undefined) ? held : pattern.exec(text);
		held = undefined;
		if (match === null) { break; }
		writeParsedBefore(match.index);
		// >! No match starts inside a Parsed Candidate. Its text was masked by its Inner pass, and a second mask
		// >! would shorten a kept tail or let a Bare pair run past the end of the inner string
		if (nextParsed < parsed.length && match.index >= parsed[nextParsed].start) {
			const candidate = parsed[nextParsed++];
			parts.push(text.slice(copiedTo, candidate.start), candidate.replacement);
			copiedTo = candidate.end;
			pattern.lastIndex = candidate.end;
			continue;
		}
		// … URL branch: parts.push(…); copiedTo = atIndex  becomes  writeMask(spans.userinfo[0], atIndex, masked)
		// … array branch: parts.push(…); copiedTo = masked.end  becomes  writeMask(spans[arrName][1], masked.end, masked.text)
		// … string and number branches: parts.push(…); copiedTo = span[1]  becomes  writeMask(span[0], span[1], replacement)
	}
	writeParsedBefore(text.length);
	parts.push(text.slice(copiedTo));
	return parts.join("");
};
```

With `parsed` empty, `writeParsedBefore()` does nothing and `writeMask()` is the existing pair of statements, so the output is today's output (Requirement 9.1).

### `maskJsonTextNested(text, shouldMaskAll)` (Phase 2)

```javascript
/**
 * Mask every secret value in JSON text and in the JSON string values it holds, up to the
 * Depth limit. Phase 1 (planCandidateLevels) decides top-down which Candidates are parsed.
 * Phase 2, here, masks bottom-up: each Candidate node gets its Inner pass with its own
 * Parsed Candidates written in, and then the Level 0 text gets its Outer pass.
 *
 * @private
 * @param {string} text JSON text from JSON.stringify()
 * @param {boolean} shouldMaskAll True for the Full mask
 * @returns {string} JSON text with secret values masked
 */
const maskJsonTextNested = function (text, shouldMaskAll) {
	try {
		const levels = planCandidateLevels(text);
		for (let level = levels.length - 1; level >= 1; level--) {
			for (const node of levels[level]) {
				try {
					const masked = maskJsonText(node.text, shouldMaskAll, node.children.filter((child) => child.replacement !== null));
					// Nothing masked: the original text, byte for byte. Otherwise compact JSON, normalized as sanitize()
					// normalizes Level 0, escaped back into the string that holds it
					node.replacement = (masked === node.text)
						? node.original
						: JSON.stringify(JSON.stringify(JSON.parse(masked))).slice(1, -1);
				} catch {
					// >! Today's handling for this Candidate: its replacement stays null. Nothing is logged
				}
			}
		}
		return maskJsonText(text, shouldMaskAll, levels[0][0].children.filter((child) => child.replacement !== null));
	} catch {
		// >! Not expected. Fall back to today's output for the whole call, not the error object
		return maskJsonText(text, shouldMaskAll);
	}
};
```

When a node's Phase 2 fails, its parent sees no replacement and scans the node's escaped text as today, so the node and everything inside it get today's handling from the Level above (Requirement 7.1).

### `sanitize(obj, options)`

One call and one comment change (Requirement 8.6). Everything else, including the 200,000-character check before any Candidate is parsed (Requirement 7.4), is unchanged:

```javascript
		// >! JSON.parse() with no reviver is the only parser. It decodes and parses Candidates, reads masked
		// >! Canonical text, and parses the masked text below. No parsed value is merged into another object
		return JSON.parse(maskJsonTextNested(strObj, shouldMaskAll));
```

## Correctness argument

### Confinement lemma

Let T be `JSON.stringify()` output and C the content of a value string token in T that is a Candidate. Every match of the existing pattern in T either lies inside C (between the opening quote and the closing quote), lies outside C, or replaces exactly the whole of C. No match ends inside C after starting before it, and no match starts inside C and ends after it. By alternative:

- **Member and Authorization-family alternatives** need a raw `"` and then `\s{0,10}:` after the label or name. Inside C the only raw `"` is the closing quote, which a value string follows with `,`, `]` or `}`. So these alternatives never start inside C. When one starts before C, its `str` or `authstr` group is `(?:[^"\\]|\\.)+` between a pair of raw quotes, which is the whole content of one token. The `auth` group starts after a scheme word and one whitespace character inside the value. C starts with a space, a backslash, `{` or `[`, none of which is a scheme character, so the scheme branch cannot match a Candidate.
- **Secret arrays.** `maskSecretArray()` reads elements as whole tokens, so a masked array replaces whole Candidates.
- **Bare pair.** Its value `(?:[^ "&\\]|\\[^nrt])+` stops at a raw `"`. Its label and separator are in the same token as its value. So a Bare pair lies inside one token.
- **URL user info.** The user info `(?:[^/?#\s"\\]|\\[^nrt"])*` stops at a raw `"`. So a URL match lies inside one token.

No match starts at the opening quote of C, because C starts with a space, a backslash, `{` or `[`: not a Label character, not a letter for the URL scheme, not the first character of an Authorization-family name. No match starts at its closing quote, which is followed by `,`, `]` or `}`.

### Outer pass equals today's outside Parsed Candidates

The scan always reads the unchanged text; replacements go only to the output. Whether a match exists at a position depends only on the text (lookbehinds read the text too), so the first match at or after any index is the same in both scans. By the lemma, every match that the Current implementation applies inside a Parsed Candidate ends at or before its closing quote, so after the closing quote both scans continue with the same next match. Every match outside Parsed Candidates is therefore found and applied exactly as the Current implementation applies it, and a covering match masks the whole Candidate with today's mask (Requirements 5.3, 5.4 and 5.6).

### No double masking

A Parsed Candidate's text is written once, as its replacement, and the Outer pass starts no match inside it (addition 2). A Credentialed URL inside a Handled string is masked by the Inner pass only, so its kept tail is the one the Inner pass gives (Requirement 5.5).

### A Bare pair ends at its own string

The Inner pass scans the Canonical text, where a string inside the parsed value is one token and its closing quote is a raw `"`. The Bare pair value cannot pass a raw quote (lemma), so it ends where the Bare pair rule ends it, at the latest at the end of its own string (Requirement 4.1). Its members after it stay in the replacement, which is valid JSON.

### Byte-for-byte keep

When the Inner pass masks nothing, the replacement is `node.original`, the content exactly as it was in the text of the Level above, and the Outer pass starts no match inside it. The string keeps its whitespace, escape forms, member order and duplicate members (Requirements 3.1, 3.3 and 3.6). "Nothing masked" is judged on the Canonical text, so a dropped earlier duplicate member does not count as a change (Decision 12).

### J1 equivalence

Let `o` be a JSON value with JSON string values at most 2 Levels deep and fewer than 1,000 Candidates. For `{ body: JSON.stringify(o) }`, the body is a Level 1 Candidate whose Decoded text is `JSON.stringify(o)`; its Canonical text is the same text, because `o` round-trips. Its Inner pass is the same procedure that `sanitize(o)` runs on its Level 0 text, shifted down one Level. Every string of `o` stays within the Depth limit, and the budget is never reached, so both runs parse the same Candidates. Call the masked text M. `sanitize(o)` returns `JSON.parse(M)`, so `JSON.stringify(sanitize(o))` is `JSON.stringify(JSON.parse(M))`. The body's replacement is that same text when M differs from the Canonical text, and the original `JSON.stringify(o)` otherwise, which then equals both sides. So J1 holds exactly, including for values whose masked text is not canonical (Open issue 2) and for member names that become equal after masking.

### Masks more, never less

Compare the output with the Frozen oracle for any input.

- Outside the Parsed Candidates of Level 0 the output is identical (above).
- Inside a Parsed Candidate the oracle printed today's handling of the escaped text. The Inner pass masks every labelled value and URL user info in the Canonical text by the same rules as Level 0, and prints at most what the same value prints at Level 0. The oracle could hide more only where its scan read a JSON escape of the Candidate as part of a value: the Bare-pair over-reach (Decision 4, Requirement 11.1 first exception), a kept tail counted on doubly escaped text (Decision 8, Requirement 11.5), and the further shapes listed in Open issue 3.
- A Candidate that keeps today's handling (skipped, past the budget, failed, deeper than Level 3) is printed as the oracle printed it, except where it sits inside a Handled string. There it is scanned by the Inner pass of the Level above, on text with one escape level fewer, and gets the output that the same value gets one Level up. That is never more than the value shows at Level 0, which is the bound of Decision 8.

In Full mode every mask is the Full mask, so the only text that new output can show and the oracle hid is text that was not a value under any rule in the Canonical text.

### Prototype safety

`JSON.parse()` with no reviver creates a member named `__proto__` or `constructor` as an own data property. The parsed value is only passed to `JSON.stringify()`; it is never merged into another object, assigned to a prototype or returned. The final object is `JSON.parse()` of the masked text, as today (Requirements 8.5 and 8.9, CWE-1321). The prototype probe confirmed `({}).polluted` stays `undefined`.

## Linear time

**Passes (Requirement 10.1).** Each character of the input lies in the Level 0 text and in at most one Candidate node per Level 1 to 3, so at most 4 masking passes read it: the Outer pass of Level 0 and one Inner pass per Level. A Level 4 string is read by the Level 3 Inner pass as escaped text and is never parsed. Around the masking passes, each Level adds a constant number of linear steps per character: the token scan of Levels 0 to 2, decoding, the Skip test, `JSON.parse()` and `JSON.stringify()` of each parsed Candidate, the `===` comparison, the normalizing parse and stringify of a Handled string, and the copy of each replacement into the text of the Level above (at most 3 copies).

**Text growth.** A Canonical text is never longer than the content it came from, except for number literals: `JSON.stringify()` writes `1e20` (4 characters) as `100000000000000000000` (21 characters), at most 5.25 times longer. A character is part of a number literal at one Level only, so the total length of all Level texts stays below a constant multiple of the input. The `1e20` timing row measures this case (ratio 2.01).

**New patterns (Requirements 10.5 and 10.6, CWE-1333).**

| Pattern | Why it is linear | `// >!` comment |
|---------|------------------|-----------------|
| `SANITIZE_JSON_STRING_TOKEN_SOURCE`, `"(?:[^"\\]\|\\.)*"`, flag `g` | One repetition of two single-unit alternatives that differ in their first character; no nested quantifier. On `JSON.stringify()` output every match starts at an opening quote and ends at its closing quote, and positions between tokens fail at their first character | As in Constants |
| `SANITIZE_JSON_CANDIDATE_START_SOURCE`, `(?: \|\\[nrt])*[{[]`, flag `y` | One repetition of a space or a two-character escape, disjoint by first character, then one character. One attempt per token. A failed attempt backs off once over the run it read, and the run stops at the closing quote | As in Constants |
| `SANITIZE_SKIP_TEST_PATTERN`, 17 literals and 2 surrogate classes, flag `i` | No quantifier. At each position at most 17 literals of at most 13 characters and 2 one-unit classes are compared, and each class reads one more unit in its fixed-length lookahead or lookbehind. Run once per Candidate on its Decoded text | As in Constants |
| `SANITIZE_WORD_LIST_GROUP` | Run once at module load on two constant strings | None needed; it never sees input |

The existing pattern is unchanged (Requirement 10.4), so its `// >!` argument applies to every Level text.

**JSON whitespace runs (Requirement 10.7, CWE-407).** A long run of spaces or `\n`, `\t`, `\r` escapes costs one sticky attempt per token. Without a following `{` or `[` the attempt reads the run and backs off over it once; it never restarts at a later position, because the sticky flag allows one start. With `{` after the run the Candidate is decoded and the Skip test runs once over it. The four whitespace rows of the timing table have ratios 1.98 to 2.08.

## Design resolutions

| # | Point | Resolution |
|---|-------|------------|
| R1 | Breadth-first budget order (Requirement 6.11) against bottom-up assembly | Two phases. Phase 1 plans top-down and is the only phase that parses or spends units; Phase 2 assembles bottom-up from the plan. See [Why two phases](#why-two-phases) |
| R2 | Telling member names from values | The next character after the closing quote is `:` for a member name. This relies on compact text, which every Level text is (Phase 1 never scans an original, possibly pretty-printed, Decoded text; it scans Canonical text) |
| R3 | The Candidate definition is on the Decoded text; the scan is on JSON text | Equivalent, because JSON.stringify writes the three whitespace control characters as `\n`, `\r`, `\t` and never as `\u000a`-style escapes, and writes `{` and `[` raw |
| R4 | Requirement 6.1 says a skipped Candidate is not parsed, and the Skip test needs the Decoded text | Decoding is `JSON.parse()` of one string literal, only for content with a backslash. "Parse" in Requirements 1.1 and 6.1 is the parse of the Decoded text as JSON, which a skipped Candidate never gets |
| R5 | Requirement 6.2 asks for the Skip test words from the label word lists, and Requirement 10.4 keeps the label patterns unchanged | The words are read from `SANITIZE_LABEL` and `SANITIZE_EXACT_LABEL` at module load. Their source lines stay exactly as they are, so the `wordsOf()` premise test in `sanitize-property-tests.jest.mjs` keeps working |
| R6 | Budget exhausted part way | Phase 1 stops at once. Later Candidates of the call are not decoded or Skip-tested, and keep today's handling |
| R7 | A Candidate under a covering match (Requirement 5.3) | It is still planned and spends a unit if it fails the Skip test (Requirement 6.3). Its replacement is dropped when the covering mask is written |
| R8 | Text of a Handled string (Requirement 3.2 against Requirements 1.5 and 12.4) | Normalized with `JSON.stringify(JSON.parse(masked))`, as Level 0 output is. Open issue 2 |
| R9 | A Parsed Candidate with nothing masked (Requirement 3.1 against Requirements 5.2, 5.6 and 9.2) | Kept byte for byte and protected from the Outer pass. Open issue 1 |
| R10 | The final `JSON.parse()` in `sanitize()` | The assembled text is valid JSON: each replacement is `JSON.stringify(s).slice(1, -1)` for a string `s`, written over the whole content of a string token, and covering masks are today's masks. No extra guard is added; an unexpected failure still returns the existing error object |
| R11 | Output length | A Handled string can be longer than its input, because Canonical text writes numbers in full (`1e20`) and some escapes in another form. The 200,000-character limit applies to the input, as today. The prototype turned a 67-character body with ten `1e20` into 246 characters |
| R12 | Frozen oracle name and export | `test/helpers/sanitize-6adcff3.mjs`, exporting `sanitize6adcff3`, named by commit like `sanitize-1e531ef.mjs` |
| R13 | Timing case for "many small JSON strings that hold a label word" (Requirement 10.3) | Sized below the budget (450 and 900 strings) so every string is parsed at both sizes and the ratio measures the per-Candidate cost. A separate case past the budget shows the cap |

## Result matrix

| String value | Tail mode | Full mode |
|--------------|-----------|-----------|
| Member name, whatever it holds | today's handling | today's handling |
| Value that does not start with `{` or `[` after JSON whitespace | today's handling | today's handling |
| Candidate at Level 1 to 3 that passes the Skip test | today's handling, no unit | same |
| Candidate after the budget is spent | today's handling | same |
| Candidate whose parse, stringify or Inner pass fails | today's handling, unit spent | same |
| Candidate covered by a match that starts before it (Label member, Authorization-family member, Secret array element) | today's mask of the whole value | `**********` |
| Parsed Candidate, nothing masked by its Inner pass | original text, byte for byte | same |
| Handled string | compact JSON, each value with its Level 0 Tail output | compact JSON, each value with its Level 0 Full output |
| JSON string value at Level 4 or deeper | today's handling inside the Level 3 Inner pass | same |

## Error handling

| Where | What can throw | Result |
|-------|----------------|--------|
| Phase 1, one Candidate | `decodeJsonStringContent()` (not reachable), `JSON.parse()` (`SyntaxError`), `JSON.stringify()` (`RangeError` for deep nesting, row 17) | That Candidate keeps today's handling. A unit spent before the error stays spent. The rest of the call continues (Requirements 7.1 and 7.2) |
| Phase 2, one node | `maskJsonText()`, the normalizing `JSON.parse()` or `JSON.stringify()` | The node's replacement stays `null`, so its parent scans it as today |
| `maskJsonTextNested()` outside those | Not expected | `maskJsonText(text, mode)`, the output of the Current implementation for the whole call |
| `sanitize()` | Unchanged: a throwing `options` getter, `JSON.stringify(obj)` throwing or returning a non-string, the final `JSON.parse()` | `{ message: "Error sanitizing object" }`, in the same cases as today (Requirement 7.5). Oversize input still returns `{ message: "Input exceeds maximum allowed length" }` before Phase 1 (Requirement 7.4) |

No `catch` block logs, returns or rethrows its error, and none binds it (Requirements 7.3 and 7.6, Requirement 11.2). `catch {` with no binding is already used in `src/lib/tools/DebugAndLog.class.js`.

## Security design

- **Fail direction (CWE-636).** Every fallback is today's handling for the string concerned, which is the Current output, never a new leak. A failure never replaces the whole log object with the error message (row 17). The budget is a local `let` and both new `g` and `y` patterns are compiled inside `planCandidateLevels()`, so one call cannot leave state that weakens the next (Requirements 6.12 and 6.13). The Skip test pattern has no `g` or `y` flag.
- **Budget order (row 22).** Strings nested in a request body cannot use units before another Level 1 string of the same call (Decision 11). Many Level 1 strings, such as header values that hold JSON, can still use the whole budget. The documentation says so and advises logging request data in a separate call (Requirement 13.10).
- **Prototype pollution (CWE-1321).** See [Prototype safety](#prototype-safety). The `// >!` comments in `planCandidateLevels()` and `sanitize()` state the rule.
- **Regular expressions (CWE-1333) and whitespace runs (CWE-407).** See [Linear time](#linear-time). The existing pattern is not touched.
- **Resource use.** The Depth limit and the budget bound the parses. The prototype measured about 4 ms for a full budget, against the 65 ms that unbounded parsing would add (row 16).
- **What can show more.** Only the cases of Requirement 11.1, which since Open issue 3 covers every value that the Frozen oracle hid only by reading a JSON escape as part of a value, and which now prints as it prints at Level 0. Production uses Full mode, which shows no character of a matched value at any Level.
- **Test data and docs.** Made-up values only (`EXAMPLE-value-0123456789`, `EXAMPLE-pw-0123`, `EXAMPLEab`). No exploit steps (Requirement 11.3).

## Documentation design

### JSDoc of `sanitize()` (`utils.js`)

A new paragraph after the URL paragraph, a rewritten "last resort" paragraph and one added example. The other paragraphs, `@param`, `@returns` and the signature are unchanged, so the JSDoc validation tests see the same parameters (Requirements 13.1 to 13.3):

```javascript
/**
 * (first four paragraphs unchanged: labels, Authorization family, value rules, URL user info)
 *
 * A string value that holds a JSON object or array, such as an API Gateway
 * `event.body`, is parsed and masked with the same rules and mode as a
 * top-level object, then put back as a string. JSON inside such a string is
 * followed too, up to 3 levels deep, such as the SNS `Message` inside an SQS
 * record `body`. At most 1,000 such strings are parsed per call; a string is
 * counted only when it holds a listed word, `authorization`, `://`, a
 * backslash or an unpaired UTF-16 surrogate. A string with nothing masked is
 * kept as it was, byte for byte. A
 * string with something masked is written as compact JSON, so its whitespace
 * and escape forms can change.
 *
 * (mode paragraph and size limit paragraph unchanged)
 *
 * This is a last resort and can miss sensitive data. Names that only contain
 * `pass`, `pin` or `otp`, URLs with no `scheme://` (such as `//user:pass@host`,
 * `user:pass@host` and `git@host:org/repo`), a URL user info that holds a
 * literal `"`, credentials in a URL path or fragment, free text such as
 * `Authorization: Bearer ...` inside a string, JSON inside free text (such as
 * an error message that quotes a response), base64 bodies, multipart form
 * bodies, JSON strings deeper than 3 levels or past the 1,000-string limit,
 * and an earlier member of a duplicated member name inside a JSON string are
 * not masked. Some non-secret values are masked, such as `cookieDomain`,
 * `sessionTimeout` and the user name in a database URL.
 *
 * (tags unchanged; the three existing examples unchanged; one example added)
 * @example
 * // JSON held in a string, such as an API Gateway event.body, is masked too
 * sanitize({ body: JSON.stringify({ username: "jane", password: "EXAMPLE-password" }) });
 * // { body: '{"username":"jane","password":"******word"}' }
 */
```

The prototype gave the output in the new example. The implementation task runs all four examples and pastes the actual output if it differs.

### Types (`types/lib/tools/index.d.ts`)

The JSDoc above `export function sanitize(...)` (lines 2212 to 2284) gets the same new paragraph, the same rewritten paragraph and the added example. The signature line 2285 is unchanged (Requirements 8.8 and 13.4).

### `docs/features/tools/README.md`

**"Sanitize and Obfuscate functions"** (line 216), Requirements 13.5, 13.8 and 13.10:

- The **Warning** note (line 226) keeps "last resort" and "Care should be taken". Its list of what is not masked drops "labelled values in JSON held inside a string value, such as an API Gateway `event.body`" and "URLs inside such a string are masked", and adds: JSON inside free text, such as an error message that quotes a response; base64 bodies (`isBase64Encoded: true`); multipart form bodies; JSON strings deeper than 3 levels or past the 1,000-string limit of a call; and an earlier member of a duplicated member name inside a JSON string.
- A new bullet after the URL bullet (line 235): "It checks string values that hold a JSON object or array, such as the `body` of an API Gateway event, and masks the JSON inside with the same rules and the same mode as a top-level object, then puts it back as a string. For example an `event.body` of `{"username":"jane","password":"EXAMPLE-password"}` produces `{"username":"jane","password":"******word"}`, and `{"username":"jane","password":"**********"}` in Full mode. It follows up to 3 levels of such strings, such as the SNS `Message` inside an SQS record `body`. A string with nothing masked is kept byte for byte. A string with something masked is written as compact JSON, so its whitespace and escape forms can change and a log query on its exact text may stop matching. Inside such a string, a `key=value` pair is masked as at the top level, up to the next space, line break, tab or `&`, or at the latest to the end of its own string value. Earlier versions could mask from the pair to the end of the whole body, so the members after the pair are now shown, each masked by its own rules. At most 1,000 such strings are parsed per call. The limit is shared by the whole call, top-level strings such as `event.body` use it before strings nested inside them, and a string that holds none of the listed words, `authorization`, `://`, a backslash or an unpaired UTF-16 surrogate does not count. Request data, such as many header values that hold JSON, can still use it up and leave later JSON strings of the same log call unmasked, so log request data in a separate call from other data."
- The bullet's two outputs are from the prototype (Tail and Full mode). The existing example object and its two output blocks are unchanged.
- "Mask modes" (heading at line 280; the two sentences that end "Production (Full mode) shows none." are lines 291 and 292) already states that `DEV` and `TEST` print the last few characters and production shows none (Requirement 11.4). One sentence is added after line 292: "Inside JSON held in a string the same mode applies, and each value keeps the characters it keeps at the top level. For a value that ends in a character JSON escapes, such as `\`, that can be a few more characters than earlier versions showed."
- These two additions record the two exceptions to "masks more, never less" for the reader (Requirement 4.3): the `key=value` sentences of the new bullet record the Bare-pair exception (Decision 4), and the second "Mask modes" sentence records the Tail-mode tail (Decision 8, Requirement 11.5). Both describe behavior, not a payload, so they stay within Requirement 11.3.

**"sanitize() Function"** (line 768), the closing note (line 794), Requirement 13.6: "Only the labels and URL user info described in [Sanitize and Obfuscate functions](#sanitize-and-obfuscate-functions) are masked, including inside JSON held in a string value up to 3 levels deep. Names that only contain `pass`, `pin` or `otp`, URLs with no `scheme://`, free text inside a string, JSON inside free text, base64 and multipart bodies, JSON strings deeper than 3 levels or past the 1,000-string limit, and an earlier member of a duplicated member name are not. That section also covers the value rules, the two mask modes and the input size limit."

**"Ingress verification limits"** (line 1401), the bullet "Never log the header or the secret." (line 1404), Requirement 13.7: the sentence "It is a last resort and does not mask labelled values in JSON held inside a string, such as `event.body`, so do not log the value." becomes "It also masks such a label inside a JSON `event.body`, but it is a last resort, so do not log the value." The rest of the bullet is unchanged.

Run `npm test -- test/documentation/` and `node scripts/audit-documentation.mjs` (Requirement 13.9).

### CHANGELOG (final task)

The final task repeats the version lookup of `.kiro/steering/changelog-convention-package.md`, and stops and asks if `## v1.4.2` carries a date or `package.json` is no longer 1.4.2 (Requirements 14.1 and 14.2). It adds one entry under the existing `### Security` of `## v1.4.2 (unreleased)`, after the three `sanitize()` entries (Requirement 14.3). `bugs.url` in `package.json` is `https://github.com/63klabs/cache-data/issues`. Draft:

```markdown
- **`sanitize()` masks secrets inside JSON held in a string** - A labelled value inside a string value that holds a JSON object or array, such as an API Gateway `event.body`, an SQS record `body` or a cached response body that the package logs at debug level, was printed in full in every environment. `sanitize()` now parses such a string, masks it with the same rules and mode as a top-level object, up to 3 levels deep, and puts it back as a string. A body with nothing masked is unchanged. A body with something masked is written as compact JSON, so a log query or metric filter on its exact text may stop matching. A `label=value` pair inside such a body no longer hides the rest of the body. At most 1,000 such strings are parsed per call; later ones, JSON inside free text, base64 bodies and multipart bodies are not masked. Affects v1.0.18 through v1.4.1. [Spec: 1-4-2-sanitize-does-not-mask-a-secret-inside-a-json](.kiro/specs/1-4-2-sanitize-does-not-mask-a-secret-inside-a-json/) addresses [#273](https://github.com/63klabs/cache-data/issues/273)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
```

The entry holds no exploit steps or payloads (Requirement 14.9). Nothing else in `CHANGELOG.md` changes (Requirement 14.10).

### GitHub issue #273 (final task)

At the user's request, added after the requirements were written, the final task closes GitHub issue #273 once every check of Requirement 15 and the CHANGELOG entry are done. It uses the `gh` CLI against the `github` remote (`63Klabs/cache-data`), because `origin` is CodeCommit. It checks first that the issue is open and that its title is the one recorded in [ISSUE.md](ISSUE.md), and closes it with the comment "Addressed in v1.4.2". It touches no other issue.

## Testing Strategy

New files carry the suite's header comment (purpose, setup, teardown, related tests), import `sanitize` from `../../src/lib/tools/index.js` (`../../../` from `property/`), and use made-up values. `FULL = { shouldMaskAll: true }` and `MASK = "**********"` as in the existing files. No test starts a child process, calls `npm test` or calls AWS (Requirement 12.9). No `fc.assert` gets a `seed` option; the global `FC_SEED` hook in `test/setup/fast-check-seed.mjs` seeds every call (Requirement 12.8).

Order: write the Frozen oracle, file U, file Q and the timing cases first, run them against the unchanged `src/`, and record the fail-before cases. Then change `utils.js`.

### Frozen oracle: `test/helpers/sanitize-6adcff3.mjs`

Lines 43 to 463 of `git show 6adcff3:src/lib/tools/utils.js` (from the JSDoc of `obfuscate()` to the closing `};` of `sanitize()`), unchanged, followed by `export { sanitize as sanitize6adcff3 };`. The range holds every helper `sanitize()` uses and no `require` (line 2 is the only one). Header, as in `sanitize-1e531ef.mjs` (Requirement 12.7):

```javascript
/* eslint-disable -- verbatim copy of the pre-change implementation; it is an oracle and must not be edited to satisfy lint */
/**
 * Oracle: sanitize() before spec 1-4-2-sanitize-does-not-mask-a-secret-inside-a-json.
 *
 * Copied from src/lib/tools/utils.js at commit 6adcff3 (v1.4.2 after spec
 * 1-4-2-sanitize-does-not-mask-the-password-in-a-url-s), lines 43 to 463,
 * with no change to the logic.
 *
 * Purpose: the reference output for property J3 in
 * test/utils/property/sanitize-json-string-property-tests.jest.mjs and for the
 * "today's handling" cases in test/utils/sanitize-json-string-unit-tests.jest.mjs.
 * This file must not change, and src/ must not import it.
 */
```

### File U: `test/utils/sanitize-json-string-unit-tests.jest.mjs`

Each case asserts the Tail and the Full output. Expected values are those in [Pre-design measurements](#pre-design-measurements). "Oracle" means `sanitize6adcff3()` of the same input. A mark in the last column means the case fails on the Current implementation (Requirement 12.11).

| Block | Cases | Requirement | Fails before |
|-------|-------|-------------|:------------:|
| "the issue example" | `{ body: JSON.stringify({ token: "EXAMPLE-value-0123456789" }) }` gives `{"token":"******6789"}` and `{"token":"**********"}`; the result's `body` is a string | 1.1, 1.4, 1.9 | yes |
| "every rule inside a body" | `Authorization`, a `tokens` array, a `pin` number, `password` and `otp` members and a Credentialed URL in one body; the body equals `JSON.stringify(sanitize(member, options))` of the same object and the exact strings of the probe table | 1.2, 1.3, 1.5 | yes |
| "top-level JSON string argument" | `sanitize(JSON.stringify({ body: JSON.stringify({ token: … }) }))` | 1.6 | yes |
| "not a Candidate" | `"failed: {\"token\":…}"` equals the oracle; a member name that starts with `{` and holds a token-like JSON text equals the oracle | 1.7, 6.10 | |
| "invalid JSON" | `{"token":"EXAMPLE-value-0123456789"` with no closing brace equals the oracle | 1.8 | |
| "leading JSON whitespace" | `" \n{\"token\":…}"` gives `{"token":"******6789"}` | 1.10 | yes |
| "Levels" | SQS record with an SNS envelope: `Message` is `{"apiKey":"******6789"}` and `{"apiKey":"**********"}`; a token at Level 3 masked; a token at Level 4 equals the oracle | 2.1, 2.2, 2.4 to 2.6 | yes (2.4, 2.5) |
| "output text" | the `caf\u00e9` and `keyCount` body unchanged; the pretty-printed token body becomes `{"token":"******6789"}`; a masked body with `\u00e9` holds `é` and `JSON.parse()` of it succeeds; the duplicate-member body equals the oracle | 3.1 to 3.6, 12.13 | yes (3.4) |
| "a Bare pair ends at its own string" | `{ q: "token=EXAMPLEab", x: "plain", y: "keep" }` gives the two bodies of Requirement 4.2; `JSON.parse()` of each body succeeds; `{ q: "a=1&token=", x: "plain" }` and `{ q: "token=null", x: "plain" }` bodies unchanged (Open issue 1) | 4.1, 4.2 | yes |
| "covering match" | `{ tokenPayload: JSON.stringify({ password: "EXAMPLE-pw-0123" }) }` gives `**********` in Full mode and the oracle in Tail mode; `{ tokens: [JSON.stringify({ a: 1 }), "x"] }` and `{ Authorization: JSON.stringify({ token: … }) }` equal the oracle | 5.3, 5.4 | |
| "masked once" | `{ body: JSON.stringify({ u: "see https://u:EXAMPLEpw@h/x" }) }` gives `see https://*******Epw@h/x` inside the body | 5.5 | |
| "Skip test and budget" | 1,000 Level 1 token Candidates all masked; 1,001 with the last equal to the oracle; 1,000 failing (`{"key"`) then a token Candidate, and 1,000 with nothing masked (`{"keyCount":true}`) then a token Candidate, the last equal to the oracle; 3,000 skipped (`{"a":1}`) then 1,000 token Candidates all masked; the Requirement 6.14 input with `upstreamResponse` masked; a second call after an exhausted call masks 1,000 again | 6.1, 6.3 to 6.8, 6.11, 6.12, 6.14, 12.13 | yes (6.5, 6.8, 6.14) |
| "errors" | the `RangeError` body equals the oracle and is not the error object; a circular object and a `BigInt` still give `{ message: "Error sanitizing object" }`; an input over 200,000 characters gives the length message; `jest.spyOn` on `console.log`, `console.error`, `console.warn` and `console.info` records no call during these cases | 7.1 to 7.6 | |
| "prototype" | a body with `__proto__` and `constructor` members: `Object.prototype` gains no property, `({}).polluted` is `undefined`, and the token is masked | 8.9, 12.13 | token assertion only |
| "Tail-mode tail" | the `postgres://app:EXAMPLEpw12\\@db.example.com/x` body equals `JSON.stringify(sanitize({ db: … }))`, shows `12\` where the oracle shows `\`, and is the Full mask in Full mode | 11.5 | yes |

Every case's input stays below 200,000 characters. The 1,001-Candidate input is about 45,000 characters.

### File Q: `test/utils/property/sanitize-json-string-property-tests.jest.mjs`

`DIGIT`, `anyChar`, `memberValue`, `bareChar`, `bareValue` and `neighborKey` are copied from `sanitize-property-tests.jest.mjs`, `anyCase`, `substringWord`, `exactWord` and `authorizationWord` from `sanitize-credential-labels-property-tests.jest.mjs`, and `units`, `schemeGen`, `userInfoGen`, `hostGen` and `pathGen` from `sanitize-url-userinfo-property-tests.jest.mjs`, where none of them is exported. A comment names the source file of each, as `sanitize-credential-labels-property-tests.jest.mjs` does. New generators:

```javascript
// Member names that a rule never masks: a Label, an Authorization-family name or a neighbor key.
// None holds "=", ":" or "://", so no member name is changed by masking
const labelName = fc.oneof(
	fc.tuple(fc.stringMatching(/^[a-z0-9_-]{0,6}$/), substringWord, fc.stringMatching(/^[a-z0-9_-]{0,6}$/)).map(([a, w, b]) => a + w + b),
	exactWord,
	fc.tuple(fc.constantFrom("", "x-", "proxy-"), authorizationWord).map(([p, w]) => p + w)
);
const memberName = fc.oneof(labelName, neighborKey);
// Values to mask or to leave alone, drawn from the existing safe generators
const leafValue = fc.oneof(
	memberValue,
	fc.integer(),
	fc.constant(null),
	bareValue.map((b) => "x ?a=1&token=" + b + "&n=2"),
	fc.tuple(schemeGen, userInfoGen, hostGen, pathGen).map(([s, ui, h, p]) => s + "://" + ui + "@" + h + p),
	fc.array(fc.oneof(memberValue, fc.integer()), { maxLength: 3 }),
	memberValue.map((v) => "Bearer " + v)
);
// An object whose JSON string values are at most `levels` Levels deep. At most 4 members per object,
// so at most 4 + 16 + 64 string values for levels = 2: always fewer than 1,000 Candidates
const objectAt = (levels) => fc.dictionary(
	memberName,
	(levels === 0) ? leafValue : fc.oneof(
		{ weight: 3, arbitrary: leafValue },
		{ weight: 1, arbitrary: objectAt(levels - 1) },
		{ weight: 1, arbitrary: fc.tuple(objectAt(levels - 1), fc.constantFrom(0, 2)).map(([o, indent]) => JSON.stringify(o, null, indent)) }
	),
	{ maxKeys: 4 }
);
```

`objectAt(levels - 1)` used as a plain member value adds object nesting without adding a Level, so it is drawn with one level fewer to keep the size bound.

For J2:

```javascript
// Digit, optional single letter, optional escape-producing character. The next unit starts with a digit,
// so no two letters are adjacent in the JSON text at any Level: an escape letter (n, t, r) follows a backslash
// and is followed by a digit or a quote. Draws no "/", no literal (true, false and null have adjacent letters),
// and no { or [ inside a string. Safe by construction; do not replace with a .filter()
const plainUnit = fc.tuple(DIGIT, fc.constantFrom("", "a", "B", "x", "Z"), fc.constantFrom("", "\"", "\n", "\t", "\\", " ", "-", "_"))
	.map(([digit, letter, mark]) => digit + letter + mark);
const plainText = fc.array(plainUnit, { minLength: 1, maxLength: 5 }).map((list) => list.join(""));
const plainValue = (levels) => (levels === 0)
	? fc.oneof(plainText, fc.integer())
	: fc.oneof(
		{ weight: 3, arbitrary: fc.oneof(plainText, fc.integer()) },
		{ weight: 1, arbitrary: plainJsonText(levels - 1) }
	);
const plainContainer = (levels) => fc.oneof(
	fc.dictionary(plainText, plainValue(levels), { maxKeys: 4 }),
	fc.array(plainValue(levels), { maxLength: 4 })
);
// JSON text, compact or pretty-printed, with optional leading JSON whitespace
const plainJsonText = (levels) => fc.tuple(plainContainer(levels), fc.constantFrom(0, 2, "\t"), fc.constantFrom("", " ", "\n", " \r\n\t"))
	.map(([value, indent, lead]) => lead + JSON.stringify(value, null, indent));
```

For J3:

```javascript
// Every string value starts with a digit, "x", a scheme letter or "Bearer", so none can start with JSON
// whitespace, { or [. Member names may start with "{": names are never Candidates. Safe by construction
const noCandidateValue = fc.oneof(memberValue, bareValue.map((b) => "x ?a=1&token=" + b), fc.tuple(schemeGen, userInfoGen, hostGen, pathGen).map(([s, ui, h, p]) => s + "://" + ui + "@" + h + p), memberValue.map((v) => "Bearer " + v), fc.integer(), fc.constant(null));
const anyName = fc.oneof(labelName, neighborKey, memberValue, neighborKey.map((k) => "{" + k));
const noCandidateObject = fc.letrec((tie) => ({
	node: fc.dictionary(anyName, fc.oneof({ weight: 3, arbitrary: noCandidateValue }, { weight: 1, arbitrary: tie("node") }, { weight: 1, arbitrary: fc.array(noCandidateValue, { maxLength: 3 }) }), { maxKeys: 4, depthSize: "small" })
})).node;
```

| Property | Statement | Requirement |
|----------|-----------|-------------|
| J1 equivalence | For `o` from `objectAt(2)`, in both modes, `sanitize({ body: JSON.stringify(o) }, options).body` equals `JSON.stringify(sanitize(o, options))` | 12.4; validates 1.1 to 1.3, 1.5, 2.1, 3.2, 4.1 |
| J2 no secret, no change | For `text` from `plainJsonText(2)`, in both modes, `sanitize({ b1: text }, options).b1` equals `text` | 12.5; validates 3.1, 9.2 |
| J3 Frozen oracle | For `o` from `noCandidateObject`, in both modes, `sanitize(o, options)` deep-equals `sanitize6adcff3(o, options)` | 12.6; validates 6.10, 9.1 |
| J4 covering match | For a `labelName` `l` and `o` from `objectAt(1)`, in both modes, `sanitize({ [l]: JSON.stringify(o) }, options)` deep-equals `sanitize6adcff3(...)` of the same input | validates 5.3, 5.6 |

Each property uses `numRuns: 100` and no `seed` option. J1 uses `sanitize()` itself as its oracle, so it copies no value rule. J2 asserts "unchanged", not equality with another call. J3 and J4 compare with the Frozen oracle. No generator is filtered; J1 and J4 hold values to mask by construction, so neither is vacuous. J2's inputs hold nested JSON strings, which carry backslashes, so they fail the Skip test and exercise the parse-and-keep path.

**Generator premise tests** (`describe("generator premises")`):

- J2: for 1,000 drawn texts, the Level 0 text `JSON.stringify({ b1: text })` and every Canonical text reached by parsing nested JSON strings have no `/[a-z]{2}/i` and no `/`. This checks the construction, not the property J2 asserts.
- J3: for 1,000 drawn objects, no string value of `noCandidateObject` matches `/^[ \t\n\r]*[{[]/`.

**Skip test premise (Requirement 12.2)** (`describe("Skip test premise")`). The Skip test is private and no export may be added (Requirement 8.1), so the premise is shown through `sanitize()`:

- Words are read from the source of `utils.js` with the same `wordsOf()` used by `sanitize-property-tests.jest.mjs`, for `SANITIZE_LABEL` and `SANITIZE_EXACT_LABEL`, plus `authorization`. For each word in lower, upper and alternating case, `{ body: "{ \"<word>\": \"EXAMPLE-value-0123456789\" }" }` (with `Bearer ` before the value for `authorization`) holds no backslash and is pretty-printed. If the Skip test passed it, the body would keep its spaces; because it fails, the body is parsed and comes back compact. The test asserts that the body does not start with `"{ "`. The prototype passed all 45 cases, and the Current implementation fails all 45.
- `://`: the same check with `{ "u": "postgres://u:EXAMPLEpw@h/x" }` and `POSTGRES://`, whose user info today's handling masks in place but whose spaces only a parse removes.
- Backslash: a property with `numRuns: 100` draws a JSON text that holds a backslash and no listed word (`JSON.stringify([s])` where `s` is a `plainText` with at least one `"`, `\n`, `\t` or `\\`). The input is 1,000 copies of it and then one `{"token":"EXAMPLE-value-0123456789"}` Candidate. The last Candidate must equal the oracle, which shows that each copy used a unit. A control case with `["1a2"]` (no backslash, no word) masks the last Candidate. The input is about 20,000 characters, and each run takes about 4 ms in the prototype.
- Unpaired surrogate (Open issue 4, option B). Each Candidate here is built by string concatenation with a raw surrogate, such as `"{\"" + "\udc0c" + "ookie\":\"abcdefgh\"}"`, because `JSON.stringify()` would write the surrogate as a `\udXXX` escape, and a backslash fails the Skip test on its own.
  - A raw lone low surrogate: the body `"{\"" + "\udc0c" + "ookie\":\"abcdefgh\"}"` must equal `JSON.stringify(sanitize({ ["\udc0cookie"]: "abcdefgh" }, options))`, which is `{"\udc0cookie":"********gh"}` in Tail mode and `{"\udc0cookie":"**********"}` in Full mode, with `\udc0c` written as a six-character escape. The Current implementation returns the body unchanged, so this case fails before the change.
  - A raw lone high surrogate: 1,000 copies of `"[\"a" + "\ud800" + "\"]"`, then one `{"token":"EXAMPLE-value-0123456789"}` Candidate. The last Candidate must equal the oracle, which shows that each copy used a unit.
  - Control, a surrogate pair: 1,000 copies of `JSON.stringify(["\u{1F600}1a2"])`, which holds an emoji and no backslash, then the same token Candidate. The last Candidate is masked, which shows that a pair passes the Skip test.
  - On the Current implementation the low-surrogate case and the control fail, as the `["1a2"]` control does, and the high-surrogate case passes. A probe on 2026-12-11 confirmed the Level 0 outputs above and the unchanged Current output.

### File D changes: `test/utils/sanitize-performance-tests.jest.mjs`

Add to `cases`, with the sizes measured above (Requirements 10.3 and 10.7):

```javascript
		// Added by spec 1-4-2-sanitize-does-not-mask-a-secret-inside-a-json (Requirements 10.3 and 10.7)
		["many JSON strings with a label word", (k) => ({ items: Array.from({ length: k }, () => "{\"key\":1}") }), 450, 900],
		["many JSON strings with no label word (skipped)", (k) => ({ items: Array.from({ length: k }, () => "[1]") }), 15000, 30000],
		["many strings that fail to parse", (k) => ({ items: Array.from({ length: k }, () => "{key") }), 12000, 24000],
		["one large JSON string", (k) => ({ body: JSON.stringify({ token: "EXAMPLE-" + "a".repeat(k), x: "b".repeat(k) }) }), 40000, 80000],
		["nesting at the Depth limit", (k) => ({ body: JSON.stringify({ inner: JSON.stringify({ inner: JSON.stringify({ token: "EXAMPLE-" + "a".repeat(k) }) }) }) }), 10000, 20000],
		["one run of JSON whitespace", (k) => ({ value: " \n\t\r".repeat(k) }), 12000, 24000],
		["one run of JSON whitespace then {", (k) => ({ value: " \n\t\r".repeat(k) + "{" }), 12000, 24000],
		["many runs of JSON whitespace", (k) => ({ items: Array.from({ length: k }, () => " \n\t ") }), 9000, 18000],
		["many runs of JSON whitespace then {", (k) => ({ items: Array.from({ length: k }, () => " \n\t {") }), 9000, 18000],
		["JSON strings with a token past the Candidate budget", (k) => ({ items: Array.from({ length: k }, () => "{\"token\":\"EXAMPLE-value-0123456789\"}") }), 1500, 3000],
		["number literals that grow when made canonical", (k) => ({ body: "{\"token\":1,\"n\":[" + Array(k).fill("1e20").join(",") + "]}" }), 18000, 36000]
```

The ratio assertion (`< 4`), `MAX_LENGTH` check and timing method are unchanged. The header comment adds this spec and the shapes. "One large JSON string" takes about 200 ms per call at full size in the prototype, inside the 60-second per-case timeout.

### Existing tests

- `test/utils/sanitize-url-userinfo-unit-tests.jest.mjs`, block "JSON held in a string": its two body cases give the same output in the prototype (`{"db":"postgres://*******Epw@h/x"}`, and the `url`/`email` body unchanged).
- P5 (`sanitize-property-tests.jest.mjs`) and U2 (`sanitize-url-userinfo-property-tests.jest.mjs`) hold by construction: a neighbor value that is a Candidate has no `=` or `:`, so nothing in it can be masked and it is kept byte for byte; `noSchemeText` holds no `{` or `[` (Requirement 9.3).
- No other test file passes a string value that holds JSON with something to mask. If any existing test fails, the implementation stops and reports it (Requirement 9.5).

### Fail-before checks (Requirement 12.11)

Run files U and Q and the premise tests against the unchanged `src/`. At least these fail:

| Requirement | Failing case on the Current implementation |
|-------------|--------------------------------------------|
| 1 | The issue example expects `{"token":"******6789"}` |
| 2 | The SQS and SNS body expects `Message` to be `{"apiKey":"******6789"}` |
| 3 | The pretty-printed token body expects `{"token":"******6789"}` |
| 4 | The Bare-pair body expects `{"q":"token=*******Eab","x":"plain","y":"keep"}` |
| 6 | 1,000 token Candidates expect all masked; the Requirement 6.14 input expects `upstreamResponse` masked |

J1 fails on its first draw that holds a value to mask. J2, J3, J4, the "not a Candidate", "invalid JSON", "covering match" and "errors" blocks pass before and after the change. They pin what must not change.

The "prototype" block is split. Its `Object.prototype` assertions (no new own property, `({}).polluted` is `undefined`) pass before and after the change, because the Current implementation never parses the body. Its token assertion fails before the change, because the Current implementation prints the token inside the body in full, and passes after it.

### Validation (Requirement 15)

- Each new or changed test file alone: `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`.
- `FC_SEED=1`, `FC_SEED=42` and `FC_SEED=20261211` on file Q, `sanitize-property-tests.jest.mjs`, `sanitize-credential-labels-property-tests.jest.mjs` and `sanitize-url-userinfo-property-tests.jest.mjs`.
- `npm test`, `npm run test:types`, `npm test -- test/documentation/`, `node scripts/audit-documentation.mjs`.
- `ps aux | grep -E "jest" | grep -v grep` returns nothing.
- `git status` shows changes only in the files listed in [Files](#files) and this spec directory (Requirement 15.6).

## Correctness properties

| # | Property | Validated by |
|---|----------|--------------|
| C1 | A JSON string value at Levels 1 to 3 that holds something to mask gives the Level 0 output of its parsed value, in the mode of the call | J1; file U "the issue example", "every rule inside a body", "Levels" |
| C2 | A JSON string value with nothing to mask is unchanged byte for byte | J2; file U "output text" |
| C3 | Input with no JSON string value gives the Frozen oracle output | J3 |
| C4 | A match that covers a Candidate gives the Frozen oracle output | J4; file U "covering match" |
| C5 | A Bare pair inside a Parsed Candidate ends at the end of its own string, and the members after it are kept | J1; file U "a Bare pair ends at its own string" |
| C6 | No value inside a Handled string is masked twice | file U "masked once"; J1 (the URL leaf) |
| C7 | The Skip test rejects every listed word, `authorization`, `://`, every backslash and every unpaired surrogate, and passes a paired surrogate | Skip test premise |
| C8 | The budget allows exactly 1,000 parses per call, level by level, and resets on every call | file U "Skip test and budget" |
| C9 | One failing Candidate leaves the rest of the call masked and returns no error object | file U "errors" |
| C10 | `Object.prototype` is never changed | file U "prototype" |
| C11 | Time is linear in input length | File D |

## Requirement coverage

| Requirement | Criteria | Design section | Tests |
|-------------|----------|----------------|-------|
| 1 Mask inside a JSON string value | 1.1 to 1.3, 1.9 | Algorithm (Inner pass); `planCandidateLevels()`; `maskJsonTextNested()` | U "the issue example", "every rule inside a body"; J1 |
| | 1.4 to 1.6 | Pre-design measurements | U "the issue example", "every rule inside a body", "top-level JSON string argument" |
| | 1.7, 1.8, 1.10 | Algorithm (Where Candidates are found); R3 | U "not a Candidate", "invalid JSON", "leading JSON whitespace" |
| 2 Levels | 2.1, 2.2, 2.5, 2.6 | Algorithm (Budget and order); `planCandidateLevels()` | U "Levels" |
| | 2.3 | Constants | Code review |
| | 2.4 | Pre-design measurements | U "Levels" |
| 3 Output text | 3.1, 3.3, 3.6 | Byte-for-byte keep; R9 | U "output text"; J2 |
| | 3.2, 3.4, 3.5 | Inner pass, keep rule and replacement; R8 | U "output text"; J1 |
| 4 Bare pair | 4.1, 4.2 | A Bare pair ends at its own string | U "a Bare pair ends at its own string"; J1 |
| | 4.3 | Masks more, never less; Documentation design (`key=value` sentences of the new README bullet, second "Mask modes" sentence) | Docs review |
| 5 Outer pass and Handled strings | 5.1 | Where Candidates are found | J1 |
| | 5.2, 5.5 | Outer pass and Parsed Candidates; No double masking | U "masked once" |
| | 5.3, 5.4, 5.6 | Confinement lemma; Outer pass equals today's | U "covering match"; J4 |
| 6 Skip test and budget | 6.1, 6.2 | Decoding and the Skip test; Constants; R4; R5 | Skip test premise; U "Skip test and budget" |
| | 6.3 to 6.8, 6.11, 6.14 | Budget and order; Why two phases; R1; R6; R7 | U "Skip test and budget" |
| | 6.9 | Constants | Code review |
| | 6.10 | Where Candidates are found | U "not a Candidate"; J3 |
| | 6.12, 6.13 | `planCandidateLevels()`; Security design | U "Skip test and budget" |
| 7 Per-string fallback | 7.1 to 7.6 | Error handling | U "errors" |
| 8 Public surface and parser rule | 8.1 to 8.4, 8.7, 8.8 | Overview; Files; `maskJsonText()` | Full suite; `npm run test:types` |
| | 8.5, 8.6, 8.9 | Prototype safety; `sanitize()` | U "prototype" |
| 9 Backward compatibility | 9.1, 9.2 | Outer pass equals today's; Result matrix | J3; J2 |
| | 9.3 to 9.5 | Existing tests | Full suite |
| 10 Linear time | 10.1 to 10.7 | Linear time | File D |
| 11 Security | 11.1, 11.5 | Masks more, never less; Open issue 3 | U "Tail-mode tail" |
| | 11.2 to 11.4 | Error handling; Security design; Documentation design | U "errors"; docs review |
| 12 Tests | 12.1 to 12.13 | Testing Strategy | (the tests themselves) |
| 13 JSDoc, types and docs | 13.1 to 13.10 | Documentation design | `test/documentation/`, audit script, `test:types` |
| 14 CHANGELOG | 14.1 to 14.10 | CHANGELOG (final task) | Final task review |
| 15 Validation | 15.1 to 15.6 | Validation | Commands listed there |

## Findings outside scope

- **A Handled string can be longer than its input** (R11). Accepted; the input limit is unchanged.
- **PLAN.md row 11 cites `README.md:226`, `:794` and `:1404`.** Those lines are in `docs/features/tools/README.md`, which Requirement 13 names correctly. The root `README.md` does not mention JSON held in a string and does not change.

## Open issues for the user

**Resolved on 2026-12-11: the user chose the recommended option for each issue.** The analysis below is kept as the record of each decision.

| Issue | Chosen | Effect on the design | Effect on requirements.md |
|-------|--------|----------------------|---------------------------|
| 1 | A | None; already designed | "Parsed Candidate" added to the glossary; Requirements 5.2, 5.3, 5.6 and 9.2 name Parsed Candidates |
| 2 | A | None; already designed | Requirement 3.2 writes the normalized Masked canonical text |
| 3 | Reword Requirement 11.1 | None | Requirement 11.1 states the exception as a class; Requirement 4.3 points to it |
| 4 | B | Two surrogate alternatives in `SANITIZE_SKIP_TEST_PATTERN`; the `passesSkipTest()` JSDoc; three premise cases; the JSDoc and README wording of the 1,000-string limit | Glossary entry "Skip test" and Requirement 12.2 name unpaired surrogates |

The paragraphs below were written before the decision. "Designed" in them means the design at that time.

### 1. A Parsed Candidate with nothing masked (Requirement 3.1 against Requirements 5.2, 5.6 and 9.2)

Requirement 3.1 keeps the original text of a Candidate whose Masked canonical text equals its Canonical text. Requirements 5.2 and 5.6 keep the Outer pass out of Handled strings only, and give every other Candidate today's handling. The two conflict when the Inner pass masks nothing but today's scan of the escaped text masks something. The near-miss fuzz run found such Candidates easily: a Bare pair with an empty or literal value at the end of a string, as in `{"q":"a=1&token=","x":"plain"}`, `{"q":"token=null"}` and `["secret = ",[]]`. In the escaped text the Bare pair value starts at `\"` and runs to the end of the body, which is the row 13 over-reach. The Current output is `{"q":"a=1&token=******n"}` (Tail) and an unterminated `{"q":"a=1&token=**********` (Full).

- **A (designed, recommended).** Protect every Parsed Candidate from the Outer pass, and keep its original text when nothing was masked. The body stays readable and parseable, as Decisions 3 and 4 intend. Requirement 3.1 holds. Requirements 5.2 and 5.6 and the glossary entry "Handled string" would need "a Candidate whose Inner pass ran without error" in place of "a Handled string", and Requirement 9.2 would name these Candidates too. The text that becomes readable was hidden only by the over-reach, which Requirement 11.1 already accepts.
- **B.** Keep the wording of Requirements 5.2 and 5.6. These bodies stay destroyed as today, and Requirement 3.1 does not hold for them. The design change is one line: in `maskJsonTextNested()`, leave `replacement` as `null` when `masked === node.text`.

### 2. The text of a Handled string (Requirement 3.2 against Requirements 1.5 and 12.4)

Requirement 3.2 writes the Masked canonical text itself. Requirement 12.4 (J1) requires the body to equal `JSON.stringify(sanitize(o))`, and Requirement 1.5 requires the same text as Level 0. Level 0 output is normalized by the final `JSON.parse()` in `sanitize()`; the Masked canonical text is not. The prototype found three shapes where they differ, all from existing masking behavior:

- Tail mode keeps a lone low surrogate when the kept tail splits a surrogate pair: `{ key: "0\u{10000}" }` gives a raw lone `\udc00` in the Masked canonical text, which Level 0 output writes as the escape `\udc00`.
- Tail mode keeps an exponent: `-1.0000000000000002e-99` becomes `999999e-99`, which Level 0 output writes as `9.99999e-94`.
- Full mode can make two member names equal (URL user info in names): the Masked canonical text keeps both members, and Level 0 output keeps the last one.

- **A (designed, recommended).** Write `JSON.stringify(JSON.parse(masked))`: the Masked canonical text normalized as Level 0 output is. J1 holds exactly with the existing generators (30,000 runs), and Requirement 3.5 still holds. It costs one more parse and stringify per Handled string. Requirement 3.2 would read "the Masked canonical text, normalized by `JSON.stringify(JSON.parse())`".
- **B.** Write the Masked canonical text as Requirement 3.2 says, and narrow the J1 generators to exclude astral characters, non-integer numbers and member names that hold a URL. That contradicts "existing safe generators" in Requirement 12.4, and the body differs from Level 0 output in the three shapes.

### 3. Requirement 11.1 lists two exceptions; there are more of the same kind

Today's scan reads the escaped text of a Candidate, where a JSON escape is one more backslash pair. Besides the Bare-pair over-reach (Decision 4) and the Tail-mode tail (Decision 8), that reading also lets a value run past an escaped terminator, and the Inner pass then masks less than the oracle did. Probed with the Current implementation, both inside a Handled string, so they occur under every option of issue 1:

- `{ q: "https://u:EXAMPLE\tpw@h/", token: … }`: the oracle masks the user info `u:EXAMPLE\tpw` (the tab is `\\t` in the escaped text, a pair the user info accepts). In the Canonical text the tab is `\t`, which ends a user info, so the URL is not a Credentialed URL and is printed, as it is at Level 0 today.
- `{ q: "token=\nEXAMPLEab", token: … }`: the oracle masks `\nEXAMPLEab` as the Bare pair value. In the Canonical text `\n` ends the Bare pair, whose value is empty, so `EXAMPLEab` on the next line is printed, as it is at Level 0 today.

In each case the new output equals the Level 0 output of the same value, which is the principle of Decision 8. Recommended: reword Requirement 11.1 so that its exceptions are "text inside a Candidate that parses as JSON which the Frozen oracle hid only because it read a JSON escape of that Candidate as part of a value, where the new output equals the Level 0 output of the same value". That covers Decisions 4 and 8 and these shapes. Closing the gap in the design instead would need new value rules, which Requirement 8.3 forbids.

### 4. The Skip test is not exact for a raw unpaired surrogate (row 20, Decision 7, Requirement 6.1)

Row 20 states that a Decoded text with no backslash and no listed word cannot produce a match. `JSON.stringify()` writes a raw unpaired surrogate (U+D800 to U+DFFF) as `\udXXX`, and the last hex letters of that escape join the letters after it. The Decoded text `{"<U+DC0C>ookie":"abcdefgh"}` holds no backslash and no listed word, so it passes the Skip test and is printed as today. Its Canonical text is `{"\udc0cookie":"abcdefgh"}`, where the Inner pass would mask `abcdefgh` as `********gh`. Only words that start with a hex letter can form this way (`cookie` and `credential`; the Authorization-family rule needs a quote before the name). It is not a regression: the Current implementation prints the same text. It cannot come from an API Gateway body, because valid UTF-8 cannot encode an unpaired surrogate and a `\udc0c` escape in the body holds a backslash. It can come from a string an application builds.

- **A (designed).** Keep the Skip test as Requirement 6.1 defines it, and record the gap here and in the premise test's header comment.
- **B (recommended).** Add "or an unpaired surrogate" to the Skip test: one more alternative in `SANITIZE_SKIP_TEST_PATTERN` (a high surrogate not followed by a low one, or a low surrogate not preceded by a high one), and one more premise case. Such a Candidate then uses a unit and is parsed. This changes the Skip test definition in the glossary and in Requirement 6.1, so it needs your approval.
