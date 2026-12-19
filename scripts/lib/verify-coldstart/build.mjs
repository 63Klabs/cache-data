/**
 * Builds the deployment package of the test function.
 *
 * The package holds `@63klabs/cache-data` from `npm pack` of the working tree and
 * `@aws-lambda-powertools/metrics@^2`. It holds no Logger, Tracer or `aws-xray-sdk-core`
 * package, and the function has no layer.
 *
 * @module scripts/lib/verify-coldstart/build
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { countLines } from "./log-analysis.mjs";
import { runProgram } from "./process-runner.mjs";
import { createZip } from "./zip.mjs";

const HANDLER_SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), "lambda-handler.cjs");

/** Packages that must not be in the deployment package. */
const FORBIDDEN_PACKAGES = ["@aws-lambda-powertools/logger", "@aws-lambda-powertools/tracer", "aws-xray-sdk-core"];

const NPM_TIMEOUT_MS = 300000;

/**
 * Information recorded about the build, for the Setup results block.
 *
 * @typedef {Object} BuildInfo
 * @property {string} zipPath - Path of the deployment package
 * @property {string} commit - Output of `git rev-parse --short HEAD`
 * @property {string} treeStatus - Output of `git status --short`
 * @property {number} markWarmCount - Lines with `markWarm` in the installed `MetricsHelper.js`
 * @property {number} lambdaInitCount - Lines with `lambda-init` in the installed `MetricsHelper.js`
 * @property {string} npmLs - Output of `npm ls @aws-lambda-powertools/metrics`
 * @property {string} metricsVersion - Installed `@aws-lambda-powertools/metrics` version
 */

async function collectFiles(root, directory, files) {
	const entries = await fs.readdir(directory, { withFileTypes: true });
	entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
	for (const entry of entries) {
		const full = path.join(directory, entry.name);
		if (entry.isSymbolicLink() || entry.name === ".bin" || entry.name === ".cache") {
			continue;
		}
		if (entry.isDirectory()) {
			await collectFiles(root, full, files);
		} else if (entry.isFile()) {
			const stat = await fs.stat(full);
			files.push({
				name: path.relative(root, full).split(path.sep).join("/"),
				data: await fs.readFile(full),
				mode: stat.mode & 0o111 ? 0o100755 : 0o100644
			});
		}
	}
}

/** Lifecycle scripts that `npm pack` runs. */
const PACK_LIFECYCLE_SCRIPTS = ["prepack", "prepare", "postpack"];

/** Characters of the `npm pack` output shown in an error message. */
const OUTPUT_EXCERPT_LENGTH = 500;

/** A file name that holds no directory part, so joining it to the work directory stays inside it. */
function isPlainFileName(name) {
	return typeof name === "string" && name !== "" && name !== "." && name !== ".." && !/[\\/]/.test(name);
}

/** The tarball name in a parsed `npm pack --json` value, or null. */
function tarballNameOf(value) {
	if (value === null || typeof value !== "object") {
		return null;
	}
	const nameOf = (item) => (item !== null && typeof item === "object" && !Array.isArray(item) && isPlainFileName(item.filename) ? item.filename : null);
	if (Array.isArray(value)) {
		// npm 10 and earlier: an array with one object per package
		for (const item of value) {
			const name = nameOf(item);
			if (name) {
				return name;
			}
		}
		return null;
	}
	// A single object, or (npm 12) an object keyed by package name
	const direct = nameOf(value);
	if (direct) {
		return direct;
	}
	for (const item of Object.values(value)) {
		const name = nameOf(item);
		if (name) {
			return name;
		}
	}
	return null;
}

/** Index of the bracket that closes the one at `start`, or -1. Brackets inside JSON strings are skipped. */
function endOfBalanced(text, start) {
	let depth = 0;
	let inString = false;
	for (let i = start; i < text.length; i++) {
		const char = text[i];
		if (inString) {
			if (char === "\\") {
				i++;
			} else if (char === "\"") {
				inString = false;
			}
		} else if (char === "\"") {
			inString = true;
		} else if (char === "[" || char === "{") {
			depth++;
		} else if (char === "]" || char === "}") {
			depth--;
			if (depth === 0) {
				return i;
			}
		}
	}
	return -1;
}

