/**
 * Pass or fail evaluation of the live-function conditions M1 to M6, and of the fix check.
 *
 * Every function here is pure: it takes the data that the runner collected and returns
 * checks. No AWS call, no process, no file (Requirement 13.18). The conditions and their
 * pass rules are those of VERIFICATION.md.
 *
 * Collected data:
 *
 * ```text
 * {
 *   service:   "cachedata-verify-metrics-<runId>-m1",           // POWERTOOLS_SERVICE_NAME of the condition (or runId, from which it is derived)
 *   responses: [{ run, flushMode, flushed, invocationInEnvironment, initType, maxConcurrencySet,
 *                 state, useInMemoryCache, counts, endpointStatuses, requestId } | { error }],
 *   streams:   [{ name, events: [{ timestamp, message }] }],     // streams created since the condition started. Only those that hold
 *                                                                // one of the responses' invocations are checked (selectConditionStreams)
 *   queries:   { A, B, D, R, W },                                // arrays of row objects from Logs Insights
 *   metrics:   { "<operation>/<metric>": [data point, ...] }     // get-metric-statistics data points (M1 to M4)
 * }
 * ```
 *
 * @module scripts/lib/verify-metrics-batching/evaluators
 */

import { analyzeStream, countFromRows, valueCount } from "../verify-live/log-analysis.mjs";
import {
	BATCHED_OPERATIONS,
	COLDSTART_PAIR,
	CONDITIONS,
	EXPECTED_COUNTS,
	LATENCY_METRIC,
	METRICS_BY_OPERATION,
	OPERATIONS,
	getCondition,
	metricKey
} from "./conditions.mjs";
import {
	addCounts, attributeInvocations, expectedCounts, groupByStream, rowsInStreams, selectConditionStreams, summarizeDocs, usableResponses
} from "./invocations.mjs";
import { expectedStatistics, metricValues, statisticsMismatches, summarizeDatapoints } from "./metrics.mjs";
import { isValidRunId, serviceName } from "./options.mjs";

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
 * @property {string} id - "M1" to "M6"
 * @property {"Pass"|"Fail"} status - Pass only when every check passed
 * @property {Check[]} checks - The checks
 * @property {string[]} notes - Facts to record that are not failures
 */

/** The warning that Powertools logs when a flush has nothing to publish. */
export const EMPTY_STORE_WARNING = "No application metrics to publish";

/** The start-up line of a function with metrics on and nothing else. */
const STARTUP_ON = "tracer=none logger=off metrics=on";

