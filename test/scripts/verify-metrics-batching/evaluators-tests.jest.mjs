/**
 * Unit and property tests of the pure evaluators of
 * scripts/lib/verify-metrics-batching/evaluators.mjs.
 *
 * Each condition has a passing input and at least one failing input per check. No process
 * is started and no AWS or network call is made.
 *
 * Spec: .kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written (Requirements 13.16, 13.17, 13.18)
 */
import { describe, it, expect } from "@jest/globals";
import fc from "fast-check";
import {
	EMPTY_STORE_WARNING, FIX_CHECK_EXPECTED_STEPS, checkResponses, evaluateCondition, evaluateFixCheck,
	evaluateM1, evaluateM2, evaluateM3, evaluateM4, evaluateM5, evaluateM6, exitCodeFor, makeResult, parseFixCheckLine
} from "../../../scripts/lib/verify-metrics-batching/evaluators.mjs";
import {
	batchedDocs, coldStartDoc, detailOf, emfDoc, failedIds, makeRecord, makeResponse,
	passingM1, passingM2, passingM3, passingM4, passingM5, passingM6, serviceOf
} from "./sample-data.mjs";

const ids = (result) => result.checks.map((item) => item.id);
const STATE_OFF = { tracer: false, logger: false, metrics: false };

describe("makeResult and exitCodeFor", () => {
	it("passes only when every check passed and there is at least one check", () => {
		expect(makeResult("M1", [{ id: "a", pass: true, detail: "" }]).status).toBe("Pass");
		expect(makeResult("M1", [{ id: "a", pass: true, detail: "" }, { id: "b", pass: false, detail: "" }]).status).toBe("Fail");
		expect(makeResult("M1", []).status).toBe("Fail");
	});

	it("returns 0 when M1 to M6 all passed, and 1 when one failed or has no result", () => {
		const all = Object.fromEntries(["M1", "M2", "M3", "M4", "M5", "M6"].map((id) => [id, { status: "Pass" }]));
		expect(exitCodeFor(all, {})).toBe(0);
		expect(exitCodeFor({ ...all, M6: { status: "Fail" } }, {})).toBe(1);
		const { M3, ...withoutM3 } = all;
		expect(M3.status).toBe("Pass");
		expect(exitCodeFor(withoutM3, {})).toBe(1);
		expect(exitCodeFor({}, {})).toBe(1);
		expect(exitCodeFor(undefined)).toBe(1);
	});

	it("dispatches evaluateCondition() by id and rejects an unknown id", () => {
		expect(evaluateCondition("M6", passingM6()).id).toBe("M6");
		expect(evaluateCondition("M3", passingM3()).status).toBe("Pass");
		expect(() => evaluateCondition("M7", {})).toThrow("Unknown condition: M7");
		expect(() => evaluateCondition("toString", {})).toThrow("Unknown condition");
	});
});

describe("checkResponses", () => {
	const expected = { run: "m1", flushMode: "always", count: 1, state: { tracer: false, logger: false, metrics: true } };
	const good = () => makeResponse("m1", "always");

	it("accepts a response with the expected values", () => {
		expect(checkResponses([good()], expected).pass).toBe(true);
	});

	it.each([
		["a wrong run", { run: "m2" }, "run"],
		["a wrong flushMode", { flushMode: "never" }, "flushMode"],
		["a wrong state", { state: STATE_OFF }, "state"],
		["the in-memory cache on", { useInMemoryCache: true }, "useInMemoryCache"],
		["AWS_LAMBDA_MAX_CONCURRENCY set", { maxConcurrencySet: true }, "maxConcurrencySet"],
		["a wrong cache read count", { counts: { cacheReads: 2, cacheWrites: 3, endpointCalls: 5 } }, "counts.cacheReads"],
		["a missing counts object", { counts: undefined }, "counts.endpointCalls"]
	])("fails for %s", (_name, override, text) => {
		const result = checkResponses([{ ...good(), ...override }], expected);
		expect(result.pass).toBe(false);
		expect(result.detail).toContain(text);
	});

	it("fails for an error entry, a wrong number of responses, a wrong flushed value, a wrong initType and repeated request ids", () => {
		expect(checkResponses([{ error: "FunctionError Unhandled" }], expected).detail).toContain("FunctionError Unhandled");
		expect(checkResponses([], expected).detail).toContain("expected 1 responses, found 0");
		expect(checkResponses([good()], { ...expected, flushed: false }).detail).toContain("flushed true, expected false");
		expect(checkResponses([good()], { ...expected, initTypes: ["on-demand"] }).pass).toBe(true);
		expect(checkResponses([{ ...good(), initType: "provisioned-concurrency" }], { ...expected, initTypes: ["on-demand"] }).detail).toContain("initType");
		expect(checkResponses([good(), good()], { ...expected, count: 2, distinctRequestIds: true }).detail).toContain("different requestId");
		expect(checkResponses(undefined, expected).pass).toBe(false);
	});
});

