/**
 * Property-based test for `Cache.generateResponseForAPIGateway()` and the referrer allow-list.
 *
 * Property P3 of the spec `1-4-2-referrer-allow-list-uses-a-string-suffix-match-so`
 * (design.md "Correctness properties"): no `access-control-allow-origin` header
 * without acceptance. For any allow-list and any request whose referrer is not
 * accepted (`isAuthorizedReferrer()` is `false`), the headers returned by
 * `generateResponseForAPIGateway({ clientRequest: req })` contain no key that
 * lowercases to `access-control-allow-origin`, for a cached 200 and for a 304.
 *
 * Each run calls `ClientRequest.init({ referrers: list })` and builds a real
 * `ClientRequest`. Look-alike and subdomain hosts are built by construction;
 * no generator is filtered on the matcher or on the predicate under test. No
 * `fc.assert` call passes a `seed` option (the global `FC_SEED` hook supplies
 * it). After `fc.assert`, the test checks that both accepted and rejected
 * requests occurred, so the implication was exercised.
 *
 * Setup:
 * - The method is called with `Cache.prototype.generateResponseForAPIGateway.call(stub, parameters)`.
 *   The stub supplies `getResponse()`, `getCacheControlHeaderValue()` and `getSourceStatus()`.
 *   There is no `Cache.init()` call.
 * - `clientRequest` is always passed, so the one-time "clientRequest missing" warning
 *   is never reached.
 *
 * Teardown:
 * - The allow-list and the parameter validations are saved in `beforeAll` and
 *   restored in `afterEach`. `DebugAndLog.warn` and `DebugAndLog.log` are spied
 *   on with an empty implementation and restored.
 *
 * No child process, network or AWS call.
 *
 * Related tests:
 * - test/response/response-referrer-cors-property-tests.jest.mjs
 * - test/cache/cache-api-gateway-cors-unit-tests.jest.mjs
 * - test/request/referrer/property/referrer-matcher-property-tests.jest.mjs
 */
import { describe, it, expect, jest, beforeAll, beforeEach, afterEach } from "@jest/globals";
import fc from "fast-check";
import { Cache } from "../../src/lib/dao-cache.js";
import { ClientRequest } from "../../src/lib/tools/index.js";
import DebugAndLog from "../../src/lib/tools/DebugAndLog.class.js";
import { testContextA } from "../helpers/test-context.js";
import { entryHostArb, prefixArb, portArb } from "../helpers/referrer-host-arbitraries.mjs";

const ETAG = "\"e1\"";

/**
 * Build the stub used as `this` for `generateResponseForAPIGateway()`.
 *
 * @returns {{getResponse: function(): Object, getCacheControlHeaderValue: function(): string, getSourceStatus: function(): string}} The stub
 */
const buildStub = () => ({
	getResponse: () => ({
		statusCode: "200",
		headers: { "content-type": "application/json", etag: ETAG },
		body: "{}"
	}),
	getCacheControlHeaderValue: () => "max-age=300",
	getSourceStatus: () => "test-source"
});

/**
 * Call `generateResponseForAPIGateway()` with a stub `this`.
 *
 * @param {Object} parameters Parameters passed to the method
 * @returns {{statusCode: string, headers: Object<string, string>, body: (string|null)}} The response
 */
const generate = (parameters) => Cache.prototype.generateResponseForAPIGateway.call(buildStub(), parameters);

/**
 * Build a minimal API Gateway event with the given headers.
 *
 * @param {Object<string, string>} headers Request headers
 * @returns {Object} Event for `ClientRequest`
 */
function createEvent(headers) {
	return {
		resource: "/employees/{employeeId}/profile",
		path: "/employees/12345/profile",
		httpMethod: "GET",
		headers: { Accept: "application/json", Host: "api.example.com", "User-Agent": "Mozilla/5.0", ...headers },
		pathParameters: { employeeId: "12345" },
		queryStringParameters: {},
		requestContext: {
			accountId: "123456789012",
			resourceId: "abc123",
			stage: "prod",
			requestId: "c6af9ac6-7b61-11e6-9a41-93e8deadbeef",
			identity: { sourceIp: "192.168.100.1", userAgent: "Mozilla/5.0" },
			resourcePath: "/employees/{employeeId}/profile",
			httpMethod: "GET",
			apiId: "1234567890"
		},
		body: null,
		isBase64Encoded: false
	};
}

/**
 * One allow-list item: a generated entry, a leading-dot entry, a free string,
 * or one of the fixed items the matcher must ignore or handle specially.
 */
const listItemArb = fc.oneof(
	entryHostArb,
	entryHostArb.map((e) => "." + e),
	fc.string({ maxLength: 20 }),
	fc.constantFrom("", " ", " * ", "*.example.com", "https://example.com", "example.com:443", "127.0.0.1", "[::1]", "localhost")
);

