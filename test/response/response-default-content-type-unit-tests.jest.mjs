/**
 * Test: Response default format for a response built with no body (child process tests)
 *
 * Feature: 1-4-2-response-set-status-code-resets-content-type-to-json
 *
 * Purpose: Verify that the constructor and reset() use the format named by
 * settings.contentType (the "default format") when they are given no body, no contentType
 * argument and no Content-Type header that selects a format; that a value that is not one
 * of the five formats is ignored (JSON is used) without a throw or a log entry; that
 * reset() with no argument or null resets to the 200 template of the default format; that
 * a contentType argument, a selecting Content-Type header and a body each override the
 * default; that Response.getContentType() still returns the configured value; and that the
 * three finalize() resets that are serialized as JSON stay JSON under every default
 * (Requirements 2 and 3).
 *
 * Response.init() takes effect once per process (the first call wins), and
 * settings.contentType cannot be changed afterwards. Every settings.contentType value
 * therefore runs in its own child process, started directly from process.execPath with
 * spawnSync (no shell, no npm, no Jest). The child reads the project root and a case id from
 * process.argv, builds every path with path.join, and selects the setting from a fixed
 * table keyed by the case id, so no value is interpolated into the script. An unknown case
 * id makes the child exit with a non-zero status. Stdout and stderr are both captured.
 *
 * Setup:
 * - Each child calls ClientRequest.init() and Response.init() once, replaces
 *   DebugAndLog.log, warn and error with recorders, runs seven scenarios and prints one
 *   RESULT line of JSON to stdout
 * - The parent compares each scenario with the templates that the child reads from
 *   Response.getGenericResponses() (the oracle for expected headers and bodies)
 * - No process.env change, no real AWS call
 *
 * Teardown:
 * - None. Each child exits on its own. Timeout per child: 30 seconds
 *
 * Known Issues:
 * - None
 *
 * Related Tests:
 * - test/response/generic-response-deprecation-427-tests.jest.mjs (child process pattern)
 * - test/response/response-set-content-type-unit-tests.jest.mjs
 * - test/response/response-template-content-type-unit-tests.jest.mjs
 */

import { describe, it, expect, jest } from "@jest/globals";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Each child process starts Node and loads the package, so allow more than the 5 second default
jest.setTimeout(120000);

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const CHILD_TIMEOUT_MS = 30000;
const RESULT_MARKER = "RESULT:";
const HTML_TYPE = "text/html; charset=utf-8";
const HTML_BODY = "<html><body>Hello</body></html>";

/**
 * Case ids, with the format that the default format is expected to be and the value that
 * Response.getContentType() is expected to return. The child holds the matching table of
 * settings. "undefined" has the key present with the value undefined. "omitted" has no
 * contentType key, so Response.init() is given no contentType.
 */
const CASES = [
	{ id: "html", format: "HTML", configuredType: "string", configuredText: "text/html; charset=utf-8" },
	{ id: "xml", format: "XML", configuredType: "string", configuredText: "application/xml" },
	{ id: "rss", format: "RSS", configuredType: "string", configuredText: "application/rss+xml" },
	{ id: "text", format: "TEXT", configuredType: "string", configuredText: "text/plain" },
	{ id: "json", format: "JSON", configuredType: "string", configuredText: "application/json" },
	{ id: "html-code", format: "HTML", configuredType: "string", configuredText: "HTML" },
	{ id: "text-html", format: "JSON", configuredType: "string", configuredText: "text/html" },
	{ id: "csv", format: "JSON", configuredType: "string", configuredText: "text/csv" },
	{ id: "undefined", format: "JSON", configuredType: "undefined", configuredText: "undefined" },
	{ id: "number", format: "JSON", configuredType: "number", configuredText: "42" },
	{ id: "omitted", format: "JSON", configuredType: "string", configuredText: "application/json" }
];

/**
 * Child script. The child is CommonJS. It reads the project root from process.argv[1] and
 * the case id from process.argv[2]. It uses no template literal, no backslash and no
 * interpolation, so it can sit inside this template literal unchanged.
 */
