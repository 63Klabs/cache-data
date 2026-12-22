/**
 * Test: ClientRequest referrer allow-list behavior
 *
 * Purpose: Verify the referrer rules of the spec
 * `1-4-2-referrer-allow-list-uses-a-string-suffix-match-so` through real
 * `ClientRequest` objects (Requirements 2, 3, 4, 8 and 10): hostname matching,
 * missing and unparseable referrers, allow-list mistakes, `requiresValidReferrer()`,
 * the values `getReferrerWhiteList()`, `info()` and `getClientReferrer()` return,
 * the one-parse-per-request guarantee, and the validation reasons.
 *
 * Setup:
 * - Events are built from `test/helpers/test-event.js` (cloned, because the
 *   shared event is frozen) with the `Referer` and `Origin` headers replaced.
 * - `DebugAndLog.warn` and `DebugAndLog.log` are spied on with an empty
 *   implementation to keep output quiet and to capture the `RESPONSE` log line.
 *
 * Teardown:
 * - The allow-list and the parameter validations saved in `beforeAll` are passed
 *   back to `ClientRequest.init()` in `afterEach`, and all spies are restored.
 *
 * Known Issues:
 * - Written before `ClientRequest` is wired to `ReferrerMatcher` (task 4 of the
 *   spec), so the cases that depend on the new rule fail until then.
 * - The first test must stay first: it reads the allow-list before any
 *   `init()` call in this file's module instance (Requirement 2.13).
 *
 * No child process, network or AWS call.
 *
 * Related Tests:
 * - test/request/referrer/unit/referrer-matcher-match-unit-tests.jest.mjs
 * - test/request/referrer/property/referrer-matcher-property-tests.jest.mjs
 * - test/request/validation-reason-property-tests.jest.mjs
 */
/* global structuredClone -- a Node.js global */
import { describe, it, expect, jest, beforeAll, beforeEach, afterEach } from "@jest/globals";
import { testEventA } from "../../../helpers/test-event.js";
import { testContextA } from "../../../helpers/test-context.js";
import { testValidationsA } from "../../../helpers/test-validations.js";

const ReferrerMatcher = (await import("../../../../src/lib/utils/ReferrerMatcher.class.js")).default;
const DebugAndLog = (await import("../../../../src/lib/tools/DebugAndLog.class.js")).default;
const { ClientRequest, Response } = await import("../../../../src/lib/tools/index.js");

/**
 * Build an event from the shared test event with the given referrer headers.
 * The shared event's own `Referer` header is removed first.
 *
 * @param {Object<string, string>} [headers={}] Headers to add (`Referer`, `Origin`)
 * @param {Object} [overrides={}] Properties to replace on the cloned event
 * @returns {Object} A new, unfrozen event
 */
function buildEvent(headers = {}, overrides = {}) {
	const event = structuredClone(testEventA);
	delete event.headers.Referer;
	Object.assign(event.headers, headers);
	return Object.assign(event, overrides);
}

/**
 * Initialize the allow-list and build a request.
 *
 * @param {*} referrers Value passed to `ClientRequest.init({ referrers })`
 * @param {Object<string, string>} [headers={}] Referrer headers for the event
 * @returns {ClientRequest} The request
 */
function createRequest(referrers, headers = {}) {
	ClientRequest.init({ referrers });
	return new ClientRequest(buildEvent(headers), testContextA);
}

