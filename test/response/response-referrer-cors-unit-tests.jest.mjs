/**
 * Test: Response.finalize() CORS headers with a referrer allow-list (unit tests)
 *
 * Feature: 1-4-2-referrer-allow-list-uses-a-string-suffix-match-so
 *
 * Purpose: Verify that, while an allow-list is set, finalize() sends Referrer-Policy and
 * Vary: Origin on every response, sends Access-Control-Allow-Origin only for an accepted
 * referrer and builds its value from the parsed host, and removes an application-set
 * Access-Control-Allow-Origin (either letter case) when the referrer is rejected. While no
 * allow-list is set, finalize() sends Access-Control-Allow-Origin: * as before
 * (Requirements 6.1 to 6.5).
 *
 * Setup:
 * - ClientRequest.init() sets the allow-list per test. The allow-list and parameter validations
 *   in place when the file starts are saved in beforeAll
 * - Events are copies of testEventA with only the headers replaced
 * - Response.init() is called once with settings only
 * - DebugAndLog.log, warn and error are spied on and silenced in beforeEach
 * - No process.env change, no AWS call, no network call, no child process
 *
 * Teardown:
 * - The saved allow-list and parameter validations are passed back to ClientRequest.init() in
 *   afterEach, and jest.restoreAllMocks() runs
 *
 * Related Tests:
 * - test/response/response-referrer-cors-property-tests.jest.mjs (P3 through finalize())
 * - test/request/referrer/unit/referrer-matcher-match-unit-tests.jest.mjs
 */
import { describe, it, expect, jest, beforeAll, beforeEach, afterEach } from "@jest/globals";
import { Response, ClientRequest } from "../../src/lib/tools/index.js";
import { testEventA } from "../helpers/test-event.js";
import { testContextA } from "../helpers/test-context.js";
const DebugAndLog = (await import("../../src/lib/tools/DebugAndLog.class.js")).default;

const ACAO = "Access-Control-Allow-Origin";

Response.init({
	settings: {
		errorExpirationInSeconds: 180,
		routeExpirationInSeconds: 60
	}
});

/**
 * Build a ClientRequest from a copy of testEventA with the given headers.
 *
 * @param {Object} headers - Request headers
 * @returns {ClientRequest} Request
 */
function buildRequest(headers) {
	const event = { ...testEventA, headers: { ...headers } };
	return new ClientRequest(event, testContextA);
}

/**
 * Find every key of a headers object that is Access-Control-Allow-Origin in any letter case.
 *
 * @param {Object} headers - Response headers
 * @returns {Array<string>} Matching keys
 */
function acaoKeys(headers) {
	return Object.keys(headers).filter((key) => key.toLowerCase() === "access-control-allow-origin");
}

/**
 * Finalize a 200 response for a request with the given headers.
 *
 * @param {Object} headers - Request headers
 * @param {function(Response): void} [beforeFinalize] - Runs on the response before finalize()
 * @returns {{statusCode: number, headers: Object, body: string|null}} finalize() result
 */
function finalizeFor(headers, beforeFinalize) {
	const response = new Response(buildRequest(headers), { statusCode: 200 });
	response.setBody({ id: 7 });
	if (beforeFinalize) { beforeFinalize(response); }
	return response.finalize();
}

