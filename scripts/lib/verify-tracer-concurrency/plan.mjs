/**
 * The plan that the tracer concurrency script prints before it creates anything, and in
 * `--dry-run`.
 *
 * Pure: builds text from options. No AWS call.
 *
 * @module scripts/lib/verify-tracer-concurrency/plan
 */
import { UNRESOLVED, environmentLine, invocationLine, renderCleanupPlan as renderSharedCleanupPlan, targetLines } from "../verify-live/plan.mjs";
import { ENDPOINT_HOST, buildEnvironment, selectConditions } from "./conditions.mjs";
import { cacheName, resourceNames } from "./options.mjs";

export { UNRESOLVED };

/** Title of the plan and the report. */
export const TITLE = "Tracer concurrency live-function verification";

/**
 * Render the plan of a verification run.
 *
 * @param {Object} params - Parameters
 * @param {Object} params.options - Parsed options
 * @param {string} params.runId - The run id
 * @param {string|null} params.region - Region, or null when only known at run time
 * @param {{account: string, arn: string}|null} params.identity - Caller identity, or null in a dry run
 * @param {string} params.reportPath - Where the report will be written
 * @returns {string} Plan text
 * @throws {Error} When the run id is not valid
 * @example
 * renderPlan({ options, runId: "3fa9c01b", region: "us-east-1", identity: null, reportPath: "./.verify-output/3fa9c01b/report.md" });
 */
export function renderPlan({ options, runId, region, identity, reportPath }) {
	const names = resourceNames(runId);
	const lines = [];
	lines.push(TITLE);
	lines.push("");
	lines.push("Target");
	lines.push(...targetLines({ identity, region, profile: options.profile, runId }));
	lines.push("");
	lines.push("Resources the script will create in that account and Region");
	lines.push(`  IAM role         ${names.role}   (AWSLambdaBasicExecutionRole and AWSXRayDaemonWriteAccess attached)`);
	lines.push(`  Lambda function  ${names.functionName}   (${options.runtime}, ${options.arch}, 512 MB, 30 s, Text logs, X-Ray Active, no layer, no VPC)`);
	lines.push(`  Log group        ${names.logGroup}   (created by Lambda on the first invocation)`);
	lines.push("  X-Ray traces     one per sampled invocation, kept by X-Ray for 30 days (not deletable)");
	lines.push("  Nothing is tagged. Each resource is found again by its exact name, which holds the run id.");
	lines.push("The script deletes the role, the function and the log group when it ends, on an error and on Ctrl-C. It reads and changes nothing else.");
	lines.push("");
	lines.push("Never created");
	lines.push(`  DynamoDB table and S3 bucket both named ${cacheName(runId)}`);
	lines.push("  The function is pointed at this name, nothing of that name is created, and the role has no DynamoDB or S3 access.");
	lines.push("");
	lines.push("URLs the function calls");
	lines.push(`  https://${ENDPOINT_HOST}/   (answers 200)`);
	lines.push("");
	lines.push("Conditions");
	for (const condition of selectConditions(options)) {
		lines.push(`  ${condition.id}  ${condition.summary.replace(/`/g, "")}`);
		lines.push(invocationLine(condition));
		lines.push(environmentLine(buildEnvironment(condition, { runId })));
	}
	lines.push("");
	lines.push("Local");
	lines.push("  Builds a deployment package in a temporary directory from `npm pack` of this working tree");
	lines.push("  plus @aws-lambda-powertools/tracer@^2 from the npm registry, then deletes the directory");
	lines.push(`  Report: ${reportPath}`);
	lines.push("  Expected duration: about 10 to 20 minutes (CloudWatch Logs and X-Ray need time to show the data)");
	lines.push("");
	return lines.join("\n");
}

/**
 * Render the plan of a `--cleanup` run.
 *
 * @param {Object} params - Parameters
 * @param {string} params.runId - The run id to clean up
 * @param {string|null} params.region - Region, or null when only known at run time
 * @param {{account: string, arn: string}|null} params.identity - Caller identity, or null in a dry run
 * @returns {string} Plan text
 * @throws {Error} When the run id is not valid
 * @example
 * renderCleanupPlan({ runId: "3fa9c01b", region: "us-east-1", identity: null });
 */
export function renderCleanupPlan({ runId, region, identity }) {
	return renderSharedCleanupPlan({
		title: `${TITLE}: cleanup`,
		runId,
		names: resourceNames(runId),
		region,
		identity,
		detachedPolicies: ["AWSXRayDaemonWriteAccess", "AWSLambdaBasicExecutionRole"]
	});
}
