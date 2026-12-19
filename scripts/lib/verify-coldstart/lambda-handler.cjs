"use strict";

/* global setTimeout */

// Test handler for the ColdStart verification. verify-coldstart.mjs copies this file to
// index.js in the function's deployment package. Behavior is the handler of
// .kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on/VERIFICATION.md.

// Required at module scope, so the package loads during the Lambda Init phase
const { tools, endpoint } = require("@63klabs/cache-data");

const MAX_DELAY_MS = 10000;

/**
 * Test handler for the ColdStart verification.
 *
 * VERIFY_MODE=none makes no cache-data call. VERIFY_MODE=endpoint makes one
 * endpoint.send() call to VERIFY_ENDPOINT_URI. An integer event.delayMs holds the
 * environment busy for up to 10 seconds, so parallel invocations need separate
 * environments.
 *
 * @param {Object} event - Invocation payload, for example { "delayMs": 5000 }
 * @param {Object} context - Lambda context
 * @returns {Promise<Object>} What the verification script reads
 * @example
 * // Invoked by Lambda: exports.handler({ delayMs: 0 }, { awsRequestId: "example" });
 */
exports.handler = async (event, context) => {
	const mode = process.env.VERIFY_MODE || "none";
	const requested = Number.isInteger(event?.delayMs) ? event.delayMs : 0;
	const delayMs = Math.min(Math.max(requested, 0), MAX_DELAY_MS);

	let endpointStatus = null;
	if (mode === "endpoint") {
		const response = await endpoint.send({ uri: process.env.VERIFY_ENDPOINT_URI });
		endpointStatus = response.statusCode;
	}

	if (delayMs > 0) {
		await new Promise((resolve) => setTimeout(resolve, delayMs));
	}

	const result = {
		run: process.env.VERIFY_RUN,
		mode,
		initType: process.env.AWS_LAMBDA_INITIALIZATION_TYPE ?? null,
		state: tools.PowertoolsInit.getState(),
		endpointStatus,
		requestId: context.awsRequestId
	};
	console.log(`VERIFY ${JSON.stringify(result)}`);
	return result;
};
