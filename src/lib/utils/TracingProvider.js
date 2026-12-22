/**
 * TracingProvider interface and implementations.
 * 
 * Provides a unified abstraction for tracing so that cache/endpoint code
 * does not duplicate logic for raw X-Ray vs Powertools Tracer.
 * 
 * Three implementations:
 * - NoOpTracingProvider: All methods are no-ops (tracing disabled)
 * - RawXRayProvider: Wraps aws-xray-sdk-core directly
 * - PowertoolsTracerProvider: Wraps @aws-lambda-powertools/tracer
 * 
 * All provider methods catch and swallow errors (log warning only, never throw).
 * This module is safe to require even if neither aws-xray-sdk-core nor
 * @aws-lambda-powertools/tracer is installed.
 * 
 * Internal operation tracing: `captureOperation(name, fn)` on each provider and
 * the module function `runTracedOperation(provider, name, fn)` run one cache or
 * endpoint operation inside a named subsegment. Neither is exported through the
 * public API. The subsegment is current only for work started inside the callback,
 * so overlapping operations do not change each other's parent or the current
 * segment. The callback runs exactly once and receives the subsegment, or null when
 * none was created. The subsegment is closed after the callback settles, and the
 * callback's value or error is returned unchanged. `runTracedOperation()` runs the
 * body directly when no provider is set.
 * 
 * @private
 * @module src/lib/utils/TracingProvider
 */

const { warnXRayUnavailable } = require("./XRayUnavailableWarning.js");

/**
 * Wrap an Operation callback so that it starts at most once.
 *
 * The first call starts fn with the given subsegment, or null, and keeps the
 * promise. Every later call returns that promise and does not start fn again.
 * A synchronous throw from fn becomes a rejection of that promise.
 *
 * @private
 * @param {function((Object|null)): *} fn - Operation callback
 * @returns {function((Object|null|undefined)): Promise<*>} Function that starts fn once and returns its promise
 * @example
 * const run = createOnceRunner(async (subsegment) => "done");
 * await run(null); // "done"
 * await run(null); // "done", fn is not called again
 */
function createOnceRunner(fn) {
	let outcome = null;
	return (subsegment) => {
		if (outcome === null) {
			try {
				outcome = Promise.resolve(fn(subsegment ?? null));
			} catch (error) {
				outcome = Promise.reject(error);
			}
			// The caller still receives the rejection. This only stops Node reporting
			// it as unhandled while a tracing library holds the promise.
			outcome.catch(() => {});
		}
		return outcome;
	};
}

/**
 * Run an Operation callback in the subsegment that a Capture function supplies.
 *
 * Shared by RawXRayProvider and PowertoolsTracerProvider. startCapture calls the
 * Capture function with the given callback, or returns without calling it when
 * tracing is off. fn starts at most once. It receives the subsegment, or null when
 * none was created. The subsegment is closed after fn settles. A tracing-library
 * error is written as one warning and never changes fn's value or error.
 *
 * @private
 * @param {string} label - "<Provider>.captureOperation", used only in warning lines
 * @param {function((Object|null)): *} fn - Operation callback
 * @param {function(function((Object|undefined)): Promise<*>): void} startCapture - Starts the Capture function with the callback
 * @returns {Promise<*>} The value fn returned or resolved; rejects with fn's error, unchanged
 * @example
 * return captureInSubsegment("RawXRayProvider.captureOperation", fn, (callback) => {
 *   this.#xray.captureAsyncFunc(name, callback);
 * });
 */
async function captureInSubsegment(label, fn, startCapture) {
	const run = createOnceRunner(fn);
	let subsegment = null;
	try {
		startCapture((captured) => {
			if (subsegment === null) {
				subsegment = captured ?? null;
			}
			return run(subsegment);
		});
	} catch (error) {
		// >! Log only the tracing library's message, never fn's result, fn's error or the subsegment
		console.warn(`[WARN] ${label} failed: ${error?.message || "Unknown error"}`);
	}
	try {
		// Starts fn(null) if the Capture function did not start fn; otherwise waits for the started call
		return await run(null);
	} finally {
		if (subsegment !== null) {
			try {
				subsegment.close();
			} catch (error) {
				// >! Log only the tracing library's message, never fn's result, fn's error or the subsegment
				console.warn(`[WARN] ${label} failed: ${error?.message || "Unknown error"}`);
			}
		}
	}
}

