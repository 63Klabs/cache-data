/**
 * Data for the live-function conditions T1 to T3 of the tracer concurrency verification.
 *
 * The environment variables, invocation plans and summary texts are the ones in
 * `.kiro/specs/1-4-2-powertools-tracer-concurrent-cache-and-endpoint/VERIFICATION.md`.
 * This module is pure: it holds data and builds objects, and does no I/O.
 *
 * @module scripts/lib/verify-tracer-concurrency/conditions
 */
import { cacheName, serviceName } from "./options.mjs";

/** Subsegment names that the package creates. */
export const PACKAGE_OPERATIONS = Object.freeze(["cache-read", "cache-write", "endpoint-request"]);

/** Operations whose subsegment must hold its own DynamoDB subsegment. */
export const DYNAMODB_OPERATIONS = Object.freeze(["cache-read", "cache-write"]);

/** Name of the subsegment that the AWS SDK instrumentation creates for a DynamoDB call. */
export const DYNAMODB_SUBSEGMENT_NAME = "DynamoDB";

/** Name of the handler subsegment that the test handler opens in T1 and T3. */
export const HANDLER_SUBSEGMENT_NAME = "## index.handler";

/** Host that the endpoint request of each `getData()` call reaches. It answers 200. */
export const ENDPOINT_HOST = "checkip.amazonaws.com";

/** Number of parallel `getData()` calls in each invocation. */
export const GET_DATA_CALLS = 2;

/**
 * Payload of an invocation: two parallel `getData()` calls, then a wait of 1.5 seconds, so
 * that two invocations do not start in the same second of the X-Ray sampling reservoir.
 */
export const PAYLOAD = Object.freeze({ getDataCalls: GET_DATA_CALLS, delayMs: 1500 });

/** Subsegments of each package operation that one sampled invocation must hold. */
export const EXPECTED_OPERATION_COUNTS = Object.freeze({ "cache-read": 2, "cache-write": 2, "endpoint-request": 2 });

/** Handler state when the Powertools Tracer is the only Powertools package installed. */
export const STATE_TRACER_ON = Object.freeze({ tracer: true, logger: false, metrics: false });

/** Handler state when the function is not opted in. */
export const STATE_ALL_OFF = Object.freeze({ tracer: false, logger: false, metrics: false });

/** Start-up line of an opted-in environment of this verification. */
export const STARTUP_LINE_TRACER_ON = "[PowertoolsInit] tracer=powertools-tracer logger=off metrics=off";

/**
 * One condition of the verification.
 *
 * @typedef {Object} ConditionDefinition
 * @property {string} id - "T1" to "T3"
 * @property {string} run - Value of `VERIFY_RUN`, for example "t1"
 * @property {string} title - Heading text in VERIFICATION.md
 * @property {string} anchor - Markdown anchor of the heading
 * @property {string} summary - Text of the "What it checks" cell of the Summary table
 * @property {boolean} required - True for every condition
 * @property {Object<string, string>} env - Variables besides the three that every condition sets
 * @property {"handler"|"facade"|null} expectedParent - Which segment must be the parent of every package subsegment. null when no package subsegment may exist
 * @property {boolean} handlerSubsegment - Whether the handler opens `## index.handler`
 * @property {number} invocations - Number of invocations
 * @property {"sequential"|"parallel"} mode - How the invocations are made
 * @property {Object} payload - Invocation payload
 * @property {{tracer: boolean, logger: boolean, metrics: boolean}} expectedState - Expected handler state
 * @property {string|null} startupLine - Expected `[PowertoolsInit]` line, or null when none may be written
 * @property {string[]} queries - Names of the Logs Insights queries the condition runs
 */