/**
 * Build a condition result.
 *
 * @param {string} id - Condition id
 * @param {Check[]} checks - The checks
 * @param {string[]} [notes] - Notes
 * @returns {ConditionResult} The result
 * @example
 * makeResult("M1", [{ id: "x", pass: true, detail: "ok" }]).status; // "Pass"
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

function labelOf(attribution) {
	return `invocation ${attribution.response?.invocationInEnvironment ?? "?"} (request ${attribution.requestId ?? "?"})`;
}

/**
 * Check the handler responses of a condition (check `responses`).
 *
 * @param {Array<Object>} responses - Parsed handler results, or `{ error }` entries
 * @param {Object} expected - Expectations
 * @param {string} expected.run - Expected `run` value
 * @param {string} expected.flushMode - Expected `flushMode` value
 * @param {number} expected.count - Expected number of responses
 * @param {{tracer: boolean, logger: boolean, metrics: boolean}} expected.state - Expected state
 * @param {boolean} [expected.flushed] - Expected `flushed` value of every response
 * @param {string[]} [expected.initTypes] - Allowed `initType` values
 * @param {boolean} [expected.distinctRequestIds] - Require different request ids
 * @returns {Check} The check
 * @example
 * checkResponses([], { run: "m1", flushMode: "always", count: 4, state: { tracer: false, logger: false, metrics: true } }).pass; // false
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
		if (response.flushMode !== expected.flushMode) {
			problems.push(`${label} has flushMode ${JSON.stringify(response.flushMode)}, expected ${JSON.stringify(expected.flushMode)}`);
		}
		if (expected.flushed !== undefined && response.flushed !== expected.flushed) {
			problems.push(`${label} has flushed ${JSON.stringify(response.flushed)}, expected ${expected.flushed}`);
		}
		if (expected.initTypes && !expected.initTypes.includes(response.initType)) {
			problems.push(`${label} has initType ${JSON.stringify(response.initType)}, expected ${expected.initTypes.join(" or ")}`);
		}
		if (!sameState(response.state, expected.state)) {
			problems.push(`${label} has state ${JSON.stringify(response.state)}, expected ${JSON.stringify(expected.state)}`);
		}
		if (response.useInMemoryCache !== false) {
			problems.push(`${label} has useInMemoryCache ${JSON.stringify(response.useInMemoryCache)}, expected false`);
		}
		if (response.maxConcurrencySet !== false) {
			problems.push(`${label} has maxConcurrencySet ${JSON.stringify(response.maxConcurrencySet)}, expected false`);
		}
		for (const [name, value] of Object.entries(EXPECTED_COUNTS)) {
			if (response.counts?.[name] !== value) {
				problems.push(`${label} has counts.${name} ${JSON.stringify(response.counts?.[name])}, expected ${value}`);
			}
		}
	});
	if (expected.distinctRequestIds) {
		const ids = list.map((response) => response?.requestId).filter((id) => typeof id === "string");
		if (new Set(ids).size !== list.length) {
			problems.push(`expected ${list.length} different requestId values, found ${new Set(ids).size}`);
		}
	}
	return check("responses", problems, `${list.length} responses as expected`);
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

function checkInvocationsFound(attributions) {
	const problems = [];
	for (const a of attributions) {
		if (!a.response || a.response.error) {
			problems.push(`response ${a.index + 1} has no request id (${a.response?.error ?? "no response"})`);
		} else if (!a.found) {
			problems.push(`request ${a.requestId ?? "?"} has no START line in a new stream`);
		} else if (!a.hasReport) {
			problems.push(`request ${a.requestId} has no REPORT line in stream ${a.stream}`);
		}
	}
	return check("invocations-found", problems, `${attributions.length} invocation(s) have a START and a REPORT line in one new stream`);
}

/** Problems of an invocation that must have written one document per record call. */
function immediateProblems(attribution) {
	const label = labelOf(attribution);
	const expected = expectedCounts(attribution.response);
	const summary = summarizeDocs(attribution.docs);
	const problems = [];
	const wanted = { "cache-read": expected.cacheReads, "cache-write": expected.cacheWrites, "endpoint-request": expected.endpointCalls };
	for (const operation of BATCHED_OPERATIONS) {
		if (summary[operation].documents !== wanted[operation]) {
			problems.push(`${label}: ${summary[operation].documents} ${operation} documents, expected ${wanted[operation]} (one per record call)`);
		}
	}
	const multiValued = new Set();
	for (const { doc } of attribution.docs) {
		if (!BATCHED_OPERATIONS.includes(doc?.operation)) {
			continue;
		}
		const names = METRICS_BY_OPERATION[doc.operation];
		if (valueCount(doc, LATENCY_METRIC[doc.operation]) !== 1 || names.some((name) => valueCount(doc, name) > 1)) {
			multiValued.add(doc.operation);
		}
	}
	for (const operation of multiValued) {
		problems.push(`${label}: a ${operation} document does not hold single values, as a record call before the first flush must write`);
	}
	return problems;
}

/** Problems of an invocation that must have written one document per operation, with the given value counts. */
function batchedProblems(attribution, expected) {
	const label = labelOf(attribution);
	const summary = summarizeDocs(attribution.docs);
	const problems = [];
	for (const operation of BATCHED_OPERATIONS) {
		if (summary[operation].documents !== 1) {
			problems.push(`${label}: ${summary[operation].documents} ${operation} documents, expected 1`);
		}
	}
	const values = (operation, metric) => summary[operation].values[metric];
	const compare = (operation, metric, actual, wanted) => {
		if (summary[operation].documents === 1 && actual !== wanted) {
			problems.push(`${label}: ${operation} document holds ${actual} ${metric} value(s), expected ${wanted}`);
		}
	};
	compare("cache-read", "CacheMiss and CacheHit", values("cache-read", "CacheMiss") + values("cache-read", "CacheHit"), expected.cacheReads);
	compare("cache-read", "ReadLatency", values("cache-read", "ReadLatency"), expected.cacheReads);
	compare("cache-write", "WriteLatency", values("cache-write", "WriteLatency"), expected.cacheWrites);
	compare("endpoint-request", "EndpointLatency", values("endpoint-request", "EndpointLatency"), expected.endpointCalls);
	compare("endpoint-request", "EndpointError", values("endpoint-request", "EndpointError"), expected.endpointErrors);
	return problems;
}

