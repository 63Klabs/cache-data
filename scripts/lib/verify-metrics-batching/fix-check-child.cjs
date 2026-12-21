"use strict";
/* global process, require, module */
// Behavior check of the batching fix, for verify-metrics-batching.mjs (spec
// 1-4-2-powertools-metrics-one-emf-document-is-written, Requirement 13.21).
//
// The script copies this file to <workDir>/function/fix-check.cjs, outside the zip, and runs
// it with `node fix-check.cjs` in that directory. It requires MetricsHelper.js from the
// installed @63klabs/cache-data package, so it checks the package that would be deployed.
// It makes no network call and no AWS call.
//
// Steps and the documents written during each: record (1), flush (0), record (0), record (0),
// flush (1). It prints one line: FIXCHECK {"active":bool,"steps":[5 integers],"finalDoc":object|null}
const path = require("node:path");
const helperPath = path.join(process.cwd(), "node_modules", "@63klabs", "cache-data", "src", "lib", "utils", "MetricsHelper.js");
const documents = [];
const originalWrite = process.stdout.write.bind(process.stdout);
/**
 * Keep the EMF documents that are written to standard output, and write nothing.
 *
 * @param {string|Uint8Array} chunk - Data passed to `process.stdout.write`
 * @returns {boolean} Always true
 */
function capture(chunk) {
	for (const line of String(chunk).split("\n")) {
		try {
			const parsed = JSON.parse(line);
			if (parsed !== null && typeof parsed === "object" && parsed._aws) {
				documents.push(parsed);
			}
		} catch {
			// Not a JSON line: ignore
		}
	}
	return true;
}
/**
 * Run one step and return the number of documents it wrote.
 *
 * @param {() => void} fn - The step
 * @returns {number} Documents written during the step
 */
function countDuring(fn) {
	const before = documents.length;
	fn();
	return documents.length - before;
}
/**
 * Load the helper, run the five steps and print the result.
 *
 * @returns {void}
 */
function main() {
	const result = { active: false, steps: [], finalDoc: null };
	process.stdout.write = capture;
	try {
		const { MetricsHelper } = require(helperPath);
		const helper = new MetricsHelper("CacheDataVerifyFixCheck", "fix-check");
		result.active = helper.isActive === true;
		result.steps = [
			countDuring(() => helper.recordEndpointRequest(1, 200)),
			countDuring(() => helper.flush()),
			countDuring(() => helper.recordEndpointRequest(2, 200)),
			countDuring(() => helper.recordEndpointRequest(3, 503)),
			countDuring(() => helper.flush())
		];
		result.finalDoc = documents.length > 0 && result.steps[4] > 0 ? documents[documents.length - 1] : null;
	} catch (error) {
		process.stdout.write = originalWrite;
		originalWrite(`FIXCHECK-ERROR ${String(error?.message ?? error).split("\n")[0]}\n`);
		result.steps = [];
	} finally {
		process.stdout.write = originalWrite;
	}
	// >! One value per metric in finalDoc is a number, a batch is an array. The evaluator reads both
	originalWrite(`FIXCHECK ${JSON.stringify(result)}\n`);
}
main();
