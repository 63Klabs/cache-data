/**
 * Runs one condition: set the environment, invoke, collect logs by polling, evaluate.
 *
 * The suite supplies the conditions' environments, queries, evaluators and the optional
 * hooks that a condition needs for its own steps.
 *
 * @module scripts/lib/verify-live/runner
 */

import fs from "node:fs/promises";
import path from "node:path";
import { isSettled } from "./log-analysis.mjs";
import { collectLogs } from "./logs.mjs";
import { defaultSleep, pollUntil } from "./poll.mjs";
import { setEnvironment } from "./resources.mjs";

/** Wait between log collections. Logs and Logs Insights lag the invocations by tens of seconds. */
export const LOG_POLL_INTERVAL_MS = 15000;

/** Longest wait for the logs of a condition. */
export const LOG_POLL_TIMEOUT_MS = 300000;

/**
 * What the runner needs from the script.
 *
 * @typedef {Object} RunContext
 * @property {import("./aws-cli.mjs").AwsCli} aws - AWS CLI caller
 * @property {{role: string, functionName: string, logGroup: string}} names - Resource names
 * @property {string} [runId] - The run id. A suite whose names or variables hold it (`buildEnvironment()`, hooks) reads it here
 * @property {string} tmpDir - Directory for invocation output files
 * @property {(message: string) => void} log - Progress output
 * @property {(ms: number) => Promise<void>} [sleep] - Wait function
 * @property {() => number} [now] - Clock
 * @property {() => boolean} isInterrupted - True after SIGINT or SIGTERM
 * @property {{lastInvokeAtMs: number, runStartMs: number}} state - Times shared between conditions
 */

/**
 * The parts of a suite that the runner uses.
 *
 * @typedef {Object} RunnerSuite
 * @property {(definition: Object, context: {runId: string|undefined, names: Object}) => Object<string, string>} buildEnvironment - All Lambda variables of a condition. The suite may ignore `context`
 * @property {Object<string, string>} queries - Logs Insights queries by name
 * @property {(id: string) => string[]} queryNames - Names of the queries a condition needs
 * @property {(id: string, collected: Object) => Object} evaluateCondition - Pure evaluator
 * @property {(id: string, collected: Object) => Array<{label: string, text: string}>} rawBlocks - Raw outputs of a condition
 * @property {Object} [hooks] - Optional hooks
 * @property {(ctx: RunContext, definition: Object) => Promise<void>} [hooks.beforeCondition] - Runs before the start time is taken
 * @property {(ctx: RunContext, definition: Object, startMs: number, suite: RunnerSuite) => Promise<Object|undefined>} [hooks.runSteps] - Runs the condition's own steps and returns the collected data. Returns undefined when the condition has none, and the runner sets the environment, invokes and collects
 * @property {(value: {streams: Array<Object>, queries: Object<string, Array<Object>>}) => boolean} [hooks.isComplete] - Extra completeness rule for collected logs. When it returns false, collection continues until two consecutive polls are identical
 * @property {(ctx: RunContext, definition: Object, collected: Object, startMs: number) => Promise<void>} [hooks.afterCollect] - Adds data to the collected logs, for example metrics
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

/**
 * Invoke the function as many times as the condition says.
 *
 * @param {RunContext} ctx - Context
 * @param {{run: string, invocations: number, mode: "sequential"|"parallel", payload: Object}} definition - The condition
 * @param {string} [qualifier] - Alias or version to invoke
 * @returns {Promise<Array<Object>>} The handler results, in invocation order
 * @example
 * const responses = await invokeAll(ctx, definition, undefined);
 */
export async function invokeAll(ctx, definition, qualifier) {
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

/**
 * Collect the logs of a condition until they are complete, or the timeout passes.
 *
 * The loop stops when the new streams and Insights both hold a `REPORT` line per
 * invocation and either the suite's `hooks.isComplete` accepts them (or the suite has
 * none) or two consecutive polls were identical.
 *
 * @param {RunContext} ctx - Context
 * @param {string} id - Condition id
 * @param {number} startMs - Start of the condition
 * @param {Array<Object>} responses - Handler results
 * @param {RunnerSuite} suite - The suite, for the queries of the condition and `hooks.isComplete`
 * @returns {Promise<{streams: Array<Object>, queries: Object, responses: Array<Object>}>} Collected data
 * @example
 * const collected = await collectCondition(ctx, "C1", startMs, responses, suite);
 */
export async function collectCondition(ctx, id, startMs, responses, suite) {
	const queries = Object.fromEntries(suite.queryNames(id).map((name) => [name, suite.queries[name]]));
	const isComplete = suite.hooks?.isComplete ?? (() => true);
	const polled = await pollUntil({
		fn: async () => ({ ...(await collectLogs({ aws: ctx.aws, logGroup: ctx.names.logGroup, queries, startMs, sleep: ctx.sleep })), responses }),
		isDone: (value, previous) => ctx.isInterrupted()
			|| (isSettled(value, responses.length) && (isComplete(value) || (previous !== undefined && snapshot(previous) === snapshot(value)))),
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

/**
 * Run one condition from start to evaluation.
 *
 * Order: `hooks.beforeCondition`, the start time, then `hooks.runSteps` (or, when that
 * returns nothing, set the environment, invoke and collect), `hooks.afterCollect`, and
 * the evaluation.
 *
 * @param {RunContext} ctx - Context
 * @param {{id: string, invocations: number, mode: string}} definition - The condition
 * @param {RunnerSuite} suite - The suite
 * @returns {Promise<{startTime: string, startMs: number, collected: Object, result: Object, raw: Array<{label: string, text: string}>}>} Outcome
 * @throws {Error} When an AWS CLI call of the setup or collection fails
 * @example
 * const outcome = await runCondition(ctx, definition, suite);
 */
export async function runCondition(ctx, definition, suite) {
	await suite.hooks?.beforeCondition?.(ctx, definition);

	const startMs = Date.now();
	const startTime = new Date(startMs).toISOString();
	ctx.log(`${definition.id}: start ${startTime} (${definition.invocations} invocation${definition.invocations === 1 ? "" : "s"}, ${definition.mode})`);

	let collected = await suite.hooks?.runSteps?.(ctx, definition, startMs, suite);
	if (collected === undefined) {
		await setEnvironment({ aws: ctx.aws, functionName: ctx.names.functionName, variables: suite.buildEnvironment(definition, { runId: ctx.runId, names: ctx.names }) });
		const responses = await invokeAll(ctx, definition, undefined);
		ctx.log(`${definition.id}: invocations done, waiting for the logs`);
		collected = await collectCondition(ctx, definition.id, startMs, responses, suite);
	}

	await suite.hooks?.afterCollect?.(ctx, definition, collected, startMs);

	const result = suite.evaluateCondition(definition.id, collected);
	ctx.log(`${definition.id}: ${result.status}${result.checks.filter((item) => !item.pass).map((item) => ` [${item.id}: ${item.detail}]`).join("")}`);
	return { startTime, startMs, collected, result, raw: suite.rawBlocks(definition.id, collected) };
}
