/**
 * Pure parsers for Lambda log streams and CloudWatch Logs Insights results.
 *
 * No I/O. Input is data that `logs.mjs` collected from the AWS CLI.
 *
 * @module scripts/lib/verify-live/log-analysis
 */

const STARTUP_PATTERN = /\[PowertoolsInit\] tracer=(\S+) logger=(\S+) metrics=(\S+)/;
const START_REQUEST_PATTERN = /^START RequestId: (\S+)/;
const REPORT_REQUEST_PATTERN = /^REPORT RequestId: (\S+)/;

/**
 * One log event.
 *
 * @typedef {Object} LogEvent
 * @property {number} timestamp - Milliseconds since the epoch
 * @property {string} message - The log line
 */

/**
 * A log stream with its events in order.
 *
 * @typedef {Object} LogStream
 * @property {string} name - Log stream name
 * @property {LogEvent[]} events - Events, oldest first
 */

/**
 * What the evaluators need to know about one log stream.
 *
 * @typedef {Object} StreamAnalysis
 * @property {string} name - Log stream name
 * @property {number} initStartIndex - Index of the first `INIT_START` line, or -1
 * @property {number} startIndex - Index of the first `START RequestId:` line, or -1
 * @property {Array<{index: number, tracer: string, logger: string, metrics: string}>} startUpLines - `[PowertoolsInit]` summary lines
 * @property {number[]} powertoolsLineIndexes - Indexes of every line that holds `[PowertoolsInit]`
 * @property {Array<{index: number, doc: Object}>} emfLines - Every EMF document
 * @property {Array<{index: number, doc: Object}>} coldStartLines - EMF documents with a `ColdStart` value
 * @property {string[]} requestIds - Request ids of the `START` lines
 * @property {number} reportCount - Number of `REPORT RequestId:` lines
 */

/**
 * Parse one log line as an EMF document.
 *
 * @param {string} message - A log line
 * @returns {Object|null} The parsed document when the line is a JSON object with an `_aws` key, otherwise null
 * @example
 * parseEmfLine('{"_aws":{},"ColdStart":1}\n'); // { _aws: {}, ColdStart: 1 }
 */
export function parseEmfLine(message) {
	if (typeof message !== "string") {
		return null;
	}
	const trimmed = message.trim();
	if (!trimmed.startsWith("{")) {
		return null;
	}
	try {
		const doc = JSON.parse(trimmed);
		return doc !== null && typeof doc === "object" && Object.prototype.hasOwnProperty.call(doc, "_aws") ? doc : null;
	} catch {
		return null;
	}
}

/**
 * Analyze a log stream.
 *
 * @param {LogStream} stream - The stream
 * @returns {StreamAnalysis} The analysis
 * @example
 * analyzeStream({ name: "s", events: [{ timestamp: 1, message: "INIT_START Runtime Version: nodejs:22" }] }).initStartIndex; // 0
 */
export function analyzeStream(stream) {
	const analysis = {
		name: stream.name,
		initStartIndex: -1,
		startIndex: -1,
		startUpLines: [],
		powertoolsLineIndexes: [],
		emfLines: [],
		coldStartLines: [],
		requestIds: [],
		reportCount: 0
	};
	stream.events.forEach((event, index) => {
		const message = typeof event.message === "string" ? event.message : "";
		const text = message.trimStart();
		if (analysis.initStartIndex === -1 && text.startsWith("INIT_START")) {
			analysis.initStartIndex = index;
		}
		const start = START_REQUEST_PATTERN.exec(text);
		if (start) {
			analysis.requestIds.push(start[1]);
			if (analysis.startIndex === -1) {
				analysis.startIndex = index;
			}
		}
		if (text.startsWith("REPORT RequestId:")) {
			analysis.reportCount++;
		}
		if (message.includes("[PowertoolsInit]")) {
			analysis.powertoolsLineIndexes.push(index);
		}
		const startUp = STARTUP_PATTERN.exec(message);
		if (startUp) {
			analysis.startUpLines.push({ index, tracer: startUp[1], logger: startUp[2], metrics: startUp[3] });
		}
		const doc = parseEmfLine(message);
		if (doc) {
			analysis.emfLines.push({ index, doc });
			if (Object.prototype.hasOwnProperty.call(doc, "ColdStart")) {
				analysis.coldStartLines.push({ index, doc });
			}
		}
	});
	return analysis;
}

/**
 * The lines of a stream from the first line through the first `START RequestId:` line.
 *
 * @param {LogStream} stream - The stream
 * @returns {string} The lines, one per line of text
 * @example
 * initLinesText({ name: "s", events: [{ timestamp: 1, message: "INIT_START\n" }, { timestamp: 2, message: "START RequestId: a Version: $LATEST\n" }] });
 */
export function initLinesText(stream) {
	const analysis = analyzeStream(stream);
	const end = analysis.startIndex === -1 ? stream.events.length - 1 : analysis.startIndex;
	return stream.events.slice(0, end + 1).map((event) => String(event.message).trimEnd()).join("\n");
}

/**
 * Turn a `get-query-results` response into row objects.
 *
 * @param {{results?: Array<Array<{field: string, value: string}>>}|null|undefined} response - The CLI JSON
 * @returns {Array<Object<string, string>>} One object per row. The `@ptr` field is dropped
 * @example
 * parseInsightsResults({ results: [[{ field: "operation", value: "lambda-init" }]] }); // [{ operation: "lambda-init" }]
 */
export function parseInsightsResults(response) {
	const rows = Array.isArray(response?.results) ? response.results : [];
	return rows.map((row) => {
		const object = {};
		for (const cell of row) {
			if (cell && cell.field !== "@ptr") {
				object[cell.field] = cell.value;
			}
		}
		return object;
	});
}

