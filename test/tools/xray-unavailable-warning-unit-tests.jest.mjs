/**
 * Unit tests for the one-time X-Ray warning helper (src/lib/utils/XRayUnavailableWarning.js).
 *
 * Purpose: verify the exact warning line for each kind of failure, the once-per-process
 * rule, that the helper never throws, and that the helper is not part of the public API.
 * The helper is internal, so the tests reach `buildWarning`, `isSdkMissing` and
 * `resetForTesting` through its TestHarness.
 *
 * Setup: both X-Ray variables are saved, then deleted before each test. `console.warn` is
 * spied on, so no line reaches the test output. Each test starts with the once-per-process
 * state reset.
 *
 * Teardown: `afterEach` restores the spies, restores both X-Ray variables, and calls
 * `resetForTesting()` so a test never leaves the helper in the "already warned" state.
 *
 * The "Docs match" case reads docs/lambda-optimization/README.md from disk (path resolved
 * from this file, no network) and checks that the quoted line equals `buildWarning()` for
 * `CACHE_DATA_AWS_X_RAY_ON=true` with the SDK missing.
 *
 * Spec: .kiro/specs/1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray (tasks 4.2 and 12.5, design.md "E")
 * Validates: Requirements 11.7, 10.7, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10
 *
 * Related tests:
 * - test/tools/property/xray-unavailable-warning-property-tests.jest.mjs
 * - test/tools/aws-xray-diagnostics-tests.jest.mjs
 */
import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import xrayWarning from "../../src/lib/utils/XRayUnavailableWarning.js";

const { warnXRayUnavailable, TestHarness } = xrayWarning;
const { buildWarning, isSdkMissing, resetForTesting } = TestHarness.getInternals();

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const PREFIX = "[WARN] X-Ray tracing is off.";
const SDK_MESSAGE = "Cannot find module 'aws-xray-sdk-core'\nRequire stack:\n- /var/task/index.js";
const XRAY_VARIABLES = ["CACHE_DATA_AWS_X_RAY_ON", "CacheData_AWSXRayOn"];

/**
 * Build an error like the one require() throws for a module that cannot be found.
 *
 * @param {string} message - Error message, possibly with a require stack after the first line
 * @returns {Error} Error with code MODULE_NOT_FOUND
 */
function moduleNotFound(message) {
	return Object.assign(new Error(message), { code: "MODULE_NOT_FOUND" });
}

