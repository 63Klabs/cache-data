/**
 * The report of the tracer concurrency verification: summary rows, the Setup results block
 * and the raw outputs of each condition, rendered by the shared report module.
 *
 * Pure: builds text. The CLI writes it to disk.
 *
 * @module scripts/lib/verify-tracer-concurrency/report
 */
import { fence, redact, renderReport as renderSharedReport, summaryRow } from "../verify-live/report.mjs";
import { CONDITIONS, getCondition } from "./conditions.mjs";
import { conditionStreamNames, expectedParentId, invocationsOf } from "./evaluators.mjs";
import { RESOURCE_PREFIX } from "./options.mjs";
import { TITLE } from "./plan.mjs";
import { renderTree } from "./traces.mjs";

export { fence, redact };

/**
 * Rows of the Summary of results table, in the order of VERIFICATION.md.
 *
 * @param {{conditions: Object<string, Object>, runId: string, finishedAt: string}} model - Report model
 * @returns {string[]} One Markdown row per condition
 * @example
 * summaryRows({ conditions: {}, runId: "3fa9c01b", finishedAt: "2026-12-22T10:00:00Z" })[0];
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

/** Labels of the Setup results block, in order. VERIFICATION.md uses the same labels. */
export const SETUP_LABELS = Object.freeze({
	commit: "Commit (git rev-parse --short HEAD):",
	treeStatus: "Working tree clean (git status --short output, or \"clean\"):",
	captureOperationMethods: "captureOperation methods in the installed TracingProvider.js (expected 3):",
	callSites: "runTracedOperation call sites in the installed dao-cache.js and dao-endpoint.js (expected 2 and 1):",
	setSegmentCodeLines: "setSegment( code lines in the installed TracingProvider.js (expected 0):",
	xraySdkCopies: "aws-xray-sdk-core copies in the deployment package (expected 1):",
	fixCheck: "Tracer concurrency fix check of the installed package (expected pass):",
	tracerVersion: "Installed @aws-lambda-powertools/tracer version:",
	npmLs: "npm ls @aws-lambda-powertools/tracer:",
	functionName: "Function name:",
	region: "Region:",
	runtime: "Runtime:",
	arch: "Architecture:"
});

/**
 * Text of the Setup results block.
 *
 * @param {Object} setup - Setup values with the Region, runtime and architecture added
 * @returns {string} The block, one label and value per line
 * @example
 * setupResultsBlock({ commit: "a1b2c3d", treeStatus: "", captureOperationMethods: 3, cacheCallSites: 2, endpointCallSites: 1, setSegmentCodeLines: 0, xraySdkCopies: 1, fixPassed: true, tracerVersion: "2.36.0", npmLs: "", functionName: "f", region: "us-east-1", runtime: "nodejs22.x", arch: "x86_64" });
 */
export function setupResultsBlock(setup) {
	const tree = String(setup.treeStatus ?? "").trim() === "" ? "clean" : String(setup.treeStatus).trim();
	return [
		`${SETUP_LABELS.commit} ${setup.commit}`,
		`${SETUP_LABELS.treeStatus} ${tree}`,
		`${SETUP_LABELS.captureOperationMethods} ${setup.captureOperationMethods}`,
		`${SETUP_LABELS.callSites} ${setup.cacheCallSites} and ${setup.endpointCallSites}`,
		`${SETUP_LABELS.setSegmentCodeLines} ${setup.setSegmentCodeLines}`,
		`${SETUP_LABELS.xraySdkCopies} ${setup.xraySdkCopies}`,
		`${SETUP_LABELS.fixCheck} ${setup.fixPassed ? "pass" : "fail"}`,
		`${SETUP_LABELS.tracerVersion} ${setup.tracerVersion}`,
		`${SETUP_LABELS.npmLs} ${String(setup.npmLs ?? "").trim()}`,
		`${SETUP_LABELS.functionName} ${setup.functionName} (deleted at the end of the run)`,
		`${SETUP_LABELS.region} ${setup.region}`,
		`${SETUP_LABELS.runtime} ${setup.runtime}`,
		`${SETUP_LABELS.arch} ${setup.arch}`,
		"Tracing: Active",
		"Log format: Text"
	].join("\n");
}

function json(value) {
	return JSON.stringify(value, null, 2);
}

function treesText(id, collected) {
	const definition = getCondition(id);
	const invocations = invocationsOf(collected);
	if (invocations.length === 0) {
		return "(no invocation)";
	}
	return invocations.map((invocation) => {
		const { index, header, nodes } = invocation;
		const parent = expectedParentId(definition, invocation);
		const heading = [
			`invocation ${index}: trace ${header.root ?? "(none)"}, ${header.sampled === true ? "sampled" : header.sampled === false ? "not sampled" : "sampling unknown"}`,
			`  Lambda facade segment id: ${header.parent ?? "(none)"}`,
			`  handler subsegment id: ${invocation.response?.handlerSubsegmentId ?? "(none)"}`,
			`  expected parent of every package subsegment: ${parent ?? "(none: no package subsegment may exist)"}`
		];
		const body = nodes === null ? (header.sampled === true ? "(trace not returned by X-Ray)" : "(not read)") : renderTree(nodes);
		return [...heading, body].join("\n");
	}).join("\n\n");
}

function linesInConditionStreams(collected, name) {
	const requestIds = (collected.responses ?? []).map((response) => response?.requestId).filter((value) => typeof value === "string");
	const names = conditionStreamNames(collected.streams, requestIds);
	return json((collected.queries?.[name] ?? []).map((row) => ({ ...row, inConditionStream: names.has(row["@logStream"]) })));
}

/**
 * The raw outputs of a condition, in the order of its Results block in VERIFICATION.md.
 *
 * @param {string} id - "T1" to "T3"
 * @param {Object} collected - What the run collected
 * @returns {Array<{label: string, text: string}>} Labeled blocks
 * @throws {Error} When no condition has the id
 * @example
 * rawBlocks("T1", collected).map((block) => block.label);
 */
export function rawBlocks(id, collected) {
	getCondition(id);
	return [
		{ label: "Responses from the invocations", text: json(collected.responses ?? []) },
		{ label: "Trace tree of each invocation (name, id, parent id when the parent is not in the trace)", text: treesText(id, collected) },
		{ label: "Query S output ([PowertoolsInit] lines; inConditionStream marks the streams of the invocations)", text: linesInConditionStreams(collected, "S") },
		{ label: "Query W output (tracing warnings; inConditionStream marks the streams of the invocations)", text: linesInConditionStreams(collected, "W") },
		{ label: "Query R output", text: json(collected.queries?.R ?? []) },
		{ label: "X-Ray reads (polls, unprocessed trace ids, timed out)", text: json({ polls: collected.traces?.polls ?? 0, unprocessed: collected.traces?.unprocessed ?? [], timedOut: collected.traces?.timedOut ?? false }) }
	];
}

const LAYOUT = Object.freeze({
	title: TITLE,
	scriptPath: "scripts/verify-tracer-concurrency.mjs",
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
 * @param {Object} model - Report model built by the shared CLI
 * @returns {string} Markdown, without the account id
 * @example
 * const markdown = renderReport(model);
 */
export function renderReport(model) {
	return renderSharedReport(model, LAYOUT);
}
