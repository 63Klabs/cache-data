/**
 * Test: Cache.generateResponseForAPIGateway() CORS headers
 *
 * Purpose: Verify the access-control-allow-origin and vary headers that
 * generateResponseForAPIGateway() sends, with and without a referrer allow-list,
 * with and without parameters.clientRequest, on a 200 and on a 304.
 *
 * Setup:
 * - The method is called with Cache.prototype.generateResponseForAPIGateway.call(stub, parameters).
 *   The stub supplies getResponse(), getCacheControlHeaderValue() and getSourceStatus().
 *   There is no Cache.init() call.
 * - ClientRequest.init() sets the allow-list. The original allow-list and parameter
 *   validations are saved in beforeAll and restored in afterEach.
 * - DebugAndLog.warn is spied on with an empty implementation.
 *
 * Teardown:
 * - ClientRequest.init() restores the saved configuration, and jest.restoreAllMocks().
 *
 * Known Issues:
 * - The one-time "clientRequest missing" warning is one flag per module instance, so it is
 *   asserted in cache-api-gateway-cors-warning-unit-tests.jest.mjs, not here. Every
 *   allow-list case in this file passes a clientRequest, except the no-throw checks of
 *   Requirement 7.1, which do not assert on the warning.
 *
 * Related Tests:
 * - test/cache/cache-api-gateway-cors-warning-unit-tests.jest.mjs
 * - test/cache/cache-api-gateway-cors-integration-tests.jest.mjs
 * - test/cache/cache-api-gateway-cors-property-tests.jest.mjs
 */
import { describe, it, expect, jest, beforeAll, afterEach } from "@jest/globals";
import { Cache } from "../../src/lib/dao-cache.js";
import { ClientRequest } from "../../src/lib/tools/index.js";
import DebugAndLog from "../../src/lib/tools/DebugAndLog.class.js";
import { testEventA } from "../helpers/test-event.js";
import { testContextA } from "../helpers/test-context.js";

const ETAG = "\"e1\"";
const CACHE_CONTROL = "max-age=300";
const DATA_SOURCE = "test-source";
const BODY = "{}";

/**
 * Build the stub used as `this` for generateResponseForAPIGateway().
 *
 * @param {Object<string, string>} [extraHeaders={}] - Headers added to the cached response
 * @returns {{getResponse: function(): Object, getCacheControlHeaderValue: function(): string, getSourceStatus: function(): string}} The stub
 */
const buildStub = (extraHeaders = {}) => ({
	getResponse: () => ({
		statusCode: "200",
		headers: { "content-type": "application/json", etag: ETAG, ...extraHeaders },
		body: BODY
	}),
	getCacheControlHeaderValue: () => CACHE_CONTROL,
	getSourceStatus: () => DATA_SOURCE
});

/**
 * Call generateResponseForAPIGateway() with a stub `this`.
 *
 * @param {Object} parameters - Parameters passed to the method
 * @param {Object<string, string>} [extraHeaders={}] - Headers added to the cached response
 * @returns {{statusCode: string, headers: Object<string, string>, body: (string|null)}} The response
 */
const generate = (parameters, extraHeaders = {}) =>
	Cache.prototype.generateResponseForAPIGateway.call(buildStub(extraHeaders), parameters);

/**
 * Build a real ClientRequest whose Referer header is the given value.
 *
 * @param {string} referer - Referer header value
 * @returns {ClientRequest} The request
 */
const buildRequest = (referer) => {
	// testEventA is deep-frozen plain data, so a JSON round trip gives a mutable copy
	const event = JSON.parse(JSON.stringify(testEventA));
	event.headers = { ...event.headers, Referer: referer };
	return new ClientRequest(event, testContextA);
};

/**
 * Find a response header by name, ignoring letter case.
 *
 * @param {Object<string, string>} headers - Response headers
 * @param {string} name - Header name
 * @returns {(string|undefined)} The header value
 */
const findHeader = (headers, name) => {
	const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name);
	return key === undefined ? undefined : headers[key];
};

