/**
 * Test: Cache.generateResponseForAPIGateway() one-time warning
 *
 * Purpose: Verify that, while a referrer allow-list is set and parameters.clientRequest
 * is missing or has no isAuthorizedReferrer function, the method logs exactly one
 * DebugAndLog.warn per module instance, that the warning names the clientRequest
 * parameter and holds no header value, and that no access-control-allow-origin header
 * is sent on any of those responses.
 *
 * Setup:
 * - ClientRequest.init({ referrers: ["example.com"] }) sets the allow-list
 * - Cache.prototype.generateResponseForAPIGateway is called with a stub `this`
 *   (the method reads only getResponse(), getCacheControlHeaderValue() and
 *   getSourceStatus(), so no Cache.init() is needed)
 * - DebugAndLog.warn is spied on with an empty implementation
 *
 * Teardown:
 * - The allow-list saved in beforeAll is restored in afterAll
 * - The DebugAndLog.warn spy is restored in afterAll
 *
 * Known Issues:
 * - The warning flag is one boolean per module instance, so every call is made once in
 *   beforeAll and the tests below assert on what that run captured. No other test file
 *   may share this module instance. Every other CORS test
 *   for generateResponseForAPIGateway() that omits clientRequest belongs here, not in
 *   cache-api-gateway-cors-unit-tests.jest.mjs.
 *
 * Related Tests:
 * - test/cache/cache-api-gateway-cors-unit-tests.jest.mjs
 * - test/cache/cache-api-gateway-cors-integration-tests.jest.mjs
 *
 * Validates: Requirements 7.5, 9.3, 9.6
 */
import { describe, it, expect, beforeAll, afterAll, jest } from "@jest/globals";

const { Cache } = await import("../../src/lib/dao-cache.js");
const ClientRequest = (await import("../../src/lib/tools/ClientRequest.class.js")).default;
const DebugAndLog = (await import("../../src/lib/tools/DebugAndLog.class.js")).default;

// Header values that must never appear in the warning message.
const CACHED_ETAG = "\"etag-warning-test-1\"";
const CACHED_ORIGIN = "https://cached-origin.example.net";
const CACHED_VARY = "Accept-Encoding";
const CACHE_CONTROL_VALUE = "max-age=123";
const DATA_SOURCE_VALUE = "warning-test-source";

/**
 * Build a stub `this` for Cache.prototype.generateResponseForAPIGateway().
 * Each getResponse() call returns a fresh response object.
 *
 * @returns {{getResponse: Function, getCacheControlHeaderValue: Function, getSourceStatus: Function}}
 */
function buildCacheStub() {
	return {
		getResponse: () => ({
			statusCode: "200",
			headers: {
				"content-type": "application/json",
				etag: CACHED_ETAG,
				"access-control-allow-origin": CACHED_ORIGIN,
				vary: CACHED_VARY
			},
			body: "{}"
		}),
		getCacheControlHeaderValue: () => CACHE_CONTROL_VALUE,
		getSourceStatus: () => DATA_SOURCE_VALUE
	};
}

/**
 * Find the access-control-allow-origin key in a headers object, in any letter case.
 *
 * @param {Object} headers Response headers
 * @returns {string[]} Matching keys
 */
function findAcaoKeys(headers) {
	return Object.keys(headers).filter((key) => key.toLowerCase() === "access-control-allow-origin");
}

describe("Cache.generateResponseForAPIGateway() one-time warning", () => {
	let savedReferrers;
	let savedParameters;
	let warnSpy;
	const warnMessages = [];
	const responses = [];

	beforeAll(() => {
		savedReferrers = ClientRequest.getReferrerWhiteList();
		savedParameters = ClientRequest.getParameterValidations();

		// Capture the messages in a plain array so they survive the per-test mock restore
		warnSpy = jest.spyOn(DebugAndLog, "warn").mockImplementation((message) => {
			warnMessages.push(String(message));
		});
		ClientRequest.init({ referrers: ["example.com"] });

		const stub = buildCacheStub();
		const generate = (parameters) => Cache.prototype.generateResponseForAPIGateway.call(stub, parameters);

		// Five calls without clientRequest
		responses.push(generate({}));
		responses.push(generate({ ifNoneMatch: "\"other\"" }));
		responses.push(generate({ clientRequest: undefined }));
		responses.push(generate({ clientRequest: null }));
		responses.push(generate({ ifNoneMatch: CACHED_ETAG }));

		// Two calls with an object that has no isAuthorizedReferrer function
		responses.push(generate({ clientRequest: {} }));
		responses.push(generate({ clientRequest: {} }));
	});

	afterAll(() => {
		ClientRequest.init({ referrers: savedReferrers, parameters: savedParameters });
		warnSpy.mockRestore();
		jest.restoreAllMocks();
	});

	it("runs with an allow-list set and makes seven calls", () => {
		expect(ClientRequest.requiresValidReferrer()).toBe(true);
		expect(responses).toHaveLength(7);
	});

	it("logs exactly one DebugAndLog.warn for the seven calls", () => {
		expect(warnMessages).toHaveLength(1);
	});

	it("names the clientRequest parameter in the warning", () => {
		expect(warnMessages[0]).toContain("clientRequest");
	});

	it("puts no header value in the warning", () => {
		expect(warnMessages).toHaveLength(1);
		for (const headerValue of [CACHED_ETAG, CACHED_ORIGIN, CACHED_VARY, CACHE_CONTROL_VALUE, DATA_SOURCE_VALUE, "example.com"]) {
			expect(warnMessages[0]).not.toContain(headerValue);
		}
	});

	it("sends no access-control-allow-origin, in any letter case, on any of the seven responses", () => {
		for (const response of responses) {
			expect(findAcaoKeys(response.headers)).toEqual([]);
		}
	});

	it("never sends a wildcard value on any of the seven responses", () => {
		for (const response of responses) {
			expect(Object.values(response.headers)).not.toContain("*");
		}
	});

	it("keeps cache-control and x-cprxy-data-source on every response", () => {
		for (const response of responses) {
			expect(response.headers["cache-control"]).toBe(CACHE_CONTROL_VALUE);
			expect(response.headers["x-cprxy-data-source"]).toBe(DATA_SOURCE_VALUE);
		}
	});
});
