/**
 * Test: ReferrerMatcher module shape
 *
 * Purpose: Verify the placement, visibility, method set, JSDoc and logging
 * behavior of the internal ReferrerMatcher class.
 *
 * Checks:
 * - No mention of ReferrerMatcher in src/index.js, src/lib/tools/index.js or any file under types/
 * - The class has exactly the eleven static methods of the design
 * - The class JSDoc is marked @private; every method JSDoc has @param names that match the
 *   signature, @returns and @example
 * - No DebugAndLog method is called through 1,000 calls each of parseReferrer(), isAllowed()
 *   and accessControlAllowOrigin()
 *
 * Stubs only. This file does not construct a ClientRequest and calls no AWS service.
 *
 * Related Tests:
 * - test/request/referrer/unit/referrer-matcher-normalize-unit-tests.jest.mjs
 * - test/request/referrer/unit/referrer-matcher-match-unit-tests.jest.mjs
 */
import { describe, it, expect, afterEach, jest } from "@jest/globals";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseParamTag, parseReturnsTag } from "../../../helpers/jsdoc-parser.mjs";

const ReferrerMatcher = (await import("../../../../src/lib/utils/ReferrerMatcher.class.js")).default;
const DebugAndLog = (await import("../../../../src/lib/tools/DebugAndLog.class.js")).default;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const MATCHER_PATH = join(ROOT, "src/lib/utils/ReferrerMatcher.class.js");
const MATCHER_SOURCE = readFileSync(MATCHER_PATH, "utf8");

const EXPECTED_METHODS = [
	"accessControlAllowOrigin",
	"allowOriginFor",
	"appendVaryOrigin",
	"getParsedReferrer",
	"isAllowed",
	"isClientRequestLike",
	"isIpLiteral",
	"isLoopbackHost",
	"normalizeEntries",
	"parseReferrer",
	"setAllowOriginHeader"
];

const NON_METHOD_PROPERTIES = ["length", "name", "prototype"];

/**
 * List every file under a directory, recursively.
 *
 * @param {string} directory - Absolute directory path
 * @returns {Array<string>} Absolute file paths
 */
function listFiles(directory) {
	const files = [];
	for (const name of readdirSync(directory)) {
		const fullPath = join(directory, name);
		if (statSync(fullPath).isDirectory()) {
			files.push(...listFiles(fullPath));
		} else {
			files.push(fullPath);
		}
	}
	return files;
}

/**
 * Turn the text of a JSDoc block into trimmed lines without the leading asterisks.
 *
 * @param {string} block - Text between the opening and closing markers
 * @returns {Array<string>} Trimmed lines
 */
function jsdocLines(block) {
	return block.split("\n").map((line) => line.replace(/^\s*\*?\s?/, "").trim());
}

/**
 * Read the JSDoc block and signature parameter names of every public static method in the source.
 *
 * @returns {Map<string, {lines: Array<string>, signatureParams: Array<string>}>} Keyed by method name
 */
function readMethodDocs() {
	const found = new Map();
	const pattern = /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*static (\w+)\(([^)]*)\)/g;
	let match;
	while ((match = pattern.exec(MATCHER_SOURCE)) !== null) {
		found.set(match[2], {
			lines: jsdocLines(match[1]),
			signatureParams: match[3].split(",").map((name) => name.trim()).filter((name) => name !== "")
		});
	}
	return found;
}

