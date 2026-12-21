/**
 * Property-based tests for the Immediate and Batched publishing modes of MetricsHelper.
 *
 * Test: One EMF document per operation (Properties 1 to 5 of the spec
 * 1-4-2-powertools-metrics-one-emf-document-is-written)
 *
 * Purpose: Verify, for generated sequences of record calls and flush() calls, that MetricsHelper
 * loses and duplicates no value (Property 1), publishes every value under its own operation
 * (Property 2), writes one document per record call until the first flush() and only Powertools'
 * own publish at 100 values afterwards (Property 3), writes at most one document per operation
 * per flush() (Property 4), and always publishes at once under Multi-concurrency (Property 5).
 * The tests read the EMF documents that the real @aws-lambda-powertools/metrics writes to
 * process.stdout, through test/powertools/helpers/emf-capture.mjs.
 *
 * Every expected value comes from the oracle in this file. The oracle maps each record kind to
 * its operation and metrics with literal tables, tracks the mode and, per operation, the number
 * of stored values of each metric, and counts one automatic publish when a count reaches 100 in
 * Batched mode. It does not call MetricsHelper.
 *
 * Setup:
 * - Powertools environment variables (including POWERTOOLS_DEV and POWERTOOLS_METRICS_DISABLED,
 *   which change where EMF goes) are saved and cleared
 * - globalThis.awslambda (which holds InvokeStore) is saved
 * - process.stdout.write and process.stderr.write are captured, console.warn and console.info
 *   are silenced
 * - Each run creates its own helper, asserts it is active and clears the capture
 *
 * Teardown:
 * - process.env, globalThis.awslambda, the PowertoolsInit state and all spies are restored
 *
 * Known Issues:
 * - Properties 3 and 4 fail against a MetricsHelper that publishes at every record call.
 * - The test "some run reached 100 values of a metric" depends on the properties above it
 *   having run in the same file. Running it alone with `-t` fails.
 *
 * Related Tests:
 * - test/powertools/unit/metrics-batching-unit-tests.jest.mjs
 *
 * **Validates: Requirements 11.9, 11.10, 11.11, 11.12, 2.4, 2.5, 2.6, 2.7, 2.8, 3.1, 3.2, 3.3,
 * 3.5, 4.1, 4.2, 4.3, 4.4, 4.5, 5.1, 5.2, 5.3**
 */
import { describe, it, expect, beforeEach, afterEach, jest } from "@jest/globals";
import fc from "fast-check";
import {
	POWERTOOLS_ENV_VARS,
	saveEnv,
	restoreEnv,
	clearPowertoolsEnv
} from "../helpers/env-helper.mjs";
import { installEmfCapture, valuesOf, metricNamesOf } from "../helpers/emf-capture.mjs";

const MetricsHelperModule = await import("../../../src/lib/utils/MetricsHelper.js");
const PowertoolsInitModule = await import("../../../src/lib/tools/PowertoolsInit.js");

const { MetricsHelper } = MetricsHelperModule.default || MetricsHelperModule;
const { TestHarness: InitTestHarness } = PowertoolsInitModule.default || PowertoolsInitModule;

const { resetForTesting } = InitTestHarness.getInternals();

/**
 * Environment variables that the tests save, clear and restore. POWERTOOLS_DEV makes Powertools write
 * through the global console, and POWERTOOLS_METRICS_DISABLED stops it writing.
 * @type {string[]}
 */
const ENV_NAMES = [...POWERTOOLS_ENV_VARS, "POWERTOOLS_DEV", "POWERTOOLS_METRICS_DISABLED"];

const NAMESPACE = "ExampleNamespace";
const SERVICE_NAME = "example-service";
const DIMENSIONS = [["service", "operation"]];
const PROPERTY_TIMEOUT_MS = 60000;

/**
 * The operations, in the order the oracle lists them for a flush.
 * @type {string[]}
 */
const OPERATION_ORDER = ["lambda-init", "cache-read", "cache-write", "endpoint-request"];

/**
 * Powertools publishes the whole store of an instance when one metric reaches this many values.
 * @type {number}
 */