/**
 * No-op tracing provider used when tracing is disabled.
 * All methods are safe no-ops that never throw.
 * 
 * @example
 * // Used internally when no tracing backend is available
 * const provider = new NoOpTracingProvider();
 * const client = provider.instrumentClient(myClient); // returns myClient unchanged
 * 
 * @private
 */
class NoOpTracingProvider {
	/**
	 * Provider identifier for diagnostics.
	 * 
	 * @returns {string} Provider name
	 */
	get name() { return "none"; }

	/**
	 * No-op: returns client unchanged.
	 * 
	 * @param {Object} client - AWS SDK v3 client instance
	 * @returns {Object} The same client, uninstrumented
	 */
	instrumentClient(client) { return client; }

	/**
	 * No-op: does nothing.
	 */
	captureHttp() {}

	/**
	 * No-op: returns null.
	 * 
	 * Does not make the subsegment current, so AWS SDK and HTTP subsegments created while it is open are not placed inside it. Use `captureOperation()` to run an operation inside a subsegment.
	 * 
	 * @param {string} _name - Subsegment name (ignored)
	 * @returns {null} Always returns null
	 */
	openSubsegment(_name) { return null; }

	/**
	 * No-op: does nothing.
	 * 
	 * Does not make the subsegment current, so AWS SDK and HTTP subsegments created while it is open are not placed inside it. Use `captureOperation()` to run an operation inside a subsegment.
	 * 
	 * @param {Object|null} _subsegment - Subsegment to close (ignored)
	 */
	closeSubsegment(_subsegment) {}

	/**
	 * No-op: does nothing.
	 * 
	 * @param {Error} _error - Error to record (ignored)
	 * @param {Object|null} _subsegment - Subsegment to record error on (ignored)
	 */
	addError(_error, _subsegment) {}

	/**
	 * Run an operation with no subsegment.
	 *
	 * Calls fn once with null and returns its result. Used when tracing is off.
	 *
	 * @private
	 * @param {string} _name - Subsegment name (ignored)
	 * @param {function((Object|null)): *} fn - Operation callback; receives null
	 * @returns {Promise<*>} The value fn returned or resolved; rejects with fn's error, unchanged
	 * @example
	 * const result = await new NoOpTracingProvider().captureOperation("cache-read", async (subsegment) => {
	 *   // subsegment is null
	 *   return "done";
	 * });
	 */
	async captureOperation(_name, fn) {
		return fn(null);
	}
}

/**
 * RawXRayProvider wraps aws-xray-sdk-core directly.
 * Mirrors the existing X-Ray behavior in AWS.classes.js.
 * 
 * All methods catch and swallow errors, logging a warning via console.warn.
 * If aws-xray-sdk-core cannot be loaded, the constructor will not throw. It
 * writes one X-Ray warning per process (see XRayUnavailableWarning.js), keeps a
 * null internal reference, and `isAvailable` is `false`. initTracer() does not
 * select a provider whose `isAvailable` is `false`.
 * 
 * @example
 * // Used internally when Powertools Tracer is not available but X-Ray is enabled
 * const provider = new RawXRayProvider();
 * if (provider.isAvailable) {
 *   const client = provider.instrumentClient(dynamoClient);
 * }
 * 
 * @private
 */
class RawXRayProvider {
	#xray = null;

	constructor() {
		try {
			this.#xray = require("aws-xray-sdk-core");
		} catch (error) {
			// aws-xray-sdk-core not available; provider won't be selected if import fails
			this.#xray = null;
			warnXRayUnavailable(error);
		}
	}

