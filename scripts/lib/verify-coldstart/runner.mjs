/**
 * Runs one condition: set the environment, invoke, collect logs by polling, evaluate.
 *
 * @module scripts/lib/verify-coldstart/runner
 */

import fs from "node:fs/promises";
import path from "node:path";
import { buildEnvironment } from "./conditions.mjs";
import { evaluateCondition } from "./evaluators.mjs";
import { countFromRows, isSettled } from "./log-analysis.mjs";
import { QUERIES_BY_CONDITION, collectLogs } from "./logs.mjs";
import { getColdStartDatapoints, pollColdStartMetric } from "./metrics.mjs";
import { defaultSleep, pollUntil } from "./poll.mjs";
import { rawBlocks } from "./report.mjs";
import { cleanupProvisioned, setEnvironment } from "./resources.mjs";

/** Wait between log collections. Logs and Logs Insights lag the invocations by tens of seconds. */
export const LOG_POLL_INTERVAL_MS = 15000;

/** Longest wait for the logs of a condition. */
export const LOG_POLL_TIMEOUT_MS = 300000;

/** Gap between the last invocation of the previous condition and the start of C3, so that C3's first metric minute holds no earlier data point. */
const QUIET_GAP_MS = 70000;

/**
 * What the runner needs from the script.
 *
 * @typedef {Object} RunContext
 * @property {import("./aws-cli.mjs").AwsCli} aws - AWS CLI caller
 * @property {ReturnType<typeof import("./options.mjs").resourceNames>} names - Resource names
 * @property {string} tmpDir - Directory for invocation output files
 * @property {(message: string) => void} log - Progress output
 * @property {(ms: number) => Promise<void>} [sleep] - Wait function
 * @property {() => number} [now] - Clock
 * @property {() => boolean} isInterrupted - True after SIGINT or SIGTERM
 * @property {{lastInvokeAtMs: number, runStartMs: number}} state - Times shared between conditions
 */

/**
 * Invoke the function once and parse what the handler returned.
 *
 * @param {RunContext} ctx - Context
 * @param {{payload: Object, qualifier?: string, label: string, index: number}} call - The call
 * @returns {Promise<Object>} The handler result, or `{ error }` when the invocation failed
 * @example
 * const response = await invokeOnce(ctx, { payload: {}, label: "c1", index: 1 });
 */
export async function invokeOnce(ctx, { payload, qualifier, label, index }) {
	const outFile = path.join(ctx.tmpDir, `response-${label}-${index}.json`);
	try {
		const args = ["lambda", "invoke", "--function-name", ctx.names.functionName];
		if (qualifier) {
			args.push("--qualifier", qualifier);
		}
		args.push("--cli-binary-format", "raw-in-base64-out", "--payload", JSON.stringify(payload), outFile);
		const meta = await ctx.aws.json(args, { timeoutMs: 150000 });
		ctx.state.lastInvokeAtMs = Date.now();
		const text = await fs.readFile(outFile, "utf8");
		if (meta?.FunctionError) {
			return { error: `FunctionError ${meta.FunctionError}: ${text.slice(0, 500)}` };
		}
		return JSON.parse(text);
	} catch (error) {
		ctx.state.lastInvokeAtMs = Date.now();
		return { error: String(error?.message ?? error).split("\n")[0] };
	}
}

async function invokeAll(ctx, definition, qualifier) {
	const calls = Array.from({ length: definition.invocations }, (_, i) => ({ payload: definition.payload, qualifier, label: definition.run, index: i + 1 }));
	if (definition.mode === "parallel") {
		return Promise.all(calls.map((call) => invokeOnce(ctx, call)));
	}
	const responses = [];
	for (const call of calls) {
		responses.push(await invokeOnce(ctx, call));
	}
	return responses;
}

function snapshot(value) {
	return JSON.stringify([value.queries, value.streams.map((stream) => [stream.name, stream.events.length])]);
}

function isConsistent(queryNames, value) {
	if (queryNames.includes("A") && queryNames.includes("B")) {
		const rowsA = value.queries.A.length;
		return rowsA > 0 && rowsA === countFromRows(value.queries.B, "newEnvironments");
	}
	return true;
}

/**
 * Collect the logs of a condition until they are complete, or the timeout passes.
 *
 * The loop stops when the new streams and Insights both hold a `REPORT` line per
 * invocation and either the counts agree or two consecutive polls were identical.
 *
 * @param {RunContext} ctx - Context
 * @param {string} id - Condition id
 * @param {number} startMs - Start of the condition
 * @param {Array<Object>} responses - Handler results
 * @returns {Promise<{streams: Array<Object>, queries: Object, responses: Array<Object>}>} Collected data
 * @example
 * const collected = await collectCondition(ctx, "C1", startMs, responses);
 */
