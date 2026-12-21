/**
 * Reads the `ColdStart` metric from CloudWatch Metrics for C3.
 *
 * @module scripts/lib/verify-coldstart/metrics
 */

import { NAMESPACE, SERVICE_NAME } from "./conditions.mjs";
import { defaultSleep } from "../verify-live/poll.mjs";
import { METRIC_POLL_INTERVAL_MS, METRIC_POLL_TIMEOUT_MS, getMetricStatistics, pollMetrics } from "../verify-live/metrics.mjs";

export { METRIC_POLL_INTERVAL_MS, METRIC_POLL_TIMEOUT_MS };

/**
 * Read the data points of `ColdStart` for one `operation` dimension value.
 *
 * @param {Object} params - Parameters
 * @param {import("../verify-live/aws-cli.mjs").AwsCli} params.aws - AWS CLI caller
 * @param {string} params.operation - Dimension value, "lambda-init" or "endpoint-request"
 * @param {number} params.startMs - Start of the range, in milliseconds
 * @returns {Promise<Array<{Timestamp: string, Sum: number, Unit: string}>>} Data points
 * @example
 * const points = await getColdStartDatapoints({ aws, operation: "lambda-init", startMs: Date.now() - 600000 });
 */
export async function getColdStartDatapoints({ aws, operation, startMs }) {
	return getMetricStatistics({
		aws,
		namespace: NAMESPACE,
		metricName: "ColdStart",
		dimensions: { service: SERVICE_NAME, operation },
		statistics: ["Sum"],
		startMs
	});
}

/**
 * Poll the `operation=lambda-init` series until its sum equals the expected number of
 * new environments, or the timeout passes.
 *
 * @param {Object} params - Parameters
 * @param {import("../verify-live/aws-cli.mjs").AwsCli} params.aws - AWS CLI caller
 * @param {number} params.expected - Expected sum
 * @param {number} params.startMs - Start of C3, in milliseconds
 * @param {(ms: number) => Promise<void>} [params.sleep] - Wait function
 * @param {() => number} [params.now] - Clock
 * @param {() => boolean} [params.isInterrupted] - True to stop waiting
 * @returns {Promise<{points: Array<Object>, matched: boolean}>} Last data points and whether the sum matched
 * @example
 * const { points, matched } = await pollColdStartMetric({ aws, expected: 3, startMs });
 */
export async function pollColdStartMetric({ aws, expected, startMs, sleep = defaultSleep, now = Date.now, isInterrupted = () => false }) {
	const sumOf = (points) => points.reduce((total, point) => total + (Number(point.Sum) || 0), 0);
	const polled = await pollMetrics({
		fn: () => getColdStartDatapoints({ aws, operation: "lambda-init", startMs }),
		isDone: (points) => (expected > 0 && sumOf(points) === expected) || isInterrupted(),
		sleep,
		now
	});
	return { points: polled.value, matched: sumOf(polled.value) === expected && expected > 0 };
}