/** Find the last top-level JSON value in text that holds a tarball name. Text around and between values is ignored. */
function scanForTarballName(text) {
	let found = null;
	let index = 0;
	while (index < text.length) {
		if (text[index] !== "[" && text[index] !== "{") {
			index++;
			continue;
		}
		const end = endOfBalanced(text, index);
		if (end !== -1) {
			let parsed;
			try {
				parsed = JSON.parse(text.slice(index, end + 1));
			} catch {
				parsed = undefined;
			}
			if (parsed !== undefined) {
				found = tarballNameOf(parsed) ?? found;
				index = end + 1;
				continue;
			}
		}
		index++;
	}
	return found;
}

/**
 * Parse the output of `npm pack --json`.
 *
 * npm 10 and earlier print an array with one object per package. npm 12 prints an
 * object keyed by package name. Lifecycle scripts and warnings can add text before or
 * after the JSON. This function accepts all of these: it parses the whole output first,
 * and otherwise looks for the last JSON value in the text that holds a `filename`.
 *
 * @param {string} stdout - Standard output of the command
 * @returns {string} The tarball file name
 * @throws {Error} When the output holds no file name. The message holds the first 500 characters of the output
 * @example
 * parsePackOutput('[{"filename":"63klabs-cache-data-1.4.2.tgz"}]'); // "63klabs-cache-data-1.4.2.tgz"
 * parsePackOutput('{"@63klabs/cache-data":{"filename":"63klabs-cache-data-1.4.2.tgz"}}'); // "63klabs-cache-data-1.4.2.tgz"
 */
export function parsePackOutput(stdout) {
	const text = String(stdout ?? "");
	let whole = null;
	try {
		whole = tarballNameOf(JSON.parse(text.trim()));
	} catch {
		// Not pure JSON: look for the JSON inside the text
	}
	const name = whole ?? scanForTarballName(text);
	if (name === null) {
		const excerpt = text.slice(0, OUTPUT_EXCERPT_LENGTH);
		throw new Error(`npm pack --json printed no tarball file name. The first ${OUTPUT_EXCERPT_LENGTH} characters of its output were:\n${excerpt === "" ? "(empty)" : excerpt}`);
	}
	return name;
}

/**
 * Arguments of `npm pack`.
 *
 * `--ignore-scripts` keeps lifecycle output out of the JSON on stdout. It is added only
 * when the package defines no `prepack`, `prepare` or `postpack` script, so that it never
 * changes what is packed.
 *
 * @param {string} workDir - Directory that receives the tarball
 * @param {Object<string, string>|undefined} packageScripts - The `scripts` of the package's package.json
 * @returns {string[]} Arguments
 * @example
 * buildPackArgs("/tmp/work", { test: "jest" }); // ["pack", "--json", "--ignore-scripts", "--pack-destination", "/tmp/work"]
 */
export function buildPackArgs(workDir, packageScripts) {
	const hasLifecycle = PACK_LIFECYCLE_SCRIPTS.some((name) => typeof packageScripts?.[name] === "string");
	return ["pack", "--json", ...(hasLifecycle ? [] : ["--ignore-scripts"]), "--pack-destination", workDir];
}

/**
 * Run a build step and add its name to the message of a failure.
 *
 * @param {string} label - What the step does
 * @param {() => Promise<*>} fn - The step
 * @returns {Promise<*>} The result of the step
 * @throws {Error} The failure, with a message that starts with `label failed: `
 */
async function inStep(label, fn) {
	try {
		return await fn();
	} catch (error) {
		throw new Error(`${label} failed: ${String(error?.message ?? error)}`, { cause: error });
	}
}