export async function collectCondition(ctx, id, startMs, responses) {
	const queryNames = QUERIES_BY_CONDITION[id];
	const polled = await pollUntil({
		fn: async () => ({ ...(await collectLogs({ aws: ctx.aws, logGroup: ctx.names.logGroup, queryNames, startMs, sleep: ctx.sleep })), responses }),
		isDone: (value, previous) => ctx.isInterrupted()
			|| (isSettled(value, responses.length) && (isConsistent(queryNames, value) || (previous !== undefined && snapshot(previous) === snapshot(value)))),
		intervalMs: LOG_POLL_INTERVAL_MS,
		timeoutMs: LOG_POLL_TIMEOUT_MS,
		sleep: ctx.sleep ?? defaultSleep,
		now: ctx.now
	});
	if (polled.timedOut) {
		ctx.log(`${id}: logs not complete after ${LOG_POLL_TIMEOUT_MS / 60000} minutes, evaluating what arrived`);
	}
	return polled.value;
}

async function runC6Steps(ctx, definition, startMs) {
	const { aws, names } = ctx;
	let version = null;
	try {
		await setEnvironment({ aws, functionName: names.functionName, variables: buildEnvironment(definition) });
		ctx.log("C6: publishing a version and creating the alias");
		version = (await aws.json(["lambda", "publish-version", "--function-name", names.functionName])).Version;
		await aws.run(["lambda", "create-alias", "--function-name", names.functionName, "--name", names.alias, "--function-version", String(version)]);
		ctx.log("C6: provisioned concurrency requested (billed until deleted); waiting for READY");
		await aws.run(["lambda", "put-provisioned-concurrency-config", "--function-name", names.functionName, "--qualifier", names.alias, "--provisioned-concurrent-executions", "1"]);
		const ready = await pollUntil({
			fn: async () => (await aws.json(["lambda", "get-provisioned-concurrency-config", "--function-name", names.functionName, "--qualifier", names.alias]))?.Status,
			isDone: (status) => {
				if (status === "FAILED") {
					throw new Error("Provisioned concurrency status is FAILED");
				}
				return status === "READY" || ctx.isInterrupted();
			},
			intervalMs: 10000,
			timeoutMs: 600000,
			sleep: ctx.sleep ?? defaultSleep,
			now: ctx.now
		});
		if (!ready.done) {
			throw new Error("Provisioned concurrency was not READY in 10 minutes");
		}
		const responses = await invokeAll(ctx, definition, names.alias);
		const collected = await collectCondition(ctx, definition.id, startMs, responses);
		return { ...collected, version };
	} finally {
		ctx.log("C6: removing provisioned concurrency, alias and version");
		const steps = await cleanupProvisioned({ aws, names, version });
		ctx.state.c6CleanupSteps = steps;
		for (const step of steps.filter((item) => item.status === "failed")) {
			ctx.log(`C6: ${step.action} ${step.target} failed: ${step.detail}`);
		}
	}
}

/**
 * Run one condition from start to evaluation.
 *
 * @param {RunContext} ctx - Context
 * @param {import("./conditions.mjs").ConditionDefinition} definition - The condition
 * @returns {Promise<{startTime: string, startMs: number, collected: Object, result: import("./evaluators.mjs").ConditionResult, raw: Array<{label: string, text: string}>}>} Outcome
 * @throws {Error} When an AWS CLI call of the setup or collection fails
 * @example
 * const outcome = await runCondition(ctx, getCondition("C1"));
 */
export async function runCondition(ctx, definition) {
	const sleep = ctx.sleep ?? defaultSleep;
	if (definition.id === "C3") {
		const wait = ctx.state.lastInvokeAtMs + QUIET_GAP_MS - Date.now();
		if (wait > 0) {
			ctx.log(`C3: waiting ${Math.ceil(wait / 1000)} s so the metric minute holds no earlier ColdStart data point`);
			await sleep(wait);
		}
	}

	const startMs = Date.now();
	const startTime = new Date(startMs).toISOString();
	ctx.log(`${definition.id}: start ${startTime} (${definition.invocations} invocation${definition.invocations === 1 ? "" : "s"}, ${definition.mode})`);

	let collected;
	if (definition.id === "C6") {
		collected = await runC6Steps(ctx, definition, startMs);
	} else {
		await setEnvironment({ aws: ctx.aws, functionName: ctx.names.functionName, variables: buildEnvironment(definition) });
		const responses = await invokeAll(ctx, definition, undefined);
		ctx.log(`${definition.id}: invocations done, waiting for the logs`);
		collected = await collectCondition(ctx, definition.id, startMs, responses);
	}

	if (definition.id === "C3" && !ctx.isInterrupted()) {
		const expected = countFromRows(collected.queries.B, "newEnvironments");
		ctx.log(`C3: waiting for CloudWatch Metrics to show ColdStart Sum = ${expected} (up to 10 minutes)`);
		const metric = await pollColdStartMetric({ aws: ctx.aws, expected, startMs, sleep: ctx.sleep, now: ctx.now, isInterrupted: ctx.isInterrupted });
		const endpointRequest = await getColdStartDatapoints({ aws: ctx.aws, operation: "endpoint-request", startMs: ctx.state.runStartMs });
		collected.metrics = { lambdaInit: metric.points, endpointRequest };
	}

	const result = evaluateCondition(definition.id, collected);
	ctx.log(`${definition.id}: ${result.status}${result.checks.filter((item) => !item.pass).map((item) => ` [${item.id}: ${item.detail}]`).join("")}`);
	return { startTime, startMs, collected, result, raw: rawBlocks(definition.id, collected) };
}
