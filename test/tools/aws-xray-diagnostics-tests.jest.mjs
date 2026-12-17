/**
 * X-Ray diagnostics tests (child processes).
 *
 * Purpose: verify what the package writes, and what AWS.INFO reports, when X-Ray is
 * requested and aws-xray-sdk-core is missing or present. Before this spec, a missing
 * SDK turned tracing off silently, the Powertools start-up line said `tracer=raw-xray`
 * while tracing was off, and loading ApiRequest with the SDK present wrote an SDK error
 * line on every cold start. The six cases cover:
 * - the Powertools path with the SDK blocked (one warning, `tracer=none`, no per-client failure line)
 * - a Lambda cold start with the SDK present (no "Missing AWS Lambda trace data" line)
 * - a load outside Lambda with the SDK present (no "Failed to get the current sub/segment" line)
 * - AWS.INFO with X-Ray off, with X-Ray on and the SDK loading, and with X-Ray on and the SDK blocked
 *
 * The first three cases fail on the implementation that existed before this spec. The
 * three AWS.INFO cases fail until AWS.INFO.AWSXRayLoaded exists.
 *
 * Setup: each test runs the `xray-output` scenario of
 * test/tools/fixtures/aws-classes-child.cjs in a fresh Node.js process, because
 * module-load behavior is unobservable in process once modules are cached. The child
 * records everything written to stdout and stderr during load and returns it as `lines`
 * (the runner drops stderr when a child exits 0). The runner removes every X-Ray,
 * Powertools and Lambda variable from the child environment unless a test sets it.
 * The child is started with execFileSync and a 20-second timeout; each test has a
 * 60-second timeout. No child runs npm test or Jest.
 *
 * Teardown: none. Nothing in the parent process is changed, and each child exits when
 * its scenario finishes.
 *
 * Spec: .kiro/specs/1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray (design.md, "D"; task 3.2)
 * Validates: Requirements 11.3, 11.4, 11.5, 3.6, 4.6, 5.5, 5.6, 6.4, 6.5, 6.6, 7.5
 *
 * Related tests:
 * - test/tools/aws-xray-load-tests.jest.mjs
 * - test/tools/aws-classes-tests.jest.mjs
 * - test/powertools/unit/tracing-provider-tests.jest.mjs
 * - test/powertools/integration/powertools-module-load-integration-tests.jest.mjs
 */

import { describe, it, expect } from "@jest/globals";
import { runChild, xrayWarningLines } from "../helpers/aws-classes-child-runner.mjs";

/** Timeout for each child-process test; the child itself times out at 20 seconds. */
const CHILD_TEST_TIMEOUT_MS = 60000;

/** Child timeout in milliseconds. */
const CHILD_TIMEOUT_MS = 20000;

/** The start-up line expected on the Powertools path when the X-Ray SDK is missing. */
const STARTUP_LINE_TRACER_NONE = "[PowertoolsInit] tracer=none logger=on metrics=off";

/** Start of every start-up line, whatever tracer it names. */
const STARTUP_LINE_PREFIX = "[PowertoolsInit] tracer=";

/** Text the X-Ray SDK writes on a Lambda cold start without trace data. */
const COLD_START_ERROR_TEXT = "Missing AWS Lambda trace data";

/** Text the X-Ray SDK writes when getSegment() is called with no context outside Lambda. */
const NO_CONTEXT_ERROR_TEXT = "Failed to get the current sub/segment from the context";

/** Text the package wrote when a provider without the SDK tried to instrument a client. */
const INSTRUMENT_FAILED_TEXT = "RawXRayProvider.instrumentClient failed";

/**
 * Run the xray-output scenario and assert the child exited 0 and loaded the entry.
 *
 * @param {Object.<string, string|undefined>} env - Child environment overrides
 * @param {{blockXray?: boolean, read?: string}} [args={}] - Scenario arguments
 * @returns {Object} The scenario result
 */
function runXrayOutput(env, args = {}) {
	const run = runChild("xray-output", args, { env, timeout: CHILD_TIMEOUT_MS });
	expect(run.status).toBe(0);
	expect(run.result).not.toBeNull();
	expect(run.result.entryLoaded).toBe(true);
	return run.result;
}

