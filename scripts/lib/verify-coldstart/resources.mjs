/**
 * Creates and deletes the throwaway IAM role and Lambda function of the ColdStart
 * verification.
 *
 * Binds the shared code of `scripts/lib/verify-live/resources.mjs` to the descriptions
 * of the ColdStart resources and to the names `coldstart-verify-<runId>`. Cleanup lists
 * and deletes aliases, because C6 creates one.
 *
 * @module scripts/lib/verify-coldstart/resources
 */

import {
	BASIC_EXECUTION_POLICY_ARN,
	IAM_PROPAGATION_INTERVAL_MS,
	IAM_PROPAGATION_TIMEOUT_MS,
	cleanupProvisioned,
	cleanupRun as cleanupSharedRun,
	createFunction as createSharedFunction,
	createRole as createSharedRole,
	isRolePropagationError,
	setEnvironment
} from "../verify-live/resources.mjs";
import { resourceNames } from "./options.mjs";

export { BASIC_EXECUTION_POLICY_ARN, IAM_PROPAGATION_INTERVAL_MS, IAM_PROPAGATION_TIMEOUT_MS, cleanupProvisioned, isRolePropagationError, setEnvironment };

/** Description of the IAM role. */
export const ROLE_DESCRIPTION = "Throwaway role for the ColdStart live-function verification";

/** Description of the Lambda function. */
export const FUNCTION_DESCRIPTION = "Throwaway function for the ColdStart live-function verification";

/**
 * Create the IAM role and attach `AWSLambdaBasicExecutionRole`. The role is not tagged.
 *
 * @param {Object} params - Parameters
 * @param {import("../verify-live/aws-cli.mjs").AwsCli} params.aws - AWS CLI caller
 * @param {ReturnType<typeof resourceNames>} params.names - Resource names
 * @returns {Promise<string>} The role ARN
 * @throws {Error} When the CLI fails. When `create-role` itself is refused with an access-denied error, the error has `nothingCreated` set to true
 * @example
 * const roleArn = await createRole({ aws, names });
 */
export async function createRole({ aws, names }) {
	return createSharedRole({ aws, names, description: ROLE_DESCRIPTION });
}

/**
 * Create the function and wait until it is active. The function is not tagged.
 *
 * `create-function` is retried while Lambda says the new role cannot be assumed yet.
 *
 * @param {Object} params - Parameters
 * @param {import("../verify-live/aws-cli.mjs").AwsCli} params.aws - AWS CLI caller
 * @param {ReturnType<typeof resourceNames>} params.names - Resource names
 * @param {string} params.roleArn - Role ARN
 * @param {string} params.zipPath - Deployment package path
 * @param {string} params.runtime - Runtime
 * @param {string} params.arch - Architecture
 * @param {(ms: number) => Promise<void>} [params.sleep] - Wait function
 * @param {() => number} [params.now] - Clock
 * @returns {Promise<void>} Resolves when the function is active
 * @throws {Error} When the CLI fails for a reason other than role propagation, or propagation takes over 60 seconds
 * @example
 * await createFunction({ aws, names, roleArn, zipPath: "/tmp/function.zip", runtime: "nodejs22.x", arch: "x86_64" });
 */
export async function createFunction({ aws, names, roleArn, zipPath, runtime, arch, sleep, now }) {
	return createSharedFunction({ aws, names, roleArn, zipPath, runtime, arch, description: FUNCTION_DESCRIPTION, sleep, now });
}

/**
 * Delete what a run created. Idempotent.
 *
 * Every call names a resource by its exact name for this run id: the function and the
 * role `coldstart-verify-<runId>`, and the log group `/aws/lambda/coldstart-verify-<runId>`.
 * No call lists or scans for names, so no resource of another name is touched. A
 * resource that does not exist (NotFound, NoSuchEntity) is `absent`, not a failure.
 * See `cleanupRun()` of `scripts/lib/verify-live/resources.mjs` for the order.
 *
 * @param {Object} params - Parameters
 * @param {import("../verify-live/aws-cli.mjs").AwsCli} params.aws - AWS CLI caller
 * @param {string} params.runId - Run id (8 lowercase hexadecimal characters)
 * @returns {Promise<{ok: boolean, steps: Array<{action: string, target: string, status: "deleted"|"absent"|"failed", detail?: string, missingAction?: string|null}>}>} Outcome. `ok` is false when a deletion failed. A failed step that was refused for permission has `missingAction`
 * @throws {Error} When the run id is not valid
 * @example
 * const { ok, steps } = await cleanupRun({ aws, runId: "3fa9c01b" });
 */
export async function cleanupRun({ aws, runId }) {
	return cleanupSharedRun({ aws, names: resourceNames(runId), listAliases: true });
}
