/**
 * Reads the function's logs: CloudWatch Logs Insights queries and the events of the
 * log streams that started after a condition began.
 *
 * @module scripts/lib/verify-coldstart/logs
 */

import { isNotFound } from "./aws-cli.mjs";
import { parseInsightsResults } from "./log-analysis.mjs";
import { defaultSleep, pollUntil } from "./poll.mjs";

/**
 * Logs Insights queries. A to D are those of VERIFICATION.md. R counts `REPORT` lines,
 * which proves that the logs of the invocations have arrived.
 */
export const QUERIES = Object.freeze({
	A: "fields @timestamp, @logStream, operation, ColdStart\n| filter ispresent(ColdStart)\n| sort @timestamp asc",
	B: "filter @type = \"REPORT\" and ispresent(@initDuration)\n| stats count() as newEnvironments",
	C: "fields @timestamp, @logStream, operation, EndpointLatency, ColdStart\n| filter operation = \"endpoint-request\"\n| sort @timestamp asc",
	D: "fields @timestamp, @logStream, @message\n| filter @message like /\"_aws\"/\n| sort @timestamp asc",
	R: "filter @type = \"REPORT\"\n| stats count() as reports"
});

/** Insights queries that each condition needs. */
export const QUERIES_BY_CONDITION = Object.freeze({
	C1: ["A", "B", "R"],
	C2: ["A", "B", "C", "R"],
	C3: ["A", "B", "R"],
	C4: ["D", "R"],
	C5: ["D", "R"],
	C6: ["A", "R"]
});

const TERMINAL_FAILURES = new Set(["Failed", "Cancelled", "Timeout"]);

/**
 * Run one Logs Insights query and return its rows.
 *
 * @param {Object} params - Parameters
 * @param {import("./aws-cli.mjs").AwsCli} params.aws - AWS CLI caller
 * @param {string} params.logGroup - Log group name
 * @param {string} params.queryString - The query
 * @param {number} params.startMs - Start of the time range, in milliseconds
 * @param {(ms: number) => Promise<void>} [params.sleep] - Wait function
 * @returns {Promise<Array<Object<string, string>>>} Rows. Empty when the log group does not exist yet
 * @throws {Error} When the query fails or takes over 2 minutes
 * @example
 * const rows = await runQuery({ aws, logGroup: "/aws/lambda/example", queryString: QUERIES.A, startMs: Date.now() - 60000 });
 */
export async function runQuery({ aws, logGroup, queryString, startMs, sleep = defaultSleep }) {
	let queryId;
	try {
		const started = await aws.json([
			"logs", "start-query",
			"--log-group-name", logGroup,
			"--start-time", String(Math.floor(startMs / 1000)),
			"--end-time", String(Math.ceil(Date.now() / 1000) + 60),
			"--query-string", queryString
		]);
		queryId = started.queryId;
	} catch (error) {
		if (isNotFound(error)) {
			return [];
		}
		throw error;
	}
	const polled = await pollUntil({
		fn: () => aws.json(["logs", "get-query-results", "--query-id", queryId]),
		isDone: (response) => response?.status === "Complete" || TERMINAL_FAILURES.has(response?.status),
		intervalMs: 2000,
		timeoutMs: 120000,
		sleep
	});
	if (!polled.done) {
		throw new Error(`Logs Insights query ${queryId} did not finish in 2 minutes`);
	}
	if (polled.value.status !== "Complete") {
		throw new Error(`Logs Insights query ${queryId} ended with status ${polled.value.status}`);
	}
	return parseInsightsResults(polled.value);
}

/**
 * Read the log streams of the function that were created at or after a time.
 *
 * @param {Object} params - Parameters
 * @param {import("./aws-cli.mjs").AwsCli} params.aws - AWS CLI caller
 * @param {string} params.logGroup - Log group name
 * @param {number} params.startMs - Streams created before this time are skipped
 * @returns {Promise<Array<{name: string, creationTime: number, events: Array<{timestamp: number, message: string}>}>>} Streams with events, oldest event first
 * @example
 * const streams = await readNewStreams({ aws, logGroup: "/aws/lambda/example", startMs: Date.now() - 60000 });
 */
export async function readNewStreams({ aws, logGroup, startMs }) {
	let listed;
	try {
		listed = await aws.json(["logs", "describe-log-streams", "--log-group-name", logGroup, "--order-by", "LastEventTime", "--descending"]);
	} catch (error) {
		if (isNotFound(error)) {
			return [];
		}
		throw error;
	}
	const fresh = (listed?.logStreams ?? []).filter((stream) => stream.creationTime >= startMs);
	const streams = [];
	for (const stream of fresh) {
		const events = await aws.json(["logs", "get-log-events", "--log-group-name", logGroup, "--log-stream-name", stream.logStreamName, "--start-from-head"]);
		streams.push({
			name: stream.logStreamName,
			creationTime: stream.creationTime,
			events: (events?.events ?? []).map((event) => ({ timestamp: event.timestamp, message: event.message }))
		});
	}
	return streams;
}

/**
 * Collect the logs of one condition: the Insights rows it needs and the new streams.
 *
 * @param {Object} params - Parameters
 * @param {import("./aws-cli.mjs").AwsCli} params.aws - AWS CLI caller
 * @param {string} params.logGroup - Log group name
 * @param {string[]} params.queryNames - Keys of `QUERIES` to run
 * @param {number} params.startMs - Start of the condition, in milliseconds
 * @param {(ms: number) => Promise<void>} [params.sleep] - Wait function
 * @returns {Promise<{streams: Array<Object>, queries: Object<string, Array<Object>>}>} Streams and rows by query name
 * @example
 * const logs = await collectLogs({ aws, logGroup, queryNames: ["A", "B", "R"], startMs });
 */
export async function collectLogs({ aws, logGroup, queryNames, startMs, sleep }) {
	const [streams, ...results] = await Promise.all([
		readNewStreams({ aws, logGroup, startMs }),
		...queryNames.map((name) => runQuery({ aws, logGroup, queryString: QUERIES[name], startMs, sleep }))
	]);
	const queries = {};
	queryNames.forEach((name, index) => {
		queries[name] = results[index];
	});
	return { streams, queries };
}
