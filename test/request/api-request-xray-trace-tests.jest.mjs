/**
 * Test: ApiRequest trace data omits upstream response headers
 *
 * Purpose: Verify that, under direct X-Ray tracing, ApiRequest hands X-Ray a
 * response object that holds the status code only. This covers both package-created
 * destinations: the second argument of addMetadata("http", ...) and the `http`
 * property of the subsegment. It also verifies that the response returned to the
 * caller keeps the upstream headers, and that the request side of the trace
 * (method, host, query-free URL), the status annotation and the error and fault
 * flags are unchanged.
 *
 * Why a fresh child process is needed: AWS.classes.js reads the X-Ray environment
 * variables when it loads, and ApiRequest.class.js destructures the resulting
 * AWSXRay binding when it loads. A test that imported the package with tracing off
 * cannot switch that binding on later, and the existing X-Ray tests in this
 * directory run with tracing off. Every scenario here therefore runs
 * test/request/fixtures/api-request-xray-trace-fixture.cjs in a new Node.js process
 * whose environment enables tracing before the package loads. The fixture replaces
 * captureAsyncFunc() with a recording mock Subsegment and https.request() with an
 * in-memory response, so no network connection or AWS call is made.
 *
 * Setup:
 * - The child environment is a copy of process.env without any key that begins
 *   AWS, POWERTOOLS, XRAY or X_RAY, without CacheData_AWSXRayOn, without
 *   CACHE_DATA_AWS_X_RAY_ON and without _X_AMZN_TRACE_ID. Then only
 *   CACHE_DATA_AWS_X_RAY_ON=true is set. The copy is made per run, so the parent
 *   process.env is never changed.
 * - The child is started only with execFileSync(process.execPath, [fixturePath,
 *   JSON.stringify(input)], options). This file never runs `npm test`, Jest or a
 *   shell, so it cannot start a recursive test run.
 * - Each child has a 10-second timeout and each test has a 120-second timeout.
 *   The property test uses numRuns 3, one child per run.
 *
 * Teardown:
 * - The parent changes no environment variable, global or module. afterEach calls
 *   jest.restoreAllMocks() in case a later edit adds a spy. Each child ends on its
 *   own, because the fixture leaves no timer, socket or listener open.
 *
 * Known limits:
 * - FC_SEED seeds the fast-check generator in this parent process through the global
 *   hook in test/setup/fast-check-seed.mjs. It does not seed any code in the child,
 *   which uses no random input.
 * - Trace assertions use only `calls` and `http` of the fixture result. The caller
 *   response is intentionally never serialized into a trace-data assertion, because
 *   it carries the upstream headers by design.
 * - All header names, header values, secrets and hosts are fake.
 *
 * Related tests:
 * - test/request/api-request-xray-tests.jest.mjs
 * - test/tools/aws-xray-load-tests.jest.mjs
 */

import { describe, it, expect, jest, afterEach } from "@jest/globals";
import fc from "fast-check";
import { execFileSync } from "node:child_process";
import { fileURLToPath, URL } from "node:url";
import path from "node:path";

const FIXTURE_PATH = fileURLToPath(new URL("./fixtures/api-request-xray-trace-fixture.cjs", import.meta.url));
const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CHILD_TIMEOUT_MS = 10000;
const TEST_TIMEOUT_MS = 120000;
const MAX_BUFFER_BYTES = 1024 * 1024;
const RESULT_PREFIX = "RESULT:";

const DEFAULT_PATH = "/resource";
const FAKE_HOST = "fixture-host.example.com";
const FAKE_QUERY_VALUE = "EXAMPLE-fake-query-secret-0123456789";

const SENSITIVE_HEADERS = {
	"set-cookie": "EXAMPLE-not-a-real-session-0123456789",
	"x-api-key": "EXAMPLE-not-a-real-api-key-9876543210",
	"content-type": "application/json"
};

const HARMLESS_HEADERS = {
	"content-type": "application/json"
};

const ARRAY_HEADERS = {
	"set-cookie": ["EXAMPLE-not-a-real-session-aaaa1111", "EXAMPLE-not-a-real-session-bbbb2222"],
	"x-fake-list": ["EXAMPLE-list-value-cccc3333"]
};

const REMOVED_ENV_PREFIXES = ["AWS", "POWERTOOLS", "XRAY", "X_RAY"];
const REMOVED_ENV_NAMES = ["CacheData_AWSXRayOn", "CACHE_DATA_AWS_X_RAY_ON", "_X_AMZN_TRACE_ID"];

