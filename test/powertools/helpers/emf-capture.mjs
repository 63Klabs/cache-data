/**
 * EMF capture helper for Powertools Metrics tests.
 *
 * Powertools Metrics writes through its own Console, which calls process.stdout.write at write
 * time, so a spy installed after the helper exists still sees every document.
 *
 * WARNING: For tests only. This file is not a test file (its name does not end in `.jest.mjs`),
 * so Jest does not run it.
 */

import { jest } from "@jest/globals";

/**
 * Convert a written chunk to a string.
 *
 * @param {string|Uint8Array} chunk - The first argument given to a write call
 * @returns {string} The chunk as text
 * @private
 */
function chunkToString(chunk) {
	if (typeof chunk === "string") {
		return chunk;
	}
	if (chunk instanceof Uint8Array) {
		return Buffer.from(chunk).toString("utf8");
	}
	return String(chunk);
}

/**
 * Split captured chunks into non-empty lines.
 *
 * @param {string[]} chunks - Captured chunks, in write order
 * @returns {string[]} The lines, in write order
 * @private
 */
function toLines(chunks) {
	return chunks
		.join("")
		.split("\n")
		.filter((line) => line.length > 0);
}

/**
 * Capture what Powertools writes to process.stdout and process.stderr, and parse the EMF documents.
 *
 * The spies return `true` and write nothing. Powertools Metrics writes through its own Console,
 * which calls process.stdout.write at write time, so a spy installed after the helper exists still
 * sees every document.
 *
 * WARNING: For tests only. Restore with jest.restoreAllMocks().
 *
 * @returns {{documents: function(): Object[], stderrLines: function(): string[], clear: function(): void}} The capture.
 * `documents()` returns each captured stdout line that parses as a JSON object with an `_aws` key, in write order.
 * `stderrLines()` returns the captured standard error lines. `clear()` discards everything captured so far.
 * @example
 * const capture = installEmfCapture();
 * helper.recordCacheHit(12);
 * expect(capture.documents()).toHaveLength(1);
 */
export function installEmfCapture() {
	/** @type {string[]} */
	let stdoutChunks = [];
	/** @type {string[]} */
	let stderrChunks = [];

	jest.spyOn(process.stdout, "write").mockImplementation((chunk) => {
		stdoutChunks.push(chunkToString(chunk));
		return true;
	});

	jest.spyOn(process.stderr, "write").mockImplementation((chunk) => {
		stderrChunks.push(chunkToString(chunk));
		return true;
	});

	return {
		documents() {
			const found = [];
			for (const line of toLines(stdoutChunks)) {
				try {
					const parsed = JSON.parse(line);
					if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) && "_aws" in parsed) {
						found.push(parsed);
					}
				} catch (error) {
					// Not JSON: an ordinary log line. Skip it.
				}
			}
			return found;
		},
		stderrLines() {
			return toLines(stderrChunks);
		},
		clear() {
			stdoutChunks = [];
			stderrChunks = [];
		}
	};
}

/**
 * Values of one metric in an EMF document, as an array.
 *
 * An array value is returned as it is, a single value becomes `[value]`, and an absent metric gives `[]`.
 *
 * WARNING: For tests only.
 *
 * @param {Object} document - A parsed EMF document, from `capture.documents()`
 * @param {string} name - The metric name, for example "CacheHit"
 * @returns {Array} The values of the metric
 * @example
 * const [doc] = capture.documents();
 * expect(valuesOf(doc, "CacheHit")).toEqual([1]);
 */
export function valuesOf(document, name) {
	const value = document?.[name];
	if (value === undefined) {
		return [];
	}
	return Array.isArray(value) ? value : [value];
}

/**
 * Metric names listed in the document's CloudWatchMetrics directive.
 *
 * WARNING: For tests only.
 *
 * @param {Object} document - A parsed EMF document, from `capture.documents()`
 * @returns {string[]} The `Name` of each entry of `_aws.CloudWatchMetrics[0].Metrics`, or `[]` when there is none
 * @example
 * const [doc] = capture.documents();
 * expect(metricNamesOf(doc)).toEqual(["CacheHit", "ReadLatency"]);
 */
export function metricNamesOf(document) {
	const metrics = document?._aws?.CloudWatchMetrics?.[0]?.Metrics;
	if (!Array.isArray(metrics)) {
		return [];
	}
	return metrics.map((metric) => metric.Name);
}
