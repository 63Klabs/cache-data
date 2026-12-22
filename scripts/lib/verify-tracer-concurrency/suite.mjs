/**
 * The tracer concurrency suite: what the tracer verification gives the shared
 * live-verification library (build settings, Active tracing, queries, fix check, conditions,
 * evaluators and report sections).
 *
 * Spec: .kiro/specs/1-4-2-powertools-tracer-concurrent-cache-and-endpoint (Requirement 12, task 10)
 *
 * @module scripts/lib/verify-tracer-concurrency/suite
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { XRAY_WRITE_POLICY_ARN } from "../verify-live/resources.mjs";
import { DYNAMODB_OPERATIONS, EXPECTED_OPERATION_COUNTS, PACKAGE_OPERATIONS, buildEnvironment, getCondition, queryNames, selectConditions } from "./conditions.mjs";
import { countCodeLines, evaluateCondition, evaluateFixCheck, exitCodeFor, invocationsOf, makeResult } from "./evaluators.mjs";
import { RESOURCE_PREFIX, USAGE, parseArgs, resourceNames } from "./options.mjs";
import { TITLE, renderCleanupPlan, renderPlan } from "./plan.mjs";
import { rawBlocks, renderReport, summaryRows } from "./report.mjs";
import { analyzeTrace } from "./traces.mjs";
import { pollTraces } from "./xray.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** The test handler, copied to `index.js` in the deployment package. */
export const HANDLER_SOURCE = path.join(HERE, "lambda-handler.cjs");

/** Packages that must not be in the deployment package, so the start-up line is `tracer=powertools-tracer logger=off metrics=off`. */
export const FORBIDDEN_PACKAGES = Object.freeze(["@aws-lambda-powertools/logger", "@aws-lambda-powertools/metrics"]);

/** Description of the IAM role. */
export const ROLE_DESCRIPTION = "Throwaway role for the tracer concurrency live-function verification";

/** Description of the Lambda function. */
export const FUNCTION_DESCRIPTION = "Throwaway function for the tracer concurrency live-function verification";

/**
 * Logs Insights queries. S lists the start-up lines, W lists the tracing warnings, and R
 * counts `REPORT` lines, which proves that the logs of the invocations have arrived. S and W
 * keep `@logStream`, so the evaluators use only the streams of the condition's invocations.
 */
export const QUERIES = Object.freeze({
	S: "fields @timestamp, @logStream, @message\n| filter @message like /\\[PowertoolsInit\\]/\n| sort @timestamp asc",
	W: "fields @timestamp, @logStream, @message\n| filter @message like /captureOperation failed|openSubsegment failed|closeSubsegment failed|cannot be called on an AWS Lambda segment|Failed to get the current sub/\n| sort @timestamp asc",
	R: "filter @type = \"REPORT\"\n| stats count() as reports"
});

/**
 * Count the directories named `aws-xray-sdk-core` in a `node_modules` tree. Symbolic links
 * are not followed.
 *
 * @param {string} directory - A `node_modules` directory
 * @returns {Promise<number>} Number of copies
 * @example
 * await countXraySdkCopies("/tmp/work/function/node_modules"); // 1
 */
export async function countXraySdkCopies(directory) {
	let entries;
	try {
		entries = await fs.readdir(directory, { withFileTypes: true });
	} catch {
		return 0;
	}
	let count = 0;
	for (const entry of entries) {
		if (!entry.isDirectory() || entry.isSymbolicLink()) {
			continue;
		}
		const full = path.join(directory, entry.name);
		if (entry.name === "aws-xray-sdk-core") {
			count++;
			count += await countXraySdkCopies(path.join(full, "node_modules"));
		} else if (entry.name.startsWith("@")) {
			count += await countXraySdkCopies(full);
		} else {
			count += await countXraySdkCopies(path.join(full, "node_modules"));
		}
	}
	return count;
}

/**
 * Check that the installed package holds the tracer concurrency fix, and that the
 * deployment package holds one copy of `aws-xray-sdk-core`, so the package's provider and
 * the handler's Tracer share one trace context.
 *
 * @param {Object} params - Parameters
 * @param {string} params.functionDir - Directory of the function, with `node_modules`
 * @param {string} params.workDir - Temporary work directory, not used
 * @param {Function} params.runProgram - Program runner, not used
 * @returns {Promise<{values: Object, failure: string|null}>} The values for the Setup results, and a failure message or null
 * @throws {Error} When an installed source file cannot be read
 * @example
 * const { values, failure } = await checkFix({ functionDir, workDir, runProgram });
 */