describe("X-Ray diagnostics: lines written at load", () => {

	it("Powertools path with the SDK blocked: one warning, tracer=none, no per-client failure line (Req 11.3, 4.6, 5.5, 5.6)", () => {
		const env = { CACHE_DATA_POWERTOOLS_LOGGER: "true", CACHE_DATA_AWS_X_RAY_ON: "true" };
		const result = runXrayOutput(env, { blockXray: true, read: "s3" });

		expect(result.xrayEnv.CACHE_DATA_AWS_X_RAY_ON).toBe("true");
		expect(result.xraySdkLoaded).toBe(false);
		expect(result.read).toBe("s3");

		// Exactly one start-up line, and it names the tracer that is really active
		expect(result.lines.filter((line) => line === STARTUP_LINE_TRACER_NONE)).toHaveLength(1);
		expect(result.lines.filter((line) => line.startsWith(STARTUP_LINE_PREFIX))).toHaveLength(1);
		expect(result.provider).toBe("none");

		// One warning in total, although both the Direct path and the Powertools path try to load the SDK
		expect(xrayWarningLines(result.lines)).toHaveLength(1);

		// The first AWS client read neither fails nor reports a failure
		expect(result.lines.some((line) => line.includes(INSTRUMENT_FAILED_TEXT))).toBe(false);
	}, CHILD_TEST_TIMEOUT_MS);

	it("Lambda cold start with the SDK present: no 'Missing AWS Lambda trace data' line (Req 11.4, 7.5)", () => {
		const env = { LAMBDA_TASK_ROOT: "/var/task", CACHE_DATA_AWS_X_RAY_ON: "true" };
		const result = runXrayOutput(env);

		expect(result.xrayEnv.CACHE_DATA_AWS_X_RAY_ON).toBe("true");
		expect(result.xraySdkLoaded).toBe(true);
		expect(result.lines.some((line) => line.includes(COLD_START_ERROR_TEXT))).toBe(false);
		expect(xrayWarningLines(result.lines)).toEqual([]);
		expect(result.info.AWSXRayLoaded).toBe(true);
	}, CHILD_TEST_TIMEOUT_MS);

	it("load outside Lambda with the SDK present: no 'Failed to get the current sub/segment' line", () => {
		const result = runXrayOutput({ CACHE_DATA_AWS_X_RAY_ON: "true" });

		expect(result.xraySdkLoaded).toBe(true);
		expect(result.lines.some((line) => line.includes(NO_CONTEXT_ERROR_TEXT))).toBe(false);
		expect(result.lines.some((line) => line.includes(COLD_START_ERROR_TEXT))).toBe(false);
	}, CHILD_TEST_TIMEOUT_MS);
});

describe("X-Ray diagnostics: AWS.INFO", () => {

	it("reports AWSXRayOn and AWSXRayLoaded as false and loads nothing when X-Ray is off (Req 11.5, 6.4)", () => {
		const result = runXrayOutput({});

		expect(result.xrayEnv).toEqual({ CacheData_AWSXRayOn: null, CACHE_DATA_AWS_X_RAY_ON: null });
		expect(result.info).toEqual({ AWSXRayOn: false, AWSXRayLoaded: false });
		// INFO is read before xraySdkLoaded is computed, so reading it must not have loaded the SDK
		expect(result.xraySdkLoaded).toBe(false);
		expect(xrayWarningLines(result.lines)).toEqual([]);
	}, CHILD_TEST_TIMEOUT_MS);

	it("reports both as true when X-Ray is on and the SDK loads (Req 11.5, 6.5)", () => {
		const result = runXrayOutput({ CacheData_AWSXRayOn: "true" });

		expect(result.xrayEnv.CacheData_AWSXRayOn).toBe("true");
		expect(result.xraySdkLoaded).toBe(true);
		expect(result.info).toEqual({ AWSXRayOn: true, AWSXRayLoaded: true });
	}, CHILD_TEST_TIMEOUT_MS);

	it("reports AWSXRayOn true and AWSXRayLoaded false when the SDK is blocked, and still serves reads (Req 11.5, 6.6, 3.6)", () => {
		const result = runXrayOutput({ CACHE_DATA_AWS_X_RAY_ON: "true" }, { blockXray: true, read: "s3" });

		expect(result.xrayEnv.CACHE_DATA_AWS_X_RAY_ON).toBe("true");
		expect(result.xraySdkLoaded).toBe(false);
		expect(result.info).toEqual({ AWSXRayOn: true, AWSXRayLoaded: false });
		expect(result.read).toBe("s3");
		expect(xrayWarningLines(result.lines)).toHaveLength(1);
		// A failed read would surface as an SDK client error line; none is written
		expect(result.lines.some((line) => line.includes(INSTRUMENT_FAILED_TEXT))).toBe(false);
	}, CHILD_TEST_TIMEOUT_MS);
});