describe("XRayUnavailableWarning", () => {
	let savedEnv;
	let warnSpy;

	beforeEach(() => {
		savedEnv = {};
		for (const name of XRAY_VARIABLES) {
			savedEnv[name] = process.env[name];
			delete process.env[name];
		}
		resetForTesting();
		warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
	});

	afterEach(() => {
		jest.restoreAllMocks();
		for (const name of XRAY_VARIABLES) {
			if (savedEnv[name] === undefined) {
				delete process.env[name];
			} else {
				process.env[name] = savedEnv[name];
			}
		}
		resetForTesting();
	});

	describe("Missing-SDK warning", () => {
		it("names CACHE_DATA_AWS_X_RAY_ON when it is true", () => {
			process.env.CACHE_DATA_AWS_X_RAY_ON = "true";

			expect(warnXRayUnavailable(moduleNotFound(SDK_MESSAGE))).toBe(true);

			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(warnSpy).toHaveBeenCalledWith(
				`${PREFIX} CACHE_DATA_AWS_X_RAY_ON requested it, but aws-xray-sdk-core is not installed (MODULE_NOT_FOUND). Run npm install aws-xray-sdk-core in the function.`
			);
		});

		it("names CacheData_AWSXRayOn when it is 1", () => {
			process.env.CacheData_AWSXRayOn = "1";

			expect(warnXRayUnavailable(moduleNotFound(SDK_MESSAGE))).toBe(true);

			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(warnSpy).toHaveBeenCalledWith(
				`${PREFIX} CacheData_AWSXRayOn requested it, but aws-xray-sdk-core is not installed (MODULE_NOT_FOUND). Run npm install aws-xray-sdk-core in the function.`
			);
		});

		it("names both variables joined by ' and ' when both are set", () => {
			process.env.CACHE_DATA_AWS_X_RAY_ON = "true";
			process.env.CacheData_AWSXRayOn = "1";

			expect(warnXRayUnavailable(moduleNotFound(SDK_MESSAGE))).toBe(true);

			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(warnSpy).toHaveBeenCalledWith(
				`${PREFIX} CacheData_AWSXRayOn and CACHE_DATA_AWS_X_RAY_ON requested it, but aws-xray-sdk-core is not installed (MODULE_NOT_FOUND). Run npm install aws-xray-sdk-core in the function.`
			);
		});

		it("accepts 'TRUE' in any case as a request", () => {
			process.env.CACHE_DATA_AWS_X_RAY_ON = "TRUE";

			expect(buildWarning(moduleNotFound(SDK_MESSAGE))).toContain(" CACHE_DATA_AWS_X_RAY_ON requested it,");
		});

		it("does not name a variable whose value is false", () => {
			process.env.CACHE_DATA_AWS_X_RAY_ON = "false";
			process.env.CacheData_AWSXRayOn = "true";

			const line = buildWarning(moduleNotFound(SDK_MESSAGE));

			expect(line).toContain(" CacheData_AWSXRayOn requested it,");
			expect(line).not.toContain("CACHE_DATA_AWS_X_RAY_ON");
		});

		it("joins both names with ' or ' when neither variable is truthy", () => {
			expect(buildWarning(moduleNotFound(SDK_MESSAGE))).toBe(
				`${PREFIX} CacheData_AWSXRayOn or CACHE_DATA_AWS_X_RAY_ON requested it, but aws-xray-sdk-core is not installed (MODULE_NOT_FOUND). Run npm install aws-xray-sdk-core in the function.`
			);
		});

		it("does not write the require stack", () => {
			process.env.CACHE_DATA_AWS_X_RAY_ON = "true";

			warnXRayUnavailable(moduleNotFound(SDK_MESSAGE));

			const line = warnSpy.mock.calls[0][0];
			expect(line).not.toContain("Require stack");
			expect(line).not.toContain("/var/task/index.js");
			expect(line).not.toMatch(/[\r\n]/);
		});
	});

	describe("Initialization-failure warning", () => {
		it("reports another module's MODULE_NOT_FOUND as an initialization failure (F6)", () => {
			process.env.CACHE_DATA_AWS_X_RAY_ON = "true";
			const error = moduleNotFound(
				"Cannot find module 'cls-hooked'\nRequire stack:\n- /var/task/node_modules/aws-xray-sdk-core/lib/index.js\n- /var/task/index.js"
			);

			expect(isSdkMissing(error)).toBe(false);
			expect(warnXRayUnavailable(error)).toBe(true);

			const line = warnSpy.mock.calls[0][0];
			expect(line).toBe(`${PREFIX} aws-xray-sdk-core could not be initialized: Cannot find module 'cls-hooked'`);
			expect(line).toContain("Cannot find module 'cls-hooked'");
			expect(line).not.toContain("/node_modules/aws-xray-sdk-core/");
		});

		it("reports an error without MODULE_NOT_FOUND using its first message line", () => {
			const error = Object.assign(new Error("boom"), { code: "EACCES" });

			expect(isSdkMissing(error)).toBe(false);
			expect(warnXRayUnavailable(error)).toBe(true);

			expect(warnSpy).toHaveBeenCalledWith(`${PREFIX} aws-xray-sdk-core could not be initialized: boom`);
		});

		it("does not treat a MODULE_NOT_FOUND error without the SDK name as a missing SDK", () => {
			expect(isSdkMissing(moduleNotFound("Cannot find module 'other'"))).toBe(false);
		});

		it("does not treat an SDK message without MODULE_NOT_FOUND as a missing SDK", () => {
			expect(isSdkMissing(new Error("Cannot find module 'aws-xray-sdk-core'"))).toBe(false);
		});

		it("recognizes a missing SDK from the error code and message", () => {
			expect(isSdkMissing(moduleNotFound(SDK_MESSAGE))).toBe(true);
		});

		it("falls back to 'Unknown error' for an Error with an empty message", () => {
			expect(buildWarning(new Error(""))).toBe(`${PREFIX} aws-xray-sdk-core could not be initialized: Unknown error`);
		});
	});

	describe("A value that is not an Error", () => {
		it.each([
			["null", null],
			["a string", "text"],
			["an object with a message", { message: "x" }],
			["undefined", undefined]
		])("writes the fallback line for %s", (_label, value) => {
			expect(warnXRayUnavailable(value)).toBe(true);

			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(warnSpy).toHaveBeenCalledWith(`${PREFIX} aws-xray-sdk-core could not be initialized: Unknown error`);
		});
	});

	describe("Once per process", () => {
		it("writes nothing on a second call with the same kind of warning", () => {
			expect(warnXRayUnavailable(moduleNotFound(SDK_MESSAGE))).toBe(true);
			expect(warnXRayUnavailable(moduleNotFound(SDK_MESSAGE))).toBe(false);

			expect(warnSpy).toHaveBeenCalledTimes(1);
		});

		it("writes nothing on a second call with the other kind of warning", () => {
			expect(warnXRayUnavailable(moduleNotFound(SDK_MESSAGE))).toBe(true);
			expect(warnXRayUnavailable(new Error("boom"))).toBe(false);

			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(warnSpy.mock.calls[0][0]).toContain("is not installed");
		});

		it("writes nothing on a second call when the first was an initialization failure", () => {
			expect(warnXRayUnavailable(new Error("boom"))).toBe(true);
			expect(warnXRayUnavailable(moduleNotFound(SDK_MESSAGE))).toBe(false);

			expect(warnSpy).toHaveBeenCalledTimes(1);
			expect(warnSpy.mock.calls[0][0]).toContain("could not be initialized: boom");
		});

		it("writes again after resetForTesting()", () => {
			expect(warnXRayUnavailable(new Error("first"))).toBe(true);
			resetForTesting();
			expect(warnXRayUnavailable(new Error("second"))).toBe(true);

			expect(warnSpy).toHaveBeenCalledTimes(2);
		});
	});

	describe("A multi-line message", () => {
		it.each([
			["LF", "first line\nsecond line §REST§"],
			["CRLF", "first line\r\nsecond line §REST§"],
			["CR", "first line\rsecond line §REST§"]
		])("writes only the first line (%s)", (_label, message) => {
			expect(warnXRayUnavailable(new Error(message))).toBe(true);

			const line = warnSpy.mock.calls[0][0];
			expect(line).toBe(`${PREFIX} aws-xray-sdk-core could not be initialized: first line`);
			expect(line).not.toContain("second line");
			expect(line).not.toContain("§REST§");
		});
	});

	describe("Never throws", () => {
		it("returns false when console.warn throws", () => {
			warnSpy.mockImplementation(() => {
				throw new Error("console is broken");
			});

			let result;
			expect(() => {
				result = warnXRayUnavailable(new Error("boom"));
			}).not.toThrow();

			expect(result).toBe(false);
			expect(warnSpy).toHaveBeenCalledTimes(1);
		});

		it("counts a failed write as the one warning", () => {
			warnSpy.mockImplementationOnce(() => {
				throw new Error("console is broken");
			});

			expect(warnXRayUnavailable(new Error("boom"))).toBe(false);
			expect(warnXRayUnavailable(new Error("again"))).toBe(false);

			expect(warnSpy).toHaveBeenCalledTimes(1);
		});

		it("returns false without writing when the message getter throws", () => {
			const error = new Error("boom");
			Object.defineProperty(error, "message", {
				get() {
					throw new Error("message getter failed");
				}
			});

			let result;
			expect(() => {
				result = warnXRayUnavailable(error);
			}).not.toThrow();

			expect(result).toBe(false);
			expect(warnSpy).not.toHaveBeenCalled();
		});

		it("returns false without writing when the code getter throws", () => {
			const error = new Error(SDK_MESSAGE);
			Object.defineProperty(error, "code", {
				get() {
					throw new Error("code getter failed");
				}
			});

			let result;
			expect(() => {
				result = warnXRayUnavailable(error);
			}).not.toThrow();

			expect(result).toBe(false);
			expect(warnSpy).not.toHaveBeenCalled();
		});
	});

	describe("Cross-realm error (F18)", () => {
		it("treats an Error created in another vm context as an Error", () => {
			const foreignError = vm.runInNewContext("new Error('x')");

			expect(foreignError instanceof Error).toBe(false);
			expect(warnXRayUnavailable(foreignError)).toBe(true);

			expect(warnSpy).toHaveBeenCalledWith(`${PREFIX} aws-xray-sdk-core could not be initialized: x`);
		});

		it("recognizes a missing SDK reported by an Error from another vm context", () => {
			process.env.CACHE_DATA_AWS_X_RAY_ON = "true";
			const foreignError = vm.runInNewContext(
				"Object.assign(new Error(\"Cannot find module 'aws-xray-sdk-core'\\nRequire stack:\\n- /var/task/index.js\"), { code: 'MODULE_NOT_FOUND' })"
			);

			expect(isSdkMissing(foreignError)).toBe(true);
			expect(buildWarning(foreignError)).toContain("is not installed (MODULE_NOT_FOUND)");
		});
	});

	describe("Docs match (Requirement 10.7)", () => {
		it("the warning line quoted in docs/lambda-optimization/README.md equals buildWarning() for CACHE_DATA_AWS_X_RAY_ON=true with the SDK missing", () => {
			const docsPath = path.join(ROOT_DIR, "docs", "lambda-optimization", "README.md");
			const lines = fs.readFileSync(docsPath, "utf8").split(/\r?\n/);
			const quotedLines = lines.filter((line) => line.startsWith(PREFIX));

			expect(quotedLines).toHaveLength(1);

			process.env.CACHE_DATA_AWS_X_RAY_ON = "true";

			expect(quotedLines[0]).toBe(buildWarning(moduleNotFound(SDK_MESSAGE)));
		});
	});

	describe("Not exported (Requirement 2.2)", () => {
		/**
		 * Collect every file under a directory.
		 *
		 * @param {string} directory - Directory to walk
		 * @returns {Array.<string>} File paths
		 */
		function listFiles(directory) {
			const files = [];
			for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
				const entryPath = path.join(directory, entry.name);
				if (entry.isDirectory()) {
					files.push(...listFiles(entryPath));
				} else {
					files.push(entryPath);
				}
			}
			return files;
		}

		it.each([
			["src/index.js"],
			["src/lib/tools/index.js"]
		])("%s does not mention the helper", (relativePath) => {
			const source = fs.readFileSync(path.join(ROOT_DIR, relativePath), "utf8");

			expect(source).not.toContain("XRayUnavailableWarning");
			expect(source).not.toContain("warnXRayUnavailable");
		});

		it("no file under types/ mentions the helper", () => {
			const typeFiles = listFiles(path.join(ROOT_DIR, "types"));

			expect(typeFiles.length).toBeGreaterThan(0);
			for (const file of typeFiles) {
				const source = fs.readFileSync(file, "utf8");
				expect(source).not.toContain("XRayUnavailableWarning");
				expect(source).not.toContain("warnXRayUnavailable");
			}
		});
	});
});
