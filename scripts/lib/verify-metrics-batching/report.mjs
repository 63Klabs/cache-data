/**
 * Markdown report of a metrics batching verification run.
 *
 * Pure: turns a model into text. Binds the shared code of
 * `scripts/lib/verify-live/report.mjs` to the conditions M1 to M6, their Summary rows, the
 * Setup results block and the raw outputs of each condition (Requirements 13.19 and 13.20).
 *
 * @module scripts/lib/verify-metrics-batching/report
 */

import { initLinesText } from "../verify-live/log-analysis.mjs";
import { fence, redact, renderReport as renderSharedReport, summaryRow } from "../verify-live/report.mjs";
import { BATCHED_OPERATIONS, CONDITIONS, METRIC_PAIRS, COLDSTART_PAIR, getCondition, metricKey } from "./conditions.mjs";
import { attributeInvocations, summarizeDocs } from "./invocations.mjs";
import { RESOURCE_PREFIX } from "./options.mjs";
import { TITLE } from "./plan.mjs";

export { fence, redact };

/**
 * Rows for the Summary of results table of VERIFICATION.md.
 *
 * The first three cells of each row come from `conditions.mjs`, so they match the table.
 *
 * @param {Object} model - Report model
 * @param {string} model.runId - Run id
 * @param {string} model.finishedAt - ISO time
 * @param {Object<string, {result: import("./evaluators.mjs").ConditionResult}>} model.conditions - Conditions that ran
 * @returns {string[]} One Markdown table row per condition
 * @example
 * summaryRows({ runId: "3fa9c01b", finishedAt: "2026-12-20T10:00:00Z", conditions: {} })[0];
 */
export function summaryRows(model) {
	return CONDITIONS.map((definition) => summaryRow({
		definition,
		ran: model.conditions[definition.id],
		runId: model.runId,
		finishedAt: model.finishedAt,
		notRunText: "Not run"
	}));
}

/** Labels of the Setup results block, as they are in VERIFICATION.md. */
export const SETUP_LABELS = Object.freeze({
	commit: "Commit (git rev-parse --short HEAD):",
	treeStatus: "Working tree clean (git status --short output, or \"clean\"):",
	namespaceLines: "NAMESPACE_MAX_LENGTH = 255 lines in the installed MetricsHelper.js (expected 1):",
	fixCheck: "Batching fix check of the installed package (expected pass), documents per step:",
	metricsVersion: "Installed @aws-lambda-powertools/metrics version:",
	npmLs: "npm ls @aws-lambda-powertools/metrics:",
	functionName: "Function name:",
	region: "Region:",
	runtime: "Runtime:",
	arch: "Architecture:"
});

/**
 * The values of the Setup results block of VERIFICATION.md.
 *
 * @param {Object} setup - Setup values
 * @param {string} setup.commit - Output of `git rev-parse --short HEAD`
 * @param {string} setup.treeStatus - Output of `git status --short`
 * @param {number} setup.namespaceLines - Lines with `NAMESPACE_MAX_LENGTH = 255` in the installed `MetricsHelper.js`
 * @param {string} setup.fixDocumentsPerStep - Documents per step of the behavior check, for example `1,0,0,0,1`
 * @param {boolean} setup.fixPassed - Whether the fix check passed
 * @param {string} setup.metricsVersion - Installed `@aws-lambda-powertools/metrics` version
 * @param {string} setup.npmLs - Output of `npm ls @aws-lambda-powertools/metrics`
 * @param {string} setup.functionName - Function name
 * @param {string} setup.region - Region
 * @param {string} setup.runtime - Runtime
 * @param {string} setup.arch - Architecture
 * @returns {string} Lines to paste into the block
 * @example
 * setupResultsBlock({ commit: "a63cee3", treeStatus: "", namespaceLines: 1, fixDocumentsPerStep: "1,0,0,0,1", fixPassed: true, metricsVersion: "2.5.0", npmLs: "", functionName: "f", region: "r", runtime: "nodejs22.x", arch: "x86_64" });
 */
export function setupResultsBlock(setup) {
	const tree = String(setup.treeStatus ?? "").trim() === "" ? "clean" : String(setup.treeStatus).trim();
	return [
		`${SETUP_LABELS.commit} ${setup.commit}`,
		`${SETUP_LABELS.treeStatus} ${tree}`,
		`${SETUP_LABELS.namespaceLines} ${setup.namespaceLines}`,
		`${SETUP_LABELS.fixCheck} ${setup.fixDocumentsPerStep} (${setup.fixPassed ? "pass" : "fail"})`,
		`${SETUP_LABELS.metricsVersion} ${setup.metricsVersion}`,
		`${SETUP_LABELS.npmLs} ${String(setup.npmLs ?? "").trim()}`,
		`${SETUP_LABELS.functionName} ${setup.functionName} (deleted at the end of the run)`,
		`${SETUP_LABELS.region} ${setup.region}`,
		`${SETUP_LABELS.runtime} ${setup.runtime}`,
		`${SETUP_LABELS.arch} ${setup.arch}`,
		"Log format: Text"
	].join("\n");
}

function json(value) {
	return JSON.stringify(value, null, 2);
}

function streamsText(streams) {
	if (!streams || streams.length === 0) {
		return "(no log stream found)";
	}
	return streams.map((stream) => `Log stream: ${stream.name}\n${initLinesText(stream)}`).join("\n\n");
}

