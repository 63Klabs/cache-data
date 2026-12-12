# Design Document

## Overview

This design covers the requirements in [requirements.md](requirements.md). Decisions, claims and alternatives are in [PLAN.md](PLAN.md).

`sanitize()` gains two opt-in environment variables. `CACHE_DATA_SANITIZE_LABELS` adds Substring words and `CACHE_DATA_SANITIZE_EXACT_LABELS` adds Exact words. `sanitize()` reads both on every call through a new internal class, `SanitizeLabels`. That class parses each Raw value, remembers the last resolved Setting, builds the pattern source and the Skip test source, and issues the warning for rejected entries.

The custom words are inserted into copies of the two existing word groups, `(?:key|...|jwt)` and `(?:pass|pin|otp)`, inside `SANITIZE_SECRET_PATTERN_SOURCE`, and appended to the Skip test source. `SANITIZE_SKIP_TEST_PATTERN` becomes `SANITIZE_SKIP_TEST_SOURCE`, a string with the same text, and no other constant of `utils.js` changes. With nothing accepted, `sanitize()` uses today's two source strings, so its output is unchanged.

`DebugAndLog.class.js`, the signature of `sanitize()`, the exports, `package.json` and the type of `sanitize()` do not change. The rest is tests, the JSDoc and type declaration comment, two documentation pages and one CHANGELOG entry.

## Design goals

1. One Setting per call, read from `process.env` before the scan and used by every Level, rescan and Skip test of that call (Requirement 1).
2. A Setting that is unset, empty or fully rejected gives today's pattern source and Skip test source, character for character (Requirements 6.4, 7.5 and 8.2).
3. A configured value cannot change the shape of the pattern. Words go only inside the two existing groups, pass an allowlist and are escaped (Requirement 6).
4. A wrong value costs only that entry, is reported once without its text, and never makes `sanitize()` throw or mask less than the built-in rules (Requirements 3 and 9).
5. A call whose Raw values did not change costs two `process.env` reads and two string comparisons more than today (Requirement 10.5).
6. Every new test is deterministic, restores `process.env`, and fails on the Current implementation where behavior changes (Requirement 11).

## Pre-design measurements

Probes on 2026-12-12 against `dev` at `0edc81c`, Node v24.15.0, on an AMD Ryzen 9 7900X (24 threads). The prototype was a copy of `src/` in a scratch directory outside the repository, with the `SanitizeLabels` class and the `utils.js` changes of this design. No file in the repository was written.

**Existing suites against the prototype.** `test/utils`, `test/logging` and `test/powertools`, unchanged, run with Jest against the prototype: 52 suites and 1,527 tests passed. The new code does not change any tested behavior when the variables are unset.

**Outputs of the prototype**, used as expected values in the tests:

| Setting | Input | Tail mode | Full mode |
|---------|-------|-----------|-----------|
| Substring `x-acme-auth,accountNumber` | `{ "x-acme-auth": V }`, `{ "X-Acme-Auth": V }`, `{ "x-acme-auth-id": V }`, `{ accountNumber: V }` | `"******6789"` | `"**********"` |
| same | `{ accountNumber: [V, V] }` | `["******6789", "******6789"]` | `["**********", "**********"]` |
| same | `{ accountNumber: 1234567890 }` | `9999999890` | `9999999999` |
| same | `{ u: "/?x-acme-auth=" + V + "&b=2" }` | `"/?x-acme-auth=******6789&b=2"` | `"/?x-acme-auth=**********&b=2"` |
| same | `{ user: "jane", region: "us-east-1" }` | unchanged | unchanged |
| Substring `accountNumber` | `{ body: JSON.stringify({ accountNumber: V, user: "jane" }) }` | `'{"accountNumber":"******6789","user":"jane"}'` | `'{"accountNumber":"**********","user":"jane"}'` |
| none (Current implementation) | the same `body` | unchanged | unchanged |
| Exact `acct` | `{ acct: V }`, `{ ACCT: V }`, `{ "my.acct": V }` | `"******6789"` | `"**********"` |
| same | `{ q: "?acct=" + V + "&x=1" }` | `"?acct=******6789&x=1"` | `"?acct=**********&x=1"` |
| same | `{ acct: 1234567890, ACCT: [V, 42] }` | `9999999890`, `["******6789", "*********2"]` | `9999999999`, `["**********", "**********"]` |
| same | `{ body: JSON.stringify({ acct: V }) }` | `'{"acct":"******6789"}'` | `'{"acct":"**********"}'` |
| same | `{ spacct: V }`, `{ acct_id: V }`, `{ acctNumber: V }` | unchanged | unchanged |
| Exact `pin,pins` | `{ pins: V, pin: V, pinsx: V }` | `pins` and `pin` masked, `pinsx` unchanged | |
| Exact `x-acme-auth,acct2,-acct` | members of those names; `x-acct` | masked; `x-acct` unchanged | |
| Substring `key,mykey,Password`, Exact `pin,key` | `{ mykey: V, pin: 1234, s: "?key=abcdEXAMPLE&pin=12", Authorization: "Bearer EXAMPLE-0123456789", x: "a" }` | equal to the Current implementation | |
| Substring `auth` | `{ Authorization: "Bearer abcdefgh" }` | `"******efgh"` (Current: `"Bearer ********gh"`) | `"**********"` |
| Substring `zq` | `{ s: "zq=pin= XXXXEXAMPLE1234" }` | `"zq=*********= XXXXEXAMPLE1234"` (Current: `"zq=pin= ******1234"`) | |

`V` is `"EXAMPLE-value-0123456789"`.

**Warnings of the prototype**, with `DebugAndLog.warn` replaced by a recorder:

| Raw value of `CACHE_DATA_SANITIZE_LABELS` | Message | Calls |
|-------------------------------------------|---------|------:|
| `apikey=EXAMPLE-value-0123456789,ok`, read by two calls | `CACHE_DATA_SANITIZE_LABELS: dropped 1 invalid entry at position 1. An entry must be 1 to 64 characters of A-Z, a-z, 0-9, _ or -, with at most 50 per variable. The other entries apply.` | 1 |
| `a b, ,x.y,ok` | `... dropped 2 invalid entries at positions 1, 3. ...` | 1 |
| 30 entries `bad.0` to `bad.29` | `... dropped 30 invalid entries at positions 1, 2, ..., 20 and 10 more. ...` | 1 |

**Time of one call on a 190,012-character hostile input** (`{ value: "a".repeat(190000) }`), median of 3 calls after one warm-up (Requirement 10.4):

| Setting | Time |
|---------|-----:|
| Current implementation (`src/lib/tools/utils.js` at `0edc81c`) | 157 ms |
| Prototype, both variables unset | 156 ms |
| Two words, `x-acme-auth,accountNumber` | 183 ms |
| Caps, realistic words (`x-acme-field<n>-` padded with `z` to 64) | 162 ms |
| Caps, words that share no prefix with the input (`q` x 62 plus two letters) | 172 ms |
| Caps, random 64-character words from the allowlist | 372 ms |
| Caps, words that share a long prefix with the input (`a` x 62 plus two letters) | 602 ms |
| Caps, worst set found (`a` x 64 with one `b` or `c` at position 0 to 49) | 1,843 ms |

"Caps" means 50 words of 64 characters in each variable. With the worst set, doubling the input doubles the time (24,000 to 48,000 characters: ratio 1.99; 48,000 to 96,000: 2.01; 95,000 to 190,000: 2.01).

**Per-call cost on small input**, mean of 20,000 calls:

| Input | Current | Unset | Two words | Caps |
|-------|--------:|------:|----------:|-----:|
| `{ user, token, n }` | 3.7 µs | 4.6 µs | 4.6 µs | 33.3 µs |
| An API Gateway-like event with a JSON `body` | 12.5 µs | 13.3 µs | 14.3 µs | 56.8 µs |

Compiling one `RegExp` from the source costs 1.4 µs for today's pattern source (692 characters) and 15 µs for the source at the caps (7,192 characters; the Skip test source at the caps is 6,682 characters). Parsing both variables at the caps and building the sources costs about 130 µs, once per distinct pair of Raw values.

## Findings

