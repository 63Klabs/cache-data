/**
 * Unit tests of the pure evaluators of scripts/lib/verify-coldstart/evaluators.mjs.
 *
 * Each condition has a passing input and failing inputs. No process is started and
 * no AWS or network call is made.
 *
 * Spec: .kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on (Requirement 12.20)
 */

import { describe, it, expect } from "@jest/globals";
import {
	evaluateC1, evaluateC2, evaluateC3, evaluateC4, evaluateC5, evaluateC6,
	evaluateCondition, exitCodeFor, makeResult
} from "../../../scripts/lib/verify-coldstart/evaluators.mjs";
import {
	emfLine, makeResponse, makeResponses, makeStream,
	passingC1, passingC2, passingC3, passingC4, passingC5, passingC6
} from "./sample-data.mjs";

const failedIds = (result) => result.checks.filter((item) => !item.pass).map((item) => item.id);
const detailOf = (result, id) => result.checks.find((item) => item.id === id).detail;

describe("evaluateC1", () => {
	it("passes for one environment with the Init lines in order", () => {
		const result = evaluateC1(passingC1());
		expect(failedIds(result)).toEqual([]);
		expect(result.status).toBe("Pass");
	});

	it("fails when a ColdStart line is emitted after START", () => {
		const data = passingC1();
		data.streams = [makeStream("s1", { coldStarts: 0, coldStartAfterStart: true, requestIds: ["req-1"] })];
		const result = evaluateC1(data);
		expect(result.status).toBe("Fail");
		expect(failedIds(result)).toEqual(expect.arrayContaining(["init-order", "no-coldstart-after-start"]));
		expect(detailOf(result, "no-coldstart-after-start")).toContain("after START");
	});

	it("fails when the ColdStart operation is not lambda-init", () => {
		const data = passingC1();
		data.streams = [makeStream("s1", { coldStartOverrides: { operation: "endpoint-request" }, requestIds: ["req-1"] })];
		data.queries.A = [{ "@logStream": "s1", operation: "endpoint-request", ColdStart: "1" }];
		const result = evaluateC1(data);
		expect(failedIds(result)).toEqual(expect.arrayContaining(["init-order", "query-a-b"]));
		expect(detailOf(result, "query-a-b")).toContain("endpoint-request");
	});

	it("fails when one environment has two ColdStart lines", () => {
		const data = passingC1();
		data.streams = [makeStream("s1", { coldStarts: 2, requestIds: ["req-1"] })];
		const result = evaluateC1(data);
		expect(failedIds(result)).toContain("init-order");
		expect(detailOf(result, "init-order")).toContain("2 ColdStart lines");
	});

	it("fails when Query A and Query B counts differ", () => {
		const data = passingC1();
		data.queries.B = [{ newEnvironments: "2" }];
		const result = evaluateC1(data);
		expect(failedIds(result)).toEqual(["query-a-b"]);
		expect(detailOf(result, "query-a-b")).toContain("1 row(s) but Query B newEnvironments is 2");
	});

	it("fails when the start-up line is missing", () => {
		const data = passingC1();
		data.streams = [makeStream("s1", { startUp: null, requestIds: ["req-1"] })];
		const result = evaluateC1(data);
		expect(failedIds(result)).toContain("init-order");
		expect(detailOf(result, "init-order")).toContain("missing start-up line");
	});

	it("fails when the start-up line says metrics=off", () => {
		const data = passingC1();
		data.streams = [makeStream("s1", { startUp: "off", requestIds: ["req-1"] })];
		expect(detailOf(evaluateC1(data), "init-order")).toContain("metrics=off");
	});

	it("fails when the ColdStart line comes before the start-up line", () => {
		const data = passingC1();
		const stream = makeStream("s1", { requestIds: ["req-1"] });
		const [initStart, startUp, cold, ...rest] = stream.events;
		data.streams = [{ name: "s1", events: [initStart, cold, startUp, ...rest] }];
		expect(detailOf(evaluateC1(data), "init-order")).toContain("not after the start-up line");
	});

	it("fails when Query A has no rows and no stream exists", () => {
		const result = evaluateC1({ responses: [], streams: [], queries: { A: [], B: [] } });
		expect(failedIds(result)).toEqual(expect.arrayContaining(["responses", "init-order", "query-a-b"]));
	});

	it("fails when a response has the wrong initType or state", () => {
		const data = passingC1();
		data.responses[0] = makeResponse("c1", { initType: "provisioned-concurrency" });
		data.responses[1] = makeResponse("c1", { state: { tracer: false, logger: false, metrics: false } });
		const result = evaluateC1(data);
		expect(failedIds(result)).toEqual(["responses"]);
		expect(detailOf(result, "responses")).toContain("initType");
		expect(detailOf(result, "responses")).toContain("state");
	});

	it("fails when an invocation returned an error", () => {
		const data = passingC1();
		data.responses[2] = { error: "FunctionError Unhandled: boom" };
		expect(detailOf(evaluateC1(data), "responses")).toContain("response 3 failed");
	});
});

