import { describe, it, expect, afterEach, jest } from '@jest/globals';
import fc from 'fast-check';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { checkSyntaxInScratchDir } from '../../../scripts/lib/scratch-syntax-check.mjs';

/* ****************************************************************************
 * Scratch Syntax Check Tests
 *
 * Purpose: Verify that documentation syntax validation writes its scratch file
 * outside the repository, so a parallel suite that scans the repo tree can never
 * see (and then fail to stat) a file that is created and deleted mid-scan.
 *
 * Regression for: documentation-link-validity-tests failing with ENOENT on
 * `.temp-validation-*.mjs` under Node 26.
 *
 * Setup: uses real `node --check` child processes. Each call spawns one process,
 * so the property test keeps numRuns small (see test-execution-monitoring.md).
 *
 * Teardown: any temp roots created by a test are removed in afterEach.
 *
 * Related Tests:
 * - test/documentation/property/executable-example-validation-tests.jest.mjs
 * - test/documentation/property/documentation-link-validity-tests.jest.mjs
 */

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../..');

/**
 * True if `child` is `parent` or inside it.
 * @param {string} parent Absolute parent path
 * @param {string} child Absolute child path
 * @returns {boolean} Whether child is within parent
 */
function isInside(parent, child) {
	const relative = path.relative(parent, child);
	return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * List transient validation files left in the repo root.
 * @returns {Array<string>} Names starting with `.temp-validation`
 */
function listRepoRootTempFiles() {
	return fs.readdirSync(REPO_ROOT).filter(name => name.startsWith('.temp-validation'));
}

describe('checkSyntaxInScratchDir', () => {
	const tmpRootsToRemove = [];

	afterEach(() => {
		jest.restoreAllMocks();
		while (tmpRootsToRemove.length > 0) {
			fs.rmSync(tmpRootsToRemove.pop(), { recursive: true, force: true });
		}
	});

	describe('Unit', () => {
		it('should report valid code as valid', async () => {
			const result = await checkSyntaxInScratchDir('const a = 1;\nexport default a;\n');
			expect(result.valid).toBe(true);
			expect(result.error).toBeUndefined();
		});

		it('should report invalid code as invalid with an error message', async () => {
			const result = await checkSyntaxInScratchDir('const = ;');
			expect(result.valid).toBe(false);
			expect(typeof result.error).toBe('string');
			expect(result.error.length).toBeGreaterThan(0);
		});

		it('should treat empty code as valid', async () => {
			const result = await checkSyntaxInScratchDir('');
			expect(result.valid).toBe(true);
		});

		it('should treat top-level await as valid (ES module)', async () => {
			const result = await checkSyntaxInScratchDir('await Promise.resolve(1);');
			expect(result.valid).toBe(true);
		});

		it('should not interpret shell metacharacters in the code', async () => {
			// >! The code is written to a file, never passed to a shell
			const result = await checkSyntaxInScratchDir('// $(touch /tmp/should-not-exist-cache-data); `id`; | cat\nconst a = 1;');
			expect(result.valid).toBe(true);
			expect(fs.existsSync('/tmp/should-not-exist-cache-data')).toBe(false);
		});
	});

	describe('Scratch location', () => {
		it('should write the scratch file under the OS temp directory', async () => {
			const result = await checkSyntaxInScratchDir('const a = 1;');
			expect(result.scratchFile).toEqual(expect.any(String));
			expect(isInside(os.tmpdir(), result.scratchFile)).toBe(true);
		});

		it('should not write the scratch file inside the repository', async () => {
			const result = await checkSyntaxInScratchDir('const a = 1;');
			expect(isInside(REPO_ROOT, result.scratchFile)).toBe(false);
		});

		it('should create the scratch file in a directory under the supplied tmpRoot', async () => {
			const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scratch-root-test-'));
			tmpRootsToRemove.push(tmpRoot);

			const result = await checkSyntaxInScratchDir('const a = 1;', { tmpRoot });

			expect(isInside(tmpRoot, result.scratchFile)).toBe(true);
			expect(path.dirname(result.scratchFile)).not.toBe(tmpRoot);
		});

		it('should use a different scratch directory for each call', async () => {
			const results = await Promise.all([
				checkSyntaxInScratchDir('const a = 1;'),
				checkSyntaxInScratchDir('const b = 2;'),
				checkSyntaxInScratchDir('const c = 3;')
			]);
			const directories = new Set(results.map(result => path.dirname(result.scratchFile)));
			expect(directories.size).toBe(3);
		});

		it('should create the scratch directory with owner-only permissions', async () => {
			// Stat the directory from inside a mkdtemp wrapper, before the helper removes it
			const originalMkdtemp = fs.promises.mkdtemp.bind(fs.promises);
			let observedMode = null;
			jest.spyOn(fs.promises, 'mkdtemp').mockImplementation(async (...args) => {
				const directory = await originalMkdtemp(...args);
				observedMode = fs.statSync(directory).mode & 0o777;
				return directory;
			});

			await checkSyntaxInScratchDir('const a = 1;');

			expect(observedMode).toBe(0o700);
		});
	});

	describe('Cleanup', () => {
		it('should remove the scratch directory after a valid check', async () => {
			const result = await checkSyntaxInScratchDir('const a = 1;');
			expect(fs.existsSync(result.scratchFile)).toBe(false);
			expect(fs.existsSync(path.dirname(result.scratchFile))).toBe(false);
		});

		it('should remove the scratch directory after an invalid check', async () => {
			const result = await checkSyntaxInScratchDir('const = ;');
			expect(result.valid).toBe(false);
			expect(fs.existsSync(path.dirname(result.scratchFile))).toBe(false);
		});

		it('should leave the supplied tmpRoot empty after the check', async () => {
			const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scratch-empty-test-'));
			tmpRootsToRemove.push(tmpRoot);

			await checkSyntaxInScratchDir('const a = 1;', { tmpRoot });
			await checkSyntaxInScratchDir('const = ;', { tmpRoot });

			expect(fs.readdirSync(tmpRoot)).toEqual([]);
		});
	});

	describe('Error handling', () => {
		it('should return invalid with scratchFile null when the temp root does not exist', async () => {
			const missingRoot = path.join(os.tmpdir(), `scratch-missing-${process.pid}-${Date.now()}`, 'nested');

			const result = await checkSyntaxInScratchDir('const a = 1;', { tmpRoot: missingRoot });

			expect(result.valid).toBe(false);
			expect(typeof result.error).toBe('string');
			expect(result.scratchFile).toBeNull();
		});
	});

	describe('Repository root stays clean', () => {
		it('should not create any .temp-validation entry in the repo root', async () => {
			const before = listRepoRootTempFiles();

			await Promise.all([
				checkSyntaxInScratchDir('const a = 1;'),
				checkSyntaxInScratchDir('const = ;'),
				checkSyntaxInScratchDir('')
			]);

			expect(listRepoRootTempFiles()).toEqual(before);
		});
	});

	describe('Property: scratch file is always outside the repository and is removed', () => {
		it('should hold for arbitrary snippets, valid or not', async () => {
			// Each draw spawns a node process, so keep numRuns low (see test-execution-monitoring.md)
			await fc.assert(
				fc.asyncProperty(
					fc.string({ maxLength: 60 }),
					async (code) => {
						const result = await checkSyntaxInScratchDir(code);

						expect(typeof result.valid).toBe('boolean');
						expect(isInside(REPO_ROOT, result.scratchFile)).toBe(false);
						expect(isInside(os.tmpdir(), result.scratchFile)).toBe(true);
						expect(fs.existsSync(path.dirname(result.scratchFile))).toBe(false);
						if (!result.valid) {
							expect(typeof result.error).toBe('string');
						}
					}
				),
				{ numRuns: 8 }
			);
		}, 60000);
	});
});
