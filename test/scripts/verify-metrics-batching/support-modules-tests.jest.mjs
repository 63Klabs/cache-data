/**
 * Unit and property tests of the support modules of scripts/lib/verify-metrics-batching/:
 * conditions, options, invocations, plan, metrics and report.
 *
 * Pure modules. No process is started and no AWS or network call is made. The only file
 * the tests read is VERIFICATION.md, to compare the modules with it (Requirement 13.20).
 *
 * Spec: .kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written (Requirements 13.4, 13.6, 13.12.1, 13.14, 13.18 to 13.20)
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "@jest/globals";
import fc from "fast-check";
import {
	CONDITIONS, ENDPOINT_URI, METRIC_PAIRS, NAMESPACE, buildEnvironment, getCondition, metricKey, queryNames, selectConditions
} from "../../../scripts/lib/verify-metrics-batching/conditions.mjs";
import {
	evaluateM1, evaluateM2, evaluateM3, evaluateM4, evaluateM5, evaluateM6
} from "../../../scripts/lib/verify-metrics-batching/evaluators.mjs";
import {
	addCounts, attributeInvocations, expectedCounts, groupByStream, rowsInStreams, selectConditionStreams, summarizeDocs, usableResponses
} from "../../../scripts/lib/verify-metrics-batching/invocations.mjs";
import {
	expectedStatistics, metricValues, statisticsMismatches, summarizeDatapoints
} from "../../../scripts/lib/verify-metrics-batching/metrics.mjs";
import {
	USAGE, cacheName, errorUri, generateRunId, isValidRunId, parseArgs, resourceNames, serviceName
} from "../../../scripts/lib/verify-metrics-batching/options.mjs";
import { UNRESOLVED, TITLE, renderCleanupPlan, renderPlan } from "../../../scripts/lib/verify-metrics-batching/plan.mjs";
import {
	SETUP_LABELS, rawBlocks, redact, renderReport, setupResultsBlock, summaryRows
} from "../../../scripts/lib/verify-metrics-batching/report.mjs";
import {
	RUN_ID, makeRecord, makeResponse, passingM1, passingM2, passingM3, passingM4, passingM5, passingM6, renderStream
} from "./sample-data.mjs";

const VERIFICATION = fs.readFileSync(
	fileURLToPath(new URL("../../../.kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/VERIFICATION.md", import.meta.url)),
	"utf8"
);

const ACCOUNT_ID = "123456789012";
const HEX = [..."0123456789abcdef"];
const runIdArbitrary = fc.array(fc.constantFrom(...HEX), { minLength: 8, maxLength: 8 }).map((chars) => chars.join(""));

/** The text of a `## ` section of VERIFICATION.md, from its heading to the next `## ` heading. */
function sectionOf(heading) {
	const start = VERIFICATION.indexOf(`\n## ${heading}\n`);
	expect(start).toBeGreaterThan(-1);
	const next = VERIFICATION.indexOf("\n## ", start + 1);
	return VERIFICATION.slice(start, next === -1 ? undefined : next);
}

/** GitHub's anchor for a heading text. */
const slugOf = (title) => title.toLowerCase().replace(/[^a-z0-9 _-]/g, "").replace(/ /g, "-");

const EVALUATE = { M1: evaluateM1, M2: evaluateM2, M3: evaluateM3, M4: evaluateM4, M5: evaluateM5, M6: evaluateM6 };
const PASSING = { M1: passingM1, M2: passingM2, M3: passingM3, M4: passingM4, M5: passingM5, M6: passingM6 };