- **F1. `DebugAndLog.warn` is `async`.** It returns a promise and never throws synchronously (`DebugAndLog.class.js:698`). A rejected promise with no handler would be an unhandled rejection, which ends a Node.js process by default. `SanitizeLabels` attaches a rejection handler to the returned value when it is a promise, and also catches a synchronous throw, which a test mock can produce (Requirement 3.6).
- **F2. The caps bound the cost but not the constant factor.** Time stays linear in the input at the caps, as the doubling ratios above show, which is what Requirement 10 asks for. The constant factor depends on how much the words share with the input. Realistic words add a few percent. A list of 64-character words that differ in one letter, scanned against a run of that letter, made the 190,012-character call take 1,843 ms instead of 157 ms (11.7 times). PLAN.md row 15 measured +4% to +21%, with words that shared no prefix with the input. The documentation tells users to keep lists short and words specific. Lowering the caps would change locked Requirement 2, so this design keeps 50 and 64 and reports the measurement (see "Open point" at the end).
- **F3. A Custom word in `authorization` changes which tail Tail mode keeps.** Requirement 4.5 states that `Authorization` is then masked whole, scheme word included. The kept tail is then computed from the whole value instead of from the part after the scheme word. A credential shorter than 16 characters can then show up to 2 more of its own characters: `"Bearer abcdefgh"` gives `"******efgh"` instead of `"Bearer ********gh"`, and `"Bearer ab"` gives `"******* ab"`. Fewer characters of the value are printed in total, so Requirement 9.2 holds. The same happens today for a built-in word, for example `sessionAuthorization: "Bearer abcdefgh"` gives `"******efgh"`. Full mode is not affected. The documentation states it next to the over-masking note of Requirement 4.5.
- **F4. A property test reads two lines of `utils.js` as text.** `test/utils/property/sanitize-property-tests.jest.mjs` finds the lines that start with `const SANITIZE_LABEL = ` and `const SANITIZE_EXACT_LABEL = ` and reads their word groups. Both lines stay as they are.
- **F5. Each word group occurs once in the pattern source.** `(?:key|secret|token|password|passwd|pwd|passphrase|credential|cookie|session|jwt)` and `(?:pass|pin|otp)` each occur exactly once in `SANITIZE_SECRET_PATTERN_SOURCE`, which the prototype checked. Custom words are inserted just before the closing `)` of each. Removing the inserted text gives `SANITIZE_SECRET_PATTERN_SOURCE` exactly (Requirement 6.2), which the prototype also checked at the caps.
- **F6. No oracle of `0edc81c` exists, and Requirement 15.6 allows no new helper file.** `test/helpers/sanitize-0e61ccd.mjs` differs from `0edc81c` only by the raw-length check on string input (`git diff 0e61ccd 0edc81c -- src/lib/tools/utils.js`). For object input it is the Current implementation, so property P-a uses it as the reference for objects.
- **F7. `process.env` can hold a value that is not a string.** Some tests replace `process.env` with a plain object (`process.env = { ...saved }`), and a property assigned to a plain object keeps its type. The parser returns no words and no warning for a value that is not a string (Requirement 2.5).
- **F8. Jest gives each test file its own module registry but one `process.env` per worker.** `SanitizeLabels` state cannot leak between files. A Label variable left set would leak into the next file in the same worker, so every test that sets one restores it in `afterEach` (Requirement 11.8).
- **F9. `sanitize` cannot be spied on through `DebugAndLog`.** `DebugAndLog` destructures `sanitize` when it loads (the existing bridge test notes this as its F6). The DebugAndLog tests observe the logged line or the Powertools `details`, not the call.

## Architecture

```text
sanitize(obj, options)                                   src/lib/tools/utils.js
  │
  ├─ resolveSanitizeSetting()          never throws; on any error → SANITIZE_BUILT_IN_SETTING
  │    └─ SanitizeLabels.getSetting(SANITIZE_LABEL_BASE)  src/lib/utils/SanitizeLabels.class.js
  │         ├─ read process.env.CACHE_DATA_SANITIZE_LABELS and process.env.CACHE_DATA_SANITIZE_EXACT_LABELS
  │         ├─ both === remembered Raw values  → return the remembered Setting
  │         └─ otherwise
  │              ├─ parse() each Raw value              pure, linear, logs nothing
  │              ├─ buildSources()                       insert words, compile once to check
  │              ├─ remember the Raw values and the Setting
  │              └─ warnOnce() per variable              lazy require of DebugAndLog, message only
  │
  ├─ oversize string check, parse, options, stringify, oversize JSON check   (unchanged, same order)
  │
  └─ maskJsonTextNested(strObj, shouldMaskAll, setting)
       ├─ planCandidateLevels(text, setting.skipTestSource)   compiles the Skip test at the first Candidate
       └─ maskJsonText(text, shouldMaskAll, parsed, setting.patternSource)   compiles the pattern per call
```

A **Setting** is a frozen object `{ substringWords, exactWords, patternSource, skipTestSource }`. The word arrays are frozen. Only these strings and arrays are kept between calls; every `RegExp` is compiled inside the call that uses it (Requirement 6.5).

**Load order.** `utils.js` requires `SanitizeLabels.class.js` at top level. `SanitizeLabels.class.js` requires nothing at top level. It requires `../tools/DebugAndLog.class.js` only inside `warnOnce()`, which runs after both modules have loaded. `DebugAndLog.class.js` keeps its top-level `require("./utils")`. No require cycle forms whichever of `utils.js` and `DebugAndLog.class.js` loads first (Requirement 3.7).

**Re-entry.** `getSetting()` stores the Raw values and the Setting, and `warnOnce()` records the Raw value as reported, before `DebugAndLog.warn` is called. A future `DebugAndLog` that sanitized its message would find the stored Setting and the recorded value, and would neither parse again nor warn again.

## Components and interfaces

### `src/lib/utils/SanitizeLabels.class.js` (new, internal)

Not exported from `src/index.js` or `src/lib/tools/index.js`. Every method is static. Internal calls go through the class name (`SanitizeLabels.parse(...)`), so a test can spy on them.

```javascript
"use strict";

/** Environment variable whose entries are added as Substring words */
const SUBSTRING_VARIABLE = "CACHE_DATA_SANITIZE_LABELS";
/** Environment variable whose entries are added as Exact words */
const EXACT_VARIABLE = "CACHE_DATA_SANITIZE_EXACT_LABELS";
/** Most words accepted from one variable */
const MAX_WORDS = 50;
/** Longest accepted entry, in characters */
const MAX_ENTRY_LENGTH = 64;
/** Most Positions a warning lists. The rest are counted */
const MAX_LISTED_POSITIONS = 20;
// >! Allowlist. No character in it is a regular expression metacharacter outside a character class, so no
// >! accepted word can change the shape of a pattern. One anchored class with no nesting: linear, no g flag
const VALID_ENTRY = /^[A-Za-z0-9_-]{1,64}$/;
/** A Symbol never equals a Raw value, so the first call always parses */
const UNREAD = Symbol("unread");

/** Raw values of the last resolved Setting, one per variable, compared separately */
let memoSubstringRaw = UNREAD;
let memoExactRaw = UNREAD;
/** The last resolved Setting */
let memoSetting = null;
/** Raw values already reported with a warning, per variable. Kept to suppress repeats, never logged */
const warnedRawValues = new Map([[SUBSTRING_VARIABLE, new Set()], [EXACT_VARIABLE, new Set()]]);
```

#### `static parse(rawValue)`

```javascript
/**
 * Parse the Raw value of one Label variable. Pure: reads no state, logs nothing and never throws.
 *
 * Splits on ",", trims each Piece and ignores a Piece that is empty after trimming. Accepts an
 * entry of 1 to 64 characters of A-Z, a-z, 0-9, _ and -, folded to lowercase. A repeat of an
 * accepted word is ignored. At most 50 words are accepted; a new valid entry after that is
 * rejected. Any other entry is rejected. Positions are 1-based among all Pieces, empty ones included.
 *
 * @param {*} rawValue - The value in process.env, or undefined when the variable is not set
 * @returns {{words: Array.<string>, rejectedCount: number, rejectedPositions: Array.<number>}} Accepted
 *   words in order, the number of rejected entries, and the Positions of the first 20 of them
 * @example
 * SanitizeLabels.parse("a b, ,x.y,ok");
 * // { words: ["ok"], rejectedCount: 2, rejectedPositions: [1, 3] }
 */
static parse(rawValue) {
	const words = [];
	const rejectedPositions = [];
	let rejectedCount = 0;
	if (typeof rawValue !== "string") { return { words, rejectedCount, rejectedPositions }; }
	const seen = new Set();
	// >! One left-to-right pass: indexOf() finds each comma once, and each Piece is sliced, trimmed and
	// >! tested once. No array of all Pieces is built, so a long value costs time linear in its length
	let start = 0;
	let position = 0;
	while (start <= rawValue.length) {
		let end = rawValue.indexOf(",", start);
		if (end === -1) { end = rawValue.length; }
		position++;
		const entry = rawValue.slice(start, end).trim();
		start = end + 1;
		if (entry === "") { continue; }
		let isAccepted = false;
		if (entry.length <= MAX_ENTRY_LENGTH && VALID_ENTRY.test(entry)) {
			const word = entry.toLowerCase();
			if (seen.has(word)) { continue; }
			if (words.length < MAX_WORDS) {
				seen.add(word);
				words.push(word);
				isAccepted = true;
			}
		}
		if (!isAccepted) {
			rejectedCount++;
			if (rejectedPositions.length < MAX_LISTED_POSITIONS) { rejectedPositions.push(position); }
		}
	}
	return { words, rejectedCount, rejectedPositions };
}
```

