/**
 * Unit and property tests of segmentByInvocation() and valueCount() in
 * scripts/lib/verify-live/log-analysis.mjs, and of getMetricStatistics() in
 * scripts/lib/verify-live/metrics.mjs (with a fake AwsCli).
 *
 * No process is started and no AWS or network call is made.
 *
 * Spec: .kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written (Requirements 12.2, 12.3, 13.18)
 */
import { describe, it, expect, jest, afterEach } from "@jest/globals";
import fc from "fast-check";
import { segmentByInvocation, valueCount } from "../../../scripts/lib/verify-live/log-analysis.mjs";
import { getMetricStatistics, METRIC_PERIOD_SECONDS } from "../../../scripts/lib/verify-live/metrics.mjs";

afterEach(() => {
	jest.restoreAllMocks();
});

const emf = (value = 1) => `${JSON.stringify({ _aws: { Timestamp: 1 }, CacheHit: value })}\n`;
const stream = (...messages) => ({ name: "s", events: messages.map((message, index) => ({ timestamp: index, message })) });

describe("segmentByInvocation()", () => {
	it("puts documents before the first START line in init and the others under their request id", () => {
		const result = segmentByInvocation(stream(
			"INIT_START Runtime Version: nodejs:22",
			emf(1),
			"START RequestId: r1 Version: $LATEST",
			emf(2),
			emf(3),
			"END RequestId: r1",
			"REPORT RequestId: r1 Duration: 5 ms",
			"START RequestId: r2 Version: $LATEST",
			"REPORT RequestId: r2 Duration: 1 ms"
		));
		expect(result.init.map((item) => item.index)).toEqual([1]);
		expect(result.invocations.map((item) => item.requestId)).toEqual(["r1", "r2"]);
		expect(result.invocations[0]).toMatchObject({ startIndex: 2, reportIndex: 6 });
		expect(result.invocations[0].docs.map((item) => item.index)).toEqual([3, 4]);
		expect(result.invocations[1]).toMatchObject({ startIndex: 7, reportIndex: 8, docs: [] });
	});

	it("runs the documents of an invocation without a REPORT line to the next START line", () => {
		const result = segmentByInvocation(stream("START RequestId: r1", emf(), "START RequestId: r2", emf(), emf()));
		expect(result.invocations[0]).toMatchObject({ requestId: "r1", reportIndex: -1 });
		expect(result.invocations[0].docs).toHaveLength(1);
		expect(result.invocations[1].docs).toHaveLength(2);
	});

	it("returns a skipped last invocation, with no documents and no REPORT line, as the last segment", () => {
		const result = segmentByInvocation(stream("START RequestId: r1", emf(), "REPORT RequestId: r1", "START RequestId: r2"));
		expect(result.invocations).toHaveLength(2);
		expect(result.invocations[1]).toMatchObject({ requestId: "r2", reportIndex: -1, docs: [] });
	});

	it("drops documents between a REPORT line and the next START line", () => {
		const result = segmentByInvocation(stream("START RequestId: r1", "REPORT RequestId: r1", emf(), "START RequestId: r2"));
		expect(result.init).toEqual([]);
		expect(result.invocations.flatMap((item) => item.docs)).toEqual([]);
	});

	it("ignores a REPORT line whose request id is not the open invocation", () => {
		const result = segmentByInvocation(stream("START RequestId: r1", "REPORT RequestId: other", emf()));
		expect(result.invocations[0].reportIndex).toBe(-1);
		expect(result.invocations[0].docs).toHaveLength(1);
	});

	it("skips lines that are not EMF documents", () => {
		const result = segmentByInvocation(stream("START RequestId: r1", "plain text", "{not json", "{\"no\":\"aws key\"}", emf(), "REPORT RequestId: r1"));
		expect(result.invocations[0].docs).toHaveLength(1);
	});

	it.each([[null], [undefined], [{}], [{ events: "x" }], [{ events: [] }]])("returns empty results for %j", (input) => {
		expect(segmentByInvocation(input)).toEqual({ init: [], invocations: [] });
	});

	it("handles events whose message is not a string", () => {
		const result = segmentByInvocation({ name: "s", events: [{ timestamp: 1 }, null, { message: 5 }] });
		expect(result).toEqual({ init: [], invocations: [] });
	});
});

