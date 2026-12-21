/**
 * Data for the live-function conditions M1 to M6 of the metrics batching verification.
 *
 * The environment variables, invocation plans and summary texts are the ones in
 * `.kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/VERIFICATION.md`.
 * This module is pure: it holds data and builds objects, and does no I/O.
 *
 * @module scripts/lib/verify-metrics-batching/conditions
 */

import { cacheName, errorUri, serviceName } from "./options.mjs";

/** Powertools metrics namespace used in every condition. */
export const NAMESPACE = "CacheDataVerify";

/** Endpoint that answers 200. */
export const ENDPOINT_URI = "https://checkip.amazonaws.com/";

/** The values of `operation` that a document may hold. */
export const OPERATIONS = Object.freeze(["lambda-init", "cache-read", "cache-write", "endpoint-request"]);

/** The operations that the handler's record calls write. */
export const BATCHED_OPERATIONS = Object.freeze(["cache-read", "cache-write", "endpoint-request"]);

/** The metric names that a document of each operation may hold. */
export const METRICS_BY_OPERATION = Object.freeze({
	"lambda-init": Object.freeze(["ColdStart"]),
	"cache-read": Object.freeze(["CacheMiss", "CacheHit", "ReadLatency"]),
	"cache-write": Object.freeze(["WriteLatency"]),
	"endpoint-request": Object.freeze(["EndpointLatency", "EndpointError"])
});

/** The metric of each batched operation that has one value per record call. */
export const LATENCY_METRIC = Object.freeze({
	"cache-read": "ReadLatency",
	"cache-write": "WriteLatency",
	"endpoint-request": "EndpointLatency"
});

/**
 * One pair of operation and metric that CloudWatch Metrics is read for in M1 to M3.
 *
 * @typedef {Object} MetricPair
 * @property {string} operation - Value of the `operation` dimension
 * @property {string} metric - Metric name
 */

/** @type {ReadonlyArray<MetricPair>} */
export const METRIC_PAIRS = Object.freeze([
	["cache-read", "CacheMiss"],
	["cache-read", "ReadLatency"],
	["cache-read", "CacheHit"],
	["cache-write", "WriteLatency"],
	["endpoint-request", "EndpointLatency"],
	["endpoint-request", "EndpointError"]
].map(([operation, metric]) => Object.freeze({ operation, metric })));

/** The pair that M4 reads. */
export const COLDSTART_PAIR = Object.freeze({ operation: "lambda-init", metric: "ColdStart" });

/** The counts that every invocation of every condition makes (Requirement 13.15). */
export const EXPECTED_COUNTS = Object.freeze({ cacheReads: 3, cacheWrites: 3, endpointCalls: 5 });

/** Payload of an invocation: 3 `getData()` calls, 1 endpoint call that returns 200 and 1 that returns 400 or more. */
export const PAYLOAD = Object.freeze({ getDataCalls: 3, okCalls: 1, errorCalls: 1 });

/** Handler state expected when Powertools metrics is on and nothing else is. */
export const STATE_METRICS_ON = Object.freeze({ tracer: false, logger: false, metrics: true });

/** Handler state expected when the function starts no Powertools capability. */
export const STATE_ALL_OFF = Object.freeze({ tracer: false, logger: false, metrics: false });

/**
 * The key of a pair in the `metrics` object of the collected data.
 *
 * @param {string} operation - Value of the `operation` dimension
 * @param {string} metric - Metric name
 * @returns {string} `<operation>/<metric>`
 * @example
 * metricKey("cache-read", "ReadLatency"); // "cache-read/ReadLatency"
 */
export function metricKey(operation, metric) {
	return `${operation}/${metric}`;
}

/**
 * One condition of the verification.
 *
 * @typedef {Object} ConditionDefinition
 * @property {string} id - "M1" to "M6"
 * @property {string} run - Value of `VERIFY_RUN`, for example "m1"
 * @property {string} title - Heading text in VERIFICATION.md
 * @property {string} anchor - Markdown anchor of the heading
 * @property {string} summary - Text of the "What it checks" cell of the Summary table
 * @property {boolean} required - True for every condition
 * @property {Object<string, string>} env - Variables besides the six that every condition sets
 * @property {"always"|"never"|"skip-once"} flushMode - Value of `VERIFY_FLUSH`
 * @property {number} invocations - Number of invocations
 * @property {"sequential"|"parallel"} mode - How the invocations are made
 * @property {Object} payload - Invocation payload
 * @property {{tracer: boolean, logger: boolean, metrics: boolean}} expectedState - Expected handler state
 * @property {string[]} queries - Names of the Logs Insights queries the condition runs
 * @property {"operations"|"coldstart"|null} cloudwatch - Which CloudWatch Metrics the condition reads
 */

