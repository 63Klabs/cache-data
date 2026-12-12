/**
 * Child fixture for test/request/api-request-xray-trace-tests.jest.mjs.
 *
 * This file is a child-process fixture, NOT a Jest test. It is named .cjs so that
 * the jest.config.mjs testMatch pattern (**\/test/**\/*.jest.mjs) does not collect it.
 * It must never run Jest or `npm test`, and it must never start another process.
 *
 * Purpose: drive ApiRequest through its direct X-Ray branch with no network and
 * report the data that ApiRequest hands to the X-Ray subsegment.
 *
 * Input: one JSON argument, process.argv[2], shaped { statusCode, headers, path }.
 * The parent must set CACHE_DATA_AWS_X_RAY_ON=true in the child environment, because
 * AWS.classes.js and ApiRequest.class.js read it and bind AWSXRay when they load.
 *
 * Steps, in order:
 * 1. Require AWS.classes.js. If AWSXRay is null, report a load error and stop.
 * 2. Replace AWSXRay.captureAsyncFunc with an async mock that counts its calls and
 *    passes a recording mock Subsegment to the callback.
 * 3. Replace https.request with an in-memory implementation (no socket, DNS, timer
 *    or endpoint).
 * 4. Only then load ApiRequest through src/lib/tools/index.js, send one GET for a
 *    fixed fake host and the supplied path, and await the result.
 *
 * Output: exactly one stdout line, "RESULT:" followed by JSON with these keys:
 * - captureAsyncFuncCalls {number} times the mock captureAsyncFunc ran
 * - calls {Array<{method: string, args: Array}>} recorded Subsegment calls in call
 *   order, for addAnnotation, addMetadata, addError, addErrorFlag, addFaultFlag and
 *   close. addError args hold { name, message }. Values are copied when recorded.
 * - http {*} final value of the Subsegment http property (null if never assigned)
 * - callerResponse {*} the response ApiRequest.send() returned (null on error)
 * - loadError {{name: string, message: string}|null} set when AWSXRay is null
 * - error {{name: string, message: string}|null} set when anything else throws
 *
 * Use fake values only.
 */

"use strict";

const path = require("node:path");

const TOOLS_DIR = path.resolve(__dirname, "../../../src/lib/tools");
const FAKE_HOST = "fixture-host.example.com";
const FAKE_BODY = "{\"fixture\":\"body\"}";

const RECORDED_METHODS = [
	"addAnnotation",
	"addMetadata",
	"addError",
	"addErrorFlag",
	"addFaultFlag",
	"close"
];

/**
 * Copy a value so a later change by ApiRequest cannot alter what was recorded.
 * @param {*} value Any value
 * @returns {*} A JSON-safe copy, or null when the value has no JSON form
 */
const snapshot = function (value) {
	if (value === undefined) { return null; }
	try {
		const text = JSON.stringify(value);
		return (text === undefined) ? null : JSON.parse(text);
	} catch {
		return null;
	}
};

/**
 * Describe an error as a serializable object.
 * @param {*} error An Error or any thrown value
 * @returns {{name: string, message: string}} Name and message
 */
const describeError = function (error) {
	return {
		name: (error && error.name) ? String(error.name) : "Error",
		message: (error && error.message !== undefined) ? String(error.message) : String(error)
	};
};

/**
 * Print the one result line. The process then ends on its own, because the fixture
 * leaves no timer, socket or listener open.
 * @param {object} result Result fields
 */
const report = function (result) {
	process.stdout.write("RESULT:" + JSON.stringify(result) + "\n");
};

/**
 * Create the mock Subsegment. It records calls in order and has an ordinary
 * writable http property.
 * @param {Array} calls Array that receives the recorded calls
 * @returns {object} The mock Subsegment
 */
const createSubsegment = function (calls) {
	const subsegment = { http: undefined };
	for (const method of RECORDED_METHODS) {
		subsegment[method] = function (...args) {
			const recordedArgs = (method === "addError")
				? [describeError(args[0])]
				: args.map(snapshot);
			calls.push({ method, args: recordedArgs });
		};
	}
	return subsegment;
};

/**
 * Create the in-memory response handed to the https.request callback.
 * @param {number} statusCode Status code to report
 * @param {object} headers Header object to report, passed through by reference
 * @returns {{statusCode: number, headers: object, on: function, deliver: function}} Response
 */
const createResponse = function (statusCode, headers) {
	const handlers = {};
	return {
		statusCode,
		headers,
		on(event, handler) {
			if (!handlers[event]) { handlers[event] = []; }
			handlers[event].push(handler);
			return this;
		},
		deliver() {
			for (const handler of (handlers.data || [])) { handler(FAKE_BODY); }
			for (const handler of (handlers.end || [])) { handler(); }
		}
	};
};

/**
 * Create the in-memory replacement for https.request(uri, options, callback).
 * @param {number} statusCode Status code to report
 * @param {object} headers Header object to report
 * @returns {function} Replacement for https.request
 */
const createRequestFunction = function (statusCode, headers) {
	return function request(uri, options, callback) {
		let ended = false;
		return {
			on() { return this; },
			write() { return true; },
			end() {
				if (ended) { return this; }
				ended = true;
				// Deliver after the caller has registered its handlers on the request
				globalThis.queueMicrotask(() => {
					const res = createResponse(statusCode, headers);
					callback(res);
					res.deliver();
				});
				return this;
			},
			destroy() { return this; }
		};
	};
};

const main = async function () {
	const result = {
		captureAsyncFuncCalls: 0,
		calls: [],
		http: null,
		callerResponse: null,
		loadError: null,
		error: null
	};

	let subsegment = null;

	try {
		const input = JSON.parse(process.argv[2]);

		// ApiRequest asks the X-Ray SDK for a segment while it loads, outside any
		// trace context. Ignore that missing context so it prints no error text.
		if (process.env.AWS_XRAY_CONTEXT_MISSING === undefined) {
			process.env.AWS_XRAY_CONTEXT_MISSING = "IGNORE_ERROR";
		}

		// 1. AWS.classes.js first, so AWSXRay is bound before anything else loads
		const { AWSXRay } = require(path.join(TOOLS_DIR, "AWS.classes.js"));
		if (AWSXRay === null || AWSXRay === undefined) {
			result.loadError = { name: "LoadError", message: "AWSXRay is null. X-Ray did not load." };
			report(result);
			return;
		}

		// 2. Replace captureAsyncFunc
		subsegment = createSubsegment(result.calls);
		AWSXRay.captureAsyncFunc = async function (name, callback) {
			result.captureAsyncFuncCalls++;
			return await callback(subsegment);
		};

		// 3. Replace https.request
		const https = require("node:https");
		https.request = createRequestFunction(input.statusCode, input.headers);

		// 4. Only now load ApiRequest and send one ordinary GET
		const tools = require(path.join(TOOLS_DIR, "index.js"));
		const ApiRequest = tools.ApiRequest || (tools.default && tools.default.ApiRequest);
		const apiRequest = new ApiRequest({
			method: "GET",
			host: FAKE_HOST,
			path: input.path,
			note: "api-request-xray-trace-fixture"
		});
		result.callerResponse = snapshot(await apiRequest.send());
	} catch (error) {
		result.error = describeError(error);
	}

	result.http = (subsegment !== null) ? snapshot(subsegment.http) : null;
	report(result);
};

main().catch((error) => {
	report({
		captureAsyncFuncCalls: 0,
		calls: [],
		http: null,
		callerResponse: null,
		loadError: null,
		error: describeError(error)
	});
});
