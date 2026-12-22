/**
 * The ColdStart suite: what the ColdStart verification gives the shared live-verification
 * library (build settings, queries, fix check, conditions, evaluators and report sections).
 *
 * @module scripts/lib/verify-coldstart/suite
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { countLines } from "../verify-live/log-analysis.mjs";
import { RESOURCE_PREFIX, buildEnvironment, selectConditions } from "./conditions.mjs";
import { evaluateCondition, exitCodeFor, makeResult } from "./evaluators.mjs";
import { USAGE, parseArgs, resourceNames } from "./options.mjs";
import { renderCleanupPlan, renderPlan } from "./plan.mjs";
import { rawBlocks, renderReport, summaryRows } from "./report.mjs";
import { FUNCTION_DESCRIPTION, ROLE_DESCRIPTION } from "./resources.mjs";
import { afterCollect, beforeCondition, isComplete, runSteps } from "./steps.mjs";

/** The test handler, copied to `index.js` in the deployment package. */
export const HANDLER_SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), "lambda-handler.cjs");

/** Packages that must not be in the deployment package. */
export const FORBIDDEN_PACKAGES = Object.freeze(["@aws-lambda-powertools/logger", "@aws-lambda-powertools/tracer", "aws-xray-sdk-core"]);

/**
 * Logs Insights queries. A to D are those of VERIFICATION.md. R counts `REPORT` lines,
 * which proves that the logs of the invocations have arrived.
 */
export const QUERIES = Object.freeze({
	A: "fields @timestamp, @logStream, operation, ColdStart\n| filter ispresent(ColdStart)\n| sort @timestamp asc",
	B: "filter @type = \"REPORT\" and ispresent(@initDuration)\n| stats count() as newEnvironments",
	C: "fields @timestamp, @logStream, operation, EndpointLatency, ColdStart\n| filter operation = \"endpoint-request\"\n| sort @timestamp asc",
	D: "fields @timestamp, @logStream, @message\n| filter @message like /\"_aws\"/\n| sort @timestamp asc",
	R: "filter @type = \"REPORT\"\n| stats count() as reports"
});

/** Insights queries that each condition needs. */
export const QUERIES_BY_CONDITION = Object.freeze({
	C1: ["A", "B", "R"],
	C2: ["A", "B", "C", "R"],
	C3: ["A", "B", "R"],
	C4: ["D", "R"],
	C5: ["D", "R"],
	C6: ["A", "R"]
});

/**
 * Check that the installed `MetricsHelper.js` holds the ColdStart fix: no line with
 * `markWarm` and at least one line with `lambda-init`.
 *
 * @param {Object} params - Parameters
 * @param {string} params.functionDir - Directory of the function, with `node_modules`
 * @returns {Promise<{values: {markWarmCount: number, lambdaInitCount: number}, failure: string|null}>} The counts, and a failure message or null
 * @throws {Error} When the installed `MetricsHelper.js` cannot be read
 * @example
 * const { values, failure } = await checkFix({ functionDir });
 */
export async function checkFix({ functionDir }) {
	const helperPath = path.join(functionDir, "node_modules", "@63klabs", "cache-data", "src", "lib", "utils", "MetricsHelper.js");
	let helper;
	try {
		helper = await fs.readFile(helperPath, "utf8");
	} catch (error) {
		throw new Error(`reading MetricsHelper.js from the installed package failed: ${String(error?.message ?? error)}`, { cause: error });
	}
	const markWarmCount = countLines(helper, "markWarm");
	const lambdaInitCount = countLines(helper, "lambda-init");
	const failure = markWarmCount !== 0 || lambdaInitCount < 1
		? `The package does not hold the fix: markWarm count ${markWarmCount} (expected 0), lambda-init count ${lambdaInitCount} (expected 1 or more)`
		: null;
	return { values: { markWarmCount, lambdaInitCount }, failure };
}

/**
 * The ColdStart suite, in the form of the `LiveSuite` typedef that the shared CLI takes.
 *
 * @type {Object}
 */
export const COLDSTART_SUITE = Object.freeze({
	title: "ColdStart live-function verification",
	scriptPath: "scripts/verify-coldstart.mjs",
	resourcePrefix: RESOURCE_PREFIX,
	usage: USAGE,
	parseArgs,
	resourceNames,
	descriptions: Object.freeze({ role: ROLE_DESCRIPTION, function: FUNCTION_DESCRIPTION }),
	listAliases: true,
	build: Object.freeze({
		functionPackageName: "coldstart-verify-function",
		handlerSource: HANDLER_SOURCE,
		installPackages: Object.freeze(["@aws-lambda-powertools/metrics@^2"]),
		forbiddenPackages: FORBIDDEN_PACKAGES,
		checkFix
	}),
	setupFromBuild: (build, names) => ({
		commit: build.commit,
		treeStatus: build.treeStatus,
		markWarmCount: build.fix.markWarmCount,
		lambdaInitCount: build.fix.lambdaInitCount,
		npmLs: build.npmLs,
		functionName: names.functionName
	}),
	selectConditions,
	buildEnvironment,
	queries: QUERIES,
	queryNames: (id) => QUERIES_BY_CONDITION[id],
	hooks: Object.freeze({ beforeCondition, runSteps, isComplete, afterCollect }),
	evaluateCondition,
	makeResult,
	exitCodeFor,
	renderPlan,
	renderCleanupPlan,
	rawBlocks,
	renderReport,
	summaryRows,
	reportExtras: (options) => ({ withC6: options.withC6 }),
	failOnAccountIdInReport: false,
	tmpPrefix: "coldstart-verify-"
});
