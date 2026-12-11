
const DataHasher = require("../utils/DataHasher.class.js");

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
 * Mask every secret value in JSON text in one left-to-right pass.
 *
 * @private
 * @param {string} text JSON text from JSON.stringify()
 * @param {boolean} shouldMaskAll True for the Full mask
 * @returns {string} JSON text with secret values masked
 */
const maskJsonText = function (text, shouldMaskAll) {
	const pattern = new RegExp(SANITIZE_SECRET_PATTERN_SOURCE, SANITIZE_SECRET_PATTERN_FLAGS);
	const elementPattern = new RegExp(SANITIZE_ARRAY_ELEMENT_SOURCE, "y");
	const parts = [];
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
		const arrName = (groups.arr !== undefined) ? "arr" : (groups.autharr !== undefined) ? "autharr" : null;
		if (arrName !== null) {
			const maskElement = (arrName === "arr") ? maskStringValue : maskAuthorizationValue;
			const masked = maskSecretArray(text, spans[arrName][1], shouldMaskAll, elementPattern, maskElement);
			if (masked !== null) {
				parts.push(text.slice(copiedTo, spans[arrName][1]), masked.text);
				copiedTo = masked.end;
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
		parts.push(text.slice(copiedTo, span[0]), replacement);
		copiedTo = span[1];
		if (rescanFrom !== -1) { pattern.lastIndex = rescanFrom; }
	}
	parts.push(text.slice(copiedTo));
	return parts.join("");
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
 * By default each value keeps its last few characters, as obfuscate() does.
 * In a URL these are the last characters of the user info, which come from
 * the password when there is one. When `options.shouldMaskAll` is truthy,
 * every string value becomes `**********` and every number becomes
 * `9999999999`. DebugAndLog sets `shouldMaskAll` when
 * `DebugAndLog.isProduction()` is true.
 *
 * Input whose JSON text is longer than 200,000 characters is not sanitized.
 * The result is then `{ message: "Input exceeds maximum allowed length" }`.
 * If the object cannot be stringified or sanitized, the result is
 * `{ message: "Error sanitizing object" }`. sanitize() does not throw.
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
 * @param {Object|string} obj - Object to sanitize. A JSON string is parsed first; any other string is wrapped as `{ value: obj }`
 * @param {Object} [options] - Masking options
 * @param {boolean} [options.shouldMaskAll=false] - Mask every matched value in full instead of keeping its last characters
 * @returns {Object} A sanitized copy of the object, or one of the two message objects described above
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
 */
const sanitize = function (obj, options) {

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
			return { "message": "Input exceeds maximum allowed length" };
		}

		// >! JSON.parse() with no reviver is the only parser used on the masked text
		return JSON.parse(maskJsonText(strObj, shouldMaskAll));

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