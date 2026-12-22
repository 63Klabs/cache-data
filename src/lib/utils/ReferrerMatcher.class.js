"use strict";
/* global URL -- the WHATWG URL class is a Node.js global */
const { isIP } = require("node:net");
const DebugAndLog = require("../tools/DebugAndLog.class.js");

/** An allow-list entry exactly equal to this string admits every referrer */
const WILDCARD = "*";
/** Lowercase name of the Access-Control-Allow-Origin header, as the cache module stores it */
const ACAO_HEADER_KEY = "access-control-allow-origin";
/** One or more labels of 1 to 63 characters from a-z, 0-9, - and _, joined by single dots */
const HOSTNAME_LABELS = /^[a-z0-9_-]{1,63}(?:\.[a-z0-9_-]{1,63})*$/;
/** A bracketed IPv6 literal as the URL parser writes it */
const BRACKETED_IPV6 = /^\[[0-9a-f:.]+\]$/;
/** Characters a bare hostname never holds: whitespace, path, query, fragment, user info, port, escape, wildcard, brackets */
const NOT_IN_A_BARE_HOSTNAME = /[\s/\\?#@:%*[\]]/;

/** Parsed referrer per request object. Entries are collected with the request. */
const parsedReferrers = new WeakMap();

/** Values already warned about, per warning kind. Lives for the module instance. */
const warned = {
	stringList: new Set(),
	notArray: { values: new Set(), objects: new WeakSet() },
	entry: { values: new Set(), objects: new WeakSet() }
};

/**
 * Remember a value and report whether it was seen before.
 * Primitive values are kept in a Set and objects in a WeakSet.
 *
 * @private
 * @param {{values: Set, objects: WeakSet}} memo - The memo for one warning kind
 * @param {*} value - The value to remember
 * @returns {boolean} true when the value was seen before, otherwise false
 * @example
 * const memo = { values: new Set(), objects: new WeakSet() };
 * wasSeen(memo, "example.com"); // false
 * wasSeen(memo, "example.com"); // true
 */
function wasSeen(memo, value) {
	const isObject = (value !== null && typeof value === "object") || typeof value === "function";
	const store = isObject ? memo.objects : memo.values;
	if (store.has(value)) {
		return true;
	}
	store.add(value);
	return false;
}

/**
 * Check a string for a character with a code from 0x00 to 0x1F or equal to 0x7F.
 * Checked by character code because a regular expression for control characters is flagged by ESLint.
 *
 * @private
 * @param {string} text - The text to check
 * @returns {boolean} true when the text holds a control character, otherwise false
 * @example
 * hasControlCharacter("example.com"); // false
 * hasControlCharacter("example\t.com"); // true
 */
function hasControlCharacter(text) {
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code <= 0x1F || code === 0x7F) {
			return true;
		}
	}
	return false;
}

/**
 * ReferrerMatcher - Internal referrer allow-list matching
 *
 * Normalizes the `referrers` allow-list once, parses a stored referrer with the
 * WHATWG `URL` parser, and accepts a hostname only when it equals an entry or ends
 * with `.` followed by the entry. The port is ignored, and both sides are compared in
 * the lowercase, punycode form the parser produces. An IP address matches only an
 * identical entry. The class also computes the `Access-Control-Allow-Origin` value for
 * a request and edits the CORS headers of a response.
 *
 * Every method is total: no method throws for any allow-list, referrer or request
 * value. Only `normalizeEntries()` logs, and no message holds a referrer, an
 * allow-list entry or a header value.
 *
 * @private
 * @example
 * const rules = ReferrerMatcher.normalizeEntries(["example.com"]);
 * const parsed = ReferrerMatcher.parseReferrer("https://api.example.com/page");
 * ReferrerMatcher.isAllowed(parsed, rules.entries); // true
 */
class ReferrerMatcher {

