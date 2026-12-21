/**
 * Builders of passing collected data for the conditions M1 to M6, used by the tests of
 * scripts/lib/verify-metrics-batching/. Not a test file (no `.jest.mjs` suffix).
 *
 * A builder takes an optional `edit(spec)` function. It changes the spec (responses, streams
 * with their invocations and documents, queries and metrics) before the log events are rendered,
 * so a test makes a failing input by editing the passing one.
 *
 * Spec: .kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written (Requirement 13.18)
 */

export const RUN_ID = "3fa9c01b";
export const NAMESPACE = "CacheDataVerify";

/** Service name of a condition run, for example `serviceOf("m1")`. */
export const serviceOf = (run) => `cachedata-verify-metrics-${RUN_ID}-${run}`;

const STATE_ON = { tracer: false, logger: false, metrics: true };
const STATE_OFF = { tracer: false, logger: false, metrics: false };

const valueOf = (values) => (values.length === 1 ? values[0] : values);

/**
 * An EMF document.
 *
 * @param {string} service - Service dimension
 * @param {string} operation - Operation dimension
 * @param {Array<[string, string, number[]]>} metrics - Name, unit and values of each metric
 * @returns {Object} The document
 */
export function emfDoc(service, operation, metrics) {
	const doc = {
		_aws: {
			Timestamp: 1797708039379,
			CloudWatchMetrics: [{
				Namespace: NAMESPACE,
				Dimensions: [["service", "operation"]],
				Metrics: metrics.map(([Name, Unit]) => ({ Name, Unit }))
			}]
		},
		service,
		operation
	};
	for (const [name, , values] of metrics) {
		doc[name] = valueOf(values);
	}
	return doc;
}

/** The `ColdStart` document that a new environment writes at Init. */
export const coldStartDoc = (service) => emfDoc(service, "lambda-init", [["ColdStart", "Count", [1]]]);

/**
 * What one invocation records: 3 cache reads, 3 cache writes and 5 endpoint calls.
 *
 * @param {number} [offset] - Added to every latency, so two records differ
 * @param {number[]} [statuses] - Status of each of the 5 endpoint calls
 * @returns {{reads: number[], writes: number[], endpoints: number[], statuses: number[]}} The record
 */
export function makeRecord(offset = 0, statuses = [200, 200, 200, 200, 404]) {
	return {
		reads: [10 + offset, 11 + offset, 12 + offset],
		writes: [20 + offset, 21 + offset, 22 + offset],
		endpoints: [30 + offset, 31 + offset, 32 + offset, 33 + offset, 34 + offset],
		statuses
	};
}

/** The 11 documents that an invocation writes before the first flush: one per record call. */
export function immediateDocs(service, record) {
	return [
		...record.reads.map((ms) => emfDoc(service, "cache-read", [["CacheMiss", "Count", [1]], ["ReadLatency", "Milliseconds", [ms]]])),
		...record.writes.map((ms) => emfDoc(service, "cache-write", [["WriteLatency", "Milliseconds", [ms]]])),
		...record.endpoints.map((ms, i) => emfDoc(service, "endpoint-request", record.statuses[i] >= 400
			? [["EndpointLatency", "Milliseconds", [ms]], ["EndpointError", "Count", [1]]]
			: [["EndpointLatency", "Milliseconds", [ms]]]))
	];
}

/** The 3 documents that one flush writes after the first flush: one per operation, for the given records. */
export function batchedDocs(service, records) {
	const reads = records.flatMap((record) => record.reads);
	const writes = records.flatMap((record) => record.writes);
	const endpoints = records.flatMap((record) => record.endpoints);
	const errors = records.flatMap((record) => record.statuses).filter((status) => status >= 400).length;
	return [
		emfDoc(service, "cache-read", [["CacheMiss", "Count", reads.map(() => 1)], ["ReadLatency", "Milliseconds", reads]]),
		emfDoc(service, "cache-write", [["WriteLatency", "Milliseconds", writes]]),
		emfDoc(service, "endpoint-request", [
			["EndpointLatency", "Milliseconds", endpoints],
			...(errors > 0 ? [["EndpointError", "Count", Array(errors).fill(1)]] : [])
		])
	];
}

const sum = (numbers) => numbers.reduce((total, n) => total + n, 0);
const datapoints = (sampleCount, total) => (sampleCount === 0 ? [] : [{ Timestamp: "2026-12-20T10:00:00Z", SampleCount: sampleCount, Sum: total, Unit: "None" }]);

