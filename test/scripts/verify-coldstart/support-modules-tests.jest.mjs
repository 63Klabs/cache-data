/**
 * Unit tests of the pure support modules of scripts/lib/verify-coldstart:
 * options, plan, poll, zip, log-analysis and conditions.
 *
 * No process is started and no AWS or network call is made. Time is a fake clock.
 *
 * Spec: .kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on (Requirements 12.14, 12.15, 12.17, 12.20)
 */

import { describe, it, expect } from "@jest/globals";
import { inflateRawSync } from "node:zlib";
import { CONDITIONS, buildEnvironment, getCondition, selectConditions } from "../../../scripts/lib/verify-coldstart/conditions.mjs";
import { analyzeStream, countFromRows, countLines, initLinesText, isSettled, parseEmfLine, parseInsightsResults } from "../../../scripts/lib/verify-coldstart/log-analysis.mjs";
import { generateRunId, isValidRunId, parseArgs, resourceNames } from "../../../scripts/lib/verify-coldstart/options.mjs";
import { renderCleanupPlan, renderPlan } from "../../../scripts/lib/verify-coldstart/plan.mjs";
import { pollUntil, retryWhile } from "../../../scripts/lib/verify-coldstart/poll.mjs";
import { crc32, createZip } from "../../../scripts/lib/verify-coldstart/zip.mjs";
import { emfLine, makeStream } from "./sample-data.mjs";

describe("options.parseArgs", () => {
	it("returns the defaults for no arguments", () => {
		const parsed = parseArgs([]);
		expect(parsed.ok).toBe(true);
		expect(parsed.options).toMatchObject({ dryRun: false, yes: false, withC6: false, region: null, profile: null, runtime: "nodejs22.x", arch: "x86_64", out: "./.verify-output", cleanup: null });
	});

	it("reads every option, in both the spaced and the equals form", () => {
		const parsed = parseArgs(["--region", "eu-west-1", "--profile=test-stage", "--runtime", "nodejs24.x", "--arch=arm64", "--with-c6", "--out", "/tmp/example-out", "--yes", "--dry-run"]);
		expect(parsed.ok).toBe(true);
		expect(parsed.options).toMatchObject({ region: "eu-west-1", profile: "test-stage", runtime: "nodejs24.x", arch: "arm64", withC6: true, out: "/tmp/example-out", yes: true, dryRun: true });
	});

	it.each([
		[["--bogus"], "Unknown option"],
		[["extra"], "Unexpected argument"],
		[["--runtime", "nodejs18.x"], "--runtime must be one of"],
		[["--arch", "mips"], "--arch must be one of"],
		[["--region", "not a region"], "not a valid AWS Region"],
		[["--region"], "needs a value"],
		[["--out", "--yes"], "needs a value"],
		[["--yes=1"], "takes no value"],
		[["--cleanup", "ABCDEFGH"], "8 lowercase hexadecimal"],
		[["--cleanup", "3fa9c01b", "--with-c6"], "cannot be combined"]
	])("rejects %j", (argv, message) => {
		const parsed = parseArgs(argv);
		expect(parsed.ok).toBe(false);
		expect(parsed.error).toContain(message);
	});

	it("accepts a valid run id for --cleanup", () => {
		expect(parseArgs(["--cleanup", "3fa9c01b"]).options.cleanup).toBe("3fa9c01b");
	});

	it("reads the Region from the environment only when it looks like a Region", () => {
		expect(parseArgs([], { AWS_REGION: "us-west-2" }).regionFromEnv).toBe("us-west-2");
		expect(parseArgs([], { AWS_REGION: "oops", AWS_DEFAULT_REGION: "ap-southeast-2" }).regionFromEnv).toBe("ap-southeast-2");
		expect(parseArgs([], {}).regionFromEnv).toBeNull();
	});
});

describe("options run ids and names", () => {
	it("generates 8 lowercase hexadecimal characters from the random source", () => {
		expect(generateRunId(() => Buffer.from([0x3f, 0xa9, 0xc0, 0x1b]))).toBe("3fa9c01b");
		expect(isValidRunId(generateRunId())).toBe(true);
	});

	it.each(["", "3FA9C01B", "3fa9c01", "3fa9c01bb", "3fa9c01g", "../etc/x"])("rejects the run id %j", (value) => {
		expect(isValidRunId(value)).toBe(false);
		expect(() => resourceNames(value)).toThrow("Invalid run id");
	});

	it("names every resource with the coldstart-verify- prefix and does not tag it", () => {
		expect(resourceNames("3fa9c01b")).toEqual({
			role: "coldstart-verify-3fa9c01b",
			functionName: "coldstart-verify-3fa9c01b",
			logGroup: "/aws/lambda/coldstart-verify-3fa9c01b",
			alias: "verify-pc"
		});
	});
});

