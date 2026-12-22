
const jsonGenericResponse = require('./generic.response.json');
const htmlGenericResponse = require('./generic.response.html');
const rssGenericResponse = require('./generic.response.rss');
const xmlGenericResponse = require('./generic.response.xml');
const textGenericResponse = require('./generic.response.text');
const ClientRequest = require('./ClientRequest.class');
const ReferrerMatcher = require('../utils/ReferrerMatcher.class');
const DebugAndLog = require('./DebugAndLog.class');
const { flushMetrics } = require('./PowertoolsInit');

// >! A single character set with no quantifier is linear in the length of the value and cannot backtrack
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTER = /[\u0000-\u001F\u007F]/;
// >! The warning names the rule and never contains the rejected header value
const CONTROL_CHARACTER_WARNING = "Response: a Content-Type value that contains a control character (U+0000 to U+001F, U+007F) was ignored. The next value in the order supplied header, template header, format constant is used.";
let controlCharacterWarningLogged = false;

/**
 * Remove the RESPONSE log delimiter and control characters from a request-derived value.
 * Returns "-" when the value is empty or nothing remains after cleaning.
 *
 * @private
 * @param {*} value - Request-derived value to sanitize (string, number, null, or undefined)
 * @returns {string} The cleaned value, or "-" for null, undefined, "", or a value with nothing left after cleaning
 * @example
 * sanitizeLogField("Mozilla/5.0 | evil\r\nRESPONSE"); // "Mozilla/5.0  evilRESPONSE"
 * sanitizeLogField(null); // "-"
 * sanitizeLogField("|\n"); // "-"
 */
function sanitizeLogField(value) {
	if (value === null || value === undefined || value === "") { return "-"; }
	const text = String(value);
	let cleaned = "";
	// for...of iterates by code point, so astral characters pass through intact
	for (const char of text) {
		const code = char.charCodeAt(0);
		// >! "|" is the RESPONSE field delimiter and control characters (CR, LF, etc.) could forge log lines, so a request can't add or shift log fields
		if (char === "|" || code <= 0x1F || code === 0x7F) { continue; }
		cleaned += char;
	}
	return (cleaned === "" ? "-" : cleaned);
}

/**
 * Response class for creating and managing HTTP responses with support for multiple content types.
 * Provides methods to build, customize, and finalize responses for Lambda functions or web services.
 * Supports JSON, HTML, XML, RSS, and TEXT content types with automatic content type detection.
 * 
 * @class Response
 * @example
 * // Create a JSON response
 * const response = new Response(clientRequest);
 * response.setStatusCode(200);
 * response.setBody({ message: 'Success', data: results });
 * return response.finalize();
 * 
 * @example
 * // Initialize Response class with custom settings
 * Response.init({
 *   settings: {
 *     errorExpirationInSeconds: 180,
 *     routeExpirationInSeconds: 3600,
 *     contentType: Response.CONTENT_TYPE.JSON
 *   }
 * });
 */
class Response {

	static #isInitialized = false;

	static #jsonResponses = jsonGenericResponse;
	static #htmlResponses = htmlGenericResponse;
	static #rssResponses = rssGenericResponse;
	static #xmlResponses = xmlGenericResponse;
	static #textResponses = textGenericResponse;

	static CONTENT_TYPE = {
		JSON: Response.#jsonResponses.contentType,
		HTML: Response.#htmlResponses.contentType,
		XML: Response.#xmlResponses.contentType,
		RSS: Response.#rssResponses.contentType,
		TEXT: Response.#textResponses.contentType,
		JAVASCRIPT: 'application/javascript',
		CSS: 'text/css',
		CSV: 'text/csv'
	};

	/**
	 * Format codes that have a template slot.
	 *
	 * @private
	 * @type {Array.<string>}
	 */
	static #FORMAT_CODES = ["JSON", "HTML", "XML", "RSS", "TEXT"];

	/**
	 * Media type of each Response.CONTENT_TYPE entry, built once during static initialization.
	 *
	 * @private
	 * @type {Object.<string, string>}
	 */
	static #MEDIA_TYPES = Object.fromEntries(
		Object.entries(Response.CONTENT_TYPE).map(([code, value]) => [code, Response.#mediaTypeOf(value)])
	);

	/**
	 * Get the media type of a Content-Type value: the text before the first
	 * semicolon, trimmed and converted to lower case.
	 *
	 * @private
	 * @param {string} value - Content-Type value
	 * @returns {string} The media type
	 * @example
	 * Response.#mediaTypeOf("Text/HTML; charset=utf-8"); // "text/html"
	 */
	static #mediaTypeOf(value) {
		return value.split(";", 1)[0].trim().toLowerCase();
	}

