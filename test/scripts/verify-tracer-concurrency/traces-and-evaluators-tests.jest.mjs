/**
 * Unit tests of the trace parser and the evaluators of the tracer concurrency verification
 * (scripts/lib/verify-tracer-concurrency/traces.mjs and evaluators.mjs).
 *
 * Each check of T1 to T3 has a passing input and at least one failing input. The failing
 * trees include the v1.4.1 defect shape, where the second operation of each kind is nested
 * under the first.
 *
 * Pure: no process, no file and no AWS or network call.
 *
 * Spec: .kiro/specs/1-4-2-powertools-tracer-concurrent-cache-and-endpoint (Requirement 12, task 10)
 */
import { describe, it, expect } from "@jest/globals";
import {
	FIX_CHECK_EXPECTED,
	countCodeLines,
	evaluateCondition,
	evaluateFixCheck,
	exitCodeFor,
	expectedParentId,
	invocationsOf,
	makeResult
} from "../../../scripts/lib/verify-tracer-concurrency/evaluators.mjs";
import { getCondition } from "../../../scripts/lib/verify-tracer-concurrency/conditions.mjs";
import {
	analyzeTrace,
	flattenDocuments,
	flattenTrace,
	isValidTraceId,
	parseTraceHeader,
	renderTree
} from "../../../scripts/lib/verify-tracer-concurrency/traces.mjs";
import { STREAM, collectedFor, invocation, segmentId, traceId } from "./sample-data.mjs";

const checkOf = (result, id) => result.checks.find((item) => item.id === id);

describe("parseTraceHeader()", () => {
	it("reads Root, Parent and Sampled, and ignores other fields", () => {
		expect(parseTraceHeader(`Root=${traceId(1)};Parent=${segmentId(1, 0)};Sampled=1;Lineage=1:abc:0`)).toEqual({ root: traceId(1), parent: segmentId(1, 0), sampled: true });
		expect(parseTraceHeader(`Root=${traceId(1)};Parent=${segmentId(1, 0)};Sampled=0`).sampled).toBe(false);
	});

	it("returns null fields for a missing, malformed or non-string header", () => {
		for (const header of [undefined, null, 42, "", "Root=x;Parent=y;Sampled=yes"]) {
			expect(parseTraceHeader(header)).toEqual({ root: null, parent: null, sampled: null });
		}
	});

	it("checks the trace id format", () => {
		expect(isValidTraceId(traceId(1))).toBe(true);
		expect(isValidTraceId("1-6b2a960d-short")).toBe(false);
		expect(isValidTraceId(`${traceId(1)} --output text`)).toBe(false);
	});
});

describe("flattenTrace()", () => {
	it("gives the same nodes and parents for nested documents and for separate subsegment documents", () => {
		const nested = flattenTrace(invocation({ conditionId: "T1", index: 1 }).trace);
		const separate = flattenTrace(invocation({ conditionId: "T1", index: 1, separateDocuments: true }).trace);
		const key = (nodes) => nodes.map((node) => `${node.id}<${node.parentId}`).sort();
		expect(key(separate)).toEqual(key(nested));
		expect(nested.filter((node) => node.name === "cache-read")).toHaveLength(2);
	});

	it("keeps each id once and skips a document that is not JSON", () => {
		const doc = { id: segmentId(1, 5), name: "cache-read", parent_id: segmentId(1, 1), type: "subsegment", start_time: 1, end_time: 2 };
		const nodes = flattenTrace({ Segments: [{ Document: JSON.stringify(doc) }, { Document: JSON.stringify(doc) }, { Document: "{not json" }] });
		expect(nodes).toHaveLength(1);
		expect(nodes[0]).toMatchObject({ id: segmentId(1, 5), parentId: segmentId(1, 1), closed: true });
	});

	it("marks an in-progress subsegment as not closed", () => {
		const [node] = flattenDocuments([{ id: segmentId(1, 5), name: "cache-read", parent_id: segmentId(1, 1), in_progress: true, start_time: 1 }]);
		expect(node.closed).toBe(false);
	});

	it("returns no node for a trace without segments", () => {
		expect(flattenTrace({})).toEqual([]);
		expect(flattenTrace(undefined)).toEqual([]);
	});
});