/** @type {ReadonlyArray<ConditionDefinition>} */
export const CONDITIONS = Object.freeze([
	{
		id: "M1",
		run: "m1",
		title: "M1. Flush on every invocation",
		anchor: "m1-flush-on-every-invocation",
		summary: "One EMF document per operation per flush after the first flush, no metric lost",
		required: true,
		env: { CACHE_DATA_POWERTOOLS_METRICS: "true", VERIFY_FLUSH: "always" },
		flushMode: "always",
		invocations: 4,
		mode: "sequential",
		payload: PAYLOAD,
		expectedState: STATE_METRICS_ON,
		queries: ["B", "R", "W"],
		cloudwatch: "operations"
	},
	{
		id: "M2",
		run: "m2",
		title: "M2. Handler never flushes",
		anchor: "m2-handler-never-flushes",
		summary: "One EMF document per record call when the handler never flushes, no metric lost",
		required: true,
		env: { CACHE_DATA_POWERTOOLS_METRICS: "true", VERIFY_FLUSH: "never" },
		flushMode: "never",
		invocations: 3,
		mode: "sequential",
		payload: PAYLOAD,
		expectedState: STATE_METRICS_ON,
		queries: ["B", "R", "W"],
		cloudwatch: "operations"
	},
	{
		id: "M3",
		run: "m3",
		title: "M3. Flush skipped on one invocation",
		anchor: "m3-flush-skipped-on-one-invocation",
		summary: "A skipped flush writes nothing, and its values appear in the next flush",
		required: true,
		env: { CACHE_DATA_POWERTOOLS_METRICS: "true", VERIFY_FLUSH: "skip-once" },
		flushMode: "skip-once",
		invocations: 4,
		mode: "sequential",
		payload: PAYLOAD,
		expectedState: STATE_METRICS_ON,
		queries: ["B", "R", "W"],
		cloudwatch: "operations"
	},
	{
		id: "M4",
		run: "m4",
		title: "M4. ColdStart is unchanged",
		anchor: "m4-coldstart-is-unchanged",
		summary: "One `ColdStart` document at Init per new environment, none after the first `START`",
		required: true,
		env: { CACHE_DATA_POWERTOOLS_METRICS: "true", VERIFY_FLUSH: "always" },
		flushMode: "always",
		invocations: 3,
		mode: "parallel",
		payload: { ...PAYLOAD, delayMs: 5000 },
		expectedState: STATE_METRICS_ON,
		queries: ["A", "B", "R", "W"],
		cloudwatch: "coldstart"
	},
	{
		id: "M5",
		run: "m5",
		title: "M5. Opted in, with metrics turned off",
		anchor: "m5-opted-in-with-metrics-turned-off",
		summary: "No EMF document when metrics are turned off",
		required: true,
		env: { CACHE_DATA_POWERTOOLS: "true", CACHE_DATA_POWERTOOLS_METRICS: "false", VERIFY_FLUSH: "always" },
		flushMode: "always",
		invocations: 2,
		mode: "sequential",
		payload: PAYLOAD,
		expectedState: STATE_ALL_OFF,
		queries: ["D", "R"],
		cloudwatch: null
	},
	{
		id: "M6",
		run: "m6",
		title: "M6. Not opted in",
		anchor: "m6-not-opted-in",
		summary: "No Powertools output when the function is not opted in",
		required: true,
		env: { VERIFY_FLUSH: "always" },
		flushMode: "always",
		invocations: 2,
		mode: "sequential",
		payload: PAYLOAD,
		expectedState: STATE_ALL_OFF,
		queries: ["D", "R"],
		cloudwatch: null
	}
]);

/**
 * Find a condition by its id.
 *
 * @param {string} id - "M1" to "M6"
 * @returns {ConditionDefinition} The definition
 * @throws {Error} When the id is unknown
 * @example
 * getCondition("M4").mode; // "parallel"
 */
export function getCondition(id) {
	const found = CONDITIONS.find((condition) => condition.id === id);
	if (!found) {
		throw new Error(`Unknown condition: ${id}`);
	}
	return found;
}

/**
 * Build the complete set of Lambda environment variables of a condition.
 *
 * Every condition replaces all variables, so nothing carries over from the previous
 * condition. No `AWS_LAMBDA_MAX_CONCURRENCY`, `POWERTOOLS_DEV`, `POWERTOOLS_METRICS_DISABLED`,
 * `CACHE_USE_IN_MEMORY` or X-Ray variable is ever set (Requirement 13.14).
 *
 * @param {ConditionDefinition} definition - The condition
 * @param {{runId: string}} context - The run
 * @returns {Object<string, string>} Variables to set on the function
 * @throws {Error} When the run id is not valid
 * @example
 * buildEnvironment(getCondition("M6"), { runId: "3fa9c01b" }).POWERTOOLS_SERVICE_NAME; // "cachedata-verify-metrics-3fa9c01b-m6"
 */
export function buildEnvironment(definition, { runId }) {
	return {
		...definition.env,
		POWERTOOLS_SERVICE_NAME: serviceName(runId, definition.id),
		POWERTOOLS_METRICS_NAMESPACE: NAMESPACE,
		VERIFY_RUN: definition.run,
		VERIFY_CACHE_NAME: cacheName(runId),
		VERIFY_ENDPOINT_URI: ENDPOINT_URI,
		VERIFY_ERROR_URI: errorUri(runId)
	};
}

/**
 * Conditions that run for a set of options. The script has no option that selects
 * conditions, so every condition runs.
 *
 * @param {Object} [options] - Parsed options, not used
 * @returns {ConditionDefinition[]} M1 to M6
 * @example
 * selectConditions({}).length; // 6
 */
export function selectConditions(options = {}) {
	void options;
	return [...CONDITIONS];
}

/**
 * Names of the Logs Insights queries that a condition needs.
 *
 * @param {string} id - "M1" to "M6"
 * @returns {string[]} Query names
 * @throws {Error} When the id is unknown
 * @example
 * queryNames("M5"); // ["D", "R"]
 */
export function queryNames(id) {
	return [...getCondition(id).queries];
}
