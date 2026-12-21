/**
 * Test: Powertools module-load integration (opt-in start-up)
 *
 * Purpose: Verify what loading the package does and does not do, with the devDependency
 * Powertools packages installed. Covers Not opted in (no Powertools module loaded, no
 * output), Master flag truthy, one Capability flag truthy, Master flag `false` with a
 * Capability flag truthy, the Summary line, the empty-metrics flush, the Logger level in
 * DEV and PROD, and the Lambda context pass-through.
 *
 * Why children are needed: the Tools index calls `initPowertools()` once, at module load,
 * and a module cannot be loaded twice in one process (design.md F3 and F4). Each case
 * therefore runs `test/powertools/fixtures/powertools-load-child.cjs` in a fresh Node.js
 * process whose environment this test builds explicitly, and parses the one JSON document
 * `{ result, lines }` the child prints.
 *
 * Setup:
 * - Children start only through `execFileSync(process.execPath, [fixturePath, action], ...)`
 *   with a 15,000 ms timeout. No shell, no `npm`, no Jest in a child.
 * - Each child environment is a copy of `process.env` with the Powertools flags, the
 *   X-Ray flags and the log-level variables deleted, then the case's variables set.
 *   The parent's `process.env` is never changed.
 * - The four Powertools flags must be unset when running the suite (design.md Q2, F5).
 *   Run Jest with:
 *   `env -u CACHE_DATA_POWERTOOLS -u CACHE_DATA_POWERTOOLS_TRACER -u CACHE_DATA_POWERTOOLS_LOGGER -u CACHE_DATA_POWERTOOLS_METRICS`
 *   Other test files that import the Tools index start the integration at load when a flag
 *   is set in the shell. This file clears the flags for its children, so it is not affected.
 *
 * Teardown:
 * - `jest.restoreAllMocks()` after each test. Children exit on their own.
 *
 * Known Issues:
 * - A child that does not finish within 15 seconds is killed and the test fails.
 *
 * Related Tests:
 * - test/powertools/integration/backwards-compatibility-tests.jest.mjs
 * - test/powertools/unit/powertools-opt-in-unit-tests.jest.mjs (file A)
 * - test/powertools/unit/powertools-state-export-unit-tests.jest.mjs (file B)
 *
 * Validates: Requirements 12.7, 12.8, 12.9, 12.10, 12.17, 12.18, 12.20, 2.1, 2.3, 2.6,
 * 3.4, 5.2, 5.10, 6.2, 6.4, 7.3, 8.1, 8.2, 8.6, 9.1, 9.2, 9.6
 *
 * @module test/powertools/integration/powertools-module-load-integration-tests
 */

import { describe, it, expect, jest, afterEach } from "@jest/globals";
import { execFileSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, "../../..");
const FIXTURE_PATH = resolve(__dirname, "../fixtures/powertools-load-child.cjs");

const CHILD_TIMEOUT_MS = 15000;
const JEST_TIMEOUT_MS = 30000;

/** Variables deleted from every child environment before the case's variables are set. */
const CLEARED_VARIABLES = [
	"CACHE_DATA_POWERTOOLS",
	"CACHE_DATA_POWERTOOLS_TRACER",
	"CACHE_DATA_POWERTOOLS_LOGGER",
	"CACHE_DATA_POWERTOOLS_METRICS",
	"CacheData_AWSXRayOn",
	"CACHE_DATA_AWS_X_RAY_ON",
	"POWERTOOLS_SERVICE_NAME",
	"POWERTOOLS_METRICS_NAMESPACE",
	"POWERTOOLS_LOG_LEVEL",
	"LOG_LEVEL",
	"AWS_LAMBDA_LOG_LEVEL",
	"CACHE_DATA_ENV",
	"CACHE_DATA_LOG_LEVEL",
	// Read by the start-up ColdStart record (design.md F5) and by Powertools Metrics (design.md F9)
	"AWS_LAMBDA_INITIALIZATION_TYPE",
	"POWERTOOLS_DEV",
	"POWERTOOLS_METRICS_DISABLED",
	// Read once by the MetricsHelper constructor to choose Immediate or Batched publishing
	"AWS_LAMBDA_MAX_CONCURRENCY"
];

const SUMMARY_LINE_PATTERN = /^\[PowertoolsInit\] tracer=\S+ logger=(on|off) metrics=(on|off)$/;
const PER_CAPABILITY_FRAGMENTS = [
	"Tracer provider selected",
	"Logger initialized with service name",
	"Metrics initialized with namespace"
];
const EXAMPLE_REQUEST_ID = "c0ffee00-0000-4000-8000-000000000001";