describe("evaluateM1", () => {
	it("passes for one environment whose later invocations each write one document per operation", () => {
		const result = evaluateM1(passingM1());
		expect(failedIds(result)).toEqual([]);
		expect(result.status).toBe("Pass");
		expect(ids(result)).toEqual(["responses", "logs-arrived", "invocations-found", "immediate-first", "batched-later", "endpoint-error", "dimensions", "no-empty-warning", "metric-counts"]);
	});

	it("derives the service name from the run id when the data holds no service name", () => {
		const data = passingM1();
		delete data.service;
		expect(evaluateM1(data).status).toBe("Pass");
		delete data.runId;
		expect(failedIds(evaluateM1(data))).toEqual(["dimensions"]);
	});

	it("fails `responses` for a response with the wrong counts", () => {
		const result = evaluateM1(passingM1((spec) => { spec.responses[1].counts = { cacheReads: 3, cacheWrites: 3, endpointCalls: 4 }; }));
		// A smaller reported count also makes the per-invocation and CloudWatch checks disagree with the logs
		expect(failedIds(result)).toEqual(["responses", "batched-later", "metric-counts"]);
		expect(detailOf(result, "responses")).toContain("counts.endpointCalls");
		const flags = evaluateM1(passingM1((spec) => { spec.responses[1].maxConcurrencySet = true; }));
		expect(failedIds(flags)).toEqual(["responses"]);
	});

	it("fails `logs-arrived` when Logs Insights has not counted every REPORT line", () => {
		const result = evaluateM1(passingM1((spec) => { spec.queries.R = [{ reports: "3" }]; }));
		expect(failedIds(result)).toEqual(["logs-arrived"]);
		expect(detailOf(result, "logs-arrived")).toContain("Logs Insights counts 3");
	});

	it("fails `invocations-found` when a request id has no START line in a new stream", () => {
		const result = evaluateM1(passingM1((spec) => { spec.responses[2].requestId = "m1-unknown-request"; }));
		expect(failedIds(result)).toContain("invocations-found");
		expect(detailOf(result, "invocations-found")).toContain("m1-unknown-request has no START line");
	});

	it("fails `invocations-found` for an invocation without a REPORT line", () => {
		const data = passingM1();
		data.streams[0].events = data.streams[0].events.filter((event) => !event.message.startsWith("REPORT RequestId: m1-request-4"));
		const result = evaluateM1(data);
		expect(failedIds(result)).toEqual(expect.arrayContaining(["logs-arrived", "invocations-found"]));
		expect(detailOf(result, "invocations-found")).toContain("m1-request-4 has no REPORT line");
	});

	it("fails `immediate-first` when the first invocation wrote fewer documents than record calls", () => {
		const result = evaluateM1(passingM1((spec) => { spec.streams[0].invocations[0].docs.splice(0, 1); }));
		expect(failedIds(result)).toContain("immediate-first");
		expect(detailOf(result, "immediate-first")).toContain("2 cache-read documents, expected 3");
	});

	it("fails `immediate-first` when the first invocation wrote batched documents", () => {
		const result = evaluateM1(passingM1((spec) => { spec.streams[0].invocations[0].docs = batchedDocs(serviceOf("m1"), [makeRecord(0)]); }));
		expect(failedIds(result)).toContain("immediate-first");
		expect(detailOf(result, "immediate-first")).toContain("1 cache-read documents, expected 3");
	});

	it("fails `immediate-first` when no invocation ran first in its environment", () => {
		const result = evaluateM1(passingM1((spec) => { spec.responses.forEach((response, i) => { response.invocationInEnvironment = i + 2; }); }));
		expect(failedIds(result)).toContain("immediate-first");
		expect(detailOf(result, "immediate-first")).toContain("no invocation ran first");
	});

	it("fails `batched-later` for a second document of one operation, and names the invocation, the operation and the count", () => {
		const result = evaluateM1(passingM1((spec) => {
			const docs = spec.streams[0].invocations[1].docs;
			const half = (doc) => ({ ...doc, ReadLatency: [doc.ReadLatency[0]], CacheMiss: 1 });
			const rest = (doc) => ({ ...doc, ReadLatency: doc.ReadLatency.slice(1), CacheMiss: [1, 1] });
			docs.splice(0, 1, half(docs[0]), rest(docs[0]));
		}));
		expect(failedIds(result)).toEqual(["batched-later"]);
		const detail = detailOf(result, "batched-later");
		expect(detail).toContain("invocation 2");
		expect(detail).toContain("2 cache-read documents, expected 1");
	});

	it("fails `batched-later` when a batched document holds the wrong number of values", () => {
		const result = evaluateM1(passingM1((spec) => {
			const doc = spec.streams[0].invocations[2].docs[2];
			doc.EndpointLatency = doc.EndpointLatency.slice(1);
		}));
		expect(failedIds(result)).toEqual(expect.arrayContaining(["batched-later", "metric-counts"]));
		expect(detailOf(result, "batched-later")).toContain("holds 4 EndpointLatency value(s), expected 5");
	});

	it("fails `batched-later` when every invocation was the first in its environment", () => {
		const result = evaluateM1(passingM1((spec) => { spec.responses.forEach((response) => { response.invocationInEnvironment = 1; }); }));
		expect(failedIds(result)).toEqual(expect.arrayContaining(["immediate-first", "batched-later"]));
		expect(detailOf(result, "batched-later")).toContain("no invocation ran after the first");
	});

	it("fails `endpoint-error` and says so when no endpoint status of 400 or more was received", () => {
		const result = evaluateM1(passingM1(undefined, { statuses: [200, 200, 200, 200, 200] }));
		expect(failedIds(result)).toEqual(["endpoint-error"]);
		expect(detailOf(result, "endpoint-error")).toBe("no endpoint status of 400 or more was received, so EndpointError was not checked");
	});

	it("fails `endpoint-error` when the EndpointError values do not add up", () => {
		const result = evaluateM1(passingM1((spec) => {
			const doc = spec.streams[0].invocations[1].docs[2];
			delete doc.EndpointError;
			doc._aws.CloudWatchMetrics[0].Metrics = doc._aws.CloudWatchMetrics[0].Metrics.filter((metric) => metric.Name !== "EndpointError");
		}));
		expect(failedIds(result)).toEqual(expect.arrayContaining(["endpoint-error", "batched-later"]));
		expect(detailOf(result, "endpoint-error")).toContain("add up to 3");
	});

	it("fails `dimensions` for a document with the wrong dimensions, service or metric", () => {
		const wrongDimensions = evaluateM1(passingM1((spec) => { spec.streams[0].invocations[1].docs[0]._aws.CloudWatchMetrics[0].Dimensions = [["service"]]; }));
		expect(failedIds(wrongDimensions)).toEqual(["dimensions"]);
		expect(detailOf(wrongDimensions, "dimensions")).toContain("Dimensions");
		const wrongService = evaluateM1(passingM1((spec) => { spec.streams[0].invocations[1].docs[0].service = "other-service"; }));
		expect(failedIds(wrongService)).toEqual(["dimensions"]);
		expect(detailOf(wrongService, "dimensions")).toContain("other-service");
		const wrongMetric = evaluateM1(passingM1((spec) => { spec.streams[0].invocations[1].docs[1].CacheMiss = 3; }));
		expect(failedIds(wrongMetric)).toEqual(["dimensions"]);
		expect(detailOf(wrongMetric, "dimensions")).toContain("CacheMiss");
		const wrongOperation = evaluateM1(passingM1((spec) => { spec.streams[0].invocations[1].docs[1].operation = "cache-delete"; }));
		expect(failedIds(wrongOperation)).toContain("dimensions");
	});

	it("fails `dimensions` when no stream holds an EMF document", () => {
		const result = evaluateM1(passingM1((spec) => {
			spec.streams[0].init = [];
			spec.streams[0].invocations.forEach((invocation) => { invocation.docs = []; });
		}));
		expect(failedIds(result)).toContain("dimensions");
		expect(detailOf(result, "dimensions")).toContain("no EMF document");
	});

	it("fails `no-empty-warning` for a log line with the empty-store warning, and for a Query W count", () => {
		const inLog = evaluateM1(passingM1((spec) => { spec.streams[0].init.push(`2026-12-20T10:00:01.000Z\tundefined\tWARN\t${EMPTY_STORE_WARNING}. Is it intentional?\n`); }));
		expect(failedIds(inLog)).toEqual(["no-empty-warning"]);
		expect(detailOf(inLog, "no-empty-warning")).toContain(EMPTY_STORE_WARNING);
		const inQuery = evaluateM1(passingM1((spec) => { spec.queries.W = [{ warnings: "2" }]; }));
		expect(failedIds(inQuery)).toEqual(["no-empty-warning"]);
		expect(detailOf(inQuery, "no-empty-warning")).toContain("Query W counts 2");
	});

	it("fails `metric-counts` when a SampleCount is one short", () => {
		const result = evaluateM1(passingM1((spec) => { spec.metrics["cache-read/ReadLatency"][0].SampleCount -= 1; }));
		expect(failedIds(result)).toEqual(["metric-counts"]);
		expect(detailOf(result, "metric-counts")).toContain("cache-read/ReadLatency: SampleCount 11, expected 12");
	});

	it("fails `metric-counts` for a wrong Sum, a missing metric and a CacheHit data point", () => {
		const wrongSum = evaluateM1(passingM1((spec) => { spec.metrics["cache-write/WriteLatency"][0].Sum += 5; }));
		expect(detailOf(wrongSum, "metric-counts")).toContain("cache-write/WriteLatency: Sum");
		const missing = evaluateM1(passingM1((spec) => { spec.metrics["endpoint-request/EndpointLatency"] = []; }));
		expect(detailOf(missing, "metric-counts")).toContain("endpoint-request/EndpointLatency: SampleCount 0, expected 20");
		const hit = evaluateM1(passingM1((spec) => { spec.metrics["cache-read/CacheHit"] = [{ SampleCount: 1, Sum: 1 }]; }));
		expect(detailOf(hit, "metric-counts")).toContain("cache-read/CacheHit: 1 data point(s)");
	});

	it("fails `metric-counts` when the metrics were not collected", () => {
		const data = passingM1();
		delete data.metrics;
		expect(failedIds(evaluateM1(data))).toEqual(["metric-counts"]);
	});

	it("fails without throwing for empty data", () => {
		expect(evaluateM1({}).status).toBe("Fail");
		expect(evaluateM1(undefined).status).toBe("Fail");
	});
});

