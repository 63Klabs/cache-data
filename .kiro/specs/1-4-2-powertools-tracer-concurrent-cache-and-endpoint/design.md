# Design Document

## Overview

This design covers the requirements in [requirements.md](requirements.md). Decisions D1 to D4 are in [PLAN.md](PLAN.md), which is locked. The issue is [ISSUE.md](ISSUE.md) ([#281](https://github.com/63klabs/cache-data/issues/281)).

Each `cache-read`, `cache-write` and `endpoint-request` subsegment is created by the X-Ray SDK's `captureAsyncFunc()`. That function runs the operation in its own `cls-hooked` context, so the subsegment is current only for work started inside the operation. The change has four parts:

- **Operation method.** `captureOperation(name, fn)` is added to `NoOpTracingProvider`, `RawXRayProvider` and `PowertoolsTracerProvider`. The Raw and Powertools versions share one module-private function, `captureInSubsegment()`, which runs `fn` at most once, passes it the subsegment or `null`, and closes the subsegment after `fn` settles.
- **Call-site helper.** A module function, `runTracedOperation(provider, name, fn)`, is exported from `TracingProvider.js` for internal use. It runs `fn` once through `provider.captureOperation()`, or directly when there is no provider or the provider call fails before `fn` starts.
- **Call sites.** `CacheData.read()`, `CacheData.write()` and `Endpoint.send()` move their existing bodies into a callback passed to `runTracedOperation()`. The open, close and `setSegment()` paths leave the call sites.
- **Retained methods.** `openSubsegment()` and `closeSubsegment()` stay on all three providers. The Powertools versions stop calling `setSegment()`.

No public export, type declaration, environment variable, dependency or user documentation page changes.

## Design goals

1. Overlapping operations each get a subsegment whose parent is the segment that was current when the operation started, and AWS SDK and HTTP subsegments created inside an operation are its descendants (Requirement 7).
2. cache-data never writes the shared current segment. After any operation, the caller sees the segment it had before (Requirements 2.6, 7.3, 8).
3. A tracing failure cannot run an operation twice, skip it, or change its result or error (Requirement 3).
4. The cache and endpoint bodies, their metrics and their logging are unchanged (Requirement 6).
5. The fix is shown with the real `aws-xray-sdk-core` and `@aws-lambda-powertools/tracer`, by tests that fail on the Current implementation (Requirement 9).

## Version check

Requirement 1 is a procedure. The first task of `tasks.md` runs it and stops on any failure.

1. Read `version` from `package.json`. Continue only if it is `1.4.2`.
2. Run the lookup of `.kiro/steering/changelog-convention-package.md` on `CHANGELOG.md`, read-only. Stop and ask the user if `## v1.4.2` has a date, if there is more than one `(unreleased)` heading, or if an `(unreleased)` version differs from `package.json`. While this design was written, `package.json` was `1.4.2` and the only open heading was `## v1.4.2 (unreleased)`.
3. The spec directory stays `1-4-2-powertools-tracer-concurrent-cache-and-endpoint` (Requirement 1.2).

The change is PATCH-class under AGENTS.md 2.2. The providers are `@private`, live under `src/lib/utils/`, and are not exported from `src/index.js` or `src/lib/tools/index.js` (Requirement 1.3, [Backwards compatibility](#backwards-compatibility)).

## Findings

These come from reading the code and the installed packages (`aws-xray-sdk-core` 3.12.0, `@aws-lambda-powertools/tracer` 2.36.0, `fast-check` 4.10.2) on `dev` at `97addac`, and from one probe. Each finding names how the design uses it.

- **F1. What `captureAsyncFunc(name, fcn)` does** (`aws-xray-sdk-core/dist/lib/capture.js:45-61`, `:87-104`). With no current segment it logs through the SDK logger and returns `fcn()`, called with no argument. Otherwise it adds a subsegment to the current segment and, in automatic mode, calls `fcn(subsegment)` inside `session.run()` after `setSegment(subsegment)` on the new context. It returns what `fcn` returns. It does not close the subsegment when the returned promise settles. If `fcn` throws synchronously, it closes the subsegment with the error and rethrows. The Operation method therefore closes the subsegment itself, and never lets the callback throw synchronously into the SDK (see `createOnceRunner()`).
- **F2. The Powertools path uses the same SDK.** `ProviderService.captureAsyncFunc(name, fcn, _parent)` calls the SDK's `captureAsyncFunc(name, fcn)` and ignores the parent argument (`ProviderService.js:78-79`). Only one copy of `aws-xray-sdk-core` is installed (`find node_modules -name aws-xray-sdk-core`). The probe confirmed `tracer.provider.getNamespace() === AWSXRay.getNamespace()`. The concurrency tests assert this as a premise.
- **F3. When the Powertools Tracer traces** (`Tracer.js:172-185`, `:800-815`). `isTracingEnabled()` is `true` only when `AWS_EXECUTION_ENV` is non-empty, it is not the Amplify mock, `AWS_SAM_LOCAL` is unset and `POWERTOOLS_TRACE_ENABLED` is not `false`. A tracing-enabled Tracer patches `http`, `https` and `fetch` globally at construction unless `POWERTOOLS_TRACER_CAPTURE_HTTPS_REQUESTS` is `false`. A tracing-disabled Tracer sets the SDK's context-missing strategy to a no-op for the whole module registry. The tests set `POWERTOOLS_TRACER_CAPTURE_HTTPS_REQUESTS=false`, so no test patches the HTTP modules of its Jest worker.
- **F4. When segments are sent to a daemon.** `Segment.flush()` and `Subsegment.flush()` call `SegmentEmitter.send()`. A segment flushes when it closes with no open children, or when its last open child closes after it closed (`segment.js:300-334`). A subsegment streams only when the root's open count exceeds the streaming threshold, 100 by default (`subsegment.js:236-251`, `segment_utils.js:4`). The tests never close their root segment, keep fewer than 100 subsegments open, and replace `SegmentEmitter.send` with a no-op spy that must have no calls (Requirement 9.3).
- **F5. Probe of this design.** A Node script loaded the installed libraries, replaced `SegmentEmitter.send` with a counter, set `AWS_EXECUTION_ENV`, and ran two operations under `Promise.all` inside a `## handler` subsegment, released by promises in either order. It used the `captureInSubsegment()` shape below with each provider's capture function. Results: for both providers and both orders, each operation's parent was `## handler`, a subsegment created inside each operation had that operation as parent, the current segment afterwards was `## handler`, both subsegments were closed, and no segment was sent. With no current segment, the callback received `null`. The script ran in a temporary directory, which was deleted.
- **F6. No call-site body rejects in practice.** The `read()` and `write()` bodies catch everything inside their `try`, and their `finally` blocks guard metrics. `S3Cache.write()` and `DynamoDbCache.write()` resolve `false` on error (`dao-cache.js:260-285`, `:440-462`), so `await Promise.all(taskList)` does not reject. `Endpoint._call()` turns a transport throw into a 500 response. So `runTracedOperation()` normally always resolves. It still passes a rejection through unchanged, which keeps today's behavior if a body ever throws.
- **F7. `TracingProvider.js` is already loaded in every process.** `src/lib/tools/index.js:39` requires `PowertoolsInit.js` at load, which requires `TracingProvider.js` at its top (`PowertoolsInit.js:35`). `TracingProvider.js` requires only `XRayUnavailableWarning.js`, which requires nothing. A top-level `require("./utils/TracingProvider.js")` in `dao-cache.js` and `dao-endpoint.js` therefore loads no new module and cannot form a require cycle. No module-load test checks for `TracingProvider.js`; `aws-classes-child.cjs` and `powertools-load-child.cjs` check only `node_modules` packages.
- **F8. Lint baseline.** On `97addac`, `npx eslint` on the three files reports 27 errors: `dao-cache.js` 20 (`no-async-promise-executor` 11, `no-undef` 5, `no-useless-assignment` 2, `no-case-declarations` 1, `no-unused-vars` 1), `dao-endpoint.js` 2 (`no-unused-vars` at the JSON-parse `catch (error)`, `no-useless-assignment`), and `TracingProvider.js` 5 (`no-unused-vars` on the last parameter of three NoOp methods and one `catch (error)`). `no-unused-vars` uses the default `args: "after-used"`, so `captureOperation(_name, fn)` on the NoOp provider adds no finding, because `fn` is used. The design keeps both `new Promise(async (resolve) => …)` executors and the JSON-parse `catch (error)`, so the counts per rule and file stay the same. Line numbers will move.
- **F9. Tests reach the providers' libraries through one registry.** In a Jest test file, `await import("aws-xray-sdk-core")` returns the CommonJS exports object that `RawXRayProvider` gets from `require()`, and `provider.instance` returns the real Tracer. Spies on `AWSXRay.captureAsyncFunc` and on `provider.instance.provider.captureAsyncFunc` therefore reach the providers without module mocks. Each unit test asserts that its spy was called, so a registry change cannot make it pass vacuously.
- **F10. Existing tests do not assert `setSegment()`.** No test under `test/` references `setSegment` except `mock-powertools.mjs` and `helpers-tests.jest.mjs`, which only check that the mock defines it. The only test that installs a provider with open and close methods and runs a call site is the fake provider in `endpoint-coldstart-integration-tests.jest.mjs:143-156`. `aws-classes-child.cjs:397` installs a provider with only `instrumentClient()` and runs no cache or endpoint operation.
- **F11. The docs page needs no change** (Requirement 11.3). `docs/features/tools/powertools-integration.md:326-331` says the three subsegments wrap the cache lookups and HTTP requests, which both providers do after this change.

## Architecture

```mermaid
sequenceDiagram
	participant C as Call site<br/>(CacheData.read / write, Endpoint.send)
	participant H as runTracedOperation()
	participant P as provider.captureOperation()
	participant S as captureAsyncFunc()<br/>(aws-xray-sdk-core)
	participant B as Operation body<br/>(existing code)
	C->>C: provider = getActiveTracingProvider() (in try/catch)
	C->>H: runTracedOperation(provider, "cache-read", body)
	alt provider is null, or provider call fails before body starts
		H->>B: body(null), once
	else provider present
		H->>P: captureOperation("cache-read", runOnce)
		alt tracing on, library loaded
			P->>S: captureAsyncFunc("cache-read", callback)
			S->>S: parent = current segment; subsegment = parent.addNewSubsegment()
			S->>B: session.run: setSegment(subsegment) on a NEW context; body(subsegment)
			Note over B: DynamoDB, S3 and HTTP calls made by the body<br/>attach to subsegment
			B-->>P: body's promise settles
			P->>P: subsegment.close() (warn on failure)
		else tracing off, no library, or library throws before start
			P->>B: body(null), once
		end
		P-->>H: same value or same error
	end
	H-->>C: same value or same error
	Note over C: The caller's context was never written,<br/>so its current segment is unchanged
```

### Trace shape

Two cache reads, A and B, overlap inside the application's `## handler` subsegment. "SDK parent" is where an instrumented DynamoDB call made by that read appears.

| Provider | Version | A parent | B parent | A's SDK parent | B's SDK parent | Current segment after |
|----------|---------|----------|----------|----------------|----------------|-----------------------|
| Powertools Tracer | v1.4.1, A finishes first | `## handler` | `A` | `B` | `## handler` | `A`, closed |
| Powertools Tracer | v1.4.2, either order | `## handler` | `## handler` | `A` | `B` | `## handler` |
| Raw X-Ray | v1.4.1 | `## handler` | `## handler` | `## handler` | `## handler` | `## handler` |
| Raw X-Ray | v1.4.2 | `## handler` | `## handler` | `A` | `B` | `## handler` |
| Not opted in, or NoOp | both | no subsegment | no subsegment | `## handler` | `## handler` | `## handler` |

Sequential operations on the Powertools path look the same as in v1.4.1. The number of subsegments does not change on either path.

## Components and interfaces

Code sketches follow the repository style: tabs, double quotes and semicolons. They show structure. Comments and JSDoc in the final code follow `documentation-standards-jsdoc.md`. Line numbers refer to `dev` at `97addac`.

### `src/lib/utils/TracingProvider.js` (changed, internal)

#### Module-private `createOnceRunner(fn)`

Wraps the Operation callback so that it starts at most once, and so that a synchronous throw becomes a rejection (Requirements 3.1, 3.3, 3.4).

```javascript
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
```

`outcome` is a local of one call, so no subsegment, callback or result is kept in a module variable or a provider field (SEC-REQ-7.1-SEM-488-1).

#### Module-private `captureInSubsegment(label, fn, startCapture)`

The shared body of the Raw and Powertools Operation methods (Requirements 2.2 to 2.7, 3.1 to 3.4, 4, 5).

```javascript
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
```

How this meets the requirements:

| Situation | Result | Requirement |
|-----------|--------|-------------|
| Capture function supplies a subsegment | `fn(subsegment)` runs inside the SDK's new context. The method waits for `fn`, closes the subsegment, and returns `fn`'s value or rejects with `fn`'s error | 2.2 to 2.4, 3.4, 4.1, 4.2, 5.1, 5.2, 7.2 |
| No current segment | The SDK calls the callback with no argument, so `fn(null)` runs once. No warning is added | 2.3, 4.5 |
| `startCapture` returns without calling the Capture function (tracing off, no Tracer, no SDK) | `run(null)` starts `fn(null)` once. No warning | 4.4, 5.4 |
| The library throws before the callback | One warning. `run(null)` starts `fn(null)` once | 3.2 |
| The library throws after the callback started | One warning. `run(null)` returns the started promise, so `fn` does not run again | 3.3 |
| `subsegment.close()` throws | One warning. `finally` does not return or throw, so `fn`'s value or error reaches the caller unchanged | 2.5 |
| A library calls the callback twice | `fn` runs once. The first subsegment is kept and closed | 3.1 |

Why the first `catch` only sees library errors: `run` never throws synchronously, because `createOnceRunner()` turns a synchronous throw into a rejection. The callback's other statement cannot throw. So any error in that `catch` came from `startCapture`, which means `isTracingEnabled()` or the Capture function. The warning prints only `error.message` (SEC-REQ-2.5-SEM-532-1). The method adds no annotation or metadata (SEC-BASELINE-1). It never calls `setSegment()` (Requirements 4.3, 5.3).

Current segment after the call (Requirement 2.6): the method writes no context itself. The SDK writes the subsegment only into the new context that `session.run()` creates. `await run(null)` resumes in the caller's context. The fallback paths write nothing.

Log lines (Requirement 2.7):

| Situation | v1.4.1 output | v1.4.2 output |
|-----------|---------------|---------------|
| Success, tracing on | none | none |
| Powertools, tracing on, no current segment | SDK context-missing line, Powertools "Failed to get the current sub/segment" warning, `[WARN] PowertoolsTracerProvider.openSubsegment failed: …` | SDK context-missing line only. The SDK's `Failed to capture async function` goes to the SDK logger at `warn`, below its default `error` level |
| Raw, no current segment | SDK context-missing line | SDK context-missing line |
| Tracing off | none | none |
| Tracer or SDK not loaded | `[WARN] <Provider>.openSubsegment failed: …` | none |
| Library throws | `[WARN] <Provider>.openSubsegment failed: …` or `.closeSubsegment failed: …` | `[WARN] <Provider>.captureOperation failed: …` |

Each v1.4.2 line has a v1.4.1 line for the same situation. The label changes from the Retained method name to `captureOperation`, as the `[WARN] <Provider>.<method> failed:` pattern requires (Requirements 2.5, 3.2).

#### `NoOpTracingProvider.captureOperation(_name, fn)`

```javascript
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
```

#### `RawXRayProvider.captureOperation(name, fn)`

```javascript
async captureOperation(name, fn) {
	return captureInSubsegment("RawXRayProvider.captureOperation", fn, (callback) => {
		if (this.#xray !== null) {
			this.#xray.captureAsyncFunc(name, callback);
		}
	});
}
```

The method never throws an error of its own (Requirement 5.5). It rejects only with `fn`'s error.

#### `PowertoolsTracerProvider.captureOperation(name, fn)`

```javascript
async captureOperation(name, fn) {
	return captureInSubsegment("PowertoolsTracerProvider.captureOperation", fn, (callback) => {
		if (this.#tracer !== null && this.#tracer.isTracingEnabled()) {
			this.#tracer.provider.captureAsyncFunc(name, callback);
		}
	});
}
```

The `isTracingEnabled()` check is needed because `tracer.provider.captureAsyncFunc()` does not check it (PLAN.md Section 3). Powertools' own `captureLambdaHandler` makes the same check (`Tracer.js:386-388`).

The JSDoc of the Raw and Powertools methods has a description, `@private`, `@param {string} name`, `@param {function((Object|null)): *} fn`, `@returns {Promise<*>}` and an `@example` that adds a subsegment-scoped operation (Requirements 2.1, 11.6). It states that the subsegment is current only for work started inside `fn`, that `fn` runs exactly once, and that `fn` records its own errors with `addError()`.

#### Retained methods (Requirement 8)

Signatures and the never-throw contract are unchanged (Requirement 8.1).

```javascript
// PowertoolsTracerProvider
openSubsegment(name) {
	try {
		const segment = this.#tracer.getSegment();
		return segment.addNewSubsegment(name);
	} catch (error) {
		console.warn(`[WARN] PowertoolsTracerProvider.openSubsegment failed: ${error.message}`);
		return null;
	}
}

closeSubsegment(subsegment) {
	try {
		if (subsegment) {
			subsegment.close();
		}
	} catch (error) {
		console.warn(`[WARN] PowertoolsTracerProvider.closeSubsegment failed: ${error.message}`);
	}
}
```

The Raw and NoOp versions do not change in code. The JSDoc of both Retained methods on all three providers gets this text (Requirement 8.5):

> Does not make the subsegment current, so AWS SDK and HTTP subsegments created while it is open are not placed inside it. Use `captureOperation()` to run an operation inside a subsegment.

The `closeSubsegment()` description of the Powertools provider loses "and restore the parent segment". The warning lines are unchanged (Requirement 8.4).

#### Module function `runTracedOperation(provider, name, fn)`

The one function the call sites use (Requirements 3.5, 3.6, 6.1, 6.5).

```javascript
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
```

When the provider resolves or rejects after `fn` started, `run(null)` returns `fn`'s own promise, so a provider can never replace `fn`'s value or error. When `provider.captureOperation` is missing or throws before calling `run`, `run(null)` starts `fn` once. The `await` waits for the provider to close the subsegment, so the call site resolves after the close, as it does today.

`module.exports` becomes `{ NoOpTracingProvider, RawXRayProvider, PowertoolsTracerProvider, runTracedOperation, TestHarness }`. `TestHarness.getInternals()` also returns `createOnceRunner` and `captureInSubsegment`, so tests can reach them, and its `@returns` type lists them. The module JSDoc at the top of the file adds one paragraph describing `captureOperation()` and `runTracedOperation()`.

### `src/lib/dao-cache.js` (changed, no API change)

A top-level `const { runTracedOperation } = require("./utils/TracingProvider.js");` is added after the `TimeUtils` require (F7).

`CacheData.read()` (`:783-851`):

```javascript
static async read(idHash, syncedLater) {
	return new Promise(async (resolve) => {
		let cache = this.format(syncedLater);
		const startTime = Date.now();
		let provider = null;
		try {
			provider = _getPowertoolsInit().getActiveTracingProvider();
		} catch {
			// Instrumentation errors never interrupt cache operations
		}
		await runTracedOperation(provider, "cache-read", async (subsegment) => {
			try {
				const result = await DynamoDbCache.read(idHash);
				// ... existing body from :803-815, unchanged ...
			} catch (error) {
				// Record error on subsegment if available
				try {
					if (provider && subsegment) {
						provider.addError(error, subsegment);
					}
				} catch {
					// Instrumentation errors never interrupt cache operations
				}
				tools.DebugAndLog.error(`CacheData.read(${idHash}) failed ${error?.message || 'Unknown error'}`, error?.stack);
			} finally {
				// ... existing metrics block from :829-842, unchanged ...
			}
		});
		resolve(cache);
	});
};
```

`CacheData.write()` (`:893-1033`) has the same shape with `"cache-write"`. `cacheData` and `taskList` stay where they are. The callback holds the existing `try` body (`:914-999`), the `catch` (`:1000-1011`) and the `finally` up to the write-latency metric (`:1012-1023`), including `await Promise.all(taskList)`. `resolve(cacheData)` runs after `runTracedOperation()` returns.

Both methods keep their outer `new Promise(async (resolve) => …)`, so the resolved value, the timing of `resolve` relative to the close, and the lint counts stay the same (F8).

### `src/lib/dao-endpoint.js` (changed, no API change)

The same `require` is added after the `ApiRequest` require.

```javascript
async send() {
	if (this.response === null) {
		const startTime = Date.now();
		let provider = null;
		try {
			provider = _getPowertoolsInit().getActiveTracingProvider();
		} catch {
			// Instrumentation errors never interrupt endpoint operations
		}
		await runTracedOperation(provider, "endpoint-request", async (subsegment) => {
			// send the call
			try {
				DebugAndLog.debug("Sending call", this.request);
				this.response = await this._call();
				// ... existing JSON parse block from :313-326, unchanged ...
			} catch (error) {
				// Record error on subsegment if available
				try {
					if (provider && subsegment) {
						provider.addError(error, subsegment);
					}
				} catch {
					// Instrumentation errors never interrupt endpoint operations
				}
				// ... existing EndpointError metric and DebugAndLog.error from :339-350, unchanged ...
			} finally {
				// ... existing latency metric block from :352-363, unchanged ...
			}
		});
	}
	return this.response;
}
```

The arrow function keeps `this` as the `Endpoint` instance, so subclasses that override `_call()` run inside the operation and their HTTP calls nest under `endpoint-request`.

### What stays the same at the call sites (Requirement 6)

| Item | How it is kept |
|------|----------------|
| Return and resolved values | `cache`, `cacheData` and `this.response` are set by the body as today and returned or resolved after `runTracedOperation()` |
| `startTime` | Taken at the same point, before the lookup. `durationMs` is still computed in the body's `finally`, before the close, as today |
| Metric names, dimensions and calls | The metrics blocks move inside the callback unchanged |
| `DebugAndLog` calls | Unchanged text, order and arguments |
| Error recording | `addError(error, subsegment)` with the subsegment the callback received, in the same `catch`, guarded by `provider && subsegment` and a `try { … } catch { }` (Requirement 6.4) |
| Instrumentation guards | The lookup, `addError` and the provider call are each inside a `try { … } catch { }`. The last one is inside `runTracedOperation()` (Requirement 6.5) |
| Subsegment names | String literals `"cache-read"`, `"cache-write"`, `"endpoint-request"` (Requirements 6.2, SEC-REQ-6.2-SEM-532-1) |
| Retained methods and `setSegment()` | Not called at the call sites (Requirement 6.3) |

`addError` now uses the provider found at the start of the operation instead of a second lookup. `powertoolsState.tracer.instance` is set once by `initTracer()`, so both lookups return the same object in practice.

### Files not changed

`src/index.js`, `src/lib/tools/index.js`, `src/lib/tools/PowertoolsInit.js`, `src/lib/tools/AWS.classes.js`, `src/lib/tools/ApiRequest.class.js`, everything under `types/`, `docs/features/tools/powertools-integration.md`, `package.json` (Requirements 11.1 to 11.4). The working tree holds an uncommitted change to `AWS.classes.js` from `1-4-2-remove-the-unused-capturehttp-function-and-xrayon`. This spec does not edit or commit it.

## Data models

### Outcomes of `captureOperation()`

"Calls" counts calls of `fn`. "Arg" is what `fn` receives. "Close" counts `subsegment.close()` calls.

| Case | NoOp | Raw | Powertools | Calls | Arg | Close | Warning lines |
|------|------|-----|------------|-------|-----|-------|---------------|
| Success | yes | yes | yes | 1 | subsegment (Raw, Powertools), `null` (NoOp) | 1 (Raw, Powertools) | 0 |
| `fn` rejects or throws synchronously | yes | yes | yes | 1 | as above | 1 | 0 |
| Library throws before start | n/a | yes | yes | 1 | `null` | 0 | 1 |
| Library throws after start | n/a | yes | yes | 1 | subsegment | 1 | 1 |
| No current segment | n/a | yes | yes | 1 | `null` | 0 | 0 |
| Tracing off | n/a | n/a | yes | 1 | `null` | 0 | 0 |
| Tracer or SDK not loaded | n/a | yes | yes | 1 | `null` | 0 | 0 |
| Close throws | n/a | yes | yes | 1 | subsegment | 1 | 1 |

"n/a" marks cases that cannot happen for that provider. The NoOp provider calls no tracing library. `aws-xray-sdk-core` 3.12.0 has no tracing-enabled switch (`grep -rn isSDKEnabled` finds nothing), so the Raw provider's only way to not trace is "SDK not loaded", which is tested.

## Error handling

| Failure | Handler | Output | Result |
|---------|---------|--------|--------|
| `getActiveTracingProvider()` throws | Call-site `try { … } catch { }` | none | `provider` stays `null`; body runs once with `null` (Requirement 3.6) |
| `provider.captureOperation` missing or throws before `fn` starts | `runTracedOperation()` `catch` | none | Body runs once with `null` |
| `isTracingEnabled()` or `captureAsyncFunc()` throws | `captureInSubsegment()` first `catch` | `[WARN] <Provider>.captureOperation failed: <message>` | Body runs once; with `null` if it had not started |
| `subsegment.close()` throws | `captureInSubsegment()` `finally` | Same warning | Value or error unchanged |
| `addError()` throws | Call-site `try { … } catch { }` | none (provider's own `addError` warns as today) | Body continues |
| Body rejects (not expected, F6) | none | none | Same error reaches the caller, as in v1.4.1 |
| Library creates a subsegment, then throws before calling the callback | SDK's own `catch` closes it (`capture.js:56-60`) | Same warning | Body runs once with `null` |

No handler logs the callback's result, the callback's error or the subsegment (SEC-REQ-2.5-SEM-532-1). The call-site guards write nothing, as today.

## Correctness properties

Properties 1 to 3 restate Requirement 7, criteria 1 to 3. Property 4 restates Requirement 3. They live in `test/powertools/property/capture-operation-property-tests.jest.mjs` (test file C). Properties 1 to 3 run with the real libraries.

All `fc.assert` calls use the default `numRuns` (100), pass no `seed` option, and use no `Math.random()` (Requirement 9.6). No generator is filtered. Generated values decide only the operation names, the operation count and the completion order. The expected parent is the root object that the test creates before any operation starts, and it is compared by identity, so no expectation is computed from the provider's own parent lookup (Requirement 9.7).

### Generators

```javascript
const providerKind = fc.constantFrom("powertools", "raw");
const operationName = fc.constantFrom("cache-read", "cache-write", "endpoint-request");
// 2 to 6 overlapping operations and a completion order that is a permutation of their indexes
const overlapPlan = fc.array(operationName, { minLength: 2, maxLength: 6 }).chain((names) =>
	fc.record({
		names: fc.constant(names),
		completionOrder: fc.shuffledSubarray([...names.keys()], { minLength: names.length, maxLength: names.length })
	})
);
```

The overlap harness (see [Test helper](#test-helper-testpowertoolshelpersoverlap-harnessmjs)) starts every operation, waits until every callback has created its first inner subsegment and is waiting on its gate, then releases the gates one at a time in `completionOrder`, awaiting each operation before releasing the next. Every run therefore has all operations open at once, and completes them in exactly the generated order. Timing comes only from promises.

### Property 1: Parent

For every `providerKind` and `overlapPlan`, each operation's subsegment has `parent === root`, its name is the generated name, and `root.subsegments` holds exactly the generated number of operation subsegments, in start order.

### Property 2: Current segment restored

For every `providerKind` and `overlapPlan`, the current segment read in the test's context after all operations settle is `root`, and every operation subsegment is closed (`isClosed()` is `true`).

### Property 3: Work inside an operation nests under it

For every `providerKind` and `overlapPlan`, each inner subsegment, one created before the gate and one after it from the current segment inside the callback, has the operation's own subsegment as parent. This models an instrumented AWS SDK or HTTP call (Requirement 7.2).

### Property 4: Exactly once

With mocked capture functions, for every provider in `{ noop, raw, powertools }`, every fault in `{ none, throwBeforeStart, throwAfterStart, noParent, tracingOff, notLoaded, closeThrows, callbackTwice }` that applies to the provider (see [Outcomes](#outcomes-of-captureoperation)), and every callback outcome in `{ resolve, reject, throwSync }`:

- `fn` is called exactly once.
- The method resolves to the same value, or rejects with the same error object (`toBe`).
- `fn` receives a non-null subsegment only when the capture function supplied one, and `null` otherwise.
- `close` is called once when a subsegment was supplied, and never otherwise.
- The number of `[WARN] <Provider>.captureOperation failed:` lines is 1 for `throwBeforeStart`, `throwAfterStart` and `closeThrows`, and 0 otherwise.

The faults that do not apply to a provider are removed by mapping the generated tuple to the provider's applicable list, not by filtering.

## Testing strategy

### Common rules

All files are Jest `*.jest.mjs` files under `test/powertools/`, named `*-tests.jest.mjs` (Requirement 9.8), and follow `test-execution-monitoring.md`. No test spawns a child process or runs `npm test`.

- Every file saves `process.env` with `saveEnv()` from `test/powertools/helpers/env-helper.mjs`, passing the Powertools list plus `AWS_EXECUTION_ENV`, `AWS_SAM_LOCAL`, `POWERTOOLS_TRACE_ENABLED`, `POWERTOOLS_TRACER_CAPTURE_HTTPS_REQUESTS` and `AWS_XRAY_CONTEXT_MISSING`, and restores it with `restoreEnv()` in `afterEach`. `afterEach` also calls `jest.restoreAllMocks()` (Requirements 9.2, 10.7).
- Files that use the real Tracer set `AWS_EXECUTION_ENV=AWS_Lambda_nodejs20.x` and `POWERTOOLS_TRACER_CAPTURE_HTTPS_REQUESTS=false`, delete `AWS_SAM_LOCAL`, `POWERTOOLS_TRACE_ENABLED` and `AWS_LAMBDA_MAX_CONCURRENCY`, and construct the provider inside the test after setting them (F3). A premise test asserts `provider.instance.isTracingEnabled() === true`.
- Files that use the real SDK replace `SegmentEmitter.send` (imported from `aws-xray-sdk-core/dist/lib/segment_emitter.js`) with a no-op spy in `beforeEach` and assert in `afterEach` that it has no calls. Root segments are never closed (F4, Requirement 9.3).
- `console.warn`, `console.error`, `console.info`, `console.log` and `console.debug` are spied with no-op implementations, so tests can assert exact warning lines and the SDK's context-missing line is silent.

### Test helper: `test/powertools/helpers/overlap-harness.mjs`

A new test-only module, used by files B, C and D. It has full JSDoc with `@private`.

- `deferred()` returns `{ promise, resolve, reject }`.
- `withRoot(AWSXRay, fn)` runs `fn(root)` inside `AWSXRay.getNamespace().run()`, after creating `new AWSXRay.Segment("overlap-test")`, setting it current, adding a `## handler` subsegment and setting that current. It returns `fn`'s promise and never closes the segment.
- `currentSegmentReader(kind, provider, AWSXRay)` returns `() => provider.instance.getSegment()` for Powertools and `() => AWSXRay.getSegment()` for Raw.
- `runOverlap({ start, names, completionOrder, readCurrent })` calls `start(name, callback)` for each name in order, where `start` is `provider.captureOperation.bind(provider)` or a call-site wrapper. Each callback records the subsegment it received, adds an inner subsegment from `readCurrent()`, signals that it entered, awaits its gate, adds a second inner subsegment, closes both inner subsegments and returns its index. The harness waits for every entry signal, then releases the gates in `completionOrder`, awaiting each operation in turn. It returns the observations, the results, and `readCurrent()` read after all operations settle.

### Mock Tracer: `test/powertools/helpers/mock-powertools.mjs`

`createMockTracer()` gains one property (Requirement 10.6):

```javascript
provider: {
	captureAsyncFunc: (name, fcn) => fcn(createMockSubsegment(name))
}
```

`createMockSubsegment(name)` is a new local function in the helper that returns the object `getSegment().addNewSubsegment(name)` returns today. `getSegment` now uses it too, so both return the same shape. `captureAsyncFunc` does not use `setSegment`. `setSegment` stays on the mock because `helpers-tests.jest.mjs` checks that it is defined. The JSDoc of `createMockTracer()` mentions `provider.captureAsyncFunc`.

### Existing tests to update (Requirement 10.5)

| File | Change |
|------|--------|
| `test/powertools/integration/endpoint-coldstart-integration-tests.jest.mjs` | The fake provider (`:143-156`) becomes `{ name: "fake", captureOperation: jest.fn(async (_name, fn) => fn({})), openSubsegment: jest.fn(), closeSubsegment: jest.fn(), addError: jest.fn() }`. Per call it asserts `captureOperation` was called once more, with first argument `"endpoint-request"`. It asserts `openSubsegment`, `closeSubsegment` and `addError` were never called. The test title and the file header line become "one `endpoint-request` operation per call" |
| `test/powertools/helpers/mock-powertools.mjs` | As above |
| `test/powertools/unit/tracing-provider-tests.jest.mjs`, `test/powertools/property/error-resilience-property-tests.jest.mjs`, `test/powertools/integration/full-powertools-integration-tests.jest.mjs` | No change expected. Their Retained-method tests check never-throw behavior and `close()` calls, which stay true (F10). If one fails, the task fixes the cause and records it |

All other suites run unchanged.

### New test files

#### A. `test/powertools/unit/capture-operation-unit-tests.jest.mjs`

Requirements 2, 3.1 to 3.4, 3.7, 4, 5, 10.1, 10.2, 10.6, 11.6, SEC-REQ-2.5-SEM-532-1, SEC-REQ-7.1-SEM-488-1, SEC-BASELINE-1.

- One `describe` per provider. The Raw provider uses `jest.spyOn(AWSXRay, "captureAsyncFunc")` on the imported SDK. The Powertools provider uses `jest.spyOn(provider.instance.provider, "captureAsyncFunc")` and `jest.spyOn(provider.instance, "isTracingEnabled")`. Spies supply a mock subsegment with `jest.fn()` for `close`, `addError`, `addAnnotation` and `addMetadata`.
- "Tracer not loaded" uses `jest.doMock("@aws-lambda-powertools/tracer", …)` throwing `MODULE_NOT_FOUND`, then `new PowertoolsTracerProvider()`, with `instance === null` as premise. "SDK not loaded" uses the `blockXRaySdk()` pattern of `tracing-provider-tests.jest.mjs:149-155` and the warning reset of `XRayUnavailableWarning.js`, with `isAvailable === false` as premise.
- Cases, one `it` each, per the [Outcomes](#outcomes-of-captureoperation) table: success, rejection, synchronous throw, library throw before start, library throw after start, no current segment (spy calls `fcn()` with no argument, as `capture.js:48-52` does), tracing off, library not loaded, close failure with a resolved callback, close failure with a rejected callback, callback called twice by the library, and close only after the callback settles (the callback waits on a deferred, and `close` has no calls until it is released). Every case asserts the call count of `fn`, the argument it received, the value or error identity, the `close` count and the exact warning lines (Requirements 10.1, 10.2).
- Every case also asserts that no console argument contains the sentinel strings in the callback's result and error, that no warning line contains them (SEC-REQ-2.5-SEM-532-1), and that `addAnnotation` and `addMetadata` were not called (SEC-BASELINE-1).
- The Powertools cases assert that `provider.instance.setSegment` and `provider.instance.provider.setSegment` are never called (Requirement 4.3). The Raw cases assert the same for `AWSXRay.setSegment` (Requirement 5.3).
- `runTracedOperation()`: `null` and `undefined` provider, a provider without `captureOperation`, a provider whose `captureOperation` throws synchronously, a provider that calls `fn` and then rejects with another error, a provider that never calls `fn`, and a rejecting `fn`. Each asserts one call of `fn`, the value or error identity, and no console output.
- Mock Tracer premise: `new (createMockTracer().Tracer)().provider.captureAsyncFunc("x", fn)` calls `fn` once with an object whose `name` is `"x"` and returns `fn`'s value.
- Source checks on `src/lib/utils/TracingProvider.js` (SEC-REQ-7.1-SEM-488-1, Requirement 11.6): no line at column 0 starts with `let ` or `var `; the only `#` fields are `#xray` and `#tracer`; the text `setSegment(` appears in no code line; the JSDoc of each `captureOperation` has `@private`. A check on `src/index.js` and `src/lib/tools/index.js` asserts neither contains `captureOperation` or `runTracedOperation`.

#### B. `test/powertools/unit/capture-operation-concurrency-tests.jest.mjs`

Requirements 2.6, 7.1 to 7.4, 8.2, 8.3, 8.6, 9.1 to 9.4, 9.8. Real libraries only, no Mock Tracer.

- Premises: Powertools tracing is enabled; `provider.instance.provider.getNamespace() === AWSXRay.getNamespace()` (F2).
- **Defect reproduction.** A test-local function `legacyOpenClose(tracer)` copies the v1.4.1 Powertools `openSubsegment()` and `closeSubsegment()` (with `setSegment()`). Run through `runOverlap()` with A finishing first, it produces B's parent `A` and leaves `A` current. The test asserts those wrong values, which shows the harness detects the defect. It is a fixture, not the code under test.
- **Examples.** `describe.each` over both providers and both completion orders of two operations: each parent is `root`, each inner subsegment's parent is its own operation subsegment, the current segment after is `root`, both subsegments are closed, and the results are `[0, 1]` (Requirement 9.4).
- **Nested start.** An operation started inside another operation's callback has the outer operation's subsegment as parent, and the current segment inside the outer callback is the outer subsegment again after the inner one settles.
- **No current segment with the real SDK.** Outside `withRoot()`, `captureOperation()` passes `null` and returns the value, and no `captureOperation failed` warning is written.
- **Retained methods (Requirement 8.6).** Inside `withRoot()`, for the Powertools provider: after `openSubsegment("retained")` the current segment is `root` and the subsegment's parent is `root`; after `closeSubsegment(sub)` the current segment is `root` and `sub.isClosed()` is `true`. Spies on `provider.instance.setSegment` and `provider.instance.provider.setSegment` have no calls (Requirements 8.2, 8.3). The same open-then-close check runs for the Raw provider.

#### C. `test/powertools/property/capture-operation-property-tests.jest.mjs`

Properties 1 to 4 (Requirements 3.7, 9.5 to 9.7). One `fc.asyncProperty` per property. Properties 1 to 3 construct the provider for each run, inside `withRoot()`. The rules in [Common rules](#common-rules) apply.

#### D. `test/powertools/integration/tracer-concurrency-call-site-integration-tests.jest.mjs`

Requirements 3.5, 3.6, 6.1 to 6.3, 7.5, 10.3, 10.4, 11.5.

- Module set-up follows `test-harness-for-private-classes-and-methods.md`: import `src/lib/tools/index.js` first, then `dao-cache.js`, `dao-endpoint.js`, `ApiRequest.class.js` and `PowertoolsInit.js`, and call `Cache.init()` once at file level with a test table, bucket and key. `powertoolsState` comes from `PowertoolsInit`'s `TestHarness`. Each test sets `powertoolsState.tracer.instance` and restores the original in `afterEach`.
- **Cache reads.** `describe.each` over both providers and both completion orders. `jest.spyOn(tools.AWS, "dynamo", "get")` returns the full mock object. `get` resolves one deferred per call, released in the chosen order, and returns no `Item`. Two `CacheableDataAccess.getData()` calls with different `pathId` values and a resolving mock API function run under `Promise.all` inside `withRoot()`. Assertions: exactly two `cache-read` subsegments, each with `parent === root`; no subsegment named `cache-read`, `cache-write` or `endpoint-request` anywhere under `root` has a parent with one of those names; `readCurrent() === root` afterwards; `get` was called exactly twice (Requirement 10.3).
- **Endpoint requests.** Same structure with `jest.spyOn(ApiRequest.prototype, "send")` returning gated 200 responses, and two `endpoint.send()` calls with different paths. Assertions: exactly two `endpoint-request` subsegments with `parent === root`; `root` current afterwards; `send` called exactly twice; each response is the mocked 200 with its parsed body (Requirement 10.4).
- **Not opted in (Requirements 3.5, 7.5, 11.5).** With `powertoolsState.tracer.instance = null`, the same two cache reads and two endpoint requests create no operation subsegment under `root`, leave `root` current, and call `get` and `send` once per call.
- **NoOp provider.** With a `NoOpTracingProvider`, the result is the same as not opted in.
- **Lookup throws (Requirement 3.6).** `jest.spyOn(PowertoolsInitModule.default, "getActiveTracingProvider")` throws. One `getData()` and one `endpoint.send()` each run their body once and return the same result as with no provider. The spy's call count is at least 1, which shows it reached the call sites.

### Requirement 10.1 coverage

| Case | NoOp | Raw | Powertools |
|------|------|-----|------------|
| Success | A | A, B, C | A, B, C |
| Callback rejection | A | A, C | A, C |
| Library error before start | n/a, no library | A, C | A, C |
| Library error after start | n/a, no library | A, C | A, C |
| No parent segment | n/a, no library | A, B | A, B |
| Tracing disabled | n/a, never traces | covered by "SDK not loaded", the Raw provider's only off state | A, C |
| No Tracer or SDK loaded | n/a, loads nothing | A, C | A, C |
| Close failure | n/a, no subsegment | A, C | A, C |

## Documentation plan

- **JSDoc.** `captureOperation()` on the three providers, `runTracedOperation()`, `createOnceRunner()` and `captureInSubsegment()` get full JSDoc with `@private`, `@param`, `@returns {Promise<*>}` or the runner's function type, and `@example` (Requirements 2.1, 11.6). The Retained methods get the paragraph in [Retained methods](#retained-methods-requirement-8). `TestHarness.getInternals()` updates its `@returns` type. The JSDoc of `CacheData.read()`, `CacheData.write()` and `Endpoint.send()` does not change, because their behavior for callers does not change.
- **User documentation.** None (Requirements 11.3, 11.4, F11).
- **Validation.** `npm test -- test/documentation/` and `node scripts/audit-documentation.mjs` must pass (Requirement 14.2).

## CHANGELOG plan

The Final Task repeats the version lookup of [Version check](#version-check) (Requirement 13.1). It then adds one entry under `### Fixed` in `## v1.4.2 (unreleased)`, directly after the entry that starts `**A 256-character metrics namespace turns metrics off**`, so the Powertools fixes stay together. If `### Fixed` is absent, it creates it after `### Security` and before any later category. It runs `git diff CHANGELOG.md` and changes no other line, no date, no intro and no other section (Requirements 13.2, 13.8).

```markdown
- **Powertools Tracer concurrent cache and endpoint subsegments have the correct parent** - On a function opted in to the Powertools integration with the Powertools Tracer, cache reads, cache writes and endpoint requests that ran at the same time could nest one operation's subsegment inside another's, attach AWS SDK and HTTP subsegments to the wrong operation, and leave a closed subsegment as the current segment. Each concurrent cache read, cache write and endpoint request now gets a subsegment under the segment that was current when it started, with its own AWS SDK and HTTP subsegments inside, and cache-data no longer changes the current segment. With the Raw X-Ray provider, AWS SDK and HTTP subsegments now appear inside `cache-read`, `cache-write` and `endpoint-request` rather than beside them. Affects v1.3.15 through v1.4.1, only for applications that started the Powertools integration themselves. [Spec: 1-4-2-powertools-tracer-concurrent-cache-and-endpoint](.kiro/specs/1-4-2-powertools-tracer-concurrent-cache-and-endpoint/) addresses [#281](https://github.com/63klabs/cache-data/issues/281)
```

The title matches Requirement 13.3. The description covers Requirements 13.4 to 13.6, using the version-range wording of the `ColdStart` entry. The links match Requirement 13.7 and the lowercase `63klabs` form of `bugs.url` in `package.json`.

## Optional test-stage check

`tasks.md` carries one checklist item, placed after the validation tasks and before the Final Task, with this text (Requirement 12):

> **Optional, user-run, does not block the v1.4.2 release.** In a test-stage function with Active tracing, `@aws-lambda-powertools/tracer` installed and `CACHE_DATA_POWERTOOLS=true`, run two `CacheableDataAccess.getData()` calls under `Promise.all` in one invocation. In the X-Ray trace, record the parent of each `cache-read` subsegment and where each one's DynamoDB subsegments appear. Expected: both `cache-read` subsegments under the handler segment, each with its own DynamoDB subsegment inside. The automated tests in `test/powertools/` are the release gate. Result: _(filled in by the user)_

The agent does not mark this item complete, does not run it against live AWS infrastructure, and does not fill in the result (Requirement 12.4). Lambda Managed Instances is out of scope (D4).

## Backwards compatibility

- **Public API.** No change to `module.exports` of `src/index.js` or `src/lib/tools/index.js`, or to `types/` (Requirement 11.1). The new method and helper are reached only inside the package.
- **Internal interface.** `TracingProvider.js` gains one method per provider and one module export. `openSubsegment()` and `closeSubsegment()` keep their signatures and never-throw contract. The Powertools `closeSubsegment()` no longer sets the current segment back to the parent, which no caller relied on after this change.
- **Behavior for callers.** `CacheData.read()`, `CacheData.write()` and `Endpoint.send()` return, resolve, log and record metrics as before (Requirement 6.6).
- **Trace shape.** Changes only on opted-in functions, as described in [Trace shape](#trace-shape) and the CHANGELOG entry.
- **Not opted in.** `getActiveTracingProvider()` returns `null`, so `runTracedOperation()` runs the body once with `null`. No subsegment is created and no context is written, as in v1.4.1 (Requirements 7.5, 11.5).

## Files changed

| File | Change |
|------|--------|
| `src/lib/utils/TracingProvider.js` | `createOnceRunner()`, `captureInSubsegment()`, `captureOperation()` on three providers, `runTracedOperation()` export, Powertools Retained methods without `setSegment()`, Retained-method JSDoc, module JSDoc, `TestHarness` |
| `src/lib/dao-cache.js` | `require` of `runTracedOperation`; `CacheData.read()` and `CacheData.write()` bodies moved into callbacks |
| `src/lib/dao-endpoint.js` | `require` of `runTracedOperation`; `Endpoint.send()` body moved into a callback |
| `test/powertools/helpers/mock-powertools.mjs` | `provider.captureAsyncFunc`, `createMockSubsegment()` |
| `test/powertools/helpers/overlap-harness.mjs` | New |
| `test/powertools/integration/endpoint-coldstart-integration-tests.jest.mjs` | Fake provider uses `captureOperation` |
| `test/powertools/unit/capture-operation-unit-tests.jest.mjs` | New (A) |
| `test/powertools/unit/capture-operation-concurrency-tests.jest.mjs` | New (B) |
| `test/powertools/property/capture-operation-property-tests.jest.mjs` | New (C) |
| `test/powertools/integration/tracer-concurrency-call-site-integration-tests.jest.mjs` | New (D) |
| `CHANGELOG.md` | One `Fixed` entry, in the Final Task |
| `.kiro/specs/1-4-2-powertools-tracer-concurrent-cache-and-endpoint/tasks.md` | Created from this design, with the optional test-stage item |

## Validation plan

Before the first source edit, record the lint baseline per file and rule (F8). After implementation, in this order (Requirement 14):

```bash
# Check for leftover test processes first
ps aux | grep -E "jest" | grep -v grep || echo "no jest processes"

timeout 600s npm test -- test/powertools/
timeout 600s npm test -- test/documentation/
node scripts/audit-documentation.mjs
npx eslint src/lib/utils/TracingProvider.js src/lib/dao-cache.js src/lib/dao-endpoint.js
timeout 1200s npm test

# Confirm no Jest process remains
ps aux | grep -E "jest" | grep -v grep || echo "no jest processes"
```

- ESLint passes when the counts per file and rule equal the baseline: 27 errors, 0 warnings. A new finding is fixed in the new code. None of the 27 baseline findings is fixed in this change (Requirement 14.3).
- If a check fails, the task finds the cause and fixes the code or the test, or reports to the user. No test or lint rule is skipped, disabled or weakened (Requirement 14.6).
- If `npm test` fails, the task checks whether the same failure happens on the unmodified Current implementation by running the failing file with the spec's changes stashed. A pre-existing failure is reported to the user under `test-requirements.md` and not committed around (Requirement 14.7).
- The commit stages only the files in [Files changed](#files-changed), so the unrelated `AWS.classes.js` change is not included.

## Traceability

| Requirement | Design section | Tests |
|-------------|----------------|-------|
| 1.1 to 1.3 | Version check, Backwards compatibility | First and Final Tasks |
| 2.1 to 2.7, 2.5.1 | `captureInSubsegment()`, `NoOpTracingProvider.captureOperation`, Log lines table | A, B |
| 3.1 to 3.4, 3.7 | `createOnceRunner()`, `captureInSubsegment()`, Outcomes | A, C (Property 4) |
| 3.5, 3.6 | `runTracedOperation()`, call sites | A, D |
| 4.1 to 4.5 | `PowertoolsTracerProvider.captureOperation` | A, B |
| 5.1 to 5.5 | `RawXRayProvider.captureOperation` | A, B |
| 6.1 to 6.7, 6.2.1 | Call sites, What stays the same | D, existing cache, endpoint and Powertools suites |
| 7.1 to 7.4 | Architecture, F1, F5 | B, C (Properties 1 to 3), D |
| 7.1.1 | `createOnceRunner()` | A (source checks) |
| 7.5 | Backwards compatibility | D |
| 8.1 to 8.6 | Retained methods | B, existing Retained-method tests |
| 9.1 to 9.8 | Correctness properties, Testing strategy | B, C |
| 10.1 to 10.7 | Testing strategy, Requirement 10.1 coverage | A, D, updated existing tests |
| 11.1 to 11.6 | Files not changed, Documentation plan | A (source checks), `test/documentation/` |
| 12.1 to 12.4 | Optional test-stage check | `tasks.md` |
| 13.1 to 13.8 | CHANGELOG plan | Final Task |
| 14.1 to 14.7 | Validation plan | All |
| SEC-BASELINE-1 | `captureInSubsegment()` | A |

## Open questions

None. The design adds two names that requirements.md leaves to it: the Operation method is `captureOperation(name, fn)`, and the call-site helper is `runTracedOperation(provider, name, fn)`.