export async function checkFix({ functionDir, workDir, runProgram }) {
	void workDir;
	void runProgram;
	const libDir = path.join(functionDir, "node_modules", "@63klabs", "cache-data", "src", "lib");
	const read = async (relative) => {
		try {
			return await fs.readFile(path.join(libDir, relative), "utf8");
		} catch (error) {
			throw new Error(`reading ${relative} from the installed package failed: ${String(error?.message ?? error)}`, { cause: error });
		}
	};
	const [provider, daoCache, daoEndpoint] = await Promise.all([read(path.join("utils", "TracingProvider.js")), read("dao-cache.js"), read("dao-endpoint.js")]);
	const values = {
		captureOperationMethods: provider.split("\n").filter((line) => /^\s*async captureOperation\(/.test(line)).length,
		cacheCallSites: countCodeLines(daoCache, "runTracedOperation(provider, \""),
		endpointCallSites: countCodeLines(daoEndpoint, "runTracedOperation(provider, \""),
		setSegmentCodeLines: countCodeLines(provider, "setSegment("),
		xraySdkCopies: await countXraySdkCopies(path.join(functionDir, "node_modules"))
	};
	const verdict = evaluateFixCheck(values);
	return { values: { ...verdict.values, passed: verdict.pass }, failure: verdict.failure };
}

/**
 * Whether one trace holds what a condition expects, so polling can stop.
 *
 * @param {import("./conditions.mjs").ConditionDefinition} definition - The condition
 * @param {import("./traces.mjs").TraceNode[]} nodes - Nodes of one trace
 * @returns {boolean} For T1 and T2: every package subsegment is there and closed, and each cache-read and cache-write owns a DynamoDB subsegment (its nearest package-operation ancestor is that cache operation). For T3: the Lambda function segment is there
 * @example
 * isTraceComplete(getCondition("T3"), [{ origin: "AWS::Lambda::Function" }]); // true
 */
export function isTraceComplete(definition, nodes) {
	if (definition.expectedParent === null) {
		return nodes.some((node) => node.origin === "AWS::Lambda::Function");
	}
	const analysis = analyzeTrace(nodes, null);
	return PACKAGE_OPERATIONS.every((name) => analysis.counts[name] >= EXPECTED_OPERATION_COUNTS[name])
		&& analysis.unclosed.length === 0
		&& analysis.dynamoByOperation.filter((item) => DYNAMODB_OPERATIONS.includes(item.name)).every((item) => item.dynamo > 0);
}

/**
 * After the logs are collected, read the X-Ray traces of the sampled invocations by id.
 *
 * @param {import("../verify-live/runner.mjs").RunContext} ctx - Context
 * @param {import("./conditions.mjs").ConditionDefinition} definition - The condition
 * @param {Object} collected - Collected data of the condition. Gets `traces`
 * @param {number} startMs - Start of the condition, not used
 * @returns {Promise<void>} Resolves when the traces are read. Reads nothing after an interrupt
 * @throws {Error} When a `batch-get-traces` call fails
 * @example
 * await afterCollect(ctx, definition, collected, startMs);
 */
export async function afterCollect(ctx, definition, collected, startMs) {
	void startMs;
	const traceIds = [...new Set(invocationsOf(collected).filter(({ header }) => header.sampled === true && header.root !== null).map(({ header }) => header.root))];
	if (traceIds.length === 0 || ctx.isInterrupted()) {
		collected.traces = { nodes: {}, unprocessed: [], polls: 0, timedOut: false };
		return;
	}
	ctx.log(`${definition.id}: waiting for X-Ray to show ${traceIds.length} trace(s) (up to 5 minutes)`);
	collected.traces = await pollTraces({
		aws: ctx.aws,
		traceIds,
		isTraceComplete: (nodes) => isTraceComplete(getCondition(definition.id), nodes),
		isInterrupted: ctx.isInterrupted,
		sleep: ctx.sleep,
		now: ctx.now
	});
	if (collected.traces.timedOut) {
		ctx.log(`${definition.id}: X-Ray did not show complete traces in 5 minutes, evaluating what arrived`);
	}
}

/**
 * The tracer concurrency suite, in the form of the `LiveSuite` typedef that the shared CLI takes.
 *
 * @type {Object}
 */
export const TRACER_SUITE = Object.freeze({
	title: TITLE,
	scriptPath: "scripts/verify-tracer-concurrency.mjs",
	resourcePrefix: RESOURCE_PREFIX,
	usage: USAGE,
	parseArgs,
	resourceNames,
	descriptions: Object.freeze({ role: ROLE_DESCRIPTION, function: FUNCTION_DESCRIPTION }),
	// >! No alias, version or provisioned concurrency is ever created, so the policy needs no lambda:ListAliases
	listAliases: false,
	tracingMode: "Active",
	// >! The only extra policy is the AWS managed X-Ray write policy, which Active tracing needs
	extraPolicyArns: Object.freeze([XRAY_WRITE_POLICY_ARN]),
	build: Object.freeze({
		functionPackageName: "cachedata-verify-tracer-function",
		handlerSource: HANDLER_SOURCE,
		installPackages: Object.freeze(["@aws-lambda-powertools/tracer@^2"]),
		forbiddenPackages: FORBIDDEN_PACKAGES,
		versionPackage: "@aws-lambda-powertools/tracer",
		checkFix
	}),
	setupFromBuild: (build, names) => ({
		commit: build.commit,
		treeStatus: build.treeStatus,
		captureOperationMethods: build.fix.captureOperationMethods,
		cacheCallSites: build.fix.cacheCallSites,
		endpointCallSites: build.fix.endpointCallSites,
		setSegmentCodeLines: build.fix.setSegmentCodeLines,
		xraySdkCopies: build.fix.xraySdkCopies,
		fixPassed: build.fix.passed === true,
		tracerVersion: build.packageVersion,
		npmLs: build.npmLs,
		functionName: names.functionName
	}),
	selectConditions,
	buildEnvironment,
	queries: QUERIES,
	queryNames,
	hooks: Object.freeze({ afterCollect }),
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
	tmpPrefix: "cachedata-verify-tracer-"
});