const MAX_METRIC_VALUES = 100;

/**
 * Oracle table: the operation and the metrics each record kind adds, in the order they are added.
 * A latency is Math.round(durationMs). Adding 0 turns -0 into 0, which JSON writes as 0.
 */
const RECORD_TABLE = {
	hit: {
		operation: "cache-read",
		metrics: (step) => [["CacheHit", 1], ["ReadLatency", Math.round(step.durationMs) + 0]]
	},
	miss: {
		operation: "cache-read",
		metrics: (step) => [["CacheMiss", 1], ["ReadLatency", Math.round(step.durationMs) + 0]]
	},
	write: {
		operation: "cache-write",
		metrics: (step) => [["WriteLatency", Math.round(step.durationMs) + 0]]
	},
	endpoint: {
		operation: "endpoint-request",
		metrics: (step) => {
			const added = [["EndpointLatency", Math.round(step.durationMs) + 0]];
			if (step.statusCode >= 400) {
				added.push(["EndpointError", 1]);
			}
			return added;
		}
	}
};

/**
 * Oracle table: the metric names each operation may publish.
 */
const METRICS_OF_OPERATION = {
	"lambda-init": ["ColdStart"],
	"cache-read": ["CacheHit", "CacheMiss", "ReadLatency"],
	"cache-write": ["WriteLatency"],
	"endpoint-request": ["EndpointLatency", "EndpointError"]
};

// ---------------------------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------------------------

const duration = fc.double({ min: 0, max: 10000, noNaN: true, noDefaultInfinity: true });
const statusCode = fc.integer({ min: 100, max: 599 });

const recordStep = fc.oneof(
	duration.map((durationMs) => ({ kind: "hit", durationMs })),
	duration.map((durationMs) => ({ kind: "miss", durationMs })),
	duration.map((durationMs) => ({ kind: "write", durationMs })),
	fc.tuple(duration, statusCode).map(([durationMs, code]) => ({ kind: "endpoint", durationMs, statusCode: code }))
);
const flushStep = fc.constant({ kind: "flush" });

// Flushes about one step in ten
const mixed = fc.array(
	fc.oneof({ weight: 9, arbitrary: recordStep }, { weight: 1, arbitrary: flushStep }),
	{ minLength: 1, maxLength: 300 }
);

// No flush at all: Immediate mode throughout
const neverFlushed = fc.array(recordStep, { minLength: 1, maxLength: 300 });

// A flush, then 100 to 250 record calls of one kind, then a mixed tail: reaches 100 values of a metric
const longBatch = fc.tuple(
	fc.constantFrom("hit", "miss", "write", "endpoint"),
	fc.array(fc.tuple(duration, statusCode), { minLength: 100, maxLength: 250 }),
	fc.array(fc.oneof(recordStep, flushStep), { maxLength: 49 })
).map(([kind, draws, tail]) => [
	{ kind: "flush" },
	...draws.map(([durationMs, code]) => (kind === "endpoint" ? { kind, durationMs, statusCode: code } : { kind, durationMs })),
	...tail
]);

const steps = fc.oneof(mixed, neverFlushed, longBatch);

// A value of AWS_LAMBDA_MAX_CONCURRENCY that is not empty after trim()
const pad = fc.array(fc.constantFrom(" ", "\t"), { maxLength: 2 }).map((chars) => chars.join(""));
const concurrency = fc.tuple(pad, fc.stringMatching(/^[0-9A-Za-z]{1,6}$/), pad)
	.map(([before, core, after]) => before + core + after);

// ---------------------------------------------------------------------------------------------
// Oracle
// ---------------------------------------------------------------------------------------------

/**
 * Create an oracle for one run. It predicts when documents are written and which values they hold.
 *
 * @param {boolean} isMultiConcurrency - True when AWS_LAMBDA_MAX_CONCURRENCY is set for the run
 * @returns {{record: function(Object): {operation: string, documents: number, autoPublishes: number}, flush: function(): {operations: string[]}, totals: function(): Object, reachedHundred: function(): boolean}} The oracle
 */
