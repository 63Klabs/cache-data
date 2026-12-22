/**
 * Option parsing, run ids and resource names for the tracer concurrency verification.
 *
 * Binds the shared code of `scripts/lib/verify-live/options.mjs` to the prefix
 * `cachedata-verify-tracer-`. The script has no suite flag. `--cleanup` is checked against
 * `/^[0-9a-f]{8}$/` by the shared parser, before any AWS CLI call.
 *
 * Pure module: no I/O. The random source of `generateRunId()` is injectable.
 *
 * @module scripts/lib/verify-tracer-concurrency/options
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
export const RESOURCE_PREFIX = "cachedata-verify-tracer-";

/** Usage text printed by `--help` and after an option error. */
export const USAGE = `Usage: node scripts/verify-tracer-concurrency.mjs [options]

Runs the live-function checks T1 to T3 of the tracer concurrency verification on a
throwaway IAM role and Lambda function (Active tracing) that the script creates and
deletes. It makes real AWS calls and creates billable resources. It creates no DynamoDB
table and no S3 bucket.

Options:
  --region <region>      AWS Region (default: AWS_REGION, AWS_DEFAULT_REGION, then the AWS CLI profile)
  --profile <profile>    AWS CLI profile
  --runtime <runtime>    nodejs22.x (default) or nodejs24.x
  --arch <arch>          x86_64 (default) or arm64
  --out <dir>            Report directory (default ./.verify-output). Must be ignored by Git
  --yes                  Do not ask for confirmation
  --dry-run              Print the plan and exit. Makes no AWS call
  --cleanup <runId>      Delete leftover cachedata-verify-tracer-<runId> resources and exit
  --help                 Print this text

Exit codes: 0 every check of T1 to T3 passed, 1 a check failed, 2 refused to start
(nothing created), 3 the run stopped on an error, 4 a deletion failed.
`;

/**
 * Names of every resource of a run.
 *
 * @param {string} runId - A valid run id
 * @returns {{role: string, functionName: string, logGroup: string}} Names. Nothing is tagged, so the run id in the name is the only link to a run
 * @throws {Error} When the run id is not 8 lowercase hexadecimal characters
 * @example
 * resourceNames("3fa9c01b").functionName; // "cachedata-verify-tracer-3fa9c01b"
 */
export function resourceNames(runId) {
	return sharedResourceNames(RESOURCE_PREFIX, runId);
}

/**
 * The name that the handler passes to `Cache.init()` as the table name and the bucket name.
 * Nothing of this name is ever created.
 *
 * @param {string} runId - A valid run id
 * @returns {string} `cachedata-verify-tracer-<runId>-cache`
 * @throws {Error} When the run id is not valid
 * @example
 * cacheName("3fa9c01b"); // "cachedata-verify-tracer-3fa9c01b-cache"
 */
export function cacheName(runId) {
	if (!isValidRunId(runId)) {
		throw new Error(`Invalid run id: ${String(runId)}`);
	}
	return `${RESOURCE_PREFIX}${runId}-cache`;
}

/**
 * The Powertools service name of a run. It is the same in every condition.
 *
 * @param {string} runId - A valid run id
 * @returns {string} `cachedata-verify-tracer-<runId>`
 * @throws {Error} When the run id is not valid
 * @example
 * serviceName("3fa9c01b"); // "cachedata-verify-tracer-3fa9c01b"
 */
export function serviceName(runId) {
	return resourceNames(runId).functionName;
}

/**
 * Parse command-line arguments.
 *
 * Accepts `--name value` and `--name=value`. An unknown option or an invalid value returns
 * an error. No exception is thrown for user input.
 *
 * @param {string[]} argv - Arguments after the script name
 * @param {Object<string, string|undefined>} [env] - Environment, for the Region
 * @returns {{ok: true, options: Object, regionFromEnv: string|null} | {ok: false, error: string}} Result
 * @example
 * parseArgs(["--dry-run", "--region", "us-east-1"]).ok; // true
 * parseArgs(["--with-c6"]).ok; // false
 */
export function parseArgs(argv, env = {}) {
	return parseSharedArgs(argv, env, { flags: [], validate: () => null });
}
