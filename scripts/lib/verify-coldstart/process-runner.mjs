/**
 * Run a program with an argument array.
 *
 * Every program the verification starts goes through here. No shell is spawned,
 * so no argument is interpreted as shell syntax.
 *
 * @module scripts/lib/verify-coldstart/process-runner
 */

import { execFile } from "node:child_process";

/** Largest stdout or stderr kept, in bytes. */
const MAX_BUFFER = 64 * 1024 * 1024;

/** Default timeout of one program, in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 120000;

/**
 * Error from a program that failed or could not start.
 *
 * @property {string} file - Program name
 * @property {string[]} args - Arguments
 * @property {number|string|null} code - Exit code or system error code
 * @property {string} stdout - Captured stdout
 * @property {string} stderr - Captured stderr
 */
export class CommandError extends Error {
	/**
	 * Create a CommandError.
	 *
	 * @param {string} message - Message
	 * @param {{file: string, args: string[], code: number|string|null, stdout: string, stderr: string}} details - Details
	 * @example
	 * throw new CommandError("failed", { file: "aws", args: [], code: 1, stdout: "", stderr: "" });
	 */
	constructor(message, details) {
		super(message);
		this.name = "CommandError";
		this.file = details.file;
		this.args = details.args;
		this.code = details.code;
		this.stdout = details.stdout;
		this.stderr = details.stderr;
	}
}

/**
 * Run a program and capture its output.
 *
 * @param {string} file - Program to run, looked up on PATH
 * @param {string[]} args - Arguments, passed as given
 * @param {Object} [options] - Options
 * @param {string} [options.cwd] - Working directory
 * @param {number} [options.timeoutMs] - Timeout in milliseconds
 * @param {Object<string, string|undefined>} [options.env] - Environment. Defaults to the current one
 * @returns {Promise<{stdout: string, stderr: string}>} Captured output
 * @throws {CommandError} When the program is missing, exits non-zero or times out
 * @example
 * const { stdout } = await runProgram("git", ["rev-parse", "--short", "HEAD"]);
 */
export function runProgram(file, args, options = {}) {
	return new Promise((resolve, reject) => {
		// >! execFile passes args as an array and spawns no shell, so nothing in args is interpreted as shell syntax
		execFile(file, args, {
			cwd: options.cwd,
			env: options.env ?? process.env,
			timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
			maxBuffer: MAX_BUFFER,
			encoding: "utf8"
		}, (error, stdout, stderr) => {
			if (error) {
				const reason = error.killed ? "timed out" : (stderr || error.message || "failed").trim().split("\n")[0];
				reject(new CommandError(`${file} ${args.slice(0, 3).join(" ")}: ${reason}`, {
					file,
					args,
					code: error.code ?? null,
					stdout: stdout ?? "",
					stderr: stderr ?? ""
				}));
				return;
			}
			resolve({ stdout, stderr });
		});
	});
}