	/**
	 * Build the normalized entries from an allow-list. Called once per `ClientRequest.init()` call.
	 * Items are trimmed and lowercased, converted to the form the URL parser returns, and checked
	 * to be bare hostnames. Items that are not bare hostnames are ignored with one warning each,
	 * naming the item by its position. The input is never modified.
	 *
	 * @param {*} referrers - The allow-list as given to `init()`. An array of hostnames, or a string, or any other value
	 * @returns {{hasWildcard: boolean, entries: ReadonlyArray<{hostname: string, suffix: string, isSubdomainsOnly: boolean, isIpLiteral: boolean}>}} Frozen result. `hasWildcard` is true when an item is exactly `*`
	 * @example
	 * const rules = ReferrerMatcher.normalizeEntries(["Example.com", ".example.net"]);
	 * // rules.hasWildcard === false
	 * // rules.entries[0].hostname === "example.com"
	 * // rules.entries[1].isSubdomainsOnly === true
	 */
	static normalizeEntries(referrers) {
		let items = [];
		let hasWildcard = false;
		const entries = [];

		if (Array.isArray(referrers)) {
			items = referrers;
		} else if (typeof referrers === "string") {
			items = [referrers];
			if (!warned.stringList.has(referrers)) {
				warned.stringList.add(referrers);
				DebugAndLog.warn("ClientRequest.init(): referrers should be an array of hostnames. The string given is read as a one-item list.");
			}
		} else {
			if (!wasSeen(warned.notArray, referrers)) {
				const received = referrers === null ? "null" : typeof referrers;
				DebugAndLog.warn(`ClientRequest.init(): referrers is not an array (received ${received}). Every referrer will be rejected. Pass an array of hostnames, or ['*'] to allow every referrer.`);
			}
		}

		for (let index = 0; index < items.length; index++) {
			const item = items[index];

			if (item === WILDCARD) {
				hasWildcard = true;
				continue;
			}

			if (typeof item !== "string") {
				ReferrerMatcher.#warnIgnoredEntry(item, index, "it is not a string");
				continue;
			}

			let candidate = item.trim().toLowerCase();
			if (candidate === "") {
				continue;
			}

			if (candidate === WILDCARD) {
				ReferrerMatcher.#warnIgnoredEntry(item, index, "only an entry that is exactly * is the wildcard");
				continue;
			}

			let isSubdomainsOnly = false;
			if (candidate.startsWith(".")) {
				isSubdomainsOnly = true;
				candidate = candidate.slice(1);
			}

			// >! Entries are checked before parsing so the parser cannot drop or decode a scheme, port, user info, path or escape
			if (candidate === "" || hasControlCharacter(candidate) || (!BRACKETED_IPV6.test(candidate) && NOT_IN_A_BARE_HOSTNAME.test(candidate))) {
				ReferrerMatcher.#warnIgnoredEntry(item, index, "it is not a bare hostname");
				continue;
			}

			let hostname = null;
			try {
				const url = new URL("http://" + candidate + "/");
				if (url.host === url.hostname && url.pathname === "/") {
					hostname = url.hostname;
				}
			} catch {
				hostname = null;
			}
			if (hostname === null) {
				ReferrerMatcher.#warnIgnoredEntry(item, index, "it is not a bare hostname");
				continue;
			}

			const isIpLiteral = ReferrerMatcher.isIpLiteral(hostname);
			if (!isIpLiteral && !HOSTNAME_LABELS.test(hostname)) {
				ReferrerMatcher.#warnIgnoredEntry(item, index, "it is not a bare hostname");
				continue;
			}

			if (isIpLiteral && isSubdomainsOnly) {
				ReferrerMatcher.#warnIgnoredEntry(item, index, "a leading dot cannot be used with an IP address");
				continue;
			}

			entries.push(Object.freeze({
				hostname,
				suffix: "." + hostname,
				isSubdomainsOnly,
				isIpLiteral
			}));
		}

		return Object.freeze({
			hasWildcard,
			entries: Object.freeze(entries)
		});
	};