describe("conditions", () => {
	it("defines M1 to M6, all required", () => {
		expect(CONDITIONS.map((condition) => condition.id)).toEqual(["M1", "M2", "M3", "M4", "M5", "M6"]);
		expect(CONDITIONS.every((condition) => condition.required === true)).toBe(true);
		expect(selectConditions({}).map((condition) => condition.id)).toEqual(["M1", "M2", "M3", "M4", "M5", "M6"]);
	});

	it("finds a condition by id and rejects an unknown id", () => {
		expect(getCondition("M4").mode).toBe("parallel");
		expect(getCondition("M1").mode).toBe("sequential");
		expect(() => getCondition("M7")).toThrow("Unknown condition: M7");
		expect(queryNames("M5")).toEqual(["D", "R"]);
		expect(queryNames("M4")).toEqual(["A", "B", "R", "W"]);
		expect(() => queryNames("C1")).toThrow("Unknown condition");
	});

	it("has the headings and anchors of VERIFICATION.md", () => {
		for (const condition of CONDITIONS) {
			expect(VERIFICATION).toContain(`\n## ${condition.title}\n`);
			expect(condition.anchor).toBe(slugOf(condition.title));
		}
	});

	it.each(CONDITIONS.map((condition) => [condition.id, condition]))("%s: variables, invocation plan and pass rule match VERIFICATION.md", (id, condition) => {
		const section = sectionOf(condition.title);
		for (const [name, value] of Object.entries(condition.env)) {
			expect(section).toContain(`| \`${name}\` | \`${value}\` |`);
		}
		const plan = condition.mode === "parallel" ? `${condition.invocations} invocations at the same time` : `${condition.invocations} invocations, one after another`;
		expect(section).toContain(`**Invocation plan:** ${plan}`);
		expect(section).toContain(JSON.stringify(condition.payload));
		expect(section).toContain(JSON.stringify(condition.expectedState));
		const passLine = /\*\*Pass when:\*\*([^\n]*)/.exec(section)[1];
		// The list of check ids ends at the first "`." and later sentences may name a check again
		const passWhen = passLine.slice(0, passLine.indexOf("`.") + 1);
		const documented = [...passWhen.matchAll(/`([a-z-]+)`/g)].map((match) => match[1]);
		const evaluated = EVALUATE[id](PASSING[id]()).checks.map((item) => item.id);
		expect(documented).toEqual(evaluated);
	});

	it("builds every Lambda variable of a condition, with the run id and the condition id in the service name", () => {
		const environment = buildEnvironment(getCondition("M1"), { runId: RUN_ID });
		expect(environment).toEqual({
			CACHE_DATA_POWERTOOLS_METRICS: "true",
			VERIFY_FLUSH: "always",
			POWERTOOLS_SERVICE_NAME: `cachedata-verify-metrics-${RUN_ID}-m1`,
			POWERTOOLS_METRICS_NAMESPACE: "CacheDataVerify",
			VERIFY_RUN: "m1",
			VERIFY_CACHE_NAME: `cachedata-verify-metrics-${RUN_ID}-cache`,
			VERIFY_ENDPOINT_URI: "https://checkip.amazonaws.com/",
			VERIFY_ERROR_URI: `https://s3.amazonaws.com/cachedata-verify-metrics-${RUN_ID}-cache/verify-missing`
		});
		expect(NAMESPACE).toBe("CacheDataVerify");
		expect(ENDPOINT_URI).toBe("https://checkip.amazonaws.com/");
	});

	it("sets no variable that a condition must not set", () => {
		const forbidden = ["AWS_LAMBDA_MAX_CONCURRENCY", "POWERTOOLS_DEV", "POWERTOOLS_METRICS_DISABLED", "CACHE_USE_IN_MEMORY", "AWS_XRAY_CONTEXT_MISSING", "_X_AMZN_TRACE_ID"];
		for (const condition of CONDITIONS) {
			const names = Object.keys(buildEnvironment(condition, { runId: RUN_ID }));
			for (const name of forbidden) {
				expect(names).not.toContain(name);
			}
		}
		expect(Object.keys(buildEnvironment(getCondition("M6"), { runId: RUN_ID }))).not.toContain("CACHE_DATA_POWERTOOLS");
	});

	it("rejects an invalid run id", () => {
		expect(() => buildEnvironment(getCondition("M1"), { runId: "XYZ" })).toThrow("Invalid run id");
	});

	it("lists the six metric pairs of M1 to M3", () => {
		expect(METRIC_PAIRS.map(({ operation, metric }) => metricKey(operation, metric))).toEqual([
			"cache-read/CacheMiss", "cache-read/ReadLatency", "cache-read/CacheHit",
			"cache-write/WriteLatency", "endpoint-request/EndpointLatency", "endpoint-request/EndpointError"
		]);
	});

	it("Property: the service name holds the run id and the condition id, and differs between conditions", () => {
		fc.assert(fc.property(runIdArbitrary, (runId) => {
			const names = CONDITIONS.map((condition) => buildEnvironment(condition, { runId }).POWERTOOLS_SERVICE_NAME);
			expect(new Set(names).size).toBe(6);
			names.forEach((name, i) => {
				expect(name).toBe(`cachedata-verify-metrics-${runId}-m${i + 1}`);
			});
		}), { numRuns: 100 });
	});
});