describe("analyzeTrace()", () => {
	it("finds every package subsegment under the expected parent with its own DynamoDB child", () => {
		const nodes = flattenTrace(invocation({ conditionId: "T1", index: 1 }).trace);
		const analysis = analyzeTrace(nodes, segmentId(1, 1));
		expect(analysis.counts).toEqual({ "cache-read": 2, "cache-write": 2, "endpoint-request": 2 });
		expect(analysis.misparented).toEqual([]);
		expect(analysis.missingDynamo).toEqual([]);
		expect(analysis.strayDynamo).toEqual([]);
		expect(analysis.expectedParentFound).toBe(true);
	});

	it("names each subsegment nested under another operation in the v1.4.1 defect shape", () => {
		const nodes = flattenTrace(invocation({ conditionId: "T1", index: 1, shape: "nested" }).trace);
		const analysis = analyzeTrace(nodes, segmentId(1, 1));
		expect(analysis.misparented.map((item) => `${item.name}<${item.parentName}`).sort()).toEqual([
			"cache-read<cache-read", "cache-write<cache-write", "cache-write<endpoint-request", "endpoint-request<endpoint-request"
		]);
		expect(analysis.missingDynamo.map((item) => item.name).sort()).toEqual(["cache-read", "cache-write"]);
		// The outer operation of each nested pair holds none: the inner one is the nearest owner of the DynamoDB tree
		expect(analysis.missingDynamo.map((item) => item.id).sort()).toEqual([segmentId(1, 10), segmentId(1, 18)]);
		expect(analysis.strayDynamo).toEqual([]);
	});

	it("assigns both levels of an AWS SDK DynamoDB tree to the cache operation that holds it", () => {
		const nodes = flattenTrace(invocation({ conditionId: "T1", index: 1 }).trace);
		// Premise: the fixture has the live shape cache-read > DynamoDB > AWS::DynamoDB::Table DynamoDB
		const table = nodes.filter((node) => node.origin === "AWS::DynamoDB::Table");
		expect(table).toHaveLength(4);
		for (const node of table) {
			expect(nodes.find((parent) => parent.id === node.parentId).name).toBe("DynamoDB");
		}
		const analysis = analyzeTrace(nodes, segmentId(1, 1));
		expect(analysis.strayDynamo).toEqual([]);
		expect(analysis.dynamoByOperation.map((item) => item.dynamo)).toEqual([2, 2, 2, 2]);
	});

	it("reports a DynamoDB tree that has no cache-read or cache-write ancestor", () => {
		const nodes = flattenDocuments([
			{ id: segmentId(1, 1), name: "## index.handler", start_time: 1, end_time: 2, subsegments: [{ id: segmentId(1, 9), name: "DynamoDB", start_time: 1, end_time: 2 }] },
			{ id: segmentId(1, 8), name: "DynamoDB", origin: "AWS::DynamoDB::Table", inferred: true, parent_id: segmentId(1, 9), start_time: 1, end_time: 2 }
		]);
		expect(analyzeTrace(nodes, segmentId(1, 1)).strayDynamo).toEqual([
			{ id: segmentId(1, 9), parentId: segmentId(1, 1), parentName: "## index.handler", ownerId: null, ownerName: null },
			{ id: segmentId(1, 8), parentId: segmentId(1, 9), parentName: "DynamoDB", ownerId: null, ownerName: null }
		]);
	});

	it("reports a DynamoDB tree under an endpoint-request as belonging to that endpoint-request", () => {
		const nodes = flattenDocuments([
			{ id: segmentId(1, 1), name: "## index.handler", start_time: 1, end_time: 2, subsegments: [
				{ id: segmentId(1, 5), name: "endpoint-request", start_time: 1, end_time: 2, subsegments: [{ id: segmentId(1, 9), name: "DynamoDB", start_time: 1, end_time: 2 }] }
			] },
			{ id: segmentId(1, 8), name: "DynamoDB", origin: "AWS::DynamoDB::Table", inferred: true, parent_id: segmentId(1, 9), start_time: 1, end_time: 2 }
		]);
		const { strayDynamo } = analyzeTrace(nodes, segmentId(1, 1));
		expect(strayDynamo.map((item) => [item.id, item.ownerName, item.ownerId])).toEqual([
			[segmentId(1, 9), "endpoint-request", segmentId(1, 5)],
			[segmentId(1, 8), "endpoint-request", segmentId(1, 5)]
		]);
	});

	it("ends the ancestor walk on a parent loop and assigns no owner", () => {
		const node = (id, name, parentId) => ({ id, name, parentId, origin: null, namespace: null, closed: true, error: false, fault: false });
		const nodes = [
			node("d", "DynamoDB", "x"),
			node("x", "loop-a", "y"),
			node("y", "loop-b", "x")
		];
		expect(analyzeTrace(nodes, null).strayDynamo).toEqual([{ id: "d", parentId: "x", parentName: "loop-a", ownerId: null, ownerName: null }]);
	});
});