const CHILD_SCRIPT = `
const path = require("path");
const root = process.argv[1];
const caseId = process.argv[2];
const tools = require(path.join(root, "src", "lib", "tools", "index.js"));
const DebugAndLog = require(path.join(root, "src", "lib", "tools", "DebugAndLog.class.js"));
const testEventA = require(path.join(root, "test", "helpers", "test-event.js")).testEventA;
const testContextA = require(path.join(root, "test", "helpers", "test-context.js")).testContextA;
const testValidationsA = require(path.join(root, "test", "helpers", "test-validations.js")).testValidationsA;
const Response = tools.Response;
const ClientRequest = tools.ClientRequest;
const HTML_BODY = "<html><body>Hello</body></html>";

// Fixed table of settings, keyed by case id. Nothing from outside the script is evaluated.
const SETTINGS = {
	"html": function () { return { contentType: Response.CONTENT_TYPE.HTML }; },
	"xml": function () { return { contentType: Response.CONTENT_TYPE.XML }; },
	"rss": function () { return { contentType: Response.CONTENT_TYPE.RSS }; },
	"text": function () { return { contentType: Response.CONTENT_TYPE.TEXT }; },
	"json": function () { return { contentType: Response.CONTENT_TYPE.JSON }; },
	"html-code": function () { return { contentType: "HTML" }; },
	"text-html": function () { return { contentType: "text/html" }; },
	"csv": function () { return { contentType: Response.CONTENT_TYPE.CSV }; },
	"undefined": function () { return { contentType: undefined }; },
	"number": function () { return { contentType: 42 }; },
	"omitted": function () { return {}; }
};

if (!Object.prototype.hasOwnProperty.call(SETTINGS, caseId)) {
	process.stderr.write("Unknown case id" + String.fromCharCode(10));
	process.exit(2);
}

const calls = { log: 0, warn: [], error: [] };
DebugAndLog.log = function () { calls.log++; return Promise.resolve(); };
DebugAndLog.warn = function (message) { calls.warn.push(String(message)); return Promise.resolve(); };
DebugAndLog.error = function (message) { calls.error.push(String(message)); return Promise.resolve(); };

ClientRequest.init({ validations: testValidationsA });
const settings = Object.assign({ errorExpirationInSeconds: 180, routeExpirationInSeconds: 0 }, SETTINGS[caseId]());
Response.init({ settings: settings });

const req = new ClientRequest(testEventA, testContextA);

function attempt(fn) {
	try {
		return fn();
	} catch (error) {
		return { threw: (error && error.message) ? String(error.message) : String(error), errorName: error && error.name ? String(error.name) : "" };
	}
}

function snapshot(response) {
	return {
		threw: null,
		status: response.getStatusCode(),
		contentType: response.getHeaders()["Content-Type"],
		bodyJson: JSON.stringify(response.getBody())
	};
}

function built(makeResponse) {
	return attempt(function () { return snapshot(makeResponse()); });
}

function resetOn(applyReset) {
	return attempt(function () {
		const response = new Response(req, { body: { a: 1 } });
		applyReset(response);
		return snapshot(response);
	});
}

function finalized(makeResponse) {
	return attempt(function () {
		const output = makeResponse().finalize();
		return { threw: null, status: output.statusCode, contentType: output.headers["Content-Type"], body: output.body };
	});
}

// Scenario 1: constructor with no body
const s1 = {
	plain: built(function () { return new Response(req); }),
	status404: built(function () { return new Response(req, { statusCode: 404 }); }),
	nullObject: built(function () { return new Response(req, null); }),
	bodyNull: built(function () { return new Response(req, { body: null }); })
};

// Scenario 2: reset() with no body on a response that held { a: 1 }
const s2 = {
	noArgument: resetOn(function (response) { response.reset(); }),
	undefinedArgument: resetOn(function (response) { response.reset(undefined); }),
	nullArgument: resetOn(function (response) { response.reset(null); }),
	status404: resetOn(function (response) { response.reset({ statusCode: 404 }); })
};

// Scenario 3: a contentType argument, a selecting header and a body override the default
const s3 = {
	argumentJson404: resetOn(function (response) { response.reset({ statusCode: 404 }, Response.CONTENT_TYPE.JSON); }),
	argumentText404: resetOn(function (response) { response.reset({ statusCode: 404 }, Response.CONTENT_TYPE.TEXT); }),
	headerTextPlain: resetOn(function (response) { response.reset({ statusCode: 200, headers: { "Content-Type": "text/plain" } }); }),
	headerJson: resetOn(function (response) { response.reset({ statusCode: 200, headers: { "Content-Type": "application/json" } }); }),
	bodyObject: built(function () { return new Response(req, { body: { a: 1 } }); }),
	bodyHtml: built(function () { return new Response(req, { body: HTML_BODY }); })
};

// Scenario 4: the configured value is returned as given
const configured = Response.getContentType();
const s4 = { type: typeof configured, text: String(configured) };

// Scenario 5: nothing was logged as a warning or error by scenarios 1 to 4
const s5 = { warn: calls.warn.length, error: calls.error.length, warnMessages: calls.warn.slice(), errorMessages: calls.error.slice() };

// Scenario 6: finalize() resets
const stubClientRequest = { getFinalExecutionTime: function () { throw new Error("stub failure"); } };
const s6 = {
	errorBody: finalized(function () {
		const response = new Response(req);
		response.setBody(new Error("boom"));
		return response;
	}),
	body404: finalized(function () {
		const response = new Response(req, {}, Response.CONTENT_TYPE.JSON);
		response.setBody(404);
		return response;
	}),
	bigIntBody: finalized(function () {
		const response = new Response(req);
		response.setBody({ k: BigInt(1) });
		return response;
	}),
	headerBlockError: finalized(function () {
		const response = new Response(stubClientRequest);
		response.setBody(HTML_BODY);
		return response;
	})
};

// Scenario 7: the generic templates of the five formats, the oracle for expected values
const templates = {};
["JSON", "HTML", "XML", "RSS", "TEXT"].forEach(function (format) {
	const generic = Response.getGenericResponses(format);
	templates[format] = {};
	[200, 404, 500].forEach(function (status) {
		const template = generic.response(status);
		templates[format][status] = { statusCode: template.statusCode, contentType: template.headers["Content-Type"], body: template.body };
	});
});

console.log("RESULT:" + JSON.stringify({ caseId: caseId, s1: s1, s2: s2, s3: s3, s4: s4, s5: s5, s6: s6, templates: templates }));
`;

