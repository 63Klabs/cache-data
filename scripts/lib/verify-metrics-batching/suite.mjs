/**
 * The metrics batching suite: what the batching verification gives the shared
 * live-verification library (build settings, queries, fix check, conditions, evaluators and
 * report sections).
 *
 * Spec: .kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written (Requirement 13)
 *
 * @module scripts/lib/verify-metrics-batching/suite
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { countFromRows, countLines } from "../verify-live/log-analysis.mjs";
import { buildEnvironment, queryNames, selectConditions } from "./conditions.mjs";
import { evaluateCondition, evaluateFixCheck, exitCodeFor, makeResult, parseFixCheckLine } from "./evaluators.mjs";
import { attributeInvocations, rowsInStreams, selectConditionStreams, usableResponses } from "./invocations.mjs";
import { pollConditionMetrics } from "./metrics.mjs";
import { RESOURCE_PREFIX, USAGE, parseArgs, resourceNames, serviceName } from "./options.mjs";
import { renderCleanupPlan, renderPlan, TITLE } from "./plan.mjs";
import { rawBlocks, renderReport, summaryRows } from "./report.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** The test handler, copied to `index.js` in the deployment package. */
export const HANDLER_SOURCE = path.join(HERE, "lambda-handler.cjs");
/** The child of the behavior fix check, copied next to the installed package and not into the zip. */
export const FIX_CHECK_CHILD_SOURCE = path.join(HERE, "fix-check-child.cjs");
/** Packages that must not be in the deployment package, so the Summary line is `tracer=none logger=off metrics=on`. */
export const FORBIDDEN_PACKAGES = Object.freeze(["@aws-lambda-powertools/logger", "@aws-lambda-powertools/tracer", "aws-xray-sdk-core"]);
/** Description of the IAM role. */
export const ROLE_DESCRIPTION = "Throwaway role for the metrics batching live-function verification";
/** Description of the Lambda function. */
export const FUNCTION_DESCRIPTION = "Throwaway function for the metrics batching live-function verification";
/** Longest wait for the fix-check child. */
const FIX_CHECK_TIMEOUT_MS = 30000;
/** Variables that the fix-check child must not inherit. */
const FIX_CHECK_REMOVED_ENV = Object.freeze(["POWERTOOLS_DEV", "POWERTOOLS_METRICS_DISABLED", "AWS_LAMBDA_MAX_CONCURRENCY"]);

/**
 * Logs Insights queries. R counts `REPORT` lines, which proves that the logs of the
 * invocations have arrived. W counts the empty-store warning of Powertools.
 */
export const QUERIES = Object.freeze({
	A: "fields @timestamp, @logStream, operation, ColdStart\n| filter ispresent(ColdStart)\n| sort @timestamp asc",
	B: "filter @type = \"REPORT\" and ispresent(@initDuration)\n| stats count() as newEnvironments",
	D: "fields @timestamp, @logStream, @message\n| filter @message like /\"_aws\"/\n| sort @timestamp asc",
	R: "filter @type = \"REPORT\"\n| stats count() as reports",
	W: "filter @message like /No application metrics to publish/\n| stats count() as warnings"
});

/**
 * Check that the installed package holds the batching fix (Requirement 13.21).
 *
 * Two parts, both on the installed package: the text of `MetricsHelper.js` (exactly one line
 * with `NAMESPACE_MAX_LENGTH = 255`), and the behavior, which `fix-check-child.cjs` shows by
 * counting the EMF documents written after each of five steps. The child is copied to
 * `<functionDir>/fix-check.cjs`, which is outside the zip filter, and run with the Node.js
 * that runs this script.
 *
 * @param {Object} params - Parameters
 * @param {string} params.functionDir - Directory of the function, with `node_modules`
 * @param {string} params.workDir - Temporary work directory, not used
 * @param {(file: string, args: string[], options?: Object) => Promise<{stdout: string, stderr: string}>} params.runProgram - Runs a program with an argument array
 * @returns {Promise<{values: {namespaceLineCount: number, documentsPerStep: string, active: boolean|null}, failure: string|null}>} The values for the Setup results, and a failure message or null
 * @throws {Error} When the installed `MetricsHelper.js` cannot be read
 * @example
 * const { values, failure } = await checkFix({ functionDir, workDir, runProgram });
 */
export async function checkFix({ functionDir, workDir, runProgram }) {
	void workDir;
	const helperPath = path.join(functionDir, "node_modules", "@63klabs", "cache-data", "src", "lib", "utils", "MetricsHelper.js");
	let helper;
	try {
		helper = await fs.readFile(helperPath, "utf8");
	} catch (error) {
		throw new Error(`reading MetricsHelper.js from the installed package failed: ${String(error?.message ?? error)}`, { cause: error });
	}
	const namespaceLineCount = countLines(helper, "NAMESPACE_MAX_LENGTH = 255");
	await fs.copyFile(FIX_CHECK_CHILD_SOURCE, path.join(functionDir, "fix-check.cjs"));
	const env = { ...process.env };
	for (const name of FIX_CHECK_REMOVED_ENV) {
		delete env[name];
	}
	let child = null;
	try {
		// >! The child runs with an argument array and no shell. It makes no network or AWS call
		const { stdout } = await runProgram(process.execPath, ["fix-check.cjs"], { cwd: functionDir, timeoutMs: FIX_CHECK_TIMEOUT_MS, env });
		child = parseFixCheckLine(stdout);
	} catch {
		child = null;
	}
	const verdict = evaluateFixCheck({ namespaceLineCount, child });
	return { values: { ...verdict.values, passed: verdict.pass }, failure: verdict.failure };
}