describe("options", () => {
	it("parses the defaults", () => {
		const parsed = parseArgs([]);
		expect(parsed.ok).toBe(true);
		expect(parsed.options).toEqual({
			help: false, dryRun: false, yes: false, region: null, profile: null,
			runtime: "nodejs22.x", arch: "x86_64", out: "./.verify-output", cleanup: null
		});
	});

	it("parses every option, with a space or an equals sign", () => {
		const spaced = parseArgs(["--region", "us-east-1", "--profile", "dev", "--runtime", "nodejs24.x", "--arch", "arm64", "--out", "/tmp/x", "--yes", "--dry-run", "--cleanup", "3fa9c01b"]);
		expect(spaced.ok).toBe(true);
		expect(spaced.options).toEqual({
			help: false, dryRun: true, yes: true, region: "us-east-1", profile: "dev",
			runtime: "nodejs24.x", arch: "arm64", out: "/tmp/x", cleanup: "3fa9c01b"
		});
		const equals = parseArgs(["--region=eu-west-1", "--runtime=nodejs22.x", "--help"]);
		expect(equals.options.region).toBe("eu-west-1");
		expect(equals.options.help).toBe(true);
	});

	it("takes the Region from the environment", () => {
		expect(parseArgs([], { AWS_REGION: "us-west-2" }).regionFromEnv).toBe("us-west-2");
		expect(parseArgs([], { AWS_DEFAULT_REGION: "eu-west-1" }).regionFromEnv).toBe("eu-west-1");
		expect(parseArgs([], { AWS_REGION: "not a region" }).regionFromEnv).toBeNull();
	});

	it.each([
		[["--bogus"], "Unknown option: --bogus"],
		[["--with-c6"], "Unknown option: --with-c6"],
		[["--with-c6=true"], "Unknown option: --with-c6"],
		[["stray"], "Unexpected argument"],
		[["--yes=1"], "takes no value"],
		[["--region"], "needs a value"],
		[["--profile", "--yes"], "needs a value"],
		[["--runtime", "nodejs18.x"], "--runtime must be one of"],
		[["--arch", "mips"], "--arch must be one of"],
		[["--region", "mars"], "not a valid AWS Region"],
		[["--cleanup", "not-a-run"], "--cleanup needs a run id"],
		[["--cleanup", "3FA9C01B"], "--cleanup needs a run id"],
		[["--cleanup", "3fa9c01"], "--cleanup needs a run id"],
		[["--cleanup", "3fa9c01bb"], "--cleanup needs a run id"],
		[["--cleanup", "3fa9c01g"], "--cleanup needs a run id"],
		[["--cleanup", "../../etc"], "--cleanup needs a run id"]
	])("rejects %j", (argv, text) => {
		const parsed = parseArgs(argv);
		expect(parsed.ok).toBe(false);
		expect(parsed.error).toContain(text);
	});

	it("Property: --cleanup is accepted exactly for 8 lowercase hexadecimal characters", () => {
		const hexCharacters = fc.array(fc.constantFrom(...HEX), { minLength: 0, maxLength: 12 }).map((chars) => chars.join(""));
		const anyText = fc.string({ maxLength: 12 });
		const upperAndHex = fc.array(fc.constantFrom(..."0123456789abcdefABCDEFg-/. "), { minLength: 0, maxLength: 10 }).map((chars) => chars.join(""));
		fc.assert(fc.property(fc.oneof(hexCharacters, anyText, upperAndHex), (value) => {
			const oracle = value.length === 8 && [...value].every((character) => "0123456789abcdef".includes(character));
			const parsed = parseArgs(["--cleanup", value]);
			// A value that starts with "--" or is empty is a missing value, which is also a refusal
			expect(parsed.ok).toBe(oracle);
			if (oracle) {
				expect(parsed.options.cleanup).toBe(value);
			}
		}), { numRuns: 100 });
	});

	it("prints a usage that lists every option and no suite flag", () => {
		for (const option of ["--region", "--profile", "--runtime", "--arch", "--out", "--yes", "--dry-run", "--cleanup", "--help"]) {
			expect(USAGE).toContain(option);
		}
		expect(USAGE).not.toContain("--with-c6");
		expect(USAGE).toContain("Exit codes: 0 every check of M1 to M6 passed");
		expect(USAGE).toContain("cachedata-verify-metrics-<runId>");
	});

	it("builds the names of the resources", () => {
		expect(resourceNames(RUN_ID)).toEqual({
			role: `cachedata-verify-metrics-${RUN_ID}`,
			functionName: `cachedata-verify-metrics-${RUN_ID}`,
			logGroup: `/aws/lambda/cachedata-verify-metrics-${RUN_ID}`
		});
		expect(cacheName(RUN_ID)).toBe(`cachedata-verify-metrics-${RUN_ID}-cache`);
		expect(serviceName(RUN_ID, "M3")).toBe(`cachedata-verify-metrics-${RUN_ID}-m3`);
		expect(serviceName(RUN_ID, "m3")).toBe(`cachedata-verify-metrics-${RUN_ID}-m3`);
		expect(errorUri(RUN_ID)).toBe(`https://s3.amazonaws.com/cachedata-verify-metrics-${RUN_ID}-cache/verify-missing`);
	});

	it.each(["", "3FA9C01B", "3fa9c01", "zzzzzzzz", "3fa9c01b/x", null, undefined, 12345678])("rejects the run id %j", (runId) => {
		expect(() => resourceNames(runId)).toThrow("Invalid run id");
		expect(() => cacheName(runId)).toThrow("Invalid run id");
		expect(() => serviceName(runId, "M1")).toThrow("Invalid run id");
		expect(() => errorUri(runId)).toThrow("Invalid run id");
		expect(isValidRunId(runId)).toBe(false);
	});

	it.each(["M0", "M7", "m", "C1", "", "M1 ", null])("rejects the condition id %j", (conditionId) => {
		expect(() => serviceName(RUN_ID, conditionId)).toThrow("Invalid condition id");
	});

	it("generates a valid run id from an injected random source", () => {
		expect(generateRunId(() => Buffer.from([0x3f, 0xa9, 0xc0, 0x1b]))).toBe("3fa9c01b");
		expect(isValidRunId(generateRunId())).toBe(true);
	});

	it("Property: every name stays within the 64-character limit and holds the run id", () => {
		fc.assert(fc.property(runIdArbitrary, (runId) => {
			const names = resourceNames(runId);
			expect(names.role.length).toBeLessThanOrEqual(64);
			expect(names.functionName).toBe(names.role);
			expect(names.logGroup).toBe(`/aws/lambda/${names.role}`);
			expect(names.role.endsWith(runId)).toBe(true);
			expect(cacheName(runId).length).toBeLessThanOrEqual(63);
			expect(cacheName(runId)).toMatch(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/);
		}), { numRuns: 100 });
	});
});

