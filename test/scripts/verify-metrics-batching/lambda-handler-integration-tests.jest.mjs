/**
 * Integration test of the batching verification's test handler
 * (scripts/lib/verify-metrics-batching/lambda-handler.cjs) and of its fix-check child.
 *
 * Purpose: run the handler as the deployment package holds it, against the real
 * `@aws-lambda-powertools/metrics` and this repository's package, and compare what it returns
 * and the EMF documents it writes with the counts the conditions expect.
 *
 * Setup:
 * - Each case makes a temporary directory with mkdtempSync under os.tmpdir().
 * - fixtures/handler-child.cjs builds <tmp>/function (node_modules/@63klabs/cache-data is a
 *   symbolic link to the repository root, the handler is copied to index.js), blocks the
 *   network, makes every AWS SDK v3 client refuse as the design probe does, stubs
 *   ApiRequest.prototype.send (200 for checkip.amazonaws.com, 404 for the S3 host), and invokes
 *   the handler three times with VERIFY_FLUSH=skip-once.
 * - Child processes start only with execFileSync(process.execPath, [file, ...args], { timeout })
 *   and a clean environment. No network call and no AWS call is made. No property test runs in a child.
 *
 * Teardown: the temporary directory is removed in afterEach.
 *
 * Spec: .kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written (Requirements 13.15, 13.18, 13.21, 11.13)
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, jest, afterEach } from "@jest/globals";
import { countLines } from "../../../scripts/lib/verify-live/log-analysis.mjs";
import { evaluateFixCheck, parseFixCheckLine } from "../../../scripts/lib/verify-metrics-batching/evaluators.mjs";
import { FIX_CHECK_CHILD_SOURCE } from "../../../scripts/lib/verify-metrics-batching/suite.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = path.resolve(HERE, "..", "..", "..");
const HANDLER_CHILD = path.join(HERE, "fixtures", "handler-child.cjs");
const CHILD_TIMEOUT_MS = 30000;
const CASE_TIMEOUT_MS = 30000;
const RUN_ID = "3fa9c01b";
const ORIGINAL_ENV = { ...process.env };

/** The environment of the children: the variables of the handler and nothing else that Powertools reads. */
function childEnvironment(overrides = {}) {
	return {
		PATH: process.env.PATH,
		HOME: process.env.HOME,
		AWS_REGION: "us-east-1",
		CACHE_DATA_POWERTOOLS_METRICS: "true",
		POWERTOOLS_SERVICE_NAME: `example-service-${RUN_ID}`,
		VERIFY_RUN: RUN_ID,
		VERIFY_CACHE_NAME: `cachedata-verify-metrics-${RUN_ID}-cache`,
		VERIFY_FLUSH: "skip-once",
		VERIFY_ENDPOINT_URI: "https://checkip.amazonaws.com/",
		VERIFY_ERROR_URI: `https://s3.amazonaws.com/cachedata-verify-metrics-${RUN_ID}-missing`,
		...overrides
	};
}

/** Run a script with the Node.js that runs this test, with an argument array and no shell. */
function runNode(file, args, { cwd, env }) {
	// >! execFileSync with an argument array and a timeout: no shell is started, nothing in args is interpreted
	return execFileSync(process.execPath, [file, ...args], {
		cwd,
		env,
		encoding: "utf8",
		timeout: CHILD_TIMEOUT_MS,
		stdio: ["ignore", "pipe", "pipe"]
	});
}

/** Find the one line that starts with `prefix` and parse the JSON after it. */
function parseLine(stdout, prefix) {
	const lines = stdout.split("\n").filter((line) => line.startsWith(`${prefix} `));
	expect(lines).toHaveLength(1);
	return JSON.parse(lines[0].slice(prefix.length + 1));
}