/**
 * Whether the collected logs are complete: every response that has a request id has its
 * `START` and `REPORT` lines in a new stream, and, for the conditions that run queries A and B,
 * the rows of A from the streams that hold the condition's invocations match the new
 * environments that B counts.
 *
 * @param {{streams: Array<Object>, queries: Object<string, Array<Object>>, responses: Array<Object>}} value - Collected logs with the responses
 * @returns {boolean} True when the logs hold what the handler responses say was written
 * @example
 * isComplete({ streams: [], queries: {}, responses: [] }); // true
 */
export function isComplete(value) {
	const usable = usableResponses(value.responses);
	const found = attributeInvocations(value.streams, usable);
	if (!found.every((attribution) => attribution.found && attribution.hasReport)) {
		return false;
	}
	if ("A" in value.queries && "B" in value.queries) {
		// Count only the ColdStart rows of the streams that hold the condition's invocations, as the evaluators do
		const { streams } = selectConditionStreams(value.streams, usable);
		const rowsA = rowsInStreams(value.queries.A, streams).length;
		return rowsA > 0 && rowsA === countFromRows(value.queries.B, "newEnvironments");
	}
	return true;
}

/**
 * After the logs are collected, record the condition's service name and read CloudWatch
 * Metrics for M1 to M4.
 *
 * Sets `collected.service` first, so the evaluators check the documents against it, and
 * `collected.metrics` (keyed `<operation>/<metric>`) for the conditions that read metrics.
 *
 * @param {import("../verify-live/runner.mjs").RunContext} ctx - Context, with the run id
 * @param {import("./conditions.mjs").ConditionDefinition} definition - The condition
 * @param {Object} collected - Collected data of the condition. Gets `service` and, for M1 to M4, `metrics`
 * @param {number} startMs - Start of the condition
 * @returns {Promise<void>} Resolves when the metrics are read. Reads no metric after an interrupt
 * @throws {Error} When a `get-metric-statistics` call fails
 * @example
 * await afterCollect(ctx, definition, collected, startMs);
 */
export async function afterCollect(ctx, definition, collected, startMs) {
	const service = serviceName(ctx.runId, definition.id);
	collected.service = service;
	if (definition.cloudwatch === null || ctx.isInterrupted()) {
		return;
	}
	ctx.log(`${definition.id}: waiting for CloudWatch Metrics to show the values of the logs (up to 10 minutes)`);
	const polled = await pollConditionMetrics({
		aws: ctx.aws,
		cloudwatch: definition.cloudwatch,
		service,
		collected,
		startMs,
		sleep: ctx.sleep,
		now: ctx.now,
		isInterrupted: ctx.isInterrupted
	});
	collected.metrics = polled.metrics;
	if (polled.timedOut) {
		ctx.log(`${definition.id}: CloudWatch Metrics did not show the expected values in 10 minutes, evaluating what arrived`);
	}
}

/**
 * The metrics batching suite, in the form of the `LiveSuite` typedef that the shared CLI takes.
 *
 * @type {Object}
 */
export const BATCHING_SUITE = Object.freeze({
	title: TITLE,
	scriptPath: "scripts/verify-metrics-batching.mjs",
	resourcePrefix: RESOURCE_PREFIX,
	usage: USAGE,
	parseArgs,
	resourceNames,
	descriptions: Object.freeze({ role: ROLE_DESCRIPTION, function: FUNCTION_DESCRIPTION }),
	// >! No alias, version or provisioned concurrency is ever created, so the policy needs no lambda:ListAliases
	listAliases: false,
	build: Object.freeze({
		functionPackageName: "cachedata-verify-metrics-function",
		handlerSource: HANDLER_SOURCE,
		installPackages: Object.freeze(["@aws-lambda-powertools/metrics@^2"]),
		forbiddenPackages: FORBIDDEN_PACKAGES,
		checkFix
	}),
	setupFromBuild: (build, names) => ({
		commit: build.commit,
		treeStatus: build.treeStatus,
		namespaceLines: build.fix.namespaceLineCount,
		fixDocumentsPerStep: build.fix.documentsPerStep,
		fixPassed: build.fix.passed === true,
		metricsVersion: build.metricsVersion,
		npmLs: build.npmLs,
		functionName: names.functionName
	}),
	selectConditions,
	buildEnvironment,
	queries: QUERIES,
	queryNames,
	hooks: Object.freeze({ isComplete, afterCollect }),
	evaluateCondition,
	makeResult,
	exitCodeFor,
	renderPlan,
	renderCleanupPlan,
	rawBlocks,
	renderReport,
	summaryRows,
	reportExtras: () => ({}),
	failOnAccountIdInReport: true,
	tmpPrefix: "cachedata-verify-metrics-"
});
