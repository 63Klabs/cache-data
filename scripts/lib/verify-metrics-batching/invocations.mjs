/**
 * Attribution of EMF documents to the invocations that wrote them.
 *
 * Pure: takes the log streams and the handler responses that the runner collected. No I/O.
 *
 * @module scripts/lib/verify-metrics-batching/invocations
 */

import { segmentByInvocation, valueCount } from "../verify-live/log-analysis.mjs";
import { BATCHED_OPERATIONS, METRICS_BY_OPERATION } from "./conditions.mjs";

/**
 * What the logs say about one handler response.
 *
 * @typedef {Object} Attribution
 * @property {number} index - Position of the response in the list of responses, from 0
 * @property {Object|undefined} response - The handler response, or `{ error }`
 * @property {string|null} requestId - The response's `requestId`, or null when it has none
 * @property {boolean} found - True when a new stream holds a `START RequestId:` line for it
 * @property {string|null} stream - Name of that stream
 * @property {number} position - Position of the invocation in its stream, counting `START` lines from 1. -1 when not found
 * @property {number} streamInvocations - Number of `START` lines in that stream. 0 when not found
 * @property {number} startIndex - Index of the `START` line in the stream, or -1
 * @property {number} reportIndex - Index of the `REPORT RequestId:` line of this invocation, or -1
 * @property {boolean} hasReport - True when the stream holds the invocation's `REPORT` line
 * @property {Array<{index: number, doc: Object}>} docs - EMF documents after the `START` line and before the `REPORT` line
 */

/**
 * Attribute the EMF documents of the log streams to the handler responses.
 *
 * A response is matched to a stream by its `requestId`. Its documents are the EMF lines
 * after `START RequestId: <id>` and before `REPORT RequestId: <id>` (Init documents are
 * not attributed). Responses with no `requestId`, such as `{ error }`, are returned as not
 * found.
 *
 * @param {Array<{name: string, events: Array<{timestamp: number, message: string}>}>} streams - New log streams of the condition
 * @param {Array<Object>} responses - Handler responses, or `{ error }` entries, in invocation order
 * @returns {Attribution[]} One entry per response, in the order of `responses`
 * @example
 * const [first] = attributeInvocations(streams, [{ requestId: "a1" }]);
 * first.docs.length; // EMF documents the first invocation wrote
 */
export function attributeInvocations(streams, responses) {
	const byRequestId = new Map();
	for (const stream of Array.isArray(streams) ? streams : []) {
		const { invocations } = segmentByInvocation(stream);
		invocations.forEach((segment, offset) => {
			if (!byRequestId.has(segment.requestId)) {
				byRequestId.set(segment.requestId, { stream: stream.name, segment, position: offset + 1, count: invocations.length });
			}
		});
	}
	return (Array.isArray(responses) ? responses : []).map((response, index) => {
		const requestId = typeof response?.requestId === "string" ? response.requestId : null;
		const hit = requestId === null ? undefined : byRequestId.get(requestId);
		return {
			index,
			response,
			requestId,
			found: hit !== undefined,
			stream: hit?.stream ?? null,
			position: hit?.position ?? -1,
			streamInvocations: hit?.count ?? 0,
			startIndex: hit?.segment.startIndex ?? -1,
			reportIndex: hit?.segment.reportIndex ?? -1,
			hasReport: (hit?.segment.reportIndex ?? -1) !== -1,
			docs: hit?.segment.docs ?? []
		};
	});
}

/**
 * Group the attributions that were found by stream, each group in stream order.
 *
 * @param {Attribution[]} attributions - Result of `attributeInvocations()`
 * @returns {Map<string, Attribution[]>} Stream name to its attributions, sorted by `position`
 * @example
 * groupByStream(attributions).get("2026/12/20/[$LATEST]abc")[0].position; // 1
 */
export function groupByStream(attributions) {
	const groups = new Map();
	for (const attribution of attributions) {
		if (!attribution.found) {
			continue;
		}
		if (!groups.has(attribution.stream)) {
			groups.set(attribution.stream, []);
		}
		groups.get(attribution.stream).push(attribution);
	}
	for (const list of groups.values()) {
		list.sort((a, b) => a.position - b.position);
	}
	return groups;
}

/**
 * Count the documents and the metric values of each batched operation.
 *
 * @param {Array<{index: number, doc: Object}>} docs - EMF documents
 * @returns {Object<string, {documents: number, values: Object<string, number>}>} For each of `cache-read`, `cache-write` and `endpoint-request`: the number of documents and the number of values of each metric. Documents of other operations are not counted
 * @example
 * summarizeDocs([])["cache-read"].documents; // 0
 */
export function summarizeDocs(docs) {
	const summary = {};
	for (const operation of BATCHED_OPERATIONS) {
		summary[operation] = { documents: 0, values: Object.fromEntries(METRICS_BY_OPERATION[operation].map((metric) => [metric, 0])) };
	}
	for (const { doc } of docs) {
		const entry = summary[doc?.operation];
		if (!entry) {
			continue;
		}
		entry.documents++;
		for (const metric of Object.keys(entry.values)) {
			entry.values[metric] += valueCount(doc, metric);
		}
	}
	return summary;
}

