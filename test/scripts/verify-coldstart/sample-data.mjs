/**
 * Sample log streams and collected data for the verify-coldstart evaluator tests.
 *
 * The file name does not end in `.jest.mjs`, so Jest does not run it as a test file.
 * Fictitious values only.
 */

let responseCounter = 0;
const STATE_ON = { tracer: false, logger: false, metrics: true };
const STATE_OFF = { tracer: false, logger: false, metrics: false };

/**
 * One EMF line as the Powertools Metrics package writes it.
 *
 * @param {Object} [overrides] - Fields to override
 * @returns {string} A log line
 */
export function emfLine(overrides = {}) {
	const doc = {
		_aws: { Timestamp: 1797623873168, CloudWatchMetrics: [{ Namespace: "CacheDataVerify", Dimensions: [["service", "operation"]], Metrics: [{ Name: "ColdStart", Unit: "Count" }] }] },
		service: "coldstart-verify",
		operation: "lambda-init",
		ColdStart: 1,
		...overrides
	};
	return `${JSON.stringify(doc)}\n`;
}

/**
 * A log stream of one execution environment.
 *
 * @param {string} name - Stream name
 * @param {Object} [options] - Options
 * @param {string|null} [options.startUp] - Start-up line "metrics" value ("on", "off"), or null for no line
 * @param {number} [options.coldStarts] - ColdStart EMF lines in the Init phase
 * @param {Object} [options.coldStartOverrides] - Fields of the ColdStart EMF line
 * @param {boolean} [options.coldStartAfterStart] - Put one extra ColdStart line after START
 * @param {string[]} [options.requestIds] - Request ids of the invocations
 * @param {boolean} [options.initStart] - Include the INIT_START line
 * @param {string[]} [options.extraInitLines] - Extra lines in the Init phase
 * @returns {{name: string, events: Array<{timestamp: number, message: string}>}} A stream
 */
export function makeStream(name, options = {}) {
	const { startUp = "on", coldStarts = 1, coldStartOverrides = {}, coldStartAfterStart = false, requestIds = ["req-1"], initStart = true, extraInitLines = [] } = options;
	const messages = [];
	if (initStart) {
		messages.push("INIT_START Runtime Version: nodejs:22.v50\tRuntime Version ARN: arn:aws:lambda:us-east-1::runtime:example\n");
	}
	if (startUp !== null) {
		messages.push(`2026-12-18T10:00:00.000Z\tundefined\tINFO\t[PowertoolsInit] tracer=none logger=off metrics=${startUp}\n`);
	}
	for (let i = 0; i < coldStarts; i++) {
		messages.push(emfLine(coldStartOverrides));
	}
	messages.push(...extraInitLines);
	requestIds.forEach((id, index) => {
		messages.push(`START RequestId: ${id} Version: $LATEST\n`);
		if (index === 0 && coldStartAfterStart) {
			messages.push(emfLine());
		}
		messages.push(`2026-12-18T10:00:01.000Z\t${id}\tINFO\tVERIFY {"run":"x"}\n`);
		messages.push(`END RequestId: ${id}\n`);
		messages.push(`REPORT RequestId: ${id}\tDuration: 3.00 ms\tBilled Duration: 4 ms\tMemory Size: 512 MB\tMax Memory Used: 90 MB${index === 0 ? "\tInit Duration: 250.00 ms" : ""}\n`);
	});
	return { name, events: messages.map((message, index) => ({ timestamp: 1797623873000 + index, message })) };
}

/**
 * One handler response.
 *
 * @param {string} run - Run label such as "c1"
 * @param {Object} [overrides] - Fields to override
 * @returns {Object} A response
 */
export function makeResponse(run, overrides = {}) {
	return { run, mode: "none", initType: "on-demand", state: STATE_ON, endpointStatus: null, requestId: `req-default-${++responseCounter}`, ...overrides };
}

/**
 * N responses with request ids req-1 to req-N.
 *
 * @param {string} run - Run label
 * @param {number} count - Number of responses
 * @param {Object} [overrides] - Fields to override
 * @returns {Object[]} Responses
 */
export function makeResponses(run, count, overrides = {}) {
	return Array.from({ length: count }, (_, i) => makeResponse(run, { requestId: `req-${i + 1}`, ...overrides }));
}

const coldStartRow = (stream) => ({ "@timestamp": "2026-12-18 10:00:00.000", "@logStream": stream, operation: "lambda-init", ColdStart: "1" });

/** Passing data for C1: one environment, five invocations. */
export function passingC1() {
	return {
		responses: makeResponses("c1", 5),
		streams: [makeStream("2026/12/18/[$LATEST]aaa", { requestIds: ["req-1", "req-2", "req-3", "req-4", "req-5"] })],
		queries: { A: [coldStartRow("2026/12/18/[$LATEST]aaa")], B: [{ newEnvironments: "1" }], R: [{ reports: "5" }] }
	};
}

/** Passing data for C2: one environment, three invocations, three endpoint rows. */
export function passingC2() {
	return {
		responses: makeResponses("c2", 3, { mode: "endpoint", endpointStatus: 200 }),
		streams: [makeStream("2026/12/18/[$LATEST]bbb", { requestIds: ["req-1", "req-2", "req-3"] })],
		queries: {
			A: [coldStartRow("2026/12/18/[$LATEST]bbb")],
			B: [{ newEnvironments: "1" }],
			C: [1, 2, 3].map(() => ({ "@logStream": "2026/12/18/[$LATEST]bbb", operation: "endpoint-request", EndpointLatency: "42" })),
			R: [{ reports: "3" }]
		}
	};
}

/** Passing data for C3: three environments, metric sum 3. */
export function passingC3() {
	const names = ["ccc1", "ccc2", "ccc3"].map((suffix) => `2026/12/18/[$LATEST]${suffix}`);
	return {
		responses: makeResponses("c3", 3),
		streams: names.map((name, i) => makeStream(name, { requestIds: [`req-${i + 1}`] })),
		queries: { A: names.map(coldStartRow), B: [{ newEnvironments: "3" }], R: [{ reports: "3" }] },
		metrics: { lambdaInit: [{ Timestamp: "2026-12-18T10:00:00Z", Sum: 2, Unit: "Count" }, { Timestamp: "2026-12-18T10:01:00Z", Sum: 1, Unit: "Count" }], endpointRequest: [] }
	};
}

/** Passing data for C4: start-up line with metrics=off, no EMF. */
export function passingC4() {
	return {
		responses: makeResponses("c4", 2, { state: STATE_OFF }),
		streams: [makeStream("2026/12/18/[$LATEST]ddd", { startUp: "off", coldStarts: 0, requestIds: ["req-1", "req-2"] })],
		queries: { D: [], R: [{ reports: "2" }] }
	};
}

/** Passing data for C5: no Powertools lines, no EMF. */
export function passingC5() {
	return {
		responses: makeResponses("c5", 2, { state: STATE_OFF }),
		streams: [makeStream("2026/12/18/[$LATEST]eee", { startUp: null, coldStarts: 0, requestIds: ["req-1", "req-2"] })],
		queries: { D: [], R: [{ reports: "2" }] }
	};
}

/** Passing data for C6: all three invocations on provisioned concurrency. */
export function passingC6() {
	return {
		responses: makeResponses("c6", 3, { initType: "provisioned-concurrency" }),
		streams: [makeStream("2026/12/18/[1]fff", { coldStarts: 0, requestIds: ["req-1", "req-2", "req-3"] })],
		queries: { A: [], R: [{ reports: "3" }] },
		version: "1"
	};
}