describe("Batching verification handler (integration)", () => {
	let workDir = null;

	/** Make the temporary directory of the case. */
	function makeWorkDir() {
		workDir = fs.mkdtempSync(path.join(os.tmpdir(), "cachedata-verify-metrics-test-"));
		return workDir;
	}

	afterEach(() => {
		jest.restoreAllMocks();
		for (const name of Object.keys(process.env)) {
			if (!(name in ORIGINAL_ENV)) {
				delete process.env[name];
			}
		}
		Object.assign(process.env, ORIGINAL_ENV);
		if (workDir !== null) {
			fs.rmSync(workDir, { recursive: true, force: true });
			workDir = null;
		}
	});

	describe("three invocations with VERIFY_FLUSH=skip-once", () => {
		it("returns the counts and statuses, flushes on the first and third invocation, and writes 11, 0 and 3 EMF documents", () => {
			const stdout = runNode(HANDLER_CHILD, [makeWorkDir()], { cwd: REPOSITORY_ROOT, env: childEnvironment() });
			const report = parseLine(stdout, "HANDLERCHILD");

			// Nothing reached the network or an AWS service by a real call: the child blocked and refused them
			expect(report.networkCalls).toEqual([]);

			expect(report.invocations).toHaveLength(3);
			const results = report.invocations.map((item) => item.result);

			// Counts: 3 cache reads, 3 cache writes and 5 endpoint calls (3 from getData, 1 ok, 1 error) per invocation
			for (const result of results) {
				expect(result.counts).toEqual({ cacheReads: 3, cacheWrites: 3, endpointCalls: 5 });
				expect(result.cacheStatuses).toEqual(["original", "original", "original"]);
				// Three 200 answers for the checkip host (getData), one for the ok call, then one 404 for the S3 host
				expect(result.endpointStatuses).toEqual([200, 200, 200, 200, 404]);
				expect(result.flushMode).toBe("skip-once");
				expect(result.run).toBe(RUN_ID);
				expect(result.maxConcurrencySet).toBe(false);
				expect(result.useInMemoryCache).toBe(false);
				expect(result.state.metrics).toBe(true);
			}
			expect(results.map((result) => result.invocationInEnvironment)).toEqual([1, 2, 3]);

			// The flush of the second invocation in the environment is skipped
			expect(results.map((result) => result.flushed)).toEqual([true, false, true]);

			// Documents per invocation: 11 before the first flush (3 x 3 operations + 2 endpoint calls),
			// 0 while batching without a flush, 3 (one per operation) at the next flush
			expect(report.invocations.map((item) => item.documents)).toEqual([11, 0, 3]);
			expect([...report.invocations[2].operations].sort()).toEqual(["cache-read", "cache-write", "endpoint-request"]);
		}, CASE_TIMEOUT_MS);

		it("makes every AWS SDK call fail in the child, so no call can leave the machine", () => {
			const stdout = runNode(HANDLER_CHILD, [makeWorkDir()], { cwd: REPOSITORY_ROOT, env: childEnvironment() });
			const report = parseLine(stdout, "HANDLERCHILD");
			// Each getData() call tries the table once to read and once to write
			expect(report.sdkCalls.length).toBeGreaterThan(0);
			expect(new Set(report.sdkCalls)).toEqual(new Set(["GetCommand", "PutCommand"]));
		}, CASE_TIMEOUT_MS);
	});

	describe("fix-check child", () => {
		it("passes evaluateFixCheck() against this repository", () => {
			const base = makeWorkDir();
			// Build <base>/function with the installed-package link, as the deployment package holds it
			runNode(HANDLER_CHILD, [base, "--prepare-only"], { cwd: REPOSITORY_ROOT, env: childEnvironment() });
			const functionDir = path.join(base, "function");
			const helperPath = path.join(functionDir, "node_modules", "@63klabs", "cache-data", "src", "lib", "utils", "MetricsHelper.js");
			const namespaceLineCount = countLines(fs.readFileSync(helperPath, "utf8"), "NAMESPACE_MAX_LENGTH = 255");
			fs.copyFileSync(FIX_CHECK_CHILD_SOURCE, path.join(functionDir, "fix-check.cjs"));

			const stdout = runNode("fix-check.cjs", [], {
				cwd: functionDir,
				env: { PATH: process.env.PATH, HOME: process.env.HOME, AWS_REGION: "us-east-1", CACHE_DATA_POWERTOOLS_METRICS: "true", POWERTOOLS_SERVICE_NAME: `example-service-${RUN_ID}` }
			});
			const child = parseFixCheckLine(stdout);
			expect(child).not.toBeNull();
			expect(child.steps).toEqual([1, 0, 0, 0, 1]);

			const verdict = evaluateFixCheck({ namespaceLineCount, child });
			expect(verdict.failure).toBeNull();
			expect(verdict.pass).toBe(true);
		}, CASE_TIMEOUT_MS);
	});
});
