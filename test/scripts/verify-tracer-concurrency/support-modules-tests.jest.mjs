/**
 * Unit tests of the support modules of the tracer concurrency verification: options,
 * conditions, plan, report, X-Ray reads, the fix check and the suite definition.
 *
 * The X-Ray reads go to a fake AWS CLI caller, and the fix check reads a function directory
 * that the test builds under os.tmpdir() and removes in afterEach. No process is started and
 * no AWS or network call is made.
 *
 * Spec: .kiro/specs/1-4-2-powertools-tracer-concurrent-cache-and-endpoint (Requirement 12, task 10)
 */
import { describe, it, expect, afterEach } from "@jest/globals";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runLiveVerification } from "../../../scripts/lib/verify-live/cli.mjs";
import { assertSuite } from "../../../scripts/lib/verify-live/suite.mjs";
import { CONDITIONS, buildEnvironment, getCondition, queryNames, selectConditions } from "../../../scripts/lib/verify-tracer-concurrency/conditions.mjs";
import { cacheName, parseArgs, resourceNames, serviceName } from "../../../scripts/lib/verify-tracer-concurrency/options.mjs";
import { renderCleanupPlan, renderPlan } from "../../../scripts/lib/verify-tracer-concurrency/plan.mjs";
import { SETUP_LABELS, rawBlocks, renderReport, setupResultsBlock, summaryRows } from "../../../scripts/lib/verify-tracer-concurrency/report.mjs";
import { QUERIES, TRACER_SUITE, checkFix, countXraySdkCopies, isTraceComplete } from "../../../scripts/lib/verify-tracer-concurrency/suite.mjs";
import { flattenTrace } from "../../../scripts/lib/verify-tracer-concurrency/traces.mjs";
import { batchGetTraces, pollTraces } from "../../../scripts/lib/verify-tracer-concurrency/xray.mjs";
import { RUN_ID, collectedFor, invocation, traceId } from "./sample-data.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = path.resolve(HERE, "..", "..", "..");
const VERIFICATION_PATH = path.join(REPOSITORY_ROOT, ".kiro", "specs", "1-4-2-powertools-tracer-concurrent-cache-and-endpoint", "VERIFICATION.md");
const ACCOUNT_ID = "123456789012";

function fakeAws(respond) {
	const calls = [];
	return {
		calls,
		json: async (args) => {
			calls.push(args);
			return respond(args, calls.length);
		}
	};
}

describe("options", () => {
	it("names every resource cachedata-verify-tracer-<runId> and the cache cachedata-verify-tracer-<runId>-cache", () => {
		expect(resourceNames(RUN_ID)).toEqual({
			role: `cachedata-verify-tracer-${RUN_ID}`,
			functionName: `cachedata-verify-tracer-${RUN_ID}`,
			logGroup: `/aws/lambda/cachedata-verify-tracer-${RUN_ID}`
		});
		expect(cacheName(RUN_ID)).toBe(`cachedata-verify-tracer-${RUN_ID}-cache`);
		expect(serviceName(RUN_ID)).toBe(`cachedata-verify-tracer-${RUN_ID}`);
	});

	it("rejects an invalid run id", () => {
		for (const runId of ["3FA9C01B", "../x", "", undefined]) {
			expect(() => cacheName(runId)).toThrow("Invalid run id");
			expect(() => resourceNames(runId)).toThrow("Invalid run id");
		}
	});

	it("accepts the shared options and rejects --with-c6 and an invalid --cleanup run id", () => {
		expect(parseArgs(["--dry-run", "--region", "us-east-1"]).ok).toBe(true);
		expect(parseArgs(["--with-c6"]).ok).toBe(false);
		expect(parseArgs(["--cleanup", "not-a-run"]).ok).toBe(false);
	});
});