/**
 * Build the deployment package.
 *
 * @param {Object} params - Parameters
 * @param {string} params.repoRoot - Repository root, where `npm pack` runs
 * @param {string} params.workDir - Empty temporary directory for the build
 * @param {(message: string) => void} params.log - Progress output
 * @returns {Promise<BuildInfo>} Build information
 * @throws {Error} When a program fails, the fix is not in the package, or a forbidden package is installed
 * @example
 * const info = await buildPackage({ repoRoot, workDir, log: console.log });
 */
export async function buildPackage({ repoRoot, workDir, log }) {
	const functionDir = path.join(workDir, "function");
	await fs.mkdir(functionDir, { recursive: true });

	const commit = await inStep("git rev-parse of the working tree", async () => (await runProgram("git", ["rev-parse", "--short", "HEAD"], { cwd: repoRoot })).stdout.trim());
	const treeStatus = await inStep("git status of the working tree", async () => (await runProgram("git", ["status", "--short"], { cwd: repoRoot })).stdout);

	log("npm pack of the working tree");
	const tarball = await inStep("npm pack of the working tree", async () => {
		const repoPackage = JSON.parse(await fs.readFile(path.join(repoRoot, "package.json"), "utf8"));
		const packed = await runProgram("npm", buildPackArgs(workDir, repoPackage.scripts), { cwd: repoRoot, timeoutMs: NPM_TIMEOUT_MS });
		return path.join(workDir, parsePackOutput(packed.stdout));
	});

	await fs.writeFile(path.join(functionDir, "package.json"), JSON.stringify({ name: "coldstart-verify-function", version: "1.0.0", private: true }, null, 2));
	log("npm install of the tarball and @aws-lambda-powertools/metrics@^2");
	await inStep("npm install of the tarball", () => runProgram("npm", ["install", "--no-audit", "--no-fund", tarball], { cwd: functionDir, timeoutMs: NPM_TIMEOUT_MS }));
	await inStep("npm install of @aws-lambda-powertools/metrics@^2", () => runProgram("npm", ["install", "--no-audit", "--no-fund", "@aws-lambda-powertools/metrics@^2"], { cwd: functionDir, timeoutMs: NPM_TIMEOUT_MS }));

	for (const name of FORBIDDEN_PACKAGES) {
		const present = await fs.stat(path.join(functionDir, "node_modules", ...name.split("/"))).then(() => true, () => false);
		if (present) {
			throw new Error(`${name} is installed in the deployment package. The verification needs a package without it`);
		}
	}

	const helperPath = path.join(functionDir, "node_modules", "@63klabs", "cache-data", "src", "lib", "utils", "MetricsHelper.js");
	const helper = await inStep("reading MetricsHelper.js from the installed package", () => fs.readFile(helperPath, "utf8"));
	const markWarmCount = countLines(helper, "markWarm");
	const lambdaInitCount = countLines(helper, "lambda-init");
	if (markWarmCount !== 0 || lambdaInitCount < 1) {
		throw new Error(`The package does not hold the fix: markWarm count ${markWarmCount} (expected 0), lambda-init count ${lambdaInitCount} (expected 1 or more)`);
	}

	let npmLs;
	try {
		npmLs = (await runProgram("npm", ["ls", "@aws-lambda-powertools/metrics"], { cwd: functionDir })).stdout;
	} catch (error) {
		npmLs = error.stdout ?? "";
	}
	const metricsPackage = await inStep("reading the installed @aws-lambda-powertools/metrics package.json", async () => JSON.parse(await fs.readFile(path.join(functionDir, "node_modules", "@aws-lambda-powertools", "metrics", "package.json"), "utf8")));

	await fs.copyFile(HANDLER_SOURCE, path.join(functionDir, "index.js"));

	const files = [];
	await collectFiles(functionDir, functionDir, files);
	const included = files.filter((file) => file.name === "index.js" || file.name === "package.json" || file.name.startsWith("node_modules/"));
	const zipPath = path.join(workDir, "function.zip");
	await fs.writeFile(zipPath, createZip(included));
	log(`deployment package: ${included.length} files, ${(await fs.stat(zipPath)).size} bytes`);

	return { zipPath, commit, treeStatus, markWarmCount, lambdaInitCount, npmLs, metricsVersion: metricsPackage.version };
}
