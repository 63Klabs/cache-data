/**
 * Test: Response set() keeps the existing Content-Type (property-based tests)
 *
 * Feature: 1-4-2-response-set-status-code-resets-content-type-to-json
 *
 * Purpose: Verify, across generated inputs, that the order of setBody() and setStatusCode()
 * does not change the status code, headers, body, or the finalize() status code,
 * Content-Type and body string (P1, Requirements 1.13 and 6.4), that the order of setBody()
 * and setHeaders() does not change the headers or body (P2, Requirement 6.5), that any
 * sequence of setStatusCode() and setHeaders() calls without a Content-Type key leaves the
 * Content-Type and the body reference unchanged, starting from an assigned body or from a
 * Content-Type set by addHeader() (P3, Requirements 1.1 and 6.6), and that setBody() with a
 * falsy value leaves the Content-Type and the body unchanged (P4, Requirements 1.11 and 6.7).
 *
 * Setup:
 * - ClientRequest.init() once at the top of the file with testValidationsA
 * - Exactly one Response.init() call at module level with the default contentType, because
 *   Response.init() takes effect once per file (once-per-process rule)
 * - DebugAndLog.log, warn and error are spied on and silenced in beforeEach
 * - Every property uses numRuns 100 and no seed option, so the global FC_SEED hook applies
 * - No process.env change, no real AWS call, no child process, no npm test
 *
 * Teardown:
 * - jest.restoreAllMocks() in afterEach
 *
 * Generator rules:
 * - Every assignedBody draw is truthy by construction: strings have at least one character,
 *   objects and arrays are objects, and numbers exclude 0, -0 and NaN
 * - Header names are "X-" plus characters from [a-z0-9-], so no draw is a Content-Type key.
 *   Custom types are "application/x-" plus characters from [a-z0-9.+-]
 * - No generator is filtered by the predicate its property asserts
 * - finalize() output is compared on status code, Content-Type and body only, because
 *   x-exec-ms and Expires depend on time
 *
 * Known Issues:
 * - Against the unchanged source, P1 to P4 fail because set() reads the body type from a
 *   call that assigns no body (see design.md "Fail-before checks")
 *
 * Related Tests:
 * - test/response/response-set-content-type-unit-tests.jest.mjs
 * - test/response/response-set-content-type-integration-tests.jest.mjs
 * - test/response/response-default-content-type-unit-tests.jest.mjs
 */

import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import fc from "fast-check";
import { Response, ClientRequest } from "../../src/lib/tools/index.js";
import { testEventA } from "../helpers/test-event.js";
import { testContextA } from "../helpers/test-context.js";
import { testValidationsA } from "../helpers/test-validations.js";

const DebugAndLog = (await import("../../src/lib/tools/DebugAndLog.class.js")).default;

const FC_OPTIONS = { numRuns: 100 };
const PROPERTY_TIMEOUT_MS = 60000;

ClientRequest.init({ validations: testValidationsA });
Response.init({
	settings: {
		errorExpirationInSeconds: 180,
		routeExpirationInSeconds: 0
	}
});

// Non-zero finite numbers: every draw is truthy, never 0, -0 or NaN
const nonZeroFinite = fc.oneof(
	fc.double({ min: Number.MIN_VALUE, max: Number.MAX_VALUE, noNaN: true }),
	fc.double({ min: -Number.MAX_VALUE, max: -Number.MIN_VALUE, noNaN: true }),
	fc.integer({ min: 1 }),
	fc.integer({ max: -1 })
);
const jsonLeaf = fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null));
const assignedBody = fc.oneof(
	fc.string({ minLength: 1 }),
	fc.tuple(fc.string(), fc.string()).map(([a, b]) => `${a}</html>${b}`),
	fc.tuple(fc.string(), fc.string()).map(([a, b]) => `${a}</rss>${b}`),
	fc.tuple(fc.string(), fc.string()).map(([a, b]) => `${a}<?xml${b}`),
	fc.dictionary(fc.string(), jsonLeaf),
	fc.array(jsonLeaf, { minLength: 1 }),
	nonZeroFinite
);
const statusCode = fc.integer({ min: 100, max: 599 });
const extraHeaders = fc.dictionary(
	fc.stringMatching(/^[a-z0-9-]{1,20}$/).map((s) => `X-${s}`),
	fc.stringMatching(/^[ -~]{0,20}$/)
);
const customType = fc.stringMatching(/^[a-z0-9.+-]{1,20}$/).map((s) => `application/x-${s}`);
const falsyBody = fc.constantFrom(null, undefined, "", 0, false);

