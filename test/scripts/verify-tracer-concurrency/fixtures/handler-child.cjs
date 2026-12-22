"use strict";
// Child process of lambda-handler-integration-tests.jest.mjs (spec
// 1-4-2-powertools-tracer-concurrent-cache-and-endpoint, task 10).
//
// Usage: node handler-child.cjs <workDir>
//
// 1. Builds <workDir>/function as the deployment package holds it: node_modules/@63klabs/cache-data
//    and node_modules/@aws-lambda-powertools/tracer are symbolic links into the repository, and the
//    handler is copied to index.js.
// 2. Runs the X-Ray SDK in its Lambda mode (the test sets LAMBDA_TASK_ROOT), so the handler sees a
//    facade segment as it does in Lambda. SegmentEmitter.send is replaced, so no UDP packet is sent,
//    and every document the SDK would send is kept.
// 3. Blocks the network. DynamoDB calls go to an endpoint that the blocked network refuses, so the
//    SDK instrumentation records a DynamoDB subsegment with an error, as the unreachable table does
//    in Lambda. ApiRequest.prototype.send is stubbed with a 200 response.
// 4. Invokes the handler twice, each with its own sampled trace header, and prints one line:
//    HANDLERCHILD {"invocations":[{"result":object,"documents":object[]}],"networkCalls":string[]}
//
// The child makes no network call and no AWS call. The test gives it a clean environment.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { createRequire } = require("node:module");

const REPOSITORY_ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const HANDLER_SOURCE = path.join(REPOSITORY_ROOT, "scripts", "lib", "verify-tracer-concurrency", "lambda-handler.cjs");
const INVOCATIONS = 2;
const PAYLOAD = Object.freeze({ getDataCalls: 2, delayMs: 0 });

/**
 * Build the function directory of the deployment package.
 *
 * @param {string} workDir - Existing directory made by the test
 * @returns {string} Path of `<workDir>/function`
 */
function prepare(workDir) {
	const functionDir = path.join(workDir, "function");
	fs.mkdirSync(path.join(functionDir, "node_modules", "@63klabs"), { recursive: true });
	fs.mkdirSync(path.join(functionDir, "node_modules", "@aws-lambda-powertools"), { recursive: true });
	fs.symlinkSync(REPOSITORY_ROOT, path.join(functionDir, "node_modules", "@63klabs", "cache-data"), "dir");
	fs.symlinkSync(path.join(REPOSITORY_ROOT, "node_modules", "@aws-lambda-powertools", "tracer"), path.join(functionDir, "node_modules", "@aws-lambda-powertools", "tracer"), "dir");
	fs.copyFileSync(HANDLER_SOURCE, path.join(functionDir, "index.js"));
	return functionDir;
}

/**
 * Make every network entry point throw, and record the call.
 *
 * @param {string[]} networkCalls - Receives the name of each blocked call
 * @returns {void}
 */
function blockNetwork(networkCalls) {
	const https = require("node:https");
	const http = require("node:http");
	const net = require("node:net");
	const tls = require("node:tls");
	const dgram = require("node:dgram");
	for (const [name, mod, fn] of [["https.request", https, "request"], ["https.get", https, "get"], ["http.request", http, "request"], ["http.get", http, "get"], ["net.connect", net, "connect"], ["net.createConnection", net, "createConnection"], ["tls.connect", tls, "connect"], ["dgram.createSocket", dgram, "createSocket"]]) {
		mod[fn] = () => {
			networkCalls.push(name);
			throw new Error(`child: network call blocked (${name})`);
		};
	}
}

/**
 * A sampled Lambda trace header with random ids.
 *
 * @returns {string} For example `Root=1-...;Parent=...;Sampled=1`
 */
function traceHeader() {
	const seconds = Math.floor(Date.now() / 1000).toString(16).padStart(8, "0");
	return `Root=1-${seconds}-${crypto.randomBytes(12).toString("hex")};Parent=${crypto.randomBytes(8).toString("hex")};Sampled=1`;
}

/**
 * Invoke the handler and print the result line.
 *
 * @param {string} functionDir - Directory made by prepare()
 * @returns {Promise<void>} Resolves when the line is printed
 */
async function run(functionDir) {
	const networkCalls = [];
	blockNetwork(networkCalls);
	const requireFromRepository = createRequire(path.join(REPOSITORY_ROOT, "package.json"));
	const SegmentEmitter = requireFromRepository("aws-xray-sdk-core/dist/lib/segment_emitter.js");
	const documents = [];
	SegmentEmitter.send = (segment) => {
		documents.push(JSON.parse(segment.format()));
	};
	console.error = () => {};
	console.warn = () => {};
	console.info = () => {};
	console.debug = () => {};
	const originalLog = console.log;
	console.log = () => {};

	const requireFromFunction = createRequire(path.join(functionDir, "index.js"));
	const { tools } = requireFromFunction("@63klabs/cache-data");
	tools.ApiRequest.prototype.send = async function () {
		return tools.ApiRequest.responseFormat(true, 200, "SUCCESS", { "content-type": "text/plain" }, "203.0.113.10\n");
	};
	const { handler } = requireFromFunction(path.join(functionDir, "index.js"));
	const invocations = [];
	for (let i = 1; i <= INVOCATIONS; i++) {
		process.env._X_AMZN_TRACE_ID = traceHeader();
		const before = documents.length;
		const result = await handler({ ...PAYLOAD }, { awsRequestId: `example-request-${i}` });
		invocations.push({ result, documents: documents.slice(before) });
	}
	console.log = originalLog;
	process.stdout.write(`HANDLERCHILD ${JSON.stringify({ invocations, networkCalls })}\n`);
}

/**
 * Entry point.
 *
 * @returns {Promise<void>} Resolves when the child is done
 */
async function main() {
	const workDir = process.argv[2];
	if (!workDir) {
		throw new Error("handler-child.cjs needs the work directory as its first argument");
	}
	await run(prepare(workDir));
}

main().catch((error) => {
	process.stderr.write(`HANDLERCHILD-ERROR ${String(error?.stack ?? error)}\n`);
	process.exitCode = 1;
});
