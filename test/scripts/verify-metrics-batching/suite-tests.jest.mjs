/**
 * Unit tests of the suite of the metrics batching verification
 * (scripts/lib/verify-metrics-batching/suite.mjs) and of the polling part of metrics.mjs.
 *
 * Every dependency is a fake: `aws` records its arguments, `runProgram` records the program it
 * is asked to run, `sleep` and `now` are a fake clock. No process is started, no AWS or
 * network call is made, and nothing waits. The one file system use is a temporary directory
 * made with mkdtempSync under os.tmpdir() and removed in afterEach.
 *
 * Spec: .kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written (Requirements 13.13, 13.21)
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, afterEach } from "@jest/globals";
import { COLDSTART_PAIR, METRIC_PAIRS, getCondition, metricKey } from "../../../scripts/lib/verify-metrics-batching/conditions.mjs";
import { expectedStatistics, pollConditionMetrics, sampleCountsMatch } from "../../../scripts/lib/verify-metrics-batching/metrics.mjs";
import { evaluateFixCheck } from "../../../scripts/lib/verify-metrics-batching/evaluators.mjs";
import {
	BATCHING_SUITE, FIX_CHECK_CHILD_SOURCE, FORBIDDEN_PACKAGES, HANDLER_SOURCE, QUERIES, afterCollect, checkFix, isComplete
} from "../../../scripts/lib/verify-metrics-batching/suite.mjs";
import { RUN_ID, passingM1, passingM4, serviceOf } from "./sample-data.mjs";

/** A fake clock: `sleep` moves `now` forward, and nothing really waits. */
function fakeClock() {
	let current = 0;
	return { now: () => current, sleep: async (ms) => { current += ms; } };
}

/** A fake AWS CLI that answers `cloudwatch get-metric-statistics` from a table, and records the calls. */
function fakeAws(pointsByKey, { afterCalls = 0 } = {}) {
	const calls = [];
	return {
		calls,
		async json(args) {
			calls.push(args);
			const metricName = args[args.indexOf("--metric-name") + 1];
			const dimensions = Object.fromEntries(args.slice(args.indexOf("--dimensions") + 1, args.indexOf("--start-time")).map((item) => {
				const [name, value] = item.split(",");
				return [name.replace("Name=", ""), value.replace("Value=", "")];
			}));
			const key = metricKey(dimensions.operation, metricName);
			// Before `afterCalls` calls, the metric is not there yet
			return { Datapoints: calls.length > afterCalls * 6 || afterCalls === 0 ? (pointsByKey[key] ?? []) : [] };
		}
	};
}

describe("sampleCountsMatch()", () => {
	it("is true when every SampleCount total equals the expectation", () => {
		const collected = passingM1();
		expect(sampleCountsMatch(expectedStatistics(collected), collected.metrics)).toBe(true);
	});
	it("is false when a count is one short, or a data point is missing", () => {
		const collected = passingM1();
		const expected = expectedStatistics(collected);
		const short = { ...collected.metrics, "endpoint-request/EndpointLatency": [{ SampleCount: 19, Sum: 1 }] };
		expect(sampleCountsMatch(expected, short)).toBe(false);
		expect(sampleCountsMatch(expected, {})).toBe(false);
	});
});

