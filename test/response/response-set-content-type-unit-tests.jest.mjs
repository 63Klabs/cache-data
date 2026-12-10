/**
 * Test: Response.set() Content-Type selection (unit and characterization tests)
 *
 * Feature: 1-4-2-response-set-status-code-resets-content-type-to-json
 *
 * Purpose: Verify that a Response.set() call that assigns no body (setStatusCode(),
 * setHeaders(), set() without a truthy body, setBody() with a falsy value) keeps the
 * Content-Type the response already has, unless the call's headers carry one. Before the
 * change, set() inspected the missing body, got the JSON constant, and wrote
 * application/json over an HTML, text, XML or application-set Content-Type, so finalize()
 * wrapped a string body in a JSON array. Also pin the behavior that must not change:
 * a call that assigns a body takes the type from the body, a non-null contentType
 * argument wins, a Content-Type in the call's headers wins, JSON object and array bodies
 * behave as before, and the public inspectors and the TypeError for a null object are
 * unchanged. The "characterization" block pins Requirement 4, criteria 1 and 5; changing
 * what it asserts is a deliberate, versioned change to the public behavior of Response,
 * not a test fix.
 *
 * Setup:
 * - ClientRequest.init() once at the top of the file
 * - Response.init() once at the top of the file with errorExpirationInSeconds 180,
 *   routeExpirationInSeconds 0 and the default contentType (Response.init takes effect
 *   once per test file, so every case shares these settings)
 * - DebugAndLog.log, warn and error are spied on in beforeEach, so nothing is written
 * - No process.env change, no real AWS call, no child process
 *
 * Teardown:
 * - jest.restoreAllMocks() in afterEach
 *
 * Blocks:
 * - "ISSUE.md table": the four reported call sequences
 * - "status and headers keep the type": setStatusCode() and setHeaders() on string bodies
 * - "template-built responses": HTML and TEXT responses built by the constructor
 * - "application-set Content-Type": a value written by addHeader()
 * - "after setBodyToNull()": setStatusCode() and setHeaders() after the body is cleared
 * - "falsy setBody()": null, undefined, "", 0, false and NaN change nothing
 * - "supplied Content-Type": a Content-Type in the headers of the call
 * - "set() edge cases": set() with empty objects, an existing "" or null, an explicit type
 * - "JSON responses unchanged": object and array bodies
 * - "characterization": unchanged inspectors and TypeError behavior
 *
 * Related Tests:
 * - test/response/response-set-content-type-integration-tests.jest.mjs
 * - test/response/response-set-content-type-property-tests.jest.mjs
 * - test/response/response-default-content-type-unit-tests.jest.mjs
 * - test/response/response-set-body-to-null-unit-tests.jest.mjs
 * - test/response/response-tests.jest.mjs
 */

import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import { Response, ClientRequest } from "../../src/lib/tools/index.js";
import { testEventA } from "../helpers/test-event.js";
import { testContextA } from "../helpers/test-context.js";
import { testValidationsA } from "../helpers/test-validations.js";

const DebugAndLog = (await import("../../src/lib/tools/DebugAndLog.class.js")).default;

ClientRequest.init({ validations: testValidationsA });
Response.init({ settings: { errorExpirationInSeconds: 180, routeExpirationInSeconds: 0 } });

const HTML_TYPE = "text/html; charset=utf-8";
const TEXT_TYPE = "text/plain";
const JSON_TYPE = Response.CONTENT_TYPE.JSON;
const HTML_BODY = "<html><body>Hello</body></html>";