describe("Property: segmentByInvocation() matches the stream a generator built", () => {
	// Each invocation: how many documents, whether it has a REPORT line, how many stray documents follow the REPORT line
	const invocationArb = fc.record({
		docs: fc.integer({ min: 0, max: 4 }),
		noise: fc.integer({ min: 0, max: 2 }),
		stray: fc.integer({ min: 0, max: 2 }),
		hasReport: fc.boolean()
	});
	const streamArb = fc.record({
		initDocs: fc.integer({ min: 0, max: 3 }),
		initNoise: fc.integer({ min: 0, max: 2 }),
		invocations: fc.array(invocationArb, { maxLength: 6 })
	});

	it("returns the init documents, request ids, report indexes and document indexes of the stream's construction", () => {
		fc.assert(
			fc.property(streamArb, (plan) => {
				const messages = [];
				const expected = { init: [], invocations: [] };
				for (let n = 0; n < plan.initNoise; n++) { messages.push("INIT_START Runtime Version: nodejs:22"); }
				for (let n = 0; n < plan.initDocs; n++) {
					expected.init.push(messages.length);
					messages.push(emf(n));
				}
				plan.invocations.forEach((invocation, number) => {
					const requestId = `req-${number}`;
					const entry = { requestId, startIndex: messages.length, reportIndex: -1, docs: [] };
					messages.push(`START RequestId: ${requestId} Version: $LATEST`);
					for (let n = 0; n < invocation.docs + invocation.noise; n++) {
						if (n < invocation.docs) {
							entry.docs.push(messages.length);
							messages.push(emf(n));
						} else {
							messages.push("{\"plain\":\"json without the aws key\"}");
						}
					}
					if (invocation.hasReport) {
						entry.reportIndex = messages.length;
						messages.push(`REPORT RequestId: ${requestId} Duration: 1 ms`);
						// Documents after a REPORT line belong to neither Init nor an invocation
						for (let n = 0; n < invocation.stray; n++) { messages.push(emf(n)); }
					}
					expected.invocations.push(entry);
				});
				const actual = segmentByInvocation(stream(...messages));
				expect(actual.init.map((item) => item.index)).toEqual(expected.init);
				expect(actual.invocations.map((item) => ({ requestId: item.requestId, startIndex: item.startIndex, reportIndex: item.reportIndex, docs: item.docs.map((doc) => doc.index) }))).toEqual(expected.invocations);
			}),
			{ numRuns: 200 }
		);
	});
});

describe("valueCount()", () => {
	it("returns the array length, 1 for a single value, 0 for an absent name", () => {
		expect(valueCount({ ReadLatency: [12, 15, 9] }, "ReadLatency")).toBe(3);
		expect(valueCount({ CacheHit: 1 }, "CacheHit")).toBe(1);
		expect(valueCount({ CacheHit: 1 }, "CacheMiss")).toBe(0);
		expect(valueCount({ Empty: [] }, "Empty")).toBe(0);
	});

	it("counts a zero value as one value", () => {
		expect(valueCount({ CacheHit: 0 }, "CacheHit")).toBe(1);
	});

	it("returns 0 for a null or undefined value, a null document and a non-object document", () => {
		expect(valueCount({ A: null }, "A")).toBe(0);
		expect(valueCount({ A: undefined }, "A")).toBe(0);
		expect(valueCount(null, "A")).toBe(0);
		expect(valueCount(undefined, "A")).toBe(0);
		expect(valueCount("A", "A")).toBe(0);
	});

	it("does not count a property inherited from the prototype", () => {
		expect(valueCount({}, "toString")).toBe(0);
	});
});

describe("Property: valueCount()", () => {
	it("returns the length of an array of numbers, 1 for a number and 0 for a missing name", () => {
		fc.assert(
			fc.property(fc.array(fc.double({ noNaN: true }), { maxLength: 30 }), fc.double({ noNaN: true }), (values, single) => {
				expect(valueCount({ Many: values }, "Many")).toBe(values.length);
				expect(valueCount({ One: single }, "One")).toBe(1);
				expect(valueCount({ Many: values }, "Other")).toBe(0);
			}),
			{ numRuns: 200 }
		);
	});
});

describe("getMetricStatistics()", () => {
	const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);

	function fakeAws(response) {
		const calls = [];
		return { calls, json: async (args) => { calls.push(args); return response; } };
	}

	it("calls cloudwatch get-metric-statistics with one Name=,Value= argument per dimension, in key order", async () => {
		jest.spyOn(Date, "now").mockReturnValue(NOW);
		const aws = fakeAws({ Datapoints: [{ Timestamp: "t", Sum: 3, Unit: "Count" }] });
		const startMs = NOW - 600000;
		const points = await getMetricStatistics({
			aws,
			namespace: "CacheDataVerify",
			metricName: "CacheMiss",
			dimensions: { service: "metrics-verify", operation: "cache-read" },
			statistics: ["SampleCount", "Sum"],
			startMs
		});
		expect(points).toEqual([{ Timestamp: "t", Sum: 3, Unit: "Count" }]);
		expect(aws.calls).toEqual([[
			"cloudwatch", "get-metric-statistics",
			"--namespace", "CacheDataVerify",
			"--metric-name", "CacheMiss",
			"--dimensions", "Name=service,Value=metrics-verify", "Name=operation,Value=cache-read",
			"--start-time", new Date(startMs).toISOString(),
			"--end-time", new Date(NOW + 60000).toISOString(),
			"--period", String(METRIC_PERIOD_SECONDS),
			"--statistics", "SampleCount", "Sum"
		]]);
		expect(METRIC_PERIOD_SECONDS).toBe(60);
	});

	it("returns an empty array when the response has no Datapoints or is null", async () => {
		const args = { namespace: "N", metricName: "M", dimensions: { a: "b" }, statistics: ["Sum"], startMs: 0 };
		expect(await getMetricStatistics({ aws: fakeAws({}), ...args })).toEqual([]);
		expect(await getMetricStatistics({ aws: fakeAws(null), ...args })).toEqual([]);
	});

	it("passes a failure of the AWS CLI to the caller", async () => {
		const aws = { json: async () => { throw new Error("denied"); } };
		await expect(getMetricStatistics({ aws, namespace: "N", metricName: "M", dimensions: {}, statistics: ["Sum"], startMs: 0 })).rejects.toThrow("denied");
	});
});