The length check runs before the regular expression, so an entry longer than 64 characters is never tested.

#### `static escapeWord(word)`, `static insertWords(source, group, words)`, `static buildSources(base, substringWords, exactWords)`

```javascript
/**
 * Escape a word for use as a literal in a regular expression. A no-op on an accepted word.
 *
 * @param {string} word - Word to escape
 * @returns {string} The word with each of . * + ? ^ $ { } ( ) | [ ] \ preceded by a backslash
 * @example
 * SanitizeLabels.escapeWord("x-acme-auth"); // "x-acme-auth"
 * SanitizeLabels.escapeWord("a.b");         // "a\\.b"
 */
static escapeWord(word) {
	// >! Second guard after the allowlist. A regex literal in a function body is a new object on each call
	return word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Insert words, escaped, just before the closing ")" of a word group that occurs exactly once in source.
 *
 * @param {string} source - Pattern source
 * @param {string} group - The word group as written in source, such as "(?:pass|pin|otp)"
 * @param {Array.<string>} words - Words to add. None leaves source as it is
 * @returns {string} source with "|word|word..." inserted into the group
 * @throws {Error} "Word group not found exactly once", when group occurs zero or several times in source
 * @example
 * SanitizeLabels.insertWords("x(?:pass|pin|otp)y", "(?:pass|pin|otp)", ["acct"]);
 * // "x(?:pass|pin|otp|acct)y"
 */
static insertWords(source, group, words) {
	if (words.length === 0) { return source; }
	const at = source.indexOf(group);
	if (at === -1 || source.indexOf(group, at + 1) !== -1) {
		// >! Fixed text. No Raw value, entry or source text goes into an error
		throw new Error("Word group not found exactly once");
	}
	const close = at + group.length - 1;
	return source.slice(0, close) + "|" + words.map((word) => SanitizeLabels.escapeWord(word)).join("|") + source.slice(close);
}

/**
 * Build the pattern source and the Skip test source of a Setting from the built-in sources.
 *
 * @param {{patternSource: string, patternFlags: string, substringGroup: string, exactGroup: string, skipTestSource: string}} base -
 *   Built-in sources and word groups from utils.js
 * @param {Array.<string>} substringWords - Custom substring words
 * @param {Array.<string>} exactWords - Custom exact words
 * @returns {{patternSource: string, skipTestSource: string}} The two sources. With no words, base.patternSource and base.skipTestSource
 * @throws {Error} When a word group is not found exactly once, or a built source does not compile
 * @example
 * const { patternSource } = SanitizeLabels.buildSources(base, ["x-acme-auth"], ["acct"]);
 */
static buildSources(base, substringWords, exactWords) {
	// Each group occurs once and neither contains the other, so the order of the two inserts does not matter
	let patternSource = SanitizeLabels.insertWords(base.patternSource, base.exactGroup, exactWords);
	patternSource = SanitizeLabels.insertWords(patternSource, base.substringGroup, substringWords);
	const allWords = substringWords.concat(exactWords);
	const skipTestSource = (allWords.length === 0)
		? base.skipTestSource
		: base.skipTestSource + "|" + allWords.map((word) => SanitizeLabels.escapeWord(word)).join("|");
	// >! Compile once here so a source that does not compile falls back to the built-in Setting
	// >! instead of reaching maskJsonText(). The objects are discarded; only the strings are kept
	new RegExp(patternSource, base.patternFlags);
	new RegExp(skipTestSource, "i");
	return { patternSource, skipTestSource };
}
```

Insertion keeps the Substring label's `{0,256}` bounds, the Exact label lookbehind, the value rules, the Authorization-family rule, the URL rule and the flags exactly as they are, and adds no quantifier (Requirement 6.1). The Authorization-family rule and the URL rule contain neither word group, so custom words cannot reach them.

#### `static formatWarning(variableName, rejectedCount, rejectedPositions)` and `static warnOnce(variableName, rawValue, parsed)`

```javascript
/**
 * Text of the warning for rejected entries. Holds the variable name, the count and the Positions only.
 *
 * @param {string} variableName - CACHE_DATA_SANITIZE_LABELS or CACHE_DATA_SANITIZE_EXACT_LABELS
 * @param {number} rejectedCount - Number of rejected entries, 1 or more
 * @param {Array.<number>} rejectedPositions - Positions of the first 20 rejected entries
 * @returns {string} The warning message
 * @example
 * SanitizeLabels.formatWarning("CACHE_DATA_SANITIZE_LABELS", 2, [1, 3]);
 * // "CACHE_DATA_SANITIZE_LABELS: dropped 2 invalid entries at positions 1, 3. An entry must be ..."
 */
static formatWarning(variableName, rejectedCount, rejectedPositions) {
	const noun = (rejectedCount === 1) ? "entry" : "entries";
	const where = (rejectedPositions.length === 1) ? "position" : "positions";
	const more = rejectedCount - rejectedPositions.length;
	const rest = (more > 0) ? ` and ${more} more` : "";
	// >! No entry text and no part of the Raw value: an entry can be a secret pasted by mistake
	return `${variableName}: dropped ${rejectedCount} invalid ${noun} at ${where} ${rejectedPositions.join(", ")}${rest}. `
		+ "An entry must be 1 to 64 characters of A-Z, a-z, 0-9, _ or -, with at most 50 per variable. The other entries apply.";
}

/**
 * Log one DebugAndLog.warn line for a variable and Raw value with rejected entries, once per process.
 * Never throws, and never leaves a rejected promise unhandled.
 *
 * @param {string} variableName - Name of the variable
 * @param {*} rawValue - Its Raw value
 * @param {{rejectedCount: number, rejectedPositions: Array.<number>}} parsed - Result of parse()
 * @returns {void}
 * @example
 * SanitizeLabels.warnOnce("CACHE_DATA_SANITIZE_LABELS", "a.b", SanitizeLabels.parse("a.b"));
 */
static warnOnce(variableName, rawValue, parsed) {
	if (parsed.rejectedCount === 0) { return; }
	const warned = warnedRawValues.get(variableName);
	if (warned.has(rawValue)) { return; }
	// >! Recorded before the call, so a re-entrant sanitize() cannot warn twice
	warned.add(rawValue);
	try {
		// >! Lazy require: DebugAndLog requires ./utils, which requires this file, so a top-level require would form a cycle
		const DebugAndLog = require("../tools/DebugAndLog.class.js");
		// >! Message only, no object argument, so the warning does not call sanitize()
		const pending = DebugAndLog.warn(SanitizeLabels.formatWarning(variableName, parsed.rejectedCount, parsed.rejectedPositions));
		// >! warn() is async (F1). A rejection must not become an unhandled rejection
		if (pending !== null && typeof pending === "object" && typeof pending.then === "function") {
			pending.then(undefined, () => {});
		}
	} catch {
		// >! Swallowed and not logged. Masking goes on as if the warning had been written (Requirement 3.6)
	}
}
```

The fixed text of the message contains none of `EXAMPLE`, `apikey` and `ok` in any letter case, so the unit test of Requirement 3.4 can assert both an exact message and the absence of those strings.

#### `static getSetting(base)`

