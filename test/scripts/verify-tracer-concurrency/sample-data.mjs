/**
 * Sample data for the tests of the tracer concurrency verification: handler responses, log
 * streams, Logs Insights rows and X-Ray `batch-get-traces` traces, built so that each test
 * changes one thing.
 *
 * Fictitious ids only. Not a test file: the name does not end in `.jest.mjs`.
 *
 * @private
 * WARNING: For tests only.
 */
import { getCondition, STARTUP_LINE_TRACER_ON } from "../../../scripts/lib/verify-tracer-concurrency/conditions.mjs";
import { flattenTrace } from "../../../scripts/lib/verify-tracer-concurrency/traces.mjs";

export const RUN_ID = "3fa9c01b";
export const STREAM = "2026/12/22/[$LATEST]0123456789abcdef0123456789abcdef";

/**
 * A 16-character segment id that holds the number, so ids are distinct and readable.
 *
 * @param {number} invocation - Invocation number
 * @param {number} n - Number of the node in the invocation
 * @returns {string} Segment id
 * @example
 * segmentId(1, 3); // "a000000100000003"
 */
export function segmentId(invocation, n) {
	return `a${String(invocation).padStart(7, "0")}${String(n).padStart(8, "0")}`;
}

/**
 * The trace id of an invocation.
 *
 * @param {number} invocation - Invocation number
 * @returns {string} Trace id
 * @example
 * traceId(1); // "1-6b2a960d-000000000000000000000001"
 */
export function traceId(invocation) {
	return `1-6b2a960d-${String(invocation).padStart(24, "0")}`;
}

function sub(id, name, children = [], extra = {}) {
	return { id, name, start_time: 1797900000.1, end_time: 1797900000.9, ...(children.length > 0 ? { subsegments: children } : {}), ...extra };
}

/**
 * One invocation: its handler response and its trace in the form of `batch-get-traces`.
 *
 * @param {Object} params - Parameters
 * @param {string} params.conditionId - "T1" to "T3"
 * @param {number} params.index - Invocation number, from 1
 * @param {boolean} [params.sampled] - Sampling decision. Default true
 * @param {"fixed"|"nested"|"none"} [params.shape] - "fixed": every package subsegment under the expected parent, each cache operation holding a DynamoDB subsegment with an inferred `AWS::DynamoDB::Table` segment under it. "nested": the second operation of each kind under the first (the v1.4.1 defect). "none": no package subsegment
 * @param {boolean} [params.separateDocuments] - Send each child of the handler subsegment as its own document, as the X-Ray SDK streams them. Default false
 * @returns {{response: Object, trace: Object}} The pair
 * @example
 * const { response, trace } = invocation({ conditionId: "T1", index: 1 });
 */