	/**
	 * Test whether a media type is application/json or a type/subtype+json type.
	 *
	 * @private
	 * @param {string} mediaType - Media type as returned by #mediaTypeOf
	 * @returns {boolean} True for a JSON media type
	 * @example
	 * Response.#isJsonMediaType("application/problem+json"); // true
	 * Response.#isJsonMediaType("application/atom+xml"); // false
	 */
	static #isJsonMediaType(mediaType) {
		if (mediaType === "application/json") {
			return true;
		}
		const slash = mediaType.indexOf("/");
		return slash > 0
			&& mediaType.endsWith("+json")
			&& mediaType.length > slash + 6
			&& mediaType.indexOf("/", slash + 1) === -1;
	}

	/**
	 * Test whether a Content-Type header value has a JSON media type.
	 * A value that is not a string is not JSON and never throws.
	 *
	 * @private
	 * @param {*} value - Content-Type header value of any type
	 * @returns {boolean} True when the value is a string with a JSON media type
	 * @example
	 * Response.#isJsonContentType("application/json; charset=utf-8"); // true
	 * Response.#isJsonContentType(42); // false
	 */
	static #isJsonContentType(value) {
		return typeof value === "string" && Response.#isJsonMediaType(Response.#mediaTypeOf(value));
	}

	/**
	 * Return a Content-Type value that can be used, or null. A value that is not
	 * a string, contains a control character, or is blank is not usable. A control
	 * character logs one warning per container. The control character test runs
	 * before the blank test, so a value of only a line feed warns and is ignored.
	 *
	 * @private
	 * @param {*} value - Content-Type value of any type
	 * @returns {string|null} The value as given, or null when it is not usable
	 * @example
	 * Response.#usableContentType("text/html"); // "text/html"
	 * Response.#usableContentType("   "); // null
	 */
	static #usableContentType(value) {
		if (typeof value !== "string") {
			return null;
		}
		if (CONTROL_CHARACTER.test(value)) {
			Response.#warnControlCharacter();
			return null;
		}
		if (value.trim() === "") {
			return null;
		}
		return value;
	}

	/**
	 * Find the format code that a Content-Type value names: the value equals the
	 * code or the Response.CONTENT_TYPE constant of one of the five formats.
	 *
	 * @private
	 * @param {string} contentType - A format code or a Response.CONTENT_TYPE value
	 * @returns {string|null} The format code, or null when nothing matches
	 * @example
	 * Response.#formatCodeOf("application/xml"); // "XML"
	 * Response.#formatCodeOf("HTML"); // "HTML"
	 */
	static #formatCodeOf(contentType) {
		for (const code of Response.#FORMAT_CODES) {
			if (contentType === code || contentType === Response.CONTENT_TYPE[code]) {
				return code;
			}
		}
		return null;
	}

	/**
	 * Get the Response.CONTENT_TYPE constant of the default format. The default format is
	 * the format that settings.contentType names, as a format code or a constant of one of
	 * the five formats. Any other value, such as Response.CONTENT_TYPE.CSV, "text/html" or
	 * undefined, gives the JSON constant. Never throws and never logs.
	 *
	 * @private
	 * @returns {string} A Response.CONTENT_TYPE constant of JSON, HTML, XML, RSS or TEXT
	 * @example
	 * // With settings.contentType "HTML" or Response.CONTENT_TYPE.HTML
	 * Response.#defaultFormatContentType(); // "text/html; charset=utf-8"
	 *
	 * @example
	 * // With settings.contentType Response.CONTENT_TYPE.CSV
	 * Response.#defaultFormatContentType(); // "application/json"
	 */
	static #defaultFormatContentType() {
		const code = Response.#formatCodeOf(Response.#settings.contentType);
		return Response.CONTENT_TYPE[code ?? "JSON"];
	}

	/**
	 * Select the format that a usable Content-Type value names. The value selects
	 * a format when it equals a format code or constant, or has the same media
	 * type as the constant of one of the five formats.
	 *
	 * @private
	 * @param {string|null} value - Result of #usableContentType
	 * @returns {string|null} The format code, or null when nothing is selected
	 * @example
	 * Response.#selectFormat("text/html; charset=utf-8"); // "HTML"
	 * Response.#selectFormat("application/atom+xml"); // null
	 */
	static #selectFormat(value) {
		if (value === null) {
			return null;
		}
		const named = Response.#formatCodeOf(value);
		if (named !== null) {
			return named;
		}
		const mediaType = Response.#mediaTypeOf(value);
		for (const code of Response.#FORMAT_CODES) {
			if (Response.#MEDIA_TYPES[code] === mediaType) {
				return code;
			}
		}
		return null;
	}

	/**
	 * Resolve a usable Content-Type value. A format code is replaced by the
	 * Response.CONTENT_TYPE constant of that format. Any other value is returned as given.
	 *
	 * @private
	 * @param {string} value - A usable Content-Type value
	 * @returns {string} The value to write to the header
	 * @example
	 * Response.#resolve("JSON"); // "application/json"
	 * Response.#resolve("application/problem+json"); // "application/problem+json"
	 */
	static #resolve(value) {
		return Response.#FORMAT_CODES.includes(value) ? Response.CONTENT_TYPE[value] : value;
	}

	/**
	 * Log the one-time warning for a Content-Type value that contains a control
	 * character. The warning never contains the value. A logging failure, thrown
	 * or returned as a rejected promise, never reaches the caller.
	 *
	 * @private
	 * @returns {void}
	 * @example
	 * Response.#warnControlCharacter();
	 */
	static #warnControlCharacter() {
		if (controlCharacterWarningLogged) {
			return;
		}
		controlCharacterWarningLogged = true;
		try {
			const result = DebugAndLog.warn(CONTROL_CHARACTER_WARNING);
			if (result && typeof result.catch === "function") {
				result.catch(() => {});
			}
		} catch {
			// A logging failure must not change the response that is built
		}
	}

	static #settings = {
		errorExpirationInSeconds: (60 * 3),
		routeExpirationInSeconds: 0,
		contentType: Response.CONTENT_TYPE.JSON
	};

	_clientRequest = null;
	_statusCode = 200;
	_headers = {};
	_body = null;

	/**
	 * Creates a new Response instance from the generic response template for the status code.
	 * The constructor calls `reset()`, so both follow the same rules.
	 * 
	 * The `Content-Type` of the response is the first of these that exists:
	 * 1. A `Content-Type` in `obj.headers`.
	 * 2. The `Content-Type` in the `headers` of the template for the format and status code.
	 * 3. The `Response.CONTENT_TYPE` value for the format.
	 * 
	 * A value that equals a format code (`"JSON"`, `"HTML"`, `"XML"`, `"RSS"` or `"TEXT"`) is replaced by the
	 * `Response.CONTENT_TYPE` value for that format. Any other value is used exactly as given, with no
	 * charset added. A `Content-Type` value that is not a string, is blank, or contains a control character
	 * (U+0000 to U+001F or U+007F, such as a line feed or carriage return) is ignored, and the next value in
	 * the order above is used. A warning that does not contain the value is logged once per container.
	 * 
	 * The format is chosen from `contentType` when it is given. Otherwise it is chosen from a `Content-Type`
	 * in `obj.headers` that equals a format code or constant, or has the same media type as a constant
	 * (the text before the first `;`, trimmed and compared in lower case, so `text/html` selects the HTML
	 * templates). When neither applies, the format is chosen from the body. With no body, it is the format
	 * of `settings.contentType` when that is one of the five formats (a format code or a `Response.CONTENT_TYPE`
	 * value), else JSON. A `Content-Type` value that selects no format, such as `application/atom+xml`,
	 * does not throw and is sent as given.
	 * 
	 * After construction, `setStatusCode()`, `setHeaders()` and `set()` without a body keep the `Content-Type`
	 * of the response, unless the headers they receive carry one. `setBody()` with a body sets `Content-Type`
	 * from that body. Call `addHeader('Content-Type', ...)` after the last `setBody()` to keep a custom value.
	 * 
	 * @param {ClientRequest} clientRequest - The client request object associated with this response
	 * @param {{statusCode: number, headers: Object, body: string|number|Object|Array}} [obj={}] - Initial response structure
	 * @param {string} [contentType=null] - Format for the response (a `Response.CONTENT_TYPE` value or format code such as `Response.CONTENT_TYPE.JSON`). When `null`, the format comes from a `Content-Type` in `obj.headers` that names or matches a format, else from the body. With no body, it is the format of `settings.contentType` when that is one of the five formats, else JSON
	 * @throws {Error} If `contentType` is not a supported format (`JSON`, `HTML`, `XML`, `RSS` or `TEXT`), including `Response.CONTENT_TYPE.JAVASCRIPT`, `CSS` and `CSV`. A `Content-Type` header value in `obj.headers` never throws.
	 * @example
	 * const response = new Response(clientRequest, { statusCode: 200, body: { success: true } });
	 * 
	 * @example
	 * const response = new Response(clientRequest, {}, Response.CONTENT_TYPE.HTML);
	 * 
	 * @example
	 * // A Content-Type header selects the HTML templates by media type and is kept as given
	 * const response = new Response(clientRequest, { statusCode: 200, headers: { "Content-Type": "text/html" } });
	 * response.getHeaders()["Content-Type"]; // "text/html"
	 */
	constructor(clientRequest, obj = {}, contentType = null) {
		this._clientRequest = clientRequest;
		this.reset(obj, contentType);
	};

	/**
	 * @typedef statusResponseObject
	 * @property {number} statusCode
	 * @property {object} headers
	 * @property {object|array} body
	 */

	/**
	 * Initializes the Response class with custom settings and response templates.
	 * Should be called once during application initialization, typically in Config.init() or at the top of index.js.
	 * 
	 * @param {Object} options - Configuration options with settings, jsonResponses, htmlResponses, xmlResponses, rssResponses, and textResponses properties
	 * @returns {void}
	 * @example
	 * Response.init({
	 *   settings: {
	 *     errorExpirationInSeconds: 300,
	 *     routeExpirationInSeconds: 3600,
	 *     contentType: Response.CONTENT_TYPE.JSON
	 *   },
	 *   jsonResponses: {
	 *     response404: {
	 *       statusCode: 404,
	 *       headers: { 'Content-Type': 'application/json' },
	 *       body: { error: 'Resource not found' }
	 *     }
	 *   }
	 * });
	 */
	static init = (options) => {
		if (!Response.#isInitialized) {

			Response.#isInitialized = true;

			if ( options?.settings ) {
				// merge settings using assign object
				//this.#settings = Object.assign({}, Response.#settings, options.settings);
				Response.#settings = { ...Response.#settings, ...options.settings };
			}
			if ( options?.jsonResponses ) {
				// merge settings using assign object
				//Response.#jsonResponses = Object.assign({}, Response.#jsonResponses, options.jsonResponses);
				Response.#jsonResponses = { ...Response.#jsonResponses, ...options.jsonResponses };
			}

			if ( options?.htmlResponses ) {
				// merge settings using assign object
				//Response.#htmlResponses = Object.assign({}, Response.#htmlResponses, options.htmlResponses);
				Response.#htmlResponses = { ...Response.#htmlResponses, ...options.htmlResponses };
			}
			
			if ( options?.xmlResponses ) {
				// merge settings using assign object
				//Response.#xmlResponses = Object.assign({}, Response.#xmlResponses, options.xmlResponses);
				Response.#xmlResponses = { ...Response.#xmlResponses, ...options.xmlResponses };
			}

			if ( options?.rssResponses ) {
				// merge settings using assign object
				//Response.#rssResponses = Object.assign({}, Response.#rssResponses, options.rssResponses);
				Response.#rssResponses = { ...Response.#rssResponses, ...options.rssResponses };
			}

			if ( options?.textResponses ) {
				// merge settings using assign object
				//Response.#textResponses = Object.assign({}, Response.#textResponses, options.textResponses);
				Response.#textResponses = { ...Response.#textResponses, ...options.textResponses };
			}
		}

	};

	/**
	 * Get information about response initialization
	 * @returns {{isInitialized: boolean, settings: Object}
	 */
	static info = () => {
		return {
			isInitialized: Response.#isInitialized,
			settings: Response.#settings,
		};
	};

	/**
	 * Resets all properties of the response to default values except those specified in the object.
	 * ClientRequest cannot be reset. Uses generic response templates based on status code.
	 * The template is chosen by the generic response module's response(statusCode), which
	 * includes its fallback to the template for the status code's class. A template with a
	 * null body clears the body.
	 * 
	 * The `Content-Type` of the response is the first of these that exists:
	 * 1. A `Content-Type` in `obj.headers`.
	 * 2. The `Content-Type` in the `headers` of the template for the format and status code.
	 * 3. The `Response.CONTENT_TYPE` value for the format.
	 * 
	 * A value that equals a format code (`"JSON"`, `"HTML"`, `"XML"`, `"RSS"` or `"TEXT"`) is replaced by the
	 * `Response.CONTENT_TYPE` value for that format. Any other value is used exactly as given, with no
	 * charset added. A `Content-Type` value that is not a string, is blank, or contains a control character
	 * (U+0000 to U+001F or U+007F, such as a line feed or carriage return) is ignored, and the next value in
	 * the order above is used. A warning that does not contain the value is logged once per container.
	 * When `obj.headers` is given, the other headers of the response are a copy of it, and the other headers
	 * of the template are not merged in. Otherwise they are a copy of the template's headers.
	 * 
	 * The format is chosen from `contentType` when it is given. Otherwise it is chosen from a `Content-Type`
	 * in `obj.headers` that equals a format code or constant, or has the same media type as a constant
	 * (the text before the first `;`, trimmed and compared in lower case, so `text/html` selects the HTML
	 * templates). When neither applies, the format is chosen from the body. With no body, it is the format
	 * of `settings.contentType` when that is one of the five formats (a format code or a `Response.CONTENT_TYPE`
	 * value), else JSON. A `Content-Type` value that selects no format, such as `application/atom+xml`,
	 * does not throw and is sent as given.
	 * 
	 * Called with no argument or `null`, `reset()` resets the response to status 200 and the 200 template
	 * of the default format.
	 * 
	 * @param {{statusCode: number|string, headers: Object, body: string|number|Object|Array}} [obj] - Properties to set after reset. When omitted or `null`, the response is reset to status 200 and the 200 template of the default format
	 * @param {string} [contentType=null] - Format for the response (a `Response.CONTENT_TYPE` value or format code such as `Response.CONTENT_TYPE.JSON`). When `null`, the format comes from a `Content-Type` in `obj.headers` that names or matches a format, else from the body. With no body, it is the format of `settings.contentType` when that is one of the five formats, else JSON
	 * @returns {void}
	 * @throws {Error} If `contentType` is not a supported format (`JSON`, `HTML`, `XML`, `RSS` or `TEXT`), including `Response.CONTENT_TYPE.JAVASCRIPT`, `CSS` and `CSV`. A `Content-Type` header value in `obj.headers` never throws.
	 * @example
	 * response.reset({ statusCode: 404 });
	 * 
	 * @example
	 * // No argument: status 200 and the 200 template of the default format
	 * response.reset();
	 * 
	 * @example
	 * response.reset({ statusCode: 200, body: { data: results } }, Response.CONTENT_TYPE.JSON);
	 * 
	 * @example
	 * // A Content-Type header that is not one of the five constants does not throw
	 * response.reset({ statusCode: 200, headers: { "Content-Type": "application/atom+xml" } });
	 * response.getHeaders()["Content-Type"]; // "application/atom+xml"
	 */
	reset = (obj, contentType = null) => {

		let newObj = {};

		newObj.statusCode = obj?.statusCode ?? 200;

		const supplied = Response.#usableContentType(obj?.headers?.["Content-Type"]);

		if (contentType === null) {
			const code = Response.#selectFormat(supplied);
			if (code !== null) {
				contentType = Response.CONTENT_TYPE[code];
			} else {
				const result = Response.inspectBodyContentType(obj?.body ?? null);
				contentType = (result !== null) ? result : Response.#defaultFormatContentType();
			}
		}

		const genericResponses = Response.getGenericResponses(contentType);
		const template = genericResponses.response(newObj.statusCode);

		newObj.headers = { ...(obj?.headers ?? template.headers) };
		newObj.body = obj?.body ?? template.body;

		this.set(newObj, contentType);

		const templateValue = Response.#usableContentType(template.headers?.["Content-Type"]);
		this.addHeader('Content-Type', Response.#resolve(
			supplied ?? templateValue ?? Response.CONTENT_TYPE[Response.#formatCodeOf(contentType)]
		));

		if (newObj.body === null) {
			this._body = null;
		}
	};

	/**
	 * Sets properties of the response, overwriting only the supplied properties.
	 * A falsy statusCode, headers, or body is not assigned and the current value stays.
	 * Use reset() to clear all properties, setBodyToNull() to send no body. ClientRequest cannot be set.
	 * 
	 * When `contentType` is `null`, the `Content-Type` header is set as follows. A call without a truthy
	 * body keeps the existing `Content-Type`, unless `obj.headers` carries a `Content-Type`, which then wins.
	 * A call with a truthy body sets `Content-Type` from that body, unless `obj.headers` carries one.
	 * When the response has no `Content-Type` header, the type of its current body is used, else `settings.contentType`.
	 * 
	 * @param {{statusCode: number|string, headers: Object, body: string|number|Object|Array}} obj - Properties to set
	 * @param {string} [contentType=null] - Content type (use Response.CONTENT_TYPE values)
	 * @returns {void}
	 * @example
	 * response.set({ statusCode: 201, body: { id: newId } });
	 * 
	 * @example
	 * response.set({ headers: { 'X-Custom-Header': 'value' } });
	 */
	set = (obj, contentType = null) => {

		// The body is evidence for Content-Type only when this call assigns it
		const isBodyAssigned = Boolean(obj?.body);

		if (contentType === null) {
			const result = Response.inspectContentType({
				headers: obj.headers,
				body: isBodyAssigned ? obj.body : null
			});
			const thisResult = this.inspectContentType();
			contentType = result || thisResult || Response.#settings.contentType;
		}

		if (obj?.statusCode) this._statusCode = parseInt(obj.statusCode);
		if (obj?.headers) this._headers = obj.headers;
		if (isBodyAssigned) this._body = obj.body;

		this.addHeader('Content-Type', contentType);
	}

	/**
	 * Gets the current status code of the response.
	 * 
	 * @returns {number} Current status code
	 * @example
	 * const statusCode = response.getStatusCode();
	 * console.log(`Response status: ${statusCode}`);
	 */
	getStatusCode = () => {
		return this._statusCode;
	};

	/**
	 * Gets the current headers of the response.
	 * 
	 * @returns {Object} Current headers object
	 * @example
	 * const headers = response.getHeaders();
	 * console.log(headers['Content-Type']);
	 */
	getHeaders = () => {
		return this._headers;
	};

	/**
	 * Gets the current body of the response.
	 * 
	 * @returns {Object|Array|string|number|null} Current body content
	 * @example
	 * const body = response.getBody();
	 * console.log(body);
	 */
	getBody = () => {
		return this._body;
	};

	/**
	 * Gets the default content type from settings.
	 * 
	 * @returns {string} Default content type string
	 * @example
	 * const contentType = Response.getContentType();
	 * console.log(`Default content type: ${contentType}`);
	 */
	static getContentType() {
		return Response.#settings.contentType;
	};

	/**
	 * Gets the error expiration time in seconds from settings.
	 * 
	 * @returns {number} Error expiration time in seconds
	 * @example
	 * const expiration = Response.getErrorExpirationInSeconds();
	 * console.log(`Error cache expires in ${expiration} seconds`);
	 */
	static getErrorExpirationInSeconds() {
		return Response.#settings.errorExpirationInSeconds;
	};
	
	/**
	 * Gets the route expiration time in seconds from settings.
	 * 
	 * @returns {number} Route expiration time in seconds
	 * @example
	 * const expiration = Response.getRouteExpirationInSeconds();
	 * console.log(`Route cache expires in ${expiration} seconds`);
	 */
	static getRouteExpirationInSeconds() {
		return Response.#settings.routeExpirationInSeconds;
	};

	/**
	 * Inspects the body and headers to determine the content type.
	 * Checks headers first, then body content.
	 * 
	 * @param {{headers: Object, body: Object|Array|string|number|null}} obj - Object to inspect
	 * @returns {string|null} The determined content type, or null if cannot be determined
	 * @example
	 * const contentType = Response.inspectContentType({ 
	 *   headers: { 'Content-Type': 'application/json' }, 
	 *   body: { data: 'test' } 
	 * });
	 */
	static inspectContentType = (obj) => {
		const headerResult = Response.inspectHeaderContentType(obj.headers);
		const bodyResult = Response.inspectBodyContentType(obj.body);
		return (headerResult !== null) ? headerResult : bodyResult;
	}

	/**
	 * Inspects the body to determine the content type based on content.
	 * Detects HTML, RSS, XML, TEXT, or JSON based on body structure.
	 * 
	 * @param {Object|Array|string|number|null} body - Body content to inspect
	 * @returns {string|null} The determined content type, or null if body is null
	 * @example
	 * const contentType = Response.inspectBodyContentType('<html></html>');
	 * // Returns Response.CONTENT_TYPE.HTML
	 */
	static inspectBodyContentType = (body) => {
		if (body !== null) {
			if (typeof body === 'string') {
				if (body.includes('</html>')) {
					return Response.CONTENT_TYPE.HTML;
				} else if (body.includes('</rss>')) {
					return Response.CONTENT_TYPE.RSS;
				} else if (body.includes('<?xml')) {
					return Response.CONTENT_TYPE.XML;
				} else {
					return Response.CONTENT_TYPE.TEXT;
				}
			} else {
				return Response.CONTENT_TYPE.JSON;
			}
		}
		return null;
	}

	/**
	 * Inspects the headers to determine the content type.
	 * 
	 * @param {Object} headers - Headers object to inspect
	 * @returns {string|null} The content type from headers, or null if not found
	 * @example
	 * const contentType = Response.inspectHeaderContentType({ 'Content-Type': 'application/json' });
	 */
	static inspectHeaderContentType = (headers) => {
		return (headers && 'Content-Type' in headers ? headers['Content-Type'] : null);
	}

	/**
	 * Inspects this response's content type by checking headers and body.
	 * 
	 * @returns {string|null} The determined content type, or null if cannot be determined
	 * @example
	 * const contentType = response.inspectContentType();
	 */
	inspectContentType = () => {
		return Response.inspectContentType({headers: this._headers, body: this._body});
	}

	/**
	 * Inspects this response's body to determine content type.
	 * 
	 * @returns {string|null} Content type determined from the current body
	 * @example
	 * response.setBody({ data: 'test' });
	 * const contentType = response.inspectBodyContentType();
	 * // Returns Response.CONTENT_TYPE.JSON
	 */
	inspectBodyContentType = () => {
		return Response.inspectBodyContentType(this._body);
	}

	/**
	 * Inspects this response's headers to determine content type.
	 * 
	 * @returns {string|null} Content type determined from the current headers
	 * @example
	 * const contentType = response.inspectHeaderContentType();
	 */
	inspectHeaderContentType = () => {
		return Response.inspectHeaderContentType(this._headers);
	}

	/**
	 * Gets the current content type of the response by inspecting headers and body.
	 * Returns the default content type from settings if none is determined.
	 * 
	 * @returns {string} Content type string value
	 * @example
	 * const contentType = response.getContentType();
	 * console.log(`Response content type: ${contentType}`);
	 */
	getContentType = () => {
		// Default content type is JSON
		let defaultContentType = Response.#settings.contentType;
		let contentType = this.inspectContentType();
		if (contentType === null) {
			contentType = defaultContentType;
		}
		return contentType;
	};
	
	/**
	 * Gets the content type code (key) for the response.
	 * Returns the key from CONTENT_TYPE object that matches the current content type.
	 * An exact match with a `Response.CONTENT_TYPE` value is tried first. Otherwise the media type
	 * (the text before the first `;`, trimmed and compared in lower case) is matched, so `text/html`
	 * returns `HTML` and `application/json; charset=utf-8` returns `JSON`. A JSON media type
	 * (`application/json` or a `+json` type) with no other match returns `JSON`.
	 * The response log carries this code.
	 * 
	 * @returns {string|undefined} Content type code (e.g., 'JSON', 'HTML', 'XML'), or `undefined` when nothing matches or the content type is not a string
	 * @example
	 * const code = response.getContentTypeCode();
	 * // Returns 'JSON' if content type is 'application/json'
	 * 
	 * @example
	 * // A media type match, with no charset in the header
	 * response.addHeader("Content-Type", "text/html");
	 * response.getContentTypeCode(); // "HTML"
	 * 
	 * @example
	 * // A custom type that matches no format
	 * response.addHeader("Content-Type", "application/atom+xml");
	 * response.getContentTypeCode(); // undefined
	 */
	getContentTypeCode = () => {
		const contentTypeStr = this.getContentType();
		const contentTypeCodes = Object.keys(Response.CONTENT_TYPE);
		// loop through CONTENT_TYPE and find the index of the contentTypeStr
		for (let i = 0; i < contentTypeCodes.length; i++) {
			if (Response.CONTENT_TYPE[contentTypeCodes[i]] === contentTypeStr) {
				return contentTypeCodes[i];
			}
		}
		// A non-string content type has no media type to match
		if (typeof contentTypeStr !== "string") {
			return undefined;
		}
		// No exact match: match by media type, ignoring parameters such as charset
		const mediaType = Response.#mediaTypeOf(contentTypeStr);
		for (let i = 0; i < contentTypeCodes.length; i++) {
			if (Response.#MEDIA_TYPES[contentTypeCodes[i]] === mediaType) {
				return contentTypeCodes[i];
			}
		}
		return Response.#isJsonMediaType(mediaType) ? "JSON" : undefined;
	}

	/**
	 * Sets the status code of the response, overwriting the current value.
	 * The `Content-Type` and the body are kept, so `setStatusCode()` can be called before or
	 * after `setBody()`.
	 * 
	 * @param {number} statusCode - HTTP status code (e.g., 200, 404, 500)
	 * @returns {void}
	 * @example
	 * response.setStatusCode(201);
	 * 
	 * @example
	 * // The Content-Type implied by the body is kept
	 * response.setBody('<html><body>Hello</body></html>');
	 * response.setStatusCode(404);
	 * response.getHeaders()["Content-Type"]; // "text/html; charset=utf-8"
	 */
	setStatusCode = (statusCode) => {
		this.set({statusCode: statusCode});
	};

	/**
	 * Sets the headers of the response, overwriting the current headers.
	 * The previous `Content-Type` is copied into the new headers when they have no `"Content-Type"` key,
	 * so it is kept. A `"Content-Type"` key in `headers` with a truthy value replaces it.
	 * 
	 * @param {Object} headers - Headers object with key-value pairs
	 * @returns {void}
	 * @example
	 * response.setHeaders({ 'Content-Type': 'application/json', 'X-Custom': 'value' });
	 */
	setHeaders = (headers) => {
		this.set({headers: headers});
	};

	/**
	 * Sets the body of the response, overwriting the current body.
	 * A falsy body (null, undefined, '', 0, or false) is not assigned and the previous body
	 * stays, and so does the `Content-Type`. To send a response with no body use setBodyToNull();
	 * to restore the template body use reset().
	 * A truthy body sets the `Content-Type` from that body, replacing the current value.
	 * Call `addHeader('Content-Type', ...)` after `setBody()` to keep a custom value.
	 * 
	 * @param {string|number|Object|Array} body - Response body content
	 * @returns {void}
	 * @example
	 * response.setBody({ message: 'Success', data: results });
	 * 
	 * @example
	 * response.setBody('<html><body>Hello</body></html>');
	 */
	setBody = (body) => {
		this.set({body: body});
	};

	/**
	 * Removes the body from the response by setting it to null, so the response is sent
	 * with no content. Use it for a 202 Accepted or a 204 No Content.
	 *
	 * setBody(null) cannot do this: setBody() ignores null and other falsy values and
	 * leaves the previous body in place, which for a new response is the template body
	 * such as {"message":"Success"}.
	 *
	 * Only the body changes. The status code and the headers, including Content-Type, stay as
	 * they are, and finalize() returns body: null. finalize() still adds Cache-Control and
	 * Expires from routeExpirationInSeconds to a status below 400 unless you set them, so
	 * set Cache-Control yourself on a 202 or 204 that must not be cached.
	 *
	 * After this call, reset() restores a template body, setBody() with a truthy value assigns
	 * that value, and addToJsonBody() and setMessage() build a new JSON body.
	 *
	 * See docs/01-advanced-implementation-for-web-service/response-management.md.
	 *
	 * @returns {void}
	 * @example
	 * // 204 No Content after a delete
	 * response.setStatusCode(204);
	 * response.setBodyToNull();
	 * return response.finalize();
	 *
	 * @example
	 * // 202 Accepted that must not be cached
	 * response.setStatusCode(202);
	 * response.setBodyToNull();
	 * response.addHeader('Cache-Control', 'no-store');
	 * response.addHeader('Expires', '0');
	 * return response.finalize();
	 */
	setBodyToNull = () => {
		this._body = null;
	};

	/**
	 * Gets the generic response templates for the specified content type.
	 * Generic responses are either provided by default or loaded during Response.init().
	 * 
	 * @param {string} contentType - Content type (use Response.CONTENT_TYPE values or codes like 'JSON', 'HTML')
	 * @returns {Object} Generic response object with response templates
	 * @throws {Error} If content type is not implemented
	 * @example
	 * const jsonResponses = Response.getGenericResponses(Response.CONTENT_TYPE.JSON);
	 * const response404 = jsonResponses.response(404);
	 */
	static getGenericResponses = (contentType) => {
		if (contentType === Response.CONTENT_TYPE.JSON || contentType === 'JSON') {
			return Response.#jsonResponses;
		} else if (contentType === Response.CONTENT_TYPE.HTML || contentType === 'HTML') {
			return Response.#htmlResponses;
		} else if (contentType === Response.CONTENT_TYPE.RSS || contentType === 'RSS') {
			return Response.#rssResponses;
		} else if (contentType === Response.CONTENT_TYPE.XML || contentType === 'XML') {
			return Response.#xmlResponses;
		} else if (contentType === Response.CONTENT_TYPE.TEXT || contentType === 'TEXT') {
			return Response.#textResponses;
		} else {
			throw new Error(`Content Type: ${contentType} is not implemented for getResponses. Response.CONTENT_TYPES[JSON|HTML|XML|RSS|TEXT] must be used. Perform a custom implementation by extending the Response class.`);
		}
	}

	/**
	 * Adds or updates a header in the response.
	 * If the header exists, its value is updated; otherwise, it's added.
	 * 
	 * @param {string} key - Header name
	 * @param {string} value - Header value
	 * @returns {void}
	 * @example
	 * response.addHeader('X-Request-ID', '12345');
	 * response.addHeader('Cache-Control', 'no-cache');
	 */
	addHeader = (key, value) => {
		this._headers[key] = value;
	};

	/**
	 * Adds properties to the JSON body by merging with existing body.
	 * Only works if the current body is an object.
	 * 
	 * @param {Object} obj - Object with properties to add to the body
	 * @returns {void}
	 * @example
	 * response.setBody({ message: 'Success' });
	 * response.addToJsonBody({ timestamp: Date.now(), version: '1.0' });
	 * // Body is now: { message: 'Success', timestamp: ..., version: '1.0' }
	 */
	addToJsonBody = (obj) => {
		if (typeof this._body === 'object') {
			this._body = Object.assign({}, this._body, obj);
		}
	};

	/**
	 * Sets a message or messages property on the JSON response body.
	 * If the body is not a JSON object, this method is a no-op.
	 * Does not alter the status code or headers.
	 *
	 * @param {string|Array<string>} message - A single message string or array of message strings
	 * @returns {void}
	 * @example
	 * // Single message
	 * response.setMessage("Invalid parameter: limit");
	 * // body becomes: { ...existingBody, message: "Invalid parameter: limit" }
	 *
	 * @example
	 * // Multiple messages
	 * response.setMessage(["Invalid parameter: limit", "Invalid parameter: offset"]);
	 * // body becomes: { ...existingBody, messages: ["Invalid parameter: limit", "Invalid parameter: offset"] }
	 */
	setMessage = (message) => {
		if (Array.isArray(message)) {
			this.addToJsonBody({ messages: message });
		} else {
			this.addToJsonBody({ message: message });
		}
	};

	/**
	 * Converts the response to a plain object.
	 * 
	 * @returns {{statusCode: number, headers: Object, body: null|string|Array|Object}} Response as object
	 * @example
	 * const obj = response.toObject();
	 * console.log(obj.statusCode, obj.headers, obj.body);
	 */
	toObject = () => {
		return {
			statusCode: this._statusCode,
			headers: this._headers,
			body: this._body
		};
	};

	/**
	 * Converts the response to a JSON string.
	 * 
	 * @returns {string} JSON string representation of the response
	 * @example
	 * const jsonString = response.toString();
	 * console.log(jsonString);
	 */
	toString = () => {
		return JSON.stringify(this.toObject());
	};

	/**
	 * Converts the response to an object for JSON.stringify().
	 * Used automatically by JSON.stringify when serializing the response.
	 * 
	 * @returns {{statusCode: number, headers: Object, body: null|string|Array|Object}} Response as object
	 * @example
	 * const json = JSON.stringify(response);
	 */
	toJSON = () => {
		return this.toObject();
	};

	/**
	 * Finalizes and prepares the response for sending to the client.
	 * Handles body stringification, sets appropriate headers (CORS, caching, execution time),
	 * and logs the response to CloudWatch. If body is an object/array, it's stringified.
	 * For a JSON media type (`application/json` or a `+json` type such as `application/problem+json`,
	 * with or without parameters such as `charset`), string/number bodies are wrapped in an array
	 * and the body is stringified as JSON. Any other `Content-Type` sends the body as `${body}`.
	 * 
	 * The 404 built for a body of `404`, and the 500 built after a serialization or header error,
	 * are JSON whatever `settings.contentType` is. The 500 built for an `Error` body uses the
	 * default format: the format of `settings.contentType` when it is one of the five formats, else JSON.
	 * 
	 * Note: Application-set `Cache-Control` and `Expires` headers (via `addHeader()`)
	 * take precedence over config defaults (`routeExpirationInSeconds` and
	 * `errorExpirationInSeconds`). If neither header is pre-set by the application,
	 * `finalize()` applies config-derived values as before.
	 * 
	 * When a referrer allow-list is set, `Access-Control-Allow-Origin` is sent only for an accepted referrer.
	 * 
	 * @returns {{statusCode: number, headers: Object, body: string}} Finalized response ready for Lambda return
	 * @example
	 * response.setStatusCode(200);
	 * response.setBody({ data: results });
	 * return response.finalize();
	 * 
	 * @example
	 * // Finalize handles errors automatically
	 * response.setBody(new Error('Something failed'));
	 * return response.finalize(); // Returns 500 error response
	 * 
	 * @example
	 * // Override default cache headers per-response
	 * response.addHeader("Cache-Control", "no-store");
	 * response.addHeader("Expires", "0");
	 * return response.finalize(); // Preserves application-set cache headers
	 */
	finalize = () => {

		let bodyAsString = null;

		try {
			// if the header response type is not set, determine from contents of body. default to json
			if (!('Content-Type' in this._headers)) {
				this._headers['Content-Type'] = this.getContentType();
			}

			// If body is of type error then set status to 500
			if (this._body instanceof Error) {
				this.reset({statusCode: 500});
			}

			if (this._body !== null) { // we'll keep null as null

				// if response type is JSON we need to make sure we respond with stringified json
				if (Response.#isJsonContentType(this._headers['Content-Type'])) {

					// body is a string or number, place in array (unless the number is 404, then that signifies not found)
					if (typeof this._body === 'string' || typeof this._body === 'number') {
						if (this._body === 404) {
							this.reset({statusCode: 404}, Response.CONTENT_TYPE.JSON);
						} else {
							this._body = [this._body];
						}
					}

					// body is presumably an object or array, so stringify
					bodyAsString = JSON.stringify(this._body);

				} else { // if response type is not json we need to respond with a string (or null but we already did a null check)
					bodyAsString = `${this._body}`;
				}
			}
		
		} catch (error) {
			/* Log the error */
			DebugAndLog.error(`Error Finalizing Response: ${error.message}`, error.stack);
			this.reset({statusCode: 500}, Response.CONTENT_TYPE.JSON);
			bodyAsString = JSON.stringify(this._body); // we reset to 500 so stringify it
		}

		try {
			if (ClientRequest.requiresValidReferrer()) {
				this.addHeader("Referrer-Policy", "strict-origin-when-cross-origin");
				// >! Vary: Origin is sent whether or not the referrer was accepted, so a shared cache can't serve one origin's response to another
				this.addHeader("Vary", "Origin");
				// >! ACAO only for an accepted referrer, built from the parsed host. A rejected referrer gets no ACAO header
				ReferrerMatcher.setAllowOriginHeader(this._headers, "Access-Control-Allow-Origin", ReferrerMatcher.accessControlAllowOrigin(this._clientRequest));
			} else {
				this.addHeader("Access-Control-Allow-Origin", "*");
			}

			if (this._statusCode >= 400) {
				if (!('Expires' in this._headers)) {
					this.addHeader("Expires", (new Date(Date.now() + ( Response.#settings.errorExpirationInSeconds * 1000))).toUTCString());
				}
				if (!('Cache-Control' in this._headers)) {
					this.addHeader("Cache-Control", "max-age="+Response.#settings.errorExpirationInSeconds);
				}
			} else if (Response.#settings.routeExpirationInSeconds > 0 ) {
				if (!('Expires' in this._headers)) {
					this.addHeader("Expires", (new Date(Date.now() + ( Response.#settings.routeExpirationInSeconds * 1000))).toUTCString());
				}
				if (!('Cache-Control' in this._headers)) {
					this.addHeader("Cache-Control", "max-age="+Response.#settings.routeExpirationInSeconds);
				}
			}

			this.addHeader('x-exec-ms', `${this._clientRequest.getFinalExecutionTime()}`);

			this._log(bodyAsString);
		} catch (error) {
			DebugAndLog.error(`Error Finalizing Response: Header and Logging Block: ${error.message}`, error.stack);
			this.reset({statusCode: 500}, Response.CONTENT_TYPE.JSON);
			bodyAsString = JSON.stringify(this._body); // we reset to 500 so stringify it
		}

		// Flush Powertools metrics at end of invocation (never throws)
		flushMetrics();

		return {
			statusCode: this._statusCode,
			headers: this._headers,
			body: bodyAsString
		};
		
	};
	
	/** 
	 * Logs the ClientRequest and Response to CloudWatch.
	 * Formats a log entry for parsing in CloudWatch Dashboard with fields:
	 * statusCode, bytes, contentType, execms, clientIp, userAgent, origin, referrer, resource, queryKeys, routeLog, queryLog, apiKey.
	 * The nine request-derived fields (clientIp through apiKey) are sanitized: "|" (the field delimiter)
	 * and control characters (0x00-0x1F, 0x7F) are removed, and empty values are logged as "-".
	 * 
	 * @param {string} bodyAsString - The stringified response body
	 * @returns {void}
	 * @private
	 */
	_log(bodyAsString) {

		try {

			/* These are pushed onto the array in the same order that the CloudWatch
			query is expecting to parse out. 
			-- NOTE: If you add any here, be sure to update the Dashboard template --
			-- that parses response logs in template.yml !!                        --
			-- loggingType, statusCode, bodySize, execTime, clientIP, userAgent, origin, referrer, route, params, key
			*/

			const loggingType = "RESPONSE";
			const statusCode = this._statusCode;
			const bytes = this._body !== null ? Buffer.byteLength(bodyAsString, 'utf8') : 0; // calculate byte size of response.body
			const contentType = this.getContentTypeCode();
			const execms = this._clientRequest.getFinalExecutionTime();
			const clientIp = this._clientRequest.getClientIp();
			const userAgent = this._clientRequest.getClientUserAgent();
			const origin = this._clientRequest.getClientOrigin();
			const referrer = this._clientRequest.getClientReferrer(true);
			const {resource, queryKeys, routeLog, queryLog, apiKey } = this._clientRequest.getRequestLog();

			let logFields = [];
			logFields.push(statusCode);
			logFields.push(bytes);
			logFields.push(contentType);
			logFields.push(execms);
			// >! Every request-derived field goes through sanitizeLogField() so "|" and control characters can't add or shift log fields
			logFields.push(sanitizeLogField(clientIp));
			logFields.push(sanitizeLogField(userAgent));
			logFields.push(sanitizeLogField(origin));
			logFields.push(sanitizeLogField(referrer));
			logFields.push(sanitizeLogField(resource)); // path includes any path parameter keys (not values)
			logFields.push(sanitizeLogField(queryKeys)); // just the keys used in query string (no values)
			logFields.push(sanitizeLogField(routeLog)); // custom set routePath with values
			logFields.push(sanitizeLogField(queryLog)); // custom set keys with values
			logFields.push(sanitizeLogField(apiKey));

			/* Join array together into single text string delimited by ' | ' */
			const msg = logFields.join(" | ");

			/* send it to CloudWatch via DebugAndLog.log() */
			DebugAndLog.log(msg, loggingType);

		} catch (error) {
			DebugAndLog.error(`Error Logging Response: ${error.message}`, error.stack);
		}

	};
};

module.exports = Response;