// P3 starting points: an assigned body, or a Content-Type written by addHeader()
const startingPoint = fc.oneof(
	assignedBody.map((body) => ({ kind: "body", body })),
	customType.map((type) => ({ kind: "type", type }))
);
// P3 calls: setStatusCode() and setHeaders() without a Content-Type key
const callSequence = fc.array(
	fc.oneof(
		statusCode.map((code) => ({ kind: "status", code })),
		extraHeaders.map((headers) => ({ kind: "headers", headers }))
	),
	{ minLength: 0, maxLength: 10 }
);

describe("Response set() Content-Type property tests", () => {

	/**
	 * Build a new response from a new client request.
	 *
	 * @returns {Response} New response with the template for status 200
	 */
	function mk() {
		return new Response(new ClientRequest(testEventA, testContextA));
	}

	/**
	 * Reduce the finalize() result to the values that do not depend on time.
	 *
	 * @param {Response} response - Response to finalize
	 * @returns {{statusCode: number, contentType: string, body: *}} Stable parts of the result
	 */
	function finalizedParts(response) {
		const result = response.finalize();
		return {
			statusCode: result.statusCode,
			contentType: result.headers["Content-Type"],
			body: result.body
		};
	}

	beforeEach(() => {
		jest.spyOn(DebugAndLog, "log").mockImplementation(() => Promise.resolve());
		jest.spyOn(DebugAndLog, "warn").mockImplementation(() => Promise.resolve());
		jest.spyOn(DebugAndLog, "error").mockImplementation(() => Promise.resolve());
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("P1: setBody() and setStatusCode() give the same result in either order", () => {
		fc.assert(
			fc.property(assignedBody, statusCode, (body, code) => {
				const bodyFirst = mk();
				bodyFirst.setBody(body);
				bodyFirst.setStatusCode(code);

				const statusFirst = mk();
				statusFirst.setStatusCode(code);
				statusFirst.setBody(body);

				expect(bodyFirst.getStatusCode()).toBe(statusFirst.getStatusCode());
				expect(bodyFirst.getHeaders()).toEqual(statusFirst.getHeaders());
				expect(bodyFirst.getBody()).toEqual(statusFirst.getBody());

				const finalBodyFirst = finalizedParts(bodyFirst);
				const finalStatusFirst = finalizedParts(statusFirst);
				expect(finalBodyFirst.statusCode).toBe(finalStatusFirst.statusCode);
				expect(finalBodyFirst.contentType).toBe(finalStatusFirst.contentType);
				expect(finalBodyFirst.body).toBe(finalStatusFirst.body);
			}),
			FC_OPTIONS
		);
	}, PROPERTY_TIMEOUT_MS);

	it("P2: setBody() and setHeaders() give the same headers and body in either order", () => {
		fc.assert(
			fc.property(assignedBody, extraHeaders, (body, headers) => {
				const bodyFirst = mk();
				bodyFirst.setBody(body);
				// Each order gets its own copy, because set() writes into the object it is given
				bodyFirst.setHeaders({ ...headers });

				const headersFirst = mk();
				headersFirst.setHeaders({ ...headers });
				headersFirst.setBody(body);

				expect(bodyFirst.getHeaders()).toEqual(headersFirst.getHeaders());
				expect(bodyFirst.getBody()).toEqual(headersFirst.getBody());
			}),
			FC_OPTIONS
		);
	}, PROPERTY_TIMEOUT_MS);

	it("P3: setStatusCode() and setHeaders() without a Content-Type key keep the Content-Type and body", () => {
		fc.assert(
			fc.property(startingPoint, callSequence, (start, calls) => {
				const response = mk();
				if (start.kind === "body") {
					response.setBody(start.body);
				} else {
					response.addHeader("Content-Type", start.type);
				}
				const contentTypeBefore = response.getHeaders()["Content-Type"];
				const bodyBefore = response.getBody();

				for (const call of calls) {
					if (call.kind === "status") {
						response.setStatusCode(call.code);
					} else {
						response.setHeaders({ ...call.headers });
					}
				}

				expect(response.getHeaders()["Content-Type"]).toBe(contentTypeBefore);
				expect(response.getBody()).toBe(bodyBefore);
			}),
			FC_OPTIONS
		);
	}, PROPERTY_TIMEOUT_MS);

	it("P4: setBody() with a falsy value keeps the Content-Type and body", () => {
		fc.assert(
			fc.property(assignedBody, falsyBody, (body, falsy) => {
				const response = mk();
				response.setBody(body);
				const contentTypeBefore = response.getHeaders()["Content-Type"];
				const bodyBefore = response.getBody();

				response.setBody(falsy);

				expect(response.getHeaders()["Content-Type"]).toBe(contentTypeBefore);
				expect(response.getBody()).toBe(bodyBefore);
			}),
			FC_OPTIONS
		);
	}, PROPERTY_TIMEOUT_MS);
});