describe("renderTree()", () => {
	it("indents children under their parent and shows the parent id of a root whose parent is outside the trace", () => {
		const nodes = flattenTrace(invocation({ conditionId: "T2", index: 1 }).trace);
		expect(renderTree(nodes)).toContain(`\n  cache-read (id ${segmentId(1, 10)})\n    DynamoDB (id`);
		// Without the function segment, the parent of cache-read is outside the trace
		const text = renderTree(nodes.filter((node) => node.origin === null));
		expect(text).toContain(`cache-read (id ${segmentId(1, 10)}, parent ${segmentId(1, 0)})`);
		expect(text).toContain("\n  DynamoDB (id");
	});

	it("shows every node of a parent loop once and stops", () => {
		const nodes = [
			{ id: "a", name: "x", parentId: "b", origin: null, namespace: null, closed: true, error: false, fault: false },
			{ id: "b", name: "y", parentId: "a", origin: null, namespace: null, closed: false, error: false, fault: false }
		];
		const lines = renderTree(nodes).split("\n");
		expect(lines).toHaveLength(2);
		expect(renderTree([])).toBe("(no segment)");
	});
});

describe("expectedParentId() and invocationsOf()", () => {
	it("uses the handler subsegment in T1, the facade segment from the header in T2, and nothing in T3", () => {
		const collected = collectedFor("T1");
		const [first] = invocationsOf(collected);
		expect(expectedParentId(getCondition("T1"), first)).toBe(segmentId(1, 1));
		expect(expectedParentId(getCondition("T2"), first)).toBe(segmentId(1, 0));
		expect(expectedParentId(getCondition("T3"), first)).toBeNull();
	});
});

describe("evaluateCondition() passing inputs", () => {
	it.each(["T1", "T2", "T3"])("%s passes with every check", (id) => {
		const result = evaluateCondition(id, collectedFor(id));
		expect(result.checks.filter((item) => !item.pass)).toEqual([]);
		expect(result.status).toBe("Pass");
	});

	it("T1 passes when X-Ray returned the subsegments as separate documents", () => {
		expect(evaluateCondition("T1", collectedFor("T1", { separateDocuments: true })).status).toBe("Pass");
	});

	it.each(["T1", "T2"])("%s passes dynamodb-inside with the two-level DynamoDB tree of run e1f7c3b0", (id) => {
		const check = checkOf(evaluateCondition(id, collectedFor(id)), "dynamodb-inside");
		expect(check.pass).toBe(true);
		expect(check.detail).toContain("DynamoDB subsegment tree");
	});
});

