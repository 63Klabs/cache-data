/**
 * Pure evaluators of the tracer concurrency verification: the checks of T1 to T3, the
 * verdict and the fix check of the installed package.
 *
 * No AWS call, no process and no file read. The CLI collects the data and passes it in.
 *
 * @module scripts/lib/verify-tracer-concurrency/evaluators
 */
import { countFromRows } from "../verify-live/log-analysis.mjs";
import { CONDITIONS, EXPECTED_OPERATION_COUNTS, GET_DATA_CALLS, PACKAGE_OPERATIONS, getCondition } from "./conditions.mjs";
import { SEGMENT_ID_PATTERN, analyzeTrace, parseTraceHeader } from "./traces.mjs";

/**
 * Build the result of a condition.
 *
 * @param {string} id - Condition id
 * @param {Array<{id: string, pass: boolean, detail: string}>} checks - Checks
 * @param {string[]} [notes] - Notes for the report
 * @returns {{id: string, status: "Pass"|"Fail", checks: Array<Object>, notes: string[]}} Result. Pass only when there is at least one check and every check passed
 * @example
 * makeResult("T1", [{ id: "responses", pass: true, detail: "2 responses" }]).status; // "Pass"
 */
export function makeResult(id, checks, notes = []) {
	const status = checks.length > 0 && checks.every((item) => item.pass) ? "Pass" : "Fail";
	return { id, status, checks, notes };
}

function check(id, problems, okDetail) {
	return problems.length === 0 ? { id, pass: true, detail: okDetail } : { id, pass: false, detail: problems.join("; ") };
}

function sameState(actual, expected) {
	return actual !== null && typeof actual === "object"
		&& actual.tracer === expected.tracer && actual.logger === expected.logger && actual.metrics === expected.metrics;
}

/**
 * The invocations of a condition, with their trace header and trace nodes.
 *
 * @param {{responses?: Array<Object>, traces?: {nodes?: Object<string, Array<Object>>}}} collected - Collected data
 * @returns {Array<{index: number, response: Object, header: {root: string|null, parent: string|null, sampled: boolean|null}, nodes: Array<Object>|null}>} One entry per response, in invocation order
 * @example
 * invocationsOf({ responses: [], traces: { nodes: {} } }); // []
 */
export function invocationsOf(collected) {
	const nodesById = collected.traces?.nodes ?? {};
	return (collected.responses ?? []).map((response, i) => {
		const header = parseTraceHeader(response?.traceHeader);
		return { index: i + 1, response, header, nodes: header.root !== null && header.root in nodesById ? nodesById[header.root] : null };
	});
}

/**
 * The id that must be the parent of every package subsegment of an invocation.
 *
 * @param {import("./conditions.mjs").ConditionDefinition} definition - The condition
 * @param {{response: Object, header: {parent: string|null}}} invocation - One entry of `invocationsOf()`
 * @returns {string|null} The handler subsegment id (T1), the Lambda facade segment id from the trace header (T2), or null (T3)
 * @example
 * expectedParentId(getCondition("T2"), { response: {}, header: { parent: "53995c3f42cd8ad8" } }); // "53995c3f42cd8ad8"
 */
export function expectedParentId(definition, invocation) {
	if (definition.expectedParent === "handler") {
		return typeof invocation.response?.handlerSubsegmentId === "string" ? invocation.response.handlerSubsegmentId : null;
	}
	if (definition.expectedParent === "facade") {
		return invocation.header.parent;
	}
	return null;
}

/**
 * Names of the new log streams that hold the `START` line of one of the request ids.
 *
 * @param {Array<{name: string, events: Array<{message: string}>}>} streams - New log streams
 * @param {string[]} requestIds - Request ids of the condition's invocations
 * @returns {Set<string>} Stream names
 * @example
 * conditionStreamNames([{ name: "s1", events: [{ message: "START RequestId: r1 Version: $LATEST" }] }], ["r1"]); // Set { "s1" }
 */
export function conditionStreamNames(streams, requestIds) {
	const names = new Set();
	for (const stream of streams ?? []) {
		if ((stream.events ?? []).some((event) => requestIds.some((id) => typeof id === "string" && String(event.message).startsWith(`START RequestId: ${id}`)))) {
			names.add(stream.name);
		}
	}
	return names;
}

function rowsIn(rows, names) {
	return (rows ?? []).filter((row) => names.has(row["@logStream"]));
}