describe("conditions", () => {
	it("runs T1 to T3, each required, with the queries S, W and R", () => {
		expect(selectConditions({}).map((definition) => definition.id)).toEqual(["T1", "T2", "T3"]);
		expect(CONDITIONS.every((definition) => definition.required)).toBe(true);
		expect(queryNames("T2")).toEqual(["S", "W", "R"]);
		expect(Object.keys(QUERIES).sort()).toEqual(["R", "S", "W"]);
		expect(() => getCondition("T9")).toThrow("Unknown condition: T9");
	});

	it("sets all variables of a condition in one object, and opts in only T1 and T2", () => {
		expect(buildEnvironment(getCondition("T1"), { runId: RUN_ID })).toEqual({
			POWERTOOLS_SERVICE_NAME: `cachedata-verify-tracer-${RUN_ID}`,
			VERIFY_RUN: "t1",
			VERIFY_CACHE_NAME: `cachedata-verify-tracer-${RUN_ID}-cache`,
			CACHE_DATA_POWERTOOLS: "true",
			VERIFY_HANDLER_SUBSEGMENT: "true"
		});
		expect(buildEnvironment(getCondition("T2"), { runId: RUN_ID }).VERIFY_HANDLER_SUBSEGMENT).toBe("false");
		const t3 = buildEnvironment(getCondition("T3"), { runId: RUN_ID });
		expect(Object.keys(t3).filter((key) => key.startsWith("CACHE_DATA_POWERTOOLS"))).toEqual([]);
		for (const definition of CONDITIONS) {
			const env = buildEnvironment(definition, { runId: RUN_ID });
			expect(Object.keys(env)).not.toContain("AWS_LAMBDA_MAX_CONCURRENCY");
			expect(Object.keys(env)).not.toContain("CacheData_AWSXRayOn");
		}
	});
});

describe("plan", () => {
	it("names the resources, Active tracing, the X-Ray policy, the conditions and the report path", () => {
		const text = renderPlan({ options: { runtime: "nodejs22.x", arch: "arm64", profile: null }, runId: RUN_ID, region: "us-east-1", identity: null, reportPath: "./.verify-output/x/report.md" });
		expect(text).toContain(`IAM role         cachedata-verify-tracer-${RUN_ID}   (AWSLambdaBasicExecutionRole and AWSXRayDaemonWriteAccess attached)`);
		expect(text).toContain("X-Ray Active");
		expect(text).toContain(`DynamoDB table and S3 bucket both named cachedata-verify-tracer-${RUN_ID}-cache`);
		for (const definition of CONDITIONS) {
			expect(text).toContain(`  ${definition.id}  `);
		}
		expect(text).toContain("Report: ./.verify-output/x/report.md");
	});

	it("names both detached policies in the cleanup plan", () => {
		expect(renderCleanupPlan({ runId: RUN_ID, region: "us-east-1", identity: null }))
			.toContain(`IAM role         cachedata-verify-tracer-${RUN_ID} (after detaching AWSXRayDaemonWriteAccess and AWSLambdaBasicExecutionRole)`);
	});
});