describe("evaluateM2", () => {
	it("passes when no invocation flushes and every invocation writes one document per record call", () => {
		const result = evaluateM2(passingM2());
		expect(failedIds(result)).toEqual([]);
		expect(ids(result)).toEqual(["responses", "logs-arrived", "invocations-found", "immediate-all", "endpoint-error", "dimensions", "no-empty-warning", "metric-counts"]);
	});

	it("fails `responses` when a response says the handler flushed", () => {
		const result = evaluateM2(passingM2((spec) => { spec.responses[1].flushed = true; }));
		expect(failedIds(result)).toEqual(["responses"]);
		expect(detailOf(result, "responses")).toContain("flushed true, expected false");
	});

	it("fails `logs-arrived` when a stream holds too few REPORT lines", () => {
		const data = passingM2();
		data.streams[0].events = data.streams[0].events.filter((event) => !event.message.startsWith("REPORT RequestId: m2-request-3"));
		expect(failedIds(evaluateM2(data))).toEqual(expect.arrayContaining(["logs-arrived", "invocations-found"]));
	});

	it("fails `invocations-found` for an unknown request id", () => {
		const result = evaluateM2(passingM2((spec) => { spec.responses[0].requestId = "nope"; }));
		expect(failedIds(result)).toContain("invocations-found");
	});

	it("fails `immediate-all` when a later invocation wrote batched documents", () => {
		const result = evaluateM2(passingM2((spec) => { spec.streams[0].invocations[1].docs = batchedDocs(serviceOf("m2"), [makeRecord(1)]); }));
		expect(failedIds(result)).toEqual(["immediate-all"]);
		expect(detailOf(result, "immediate-all")).toContain("invocation 2");
	});

	it("fails `immediate-all` when a document holds several values", () => {
		const result = evaluateM2(passingM2((spec) => {
			const doc = spec.streams[0].invocations[0].docs[0];
			doc.ReadLatency = [doc.ReadLatency, 1];
		}));
		expect(failedIds(result)).toContain("immediate-all");
		expect(detailOf(result, "immediate-all")).toContain("does not hold single values");
	});

	it("fails `endpoint-error`, `dimensions`, `no-empty-warning` and `metric-counts` for their inputs", () => {
		expect(failedIds(evaluateM2(passingM2(undefined, { statuses: [200, 200, 200, 200, 204] })))).toEqual(["endpoint-error"]);
		expect(failedIds(evaluateM2(passingM2((spec) => { spec.streams[0].invocations[2].docs[3].service = "x"; })))).toEqual(["dimensions"]);
		expect(failedIds(evaluateM2(passingM2((spec) => { spec.queries.W = [{ warnings: "1" }]; })))).toEqual(["no-empty-warning"]);
		expect(failedIds(evaluateM2(passingM2((spec) => { spec.metrics["endpoint-request/EndpointError"][0].SampleCount = 2; })))).toEqual(["metric-counts"]);
	});
});