function checkResponses(definition, invocations) {
	const problems = [];
	if (invocations.length !== definition.invocations) {
		problems.push(`${invocations.length} responses (expected ${definition.invocations})`);
	}
	for (const { index, response, header } of invocations) {
		const label = `invocation ${index}`;
		if (!response || response.error) {
			problems.push(`${label}: ${response?.error ?? "no response"}`);
			continue;
		}
		if (response.run !== definition.run) {
			problems.push(`${label}: run ${response.run} (expected ${definition.run})`);
		}
		if (!sameState(response.state, definition.expectedState)) {
			problems.push(`${label}: state ${JSON.stringify(response.state)} (expected ${JSON.stringify(definition.expectedState)})`);
		}
		if (response.counts?.getData !== GET_DATA_CALLS || !Array.isArray(response.cacheStatuses) || response.cacheStatuses.length !== GET_DATA_CALLS) {
			problems.push(`${label}: ${response.counts?.getData ?? 0} getData() calls with ${response.cacheStatuses?.length ?? 0} statuses (expected ${GET_DATA_CALLS})`);
		}
		if (response.maxConcurrencySet !== false) {
			problems.push(`${label}: AWS_LAMBDA_MAX_CONCURRENCY is set (Lambda Managed Instances is out of scope)`);
		}
		if (response.useInMemoryCache !== false) {
			problems.push(`${label}: the in-memory cache is on`);
		}
		if (header.root === null) {
			problems.push(`${label}: no X-Ray trace id in _X_AMZN_TRACE_ID (is Active tracing on?)`);
		}
		if (definition.handlerSubsegment && !SEGMENT_ID_PATTERN.test(String(response.handlerSubsegmentId ?? ""))) {
			problems.push(`${label}: the handler did not open ${"`"}## index.handler${"`"}`);
		}
		if (!definition.handlerSubsegment && response.handlerSubsegmentId !== null) {
			problems.push(`${label}: the handler opened a handler subsegment (expected none)`);
		}
	}
	return check("responses", problems, `${invocations.length} responses with run ${definition.run}, state ${JSON.stringify(definition.expectedState)} and ${GET_DATA_CALLS} parallel getData() calls each`);
}

function checkLogsArrived(definition, collected, invocations, streamNames) {
	const problems = [];
	const reports = countFromRows(collected.queries?.R, "reports");
	if (reports < definition.invocations) {
		problems.push(`Query R counts ${reports} REPORT lines (expected at least ${definition.invocations})`);
	}
	const missing = invocations.filter(({ response }) => typeof response?.requestId === "string"
		&& !conditionStreamNames(collected.streams, [response.requestId]).size).map(({ index }) => `invocation ${index}`);
	if (missing.length > 0) {
		problems.push(`no new log stream holds the START line of ${missing.join(", ")}`);
	}
	return check("logs-arrived", problems, `${reports} REPORT lines; ${streamNames.size} new log stream(s) hold the invocations`);
}

function checkStartupLine(definition, collected, streamNames) {
	const rows = rowsIn(collected.queries?.S, streamNames);
	const messages = rows.map((row) => String(row["@message"] ?? ""));
	if (definition.startupLine === null) {
		return check("startup-line", messages.length === 0 ? [] : [`${messages.length} [PowertoolsInit] line(s) (expected none): ${messages.join(" | ")}`], "no [PowertoolsInit] line in the streams of the invocations");
	}
	const problems = [];
	if (messages.length === 0) {
		problems.push("no [PowertoolsInit] line in the streams of the invocations");
	}
	const wrong = messages.filter((message) => !message.includes(definition.startupLine));
	if (wrong.length > 0) {
		problems.push(`${wrong.length} line(s) other than ${"`"}${definition.startupLine}${"`"}: ${wrong.join(" | ")}`);
	}
	return check("startup-line", problems, `${messages.length} line(s), each ${"`"}${definition.startupLine}${"`"}`);
}

function checkNoWarnings(collected, streamNames) {
	const rows = rowsIn(collected.queries?.W, streamNames);
	return check("no-warnings", rows.length === 0 ? [] : [`${rows.length} tracing warning(s): ${rows.map((row) => row["@message"]).join(" | ")}`], "no tracing warning in the streams of the invocations");
}

function checkSampled(invocations) {
	const states = invocations.map(({ index, header }) => `invocation ${index}: ${header.sampled === true ? "sampled" : header.sampled === false ? "not sampled" : "unknown"}`);
	const sampled = invocations.filter(({ header }) => header.sampled === true && header.root !== null);
	return check("sampled", sampled.length > 0 ? [] : [`no invocation was sampled by X-Ray (${states.join(", ")}). Run the command again`], states.join(", "));
}