```javascript
/**
 * Resolve the Setting for one sanitize() call from the two Label variables.
 *
 * Reads both variables on every call. When each Raw value is strictly equal to the remembered Raw
 * value of the same variable, returns the remembered Setting without parsing or building. Otherwise
 * parses both, builds the sources, remembers them, and warns once per variable and Raw value that
 * has rejected entries. When the sources cannot be built, the Setting holds no Custom word.
 *
 * @param {{patternSource: string, patternFlags: string, substringGroup: string, exactGroup: string, skipTestSource: string}} base -
 *   Built-in sources and word groups from utils.js. The same object on every call
 * @returns {{substringWords: Array.<string>, exactWords: Array.<string>, patternSource: string, skipTestSource: string}} Frozen Setting
 * @example
 * process.env.CACHE_DATA_SANITIZE_EXACT_LABELS = "acct";
 * const setting = SanitizeLabels.getSetting(base);
 * // setting.exactWords is ["acct"]
 */
static getSetting(base) {
	const substringRaw = process.env[SUBSTRING_VARIABLE];
	const exactRaw = process.env[EXACT_VARIABLE];
	// >! Each Raw value is compared with its own remembered value. A concatenation of the two is never
	// >! compared, so a value moved from one variable to the other is always parsed again
	if (memoSetting !== null && substringRaw === memoSubstringRaw && exactRaw === memoExactRaw) {
		return memoSetting;
	}
	const substring = SanitizeLabels.parse(substringRaw);
	const exact = SanitizeLabels.parse(exactRaw);
	let setting;
	try {
		const sources = SanitizeLabels.buildSources(base, substring.words, exact.words);
		setting = Object.freeze({
			substringWords: Object.freeze(substring.words),
			exactWords: Object.freeze(exact.words),
			patternSource: sources.patternSource,
			skipTestSource: sources.skipTestSource
		});
	} catch {
		// >! Fail safe: every built-in word, no Custom word. Not logged
		setting = Object.freeze({
			substringWords: Object.freeze([]),
			exactWords: Object.freeze([]),
			patternSource: base.patternSource,
			skipTestSource: base.skipTestSource
		});
	}
	memoSubstringRaw = substringRaw;
	memoExactRaw = exactRaw;
	memoSetting = setting;
	SanitizeLabels.warnOnce(SUBSTRING_VARIABLE, substringRaw, substring);
	SanitizeLabels.warnOnce(EXACT_VARIABLE, exactRaw, exact);
	return setting;
}
```

The memo holds one Setting (Requirement 1.6). When the Raw values go from A to B and back to A, A is parsed again but not reported again.

#### `static resetForTesting()`

```javascript
/**
 * Forget the remembered Setting and the reported Raw values.
 * WARNING: This method is for testing only and should NEVER be used in production code.
 *
 * @private
 * @returns {void}
 * @example
 * afterEach(() => { SanitizeLabels.resetForTesting(); });
 */
static resetForTesting() {
	memoSubstringRaw = UNREAD;
	memoExactRaw = UNREAD;
	memoSetting = null;
	for (const warned of warnedRawValues.values()) { warned.clear(); }
}
```

The class JSDoc marks the class `@private`, describes the two variables and the Setting, and has an `@example` that calls `parse()`. The file ends with `module.exports = SanitizeLabels;`.

### `src/lib/tools/utils.js` (changed)

Edits, by text, in file order:

1. After `const DataHasher = require("../utils/DataHasher.class.js");` add `const SanitizeLabels = require("../utils/SanitizeLabels.class.js");`.
2. `SANITIZE_LABEL`, `SANITIZE_EXACT_LABEL`, `SANITIZE_SECRET_PATTERN_SOURCE`, `SANITIZE_SECRET_PATTERN_FLAGS` and `SANITIZE_WORD_LIST_GROUP` do not change (F4, Requirement 6.3).
3. `SANITIZE_SKIP_TEST_PATTERN` becomes a source string. The joined parts are unchanged, so the string equals the source of today's pattern. In the comment above it, the line `// >! position is read a bounded number of times. No g or y flag, so test() keeps no lastIndex state between calls` becomes `// >! position is read a bounded number of times. Compiled per call with the i flag only, from the Setting of the call`.

   ```javascript
   const SANITIZE_SKIP_TEST_SOURCE = [
   	String.raw`\\`,
   	"://",
   	"authorization",
   	String.raw`[\uD800-\uDBFF](?![\uDC00-\uDFFF])`,
   	String.raw`(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]`,
   	SANITIZE_WORD_LIST_GROUP.exec(SANITIZE_LABEL)[1],
   	SANITIZE_WORD_LIST_GROUP.exec(SANITIZE_EXACT_LABEL)[1]
   ].join("|");
   ```

4. Directly after it:

   ```javascript
   // Built-in sources and the two word groups that SanitizeLabels inserts Custom words into.
   // >! Custom words never go into SANITIZE_LABEL or SANITIZE_EXACT_LABEL, whose text the Skip test reads
   const SANITIZE_LABEL_BASE = Object.freeze({
   	patternSource: SANITIZE_SECRET_PATTERN_SOURCE,
   	patternFlags: SANITIZE_SECRET_PATTERN_FLAGS,
   	substringGroup: "(?:" + SANITIZE_WORD_LIST_GROUP.exec(SANITIZE_LABEL)[1] + ")",
   	exactGroup: "(?:" + SANITIZE_WORD_LIST_GROUP.exec(SANITIZE_EXACT_LABEL)[1] + ")",
   	skipTestSource: SANITIZE_SKIP_TEST_SOURCE
   });
   // Setting with every built-in word and no Custom word
   const SANITIZE_BUILT_IN_SETTING = Object.freeze({
   	substringWords: Object.freeze([]),
   	exactWords: Object.freeze([]),
   	patternSource: SANITIZE_SECRET_PATTERN_SOURCE,
   	skipTestSource: SANITIZE_SKIP_TEST_SOURCE
   });
   ```

5. Before `maskJsonText`, add:

   ```javascript
   /**
    * Setting of one sanitize() call, from CACHE_DATA_SANITIZE_LABELS and CACHE_DATA_SANITIZE_EXACT_LABELS.
    *
    * @private
    * @returns {{substringWords: Array.<string>, exactWords: Array.<string>, patternSource: string, skipTestSource: string}} The Setting
    */
   const resolveSanitizeSetting = function () {
   	try {
   		return SanitizeLabels.getSetting(SANITIZE_LABEL_BASE);
   	} catch {
   		// >! Fail safe: built-in words only. Nothing is logged, thrown or returned, because an error could quote a Raw value
   		return SANITIZE_BUILT_IN_SETTING;
   	}
   };
   ```

6. `maskJsonText(text, shouldMaskAll, parsed = [])` becomes `maskJsonText(text, shouldMaskAll, parsed, patternSource)`, and its first line compiles `new RegExp(patternSource, SANITIZE_SECRET_PATTERN_FLAGS)`. JSDoc gains `@param {string} patternSource - Pattern source of the Setting of the call`, and `parsed` loses its default.
7. `passesSkipTest(decodedText)` becomes `passesSkipTest(decodedText, skipTestPattern)` and returns `!skipTestPattern.test(decodedText)`. JSDoc gains `@param {RegExp} skipTestPattern - Skip test of the call, compiled with the i flag`, and the description says "the words of the Setting" instead of "the Substring words, Exact words".
8. `planCandidateLevels(text)` becomes `planCandidateLevels(text, skipTestSource)`. It declares `let skipTestPattern = null;` with the other locals, and just before the `passesSkipTest` call adds `if (skipTestPattern === null) { skipTestPattern = new RegExp(skipTestSource, "i"); }`. The call becomes `passesSkipTest(decoded, skipTestPattern)`. A call with no Candidate compiles no Skip test (15 µs at the caps).
9. `maskJsonTextNested(text, shouldMaskAll)` becomes `maskJsonTextNested(text, shouldMaskAll, setting)`. It passes `setting.skipTestSource` to `planCandidateLevels` and `setting.patternSource` to all three `maskJsonText` calls, including the fallback in its outer `catch`, which becomes `maskJsonText(text, shouldMaskAll, [], setting.patternSource)`.
10. `sanitize()`: the first two statements become

    ```javascript
    	// >! Read the label variables on every call, before any check. resolveSanitizeSetting() never throws
    	const setting = resolveSanitizeSetting();
    ```

    and `return JSON.parse(maskJsonTextNested(strObj, shouldMaskAll));` becomes `return JSON.parse(maskJsonTextNested(strObj, shouldMaskAll, setting));`. The checks, their order, the `options` read, the parse, the stringify and the `catch` block do not change (Requirement 6.6).
11. `module.exports` does not change.

### JSDoc of `sanitize()` in `src/lib/tools/utils.js` (changed)

A new paragraph goes after the JSON-in-string paragraph (which ends "...so its whitespace and escape forms can change.") and before "By default each value keeps its last few characters":

```text
 * An application can add its own labels with two environment variables,
 * which sanitize() reads on every call. `CACHE_DATA_SANITIZE_LABELS` adds
 * words that are matched anywhere in a label, as `key` is, and
 * `CACHE_DATA_SANITIZE_EXACT_LABELS` adds words that are matched only as
 * the whole label, as `pin` is. Each holds a comma-separated list, such as
 * `x-acme-auth,accountNumber`. An entry must be 1 to 64 characters of
 * `A-Z`, `a-z`, `0-9`, `_` and `-`. It is folded to lowercase, and at most
 * 50 entries are used per variable. An invalid entry is dropped and the
 * other entries still apply. One `DebugAndLog.warn` line per variable and
 * value gives the positions of the dropped entries, never their text. A
 * value under an added label is masked by the same rules and in the same
 * mode as under a built-in label. When both variables are unset or empty,
 * the output is unchanged. The mode is chosen by `options.shouldMaskAll`,
 * not by the environment.
```