describe("Response.set() Content-Type selection unit tests", () => {
	let REQ;

	beforeEach(() => {
		REQ = new ClientRequest(testEventA, testContextA);
		jest.spyOn(DebugAndLog, "log").mockImplementation(() => {});
		jest.spyOn(DebugAndLog, "warn").mockImplementation(() => {});
		jest.spyOn(DebugAndLog, "error").mockImplementation(() => {});
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	/**
	 * Build a default (JSON template) response.
	 *
	 * @returns {Response} New response
	 */
	function newResponse() {
		return new Response(REQ);
	}

	/**
	 * Build a response whose body is the HTML string.
	 *
	 * @returns {Response} Response with an HTML body and HTML Content-Type
	 */
	function htmlResponse() {
		const response = newResponse();
		response.setBody(HTML_BODY);
		return response;
	}

	/**
	 * Read the Content-Type header of a response.
	 *
	 * @param {Response} response - Response to read
	 * @returns {string} Content-Type header value
	 */
	function typeOf(response) {
		return response.getHeaders()["Content-Type"];
	}

	describe("ISSUE.md table", () => {
		it("keeps the HTML type when setStatusCode() follows setBody(html)", () => {
			const response = newResponse();
			response.setBody(HTML_BODY);
			response.setStatusCode(404);
			expect(response.getStatusCode()).toBe(404);
			expect(typeOf(response)).toBe(HTML_TYPE);
			expect(response.getBody()).toBe(HTML_BODY);
		});

		it("gives the same result when setStatusCode() comes before setBody(html)", () => {
			const response = newResponse();
			response.setStatusCode(404);
			response.setBody(HTML_BODY);
			expect(response.getStatusCode()).toBe(404);
			expect(typeOf(response)).toBe(HTML_TYPE);
			expect(response.getBody()).toBe(HTML_BODY);
		});

		it("keeps the HTML type when setHeaders() follows setBody(html)", () => {
			const response = newResponse();
			response.setBody(HTML_BODY);
			response.setHeaders({ "X-Custom": "1" });
			expect(typeOf(response)).toBe(HTML_TYPE);
			expect(response.getHeaders()["X-Custom"]).toBe("1");
			expect(response.getBody()).toBe(HTML_BODY);
		});

		it("keeps the TEXT type when setStatusCode() follows setBody(plain text)", () => {
			const response = newResponse();
			response.setBody("plain text");
			response.setStatusCode(201);
			expect(response.getStatusCode()).toBe(201);
			expect(typeOf(response)).toBe(TEXT_TYPE);
			expect(response.getBody()).toBe("plain text");
		});
	});

	describe("status and headers keep the type", () => {
		it.each([
			["HTML", HTML_BODY, HTML_TYPE],
			["TEXT", "plain text", TEXT_TYPE],
			["XML", "<?xml version=\"1.0\"?><a>1</a>", Response.CONTENT_TYPE.XML],
			["RSS", "<rss><channel></channel></rss>", Response.CONTENT_TYPE.RSS]
		])("setStatusCode() keeps the %s type and the body", (name, body, expectedType) => {
			const response = newResponse();
			response.setBody(body);
			response.setStatusCode(202);
			expect(typeOf(response)).toBe(expectedType);
			expect(response.getBody()).toBe(body);
		});

		it.each([
			["HTML", HTML_BODY, HTML_TYPE],
			["TEXT", "plain text", TEXT_TYPE]
		])("setHeaders() keeps the %s type and the body", (name, body, expectedType) => {
			const response = newResponse();
			response.setBody(body);
			response.setHeaders({ "X-A": "1" });
			expect(typeOf(response)).toBe(expectedType);
			expect(response.getBody()).toBe(body);
		});

		it("setHeaders() writes the previous Content-Type into the new header object", () => {
			const response = htmlResponse();
			const headers = { "X-A": "1" };
			response.setHeaders(headers);
			expect(response.getHeaders()).toBe(headers);
			expect(headers["Content-Type"]).toBe(HTML_TYPE);
		});

		it("set() without a body keeps the type and still assigns the status code", () => {
			const response = htmlResponse();
			response.set({ statusCode: 503 });
			expect(response.getStatusCode()).toBe(503);
			expect(typeOf(response)).toBe(HTML_TYPE);
			expect(response.getBody()).toBe(HTML_BODY);
		});

		it("finalize() returns the HTML string unwrapped after setStatusCode()", () => {
			const response = htmlResponse();
			response.setStatusCode(404);
			const result = response.finalize();
			expect(result.statusCode).toBe(404);
			expect(result.headers["Content-Type"]).toBe(HTML_TYPE);
			expect(result.body).toBe(HTML_BODY);
		});

		it("finalize() returns the text string unwrapped after setHeaders()", () => {
			const response = newResponse();
			response.setBody("plain text");
			response.setHeaders({ "X-A": "1" });
			const result = response.finalize();
			expect(result.headers["Content-Type"]).toBe(TEXT_TYPE);
			expect(result.body).toBe("plain text");
		});

		it("writes no log entry for status and header calls", () => {
			const response = htmlResponse();
			response.setStatusCode(404);
			response.setHeaders({ "X-A": "1" });
			expect(DebugAndLog.log).not.toHaveBeenCalled();
			expect(DebugAndLog.warn).not.toHaveBeenCalled();
			expect(DebugAndLog.error).not.toHaveBeenCalled();
		});
	});

	describe("template-built responses", () => {
		it("keeps the HTML type and template body after setStatusCode()", () => {
			const response = new Response(REQ, {}, Response.CONTENT_TYPE.HTML);
			const templateBody = response.getBody();
			expect(typeOf(response)).toBe(HTML_TYPE);
			response.setStatusCode(404);
			expect(response.getStatusCode()).toBe(404);
			expect(typeOf(response)).toBe(HTML_TYPE);
			expect(response.getBody()).toBe(templateBody);
		});

		it("keeps the HTML type after setHeaders()", () => {
			const response = new Response(REQ, {}, Response.CONTENT_TYPE.HTML);
			response.setHeaders({ "X-A": "1" });
			expect(typeOf(response)).toBe(HTML_TYPE);
		});

		it("keeps the template TEXT type and template body after setStatusCode()", () => {
			const response = new Response(REQ, {}, Response.CONTENT_TYPE.TEXT);
			const templateBody = response.getBody();
			// The TEXT template carries its own Content-Type, which the constructor keeps
			const builtType = typeOf(response);
			expect(builtType).toMatch(/^text\/plain/);
			response.setStatusCode(404);
			expect(typeOf(response)).toBe(builtType);
			expect(response.getBody()).toBe(templateBody);
		});

		it("keeps the TEXT type after setHeaders()", () => {
			const response = new Response(REQ, {}, Response.CONTENT_TYPE.TEXT);
			const builtType = typeOf(response);
			expect(builtType).toMatch(/^text\/plain/);
			response.setHeaders({ "X-A": "1" });
			expect(typeOf(response)).toBe(builtType);
		});
	});

	describe("application-set Content-Type", () => {
		it("keeps application/atom+xml after setStatusCode()", () => {
			const response = htmlResponse();
			response.addHeader("Content-Type", "application/atom+xml");
			response.setStatusCode(500);
			expect(response.getStatusCode()).toBe(500);
			expect(typeOf(response)).toBe("application/atom+xml");
			expect(response.getBody()).toBe(HTML_BODY);
		});

		it("keeps application/atom+xml after setHeaders() without a Content-Type key", () => {
			const response = htmlResponse();
			response.addHeader("Content-Type", "application/atom+xml");
			response.setHeaders({ "X-A": "1" });
			expect(typeOf(response)).toBe("application/atom+xml");
		});

		it("keeps application/atom+xml on a default JSON template response", () => {
			const response = newResponse();
			response.addHeader("Content-Type", "application/atom+xml");
			response.setStatusCode(500);
			expect(typeOf(response)).toBe("application/atom+xml");
		});
	});

	describe("after setBodyToNull()", () => {
		it("keeps the HTML type and the null body after setStatusCode(204)", () => {
			const response = htmlResponse();
			response.setBodyToNull();
			response.setStatusCode(204);
			expect(response.getStatusCode()).toBe(204);
			expect(typeOf(response)).toBe(HTML_TYPE);
			expect(response.getBody()).toBeNull();
		});

		it("keeps the HTML type and the null body after setHeaders()", () => {
			const response = htmlResponse();
			response.setBodyToNull();
			response.setHeaders({ "X-A": "1" });
			expect(typeOf(response)).toBe(HTML_TYPE);
			expect(response.getBody()).toBeNull();
		});
	});

	describe("falsy setBody()", () => {
		const FALSY_VALUES = [
			["null", null],
			["undefined", undefined],
			["empty string", ""],
			["0", 0],
			["false", false],
			["NaN", NaN]
		];

		it.each(FALSY_VALUES)("leaves the body and type of an HTML response unchanged for %s", (name, value) => {
			const response = htmlResponse();
			response.setBody(value);
			expect(response.getBody()).toBe(HTML_BODY);
			expect(typeOf(response)).toBe(HTML_TYPE);
		});

		it.each(FALSY_VALUES)("leaves the body and type of a JSON object response unchanged for %s", (name, value) => {
			const response = newResponse();
			const body = { k: 1 };
			response.setBody(body);
			response.setBody(value);
			expect(response.getBody()).toBe(body);
			expect(typeOf(response)).toBe(JSON_TYPE);
		});

		it("finalize() still serializes the JSON object after setBody(\"\")", () => {
			const response = newResponse();
			response.setBody({ k: 1 });
			response.setBody("");
			const result = response.finalize();
			expect(result.headers["Content-Type"]).toBe(JSON_TYPE);
			expect(result.body).toBe("{\"k\":1}");
		});
	});

	describe("supplied Content-Type", () => {
		it("setHeaders() with a Content-Type key sets that type", () => {
			const response = htmlResponse();
			response.setHeaders({ "Content-Type": "text/plain" });
			expect(typeOf(response)).toBe("text/plain");
		});

		it("a Content-Type in obj.headers wins over the type of an assigned body", () => {
			const response = newResponse();
			response.set({ headers: { "Content-Type": "application/x-y" }, body: HTML_BODY });
			expect(typeOf(response)).toBe("application/x-y");
			expect(response.getBody()).toBe(HTML_BODY);
		});

		it("an assigned body sets the type from the body when the headers carry none", () => {
			const response = newResponse();
			response.set({ headers: { "X-A": "1" }, body: HTML_BODY });
			expect(typeOf(response)).toBe(HTML_TYPE);
		});

		it("a supplied empty Content-Type falls through to the existing type", () => {
			const response = htmlResponse();
			response.setHeaders({ "Content-Type": "" });
			expect(typeOf(response)).toBe(HTML_TYPE);
		});
	});

	describe("set() edge cases", () => {
		it("set({}) keeps the type and body", () => {
			const response = htmlResponse();
			response.set({});
			expect(typeOf(response)).toBe(HTML_TYPE);
			expect(response.getBody()).toBe(HTML_BODY);
		});

		it("set({ statusCode: 0 }) keeps the type, status code and body", () => {
			const response = htmlResponse();
			const statusCode = response.getStatusCode();
			response.set({ statusCode: 0 });
			expect(response.getStatusCode()).toBe(statusCode);
			expect(typeOf(response)).toBe(HTML_TYPE);
			expect(response.getBody()).toBe(HTML_BODY);
		});

		it("set({ headers: {} }) replaces the headers and writes the existing type into them", () => {
			const response = htmlResponse();
			const headers = {};
			response.set({ headers });
			expect(response.getHeaders()).toBe(headers);
			expect(headers["Content-Type"]).toBe(HTML_TYPE);
		});

		it("an existing empty Content-Type gives the JSON setting", () => {
			const response = htmlResponse();
			response.addHeader("Content-Type", "");
			response.setStatusCode(404);
			expect(typeOf(response)).toBe(JSON_TYPE);
		});

		it("an existing null Content-Type gives the type of the body", () => {
			const response = htmlResponse();
			response.addHeader("Content-Type", null);
			response.setStatusCode(404);
			expect(typeOf(response)).toBe(HTML_TYPE);
		});

		it("an explicit contentType argument is written as given", () => {
			const response = htmlResponse();
			response.set({ statusCode: 200 }, Response.CONTENT_TYPE.XML);
			expect(typeOf(response)).toBe(Response.CONTENT_TYPE.XML);
		});

		it("an explicit contentType argument wins over the type of an assigned body", () => {
			const response = newResponse();
			response.set({ body: HTML_BODY }, "text/plain");
			expect(typeOf(response)).toBe("text/plain");
			expect(response.getBody()).toBe(HTML_BODY);
		});
	});

	describe("JSON responses unchanged", () => {
		it.each([
			["object", { a: 1 }, "{\"a\":1}"],
			["array", [1, 2], "[1,2]"]
		])("keeps the JSON type for an %s body through setStatusCode() and setHeaders()", (name, body, serialized) => {
			const response = newResponse();
			response.setBody(body);
			response.setStatusCode(201);
			response.setHeaders({ "X-A": "1" });
			expect(response.getStatusCode()).toBe(201);
			expect(typeOf(response)).toBe(JSON_TYPE);
			expect(response.getBody()).toBe(body);
			expect(response.finalize().body).toBe(serialized);
		});

		it("gives the same result when the calls come in the other order", () => {
			const response = newResponse();
			response.setHeaders({ "X-A": "1" });
			response.setStatusCode(201);
			response.setBody({ a: 1 });
			expect(response.getStatusCode()).toBe(201);
			expect(typeOf(response)).toBe(JSON_TYPE);
			expect(response.getHeaders()["X-A"]).toBe("1");
			expect(response.getBody()).toEqual({ a: 1 });
		});

		it("keeps the JSON type of a default template response after setStatusCode()", () => {
			const response = newResponse();
			response.setStatusCode(404);
			expect(typeOf(response)).toBe(JSON_TYPE);
		});
	});

	describe("characterization", () => {
		it("Response.inspectBodyContentType(undefined) is the JSON constant", () => {
			expect(Response.inspectBodyContentType(undefined)).toBe(Response.CONTENT_TYPE.JSON);
		});

		it("Response.inspectBodyContentType(null) is null", () => {
			expect(Response.inspectBodyContentType(null)).toBeNull();
		});

		it("set(null) throws TypeError", () => {
			const response = newResponse();
			expect(() => response.set(null)).toThrow(TypeError);
		});

		it("set(undefined) throws TypeError", () => {
			const response = newResponse();
			expect(() => response.set(undefined)).toThrow(TypeError);
		});

		it("set(null, \"text/plain\") does not throw", () => {
			const response = newResponse();
			expect(() => response.set(null, "text/plain")).not.toThrow();
			expect(typeOf(response)).toBe("text/plain");
		});
	});
});