describe("evaluateC2", () => {
	it("passes with 200 responses, lambda-init rows and three endpoint rows without ColdStart", () => {
		expect(failedIds(evaluateC2(passingC2()))).toEqual([]);
	});

	it("fails when the endpoint status is not 200", () => {
		const data = passingC2();
		data.responses[1] = makeResponse("c2", { mode: "endpoint", endpointStatus: 503, requestId: "req-2" });
		const result = evaluateC2(data);
		expect(failedIds(result)).toEqual(["responses"]);
		expect(detailOf(result, "responses")).toContain("endpointStatus 503");
	});

	it("fails when an endpoint-request row carries ColdStart", () => {
		const data = passingC2();
		data.queries.C[0].ColdStart = "1";
		const result = evaluateC2(data);
		expect(failedIds(result)).toEqual(["query-c"]);
	});

	it("fails when Query C has fewer rows than invocations", () => {
		const data = passingC2();
		data.queries.C = data.queries.C.slice(0, 2);
		expect(detailOf(evaluateC2(data), "query-c")).toContain("2 row(s), expected 3");
	});

	it("fails when Query A has an endpoint-request row", () => {
		const data = passingC2();
		data.queries.A[0].operation = "endpoint-request";
		expect(failedIds(evaluateC2(data))).toContain("query-a-b");
	});
});

describe("evaluateC3", () => {
	it("passes when the metric sum equals the new environments", () => {
		const result = evaluateC3(passingC3());
		expect(failedIds(result)).toEqual([]);
		expect(result.notes[0]).toContain("3 new environment(s)");
	});

	it("passes with fewer than three environments when the counts match, and notes the number", () => {
		const data = passingC3();
		data.streams = data.streams.slice(0, 2);
		data.queries.A = data.queries.A.slice(0, 2);
		data.queries.B = [{ newEnvironments: "2" }];
		data.metrics.lambdaInit = [{ Timestamp: "t", Sum: 2, Unit: "Count" }];
		const result = evaluateC3(data);
		expect(result.status).toBe("Pass");
		expect(result.notes[0]).toContain("2 new environment(s)");
	});

	it("fails when the metric sum differs from the new environments", () => {
		const data = passingC3();
		data.metrics.lambdaInit = [{ Timestamp: "t", Sum: 2, Unit: "Count" }];
		const result = evaluateC3(data);
		expect(failedIds(result)).toEqual(["metric-sum"]);
		expect(detailOf(result, "metric-sum")).toContain("Sum for operation=lambda-init is 2");
	});

	it("fails when the metric has no data point", () => {
		const data = passingC3();
		data.metrics.lambdaInit = [];
		expect(failedIds(evaluateC3(data))).toEqual(["metric-sum"]);
	});

	it("fails when the old endpoint-request dimension has a data point", () => {
		const data = passingC3();
		data.metrics.endpointRequest = [{ Timestamp: "t", Sum: 1, Unit: "Count" }];
		expect(failedIds(evaluateC3(data))).toEqual(["no-endpoint-request-metric"]);
	});

	it("fails when a log stream appears in two Query A rows", () => {
		const data = passingC3();
		data.queries.A[1]["@logStream"] = data.queries.A[0]["@logStream"];
		expect(detailOf(evaluateC3(data), "query-a-b")).toContain("more than one Query A row");
	});

	it("fails when two responses share a requestId", () => {
		const data = passingC3();
		data.responses[1].requestId = data.responses[0].requestId;
		expect(detailOf(evaluateC3(data), "responses")).toContain("different requestId");
	});
});