No `@param`, `@returns` or `@example` changes (Requirement 12.1). No `@example` sets `process.env`, because the JSDoc examples are copied into docs and a stray assignment would leak into the reader's code.

### `types/lib/tools/index.d.ts` comment (changed)

The same paragraph goes in the same place of the comment above `export function sanitize(`. The declaration line does not change (Requirement 12.2).

## Behavior by input

| Raw values | Setting | Warning |
|------------|---------|---------|
| Both unset, `""`, or only whitespace and commas | Built-in, today's two sources | None |
| Not a string (F7) | Built-in | None |
| Valid entries only | Words added | None |
| Valid and invalid entries | Valid words added, invalid dropped | One per variable and Raw value |
| Only invalid entries | Built-in | One per variable and Raw value |
| More than 50 new valid entries | First 50 added | One, naming the Positions from the 51st |
| A duplicate after case folding | Counted once | None for the duplicate |
| A word equal to or containing a built-in word | Added; output unchanged | None |
| `buildSources()` throws, or `getSetting()` throws | Built-in | Only the rejected-entry warning, if any |
| `DebugAndLog.warn` throws or rejects | Unchanged | Swallowed |

## Error handling

- `parse()`, `escapeWord()` and `formatWarning()` cannot throw for any input `getSetting()` passes them.
- `buildSources()` throws only `Error("Word group not found exactly once")` or a `SyntaxError` from compiling a source. `getSetting()` catches both and uses the built-in Setting.
- `warnOnce()` catches a throwing `require`, a throwing `warn` and a rejected promise.
- `resolveSanitizeSetting()` catches anything else, including a `process.env` that throws on read, and returns `SANITIZE_BUILT_IN_SETTING`.
- No error text is logged, returned or thrown by this feature. The only output is the warning (Requirements 3.6.2 and 9.4).
- `sanitize()` keeps its own `try`/`catch`. The Setting cannot cause `{ message: "Error sanitizing object" }`, because it is resolved outside that `try` and is always a valid Setting.

## Correctness properties

All properties run with `numRuns: 100`, take no `seed` option, and run in both modes. `V` is a made-up value.

- **P-a, no-op Setting (Requirements 2.5, 3.1, 8.2).** For each Label variable drawn from {unset, `""`, whitespace and commas only, only Rejected entries}, and any input object, `sanitize(input, mode)` deep-equals the result with both variables deleted. For object input it also deep-equals `sanitize0e61ccd(input, mode)`, which is the Current implementation for objects (F6).
- **P-b, no more is printed on Member-only input (Requirement 9.2).** For any accepted Setting and any Member-only input, each leaf of the output shows no more characters than the same leaf without the Setting. A string leaf shows its characters that are not `*`; a number leaf shows its digits that are not `9`. Values are drawn without `*`, and numbers from the digits 1 to 8, so the count is exact.
- **P-c, a Custom substring word behaves as `key` (Requirement 4.2).** With `CACHE_DATA_SANITIZE_LABELS` set to a word W, the output under the name `prefix + W' + suffix` equals the output under `prefix + "key" + suffix`, apart from the name, for a member string, a member number, a Bare pair and a Secret array. W' is W in a random letter case. A neighbor member is unchanged in both.
- **P-d, a Custom exact word behaves as `key` (Requirement 5.2).** With `CACHE_DATA_SANITIZE_EXACT_LABELS` set to W, the output under W in a random letter case equals the output under `key`, apart from the name, for members and Bare pairs.
- **P-e, an Exact word matches only the whole label (Requirements 5.3 and 5.4).** With `CACHE_DATA_SANITIZE_EXACT_LABELS` set to W drawn from `[bfgmqvx]{2,12}`, a member or Bare pair named W with a prefix, a suffix or both drawn from `[0-9_-]{1,4}` is left unchanged.

Premise tests, one per lemma (Requirement 11.7):

- **G1.** Every `validWord` draw matches `^[A-Za-z0-9_-]{2,64}$`, holds two adjacent letters, and `parse()` returns it lowercased as its only word. With the `neighborKey` premise (no two adjacent letters), no `validWord` can occur in a `neighborKey`.
- **G2.** Every `rejectedEntry` draw is non-empty after `trim()`, holds no `,`, and does not match `^[A-Za-z0-9_-]{1,64}$` after `trim()`.
- **G3.** No Built-in word and not `authorization` contains any of `b f g m q v x`. Each of them is made of letters only (existing premise), so none can occur in a string over `[bfgmqvx0-9_-]`. The words are read from the `SANITIZE_LABEL` and `SANITIZE_EXACT_LABEL` lines of `utils.js`, as the existing premise test does.
- **G4.** No `neighborKey` draw holds two adjacent letters (the copy in the new file).

## Testing strategy

Common rules for every new or changed test:

- Import `describe`, `it`, `expect`, `jest`, `beforeEach` and `afterEach` from `@jest/globals`.
- Load the class with `const SanitizeLabels = (await import("../../src/lib/utils/SanitizeLabels.class.js")).default;` (path relative to the file), and `sanitize` from `src/lib/tools/index.js`.
- `beforeEach` saves the two Raw values and deletes both variables. In Files A to C it also spies on `DebugAndLog.warn` with an empty implementation, unless the test inspects that spy. Files E and F do not mock `DebugAndLog.warn`, because it is one of the writers they test, and they set no invalid entry. `afterEach` sets each saved value back or deletes the variable when it was unset, and calls `jest.restoreAllMocks()`. Files A to C also call `SanitizeLabels.resetForTesting()` (Requirement 11.8).
- Set a Label variable with `process.env[NAME] = value` and never replace `process.env`.
- No child process, no `npm test`, no AWS call, no `seed` option and no `.filter()` on an asserted predicate (Requirement 11.9). Values are made up (`EXAMPLE-...`).

### File A: `test/utils/sanitize-labels-parser-unit-tests.jest.mjs` (new)

Header comment: purpose, setup, teardown, related tests, and F1 and F7 as known constraints.

`parse()`:

