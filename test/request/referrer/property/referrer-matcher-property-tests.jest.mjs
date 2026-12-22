/**
 * Property-based tests for the referrer allow-list matcher.
 *
 * Properties P1, P2, P4, P5 and P6 of the spec
 * `1-4-2-referrer-allow-list-uses-a-string-suffix-match-so` (design.md
 * "Correctness properties"), plus the generator-premise checks that the
 * arbitraries in `test/helpers/referrer-host-arbitraries.mjs` rely on.
 *
 * Generators build look-alike and subdomain hosts by construction. No generator
 * is filtered on the matcher, and no `fc.assert` call passes a `seed` option
 * (the global `FC_SEED` hook supplies it).
 *
 * P1 and P2 run twice: against `ReferrerMatcher` directly, and, in the
 * "through ClientRequest" blocks, against `new ClientRequest(event, context)`.
 * P5 and P6 use real `ClientRequest` objects.
 *
 * Test isolation: the allow-list and the parameter validations are saved in
 * `beforeAll` and restored in `afterEach`. `DebugAndLog.warn` and
 * `DebugAndLog.log` are spied on with an empty implementation.
 *
 * No child process, network or AWS call.
 *
 * Related tests:
 * - test/request/referrer/unit/referrer-matcher-match-unit-tests.jest.mjs
 * - test/request/referrer/unit/referrer-matcher-normalize-unit-tests.jest.mjs
 */
/* global URL -- the WHATWG URL class is a Node.js global */
import { describe, it, expect, jest, beforeAll, beforeEach, afterEach } from "@jest/globals";
import fc from "fast-check";
import { isIP } from "node:net";
import { testContextA } from "../../../helpers/test-context.js";
import {
	entryHostArb,
	subdomainHostArb,
	lookAlikeHostArb,
	portArb,
	caseVariant
} from "../../../helpers/referrer-host-arbitraries.mjs";

const ReferrerMatcher = (await import("../../../../src/lib/utils/ReferrerMatcher.class.js")).default;
const DebugAndLog = (await import("../../../../src/lib/tools/DebugAndLog.class.js")).default;
const { ClientRequest } = await import("../../../../src/lib/tools/index.js");

/**
 * Build a minimal API Gateway event with the given headers.
 *
 * @param {Object<string, string>} headers Request headers
 * @returns {Object} Event for `ClientRequest`
 */
function createEvent(headers) {
	return {
		resource: "/employees/{employeeId}/profile",
		path: "/employees/12345/profile",
		httpMethod: "GET",
		headers: { Accept: "application/json", Host: "api.example.com", "User-Agent": "Mozilla/5.0", ...headers },
		pathParameters: { employeeId: "12345" },
		queryStringParameters: {},
		requestContext: {
			accountId: "123456789012",
			resourceId: "abc123",
			stage: "prod",
			requestId: "c6af9ac6-7b61-11e6-9a41-93e8deadbeef",
			identity: { sourceIp: "192.168.100.1", userAgent: "Mozilla/5.0" },
			resourcePath: "/employees/{employeeId}/profile",
			httpMethod: "GET",
			apiId: "1234567890"
		},
		body: null,
		isBase64Encoded: false
	};
}

/**
 * Build a `ClientRequest` for a referrer URL under the given allow-list.
 *
 * @param {Array<string>} referrers Allow-list passed to `ClientRequest.init()`
 * @param {string} referer Value of the `Referer` header
 * @returns {ClientRequest} The request
 */
function createRequest(referrers, referer) {
	ClientRequest.init({ referrers });
	return new ClientRequest(createEvent({ Referer: referer }), testContextA);
}