	/**
	 * Whether this provider holds aws-xray-sdk-core.
	 * 
	 * The value is fixed when the constructor runs. Reading it never requires the
	 * SDK again. It is `false` when the constructor could not load the SDK, in
	 * which case one X-Ray warning was written (at most one per process).
	 * 
	 * @returns {boolean} true when the X-Ray SDK was loaded by the constructor, false otherwise
	 * @example
	 * const provider = new RawXRayProvider();
	 * if (!provider.isAvailable) {
	 *   // aws-xray-sdk-core could not be loaded; one X-Ray warning was written
	 * }
	 */
	get isAvailable() { return this.#xray !== null; }

	/**
	 * Provider identifier for diagnostics.
	 * 
	 * @returns {string} Provider name
	 */
	get name() { return "raw-xray"; }

	/**
	 * Instrument an AWS SDK v3 client for X-Ray tracing.
	 * 
	 * @param {Object} client - AWS SDK v3 client instance
	 * @returns {Object} Instrumented client, or original client on error
	 */
	instrumentClient(client) {
		try {
			return this.#xray.captureAWSv3Client(client);
		} catch (error) {
			console.warn(`[WARN] RawXRayProvider.instrumentClient failed: ${error.message}`);
			return client;
		}
	}

	/**
	 * Enable HTTP/HTTPS request tracing via aws-xray-sdk-core.
	 */
	captureHttp() {
		try {
			const captureOptions = {
				captureRequestInit: true,
				captureResponse: true,
				generateUniqueId: true
			};
			this.#xray.captureHTTPsGlobal(require("http"), captureOptions);
			this.#xray.captureHTTPsGlobal(require("https"), captureOptions);
		} catch (error) {
			console.warn(`[WARN] RawXRayProvider.captureHttp failed: ${error.message}`);
		}
	}

	/**
	 * Open a named subsegment for tracing a specific operation.
	 * 
	 * Does not make the subsegment current, so AWS SDK and HTTP subsegments created while it is open are not placed inside it. Use `captureOperation()` to run an operation inside a subsegment.
	 * 
	 * @param {string} name - Subsegment name (e.g., "cache-read")
	 * @returns {Object|null} The subsegment object, or null on error
	 */
	openSubsegment(name) {
		try {
			const segment = this.#xray.getSegment();
			if (segment) {
				return segment.addNewSubsegment(name);
			}
		} catch (error) {
			console.warn(`[WARN] RawXRayProvider.openSubsegment failed: ${error.message}`);
		}
		return null;
	}

	/**
	 * Close the given subsegment.
	 * 
	 * Does not make the subsegment current, so AWS SDK and HTTP subsegments created while it is open are not placed inside it. Use `captureOperation()` to run an operation inside a subsegment.
	 * 
	 * @param {Object|null} subsegment - Subsegment to close
	 */
	closeSubsegment(subsegment) {
		try {
			if (subsegment) {
				subsegment.close();
			}
		} catch (error) {
			console.warn(`[WARN] RawXRayProvider.closeSubsegment failed: ${error.message}`);
		}
	}

	/**
	 * Record an error on the given subsegment.
	 * 
	 * @param {Error} error - Error to record
	 * @param {Object|null} subsegment - Subsegment to record error on
	 */
	addError(error, subsegment) {
		try {
			if (subsegment) {
				subsegment.addError(error);
			}
		} catch (err) {
			console.warn(`[WARN] RawXRayProvider.addError failed: ${err.message}`);
		}
	}

	/**
	 * Run an operation inside a named subsegment that is current for work started inside fn.
	 *
	 * Calls aws-xray-sdk-core captureAsyncFunc() with the name, so the subsegment is
	 * current only for work started inside fn. fn runs exactly once. It receives the
	 * subsegment, or null when none was created (no current segment, SDK not loaded, or a
	 * library error). The subsegment is closed after fn settles. fn records its own errors
	 * with addError(). A library error is written as one warning and never changes fn's
	 * value or error. No annotation or metadata is added.
	 *
	 * @private
	 * @param {string} name - Subsegment name (e.g., "cache-read")
	 * @param {function((Object|null)): *} fn - Operation callback; receives the subsegment or null
	 * @returns {Promise<*>} The value fn returned or resolved; rejects with fn's error, unchanged
	 * @example
	 * const provider = new RawXRayProvider();
	 * const result = await provider.captureOperation("cache-read", async (subsegment) => {
	 *   try {
	 *     return await readFromCache();
	 *   } catch (error) {
	 *     provider.addError(error, subsegment);
	 *     throw error;
	 *   }
	 * });
	 */
	async captureOperation(name, fn) {
		return captureInSubsegment("RawXRayProvider.captureOperation", fn, (callback) => {
			if (this.#xray !== null) {
				this.#xray.captureAsyncFunc(name, callback);
			}
		});
	}
}

/**
 * PowertoolsTracerProvider wraps @aws-lambda-powertools/tracer.
 * Provides enhanced tracing with custom subsegments, annotations, and metadata.
 * 
 * All methods catch and swallow errors, logging a warning via console.warn.
 * If @aws-lambda-powertools/tracer is not installed, the constructor will not throw;
 * the provider will simply have a null internal reference and methods will
 * return gracefully.
 * 
 * @example
 * // Used internally when Powertools Tracer is available and enabled
 * const provider = new PowertoolsTracerProvider("my-service");
 * const client = provider.instrumentClient(dynamoClient);
 * 
 * @private
 */
class PowertoolsTracerProvider {
	#tracer = null;

