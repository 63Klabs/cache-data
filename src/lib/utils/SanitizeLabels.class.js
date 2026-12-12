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

/**
 * SanitizeLabels - Internal parser and pattern builder for the custom labels of sanitize()
 *
 * Reads two opt-in environment variables on every sanitize() call:
 *
 * - CACHE_DATA_SANITIZE_LABELS adds Substring words. A Substring word matches anywhere in a
 *   label, case-insensitively, as the built-in word "key" does.
 * - CACHE_DATA_SANITIZE_EXACT_LABELS adds Exact words. An Exact word matches only a whole
 *   label, as the built-in word "pin" does.
 *
 * Each variable holds a comma-separated list. An entry of 1 to 64 characters of A-Z, a-z,
 * 0-9, _ and - is accepted and folded to lowercase, at most 50 per variable. Any other entry
 * is dropped, and one DebugAndLog.warn line names the variable, the count and the Positions of
 * the dropped entries, never their text.
 *
 * A Setting is the frozen object { substringWords, exactWords, patternSource, skipTestSource }
 * resolved for one sanitize() call. The word arrays are frozen. Only the most recent Setting is
 * kept, keyed on the two Raw values. Only source strings are kept between calls; every RegExp
 * is compiled by the call that uses it. When the sources cannot be built, the Setting holds
 * every built-in word and no Custom word.
 *
 * @private
 * This class is internal to @63klabs/cache-data and is NOT part of the public API. It is not
 * exported from src/index.js or src/lib/tools/index.js. It is used internally by sanitize() in
 * src/lib/tools/utils.js.
 *
 * @example
 * // Internal use only - import the class directly in tests.
 * const SanitizeLabels = require("../utils/SanitizeLabels.class.js");
 * const parsed = SanitizeLabels.parse("a b, ,x.y,ok");
 * // { words: ["ok"], rejectedCount: 2, rejectedPositions: [1, 3] }
 */
class SanitizeLabels {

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
}

module.exports = SanitizeLabels;
