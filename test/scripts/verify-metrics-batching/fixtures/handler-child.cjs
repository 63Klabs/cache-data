"use strict";
/* global process, require, __dirname */
// Child process of lambda-handler-integration-tests.jest.mjs (spec
// 1-4-2-powertools-metrics-one-emf-document-is-written, Requirements 13.15, 13.21).
//
// Usage: node handler-child.cjs <workDir> [--prepare-only]
//
// 1. Builds <workDir>/function with node_modules/@63klabs/cache-data as a symbolic link to the
//    repository root and the handler copied to index.js, as the deployment package holds them.
// 2. With --prepare-only it stops here.
// 3. Otherwise it blocks the network, makes every AWS SDK v3 client refuse with an access-denied
//    error (as the design probe does), stubs ApiRequest.prototype.send (200 for the checkip host,
//    404 for the S3 host), invokes the handler three times and prints one line:
//    HANDLERCHILD {"invocations":[{"result":object,"documents":number,"operations":string[]}],"networkCalls":[],"sdkCalls":[]}
//
// The child makes no network call and no AWS call. The test gives it a clean environment.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { createRequire } = require("node:module");
const REPOSITORY_ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const HANDLER_SOURCE = path.join(REPOSITORY_ROOT, "scripts", "lib", "verify-metrics-batching", "lambda-handler.cjs");
const INVOCATIONS = 3;
const PAYLOAD = Object.freeze({ getDataCalls: 3, okCalls: 1, errorCalls: 1, delayMs: 0 });
/**
 * Build the function directory of the deployment package.
 *
 * @param {string} workDir - Existing directory made by the test
 * @returns {string} Path of `<workDir>/function`
 */
function prepare(workDir) {
	const functionDir = path.join(workDir, "function");
	const scopeDir = path.join(functionDir, "node_modules", "@63klabs");
	fs.mkdirSync(scopeDir, { recursive: true });
	fs.symlinkSync(REPOSITORY_ROOT, path.join(scopeDir, "cache-data"), "dir");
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
	for (const [name, mod, fn] of [["https.request", https, "request"], ["https.get", https, "get"], ["http.request", http, "request"], ["http.get", http, "get"], ["net.connect", net, "connect"], ["net.createConnection", net, "createConnection"], ["tls.connect", tls, "connect"]]) {
		mod[fn] = () => {
			networkCalls.push(name);
			throw new Error(`child: network call blocked (${name})`);
		};
	}
}
/**
 * Make every AWS SDK v3 client of the package refuse with an access-denied error.
 *
 * @param {string[]} sdkCalls - Receives the command name of each refused call
 * @returns {void}
 */
function refuseAws(sdkCalls) {
	const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
	const { DynamoDBDocumentClient } = require("@aws-sdk/lib-dynamodb");
	const { S3Client } = require("@aws-sdk/client-s3");
	for (const base of new Set([DynamoDBClient, DynamoDBDocumentClient, S3Client].map((C) => Object.getPrototypeOf(C.prototype)))) {
		base.send = async function (command) {
			sdkCalls.push(command.constructor.name);
			const error = new Error("User: arn:aws:sts::000000000000:assumed-role/example-role/example-session is not authorized to perform this action");
			error.name = "AccessDeniedException";
			error.$metadata = { httpStatusCode: 400 };
			throw error;
		};
	}
}
/**
 * Run the handler three times and print the result line.
 *
 * @param {string} functionDir - Directory made by prepare()
 * @returns {Promise<void>} Resolves when the line is printed
 */
async function run(functionDir) {
	const networkCalls = [];
	const sdkCalls = [];
	blockNetwork(networkCalls);
	// The package and the AWS SDK clients resolve to the repository's files, so the stubs reach the handler's copies
	const requireFromFunction = createRequire(path.join(functionDir, "index.js"));
	refuseAws(sdkCalls);
	const documents = [];
	const originalWrite = process.stdout.write.bind(process.stdout);
	process.stdout.write = (chunk) => {
		for (const line of String(chunk).split("\n")) {
			try {
				const parsed = JSON.parse(line);
				if (parsed !== null && typeof parsed === "object" && parsed._aws) {
					documents.push(parsed);
				}
			} catch {
				// Not a JSON line: ignore
			}
		}
		return true;
	};
	console.error = () => {};
	console.warn = () => {};
	console.info = () => {};
	console.debug = () => {};
	const invocations = [];
	try {
		const { tools } = requireFromFunction("@63klabs/cache-data");
		tools.ApiRequest.prototype.send = async function () {
			const host = this.getHost();
			if (host === "checkip.amazonaws.com") {
				return tools.ApiRequest.responseFormat(true, 200, "SUCCESS", { "content-type": "text/plain" }, "203.0.113.10\n");
			}
			return tools.ApiRequest.responseFormat(false, 404, "FAIL", { "content-type": "text/plain" }, "not found");
		};
		const { handler } = requireFromFunction(path.join(functionDir, "index.js"));
		for (let i = 1; i <= INVOCATIONS; i++) {
			const before = documents.length;
			const result = await handler({ ...PAYLOAD }, { awsRequestId: `example-request-${i}` });
			const written = documents.slice(before);
			invocations.push({
				result,
				documents: written.length,
				operations: written.map((doc) => doc.operation)
			});
		}
	} finally {
		process.stdout.write = originalWrite;
	}
	originalWrite(`HANDLERCHILD ${JSON.stringify({ invocations, networkCalls, sdkCalls })}\n`);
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
	const functionDir = prepare(workDir);
	if (process.argv[3] === "--prepare-only") {
		return;
	}
	await run(functionDir);
}
main().catch((error) => {
	process.stderr.write(`HANDLERCHILD-ERROR ${String(error?.stack ?? error)}\n`);
	process.exitCode = 1;
});