function createOracle(isMultiConcurrency) {
	let isBatched = false;
	let hundredReached = false;
	const stores = new Map();
	const published = {};

	function store(operation) {
		if (!stores.has(operation)) {
			stores.set(operation, new Map());
		}
		return stores.get(operation);
	}

	return {
		record(step) {
			const { operation, metrics } = RECORD_TABLE[step.kind];
			const added = metrics(step);
			for (const [name, value] of added) {
				const key = `${operation}/${name}`;
				(published[key] = published[key] || []).push(value);
			}
			if (!isBatched) {
				return { operation, documents: 1, autoPublishes: 0 };
			}
			let autoPublishes = 0;
			const operationStore = store(operation);
			for (const [name] of added) {
				operationStore.set(name, (operationStore.get(name) || 0) + 1);
				if (operationStore.get(name) >= MAX_METRIC_VALUES) {
					autoPublishes++;
					hundredReached = true;
					operationStore.clear();
				}
			}
			return { operation, documents: autoPublishes, autoPublishes };
		},
		flush() {
			if (!isMultiConcurrency) {
				isBatched = true;
			}
			const operations = OPERATION_ORDER.filter((operation) => store(operation).size > 0);
			for (const operation of operations) {
				store(operation).clear();
			}
			return { operations };
		},
		totals() {
			const sorted = {};
			for (const [key, values] of Object.entries(published)) {
				sorted[key] = [...values].sort((a, b) => a - b);
			}
			return sorted;
		},
		reachedHundred() {
			return hundredReached;
		}
	};
}

// ---------------------------------------------------------------------------------------------
// Run support
// ---------------------------------------------------------------------------------------------

/**
 * Number of runs in which the oracle saw a metric reach 100 values in Batched mode.
 * @type {number}
 */
let runsWithHundredValues = 0;

