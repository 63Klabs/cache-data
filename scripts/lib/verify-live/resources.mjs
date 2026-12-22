/**
 * Creates and deletes the throwaway IAM role and Lambda function of a live verification.
 *
 * `cleanupRun()` is the only code that deletes anything. It names each resource by
 * its exact, deterministic name `<prefix><runId>` (role, function, and log group
 * `/aws/lambda/<name>`). It never lists or scans by prefix, and nothing is tagged,
 * so the run id in the name is the only link between a run and its resources.
 *
 * @module scripts/lib/verify-live/resources
 */

import { isAccessDenied, isNotFound, missingAction } from "./aws-cli.mjs";
import { defaultSleep, retryWhile } from "./poll.mjs";

/** Managed policy that gives the function permission to write logs, and nothing else. */
export const BASIC_EXECUTION_POLICY_ARN = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole";

/** Managed policy that lets the function send trace data to X-Ray. A suite with Active tracing attaches it as an extra policy. */
export const XRAY_WRITE_POLICY_ARN = "arn:aws:iam::aws:policy/AWSXRayDaemonWriteAccess";

/** Tracing modes that a suite may set on the function. `PassThrough` is the default. */
export const TRACING_MODES = Object.freeze(["PassThrough", "Active"]);

/** An AWS managed policy ARN. Suites may attach only AWS managed policies, never a customer policy. */
export const MANAGED_POLICY_ARN_PATTERN = /^arn:aws:iam::aws:policy\/[A-Za-z0-9/_+=,.@-]+$/;

/** Longest wait for a new role to be usable by Lambda, in milliseconds. */
export const IAM_PROPAGATION_TIMEOUT_MS = 60000;

/** Wait between `create-function` attempts while the role propagates. */
export const IAM_PROPAGATION_INTERVAL_MS = 5000;

const TRUST_POLICY = JSON.stringify({
	Version: "2012-10-17",
	Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }]
});

/** Timeout of the AWS CLI waiters, which poll for up to 5 minutes. */
const WAITER_TIMEOUT_MS = 360000;

/**
 * Whether `create-function` failed only because the new role is not usable yet.
 *
 * @param {unknown} error - The error
 * @returns {boolean} True for "role cannot be assumed", and for "does not have permissions to call PutTraceSegments", which Lambda returns for Active tracing while an attached X-Ray policy propagates
 * @example
 * isRolePropagationError(new Error("The role defined for the function cannot be assumed by Lambda")); // true
 */
export function isRolePropagationError(error) {
	// A policy attached just before create-function may not be visible to Lambda yet. With Active tracing, Lambda then says the role cannot call PutTraceSegments
	return /cannot be assumed|does not have permissions to call PutTraceSegments/i.test(`${error?.stderr ?? ""} ${error?.message ?? ""}`);
}

/**
 * Create the IAM role and attach `AWSLambdaBasicExecutionRole`, then each extra AWS managed
 * policy of the suite. The role is not tagged.
 *
 * @param {Object} params - Parameters
 * @param {import("./aws-cli.mjs").AwsCli} params.aws - AWS CLI caller
 * @param {{role: string, functionName: string, logGroup: string}} params.names - Resource names
 * @param {string} params.description - Description of the role
 * @param {string[]} [params.extraPolicyArns] - AWS managed policies to attach after the basic one, for example `[XRAY_WRITE_POLICY_ARN]`. Default: none
 * @returns {Promise<string>} The role ARN
 * @throws {Error} When the CLI fails. When `create-role` itself is refused with an access-denied error, the error has `nothingCreated` set to true
 * @example
 * const roleArn = await createRole({ aws, names, description: "Throwaway role for an example verification" });
 */
export async function createRole({ aws, names, description, extraPolicyArns = [] }) {
	let created;
	try {
		created = await aws.json([
			"iam", "create-role",
			"--role-name", names.role,
			"--assume-role-policy-document", TRUST_POLICY,
			"--description", description
		]);
	} catch (error) {
		// An access-denied answer means IAM refused the call, so no role exists. Cleanup has nothing to do
		if (isAccessDenied(error)) {
			error.nothingCreated = true;
		}
		throw error;
	}
	await aws.run(["iam", "attach-role-policy", "--role-name", names.role, "--policy-arn", BASIC_EXECUTION_POLICY_ARN]);
	for (const policyArn of extraPolicyArns) {
		await aws.run(["iam", "attach-role-policy", "--role-name", names.role, "--policy-arn", policyArn]);
	}
	return created.Role.Arn;
}