function checkImmediate(id, attributions, select, noneProblem, okDetail) {
	const chosen = attributions.filter((a) => a.response && !a.response.error && select(a));
	const problems = chosen.length === 0 ? [noneProblem] : [];
	for (const a of chosen) {
		problems.push(...immediateProblems(a));
	}
	return check(id, problems, okDetail);
}

function checkBatchedLater(attributions) {
	const chosen = attributions.filter((a) => a.response && !a.response.error && a.response.invocationInEnvironment > 1);
	const problems = chosen.length === 0
		? ["no invocation ran after the first in its environment, so batching was not exercised; run again"]
		: [];
	for (const a of chosen) {
		problems.push(...batchedProblems(a, expectedCounts(a.response)));
	}
	return check("batched-later", problems, `${chosen.length} later invocation(s) wrote one document per operation with the expected value counts`);
}

function checkSkippedWritesNothing(attributions) {
	const skipped = attributions.filter((a) => a.response && !a.response.error && a.response.flushed === false);
	const problems = skipped.length === 0 ? ["no invocation skipped the flush (no response has flushed false)"] : [];
	for (const a of skipped) {
		if (a.docs.length > 0) {
			problems.push(`${labelOf(a)}: skipped the flush but wrote ${a.docs.length} EMF document(s)`);
		}
	}
	return check("skipped-writes-nothing", problems, `${skipped.length} skipped invocation(s) wrote no EMF document`);
}

function checkCarriedOver(attributions) {
	const problems = [];
	const skipped = attributions.filter((a) => a.response && !a.response.error && a.response.flushed === false);
	if (skipped.length === 0) {
		problems.push("no invocation skipped the flush (no response has flushed false)");
	}
	for (const a of skipped) {
		if (!a.found) {
			problems.push(`${labelOf(a)}: not found in any new stream`);
		}
	}
	for (const [stream, list] of groupByStream(attributions)) {
		let carry = null;
		let carriedFrom = null;
		for (const a of list) {
			if (!a.response || a.response.error) {
				continue;
			}
			const own = expectedCounts(a.response);
			if (a.response.flushed === false) {
				carry = carry === null ? own : addCounts(carry, own);
				carriedFrom = carriedFrom ?? a;
				continue;
			}
			if (carry !== null) {
				problems.push(...batchedProblems(a, addCounts(own, carry)));
				carry = null;
				carriedFrom = null;
			}
		}
		if (carry !== null) {
			problems.push(`${labelOf(carriedFrom)} in stream ${stream}: the skipped invocation had no later invocation in its environment; run again`);
		}
	}
	return check("carried-over", problems, `${skipped.length} skipped invocation(s): the next flush in the same stream holds their values`);
}

function checkEndpointError(analyses, responses) {
	const expected = usableResponses(responses).reduce((sum, response) => sum + expectedCounts(response).endpointErrors, 0);
	if (expected === 0) {
		return { id: "endpoint-error", pass: false, detail: "no endpoint status of 400 or more was received, so EndpointError was not checked" };
	}
	let actual = 0;
	for (const a of analyses) {
		for (const { doc } of a.emfLines) {
			if (doc.operation === "endpoint-request") {
				actual += metricValues(doc, "EndpointError").reduce((sum, value) => sum + value, 0);
			}
		}
	}
	const problems = actual === expected ? [] : [`EndpointError values add up to ${actual}, the responses list ${expected} endpoint status(es) of 400 or more`];
	return check("endpoint-error", problems, `EndpointError values add up to ${actual} = ${expected} endpoint status(es) of 400 or more`);
}

function sameJson(a, b) {
	return JSON.stringify(a) === JSON.stringify(b);
}