describe("MetricsHelper batching properties", () => {
	let envSnapshot;
	let originalEnvObject;
	let originalAwslambda;
	let capture;

	/**
	 * Create a counter of the EMF documents written since the call, read from the calls of the
	 * process.stdout.write spy. It scans only the calls it has not seen, so reading it after
	 * every step costs one pass over the run.
	 *
	 * @returns {function(): number} Function that returns the number of EMF documents written so far
	 */
	function createDocumentCounter() {
		let cursor = 0;
		let count = 0;
		return () => {
			const calls = process.stdout.write.mock.calls;
			for (; cursor < calls.length; cursor++) {
				if (String(calls[cursor][0]).includes("\"_aws\"")) {
					count++;
				}
			}
			return count;
		};
	}

	/**
	 * Apply one step to a helper.
	 *
	 * @param {Object} helper - A MetricsHelper
	 * @param {Object} step - A step from the generators
	 */
	function applyStep(helper, step) {
		switch (step.kind) {
			case "hit":
				helper.recordCacheHit(step.durationMs);
				break;
			case "miss":
				helper.recordCacheMiss(step.durationMs);
				break;
			case "write":
				helper.recordCacheWrite(step.durationMs);
				break;
			case "endpoint":
				helper.recordEndpointRequest(step.durationMs, step.statusCode);
				break;
			default:
				helper.flush();
		}
	}

	/**
	 * Apply the steps in order to a new helper, reading the document count before and after each step.
	 * The environment of the run is set before this function is called.
	 *
	 * @param {Object[]} stepList - The steps
	 * @param {Object} [options] - Run options
	 * @param {boolean} [options.finalFlush=false] - Append one flush() after the last step
	 * @param {boolean} [options.isMultiConcurrency=false] - The run sets AWS_LAMBDA_MAX_CONCURRENCY
	 * @returns {{docs: Object[], trace: Object[], oracle: Object}} The captured documents, one trace entry per step, and the oracle
	 */
	function runSteps(stepList, { finalFlush = false, isMultiConcurrency = false } = {}) {
		process.stdout.write.mockClear();
		process.stderr.write.mockClear();

		const helper = new MetricsHelper(NAMESPACE, SERVICE_NAME);
		expect(helper.isActive).toBe(true);
		capture.clear();

		const countDocuments = createDocumentCounter();
		const oracle = createOracle(isMultiConcurrency);
		const allSteps = finalFlush ? [...stepList, { kind: "flush" }] : stepList;
		const trace = [];

		for (const step of allSteps) {
			const before = countDocuments();
			applyStep(helper, step);
			const after = countDocuments();
			const expected = step.kind === "flush" ? oracle.flush() : oracle.record(step);
			trace.push({ step, before, after, expected });
		}

		const docs = capture.documents();
		// The per-step counts and the parsed documents agree on how many documents were written
		expect(docs).toHaveLength(countDocuments());

		if (oracle.reachedHundred()) {
			runsWithHundredValues++;
		}
		return { docs, trace, oracle };
	}

	/**
	 * The documents a step wrote.
	 *
	 * @param {Object[]} docs - All captured documents
	 * @param {Object} entry - A trace entry
	 * @returns {Object[]} The documents between the counts before and after the step
	 */
	function docsOfStep(docs, entry) {
		return docs.slice(entry.before, entry.after);
	}

	/**
	 * Install the fake InvokeStore that lets Powertools create a Metrics instance while
	 * AWS_LAMBDA_MAX_CONCURRENCY is set outside Lambda.
	 */
	function installFakeInvokeStore() {
		globalThis.awslambda = { ...globalThis.awslambda, InvokeStore: { hasContext: () => false } };
	}

	beforeEach(() => {
		envSnapshot = saveEnv(ENV_NAMES);
		clearPowertoolsEnv(ENV_NAMES);
		originalEnvObject = process.env;
		originalAwslambda = { present: "awslambda" in globalThis, value: globalThis.awslambda };
		resetForTesting();
		jest.spyOn(console, "warn").mockImplementation(() => {});
		jest.spyOn(console, "info").mockImplementation(() => {});
		capture = installEmfCapture();
	});

	afterEach(() => {
		// Restore the original process.env object first, then its values
		process.env = originalEnvObject;
		restoreEnv(envSnapshot);
		if (originalAwslambda.present) {
			globalThis.awslambda = originalAwslambda.value;
		} else {
			delete globalThis.awslambda;
		}
		resetForTesting();
		jest.restoreAllMocks();
	});

	// -----------------------------------------------------------------------------------------
	// Property 1
	// -----------------------------------------------------------------------------------------

	it("Property 1: no value is lost or duplicated", () => {
		fc.assert(
			fc.property(steps, (stepList) => {
				const { docs, oracle } = runSteps(stepList, { finalFlush: true });

				const actual = {};
				for (const doc of docs) {
					for (const name of metricNamesOf(doc)) {
						const key = `${doc.operation}/${name}`;
						(actual[key] = actual[key] || []).push(...valuesOf(doc, name));
					}
				}
				for (const key of Object.keys(actual)) {
					actual[key].sort((a, b) => a - b);
				}

				expect(actual).toEqual(oracle.totals());
			}),
			{ numRuns: 150 }
		);
	}, PROPERTY_TIMEOUT_MS);

	// -----------------------------------------------------------------------------------------
	// Property 2
	// -----------------------------------------------------------------------------------------

	it("Property 2: every document holds one operation and only that operation's metrics", () => {
		fc.assert(
			fc.property(steps, (stepList) => {
				const { docs } = runSteps(stepList, { finalFlush: true });

				for (const doc of docs) {
					const directive = doc._aws.CloudWatchMetrics[0];
					const names = metricNamesOf(doc);

					expect(directive.Dimensions).toEqual(DIMENSIONS);
					expect(directive.Namespace).toBe(NAMESPACE);
					expect(doc.service).toBe(SERVICE_NAME);
					expect(OPERATION_ORDER).toContain(doc.operation);
					expect(names.length).toBeGreaterThan(0);
					for (const name of names) {
						expect(METRICS_OF_OPERATION[doc.operation]).toContain(name);
					}
					expect(Object.keys(doc).sort()).toEqual(["_aws", "service", "operation", ...names].sort());
				}
			}),
			{ numRuns: 150 }
		);
	}, PROPERTY_TIMEOUT_MS);

	// -----------------------------------------------------------------------------------------
	// Property 3
	// -----------------------------------------------------------------------------------------

	it("Property 3: one document per record call until the first flush, then only Powertools' own publish", () => {
		fc.assert(
			fc.property(steps, (stepList) => {
				const { docs, trace } = runSteps(stepList);

				for (const entry of trace) {
					if (entry.step.kind === "flush") {
						continue;
					}
					const written = docsOfStep(docs, entry);
					expect(written).toHaveLength(entry.expected.documents);
					for (const doc of written) {
						expect(doc.operation).toBe(entry.expected.operation);
					}
				}
			}),
			{ numRuns: 150 }
		);
	}, PROPERTY_TIMEOUT_MS);

	// -----------------------------------------------------------------------------------------
	// Property 4
	// -----------------------------------------------------------------------------------------

	it("Property 4: a flush writes one document per operation that holds values, and no more", () => {
		fc.assert(
			fc.property(steps, (stepList) => {
				const { docs, trace } = runSteps(stepList);

				let isBatched = false;
				let docsSinceFlush = {};
				let autoPublishesSinceFlush = {};

				for (const entry of trace) {
					const written = docsOfStep(docs, entry);

					if (entry.step.kind !== "flush") {
						if (isBatched) {
							for (const doc of written) {
								docsSinceFlush[doc.operation] = (docsSinceFlush[doc.operation] || 0) + 1;
							}
							const { operation, autoPublishes } = entry.expected;
							autoPublishesSinceFlush[operation] = (autoPublishesSinceFlush[operation] || 0) + autoPublishes;
						}
						continue;
					}

					// One document per operation that holds values, none for the others
					expect(written.map((doc) => doc.operation).sort()).toEqual([...entry.expected.operations].sort());

					if (isBatched) {
						for (const doc of written) {
							docsSinceFlush[doc.operation] = (docsSinceFlush[doc.operation] || 0) + 1;
						}
						// Between two flushes: at most 1 plus the automatic publishes of that operation
						for (const operation of OPERATION_ORDER) {
							expect(docsSinceFlush[operation] || 0).toBeLessThanOrEqual(1 + (autoPublishesSinceFlush[operation] || 0));
						}
					}
					isBatched = true;
					docsSinceFlush = {};
					autoPublishesSinceFlush = {};
				}
			}),
			{ numRuns: 150 }
		);
	}, PROPERTY_TIMEOUT_MS);

	// -----------------------------------------------------------------------------------------
	// Property 5
	// -----------------------------------------------------------------------------------------

	it("Property 5: under Multi-concurrency every record call writes one document and a flush writes none", () => {
		fc.assert(
			fc.property(concurrency, steps, (concurrencyValue, stepList) => {
				const awslambdaBefore = { present: "awslambda" in globalThis, value: globalThis.awslambda };
				try {
					installFakeInvokeStore();
					process.env.AWS_LAMBDA_MAX_CONCURRENCY = concurrencyValue;
					expect(process.env.AWS_LAMBDA_MAX_CONCURRENCY).toBe(concurrencyValue);

					const { docs, trace } = runSteps(stepList, { isMultiConcurrency: true });

					for (const entry of trace) {
						const written = docsOfStep(docs, entry);
						if (entry.step.kind === "flush") {
							expect(written).toHaveLength(0);
						} else {
							expect(written).toHaveLength(1);
							expect(written[0].operation).toBe(entry.expected.operation);
						}
					}
				} finally {
					delete process.env.AWS_LAMBDA_MAX_CONCURRENCY;
					if (awslambdaBefore.present) {
						globalThis.awslambda = awslambdaBefore.value;
					} else {
						delete globalThis.awslambda;
					}
				}
			}),
			{ numRuns: 100 }
		);
	}, PROPERTY_TIMEOUT_MS);

	// -----------------------------------------------------------------------------------------
	// Coverage of the 100-value branch
	// -----------------------------------------------------------------------------------------

	it("some run reached 100 values of a metric in Batched mode", () => {
		expect(runsWithHundredValues).toBeGreaterThan(0);
	});
});
