/**
 * Test: Response Content-Type through finalize() (integration tests)
 *
 * Feature: 1-4-2-response-set-status-code-resets-content-type-to-json
 *
 * Purpose: Verify, through finalize(), that setStatusCode() and setHeaders() keep the
 * Content-Type of the body already on the response, whatever the order of the calls. Each
 * case runs a call sequence and asserts the status code, the Content-Type header and the
 * body string of the object that finalize() returns. Covers the four rows of the ISSUE.md
 * table, setBodyToNull() followed by setStatusCode(), and a JSON object body that must
 * stay JSON.
 *
 * Setup:
 * - ClientRequest.init() once at the top of the file
 * - Response.init() once at the top of the file with errorExpirationInSeconds 180 and
 *   routeExpirationInSeconds 0, and the default contentType (Response.init() takes effect
 *   once per test file)
 * - DebugAndLog.log, warn and error are spied on and silenced, so nothing is written
 * - No process.env change, no real AWS call, no child process
 *
 * Teardown:
 * - jest.restoreAllMocks() in afterEach
 *
 * Blocks:
 * - "ISSUE.md table": the four rows, through finalize()
 * - "after setBodyToNull()": status change on a bodiless response
 * - "JSON object body": the type stays JSON for status and header calls
 *
 * The tests do not assert x-exec-ms, Expires or Cache-Control, which depend on time.
 *
 * Related Tests:
 * - test/response/response-set-content-type-unit-tests.jest.mjs
 * - test/response/response-set-content-type-property-tests.jest.mjs
 * - test/response/response-default-content-type-unit-tests.jest.mjs
 * - test/response/response-set-body-to-null-unit-tests.jest.mjs
 */

import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import { Response, ClientRequest } from "../../src/lib/tools/index.js";
import { testEventA } from "../helpers/test-event.js";
import { testContextA } from "../helpers/test-context.js";
import { testValidationsA } from "../helpers/test-validations.js";

const DebugAndLog = (await import("../../src/lib/tools/DebugAndLog.class.js")).default;

ClientRequest.init({ validations: testValidationsA });
Response.init({
	settings: {
		errorExpirationInSeconds: 180,
		routeExpirationInSeconds: 0
	}
});

const HTML = "<html><body>Hello</body></html>";
const HTML_TYPE = "text/html; charset=utf-8";
const TEXT_TYPE = "text/plain";
const JSON_TYPE = "application/json";

describe("Response Content-Type through finalize() integration tests", () => {

	beforeEach(() => {
		jest.spyOn(DebugAndLog, "log").mockImplementation(() => Promise.resolve());
		jest.spyOn(DebugAndLog, "warn").mockImplementation(() => Promise.resolve());
		jest.spyOn(DebugAndLog, "error").mockImplementation(() => Promise.resolve());
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	/**
	 * Build a new response with the default format.
	 *
	 * @returns {Response} New response
	 */
	function mk() {
		return new Response(new ClientRequest(testEventA, testContextA));
	}

	describe("ISSUE.md table", () => {
		it("setBody(html) then setStatusCode(404) returns 404, the HTML type and the HTML string", () => {
			const response = mk();
			response.setBody(HTML);
			response.setStatusCode(404);

			const result = response.finalize();

			expect(result.statusCode).toBe(404);
			expect(result.headers["Content-Type"]).toBe(HTML_TYPE);
			expect(result.body).toBe(HTML);
		});

		it("setStatusCode(404) then setBody(html) returns 404, the HTML type and the HTML string", () => {
			const response = mk();
			response.setStatusCode(404);
			response.setBody(HTML);

			const result = response.finalize();

			expect(result.statusCode).toBe(404);
			expect(result.headers["Content-Type"]).toBe(HTML_TYPE);
			expect(result.body).toBe(HTML);
		});

		it("setBody(html) then setHeaders() returns 200, the HTML type, the HTML string and the header", () => {
			const response = mk();
			response.setBody(HTML);
			response.setHeaders({ "X-Custom": "1" });

			const result = response.finalize();

			expect(result.statusCode).toBe(200);
			expect(result.headers["Content-Type"]).toBe(HTML_TYPE);
			expect(result.headers["X-Custom"]).toBe("1");
			expect(result.body).toBe(HTML);
		});

		it("setBody(text) then setStatusCode(201) returns 201, the TEXT type and the string", () => {
			const response = mk();
			response.setBody("plain text");
			response.setStatusCode(201);

			const result = response.finalize();

			expect(result.statusCode).toBe(201);
			expect(result.headers["Content-Type"]).toBe(TEXT_TYPE);
			expect(result.body).toBe("plain text");
		});
	});

	describe("after setBodyToNull()", () => {
		it("HTML response, setBodyToNull() then setStatusCode(204) returns 204, the HTML type and a null body", () => {
			const response = mk();
			response.setBody(HTML);
			response.setBodyToNull();
			response.setStatusCode(204);

			const result = response.finalize();

			expect(result.statusCode).toBe(204);
			expect(result.headers["Content-Type"]).toBe(HTML_TYPE);
			expect(result.body).toBeNull();
		});
	});

	describe("JSON object body", () => {
		it("setBody({ a: 1 }) then setStatusCode(201) stays JSON", () => {
			const response = mk();
			response.setBody({ a: 1 });
			response.setStatusCode(201);

			const result = response.finalize();

			expect(result.statusCode).toBe(201);
			expect(result.headers["Content-Type"]).toBe(JSON_TYPE);
			expect(result.body).toBe('{"a":1}');
		});

		it("setBody({ a: 1 }) then setHeaders() stays JSON and keeps the header", () => {
			const response = mk();
			response.setBody({ a: 1 });
			response.setHeaders({ "X-A": "1" });

			const result = response.finalize();

			expect(result.statusCode).toBe(200);
			expect(result.headers["Content-Type"]).toBe(JSON_TYPE);
			expect(result.headers["X-A"]).toBe("1");
			expect(result.body).toBe('{"a":1}');
		});

		it("setBody({ a: 1 }) then setStatusCode(201) and setHeaders() stays JSON", () => {
			const response = mk();
			response.setBody({ a: 1 });
			response.setStatusCode(201);
			response.setHeaders({ "X-A": "1" });

			const result = response.finalize();

			expect(result.statusCode).toBe(201);
			expect(result.headers["Content-Type"]).toBe(JSON_TYPE);
			expect(result.headers["X-A"]).toBe("1");
			expect(result.body).toBe('{"a":1}');
		});
	});
});