function checkTracesFound(sampled, collected) {
	const unprocessed = new Set(collected.traces?.unprocessed ?? []);
	const problems = sampled.filter(({ nodes }) => !nodes || nodes.length === 0)
		.map(({ index, header }) => `invocation ${index}: trace ${header.root} ${unprocessed.has(header.root) ? "was not processed by X-Ray" : "was not returned by X-Ray"}`);
	if (sampled.length === 0) {
		problems.push("no sampled trace to read");
	}
	return check("traces-found", problems, `${sampled.length} trace(s) read`);
}

/** Checks of every sampled trace, collected per check id. */
function checkTrees(definition, sampled) {
	const problems = { "operation-counts": [], parents: [], "dynamodb-inside": [], closed: [] };
	const withNodes = sampled.filter(({ nodes }) => nodes && nodes.length > 0);
	if (withNodes.length === 0) {
		for (const key of Object.keys(problems)) {
			problems[key].push("no sampled trace to check");
		}
	}
	for (const invocation of withNodes) {
		const label = `invocation ${invocation.index}`;
		const parentId = expectedParentId(definition, invocation);
		const analysis = analyzeTrace(invocation.nodes, parentId);
		for (const name of PACKAGE_OPERATIONS) {
			if (analysis.counts[name] !== EXPECTED_OPERATION_COUNTS[name]) {
				problems["operation-counts"].push(`${label}: ${analysis.counts[name]} ${name} (expected ${EXPECTED_OPERATION_COUNTS[name]})`);
			}
		}
		if (parentId === null) {
			problems.parents.push(`${label}: the expected parent id is unknown`);
		}
		for (const item of analysis.misparented) {
			problems.parents.push(`${label}: ${item.name} ${item.id} has parent ${item.parentName ?? "(not in trace)"} ${item.parentId ?? "(none)"} (expected ${parentId})`);
		}
		if (definition.expectedParent === "handler" && parentId !== null && !analysis.expectedParentFound) {
			problems.parents.push(`${label}: the handler subsegment ${parentId} is not in the trace`);
		}
		for (const item of analysis.missingDynamo) {
			problems["dynamodb-inside"].push(`${label}: ${item.name} ${item.id} holds no DynamoDB subsegment`);
		}
		for (const item of analysis.strayDynamo) {
			problems["dynamodb-inside"].push(item.ownerId === null
				? `${label}: DynamoDB subsegment ${item.id} (parent ${item.parentName ?? "(not in trace)"} ${item.parentId ?? "(none)"}) has no cache-read or cache-write ancestor`
				: `${label}: DynamoDB subsegment ${item.id} belongs to ${item.ownerName} ${item.ownerId}, not to a cache-read or cache-write`);
		}
		for (const item of analysis.unclosed) {
			problems.closed.push(`${label}: ${item.name} ${item.id} is not closed`);
		}
	}
	const where = definition.expectedParent === "handler" ? "the handler subsegment" : "the Lambda function segment";
	return [
		check("operation-counts", problems["operation-counts"], `each of ${withNodes.length} trace(s) holds 2 cache-read, 2 cache-write and 2 endpoint-request`),
		check("parents", problems.parents, `every package subsegment of ${withNodes.length} trace(s) is a child of ${where}`),
		check("dynamodb-inside", problems["dynamodb-inside"], "each cache-read and cache-write holds its own DynamoDB subsegment tree, and no DynamoDB subsegment is outside them"),
		check("closed", problems.closed, "every package subsegment is closed")
	];
}

function checkNoPackageSubsegments(sampled) {
	const withNodes = sampled.filter(({ nodes }) => nodes && nodes.length > 0);
	const problems = [];
	if (withNodes.length === 0) {
		problems.push("no sampled trace to check");
	}
	for (const invocation of withNodes) {
		const { counts } = analyzeTrace(invocation.nodes, null);
		const found = PACKAGE_OPERATIONS.filter((name) => counts[name] > 0).map((name) => `${counts[name]} ${name}`);
		if (found.length > 0) {
			problems.push(`invocation ${invocation.index}: ${found.join(", ")} (expected none)`);
		}
	}
	return check("no-package-subsegments", problems, `no cache-read, cache-write or endpoint-request subsegment in ${withNodes.length} trace(s)`);
}

/**
 * Evaluate one condition.
 *
 * @param {string} id - "T1" to "T3"
 * @param {{responses: Array<Object>, streams: Array<Object>, queries: Object<string, Array<Object>>, traces?: {nodes: Object<string, Array<Object>>, unprocessed: string[], timedOut?: boolean}}} collected - What the run collected
 * @returns {{id: string, status: "Pass"|"Fail", checks: Array<{id: string, pass: boolean, detail: string}>, notes: string[]}} Result
 * @throws {Error} When no condition has the id
 * @example
 * const result = evaluateCondition("T1", collected);
 * result.status; // "Pass"
 */
