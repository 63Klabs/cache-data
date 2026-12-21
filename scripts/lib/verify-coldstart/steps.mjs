/**
 * The steps that only the ColdStart verification has: the quiet gap before C3, the
 * wait for the `ColdStart` metric after C3, and the provisioned-concurrency steps of C6.
 *
 * The shared runner calls these as hooks of `COLDSTART_SUITE`.
 *
 * @module scripts/lib/verify-coldstart/steps
 */

import { countFromRows } from "../verify-live/log-analysis.mjs";
import { defaultSleep, pollUntil } from "../verify-live/poll.mjs";
import { cleanupProvisioned, setEnvironment } from "../verify-live/resources.mjs";
import { collectCondition, invokeAll } from "../verify-live/runner.mjs";
import { buildEnvironment } from "./conditions.mjs";
import { getColdStartDatapoints, pollColdStartMetric } from "./metrics.mjs";

/** Gap between the last invocation of the previous condition and the start of C3, so that C3's first metric minute holds no earlier data point. */
export const QUIET_GAP_MS = 70000;

/**
 * Wait before C3 so that its first metric minute holds no earlier `ColdStart` data point.
 *
 * @param {import("../verify-live/runner.mjs").RunContext} ctx - Context
 * @param {{id: string}} definition - The condition
 * @returns {Promise<void>} Resolves when the gap has passed. Does nothing for other conditions
 * @example
 * await beforeCondition(ctx, { id: "C3" });
 */
export async function beforeCondition(ctx, definition) {
	if (definition.id !== "C3") {
		return;
	}
	const sleep = ctx.sleep ?? defaultSleep;
	const wait = ctx.state.lastInvokeAtMs + QUIET_GAP_MS - Date.now();
	if (wait > 0) {
		ctx.log(`C3: waiting ${Math.ceil(wait / 1000)} s so the metric minute holds no earlier ColdStart data point`);
		await sleep(wait);
	}
}

/**
 * Whether the collected logs agree: for the conditions that run queries A and B, the
 * rows of A match the new environments that B counts.
 *
 * @param {{queries: Object<string, Array<Object>>}} value - Collected logs
 * @returns {boolean} True when the logs are consistent, or the condition runs no query A and B
 * @example
 * isComplete({ queries: { A: [{}], B: [{ newEnvironments: "1" }] } }); // true
 */
export function isComplete(value) {
	if ("A" in value.queries && "B" in value.queries) {
		const rowsA = value.queries.A.length;
		return rowsA > 0 && rowsA === countFromRows(value.queries.B, "newEnvironments");
	}
	return true;
}

/**
 * Run C6: publish a version, point an alias at it, request provisioned concurrency,
 * invoke, and always remove the billed resources afterwards.
 *
 * @param {import("../verify-live/runner.mjs").RunContext} ctx - Context
 * @param {{id: string}} definition - The condition
 * @param {number} startMs - Start of the condition
 * @param {import("../verify-live/runner.mjs").RunnerSuite} suite - The suite, for log collection
 * @returns {Promise<Object|undefined>} The collected data with the published `version` for C6, and undefined for every other condition
 * @throws {Error} When an AWS CLI call fails, or provisioned concurrency is FAILED or not READY in 10 minutes
 * @example
 * const collected = await runSteps(ctx, definition, startMs, suite);
 */
export async function runSteps(ctx, definition, startMs, suite) {
	if (definition.id !== "C6") {
		return undefined;
	}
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
		const collected = await collectCondition(ctx, definition.id, startMs, responses, suite);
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
 * After C3, wait for CloudWatch Metrics to show the `ColdStart` sum and add the data
 * points to the collected data.
 *
 * @param {import("../verify-live/runner.mjs").RunContext} ctx - Context
 * @param {{id: string}} definition - The condition
 * @param {Object} collected - Collected data of the condition. Gets a `metrics` property for C3
 * @param {number} startMs - Start of the condition
 * @returns {Promise<void>} Resolves when the metrics are read. Does nothing for other conditions, or after an interrupt
 * @example
 * await afterCollect(ctx, { id: "C3" }, collected, startMs);
 */
export async function afterCollect(ctx, definition, collected, startMs) {
	if (definition.id !== "C3" || ctx.isInterrupted()) {
		return;
	}
	const expected = countFromRows(collected.queries.B, "newEnvironments");
	ctx.log(`C3: waiting for CloudWatch Metrics to show ColdStart Sum = ${expected} (up to 10 minutes)`);
	const metric = await pollColdStartMetric({ aws: ctx.aws, expected, startMs, sleep: ctx.sleep, now: ctx.now, isInterrupted: ctx.isInterrupted });
	const endpointRequest = await getColdStartDatapoints({ aws: ctx.aws, operation: "endpoint-request", startMs: ctx.state.runStartMs });
	collected.metrics = { lambdaInit: metric.points, endpointRequest };
}