describe("Referrer matcher property tests", () => {
	let savedReferrers;
	let savedParameters;

	beforeAll(() => {
		savedReferrers = ClientRequest.getReferrerWhiteList();
		savedParameters = ClientRequest.getParameterValidations();
	});

	beforeEach(() => {
		jest.spyOn(DebugAndLog, "warn").mockImplementation(() => {});
		jest.spyOn(DebugAndLog, "log").mockImplementation(() => {});
	});

	afterEach(() => {
		jest.restoreAllMocks();
		ClientRequest.init({ referrers: savedReferrers, parameters: savedParameters });
	});

	describe("generator premises", () => {
		/**
		 * The generators are valid by construction only if the parser agrees: the
		 * hostname survives `new URL()` unchanged and is never an IP address.
		 * This checks the parser, not the matcher.
		 */
		const parserKeepsHost = (h) => new URL("https://" + h + "/").hostname === h && isIP(h) === 0;

		it("entryHostArb draws survive the URL parser unchanged and are not IP addresses", () => {
			fc.assert(
				fc.property(entryHostArb, (h) => parserKeepsHost(h)),
				{ numRuns: 20000 }
			);
		}, 60000);

		it("subdomainHostArb draws survive the URL parser unchanged and are not IP addresses", () => {
			fc.assert(
				fc.property(subdomainHostArb, ({ host }) => parserKeepsHost(host)),
				{ numRuns: 20000 }
			);
		}, 60000);

		it("lookAlikeHostArb draws survive the URL parser unchanged and are not IP addresses", () => {
			fc.assert(
				fc.property(lookAlikeHostArb, ({ host }) => parserKeepsHost(host)),
				{ numRuns: 20000 }
			);
		}, 60000);
	});

	describe("P1: look-alike hosts are rejected", () => {
		/**
		 * **Validates: Requirements 4.2, 4.3, 4.9**
		 */
		it("rejects prefix + entry for [entry] and [\".\" + entry] (matcher)", () => {
			fc.assert(
				fc.property(lookAlikeHostArb, ({ entry, host }) => {
					const parsed = ReferrerMatcher.parseReferrer("https://" + host + "/x");
					const plain = ReferrerMatcher.normalizeEntries([entry]).entries;
					const dotted = ReferrerMatcher.normalizeEntries(["." + entry]).entries;
					return (
						ReferrerMatcher.isAllowed(parsed, plain) === false &&
						ReferrerMatcher.isAllowed(parsed, dotted) === false
					);
				}),
				{ numRuns: 200 }
			);
		});

		describe("through ClientRequest", () => {
			/**
			 * Expected to fail until ClientRequest is wired to the matcher (task 4):
			 * `isAuthorizedReferrer()` still uses the suffix test.
			 *
			 * **Validates: Requirements 4.2, 4.3, 4.9**
			 */
			it("rejects prefix + entry for [entry] and [\".\" + entry]", () => {
				fc.assert(
					fc.property(lookAlikeHostArb, ({ entry, host }) => {
						for (const list of [[entry], ["." + entry]]) {
							const req = createRequest(list, "https://" + host + "/x");
							if (req.isAuthorizedReferrer() !== false) { return false; }
							if (req.isValid() !== false) { return false; }
						}
						return true;
					}),
					{ numRuns: 200 }
				);
			});
		});
	});

	describe("P2: subdomains are accepted", () => {
		/**
		 * **Validates: Requirements 4.3, 4.4**
		 */
		it("accepts prefix + \".\" + entry for [entry] and [\".\" + entry] (matcher)", () => {
			fc.assert(
				fc.property(subdomainHostArb, ({ entry, host }) => {
					const parsed = ReferrerMatcher.parseReferrer("https://" + host + "/x");
					const plain = ReferrerMatcher.normalizeEntries([entry]).entries;
					const dotted = ReferrerMatcher.normalizeEntries(["." + entry]).entries;
					return (
						ReferrerMatcher.isAllowed(parsed, plain) === true &&
						ReferrerMatcher.isAllowed(parsed, dotted) === true
					);
				}),
				{ numRuns: 200 }
			);
		});

		describe("through ClientRequest", () => {
			/**
			 * **Validates: Requirements 4.3, 4.4**
			 */
			it("accepts prefix + \".\" + entry for [entry] and [\".\" + entry]", () => {
				fc.assert(
					fc.property(subdomainHostArb, ({ entry, host }) => {
						for (const list of [[entry], ["." + entry]]) {
							const req = createRequest(list, "https://" + host + "/x");
							if (req.isAuthorizedReferrer() !== true) { return false; }
						}
						return true;
					}),
					{ numRuns: 200 }
				);
			});
		});
	});

	describe("P4: case and port do not change the decision", () => {
		const hostCaseArb = fc.oneof(
			subdomainHostArb,
			lookAlikeHostArb,
			entryHostArb.map((entry) => ({ entry, host: entry }))
		);

		/**
		 * **Validates: Requirements 4.6, 4.7**
		 */
		it("gives the same result for any case variant and any port", () => {
			let accepted = 0;
			let rejected = 0;
			fc.assert(
				fc.property(
					hostCaseArb.chain(({ entry, host }) =>
						fc.tuple(fc.constant(entry), fc.constant(host), caseVariant(host), portArb)
					),
					([entry, host, variant, port]) => {
						const entries = ReferrerMatcher.normalizeEntries([entry]).entries;
						const base = ReferrerMatcher.isAllowed(ReferrerMatcher.parseReferrer("https://" + host + "/"), entries);
						const varied = ReferrerMatcher.isAllowed(
							ReferrerMatcher.parseReferrer("https://" + variant + ":" + port + "/"),
							entries
						);
						if (base) { accepted++; } else { rejected++; }
						return varied === base;
					}
				),
				{ numRuns: 200 }
			);
			// Both outcomes were exercised, so the equality is not trivially true
			expect(accepted).toBeGreaterThan(0);
			expect(rejected).toBeGreaterThan(0);
		});
	});

	describe("P5: Access-Control-Allow-Origin shape", () => {
		const loopbackArb = fc.constantFrom(
			{ entry: "localhost", host: "localhost" },
			{ entry: "localhost", host: "app.localhost" },
			{ entry: "127.0.0.1", host: "127.0.0.1" },
			{ entry: "[::1]", host: "[::1]" }
		);

		/**
		 * **Validates: Requirements 5.3, 5.4, 5.6**
		 */
		it("builds a canonical origin for an accepted https subdomain referrer", () => {
			fc.assert(
				fc.property(subdomainHostArb, fc.option(portArb, { nil: undefined }), ({ entry, host }, port) => {
					const referer = "https://" + host + (port === undefined ? "" : ":" + port) + "/page";
					const req = createRequest([entry], referer);
					const value = ReferrerMatcher.accessControlAllowOrigin(req);
					if (typeof value !== "string") { return false; }
					const parsed = ReferrerMatcher.parseReferrer(referer);
					return (
						new URL(value).origin === value &&
						value.startsWith("https://") &&
						value === parsed.scheme + "//" + parsed.host
					);
				}),
				{ numRuns: 200 }
			);
		});

		/**
		 * **Validates: Requirements 5.4, 5.6**
		 */
		it("reflects http only for a loopback host and builds a canonical origin", () => {
			fc.assert(
				fc.property(loopbackArb, fc.option(portArb, { nil: undefined }), ({ entry, host }, port) => {
					const referer = "http://" + host + (port === undefined ? "" : ":" + port) + "/page";
					const req = createRequest([entry], referer);
					const value = ReferrerMatcher.accessControlAllowOrigin(req);
					if (typeof value !== "string") { return false; }
					const parsed = ReferrerMatcher.parseReferrer(referer);
					return (
						new URL(value).origin === value &&
						ReferrerMatcher.isLoopbackHost(parsed.hostname) &&
						value === parsed.scheme + "//" + parsed.host
					);
				}),
				{ numRuns: 200 }
			);
		});
	});

	describe("P6: requiresValidReferrer() matches v1.4.1 for arrays", () => {
		/**
		 * The right-hand side is the v1.4.1 formula, so this is a differential check.
		 *
		 * **Validates: Requirement 2.12**
		 */
		it("equals !list.includes(\"*\") after init()", () => {
			fc.assert(
				fc.property(
					fc.array(fc.oneof(fc.string(), fc.constant("*"), fc.constant(" * "), entryHostArb)),
					(list) => {
						ClientRequest.init({ referrers: list });
						return ClientRequest.requiresValidReferrer() === !list.includes("*");
					}
				),
				{ numRuns: 200 }
			);
		});
	});
});
