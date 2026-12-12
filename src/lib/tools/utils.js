
const DataHasher = require("../utils/DataHasher.class.js");
const SanitizeLabels = require("../utils/SanitizeLabels.class.js");

/* *****************************************************************************
	-----------------------------------------------------------------------------
	HELPER FUNCTIONS
	-----------------------------------------------------------------------------
*/

const printMsg = function() {
	console.log("This is a message from the demo package");
};

/**
 * Safely clones an object, handling Promises and other non-cloneable values.
 * If the object contains Promises, they will be converted to empty objects.
 * Falls back to JSON.parse(JSON.stringify()) if structuredClone fails.
 * 
 * @param {*} obj - The object to clone
 * @returns {*} A deep clone of the object
 */
const safeClone = function(obj) {
	if (obj === null || typeof obj !== 'object') {
		return obj;
	}

	try {
		// Try structuredClone first (fastest for most cases)
		return structuredClone(obj);
	} catch (e) {
		// If structuredClone fails (e.g., due to Promises), fall back to JSON pattern
		// This will convert Promises to empty objects, but won't throw
		try {
			return JSON.parse(JSON.stringify(obj));
		} catch (jsonError) {
			// If even JSON fails, return the original object
			// This handles circular references and other edge cases
			return obj;
		}
	}
};

/**
 * Given a secret string, returns a string padded out at the beginning
 * with * or passed character leaving only the specified number of characters unobfuscated.
 * 
 * For example, if 123456789123456 was passed with default keep, padding character, and length,
 * ******3456 would be returned.
 * 
 * No more than 25% of the string, or 6 characters may be kept, whichever is lesser.
 * @param {string} str The secret string to obfuscate
 * @param {Object} options
 * @param {number} options.keep The number of characters to keep unobfuscated on the end. 4 is default
 * @param {string} options.char The character to pad out with. '*' is default
 * @param {number} options.len Length of the result string
 * @returns Last few characters padded by * or (passed character) from start
 */
const obfuscate = function(str, options = {}) {
	if ( !( "keep" in options) ) { options.keep = 4; }
	if ( !( "char" in options) ) { options.char = '*'; }
	if ( !( "len" in options)  ) { options.len = 10; }

	// don't show more than 25% of the string, and show no more than a max of 6;
	if ((options.keep / str.length) > .25 || str.length <= 6) { options.keep = Math.min(Math.ceil(str.length * .25), 6); }

	// we allow any length greater than padding of 4
	if ( options.keep + 4 > options.len ) { options.len = options.keep + 4; }

	return str.slice(-options.keep).padStart(options.len, options.char);
};

const SANITIZE_MAX_INPUT_LENGTH = 200000; // Adjustable
const SANITIZE_OVERSIZE_MESSAGE = "Input exceeds maximum allowed length";
// >! Deepest Level whose JSON string values are parsed and masked. A deeper one keeps today's handling
const SANITIZE_JSON_STRING_DEPTH_LIMIT = 3;
// >! Most Candidates parsed in one sanitize() call, across all Levels, whether the parse succeeds or fails
const SANITIZE_JSON_STRING_CANDIDATE_BUDGET = 1000;
const SANITIZE_FULL_MASK = "**********";
const SANITIZE_FULL_MASK_NUMBER = "9999999999";

