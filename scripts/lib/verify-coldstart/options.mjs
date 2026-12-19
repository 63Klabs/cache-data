/**
 * Option parsing, run ids and resource names for the ColdStart verification.
 *
 * Pure module: no I/O. The random source of `generateRunId()` is injectable.
 *
 * @module scripts/lib/verify-coldstart/options
 */

import { randomBytes } from "node:crypto";
import { ALIAS_NAME, RESOURCE_PREFIX } from "./conditions.mjs";

/** A run id is 8 lowercase hexadecimal characters. */
export const RUN_ID_PATTERN = /^[0-9a-f]{8}$/;

/** Runtimes the script accepts. */
export const RUNTIMES = Object.freeze(["nodejs22.x", "nodejs24.x"]);

/** Architectures the script accepts. */
export const ARCHITECTURES = Object.freeze(["x86_64", "arm64"]);

/** Default output directory, relative to the working directory. */
export const DEFAULT_OUT_DIR = "./.verify-output";

const REGION_PATTERN = /^[a-z]{2}(-[a-z]+)+-\d$/;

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
 * Check a run id.
 *
 * @param {unknown} value - Candidate run id
 * @returns {boolean} True for 8 lowercase hexadecimal characters
 * @example
 * isValidRunId("3fa9c01b"); // true
 */
export function isValidRunId(value) {
	return typeof value === "string" && RUN_ID_PATTERN.test(value);
}

/**
 * Generate a run id.
 *
 * @param {(size: number) => Buffer} [random] - Random byte source, for tests
 * @returns {string} 8 lowercase hexadecimal characters
 * @example
 * generateRunId().length; // 8
 */
export function generateRunId(random = randomBytes) {
	return random(4).toString("hex");
}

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
	if (!isValidRunId(runId)) {
		throw new Error(`Invalid run id: ${String(runId)}`);
	}
	const name = `${RESOURCE_PREFIX}${runId}`;
	return {
		role: name,
		functionName: name,
		logGroup: `/aws/lambda/${name}`,
		alias: ALIAS_NAME
	};
}

const VALUE_OPTIONS = new Set(["--region", "--profile", "--runtime", "--arch", "--out", "--cleanup"]);
const FLAG_OPTIONS = new Set(["--with-c6", "--yes", "--dry-run", "--help"]);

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
	const options = {
		help: false,
		dryRun: false,
		yes: false,
		withC6: false,
		region: null,
		profile: null,
		runtime: RUNTIMES[0],
		arch: ARCHITECTURES[0],
		out: DEFAULT_OUT_DIR,
		cleanup: null
	};
	const values = {};

	for (let index = 0; index < argv.length; index++) {
		const token = argv[index];
		if (typeof token !== "string" || !token.startsWith("--")) {
			return { ok: false, error: `Unexpected argument: ${String(token)}` };
		}
		const equals = token.indexOf("=");
		const name = equals === -1 ? token : token.slice(0, equals);

		if (FLAG_OPTIONS.has(name)) {
			if (equals !== -1) {
				return { ok: false, error: `Option ${name} takes no value` };
			}
			if (name === "--with-c6") { options.withC6 = true; }
			if (name === "--yes") { options.yes = true; }
			if (name === "--dry-run") { options.dryRun = true; }
			if (name === "--help") { options.help = true; }
			continue;
		}

		if (VALUE_OPTIONS.has(name)) {
			let value;
			if (equals !== -1) {
				value = token.slice(equals + 1);
			} else {
				value = argv[index + 1];
				index++;
			}
			if (typeof value !== "string" || value === "" || value.startsWith("--")) {
				return { ok: false, error: `Option ${name} needs a value` };
			}
			values[name] = value;
			continue;
		}

		return { ok: false, error: `Unknown option: ${name}` };
	}

	if (values["--runtime"] !== undefined) {
		if (!RUNTIMES.includes(values["--runtime"])) {
			return { ok: false, error: `--runtime must be one of: ${RUNTIMES.join(", ")}` };
		}
		options.runtime = values["--runtime"];
	}
	if (values["--arch"] !== undefined) {
		if (!ARCHITECTURES.includes(values["--arch"])) {
			return { ok: false, error: `--arch must be one of: ${ARCHITECTURES.join(", ")}` };
		}
		options.arch = values["--arch"];
	}
	if (values["--region"] !== undefined) {
		if (!REGION_PATTERN.test(values["--region"])) {
			return { ok: false, error: `--region is not a valid AWS Region: ${values["--region"]}` };
		}
		options.region = values["--region"];
	}
	if (values["--profile"] !== undefined) {
		options.profile = values["--profile"];
	}
	if (values["--out"] !== undefined) {
		options.out = values["--out"];
	}
	if (values["--cleanup"] !== undefined) {
		if (!isValidRunId(values["--cleanup"])) {
			return { ok: false, error: "--cleanup needs a run id of 8 lowercase hexadecimal characters" };
		}
		options.cleanup = values["--cleanup"];
	}
	if (options.cleanup !== null && options.withC6) {
		return { ok: false, error: "--cleanup cannot be combined with --with-c6" };
	}

	const regionFromEnv = [env.AWS_REGION, env.AWS_DEFAULT_REGION].find((value) => typeof value === "string" && REGION_PATTERN.test(value)) ?? null;
	return { ok: true, options, regionFromEnv };
}