/**
 * Build the child environment from a copy of process.env.
 * @returns {Object.<string, string>} Environment with only CACHE_DATA_AWS_X_RAY_ON set for X-Ray
 */
const buildChildEnvironment = function () {
	const environment = {};
	for (const [key, value] of Object.entries(process.env)) {
		const isRemovedPrefix = REMOVED_ENV_PREFIXES.some((prefix) => key.startsWith(prefix));
		if (isRemovedPrefix || REMOVED_ENV_NAMES.includes(key)) { continue; }
		environment[key] = value;
	}
	environment.CACHE_DATA_AWS_X_RAY_ON = "true";
	return environment;
};

/**
 * Run the trace fixture in a fresh Node.js child process and parse its result line.
 * Fails on a non-zero exit, a missing result line, a load error or no captureAsyncFunc call.
 * @param {{statusCode: number, headers: Object, path: string}} input Fixture input
 * @returns {{captureAsyncFuncCalls: number, calls: Array<{method: string, args: Array}>, http: *, callerResponse: *, loadError: *, error: *}} Parsed result
 */
const runFixture = function (input) {
	// >! execFileSync passes arguments directly with no shell, so generated header names and values cannot be interpreted
	// >! Never run npm test or Jest from here: it would start a recursive test run
	let stdout;
	try {
		stdout = execFileSync(process.execPath, [FIXTURE_PATH, JSON.stringify(input)], {
			cwd: REPOSITORY_ROOT,
			env: buildChildEnvironment(),
			encoding: "utf8",
			stdio: "pipe",
			maxBuffer: MAX_BUFFER_BYTES,
			timeout: CHILD_TIMEOUT_MS
		});
	} catch (error) {
		throw new Error(`Trace fixture failed: status=${error.status} signal=${error.signal} message=${error.message}`, { cause: error });
	}

	const resultLines = stdout.split("\n").filter((line) => line.startsWith(RESULT_PREFIX));
	if (resultLines.length === 0) {
		throw new Error("Trace fixture printed no RESULT line");
	}
	const result = JSON.parse(resultLines[resultLines.length - 1].slice(RESULT_PREFIX.length));

	if (result.loadError) {
		throw new Error(`Trace fixture reported a load error: ${result.loadError.message}`);
	}
	if (result.error) {
		throw new Error(`Trace fixture reported an error: ${result.error.name}: ${result.error.message}`);
	}
	if (!(result.captureAsyncFuncCalls > 0)) {
		throw new Error("captureAsyncFunc was never called: the direct X-Ray path was not taken");
	}
	return result;
};

/**
 * Find the addMetadata call whose first argument is "http".
 * @param {Array<{method: string, args: Array}>} calls Recorded Subsegment calls
 * @returns {{method: string, args: Array}|undefined} The call, if present
 */
const findHttpMetadataCall = function (calls) {
	return calls.find((call) => call.method === "addMetadata" && call.args[0] === "http");
};

/**
 * Build the trace projection from the recorded calls and the http property only.
 * The caller response is deliberately left out.
 * @param {{calls: Array, http: *}} result Fixture result
 * @returns {{calls: Array, http: *}} Trace projection
 */
const traceProjection = function (result) {
	return { calls: result.calls, http: result.http };
};

/**
 * List every header name and every header value, with array values flattened.
 * @param {Object} headers Header map
 * @returns {Array<string>} Names and values
 */
const namesAndValues = function (headers) {
	const strings = [];
	for (const [name, value] of Object.entries(headers)) {
		strings.push(name);
		if (Array.isArray(value)) {
			strings.push(...value);
		} else {
			strings.push(value);
		}
	}
	return strings;
};

/**
 * Assert that both package-created response destinations hold the status code only,
 * and that no header name or value appears anywhere in the trace projection.
 * These are the assertions that fail on code that traces response headers.
 * @param {Object} result Fixture result
 * @param {number} statusCode Status code the fixture returned
 * @param {Object} headers Header map the fixture returned
 */
const expectStatusOnlyTrace = function (result, statusCode, headers) {
	const metadataCall = findHttpMetadataCall(result.calls);
	expect(metadataCall).toBeDefined();
	expect(metadataCall.args[1].response).toEqual({ status: statusCode });
	expect(result.http.response).toEqual({ status: statusCode });

	const serializedTrace = JSON.stringify(traceProjection(result));
	for (const text of namesAndValues(headers)) {
		expect(serializedTrace).not.toContain(text);
	}
};

/**
 * Assert the request side of the trace and the caller response, which the change must leave alone.
 * These assertions do not involve the traced response object.
 * @param {Object} result Fixture result
 * @param {number} statusCode Status code the fixture returned
 * @param {Object} headers Header map the fixture returned
 */
