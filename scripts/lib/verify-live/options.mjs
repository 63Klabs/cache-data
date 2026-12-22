/**
 * Option parsing, run ids and resource names shared by the live-verification scripts.
 *
 * Pure module: no I/O. The random source of `generateRunId()` is injectable.
 *
 * @module scripts/lib/verify-live/options
 */

import { randomBytes } from "node:crypto";

/** A run id is 8 lowercase hexadecimal characters. */
export const RUN_ID_PATTERN = /^[0-9a-f]{8}$/;

/** Runtimes the scripts accept. */
export const RUNTIMES = Object.freeze(["nodejs22.x", "nodejs24.x"]);

/** Architectures the scripts accept. */
export const ARCHITECTURES = Object.freeze(["x86_64", "arm64"]);

/** Default output directory, relative to the working directory. */
export const DEFAULT_OUT_DIR = "./.verify-output";

/** A resource name prefix: starts with a lowercase letter, holds lowercase letters, digits and hyphens, and ends with a hyphen. */
export const RESOURCE_PREFIX_PATTERN = /^[a-z][a-z0-9-]*-$/;

/** Longest name of an IAM role or a Lambda function. */
export const MAX_RESOURCE_NAME_LENGTH = 64;

const REGION_PATTERN = /^[a-z]{2}(-[a-z]+)+-\d$/;

/**
 * Parsed command-line options. A suite adds one boolean per flag it declares.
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
 * A boolean flag that a suite adds to the shared options.
 *
 * @typedef {Object} SuiteFlag
 * @property {string} name - The flag, for example `--with-c6`
 * @property {string} key - The key it sets to true in the parsed options, for example `withC6`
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
 * Names of every resource that every run creates.
 *
 * @param {string} prefix - Resource name prefix, for example `coldstart-verify-`. It starts with a lowercase letter, holds lowercase letters, digits and hyphens, and ends with a hyphen. The prefix and the 8-character run id together are at most 64 characters
 * @param {string} runId - A valid run id
 * @returns {{role: string, functionName: string, logGroup: string}} Names. Nothing is tagged, so the run id in the name is the only link between a run and its resources
 * @throws {Error} `Invalid resource prefix` when the prefix breaks the rule, or `Invalid run id` when the run id is not 8 lowercase hexadecimal characters
 * @example
 * resourceNames("coldstart-verify-", "3fa9c01b").functionName; // "coldstart-verify-3fa9c01b"
 */
export function resourceNames(prefix, runId) {
	if (typeof prefix !== "string" || !RESOURCE_PREFIX_PATTERN.test(prefix) || prefix.length + 8 > MAX_RESOURCE_NAME_LENGTH) {
		throw new Error(`Invalid resource prefix: ${String(prefix)}`);
	}
	if (!isValidRunId(runId)) {
		throw new Error(`Invalid run id: ${String(runId)}`);
	}
	const name = `${prefix}${runId}`;
	return {
		role: name,
		functionName: name,
		logGroup: `/aws/lambda/${name}`
	};
}

const VALUE_OPTIONS = new Set(["--region", "--profile", "--runtime", "--arch", "--out", "--cleanup"]);
const SHARED_FLAG_OPTIONS = new Set(["--yes", "--dry-run", "--help"]);

/**
 * Parse command-line arguments.
 *
 * Accepts `--name value` and `--name=value`. An unknown option or an invalid
 * value returns an error. No exception is thrown for user input.
 *
 * @param {string[]} argv - Arguments after the script name
 * @param {Object<string, string|undefined>} [env] - Environment, for the Region
 * @param {Object} [suite] - What the suite adds
 * @param {SuiteFlag[]} [suite.flags] - Boolean flags of the suite, besides `--yes`, `--dry-run` and `--help`
 * @param {(options: Options) => string|null} [suite.validate] - Checks the parsed options together. Returns an error text, or null when they are valid. It runs after every shared check
 * @returns {{ok: true, options: Options, regionFromEnv: string|null} | {ok: false, error: string}} Result
 * @example
 * parseArgs(["--dry-run", "--region", "us-east-1"]).ok; // true
 * parseArgs(["--with-c6"], {}, { flags: [{ name: "--with-c6", key: "withC6" }] }).options.withC6; // true
 */
export function parseArgs(argv, env = {}, { flags = [], validate = () => null } = {}) {
	// Suite flags come after "yes", so the key order is the same as before the split
	const options = {
		help: false,
		dryRun: false,
		yes: false,
		...Object.fromEntries(flags.map((flag) => [flag.key, false])),
		region: null,
		profile: null,
		runtime: RUNTIMES[0],
		arch: ARCHITECTURES[0],
		out: DEFAULT_OUT_DIR,
		cleanup: null
	};
	const flagByName = new Map(flags.map((flag) => [flag.name, flag.key]));
	const values = {};

	for (let index = 0; index < argv.length; index++) {
		const token = argv[index];
		if (typeof token !== "string" || !token.startsWith("--")) {
			return { ok: false, error: `Unexpected argument: ${String(token)}` };
		}
		const equals = token.indexOf("=");
		const name = equals === -1 ? token : token.slice(0, equals);

		if (SHARED_FLAG_OPTIONS.has(name) || flagByName.has(name)) {
			if (equals !== -1) {
				return { ok: false, error: `Option ${name} takes no value` };
			}
			if (flagByName.has(name)) { options[flagByName.get(name)] = true; }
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
	const invalid = validate(options);
	if (invalid) {
		return { ok: false, error: invalid };
	}

	const regionFromEnv = [env.AWS_REGION, env.AWS_DEFAULT_REGION].find((value) => typeof value === "string" && REGION_PATTERN.test(value)) ?? null;
	return { ok: true, options, regionFromEnv };
}