describe("invocations", () => {
	const stream = (name, items) => renderStream({ name, init: items.init ?? [], invocations: items.invocations });
	const doc = (operation) => ({ _aws: {}, service: "s", operation });

	it("attributes the documents between START and REPORT to the response with that request id", () => {
		const streams = [
			stream("a", { init: [doc("lambda-init")], invocations: [{ requestId: "r1", docs: [doc("cache-read"), doc("cache-write")] }, { requestId: "r2", docs: [] }] }),
			stream("b", { invocations: [{ requestId: "r3", docs: [doc("endpoint-request")] }] })
		];
		const [one, two, three] = attributeInvocations(streams, [{ requestId: "r1" }, { requestId: "r2" }, { requestId: "r3" }]);
		expect([one.stream, one.position, one.streamInvocations, one.docs.length, one.hasReport]).toEqual(["a", 1, 2, 2, true]);
		expect([two.stream, two.position, two.docs.length]).toEqual(["a", 2, 0]);
		expect([three.stream, three.position, three.streamInvocations, three.docs.map((item) => item.doc.operation)]).toEqual(["b", 1, 1, ["endpoint-request"]]);
		expect(one.startIndex).toBeGreaterThan(-1);
		expect(one.reportIndex).toBeGreaterThan(one.startIndex);
	});

	it("does not attribute the Init documents to an invocation", () => {
		const [first] = attributeInvocations([stream("a", { init: [doc("lambda-init")], invocations: [{ requestId: "r1", docs: [] }] })], [{ requestId: "r1" }]);
		expect(first.docs).toEqual([]);
	});

	it("returns not found for an error response, a response without a request id and an unknown request id", () => {
		const streams = [stream("a", { invocations: [{ requestId: "r1", docs: [] }] })];
		const result = attributeInvocations(streams, [{ error: "boom" }, {}, { requestId: "other" }, undefined]);
		expect(result.map((item) => item.found)).toEqual([false, false, false, false]);
		expect(result.map((item) => item.position)).toEqual([-1, -1, -1, -1]);
		expect(result.map((item) => item.index)).toEqual([0, 1, 2, 3]);
		expect(attributeInvocations(undefined, undefined)).toEqual([]);
	});

	it("reports a missing REPORT line", () => {
		const data = stream("a", { invocations: [{ requestId: "r1", docs: [doc("cache-read")] }] });
		data.events = data.events.filter((event) => !event.message.startsWith("REPORT"));
		const [first] = attributeInvocations([data], [{ requestId: "r1" }]);
		expect(first.found).toBe(true);
		expect(first.hasReport).toBe(false);
		expect(first.reportIndex).toBe(-1);
		expect(first.docs).toHaveLength(1);
	});

	it("selects the streams that hold a START line of a response's request id, and sets the others aside", () => {
		const streams = [
			stream("a", { invocations: [{ requestId: "r1", docs: [] }] }),
			stream("stray", { init: [doc("lambda-init")], invocations: [] }),
			stream("other", { invocations: [{ requestId: "x9", docs: [doc("cache-read")] }] }),
			stream("b", { invocations: [{ requestId: "x8", docs: [] }, { requestId: "r2", docs: [] }] })
		];
		const { streams: selected, excluded } = selectConditionStreams(streams, [{ requestId: "r1" }, { error: "boom" }, { requestId: "r2" }]);
		expect(selected.map((item) => item.name)).toEqual(["a", "b"]);
		expect(excluded.map((item) => item.name)).toEqual(["stray", "other"]);
	});
	it("sets every stream aside when no response has a request id, and handles missing input", () => {
		const streams = [stream("a", { invocations: [{ requestId: "r1", docs: [] }] })];
		expect(selectConditionStreams(streams, [{ error: "boom" }, {}]).excluded).toHaveLength(1);
		expect(selectConditionStreams(undefined, undefined)).toEqual({ streams: [], excluded: [] });
	});
	it("keeps the Insights rows of the given streams and every row without @logStream", () => {
		const rows = [{ "@logStream": "a", n: "1" }, { "@logStream": "stray", n: "2" }, { reports: "2" }];
		expect(rowsInStreams(rows, [{ name: "a" }])).toEqual([{ "@logStream": "a", n: "1" }, { reports: "2" }]);
		expect(rowsInStreams(rows, [])).toEqual([{ reports: "2" }]);
		expect(rowsInStreams(undefined, [{ name: "a" }])).toEqual([]);
	});
	it("groups the found attributions by stream in stream order", () => {
		const streams = [stream("a", { invocations: [{ requestId: "r1", docs: [] }, { requestId: "r2", docs: [] }] })];
		const groups = groupByStream(attributeInvocations(streams, [{ requestId: "r2" }, { requestId: "missing" }, { requestId: "r1" }]));
		expect([...groups.keys()]).toEqual(["a"]);
		expect(groups.get("a").map((item) => item.requestId)).toEqual(["r1", "r2"]);
	});

	it("counts documents and values per operation, ignoring other operations", () => {
		const summary = summarizeDocs([
			{ index: 1, doc: { operation: "cache-read", CacheMiss: [1, 1], ReadLatency: [3, 4] } },
			{ index: 2, doc: { operation: "cache-read", CacheHit: 1, ReadLatency: 9 } },
			{ index: 3, doc: { operation: "lambda-init", ColdStart: 1 } },
			{ index: 4, doc: { operation: "endpoint-request", EndpointLatency: [1], EndpointError: 1 } }
		]);
		expect(summary["cache-read"]).toEqual({ documents: 2, values: { CacheMiss: 2, CacheHit: 1, ReadLatency: 3 } });
		expect(summary["cache-write"]).toEqual({ documents: 0, values: { WriteLatency: 0 } });
		expect(summary["endpoint-request"]).toEqual({ documents: 1, values: { EndpointLatency: 1, EndpointError: 1 } });
	});

	it("reads and adds the counts of responses, and drops error entries", () => {
		const response = makeResponse("m1", "always", { endpointStatuses: [200, 404, 500, "x"] });
		expect(expectedCounts(response)).toEqual({ cacheReads: 3, cacheWrites: 3, endpointCalls: 5, endpointErrors: 2 });
		expect(expectedCounts({})).toEqual({ cacheReads: 0, cacheWrites: 0, endpointCalls: 0, endpointErrors: 0 });
		expect(addCounts(expectedCounts(response), expectedCounts(response))).toEqual({ cacheReads: 6, cacheWrites: 6, endpointCalls: 10, endpointErrors: 4 });
		expect(usableResponses([{ error: "x" }, null, "text", response])).toEqual([response]);
		expect(usableResponses(undefined)).toEqual([]);
	});

	it("Property: each invocation gets exactly the documents written between its START and REPORT lines", () => {
		const operations = ["cache-read", "cache-write", "endpoint-request"];
		const counts = fc.array(fc.array(fc.constantFrom(...operations), { maxLength: 6 }), { minLength: 1, maxLength: 5 });
		fc.assert(fc.property(counts, fc.integer({ min: 0, max: 3 }), (perInvocation, initDocs) => {
			const invocations = perInvocation.map((list, i) => ({ requestId: `req-${i}`, docs: list.map((operation) => doc(operation)) }));
			const rendered = renderStream({ name: "s", init: Array.from({ length: initDocs }, () => doc("lambda-init")), invocations });
			const result = attributeInvocations([rendered], invocations.map((item) => ({ requestId: item.requestId })));
			result.forEach((item, i) => {
				expect(item.found).toBe(true);
				expect(item.position).toBe(i + 1);
				expect(item.streamInvocations).toBe(invocations.length);
				expect(item.docs.map((entry) => entry.doc.operation)).toEqual(perInvocation[i]);
			});
		}), { numRuns: 100 });
	});
});

