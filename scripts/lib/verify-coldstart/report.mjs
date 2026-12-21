/**
 * Markdown report of a ColdStart verification run.
 *
 * Pure: turns a model into text. Binds the shared code of
 * `scripts/lib/verify-live/report.mjs` to the conditions C1 to C6, their Summary rows,
 * the Setup results block and the raw outputs of each condition.
 *
 * @module scripts/lib/verify-coldstart/report
 */

import { CONDITIONS, RESOURCE_PREFIX } from "./conditions.mjs";
import { initLinesText } from "../verify-live/log-analysis.mjs";
import { fence, redact, renderReport as renderSharedReport, summaryRow } from "../verify-live/report.mjs";

export { fence, redact };

/** Text of the Result cell of a condition that has no result. */
function notRunResult(definition, model) {
	return !definition.required && !model.withC6 ? "Skipped (--with-c6 not given)" : "Not run";
}

/**
 * Rows for the Summary of results table of VERIFICATION.md.
 *
 * The first three cells of each row come from `conditions.mjs`, so they match the table.
 *
 * @param {Object} model - Report model
 * @param {string} model.runId - Run id
 * @param {string} model.finishedAt - ISO time
 * @param {boolean} model.withC6 - Whether C6 was requested
 * @param {Object<string, {result: import("./evaluators.mjs").ConditionResult}>} model.conditions - Conditions that ran
 * @returns {string[]} One Markdown table row per condition
 * @example
 * summaryRows({ runId: "3fa9c01b", finishedAt: "2026-12-18T10:00:00Z", withC6: false, conditions: {} })[0];
 */
export function summaryRows(model) {
	return CONDITIONS.map((definition) => summaryRow({
		definition,
		ran: model.conditions[definition.id],
		runId: model.runId,
		finishedAt: model.finishedAt,
		notRunText: notRunResult(definition, model)
	}));
}

/**
 * The values of the Setup results block of VERIFICATION.md.
 *
 * @param {Object} setup - Setup values
 * @param {string} setup.commit - Output of `git rev-parse --short HEAD`
 * @param {string} setup.treeStatus - Output of `git status --short`
 * @param {number} setup.markWarmCount - Lines with `markWarm`
 * @param {number} setup.lambdaInitCount - Lines with `lambda-init`
 * @param {string} setup.npmLs - Output of `npm ls @aws-lambda-powertools/metrics`
 * @param {string} setup.functionName - Function name
 * @param {string} setup.region - Region
 * @param {string} setup.runtime - Runtime
 * @param {string} setup.arch - Architecture
 * @returns {string} Lines to paste into the block
 * @example
 * setupResultsBlock({ commit: "a63cee3", treeStatus: "", markWarmCount: 0, lambdaInitCount: 3, npmLs: "", functionName: "f", region: "r", runtime: "nodejs22.x", arch: "x86_64" });
 */
export function setupResultsBlock(setup) {
	const tree = setup.treeStatus.trim() === "" ? "clean" : setup.treeStatus.trim();
	return [
		`Commit (git rev-parse --short HEAD): ${setup.commit}`,
		`Working tree clean (git status --short output, or "clean"): ${tree}`,
		`markWarm count (expected 0): ${setup.markWarmCount}`,
		`lambda-init count (expected 1 or more): ${setup.lambdaInitCount}`,
		`npm ls @aws-lambda-powertools/metrics: ${setup.npmLs.trim()}`,
		`Function name: ${setup.functionName} (deleted at the end of the run)`,
		`Region: ${setup.region}`,
		`Runtime: ${setup.runtime}`,
		`Architecture: ${setup.arch}`,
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

/**
 * The raw outputs of a condition, in the order of the condition's results block in VERIFICATION.md.
 *
 * @param {string} id - "C1" to "C6"
 * @param {Object} collected - Collected data of the condition
 * @returns {Array<{label: string, text: string}>} Labeled raw outputs
 * @example
 * rawBlocks("C5", { responses: [], streams: [], queries: { D: [] } }).length; // 3
 */
export function rawBlocks(id, collected) {
	const responses = { label: "Responses from the invocations", text: json(collected.responses ?? []) };
	const streams = { label: "Log stream name, and its lines from INIT_START through the first START RequestId:", text: streamsText(collected.streams) };
	const query = (name) => ({ label: `Query ${name} output`, text: json(collected.queries?.[name] ?? []) });
	switch (id) {
		case "C1":
			return [responses, streams, query("A"), query("B")];
		case "C2":
			return [responses, query("A"), query("B"), query("C")];
		case "C3":
			return [
				responses,
				query("A"),
				query("B"),
				{ label: "`get-metric-statistics` output for `operation=lambda-init`", text: json(collected.metrics?.lambdaInit ?? []) },
				{ label: "`get-metric-statistics` output for `operation=endpoint-request`", text: json(collected.metrics?.endpointRequest ?? []) }
			];
		case "C4":
		case "C5":
			return [responses, streams, query("D")];
		case "C6":
			return [{ label: "Published version number", text: String(collected.version ?? "") }, responses, streams, query("A")];
		default:
			return [responses];
	}
}

/** The layout of the ColdStart report, for the shared `renderReport()`. */
const LAYOUT = Object.freeze({
	title: "ColdStart live-function verification",
	scriptPath: "scripts/verify-coldstart.mjs",
	resourcePrefix: RESOURCE_PREFIX,
	conditions: CONDITIONS,
	summaryRows,
	setupBlock: (model) => setupResultsBlock({ ...model.setup, region: model.region, runtime: model.runtime, arch: model.arch }),
	notRunStatus: (definition, model) => (!definition.required && !model.withC6 ? "Skipped" : "Not run"),
	notRunText: (definition) => (definition.required ? "Not run." : "Not run (`--with-c6` was not given).")
});

/**
 * Render the Markdown report.
 *
 * @param {Object} model - Report model
 * @param {string} model.runId - Run id
 * @param {string} model.startedAt - ISO start time
 * @param {string} model.finishedAt - ISO end time
 * @param {string} model.region - Region
 * @param {string} model.runtime - Runtime
 * @param {string} model.arch - Architecture
 * @param {string|null} model.accountId - Account id, removed from the text
 * @param {boolean} model.withC6 - Whether C6 was requested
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
