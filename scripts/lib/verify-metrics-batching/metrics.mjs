/**
 * The metric values that CloudWatch Metrics must show for a condition.
 *
 * This file holds the pure part (`expectedStatistics()` and the comparison with what
 * CloudWatch returned) and the polling part (`pollConditionMetrics()`), which reads
 * CloudWatch Metrics through `getMetricStatistics()` of `verify-live/metrics.mjs`.
 *
 * Collected metrics are `{ "<operation>/<metric>": [data point, ...] }`, where a data point
 * holds `SampleCount` and `Sum` as `get-metric-statistics` returns them.
 *
 * @module scripts/lib/verify-metrics-batching/metrics
 */

import { analyzeStream, countFromRows } from "../verify-live/log-analysis.mjs";
import { getMetricStatistics, pollMetrics } from "../verify-live/metrics.mjs";
import { COLDSTART_PAIR, METRIC_PAIRS, NAMESPACE, metricKey } from "./conditions.mjs";
import { addCounts, expectedCounts, usableResponses } from "./invocations.mjs";

/** A `Sum` may differ from the expected one by this fraction (CloudWatch keeps doubles with limited precision). */
export const SUM_TOLERANCE = 1e-4;

/**
 * What one pair of operation and metric must show in CloudWatch Metrics.
 *
 * @typedef {Object} ExpectedStatistic
 * @property {string} operation - Value of the `operation` dimension
 * @property {string} metric - Metric name
 * @property {number} sampleCount - Expected total of `SampleCount`. 0 means no data point
 * @property {number} sum - Expected total of `Sum`
 */

/**
 * The numbers that an EMF document holds for a metric.
 *
 * @param {Object} doc - An EMF document
 * @param {string} name - Metric name
 * @returns {number[]} The values: the elements of an array, the value of a single number, or none
 * @example
 * metricValues({ ReadLatency: [1, 2] }, "ReadLatency"); // [1, 2]
 */
export function metricValues(doc, name) {
	const value = doc?.[name];
	const list = Array.isArray(value) ? value : [value];
	return list.filter((item) => typeof item === "number" && Number.isFinite(item));
}

/**
 * The expected `SampleCount` and `Sum` of each metric of M1 to M3.
 *
 * The counts come from the handler responses: `CacheMiss` has one value per cache read,
 * `WriteLatency` one per cache write, `EndpointLatency` one per endpoint call and
 * `EndpointError` one per status of 400 or more. `CacheHit` is expected to have no data
 * point, because the cache is never reachable. The `Sum` of `CacheMiss` and `EndpointError`
 * equals their count. The `Sum` of each latency metric is the sum of its values in the EMF
 * documents of the condition's streams, because the handler cannot know the durations the
 * package measured.
 *
 * @param {{responses: Object[], streams: Array<{name: string, events: Array<Object>}>}} collected - Collected data
 * @returns {Object<string, ExpectedStatistic>} Expected statistics by `<operation>/<metric>`
 * @example
 * expectedStatistics({ responses: [], streams: [] })["cache-read/CacheMiss"].sampleCount; // 0
 */
export function expectedStatistics(collected) {
	const totals = usableResponses(collected?.responses).map(expectedCounts).reduce(addCounts, { cacheReads: 0, cacheWrites: 0, endpointCalls: 0, endpointErrors: 0 });

	const logged = new Map();
	for (const stream of Array.isArray(collected?.streams) ? collected.streams : []) {
		for (const { doc } of analyzeStream(stream).emfLines) {
			for (const { operation, metric } of METRIC_PAIRS) {
				if (doc.operation === operation) {
					const key = metricKey(operation, metric);
					logged.set(key, (logged.get(key) ?? 0) + metricValues(doc, metric).reduce((sum, value) => sum + value, 0));
				}
			}
		}
	}

	const counts = {
		"cache-read/CacheMiss": totals.cacheReads,
		"cache-read/ReadLatency": totals.cacheReads,
		"cache-read/CacheHit": 0,
		"cache-write/WriteLatency": totals.cacheWrites,
		"endpoint-request/EndpointLatency": totals.endpointCalls,
		"endpoint-request/EndpointError": totals.endpointErrors
	};
	const sumFromCount = new Set(["cache-read/CacheMiss", "endpoint-request/EndpointError", "cache-read/CacheHit"]);

	const expected = {};
	for (const { operation, metric } of METRIC_PAIRS) {
		const key = metricKey(operation, metric);
		expected[key] = {
			operation,
			metric,
			sampleCount: counts[key],
			sum: sumFromCount.has(key) ? counts[key] : (logged.get(key) ?? 0)
		};
	}
	return expected;
}

/**
 * Total `SampleCount` and `Sum` of a list of data points.
 *
 * @param {Array<{SampleCount?: number, Sum?: number}>} points - Data points of `get-metric-statistics`
 * @returns {{points: number, sampleCount: number, sum: number}} Number of points and the totals
 * @example
 * summarizeDatapoints([{ SampleCount: 2, Sum: 5 }, { SampleCount: 1, Sum: 1 }]); // { points: 2, sampleCount: 3, sum: 6 }
 */
export function summarizeDatapoints(points) {
	const list = Array.isArray(points) ? points : [];
	return {
		points: list.length,
		sampleCount: list.reduce((total, point) => total + (Number(point?.SampleCount) || 0), 0),
		sum: list.reduce((total, point) => total + (Number(point?.Sum) || 0), 0)
	};
}

