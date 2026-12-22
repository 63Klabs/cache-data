/**
 * Pass or fail evaluation of the live-function conditions C1 to C6.
 *
 * Every function here is pure: it takes the data that the runner collected and
 * returns checks. No AWS call, no process, no file. The conditions and their
 * pass rules are those of VERIFICATION.md.
 *
 * Collected data:
 *
 * ```text
 * {
 *   responses: [{ run, mode, initType, state, endpointStatus, requestId } | { error }],
 *   streams:   [{ name, events: [{ timestamp, message }] }],   // streams created since the condition started
 *   queries:   { A, B, C, D, R },                              // arrays of row objects from Logs Insights
 *   metrics:   { lambdaInit, endpointRequest }                 // arrays of get-metric-statistics data points (C3)
 * }
 * ```
 *
 * @module scripts/lib/verify-coldstart/evaluators
 */

import { CONDITIONS, SERVICE_NAME, STATE_ALL_OFF, STATE_METRICS_ON, getCondition } from "./conditions.mjs";
import { analyzeStream, countFromRows, isEmptyCell, toNumber } from "../verify-live/log-analysis.mjs";

/**
 * Result of one check.
 *
 * @typedef {Object} Check
 * @property {string} id - Check id, for example "responses"
 * @property {boolean} pass - True when the check passed
 * @property {string} detail - What was found
 */

/**
 * Result of one condition.
 *
 * @typedef {Object} ConditionResult
 * @property {string} id - "C1" to "C6"
 * @property {"Pass"|"Fail"} status - Pass only when every check passed
 * @property {Check[]} checks - The checks
 * @property {string[]} notes - Facts to record that are not failures
 */

const STARTUP_ON = "tracer=none logger=off metrics=on";

/**
 * Build a condition result.
 *
 * @param {string} id - Condition id
 * @param {Check[]} checks - The checks
 * @param {string[]} [notes] - Notes
 * @returns {ConditionResult} The result
 * @example
 * makeResult("C1", [{ id: "x", pass: true, detail: "ok" }]).status; // "Pass"
 */