	/**
	 * Log one warning for an ignored allow-list item, at most once per distinct item.
	 * The warning names the item by its position and never holds its value.
	 *
	 * @private
	 * @param {*} item - The ignored item
	 * @param {number} index - Position of the item in the allow-list
	 * @param {string} reason - One of the fixed reason phrases
	 * @returns {void}
	 * @example
	 * ReferrerMatcher.#warnIgnoredEntry("https://example.com", 2, "it is not a bare hostname");
	 */
	static #warnIgnoredEntry(item, index, reason) {
		if (wasSeen(warned.entry, item)) {
			return;
		}
		DebugAndLog.warn(`ClientRequest.init(): referrers[${index}] is ignored because ${reason}. Use a bare hostname such as example.com, or a leading dot such as .example.com for subdomains only.`);
	};

	/**
	 * Parse a stored referrer with the WHATWG URL parser.
	 * User info, path, query and fragment are not read.
	 *
	 * @param {*} storedReferrer - The stored referrer: a URL string, or null when the request had no Referer and no Origin
	 * @returns {{scheme: string, hostname: string, host: string, isIpLiteral: boolean}|null} Frozen parsed referrer, or null when the value is missing, empty, not a string, unparseable, or its scheme is not http or https
	 * @example
	 * const parsed = ReferrerMatcher.parseReferrer("https://EXAMPLE.com:8443/page?a=1");
	 * // parsed.hostname === "example.com"
	 * // parsed.host === "example.com:8443"
	 * ReferrerMatcher.parseReferrer("null"); // null
	 */
	static parseReferrer(storedReferrer) {
		if (typeof storedReferrer !== "string" || storedReferrer === "") {
			return null;
		}
		let url;
		try {
			url = new URL(storedReferrer);
		} catch {
			return null;
		}
		if (url.protocol !== "https:" && url.protocol !== "http:") {
			return null;
		}
		return Object.freeze({
			scheme: url.protocol,
			hostname: url.hostname,
			host: url.host,
			isIpLiteral: ReferrerMatcher.isIpLiteral(url.hostname)
		});
	};

	/**
	 * Get the parsed referrer of a request, parsing it at most once per request object.
	 * The result, including null, is kept in a WeakMap so it is collected with the request.
	 *
	 * @param {*} clientRequest - The request. Expected to have a `getClientReferrer()` function
	 * @returns {{scheme: string, hostname: string, host: string, isIpLiteral: boolean}|null} The parsed referrer, or null when the argument is not a request, or the request has no usable referrer
	 * @example
	 * const parsed = ReferrerMatcher.getParsedReferrer(clientRequest);
	 * if (parsed !== null) {
	 *   console.log(parsed.hostname);
	 * }
	 */
	static getParsedReferrer(clientRequest) {
		if (clientRequest === null || typeof clientRequest !== "object" || typeof clientRequest.getClientReferrer !== "function") {
			return null;
		}
		if (parsedReferrers.has(clientRequest)) {
			return parsedReferrers.get(clientRequest);
		}
		let parsed;
		try {
			parsed = ReferrerMatcher.parseReferrer(clientRequest.getClientReferrer(true));
		} catch {
			parsed = null;
		}
		parsedReferrers.set(clientRequest, parsed);
		return parsed;
	};

	/**
	 * Check a parsed referrer against normalized entries.
	 * A hostname matches an entry when it equals the entry, or ends with `.` plus the entry.
	 * A subdomains-only entry does not match the bare hostname. An IP address matches only an identical entry.
	 * The port never reaches the comparison.
	 *
	 * @param {{hostname: string, isIpLiteral: boolean}|null} parsedReferrer - Result of `parseReferrer()`
	 * @param {Array<{hostname: string, suffix: string, isSubdomainsOnly: boolean, isIpLiteral: boolean}>} entries - The `entries` of `normalizeEntries()`
	 * @returns {boolean} true when the referrer matches at least one entry. false for a null referrer, or for empty or invalid entries
	 * @example
	 * const { entries } = ReferrerMatcher.normalizeEntries(["example.com"]);
	 * ReferrerMatcher.isAllowed(ReferrerMatcher.parseReferrer("https://api.example.com/"), entries); // true
	 * ReferrerMatcher.isAllowed(ReferrerMatcher.parseReferrer("https://evilexample.com/"), entries); // false
	 */
	static isAllowed(parsedReferrer, entries) {
		if (parsedReferrer === null || typeof parsedReferrer !== "object" || !Array.isArray(entries)) {
			return false;
		}
		const { hostname, isIpLiteral } = parsedReferrer;
		if (typeof hostname !== "string") {
			return false;
		}
		for (const entry of entries) {
			if (entry === null || typeof entry !== "object") {
				continue;
			}
			if (isIpLiteral || entry.isIpLiteral) {
				// >! An IP address matches only itself, so the entry 0.0.1 can't match 127.0.0.1
				if (!entry.isSubdomainsOnly && hostname === entry.hostname) {
					return true;
				}
				continue;
			}
			if (!entry.isSubdomainsOnly && hostname === entry.hostname) {
				return true;
			}
			// >! A "." before the entry is required, so evilexample.com does not match example.com
			if (typeof entry.suffix === "string" && hostname.endsWith(entry.suffix)) {
				return true;
			}
		}
		return false;
	};

	/**
	 * Check whether a hostname, in the form the URL parser returns, is an IP literal.
	 * The parser returns IPv4 in dotted decimal and IPv6 in brackets.
	 *
	 * @param {*} hostname - The hostname to check
	 * @returns {boolean} true for a bracketed IPv6 address or a dotted decimal IPv4 address, otherwise false
	 * @example
	 * ReferrerMatcher.isIpLiteral("127.0.0.1"); // true
	 * ReferrerMatcher.isIpLiteral("[::1]"); // true
	 * ReferrerMatcher.isIpLiteral("example.com"); // false
	 */
	static isIpLiteral(hostname) {
		return typeof hostname === "string" && (hostname.startsWith("[") || isIP(hostname) === 4);
	};

	/**
	 * Check whether a hostname, in the form the URL parser returns, is a loopback host:
	 * `localhost`, a name ending in `.localhost`, an IPv4 address in 127.0.0.0/8, or `[::1]`.
	 *
	 * @param {*} hostname - The hostname to check
	 * @returns {boolean} true for a loopback host, otherwise false
	 * @example
	 * ReferrerMatcher.isLoopbackHost("localhost"); // true
	 * ReferrerMatcher.isLoopbackHost("127.0.0.1"); // true
	 * ReferrerMatcher.isLoopbackHost("example.com"); // false
	 */
	static isLoopbackHost(hostname) {
		if (typeof hostname !== "string") {
			return false;
		}
		return hostname === "localhost"
			|| hostname.endsWith(".localhost")
			|| (isIP(hostname) === 4 && hostname.startsWith("127."))
			|| hostname === "[::1]";
	};

	/**
	 * Build the Access-Control-Allow-Origin value for an accepted, parsed referrer.
	 * The value is the scheme, `://` and the host the URL parser produced, so it holds no
	 * user info, path, query or fragment. An `http` referrer gets a value only for a loopback host.
	 *
	 * @param {{scheme: string, hostname: string, host: string}|null} parsedReferrer - Result of `parseReferrer()`
	 * @returns {string|null} The origin to send, or null when there is no value to send
	 * @example
	 * ReferrerMatcher.allowOriginFor(ReferrerMatcher.parseReferrer("https://example.com:8443/x")); // "https://example.com:8443"
	 * ReferrerMatcher.allowOriginFor(ReferrerMatcher.parseReferrer("http://example.com/")); // null
	 */
	static allowOriginFor(parsedReferrer) {
		if (parsedReferrer === null || typeof parsedReferrer !== "object") {
			return null;
		}
		const { scheme, hostname, host } = parsedReferrer;
		if (typeof host !== "string") {
			return null;
		}
		if (scheme === "https:") {
			return "https://" + host;
		}
		if (scheme === "http:" && ReferrerMatcher.isLoopbackHost(hostname)) {
			return "http://" + host;
		}
		return null;
	};

	/**
	 * Check whether a value can be asked for a referrer decision.
	 *
	 * @param {*} value - The value to check
	 * @returns {boolean} true when the value is a non-null object with an `isAuthorizedReferrer` function
	 * @example
	 * ReferrerMatcher.isClientRequestLike({ isAuthorizedReferrer: () => true }); // true
	 * ReferrerMatcher.isClientRequestLike({}); // false
	 */
	static isClientRequestLike(value) {
		return value !== null && typeof value === "object" && typeof value.isAuthorizedReferrer === "function";
	};

	/**
	 * Get the Access-Control-Allow-Origin value for a request.
	 * Callers use it only while an allow-list is set. While no allow-list is set they send `*` and ignore this value.
	 *
	 * @param {*} clientRequest - The request. Expected to have an `isAuthorizedReferrer()` function
	 * @returns {string|null} The value for an accepted referrer, or null when the request is not an object with `isAuthorizedReferrer()`, the referrer is rejected, or it does not parse
	 * @example
	 * const value = ReferrerMatcher.accessControlAllowOrigin(clientRequest);
	 * if (value !== null) {
	 *   headers["Access-Control-Allow-Origin"] = value;
	 * }
	 */
	static accessControlAllowOrigin(clientRequest) {
		try {
			if (!ReferrerMatcher.isClientRequestLike(clientRequest)) {
				return null;
			}
			// >! Only an accepted referrer is reflected. A rejected one gets no ACAO header at all
			if (clientRequest.isAuthorizedReferrer() !== true) {
				return null;
			}
			return ReferrerMatcher.allowOriginFor(ReferrerMatcher.getParsedReferrer(clientRequest));
		} catch {
			return null;
		}
	};

	/**
	 * Remove every Access-Control-Allow-Origin key, in any letter case, from a headers object, then set the given value.
	 * Removing first means a value set earlier by the application, retained from an upstream response,
	 * or left by an earlier call on the same headers object cannot survive a rejection.
	 * Does nothing when `headers` is not a non-null object.
	 *
	 * @param {Object} headers - The headers object to edit in place
	 * @param {string} headerName - The key to set, in the letter case the caller uses
	 * @param {string|null} value - The value to set. A value that is not a string leaves the header absent
	 * @returns {void}
	 * @example
	 * const headers = { "ACCESS-CONTROL-ALLOW-ORIGIN": "*" };
	 * ReferrerMatcher.setAllowOriginHeader(headers, "access-control-allow-origin", null);
	 * // headers is {}
	 */
	static setAllowOriginHeader(headers, headerName, value) {
		if (headers === null || typeof headers !== "object") {
			return;
		}
		for (const key of Object.keys(headers)) {
			if (key.toLowerCase() === ACAO_HEADER_KEY) {
				delete headers[key];
			}
		}
		if (typeof value === "string") {
			headers[headerName] = value;
		}
	};

	/**
	 * Add `Origin` to the `Vary` header of a headers object, keeping the existing values.
	 * `Origin` is not added when it is already listed, compared case-insensitively.
	 * The existing key keeps its letter case. Does nothing when `headers` is not a non-null object.
	 *
	 * @param {Object} headers - The headers object to edit in place
	 * @returns {void}
	 * @example
	 * const headers = { vary: "Accept-Encoding" };
	 * ReferrerMatcher.appendVaryOrigin(headers);
	 * // headers.vary === "Accept-Encoding, Origin"
	 */
	static appendVaryOrigin(headers) {
		if (headers === null || typeof headers !== "object") {
			return;
		}
		const varyKey = Object.keys(headers).find((key) => key.toLowerCase() === "vary");
		if (varyKey === undefined) {
			headers.vary = "Origin";
			return;
		}
		const existing = headers[varyKey] === null || headers[varyKey] === undefined ? "" : String(headers[varyKey]).trim();
		const tokens = existing.split(",").map((token) => token.trim().toLowerCase());
		if (tokens.includes("origin")) {
			return;
		}
		headers[varyKey] = existing === "" ? "Origin" : existing + ", Origin";
	};
};

module.exports = ReferrerMatcher;