describe("evaluateC4", () => {
	it("passes with metrics=off start-up lines and no EMF row", () => {
		expect(failedIds(evaluateC4(passingC4()))).toEqual([]);
	});

	it("fails when Query D returns EMF rows", () => {
		const data = passingC4();
		data.queries.D = [{ "@logStream": "s", "@message": "{\"_aws\":{}}" }];
		const result = evaluateC4(data);
		expect(failedIds(result)).toEqual(["no-emf"]);
		expect(detailOf(result, "no-emf")).toContain("1 EMF row");
	});

	it("fails when a stream holds an EMF line", () => {
		const data = passingC4();
		data.streams = [makeStream("s1", { startUp: "off", coldStarts: 1, requestIds: ["req-1", "req-2"] })];
		expect(failedIds(evaluateC4(data))).toEqual(["no-emf"]);
	});

	it("fails when the start-up line says metrics=on", () => {
		const data = passingC4();
		data.streams = [makeStream("s1", { startUp: "on", coldStarts: 0, requestIds: ["req-1", "req-2"] })];
		expect(failedIds(evaluateC4(data))).toEqual(["start-up-line"]);
	});

	it("fails when the start-up line is missing", () => {
		const data = passingC4();
		data.streams = [makeStream("s1", { startUp: null, coldStarts: 0, requestIds: ["req-1", "req-2"] })];
		expect(detailOf(evaluateC4(data), "start-up-line")).toContain("missing start-up line");
	});

	it("does not accept an empty result before the REPORT lines have arrived", () => {
		const data = passingC4();
		data.streams = [];
		data.queries.R = [];
		const result = evaluateC4(data);
		expect(failedIds(result)).toEqual(expect.arrayContaining(["logs-arrived", "start-up-line"]));
	});
});

describe("evaluateC5", () => {
	it("passes with no Powertools line and no EMF row", () => {
		expect(failedIds(evaluateC5(passingC5()))).toEqual([]);
	});

	it("fails when a [PowertoolsInit] line is present", () => {
		const data = passingC5();
		data.streams = [makeStream("s1", { startUp: "off", coldStarts: 0, requestIds: ["req-1", "req-2"] })];
		const result = evaluateC5(data);
		expect(failedIds(result)).toEqual(["no-start-up-line"]);
	});

	it("fails when Query D returns EMF rows", () => {
		const data = passingC5();
		data.queries.D = [{ "@logStream": "s", "@message": `${emfLine()}` }];
		expect(failedIds(evaluateC5(data))).toEqual(["no-emf"]);
	});

	it("fails when the state shows a started capability", () => {
		const data = passingC5();
		data.responses[0] = makeResponse("c5", { requestId: "req-1" });
		expect(failedIds(evaluateC5(data))).toEqual(["responses"]);
	});

	it("does not accept an empty result when Insights has not counted the REPORT lines", () => {
		const data = passingC5();
		data.queries.R = [{ reports: "1" }];
		expect(failedIds(evaluateC5(data))).toEqual(["logs-arrived"]);
	});
});

