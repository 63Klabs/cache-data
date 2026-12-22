"use strict";
/* global setTimeout */
// Test handler for the tracer concurrency verification. verify-tracer-concurrency.mjs copies this
// file to index.js in the deployment package. See
// .kiro/specs/1-4-2-powertools-tracer-concurrent-cache-and-endpoint/VERIFICATION.md.

// Required at module scope, so the package loads during the Lambda Init phase
const crypto = require("node:crypto");
const { tools, cache, endpoint } = require("@63klabs/cache-data");
const { Tracer } = require("@aws-lambda-powertools/tracer");

const MAX_CALLS = 5;
const MAX_DELAY_MS = 10000;
const HANDLER_SUBSEGMENT_NAME = "## index.handler";

// The application's own Tracer, as a function that opens its own handler subsegment would have
const tracer = new Tracer({ serviceName: process.env.POWERTOOLS_SERVICE_NAME });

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
 * One `CacheableDataAccess.getData()` call. The cache read fails (no table), so the call
 * reads the cache, calls the endpoint and writes the cache.
 *
 * @param {number} call - Number of the call in the invocation, from 1
 * @returns {Promise<string>} The cache status of the call
 */
async function getDataCall(call) {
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
	const connection = { method: "GET", protocol: "https", host: "checkip.amazonaws.com", path: "/", parameters: { call: String(call) }, headers: {} };
	const result = await cache.CacheableDataAccess.getData(cachePolicy, (conn, data) => endpoint.send(conn, data), connection, null, { path: "verify", id: String(call) });
	return result.getStatus();
}

/**
 * Test handler for the tracer concurrency verification.
 *
 * Runs `getDataCalls` calls of `CacheableDataAccess.getData()` at the same time with
 * `Promise.all`, then waits `delayMs`. With VERIFY_HANDLER_SUBSEGMENT=true it first opens a
 * `## index.handler` subsegment with its own Tracer and makes it current, as a handler that
 * traces itself does, and closes it before returning.
 *
 * @param {Object} event - Payload, for example { "getDataCalls": 2, "delayMs": 1500 }
 * @param {Object} context - Lambda context
 * @returns {Promise<Object>} What the verification script reads
 * @example
 * // Invoked by Lambda: exports.handler({ getDataCalls: 2, delayMs: 0 }, { awsRequestId: "example" });
 */
exports.handler = async (event, context) => {
	invocationInEnvironment++;
	const getDataCalls = clampInteger(event?.getDataCalls, MAX_CALLS);
	const delayMs = clampInteger(event?.delayMs, MAX_DELAY_MS);
	const useHandlerSubsegment = process.env.VERIFY_HANDLER_SUBSEGMENT === "true";
	const facade = tracer.getSegment();
	// The trace id, the facade segment id and the sampling decision. A runtime that keeps them out of the environment still sets them on the facade segment
	const traceHeader = process.env._X_AMZN_TRACE_ID
		?? (facade && typeof facade.trace_id === "string" ? `Root=${facade.trace_id};Parent=${facade.id};Sampled=${facade.notTraced ? 0 : 1}` : null);

	let handlerSubsegment = null;
	if (useHandlerSubsegment && facade) {
		handlerSubsegment = facade.addNewSubsegment(HANDLER_SUBSEGMENT_NAME);
		tracer.setSegment(handlerSubsegment);
	}
	let cacheStatuses;
	try {
		cacheStatuses = await Promise.all(Array.from({ length: getDataCalls }, (_, i) => getDataCall(i + 1)));
	} finally {
		if (handlerSubsegment) {
			handlerSubsegment.close();
			tracer.setSegment(facade);
		}
	}
	if (delayMs > 0) {
		await new Promise((resolve) => setTimeout(resolve, delayMs));
	}

	const result = {
		run: process.env.VERIFY_RUN,
		invocationInEnvironment,
		initType: process.env.AWS_LAMBDA_INITIALIZATION_TYPE ?? null,
		maxConcurrencySet: "AWS_LAMBDA_MAX_CONCURRENCY" in process.env,
		state: tools.PowertoolsInit.getState(),
		useInMemoryCache: cache.Cache.info().useInMemoryCache,
		traceHeader,
		facadeId: typeof facade?.id === "string" ? facade.id : null,
		handlerSubsegmentId: handlerSubsegment ? handlerSubsegment.id : null,
		counts: { getData: cacheStatuses.length },
		cacheStatuses,
		requestId: context.awsRequestId
	};
	console.log(`VERIFY ${JSON.stringify(result)}`);
	return result;
};