/**
 * Build a child environment: a copy of the parent's environment, minus the cleared
 * variables, plus the case's variables. The parent's `process.env` is not changed.
 *
 * @param {Object<string, string>} caseVariables - Variables the case sets
 * @returns {Object<string, string>} Environment for the child
 */
function buildChildEnv(caseVariables) {
	const env = { ...process.env };
	for (const name of CLEARED_VARIABLES) {
		delete env[name];
	}
	return { ...env, ...caseVariables };
}

/**
 * Run the child fixture once and parse its JSON document.
 *
 * @param {string} action - One of `load`, `flush`, `log`, `context`, `batching`
 * @param {Object<string, string>} caseVariables - Variables the case sets
 * @returns {{ result: { state: { tracer: boolean, logger: boolean, metrics: boolean }, provider: string|null, hasLoggerBridge: boolean, hasMetricsHelper: boolean, powertoolsModulesLoaded: boolean }, lines: Array<string> }} Parsed child output
 */
function runChild(action, caseVariables) {
	// >! Use execFileSync with process.execPath: no shell interprets the arguments, and no npm script runs
	const stdout = execFileSync(process.execPath, [FIXTURE_PATH, action], {
		cwd: PROJECT_ROOT,
		env: buildChildEnv(caseVariables),
		encoding: "utf8",
		timeout: CHILD_TIMEOUT_MS,
		stdio: ["pipe", "pipe", "pipe"]
	});
	return JSON.parse(stdout.trim());
}

/**
 * Parse every recorded line that is a JSON object.
 *
 * @param {Array<string>} lines - Lines recorded by the child
 * @returns {Array<Object>} Parsed objects, in order
 */
function parseJsonLines(lines) {
	const parsed = [];
	for (const line of lines) {
		try {
			const value = JSON.parse(line);
			if (value !== null && typeof value === "object") {
				parsed.push(value);
			}
		} catch {
			// Not JSON: a plain log line
		}
	}
	return parsed;
}

/**
 * Return every recorded line that parses to a JSON object with an `_aws` key (an EMF line),
 * with its index in `lines`.
 *
 * @param {Array<string>} lines - Lines recorded by the child
 * @returns {Array<{ index: number, raw: string, value: Object }>} EMF lines, in order
 */
function emfLines(lines) {
	const found = [];
	lines.forEach((line, index) => {
		try {
			const value = JSON.parse(line);
			if (value !== null && typeof value === "object" && "_aws" in value) {
				found.push({ index, raw: line, value });
			}
		} catch {
			// Not JSON: a plain log line
		}
	});
	return found;
}

/**
 * Assert the outcome shared by every case where the integration did not start.
 *
 * @param {{ result: Object, lines: Array<string> }} output - Parsed child output
 */
function expectNotStarted(output) {
	const { result, lines } = output;
	expect(result.state).toEqual({ tracer: false, logger: false, metrics: false });
	expect(result.provider).toBeNull();
	expect(result.hasLoggerBridge).toBe(false);
	expect(result.hasMetricsHelper).toBe(false);
	expect(result.powertoolsModulesLoaded).toBe(false);
	expect(lines.filter((line) => line.startsWith("[PowertoolsInit]"))).toEqual([]);
	expect(lines.filter((line) => line.startsWith("[WARN] PowertoolsInit"))).toEqual([]);
	// No Powertools Logger or EMF output
	const structured = parseJsonLines(lines).filter((value) => "level" in value || "_aws" in value);
	expect(structured).toEqual([]);
}

/**
 * Assert exactly one Summary line, equal to the expected one, and no per-capability line.
 *
 * @param {Array<string>} lines - Lines recorded by the child
 * @param {string} expectedSummary - The expected Summary line
 */
function expectSummary(lines, expectedSummary) {
	const summaries = lines.filter((line) => line.startsWith("[PowertoolsInit]"));
	expect(summaries).toHaveLength(1);
	expect(summaries[0]).toMatch(SUMMARY_LINE_PATTERN);
	expect(summaries[0]).toBe(expectedSummary);
	for (const fragment of PER_CAPABILITY_FRAGMENTS) {
		expect(lines.filter((line) => line.includes(fragment))).toEqual([]);
	}
}