/** An allow-list of 1 to 4 items. */
const listArb = fc.array(listItemArb, { minLength: 1, maxLength: 4 });

/**
 * Description of one referrer header value. It is turned into a string by
 * `buildValue()` once the allow-list is known.
 */
const valueDescriptorArb = fc.record({
	kind: fc.constantFrom("listItem", "subdomain", "lookAlike", "loopback", "null", "random"),
	index: fc.nat({ max: 3 }),
	prefix: prefixArb,
	scheme: fc.constantFrom("http", "https"),
	port: fc.option(portArb, { nil: null }),
	random: fc.string()
});

/** Which of `Referer` and `Origin` the request carries. */
const shapeArb = fc.constantFrom("none", "referer", "origin", "both");

/**
 * Turn a descriptor into a header value for the given allow-list. Hosts are
 * built by string construction from the list item, never by consulting the
 * matcher.
 *
 * @param {Object} descriptor Value of `valueDescriptorArb`
 * @param {Array<string>} list The allow-list
 * @returns {string} The header value
 */
function buildValue(descriptor, list) {
	const { kind, index, prefix, scheme, port, random } = descriptor;
	if (kind === "null") {
		return "null";
	}
	if (kind === "random") {
		return random;
	}
	const portPart = port === null ? "" : ":" + port;
	if (kind === "loopback") {
		return scheme + "://localhost" + portPart + "/x";
	}
	const item = list[index % list.length];
	const host = item.replace(/^\./, "");
	if (kind === "subdomain") {
		return scheme + "://" + prefix + "." + host + portPart + "/x";
	}
	if (kind === "lookAlike") {
		return scheme + "://" + prefix + host + portPart + "/x";
	}
	return scheme + "://" + host + portPart + "/x";
}

/**
 * Build the request headers for a shape.
 *
 * @param {string} shape One of `none`, `referer`, `origin`, `both`
 * @param {string} refererValue Value for `Referer`
 * @param {string} originValue Value for `Origin`
 * @returns {Object<string, string>} Headers to merge into the event
 */
function buildHeaders(shape, refererValue, originValue) {
	const headers = {};
	if (shape === "referer" || shape === "both") {
		headers.Referer = refererValue;
	}
	if (shape === "origin" || shape === "both") {
		headers.Origin = originValue;
	}
	return headers;
}

/**
 * Whether a headers object has a key that lowercases to `access-control-allow-origin`.
 *
 * @param {Object} headers Response headers
 * @returns {boolean} `true` when such a key exists
 */
function hasAllowOriginKey(headers) {
	return Object.keys(headers || {}).some((key) => key.toLowerCase() === "access-control-allow-origin");
}

describe("Cache.generateResponseForAPIGateway() referrer property tests", () => {
	let savedReferrers;
	let savedParameters;

	beforeAll(() => {
		savedReferrers = ClientRequest.getReferrerWhiteList();
		savedParameters = ClientRequest.getParameterValidations();
	});

	beforeEach(() => {
		jest.spyOn(DebugAndLog, "warn").mockImplementation(() => {});
		jest.spyOn(DebugAndLog, "log").mockImplementation(() => {});
	});

	afterEach(() => {
		jest.restoreAllMocks();
		ClientRequest.init({ referrers: savedReferrers, parameters: savedParameters });
	});

	describe("P3: no ACAO without acceptance", () => {
		/**
		 * **Validates: Requirements 7.4, 7.7**
		 */
		it("sends no access-control-allow-origin header on a cached 200 or a 304 when the referrer is not accepted", () => {
			let acceptedCount = 0;
			let rejectedCount = 0;

			fc.assert(
				fc.property(listArb, shapeArb, valueDescriptorArb, valueDescriptorArb, (list, shape, refererDescriptor, originDescriptor) => {
					ClientRequest.init({ referrers: list });
					const headers = buildHeaders(shape, buildValue(refererDescriptor, list), buildValue(originDescriptor, list));
					const req = new ClientRequest(createEvent(headers), testContextA);
					const isAccepted = req.isAuthorizedReferrer();

					if (isAccepted) {
						acceptedCount++;
						return true;
					}
					rejectedCount++;

					const cached200 = generate({ clientRequest: req });
					const notModified304 = generate({ ifNoneMatch: ETAG, clientRequest: req });

					// The two calls must be the two statuses the property is about
					return cached200.statusCode === "200"
						&& notModified304.statusCode === "304"
						&& !hasAllowOriginKey(cached200.headers)
						&& !hasAllowOriginKey(notModified304.headers);
				}),
				{ numRuns: 100 }
			);

			// Both sides of the implication must have been exercised
			expect(acceptedCount).toBeGreaterThan(0);
			expect(rejectedCount).toBeGreaterThan(0);
		}, 60000);
	});
});