describe("evaluateCondition() failing inputs", () => {
	it("fails parents, operation-counts and dynamodb-inside for the v1.4.1 defect shape in T1 and T2", () => {
		for (const id of ["T1", "T2"]) {
			const result = evaluateCondition(id, collectedFor(id, { shape: "nested" }));
			expect(result.status).toBe("Fail");
			expect(checkOf(result, "parents").pass).toBe(false);
			expect(checkOf(result, "parents").detail).toContain("cache-read");
			expect(checkOf(result, "dynamodb-inside").pass).toBe(false);
			expect(checkOf(result, "responses").pass).toBe(true);
		}
	});

	it("fails sampled and every trace check when no invocation was sampled, and says to run again", () => {
		const result = evaluateCondition("T1", collectedFor("T1", { sampled: false }));
		expect(checkOf(result, "sampled").pass).toBe(false);
		expect(checkOf(result, "sampled").detail).toContain("Run the command again");
		expect(checkOf(result, "traces-found").pass).toBe(false);
		expect(checkOf(result, "parents").detail).toBe("no sampled trace to check");
	});

	it("fails traces-found when X-Ray returned no trace for a sampled invocation", () => {
		const collected = collectedFor("T1");
		delete collected.traces.nodes[traceId(2)];
		collected.traces.unprocessed = [traceId(2)];
		const result = evaluateCondition("T1", collected);
		expect(checkOf(result, "traces-found").detail).toBe(`invocation 2: trace ${traceId(2)} was not processed by X-Ray`);
	});

	it("fails parents in T1 when the handler subsegment is not in the trace", () => {
		const collected = collectedFor("T1");
		collected.traces.nodes[traceId(1)] = collected.traces.nodes[traceId(1)].filter((node) => node.id !== segmentId(1, 1));
		expect(checkOf(evaluateCondition("T1", collected), "parents").detail).toContain(`the handler subsegment ${segmentId(1, 1)} is not in the trace`);
	});

	it("fails parents in T2 when the package subsegments are under a handler subsegment instead of the function segment", () => {
		const collected = collectedFor("T1");
		for (const response of collected.responses) {
			response.run = "t2";
			response.handlerSubsegmentId = null;
		}
		expect(checkOf(evaluateCondition("T2", collected), "parents").pass).toBe(false);
	});

	it("fails dynamodb-inside when a cache operation's DynamoDB tree is moved under an endpoint-request", () => {
		const collected = collectedFor("T1");
		const nodes = collected.traces.nodes[traceId(1)];
		const cacheRead = nodes.find((node) => node.name === "cache-read");
		const endpoint = nodes.find((node) => node.name === "endpoint-request");
		const moved = nodes.find((node) => node.name === "DynamoDB" && node.parentId === cacheRead.id);
		moved.parentId = endpoint.id;
		const detail = checkOf(evaluateCondition("T1", collected), "dynamodb-inside").detail;
		expect(detail).toContain(`invocation 1: cache-read ${cacheRead.id} holds no DynamoDB subsegment`);
		expect(detail).toContain(`DynamoDB subsegment ${moved.id} belongs to endpoint-request ${endpoint.id}, not to a cache-read or cache-write`);
	});

	it("fails dynamodb-inside when a DynamoDB tree is directly under the handler subsegment", () => {
		const collected = collectedFor("T1");
		const nodes = collected.traces.nodes[traceId(1)];
		const moved = nodes.find((node) => node.name === "DynamoDB" && node.origin === null);
		moved.parentId = segmentId(1, 1);
		const detail = checkOf(evaluateCondition("T1", collected), "dynamodb-inside").detail;
		expect(detail).toContain(`DynamoDB subsegment ${moved.id} (parent ## index.handler ${segmentId(1, 1)}) has no cache-read or cache-write ancestor`);
	});

	it("fails closed for a package subsegment that is not closed", () => {
		const collected = collectedFor("T2");
		collected.traces.nodes[traceId(1)].find((node) => node.name === "cache-write").closed = false;
		expect(checkOf(evaluateCondition("T2", collected), "closed").pass).toBe(false);
	});

	it("fails responses for a wrong state, an error, a set AWS_LAMBDA_MAX_CONCURRENCY and a missing handler subsegment", () => {
		const collected = collectedFor("T1");
		collected.responses[0].state = { tracer: false, logger: false, metrics: false };
		collected.responses[0].maxConcurrencySet = true;
		collected.responses[0].handlerSubsegmentId = null;
		collected.responses[1] = { error: "FunctionError Unhandled: boom" };
		const detail = checkOf(evaluateCondition("T1", collected), "responses").detail;
		expect(detail).toContain("invocation 1: state");
		expect(detail).toContain("AWS_LAMBDA_MAX_CONCURRENCY");
		expect(detail).toContain("did not open");
		expect(detail).toContain("invocation 2: FunctionError Unhandled: boom");
	});

	it("fails responses when the handler has no trace id", () => {
		const collected = collectedFor("T2");
		collected.responses[0].traceHeader = null;
		expect(checkOf(evaluateCondition("T2", collected), "responses").detail).toContain("no X-Ray trace id");
	});

	it("fails startup-line when the line is missing in T1, differs in T2, or is written in T3", () => {
		const t1 = collectedFor("T1");
		t1.queries.S = [];
		expect(checkOf(evaluateCondition("T1", t1), "startup-line").pass).toBe(false);
		const t2 = collectedFor("T2");
		t2.queries.S[0]["@message"] = "[PowertoolsInit] tracer=none logger=off metrics=off";
		expect(checkOf(evaluateCondition("T2", t2), "startup-line").pass).toBe(false);
		const t3 = collectedFor("T3");
		t3.queries.S = [{ "@logStream": STREAM, "@message": "[PowertoolsInit] tracer=powertools-tracer logger=off metrics=off" }];
		expect(checkOf(evaluateCondition("T3", t3), "startup-line").pass).toBe(false);
	});

	it("ignores start-up lines and warnings of a stream that holds none of the condition's invocations", () => {
		const t3 = collectedFor("T3");
		t3.queries.S = [{ "@logStream": "another-stream", "@message": "[PowertoolsInit] tracer=powertools-tracer logger=off metrics=off" }];
		t3.queries.W = [{ "@logStream": "another-stream", "@message": "[WARN] PowertoolsTracerProvider.captureOperation failed: x" }];
		expect(evaluateCondition("T3", t3).status).toBe("Pass");
	});

	it("fails no-warnings for a tracing warning in a stream of the invocations", () => {
		const collected = collectedFor("T1");
		collected.queries.W = [{ "@logStream": STREAM, "@message": "[WARN] PowertoolsTracerProvider.captureOperation failed: example" }];
		expect(checkOf(evaluateCondition("T1", collected), "no-warnings").pass).toBe(false);
	});

	it("fails logs-arrived when Query R counts too few REPORT lines or no stream holds an invocation", () => {
		const collected = collectedFor("T1");
		collected.queries.R = [{ reports: "1" }];
		collected.streams = [];
		const detail = checkOf(evaluateCondition("T1", collected), "logs-arrived").detail;
		expect(detail).toContain("Query R counts 1");
		expect(detail).toContain("invocation 1, invocation 2");
	});

	it("fails no-package-subsegments in T3 when the package created a subsegment", () => {
		const collected = collectedFor("T3", { shape: "fixed" });
		const result = evaluateCondition("T3", collected);
		expect(checkOf(result, "no-package-subsegments").pass).toBe(false);
		expect(checkOf(result, "no-package-subsegments").detail).toContain("2 cache-read");
	});

	it("adds a note for an invocation that was not sampled while another one was", () => {
		const collected = collectedFor("T1");
		collected.responses[1].traceHeader = collected.responses[1].traceHeader.replace("Sampled=1", "Sampled=0");
		const result = evaluateCondition("T1", collected);
		expect(result.status).toBe("Pass");
		expect(result.notes).toContain("invocation 2 was not sampled by X-Ray and is not checked against a trace");
	});
});