describe("evaluateM3", () => {
	it("passes when the skipped invocation writes nothing and the next flush holds its values", () => {
		const result = evaluateM3(passingM3());
		expect(failedIds(result)).toEqual([]);
		expect(ids(result)).toEqual(["responses", "logs-arrived", "invocations-found", "immediate-first", "skipped-writes-nothing", "carried-over", "endpoint-error", "dimensions", "no-empty-warning", "metric-counts"]);
	});

	it("fails `responses` for a wrong flushMode", () => {
		const result = evaluateM3(passingM3((spec) => { spec.responses[0].flushMode = "always"; }));
		expect(failedIds(result)).toEqual(["responses"]);
	});

	it("fails `logs-arrived` and `invocations-found` for missing logs", () => {
		const result = evaluateM3(passingM3((spec) => { spec.queries.R = [{ reports: "0" }]; spec.responses[3].requestId = "gone"; }));
		expect(failedIds(result)).toEqual(expect.arrayContaining(["logs-arrived", "invocations-found"]));
	});

	it("fails `immediate-first` when the first invocation wrote too few documents", () => {
		const result = evaluateM3(passingM3((spec) => { spec.streams[0].invocations[0].docs.pop(); }));
		expect(failedIds(result)).toContain("immediate-first");
	});

	it("fails `skipped-writes-nothing` when the skipped invocation wrote a document", () => {
		const result = evaluateM3(passingM3((spec) => { spec.streams[0].invocations[1].docs = [coldStartDoc(serviceOf("m3"))]; }));
		expect(failedIds(result)).toContain("skipped-writes-nothing");
		expect(detailOf(result, "skipped-writes-nothing")).toContain("invocation 2");
	});

	it("fails `skipped-writes-nothing` and `carried-over` when no invocation skipped the flush", () => {
		const result = evaluateM3(passingM3((spec) => { spec.responses.forEach((response) => { response.flushed = true; }); }));
		expect(failedIds(result)).toEqual(expect.arrayContaining(["skipped-writes-nothing", "carried-over"]));
		expect(detailOf(result, "skipped-writes-nothing")).toContain("no invocation skipped the flush");
	});

	it("fails `carried-over` when the skipped invocation is the last in its stream", () => {
		const result = evaluateM3(passingM3((spec) => {
			spec.responses[3].flushed = false;
			spec.streams[0].invocations[3].docs = [];
		}));
		expect(failedIds(result)).toContain("carried-over");
		expect(detailOf(result, "carried-over")).toContain("the skipped invocation had no later invocation in its environment; run again");
	});

	it("fails `carried-over` when the next flush holds only its own values", () => {
		const result = evaluateM3(passingM3((spec) => { spec.streams[0].invocations[2].docs = batchedDocs(serviceOf("m3"), [makeRecord(2)]); }));
		expect(failedIds(result)).toContain("carried-over");
		expect(detailOf(result, "carried-over")).toContain("holds 3 ReadLatency value(s), expected 6");
	});

	it("fails `carried-over` when the skipped invocation is in no new stream", () => {
		const result = evaluateM3(passingM3((spec) => { spec.responses[1].requestId = "elsewhere"; }));
		expect(failedIds(result)).toEqual(expect.arrayContaining(["invocations-found", "carried-over"]));
		expect(detailOf(result, "carried-over")).toContain("not found in any new stream");
	});

	it("fails `endpoint-error`, `dimensions`, `no-empty-warning` and `metric-counts` for their inputs", () => {
		expect(failedIds(evaluateM3(passingM3(undefined, { statuses: [200, 200, 200, 200, 301] })))).toEqual(["endpoint-error"]);
		expect(failedIds(evaluateM3(passingM3((spec) => { spec.streams[0].invocations[3].docs[0]._aws.CloudWatchMetrics[0].Dimensions = [["operation", "service"]]; })))).toEqual(["dimensions"]);
		expect(failedIds(evaluateM3(passingM3((spec) => { spec.streams[0].init.push(`${EMPTY_STORE_WARNING}\n`); })))).toEqual(["no-empty-warning"]);
		expect(failedIds(evaluateM3(passingM3((spec) => { spec.metrics["cache-write/WriteLatency"][0].SampleCount -= 1; })))).toEqual(["metric-counts"]);
	});
});

