/**
 * Building blocks of the plan that a live-verification script prints before it creates
 * anything, and in `--dry-run`.
 *
 * Pure: builds text. No AWS call. Each suite composes its own plan from these lines.
 *
 * @module scripts/lib/verify-live/plan
 */

/** Printed in place of a value that the script only learns at run time. */
export const UNRESOLVED = "<resolved at run time>";

/**
 * The lines of the Target block of a plan, without its heading.
 *
 * @param {Object} params - Parameters
 * @param {{account: string, arn: string}|null} params.identity - Caller identity, or null in a dry run
 * @param {string|null} params.region - Region, or null when only known at run time
 * @param {string|null} params.profile - AWS CLI profile, or null for the default credentials
 * @param {string} params.runId - The run id
 * @returns {string[]} Five lines: account, caller, Region, profile and run id
 * @example
 * targetLines({ identity: null, region: "us-east-1", profile: null, runId: "3fa9c01b" })[2]; // "  Region:       us-east-1"
 */
export function targetLines({ identity, region, profile, runId }) {
	return [
		`  Account:      ${identity ? identity.account : UNRESOLVED + " (aws sts get-caller-identity)"}`,
		`  Caller:       ${identity ? identity.arn : UNRESOLVED}`,
		`  Region:       ${region ?? UNRESOLVED}`,
		`  Profile:      ${profile ?? "(default credentials)"}`,
		`  Run id:       ${runId}`
	];
}

/**
 * The line of a condition that lists its Lambda environment variables.
 *
 * @param {Object<string, string>} variables - All variables of the condition
 * @returns {string} The line, indented under the condition
 * @example
 * environmentLine({ VERIFY_RUN: "c1" }); // "      environment: VERIFY_RUN=c1"
 */
export function environmentLine(variables) {
	return `      environment: ${Object.entries(variables).map(([key, value]) => `${key}=${value}`).join(" ")}`;
}

/**
 * The line of a condition that says how it invokes the function.
 *
 * @param {{invocations: number, mode: "sequential"|"parallel"}} condition - The condition
 * @returns {string} The line, indented under the condition
 * @example
 * invocationLine({ invocations: 5, mode: "sequential" }); // "      invocations: 5 one after another"
 */
export function invocationLine(condition) {
	const how = condition.mode === "parallel" ? `${condition.invocations} at the same time` : `${condition.invocations} one after another`;
	return `      invocations: ${how}`;
}

/**
 * Render the plan of a `--cleanup` run.
 *
 * @param {Object} params - Parameters
 * @param {string} params.title - First line of the plan, for example `ColdStart live-function verification: cleanup`
 * @param {string} params.runId - The run id to clean up
 * @param {{role: string, functionName: string, logGroup: string}} params.names - Resource names of the run
 * @param {string|null} params.region - Region, or null when only known at run time
 * @param {{account: string, arn: string}|null} params.identity - Caller identity, or null in a dry run
 * @param {string} [params.functionNote] - Text after the function name, for example ` (with its aliases and versions)`
 * @param {string[]} [params.extraTargets] - More lines for the list of resources, after the role
 * @param {string[]} [params.detachedPolicies] - Names of the managed policies detached from the role. Default `["AWSLambdaBasicExecutionRole"]`
 * @returns {string} Plan text
 * @example
 * renderCleanupPlan({ title: "Example: cleanup", runId: "3fa9c01b", names, region: "us-east-1", identity: null });
 */
export function renderCleanupPlan({ title, runId, names, region, identity, functionNote = "", extraTargets = [], detachedPolicies = ["AWSLambdaBasicExecutionRole"] }) {
	return [
		title,
		"",
		`  Account:  ${identity ? identity.account : UNRESOLVED}`,
		`  Region:   ${region ?? UNRESOLVED}`,
		`  Run id:   ${runId}`,
		"",
		"Deletes these resources by their exact names, if they exist:",
		`  Lambda function  ${names.functionName}${functionNote}`,
		`  Log group        ${names.logGroup}`,
		`  IAM role         ${names.role} (after detaching ${detachedPolicies.join(" and ")})`,
		...extraTargets,
		"Nothing else is listed, scanned or deleted. A resource that is already gone is not an error.",
		""
	].join("\n");
}