/** @type {ReadonlyArray<ConditionDefinition>} */
export const CONDITIONS = Object.freeze([
	{
		id: "T1",
		run: "t1",
		title: "T1. Parallel getData() calls under a handler subsegment",
		anchor: "t1-parallel-getdata-calls-under-a-handler-subsegment",
		summary: "Every `cache-read`, `cache-write` and `endpoint-request` subsegment of two parallel `getData()` calls is a child of the handler subsegment, and each `cache-read` and `cache-write` holds its own DynamoDB subsegment",
		required: true,
		env: { CACHE_DATA_POWERTOOLS: "true", VERIFY_HANDLER_SUBSEGMENT: "true" },
		expectedParent: "handler",
		handlerSubsegment: true,
		invocations: 2,
		mode: "sequential",
		payload: PAYLOAD,
		expectedState: STATE_TRACER_ON,
		startupLine: STARTUP_LINE_TRACER_ON,
		queries: ["S", "W", "R"]
	},
	{
		id: "T2",
		run: "t2",
		title: "T2. Parallel getData() calls with no handler subsegment",
		anchor: "t2-parallel-getdata-calls-with-no-handler-subsegment",
		summary: "The same, with no handler subsegment: every package subsegment is a child of the Lambda function segment",
		required: true,
		env: { CACHE_DATA_POWERTOOLS: "true", VERIFY_HANDLER_SUBSEGMENT: "false" },
		expectedParent: "facade",
		handlerSubsegment: false,
		invocations: 2,
		mode: "sequential",
		payload: PAYLOAD,
		expectedState: STATE_TRACER_ON,
		startupLine: STARTUP_LINE_TRACER_ON,
		queries: ["S", "W", "R"]
	},
	{
		id: "T3",
		run: "t3",
		title: "T3. Not opted in",
		anchor: "t3-not-opted-in",
		summary: "A function that is not opted in writes no start-up line and creates no `cache-read`, `cache-write` or `endpoint-request` subsegment",
		required: true,
		env: { VERIFY_HANDLER_SUBSEGMENT: "true" },
		expectedParent: null,
		handlerSubsegment: true,
		invocations: 2,
		mode: "sequential",
		payload: PAYLOAD,
		expectedState: STATE_ALL_OFF,
		startupLine: null,
		queries: ["S", "W", "R"]
	}
].map((definition) => Object.freeze({ ...definition, env: Object.freeze({ ...definition.env }), queries: Object.freeze([...definition.queries]) })));

/**
 * Find a condition by id.
 *
 * @param {string} id - "T1" to "T3"
 * @returns {ConditionDefinition} The condition
 * @throws {Error} When no condition has the id
 * @example
 * getCondition("T1").run; // "t1"
 */
export function getCondition(id) {
	const definition = CONDITIONS.find((item) => item.id === id);
	if (!definition) {
		throw new Error(`Unknown condition: ${String(id)}`);
	}
	return definition;
}

/**
 * The conditions to run. Every condition runs, so the options are not read.
 *
 * @param {Object} options - Parsed options
 * @returns {ReadonlyArray<ConditionDefinition>} T1 to T3
 * @example
 * selectConditions({}).map((c) => c.id); // ["T1", "T2", "T3"]
 */
export function selectConditions(options) {
	void options;
	return CONDITIONS;
}

/**
 * All Lambda environment variables of a condition.
 *
 * @param {ConditionDefinition} definition - The condition
 * @param {{runId: string}} context - The run id
 * @returns {Object<string, string>} Variables, set in one call so nothing carries over
 * @throws {Error} When the run id is not valid
 * @example
 * buildEnvironment(getCondition("T1"), { runId: "3fa9c01b" }).VERIFY_RUN; // "t1"
 */
export function buildEnvironment(definition, { runId }) {
	return {
		POWERTOOLS_SERVICE_NAME: serviceName(runId),
		VERIFY_RUN: definition.run,
		VERIFY_CACHE_NAME: cacheName(runId),
		...definition.env
	};
}

/**
 * The Logs Insights queries of a condition.
 *
 * @param {string} id - "T1" to "T3"
 * @returns {string[]} Query names
 * @throws {Error} When no condition has the id
 * @example
 * queryNames("T1"); // ["S", "W", "R"]
 */
export function queryNames(id) {
	return [...getCondition(id).queries];
}