/*
 * Patterns used by sanitize(). They are kept as strings and compiled inside
 * maskJsonText() so no lastIndex state is shared between calls.
 *
 * The text scanned is JSON.stringify() output, so a quoted value is JSON-escaped
 * (\" \\ \n \uXXXX). A value ends at its terminator, never at a content character.
 */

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
// One or more characters of a JSON string body: anything but a quote or backslash, or a backslash pair
const SANITIZE_JSON_STRING_BODY = String.raw`(?:[^"\\]|\\.)+`;
const SANITIZE_JSON_NUMBER = String.raw`-?\d+(?:\.\d+)?(?:e[+\-]?\d+)?`;
const SANITIZE_LITERAL = "(?:null|true|false)";
// URL user info: a scheme of 1 to 32 characters, "://", then the user info up to the last "@" of the run.
// The run ends at / ? # " or whitespace, or at a \n \r \t \" escape. Other escape pairs are consumed whole
// >! One start per scheme: the lookbehind rejects a start that follows a scheme character.
// >! The two user info alternatives are disjoint (only the second starts with \), and the run stops at /,
// >! so runs from different starts do not overlap and matching stays linear
const SANITIZE_URL_USERINFO = String.raw`(?<![a-z0-9+.\-])[a-z][a-z0-9+.\-]{0,31}://(?<userinfo>(?:[^/?#\s"\\]|\\[^nrt"])*)@`;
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
	`)` +
	// URL user info in any string, tried after the label rules at the same position
	`|${SANITIZE_URL_USERINFO}`;
const SANITIZE_SECRET_PATTERN_FLAGS = "gid";

// One element of a secret array: a string (group 1) or a number or literal (group 2)
const SANITIZE_ARRAY_ELEMENT_SOURCE = String.raw`"((?:[^"\\]|\\.)*)"|(-?\d+(?:\.\d+)?(?:[eE][+\-]?\d+)?|null|true|false)`;
const SANITIZE_VALID_JSON_NUMBER = /^-?\d+(?:\.\d+)?(?:[eE][+\-]?\d+)?$/;
// Helpers for Authorization array elements and the name-tail rescan.
// No g or y flag, so exec() and test() keep no lastIndex state between calls
const SANITIZE_AUTH_SCHEME_PREFIX = new RegExp("^" + SANITIZE_AUTH_SCHEME, "i");
const SANITIZE_WHOLE_LITERAL = /^(?:null|true|false)$/i;
const SANITIZE_LABEL_CHAR = /[a-z0-9_-]/i;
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
// >! position is read a bounded number of times. Compiled per call with the i flag only, from the Setting of the call
const SANITIZE_SKIP_TEST_SOURCE = [
	String.raw`\\`,
	"://",
	"authorization",
	String.raw`[\uD800-\uDBFF](?![\uDC00-\uDFFF])`,
	String.raw`(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]`,
	SANITIZE_WORD_LIST_GROUP.exec(SANITIZE_LABEL)[1],
	SANITIZE_WORD_LIST_GROUP.exec(SANITIZE_EXACT_LABEL)[1]
].join("|");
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

/**
 * Number of trailing characters obfuscate() keeps with its default options.
 * Repeats the two lines of obfuscate() that compute `keep`. Property P1 in
 * test/utils/property/sanitize-property-tests.jest.mjs fails if the two drift.
 *
 * @private
 * @param {number} length Length of the string passed to obfuscate()
 * @returns {number} Characters kept at the end
 */
const keptTailLength = function (length) {
	let keep = 4;
	if ((keep / length) > .25 || length <= 6) { keep = Math.min(Math.ceil(length * .25), 6); }
	return keep;
};

/**
 * Replace with `*` the characters of an escape sequence that start before the
 * tail obfuscate() keeps and end inside it, so the result is valid JSON text
 * and shows no more of the value than obfuscate() would.
 *
 * @private
 * @param {string} valueText Value text as written in the JSON text (escapes not decoded)
 * @param {string} obfuscated obfuscate() of valueText
 * @returns {string} obfuscated, with any partial escape at the start of the tail starred
 */
const maskPartialEscape = function (valueText, obfuscated) {
	const keep = keptTailLength(valueText.length);
	const tailStart = valueText.length - keep;
	let chars = null;
	let i = 0;
	while (i < tailStart) {
		let unitLength = 1;
		if (valueText[i] === "\\") { unitLength = (valueText[i + 1] === "u") ? 6 : 2; }
		if (i + unitLength > tailStart) {
			chars = chars || obfuscated.split("");
			const tailOffset = chars.length - keep;
			for (let p = tailStart; p < i + unitLength; p++) {
				chars[tailOffset + (p - tailStart)] = "*";
			}
		}
		i += unitLength;
	}
	return (chars === null) ? obfuscated : chars.join("");
};