function checkDimensions(analyses, service) {
	const problems = [];
	let documents = 0;
	if (typeof service !== "string") {
		problems.push("the collected data holds no service name to compare with");
	}
	for (const a of analyses) {
		for (const { index, doc } of a.emfLines) {
			documents++;
			const where = `stream ${a.name} line ${index + 1}`;
			const entries = Array.isArray(doc._aws?.CloudWatchMetrics) ? doc._aws.CloudWatchMetrics : [];
			if (entries.length === 0) {
				problems.push(`${where}: no CloudWatchMetrics entry`);
			}
			const listed = [];
			for (const entry of entries) {
				if (!sameJson(entry?.Dimensions, [["service", "operation"]])) {
					problems.push(`${where}: Dimensions ${JSON.stringify(entry?.Dimensions)}, expected [["service","operation"]]`);
				}
				for (const metric of Array.isArray(entry?.Metrics) ? entry.Metrics : []) {
					listed.push(metric?.Name);
				}
			}
			if (typeof service === "string" && doc.service !== service) {
				problems.push(`${where}: service ${JSON.stringify(doc.service)}, expected ${JSON.stringify(service)}`);
			}
			if (!OPERATIONS.includes(doc.operation)) {
				problems.push(`${where}: operation ${JSON.stringify(doc.operation)}, expected one of ${OPERATIONS.join(", ")}`);
				continue;
			}
			const allowed = METRICS_BY_OPERATION[doc.operation];
			const names = new Set([...listed, ...Object.keys(doc).filter((key) => !["_aws", "service", "operation"].includes(key))]);
			for (const name of names) {
				if (!allowed.includes(name)) {
					problems.push(`${where}: operation ${doc.operation} holds metric ${JSON.stringify(name)}, allowed ${allowed.join(", ")}`);
				}
			}
		}
	}
	if (documents === 0) {
		problems.push("no EMF document in any new stream");
	}
	return check("dimensions", problems, `${documents} EMF document(s) have Dimensions [["service","operation"]], the condition's service and only the metrics of their operation`);
}

function checkNoEmptyWarning(streams, queries) {
	const problems = [];
	for (const stream of streams) {
		const lines = stream.events.filter((event) => typeof event.message === "string" && event.message.includes(EMPTY_STORE_WARNING)).length;
		if (lines > 0) {
			problems.push(`stream ${stream.name}: ${lines} line(s) with "${EMPTY_STORE_WARNING}"`);
		}
	}
	const warnings = countFromRows(queries.W ?? [], "warnings");
	if (warnings > 0) {
		problems.push(`Query W counts ${warnings} line(s) with "${EMPTY_STORE_WARNING}"`);
	}
	return check("no-empty-warning", problems, `no line holds "${EMPTY_STORE_WARNING}"`);
}