/**
 * Count the lines of a text that contain a string, as `grep -c` does.
 *
 * @param {string} text - File content
 * @param {string} needle - Text to look for
 * @returns {number} Number of lines containing `needle`
 * @example
 * countLines("a\nmarkWarm\nb", "markWarm"); // 1
 */
export function countLines(text, needle) {
	return String(text).split("\n").filter((line) => line.includes(needle)).length;
}

/**
 * Read a number from an Insights cell.
 *
 * @param {unknown} value - A cell value, usually a string
 * @returns {number} The number, or NaN when it is missing or not numeric
 * @example
 * toNumber("3"); // 3
 */
export function toNumber(value) {
	if (value === undefined || value === null || value === "") {
		return Number.NaN;
	}
	return Number(value);
}

/**
 * True when the cell has no value.
 *
 * @param {unknown} value - A cell value
 * @returns {boolean} True for undefined, null and the empty string
 * @example
 * isEmptyCell(undefined); // true
 */
export function isEmptyCell(value) {
	return value === undefined || value === null || value === "";
}

/**
 * The count that Query B (`newEnvironments`) or Query R (`reports`) returned.
 *
 * @param {Array<Object<string, string>>} rows - Insights rows
 * @param {string} field - Field name
 * @returns {number} The count. Zero when there is no row
 * @example
 * countFromRows([{ newEnvironments: "3" }], "newEnvironments"); // 3
 */
export function countFromRows(rows, field) {
	if (!Array.isArray(rows) || rows.length === 0) {
		return 0;
	}
	const value = toNumber(rows[0][field]);
	return Number.isNaN(value) ? 0 : value;
}

/**
 * Whether the logs of a condition have arrived: the new streams and Insights both
 * hold at least one `REPORT` line per invocation.
 *
 * An empty result is only evidence of absence when this is true.
 *
 * @param {{streams: LogStream[], queries: {R: Array<Object<string, string>>}}} collected - Collected data
 * @param {number} expectedInvocations - Number of invocations made
 * @returns {boolean} True when the logs are complete
 * @example
 * isSettled({ streams: [], queries: { R: [] } }, 2); // false
 */
export function isSettled(collected, expectedInvocations) {
	const reportsInStreams = collected.streams.reduce((sum, stream) => sum + analyzeStream(stream).reportCount, 0);
	return reportsInStreams >= expectedInvocations && countFromRows(collected.queries.R, "reports") >= expectedInvocations;
}
/**
 * The EMF documents of one invocation, with the request id that bounds them.
 *
 * @typedef {Object} InvocationSegment
 * @property {string} requestId - Request id of the `START RequestId:` line
 * @property {number} startIndex - Index of the `START` line in the stream
 * @property {number} reportIndex - Index of the matching `REPORT RequestId:` line, or -1 when the stream has none
 * @property {Array<{index: number, doc: Object}>} docs - EMF documents after the `START` line and before the `REPORT` line
 */
/**
 * Split the EMF documents of one log stream by invocation.
 *
 * Documents before the first `START RequestId:` line belong to Init. A document
 * between a `START` line and its `REPORT RequestId: <requestId>` line belongs to that
 * invocation. When a stream has no `REPORT` line for an invocation, its documents run to the
 * next `START` line or the end of the stream. Documents after a `REPORT` line and before the
 * next `START` line belong to neither Init nor an invocation, so they are not returned.
 *
 * @param {LogStream} stream - The stream
 * @returns {{init: Array<{index: number, doc: Object}>, invocations: InvocationSegment[]}} Init documents and one segment per `START` line, in stream order
 * @example
 * const { init, invocations } = segmentByInvocation(stream);
 * invocations[0].docs.length; // EMF documents written during the first invocation
 */
export function segmentByInvocation(stream) {
	const init = [];
	const invocations = [];
	let current = null;
	const events = Array.isArray(stream?.events) ? stream.events : [];
	events.forEach((event, index) => {
		const message = typeof event?.message === "string" ? event.message : "";
		const text = message.trimStart();
		const start = START_REQUEST_PATTERN.exec(text);
		if (start) {
			current = { requestId: start[1], startIndex: index, reportIndex: -1, docs: [] };
			invocations.push(current);
			return;
		}
		const report = REPORT_REQUEST_PATTERN.exec(text);
		if (report) {
			if (current !== null && current.requestId === report[1] && current.reportIndex === -1) {
				current.reportIndex = index;
				current = null;
			}
			return;
		}
		const doc = parseEmfLine(message);
		if (doc === null) {
			return;
		}
		if (current !== null) {
			current.docs.push({ index, doc });
		} else if (invocations.length === 0) {
			init.push({ index, doc });
		}
	});
	return { init, invocations };
}
/**
 * The number of values an EMF document holds for a metric.
 *
 * EMF writes a single value as a number and several values as an array.
 *
 * @param {Object|null|undefined} doc - An EMF document
 * @param {string} name - Metric name
 * @returns {number} The array length, 1 for a single value, 0 when the document has no value for the name
 * @example
 * valueCount({ ReadLatency: [12, 15, 9] }, "ReadLatency"); // 3
 * valueCount({ CacheHit: 1 }, "CacheHit"); // 1
 * valueCount({ CacheHit: 1 }, "CacheMiss"); // 0
 */
export function valueCount(doc, name) {
	if (doc === null || typeof doc !== "object" || !Object.prototype.hasOwnProperty.call(doc, name)) {
		return 0;
	}
	const value = doc[name];
	if (Array.isArray(value)) {
		return value.length;
	}
	return value === undefined || value === null ? 0 : 1;
}
