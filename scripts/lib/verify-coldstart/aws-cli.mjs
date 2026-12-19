/**
 * Thin wrapper around the AWS CLI v2.
 *
 * Adds the Region, the profile and JSON output to every call, and turns a failure
 * into an `AwsCliError` that holds the CLI's message.
 *
 * @module scripts/lib/verify-coldstart/aws-cli
 */

import { CommandError, runProgram } from "./process-runner.mjs";

/** Error from an AWS CLI call. */
export class AwsCliError extends CommandError {
	/**
	 * Create an AwsCliError from a CommandError.
	 *
	 * @param {CommandError} cause - The failed command
	 * @example
	 * throw new AwsCliError(commandError);
	 */
	constructor(cause) {
		super(cause.message, cause);
		this.name = "AwsCliError";
	}
}

/**
 * Whether an error says that the AWS resource does not exist.
 *
 * @param {unknown} error - An error
 * @returns {boolean} True for not-found style CLI errors
 * @example
 * isNotFound(new Error("An error occurred (ResourceNotFoundException)")); // true
 */
export function isNotFound(error) {
	const text = `${error?.stderr ?? ""} ${error?.message ?? ""}`;
	return /NotFound|NoSuchEntity|does not exist|not found/i.test(text);
}

/**
 * Whether an error says that the caller is not allowed to do the action.
 *
 * @param {unknown} error - An error
 * @returns {boolean} True for AccessDenied style CLI errors
 * @example
 * isAccessDenied(new Error("An error occurred (AccessDenied) when calling the TagRole operation")); // true
 */
export function isAccessDenied(error) {
	const text = `${error?.stderr ?? ""} ${error?.message ?? ""}`;
	return /AccessDenied|UnauthorizedOperation|not authorized to perform/i.test(text);
}

/**
 * The IAM action that an access-denied error names.
 *
 * AWS words it as "... is not authorized to perform: iam:TagRole on resource: ...".
 *
 * @param {unknown} error - An error
 * @returns {string|null} The action (for example `iam:TagRole`), or null when the error does not name one
 * @example
 * missingAction(new Error("User: x is not authorized to perform: iam:TagRole on resource: y")); // "iam:TagRole"
 */
export function missingAction(error) {
	const text = `${error?.stderr ?? ""} ${error?.message ?? ""}`;
	return /not authorized to perform:?\s+([A-Za-z0-9-]+:[A-Za-z0-9*]+)/i.exec(text)?.[1] ?? null;
}

/**
 * AWS CLI caller bound to a Region and profile.
 *
 * @example
 * const aws = new AwsCli({ region: "us-east-1", profile: null });
 * const identity = await aws.json(["sts", "get-caller-identity"]);
 */
export class AwsCli {
	/**
	 * Create a caller.
	 *
	 * @param {Object} params - Parameters
	 * @param {string|null} params.region - Region added to every call
	 * @param {string|null} params.profile - Profile added to every call
	 * @param {typeof runProgram} [params.run] - Program runner, replaceable in tests
	 * @example
	 * new AwsCli({ region: "us-east-1", profile: null });
	 */
	constructor({ region, profile, run = runProgram }) {
		this.region = region;
		this.profile = profile;
		this.runProgram = run;
	}

	/**
	 * Arguments to run: the subcommand arguments plus the global options.
	 *
	 * @param {string[]} args - Service, operation and operation options
	 * @returns {string[]} Complete argument list
	 * @example
	 * aws.buildArgs(["sts", "get-caller-identity"]);
	 */
	buildArgs(args) {
		const full = [...args];
		if (this.region) { full.push("--region", this.region); }
		if (this.profile) { full.push("--profile", this.profile); }
		full.push("--output", "json", "--no-cli-pager");
		return full;
	}

	/**
	 * Run an AWS CLI command.
	 *
	 * @param {string[]} args - Service, operation and operation options
	 * @param {{timeoutMs?: number}} [options] - Options
	 * @returns {Promise<{stdout: string, stderr: string}>} Captured output
	 * @throws {AwsCliError} When the CLI fails
	 * @example
	 * await aws.run(["lambda", "wait", "function-updated", "--function-name", "example"], { timeoutMs: 330000 });
	 */
	async run(args, options = {}) {
		try {
			return await this.runProgram("aws", this.buildArgs(args), {
				timeoutMs: options.timeoutMs,
				env: { ...process.env, AWS_PAGER: "" }
			});
		} catch (error) {
			throw error instanceof CommandError ? new AwsCliError(error) : error;
		}
	}

	/**
	 * Run an AWS CLI command and parse its JSON output.
	 *
	 * @param {string[]} args - Service, operation and operation options
	 * @param {{timeoutMs?: number}} [options] - Options
	 * @returns {Promise<*>} Parsed JSON, or null for an empty output
	 * @throws {AwsCliError} When the CLI fails
	 * @example
	 * const { Account } = await aws.json(["sts", "get-caller-identity"]);
	 */
	async json(args, options = {}) {
		const { stdout } = await this.run(args, options);
		if (stdout.trim() === "") {
			return null;
		}
		try {
			return JSON.parse(stdout);
		} catch (error) {
			throw new Error(`aws ${args.slice(0, 2).join(" ")} printed output that is not JSON (${error.message}). The first 500 characters were:\n${stdout.slice(0, 500)}`, { cause: error });
		}
	}
}