/**
 * Create the function and wait until it is active. The function is not tagged.
 *
 * `create-function` is retried while Lambda says the new role cannot be assumed yet.
 *
 * @param {Object} params - Parameters
 * @param {import("./aws-cli.mjs").AwsCli} params.aws - AWS CLI caller
 * @param {{role: string, functionName: string, logGroup: string}} params.names - Resource names
 * @param {string} params.roleArn - Role ARN
 * @param {string} params.zipPath - Deployment package path
 * @param {string} params.runtime - Runtime
 * @param {string} params.arch - Architecture
 * @param {string} params.description - Description of the function
 * @param {"PassThrough"|"Active"} [params.tracingMode] - X-Ray tracing mode. Default `PassThrough`. `Active` needs an X-Ray write policy on the role
 * @param {(ms: number) => Promise<void>} [params.sleep] - Wait function
 * @param {() => number} [params.now] - Clock
 * @returns {Promise<void>} Resolves when the function is active
 * @throws {Error} When the CLI fails for a reason other than role propagation, or propagation takes over 60 seconds
 * @example
 * await createFunction({ aws, names, roleArn, zipPath: "/tmp/function.zip", runtime: "nodejs22.x", arch: "x86_64", description: "Throwaway function for an example verification" });
 */
export async function createFunction({ aws, names, roleArn, zipPath, runtime, arch, description, tracingMode = "PassThrough", sleep = defaultSleep, now = Date.now }) {
	await retryWhile({
		fn: () => aws.json([
			"lambda", "create-function",
			"--function-name", names.functionName,
			"--runtime", runtime,
			"--architectures", arch,
			"--handler", "index.handler",
			"--role", roleArn,
			"--zip-file", `fileb://${zipPath}`,
			"--memory-size", "512",
			"--timeout", "30",
			"--environment", JSON.stringify({ Variables: { VERIFY_RUN: "setup" } }),
			"--tracing-config", `Mode=${tracingMode}`,
			"--logging-config", "LogFormat=Text",
			"--description", description
		], { timeoutMs: 180000 }),
		shouldRetry: isRolePropagationError,
		intervalMs: IAM_PROPAGATION_INTERVAL_MS,
		timeoutMs: IAM_PROPAGATION_TIMEOUT_MS,
		sleep,
		now
	});
	await aws.run(["lambda", "wait", "function-active", "--function-name", names.functionName], { timeoutMs: WAITER_TIMEOUT_MS });
}

/**
 * Replace all environment variables of the function and wait for the update.
 *
 * @param {Object} params - Parameters
 * @param {import("./aws-cli.mjs").AwsCli} params.aws - AWS CLI caller
 * @param {string} params.functionName - Function name
 * @param {Object<string, string>} params.variables - The complete set of variables
 * @returns {Promise<void>} Resolves when the update finished
 * @throws {Error} When the CLI fails
 * @example
 * await setEnvironment({ aws, functionName, variables: { VERIFY_RUN: "c1" } });
 */
export async function setEnvironment({ aws, functionName, variables }) {
	await aws.run(["lambda", "update-function-configuration", "--function-name", functionName, "--environment", JSON.stringify({ Variables: variables })]);
	await aws.run(["lambda", "wait", "function-updated", "--function-name", functionName], { timeoutMs: WAITER_TIMEOUT_MS });
}

/**
 * Remove the provisioned-concurrency configuration, the alias and the version that a condition made.
 *
 * Runs in the `finally` of that condition so billing stops before the report is written. Each step
 * tolerates a resource that is already gone.
 *
 * @param {Object} params - Parameters
 * @param {import("./aws-cli.mjs").AwsCli} params.aws - AWS CLI caller
 * @param {{functionName: string, alias: string}} params.names - Resource names. `alias` is the alias that the condition created
 * @param {string|null} params.version - Published version, or null when none was published
 * @returns {Promise<Array<{action: string, target: string, status: string, detail?: string}>>} Steps taken
 * @example
 * const steps = await cleanupProvisioned({ aws, names, version: "1" });
 */
export async function cleanupProvisioned({ aws, names, version }) {
	const steps = [];
	await attempt(steps, "delete provisioned concurrency", `${names.functionName}:${names.alias}`, () => aws.run(["lambda", "delete-provisioned-concurrency-config", "--function-name", names.functionName, "--qualifier", names.alias]));
	await attempt(steps, "delete alias", `${names.functionName}:${names.alias}`, () => aws.run(["lambda", "delete-alias", "--function-name", names.functionName, "--name", names.alias]));
	if (version) {
		await attempt(steps, "delete version", `${names.functionName}:${version}`, () => aws.run(["lambda", "delete-function", "--function-name", names.functionName, "--qualifier", String(version)]));
	}
	return steps;
}