/**
 * Run the child script for one case id with process.execPath and return what it produced.
 *
 * @param {string} caseId - Case id from the fixed list in this file
 * @returns {{status: number|null, signal: string|null, error: (Error|undefined), stdout: string, stderr: string, result: (Object|null)}} Captured output and the parsed RESULT object
 */
function runChild(caseId) {
	const run = spawnSync(process.execPath, ["-e", CHILD_SCRIPT, PROJECT_ROOT, caseId], {
		encoding: "utf8",
		timeout: CHILD_TIMEOUT_MS
	});

	const stdout = run.stdout ?? "";
	const stderr = run.stderr ?? "";
	const markerAt = stdout.indexOf(RESULT_MARKER);
	let result = null;
	if (markerAt >= 0) {
		const line = stdout.slice(markerAt + RESULT_MARKER.length).split("\n")[0];
		result = JSON.parse(line);
	}

	return { status: run.status, signal: run.signal, error: run.error, stdout, stderr, result };
}

const runCache = new Map();

/**
 * Run the child for a case once and reuse the output for every test of that case. The
 * child must exit with code 0 and print a RESULT line, so a crash fails with its stderr.
 *
 * @param {string} caseId - Case id from CASES
 * @returns {Object} The parsed RESULT object of the child
 */
function loadCase(caseId) {
	if (!runCache.has(caseId)) {
		runCache.set(caseId, runChild(caseId));
	}
	const run = runCache.get(caseId);
	expect({ error: run.error, status: run.status, signal: run.signal, stderr: run.stderr }).toEqual({
		error: undefined,
		status: 0,
		signal: null,
		stderr: run.stderr
	});
	expect(run.stdout).toContain(RESULT_MARKER);
	expect(run.result).not.toBeNull();
	return run.result;
}

