/**
 * Data for the live-function conditions C1 to C6 of the ColdStart verification.
 *
 * The environment variables, invocation plans and summary texts are the ones in
 * `.kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on/VERIFICATION.md`.
 * This module is pure: it holds data and builds objects, and does no I/O.
 *
 * @module scripts/lib/verify-coldstart/conditions
 */

/** Powertools service name used in every condition. */
export const SERVICE_NAME = "coldstart-verify";

/** Powertools metrics namespace used in every condition. */
export const NAMESPACE = "CacheDataVerify";

/** Alias name that C6 points at the published version. */
export const ALIAS_NAME = "verify-pc";

/** Prefix of every resource name the script creates. */
export const RESOURCE_PREFIX = "coldstart-verify-";

/** Endpoint called by C2. */
export const ENDPOINT_URI = "https://checkip.amazonaws.com/";

/** Handler state expected when Powertools metrics is on and nothing else is. */
export const STATE_METRICS_ON = Object.freeze({ tracer: false, logger: false, metrics: true });

/** Handler state expected when the function starts no Powertools capability. */
export const STATE_ALL_OFF = Object.freeze({ tracer: false, logger: false, metrics: false });

/**
 * One condition of the verification.
 *
 * @typedef {Object} ConditionDefinition
 * @property {string} id - "C1" to "C6"
 * @property {string} run - Value of `VERIFY_RUN`, for example "c1"
 * @property {string} title - Heading text in VERIFICATION.md
 * @property {string} anchor - Markdown anchor of the heading
 * @property {string} summary - Text of the "What it checks" cell of the Summary table
 * @property {boolean} required - True for C1 to C5
 * @property {Object<string, string>} env - Variables besides the service name and namespace
 * @property {number} invocations - Number of invocations
 * @property {"sequential"|"parallel"} mode - How the invocations are made
 * @property {Object} payload - Invocation payload
 * @property {{tracer: boolean, logger: boolean, metrics: boolean}} expectedState - Expected handler state
 */

/** @type {ReadonlyArray<ConditionDefinition>} */
export const CONDITIONS = Object.freeze([
	{
		id: "C1",
		run: "c1",
		title: "C1. Metrics on, handler uses no cache-data operation",
		anchor: "c1-metrics-on-handler-uses-no-cache-data-operation",
		summary: "One `ColdStart` per new environment when the handler uses no cache-data operation",
		required: true,
		env: { CACHE_DATA_POWERTOOLS_METRICS: "true", VERIFY_MODE: "none" },
		invocations: 5,
		mode: "sequential",
		payload: {},
		expectedState: STATE_METRICS_ON
	},
	{
		id: "C2",
		run: "c2",
		title: "C2. Metrics on, handler calls an endpoint",
		anchor: "c2-metrics-on-handler-calls-an-endpoint",
		summary: "Endpoint calls no longer emit `ColdStart`",
		required: true,
		env: { CACHE_DATA_POWERTOOLS_METRICS: "true", VERIFY_MODE: "endpoint", VERIFY_ENDPOINT_URI: ENDPOINT_URI },
		invocations: 3,
		mode: "sequential",
		payload: {},
		expectedState: STATE_METRICS_ON
	},
	{
		id: "C3",
		run: "c3",
		title: "C3. Several new environments at once",
		anchor: "c3-several-new-environments-at-once",
		summary: "The `ColdStart` count matches the number of new environments, in logs and in CloudWatch Metrics",
		required: true,
		env: { CACHE_DATA_POWERTOOLS_METRICS: "true", VERIFY_MODE: "none" },
		invocations: 3,
		mode: "parallel",
		payload: { delayMs: 5000 },
		expectedState: STATE_METRICS_ON
	},
	{
		id: "C4",
		run: "c4",
		title: "C4. Opted in, with metrics turned off",
		anchor: "c4-opted-in-with-metrics-turned-off",
		summary: "No `ColdStart` when metrics are turned off",
		required: true,
		env: { CACHE_DATA_POWERTOOLS: "true", CACHE_DATA_POWERTOOLS_METRICS: "false", VERIFY_MODE: "none" },
		invocations: 2,
		mode: "sequential",
		payload: {},
		expectedState: STATE_ALL_OFF
	},
	{
		id: "C5",
		run: "c5",
		title: "C5. Not opted in",
		anchor: "c5-not-opted-in",
		summary: "No Powertools output when the function is not opted in",
		required: true,
		env: { VERIFY_MODE: "none" },
		invocations: 2,
		mode: "sequential",
		payload: {},
		expectedState: STATE_ALL_OFF
	},
	{
		id: "C6",
		run: "c6",
		title: "C6. Provisioned concurrency (optional)",
		anchor: "c6-provisioned-concurrency-optional",
		summary: "No `ColdStart` from a provisioned-concurrency environment",
		required: false,
		env: { CACHE_DATA_POWERTOOLS_METRICS: "true", VERIFY_MODE: "none" },
		invocations: 3,
		mode: "sequential",
		payload: {},
		expectedState: STATE_METRICS_ON
	}
]);

/**
 * Find a condition by its id.
 *
 * @param {string} id - "C1" to "C6"
 * @returns {ConditionDefinition} The definition
 * @throws {Error} When the id is unknown
 * @example
 * getCondition("C3").mode; // "parallel"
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
 * Every condition replaces all variables, so nothing carries over from the
 * previous condition.
 *
 * @param {ConditionDefinition} definition - The condition
 * @returns {Object<string, string>} Variables to set on the function
 * @example
 * buildEnvironment(getCondition("C5")).VERIFY_RUN; // "c5"
 */
export function buildEnvironment(definition) {
	return {
		...definition.env,
		POWERTOOLS_SERVICE_NAME: SERVICE_NAME,
		POWERTOOLS_METRICS_NAMESPACE: NAMESPACE,
		VERIFY_RUN: definition.run
	};
}

/**
 * Conditions that run for a set of options.
 *
 * @param {{withC6: boolean}} options - Parsed options
 * @returns {ConditionDefinition[]} C1 to C5, and C6 when `withC6` is set
 * @example
 * selectConditions({ withC6: false }).length; // 5
 */
export function selectConditions(options) {
	return CONDITIONS.filter((condition) => condition.required || options.withC6);
}