export function makeResult(id, checks, notes = []) {
	const status = checks.length > 0 && checks.every((check) => check.pass) ? "Pass" : "Fail";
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
 * Check the handler responses of a condition.
 *
 * @param {Array<Object>} responses - Parsed handler results, or `{ error }` entries
 * @param {Object} expected - Expectations
 * @param {string} expected.run - Expected `run` value
 * @param {number} expected.count - Expected number of responses
 * @param {string[]} [expected.initTypes] - Allowed `initType` values
 * @param {{tracer: boolean, logger: boolean, metrics: boolean}} expected.state - Expected state
 * @param {number} [expected.endpointStatus] - Expected `endpointStatus`
 * @param {boolean} [expected.distinctRequestIds] - Require different request ids
 * @param {string} [expected.requireInitType] - At least one response must have this `initType`
 * @returns {Check} The check
 * @example
 * checkResponses([], { run: "c1", count: 5, state: { tracer: false, logger: false, metrics: true } }).pass; // false
 */
export function checkResponses(responses, expected) {
	const problems = [];
	const list = Array.isArray(responses) ? responses : [];
	if (list.length !== expected.count) {
		problems.push(`expected ${expected.count} responses, found ${list.length}`);
	}
	list.forEach((response, index) => {
		const label = `response ${index + 1}`;
		if (!response || response.error) {
			problems.push(`${label} failed: ${response?.error ?? "no response"}`);
			return;
		}
		if (response.run !== expected.run) {
			problems.push(`${label} has run ${JSON.stringify(response.run)}, expected ${JSON.stringify(expected.run)}`);
		}
		if (expected.initTypes && !expected.initTypes.includes(response.initType)) {
			problems.push(`${label} has initType ${JSON.stringify(response.initType)}, expected ${expected.initTypes.join(" or ")}`);
		}
		if (!sameState(response.state, expected.state)) {
			problems.push(`${label} has state ${JSON.stringify(response.state)}, expected ${JSON.stringify(expected.state)}`);
		}
		if (expected.endpointStatus !== undefined && response.endpointStatus !== expected.endpointStatus) {
			problems.push(`${label} has endpointStatus ${JSON.stringify(response.endpointStatus)}, expected ${expected.endpointStatus}`);
		}
	});
	if (expected.requireInitType && !list.some((response) => response?.initType === expected.requireInitType)) {
		problems.push(`no invocation ran with initType ${expected.requireInitType}, so the check is inconclusive`);
	}
	if (expected.distinctRequestIds) {
		const ids = list.map((response) => response?.requestId).filter((id) => typeof id === "string");
		if (new Set(ids).size !== list.length) {
			problems.push(`expected ${list.length} different requestId values, found ${new Set(ids).size}`);
		}
	}
	return check("responses", problems, `${list.length} responses as expected`);
}

/**
 * Check the order of Init lines in every new log stream (C1).
 *
 * Each stream must have `INIT_START`, then the start-up line, then exactly one
 * `ColdStart` EMF line with `operation` `lambda-init`, then the first `START RequestId:`.
 *
 * @param {Array<import("../verify-live/log-analysis.mjs").StreamAnalysis>} analyses - Stream analyses
 * @returns {Check} The check
 * @example
 * checkInitOrder([]).pass; // false
 */
export function checkInitOrder(analyses) {
	const problems = [];
	if (analyses.length === 0) {
		problems.push("no new log stream found");
	}
	for (const a of analyses) {
		const prefix = `stream ${a.name}`;
		if (a.initStartIndex === -1) { problems.push(`${prefix}: no INIT_START line`); }
		if (a.startIndex === -1) { problems.push(`${prefix}: no START RequestId line`); }
		const startUp = a.startUpLines[0];
		if (!startUp) {
			problems.push(`${prefix}: missing start-up line`);
		} else if (`tracer=${startUp.tracer} logger=${startUp.logger} metrics=${startUp.metrics}` !== STARTUP_ON) {
			problems.push(`${prefix}: start-up line is tracer=${startUp.tracer} logger=${startUp.logger} metrics=${startUp.metrics}`);
		}
		if (a.coldStartLines.length === 0) {
			problems.push(`${prefix}: no ColdStart line`);
		} else if (a.coldStartLines.length > 1) {
			problems.push(`${prefix}: ${a.coldStartLines.length} ColdStart lines, expected 1`);
		}
		const cold = a.coldStartLines[0];
		if (cold) {
			if (cold.doc.operation !== "lambda-init") {
				problems.push(`${prefix}: ColdStart line has operation ${JSON.stringify(cold.doc.operation)}, expected "lambda-init"`);
			}
			if (cold.doc.ColdStart !== 1) {
				problems.push(`${prefix}: ColdStart value is ${JSON.stringify(cold.doc.ColdStart)}, expected 1`);
			}
			if (cold.doc.service !== SERVICE_NAME) {
				problems.push(`${prefix}: ColdStart line has service ${JSON.stringify(cold.doc.service)}, expected ${JSON.stringify(SERVICE_NAME)}`);
			}
			if (a.initStartIndex !== -1 && startUp && !(a.initStartIndex < startUp.index)) {
				problems.push(`${prefix}: start-up line is not after INIT_START`);
			}
			if (startUp && !(startUp.index < cold.index)) {
				problems.push(`${prefix}: ColdStart line is not after the start-up line`);
			}
			if (a.startIndex !== -1 && !(cold.index < a.startIndex)) {
				problems.push(`${prefix}: ColdStart line is not before the first START RequestId`);
			}
		}
	}
	return check("init-order", problems, `${analyses.length} stream(s): INIT_START, start-up line, one ColdStart line, then START`);
}

/**
 * Check that no `ColdStart` line follows a `START RequestId:` line.
 *
 * @param {Array<import("../verify-live/log-analysis.mjs").StreamAnalysis>} analyses - Stream analyses
 * @returns {Check} The check
 * @example
 * checkNoColdStartAfterStart([]).pass; // true
 */
export function checkNoColdStartAfterStart(analyses) {
	const problems = [];
	for (const a of analyses) {
		if (a.startIndex === -1) {
			continue;
		}
		const late = a.coldStartLines.filter((line) => line.index > a.startIndex);
		if (late.length > 0) {
			problems.push(`stream ${a.name}: ${late.length} ColdStart line(s) after START RequestId`);
		}
	}
	return check("no-coldstart-after-start", problems, "no ColdStart line after a START RequestId line");
}

/**
 * Check Query A against Query B.
 *
 * Query A must have as many rows as Query B's `newEnvironments`, at least one, and
 * every row must have `operation` `lambda-init` and `ColdStart` 1.
 *
 * @param {Object} queries - Collected Insights rows
 * @param {Object} [options] - Options
 * @param {boolean} [options.distinctStreams] - Require one row per `@logStream`
 * @returns {Check} The check
 * @example
 * checkQueryAB({ A: [], B: [] }).pass; // false
 */
export function checkQueryAB(queries, options = {}) {
	const problems = [];
	const rowsA = queries.A ?? [];
	const environments = countFromRows(queries.B ?? [], "newEnvironments");
	if (rowsA.length === 0) {
		problems.push("Query A returned no ColdStart row");
	}
	if (rowsA.length !== environments) {
		problems.push(`Query A has ${rowsA.length} row(s) but Query B newEnvironments is ${environments}`);
	}
	for (const row of rowsA) {
		if (row.operation !== "lambda-init") {
			problems.push(`Query A row in ${row["@logStream"] ?? "?"} has operation ${JSON.stringify(row.operation)}, expected "lambda-init"`);
		}
		if (toNumber(row.ColdStart) !== 1) {
			problems.push(`Query A row in ${row["@logStream"] ?? "?"} has ColdStart ${JSON.stringify(row.ColdStart)}, expected 1`);
		}
	}
	if (options.distinctStreams) {
		const names = rowsA.map((row) => row["@logStream"]);
		if (new Set(names).size !== names.length) {
			problems.push("a log stream appears in more than one Query A row");
		}
	}
	return check("query-a-b", problems, `Query A has ${rowsA.length} row(s) = Query B newEnvironments ${environments}, all lambda-init with ColdStart 1`);
}

function checkLogsArrived(analyses, queries, invocations) {
	const reports = analyses.reduce((sum, a) => sum + a.reportCount, 0);
	const insightsReports = countFromRows(queries.R ?? [], "reports");
	const problems = [];
	if (reports < invocations) {
		problems.push(`log streams hold ${reports} REPORT line(s), expected at least ${invocations}`);
	}
	if (insightsReports < invocations) {
		problems.push(`Logs Insights counts ${insightsReports} REPORT line(s), expected at least ${invocations}`);
	}
	return check("logs-arrived", problems, `${invocations} or more REPORT lines found in streams and in Logs Insights`);
}

function checkStartUpLine(analyses, expectedMetrics) {
	const problems = [];
	if (analyses.length === 0) {
		problems.push("no log stream to check");
	}
	for (const a of analyses) {
		const line = a.startUpLines[0];
		if (!line) {
			problems.push(`stream ${a.name}: missing start-up line`);
			continue;
		}
		if (line.tracer !== "none" || line.logger !== "off" || line.metrics !== expectedMetrics) {
			problems.push(`stream ${a.name}: start-up line is tracer=${line.tracer} logger=${line.logger} metrics=${line.metrics}, expected metrics=${expectedMetrics}`);
		}
		if (a.startIndex !== -1 && line.index > a.startIndex) {
			problems.push(`stream ${a.name}: start-up line comes after the first START RequestId`);
		}
		if (a.initStartIndex !== -1 && line.index < a.initStartIndex) {
			problems.push(`stream ${a.name}: start-up line comes before INIT_START`);
		}
	}
	return check("start-up-line", problems, `${analyses.length} stream(s) have the start-up line with metrics=${expectedMetrics} in the Init lines`);
}

function checkNoEmf(analyses, queries) {
	const problems = [];
	const rowsD = queries.D ?? [];
	if (rowsD.length > 0) {
		problems.push(`Query D returned ${rowsD.length} EMF row(s), expected none`);
	}
	for (const a of analyses) {
		if (a.emfLines.length > 0) {
			problems.push(`stream ${a.name}: ${a.emfLines.length} EMF line(s), expected none`);
		}
	}
	return check("no-emf", problems, "Query D has no row and no stream has an EMF line");
}

/**
 * Evaluate C1: Metrics on, handler uses no cache-data operation.
 *
 * @param {Object} collected - Collected data
 * @returns {ConditionResult} The result
 * @example
 * evaluateC1({ responses: [], streams: [], queries: { A: [], B: [] } }).status; // "Fail"
 */
export function evaluateC1(collected) {
	const analyses = collected.streams.map(analyzeStream);
	const definition = getCondition("C1");
	return makeResult("C1", [
		checkResponses(collected.responses, { run: definition.run, count: definition.invocations, initTypes: ["on-demand"], state: STATE_METRICS_ON }),
		checkInitOrder(analyses),
		checkQueryAB(collected.queries),
		checkNoColdStartAfterStart(analyses)
	]);
}

/**
 * Evaluate C2: Metrics on, handler calls an endpoint.
 *
 * @param {Object} collected - Collected data
 * @returns {ConditionResult} The result
 * @example
 * evaluateC2({ responses: [], streams: [], queries: { A: [], B: [], C: [] } }).status; // "Fail"
 */
export function evaluateC2(collected) {
	const analyses = collected.streams.map(analyzeStream);
	const definition = getCondition("C2");
	const rowsC = collected.queries.C ?? [];
	const problemsC = [];
	if (rowsC.length !== definition.invocations) {
		problemsC.push(`Query C has ${rowsC.length} row(s), expected ${definition.invocations}`);
	}
	for (const row of rowsC) {
		if (isEmptyCell(row.EndpointLatency)) {
			problemsC.push(`Query C row in ${row["@logStream"] ?? "?"} has no EndpointLatency`);
		}
		if (!isEmptyCell(row.ColdStart)) {
			problemsC.push(`Query C row in ${row["@logStream"] ?? "?"} has ColdStart ${JSON.stringify(row.ColdStart)}, expected empty`);
		}
	}
	return makeResult("C2", [
		checkResponses(collected.responses, { run: definition.run, count: definition.invocations, initTypes: ["on-demand"], state: STATE_METRICS_ON, endpointStatus: 200 }),
		checkQueryAB(collected.queries),
		check("query-c", problemsC, `Query C has ${rowsC.length} row(s), each with EndpointLatency and an empty ColdStart`),
		checkNoColdStartAfterStart(analyses)
	]);
}

/**
 * Evaluate C3: several new environments at once.
 *
 * @param {Object} collected - Collected data, with `metrics.lambdaInit` and `metrics.endpointRequest`
 * @returns {ConditionResult} The result
 * @example
 * evaluateC3({ responses: [], streams: [], queries: { A: [], B: [] }, metrics: { lambdaInit: [], endpointRequest: [] } }).status; // "Fail"
 */
export function evaluateC3(collected) {
	const analyses = collected.streams.map(analyzeStream);
	const definition = getCondition("C3");
	const environments = countFromRows(collected.queries.B ?? [], "newEnvironments");
	const lambdaInit = collected.metrics?.lambdaInit ?? [];
	const endpointRequest = collected.metrics?.endpointRequest ?? [];
	const sum = lambdaInit.reduce((total, point) => total + (Number(point.Sum) || 0), 0);
	const metricProblems = [];
	if (sum !== environments) {
		metricProblems.push(`ColdStart Sum for operation=lambda-init is ${sum}, Query B newEnvironments is ${environments}`);
	}
	const oldProblems = endpointRequest.length > 0 ? [`${endpointRequest.length} data point(s) for operation=endpoint-request, expected none`] : [];
	const notes = [`${environments} new environment(s) started for ${definition.invocations} concurrent invocations`];
	return makeResult("C3", [
		checkResponses(collected.responses, { run: definition.run, count: definition.invocations, state: STATE_METRICS_ON, distinctRequestIds: true }),
		checkQueryAB(collected.queries, { distinctStreams: true }),
		check("metric-sum", metricProblems, `ColdStart Sum ${sum} = newEnvironments ${environments}`),
		check("no-endpoint-request-metric", oldProblems, "no ColdStart data point with operation=endpoint-request"),
		checkNoColdStartAfterStart(analyses)
	], notes);
}

/**
 * Evaluate C4: opted in, with metrics turned off.
 *
 * @param {Object} collected - Collected data
 * @returns {ConditionResult} The result
 * @example
 * evaluateC4({ responses: [], streams: [], queries: { D: [], R: [] } }).status; // "Fail"
 */
export function evaluateC4(collected) {
	const analyses = collected.streams.map(analyzeStream);
	const definition = getCondition("C4");
	return makeResult("C4", [
		checkResponses(collected.responses, { run: definition.run, count: definition.invocations, initTypes: ["on-demand"], state: STATE_ALL_OFF }),
		checkLogsArrived(analyses, collected.queries, definition.invocations),
		checkStartUpLine(analyses, "off"),
		checkNoEmf(analyses, collected.queries)
	]);
}

/**
 * Evaluate C5: not opted in.
 *
 * @param {Object} collected - Collected data
 * @returns {ConditionResult} The result
 * @example
 * evaluateC5({ responses: [], streams: [], queries: { D: [], R: [] } }).status; // "Fail"
 */
export function evaluateC5(collected) {
	const analyses = collected.streams.map(analyzeStream);
	const definition = getCondition("C5");
	const lineProblems = [];
	for (const a of analyses) {
		if (a.powertoolsLineIndexes.length > 0) {
			lineProblems.push(`stream ${a.name}: ${a.powertoolsLineIndexes.length} [PowertoolsInit] line(s), expected none`);
		}
	}
	return makeResult("C5", [
		checkResponses(collected.responses, { run: definition.run, count: definition.invocations, initTypes: ["on-demand"], state: STATE_ALL_OFF }),
		checkLogsArrived(analyses, collected.queries, definition.invocations),
		check("no-start-up-line", lineProblems, "no [PowertoolsInit] line in any new stream"),
		checkNoEmf(analyses, collected.queries)
	]);
}

/**
 * Evaluate C6: provisioned concurrency.
 *
 * An invocation that Lambda ran on an on-demand environment is noted and does not fail
 * the condition. At least one invocation must have run on provisioned concurrency.
 *
 * @param {Object} collected - Collected data
 * @returns {ConditionResult} The result
 * @example
 * evaluateC6({ responses: [], streams: [], queries: { A: [], R: [] } }).status; // "Fail"
 */
export function evaluateC6(collected) {
	const analyses = collected.streams.map(analyzeStream);
	const definition = getCondition("C6");
	const responses = Array.isArray(collected.responses) ? collected.responses : [];
	const provisioned = responses.filter((response) => response && response.initType === "provisioned-concurrency");
	const fallback = responses.filter((response) => response && response.initType === "on-demand");
	const notes = [];
	if (fallback.length > 0) {
		notes.push(`${fallback.length} invocation(s) ran on an on-demand environment (initType on-demand). Those environments may have a ColdStart line. Not counted as a failure`);
	}

	const responseCheck = checkResponses(responses, {
		run: definition.run,
		count: definition.invocations,
		initTypes: ["provisioned-concurrency", "on-demand"],
		state: STATE_METRICS_ON,
		requireInitType: "provisioned-concurrency"
	});

	const provisionedIds = new Set(provisioned.map((response) => response.requestId));
	const provisionedStreams = analyses.filter((a) => a.requestIds.some((id) => provisionedIds.has(id)));
	const streamProblems = provisionedStreams.length === 0 ? ["no log stream holds the START line of a provisioned-concurrency invocation"] : [];
	const coldProblems = [];
	for (const a of provisionedStreams) {
		if (a.coldStartLines.length > 0) {
			coldProblems.push(`stream ${a.name}: ${a.coldStartLines.length} ColdStart line(s), expected none`);
		}
	}
	const names = new Set(provisionedStreams.map((a) => a.name));
	for (const row of collected.queries.A ?? []) {
		if (names.has(row["@logStream"])) {
			coldProblems.push(`Query A has a row from provisioned-concurrency stream ${row["@logStream"]}`);
		}
	}
	const startUp = checkStartUpLine(provisionedStreams, "on");
	if (streamProblems.length > 0) {
		startUp.pass = false;
		startUp.detail = streamProblems.join("; ");
	}
	return makeResult("C6", [
		responseCheck,
		startUp,
		check("no-coldstart", coldProblems, "no ColdStart line and no Query A row from a provisioned-concurrency stream")
	], notes);
}

/**
 * Evaluate a condition by id.
 *
 * @param {string} id - "C1" to "C6"
 * @param {Object} collected - Collected data
 * @returns {ConditionResult} The result
 * @throws {Error} When the id is unknown
 * @example
 * evaluateCondition("C5", { responses: [], streams: [], queries: { D: [], R: [] } }).id; // "C5"
 */
export function evaluateCondition(id, collected) {
	const evaluators = { C1: evaluateC1, C2: evaluateC2, C3: evaluateC3, C4: evaluateC4, C5: evaluateC5, C6: evaluateC6 };
	if (!evaluators[id]) {
		throw new Error(`Unknown condition: ${id}`);
	}
	return evaluators[id](collected);
}

/**
 * Exit code for the verdict: 0 when every required condition passed, otherwise 1.
 *
 * C1 to C5 always count. A missing result counts as a failure. C6 counts only
 * when `withC6` is true.
 *
 * @param {Object<string, ConditionResult>} results - Results by condition id
 * @param {{withC6: boolean}} options - Parsed options
 * @returns {0|1} The exit code
 * @example
 * exitCodeFor({}, { withC6: false }); // 1
 */
export function exitCodeFor(results, options) {
	for (const definition of CONDITIONS) {
		if (!definition.required && !options.withC6) {
			continue;
		}
		if (results[definition.id]?.status !== "Pass") {
			return 1;
		}
	}
	return 0;
}
