/**
 * ClientRequest Lambda Context Unit Tests
 *
 * Purpose: Verify that the ClientRequest constructor passes the `context`
 * argument it receives to DebugAndLog.addLambdaContext() on every construction,
 * that an active Logger bridge receives the context only when it is an object,
 * that the constructor adds no new failure for a context that is null,
 * undefined or not an object, and that ClientRequest.class.js does not reference
 * LoggerBridge or PowertoolsInit.
 * (Spec 1-4-2-powertools-integration-never-starts-the-package, design.md
 * "New test files", D. Requirements 5.8, 5.9, 5.10, 12.16.)
 *
 * Setup: ClientRequest.init({ validations: testValidationsA }) once at load.
 * beforeEach saves and clears the Powertools variables, silences the console
 * and calls resetForTesting() so the Logger state is empty. Tests that need an
 * active bridge assign a fake to
 * TestHarness.getInternals().powertoolsState.logger.instance, which is the same
 * PowertoolsInit module instance DebugAndLog reads through its lazy getter.
 *
 * Teardown: afterEach calls resetForTesting(), jest.restoreAllMocks() and
 * restores process.env.
 *
 * Known constraints:
 * - Baseline behavior for a context that is null, undefined or not an object:
 *   the constructor THROWS a TypeError at `this.deadline()`, which calls
 *   `getContext().getRemainingTimeInMillis()` (ClientRequest.class.js, the
 *   props object of the constructor). Requirement 5.10 says the constructor
 *   behaves as in the Baseline, so these tests do not expect construction to
 *   succeed. They assert that DebugAndLog.addLambdaContext() received the value
 *   (the call comes before #authenticate() and before the throw), that the
 *   thrown error is the Baseline TypeError and not a new one, and that the fake
 *   bridge's addContext was not called. design.md D lists "construction does not
 *   throw" for these contexts. That line does not hold against the Baseline.
 * - The test source check reads the file text only. No child process is started.
 *
 * Related tests:
 * - test/request/client-request-getmethod-unit-tests.jest.mjs (event shape)
 * - test/powertools/unit/debugandlog-add-lambda-context-unit-tests.jest.mjs
 *   (the method under call; same injection pattern)
 *
 * All values here are fictitious.
 */

import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import { readFileSync } from "node:fs";
import {
	saveEnv,
	restoreEnv,
	clearPowertoolsEnv
} from "../powertools/helpers/env-helper.mjs";

import { testValidationsA } from "../helpers/test-validations.js";
import { testContextA } from "../helpers/test-context.js";

const PowertoolsInit = await import("../../src/lib/tools/PowertoolsInit.js");
const { TestHarness } = PowertoolsInit.default || PowertoolsInit;
const { ClientRequest, DebugAndLog } = await import("../../src/lib/tools/index.js");

ClientRequest.init({ validations: testValidationsA });

const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"];

const NON_OBJECT_CONTEXTS = [
	{ label: "null", value: null },
	{ label: "undefined", value: undefined },
	{ label: "a string", value: "x" },
	{ label: "a number", value: 7 }
];

/**
 * Create a minimal API Gateway event.
 * @returns {Object} A minimal API Gateway event object
 */
function createEvent() {
	return {
		httpMethod: "GET",
		path: "/test/resource",
		resource: "/test/resource",
		pathParameters: null,
		queryStringParameters: null,
		headers: {
			"User-Agent": "TestAgent/1.0",
			"Referer": "https://example.com/test"
		},
		body: null,
		requestContext: {
			accountId: "123456789012",
			resourceId: "abc123",
			stage: "test",
			requestId: "test-request-id",
			identity: {
				sourceIp: "127.0.0.1",
				userAgent: "TestAgent/1.0"
			},
			resourcePath: "/test/resource",
			httpMethod: "GET",
			apiId: "testapi"
		},
		isBase64Encoded: false
	};
}

/**
 * Construct a ClientRequest and return either the object or the thrown error.
 * @param {*} context - Context argument passed to the constructor
 * @returns {{request: ClientRequest|null, error: Error|null}} Outcome of the construction
 */
function construct(context) {
	try {
		return { request: new ClientRequest(createEvent(), context), error: null };
	} catch (error) {
		return { request: null, error };
	}
}