describe("evaluateM4", () => {
	it("passes for three new environments, each with one ColdStart document at Init", () => {
		const result = evaluateM4(passingM4());
		expect(failedIds(result)).toEqual([]);
		expect(ids(result)).toEqual(["responses", "logs-arrived", "init-order", "coldstart-document", "no-coldstart-after-start", "query-a-b", "metric-sum", "dimensions", "no-empty-warning"]);
		expect(result.notes[0]).toContain("3 new environment(s)");
	});

	it("fails `responses` for repeated request ids and a wrong initType", () => {
		const repeated = evaluateM4(passingM4((spec) => { spec.responses[1].requestId = spec.responses[0].requestId; }));
		expect(failedIds(repeated)).toContain("responses");
		expect(detailOf(repeated, "responses")).toContain("different requestId");
		const provisioned = evaluateM4(passingM4((spec) => { spec.responses[0].initType = "provisioned-concurrency"; }));
		expect(detailOf(provisioned, "responses")).toContain("initType");
	});

	it("fails `logs-arrived` when a REPORT line is missing", () => {
		const result = evaluateM4(passingM4((spec) => { spec.queries.R = [{ reports: "2" }]; }));
		expect(failedIds(result)).toEqual(["logs-arrived"]);
	});

	it("fails `init-order` when an environment has no ColdStart document, or the start-up line is wrong", () => {
		const missing = evaluateM4(passingM4((spec) => { spec.streams[0].init.pop(); }));
		expect(failedIds(missing)).toEqual(["init-order"]);
		expect(detailOf(missing, "init-order")).toContain("no ColdStart line");
		const wrong = evaluateM4(passingM4((spec) => { spec.streams[1].init[0] = "[PowertoolsInit] tracer=none logger=off metrics=off\n"; }));
		expect(failedIds(wrong)).toEqual(["init-order"]);
		expect(detailOf(wrong, "init-order")).toContain("metrics=off");
	});

	it("fails `init-order` when the ColdStart document comes before the start-up line", () => {
		const result = evaluateM4(passingM4((spec) => { spec.streams[2].init.reverse(); }));
		expect(failedIds(result)).toEqual(["init-order"]);
		expect(detailOf(result, "init-order")).toContain("not after the start-up line");
	});

	it("fails `coldstart-document` when the ColdStart document also holds CacheMiss", () => {
		const result = evaluateM4(passingM4((spec) => {
			const doc = spec.streams[0].init[1];
			doc.CacheMiss = 1;
			doc._aws.CloudWatchMetrics[0].Metrics.push({ Name: "CacheMiss", Unit: "Count" });
		}));
		expect(failedIds(result)).toEqual(["coldstart-document", "dimensions"]);
		expect(detailOf(result, "coldstart-document")).toContain("also holds CacheMiss");
	});

	it("fails `coldstart-document` for a wrong value, operation, unit or service", () => {
		const value = evaluateM4(passingM4((spec) => { spec.streams[0].init[1].ColdStart = 2; }));
		expect(detailOf(value, "coldstart-document")).toContain("ColdStart value is 2");
		const operation = evaluateM4(passingM4((spec) => { spec.streams[0].init[1].operation = "endpoint-request"; }));
		expect(detailOf(operation, "coldstart-document")).toContain("expected \"lambda-init\"");
		const unit = evaluateM4(passingM4((spec) => { spec.streams[0].init[1]._aws.CloudWatchMetrics[0].Metrics[0].Unit = "Milliseconds"; }));
		expect(detailOf(unit, "coldstart-document")).toContain("expected [{\"Name\":\"ColdStart\",\"Unit\":\"Count\"}]");
		const service = evaluateM4(passingM4((spec) => { spec.streams[0].init[1].service = "elsewhere"; }));
		expect(detailOf(service, "coldstart-document")).toContain("elsewhere");
	});

	it("fails `no-coldstart-after-start` and `init-order` when a ColdStart document follows START", () => {
		const result = evaluateM4(passingM4((spec) => { spec.streams[0].invocations[0].docs.push(coldStartDoc(serviceOf("m4"))); }));
		expect(failedIds(result)).toEqual(expect.arrayContaining(["no-coldstart-after-start", "init-order"]));
		expect(detailOf(result, "no-coldstart-after-start")).toContain("after START RequestId");
	});

	it("fails `query-a-b` and `metric-sum` when the counts differ", () => {
		const result = evaluateM4(passingM4((spec) => { spec.queries.B = [{ newEnvironments: "2" }]; }));
		expect(failedIds(result)).toEqual(["query-a-b", "metric-sum"]);
		expect(detailOf(result, "query-a-b")).toContain("Query A has 3 row(s) but Query B newEnvironments is 2");
	});

	it("fails `query-a-b` for a row with another operation", () => {
		const result = evaluateM4(passingM4((spec) => { spec.queries.A[0].operation = "cache-read"; }));
		expect(failedIds(result)).toEqual(["query-a-b"]);
	});

	it("fails `metric-sum` when CloudWatch has fewer ColdStart values", () => {
		const result = evaluateM4(passingM4((spec) => { spec.metrics["lambda-init/ColdStart"][0].Sum = 2; }));
		expect(failedIds(result)).toEqual(["metric-sum"]);
		expect(detailOf(result, "metric-sum")).toContain("ColdStart Sum for operation=lambda-init is 2, Query B newEnvironments is 3");
	});

	it("fails `dimensions` and `no-empty-warning` for their inputs", () => {
		expect(failedIds(evaluateM4(passingM4((spec) => { spec.streams[1].invocations[0].docs[0].service = "x"; })))).toEqual(["dimensions"]);
		expect(failedIds(evaluateM4(passingM4((spec) => { spec.streams[1].init.push(`${EMPTY_STORE_WARNING}\n`); })))).toEqual(["no-empty-warning"]);
	});
});