describe("evaluateC6", () => {
	it("passes when every invocation ran on provisioned concurrency without a ColdStart line", () => {
		const result = evaluateC6(passingC6());
		expect(failedIds(result)).toEqual([]);
		expect(result.notes).toEqual([]);
	});

	it("does not count an on-demand fallback as a failure, and notes it", () => {
		const data = passingC6();
		data.responses = [
			makeResponse("c6", { initType: "provisioned-concurrency", requestId: "req-1" }),
			makeResponse("c6", { initType: "provisioned-concurrency", requestId: "req-2" }),
			makeResponse("c6", { initType: "on-demand", requestId: "req-3" })
		];
		data.streams = [
			makeStream("2026/12/18/[1]pc", { coldStarts: 0, requestIds: ["req-1", "req-2"] }),
			makeStream("2026/12/18/[1]od", { coldStarts: 1, requestIds: ["req-3"] })
		];
		data.queries.A = [{ "@logStream": "2026/12/18/[1]od", operation: "lambda-init", ColdStart: "1" }];
		const result = evaluateC6(data);
		expect(failedIds(result)).toEqual([]);
		expect(result.status).toBe("Pass");
		expect(result.notes[0]).toContain("on-demand");
	});

	it("fails when a provisioned-concurrency stream has a ColdStart line", () => {
		const data = passingC6();
		data.streams = [makeStream("2026/12/18/[1]fff", { coldStarts: 1, requestIds: ["req-1", "req-2", "req-3"] })];
		expect(failedIds(evaluateC6(data))).toEqual(["no-coldstart"]);
	});

	it("fails when Query A has a row from a provisioned-concurrency stream", () => {
		const data = passingC6();
		data.queries.A = [{ "@logStream": "2026/12/18/[1]fff", operation: "lambda-init", ColdStart: "1" }];
		expect(failedIds(evaluateC6(data))).toEqual(["no-coldstart"]);
	});

	it("fails when no invocation ran on provisioned concurrency", () => {
		const data = passingC6();
		data.responses = makeResponses("c6", 3, { initType: "on-demand" });
		const result = evaluateC6(data);
		expect(result.status).toBe("Fail");
		expect(detailOf(result, "responses")).toContain("inconclusive");
	});

	it("fails when the start-up line is missing in the provisioned-concurrency stream", () => {
		const data = passingC6();
		data.streams = [makeStream("2026/12/18/[1]fff", { startUp: null, coldStarts: 0, requestIds: ["req-1", "req-2", "req-3"] })];
		expect(failedIds(evaluateC6(data))).toEqual(["start-up-line"]);
	});
});

describe("makeResult, evaluateCondition and exitCodeFor", () => {
	it("fails a result that has no checks", () => {
		expect(makeResult("C1", []).status).toBe("Fail");
	});

	it("dispatches by id and rejects an unknown id", () => {
		expect(evaluateCondition("C5", passingC5()).id).toBe("C5");
		expect(() => evaluateCondition("C9", {})).toThrow("Unknown condition");
	});

	const allPass = () => ({
		C1: evaluateC1(passingC1()), C2: evaluateC2(passingC2()), C3: evaluateC3(passingC3()),
		C4: evaluateC4(passingC4()), C5: evaluateC5(passingC5())
	});

	it("returns 0 when C1 to C5 pass and C6 is not requested", () => {
		expect(exitCodeFor(allPass(), { withC6: false })).toBe(0);
	});

	it("returns 1 when a required condition fails or is missing", () => {
		const failing = allPass();
		failing.C3 = evaluateC3({ responses: [], streams: [], queries: { A: [], B: [] } });
		expect(exitCodeFor(failing, { withC6: false })).toBe(1);
		const missing = allPass();
		delete missing.C5;
		expect(exitCodeFor(missing, { withC6: false })).toBe(1);
	});

	it("ignores a failed C6 without --with-c6 and counts it with --with-c6", () => {
		const results = { ...allPass(), C6: evaluateC6({ responses: [], streams: [], queries: { A: [], R: [] } }) };
		expect(exitCodeFor(results, { withC6: false })).toBe(0);
		expect(exitCodeFor(results, { withC6: true })).toBe(1);
	});

	it("returns 1 with --with-c6 when C6 did not run", () => {
		expect(exitCodeFor(allPass(), { withC6: true })).toBe(1);
	});

	it("returns 0 with --with-c6 when C6 passes", () => {
		expect(exitCodeFor({ ...allPass(), C6: evaluateC6(passingC6()) }, { withC6: true })).toBe(0);
	});
});