describe("report", () => {
	const verification = fs.readFileSync(VERIFICATION_PATH, "utf8");

	it("renders summary rows with the same first three cells as the Summary of results table of VERIFICATION.md", () => {
		// Compare only the Condition, What it checks and Required cells. The Result cell is
		// written by the tester after a live run, so it differs from the "Not run" default.
		const rows = summaryRows({ conditions: {}, runId: RUN_ID, finishedAt: "2026-12-22T10:00:00Z" });
		expect(rows.every((row) => row.endsWith("| Not run |"))).toBe(true);
		const table = verification.split("\n").filter((line) => line.startsWith("| [T"));
		expect(table).toHaveLength(CONDITIONS.length);
		const firstCells = (line) => line.split("|").slice(1, 4).map((cell) => cell.trim());
		expect(rows.map(firstCells)).toEqual(table.map(firstCells));
	});

	it("uses the labels of the Setup results block of VERIFICATION.md", () => {
		for (const label of Object.values(SETUP_LABELS)) {
			expect(verification).toContain(label);
		}
		const block = setupResultsBlock({ commit: "a1b2c3d", treeStatus: "", captureOperationMethods: 3, cacheCallSites: 2, endpointCallSites: 1, setSegmentCodeLines: 0, xraySdkCopies: 1, fixPassed: true, tracerVersion: "2.37.0", npmLs: "tree\n", functionName: `cachedata-verify-tracer-${RUN_ID}`, region: "us-east-1", runtime: "nodejs22.x", arch: "x86_64" });
		expect(block).toContain(`${SETUP_LABELS.treeStatus} clean`);
		expect(block).toContain(`${SETUP_LABELS.callSites} 2 and 1`);
		expect(block).toContain(`${SETUP_LABELS.fixCheck} pass`);
	});

	it("gives each condition the raw blocks in the order of its Results block in VERIFICATION.md", () => {
		for (const definition of CONDITIONS) {
			const labels = rawBlocks(definition.id, collectedFor(definition.id)).map((block) => block.label);
			const section = verification.slice(verification.indexOf(`## ${definition.title}`));
			let from = 0;
			for (const label of labels) {
				const at = section.indexOf(`${label}:`, from);
				expect(at).toBeGreaterThan(-1);
				from = at;
			}
		}
	});

	it("shows the trace tree and removes the account id from the report", () => {
		const collected = collectedFor("T1");
		collected.responses[0].note = `arn:aws:lambda:us-east-1:${ACCOUNT_ID}:function:cachedata-verify-tracer-${RUN_ID}`;
		const markdown = renderReport({
			runId: RUN_ID, startedAt: "2026-12-22T10:00:00Z", finishedAt: "2026-12-22T10:10:00Z", region: "us-east-1", runtime: "nodejs22.x", arch: "x86_64",
			accountId: ACCOUNT_ID, exitCode: 1, setup: null, cleanup: null, fatalError: null,
			conditions: { T1: { startTime: "2026-12-22T10:00:01Z", result: { status: "Pass", checks: [{ id: "parents", pass: true, detail: "ok" }], notes: [] }, raw: rawBlocks("T1", collected) } }
		});
		expect(markdown).toContain("## T1. Parallel getData() calls under a handler subsegment");
		expect(markdown).toContain("  cache-read (id ");
		expect(markdown).not.toContain(ACCOUNT_ID);
		expect(markdown).toContain("<account-id>");
	});
});

describe("batchGetTraces()", () => {
	it("asks for the traces by id and returns their nodes and the unprocessed ids", async () => {
		const { trace } = invocation({ conditionId: "T1", index: 1 });
		const aws = fakeAws(() => ({ Traces: [trace], UnprocessedTraceIds: [traceId(2)] }));
		const result = await batchGetTraces({ aws, traceIds: [traceId(1), traceId(2)] });
		expect(aws.calls).toEqual([["xray", "batch-get-traces", "--trace-ids", traceId(1), traceId(2)]]);
		expect(result.nodes[traceId(1)]).toEqual(flattenTrace(trace));
		expect(result.unprocessed).toEqual([traceId(2)]);
	});

	it("rejects a malformed trace id before any call", async () => {
		const aws = fakeAws(() => { throw new Error("called"); });
		await expect(batchGetTraces({ aws, traceIds: [traceId(1), "1-x --output text"] })).rejects.toThrow("Invalid X-Ray trace id: 1-x --output text");
		expect(aws.calls).toEqual([]);
	});

	it("makes no call for an empty list", async () => {
		const aws = fakeAws(() => { throw new Error("called"); });
		expect(await batchGetTraces({ aws, traceIds: [] })).toEqual({ nodes: {}, unprocessed: [] });
	});
});

describe("pollTraces()", () => {
	it("stops after two equal reads of a complete trace, with no real wait", async () => {
		const { trace } = invocation({ conditionId: "T1", index: 1 });
		let time = 0;
		const sleeps = [];
		// The first read has no trace yet, the next two have the complete trace
		const aws = fakeAws((args, n) => ({ Traces: n === 1 ? [] : [trace], UnprocessedTraceIds: [] }));
		const result = await pollTraces({
			aws, traceIds: [traceId(1)], isTraceComplete: (nodes) => isTraceComplete(getCondition("T1"), nodes),
			sleep: async (ms) => { sleeps.push(ms); time += ms; }, now: () => time
		});
		expect(result.polls).toBe(3);
		expect(result.timedOut).toBe(false);
		expect(sleeps).toEqual([15000, 15000]);
	});

	it("stops at the timeout and returns what arrived", async () => {
		let time = 0;
		const aws = fakeAws(() => ({ Traces: [], UnprocessedTraceIds: [] }));
		const result = await pollTraces({ aws, traceIds: [traceId(1)], isTraceComplete: () => true, sleep: async (ms) => { time += ms; }, now: () => time });
		expect(result.timedOut).toBe(true);
		expect(result.nodes).toEqual({});
	});

	it("makes no call without a trace id", async () => {
		const aws = fakeAws(() => { throw new Error("called"); });
		expect((await pollTraces({ aws, traceIds: [], isTraceComplete: () => true })).polls).toBe(0);
	});
});