describe("pollConditionMetrics()", () => {
	it("reads the six pairs of M1 with the namespace, the service and the operation, and stops when the counts match", async () => {
		const collected = passingM1();
		const aws = fakeAws(collected.metrics);
		const clock = fakeClock();
		const result = await pollConditionMetrics({
			aws, cloudwatch: "operations", service: serviceOf("m1"), collected, startMs: Date.UTC(2026, 11, 20), sleep: clock.sleep, now: clock.now
		});
		expect(result.done).toBe(true);
		expect(result.timedOut).toBe(false);
		expect(aws.calls).toHaveLength(6);
		for (const args of aws.calls) {
			expect(args.slice(0, 2)).toEqual(["cloudwatch", "get-metric-statistics"]);
			expect(args[args.indexOf("--namespace") + 1]).toBe("CacheDataVerify");
			expect(args).toContain(`Name=service,Value=${serviceOf("m1")}`);
			expect(args.slice(args.indexOf("--statistics") + 1)).toEqual(["SampleCount", "Sum"]);
		}
		expect(Object.keys(result.metrics)).toEqual(METRIC_PAIRS.map(({ operation, metric }) => metricKey(operation, metric)));
	});
	it("polls again after a wait when the metrics have not arrived, and never sleeps for a fixed time", async () => {
		const collected = passingM1();
		const aws = fakeAws(collected.metrics, { afterCalls: 1 });
		const sleeps = [];
		const clock = fakeClock();
		const result = await pollConditionMetrics({
			aws, cloudwatch: "operations", service: serviceOf("m1"), collected, startMs: 0,
			sleep: async (ms) => { sleeps.push(ms); await clock.sleep(ms); }, now: clock.now
		});
		expect(result.done).toBe(true);
		expect(aws.calls).toHaveLength(12);
		expect(sleeps).toEqual([30000]);
	});
	it("stops at 10 minutes with timedOut when the counts never match", async () => {
		const collected = passingM1();
		const aws = fakeAws({});
		const clock = fakeClock();
		const result = await pollConditionMetrics({
			aws, cloudwatch: "operations", service: serviceOf("m1"), collected, startMs: 0, sleep: clock.sleep, now: clock.now
		});
		expect(result.done).toBe(false);
		expect(result.timedOut).toBe(true);
		expect(clock.now()).toBeLessThanOrEqual(600000);
	});
	it("reads only ColdStart with the Sum statistic for M4, until the Sum equals newEnvironments", async () => {
		const collected = passingM4();
		const aws = fakeAws({ [metricKey(COLDSTART_PAIR.operation, COLDSTART_PAIR.metric)]: [{ Sum: 3, SampleCount: 3 }] });
		const clock = fakeClock();
		const result = await pollConditionMetrics({
			aws, cloudwatch: "coldstart", service: serviceOf("m4"), collected, startMs: 0, sleep: clock.sleep, now: clock.now
		});
		expect(result.done).toBe(true);
		expect(aws.calls).toHaveLength(1);
		expect(aws.calls[0]).toContain("Name=operation,Value=lambda-init");
		expect(aws.calls[0].slice(aws.calls[0].indexOf("--statistics") + 1)).toEqual(["Sum"]);
	});
	it("makes no call for a condition that reads no metric", async () => {
		const aws = fakeAws({});
		const result = await pollConditionMetrics({ aws, cloudwatch: null, service: serviceOf("m5"), collected: {}, startMs: 0 });
		expect(result).toEqual({ metrics: {}, done: true, timedOut: false });
		expect(aws.calls).toEqual([]);
	});
	it("stops after one read when the run is interrupted", async () => {
		const aws = fakeAws({});
		const clock = fakeClock();
		const result = await pollConditionMetrics({
			aws, cloudwatch: "operations", service: serviceOf("m1"), collected: passingM1(), startMs: 0,
			sleep: clock.sleep, now: clock.now, isInterrupted: () => true
		});
		expect(result.done).toBe(true);
		expect(aws.calls).toHaveLength(6);
	});
});

describe("isComplete()", () => {
	it("is true for logs that hold the START and REPORT line of every response", () => {
		const collected = passingM1();
		expect(isComplete({ streams: collected.streams, queries: collected.queries, responses: collected.responses })).toBe(true);
	});
	it("is false when a response has no REPORT line yet", () => {
		const collected = passingM1();
		const streams = collected.streams.map((stream) => ({ ...stream, events: stream.events.filter((event) => !event.message.startsWith("REPORT RequestId: m1-request-4")) }));
		expect(isComplete({ streams, queries: collected.queries, responses: collected.responses })).toBe(false);
	});
	it("ignores responses that are errors, because they have no request id to find", () => {
		const collected = passingM1();
		expect(isComplete({ streams: collected.streams, queries: collected.queries, responses: [...collected.responses, { error: "x" }] })).toBe(true);
	});
	it("for M4 also needs the rows of Query A to equal the new environments of Query B", () => {
		const collected = passingM4();
		expect(isComplete({ streams: collected.streams, queries: collected.queries, responses: collected.responses })).toBe(true);
		const fewer = { ...collected.queries, A: collected.queries.A.slice(1) };
		expect(isComplete({ streams: collected.streams, queries: fewer, responses: collected.responses })).toBe(false);
	});
	it("for M4 does not count a Query A row of a stream that holds none of the condition's invocations", () => {
		const stray = "2026/12/20/[$LATEST]stray00000000000000000000000000";
		const collected = passingM4((spec) => { spec.streams.push({ name: stray, init: [], invocations: [] }); });
		const extra = { ...collected.queries, A: [...collected.queries.A, { "@logStream": stray, operation: "lambda-init", ColdStart: "1" }] };
		expect(isComplete({ streams: collected.streams, queries: extra, responses: collected.responses })).toBe(true);
	});
});

