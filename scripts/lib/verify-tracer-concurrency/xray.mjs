/**
 * Reads the traces of a condition's invocations from X-Ray.
 *
 * The handler returns the trace id of each invocation, so the script asks X-Ray for those
 * traces by id with `batch-get-traces`. It never lists or searches traces.
 *
 * @module scripts/lib/verify-tracer-concurrency/xray
 */
import { defaultSleep, pollUntil } from "../verify-live/poll.mjs";
import { flattenTrace, isValidTraceId } from "./traces.mjs";

/** Wait between trace reads. X-Ray shows a trace some seconds to minutes after the invocation. */
export const TRACE_POLL_INTERVAL_MS = 15000;

/** Longest wait for the traces of a condition. */
export const TRACE_POLL_TIMEOUT_MS = 300000;

/**
 * Read traces by id.
 *
 * @param {Object} params - Parameters
 * @param {import("../verify-live/aws-cli.mjs").AwsCli} params.aws - AWS CLI caller
 * @param {string[]} params.traceIds - Trace ids. Each must match the X-Ray trace id format
 * @returns {Promise<{nodes: Object<string, import("./traces.mjs").TraceNode[]>, unprocessed: string[]}>} Nodes by trace id. A trace that X-Ray did not return has no key
 * @throws {Error} When a trace id is malformed (before any call), or the CLI call fails
 * @example
 * const { nodes } = await batchGetTraces({ aws, traceIds: ["1-5759e988-bd862e3fe1be46a994272793"] });
 */
export async function batchGetTraces({ aws, traceIds }) {
	const invalid = traceIds.filter((id) => !isValidTraceId(id));
	if (invalid.length > 0) {
		throw new Error(`Invalid X-Ray trace id: ${invalid.map(String).join(", ")}`);
	}
	if (traceIds.length === 0) {
		return { nodes: {}, unprocessed: [] };
	}
	// >! Each id was checked against the trace id format, and the CLI gets an argument array with no shell
	const output = await aws.json(["xray", "batch-get-traces", "--trace-ids", ...traceIds], { timeoutMs: 60000 });
	const nodes = {};
	for (const trace of Array.isArray(output?.Traces) ? output.Traces : []) {
		if (isValidTraceId(trace?.Id)) {
			nodes[trace.Id] = flattenTrace(trace);
		}
	}
	const unprocessed = Array.isArray(output?.UnprocessedTraceIds) ? output.UnprocessedTraceIds.filter(isValidTraceId) : [];
	return { nodes, unprocessed };
}

function snapshot(value) {
	return JSON.stringify(Object.keys(value.nodes).sort().map((id) => [id, value.nodes[id].map((node) => [node.id, node.parentId, node.closed])]));
}

/**
 * Read the traces until each one is complete and two consecutive reads are equal, or the
 * timeout passes.
 *
 * @param {Object} params - Parameters
 * @param {import("../verify-live/aws-cli.mjs").AwsCli} params.aws - AWS CLI caller
 * @param {string[]} params.traceIds - Trace ids of the sampled invocations
 * @param {(nodes: import("./traces.mjs").TraceNode[]) => boolean} params.isTraceComplete - True when one trace holds what the condition expects
 * @param {() => boolean} [params.isInterrupted] - True after SIGINT or SIGTERM
 * @param {(ms: number) => Promise<void>} [params.sleep] - Wait function
 * @param {() => number} [params.now] - Clock
 * @param {number} [params.intervalMs] - Wait between reads
 * @param {number} [params.timeoutMs] - Longest total wait
 * @returns {Promise<{nodes: Object<string, import("./traces.mjs").TraceNode[]>, unprocessed: string[], polls: number, timedOut: boolean}>} The last read
 * @throws {Error} When a trace id is malformed, or a CLI call fails
 * @example
 * const traces = await pollTraces({ aws, traceIds, isTraceComplete: (nodes) => nodes.length > 0 });
 */
export async function pollTraces({ aws, traceIds, isTraceComplete, isInterrupted = () => false, sleep = defaultSleep, now = Date.now, intervalMs = TRACE_POLL_INTERVAL_MS, timeoutMs = TRACE_POLL_TIMEOUT_MS }) {
	if (traceIds.length === 0) {
		return { nodes: {}, unprocessed: [], polls: 0, timedOut: false };
	}
	const polled = await pollUntil({
		fn: () => batchGetTraces({ aws, traceIds }),
		isDone: (value, previous) => isInterrupted()
			|| (traceIds.every((id) => id in value.nodes && isTraceComplete(value.nodes[id]))
				&& previous !== undefined && snapshot(previous) === snapshot(value)),
		intervalMs,
		timeoutMs,
		sleep,
		now
	});
	return { ...polled.value, polls: polled.polls, timedOut: polled.timedOut };
}