describe("conditions", () => {
	it("defines C1 to C5 as required and C6 as optional", () => {
		expect(CONDITIONS.map((c) => [c.id, c.required])).toEqual([["C1", true], ["C2", true], ["C3", true], ["C4", true], ["C5", true], ["C6", false]]);
	});

	it("selects C6 only with --with-c6", () => {
		expect(selectConditions({ withC6: false }).map((c) => c.id)).toEqual(["C1", "C2", "C3", "C4", "C5"]);
		expect(selectConditions({ withC6: true }).map((c) => c.id)).toContain("C6");
	});

	it("builds the full environment of C4 and C5 as in VERIFICATION.md", () => {
		expect(buildEnvironment(getCondition("C4"))).toEqual({
			CACHE_DATA_POWERTOOLS: "true",
			CACHE_DATA_POWERTOOLS_METRICS: "false",
			VERIFY_MODE: "none",
			POWERTOOLS_SERVICE_NAME: "coldstart-verify",
			POWERTOOLS_METRICS_NAMESPACE: "CacheDataVerify",
			VERIFY_RUN: "c4"
		});
		const c5 = buildEnvironment(getCondition("C5"));
		expect(Object.keys(c5).filter((key) => key.startsWith("CACHE_DATA_POWERTOOLS"))).toEqual([]);
	});

	it("runs C3 as three parallel invocations that hold the environment for 5 seconds", () => {
		expect(getCondition("C3")).toMatchObject({ invocations: 3, mode: "parallel", payload: { delayMs: 5000 } });
	});

	it("throws for an unknown condition", () => {
		expect(() => getCondition("C7")).toThrow("Unknown condition");
	});
});

describe("plan", () => {
	const options = parseArgs(["--region", "us-east-1"]).options;
	const withC6 = parseArgs(["--with-c6", "--arch", "arm64"]).options;

	it("names the resources and marks the account as unresolved in a dry run", () => {
		const text = renderPlan({ options, runId: "3fa9c01b", region: "us-east-1", identity: null, reportPath: ".verify-output/3fa9c01b/report.md" });
		expect(text).toContain("coldstart-verify-3fa9c01b");
		expect(text).toContain("/aws/lambda/coldstart-verify-3fa9c01b");
		expect(text).toContain("<resolved at run time>");
		expect(text).toContain("us-east-1");
		expect(text).toContain("C5");
		expect(text).toContain("C6 is not run");
		expect(text).toContain(".verify-output/3fa9c01b/report.md");
		expect(text).not.toContain("created-by");
		expect(text).not.toContain("coldstart-verify-run");
	});

	it("shows the account id, the caller and the C6 resources when they are known", () => {
		const text = renderPlan({ options: withC6, runId: "3fa9c01b", region: "eu-west-1", identity: { account: "123456789012", arn: "arn:aws:iam::123456789012:user/example" }, reportPath: "r.md" });
		expect(text).toContain("123456789012");
		expect(text).toContain("arn:aws:iam::123456789012:user/example");
		expect(text).toContain("provisioned concurrency");
		expect(text).toContain("arm64");
		expect(text).not.toContain("C6 is not run");
	});

	it("describes the cleanup of one run by exact name, with no tag rule", () => {
		const text = renderCleanupPlan({ runId: "3fa9c01b", region: null, identity: null });
		expect(text).toContain("coldstart-verify-3fa9c01b");
		expect(text).toContain("/aws/lambda/coldstart-verify-3fa9c01b");
		expect(text).toContain("exact names");
		expect(text).not.toMatch(/tag(?!ged)/i);
	});
});

