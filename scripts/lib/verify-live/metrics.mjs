/**
 * Reads metrics from CloudWatch Metrics and polls them until they show what a
 * condition expects.
 *
 * @module scripts/lib/verify-live/metrics
 */

import { pollUntil, defaultSleep } from "./poll.mjs";

/** Wait between `get-metric-statistics` calls. */
export const METRIC_POLL_INTERVAL_MS = 30000;

/** Longest wait for a metric to show the expected value. */
export const METRIC_POLL_TIMEOUT_MS = 600000;

/** Length of one data point, in seconds. */
export const METRIC_PERIOD_SECONDS = 60;

/**
 * Read the data points of one metric.
 *
 * Calls `aws cloudwatch get-metric-statistics` with a period of 60 seconds from
 * `startMs` to one minute from now. Each dimension becomes one `Name=<key>,Value=<value>`
 * argument, in the order of the keys.
 *
 * @param {Object} params - Parameters
 * @param {import("./aws-cli.mjs").AwsCli} params.aws - AWS CLI caller
 * @param {string} params.namespace - Metric namespace
 * @param {string} params.metricName - Metric name
 * @param {Object<string, string>} params.dimensions - Dimension values by dimension name
 * @param {string[]} params.statistics - Statistics to request, for example `["Sum"]`
 * @param {number} params.startMs - Start of the range, in milliseconds
 * @returns {Promise<Array<{Timestamp: string, Unit: string}>>} Data points. Each holds the requested statistics
 * @example
 * const points = await getMetricStatistics({ aws, namespace: "CacheDataVerify", metricName: "ColdStart", dimensions: { service: "coldstart-verify", operation: "lambda-init" }, statistics: ["Sum"], startMs: Date.now() - 600000 });
 */
export async function getMetricStatistics({ aws, namespace, metricName, dimensions, statistics, startMs }) {
	const response = await aws.json([
		"cloudwatch", "get-metric-statistics",
		"--namespace", namespace,
		"--metric-name", metricName,
		"--dimensions", ...Object.entries(dimensions).map(([name, value]) => `Name=${name},Value=${value}`),
		"--start-time", new Date(startMs).toISOString(),
		"--end-time", new Date(Date.now() + 60000).toISOString(),
		"--period", String(METRIC_PERIOD_SECONDS),
		"--statistics", ...statistics
	]);
	return response?.Datapoints ?? [];
}

/**
 * Call `fn` every 30 seconds until `isDone` accepts its value or 10 minutes pass.
 *
 * @param {Object} params - Parameters
 * @param {() => Promise<*>} params.fn - Reads the metric, usually through `getMetricStatistics()`
 * @param {(value: *, previous: *) => boolean} params.isDone - True to stop
 * @param {number} [params.intervalMs] - Wait between reads
 * @param {number} [params.timeoutMs] - Longest total wait
 * @param {(ms: number) => Promise<void>} [params.sleep] - Wait function
 * @param {() => number} [params.now] - Clock
 * @returns {Promise<{value: *, done: boolean, timedOut: boolean, polls: number}>} Last value and why polling stopped
 * @example
 * const { value, done } = await pollMetrics({ fn: () => getMetricStatistics(args), isDone: (points) => points.length > 0 });
 */
export async function pollMetrics({ fn, isDone, intervalMs = METRIC_POLL_INTERVAL_MS, timeoutMs = METRIC_POLL_TIMEOUT_MS, sleep = defaultSleep, now = Date.now }) {
	return pollUntil({ fn, isDone, intervalMs, timeoutMs, sleep, now });
}
