/**
 * The plan that the script prints before it creates anything, and in `--dry-run`.
 *
 * Pure: builds text from options. No AWS call.
 *
 * @module scripts/lib/verify-coldstart/plan
 */

import { ALIAS_NAME, buildEnvironment, selectConditions } from "./conditions.mjs";
import { resourceNames } from "./options.mjs";

/** Printed in place of a value that the script only learns at run time. */
export const UNRESOLVED = "<resolved at run time>";

/**
 * Render the plan of a verification run.
 *
 * @param {Object} params - Parameters
 * @param {import("./options.mjs").Options} params.options - Parsed options
 * @param {string} params.runId - The run id
 * @param {string|null} params.region - Region, or null when only known at run time
 * @param {{account: string, arn: string}|null} params.identity - Caller identity, or null in a dry run
 * @param {string} params.reportPath - Where the report will be written
 * @returns {string} Plan text
 * @example
 * renderPlan({ options, runId: "3fa9c01b", region: "us-east-1", identity: null, reportPath: "./.verify-output/3fa9c01b/report.md" });
 */
export function renderPlan({ options, runId, region, identity, reportPath }) {
	const names = resourceNames(runId);
	const conditions = selectConditions(options);
	const lines = [];
	lines.push("ColdStart live-function verification");
	lines.push("");
	lines.push("Target");
	lines.push(`  Account:      ${identity ? identity.account : UNRESOLVED + " (aws sts get-caller-identity)"}`);
	lines.push(`  Caller:       ${identity ? identity.arn : UNRESOLVED}`);
	lines.push(`  Region:       ${region ?? UNRESOLVED}`);
	lines.push(`  Profile:      ${options.profile ?? "(default credentials)"}`);
	lines.push(`  Run id:       ${runId}`);
	lines.push("");
	lines.push("Resources the script will create in that account and Region");
	lines.push(`  IAM role         ${names.role}   (only AWSLambdaBasicExecutionRole attached)`);
	lines.push(`  Lambda function  ${names.functionName}   (${options.runtime}, ${options.arch}, 512 MB, 30 s, Text logs, X-Ray off, no layer, no VPC)`);
	lines.push(`  Log group        ${names.logGroup}   (created by Lambda on the first invocation)`);
	if (options.withC6) {
		lines.push(`  C6 only          one published version, alias ${ALIAS_NAME}, 1 unit of provisioned concurrency (billed while it exists)`);
	}
	lines.push("  Nothing is tagged. Each resource is found again by its exact name, which holds the run id.");
	lines.push("The script deletes all of them when it ends, on an error and on Ctrl-C. It reads and changes nothing else.");
	lines.push("");
	lines.push("Conditions");
	for (const condition of conditions) {
		const variables = Object.entries(buildEnvironment(condition)).map(([key, value]) => `${key}=${value}`).join(" ");
		const how = condition.mode === "parallel" ? `${condition.invocations} at the same time` : `${condition.invocations} one after another`;
		lines.push(`  ${condition.id}  ${condition.summary.replace(/`/g, "")}`);
		lines.push(`      invocations: ${how}`);
		lines.push(`      environment: ${variables}`);
	}
	if (!options.withC6) {
		lines.push("  C6 is not run (add --with-c6 to include it)");
	}
	lines.push("");
	lines.push("Local");
	lines.push("  Builds a deployment package in a temporary directory from `npm pack` of this working tree");
	lines.push("  plus @aws-lambda-powertools/metrics@^2 from the npm registry, then deletes the directory");
	lines.push(`  Report: ${reportPath}`);
	lines.push("  Expected duration: about 15 to 30 minutes (CloudWatch Logs and Metrics need time to ingest)");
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
 * @example
 * renderCleanupPlan({ runId: "3fa9c01b", region: "us-east-1", identity: null });
 */
export function renderCleanupPlan({ runId, region, identity }) {
	const names = resourceNames(runId);
	return [
		"ColdStart live-function verification: cleanup",
		"",
		`  Account:  ${identity ? identity.account : UNRESOLVED}`,
		`  Region:   ${region ?? UNRESOLVED}`,
		`  Run id:   ${runId}`,
		"",
		"Deletes these resources by their exact names, if they exist:",
		`  Lambda function  ${names.functionName} (with its aliases, provisioned concurrency and versions)`,
		`  Log group        ${names.logGroup}`,
		`  IAM role         ${names.role} (after detaching AWSLambdaBasicExecutionRole)`,
		"Nothing else is listed, scanned or deleted. A resource that is already gone is not an error.",
		""
	].join("\n");
}