describe("afterCollect()", () => {
	function context(aws, overrides = {}) {
		const clock = fakeClock();
		const logs = [];
		return { ctx: { aws, runId: RUN_ID, log: (text) => logs.push(text), isInterrupted: () => false, sleep: clock.sleep, now: clock.now, ...overrides }, logs };
	}
	it("sets the service name of the condition and the metrics for M1", async () => {
		const collected = passingM1();
		delete collected.service;
		delete collected.metrics;
		const aws = fakeAws(passingM1().metrics);
		const { ctx } = context(aws);
		await afterCollect(ctx, getCondition("M1"), collected, 0);
		expect(collected.service).toBe(serviceOf("m1"));
		expect(Object.keys(collected.metrics)).toEqual(METRIC_PAIRS.map(({ operation, metric }) => metricKey(operation, metric)));
	});
	it("sets only the service name for M5 and M6, and makes no call", async () => {
		const aws = fakeAws({});
		const { ctx } = context(aws);
		const collected = {};
		await afterCollect(ctx, getCondition("M6"), collected, 0);
		expect(collected).toEqual({ service: serviceOf("m6") });
		expect(aws.calls).toEqual([]);
	});
	it("sets the service name and reads no metric after an interrupt", async () => {
		const aws = fakeAws({});
		const { ctx } = context(aws, { isInterrupted: () => true });
		const collected = {};
		await afterCollect(ctx, getCondition("M1"), collected, 0);
		expect(collected).toEqual({ service: serviceOf("m1") });
		expect(aws.calls).toEqual([]);
	});
	it("logs that the metrics did not arrive when polling times out", async () => {
		const aws = fakeAws({});
		const { ctx, logs } = context(aws);
		const collected = passingM1();
		await afterCollect(ctx, getCondition("M1"), collected, 0);
		expect(logs.join("\n")).toContain("did not show the expected values in 10 minutes");
	});
});

describe("checkFix()", () => {
	let tempDir;
	afterEach(() => {
		if (tempDir) {
			fs.rmSync(tempDir, { recursive: true, force: true });
			tempDir = undefined;
		}
	});
	function installedPackage(helperText) {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "batching-suite-test-"));
		const helperDir = path.join(tempDir, "node_modules", "@63klabs", "cache-data", "src", "lib", "utils");
		fs.mkdirSync(helperDir, { recursive: true });
		fs.writeFileSync(path.join(helperDir, "MetricsHelper.js"), helperText);
		return tempDir;
	}
	const PASSING_CHILD = { active: true, steps: [1, 0, 0, 0, 1], finalDoc: { operation: "endpoint-request", EndpointLatency: [2, 3], EndpointError: 1 } };
	const fakeRun = (child, calls = []) => async (file, args, options) => {
		calls.push({ file, args, options });
		return { stdout: `noise\nFIXCHECK ${JSON.stringify(child)}\n`, stderr: "" };
	};
	it("passes for a package with one NAMESPACE_MAX_LENGTH = 255 line and a child that saw 1,0,0,0,1", async () => {
		const functionDir = installedPackage("const NAMESPACE_MAX_LENGTH = 255;\n");
		const calls = [];
		const result = await checkFix({ functionDir, workDir: functionDir, runProgram: fakeRun(PASSING_CHILD, calls) });
		expect(result.failure).toBeNull();
		expect(result.values).toEqual({ namespaceLineCount: 1, documentsPerStep: "1,0,0,0,1", active: true, passed: true });
		expect(calls).toHaveLength(1);
		expect(calls[0].file).toBe(process.execPath);
		expect(calls[0].args).toEqual(["fix-check.cjs"]);
		expect(calls[0].options.cwd).toBe(functionDir);
		expect(calls[0].options.timeoutMs).toBe(30000);
		expect(fs.readFileSync(path.join(functionDir, "fix-check.cjs"), "utf8")).toBe(fs.readFileSync(FIX_CHECK_CHILD_SOURCE, "utf8"));
	});
	it("removes the Powertools switches from the environment of the child", async () => {
		const functionDir = installedPackage("const NAMESPACE_MAX_LENGTH = 255;\n");
		const saved = { ...process.env };
		process.env.POWERTOOLS_DEV = "true";
		process.env.POWERTOOLS_METRICS_DISABLED = "true";
		process.env.AWS_LAMBDA_MAX_CONCURRENCY = "2";
		try {
			const calls = [];
			await checkFix({ functionDir, workDir: functionDir, runProgram: fakeRun(PASSING_CHILD, calls) });
			for (const name of ["POWERTOOLS_DEV", "POWERTOOLS_METRICS_DISABLED", "AWS_LAMBDA_MAX_CONCURRENCY"]) {
				expect(Object.keys(calls[0].options.env)).not.toContain(name);
			}
		} finally {
			for (const name of ["POWERTOOLS_DEV", "POWERTOOLS_METRICS_DISABLED", "AWS_LAMBDA_MAX_CONCURRENCY"]) {
				if (saved[name] === undefined) {
					delete process.env[name];
				} else {
					process.env[name] = saved[name];
				}
			}
		}
	});
	it("fails with the document counts when the package writes two documents during the last two records", async () => {
		const functionDir = installedPackage("const NAMESPACE_MAX_LENGTH = 255;\n");
		const result = await checkFix({ functionDir, workDir: functionDir, runProgram: fakeRun({ active: true, steps: [1, 0, 1, 1, 0], finalDoc: null }) });
		expect(result.failure).toBe("The package does not hold the batching fix: documents per step 1,0,1,1,0 (expected 1,0,0,0,1)");
		expect(result.values.passed).toBe(false);
	});
	it("fails when the text check finds no NAMESPACE_MAX_LENGTH = 255 line", async () => {
		const functionDir = installedPackage("const OTHER = 1;\n");
		const result = await checkFix({ functionDir, workDir: functionDir, runProgram: fakeRun(PASSING_CHILD) });
		expect(result.failure).toContain("NAMESPACE_MAX_LENGTH = 255 is on 0 line(s)");
	});
	it("fails, and does not throw, when the child cannot run or prints nothing usable", async () => {
		const functionDir = installedPackage("const NAMESPACE_MAX_LENGTH = 255;\n");
		const crashing = await checkFix({ functionDir, workDir: functionDir, runProgram: async () => { throw new Error("node: timed out"); } });
		expect(crashing.failure).toContain("the behavior check printed no usable FIXCHECK result");
		const silent = await checkFix({ functionDir, workDir: functionDir, runProgram: async () => ({ stdout: "", stderr: "" }) });
		expect(silent.failure).toContain("printed no usable FIXCHECK result");
	});
	it("throws when the installed MetricsHelper.js cannot be read", async () => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "batching-suite-test-"));
		await expect(checkFix({ functionDir: tempDir, workDir: tempDir, runProgram: fakeRun(PASSING_CHILD) })).rejects.toThrow("reading MetricsHelper.js from the installed package failed");
	});
	it("agrees with evaluateFixCheck() on the values it returns", async () => {
		const functionDir = installedPackage("const NAMESPACE_MAX_LENGTH = 255;\n");
		const { values } = await checkFix({ functionDir, workDir: functionDir, runProgram: fakeRun(PASSING_CHILD) });
		expect(evaluateFixCheck({ namespaceLineCount: values.namespaceLineCount, child: PASSING_CHILD }).values.documentsPerStep).toBe(values.documentsPerStep);
	});
});

