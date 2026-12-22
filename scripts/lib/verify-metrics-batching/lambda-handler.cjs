"use strict";
/* global setTimeout, process, require, exports */
// Test handler for the metrics batching verification. verify-metrics-batching.mjs copies this file
// to index.js in the deployment package. See
// .kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/VERIFICATION.md.

// Required at module scope, so the package loads during the Lambda Init phase
const crypto = require("node:crypto");
const { tools, cache, endpoint } = require("@63klabs/cache-data");

const MAX_CALLS = 20;
const MAX_DELAY_MS = 10000;
/** Cache statuses of a call that wrote to the cache (the write is attempted and recorded even though the table does not exist). */
const WRITE_STATUSES = new Set(["original", "original:cache-expired", "cache:original-same-as-cache", "original:cache-update-forced"]);
const FLUSH_MODES = new Set(["always", "never", "skip-once"]);

// The table and bucket are never created, and the role cannot reach them
cache.Cache.init({
	dynamoDbTable: process.env.VERIFY_CACHE_NAME,
	s3Bucket: process.env.VERIFY_CACHE_NAME,
	secureDataKey: crypto.randomBytes(32),
	idHashAlgorithm: "sha256"
});

let invocationInEnvironment = 0;

/**
 * Read an integer from the payload and clamp it.
 *
 * @param {*} value - Value from the event
 * @param {number} max - Largest allowed value
 * @returns {number} An integer from 0 to max. 0 when the value is not an integer
 */
function clampInteger(value, max) {
	return Number.isInteger(value) ? Math.min(Math.max(value, 0), max) : 0;
}

/**
 * Test handler for the metrics batching verification.
 *
 * Makes `getDataCalls` cache calls, `okCalls` endpoint calls to VERIFY_ENDPOINT_URI and
 * `errorCalls` endpoint calls to VERIFY_ERROR_URI, flushes the metrics according to
 * VERIFY_FLUSH (`always`, `never` or `skip-once`, which skips the flush of the second
 * invocation in an execution environment), then waits `delayMs`.
 *
 * @param {Object} event - Payload, for example { "getDataCalls": 3, "okCalls": 1, "errorCalls": 1, "delayMs": 0 }
 * @param {Object} context - Lambda context
 * @returns {Promise<Object>} What the verification script reads
 * @example
 * // Invoked by Lambda: exports.handler({ getDataCalls: 3, okCalls: 1, errorCalls: 1 }, { awsRequestId: "example" });
 */
exports.handler = async (event, context) => {
	invocationInEnvironment++;
	const getDataCalls = clampInteger(event?.getDataCalls, MAX_CALLS);
	const okCalls = clampInteger(event?.okCalls, MAX_CALLS);
	const errorCalls = clampInteger(event?.errorCalls, MAX_CALLS);
	const delayMs = clampInteger(event?.delayMs, MAX_DELAY_MS);
	const flushMode = FLUSH_MODES.has(process.env.VERIFY_FLUSH) ? process.env.VERIFY_FLUSH : "always";
	const counts = { cacheReads: 0, cacheWrites: 0, endpointCalls: 0 };
	const endpointStatuses = [];
	const cacheStatuses = [];

	/** Call the endpoint, count the call and keep its status code. */
	const callEndpoint = async (connection, data) => {
		counts.endpointCalls++;
		try {
			const response = await endpoint.send(connection, data);
			endpointStatuses.push(response?.statusCode ?? null);
			return response;
		} catch (error) {
			endpointStatuses.push(null);
			throw error;
		}
	};

	for (let i = 1; i <= getDataCalls; i++) {
		const cachePolicy = {
			hostId: "checkip.amazonaws.com",
			pathId: "/",
			profile: "default",
			overrideOriginHeaderExpiration: true,
			defaultExpirationInSeconds: 300,
			expirationIsOnInterval: false,
			headersToRetain: "",
			hostEncryption: "public"
		};
		const connection = { method: "GET", protocol: "https", host: "checkip.amazonaws.com", path: "/", parameters: { call: String(i) }, headers: {} };
		const result = await cache.CacheableDataAccess.getData(cachePolicy, callEndpoint, connection, null, { path: "verify", id: String(i) });
		counts.cacheReads++;
		const status = result.getStatus();
		cacheStatuses.push(status);
		if (WRITE_STATUSES.has(status)) {
			counts.cacheWrites++;
		}
	}
	for (let i = 0; i < okCalls; i++) {
		await callEndpoint({ uri: process.env.VERIFY_ENDPOINT_URI });
	}
	for (let i = 0; i < errorCalls; i++) {
		await callEndpoint({ uri: process.env.VERIFY_ERROR_URI });
	}

	const flushed = flushMode === "always" || (flushMode === "skip-once" && invocationInEnvironment !== 2);
	if (flushed) {
		tools.flushMetrics();
	}
	if (delayMs > 0) {
		await new Promise((resolve) => setTimeout(resolve, delayMs));
	}

	const result = {
		run: process.env.VERIFY_RUN,
		flushMode,
		flushed,
		invocationInEnvironment,
		initType: process.env.AWS_LAMBDA_INITIALIZATION_TYPE ?? null,
		maxConcurrencySet: "AWS_LAMBDA_MAX_CONCURRENCY" in process.env,
		state: tools.PowertoolsInit.getState(),
		useInMemoryCache: cache.Cache.info().useInMemoryCache,
		counts,
		endpointStatuses,
		cacheStatuses,
		requestId: context.awsRequestId
	};
	console.log(`VERIFY ${JSON.stringify(result)}`);
	return result;
};