describe("ReferrerMatcher module", () => {

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe("placement and visibility (Requirements 1.1, 1.2)", () => {
		it("lives in src/lib/utils, not src/lib/tools", () => {
			expect(MATCHER_SOURCE.length).toBeGreaterThan(0);
			expect(() => readFileSync(join(ROOT, "src/lib/tools/ReferrerMatcher.class.js"))).toThrow();
		});

		it.each([
			"src/index.js",
			"src/lib/tools/index.js"
		])("%s does not mention ReferrerMatcher", (relativePath) => {
			const content = readFileSync(join(ROOT, relativePath), "utf8");
			expect(content).not.toContain("ReferrerMatcher");
		});

		it("no file under types/ mentions ReferrerMatcher", () => {
			const files = listFiles(join(ROOT, "types"));
			expect(files.length).toBeGreaterThan(0);
			for (const file of files) {
				expect(readFileSync(file, "utf8")).not.toContain("ReferrerMatcher");
			}
		});

		it("is the module export itself, a class", () => {
			expect(typeof ReferrerMatcher).toBe("function");
			expect(ReferrerMatcher.name).toBe("ReferrerMatcher");
			expect(Object.getOwnPropertyNames(ReferrerMatcher.prototype)).toEqual(["constructor"]);
		});
	});

	describe("static methods (Requirement 1.3)", () => {
		it("has exactly the eleven static methods", () => {
			const names = Object.getOwnPropertyNames(ReferrerMatcher)
				.filter((name) => !NON_METHOD_PROPERTIES.includes(name))
				.sort();
			expect(names).toEqual([...EXPECTED_METHODS].sort());
			expect(names).toHaveLength(11);
		});

		it("every static member is a function", () => {
			for (const name of EXPECTED_METHODS) {
				expect(typeof ReferrerMatcher[name]).toBe("function");
			}
		});

		it("has no symbol-keyed static members", () => {
			expect(Object.getOwnPropertySymbols(ReferrerMatcher)).toEqual([]);
		});
	});

	describe("JSDoc (Requirement 1.3)", () => {
		it("marks the class @private", () => {
			const match = MATCHER_SOURCE.match(/\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*class ReferrerMatcher\b/);
			expect(match).not.toBeNull();
			const lines = jsdocLines(match[1]);
			expect(lines).toContain("@private");
		});

		it("documents all eleven methods", () => {
			const docs = readMethodDocs();
			expect([...docs.keys()].sort()).toEqual([...EXPECTED_METHODS].sort());
		});

		it.each(EXPECTED_METHODS)("%s has a description, matching @param names, @returns and @example, and no @throws", (methodName) => {
			const doc = readMethodDocs().get(methodName);
			expect(doc).toBeDefined();

			const firstTagIndex = doc.lines.findIndex((line) => line.startsWith("@"));
			const descriptionLines = doc.lines.slice(0, firstTagIndex).filter((line) => line !== "");
			expect(descriptionLines.length).toBeGreaterThan(0);

			const paramNames = doc.lines
				.filter((line) => line.startsWith("@param"))
				.map((line) => {
					const parsed = parseParamTag(line);
					expect(parsed).not.toBeNull();
					expect(parsed.description.length).toBeGreaterThan(0);
					return parsed.name;
				});
			expect(paramNames).toEqual(doc.signatureParams);

			const returnsLines = doc.lines.filter((line) => line.startsWith("@returns"));
			expect(returnsLines).toHaveLength(1);
			const returns = parseReturnsTag(returnsLines[0]);
			expect(returns).not.toBeNull();
			expect(returns.type.length).toBeGreaterThan(0);
			// A void method has nothing to describe; every other return value must be described
			if (returns.type !== "void") {
				expect(returns.description.length).toBeGreaterThan(0);
			}

			expect(doc.lines.some((line) => line.startsWith("@example"))).toBe(true);
			expect(doc.lines.some((line) => line.startsWith("@throws"))).toBe(false);
		});

		it("parameter counts match Function.length for every method", () => {
			const docs = readMethodDocs();
			for (const name of EXPECTED_METHODS) {
				expect(ReferrerMatcher[name].length).toBe(docs.get(name).signatureParams.length);
			}
		});
	});

	describe("no per-request logging (Requirement 1.6)", () => {
		/**
		 * Spy on every function-valued static member of DebugAndLog with an empty implementation.
		 *
		 * @returns {Array<jest.SpiedFunction>} The spies
		 */
		function spyOnAllDebugAndLog() {
			const spies = [];
			for (const name of Object.getOwnPropertyNames(DebugAndLog)) {
				if (NON_METHOD_PROPERTIES.includes(name)) {
					continue;
				}
				const descriptor = Object.getOwnPropertyDescriptor(DebugAndLog, name);
				if (descriptor && typeof descriptor.value === "function") {
					spies.push(jest.spyOn(DebugAndLog, name).mockImplementation(() => undefined));
				}
			}
			return spies;
		}

		it("the spy set covers the logging methods", () => {
			const names = Object.getOwnPropertyNames(DebugAndLog).filter((name) => typeof Object.getOwnPropertyDescriptor(DebugAndLog, name).value === "function");
			for (const level of ["log", "warn", "error", "debug"]) {
				expect(names).toContain(level);
			}
		});

		it("normalizeEntries() does log, so the spies can see a call", () => {
			const spies = spyOnAllDebugAndLog();
			ReferrerMatcher.normalizeEntries(["module-test-ignored://spy-sanity-check"]);
			const calls = spies.reduce((total, spy) => total + spy.mock.calls.length, 0);
			expect(calls).toBeGreaterThan(0);
		});

		it("makes no DebugAndLog call through 1,000 calls each of parseReferrer, isAllowed and accessControlAllowOrigin", () => {
			const { entries } = ReferrerMatcher.normalizeEntries(["example.com", ".example.net", "127.0.0.1"]);

			const referrers = [
				"https://example.com/page",
				"https://api.example.net:8443/x?y=1",
				"http://127.0.0.1:3000/",
				"https://evilexample.com/",
				"null",
				"",
				"ftp://example.com/",
				"not a url"
			];
			const requests = [
				{ isAuthorizedReferrer: () => true, getClientReferrer: () => "https://example.com/a" },
				{ isAuthorizedReferrer: () => false, getClientReferrer: () => "https://example.com/a" },
				{ isAuthorizedReferrer: () => true, getClientReferrer: () => { throw new Error("boom"); } },
				{ isAuthorizedReferrer: () => { throw new Error("boom"); } },
				{},
				null
			];

			const spies = spyOnAllDebugAndLog();
			expect(spies.length).toBeGreaterThan(0);

			for (let i = 0; i < 1000; i++) {
				const parsed = ReferrerMatcher.parseReferrer(referrers[i % referrers.length]);
				ReferrerMatcher.isAllowed(parsed, entries);
				ReferrerMatcher.accessControlAllowOrigin(requests[i % requests.length]);
			}

			for (const spy of spies) {
				expect(spy).not.toHaveBeenCalled();
			}
		});

		it("makes no DebugAndLog call from the remaining methods", () => {
			const spies = spyOnAllDebugAndLog();
			const parsed = ReferrerMatcher.parseReferrer("https://example.com/");
			ReferrerMatcher.getParsedReferrer({ getClientReferrer: () => "https://example.com/" });
			ReferrerMatcher.isIpLiteral("127.0.0.1");
			ReferrerMatcher.isLoopbackHost("localhost");
			ReferrerMatcher.allowOriginFor(parsed);
			ReferrerMatcher.isClientRequestLike({});
			ReferrerMatcher.setAllowOriginHeader({}, "Access-Control-Allow-Origin", "https://example.com");
			ReferrerMatcher.appendVaryOrigin({});
			for (const spy of spies) {
				expect(spy).not.toHaveBeenCalled();
			}
		});
	});
});