describe("BATCHING_SUITE", () => {
	it("installs the Powertools metrics package and forbids the logger, the tracer and the X-Ray SDK", () => {
		expect(BATCHING_SUITE.build.installPackages).toEqual(["@aws-lambda-powertools/metrics@^2"]);
		expect(BATCHING_SUITE.build.forbiddenPackages).toEqual([...FORBIDDEN_PACKAGES]);
		expect(FORBIDDEN_PACKAGES).toEqual(["@aws-lambda-powertools/logger", "@aws-lambda-powertools/tracer", "aws-xray-sdk-core"]);
		expect(BATCHING_SUITE.build.functionPackageName).toBe("cachedata-verify-metrics-function");
		expect(BATCHING_SUITE.build.handlerSource).toBe(HANDLER_SOURCE);
	});
	it("defines the queries A, B, D, R and W, and every condition's queries exist", () => {
		expect(Object.keys(QUERIES)).toEqual(["A", "B", "D", "R", "W"]);
		for (const id of ["M1", "M2", "M3", "M4", "M5", "M6"]) {
			for (const name of BATCHING_SUITE.queryNames(id)) {
				expect(BATCHING_SUITE.queries[name]).toBeDefined();
			}
		}
	});
	it("builds the Setup results values from the build and the names", () => {
		const names = BATCHING_SUITE.resourceNames(RUN_ID);
		const values = BATCHING_SUITE.setupFromBuild({
			commit: "a63cee3", treeStatus: "", npmLs: "tree", metricsVersion: "2.5.0",
			fix: { namespaceLineCount: 1, documentsPerStep: "1,0,0,0,1", active: true, passed: true }
		}, names);
		expect(values).toEqual({
			commit: "a63cee3",
			treeStatus: "",
			namespaceLines: 1,
			fixDocumentsPerStep: "1,0,0,0,1",
			fixPassed: true,
			metricsVersion: "2.5.0",
			npmLs: "tree",
			functionName: names.functionName
		});
	});
	it("holds a handler that logs only VERIFY_RUN and the flush mode from the environment", () => {
		const source = fs.readFileSync(HANDLER_SOURCE, "utf8");
		const variables = [...source.matchAll(/process\.env\.([A-Z_]+)/g)].map((match) => match[1]);
		expect(new Set(variables)).toEqual(new Set(["VERIFY_CACHE_NAME", "VERIFY_FLUSH", "VERIFY_RUN", "AWS_LAMBDA_INITIALIZATION_TYPE", "VERIFY_ENDPOINT_URI", "VERIFY_ERROR_URI"]));
		expect(source).not.toMatch(/console\.log\([^)]*event/);
	});
});
