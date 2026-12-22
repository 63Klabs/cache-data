"use strict";

/**
 * Child fixture for test/powertools/integration/powertools-module-load-integration-tests.jest.mjs.
 *
 * This is a child fixture, not a Jest test. It must not run Jest, `npm test` or any npm
 * script. The `.cjs` extension keeps it out of Jest's `testMatch` (`**\/test/**\/*.jest.mjs`).
 *
 * Records every line written to stdout and stderr while the package loads and acts, then
 * prints one JSON document `{ result, lines }` on stdout.
 *
 * Usage: node powertools-load-child.cjs <load|flush|log|context|batching>
 *
 * The `batching` action records three endpoint requests, pushes the marker
 * `[fixture] flush 1`, calls `flushMetrics()`, records three more, pushes the marker
 * `[fixture] flush 2` and calls `flushMetrics()` again. The markers go to the same list as
 * the recorded output, so the parent can tell which EMF lines were written between them.
 *
 * The only argument read is the action name. An unknown or missing action runs `load`.
 * The parent test controls the child environment, so the module-load call of the Tools
 * index sees exactly the Powertools flags the test sets.
 */

const path = require("node:path");

const ROOT = path.resolve(__dirname, "../../..");
const ACTIONS = new Set(["load", "flush", "log", "context", "batching"]);

// Fictitious Lambda context. No real account, function or request
const EXAMPLE_CONTEXT = {
	awsRequestId: "c0ffee00-0000-4000-8000-000000000001",
	functionName: "example-function",
	functionVersion: "$LATEST",
	invokedFunctionArn: "arn:aws:lambda:us-east-1:123456789012:function:example-function",
	memoryLimitInMB: "128"
};

const action = ACTIONS.has(process.argv[2]) ? process.argv[2] : "load";
const lines = [];
const originalStdoutWrite = process.stdout.write;
const originalStderrWrite = process.stderr.write;

/**
 * Record a chunk written to stdout or stderr, one entry per non-empty line.
 *
 * @param {string|Buffer} chunk - Data passed to `process.stdout.write` or `process.stderr.write`
 * @returns {boolean} Always `true`
 */
function record(chunk) {
	for (const line of String(chunk).split("\n")) {
		if (line.length > 0) {
			lines.push(line);
		}
	}
	return true;
}

/**
 * Load the package with output recording on, run the selected action and print the result.
 *
 * @returns {Promise<void>}
 */
async function main() {
	process.stdout.write = record;
	process.stderr.write = record;
	let result = null;
	try {
		const { tools } = require(path.join(ROOT, "src/index.js"));
		const internals = require(path.join(ROOT, "src/lib/tools/PowertoolsInit.js"));

		if (action === "flush") {
			tools.flushMetrics();
		}

		if (action === "log") {
			await tools.DebugAndLog.debug("example debug line");
			await tools.DebugAndLog.diag("example diag line");
			await tools.DebugAndLog.info("example info line");
		}

		if (action === "context") {
			tools.DebugAndLog.addLambdaContext(EXAMPLE_CONTEXT);
			await tools.DebugAndLog.info("example context line");
		}

		if (action === "batching") {
			const helper = internals.getMetricsHelper();
			for (const durationMs of [10, 20, 30]) {
				helper.recordEndpointRequest(durationMs, 200);
			}
			lines.push("[fixture] flush 1");
			tools.flushMetrics();
			for (const durationMs of [40, 50, 60]) {
				helper.recordEndpointRequest(durationMs, 200);
			}
			lines.push("[fixture] flush 2");
			tools.flushMetrics();
		}

		const marker = path.sep + "@aws-lambda-powertools" + path.sep;
		result = {
			state: tools.PowertoolsInit.getState(),
			provider: internals.getActiveTracingProvider()?.name ?? null,
			hasLoggerBridge: internals.getLoggerBridge() !== null,
			hasMetricsHelper: internals.getMetricsHelper() !== null,
			powertoolsModulesLoaded: Object.keys(require.cache).some((key) => key.includes(marker))
		};
	} finally {
		process.stdout.write = originalStdoutWrite;
		process.stderr.write = originalStderrWrite;
	}
	process.stdout.write(JSON.stringify({ result, lines }) + "\n");
}

main();