describe("plan", () => {
	const options = parseArgs(["--region", "us-east-1"]).options;
	const reportPath = `./.verify-output/${RUN_ID}/report.md`;

	it("prints the plan of a dry run with the account unresolved", () => {
		const text = renderPlan({ options, runId: RUN_ID, region: "us-east-1", identity: null, reportPath });
		expect(text.split("\n")[0]).toBe(TITLE);
		expect(text).toContain(`Account:      ${UNRESOLVED} (aws sts get-caller-identity)`);
		expect(text).toContain("Region:       us-east-1");
		expect(text).toContain(`Run id:       ${RUN_ID}`);
		expect(text).toContain(`IAM role         cachedata-verify-metrics-${RUN_ID}`);
		expect(text).toContain(`Lambda function  cachedata-verify-metrics-${RUN_ID}`);
		expect(text).toContain(`/aws/lambda/cachedata-verify-metrics-${RUN_ID}`);
		expect(text).toContain("nodejs22.x, x86_64");
		expect(text).toContain(`Report: ${reportPath}`);
		expect(text).toContain("about 25 to 45 minutes");
		for (const condition of CONDITIONS) {
			expect(text).toContain(`  ${condition.id}  ${condition.summary.replace(/`/g, "")}`);
			expect(text).toContain(`VERIFY_RUN=${condition.run}`);
		}
	});

	it("names the table and the bucket that are never created, and the two URLs", () => {
		const text = renderPlan({ options, runId: RUN_ID, region: "us-east-1", identity: null, reportPath });
		expect(text).toContain("Never created");
		expect(text).toContain(`DynamoDB table and S3 bucket both named cachedata-verify-metrics-${RUN_ID}-cache`);
		expect(text).toContain("nothing of that name is created");
		expect(text).toContain("https://checkip.amazonaws.com/");
		expect(text).toContain(`https://s3.amazonaws.com/cachedata-verify-metrics-${RUN_ID}-cache/verify-missing`);
		expect(text).not.toContain("with-c6");
	});

	it("prints the account, the caller, the profile and the runtime options when they are known", () => {
		const chosen = parseArgs(["--profile", "dev", "--runtime", "nodejs24.x", "--arch", "arm64"]).options;
		const text = renderPlan({ options: chosen, runId: RUN_ID, region: "eu-west-1", identity: { account: ACCOUNT_ID, arn: `arn:aws:iam::${ACCOUNT_ID}:user/tester` }, reportPath });
		expect(text).toContain(`Account:      ${ACCOUNT_ID}`);
		expect(text).toContain(`Caller:       arn:aws:iam::${ACCOUNT_ID}:user/tester`);
		expect(text).toContain("Profile:      dev");
		expect(text).toContain("nodejs24.x, arm64");
		expect(text).not.toContain(UNRESOLVED);
	});

	it("shows the unresolved Region and builds only text, with no AWS CLI command to run", () => {
		const text = renderPlan({ options, runId: RUN_ID, region: null, identity: null, reportPath });
		expect(text).toContain(`Region:       ${UNRESOLVED}`);
		expect(text).not.toMatch(/^\s*aws (iam|lambda|logs|cloudwatch) /m);
		expect(() => renderPlan({ options, runId: "bad", region: null, identity: null, reportPath })).toThrow("Invalid run id");
	});

	it("prints the plan of a cleanup run with the exact names", () => {
		const text = renderCleanupPlan({ runId: RUN_ID, region: "us-east-1", identity: null });
		expect(text.split("\n")[0]).toBe(`${TITLE}: cleanup`);
		expect(text).toContain(`Lambda function  cachedata-verify-metrics-${RUN_ID}`);
		expect(text).toContain(`Log group        /aws/lambda/cachedata-verify-metrics-${RUN_ID}`);
		expect(text).toContain(`IAM role         cachedata-verify-metrics-${RUN_ID}`);
		expect(text).toContain(`Account:  ${UNRESOLVED}`);
		expect(text).not.toContain("alias");
		expect(() => renderCleanupPlan({ runId: "bad", region: null, identity: null })).toThrow("Invalid run id");
	});
});