describe("isTraceComplete()", () => {
	it("needs every package subsegment, closed, with DynamoDB inside for T1 and T2, and only the function segment for T3", () => {
		const fixed = flattenTrace(invocation({ conditionId: "T1", index: 1 }).trace);
		expect(isTraceComplete(getCondition("T1"), fixed)).toBe(true);
		expect(isTraceComplete(getCondition("T1"), fixed.filter((node) => node.name !== "cache-write"))).toBe(false);
		expect(isTraceComplete(getCondition("T1"), fixed.map((node) => (node.name === "cache-read" ? { ...node, closed: false } : node)))).toBe(false);
		expect(isTraceComplete(getCondition("T3"), flattenTrace(invocation({ conditionId: "T3", index: 1 }).trace))).toBe(true);
		expect(isTraceComplete(getCondition("T3"), [])).toBe(false);
	});

	it("accepts the two-level DynamoDB tree and waits while a cache operation owns no DynamoDB subsegment", () => {
		const fixed = flattenTrace(invocation({ conditionId: "T1", index: 1 }).trace);
		expect(fixed.some((node) => node.origin === "AWS::DynamoDB::Table")).toBe(true);
		expect(isTraceComplete(getCondition("T1"), fixed)).toBe(true);
		const cacheWrite = fixed.find((node) => node.name === "cache-write");
		const endpoint = fixed.find((node) => node.name === "endpoint-request");
		const moved = fixed.map((node) => (node.name === "DynamoDB" && node.parentId === cacheWrite.id ? { ...node, parentId: endpoint.id } : node));
		expect(isTraceComplete(getCondition("T1"), moved)).toBe(false);
	});
});

describe("checkFix() and countXraySdkCopies()", () => {
	let workDir = null;

	afterEach(() => {
		if (workDir) {
			fs.rmSync(workDir, { recursive: true, force: true });
			workDir = null;
		}
	});

	/** A function directory with copies of this repository's three source files and the given aws-xray-sdk-core directories. */
	function functionDir({ xrayDirs = ["aws-xray-sdk-core"], editProvider = (text) => text } = {}) {
		workDir = fs.mkdtempSync(path.join(os.tmpdir(), "cachedata-verify-tracer-tests-"));
		const dir = path.join(workDir, "function");
		const lib = path.join(dir, "node_modules", "@63klabs", "cache-data", "src", "lib");
		fs.mkdirSync(path.join(lib, "utils"), { recursive: true });
		fs.writeFileSync(path.join(lib, "utils", "TracingProvider.js"), editProvider(fs.readFileSync(path.join(REPOSITORY_ROOT, "src", "lib", "utils", "TracingProvider.js"), "utf8")));
		for (const file of ["dao-cache.js", "dao-endpoint.js"]) {
			fs.copyFileSync(path.join(REPOSITORY_ROOT, "src", "lib", file), path.join(lib, file));
		}
		for (const relative of xrayDirs) {
			fs.mkdirSync(path.join(dir, "node_modules", relative), { recursive: true });
		}
		return dir;
	}

	it("passes against this repository's source with one aws-xray-sdk-core", async () => {
		const { values, failure } = await checkFix({ functionDir: functionDir(), workDir: "", runProgram: null });
		expect(failure).toBeNull();
		expect(values).toEqual({ captureOperationMethods: 3, cacheCallSites: 2, endpointCallSites: 1, setSegmentCodeLines: 0, xraySdkCopies: 1, passed: true });
	});

	it("fails for a second aws-xray-sdk-core under the Tracer and names the count", async () => {
		const dir = functionDir({ xrayDirs: ["aws-xray-sdk-core", path.join("@aws-lambda-powertools", "tracer", "node_modules", "aws-xray-sdk-core")] });
		const { values, failure } = await checkFix({ functionDir: dir, workDir: "", runProgram: null });
		expect(values.xraySdkCopies).toBe(2);
		expect(failure).toContain("aws-xray-sdk-core copies in the deployment package 2 (expected 1)");
	});

	it("fails for a provider that calls setSegment( again", async () => {
		const dir = functionDir({ editProvider: (text) => text.replace("async captureOperation(name, fn) {", "async captureOperation(name, fn) {\n\t\tthis.setSegment(null);") });
		const { failure } = await checkFix({ functionDir: dir, workDir: "", runProgram: null });
		expect(failure).toContain("setSegment( code lines in TracingProvider.js 1 (expected 0)");
	});

	it("throws a clear error when an installed file is missing", async () => {
		const dir = functionDir();
		fs.rmSync(path.join(dir, "node_modules", "@63klabs", "cache-data", "src", "lib", "dao-endpoint.js"));
		await expect(checkFix({ functionDir: dir, workDir: "", runProgram: null })).rejects.toThrow("reading dao-endpoint.js from the installed package failed");
	});

	it("does not follow a symbolic link and counts 0 for a missing directory", async () => {
		const dir = functionDir({ xrayDirs: [] });
		fs.mkdirSync(path.join(workDir, "elsewhere", "aws-xray-sdk-core"), { recursive: true });
		fs.symlinkSync(path.join(workDir, "elsewhere", "aws-xray-sdk-core"), path.join(dir, "node_modules", "aws-xray-sdk-core"), "dir");
		expect(await countXraySdkCopies(path.join(dir, "node_modules"))).toBe(0);
		expect(await countXraySdkCopies(path.join(workDir, "missing"))).toBe(0);
	});
});

