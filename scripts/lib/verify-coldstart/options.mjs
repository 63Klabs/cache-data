/**
 * Option parsing, run ids and resource names for the ColdStart verification.
 *
 * Binds the shared code of `scripts/lib/verify-live/options.mjs` to the prefix
 * `coldstart-verify-`, the `--with-c6` flag and the alias `verify-pc`.
 *
 * Pure module: no I/O. The random source of `generateRunId()` is injectable.
 *
 * @module scripts/lib/verify-coldstart/options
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
import { ALIAS_NAME, RESOURCE_PREFIX } from "./conditions.mjs";

export { ARCHITECTURES, DEFAULT_OUT_DIR, RUN_ID_PATTERN, RUNTIMES, generateRunId, isValidRunId };

/** Usage text printed by `--help` and after an option error. */
export const USAGE = `Usage: node scripts/verify-coldstart.mjs [options]

Runs the live-function checks C1 to C5 (C6 with --with-c6) of the ColdStart
verification on a throwaway IAM role and Lambda function that the script creates
and deletes. It makes real AWS calls and creates billable resources.

Options:
  --region <region>      AWS Region (default: AWS_REGION, AWS_DEFAULT_REGION, then the AWS CLI profile)
  --profile <profile>    AWS CLI profile
  --runtime <runtime>    nodejs22.x (default) or nodejs24.x
  --arch <arch>          x86_64 (default) or arm64
  --with-c6              Also run C6 (provisioned concurrency, billed while it exists)
  --out <dir>            Report directory (default ./.verify-output). Must be ignored by Git
  --yes                  Do not ask for confirmation
  --dry-run              Print the plan and exit. Makes no AWS call
  --cleanup <runId>      Delete leftover coldstart-verify-<runId> resources and exit
  --help                 Print this text

Exit codes: 0 all required checks passed, 1 a check failed, 2 refused to start
(nothing created), 3 the run stopped on an error, 4 a deletion failed.
`;

/**
 * Parsed command-line options.
 *
 * @typedef {Object} Options
 * @property {boolean} help - Print usage and exit
 * @property {boolean} dryRun - Print the plan and exit
 * @property {boolean} yes - Skip the confirmation prompt
 * @property {boolean} withC6 - Run C6 as well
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
 * @returns {{role: string, functionName: string, logGroup: string, alias: string}} Names. Nothing is tagged, so the run id in the name is the only link to a run
 * @throws {Error} When the run id is not valid
 * @example
 * resourceNames("3fa9c01b").functionName; // "coldstart-verify-3fa9c01b"
 */
export function resourceNames(runId) {
	return { ...sharedResourceNames(RESOURCE_PREFIX, runId), alias: ALIAS_NAME };
}

/** Flags of the ColdStart script besides the shared ones. */
const SUITE_FLAGS = Object.freeze([{ name: "--with-c6", key: "withC6" }]);

/**
 * Checks that depend on more than one option.
 *
 * @param {Options} options - Parsed options
 * @returns {string|null} Error text, or null
 */
function validateOptions(options) {
	if (options.cleanup !== null && options.withC6) {
		return "--cleanup cannot be combined with --with-c6";
	}
	return null;
}

/**
 * Parse command-line arguments.
 *
 * Accepts `--name value` and `--name=value`. An unknown option or an invalid
 * value returns an error. No exception is thrown for user input.
 *
 * @param {string[]} argv - Arguments after the script name
 * @param {Object<string, string|undefined>} [env] - Environment, for the Region
 * @returns {{ok: true, options: Options, regionFromEnv: string|null} | {ok: false, error: string}} Result
 * @example
 * parseArgs(["--dry-run", "--region", "us-east-1"]).ok; // true
 */
export function parseArgs(argv, env = {}) {
	return parseSharedArgs(argv, env, { flags: SUITE_FLAGS, validate: validateOptions });
}