/**
 * Mask the text of a string value.
 *
 * @private
 * @param {string} valueText Value text as written in the JSON text
 * @param {boolean} shouldMaskAll True for the Full mask, false to keep the last few characters
 * @returns {string} Masked text
 */
const maskStringValue = function (valueText, shouldMaskAll) {
	// >! Full mode is a constant, so no part of the value and not its length is shown. obfuscate() with keep 0 returns the whole string
	if (shouldMaskAll) { return SANITIZE_FULL_MASK; }
	return maskPartialEscape(valueText, obfuscate(valueText));
};

/**
 * Mask the text of a number member so the result still parses as a JSON number.
 *
 * @private
 * @param {string} numberText Number as written in the JSON text
 * @param {boolean} shouldMaskAll True for the Full mask
 * @returns {string} Masked number text
 */
const maskNumberValue = function (numberText, shouldMaskAll) {
	if (shouldMaskAll) { return SANITIZE_FULL_MASK_NUMBER; }
	const obfuscated = obfuscate(numberText, { char: "9" });
	if (SANITIZE_VALID_JSON_NUMBER.test(obfuscated)) { return obfuscated; }
	// A kept tail such as "+21" or "-7" is not a number. Pad it so the object still parses
	return obfuscated.replace(/[^0-9]/g, "9");
};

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
/**
 * Mask each element of a secret array.
 *
 * Reads elements from `start` (just after the `[`). Returns null when the array is empty or
 * holds anything but strings, numbers, null, true or false, and nothing is replaced then.
 *
 * @private
 * @param {string} text JSON text
 * @param {number} start Index just after the `[`
 * @param {boolean} shouldMaskAll True for the Full mask
 * @param {RegExp} elementPattern Sticky pattern for one array element
 * @param {function(string, boolean): string} maskElement Mask for one string element
 * @returns {{text: string, end: number}|null} Masked elements joined by commas, and the index of the closing `]`
 */
const maskSecretArray = function (text, start, shouldMaskAll, elementPattern, maskElement) {
	const elements = [];
	let i = start;
	for (;;) {
		elementPattern.lastIndex = i;
		const element = elementPattern.exec(text);
		if (element === null) { return null; }
		i = elementPattern.lastIndex;
		if (element[1] !== undefined) {
			// String element. The empty string stays as it is
			elements.push((element[1] === "") ? "\"\"" : "\"" + maskElement(element[1], shouldMaskAll) + "\"");
		} else {
			// Number or literal element becomes a string holding the masked text
			elements.push("\"" + (shouldMaskAll ? SANITIZE_FULL_MASK : obfuscate(element[2])) + "\"");
		}
		const next = text[i];
		if (next === ",") { i++; continue; }
		if (next === "]") { return { text: elements.join(","), end: i }; }
		return null;
	}
};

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

/**
 * Mask every secret value in JSON text in one left-to-right pass.
 *
 * @private
 * @param {string} text JSON text from JSON.stringify()
 * @param {boolean} shouldMaskAll True for the Full mask
 * @param {Array.<{start: number, end: number, replacement: string}>} parsed Parsed Candidates of the text: content
 *   spans in text order and the text to write for each. No match starts inside one
 * @param {string} patternSource - Pattern source of the Setting of the call
 * @returns {string} JSON text with secret values masked
 */