describe("makeResult() and exitCodeFor()", () => {
	it("passes only with at least one check and every check passing", () => {
		expect(makeResult("T1", []).status).toBe("Fail");
		expect(makeResult("T1", [{ id: "a", pass: true, detail: "" }, { id: "b", pass: false, detail: "" }]).status).toBe("Fail");
	});

	it("returns 0 only when T1, T2 and T3 all passed", () => {
		expect(exitCodeFor({ T1: { status: "Pass" }, T2: { status: "Pass" }, T3: { status: "Pass" } })).toBe(0);
		expect(exitCodeFor({ T1: { status: "Pass" }, T2: { status: "Pass" } })).toBe(1);
		expect(exitCodeFor({ T1: { status: "Pass" }, T2: { status: "Fail" }, T3: { status: "Pass" } })).toBe(1);
		expect(exitCodeFor(undefined)).toBe(1);
	});
});

describe("evaluateFixCheck() and countCodeLines()", () => {
	it("passes for the expected counts", () => {
		expect(evaluateFixCheck({ ...FIX_CHECK_EXPECTED })).toEqual({ pass: true, failure: null, values: { ...FIX_CHECK_EXPECTED } });
	});

	it("names every count that differs, including two copies of aws-xray-sdk-core", () => {
		const verdict = evaluateFixCheck({ ...FIX_CHECK_EXPECTED, captureOperationMethods: 0, setSegmentCodeLines: 2, xraySdkCopies: 2 });
		expect(verdict.pass).toBe(false);
		expect(verdict.failure).toContain("captureOperation methods in TracingProvider.js 0 (expected 3)");
		expect(verdict.failure).toContain("setSegment( code lines in TracingProvider.js 2 (expected 0)");
		expect(verdict.failure).toContain("aws-xray-sdk-core copies in the deployment package 2 (expected 1)");
		expect(verdict.failure).toContain("Nothing was created");
	});

	it("counts code lines and skips comment and JSDoc lines", () => {
		const text = "\tthis.#tracer.setSegment(sub);\n\t * Does not call setSegment().\n\t// setSegment( was removed\n/* setSegment( */\n";
		expect(countCodeLines(text, "setSegment(")).toBe(1);
	});
});
