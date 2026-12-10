/**
 * Syntax check for JavaScript snippets using a private scratch directory.
 *
 * Shared by `scripts/audit-documentation.mjs` and the documentation validation
 * tests so the scratch file is never written inside the repository. Writing it
 * into the repo root made it visible to anything scanning the tree (for example
 * a parallel Jest worker walking the repo for markdown files) while it existed,
 * which caused intermittent ENOENT failures.
 *
 * @private
 */
import fs from "fs";
import os from "os";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

const SCRATCH_DIR_PREFIX = "cache-data-validate-";
const SCRATCH_FILE_NAME = "example.mjs";

/**
 * Check that a snippet is syntactically valid ES module JavaScript.
 *
 * The snippet is written to a uniquely named directory created with
 * `fs.mkdtemp` under the OS temp directory (mode 0700), checked with
 * `node --check`, and the directory is always removed afterwards. The snippet is
 * never imported or executed.
 *
 * @param {string} code - JavaScript source to check
 * @param {Object} [options] - Optional settings
 * @param {string} [options.tmpRoot=os.tmpdir()] - Directory in which to create the scratch directory
 * @returns {Promise<{valid: boolean, error?: string, scratchFile: string|null}>} Verdict, the error message when invalid, and the path of the scratch file that was used (already removed). `scratchFile` is null if the scratch directory could not be created.
 * @example
 * const { valid, error } = await checkSyntaxInScratchDir("const a = 1;");
 * if (!valid) {
 *   console.error(error);
 * }
 */
export async function checkSyntaxInScratchDir(code, { tmpRoot = os.tmpdir() } = {}) {
	let scratchDir = null;
	let scratchFile = null;

	try {
		// >! mkdtemp gives each call its own unguessable 0700 directory, so concurrent
		// >! callers cannot collide and other users cannot read or replace the file
		scratchDir = await fs.promises.mkdtemp(path.join(tmpRoot, SCRATCH_DIR_PREFIX));
		scratchFile = path.join(scratchDir, SCRATCH_FILE_NAME);

		await fs.promises.writeFile(scratchFile, code);

		// >! Use execFile to prevent shell interpretation
		// >! Arguments passed as array are not interpreted by shell
		await execFileAsync("node", ["--check", scratchFile]);

		return { valid: true, scratchFile };
	} catch (error) {
		return { valid: false, error: error?.message || "Unknown error", scratchFile };
	} finally {
		if (scratchDir) {
			await fs.promises.rm(scratchDir, { recursive: true, force: true });
		}
	}
}