function checkMetricCounts(collected) {
	const problems = statisticsMismatches(expectedStatistics(collected), collected.metrics ?? {});
	return check("metric-counts", problems, "CloudWatch SampleCount and Sum of every metric equal the totals of the responses and the documents");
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

function checkNoStartUpLine(analyses) {
	const problems = [];
	for (const a of analyses) {
		if (a.powertoolsLineIndexes.length > 0) {
			problems.push(`stream ${a.name}: ${a.powertoolsLineIndexes.length} [PowertoolsInit] line(s), expected none`);
		}
	}
	return check("no-start-up-line", problems, "no [PowertoolsInit] line in any new stream");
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

function checkInitOrder(analyses) {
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
	return check("init-order", problems, `${analyses.length} stream(s): INIT_START, start-up line, one ColdStart document, then START`);
}

function checkColdStartDocument(analyses, service) {
	const problems = [];
	let found = 0;
	for (const a of analyses) {
		for (const { index, doc } of a.coldStartLines) {
			found++;
			const where = `stream ${a.name} line ${index + 1}`;
			if (doc.ColdStart !== 1) {
				problems.push(`${where}: ColdStart value is ${JSON.stringify(doc.ColdStart)}, expected 1`);
			}
			const extra = Object.keys(doc).filter((key) => !["_aws", "service", "operation", "ColdStart"].includes(key));
			if (extra.length > 0) {
				problems.push(`${where}: the document also holds ${extra.join(", ")}, expected only ColdStart`);
			}
			const entries = Array.isArray(doc._aws?.CloudWatchMetrics) ? doc._aws.CloudWatchMetrics : [];
			if (entries.length !== 1 || !sameJson(entries[0]?.Metrics, [{ Name: "ColdStart", Unit: "Count" }])) {
				problems.push(`${where}: Metrics ${JSON.stringify(entries.map((entry) => entry?.Metrics))}, expected [{"Name":"ColdStart","Unit":"Count"}]`);
			}
			if (entries.some((entry) => !sameJson(entry?.Dimensions, [["service", "operation"]]))) {
				problems.push(`${where}: Dimensions are not [["service","operation"]]`);
			}
			if (doc.operation !== "lambda-init") {
				problems.push(`${where}: operation ${JSON.stringify(doc.operation)}, expected "lambda-init"`);
			}
			if (typeof service !== "string") {
				problems.push(`${where}: the collected data holds no service name to compare with`);
			} else if (doc.service !== service) {
				problems.push(`${where}: service ${JSON.stringify(doc.service)}, expected ${JSON.stringify(service)}`);
			}
		}
	}
	if (found === 0) {
		problems.push("no ColdStart document found");
	}
	return check("coldstart-document", problems, `${found} ColdStart document(s) hold only ColdStart 1 for operation lambda-init`);
}

function checkNoColdStartAfterStart(analyses) {
	const problems = [];
	for (const a of analyses) {
		if (a.startIndex === -1) {
			continue;
		}
		const late = a.coldStartLines.filter((line) => line.index > a.startIndex);
		if (late.length > 0) {
			problems.push(`stream ${a.name}: ${late.length} ColdStart document(s) after START RequestId`);
		}
	}
	return check("no-coldstart-after-start", problems, "no ColdStart document after a START RequestId line");
}

function checkQueryAB(queries) {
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
	}
	return check("query-a-b", problems, `Query A has ${rowsA.length} row(s) = Query B newEnvironments ${environments}, all lambda-init`);
}

function checkMetricSum(queries, metrics) {
	const environments = countFromRows(queries.B ?? [], "newEnvironments");
	const points = summarizeDatapoints(metrics?.[metricKey(COLDSTART_PAIR.operation, COLDSTART_PAIR.metric)]);
	const problems = [];
	if (environments < 1) {
		problems.push("Query B found no new environment");
	}
	if (points.sum !== environments) {
		problems.push(`ColdStart Sum for operation=lambda-init is ${points.sum}, Query B newEnvironments is ${environments}`);
	}
	return check("metric-sum", problems, `ColdStart Sum ${points.sum} = newEnvironments ${environments}`);
}

/** The service name that the documents must carry. */
function expectedService(collected, id) {
	if (typeof collected.service === "string" && collected.service !== "") {
		return collected.service;
	}
	return isValidRunId(collected.runId) ? serviceName(collected.runId, id) : undefined;
}

/** What an excluded stream holds, so the tester can see what was not checked. */
function excludedStreamNote(analysis) {
	const startUp = analysis.startUpLines[0];
	const services = [...new Set(analysis.emfLines.map(({ doc }) => doc?.service).filter((service) => typeof service === "string"))];
	const parts = [
		startUp ? `start-up line tracer=${startUp.tracer} logger=${startUp.logger} metrics=${startUp.metrics}` : "no start-up line",
		`${analysis.emfLines.length} EMF line(s)${services.length > 0 ? ` with service ${services.join(", ")}` : ""}`,
		`${analysis.requestIds.length} START line(s)`
	];
	return `stream ${analysis.name} holds no invocation of this condition and was not checked (${parts.join(", ")})`;
}

/** Notes for the streams and Insights rows that were set aside. */
function exclusionNotes(excluded, rawQueries, queries) {
	const notes = excluded.map((stream) => excludedStreamNote(analyzeStream(stream)));
	for (const name of Object.keys(rawQueries)) {
		const dropped = (Array.isArray(rawQueries[name]) ? rawQueries[name].length : 0) - queries[name].length;
		if (dropped > 0) {
			notes.push(`Query ${name}: ${dropped} row(s) from streams that hold no invocation of this condition were not checked`);
		}
	}
	return notes;
}

function prepare(id, collected) {
	const definition = getCondition(id);
	const allStreams = Array.isArray(collected?.streams) ? collected.streams : [];
	const responses = Array.isArray(collected?.responses) ? collected.responses : [];
	// Only the streams that hold one of the condition's invocations, and the Insights rows of
	// those streams, are evidence about the condition. See selectConditionStreams().
	const { streams, excluded } = selectConditionStreams(allStreams, responses);
	const rawQueries = collected?.queries ?? {};
	const queries = Object.fromEntries(Object.entries(rawQueries).map(([name, rows]) => [name, rowsInStreams(rows, streams)]));
	return {
		definition,
		streams,
		responses,
		queries,
		analyses: streams.map(analyzeStream),
		attributions: attributeInvocations(streams, responses),
		service: expectedService(collected ?? {}, id),
		notes: exclusionNotes(excluded, rawQueries, queries),
		data: { ...collected, streams, responses, queries, metrics: collected?.metrics ?? {} }
	};
}

function responsesCheckFor(ctx, extra = {}) {
	return checkResponses(ctx.responses, {
		run: ctx.definition.run,
		flushMode: ctx.definition.flushMode,
		count: ctx.definition.invocations,
		state: ctx.definition.expectedState,
		...extra
	});
}

/**
 * Evaluate M1: flush on every invocation.
 *
 * @param {Object} collected - Collected data
 * @returns {ConditionResult} The result
 * @example
 * evaluateM1({ responses: [], streams: [], queries: {} }).status; // "Fail"
 */
export function evaluateM1(collected) {
	const ctx = prepare("M1", collected);
	return makeResult("M1", [
		responsesCheckFor(ctx),
		checkLogsArrived(ctx.analyses, ctx.queries, ctx.definition.invocations),
		checkInvocationsFound(ctx.attributions),
		checkImmediate("immediate-first", ctx.attributions, (a) => a.response.invocationInEnvironment === 1,
			"no invocation ran first in its environment, so the first-flush rule was not exercised; run again",
			"every first invocation in an environment wrote one document per record call"),
		checkBatchedLater(ctx.attributions),
		checkEndpointError(ctx.analyses, ctx.responses),
		checkDimensions(ctx.analyses, ctx.service),
		checkNoEmptyWarning(ctx.streams, ctx.queries),
		checkMetricCounts(ctx.data)
	], ctx.notes);
}

/**
 * Evaluate M2: the handler never flushes.
 *
 * @param {Object} collected - Collected data
 * @returns {ConditionResult} The result
 * @example
 * evaluateM2({ responses: [], streams: [], queries: {} }).status; // "Fail"
 */
export function evaluateM2(collected) {
	const ctx = prepare("M2", collected);
	return makeResult("M2", [
		responsesCheckFor(ctx, { flushed: false }),
		checkLogsArrived(ctx.analyses, ctx.queries, ctx.definition.invocations),
		checkInvocationsFound(ctx.attributions),
		checkImmediate("immediate-all", ctx.attributions, () => true, "no invocation to check", "every invocation wrote one document per record call"),
		checkEndpointError(ctx.analyses, ctx.responses),
		checkDimensions(ctx.analyses, ctx.service),
		checkNoEmptyWarning(ctx.streams, ctx.queries),
		checkMetricCounts(ctx.data)
	], ctx.notes);
}

/**
 * Evaluate M3: the flush is skipped on one invocation.
 *
 * @param {Object} collected - Collected data
 * @returns {ConditionResult} The result
 * @example
 * evaluateM3({ responses: [], streams: [], queries: {} }).status; // "Fail"
 */
export function evaluateM3(collected) {
	const ctx = prepare("M3", collected);
	return makeResult("M3", [
		responsesCheckFor(ctx),
		checkLogsArrived(ctx.analyses, ctx.queries, ctx.definition.invocations),
		checkInvocationsFound(ctx.attributions),
		checkImmediate("immediate-first", ctx.attributions, (a) => a.response.invocationInEnvironment === 1,
			"no invocation ran first in its environment, so the first-flush rule was not exercised; run again",
			"every first invocation in an environment wrote one document per record call"),
		checkSkippedWritesNothing(ctx.attributions),
		checkCarriedOver(ctx.attributions),
		checkEndpointError(ctx.analyses, ctx.responses),
		checkDimensions(ctx.analyses, ctx.service),
		checkNoEmptyWarning(ctx.streams, ctx.queries),
		checkMetricCounts(ctx.data)
	], ctx.notes);
}

/**
 * Evaluate M4: ColdStart is unchanged.
 *
 * @param {Object} collected - Collected data, with `metrics["lambda-init/ColdStart"]`
 * @returns {ConditionResult} The result
 * @example
 * evaluateM4({ responses: [], streams: [], queries: {} }).status; // "Fail"
 */
export function evaluateM4(collected) {
	const ctx = prepare("M4", collected);
	const environments = countFromRows(ctx.queries.B ?? [], "newEnvironments");
	return makeResult("M4", [
		responsesCheckFor(ctx, { initTypes: ["on-demand"], distinctRequestIds: true }),
		checkLogsArrived(ctx.analyses, ctx.queries, ctx.definition.invocations),
		checkInitOrder(ctx.analyses),
		checkColdStartDocument(ctx.analyses, ctx.service),
		checkNoColdStartAfterStart(ctx.analyses),
		checkQueryAB(ctx.queries),
		checkMetricSum(ctx.queries, ctx.data.metrics),
		checkDimensions(ctx.analyses, ctx.service),
		checkNoEmptyWarning(ctx.streams, ctx.queries)
	], [`${environments} new environment(s) started for ${ctx.definition.invocations} concurrent invocations`, ...ctx.notes]);
}

/**
 * Evaluate M5: opted in, with metrics turned off.
 *
 * @param {Object} collected - Collected data
 * @returns {ConditionResult} The result
 * @example
 * evaluateM5({ responses: [], streams: [], queries: {} }).status; // "Fail"
 */
export function evaluateM5(collected) {
	const ctx = prepare("M5", collected);
	return makeResult("M5", [
		responsesCheckFor(ctx),
		checkLogsArrived(ctx.analyses, ctx.queries, ctx.definition.invocations),
		checkStartUpLine(ctx.analyses, "off"),
		checkNoEmf(ctx.analyses, ctx.queries)
	], ctx.notes);
}

/**
 * Evaluate M6: not opted in.
 *
 * @param {Object} collected - Collected data
 * @returns {ConditionResult} The result
 * @example
 * evaluateM6({ responses: [], streams: [], queries: {} }).status; // "Fail"
 */
export function evaluateM6(collected) {
	const ctx = prepare("M6", collected);
	return makeResult("M6", [
		responsesCheckFor(ctx),
		checkLogsArrived(ctx.analyses, ctx.queries, ctx.definition.invocations),
		checkNoStartUpLine(ctx.analyses),
		checkNoEmf(ctx.analyses, ctx.queries)
	], ctx.notes);
}

/**
 * Evaluate a condition by id.
 *
 * @param {string} id - "M1" to "M6"
 * @param {Object} collected - Collected data
 * @returns {ConditionResult} The result
 * @throws {Error} When the id is unknown
 * @example
 * evaluateCondition("M6", { responses: [], streams: [], queries: {} }).id; // "M6"
 */
export function evaluateCondition(id, collected) {
	const evaluators = { M1: evaluateM1, M2: evaluateM2, M3: evaluateM3, M4: evaluateM4, M5: evaluateM5, M6: evaluateM6 };
	if (!Object.prototype.hasOwnProperty.call(evaluators, id)) {
		throw new Error(`Unknown condition: ${id}`);
	}
	return evaluators[id](collected);
}

/**
 * Exit code for the verdict: 0 when every condition passed, otherwise 1.
 *
 * M1 to M6 are all required. A missing result counts as a failure.
 *
 * @param {Object<string, ConditionResult>} results - Results by condition id
 * @param {Object} [options] - Parsed options, not used
 * @returns {0|1} The exit code
 * @example
 * exitCodeFor({}, {}); // 1
 */
export function exitCodeFor(results, options = {}) {
	void options;
	for (const definition of CONDITIONS) {
		if (results?.[definition.id]?.status !== "Pass") {
			return 1;
		}
	}
	return 0;
}

/** Documents per step that the fix check expects: record, flush, record, record, flush. */
export const FIX_CHECK_EXPECTED_STEPS = Object.freeze([1, 0, 0, 0, 1]);

/**
 * What the behavior child of the fix check printed after `FIXCHECK `.
 *
 * @typedef {Object} FixCheckChild
 * @property {boolean} active - `MetricsHelper.isActive` of the helper the child created
 * @property {number[]} steps - EMF documents written during each of the five steps
 * @property {Object|null} finalDoc - The document written by the last flush, or null
 */

/**
 * Parse the output of the fix-check child.
 *
 * @param {string} stdout - Standard output of the child
 * @returns {FixCheckChild|null} The parsed object of the last `FIXCHECK {json}` line, or null when there is none or it is not an object
 * @example
 * parseFixCheckLine('FIXCHECK {"active":true,"steps":[1,0,0,0,1],"finalDoc":null}\n').active; // true
 */
export function parseFixCheckLine(stdout) {
	const lines = String(stdout ?? "").split("\n").filter((line) => line.startsWith("FIXCHECK "));
	if (lines.length === 0) {
		return null;
	}
	try {
		const parsed = JSON.parse(lines[lines.length - 1].slice("FIXCHECK ".length));
		return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
	} catch {
		return null;
	}
}

/**
 * Evaluate the fix check of the installed package (Requirement 13.21).
 *
 * The package holds the batching fix only when the installed `MetricsHelper.js` has exactly
 * one line with `NAMESPACE_MAX_LENGTH = 255`, and the child saw 1, 0, 0, 0 and 1 documents
 * after record, flush, record, record and flush, with the last document holding `EndpointLatency`
 * `[2,3]` and `EndpointError` 1 for `endpoint-request`.
 *
 * @param {{namespaceLineCount: number, child: FixCheckChild|null}} input - Lines with `NAMESPACE_MAX_LENGTH = 255` in the installed file, and the parsed child output (null when the child printed nothing usable)
 * @returns {{pass: boolean, checks: Check[], failure: string|null, values: {namespaceLineCount: number, documentsPerStep: string, active: boolean|null}}} The verdict. `failure` is the message that stops the build, or null
 * @example
 * evaluateFixCheck({ namespaceLineCount: 1, child: { active: true, steps: [1, 0, 0, 0, 1], finalDoc: { operation: "endpoint-request", EndpointLatency: [2, 3], EndpointError: 1 } } }).pass; // true
 */
export function evaluateFixCheck({ namespaceLineCount, child }) {
	const checks = [];
	const problems = [];
	const add = (id, ok, okDetail, failDetail, report = true) => {
		checks.push({ id, pass: ok, detail: ok ? okDetail : failDetail });
		if (!ok && report) {
			problems.push(failDetail);
		}
	};

	add("namespace-text", namespaceLineCount === 1,
		"one line with NAMESPACE_MAX_LENGTH = 255",
		`NAMESPACE_MAX_LENGTH = 255 is on ${namespaceLineCount} line(s) of the installed MetricsHelper.js (expected 1)`);

	const steps = Array.isArray(child?.steps) && child.steps.length === FIX_CHECK_EXPECTED_STEPS.length && child.steps.every((n) => Number.isInteger(n))
		? child.steps
		: null;
	add("child-result", child !== null && child !== undefined && steps !== null,
		"the behavior check printed its result",
		"the behavior check printed no usable FIXCHECK result");

	const active = child && typeof child.active === "boolean" ? child.active : null;
	if (steps !== null) {
		add("helper-active", active === true, "MetricsHelper is active", `MetricsHelper is not active (isActive ${JSON.stringify(child.active)})`);
	}

	const stepsMatch = steps !== null && steps.every((n, i) => n === FIX_CHECK_EXPECTED_STEPS[i]);
	if (steps !== null) {
		add("documents-per-step", stepsMatch,
			`documents per step ${steps.join(",")}`,
			`documents per step ${steps.join(",")} (expected ${FIX_CHECK_EXPECTED_STEPS.join(",")})`);
		const doc = child.finalDoc;
		const docOk = doc !== null && typeof doc === "object" && doc.operation === "endpoint-request"
			&& sameJson(doc.EndpointLatency, [2, 3]) && doc.EndpointError === 1;
		add("final-document", stepsMatch && docOk,
			"the last flush wrote one endpoint-request document with EndpointLatency [2,3] and EndpointError 1",
			stepsMatch
				? `the last document is ${JSON.stringify(doc ?? null)}, expected operation endpoint-request, EndpointLatency [2,3] and EndpointError 1`
				: "not evaluated because the document counts differ",
			stepsMatch);
	}

	const pass = checks.every((item) => item.pass);
	return {
		pass,
		checks,
		failure: pass ? null : `The package does not hold the batching fix: ${problems.join("; ")}`,
		values: { namespaceLineCount, documentsPerStep: steps === null ? "unknown" : steps.join(","), active }
	};
}