/**
 * Compare what CloudWatch returned with the expected statistics.
 *
 * A pair that is expected to have no sample must have no data point. Any other pair must
 * have the exact `SampleCount` and a `Sum` within `SUM_TOLERANCE`.
 *
 * @param {Object<string, ExpectedStatistic>} expected - Result of `expectedStatistics()`
 * @param {Object<string, Array<Object>>} metrics - Collected data points by `<operation>/<metric>`
 * @returns {string[]} One text per difference. Empty when everything matches
 * @example
 * statisticsMismatches(expectedStatistics({ responses: [], streams: [] }), {}); // []
 */
export function statisticsMismatches(expected, metrics) {
	const problems = [];
	for (const [key, entry] of Object.entries(expected)) {
		const actual = summarizeDatapoints(metrics?.[key]);
		if (entry.sampleCount === 0) {
			if (actual.points > 0) {
				problems.push(`${key}: ${actual.points} data point(s) with SampleCount ${actual.sampleCount}, expected none`);
			}
			continue;
		}
		if (actual.sampleCount !== entry.sampleCount) {
			problems.push(`${key}: SampleCount ${actual.sampleCount}, expected ${entry.sampleCount}`);
		}
		if (Math.abs(actual.sum - entry.sum) > SUM_TOLERANCE * Math.max(1, Math.abs(entry.sum))) {
			problems.push(`${key}: Sum ${actual.sum}, expected ${entry.sum}`);
		}
	}
	return problems;
}

/**
 * Whether every pair has the expected total `SampleCount`. This is the stop rule of the
 * polling for M1 to M3, so `Sum` is compared later by the evaluator.
 *
 * @param {Object<string, ExpectedStatistic>} expected - Result of `expectedStatistics()`
 * @param {Object<string, Array<Object>>} metrics - Data points by `<operation>/<metric>`
 * @returns {boolean} True when every `SampleCount` total equals its expected value
 * @example
 * sampleCountsMatch(expectedStatistics({ responses: [], streams: [] }), {}); // true
 */
export function sampleCountsMatch(expected, metrics) {
	return Object.entries(expected).every(([key, entry]) => summarizeDatapoints(metrics?.[key]).sampleCount === entry.sampleCount);
}

/**
 * Read the CloudWatch Metrics of a condition, and wait until they show what the logs
 * and the handler responses say.
 *
 * For M1 to M3 (`cloudwatch` is `"operations"`) it reads `SampleCount` and `Sum` of the six
 * pairs of operation and metric, every 30 seconds for up to 10 minutes, until every
 * `SampleCount` total equals `expectedStatistics()`. For M4 (`"coldstart"`) it reads the
 * `Sum` of `ColdStart` for `operation=lambda-init` until it equals the `newEnvironments`
 * of Query B. The service name holds the run id and the condition id, so no other data point
 * can match. The result is `{ "<operation>/<metric>": [data point, ...] }`. It never waits
 * with a fixed sleep: it polls with a timeout (Requirement 13.13).
 *
 * @param {Object} params - Parameters
 * @param {import("../verify-live/aws-cli.mjs").AwsCli} params.aws - AWS CLI caller
 * @param {"operations"|"coldstart"|null} params.cloudwatch - Which metrics the condition reads. null reads nothing
 * @param {string} params.service - The condition's `POWERTOOLS_SERVICE_NAME`
 * @param {Object} params.collected - Collected data with `responses`, `streams` and `queries`
 * @param {number} params.startMs - Start of the condition, in milliseconds
 * @param {(ms: number) => Promise<void>} [params.sleep] - Wait function
 * @param {() => number} [params.now] - Clock
 * @param {() => boolean} [params.isInterrupted] - True after SIGINT or SIGTERM, which stops the polling
 * @returns {Promise<{metrics: Object<string, Array<Object>>, done: boolean, timedOut: boolean}>} The last data points and why polling stopped
 * @throws {Error} When a `get-metric-statistics` call fails
 * @example
 * const { metrics } = await pollConditionMetrics({ aws, cloudwatch: "operations", service, collected, startMs });
 */
export async function pollConditionMetrics({ aws, cloudwatch, service, collected, startMs, sleep, now, isInterrupted = () => false }) {
	if (cloudwatch !== "operations" && cloudwatch !== "coldstart") {
		return { metrics: {}, done: true, timedOut: false };
	}
	const isColdStart = cloudwatch === "coldstart";
	const pairs = isColdStart ? [COLDSTART_PAIR] : METRIC_PAIRS;
	const statistics = isColdStart ? ["Sum"] : ["SampleCount", "Sum"];
	const expected = isColdStart ? null : expectedStatistics(collected);
	const environments = isColdStart ? countFromRows(collected?.queries?.B ?? [], "newEnvironments") : 0;
	const read = async () => {
		const entries = await Promise.all(pairs.map(async ({ operation, metric }) => [
			metricKey(operation, metric),
			await getMetricStatistics({ aws, namespace: NAMESPACE, metricName: metric, dimensions: { service, operation }, statistics, startMs })
		]));
		return Object.fromEntries(entries);
	};
	const polled = await pollMetrics({
		fn: read,
		isDone: (metrics) => isInterrupted()
			|| (isColdStart
				? summarizeDatapoints(metrics[metricKey(COLDSTART_PAIR.operation, COLDSTART_PAIR.metric)]).sum === environments
				: sampleCountsMatch(expected, metrics)),
		sleep,
		now
	});
	return { metrics: polled.value, done: polled.done, timedOut: polled.timedOut };
}