/** The CloudWatch data points that the records produce, by `<operation>/<metric>`. `CacheHit` has none. */
export function metricsFor(records) {
	const reads = records.flatMap((record) => record.reads);
	const writes = records.flatMap((record) => record.writes);
	const endpoints = records.flatMap((record) => record.endpoints);
	const errors = records.flatMap((record) => record.statuses).filter((status) => status >= 400).length;
	return {
		"cache-read/CacheMiss": datapoints(reads.length, reads.length),
		"cache-read/ReadLatency": datapoints(reads.length, sum(reads)),
		"cache-read/CacheHit": [],
		"cache-write/WriteLatency": datapoints(writes.length, sum(writes)),
		"endpoint-request/EndpointLatency": datapoints(endpoints.length, sum(endpoints)),
		"endpoint-request/EndpointError": datapoints(errors, errors)
	};
}

/** A handler response. */
export function makeResponse(run, flushMode, overrides = {}) {
	return {
		run,
		flushMode,
		flushed: true,
		invocationInEnvironment: 1,
		initType: "on-demand",
		maxConcurrencySet: false,
		state: STATE_ON,
		useInMemoryCache: false,
		counts: { cacheReads: 3, cacheWrites: 3, endpointCalls: 5 },
		endpointStatuses: [200, 200, 200, 200, 404],
		cacheStatuses: ["original", "original", "original"],
		requestId: `${run}-request-1`,
		...overrides
	};
}

const startUpLine = (metrics) => `2026-12-20T10:00:00.000Z\tundefined\tINFO\t[PowertoolsInit] tracer=none logger=off metrics=${metrics}\n`;
const toLine = (item) => (typeof item === "string" ? item : `${JSON.stringify(item)}\n`);

/** Render a stream spec into a log stream with its events. */
export function renderStream(spec) {
	const messages = ["INIT_START Runtime Version: nodejs:22.v1\tRuntime Version ARN: arn:aws:lambda:us-east-1::runtime:abc\n"];
	messages.push(...spec.init.map(toLine));
	for (const invocation of spec.invocations) {
		messages.push(`START RequestId: ${invocation.requestId} Version: $LATEST\n`);
		messages.push(...invocation.docs.map(toLine));
		messages.push(`END RequestId: ${invocation.requestId}\n`);
		messages.push(`REPORT RequestId: ${invocation.requestId}\tDuration: 100.00 ms\tBilled Duration: 101 ms\n`);
	}
	return { name: spec.name, events: messages.map((message, i) => ({ timestamp: 1000 + i, message })) };
}

function render(spec) {
	return {
		runId: RUN_ID,
		service: spec.service,
		responses: spec.responses,
		streams: spec.streams.map(renderStream),
		queries: spec.queries,
		metrics: spec.metrics
	};
}

const reportsOf = (streams) => streams.reduce((total, stream) => total + stream.invocations.length, 0);

function sequentialSpec({ run, flushMode, records, docsPerInvocation, flushed, init, state = STATE_ON, metrics }) {
	const service = serviceOf(run);
	const invocations = records.map((_, i) => ({ requestId: `${run}-request-${i + 1}`, docs: docsPerInvocation[i] }));
	const stream = { name: `2026/12/20/[$LATEST]${run}0000000000000000000000000000`, init, invocations };
	return {
		service,
		responses: records.map((record, i) => makeResponse(run, flushMode, {
			flushed: flushed[i],
			invocationInEnvironment: i + 1,
			state,
			endpointStatuses: record.statuses,
			requestId: invocations[i].requestId
		})),
		streams: [stream],
		queries: {
			B: [{ newEnvironments: "1" }],
			R: [{ reports: String(reportsOf([stream])) }],
			W: [{ warnings: "0" }],
			D: []
		},
		metrics
	};
}

/** Spec of M1: 4 invocations, flush on every one. */
export function specM1({ statuses, offsets = [0, 1, 2, 3] } = {}) {
	const service = serviceOf("m1");
	const records = offsets.map((n) => makeRecord(n, statuses));
	return sequentialSpec({
		run: "m1",
		flushMode: "always",
		records,
		docsPerInvocation: records.map((record, i) => (i === 0 ? immediateDocs(service, record) : batchedDocs(service, [record]))),
		flushed: [true, true, true, true],
		init: [startUpLine("on"), coldStartDoc(service)],
		metrics: metricsFor(records)
	});
}