describe("poll", () => {
	const makeClock = () => {
		const clock = { time: 0, sleeps: [] };
		clock.now = () => clock.time;
		clock.sleep = async (ms) => {
			clock.sleeps.push(ms);
			clock.time += ms;
		};
		return clock;
	};

	it("stops at the first value that isDone accepts", async () => {
		const clock = makeClock();
		let calls = 0;
		const result = await pollUntil({ fn: async () => ++calls, isDone: (value) => value === 3, intervalMs: 1000, timeoutMs: 60000, sleep: clock.sleep, now: clock.now });
		expect(result).toEqual({ value: 3, done: true, timedOut: false, polls: 3 });
		expect(clock.sleeps).toEqual([1000, 1000]);
	});

	it("passes the previous value to isDone", async () => {
		const clock = makeClock();
		const seen = [];
		await pollUntil({ fn: async () => "same", isDone: (value, previous) => { seen.push(previous); return previous === value; }, intervalMs: 10, timeoutMs: 1000, sleep: clock.sleep, now: clock.now });
		expect(seen).toEqual([undefined, "same"]);
	});

	it("reports a timeout with the last value and does not wait past the limit", async () => {
		const clock = makeClock();
		const result = await pollUntil({ fn: async () => "pending", isDone: () => false, intervalMs: 1000, timeoutMs: 3500, sleep: clock.sleep, now: clock.now });
		expect(result.timedOut).toBe(true);
		expect(result.value).toBe("pending");
		expect(clock.time).toBeLessThanOrEqual(3500);
	});

	it("retries while shouldRetry accepts the error, then returns the value", async () => {
		const clock = makeClock();
		let calls = 0;
		const value = await retryWhile({
			fn: async () => {
				if (++calls < 3) {
					throw new Error("cannot be assumed");
				}
				return "created";
			},
			shouldRetry: (error) => /cannot be assumed/.test(error.message),
			intervalMs: 5000,
			timeoutMs: 60000,
			sleep: clock.sleep,
			now: clock.now
		});
		expect(value).toBe("created");
		expect(calls).toBe(3);
		expect(clock.time).toBe(10000);
	});

	it("throws at once for an error that is not retryable", async () => {
		const clock = makeClock();
		let calls = 0;
		await expect(retryWhile({ fn: async () => { calls++; throw new Error("AccessDenied"); }, shouldRetry: () => false, intervalMs: 5000, timeoutMs: 60000, sleep: clock.sleep, now: clock.now })).rejects.toThrow("AccessDenied");
		expect(calls).toBe(1);
	});

	it("gives up with the last error when the retry window of 60 seconds passes", async () => {
		const clock = makeClock();
		let calls = 0;
		await expect(retryWhile({ fn: async () => { calls++; throw new Error("cannot be assumed"); }, shouldRetry: () => true, intervalMs: 5000, timeoutMs: 60000, sleep: clock.sleep, now: clock.now })).rejects.toThrow("cannot be assumed");
		expect(calls).toBe(13);
		expect(clock.time).toBe(60000);
	});
});

/** Read a zip written by createZip(), without a zip library. */
function readZip(buffer) {
	const endOffset = buffer.length - 22;
	expect(buffer.readUInt32LE(endOffset)).toBe(0x06054b50);
	const count = buffer.readUInt16LE(endOffset + 10);
	let cursor = buffer.readUInt32LE(endOffset + 16);
	const files = {};
	for (let i = 0; i < count; i++) {
		expect(buffer.readUInt32LE(cursor)).toBe(0x02014b50);
		const method = buffer.readUInt16LE(cursor + 10);
		const crc = buffer.readUInt32LE(cursor + 16);
		const compressedSize = buffer.readUInt32LE(cursor + 20);
		const size = buffer.readUInt32LE(cursor + 24);
		const nameLength = buffer.readUInt16LE(cursor + 28);
		const mode = buffer.readUInt32LE(cursor + 38) >>> 16;
		const localOffset = buffer.readUInt32LE(cursor + 42);
		const name = buffer.toString("utf8", cursor + 46, cursor + 46 + nameLength);
		const localNameLength = buffer.readUInt16LE(localOffset + 26);
		const bodyStart = localOffset + 30 + localNameLength;
		const body = buffer.subarray(bodyStart, bodyStart + compressedSize);
		const data = method === 8 ? inflateRawSync(body) : body;
		expect(data.length).toBe(size);
		expect(crc32(data)).toBe(crc);
		files[name] = { data, mode };
		cursor += 46 + nameLength;
	}
	return files;
}