export function invocation({ conditionId, index, sampled = true, shape, separateDocuments = false }) {
	const definition = getCondition(conditionId);
	const effectiveShape = shape ?? (definition.expectedParent === null ? "none" : "fixed");
	const facade = segmentId(index, 0);
	const handler = definition.handlerSubsegment ? segmentId(index, 1) : null;
	let n = 10;
	const next = () => segmentId(index, n++);
	// X-Ray adds an inferred segment (origin AWS::DynamoDB::Table) under each DynamoDB subsegment
	// and returns it as its own document, as in the live trace of run e1f7c3b0:
	// cache-read > DynamoDB > AWS::DynamoDB::Table DynamoDB
	const inferred = [];
	const dynamo = () => {
		const id = next();
		inferred.push({ id: next(), name: "DynamoDB", origin: "AWS::DynamoDB::Table", inferred: true, error: true, parent_id: id, trace_id: traceId(index), start_time: 1797900000.2, end_time: 1797900000.3 });
		return sub(id, "DynamoDB", [], { namespace: "aws", error: true, fault: true });
	};
	let operations = [];
	if (effectiveShape === "fixed") {
		operations = [
			sub(next(), "cache-read", [dynamo()]),
			sub(next(), "cache-read", [dynamo()]),
			sub(next(), "endpoint-request"),
			sub(next(), "endpoint-request"),
			sub(next(), "cache-write", [dynamo()]),
			sub(next(), "cache-write", [dynamo()])
		];
	} else if (effectiveShape === "nested") {
		operations = [
			sub(next(), "cache-read", [sub(next(), "cache-read", [dynamo(), dynamo()])]),
			sub(next(), "endpoint-request", [sub(next(), "endpoint-request"), sub(next(), "cache-write", [sub(next(), "cache-write", [dynamo(), dynamo()])])])
		];
	}
	const parentOfOperations = handler ?? facade;
	const documents = [{ id: facade, name: `cachedata-verify-tracer-${RUN_ID}`, origin: "AWS::Lambda::Function", start_time: 1797900000, end_time: 1797900001 }];
	if (handler) {
		if (separateDocuments) {
			documents.push({ ...sub(handler, "## index.handler"), type: "subsegment", parent_id: facade, trace_id: traceId(index) });
			for (const operation of operations) {
				documents.push({ ...operation, type: "subsegment", parent_id: handler, trace_id: traceId(index) });
			}
		} else {
			documents.push({ ...sub(handler, "## index.handler", operations), type: "subsegment", parent_id: facade, trace_id: traceId(index) });
		}
	} else {
		for (const operation of operations) {
			documents.push({ ...operation, type: "subsegment", parent_id: parentOfOperations, trace_id: traceId(index) });
		}
	}
	documents.push(...inferred);
	const response = {
		run: definition.run,
		invocationInEnvironment: index,
		initType: "on-demand",
		maxConcurrencySet: false,
		state: { ...definition.expectedState },
		useInMemoryCache: false,
		traceHeader: `Root=${traceId(index)};Parent=${facade};Sampled=${sampled ? 1 : 0};Lineage=1:example:0`,
		facadeId: facade,
		handlerSubsegmentId: handler,
		counts: { getData: 2 },
		cacheStatuses: ["original", "original"],
		requestId: `example-request-${index}`
	};
	const trace = { Id: traceId(index), Segments: documents.map((doc, i) => ({ Id: `${i}`, Document: JSON.stringify(doc) })) };
	return { response, trace };
}

/**
 * The collected data of a condition that passes, built from `invocation()`.
 *
 * @param {string} conditionId - "T1" to "T3"
 * @param {Object} [options] - Options passed to each `invocation()` call
 * @returns {Object} Collected data in the shape the evaluators take
 * @example
 * evaluateCondition("T1", collectedFor("T1")).status; // "Pass"
 */
export function collectedFor(conditionId, options = {}) {
	const definition = getCondition(conditionId);
	const pairs = [1, 2].map((index) => invocation({ conditionId, index, ...options }));
	const responses = pairs.map(({ response }) => response);
	const events = [{ message: "INIT_START Runtime Version: nodejs:22.v50" }];
	if (definition.startupLine !== null) {
		events.push({ message: `2026-12-22T10:00:00.000Z\tundefined\tINFO\t${STARTUP_LINE_TRACER_ON}` });
	}
	for (const { requestId } of responses) {
		events.push({ message: `START RequestId: ${requestId} Version: $LATEST` });
		events.push({ message: `REPORT RequestId: ${requestId}\tDuration: 2100.00 ms` });
	}
	const nodes = {};
	for (const { response, trace } of pairs) {
		if (response.traceHeader.includes("Sampled=1")) {
			nodes[trace.Id] = flattenTrace(trace);
		}
	}
	return {
		responses,
		streams: [{ name: STREAM, creationTime: 1797900000000, events }],
		queries: {
			S: definition.startupLine === null ? [] : [{ "@timestamp": "2026-12-22 10:00:00.000", "@logStream": STREAM, "@message": `2026-12-22T10:00:00.000Z\tundefined\tINFO\t${STARTUP_LINE_TRACER_ON}` }],
			W: [],
			R: [{ reports: "2" }]
		},
		traces: { nodes, unprocessed: [], polls: 2, timedOut: false }
	};
}
