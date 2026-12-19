/**
 * Polling and retry helpers with an injectable clock.
 *
 * `sleep` and `now` are parameters so tests run with a fake clock and no real wait.
 *
 * @module scripts/lib/verify-coldstart/poll
 */

/* global setTimeout */

/**
 * Wait for a number of milliseconds.
 *
 * @param {number} ms - Milliseconds to wait
 * @returns {Promise<void>} Resolves after the wait
 * @example
 * await defaultSleep(1000);
 */
export function defaultSleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Call `fn` repeatedly until `isDone` accepts a value or the timeout passes.
 *
 * The first call happens at once. `isDone` receives the new value and the value of
 * the previous poll (`undefined` on the first), so a caller can stop when two
 * consecutive polls are identical.
 *
 * @param {Object} params - Parameters
 * @param {(pollNumber: number) => Promise<*>} params.fn - Produces a value
 * @param {(value: *, previous: *) => boolean} params.isDone - True to stop
 * @param {number} params.intervalMs - Wait between polls
 * @param {number} params.timeoutMs - Longest total wait
 * @param {(ms: number) => Promise<void>} [params.sleep] - Wait function
 * @param {() => number} [params.now] - Clock in milliseconds
 * @returns {Promise<{value: *, done: boolean, timedOut: boolean, polls: number}>} Last value and why it stopped
 * @example
 * const result = await pollUntil({ fn: readStatus, isDone: (v) => v === "READY", intervalMs: 5000, timeoutMs: 60000 });
 */
export async function pollUntil({ fn, isDone, intervalMs, timeoutMs, sleep = defaultSleep, now = Date.now }) {
	const startedAt = now();
	let previous;
	let polls = 0;
	for (;;) {
		const value = await fn(polls);
		polls++;
		if (isDone(value, previous)) {
			return { value, done: true, timedOut: false, polls };
		}
		previous = value;
		if (now() - startedAt + intervalMs > timeoutMs) {
			return { value, done: false, timedOut: true, polls };
		}
		await sleep(intervalMs);
	}
}

/**
 * Call `fn` and retry while it throws an error that `shouldRetry` accepts.
 *
 * @param {Object} params - Parameters
 * @param {() => Promise<*>} params.fn - Operation to run
 * @param {(error: Error) => boolean} params.shouldRetry - True to retry on this error
 * @param {number} params.intervalMs - Wait between attempts
 * @param {number} params.timeoutMs - Longest total wait
 * @param {(ms: number) => Promise<void>} [params.sleep] - Wait function
 * @param {() => number} [params.now] - Clock in milliseconds
 * @returns {Promise<*>} The value of the first successful call
 * @throws {Error} The last error, when it is not retryable or the timeout passed
 * @example
 * await retryWhile({ fn: createFunction, shouldRetry: (e) => /cannot be assumed/.test(e.message), intervalMs: 5000, timeoutMs: 60000 });
 */
export async function retryWhile({ fn, shouldRetry, intervalMs, timeoutMs, sleep = defaultSleep, now = Date.now }) {
	const startedAt = now();
	for (;;) {
		try {
			return await fn();
		} catch (error) {
			if (!shouldRetry(error) || now() - startedAt + intervalMs > timeoutMs) {
				throw error;
			}
		}
		await sleep(intervalMs);
	}
}