const maskJsonText = function (text, shouldMaskAll, parsed, patternSource) {
	const pattern = new RegExp(patternSource, SANITIZE_SECRET_PATTERN_FLAGS);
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
				writeMask(spans.userinfo[0], atIndex, maskStringValue(groups.userinfo, shouldMaskAll));
			}
			continue;
		}
		const arrName = (groups.arr !== undefined) ? "arr" : (groups.autharr !== undefined) ? "autharr" : null;
		if (arrName !== null) {
			const maskElement = (arrName === "arr") ? maskStringValue : maskAuthorizationValue;
			const masked = maskSecretArray(text, spans[arrName][1], shouldMaskAll, elementPattern, maskElement);
			if (masked !== null) {
				writeMask(spans[arrName][1], masked.end, masked.text);
				pattern.lastIndex = masked.end;
			}
			// Not a secret array: scanning continues inside it
			continue;
		}
		let span;
		let replacement;
		let rescanFrom = -1;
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
		// >! Insert the masked text by position. It is never passed to String.replace(),
		// >! so "$&", "$`", "$'", "$$" and "$1" in a value have no effect and a value that also
		// >! appears in its key cannot replace the key.
		writeMask(span[0], span[1], replacement);
		if (rescanFrom !== -1) { pattern.lastIndex = rescanFrom; }
	}
	writeParsedBefore(text.length);
	parts.push(text.slice(copiedTo));
	return parts.join("");
};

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

/**
 * Skip test of a Candidate: true when its Decoded text holds no backslash, no unpaired
 * surrogate and none of the words of the Setting, "authorization" or "://" in any
 * letter case. Such a Candidate is not parsed, uses no unit of the Candidate budget and
 * keeps today's handling.
 *
 * @private
 * @param {string} decodedText Decoded text of a Candidate
 * @param {RegExp} skipTestPattern - Skip test of the call, compiled with the i flag
 * @returns {boolean} True when the Candidate passes the Skip test and is skipped
 */
const passesSkipTest = function (decodedText, skipTestPattern) {
	return !skipTestPattern.test(decodedText);
};

/**
 * Phase 1 of masking JSON string values: find, Skip-test and parse the Candidates of every
 * Level, top Level first. The Candidate budget is spent level by level, then in the order of
 * the string that holds a Candidate, then by its position in that string's Canonical text.
 *
 * @private
 * @param {string} text JSON text of Level 0
 * @param {string} skipTestSource - Skip test source of the Setting of the call
 * @returns {Array.<Array.<Object>>} levels[0] holds the root node. levels[n] holds the Candidate nodes of Level n,
 *   each with start, end (content span in the text of its parent), original (that content), text (Canonical text),
 *   children (Candidate nodes inside it) and replacement (null until Phase 2)
 */