function valuesText(summary) {
	return BATCHED_OPERATIONS.map((operation) => {
		const entry = summary[operation];
		const values = Object.entries(entry.values).map(([metric, count]) => `${metric}=${count}`).join(",");
		return `${operation}: ${entry.documents} document(s) [${values}]`;
	}).join("; ");
}

/** The per-invocation table: request id, stream, position, flushed, documents and value counts per operation. */
function invocationTable(collected) {
	const attributions = attributeInvocations(collected.streams, collected.responses);
	if (attributions.length === 0) {
		return "(no invocation)";
	}
	return attributions.map((a) => {
		const flushed = a.response && !a.response.error ? String(a.response.flushed) : "n/a";
		const where = a.found ? `stream ${a.stream} position ${a.position}` : "not found in any new stream";
		return `request ${a.requestId ?? "(none)"} | ${where} | flushed ${flushed} | ${valuesText(summarizeDocs(a.docs))}`;
	}).join("\n");
}

/** The EMF lines of each invocation, one JSON document per line. */
function emfLinesText(collected) {
	const attributions = attributeInvocations(collected.streams, collected.responses);
	const found = attributions.filter((a) => a.found);
	if (found.length === 0) {
		return "(no invocation found in a new stream)";
	}
	return found.map((a) => {
		const header = `request ${a.requestId} (stream ${a.stream}, position ${a.position}), ${a.docs.length} EMF line(s)`;
		return [header, ...a.docs.map(({ doc }) => JSON.stringify(doc))].join("\n");
	}).join("\n\n");
}

function operationMetricsText(metrics) {
	return METRIC_PAIRS.map(({ operation, metric }) => {
		const key = metricKey(operation, metric);
		return `${key}:\n${json(metrics?.[key] ?? [])}`;
	}).join("\n\n");
}

/**
 * The raw outputs of a condition, in the order of the condition's results block in VERIFICATION.md.
 *
 * @param {string} id - "M1" to "M6"
 * @param {Object} collected - Collected data of the condition
 * @returns {Array<{label: string, text: string}>} Labeled raw outputs
 * @throws {Error} When the id is unknown
 * @example
 * rawBlocks("M5", { responses: [], streams: [], queries: { D: [] } }).length; // 4
 */
export function rawBlocks(id, collected) {
	getCondition(id);
	const responses = { label: "Responses from the invocations", text: json(collected.responses ?? []) };
	const streams = { label: "Log stream name, and its lines from INIT_START through the first START RequestId:", text: streamsText(collected.streams) };
	const query = (name) => ({ label: `Query ${name} output`, text: json(collected.queries?.[name] ?? []) });
	switch (id) {
		case "M1":
		case "M2":
		case "M3":
			return [
				responses,
				{ label: "Per-invocation table (request id, stream, position, flushed, documents and value counts per operation)", text: invocationTable(collected) },
				{ label: "EMF lines of each invocation", text: emfLinesText(collected) },
				query("B"),
				query("R"),
				query("W"),
				{ label: "`get-metric-statistics` outputs, one per metric and operation", text: operationMetricsText(collected.metrics) }
			];
		case "M4":
			return [
				responses,
				{ ...streams, label: "Log stream name, and its lines from INIT_START through the first START RequestId: (one per stream)" },
				query("A"),
				query("B"),
				query("R"),
				query("W"),
				{ label: "`get-metric-statistics` output for `ColdStart` with `operation=lambda-init`", text: json(collected.metrics?.[metricKey(COLDSTART_PAIR.operation, COLDSTART_PAIR.metric)] ?? []) }
			];
		default:
			return [responses, streams, query("D"), query("R")];
	}
}

/** The layout of the report, for the shared `renderReport()`. */
const LAYOUT = Object.freeze({
	title: TITLE,
	scriptPath: "scripts/verify-metrics-batching.mjs",
	resourcePrefix: RESOURCE_PREFIX,
	conditions: CONDITIONS,
	summaryRows,
	setupBlock: (model) => setupResultsBlock({ ...model.setup, region: model.region, runtime: model.runtime, arch: model.arch }),
	notRunStatus: () => "Not run",
	notRunText: () => "Not run."
});

/**
 * Render the Markdown report.
 *
 * Every log line, response and error message in the model reaches the text, and the whole
 * text passes through `redact()`, so the account id does not appear in it.
 *
 * @param {Object} model - Report model
 * @param {string} model.runId - Run id
 * @param {string} model.startedAt - ISO start time
 * @param {string} model.finishedAt - ISO end time
 * @param {string} model.region - Region
 * @param {string} model.runtime - Runtime
 * @param {string} model.arch - Architecture
 * @param {string|null} model.accountId - Account id, removed from the text
 * @param {number} model.exitCode - The exit code
 * @param {Object|null} model.setup - Setup values, or null when the build did not run
 * @param {Object<string, Object>} model.conditions - Per-condition entries `{ startTime, result, raw, error }`
 * @param {{ok: boolean, steps: Array<{action: string, target: string, status: string, detail?: string}>}|null} model.cleanup - Cleanup outcome
 * @param {string|null} model.fatalError - Error that stopped the run
 * @returns {string} Markdown, without the account id
 * @example
 * const markdown = renderReport(model);
 */
export function renderReport(model) {
	return renderSharedReport(model, LAYOUT);
}
