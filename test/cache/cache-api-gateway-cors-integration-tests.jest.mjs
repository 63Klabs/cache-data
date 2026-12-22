/**
 * Test: Cache.generateResponseForAPIGateway() CORS headers through the cache
 *
 * Purpose: Verify, through a real Cache object produced by
 * CacheableDataAccess.getData() in in-memory-only mode, that
 * generateResponseForAPIGateway({ ifNoneMatch, clientRequest }) sends
 * access-control-allow-origin only for an accepted referrer, keeps
 * vary at "Accept-Encoding, Origin" across calls, and leaves the other headers alone,
 * on a 200 and on a 304.
 *
 * Setup:
 * - Cache.init({ inMemoryOnly: true }) once for the file. No DynamoDB table, S3 bucket or key.
 * - A stubbed origin (an in-process function) returns a 200 with an etag and
 *   "vary: Accept-Encoding". The cache policy retains "vary" through headersToRetain.
 * - ClientRequest.init({ referrers: ["example.com"] }) sets the allow-list. The original
 *   allow-list and parameter validations are saved in beforeAll and restored in afterAll.
 * - Real ClientRequest objects carry the accepted and rejected Referer values.
 * - The AWS client getters (dynamo, s3, ssm) are spied on to count accesses. The test
 *   asserts the count stays at zero, so a path that reaches AWS fails the file.
 *
 * Teardown:
 * - ClientRequest.init() restores the saved configuration, and jest.restoreAllMocks().
 *
 * Known Issues:
 * - Cache.init() is a singleton, so this file initializes it once and shares it between tests.
 * - The cached headers object is shared by reference with the in-memory cache, so each
 *   call is expected to leave the cache in a state the next call can correct.
 *
 * Related Tests:
 * - test/cache/cache-api-gateway-cors-unit-tests.jest.mjs
 * - test/cache/cache-api-gateway-cors-warning-unit-tests.jest.mjs
 * - test/cache/cache-api-gateway-cors-property-tests.jest.mjs
 */
import { describe, it, expect, jest, beforeAll, afterAll } from "@jest/globals";
import { Cache, CacheableDataAccess } from "../../src/lib/dao-cache.js";
import tools from "../../src/lib/tools/index.js";
import DebugAndLog from "../../src/lib/tools/DebugAndLog.class.js";
import { testEventA } from "../helpers/test-event.js";
import { testContextA } from "../helpers/test-context.js";

const { ClientRequest } = tools;

const ETAG = "\"integration-e1\"";
const UPSTREAM_VARY = "Accept-Encoding";
const VARY_WITH_ORIGIN = "Accept-Encoding, Origin";
const ACCEPTED_REFERER = "https://api.example.com/page";
const ACCEPTED_ORIGIN = "https://api.example.com";
const REJECTED_REFERER = "https://evilexample.com/page";
const ORIGIN_BODY = JSON.stringify({ hello: "world" });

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
 * @param {string} name - Lowercase header name
 * @returns {(string|undefined)} The header value
 */
const findHeader = (headers, name) => {
	const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name);
	return key === undefined ? undefined : headers[key];
};

/**
 * Cache a stubbed origin response and return the Cache object.
 *
 * @param {string} pathId - Unique path so each describe block has its own cache entry
 * @returns {Promise<Cache>} The Cache object holding the stubbed origin response
 */
const cacheStubbedOrigin = async (pathId) => {
	const apiCallFunction = async () => ({
		success: true,
		statusCode: 200,
		body: ORIGIN_BODY,
		headers: {
			"content-type": "application/json",
			etag: ETAG,
			vary: UPSTREAM_VARY
		}
	});
	const connection = { host: "api.example.com", path: pathId, headers: {} };
	const cachePolicy = {
		hostId: "api.example.com",
		pathId: pathId,
		profile: "default",
		overrideOriginHeaderExpiration: false,
		defaultExpirationInSeconds: 300,
		expirationIsOnInterval: false,
		headersToRetain: "vary",
		hostEncryption: "public"
	};
	return CacheableDataAccess.getData(cachePolicy, apiCallFunction, connection, null, { path: pathId, id: "cors-integration" });
};