describe("zip", () => {
	it("computes the standard CRC-32", () => {
		expect(crc32(Buffer.from("123456789"))).toBe(0xcbf43926);
	});

	it("round-trips files, keeps the mode, and compresses repeated text", () => {
		const big = Buffer.from("a".repeat(5000));
		const zip = createZip([
			{ name: "index.js", data: Buffer.from("exports.handler = async () => 1;\n") },
			{ name: "node_modules/pkg/bin.js", data: Buffer.from("#!/usr/bin/env node\n"), mode: 0o100755 },
			{ name: "node_modules/pkg/big.txt", data: big }
		]);
		const files = readZip(zip);
		expect(Object.keys(files)).toEqual(["index.js", "node_modules/pkg/bin.js", "node_modules/pkg/big.txt"]);
		expect(files["index.js"].data.toString()).toBe("exports.handler = async () => 1;\n");
		expect(files["index.js"].mode).toBe(0o100644);
		expect(files["node_modules/pkg/bin.js"].mode).toBe(0o100755);
		expect(files["node_modules/pkg/big.txt"].data.equals(big)).toBe(true);
		expect(zip.length).toBeLessThan(big.length);
	});

	it("handles an empty file and an empty archive", () => {
		expect(readZip(createZip([{ name: "empty.txt", data: Buffer.alloc(0) }]))["empty.txt"].data.length).toBe(0);
		expect(readZip(createZip([]))).toEqual({});
	});

	it.each(["../escape.js", "/abs.js", "", "a/../b.js"])("rejects the entry name %j", (name) => {
		expect(() => createZip([{ name, data: Buffer.from("x") }])).toThrow("Unsafe zip entry name");
	});
});

describe("log-analysis", () => {
	it("parses an EMF line and ignores other lines", () => {
		expect(parseEmfLine(emfLine()).ColdStart).toBe(1);
		expect(parseEmfLine("{\"no\":\"aws key\"}")).toBeNull();
		expect(parseEmfLine("START RequestId: abc")).toBeNull();
		expect(parseEmfLine("{broken")).toBeNull();
		expect(parseEmfLine(undefined)).toBeNull();
	});

	it("analyzes a stream: Init lines, START, EMF lines, request ids and REPORT lines", () => {
		const analysis = analyzeStream(makeStream("s1", { requestIds: ["req-1", "req-2"] }));
		expect(analysis.initStartIndex).toBe(0);
		expect(analysis.startUpLines).toEqual([{ index: 1, tracer: "none", logger: "off", metrics: "on" }]);
		expect(analysis.coldStartLines.map((line) => line.index)).toEqual([2]);
		expect(analysis.startIndex).toBe(3);
		expect(analysis.requestIds).toEqual(["req-1", "req-2"]);
		expect(analysis.reportCount).toBe(2);
		expect(analysis.powertoolsLineIndexes).toEqual([1]);
	});

	it("reports -1 when INIT_START and START are absent", () => {
		const analysis = analyzeStream({ name: "s", events: [{ timestamp: 1, message: "hello" }] });
		expect(analysis.initStartIndex).toBe(-1);
		expect(analysis.startIndex).toBe(-1);
	});

	it("returns the Init lines through the first START", () => {
		const text = initLinesText(makeStream("s1", { requestIds: ["req-1"] }));
		const lines = text.split("\n");
		expect(lines[0]).toContain("INIT_START");
		expect(lines[lines.length - 1]).toContain("START RequestId: req-1");
	});

	it("turns Insights results into row objects without @ptr", () => {
		expect(parseInsightsResults({ results: [[{ field: "operation", value: "lambda-init" }, { field: "@ptr", value: "x" }]] })).toEqual([{ operation: "lambda-init" }]);
		expect(parseInsightsResults(null)).toEqual([]);
	});

	it("counts lines like grep -c", () => {
		expect(countLines("a\nmarkWarm here\nlambda-init\nlambda-init again", "lambda-init")).toBe(2);
		expect(countLines("nothing", "markWarm")).toBe(0);
	});

	it("reads counts from Insights rows, zero when there is no row", () => {
		expect(countFromRows([{ newEnvironments: "3" }], "newEnvironments")).toBe(3);
		expect(countFromRows([], "newEnvironments")).toBe(0);
		expect(countFromRows([{ other: "1" }], "newEnvironments")).toBe(0);
	});

	it("is settled only when streams and Insights both hold a REPORT line per invocation", () => {
		const streams = [makeStream("s1", { requestIds: ["req-1", "req-2"] })];
		expect(isSettled({ streams, queries: { R: [{ reports: "2" }] } }, 2)).toBe(true);
		expect(isSettled({ streams, queries: { R: [{ reports: "1" }] } }, 2)).toBe(false);
		expect(isSettled({ streams, queries: { R: [{ reports: "2" }] } }, 3)).toBe(false);
		expect(isSettled({ streams: [], queries: { R: [] } }, 1)).toBe(false);
	});
});
