/**
 * Test helper that overlaps several traced operations under a root segment.
 *
 * Provides a root segment inside an X-Ray context, a reader for the current
 * segment of either tracing provider, and a harness that starts operations
 * together, holds each one open on a gate, and releases the gates in a chosen
 * order. Timing comes only from promises: no timers and no random values.
 *
 * The harness never closes the root segment, so the X-Ray SDK never flushes it.
 * Tests that use it must replace `SegmentEmitter.send` with a no-op spy.
 *
 * WARNING: For tests only. This module must NEVER be used in production code.
 *
 * @private
 * @module test/powertools/helpers/overlap-harness
 */

/**
 * Create a promise with its resolve and reject functions exposed.
 *
 * @returns {{promise: Promise<*>, resolve: function(*): void, reject: function(*): void}} Deferred promise
 * @example
 * const gate = deferred();
 * setGateOwner(gate.promise);
 * gate.resolve();
 */
export function deferred() {
	let resolve;
	let reject;
	const promise = new Promise((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

/**
 * Run a function with a root segment set as the current segment.
 *
 * Inside the SDK namespace, creates a segment named "overlap-test", sets it as
 * current, adds a "## handler" subsegment and sets that as current. The
 * "## handler" subsegment is passed to fn as the root. Neither the segment nor
 * the root is closed.
 *
 * @param {Object} AWSXRay - The aws-xray-sdk-core module
 * @param {function(Object): (Promise<*>|*)} fn - Function that receives the root ("## handler") subsegment
 * @returns {Promise<*>} Promise of fn's result; rejects with fn's error
 * @example
 * await withRoot(AWSXRay, async (root) => {
 *   expect(AWSXRay.getSegment()).toBe(root);
 * });
 */
export function withRoot(AWSXRay, fn) {
	return new Promise((resolve) => {
		AWSXRay.getNamespace().run(() => {
			const segment = new AWSXRay.Segment("overlap-test");
			AWSXRay.setSegment(segment);
			const root = segment.addNewSubsegment("## handler");
			AWSXRay.setSegment(root);
			resolve(fn(root));
		});
	});
}

/**
 * Create a function that reads the current segment for a provider kind.
 *
 * @param {("powertools"|"raw")} kind - Provider kind
 * @param {Object|null} provider - PowertoolsTracerProvider (used when kind is "powertools"; its `instance` is the Tracer)
 * @param {Object} AWSXRay - The aws-xray-sdk-core module
 * @returns {function(): Object} Function that returns the current segment
 * @example
 * const readCurrent = currentSegmentReader("raw", null, AWSXRay);
 * const current = readCurrent();
 */
export function currentSegmentReader(kind, provider, AWSXRay) {
	if (kind === "powertools") {
		return () => provider.instance.getSegment();
	}
	return () => AWSXRay.getSegment();
}

/**
 * Start several operations at once and complete them in a chosen order.
 *
 * Calls start(name, callback) for each name in order. Each callback records the
 * subsegment it received, adds an inner subsegment to the current segment,
 * signals that it entered, waits on its gate, adds a second inner subsegment,
 * closes both inner subsegments and returns its index. After every callback has
 * entered, the gates are released in completionOrder, awaiting each operation
 * before the next gate is released.
 *
 * @param {Object} options - Options
 * @param {function(string, function((Object|null)): Promise<number>): Promise<*>} options.start - Starts one operation, for example `provider.captureOperation.bind(provider)`
 * @param {Array<string>} options.names - Operation names, in start order
 * @param {Array<number>} options.completionOrder - Permutation of the indexes of names, in release order
 * @param {function(): Object} options.readCurrent - Returns the current segment (see currentSegmentReader())
 * @returns {Promise<{observations: Array<{index: number, name: string, subsegment: (Object|null), before: Object, after: Object}>, results: Array<*>, current: Object}>} Per-operation observations in start order, results in start order, and the current segment read after all operations settle
 * @example
 * const { observations, results, current } = await runOverlap({
 *   start: provider.captureOperation.bind(provider),
 *   names: ["cache-read", "cache-read"],
 *   completionOrder: [1, 0],
 *   readCurrent
 * });
 */
export async function runOverlap({ start, names, completionOrder, readCurrent }) {
	const gates = names.map(() => deferred());
	const entries = names.map(() => deferred());
	const observations = new Array(names.length);

	const operations = names.map((name, index) => start(name, async (subsegment) => {
		const before = readCurrent().addNewSubsegment(`inner-before-${index}`);
		observations[index] = { index, name, subsegment, before, after: null };
		entries[index].resolve();
		await gates[index].promise;
		const after = readCurrent().addNewSubsegment(`inner-after-${index}`);
		observations[index].after = after;
		before.close();
		after.close();
		return index;
	}));

	// An operation that settles before its gate is released has failed. Surface its error instead of waiting for an entry that may never come.
	const earlyFailure = Promise.race(operations.map((operation) => operation.then(() => new Promise(() => {}))));
	await Promise.race([Promise.all(entries.map((entry) => entry.promise)), earlyFailure]);

	const results = new Array(names.length);
	for (const index of completionOrder) {
		gates[index].resolve();
		results[index] = await operations[index];
	}

	return { observations, results, current: readCurrent() };
}