const expectRequestSideAndCallerResponse = function (result, statusCode, headers) {
	const metadataCall = findHttpMetadataCall(result.calls);
	expect(metadataCall).toBeDefined();
	expect(metadataCall.args[1].request.method).toBe("GET");
	expect(metadataCall.args[1].request.host).toBe(FAKE_HOST);
	expect(metadataCall.args[1].response.status).toBe(statusCode);
	expect(result.http.request.method).toBe("GET");
	expect(result.http.request.traced).toBe(true);
	expect(result.http.response.status).toBe(statusCode);
	expect(result.callerResponse.headers).toEqual(headers);
};

describe("ApiRequest X-Ray trace data omits upstream response headers", () => {
	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe("Deterministic examples", () => {
		it("records status only for a 200 response with sensitive-labelled headers", () => {
			const result = runFixture({ statusCode: 200, headers: SENSITIVE_HEADERS, path: DEFAULT_PATH });

			expectStatusOnlyTrace(result, 200, SENSITIVE_HEADERS);
		}, TEST_TIMEOUT_MS);

		it("keeps the request side, status annotation, no flags and caller headers for a 200 response", () => {
			const result = runFixture({ statusCode: 200, headers: SENSITIVE_HEADERS, path: DEFAULT_PATH });

			expectRequestSideAndCallerResponse(result, 200, SENSITIVE_HEADERS);
			const annotation = result.calls.find((call) => call.method === "addAnnotation" && call.args[0] === "response_status");
			expect(annotation.args[1]).toBe(200);
			expect(result.calls.some((call) => call.method === "addErrorFlag")).toBe(false);
			expect(result.calls.some((call) => call.method === "addFaultFlag")).toBe(false);
			expect(result.calls.some((call) => call.method === "addError")).toBe(false);
		}, TEST_TIMEOUT_MS);

		it("produces the same trace data for harmless headers only", () => {
			const sensitiveResult = runFixture({ statusCode: 200, headers: SENSITIVE_HEADERS, path: DEFAULT_PATH });
			const harmlessResult = runFixture({ statusCode: 200, headers: HARMLESS_HEADERS, path: DEFAULT_PATH });

			expectStatusOnlyTrace(harmlessResult, 200, HARMLESS_HEADERS);
			expect(traceProjection(harmlessResult)).toEqual(traceProjection(sensitiveResult));
		}, TEST_TIMEOUT_MS);

		it("keeps caller headers for a response with harmless headers only", () => {
			const result = runFixture({ statusCode: 200, headers: HARMLESS_HEADERS, path: DEFAULT_PATH });

			expectRequestSideAndCallerResponse(result, 200, HARMLESS_HEADERS);
		}, TEST_TIMEOUT_MS);

		it("records status only for a 404 response", () => {
			const result = runFixture({ statusCode: 404, headers: SENSITIVE_HEADERS, path: DEFAULT_PATH });

			expectStatusOnlyTrace(result, 404, SENSITIVE_HEADERS);
		}, TEST_TIMEOUT_MS);

		it("records an error flag and message, and no fault flag, for a 404 response", () => {
			const result = runFixture({ statusCode: 404, headers: SENSITIVE_HEADERS, path: DEFAULT_PATH });

			expectRequestSideAndCallerResponse(result, 404, SENSITIVE_HEADERS);
			expect(result.calls.some((call) => call.method === "addErrorFlag")).toBe(true);
			expect(result.calls.some((call) => call.method === "addFaultFlag")).toBe(false);
			const errorCall = result.calls.find((call) => call.method === "addError");
			expect(errorCall.args[0].message).toBe("Response status 404");
		}, TEST_TIMEOUT_MS);

		it("records status only for a 503 response", () => {
			const result = runFixture({ statusCode: 503, headers: SENSITIVE_HEADERS, path: DEFAULT_PATH });

			expectStatusOnlyTrace(result, 503, SENSITIVE_HEADERS);
		}, TEST_TIMEOUT_MS);

		it("records a fault flag and message, and no error flag, for a 503 response", () => {
			const result = runFixture({ statusCode: 503, headers: SENSITIVE_HEADERS, path: DEFAULT_PATH });

			expectRequestSideAndCallerResponse(result, 503, SENSITIVE_HEADERS);
			expect(result.calls.some((call) => call.method === "addFaultFlag")).toBe(true);
			expect(result.calls.some((call) => call.method === "addErrorFlag")).toBe(false);
			const errorCall = result.calls.find((call) => call.method === "addError");
			expect(errorCall.args[0].message).toBe("Response status 503");
		}, TEST_TIMEOUT_MS);

		it("records status only when the request path has a query string", () => {
			const result = runFixture({
				statusCode: 200,
				headers: SENSITIVE_HEADERS,
				path: `${DEFAULT_PATH}?fakeSecret=${FAKE_QUERY_VALUE}`
			});

			expectStatusOnlyTrace(result, 200, SENSITIVE_HEADERS);
		}, TEST_TIMEOUT_MS);

		it("records a request URL without the query string", () => {
			const baseline = runFixture({ statusCode: 200, headers: SENSITIVE_HEADERS, path: DEFAULT_PATH });
			const result = runFixture({
				statusCode: 200,
				headers: SENSITIVE_HEADERS,
				path: `${DEFAULT_PATH}?fakeSecret=${FAKE_QUERY_VALUE}`
			});

			expectRequestSideAndCallerResponse(result, 200, SENSITIVE_HEADERS);
			const metadataUrl = findHttpMetadataCall(result.calls).args[1].request.url;
			expect(metadataUrl).not.toContain("?");
			expect(metadataUrl).toBe(findHttpMetadataCall(baseline.calls).args[1].request.url);
			expect(result.http.request.url).toBe(baseline.http.request.url);
			expect(JSON.stringify(traceProjection(result))).not.toContain(FAKE_QUERY_VALUE);
		}, TEST_TIMEOUT_MS);

		it("records status only for an empty header map", () => {
			const result = runFixture({ statusCode: 200, headers: {}, path: DEFAULT_PATH });

			expectStatusOnlyTrace(result, 200, {});
		}, TEST_TIMEOUT_MS);

		it("keeps an empty caller header map for an empty header map", () => {
			const result = runFixture({ statusCode: 200, headers: {}, path: DEFAULT_PATH });

			expectRequestSideAndCallerResponse(result, 200, {});
		}, TEST_TIMEOUT_MS);

		it("records status only for string-array header values", () => {
			const result = runFixture({ statusCode: 200, headers: ARRAY_HEADERS, path: DEFAULT_PATH });

			expectStatusOnlyTrace(result, 200, ARRAY_HEADERS);
		}, TEST_TIMEOUT_MS);

		it("keeps string-array header values in the caller response", () => {
			const result = runFixture({ statusCode: 200, headers: ARRAY_HEADERS, path: DEFAULT_PATH });

			expectRequestSideAndCallerResponse(result, 200, ARRAY_HEADERS);
		}, TEST_TIMEOUT_MS);
	});

	describe("Property: trace data is independent of response headers", () => {
		// Names: a fixed "x-" prefix plus lowercase letters, digits and hyphens. The prefix keeps every
		// name away from object-prototype keys such as __proto__ by construction.
		const headerNameArb = fc.stringMatching(/^[a-z0-9-]{0,12}$/).map((suffix) => `x-${suffix}`);
		// Values: bounded printable ASCII strings, or bounded arrays of them.
		const printableValueArb = fc.stringMatching(/^[ -~]{0,20}$/);
		const headerValueArb = fc.oneof(
			printableValueArb,
			fc.array(printableValueArb, { minLength: 0, maxLength: 3 })
		);
		// Unique keys are built by construction: uniqueArray selects on the name, so no filter is used.
		const headerMapArb = fc
			.uniqueArray(fc.tuple(headerNameArb, headerValueArb), {
				minLength: 0,
				maxLength: 5,
				selector: ([name]) => name
			})
			.map((entries) => Object.fromEntries(entries));

		it("produces the same trace projection as a fixed baseline for every header map", async () => {
			const baseline = traceProjection(
				runFixture({ statusCode: 200, headers: SENSITIVE_HEADERS, path: DEFAULT_PATH })
			);

			await fc.assert(
				fc.asyncProperty(headerMapArb, async (headers) => {
					const result = runFixture({ statusCode: 200, headers, path: DEFAULT_PATH });

					expect(traceProjection(result)).toEqual(baseline);
				}),
				{ numRuns: 3 }
			);
		}, TEST_TIMEOUT_MS);

		it("returns the generated header map to the caller for every header map", async () => {
			await fc.assert(
				fc.asyncProperty(headerMapArb, async (headers) => {
					const result = runFixture({ statusCode: 200, headers, path: DEFAULT_PATH });

					expect(result.callerResponse.headers).toEqual(headers);
				}),
				{ numRuns: 3 }
			);
		}, TEST_TIMEOUT_MS);
	});
});