describe("evaluateM5", () => {
	it("passes when the start-up line says metrics=off and no stream has an EMF line", () => {
		const result = evaluateM5(passingM5());
		expect(failedIds(result)).toEqual([]);
		expect(ids(result)).toEqual(["responses", "logs-arrived", "start-up-line", "no-emf"]);
	});

	it("fails `responses` for a handler state with metrics on", () => {
		const result = evaluateM5(passingM5((spec) => { spec.responses[0].state = { tracer: false, logger: false, metrics: true }; }));
		expect(failedIds(result)).toEqual(["responses"]);
	});

	it("fails `logs-arrived` and does not accept an empty result when the logs have not arrived", () => {
		const result = evaluateM5(passingM5((spec) => { spec.streams = []; spec.queries.R = []; }));
		expect(failedIds(result)).toEqual(expect.arrayContaining(["logs-arrived", "start-up-line"]));
		expect(detailOf(result, "logs-arrived")).toContain("expected at least 2");
	});

	it("fails `start-up-line` when it is missing or says metrics=on", () => {
		const missing = evaluateM5(passingM5((spec) => { spec.streams[0].init = []; }));
		expect(failedIds(missing)).toEqual(["start-up-line"]);
		expect(detailOf(missing, "start-up-line")).toContain("missing start-up line");
		const on = evaluateM5(passingM5((spec) => { spec.streams[0].init = ["[PowertoolsInit] tracer=none logger=off metrics=on\n"]; }));
		expect(failedIds(on)).toEqual(["start-up-line"]);
		expect(detailOf(on, "start-up-line")).toContain("expected metrics=off");
	});

	it("fails `start-up-line` when the line comes after START", () => {
		const result = evaluateM5(passingM5((spec) => {
			spec.streams[0].init = [];
			spec.streams[0].invocations[0].docs = ["[PowertoolsInit] tracer=none logger=off metrics=off\n"];
		}));
		expect(failedIds(result)).toEqual(["start-up-line"]);
		expect(detailOf(result, "start-up-line")).toContain("comes after the first START RequestId");
	});

	it("fails `no-emf` for an EMF line in a stream, and for a Query D row", () => {
		const inStream = evaluateM5(passingM5((spec) => { spec.streams[0].invocations[1].docs.push(coldStartDoc(serviceOf("m5"))); }));
		expect(failedIds(inStream)).toEqual(["no-emf"]);
		expect(detailOf(inStream, "no-emf")).toContain("1 EMF line(s), expected none");
		const inQuery = evaluateM5(passingM5((spec) => { spec.queries.D = [{ "@message": "{\"_aws\":{}}" }]; }));
		expect(failedIds(inQuery)).toEqual(["no-emf"]);
		expect(detailOf(inQuery, "no-emf")).toContain("Query D returned 1 EMF row(s)");
	});
});

describe("evaluateM6", () => {
	it("passes when no stream has a [PowertoolsInit] line or an EMF line", () => {
		const result = evaluateM6(passingM6());
		expect(failedIds(result)).toEqual([]);
		expect(ids(result)).toEqual(["responses", "logs-arrived", "no-start-up-line", "no-emf"]);
	});

	it("fails `responses` for a wrong run", () => {
		const result = evaluateM6(passingM6((spec) => { spec.responses[1].run = "m5"; }));
		expect(failedIds(result)).toEqual(["responses"]);
	});

	it("fails `logs-arrived` when a stream holds too few REPORT lines", () => {
		const data = passingM6();
		data.streams[0].events = data.streams[0].events.filter((event) => !event.message.startsWith("REPORT RequestId: m6-request-2"));
		expect(failedIds(evaluateM6(data))).toEqual(["logs-arrived"]);
	});

	it("fails `no-start-up-line` for a [PowertoolsInit] line", () => {
		const result = evaluateM6(passingM6((spec) => { spec.streams[0].init.push("[PowertoolsInit] tracer=none logger=off metrics=off\n"); }));
		expect(failedIds(result)).toEqual(["no-start-up-line"]);
		expect(detailOf(result, "no-start-up-line")).toContain("1 [PowertoolsInit] line(s), expected none");
	});

	it("fails `no-emf` for an EMF line", () => {
		const result = evaluateM6(passingM6((spec) => { spec.streams[0].invocations[0].docs.push(emfDoc(serviceOf("m6"), "cache-read", [["CacheMiss", "Count", [1]]])); }));
		expect(failedIds(result)).toEqual(["no-emf"]);
	});
});

describe("evaluateFixCheck and parseFixCheckLine", () => {
	const finalDoc = { operation: "endpoint-request", EndpointLatency: [2, 3], EndpointError: 1 };
	const good = () => ({ namespaceLineCount: 1, child: { active: true, steps: [...FIX_CHECK_EXPECTED_STEPS], finalDoc } });

	it("passes for one NAMESPACE_MAX_LENGTH line and the documents 1,0,0,0,1", () => {
		const result = evaluateFixCheck(good());
		expect(result.pass).toBe(true);
		expect(result.failure).toBeNull();
		expect(result.values).toEqual({ namespaceLineCount: 1, documentsPerStep: "1,0,0,0,1", active: true });
	});

	it("fails with the counts when the package writes two documents during the last two records", () => {
		const result = evaluateFixCheck({ ...good(), child: { active: true, steps: [1, 0, 1, 1, 0], finalDoc: null } });
		expect(result.pass).toBe(false);
		expect(result.failure).toBe("The package does not hold the batching fix: documents per step 1,0,1,1,0 (expected 1,0,0,0,1)");
	});

	it.each([0, 2])("fails for %i NAMESPACE_MAX_LENGTH lines", (count) => {
		const result = evaluateFixCheck({ ...good(), namespaceLineCount: count });
		expect(result.pass).toBe(false);
		expect(result.failure).toContain(`is on ${count} line(s)`);
	});

	it("fails when the child printed nothing usable", () => {
		for (const child of [null, undefined, {}, { active: true, steps: [1, 0] }, { active: true, steps: "x" }]) {
			const result = evaluateFixCheck({ namespaceLineCount: 1, child });
			expect(result.pass).toBe(false);
			expect(result.failure).toContain("no usable FIXCHECK result");
			expect(result.values.documentsPerStep).toBe("unknown");
		}
	});

	it("fails when the helper is not active", () => {
		const result = evaluateFixCheck({ ...good(), child: { ...good().child, active: false } });
		expect(result.pass).toBe(false);
		expect(result.failure).toContain("not active");
	});

	it.each([
		["another operation", { ...finalDoc, operation: "cache-read" }],
		["other latencies", { ...finalDoc, EndpointLatency: [2] }],
		["no error", { operation: "endpoint-request", EndpointLatency: [2, 3] }],
		["no document", null]
	])("fails when the last document has %s", (_name, doc) => {
		const result = evaluateFixCheck({ ...good(), child: { ...good().child, finalDoc: doc } });
		expect(result.pass).toBe(false);
		expect(result.failure).toContain("the last document is");
	});

	it("parses the last FIXCHECK line and ignores other output", () => {
		expect(parseFixCheckLine("noise\nFIXCHECK {\"active\":true,\"steps\":[1,0,0,0,1],\"finalDoc\":null}\n").steps).toEqual([1, 0, 0, 0, 1]);
		expect(parseFixCheckLine("FIXCHECK {\"a\":1}\nFIXCHECK {\"a\":2}").a).toBe(2);
		expect(parseFixCheckLine("")).toBeNull();
		expect(parseFixCheckLine("FIXCHECK not-json")).toBeNull();
		expect(parseFixCheckLine("FIXCHECK [1,2]")).toBeNull();
		expect(parseFixCheckLine(undefined)).toBeNull();
	});
});