/**
 * Expect a built response to match the generic template of a format and status code.
 *
 * @param {Object} entry - Scenario entry (threw, status, contentType, bodyJson)
 * @param {Object} result - RESULT object of the child
 * @param {string} format - Format code (JSON, HTML, XML, RSS or TEXT)
 * @param {number} status - Status code of the template
 * @returns {void}
 */
function expectTemplate(entry, result, format, status) {
	const template = result.templates[format][status];
	expect(entry).toEqual({
		threw: null,
		status,
		contentType: template.contentType,
		bodyJson: JSON.stringify(template.body)
	});
	if (format === "HTML") {
		expect(entry.contentType).toBe(HTML_TYPE);
	}
}

/**
 * Expect a finalize() output to be the template of a format and status code, with the
 * body serialized the way finalize() does: JSON.stringify for JSON, the string otherwise.
 *
 * @param {Object} entry - Scenario entry (threw, status, contentType, body)
 * @param {Object} result - RESULT object of the child
 * @param {string} format - Format code (JSON, HTML, XML, RSS or TEXT)
 * @param {number} status - Status code of the template
 * @returns {void}
 */
function expectFinalized(entry, result, format, status) {
	const template = result.templates[format][status];
	expect(entry).toEqual({
		threw: null,
		status,
		contentType: template.contentType,
		body: format === "JSON" ? JSON.stringify(template.body) : template.body
	});
}