const planCandidateLevels = function (text, skipTestSource) {
	// >! Patterns, budget and nodes are local to this call, so no lastIndex or budget state is shared between calls
	const tokenPattern = new RegExp(SANITIZE_JSON_STRING_TOKEN_SOURCE, "g");
	const startPattern = new RegExp(SANITIZE_JSON_CANDIDATE_START_SOURCE, "y");
	const levels = [[{ text, children: [] }]];
	let budget = SANITIZE_JSON_STRING_CANDIDATE_BUDGET;
	let skipTestPattern = null;
	for (let level = 1; level <= SANITIZE_JSON_STRING_DEPTH_LIMIT && budget > 0; level++) {
		const nodes = [];
		for (const parent of levels[level - 1]) {
			for (const span of findJsonStringCandidates(parent.text, tokenPattern, startPattern)) {
				if (budget === 0) { break; }
				try {
					const content = parent.text.slice(span.start, span.end);
					const decoded = decodeJsonStringContent(content);
					if (skipTestPattern === null) { skipTestPattern = new RegExp(skipTestSource, "i"); }
					if (passesSkipTest(decoded, skipTestPattern)) { continue; }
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

/**
 * Mask every secret value in JSON text and in the JSON string values it holds, up to the
 * Depth limit. Phase 1 (planCandidateLevels) decides top-down which Candidates are parsed.
 * Phase 2, here, masks bottom-up: each Candidate node gets its Inner pass with its own
 * Parsed Candidates written in, and then the Level 0 text gets its Outer pass.
 *
 * @private
 * @param {string} text JSON text from JSON.stringify()
 * @param {boolean} shouldMaskAll True for the Full mask
 * @param {{patternSource: string, skipTestSource: string}} setting - Setting of the call
 * @returns {string} JSON text with secret values masked
 */
const maskJsonTextNested = function (text, shouldMaskAll, setting) {
	try {
		const levels = planCandidateLevels(text, setting.skipTestSource);
		for (let level = levels.length - 1; level >= 1; level--) {
			for (const node of levels[level]) {
				try {
					const masked = maskJsonText(node.text, shouldMaskAll, node.children.filter((child) => child.replacement !== null), setting.patternSource);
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
		return maskJsonText(text, shouldMaskAll, levels[0][0].children.filter((child) => child.replacement !== null), setting.patternSource);
	} catch {
		// >! Not expected. Fall back to today's output for the whole call, not the error object
		return maskJsonText(text, shouldMaskAll, [], setting.patternSource);
	}
};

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
 *
 * By default each value keeps its last few characters, as obfuscate() does.
 * In a URL these are the last characters of the user info, which come from
 * the password when there is one. When `options.shouldMaskAll` is truthy,
 * every string value becomes `**********` and every number becomes
 * `9999999999`. DebugAndLog sets `shouldMaskAll` when
 * `DebugAndLog.isProduction()` is true.
 *
 * A string longer than 200,000 characters, or input whose JSON text is longer
 * than 200,000 characters, is not sanitized. The result is then
 * `{ message: "Input exceeds maximum allowed length" }`. A string is measured
 * before it is parsed, so a pretty-printed or padded JSON string longer than
 * 200,000 characters returns this message even when its compact form is
 * shorter. Pass the parsed object to have it masked.
 * If the object cannot be stringified or sanitized, the result is
 * `{ message: "Error sanitizing object" }`. sanitize() does not throw.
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
 * @param {Object|string} obj - Object to sanitize. A string longer than 200,000 characters is not parsed and returns `{ message: "Input exceeds maximum allowed length" }`. A shorter JSON string is parsed first; any other string is wrapped as `{ value: obj }`
 * @param {Object} [options] - Masking options
 * @param {boolean} [options.shouldMaskAll=false] - Mask every matched value in full instead of keeping its last characters
 * @returns {Object|Array.<*>|string|number|boolean|null} A sanitized copy of the input. It is an object or array for an object, an array, a string that holds a JSON object or array, or a string that is not JSON (wrapped as `{ value: obj }`). It is a string, number, boolean or `null` for a string that holds a JSON primitive, such as `"123"`, and for an object that serializes to one, such as a `Date`, a boxed primitive or an object whose `toJSON()` returns a primitive. A string result is still masked. Oversize input returns `{ message: "Input exceeds maximum allowed length" }`, and input that cannot be sanitized returns `{ message: "Error sanitizing object" }`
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
 *
 * @example
 * // URL user info is masked under any key. The host and path stay readable
 * sanitize({ databaseUrl: "postgres://app:EXAMPLE-pw@db.example.com:5432/app" });
 * // { databaseUrl: "postgres://******E-pw@db.example.com:5432/app" }
 *
 * @example
 * // JSON held in a string, such as an API Gateway event.body, is masked too
 * sanitize({ body: JSON.stringify({ username: "jane", password: "EXAMPLE-password" }) });
 * // { body: '{"username":"jane","password":"******word"}' }
 */
const sanitize = function (obj, options) {

	// >! Read the label variables on every call, before any check. resolveSanitizeSetting() never throws
	const setting = resolveSanitizeSetting();

	// >! A string longer than the limit is rejected before it is parsed, so the cost of a rejected string does not grow with its size.
	// >! The check on the JSON text below stays, because a JSON string can grow when it is parsed and written back
	if (typeof obj === "string" && obj.length > SANITIZE_MAX_INPUT_LENGTH) {
		return { "message": SANITIZE_OVERSIZE_MESSAGE };
	}

	// If obj is already a string, convert it to an object
	if (typeof obj === 'string') {
		try {
			obj = JSON.parse(obj);
		} catch (e) {
			// If it's not JSON, wrap it in an object
			obj = { value: obj };
		}
	}

	try {
		// >! Read options inside the try: a throwing getter returns the error object, not an exception
		const shouldMaskAll = (options !== null && typeof options === "object" && Boolean(options.shouldMaskAll));

		// convert object to a string which is much easier to perform a search/replace on and we avoid changing original
		const strObj = JSON.stringify(obj);
		if (typeof strObj !== "string") {
			return { "message": "Error sanitizing object" };
		}

		// >! Oversize input is dropped whole. No part of it is returned, because the scan below is bounded by this limit
		if (strObj.length > SANITIZE_MAX_INPUT_LENGTH) {
			return { "message": SANITIZE_OVERSIZE_MESSAGE };
		}

		// >! JSON.parse() with no reviver is the only parser. It decodes and parses Candidates, reads masked
		// >! Canonical text, and parses the masked text below. No parsed value is merged into another object
		return JSON.parse(maskJsonTextNested(strObj, shouldMaskAll, setting));

	} catch (error) {
		// >! Do not log or return the error: its message can quote the input, and this runs inside DebugAndLog
		return { "message": "Error sanitizing object" };
	}
};

/**
 * Hash JSON objects and arrays to determine matches (contain the same keys,
 * values, and nesting). Returns a reproducible hex-encoded hash string.
 *
 * This is a thin wrapper that delegates to the internal DataHasher class; the
 * hashing implementation lives in `DataHasher.hash` (src/lib/utils/DataHasher.class.js).
 *
 * Array element order IS significant (`['apple','orange']` hashes differently from
 * `['orange','apple']`), while object key order is NOT significant (keys are sorted
 * before hashing, so `{a,b}` and `{b,a}` hash identically). This applies at every
 * nesting depth.
 *
 * Works best with JSON data objects that survive JSON.stringify(). If the data object
 * passed to it contains classes or specialized objects (like Date), JSON.stringify()
 * will attempt to use a .toJSON() method to convert the object. DataTypes of Symbols
 * and Functions will not survive this process. Input that is not JSON-serializable (for
 * example, an object with circular references) will throw during normalization; this is
 * a documented constraint, not a feature.
 *
 * @param {string} algorithm - Hash algorithm name passed to crypto.createHash (e.g. "sha256", "RSA-SHA256")
 * @param {Object|Array|BigInt|Number|String|Boolean|null} data - The data to hash. Object/array input must be JSON-serializable.
 * @param {Object} [options={}] - Hashing options
 * @param {string} [options.salt=""] - Salt folded into every hashing iteration; a differing salt changes the result
 * @param {number} [options.iterations=1] - Number of hashing iterations, clamped to a minimum of 1
 * @returns {string} Reproducible hash in lowercase hex
 * @throws {TypeError} When data is not JSON-serializable (e.g. contains circular references); the error from JSON.stringify propagates unchanged
 * @throws {Error} When algorithm is not a valid Node crypto hash name; the error from crypto.createHash propagates unchanged
 * @example
 * const hash = tools.hashThisData("sha256", { host: "example.com", path: "/api" });
 *
 * @example
 * // Salt and iterations change the result deterministically.
 * const salted = tools.hashThisData("sha256", { a: 1 }, { salt: "pepper", iterations: 2 });
 */
const hashThisData = function(algorithm, data, options = {}) {
	return DataHasher.hash(algorithm, data, options);
};

module.exports = {
	printMsg,
	sanitize,
	obfuscate,
	hashThisData,
	safeClone
};