describe("metrics", () => {
	it("reads the values of a metric from a document", () => {
		expect(metricValues({ ReadLatency: [1, 2, 3] }, "ReadLatency")).toEqual([1, 2, 3]);
		expect(metricValues({ CacheMiss: 1 }, "CacheMiss")).toEqual([1]);
		expect(metricValues({ CacheMiss: 1 }, "CacheHit")).toEqual([]);
		expect(metricValues({ X: ["a", null, 2] }, "X")).toEqual([2]);
		expect(metricValues(undefined, "X")).toEqual([]);
	});

	it("totals data points", () => {
		expect(summarizeDatapoints([{ SampleCount: 2, Sum: 5 }, { SampleCount: 1, Sum: 1.5 }, {}])).toEqual({ points: 3, sampleCount: 3, sum: 6.5 });
		expect(summarizeDatapoints(undefined)).toEqual({ points: 0, sampleCount: 0, sum: 0 });
	});

	it("expects the counts of the responses and the sums of the documents", () => {
		const expected = expectedStatistics(passingM1());
		expect(Object.keys(expected)).toEqual(METRIC_PAIRS.map(({ operation, metric }) => metricKey(operation, metric)));
		expect(expected["cache-read/CacheMiss"]).toEqual({ operation: "cache-read", metric: "CacheMiss", sampleCount: 12, sum: 12 });
		expect(expected["cache-read/CacheHit"]).toEqual({ operation: "cache-read", metric: "CacheHit", sampleCount: 0, sum: 0 });
		expect(expected["cache-write/WriteLatency"].sampleCount).toBe(12);
		expect(expected["endpoint-request/EndpointLatency"].sampleCount).toBe(20);
		expect(expected["endpoint-request/EndpointError"]).toEqual({ operation: "endpoint-request", metric: "EndpointError", sampleCount: 4, sum: 4 });
		// Offsets 0 to 3 of makeRecord: reads 10, 11, 12 plus the offset
		const readSum = [0, 1, 2, 3].reduce((total, offset) => total + 10 + 11 + 12 + 3 * offset, 0);
		expect(expected["cache-read/ReadLatency"].sum).toBe(readSum);
	});

	it("ignores error responses and expects nothing for empty data", () => {
		const data = passingM1();
		data.responses = [{ error: "x" }, ...data.responses.slice(1)];
		expect(expectedStatistics(data)["cache-read/CacheMiss"].sampleCount).toBe(9);
		expect(expectedStatistics(undefined)["cache-read/CacheMiss"].sampleCount).toBe(0);
		expect(expectedStatistics({ responses: [], streams: [] })["endpoint-request/EndpointLatency"].sum).toBe(0);
	});

	it("finds no mismatch when CloudWatch shows the expected values", () => {
		const data = passingM1();
		expect(statisticsMismatches(expectedStatistics(data), data.metrics)).toEqual([]);
	});

	it("reports a short SampleCount, a wrong Sum, a missing metric and a CacheHit data point", () => {
		const data = passingM1();
		const expected = expectedStatistics(data);
		const short = structuredClone(data.metrics);
		short["cache-read/CacheMiss"][0].SampleCount -= 1;
		expect(statisticsMismatches(expected, short)).toEqual(["cache-read/CacheMiss: SampleCount 11, expected 12"]);
		const wrong = structuredClone(data.metrics);
		wrong["cache-write/WriteLatency"][0].Sum += 1;
		expect(statisticsMismatches(expected, wrong)[0]).toContain("cache-write/WriteLatency: Sum");
		// Each of the five metrics with samples differs in SampleCount and in Sum
		expect(statisticsMismatches(expected, {})).toHaveLength(10);
		const hit = structuredClone(data.metrics);
		hit["cache-read/CacheHit"] = [{ SampleCount: 2, Sum: 2 }];
		expect(statisticsMismatches(expected, hit)).toEqual(["cache-read/CacheHit: 1 data point(s) with SampleCount 2, expected none"]);
	});

	it("accepts a Sum within the tolerance and sums several data points", () => {
		const data = passingM1();
		const expected = expectedStatistics(data);
		const split = structuredClone(data.metrics);
		const point = split["cache-read/ReadLatency"][0];
		split["cache-read/ReadLatency"] = [
			{ ...point, SampleCount: 5, Sum: point.Sum / 2 + 0.00001 },
			{ ...point, SampleCount: point.SampleCount - 5, Sum: point.Sum / 2 }
		];
		expect(statisticsMismatches(expected, split)).toEqual([]);
	});

	it("Property: the expected statistics equal the totals of the generated records", () => {
		const status = fc.constantFrom(200, 204, 301, 400, 403, 404, 500, 503);
		const statuses = fc.array(status, { minLength: 5, maxLength: 5 });
		const offsets = fc.array(fc.integer({ min: 0, max: 3000 }), { minLength: 4, maxLength: 4 });
		fc.assert(fc.property(statuses, offsets, (statusList, latencyOffsets) => {
			const records = latencyOffsets.map((offset) => makeRecord(offset, statusList));
			const expected = expectedStatistics(passingM1(undefined, { statuses: statusList, offsets: latencyOffsets }));
			const errors = statusList.filter((value) => value >= 400).length * 4;
			const total = (select) => records.flatMap(select).reduce((sum, value) => sum + value, 0);
			expect(expected["cache-read/CacheMiss"]).toMatchObject({ sampleCount: 12, sum: 12 });
			expect(expected["cache-read/ReadLatency"]).toMatchObject({ sampleCount: 12, sum: total((record) => record.reads) });
			expect(expected["cache-write/WriteLatency"]).toMatchObject({ sampleCount: 12, sum: total((record) => record.writes) });
			expect(expected["endpoint-request/EndpointLatency"]).toMatchObject({ sampleCount: 20, sum: total((record) => record.endpoints) });
			expect(expected["endpoint-request/EndpointError"]).toMatchObject({ sampleCount: errors, sum: errors });
			expect(expected["cache-read/CacheHit"]).toMatchObject({ sampleCount: 0, sum: 0 });
		}), { numRuns: 100 });
	});
});