export function evaluateCondition(id, collected) {
	const definition = getCondition(id);
	const invocations = invocationsOf(collected);
	const requestIds = invocations.map(({ response }) => response?.requestId).filter((value) => typeof value === "string");
	const streamNames = conditionStreamNames(collected.streams, requestIds);
	const sampled = invocations.filter(({ header }) => header.sampled === true && header.root !== null);
	const checks = [
		checkResponses(definition, invocations),
		checkLogsArrived(definition, collected, invocations, streamNames),
		checkStartupLine(definition, collected, streamNames),
		checkNoWarnings(collected, streamNames),
		checkSampled(invocations),
		checkTracesFound(sampled, collected)
	];
	if (definition.expectedParent === null) {
		checks.push(checkNoPackageSubsegments(sampled));
	} else {
		checks.push(...checkTrees(definition, sampled));
	}
	const notes = [];
	if (collected.traces?.timedOut) {
		notes.push("X-Ray did not show complete traces within 5 minutes. The checks use what arrived");
	}
	const unsampled = invocations.filter(({ header }) => header.sampled === false).map(({ index }) => index);
	if (unsampled.length > 0 && sampled.length > 0) {
		notes.push(`invocation ${unsampled.join(", ")} was not sampled by X-Ray and is not checked against a trace`);
	}
	return makeResult(id, checks, notes);
}

/**
 * The exit code of a run: 0 when every condition passed.
 *
 * @param {Object<string, {status: string}>} results - Results by condition id
 * @param {Object} [options] - Parsed options, not used
 * @returns {0|1} Exit code
 * @example
 * exitCodeFor({ T1: { status: "Pass" }, T2: { status: "Pass" }, T3: { status: "Pass" } }); // 0
 */
export function exitCodeFor(results, options = {}) {
	void options;
	return CONDITIONS.every((definition) => results?.[definition.id]?.status === "Pass") ? 0 : 1;
}

/** What the fix check expects of the installed package. */
export const FIX_CHECK_EXPECTED = Object.freeze({
	captureOperationMethods: 3,
	cacheCallSites: 2,
	endpointCallSites: 1,
	setSegmentCodeLines: 0,
	xraySdkCopies: 1
});

const FIX_CHECK_LABELS = Object.freeze({
	captureOperationMethods: "captureOperation methods in TracingProvider.js",
	cacheCallSites: "runTracedOperation call sites in dao-cache.js",
	endpointCallSites: "runTracedOperation call sites in dao-endpoint.js",
	setSegmentCodeLines: "setSegment( code lines in TracingProvider.js",
	xraySdkCopies: "aws-xray-sdk-core copies in the deployment package"
});

/**
 * Number of lines that hold `needle` and are not comment lines (`//`, `/*`, `*`).
 *
 * @param {string} text - Source text
 * @param {string} needle - Text to find
 * @returns {number} Count of code lines
 * @example
 * countCodeLines("a.setSegment(x);\n * setSegment( in JSDoc", "setSegment("); // 1
 */
export function countCodeLines(text, needle) {
	return String(text).split("\n").filter((line) => {
		const trimmed = line.trim();
		return line.includes(needle) && !trimmed.startsWith("//") && !trimmed.startsWith("/*") && !trimmed.startsWith("*");
	}).length;
}

/**
 * Decide whether the installed package holds the tracer concurrency fix.
 *
 * @param {{captureOperationMethods: number, cacheCallSites: number, endpointCallSites: number, setSegmentCodeLines: number, xraySdkCopies: number}} values - Counts read from the installed package
 * @returns {{pass: boolean, failure: string|null, values: Object}} Verdict. `failure` names every count that differs
 * @example
 * evaluateFixCheck({ captureOperationMethods: 3, cacheCallSites: 2, endpointCallSites: 1, setSegmentCodeLines: 0, xraySdkCopies: 1 }).pass; // true
 */
export function evaluateFixCheck(values) {
	const differences = Object.entries(FIX_CHECK_EXPECTED)
		.filter(([key, expected]) => values?.[key] !== expected)
		.map(([key, expected]) => `${FIX_CHECK_LABELS[key]} ${values?.[key] ?? "unknown"} (expected ${expected})`);
	if (differences.length === 0) {
		return { pass: true, failure: null, values: { ...values } };
	}
	return {
		pass: false,
		failure: `The installed package does not hold the tracer concurrency fix, or the deployment package is not usable: ${differences.join("; ")}. Nothing was created`,
		values: { ...values }
	};
}