describe("Powertools module load (subprocess)", () => {
	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("Not opted in: starts nothing and writes nothing", () => {
		const output = runChild("load", {});
		expectNotStarted(output);
	}, JEST_TIMEOUT_MS);

	it("Master flag truthy: starts all three capabilities and writes one Summary line", () => {
		const { result, lines } = runChild("load", { CACHE_DATA_POWERTOOLS: "true" });
		expect(result.state).toEqual({ tracer: true, logger: true, metrics: true });
		expect(result.provider).toBe("powertools-tracer");
		// Shows the "not opted in" probe is not vacuous
		expect(result.powertoolsModulesLoaded).toBe(true);
		expectSummary(lines, "[PowertoolsInit] tracer=powertools-tracer logger=on metrics=on");
	}, JEST_TIMEOUT_MS);

	it("One capability flag truthy: starts only that capability", () => {
		const { result, lines } = runChild("load", { CACHE_DATA_POWERTOOLS_LOGGER: "true" });
		expect(result.state).toEqual({ tracer: false, logger: true, metrics: false });
		expect(result.provider).toBe("none");
		expect(result.hasLoggerBridge).toBe(true);
		expect(result.hasMetricsHelper).toBe(false);
		expectSummary(lines, "[PowertoolsInit] tracer=none logger=on metrics=off");
	}, JEST_TIMEOUT_MS);

	it("One capability flag truthy with X-Ray on: selects the raw X-Ray provider", () => {
		const { result, lines } = runChild("load", {
			CACHE_DATA_POWERTOOLS_METRICS: "true",
			CacheData_AWSXRayOn: "true"
		});
		expect(result.state).toEqual({ tracer: false, logger: false, metrics: true });
		expect(result.provider).toBe("raw-xray");
		expectSummary(lines, "[PowertoolsInit] tracer=raw-xray logger=off metrics=on");
	}, JEST_TIMEOUT_MS);

	it("Master flag false with a capability flag truthy: starts nothing and writes nothing", () => {
		const output = runChild("load", {
			CACHE_DATA_POWERTOOLS: "false",
			CACHE_DATA_POWERTOOLS_TRACER: "true"
		});
		expectNotStarted(output);
	}, JEST_TIMEOUT_MS);

	it("Empty flush: does not write the empty-store warning", () => {
		const { result, lines } = runChild("flush", { CACHE_DATA_POWERTOOLS_METRICS: "true" });
		// Metrics are on, so the flush reached the Powertools helper
		expect(result.state.metrics).toBe(true);
		expect(result.hasMetricsHelper).toBe(true);
		expect(lines.filter((line) => line.includes("No application metrics to publish"))).toEqual([]);
	}, JEST_TIMEOUT_MS);

	it("Batching: publishes at each record call until the first flush, then at each flush", () => {
		const { result, lines } = runChild("batching", {
			CACHE_DATA_POWERTOOLS_METRICS: "true",
			POWERTOOLS_SERVICE_NAME: "example-service"
		});
		expect(result.state.metrics).toBe(true);
		expectSummary(lines, "[PowertoolsInit] tracer=none logger=off metrics=on");

		const marker1 = lines.indexOf("[fixture] flush 1");
		const marker2 = lines.indexOf("[fixture] flush 2");
		expect(marker1).toBeGreaterThan(-1);
		expect(marker2).toBeGreaterThan(marker1);

		const emf = emfLines(lines);
		const before = emf.filter((entry) => entry.index < marker1);
		const between = emf.filter((entry) => entry.index > marker1 && entry.index < marker2);
		const after = emf.filter((entry) => entry.index > marker2);

		// Immediate mode: one document per record call, before the first flush
		expect(before).toHaveLength(3);
		before.forEach((entry, position) => {
			expect(entry.value.operation).toBe("endpoint-request");
			expect(entry.value.EndpointLatency).toBe([10, 20, 30][position]);
		});

		// The first flush has nothing stored, and the records after it are held
		expect(between).toEqual([]);

		// Batched mode: the second flush writes one document with the three later values
		expect(after).toHaveLength(1);
		expect(after[0].value.operation).toBe("endpoint-request");
		expect(after[0].value.EndpointLatency).toEqual([40, 50, 60]);
		expect(after[0].raw).toContain("\"operation\":\"endpoint-request\"");

		expect(lines.filter((line) => line.includes("No application metrics to publish"))).toEqual([]);
	}, JEST_TIMEOUT_MS);

	it("DEV level: DEBUG and DIAG calls reach the Powertools Logger as DEBUG", () => {
		const { lines } = runChild("log", {
			CACHE_DATA_POWERTOOLS_LOGGER: "true",
			CACHE_DATA_ENV: "DEV",
			CACHE_DATA_LOG_LEVEL: "5"
		});
		const entries = parseJsonLines(lines);
		const debugEntry = entries.find((entry) => entry.message === "example debug line");
		const diagEntry = entries.find((entry) => entry.message === "example diag line");
		expect(debugEntry).toBeDefined();
		expect(debugEntry.level).toBe("DEBUG");
		expect(diagEntry).toBeDefined();
		expect(diagEntry.level).toBe("DEBUG");
	}, JEST_TIMEOUT_MS);

	it("PROD cap: DEBUG and DIAG calls do not reach the Powertools Logger", () => {
		const { lines } = runChild("log", {
			CACHE_DATA_POWERTOOLS_LOGGER: "true",
			CACHE_DATA_ENV: "PROD",
			CACHE_DATA_LOG_LEVEL: "5"
		});
		const entries = parseJsonLines(lines);
		expect(entries.filter((entry) => entry.message === "example debug line")).toEqual([]);
		expect(entries.filter((entry) => entry.message === "example diag line")).toEqual([]);
		const infoEntry = entries.find((entry) => entry.message === "example info line");
		expect(infoEntry).toBeDefined();
		expect(infoEntry.level).toBe("INFO");
	}, JEST_TIMEOUT_MS);

	it("Lambda context: the Powertools Logger writes the request ID and function name", () => {
		const { lines } = runChild("context", { CACHE_DATA_POWERTOOLS_LOGGER: "true" });
		const entry = parseJsonLines(lines).find((value) => value.message === "example context line");
		expect(entry).toBeDefined();
		expect(entry.function_request_id).toBe(EXAMPLE_REQUEST_ID);
		expect(entry.function_name).toBe("example-function");
	}, JEST_TIMEOUT_MS);

	describe("ColdStart at start-up", () => {
		const METRICS_SUMMARY = "[PowertoolsInit] tracer=none logger=off metrics=on";

		it("on-demand: writes one ColdStart EMF line with operation lambda-init after the Summary line", () => {
			const { result, lines } = runChild("load", {
				CACHE_DATA_POWERTOOLS_METRICS: "true",
				AWS_LAMBDA_INITIALIZATION_TYPE: "on-demand",
				POWERTOOLS_SERVICE_NAME: "example-service"
			});
			expect(result.state).toEqual({ tracer: false, logger: false, metrics: true });
			expectSummary(lines, METRICS_SUMMARY);

			const emf = emfLines(lines);
			expect(emf).toHaveLength(1);
			const [{ index, raw, value }] = emf;
			expect(value._aws.CloudWatchMetrics[0].Dimensions).toEqual([["service", "operation"]]);
			expect(value._aws.CloudWatchMetrics[0].Metrics).toEqual([{ Name: "ColdStart", Unit: "Count" }]);
			expect(value.operation).toBe("lambda-init");
			expect(value.service).toBe("example-service");
			expect(value.ColdStart).toBe(1);
			expect(raw).toContain("\"operation\":\"lambda-init\"");
			expect(index).toBeGreaterThan(lines.indexOf(METRICS_SUMMARY));
		}, JEST_TIMEOUT_MS);

		it("variable not set: writes no EMF line", () => {
			const { lines } = runChild("load", { CACHE_DATA_POWERTOOLS_METRICS: "true" });
			expectSummary(lines, METRICS_SUMMARY);
			expect(emfLines(lines)).toEqual([]);
		}, JEST_TIMEOUT_MS);

		it("provisioned-concurrency: writes no EMF line", () => {
			const { lines } = runChild("load", {
				CACHE_DATA_POWERTOOLS_METRICS: "true",
				AWS_LAMBDA_INITIALIZATION_TYPE: "provisioned-concurrency"
			});
			expectSummary(lines, METRICS_SUMMARY);
			expect(emfLines(lines)).toEqual([]);
		}, JEST_TIMEOUT_MS);

		it("Not opted in with on-demand: starts nothing and writes nothing", () => {
			const output = runChild("load", { AWS_LAMBDA_INITIALIZATION_TYPE: "on-demand" });
			expectNotStarted(output);
		}, JEST_TIMEOUT_MS);
	});

	it("Context, not opted in: addLambdaContext() changes nothing and the plain log line is written", () => {
		const { result, lines } = runChild("context", {});
		expect(result.state).toEqual({ tracer: false, logger: false, metrics: false });
		expect(result.hasLoggerBridge).toBe(false);
		// DebugAndLog.writeLog() writes "[TAG] message" with console.info for INFO when the bridge is not active
		expect(lines.filter((line) => line === "[INFO] example context line")).toHaveLength(1);
		expect(parseJsonLines(lines)).toEqual([]);
		expect(lines.filter((line) => line.startsWith("[PowertoolsInit]"))).toEqual([]);
	}, JEST_TIMEOUT_MS);
});