describe("Cache.generateResponseForAPIGateway() CORS headers", () => {
	let savedReferrers;
	let savedParameters;

	beforeAll(() => {
		savedReferrers = ClientRequest.getReferrerWhiteList();
		savedParameters = ClientRequest.getParameterValidations();
	});

	afterEach(() => {
		ClientRequest.init({ referrers: savedReferrers, parameters: savedParameters });
		jest.restoreAllMocks();
	});

	/**
	 * Silence the warnings the matcher and the cache method may log.
	 *
	 * @returns {void}
	 */
	const silenceWarnings = () => {
		jest.spyOn(DebugAndLog, "warn").mockImplementation(() => {});
	};

	describe.each([
		{ label: "200", parameters: {}, statusCode: "200", body: BODY },
		{ label: "304", parameters: { ifNoneMatch: ETAG }, statusCode: "304", body: null }
	])("on a $label response", ({ parameters, statusCode, body }) => {
		describe("while no allow-list is set (['*'])", () => {
			it("sends access-control-allow-origin: * without clientRequest, and adds no vary", () => {
				silenceWarnings();
				ClientRequest.init({ referrers: ["*"] });
				const response = generate(parameters);
				expect(response.statusCode).toBe(statusCode);
				expect(response.headers["access-control-allow-origin"]).toBe("*");
				expect(findHeader(response.headers, "vary")).toBeUndefined();
			});

			it("sends access-control-allow-origin: * with an accepted-looking clientRequest, and adds no vary", () => {
				silenceWarnings();
				ClientRequest.init({ referrers: ["*"] });
				const response = generate({ ...parameters, clientRequest: buildRequest("https://example.com/page") });
				expect(response.headers["access-control-allow-origin"]).toBe("*");
				expect(findHeader(response.headers, "vary")).toBeUndefined();
			});
		});

		describe("while an allow-list is set (['example.com'])", () => {
			it("sends the matching origin for an accepted referrer, never *", () => {
				silenceWarnings();
				ClientRequest.init({ referrers: ["example.com"] });
				const response = generate({ ...parameters, clientRequest: buildRequest("https://api.example.com/x") });
				expect(response.statusCode).toBe(statusCode);
				expect(response.headers["access-control-allow-origin"]).toBe("https://api.example.com");
			});

			it("keeps a non-default port in the origin", () => {
				silenceWarnings();
				ClientRequest.init({ referrers: ["example.com"] });
				const response = generate({ ...parameters, clientRequest: buildRequest("https://example.com:8443/x") });
				expect(response.headers["access-control-allow-origin"]).toBe("https://example.com:8443");
			});

			it("sends no access-control-allow-origin for a rejected referrer", () => {
				silenceWarnings();
				ClientRequest.init({ referrers: ["example.com"] });
				const response = generate({ ...parameters, clientRequest: buildRequest("https://evil.net/x") });
				expect(response.statusCode).toBe(statusCode);
				expect(findHeader(response.headers, "access-control-allow-origin")).toBeUndefined();
			});

			it("sends no access-control-allow-origin for a look-alike host", () => {
				silenceWarnings();
				ClientRequest.init({ referrers: ["example.com"] });
				const response = generate({ ...parameters, clientRequest: buildRequest("https://evilexample.com/x") });
				expect(findHeader(response.headers, "access-control-allow-origin")).toBeUndefined();
			});

			it("sends no access-control-allow-origin for an accepted http referrer on a non-loopback host", () => {
				silenceWarnings();
				ClientRequest.init({ referrers: ["example.com"] });
				const clientRequest = buildRequest("http://example.com/x");
				expect(clientRequest.isAuthorizedReferrer()).toBe(true);
				const response = generate({ ...parameters, clientRequest });
				expect(findHeader(response.headers, "access-control-allow-origin")).toBeUndefined();
			});

			it("sends http://localhost:3000 for an accepted loopback http referrer", () => {
				silenceWarnings();
				ClientRequest.init({ referrers: ["localhost"] });
				const response = generate({ ...parameters, clientRequest: buildRequest("http://localhost:3000/") });
				expect(response.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
			});

			it("sends the origin built from a stub clientRequest that accepts the referrer", () => {
				silenceWarnings();
				ClientRequest.init({ referrers: ["example.com"] });
				const clientRequest = {
					isAuthorizedReferrer: () => true,
					getClientReferrer: () => "https://app.example.com/x"
				};
				const response = generate({ ...parameters, clientRequest });
				expect(response.headers["access-control-allow-origin"]).toBe("https://app.example.com");
			});

			it("sends no access-control-allow-origin for a stub clientRequest that rejects the referrer", () => {
				silenceWarnings();
				ClientRequest.init({ referrers: ["example.com"] });
				const clientRequest = {
					isAuthorizedReferrer: () => false,
					getClientReferrer: () => "https://app.example.com/x"
				};
				const response = generate({ ...parameters, clientRequest });
				expect(findHeader(response.headers, "access-control-allow-origin")).toBeUndefined();
			});

			it("removes an access-control-allow-origin that the cached response already carries, for a rejected referrer", () => {
				silenceWarnings();
				ClientRequest.init({ referrers: ["example.com"] });
				const response = generate(
					{ ...parameters, clientRequest: buildRequest("https://evil.net/x") },
					{ "access-control-allow-origin": "https://stale.example.net" }
				);
				expect(findHeader(response.headers, "access-control-allow-origin")).toBeUndefined();
			});

			it("sends no access-control-allow-origin, and no *, when clientRequest is not an object with isAuthorizedReferrer", () => {
				silenceWarnings();
				ClientRequest.init({ referrers: ["example.com"] });
				for (const clientRequest of [undefined, null, {}, "https://example.com/", 42]) {
					const response = generate({ ...parameters, clientRequest });
					expect(findHeader(response.headers, "access-control-allow-origin")).toBeUndefined();
				}
			});

			describe("vary header (Requirement 7.6)", () => {
				it("adds Origin when the cached response has no vary", () => {
					silenceWarnings();
					ClientRequest.init({ referrers: ["example.com"] });
					const response = generate({ ...parameters, clientRequest: buildRequest("https://example.com/x") });
					expect(findHeader(response.headers, "vary")).toBe("Origin");
				});

				it("adds Origin to a rejected request too", () => {
					silenceWarnings();
					ClientRequest.init({ referrers: ["example.com"] });
					const response = generate({ ...parameters, clientRequest: buildRequest("https://evil.net/x") });
					expect(findHeader(response.headers, "vary")).toBe("Origin");
				});

				it("appends Origin to an existing vary and keeps its values", () => {
					silenceWarnings();
					ClientRequest.init({ referrers: ["example.com"] });
					const response = generate(
						{ ...parameters, clientRequest: buildRequest("https://example.com/x") },
						{ vary: "Accept-Encoding" }
					);
					expect(findHeader(response.headers, "vary")).toBe("Accept-Encoding, Origin");
				});

				it("leaves a vary that already lists Origin unchanged", () => {
					silenceWarnings();
					ClientRequest.init({ referrers: ["example.com"] });
					const response = generate(
						{ ...parameters, clientRequest: buildRequest("https://example.com/x") },
						{ vary: "Origin, Accept-Encoding" }
					);
					expect(findHeader(response.headers, "vary")).toBe("Origin, Accept-Encoding");
				});

				it("compares Origin case-insensitively", () => {
					silenceWarnings();
					ClientRequest.init({ referrers: ["example.com"] });
					const response = generate(
						{ ...parameters, clientRequest: buildRequest("https://example.com/x") },
						{ vary: "accept-encoding, ORIGIN" }
					);
					expect(findHeader(response.headers, "vary")).toBe("accept-encoding, ORIGIN");
				});
			});

			it("leaves cache-control, x-cprxy-data-source, status code and body as the stub set them (Requirement 7.8)", () => {
				silenceWarnings();
				ClientRequest.init({ referrers: ["example.com"] });
				const response = generate({ ...parameters, clientRequest: buildRequest("https://example.com/x") });
				expect(response.headers["cache-control"]).toBe(CACHE_CONTROL);
				expect(response.headers["x-cprxy-data-source"]).toBe(DATA_SOURCE);
				expect(response.headers["content-type"]).toBe("application/json");
				expect(response.headers.etag).toBe(ETAG);
				expect(response.statusCode).toBe(statusCode);
				expect(response.body).toBe(body);
			});
		});
	});

	describe("callers that omit clientRequest keep working (Requirement 7.1)", () => {
		it("does not throw for {} and for { ifNoneMatch } while no allow-list is set", () => {
			silenceWarnings();
			ClientRequest.init({ referrers: ["*"] });
			expect(() => generate({})).not.toThrow();
			expect(() => generate({ ifNoneMatch: ETAG })).not.toThrow();
		});

		it("does not throw for {} and for { ifNoneMatch } while an allow-list is set", () => {
			silenceWarnings();
			ClientRequest.init({ referrers: ["example.com"] });
			expect(() => generate({})).not.toThrow();
			expect(() => generate({ ifNoneMatch: ETAG })).not.toThrow();
		});
	});
});