function failureStep(action, target, error) {
	const step = { action, target, status: "failed", detail: String(error?.message ?? error).split("\n")[0] };
	if (isAccessDenied(error)) {
		step.missingAction = missingAction(error);
	}
	return step;
}

async function attempt(steps, action, target, fn) {
	try {
		await fn();
		steps.push({ action, target, status: "deleted" });
	} catch (error) {
		steps.push(isNotFound(error) ? { action, target, status: "absent" } : failureStep(action, target, error));
	}
}

/**
 * Delete what a run created. Idempotent.
 *
 * Every call names a resource by its exact name for this run: the function and the
 * role `<prefix><runId>`, and the log group `/aws/lambda/<prefix><runId>`. No call
 * lists or scans for names, so no resource of another name is touched. A resource
 * that does not exist (NotFound, NoSuchEntity) is `absent`, not a failure.
 *
 * Order: provisioned-concurrency configurations and aliases, the function (with its
 * versions), the log group, then the role: the extra managed policies of the suite and
 * the basic execution policy are detached, then the role is deleted. A role that was created but never had the
 * policy attached is deleted too. A failed step does not stop the later ones.
 *
 * With `listAliases` false the function has no alias, so `list-aliases` and the alias
 * steps are skipped and the role of the caller needs no `lambda:ListAliases`.
 *
 * @param {Object} params - Parameters
 * @param {import("./aws-cli.mjs").AwsCli} params.aws - AWS CLI caller
 * @param {{role: string, functionName: string, logGroup: string}} params.names - Names from `resourceNames()`. Nothing else is deleted
 * @param {boolean} [params.listAliases] - Whether to list and delete aliases. Defaults to true
 * @param {string[]} [params.extraPolicyArns] - The extra AWS managed policies that `createRole()` attached. Each is detached by ARN before the basic policy. Default: none
 * @returns {Promise<{ok: boolean, steps: Array<{action: string, target: string, status: "deleted"|"absent"|"failed", detail?: string, missingAction?: string|null}>}>} Outcome. `ok` is false when a deletion failed. A failed step that was refused for permission has `missingAction`
 * @example
 * const { ok, steps } = await cleanupRun({ aws, names: resourceNames("coldstart-verify-", "3fa9c01b"), listAliases: true });
 */
export async function cleanupRun({ aws, names, listAliases = true, extraPolicyArns = [] }) {
	const steps = [];

	// Function, with aliases and provisioned concurrency. A function that does not exist makes list-aliases fail with NotFound, and delete-function then reports it absent
	let aliases = [];
	if (listAliases) {
		try {
			const listed = await aws.json(["lambda", "list-aliases", "--function-name", names.functionName]);
			aliases = (listed?.Aliases ?? []).map((alias) => alias.Name);
		} catch (error) {
			if (!isNotFound(error)) {
				steps.push(failureStep("list aliases", names.functionName, error));
			}
		}
	}
	for (const alias of aliases) {
		await attempt(steps, "delete provisioned concurrency", `${names.functionName}:${alias}`, () => aws.run(["lambda", "delete-provisioned-concurrency-config", "--function-name", names.functionName, "--qualifier", alias]));
		await attempt(steps, "delete alias", `${names.functionName}:${alias}`, () => aws.run(["lambda", "delete-alias", "--function-name", names.functionName, "--name", alias]));
	}
	await attempt(steps, "delete function", names.functionName, () => aws.run(["lambda", "delete-function", "--function-name", names.functionName]));

	// Log group
	await attempt(steps, "delete log group", names.logGroup, () => aws.run(["logs", "delete-log-group", "--log-group-name", names.logGroup]));

	// Role. Each policy that createRole() attaches is detached by ARN, so no get-role or list call is needed. NoSuchEntity means it was never attached, or the role is gone
	for (const policyArn of extraPolicyArns) {
		await attempt(steps, "detach role policy", `${names.role} ${policyArn}`, () => aws.run(["iam", "detach-role-policy", "--role-name", names.role, "--policy-arn", policyArn]));
	}
	await attempt(steps, "detach role policy", `${names.role} ${BASIC_EXECUTION_POLICY_ARN}`, () => aws.run(["iam", "detach-role-policy", "--role-name", names.role, "--policy-arn", BASIC_EXECUTION_POLICY_ARN]));
	await attempt(steps, "delete role", names.role, () => aws.run(["iam", "delete-role", "--role-name", names.role]));

	return { ok: steps.every((step) => step.status !== "failed"), steps };
}