describe("Response.finalize() CORS headers with a referrer allow-list", () => {
	let savedReferrers;
	let savedParameters;

	beforeAll(() => {
		savedReferrers = ClientRequest.getReferrerWhiteList();
		savedParameters = ClientRequest.getParameterValidations();
	});

	beforeEach(() => {
		jest.spyOn(DebugAndLog, "log").mockImplementation(() => Promise.resolve());
		jest.spyOn(DebugAndLog, "warn").mockImplementation(() => Promise.resolve());
		jest.spyOn(DebugAndLog, "error").mockImplementation(() => Promise.resolve());
		ClientRequest.init({ referrers: ["example.com"] });
	});

	afterEach(() => {
		ClientRequest.init({ referrers: savedReferrers, parameters: savedParameters });
		jest.restoreAllMocks();
	});

	describe("accepted referrer", () => {
		it("sends the parsed origin, Referrer-Policy and Vary: Origin for an https referrer", () => {
			const result = finalizeFor({ Referer: "https://api.example.com/page?x=1" });
			expect(result.headers[ACAO]).toBe("https://api.example.com");
			expect(result.headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
			expect(result.headers.Vary).toBe("Origin");
			expect(acaoKeys(result.headers)).toEqual([ACAO]);
		});

		it("uses Origin when there is no Referer", () => {
			const result = finalizeFor({ Origin: "https://app.example.com" });
			expect(result.headers[ACAO]).toBe("https://app.example.com");
		});

		it("keeps a non-default port", () => {
			const result = finalizeFor({ Referer: "https://example.com:8443/x" });
			expect(result.headers[ACAO]).toBe("https://example.com:8443");
		});

		it("omits the default port", () => {
			const result = finalizeFor({ Referer: "https://example.com:443/x" });
			expect(result.headers[ACAO]).toBe("https://example.com");
		});

		it("sends the lowercase host for an uppercase referrer", () => {
			const result = finalizeFor({ Referer: "https://API.EXAMPLE.COM/x" });
			expect(result.headers[ACAO]).toBe("https://api.example.com");
		});

		it("sends no user info, path, query or fragment", () => {
			const result = finalizeFor({ Referer: "https://user:pw@api.example.com/a/b#frag" });
			expect(result.headers[ACAO]).toBe("https://api.example.com");
		});

		it("sends no Access-Control-Allow-Origin for an http referrer on a non-loopback host", () => {
			const req = buildRequest({ Referer: "http://example.com/" });
			expect(req.isAuthorizedReferrer()).toBe(true);
			const result = new Response(req, { statusCode: 200 }).finalize();
			expect(acaoKeys(result.headers)).toEqual([]);
			expect(result.headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
			expect(result.headers.Vary).toBe("Origin");
		});

		it("keeps http for the loopback host localhost", () => {
			ClientRequest.init({ referrers: ["localhost"] });
			const result = finalizeFor({ Referer: "http://localhost:3000/" });
			expect(result.headers[ACAO]).toBe("http://localhost:3000");
		});

		it("keeps http for 127.1 in its dotted decimal form", () => {
			ClientRequest.init({ referrers: ["127.0.0.1"] });
			const result = finalizeFor({ Referer: "http://127.1:8080/" });
			expect(result.headers[ACAO]).toBe("http://127.0.0.1:8080");
		});
	});

	describe("rejected, missing and unparseable referrers", () => {
		const CASES = [
			["a look-alike host", { Referer: "https://evilexample.com/x" }],
			["a look-alike host ending in the entry", { Referer: "https://notexample.com/" }],
			["the entry as a prefix of another domain", { Referer: "https://example.com.evil.net/x" }],
			["a host written after user info and a fragment", { Referer: "https://user@evil.net#@example.com" }],
			["a host written after a backslash", { Referer: "https://evil.net\\example.com" }],
			["no Referer and no Origin", {}],
			["Origin: null", { Origin: "null" }],
			["a value without a scheme", { Referer: "example.com" }],
			["a scheme other than http and https", { Referer: "ftp://example.com/" }]
		];

		for (const [name, headers] of CASES) {
			it(`sends no Access-Control-Allow-Origin for ${name}, and keeps Referrer-Policy and Vary: Origin`, () => {
				const result = finalizeFor(headers);
				expect(acaoKeys(result.headers)).toEqual([]);
				expect(result.headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
				expect(result.headers.Vary).toBe("Origin");
			});
		}

		it("sends an empty-entry allow-list no Access-Control-Allow-Origin for any referrer", () => {
			ClientRequest.init({ referrers: ["example.com", ""] });
			const result = finalizeFor({ Referer: "https://attacker.example.net/" });
			expect(acaoKeys(result.headers)).toEqual([]);
		});
	});

	describe("Access-Control-Allow-Origin set by the application", () => {
		for (const key of ["Access-Control-Allow-Origin", "access-control-allow-origin"]) {
			it(`replaces ${key} for an accepted referrer`, () => {
				const result = finalizeFor({ Referer: "https://api.example.com/" }, (response) => {
					response.addHeader(key, "*");
				});
				expect(acaoKeys(result.headers)).toEqual([ACAO]);
				expect(result.headers[ACAO]).toBe("https://api.example.com");
			});

			it(`removes ${key} for a rejected referrer`, () => {
				const result = finalizeFor({ Referer: "https://evilexample.com/" }, (response) => {
					response.addHeader(key, "*");
				});
				expect(acaoKeys(result.headers)).toEqual([]);
			});

			it(`removes ${key} when there is no referrer`, () => {
				const result = finalizeFor({}, (response) => {
					response.addHeader(key, "https://evil.net");
				});
				expect(acaoKeys(result.headers)).toEqual([]);
			});
		}
	});

	describe("no allow-list set", () => {
		beforeEach(() => {
			ClientRequest.init({ referrers: ["*"] });
		});

		it("sends Access-Control-Allow-Origin: * and no Referrer-Policy", () => {
			const result = finalizeFor({ Referer: "https://anything.example.net/" });
			expect(result.headers[ACAO]).toBe("*");
			expect(result.headers["Referrer-Policy"]).toBeUndefined();
		});

		it("sends * when there is no referrer", () => {
			const result = finalizeFor({});
			expect(result.headers[ACAO]).toBe("*");
		});
	});

	describe("the rest of the response", () => {
		it("keeps the same keys, status and body whether or not the referrer is accepted", () => {
			const accepted = finalizeFor({ Referer: "https://api.example.com/" });
			const rejected = finalizeFor({ Referer: "https://evilexample.com/" });
			const withoutAcao = (headers) => Object.keys(headers).filter((key) => key !== ACAO).sort();
			expect(withoutAcao(rejected.headers)).toEqual(withoutAcao(accepted.headers));
			expect(Object.keys(accepted)).toEqual(["statusCode", "headers", "body"]);
			expect(rejected.statusCode).toBe(accepted.statusCode);
			expect(rejected.body).toBe(accepted.body);
		});

		it("still sends x-exec-ms, Content-Type, Cache-Control and Expires", () => {
			const result = finalizeFor({ Referer: "https://api.example.com/" });
			expect(result.headers["x-exec-ms"]).toBeDefined();
			expect(result.headers["Content-Type"]).toBe("application/json");
			expect(result.headers["Cache-Control"]).toBe("max-age=60");
			expect(result.headers.Expires).toBeDefined();
			expect(result.statusCode).toBe(200);
			expect(result.body).toBe(JSON.stringify({ id: 7 }));
		});
	});
});
