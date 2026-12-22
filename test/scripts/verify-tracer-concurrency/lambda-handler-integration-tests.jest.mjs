/**
 * Integration test of the tracer verification's test handler
 * (scripts/lib/verify-tracer-concurrency/lambda-handler.cjs) with the real
 * `@aws-lambda-powertools/tracer`, the real `aws-xray-sdk-core` in its Lambda mode, and this
 * repository's package.
 *
 * Purpose: show that the handler builds the trace tree the conditions expect, and that the
 * evaluators of T1 to T3 pass on the documents the X-Ray SDK would send. This is the same
 * handler the script deploys; only the Lambda facade segment's origin differs.
 *
 * Setup:
 * - Each case makes a temporary directory with mkdtempSync under os.tmpdir().
 * - The repository holds the Powertools logger and metrics as development dependencies, which the
 *   deployment package does not. T1 and T2 set CACHE_DATA_POWERTOOLS_LOGGER=false and
 *   CACHE_DATA_POWERTOOLS_METRICS=false, so the handler state is the one of the deployed function.
 * - fixtures/handler-child.cjs builds <tmp>/function with symbolic links into the repository,
 *   runs the X-Ray SDK in Lambda mode (LAMBDA_TASK_ROOT is set), keeps every document the SDK
 *   would send instead of sending it, blocks the network (DynamoDB calls fail in the child and
 *   are still recorded as DynamoDB subsegments), stubs ApiRequest.prototype.send, and invokes the
 *   handler twice with sampled trace headers.
 * - Child processes start only with execFileSync(process.execPath, [file, ...args], { timeout })
 *   and a clean environment. No network call and no AWS call is made. No property test runs in a child.
 *
 * Teardown: the temporary directory is removed in afterEach.
 *
 * Spec: .kiro/specs/1-4-2-powertools-tracer-concurrent-cache-and-endpoint (Requirement 12, task 10)
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, afterEach } from "@jest/globals";
import { buildEnvironment, getCondition } from "../../../scripts/lib/verify-tracer-concurrency/conditions.mjs";
import { evaluateCondition } from "../../../scripts/lib/verify-tracer-concurrency/evaluators.mjs";
import { flattenDocuments, renderTree } from "../../../scripts/lib/verify-tracer-concurrency/traces.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HANDLER_CHILD = path.join(HERE, "fixtures", "handler-child.cjs");
const CHILD_TIMEOUT_MS = 60000;
const CASE_TIMEOUT_MS = 60000;
const RUN_ID = "3fa9c01b";

/** The environment of the child: Lambda mode, fake credentials, a refused DynamoDB endpoint, and the condition's variables. */
function childEnvironment(workDir, conditionId) {
	return {
		PATH: process.env.PATH,
		HOME: process.env.HOME,
		AWS_REGION: "us-east-1",
		AWS_ACCESS_KEY_ID: "AKIAIOSFODNN7EXAMPLE",
		AWS_SECRET_ACCESS_KEY: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
		AWS_ENDPOINT_URL_DYNAMODB: "http://127.0.0.1:9",
		AWS_MAX_ATTEMPTS: "1",
		LAMBDA_TASK_ROOT: path.join(workDir, "function"),
		AWS_EXECUTION_ENV: "AWS_Lambda_nodejs22.x",
		AWS_LAMBDA_FUNCTION_NAME: `cachedata-verify-tracer-${RUN_ID}`,
		AWS_LAMBDA_INITIALIZATION_TYPE: "on-demand",
		...buildEnvironment(getCondition(conditionId), { runId: RUN_ID }),
		// The repository has the Powertools logger and metrics as development dependencies, and the deployment package has neither. Turning them off gives the state the deployed function has
		...(getCondition(conditionId).expectedParent === null ? {} : { CACHE_DATA_POWERTOOLS_LOGGER: "false", CACHE_DATA_POWERTOOLS_METRICS: "false" })
	};
}

/** Run the child and parse its result line. */
function runChild(workDir, conditionId) {
	// >! execFileSync with an argument array and a timeout: no shell is started, nothing in args is interpreted
	const stdout = execFileSync(process.execPath, [HANDLER_CHILD, workDir], {
		cwd: workDir,
		env: childEnvironment(workDir, conditionId),
		encoding: "utf8",
		timeout: CHILD_TIMEOUT_MS,
		stdio: ["ignore", "pipe", "pipe"]
	});
	const lines = stdout.split("\n").filter((line) => line.startsWith("HANDLERCHILD "));
	expect(lines).toHaveLength(1);
	return JSON.parse(lines[0].slice("HANDLERCHILD ".length));
}

/** The collected data of a condition from the child's output, with logs that hold every invocation. */
function collectedFrom(conditionId, child) {
	const definition = getCondition(conditionId);
	const responses = child.invocations.map((item) => item.result);
	const stream = "2026/12/22/[$LATEST]example";
	const events = responses.flatMap((response) => [{ message: `START RequestId: ${response.requestId} Version: $LATEST` }, { message: `REPORT RequestId: ${response.requestId}` }]);
	const nodes = {};
	for (const item of child.invocations) {
		const root = /Root=([^;]+)/.exec(item.result.traceHeader)[1];
		// The Lambda service adds the function segment. The child has the facade only, so add a stand-in with its id
		const facade = /Parent=([^;]+)/.exec(item.result.traceHeader)[1];
		nodes[root] = flattenDocuments([{ id: facade, name: `cachedata-verify-tracer-${RUN_ID}`, origin: "AWS::Lambda::Function", start_time: 1, end_time: 2 }, ...item.documents]);
	}
	return {
		responses,
		streams: [{ name: stream, events }],
		queries: {
			S: definition.startupLine === null ? [] : [{ "@logStream": stream, "@message": definition.startupLine }],
			W: [],
			R: [{ reports: String(responses.length) }]
		},
		traces: { nodes, unprocessed: [], polls: 2, timedOut: false }
	};
}

describe("Tracer verification handler (integration)", () => {
	let workDir = null;

	afterEach(() => {
		if (workDir) {
			fs.rmSync(workDir, { recursive: true, force: true });
			workDir = null;
		}
	});

	it.each(["T1", "T2", "T3"])("%s: the handler's trace documents pass the condition's checks", (conditionId) => {
		workDir = fs.mkdtempSync(path.join(os.tmpdir(), "cachedata-verify-tracer-handler-"));
		const child = runChild(workDir, conditionId);
		expect(child.invocations).toHaveLength(2);
		const definition = getCondition(conditionId);
		for (const { result } of child.invocations) {
			expect(result.state).toEqual(definition.expectedState);
			expect(result.counts).toEqual({ getData: 2 });
			expect(result.facadeId).toBe(/Parent=([^;]+)/.exec(result.traceHeader)[1]);
			expect(result.handlerSubsegmentId === null).toBe(!definition.handlerSubsegment);
		}
		const collected = collectedFrom(conditionId, child);
		const evaluation = evaluateCondition(conditionId, collected);
		// The tree is in the message, so a failure shows where each subsegment ended up
		const trees = Object.values(collected.traces.nodes).map(renderTree).join("\n\n");
		expect({ failed: evaluation.checks.filter((item) => !item.pass), trees }).toEqual({ failed: [], trees });
		// Every network call was refused in the child, so nothing left the machine
		expect(child.networkCalls.every((name) => name === "http.request")).toBe(true);
	}, CASE_TIMEOUT_MS);
});