describe("TRACER_SUITE", () => {
	it("is a complete suite with Active tracing, the X-Ray policy, no alias and the Tracer as the version package", () => {
		expect(assertSuite(TRACER_SUITE)).toBe(TRACER_SUITE);
		expect(TRACER_SUITE.listAliases).toBe(false);
		expect(TRACER_SUITE.build.installPackages).toEqual(["@aws-lambda-powertools/tracer@^2"]);
		expect(TRACER_SUITE.build.forbiddenPackages).toEqual(["@aws-lambda-powertools/logger", "@aws-lambda-powertools/metrics"]);
		expect(TRACER_SUITE.build.versionPackage).toBe("@aws-lambda-powertools/tracer");
		expect(fs.existsSync(TRACER_SUITE.build.handlerSource)).toBe(true);
	});

	it("maps the build information to the Setup results values", () => {
		const setup = TRACER_SUITE.setupFromBuild({
			commit: "a1b2c3d", treeStatus: "", npmLs: "tree", packageVersion: "2.37.0",
			fix: { captureOperationMethods: 3, cacheCallSites: 2, endpointCallSites: 1, setSegmentCodeLines: 0, xraySdkCopies: 1, passed: true }
		}, resourceNames(RUN_ID));
		expect(setup).toEqual({
			commit: "a1b2c3d", treeStatus: "", captureOperationMethods: 3, cacheCallSites: 2, endpointCallSites: 1, setSegmentCodeLines: 0,
			xraySdkCopies: 1, fixPassed: true, tracerVersion: "2.37.0", npmLs: "tree", functionName: `cachedata-verify-tracer-${RUN_ID}`
		});
	});

	it("prints the plan for --dry-run and the usage for --help, with dependencies that throw when used", async () => {
		const out = [];
		const deps = {
			runProgram: async () => { throw new Error("runProgram was called"); },
			AwsCli: class { constructor() { throw new Error("AwsCli was constructed"); } },
			fs: new Proxy({}, { get: (_t, p) => { throw new Error(`fs.${String(p)} was used`); } }),
			confirm: async () => { throw new Error("confirm was called"); },
			now: () => Date.UTC(2026, 11, 22, 12, 0, 0),
			print: (text) => out.push(text),
			printError: (text) => out.push(text)
		};
		expect(await runLiveVerification(TRACER_SUITE, { argv: ["--dry-run", "--region", "us-east-1"], env: {}, deps })).toBe(0);
		expect(out.join("\n")).toContain("Tracer concurrency live-function verification");
		expect(out.join("\n")).toContain("Dry run: no AWS call, no network call and no file change was made.");
		expect(await runLiveVerification(TRACER_SUITE, { argv: ["--help"], env: {}, deps })).toBe(0);
		expect(out.join("\n")).toContain("Usage: node scripts/verify-tracer-concurrency.mjs [options]");
	});
});