	/**
	 * Creates a new PowertoolsTracerProvider instance.
	 * 
	 * @param {string} [serviceName] - Service name for the Tracer instance
	 */
	constructor(serviceName) {
		try {
			const { Tracer } = require("@aws-lambda-powertools/tracer");
			this.#tracer = new Tracer({ serviceName });
		} catch (error) {
			// @aws-lambda-powertools/tracer not available
			this.#tracer = null;
		}
	}

	/**
	 * Provider identifier for diagnostics.
	 * 
	 * @returns {string} Provider name
	 */
	get name() { return "powertools-tracer"; }

	/**
	 * Get the underlying Tracer instance (for advanced usage).
	 * 
	 * @returns {Object|null} The Powertools Tracer instance, or null if unavailable
	 */
	get instance() { return this.#tracer; }

	/**
	 * Instrument an AWS SDK v3 client for Powertools tracing.
	 * 
	 * @param {Object} client - AWS SDK v3 client instance
	 * @returns {Object} Instrumented client, or original client on error
	 */
	instrumentClient(client) {
		try {
			return this.#tracer.captureAWSv3Client(client);
		} catch (error) {
			console.warn(`[WARN] PowertoolsTracerProvider.instrumentClient failed: ${error.message}`);
			return client;
		}
	}

	/**
	 * Enable HTTP/HTTPS request tracing.
	 * Powertools Tracer captures HTTP automatically when the provider is active,
	 * so this is a no-op for this provider.
	 */
	captureHttp() {
		// Powertools Tracer captures HTTP automatically when provider is active.
		// No explicit captureHTTPsGlobal needed.
	}

	/**
	 * Open a named subsegment for tracing a specific operation.
	 * 
	 * Does not make the subsegment current, so AWS SDK and HTTP subsegments created while it is open are not placed inside it. Use `captureOperation()` to run an operation inside a subsegment.
	 * 
	 * @param {string} name - Subsegment name (e.g., "cache-read")
	 * @returns {Object|null} The subsegment object, or null on error
	 */
	openSubsegment(name) {
		try {
			const segment = this.#tracer.getSegment();
			return segment.addNewSubsegment(name);
		} catch (error) {
			console.warn(`[WARN] PowertoolsTracerProvider.openSubsegment failed: ${error.message}`);
			return null;
		}
	}

	/**
	 * Close the given subsegment.
	 * 
	 * Does not make the subsegment current, so AWS SDK and HTTP subsegments created while it is open are not placed inside it. Does not change which segment is current. Use `captureOperation()` to run an operation inside a subsegment.
	 * 
	 * @param {Object|null} subsegment - Subsegment to close
	 */
	closeSubsegment(subsegment) {
		try {
			if (subsegment) {
				subsegment.close();
			}
		} catch (error) {
			console.warn(`[WARN] PowertoolsTracerProvider.closeSubsegment failed: ${error.message}`);
		}
	}

	/**
	 * Record an error on the given subsegment.
	 * 
	 * @param {Error} error - Error to record
	 * @param {Object|null} subsegment - Subsegment to record error on
	 */
	addError(error, subsegment) {
		try {
			if (subsegment) {
				subsegment.addError(error);
			}
		} catch (err) {
			console.warn(`[WARN] PowertoolsTracerProvider.addError failed: ${err.message}`);
		}
	}

	/**
	 * Run an operation inside a named subsegment that is current for work started inside fn.
	 *
	 * Calls the Tracer's underlying provider captureAsyncFunc() with the name, only when
	 * the Tracer is loaded and tracing is enabled. The subsegment is current only for work
	 * started inside fn. fn runs exactly once. It receives the subsegment, or null when
	 * none was created (tracing off, Tracer not loaded, no current segment, or a library
	 * error). The subsegment is closed after fn settles. fn records its own errors with
	 * addError(). A library error is written as one warning and never changes fn's value
	 * or error. No annotation or metadata is added.
	 *
	 * @private
	 * @param {string} name - Subsegment name (e.g., "cache-read")
	 * @param {function((Object|null)): *} fn - Operation callback; receives the subsegment or null
	 * @returns {Promise<*>} The value fn returned or resolved; rejects with fn's error, unchanged
	 * @example
	 * const provider = new PowertoolsTracerProvider("my-service");
	 * const result = await provider.captureOperation("cache-read", async (subsegment) => {
	 *   try {
	 *     return await readFromCache();
	 *   } catch (error) {
	 *     provider.addError(error, subsegment);
	 *     throw error;
	 *   }
	 * });
	 */
	async captureOperation(name, fn) {
		return captureInSubsegment("PowertoolsTracerProvider.captureOperation", fn, (callback) => {
			if (this.#tracer !== null && this.#tracer.isTracingEnabled()) {
				this.#tracer.provider.captureAsyncFunc(name, callback);
			}
		});
	}
}

/**
 * Run a cache or endpoint operation through the active tracing provider.
 *
 * Calls provider.captureOperation(name, fn) when provider is set. Runs fn(null)
 * directly when provider is null or undefined, or when the provider call fails
 * before fn starts. fn runs exactly once in every case. Writes no log line.
 *
 * @private
 * @param {Object|null} provider - Value of getActiveTracingProvider(), or null
 * @param {string} name - Fixed subsegment name: "cache-read", "cache-write" or "endpoint-request"
 * @param {function((Object|null)): *} fn - Operation body; receives the subsegment or null
 * @returns {Promise<*>} The value fn returned or resolved; rejects with fn's error, unchanged
 * @example
 * await runTracedOperation(provider, "cache-read", async (subsegment) => {
 *   // existing operation body
 * });
 */
async function runTracedOperation(provider, name, fn) {
	const run = createOnceRunner(fn);
	if (provider) {
		try {
			await provider.captureOperation(name, run);
		} catch {
			// Instrumentation errors never interrupt cache or endpoint operations.
			// A rejection from fn is returned by run(null) below, unchanged.
		}
	}
	return run(null);
}

/**
 * Test harness for accessing internal classes for testing purposes.
 * WARNING: This class is for testing only and should NEVER be used in production code.
 * 
 * @private
 */
class TestHarness {
	/**
	 * Get access to internal classes and functions for testing purposes.
	 * WARNING: This method is for testing only and should never be used in production.
	 * 
	 * @returns {{NoOpTracingProvider: typeof NoOpTracingProvider, RawXRayProvider: typeof RawXRayProvider, PowertoolsTracerProvider: typeof PowertoolsTracerProvider, createOnceRunner: typeof createOnceRunner, captureInSubsegment: typeof captureInSubsegment}} Object containing internal classes and functions
	 * @private
	 * @example
	 * // In tests only - DO NOT use in production
	 * const { NoOpTracingProvider, RawXRayProvider, PowertoolsTracerProvider, createOnceRunner, captureInSubsegment } = TestHarness.getInternals();
	 */
	static getInternals() {
		return {
			NoOpTracingProvider,
			RawXRayProvider,
			PowertoolsTracerProvider,
			createOnceRunner,
			captureInSubsegment
		};
	}
}

module.exports = {
	NoOpTracingProvider,
	RawXRayProvider,
	PowertoolsTracerProvider,
	runTracedOperation,
	TestHarness
};