describe("streams that hold no invocation of the condition", () => {
	// Lambda can start an environment with an earlier condition's settings just after a condition
	// starts. Its stream is new, but it holds none of the condition's invocations (run 5617938d, M5)
	const STRAY = "2026/12/20/[$LATEST]stray00000000000000000000000000";
	const startUp = (metrics) => `2026-12-20T10:00:00.000Z\tundefined\tINFO\t[PowertoolsInit] tracer=none logger=off metrics=${metrics}\n`;
	const strayStream = (init, invocations = []) => ({ name: STRAY, init, invocations });
	const NOTE_PREFIX = `stream ${STRAY} holds no invocation of this condition and was not checked`;

	it("M5 passes for the stray stream of run 5617938d: metrics=on, a ColdStart document of M3 and no START line", () => {
		const result = evaluateM5(passingM5((spec) => {
			spec.streams.push(strayStream([startUp("on"), coldStartDoc(serviceOf("m3"))]));
			spec.queries.D = [{ "@timestamp": "2026-12-20 10:00:00.000", "@logStream": STRAY, "@message": JSON.stringify(coldStartDoc(serviceOf("m3"))) }];
		}));
		expect(failedIds(result)).toEqual([]);
		expect(result.notes).toEqual([
			`${NOTE_PREFIX} (start-up line tracer=none logger=off metrics=on, 1 EMF line(s) with service ${serviceOf("m3")}, 0 START line(s))`,
			"Query D: 1 row(s) from streams that hold no invocation of this condition were not checked"
		]);
	});

	it("M5 still fails for an EMF line or a Query D row of a stream that holds its invocations", () => {
		const inStream = evaluateM5(passingM5((spec) => {
			spec.streams.push(strayStream([startUp("on")]));
			spec.streams[0].invocations[0].docs.push(coldStartDoc(serviceOf("m5")));
		}));
		expect(failedIds(inStream)).toEqual(["no-emf"]);
		expect(detailOf(inStream, "no-emf")).not.toContain(STRAY);
		const inQuery = evaluateM5(passingM5((spec) => {
			spec.queries.D = [{ "@logStream": spec.streams[0].name, "@message": "{\"_aws\":{}}" }];
		}));
		expect(failedIds(inQuery)).toEqual(["no-emf"]);
	});

	it("M5 still fails `start-up-line` when the stream of its invocations says metrics=on", () => {
		const result = evaluateM5(passingM5((spec) => {
			spec.streams.push(strayStream([startUp("off")]));
			spec.streams[0].init = [startUp("on")];
		}));
		expect(failedIds(result)).toEqual(["start-up-line"]);
		expect(detailOf(result, "start-up-line")).not.toContain(STRAY);
	});

	it("M6 does not check a [PowertoolsInit] line of a stream without its invocations, and notes it", () => {
		const result = evaluateM6(passingM6((spec) => { spec.streams.push(strayStream([startUp("off")])); }));
		expect(failedIds(result)).toEqual([]);
		expect(result.notes).toEqual([`${NOTE_PREFIX} (start-up line tracer=none logger=off metrics=off, 0 EMF line(s), 0 START line(s))`]);
	});

	it("M4 counts only the Query A rows of the streams that hold its invocations", () => {
		const result = evaluateM4(passingM4((spec) => {
			spec.streams.push(strayStream([startUp("on"), coldStartDoc(serviceOf("m3"))]));
			spec.queries.A.push({ "@logStream": STRAY, operation: "lambda-init", ColdStart: "1" });
		}));
		expect(failedIds(result)).toEqual([]);
		expect(detailOf(result, "query-a-b")).toContain("Query A has 3 row(s) = Query B newEnvironments 3");
		expect(result.notes).toEqual([
			"3 new environment(s) started for 3 concurrent invocations",
			`${NOTE_PREFIX} (start-up line tracer=none logger=off metrics=on, 1 EMF line(s) with service ${serviceOf("m3")}, 0 START line(s))`,
			"Query A: 1 row(s) from streams that hold no invocation of this condition were not checked"
		]);
	});

	it("M1 does not attribute or check the invocations of a request id that no response has", () => {
		const result = evaluateM1(passingM1((spec) => {
			spec.streams.push(strayStream([startUp("on")], [{ requestId: "other-request", docs: batchedDocs(serviceOf("m2"), [makeRecord()]) }]));
		}));
		expect(failedIds(result)).toEqual([]);
		expect(result.notes).toEqual([`${NOTE_PREFIX} (start-up line tracer=none logger=off metrics=on, 3 EMF line(s) with service ${serviceOf("m2")}, 1 START line(s))`]);
	});

	it("keeps an Insights row that has no @logStream field, so it is still checked", () => {
		const result = evaluateM6(passingM6((spec) => { spec.queries.D = [{ "@message": "{\"_aws\":{}}" }]; }));
		expect(failedIds(result)).toEqual(["no-emf"]);
		expect(result.notes).toEqual([]);
	});
});

