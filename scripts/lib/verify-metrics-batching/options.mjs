/**
 * Option parsing, run ids and resource names for the metrics batching verification.
 *
 * Binds the shared code of `scripts/lib/verify-live/options.mjs` to the prefix
 * `cachedata-verify-metrics-`. The script has no suite flag, so `--with-c6` is an unknown
 * option. `--cleanup` is checked against `/^[0-9a-f]{8}$/` by the shared parser, before any
 * AWS CLI call (Requirement 13.12.1).
 *
 * Pure module: no I/O. The random source of `generateRunId()` is injectable.
 *
 * @module scripts/lib/verify-metrics-batching/options
 */

import {
	ARCHITECTURES,
	DEFAULT_OUT_DIR,
	RUN_ID_PATTERN,
	RUNTIMES,
	generateRunId,
	isValidRunId,
	parseArgs as parseSharedArgs,
	resourceNames as sharedResourceNames
} from "../verify-live/options.mjs";

export { ARCHITECTURES, DEFAULT_OUT_DIR, RUN_ID_PATTERN, RUNTIMES, generateRunId, isValidRunId };

/** Prefix of the role and function name that the script creates. */
export const RESOURCE_PREFIX = "cachedata-verify-metrics-";

/** A condition id: `M1` to `M6`, in either case. */
const CONDITION_ID_PATTERN = /^[mM][1-6]$/;

/** Usage text printed by `--help` and after an option error. */
export const USAGE = `Usage: node scripts/verify-metrics-batching.mjs [options]

Runs the live-function checks M1 to M6 of the metrics batching verification on a
throwaway IAM role and Lambda function that the script creates and deletes. It makes
real AWS calls and creates billable resources. It creates no DynamoDB table and no S3 bucket.

Options:
  --region <region>      AWS Region (default: AWS_REGION, AWS_DEFAULT_REGION, then the AWS CLI profile)
  --profile <profile>    AWS CLI profile
  --runtime <runtime>    nodejs22.x (default) or nodejs24.x
  --arch <arch>          x86_64 (default) or arm64
  --out <dir>            Report directory (default ./.verify-output). Must be ignored by Git
  --yes                  Do not ask for confirmation
  --dry-run              Print the plan and exit. Makes no AWS call
  --cleanup <runId>      Delete leftover cachedata-verify-metrics-<runId> resources and exit
  --help                 Print this text

Exit codes: 0 every check of M1 to M6 passed, 1 a check failed, 2 refused to start
(nothing created), 3 the run stopped on an error, 4 a deletion failed.
`;

/**
 * Parsed command-line options.
 *
 * @typedef {Object} Options
 * @property {boolean} help - Print usage and exit
 * @property {boolean} dryRun - Print the plan and exit
 * @property {boolean} yes - Skip the confirmation prompt
 * @property {string|null} region - Region from `--region`
 * @property {string|null} profile - Profile from `--profile`
 * @property {string} runtime - Lambda runtime
 * @property {string} arch - Lambda architecture
 * @property {string} out - Report directory
 * @property {string|null} cleanup - Run id to clean up
 */

/**
 * Names of every resource of a run.
 *
 * @param {string} runId - A valid run id
 * @returns {{role: string, functionName: string, logGroup: string}} Names. Nothing is tagged, so the run id in the name is the only link to a run
 * @throws {Error} When the run id is not 8 lowercase hexadecimal characters
 * @example
 * resourceNames("3fa9c01b").functionName; // "cachedata-verify-metrics-3fa9c01b"
 */
export function resourceNames(runId) {
	return sharedResourceNames(RESOURCE_PREFIX, runId);
}

/**
 * The name that the handler passes to `Cache.init()` as the table name and the bucket name.
 * Nothing of this name is ever created.
 *
 * @param {string} runId - A valid run id
 * @returns {string} `cachedata-verify-metrics-<runId>-cache`
 * @throws {Error} When the run id is not valid
 * @example
 * cacheName("3fa9c01b"); // "cachedata-verify-metrics-3fa9c01b-cache"
 */
export function cacheName(runId) {
	if (!isValidRunId(runId)) {
		throw new Error(`Invalid run id: ${String(runId)}`);
	}
	return `${RESOURCE_PREFIX}${runId}-cache`;
}

/**
 * The Powertools service name of a condition. It holds the run id and the condition id, so
 * the CloudWatch Metrics checks count only the data points of that condition and that run
 * (Requirement 13.14).
 *
 * @param {string} runId - A valid run id
 * @param {string} conditionId - `M1` to `M6`, in either case
 * @returns {string} For example `cachedata-verify-metrics-3fa9c01b-m1`
 * @throws {Error} When the run id or the condition id is not valid
 * @example
 * serviceName("3fa9c01b", "M1"); // "cachedata-verify-metrics-3fa9c01b-m1"
 */
export function serviceName(runId, conditionId) {
	if (!isValidRunId(runId)) {
		throw new Error(`Invalid run id: ${String(runId)}`);
	}
	if (typeof conditionId !== "string" || !CONDITION_ID_PATTERN.test(conditionId)) {
		throw new Error(`Invalid condition id: ${String(conditionId)}`);
	}
	return `${RESOURCE_PREFIX}${runId}-${conditionId.toLowerCase()}`;
}

/**
 * The URL that answers with a status of 400 or more. S3 refuses the unauthenticated request
 * for a bucket that does not exist (F15).
 *
 * @param {string} runId - A valid run id
 * @returns {string} For example `https://s3.amazonaws.com/cachedata-verify-metrics-3fa9c01b-cache/verify-missing`
 * @throws {Error} When the run id is not valid
 * @example
 * errorUri("3fa9c01b"); // "https://s3.amazonaws.com/cachedata-verify-metrics-3fa9c01b-cache/verify-missing"
 */
export function errorUri(runId) {
	return `https://s3.amazonaws.com/${cacheName(runId)}/verify-missing`;
}

/**
 * Parse command-line arguments.
 *
 * Accepts `--name value` and `--name=value`. An unknown option (including `--with-c6`) or an
 * invalid value returns an error. No exception is thrown for user input.
 *
 * @param {string[]} argv - Arguments after the script name
 * @param {Object<string, string|undefined>} [env] - Environment, for the Region
 * @returns {{ok: true, options: Options, regionFromEnv: string|null} | {ok: false, error: string}} Result
 * @example
 * parseArgs(["--dry-run", "--region", "us-east-1"]).ok; // true
 * parseArgs(["--with-c6"]).ok; // false
 */
export function parseArgs(argv, env = {}) {
	return parseSharedArgs(argv, env, { flags: [], validate: () => null });
}