| Input | Expected |
|-------|----------|
| `undefined`, `""`, `"   "`, `" , ,, "`, `123`, `null`, `{}` | no words, `rejectedCount: 0` |
| `"x-acme-auth,accountNumber"` | `["x-acme-auth", "accountnumber"]` |
| `" a1 , b_2 ,"` (trailing comma) | `["a1", "b_2"]`, no rejection |
| `"AccountNumber,accountnumber,ACCOUNTNUMBER"` | `["accountnumber"]`, no rejection |
| `"a".repeat(64)` / `"a".repeat(65)` | accepted / rejected at Position 1 |
| 50 distinct words, then a 51st | 50 words; Position 51 rejected |
| 50 distinct words, then a repeat of the first | 50 words, no rejection |
| `"ab,x.y,cd"` | `["ab", "cd"]`, Position 2 rejected; Rejected entries do not count toward the 50 |
| Each rejected character of Requirement 2.6 inside `"ab" + c + "cd"`: space, `.`, `*`, `?`, `\`, `/`, `(`, `)`, `[`, `{`, `\|`, `=`, `:`, `"`, `\n`, `\u0000`, `é`, `中` | rejected |
| `a.b`, `(a\|b)`, `[a-z]`, `.*`, `(?<=x)` | one rejected entry each, at Position 1 |
| `a{1,99999}` | it holds a comma, so two Pieces, `a{1` and `99999}`, both rejected: `rejectedPositions: [1, 2]` |
| `"a b, ,x.y,ok"` (Requirement 3.8) | `["ok"]`, `rejectedCount: 2`, `rejectedPositions: [1, 3]` |
| `"key,mykey"` | `["key", "mykey"]` (Requirement 2.9) |
| 30 invalid entries | `rejectedCount: 30`, 20 Positions listed |

Plus: `parse()` logs nothing (spies on `DebugAndLog.warn` and the `console` methods see no call) and never throws, for each input above, and for a 200,000-character string of commas and for a 200,000-character entry.

`escapeWord()`: identity on every word of `^[a-z0-9_-]{1,64}$` in the table; `new RegExp(escapeWord(s)).test(s)` is true and matches only `s` for each metacharacter string above.

`formatWarning()` and `warnOnce()`:

- The Raw value `apikey=EXAMPLE-value-0123456789,ok` gives exactly the message in "Pre-design measurements", which contains none of `EXAMPLE`, `apikey` and `ok` in any letter case (Requirement 3.4).
- Calling `sanitize()` five times with the same invalid Raw value gives one `warn` call. A changed Raw value gives a second call. Going back to the first gives no third. Each call has one argument, a string (Requirements 3.2 and 3.5).
- Invalid entries in both variables give one call per variable, each naming its own variable (Requirement 2.8).
- 30 invalid entries: the message lists Positions 1 to 20 and says `and 10 more` (Requirement 3.3).
- `warn` mocked to throw synchronously: `sanitize()` returns the masked object, does not throw, and no `console` method is called (Requirement 3.6).
- `warn` mocked to return a thenable `{ then: jest.fn() }`: `then` is called once, with a function as its second argument. Calling that function with `new Error("x")` returns without throwing, and no `console` method is called (F1). A `process.on("unhandledRejection")` listener is not used: measured on Jest 30.5.2 in this repository, it does not see a rejection that has no handler, so such a test would pass without the handler.
- Load order (Requirement 3.7): with `createRequire(import.meta.url)`, delete the `require.cache` entries of `utils.js`, `DebugAndLog.class.js` and `SanitizeLabels.class.js`, then require `utils.js` first, then `DebugAndLog.class.js`; spy on that `DebugAndLog.warn`; call that `sanitize()` with an invalid Raw value; expect one `warn` call and a masked result. Repeat with `DebugAndLog.class.js` required first. Delete the three cache entries again in `afterEach`. This loads real modules in Node's own cache, which Jest's registry does not use, and starts no process.

`getSetting()` (Requirement 1.6, 10.5):

- Spy on `SanitizeLabels.parse` and `SanitizeLabels.buildSources` with pass-through. Five `sanitize()` calls with unchanged Raw values: `parse` called twice and `buildSources` once in total.
- Strict, separate comparison (Requirement 1.6.1 and 1.6.2): Substring `"ab,cd"` with Exact unset, then Substring `"ab"` with Exact `"cd"`, then Substring unset with Exact `"ab,cd"`. Each change parses again, and the resulting `substringWords` and `exactWords` follow the variables, not their concatenation.
- `buildSources` mocked to throw: `sanitize({ "x-acme-auth": V, token: V })` masks `token` and leaves `x-acme-auth`, does not throw, and does not return the error object (Requirement 3.6.1).
- `getSetting` mocked to throw: the same result.

### File B: `test/utils/sanitize-custom-labels-unit-tests.jest.mjs` (new)

`SanitizeLabels` is loaded with `await import(...).catch(() => null)`, and the reset helper does nothing when it is `null`. Run before the code change, every behavior test then fails on its assertion instead of the whole file failing at import (Requirement 11.10).

- **Requirement 4.** Every row of the Substring table in "Pre-design measurements", in both modes. A prefix and a suffix: `myx-acme-auth2` masked. `{ user: "jane", region: "us-east-1" }` unchanged.
- **Requirement 4.5.** Substring `auth`: `{ Authorization: "Bearer abcdefgh" }` gives `"******efgh"` in Tail mode and `"**********"` in Full mode.
- **Requirement 5.** Every Exact row of the table, both modes, including `pin,pins`. Boundaries (Requirement 5.3): `{ note: "line\nacct=EXAMPLE-value-0123456789" }` gives `"line\nacct=******6789"` (a Label character that ends a `\n` escape); the JSON string `'"acct=EXAMPLE-value-0123456789"'` gives `"acct=******6789"`; the plain string `"acct=EXAMPLE-value-0123456789"` gives `{ value: "acct=******6789" }`.
- **Requirement 7.** Both `body` rows, and the `body` row with no Setting (unchanged). Budget (Requirement 7.4 and case (c) of Requirement 9.3): with Substring `accountNumber`, `{ items }` where `items` is 1,001 copies of `JSON.stringify({ accountNumber: V })` followed by `JSON.stringify({ token: "EXAMPLE-token-0123456789" })` (51,105 characters of JSON text). Items 0 to 999 are masked, item 1,000 and the `token` item stay as they were. With both variables deleted, the `token` item is masked (`{"token":"******6789"}`), because the `accountNumber` strings then fail no Skip test and use no budget.
- **Requirement 2.9.** Substring `key,mykey,Password` with Exact `pin,key`: the output of the table row equals the output with both variables deleted.
- **Requirement 1.2.** Set a Raw value, call, change it, call: the second call uses the new words.
- **Requirement 6.2, 6.4 and 11.4.** Spy on `SanitizeLabels.getSetting` with pass-through, call `sanitize({})`, read `base` from the first call's argument and the Setting from its result:
  - With both variables unset: `setting.patternSource === base.patternSource` and `setting.skipTestSource === base.skipTestSource`. `base.substringGroup` is `"(?:key|secret|token|password|passwd|pwd|passphrase|credential|cookie|session|jwt)"` and `base.exactGroup` is `"(?:pass|pin|otp)"`. `base.skipTestSource` equals the seven parts of step 3 joined by `|`, which the test writes out as literals, so a change to today's Skip test source fails it.
  - At the caps (the 50 + 50 words of File D): removing `"|" + substringWords.join("|")` before the `)` of the substring group and `"|" + exactWords.join("|")` before the `)` of the exact group gives `base.patternSource` exactly. The Skip test source equals `base.skipTestSource + "|" + all words joined by "|"`.
  - For each single word `w` in `["a", "key", "x-acme-auth", "acct2"]` in either variable, the built `patternSource` differs from `base.patternSource`.
  - `x-acme-auth` and `acct2` in both variables do not stop `utils.js` from loading: the call returns a masked object (Requirement 6.3).
- **Requirement 8.1.** A value under a Custom word is masked as a Literal rule says: `{ acct: "null" }` and `{ acct: "" }` unchanged; `{ acct: true }` unchanged.

### File C: `test/utils/property/sanitize-custom-labels-property-tests.jest.mjs` (new)

Header comment: P-a to P-e, G1 to G4, the requirements they validate, why every generator is safe by construction, and the `FC_SEED` hook. Each `it()` that runs a property passes a 60,000 ms timeout. `SanitizeLabels` is loaded as in File B, with `.catch(() => null)`, and the `parse()` part of G1 asserts it is not `null` first.

Generators:

```javascript
const LETTER = fc.constantFrom(..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ");
// Allowlist, length 2 to 64, with two adjacent letters (G1). Safe by construction, no filter
const validWord = fc.tuple(
	fc.stringMatching(/^[A-Za-z0-9_-]{0,31}$/),
	LETTER,
	LETTER,
	fc.stringMatching(/^[A-Za-z0-9_-]{0,31}$/)
).map(([before, first, second, after]) => before + first + second + after);
// One character outside the allowlist, never whitespace and never ",", inside an entry (G2)
const BAD_CHAR = fc.constantFrom(".", "*", "?", "\\", "/", "(", ")", "[", "{", "|", "=", ":", "\"", "\u0000", "\u00e9", "\u4e2d");
const rejectedEntry = fc.oneof(
	fc.tuple(fc.stringMatching(/^[A-Za-z0-9_-]{1,10}$/), BAD_CHAR, fc.stringMatching(/^[A-Za-z0-9_-]{0,10}$/))
		.map(([before, bad, after]) => before + bad + after),
	fc.stringMatching(/^[A-Za-z0-9_-]{65,80}$/)
);
// Raw values that must leave the output unchanged (P-a). undefined means "delete the variable"
const noOpRaw = fc.oneof(
	fc.constant(undefined),
	fc.constant(""),
	fc.stringMatching(/^[ ,\t]{1,10}$/),
	fc.array(rejectedEntry, { minLength: 1, maxLength: 5 }).map((entries) => entries.join(","))
);
// Exact words for P-e: letters that occur in no Built-in word and not in "authorization" (G3)
const exactOnlyWord = fc.stringMatching(/^[bfgmqvx]{2,12}$/);
const affix = fc.stringMatching(/^[0-9_-]{1,4}$/);
// Values that cannot hold a label, a pair or a URL
const plainValue = fc.stringMatching(/^[bfgmqvx0-9 ._-]{1,20}$/);
const bareValue = fc.stringMatching(/^[0-9!#$%'()+,.\/;<>?@\[\]^_{|}~-]{1,20}$/);
```

`neighborKey` is copied from `test/utils/property/sanitize-property-tests.jest.mjs` with its comment. `memberValue` and `anyChar` are copied from the same file for P-c member values, which may hold any character because the Setting is the same in both runs.

P-b draws its Setting with `fc.tuple(fc.array(validWord, { maxLength: 5 }), fc.array(validWord, { maxLength: 5 }))` and then, with `.chain()`, a `fc.dictionary` whose keys are drawn from `neighborKey`, the Built-in words, `"Authorization"`, `"x-authorization"` and `prefix + word + suffix` for words of the drawn Setting, and whose values are drawn from strings over `[A-Za-z0-9 ._~!#%-]` (no `*`, `=`, `:`, `"`, `\`), numbers built from `[1-8]{1,12}`, arrays of those, `"Bearer "` plus such a string, and one nested `fc.dictionary` of the same leaves. That input is Member-only by construction.

P-c and P-d compare the two outputs after replacing the name: for members, the value under the name; for Bare pairs, the text after the label. P-c and P-d use `fc.mixedCase(fc.constant(word))` for the case variant. The prefix and suffix of P-c are drawn from `^[a-z0-9_-]{0,8}$`. The lead of a Bare pair is drawn from `["", "?", "&", " ", "."]` and the tail from `["", "&b=2", " next"]`.

`DebugAndLog.warn` is mocked to do nothing in this file, because P-a draws rejected entries.

### File D: `test/utils/sanitize-performance-tests.jest.mjs` (changed)

The existing `cases` array, its `describe` and its header text stay as they are (Requirement 10.1). The header gains one paragraph naming this spec and the six new cases. A new `describe("sanitize() time grows linearly with input size, with both label variables at the caps", ...)` follows it:

```javascript
const CAP_TAGS = "bcdefghijklmnopqrstuvwxyz";
const capTag = (i) => CAP_TAGS[Math.floor(i / 25)] + CAP_TAGS[i % 25];
// 50 distinct words of 64 label characters each. They share a long prefix with the "a" runs below, which
// is a costly pairing for the scan (design.md F2), so the ratio is measured where it matters
const CAP_SUBSTRING_WORDS = Array.from({ length: 50 }, (_, i) => "a".repeat(62) + capTag(i));
const CAP_EXACT_WORDS = Array.from({ length: 50 }, (_, i) => "a".repeat(61) + "x" + capTag(i));
const W = CAP_SUBSTRING_WORDS[0];
const E = CAP_EXACT_WORDS[0];
const capCases = [
	["a long run of label characters", (k) => ({ value: "a".repeat(k) }), 45000, 90000],
	["a custom word minus its last character, repeated", (k) => ({ value: W.slice(0, 63).repeat(k) }), 1400, 2800],
	["& + custom word + =, repeated", (k) => ({ value: ("&" + W + "=").repeat(k) }), 1400, 2800],
	["250 label characters before a custom word, repeated", (k) => ({ value: ("a".repeat(250) + W + " ").repeat(k) }), 300, 600],
	["a custom exact word then a label character, repeated", (k) => ({ value: (E + "b").repeat(k) }), 1400, 2800],
	["many JSON strings that each hold a custom word", (k) => ({ items: Array.from({ length: k }, () => "{\"" + W + "\":1}") }), 450, 900]
];
```

`beforeEach` saves both Raw values and sets `CACHE_DATA_SANITIZE_LABELS` to `CAP_SUBSTRING_WORDS.join(",")` and `CACHE_DATA_SANITIZE_EXACT_LABELS` to `CAP_EXACT_WORDS.join(",")`. `afterEach` restores or deletes them. The `it.each` body is the existing one: assert both inputs under 200,000 characters of JSON text, then the ratio under `MAX_RATIO`. Measured on the prototype: ratios 1.99 to 2.02; the largest input is 189,012 characters; the six cases take about 9 s together.

### File E: `test/logging/debug-and-log-sanitize-integration-tests.jest.mjs` (changed)

The existing tests stay. A new `describe("DebugAndLog with a custom label", ...)` saves and restores the two Label variables in its own `beforeEach` and `afterEach`, in addition to the file's existing environment handling, and sets `CACHE_DATA_SANITIZE_LABELS` to `x-acme-auth` before the first object it logs. For `log`, `warn` and `error`:

- `CACHE_DATA_ENV=PROD`: the line holds `**********` and not `6789` or `EXAMPLE`.
- `CACHE_DATA_ENV=DEV`: the line holds `******6789` and not `EXAMPLE`.

The logged object is `{ "x-acme-auth": "EXAMPLE-value-0123456789", user: "jane" }`, and each test asserts `jane` is in the line.

### File F: `test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs` (changed)

The existing tests stay. A new `describe` inside the existing top-level `describe` uses its setup (active bridge, Logger spies) and adds `beforeEach` and `afterEach` that save and restore the two Label variables. With `CACHE_DATA_SANITIZE_LABELS=x-acme-auth`, `DebugAndLog.warn("My Object", obj)` gives a Logger call whose `details["x-acme-auth"]` is `"**********"` with `CACHE_DATA_ENV=PROD` and `"******6789"` with `CACHE_DATA_ENV=DEV`, and `details.user` is `"jane"`.

### Fail-before checks

Run against the unchanged source (task 2.5):

- **File A** fails at import: `SanitizeLabels.class.js` does not exist.
- **File B**: every test of Requirements 1.2, 4, 5 and 7 fails on its assertion, because the variables are ignored. The tests of Requirements 6.2, 6.3 and 6.4 fail because `SanitizeLabels` is missing and cannot be spied on. The tests that expect output equal to the Current implementation (Requirement 2.9, Requirement 8.1, the `user`/`region` row, the `spacct` rows, the no-Setting `body` row) pass.
- **File C**: P-c, P-d and the G1 `parse()` part fail. P-a, P-b, P-e, G2, G3 and G4 pass, because the Current implementation ignores the variables.
- **File D**: the new cases pass. They guard against a regression, not a missing feature.
- **Files E and F**: the PROD and DEV custom-label tests fail; the line or `details` holds the value in full.

Each of Requirements 1 to 5 and 7 has at least one failing case: 1 (File A, File B 1.2), 2 (File A), 3 (File A), 4 (Files B, C, E, F), 5 (Files B, C), 7 (File B).

## Documentation changes

### `docs/features/tools/README.md`, new subsection after "Mask modes"

Inserted directly before `##### Large and unserializable input`:

````markdown
##### Adding your own labels

Two environment variables add label names of your own. `sanitize()` reads them on every call, so a list set in the function's configuration applies from cold start to every `sanitize()` call, to the objects `DebugAndLog` logs, and to the objects it passes to the Powertools Logger. Nothing changes while both are unset or empty.

| Variable | Adds | Matches | Example |
|----------|------|---------|---------|
| `CACHE_DATA_SANITIZE_LABELS` | Substring words | A label that contains the word anywhere, as `key` does | `x-acme-auth,accountNumber` masks `x-acme-auth`, `X-Acme-Auth`, `x-acme-auth-id` and `accountNumber` |
| `CACHE_DATA_SANITIZE_EXACT_LABELS` | Exact words | Only a label that is the whole word, as `pin` does | `acct` masks `acct`, `ACCT`, `my.acct` and `?acct=`, and not `spacct`, `acct_id` or `acctNumber` |

Use a substring word for a name that appears in several forms, such as a vendor header with and without a suffix. Use an exact word for a short name that would otherwise match inside unrelated longer names. A label is a run of the characters `a-z`, `A-Z`, `0-9`, `_` and `-`. A `.` is not one of them, so `my.acct` is the label `acct` and matches the exact word.

A value under an added label is masked by the same rules and in the same mode as under a built-in label: strings, numbers, arrays, `label=value` pairs in strings, and JSON held in a string, such as an API Gateway `event.body`.

```javascript
// In the function configuration, not in code:
// CACHE_DATA_SANITIZE_LABELS=x-acme-auth,accountNumber
// CACHE_DATA_SANITIZE_EXACT_LABELS=acct
const { tools: { sanitize } } = require("@63klabs/cache-data");

sanitize({ "x-acme-auth": "EXAMPLE-value-0123456789", accountNumber: 1234567890, acct: "EXAMPLE-value-0123456789", spacct: "EXAMPLE-visible", user: "jane" });
// { "x-acme-auth": "******6789", accountNumber: 9999999890, acct: "******6789", spacct: "EXAMPLE-visible", user: "jane" }

sanitize({ u: "/?x-acme-auth=EXAMPLE-value-0123456789&b=2" }, { shouldMaskAll: true });
// { u: "/?x-acme-auth=**********&b=2" }

sanitize({ body: JSON.stringify({ accountNumber: "EXAMPLE-value-0123456789", user: "jane" }) });
// { body: '{"accountNumber":"******6789","user":"jane"}' }
```

Each variable holds a comma-separated list. Spaces around an entry and empty entries are ignored. An entry must be 1 to 64 characters of `A-Z`, `a-z`, `0-9`, `_` and `-`. Entries are folded to lowercase, so `accountNumber` and `accountnumber` are the same word, and at most 50 are used per variable. An entry that equals or contains a built-in word, such as `mykey`, is accepted and changes nothing.

An invalid entry is dropped and every other entry still applies. `sanitize()` logs one warning per variable and value through `DebugAndLog.warn`. It names the variable, the number of dropped entries and their positions in the list, and never their text, because an entry can be a secret pasted by mistake:

```text
[WARN] CACHE_DATA_SANITIZE_LABELS: dropped 2 invalid entries at positions 1, 3. An entry must be 1 to 64 characters of A-Z, a-z, 0-9, _ or -, with at most 50 per variable. The other entries apply.
```

Set the variables on the Lambda function:

```yaml
Resources:
  AppFunction:
    Type: AWS::Serverless::Function
    Properties:
      Environment:
        Variables:
          CACHE_DATA_SANITIZE_LABELS: "x-acme-auth,accountNumber"
          CACHE_DATA_SANITIZE_EXACT_LABELS: "acct"
```

> **Important**: Set the same lists in every stage. A list set only in `PROD` leaves `TEST` printing the last few characters of those values, and `TEST` is often where people read the logs. `DEV` and `TEST` print the last few characters of a masked value; production prints none.

> **Warning**: Added labels do not make `sanitize()` complete. It remains a last resort that can miss sensitive data.

Keep in mind:

- A short or broad substring word, such as `id`, masks many values that are not secret.
- A substring word that occurs in `authorization`, such as `auth`, masks the whole value of an `Authorization` header, scheme word included. In `DEV` and `TEST` the last few characters are then taken from the whole value, so a credential shorter than 16 characters can show up to 2 more of its characters than without the word. A built-in word does the same today, for example `sessionAuthorization`.
- When the user info of a URL holds an added label followed by `:` or `=`, the label rule masks from the label to the end of the pair instead of the URL rule, as it does for the built-in labels, so the text before the label is printed.
- At most 1,000 JSON strings are parsed per call (see the JSON bullet above). A JSON string that holds an added word counts toward that limit, so many such strings in one call can use it up sooner and leave a later JSON string unparsed.
- Each word adds scan time for long runs of label characters. Realistic lists add a few percent. 100 long words that differ in one character can make the worst input of 190,000 characters take about 12 times as long. Keep lists short and words specific.
- Lambda limits all environment variables of a function to 4 KB together ([Lambda quotas](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html)), so on Lambda that limit applies before the 50-entry caps.
````

### `docs/features/tools/README.md:295` (reworded)

`sanitize()` does not read the environment. A direct caller ...

becomes

`sanitize()` does not choose the mode from the environment. It reads only the two label variables described in [Adding your own labels](#adding-your-own-labels). A direct caller ...

The rest of the paragraph stays.

### `docs/features/tools/README.md:461` (one sentence added)

At the end of the paragraph that starts "Objects passed to the logging functions are sanitized before they are written.", add: "To mask values under label names of your own, see [Adding your own labels](#adding-your-own-labels)."

### `docs/01-advanced-implementation-for-web-service/configuration-options.md`

In the "Environment Variables" block, after `CACHE_DATA_ENV=DEV`:

```bash

# sanitize() labels (comma-separated, see docs/features/tools/README.md)
CACHE_DATA_SANITIZE_LABELS=x-acme-auth,accountNumber
CACHE_DATA_SANITIZE_EXACT_LABELS=acct
```

## CHANGELOG entry

Appended to `### Added` under `## v1.4.2 (unreleased)`, after the "Generic response templates" entry and its sub-bullets:

```markdown
- **`sanitize()` masks values under label names you add** - Two new environment variables add label names to the ones `sanitize()` masks. `CACHE_DATA_SANITIZE_LABELS` adds words matched anywhere in a label, as `key` is, and `CACHE_DATA_SANITIZE_EXACT_LABELS` adds words matched only as the whole label, as `pin` is. Each holds a comma-separated list of entries of 1 to 64 characters of `A-Z`, `a-z`, `0-9`, `_` and `-`, folded to lowercase, with at most 50 entries per variable. `sanitize()` reads them on every call, so they apply to direct calls, to `DebugAndLog` and to the Powertools Logger path. An invalid entry is dropped, the other entries apply, and one warning names the variable and the positions of the dropped entries without their text. With both variables unset, nothing changes. Set the same lists in every stage, because a list set only in production leaves other stages printing the last few characters of those values. [Spec: 1-4-2-sanitize-let-an-application-add-its-own-label](.kiro/specs/1-4-2-sanitize-let-an-application-add-its-own-label/) addresses [#276](https://github.com/63klabs/cache-data/issues/276)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
```

## Files changed

| File | Change |
|------|--------|
| `src/lib/utils/SanitizeLabels.class.js` | New, internal |
| `src/lib/tools/utils.js` | Require, Skip test source, base and built-in Setting, `resolveSanitizeSetting()`, four private signatures, two lines of `sanitize()`, JSDoc paragraph |
| `types/lib/tools/index.d.ts` | Comment paragraph only |
| `test/utils/sanitize-labels-parser-unit-tests.jest.mjs` | New (File A) |
| `test/utils/sanitize-custom-labels-unit-tests.jest.mjs` | New (File B) |
| `test/utils/property/sanitize-custom-labels-property-tests.jest.mjs` | New (File C) |
| `test/utils/sanitize-performance-tests.jest.mjs` | New `describe` and header paragraph (File D) |
| `test/logging/debug-and-log-sanitize-integration-tests.jest.mjs` | New `describe` (File E) |
| `test/powertools/unit/debugandlog-bridge-sanitize-tests.jest.mjs` | New `describe` (File F) |
| `docs/features/tools/README.md` | New subsection, line 295 reworded, one sentence at line 461 |
| `docs/01-advanced-implementation-for-web-service/configuration-options.md` | Two variables in the block |
| `CHANGELOG.md` | One entry under Added |

Not changed: `src/lib/tools/DebugAndLog.class.js`, `src/index.js`, `src/lib/tools/index.js`, every existing test, every helper under `test/helpers/`, `package.json` and `package-lock.json`.

## Traceability

| Requirement | Design element | Tests |
|-------------|----------------|-------|
| 1.1 to 1.3 | `getSetting()`, `sanitize()` step 10, `maskJsonTextNested()` step 9 | File B (1.2, 4, 5), File C P-c, P-d |
| 1.4, 1.5 | No option, no setter, `DebugAndLog.class.js` unchanged | Files E and F, `git status` |
| 1.6, 1.6.1, 1.6.2 | Memo of `getSetting()` | File A `getSetting()` |
| 2.1 to 2.9 | `parse()` | File A `parse()`, File B 2.9, G1, G2 |
| 2.7.1 | One pass with `indexOf()`, length check first | File A 200,000-character inputs |
| 3.1 to 3.5, 3.8 | `warnOnce()`, `formatWarning()` | File A warning tests, P-a |
| 3.6, 3.6.1, 3.6.2 | `getSetting()` `catch`, `warnOnce()` `catch` and rejection handler, `resolveSanitizeSetting()` | File A throwing cases |
| 3.7 | Lazy require | File A load order |
| 4.1 to 4.5 | `insertWords()` into the substring group | File B, P-c, Files E and F |
| 5.1 to 5.5 | `insertWords()` into the exact group | File B, P-d, P-e |
| 6.1 to 6.6 | `buildSources()`, F5, steps 2, 6 and 10 | File B 6.2, 6.4, 6.3, existing suites |
| 7.1 to 7.5 | Skip test source of the Setting, step 8 | File B Requirement 7 |
| 8.1 to 8.6 | Value rules untouched, files list | File B 8.1, P-a, existing suites |
| 9.1 to 9.5 | No change to the other rules, F3, documentation | P-a, P-b, File B 4.5 |
| 10.1 to 10.5 | Measurements, File D, memo | File D, File A `getSetting()` |
| 11.1 to 11.10 | Testing strategy | Files A to F, fail-before checks |
| 12.1 to 12.8 | JSDoc, type comment, documentation changes | Documentation tests, audit script |
| 13.1 to 13.9 | CHANGELOG entry | Task 6 review |
| 14.1 to 14.7 | Final task | Task 6 |
| 15.1 to 15.6 | Validation | Tasks 5 and 6 |

## Open point

F2 is a measurement, not a defect: time stays linear, as Requirement 10 asks. At the locked caps, a worst-case list makes the worst 190,000-character input take about 1.8 s per call instead of 0.16 s on the measurement machine. The documentation states it. If that factor is too high, the remedy is lower caps, which would change Requirement 2. This design does not change them.

## Related documentation

- [requirements.md](requirements.md) - the 15 requirements this design covers
- [tasks.md](tasks.md) - the implementation steps
- [PLAN.md](PLAN.md) - the assessment and Decisions 1 to 4
- [ISSUE.md](ISSUE.md) - the original request (#276)