describe("Property: evaluators on generated data", () => {
	// An error status is placed at a generated position, so every generated input holds at least one status of 400 or more
	const okStatus = fc.constantFrom(200, 201, 204, 301);
	const errorStatus = fc.constantFrom(400, 403, 404, 500, 503);
	const statusList = fc.tuple(fc.array(okStatus, { minLength: 4, maxLength: 4 }), errorStatus, fc.integer({ min: 0, max: 4 }))
		.map(([oks, error, position]) => [...oks.slice(0, position), error, ...oks.slice(position)]);
	const offsets = (count) => fc.array(fc.integer({ min: 0, max: 5000 }), { minLength: count, maxLength: count });

	it("Property: M1 passes for any latencies and any statuses that include an error", () => {
		fc.assert(fc.property(statusList, offsets(4), (statuses, latencyOffsets) => {
			const result = evaluateM1(passingM1(undefined, { statuses, offsets: latencyOffsets }));
			expect(failedIds(result)).toEqual([]);
		}), { numRuns: 100 });
	});

	it("Property: M2 passes for any latencies and any statuses that include an error", () => {
		fc.assert(fc.property(statusList, offsets(3), (statuses, latencyOffsets) => {
			expect(failedIds(evaluateM2(passingM2(undefined, { statuses, offsets: latencyOffsets })))).toEqual([]);
		}), { numRuns: 100 });
	});

	it("Property: M3 passes for any latencies and any statuses that include an error", () => {
		fc.assert(fc.property(statusList, offsets(4), (statuses, latencyOffsets) => {
			expect(failedIds(evaluateM3(passingM3(undefined, { statuses, offsets: latencyOffsets })))).toEqual([]);
		}), { numRuns: 100 });
	});

	it("Property: a SampleCount one short fails only metric-counts, for each metric that has samples", () => {
		const keys = ["cache-read/CacheMiss", "cache-read/ReadLatency", "cache-write/WriteLatency", "endpoint-request/EndpointLatency", "endpoint-request/EndpointError"];
		fc.assert(fc.property(fc.constantFrom(...keys), statusList, offsets(4), (key, statuses, latencyOffsets) => {
			const result = evaluateM1(passingM1((spec) => { spec.metrics[key][0].SampleCount -= 1; }, { statuses, offsets: latencyOffsets }));
			expect(failedIds(result)).toEqual(["metric-counts"]);
			expect(detailOf(result, "metric-counts")).toContain(key);
		}), { numRuns: 100 });
	});

	it("Property: a second document for one operation of a batched M1 invocation fails batched-later and names the invocation and the operation", () => {
		const operations = ["cache-read", "cache-write", "endpoint-request"];
		fc.assert(fc.property(fc.integer({ min: 0, max: 2 }), fc.integer({ min: 1, max: 3 }), statusList, (operationIndex, invocationIndex, statuses) => {
			const result = evaluateM1(passingM1((spec) => {
				const docs = spec.streams[0].invocations[invocationIndex].docs;
				docs.push(structuredClone(docs[operationIndex]));
			}, { statuses }));
			expect(failedIds(result)).toContain("batched-later");
			const detail = detailOf(result, "batched-later");
			expect(detail).toContain(`invocation ${invocationIndex + 1} `);
			expect(detail).toContain(`2 ${operations[operationIndex]} documents, expected 1`);
		}), { numRuns: 100 });
	});

	it("Property: streams that hold none of the condition's invocations change no check, and each gets one note", () => {
		const builders = { M1: [evaluateM1, passingM1], M2: [evaluateM2, passingM2], M3: [evaluateM3, passingM3], M4: [evaluateM4, passingM4], M5: [evaluateM5, passingM5], M6: [evaluateM6, passingM6] };
		const otherService = fc.constantFrom("m1", "m2", "m3", "m4", "m5", "m6").map(serviceOf);
		const line = fc.oneof(
			fc.constantFrom("on", "off").map((metrics) => `2026-12-20T10:00:00.000Z\tundefined\tINFO\t[PowertoolsInit] tracer=none logger=off metrics=${metrics}\n`),
			otherService.map((service) => coldStartDoc(service)),
			otherService.map((service) => batchedDocs(service, [makeRecord()])[0]),
			fc.constant(`${EMPTY_STORE_WARNING}\n`)
		);
		// Request ids of the generated invocations start with "stray-", which no response has
		const strayInvocation = fc.tuple(fc.integer({ min: 0, max: 999 }), fc.array(line, { maxLength: 3 }))
			.map(([n, docs]) => ({ requestId: `stray-${n}`, docs }));
		const stray = fc.tuple(fc.array(line, { maxLength: 4 }), fc.array(strayInvocation, { maxLength: 2 }));
		fc.assert(fc.property(fc.constantFrom(...Object.keys(builders)), fc.array(stray, { minLength: 1, maxLength: 3 }), (id, strays) => {
			const [evaluate, passing] = builders[id];
			const baseline = evaluate(passing());
			const result = evaluate(passing((spec) => {
				strays.forEach(([init, invocations], i) => {
					spec.streams.push({ name: `2026/12/20/[$LATEST]stray${i}`, init, invocations });
				});
			}));
			expect(result.checks).toEqual(baseline.checks);
			expect(result.notes).toHaveLength(baseline.notes.length + strays.length);
		}), { numRuns: 100 });
	});

	it("Property: exitCodeFor is 0 exactly when every condition has the status Pass", () => {
		const status = fc.constantFrom("Pass", "Fail", undefined);
		fc.assert(fc.property(fc.array(status, { minLength: 6, maxLength: 6 }), (statuses) => {
			const results = {};
			statuses.forEach((value, i) => {
				if (value !== undefined) {
					results[`M${i + 1}`] = { status: value };
				}
			});
			const oracle = statuses.every((value) => value === "Pass") ? 0 : 1;
			expect(exitCodeFor(results, {})).toBe(oracle);
		}), { numRuns: 100 });
	});
});