describe("ClientRequest referrer allow-list", () => {
	let savedReferrers;
	let savedParameters;
	let warnSpy;
	let logSpy;

	beforeAll(() => {
		savedReferrers = ClientRequest.getReferrerWhiteList();
		savedParameters = ClientRequest.getParameterValidations();
	});

	beforeEach(() => {
		warnSpy = jest.spyOn(DebugAndLog, "warn").mockImplementation(() => {});
		logSpy = jest.spyOn(DebugAndLog, "log").mockImplementation(() => {});
	});

	afterEach(() => {
		jest.restoreAllMocks();
		ClientRequest.init({ referrers: savedReferrers, parameters: savedParameters });
	});

	// Must stay the first test: no init() call has run yet in this module instance.
	describe("default allow-list", () => {
		/**
		 * **Validates: Requirement 2.13**
		 */
		it("is ['*'] before init() is ever called", () => {
			expect(ClientRequest.getReferrerWhiteList()).toEqual(["*"]);
			expect(ClientRequest.requiresValidReferrer()).toBe(false);
		});
	});

	describe("hostname matching with ['example.com']", () => {
		const cases = [
			["https://example.com/page", true],
			["https://api.example.com/x", true],
			["https://evilexample.com/x", false],
			["https://notexample.com", false],
			["https://example.com.evil.net/x", false]
		];

		/**
		 * **Validates: Requirements 4.2, 4.9, 4.11**
		 */
		it.each(cases)("isAuthorizedReferrer() for %s is %s", (referer, expected) => {
			const req = createRequest(["example.com"], { Referer: referer });
			expect(req.isAuthorizedReferrer()).toBe(expected);
		});

		/**
		 * **Validates: Requirements 4.9, 8.1**
		 */
		it.each(cases)("isValid() for %s is %s", (referer, expected) => {
			const req = createRequest(["example.com"], { Referer: referer });
			expect(req.isValid()).toBe(expected);
		});

		/**
		 * **Validates: Requirements 4.6, 4.7**
		 */
		it("ignores the port and the case of the hostname", () => {
			expect(createRequest(["example.com"], { Referer: "https://example.com:8443/x" }).isAuthorizedReferrer()).toBe(true);
			expect(createRequest(["example.com"], { Referer: "http://example.com:80/" }).isAuthorizedReferrer()).toBe(true);
			expect(createRequest(["example.com"], { Referer: "https://EXAMPLE.COM/x" }).isAuthorizedReferrer()).toBe(true);
			expect(createRequest(["Example.COM"], { Referer: "https://example.com/x" }).isAuthorizedReferrer()).toBe(true);
		});

		/**
		 * **Validates: Requirement 4.8**
		 */
		it("rejects a hostname with a trailing dot", () => {
			const req = createRequest(["example.com"], { Referer: "https://example.com./x" });
			expect(req.isAuthorizedReferrer()).toBe(false);
		});

		/**
		 * **Validates: Requirements 3.5, 4.2**
		 */
		it("reads the host from the parsed URL, not from user info, fragment or backslash", () => {
			expect(createRequest(["example.com"], { Referer: "https://user@evil.net#@example.com" }).isAuthorizedReferrer()).toBe(false);
			expect(createRequest(["example.com"], { Referer: "https://evil.net\\example.com" }).isAuthorizedReferrer()).toBe(false);
			expect(createRequest(["example.com"], { Referer: "https://evil.net?.example.com" }).isAuthorizedReferrer()).toBe(false);
		});

		/**
		 * **Validates: Requirements 3.3, 3.4**
		 */
		it("rejects values without an http or https scheme", () => {
			for (const referer of ["example.com", "ftp://example.com/", "javascript:alert(1)", "file:///etc/passwd"]) {
				const req = createRequest(["example.com"], { Referer: referer });
				expect(req.isAuthorizedReferrer()).toBe(false);
			}
		});
	});

	describe("leading-dot and IP entries", () => {
		/**
		 * **Validates: Requirements 2.6, 4.4**
		 */
		it("a leading-dot entry admits subdomains only", () => {
			expect(createRequest([".example.com"], { Referer: "https://a.example.com/" }).isAuthorizedReferrer()).toBe(true);
			expect(createRequest([".example.com"], { Referer: "https://example.com/" }).isAuthorizedReferrer()).toBe(false);
		});

		/**
		 * **Validates: Requirements 4.3, 4.5**
		 */
		it("an IP entry matches only that address", () => {
			expect(createRequest(["127.0.0.1"], { Referer: "http://127.0.0.1:3000/" }).isAuthorizedReferrer()).toBe(true);
			expect(createRequest(["127.0.0.1"], { Referer: "http://127.1/" }).isAuthorizedReferrer()).toBe(true);
			expect(createRequest(["0.0.1"], { Referer: "http://127.0.0.1/" }).isAuthorizedReferrer()).toBe(false);
			expect(createRequest(["example.com"], { Referer: "http://127.0.0.1/" }).isAuthorizedReferrer()).toBe(false);
		});
	});

	describe("missing, empty and unparseable referrers", () => {
		/**
		 * **Validates: Requirements 3.7, 4.2, 8.1, 8.3**
		 */
		it("does not throw without Referer and Origin, and reports 401 with Forbidden and Unauthorized", () => {
			ClientRequest.init({ referrers: ["example.com"] });
			let req;
			expect(() => {
				req = new ClientRequest(buildEvent({}), testContextA);
			}).not.toThrow();
			expect(req.isAuthorizedReferrer()).toBe(false);
			expect(req.isValid()).toBe(false);
			const reason = req.getValidationReason();
			expect(reason.isValid).toBe(false);
			expect(reason.statusCode).toBe(401);
			expect(reason.messages).toContain("Forbidden");
			expect(reason.messages).toContain("Unauthorized");
			expect(req.hasNoAuthorization()).toBe(true);
		});

		/**
		 * **Validates: Requirements 3.7, 8.3**
		 */
		it("does not throw for an empty Referer", () => {
			ClientRequest.init({ referrers: ["example.com"] });
			let req;
			expect(() => {
				req = new ClientRequest(buildEvent({ Referer: "" }), testContextA);
			}).not.toThrow();
			expect(req.isAuthorizedReferrer()).toBe(false);
		});

		/**
		 * **Validates: Requirements 4.1, 8.3**
		 */
		it("is valid as far as the referrer is concerned with ['*']", () => {
			const req = createRequest(["*"], {});
			expect(req.isAuthorizedReferrer()).toBe(true);
			expect(req.isValid()).toBe(true);
			expect(req.hasNoAuthorization()).toBe(false);
			expect(req.getValidationReason()).toEqual({ isValid: true, statusCode: 200, messages: [] });
		});
	});

	describe("Origin and Referer", () => {
		/**
		 * **Validates: Requirements 3.1, 4.2**
		 */
		it("uses Origin when there is no Referer", () => {
			expect(createRequest(["example.com"], { Origin: "https://app.example.com" }).isAuthorizedReferrer()).toBe(true);
			expect(createRequest(["example.com"], { Origin: "https://evilexample.com" }).isAuthorizedReferrer()).toBe(false);
		});

		/**
		 * **Validates: Requirement 3.3**
		 */
		it("rejects Origin: null", () => {
			const req = createRequest(["example.com"], { Origin: "null" });
			expect(req.isAuthorizedReferrer()).toBe(false);
			expect(req.getValidationReason().statusCode).toBe(401);
		});

		/**
		 * **Validates: Requirement 3.1**
		 */
		it("lets Referer win when both are present", () => {
			expect(createRequest(["example.com"], { Referer: "https://example.com/p", Origin: "https://evil.net" }).isAuthorizedReferrer()).toBe(true);
			expect(createRequest(["example.com"], { Referer: "https://evil.net/p", Origin: "https://example.com" }).isAuthorizedReferrer()).toBe(false);
		});
	});

	describe("allow-list mistakes", () => {
		/**
		 * An empty entry used to match every referrer (`endsWith("")`).
		 *
		 * **Validates: Requirements 2.5, 4.2**
		 */
		it("an empty entry does not admit every referrer", () => {
			const req = createRequest(["example.com", ""], { Referer: "https://attacker.example.net/" });
			expect(req.isAuthorizedReferrer()).toBe(false);
			expect(createRequest(["example.com", ""], { Referer: "https://example.com/" }).isAuthorizedReferrer()).toBe(true);
		});

		/**
		 * **Validates: Requirement 2.2**
		 */
		it("reads a string allow-list as a one-item list and warns", () => {
			const accepted = createRequest("string-list.example.com", { Referer: "https://string-list.example.com/" });
			expect(accepted.isAuthorizedReferrer()).toBe(true);
			const rejected = createRequest("string-list.example.com", { Referer: "https://evil.com/" });
			expect(rejected.isAuthorizedReferrer()).toBe(false);
			expect(warnSpy).toHaveBeenCalled();
		});

		/**
		 * **Validates: Requirements 2.3, 4.10**
		 */
		it("rejects every referrer for a non-array, non-string allow-list", () => {
			const req = createRequest(42, { Referer: "https://example.com/" });
			expect(req.isAuthorizedReferrer()).toBe(false);
			expect(ClientRequest.requiresValidReferrer()).toBe(true);
		});

		/**
		 * **Validates: Requirements 2.8, 4.10**
		 */
		it("ignores entries that are not bare hostnames", () => {
			const req = createRequest(["https://scheme-entry.example.com", "*.wild.example.com"], { Referer: "https://scheme-entry.example.com/" });
			expect(req.isAuthorizedReferrer()).toBe(false);
			expect(createRequest(["*.wild.example.com"], { Referer: "https://a.wild.example.com/" }).isAuthorizedReferrer()).toBe(false);
		});
	});

	describe("requiresValidReferrer()", () => {
		const cases = [
			["['*']", ["*"], false],
			["['example.com']", ["example.com"], true],
			["[' * ']", [" * "], true],
			["'*'", "*", false],
			["null", null, true]
		];

		/**
		 * **Validates: Requirement 2.12**
		 */
		it.each(cases)("returns the expected value for %s", (label, referrers, expected) => {
			ClientRequest.init({ referrers });
			expect(ClientRequest.requiresValidReferrer()).toBe(expected);
		});
	});

	describe("original allow-list is returned unchanged", () => {
		/**
		 * **Validates: Requirements 2.11, 10.2**
		 */
		it.each([
			["an array", ["Example.COM", "", 42]],
			["a string", "example.com"],
			["null", null]
		])("getReferrerWhiteList() and info() return the value passed to init() for %s", (label, referrers) => {
			ClientRequest.init({ referrers });
			expect(ClientRequest.getReferrerWhiteList()).toBe(referrers);
			expect(ClientRequest.info().referrerWhiteList).toBe(referrers);
		});
	});

	describe("init() configuration", () => {
		/**
		 * **Validates: Requirement 2.13**
		 */
		it("keeps the previous allow-list when init() has no referrers", () => {
			const list = ["kept.example.com"];
			ClientRequest.init({ referrers: list });
			ClientRequest.init({});
			expect(ClientRequest.getReferrerWhiteList()).toBe(list);
			ClientRequest.init({ parameters: {} });
			expect(ClientRequest.getReferrerWhiteList()).toBe(list);
			const accepted = new ClientRequest(buildEvent({ Referer: "https://kept.example.com/" }), testContextA);
			const rejected = new ClientRequest(buildEvent({ Referer: "https://other.example.net/" }), testContextA);
			expect(accepted.isAuthorizedReferrer()).toBe(true);
			expect(rejected.isAuthorizedReferrer()).toBe(false);
		});

		/**
		 * **Validates: Requirements 2.10, 2.11**
		 */
		it("lets the deprecated validations.referrers key win over the top-level key", () => {
			const top = ["top.example.com"];
			const nested = ["nested.example.com"];
			ClientRequest.init({ referrers: top, validations: { referrers: nested } });
			expect(ClientRequest.getReferrerWhiteList()).toBe(nested);
			const nestedReq = new ClientRequest(buildEvent({ Referer: "https://nested.example.com/" }), testContextA);
			const topReq = new ClientRequest(buildEvent({ Referer: "https://top.example.com/" }), testContextA);
			expect(nestedReq.isAuthorizedReferrer()).toBe(true);
			expect(topReq.isAuthorizedReferrer()).toBe(false);
		});

		/**
		 * **Validates: Requirement 2.10**
		 */
		it("applies a new allow-list to requests built after init()", () => {
			ClientRequest.init({ referrers: ["*"] });
			const before = new ClientRequest(buildEvent({ Referer: "https://evil.net/" }), testContextA);
			expect(before.isAuthorizedReferrer()).toBe(true);
			ClientRequest.init({ referrers: ["example.com"] });
			expect(before.isAuthorizedReferrer()).toBe(false);
		});
	});

	describe("values that do not change", () => {
		/**
		 * **Validates: Requirement 10.2**
		 */
		it("getClientReferrer() and getClientReferer() return the same values for an uppercase, ported referrer", () => {
			const req = createRequest(["example.com"], { Referer: "https://Example.COM:8443/a/b?q=1" });
			expect(req.getClientReferrer()).toBe("Example.COM:8443");
			expect(req.getClientReferer()).toBe("Example.COM:8443");
			expect(req.getClientReferrer(true)).toBe("https://Example.COM:8443/a/b");
			expect(req.getClientReferer(true)).toBe("https://Example.COM:8443/a/b");
		});

		/**
		 * **Validates: Requirement 10.2**
		 */
		it("getClientReferrer() returns null without Referer and Origin", () => {
			const req = createRequest(["*"], {});
			expect(req.getClientReferrer()).toBeNull();
			expect(req.getClientReferrer(true)).toBeNull();
		});

		/**
		 * **Validates: Requirement 10.2**
		 */
		it("getClientReferrer() falls back to Origin", () => {
			const req = createRequest(["*"], { Origin: "https://app.example.com" });
			expect(req.getClientReferrer(true)).toBe("https://app.example.com");
			expect(req.getClientReferrer()).toBe("app.example.com");
		});

		/**
		 * **Validates: Requirement 10.5**
		 */
		it("the RESPONSE log line keeps the full stored referrer field", () => {
			const req = createRequest(["*"], { Referer: "https://Example.COM:8443/a/b?q=1" });
			new Response(req).finalize();
			const responseCalls = logSpy.mock.calls.filter((call) => call[1] === "RESPONSE");
			expect(responseCalls).toHaveLength(1);
			expect(responseCalls[0][0]).toContain(" | https://Example.COM:8443/a/b | ");
		});
	});

	describe("parse once per request", () => {
		/**
		 * **Validates: Requirement 3.6**
		 */
		it("parses the stored referrer once across the constructor, isAuthorizedReferrer(), hasNoAuthorization() and finalize()", () => {
			ClientRequest.init({ referrers: ["example.com"] });
			const parseSpy = jest.spyOn(ReferrerMatcher, "parseReferrer");
			const req = new ClientRequest(buildEvent({ Referer: "https://api.example.com/x" }), testContextA);
			req.isAuthorizedReferrer();
			req.isAuthorizedReferrer();
			req.hasNoAuthorization();
			new Response(req).finalize();
			expect(parseSpy).toHaveBeenCalledTimes(1);
		});
	});

	describe("validation reasons for other failures", () => {
		/**
		 * **Validates: Requirement 8.4**
		 */
		it("keeps the parameter failure message and status with an accepted referrer", () => {
			ClientRequest.init({ referrers: ["example.com"], parameters: testValidationsA.parameters });
			const event = buildEvent(
				{ Referer: "https://api.example.com/x" },
				{ pathParameters: { employeeId: "bad" } }
			);
			const req = new ClientRequest(event, testContextA);
			const reason = req.getValidationReason();
			expect(req.isAuthorizedReferrer()).toBe(true);
			expect(reason.isValid).toBe(false);
			expect(reason.statusCode).toBe(400);
			expect(reason.messages).toContain("Invalid parameter: employeeId");
			expect(reason.messages).not.toContain("Forbidden");
			expect(reason.messages).not.toContain("Unauthorized");
		});

		/**
		 * **Validates: Requirement 8.2**
		 */
		it("hasNoAuthorization() is false for an accepted referrer and true for a rejected one", () => {
			expect(createRequest(["example.com"], { Referer: "https://example.com/" }).hasNoAuthorization()).toBe(false);
			expect(createRequest(["example.com"], { Referer: "https://evilexample.com/" }).hasNoAuthorization()).toBe(true);
		});
	});
});