describe("ClientRequest Lambda context", () => {
	let envSnapshot;

	/**
	 * Inject a fake active bridge. DebugAndLog.writeLog() calls bridge.log() while a
	 * bridge is active, and the constructor can log (for example the Baseline null
	 * context warning), so the fake carries a log() stub next to addContext().
	 * @param {Function} addContext - Stub for addContext()
	 */
	const setActiveBridge = (addContext) => {
		TestHarness.getInternals().powertoolsState.logger.instance = {
			isActive: true,
			addContext,
			log: jest.fn()
		};
	};

	beforeEach(() => {
		envSnapshot = saveEnv();
		clearPowertoolsEnv();

		// Construction with a null context writes a Baseline warning; keep the output quiet
		for (const method of CONSOLE_METHODS) {
			jest.spyOn(console, method).mockImplementation(() => {});
		}

		TestHarness.getInternals().resetForTesting();
	});

	afterEach(() => {
		jest.restoreAllMocks();
		TestHarness.getInternals().resetForTesting();
		restoreEnv(envSnapshot);
	});

	describe("call to DebugAndLog.addLambdaContext()", () => {
		it("is called once with testContextA for one construction", () => {
			const spy = jest.spyOn(DebugAndLog, "addLambdaContext");

			const { request, error } = construct(testContextA);

			expect(error).toBeNull();
			expect(request).toBeInstanceOf(ClientRequest);
			expect(spy).toHaveBeenCalledTimes(1);
			expect(spy.mock.calls[0][0]).toBe(testContextA);
		});

		it("is called twice for two constructions", () => {
			const spy = jest.spyOn(DebugAndLog, "addLambdaContext");

			expect(construct(testContextA).error).toBeNull();
			expect(construct(testContextA).error).toBeNull();

			expect(spy).toHaveBeenCalledTimes(2);
			expect(spy.mock.calls[0][0]).toBe(testContextA);
			expect(spy.mock.calls[1][0]).toBe(testContextA);
		});

		it.each(NON_OBJECT_CONTEXTS)("receives $label exactly as passed", ({ value }) => {
			const spy = jest.spyOn(DebugAndLog, "addLambdaContext");

			construct(value);

			expect(spy).toHaveBeenCalledTimes(1);
			expect(spy.mock.calls[0]).toHaveLength(1);
			expect(spy.mock.calls[0][0]).toBe(value);
		});
	});

	describe("context that is null, undefined or not an object (Requirement 5.10)", () => {
		it.each(NON_OBJECT_CONTEXTS)("adds no new failure when the context is $label", ({ value }) => {
			const spy = jest.spyOn(DebugAndLog, "addLambdaContext");

			const { request, error } = construct(value);

			// Baseline: the constructor reads context.getRemainingTimeInMillis() and throws a TypeError
			expect(request).toBeNull();
			expect(error).toBeInstanceOf(TypeError);
			expect(error.message).toContain("getRemainingTimeInMillis");
			// addLambdaContext() ran before the throw and did not throw itself
			expect(spy).toHaveBeenCalledTimes(1);
			expect(spy.mock.results[0].type).toBe("return");
			expect(spy.mock.results[0].value).toBeUndefined();
		});
	});

	describe("active fake bridge", () => {
		it("calls the bridge addContext once with testContextA", () => {
			const addContext = jest.fn();
			setActiveBridge(addContext);

			const { request, error } = construct(testContextA);

			expect(error).toBeNull();
			expect(request).toBeInstanceOf(ClientRequest);
			expect(addContext).toHaveBeenCalledTimes(1);
			expect(addContext.mock.calls[0][0]).toBe(testContextA);
		});

		it("calls the bridge addContext once for each of two constructions", () => {
			const addContext = jest.fn();
			setActiveBridge(addContext);

			construct(testContextA);
			construct(testContextA);

			expect(addContext).toHaveBeenCalledTimes(2);
		});

		it.each(NON_OBJECT_CONTEXTS)("does not call the bridge addContext when the context is $label", ({ value }) => {
			const addContext = jest.fn();
			setActiveBridge(addContext);

			const { error } = construct(value);

			expect(error).toBeInstanceOf(TypeError);
			expect(addContext).not.toHaveBeenCalled();
		});

		it("leaves isValid() and the request properties the same as with no bridge", () => {
			const withoutBridge = construct(testContextA).request;
			setActiveBridge(jest.fn());
			const withBridge = construct(testContextA).request;

			expect(withBridge.isValid()).toBe(withoutBridge.isValid());
			const propsWithout = withoutBridge.getProps();
			const propsWith = withBridge.getProps();
			expect(propsWith.method).toBe(propsWithout.method);
			expect(propsWith.path).toBe(propsWithout.path);
			expect(propsWith.resource).toBe(propsWithout.resource);
			expect(propsWith.client).toEqual(propsWithout.client);
		});

		it("builds the request when the bridge addContext throws", () => {
			const addContext = jest.fn(() => {
				throw new Error("addContext exploded");
			});
			setActiveBridge(addContext);

			const { request, error } = construct(testContextA);

			expect(addContext).toHaveBeenCalledTimes(1);
			expect(error).toBeNull();
			expect(request).toBeInstanceOf(ClientRequest);
		});
	});

	describe("source check (Requirement 5.9)", () => {
		it("ClientRequest.class.js contains neither LoggerBridge nor PowertoolsInit", () => {
			const source = readFileSync(new URL("../../src/lib/tools/ClientRequest.class.js", import.meta.url), "utf8");

			expect(source).not.toContain("LoggerBridge");
			expect(source).not.toContain("PowertoolsInit");
		});
	});
});