describe("report", () => {
	const finishedAt = "2026-12-20T10:30:00.000Z";

	it("builds Summary rows whose first three cells equal the table in VERIFICATION.md", () => {
		const table = sectionOf("Summary of results").split("\n").filter((line) => line.startsWith("| [M"));
		expect(table).toHaveLength(6);
		const rows = summaryRows({ runId: RUN_ID, finishedAt, conditions: {} });
		expect(rows).toHaveLength(6);
		// The Result cell is compared out, because the tester fills it in after a run
		const firstThreeCells = (line) => line.split("|").slice(1, 4).map((cell) => cell.trim());
		rows.forEach((row, i) => {
			expect(firstThreeCells(row)).toEqual(firstThreeCells(table[i]));
		});
		expect(rows.every((row) => row.endsWith("| Not run |"))).toBe(true);
	});

	it("puts the result and the run id in the last cell of a condition that ran", () => {
		const rows = summaryRows({
			runId: RUN_ID,
			finishedAt,
			conditions: { M1: { result: { status: "Pass" } }, M6: { result: { status: "Fail" } } }
		});
		expect(rows[0]).toMatch(/\| Pass \(script run 3fa9c01b, 2026-12-20\) \|$/);
		expect(rows[5]).toMatch(/\| Fail \(script run 3fa9c01b, 2026-12-20\) \|$/);
		expect(rows[1]).toMatch(/\| Not run \|$/);
	});

	it("builds a Setup results block with the labels of VERIFICATION.md", () => {
		const block = setupResultsBlock({
			commit: "a63cee3", treeStatus: "", namespaceLines: 1, fixDocumentsPerStep: "1,0,0,0,1", fixPassed: true,
			metricsVersion: "2.5.0", npmLs: " tree\n", functionName: `cachedata-verify-metrics-${RUN_ID}`,
			region: "us-east-1", runtime: "nodejs22.x", arch: "x86_64"
		});
		const lines = block.split("\n");
		const afterHeading = VERIFICATION.slice(VERIFICATION.indexOf("### Setup results"));
		const documented = /```text\n([\s\S]*?)```/.exec(afterHeading)[1].trim().split("\n");
		// Match by label, not by line count: after a run the block holds multi-line values (git status, npm ls)
		const labels = [...Object.values(SETUP_LABELS), "Log format: Text"];
		expect(lines).toHaveLength(labels.length);
		let previous = -1;
		labels.forEach((label, i) => {
			expect(lines[i].startsWith(label)).toBe(true);
			const at = documented.findIndex((line, index) => index > previous && line.startsWith(label));
			expect(at).toBeGreaterThan(previous);
			previous = at;
		});
		expect(lines[0]).toBe("Commit (git rev-parse --short HEAD): a63cee3");
		expect(lines[1]).toBe("Working tree clean (git status --short output, or \"clean\"): clean");
		expect(lines[2]).toBe("NAMESPACE_MAX_LENGTH = 255 lines in the installed MetricsHelper.js (expected 1): 1");
		expect(lines[3]).toBe("Batching fix check of the installed package (expected pass), documents per step: 1,0,0,0,1 (pass)");
		expect(lines[5]).toBe("npm ls @aws-lambda-powertools/metrics: tree");
		expect(lines[10]).toBe("Log format: Text");
		expect(Object.keys(SETUP_LABELS)).toHaveLength(10);
	});

	it("shows a dirty tree and a failed fix check as they are", () => {
		const block = setupResultsBlock({
			commit: "x", treeStatus: " M src/a.js\n", namespaceLines: 2, fixDocumentsPerStep: "1,0,1,1,0", fixPassed: false,
			metricsVersion: "2.5.0", npmLs: "", functionName: "f", region: "r", runtime: "nodejs22.x", arch: "arm64"
		});
		expect(block).toContain("M src/a.js");
		expect(block).toContain("1,0,1,1,0 (fail)");
	});

	it.each(CONDITIONS.map((condition) => [condition.id, condition]))("%s: the raw outputs have the labels of VERIFICATION.md, in its order", (id, condition) => {
		const section = sectionOf(condition.title);
		const blocks = rawBlocks(id, PASSING[id]());
		let from = 0;
		for (const block of blocks) {
			const at = section.indexOf(`\n${block.label}:\n`, from);
			expect(at).toBeGreaterThan(-1);
			from = at + 1;
			expect(typeof block.text).toBe("string");
		}
	});

	it("puts the per-invocation table and the EMF lines of each invocation in the raw outputs of M1", () => {
		const blocks = rawBlocks("M1", passingM1());
		const table = blocks[1].text.split("\n");
		expect(table).toHaveLength(4);
		expect(table[0]).toContain("request m1-request-1 | stream ");
		expect(table[0]).toContain("position 1 | flushed true | cache-read: 3 document(s)");
		expect(table[1]).toContain("cache-read: 1 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]");
		expect(blocks[2].text).toContain("request m1-request-2 (stream ");
		expect(blocks[2].text).toContain("3 EMF line(s)");
		expect(blocks[6].text).toContain("cache-read/CacheMiss:");
		expect(rawBlocks("M1", { responses: [], streams: [] })[1].text).toBe("(no invocation)");
		expect(() => rawBlocks("M9", {})).toThrow("Unknown condition");
	});

	function model(overrides = {}) {
		const data = passingM1();
		return {
			runId: RUN_ID,
			startedAt: "2026-12-20T10:00:00.000Z",
			finishedAt,
			region: "us-east-1",
			runtime: "nodejs22.x",
			arch: "x86_64",
			accountId: ACCOUNT_ID,
			exitCode: 1,
			setup: {
				commit: "a63cee3", treeStatus: "", namespaceLines: 1, fixDocumentsPerStep: "1,0,0,0,1", fixPassed: true,
				metricsVersion: "2.5.0", npmLs: "", functionName: `cachedata-verify-metrics-${RUN_ID}`
			},
			conditions: {
				M1: { startTime: "2026-12-20T10:01:00.000Z", result: evaluateM1(data), raw: rawBlocks("M1", data) }
			},
			cleanup: { ok: true, steps: [{ action: "delete", target: "role", status: "deleted" }] },
			fatalError: null,
			...overrides
		};
	}

	it("renders the verdict, the Summary rows, the Setup results and a section for every condition", () => {
		const text = renderReport(model());
		expect(text.split("\n")[0]).toBe(`# ${TITLE}: FAIL`);
		expect(text).toContain("## Verdict");
		expect(text).toContain("## Summary rows");
		expect(text).toContain("| [M1](#m1-flush-on-every-invocation) |");
		expect(text).toContain("Pass (script run 3fa9c01b, 2026-12-20)");
		expect(text).toContain(`${SETUP_LABELS.commit} a63cee3`);
		expect(text).toContain("Region: us-east-1");
		for (const condition of CONDITIONS) {
			expect(text).toContain(`## ${condition.title}`);
		}
		expect(text).toContain("| M2 | Yes | Not run |");
		expect(text).toContain("- deleted: delete role");
		expect(renderReport(model({ exitCode: 0 })).split("\n")[0]).toBe(`# ${TITLE}: PASS`);
	});

	it("tells the tester how to clean up when a deletion failed", () => {
		const text = renderReport(model({ cleanup: { ok: false, steps: [{ action: "delete", target: "function", status: "failed", detail: "denied" }] } }));
		expect(text).toContain("node scripts/verify-metrics-batching.mjs --cleanup 3fa9c01b --region us-east-1");
		expect(text).toContain(`named \`cachedata-verify-metrics-${RUN_ID}\``);
	});

	it("says that nothing was built when there are no setup values", () => {
		expect(renderReport(model({ setup: null }))).toContain("The build did not run, so there are no setup values.");
	});

	it("redacts the account id from a raw log line, a check detail and an error message", () => {
		const leaking = model({
			fatalError: `role arn:aws:iam::${ACCOUNT_ID}:role/r could not be assumed`,
			conditions: {
				M5: {
					startTime: "2026-12-20T10:01:00.000Z",
					error: `AccessDenied for ${ACCOUNT_ID}`,
					result: { id: "M5", status: "Fail", checks: [{ id: "no-emf", pass: false, detail: `line from ${ACCOUNT_ID}` }], notes: [] },
					raw: [{ label: "Responses from the invocations", text: `{"log":"START RequestId: x arn:aws:lambda:us-east-1:${ACCOUNT_ID}:function:f"}` }]
				}
			}
		});
		const text = renderReport(leaking);
		expect(text).not.toContain(ACCOUNT_ID);
		expect(text).toContain("arn:aws:lambda:us-east-1:<account-id>:function:f");
		expect(text).toContain("AccessDenied for <account-id>");
		expect(redact(`x ${ACCOUNT_ID}`, ACCOUNT_ID)).toBe("x <account-id>");
	});

	it("Property: the rendered report never holds the account id, wherever it is in a raw log line", () => {
		const accountId = fc.stringMatching(/^[0-9]{12}$/);
		fc.assert(fc.property(accountId, fc.string({ maxLength: 30 }), fc.string({ maxLength: 30 }), (id, before, after) => {
			const text = renderReport(model({
				accountId: id,
				conditions: {
					M6: { startTime: "t", raw: [{ label: "Responses from the invocations", text: `${before}${id}${after}${id}` }] }
				}
			}));
			expect(text.includes(id)).toBe(false);
			expect(text).toContain("<account-id>");
		}), { numRuns: 100 });
	});
});