describe("Cache.generateResponseForAPIGateway() CORS headers through an in-memory Cache", () => {
	let savedReferrers;
	let savedParameters;
	let awsAccessCount = 0;

	beforeAll(() => {
		savedReferrers = ClientRequest.getReferrerWhiteList();
		savedParameters = ClientRequest.getParameterValidations();

		// Count every access to an AWS client wrapper. In-memory-only mode must not reach one.
		for (const getterName of ["dynamo", "s3", "ssm"]) {
			jest.spyOn(tools.AWS, getterName, "get").mockImplementation(() => {
				awsAccessCount++;
				throw new Error(`AWS.${getterName} must not be used in in-memory-only mode`);
			});
		}
		jest.spyOn(DebugAndLog, "warn").mockImplementation(() => {});

		Cache.init({ inMemoryOnly: true });
		ClientRequest.init({ referrers: ["example.com"] });
	});

	afterAll(() => {
		ClientRequest.init({ referrers: savedReferrers, parameters: savedParameters });
		jest.restoreAllMocks();
	});

	describe.each([
		{ label: "200", statusCode: "200", pathId: "/cors-integration/200", ifNoneMatch: undefined },
		{ label: "304", statusCode: "304", pathId: "/cors-integration/304", ifNoneMatch: ETAG }
	])("on a $label response", ({ statusCode, pathId, ifNoneMatch }) => {
		let cache;

		/**
		 * Build the parameters for one generateResponseForAPIGateway() call.
		 *
		 * @param {ClientRequest} clientRequest - The request
		 * @returns {{clientRequest: ClientRequest, ifNoneMatch?: string}} The parameters
		 */
		const buildParameters = (clientRequest) => (
			ifNoneMatch === undefined ? { clientRequest } : { ifNoneMatch, clientRequest }
		);

		beforeAll(async () => {
			cache = await cacheStubbedOrigin(pathId);
		});

		it("holds the stubbed origin response, with vary retained, without reaching AWS", () => {
			// The in-memory path stores the origin status code as given (a number)
			expect(String(cache.getStatusCode())).toBe("200");
			expect(cache.getETag()).toBe(ETAG);
			expect(cache.getHeader("vary")).toBe(UPSTREAM_VARY);
			expect(awsAccessCount).toBe(0);
		});

		it("sends access-control-allow-origin for an accepted referrer, and appends Origin to vary", () => {
			const response = cache.generateResponseForAPIGateway(buildParameters(buildRequest(ACCEPTED_REFERER)));
			expect(String(response.statusCode)).toBe(statusCode);
			expect(response.headers["access-control-allow-origin"]).toBe(ACCEPTED_ORIGIN);
			expect(findHeader(response.headers, "vary")).toBe(VARY_WITH_ORIGIN);
		});

		it("sends no access-control-allow-origin for a rejected referrer, and still lists Origin in vary", () => {
			const response = cache.generateResponseForAPIGateway(buildParameters(buildRequest(REJECTED_REFERER)));
			expect(String(response.statusCode)).toBe(statusCode);
			expect(findHeader(response.headers, "access-control-allow-origin")).toBeUndefined();
			expect(findHeader(response.headers, "vary")).toBe(VARY_WITH_ORIGIN);
		});

		it("sends access-control-allow-origin again for an accepted referrer after a rejected one", () => {
			const response = cache.generateResponseForAPIGateway(buildParameters(buildRequest(ACCEPTED_REFERER)));
			expect(String(response.statusCode)).toBe(statusCode);
			expect(response.headers["access-control-allow-origin"]).toBe(ACCEPTED_ORIGIN);
			expect(findHeader(response.headers, "vary")).toBe(VARY_WITH_ORIGIN);
		});

		it("never sends * while the allow-list is set, and keeps the other headers, across accepted, rejected, accepted", () => {
			const sequence = [ACCEPTED_REFERER, REJECTED_REFERER, ACCEPTED_REFERER];
			const outcomes = sequence.map((referer) => {
				const response = cache.generateResponseForAPIGateway(buildParameters(buildRequest(referer)));
				expect(findHeader(response.headers, "access-control-allow-origin")).not.toBe("*");
				expect(String(response.statusCode)).toBe(statusCode);
				expect(response.headers["content-type"]).toBe("application/json");
				expect(response.headers.etag).toBe(ETAG);
				expect(response.headers["cache-control"]).toMatch(/max-age=\d+$/);
				expect(response.headers["x-cprxy-data-source"]).toBe(cache.getSourceStatus());
				expect(response.body).toBe(statusCode === "304" ? null : ORIGIN_BODY);
				expect(findHeader(response.headers, "vary")).toBe(VARY_WITH_ORIGIN);
				return findHeader(response.headers, "access-control-allow-origin");
			});
			expect(outcomes).toEqual([ACCEPTED_ORIGIN, undefined, ACCEPTED_ORIGIN]);
		});

		it("has not reached AWS", () => {
			expect(awsAccessCount).toBe(0);
		});
	});
});