/** Spec of M2: 3 invocations, the handler never flushes. */
export function specM2({ statuses, offsets = [0, 1, 2] } = {}) {
	const service = serviceOf("m2");
	const records = offsets.map((n) => makeRecord(n, statuses));
	return sequentialSpec({
		run: "m2",
		flushMode: "never",
		records,
		docsPerInvocation: records.map((record) => immediateDocs(service, record)),
		flushed: [false, false, false],
		init: [startUpLine("on"), coldStartDoc(service)],
		metrics: metricsFor(records)
	});
}

/** Spec of M3: 4 invocations, the flush is skipped on the second. The third flush holds the values of the second and the third. */
export function specM3({ statuses, offsets = [0, 1, 2, 3] } = {}) {
	const service = serviceOf("m3");
	const records = offsets.map((n) => makeRecord(n, statuses));
	return sequentialSpec({
		run: "m3",
		flushMode: "skip-once",
		records,
		docsPerInvocation: [
			immediateDocs(service, records[0]),
			[],
			batchedDocs(service, [records[1], records[2]]),
			batchedDocs(service, [records[3]])
		],
		flushed: [true, false, true, true],
		init: [startUpLine("on"), coldStartDoc(service)],
		metrics: metricsFor(records)
	});
}

/** Spec of M4: 3 invocations at the same time, each in its own new environment. */
export function specM4() {
	const service = serviceOf("m4");
	const records = [0, 1, 2].map((n) => makeRecord(n));
	const streams = records.map((record, i) => ({
		name: `2026/12/20/[$LATEST]m4${i}000000000000000000000000000`,
		init: [startUpLine("on"), coldStartDoc(service)],
		invocations: [{ requestId: `m4-request-${i + 1}`, docs: immediateDocs(service, record) }]
	}));
	return {
		service,
		responses: records.map((record, i) => makeResponse("m4", "always", { endpointStatuses: record.statuses, requestId: `m4-request-${i + 1}` })),
		streams,
		queries: {
			A: streams.map((stream) => ({ "@logStream": stream.name, operation: "lambda-init", ColdStart: "1" })),
			B: [{ newEnvironments: "3" }],
			R: [{ reports: "3" }],
			W: [{ warnings: "0" }]
		},
		metrics: { "lambda-init/ColdStart": [{ Timestamp: "2026-12-20T10:00:00Z", SampleCount: 3, Sum: 3, Unit: "Count" }] }
	};
}

function specOff(run, init) {
	const stream = {
		name: `2026/12/20/[$LATEST]${run}0000000000000000000000000000`,
		init,
		invocations: [1, 2].map((n) => ({ requestId: `${run}-request-${n}`, docs: [] }))
	};
	return {
		service: serviceOf(run),
		responses: [1, 2].map((n) => makeResponse(run, "always", { state: STATE_OFF, invocationInEnvironment: n, requestId: `${run}-request-${n}` })),
		streams: [stream],
		queries: { D: [], R: [{ reports: "2" }] },
		metrics: {}
	};
}

/** Spec of M5: opted in with metrics off. Two invocations and the `metrics=off` start-up line. */
export const specM5 = () => specOff("m5", [startUpLine("off")]);

/** Spec of M6: not opted in. Two invocations and no start-up line. */
export const specM6 = () => specOff("m6", []);

/** Passing collected data of M1 to M6. `edit(spec)` changes the spec in place before it is rendered. M1 to M3 also take `{ statuses, offsets }` for the records. */
export const passingM1 = (edit, options) => render(applyEdit(specM1(options), edit));
export const passingM2 = (edit, options) => render(applyEdit(specM2(options), edit));
export const passingM3 = (edit, options) => render(applyEdit(specM3(options), edit));
export const passingM4 = (edit) => render(applyEdit(specM4(), edit));
export const passingM5 = (edit) => render(applyEdit(specM5(), edit));
export const passingM6 = (edit) => render(applyEdit(specM6(), edit));

function applyEdit(spec, edit) {
	if (edit) {
		edit(spec);
	}
	return spec;
}

/** The ids of the checks that failed in a condition result. */
export const failedIds = (result) => result.checks.filter((item) => !item.pass).map((item) => item.id);

/** The detail of a check of a condition result. */
export const detailOf = (result, id) => result.checks.find((item) => item.id === id).detail;

/** A log event, for tests that add a line to a stream. */
export const logEvent = (message, timestamp = 9000) => ({ timestamp, message });