describe("Response default format for a response built with no body (child processes)", () => {

	describe("unknown case id", () => {

		it("exits with a non-zero status and prints no RESULT line", () => {
			const run = runChild("not-a-case");

			expect(run.error).toBeUndefined();
			expect(run.status).not.toBe(0);
			expect(run.result).toBeNull();
			expect(run.stderr).toContain("Unknown case id");
		});
	});

	for (const { id, format, configuredType, configuredText } of CASES) {

		describe(`settings.contentType case "${id}" (default format ${format})`, () => {

			it("builds the 200 and 404 template of the default format from the constructor with no body", () => {
				const result = loadCase(id);

				expectTemplate(result.s1.plain, result, format, 200);
				expectTemplate(result.s1.status404, result, format, 404);
			});

			it("builds the 200 template of the default format for a null object, without throwing", () => {
				const result = loadCase(id);

				expectTemplate(result.s1.nullObject, result, format, 200);
			});

			it("builds the 200 template of the default format for body: null, without throwing", () => {
				const result = loadCase(id);

				expectTemplate(result.s1.bodyNull, result, format, 200);
			});

			it("resets to the 200 template of the default format for no argument, undefined and null, without throwing", () => {
				const result = loadCase(id);

				expectTemplate(result.s2.noArgument, result, format, 200);
				expectTemplate(result.s2.undefinedArgument, result, format, 200);
				expectTemplate(result.s2.nullArgument, result, format, 200);
			});

			it("resets to the 404 template of the default format for { statusCode: 404 }", () => {
				const result = loadCase(id);

				expectTemplate(result.s2.status404, result, format, 404);
			});

			it("uses the contentType argument instead of the default format", () => {
				const result = loadCase(id);

				expectTemplate(result.s3.argumentJson404, result, "JSON", 404);
				expectTemplate(result.s3.argumentText404, result, "TEXT", 404);
			});

			it("uses a Content-Type header that selects a format instead of the default format", () => {
				const result = loadCase(id);

				expect(result.s3.headerTextPlain).toEqual({
					threw: null,
					status: 200,
					contentType: "text/plain",
					bodyJson: JSON.stringify(result.templates.TEXT[200].body)
				});
				expect(result.s3.headerJson).toEqual({
					threw: null,
					status: 200,
					contentType: "application/json",
					bodyJson: JSON.stringify(result.templates.JSON[200].body)
				});
			});

			it("uses the format of a body instead of the default format", () => {
				const result = loadCase(id);

				expect(result.s3.bodyObject).toEqual({
					threw: null,
					status: 200,
					contentType: result.templates.JSON[200].contentType,
					bodyJson: JSON.stringify({ a: 1 })
				});
				expect(result.s3.bodyHtml).toEqual({
					threw: null,
					status: 200,
					contentType: HTML_TYPE,
					bodyJson: JSON.stringify(HTML_BODY)
				});
			});

			it("still returns the configured value from Response.getContentType()", () => {
				const result = loadCase(id);

				expect(result.s4).toEqual({ type: configuredType, text: configuredText });
			});

			it("writes no warning and no error log entry while it builds, resets and reads the setting", () => {
				const result = loadCase(id);

				expect(result.s5.warnMessages).toEqual([]);
				expect(result.s5.errorMessages).toEqual([]);
				expect(result.s5.warn).toBe(0);
				expect(result.s5.error).toBe(0);
			});

			it("finalizes an Error body as the 500 template of the default format, sent as a string", () => {
				const result = loadCase(id);

				expectFinalized(result.s6.errorBody, result, format, 500);
				expect(typeof result.s6.errorBody.body).toBe("string");
			});

			it("finalizes the body 404 as the JSON 404 template", () => {
				const result = loadCase(id);

				expect(result.s6.body404).toEqual({
					threw: null,
					status: 404,
					contentType: "application/json",
					body: JSON.stringify(result.templates.JSON[404].body)
				});
				expect(result.s6.body404.body).toBe("{\"message\":\"Not Found\"}");
			});

			it("finalizes a body that JSON.stringify cannot serialize as the JSON 500 template", () => {
				const result = loadCase(id);

				expect(result.s6.bigIntBody).toEqual({
					threw: null,
					status: 500,
					contentType: "application/json",
					body: JSON.stringify(result.templates.JSON[500].body)
				});
				expect(result.s6.bigIntBody.body).toBe("{\"message\":\"Internal Server Error\"}");
			});

			it("finalizes an error in the header and logging block as the JSON 500 template", () => {
				const result = loadCase(id);

				expect(result.s6.headerBlockError).toEqual({
					threw: null,
					status: 500,
					contentType: "application/json",
					body: JSON.stringify(result.templates.JSON[500].body)
				});
				expect(result.s6.headerBlockError.body).toBe("{\"message\":\"Internal Server Error\"}");
			});
		});
	}

	describe("default settings (the json and omitted cases) match the values measured before the change", () => {

		for (const id of ["json", "omitted"]) {

			it(`case "${id}" keeps the JSON output of every call that did not throw before`, () => {
				const result = loadCase(id);
				const json200 = { threw: null, status: 200, contentType: "application/json", bodyJson: "{\"message\":\"Success\"}" };
				const json404 = { threw: null, status: 404, contentType: "application/json", bodyJson: "{\"message\":\"Not Found\"}" };

				expect(result.s1.plain).toEqual(json200);
				expect(result.s1.status404).toEqual(json404);
				expect(result.s1.bodyNull).toEqual(json200);
				expect(result.s2.status404).toEqual(json404);
				expect(result.s3.argumentJson404).toEqual(json404);
				expect(result.s3.headerJson).toEqual(json200);
				expect(result.s3.bodyObject).toEqual({ ...json200, bodyJson: "{\"a\":1}" });
				expect(result.s3.bodyHtml).toEqual({ threw: null, status: 200, contentType: HTML_TYPE, bodyJson: JSON.stringify(HTML_BODY) });
				expect(result.s6.errorBody).toEqual({ threw: null, status: 500, contentType: "application/json", body: "{\"message\":\"Internal Server Error\"}" });
				expect(result.s6.body404).toEqual({ threw: null, status: 404, contentType: "application/json", body: "{\"message\":\"Not Found\"}" });
				expect(result.s6.bigIntBody).toEqual({ threw: null, status: 500, contentType: "application/json", body: "{\"message\":\"Internal Server Error\"}" });
				expect(result.s6.headerBlockError).toEqual({ threw: null, status: 500, contentType: "application/json", body: "{\"message\":\"Internal Server Error\"}" });
			});
		}
	});
});