/**
 * The counts that one handler response says it made.
 *
 * `endpointErrors` is the number of `endpointStatuses` entries of 400 or more, which is the
 * number of `EndpointError` values the invocation must record.
 *
 * @typedef {Object} ExpectedCounts
 * @property {number} cacheReads - `counts.cacheReads`
 * @property {number} cacheWrites - `counts.cacheWrites`
 * @property {number} endpointCalls - `counts.endpointCalls`
 * @property {number} endpointErrors - Statuses of 400 or more
 */

/**
 * Read the counts that a handler response reports.
 *
 * @param {Object} response - A handler response
 * @returns {ExpectedCounts} The counts. A missing or non-numeric count is 0
 * @example
 * expectedCounts({ counts: { cacheReads: 3, cacheWrites: 3, endpointCalls: 5 }, endpointStatuses: [200, 404] }).endpointErrors; // 1
 */
export function expectedCounts(response) {
	const count = (value) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
	const statuses = Array.isArray(response?.endpointStatuses) ? response.endpointStatuses : [];
	return {
		cacheReads: count(response?.counts?.cacheReads),
		cacheWrites: count(response?.counts?.cacheWrites),
		endpointCalls: count(response?.counts?.endpointCalls),
		endpointErrors: statuses.filter((status) => typeof status === "number" && status >= 400).length
	};
}

/**
 * Add two sets of counts.
 *
 * @param {ExpectedCounts} a - First counts
 * @param {ExpectedCounts} b - Second counts
 * @returns {ExpectedCounts} The sums
 * @example
 * addCounts(expectedCounts({}), expectedCounts({})).cacheReads; // 0
 */
export function addCounts(a, b) {
	return {
		cacheReads: a.cacheReads + b.cacheReads,
		cacheWrites: a.cacheWrites + b.cacheWrites,
		endpointCalls: a.endpointCalls + b.endpointCalls,
		endpointErrors: a.endpointErrors + b.endpointErrors
	};
}

/**
 * Split the new log streams into the streams of the condition and the others.
 *
 * A stream belongs to the condition when it holds a `START RequestId:` line for the
 * `requestId` of one of the condition's responses. Lambda can start an execution environment
 * that receives none of the condition's invocations, for example one started with the
 * settings of an earlier condition just after the condition's start time. Its stream was
 * created after the start time, but its lines say nothing about the condition, so it is not
 * checked.
 *
 * @param {Array<{name: string, events: Array<{timestamp: number, message: string}>}>} streams - New log streams of the condition
 * @param {Array<Object>} responses - Handler responses, or `{ error }` entries
 * @returns {{streams: Array<Object>, excluded: Array<Object>}} The streams that hold an invocation of the condition, and the others, each in the order of `streams`
 * @example
 * const { streams: checked, excluded } = selectConditionStreams(streams, responses);
 */
export function selectConditionStreams(streams, responses) {
	const requestIds = new Set(usableResponses(responses)
		.map((response) => response.requestId)
		.filter((requestId) => typeof requestId === "string"));
	const selected = [];
	const excluded = [];
	for (const stream of Array.isArray(streams) ? streams : []) {
		const { invocations } = segmentByInvocation(stream);
		if (invocations.some((segment) => requestIds.has(segment.requestId))) {
			selected.push(stream);
		} else {
			excluded.push(stream);
		}
	}
	return { streams: selected, excluded };
}

/**
 * Keep the Logs Insights rows that come from the given streams.
 *
 * A row with an `@logStream` field is kept only when that field names one of the streams.
 * A row without `@logStream`, such as a `stats` row of Query B, R or W, cannot be traced to a
 * stream and is always kept.
 *
 * @param {Array<Object<string, string>>} rows - Insights rows
 * @param {Array<{name: string}>} streams - The streams to keep rows of
 * @returns {Array<Object<string, string>>} The kept rows, in their order
 * @example
 * rowsInStreams([{ "@logStream": "a" }, { "@logStream": "b" }, { reports: "2" }], [{ name: "a" }]); // [{ "@logStream": "a" }, { reports: "2" }]
 */
export function rowsInStreams(rows, streams) {
	const names = new Set((Array.isArray(streams) ? streams : []).map((stream) => stream.name));
	return (Array.isArray(rows) ? rows : []).filter((row) => !Object.prototype.hasOwnProperty.call(row ?? {}, "@logStream") || names.has(row["@logStream"]));
}

/**
 * The responses that the handler returned, without the `{ error }` entries.
 *
 * @param {unknown} responses - Handler responses
 * @returns {Object[]} The entries that are objects without an `error`
 * @example
 * usableResponses([{ error: "x" }, { run: "m1" }]); // [{ run: "m1" }]
 */
export function usableResponses(responses) {
	return (Array.isArray(responses) ? responses : []).filter((response) => response !== null && typeof response === "object" && !response.error);
}
