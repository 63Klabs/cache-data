# Design Document

## Overview

This design covers the requirements in [requirements.md](requirements.md). Decisions D1 to D7, gaps G1 to G6 and runtime checks V1 and V2 are in [PLAN.md](PLAN.md), which is locked. The issue is [ISSUE.md](ISSUE.md) ([#282](https://github.com/63klabs/cache-data/issues/282)). The live-function checks go in [VERIFICATION.md](VERIFICATION.md), which a task creates from the structure in [VERIFICATION.md structure](#verificationmd-structure).

The change has four parts:

- **`MetricsHelper` holds one Powertools `Metrics` instance per `operation` value.** Each instance is created with `defaultDimensions: { operation }`, so `operation` survives every publish, including the publish Powertools makes on its own at 100 values. No code calls `addDimension()` any more. The `lambda-init` instance is created by the constructor. The other three are created on their first record call.
- **The helper starts in immediate mode and switches to batched mode at its first `flush()`.** In immediate mode `_emit()` adds the metrics and publishes that operation's instance, which is today's output. In batched mode `_emit()` only adds, and `flush()` publishes every instance that holds values. `recordColdStart()` always publishes at once. A helper created with `AWS_LAMBDA_MAX_CONCURRENCY` set never switches.
- **The namespace limit becomes 1 to 255 characters** in both validators, the `initMetrics()` warning and the docs.
- **Live verification.** The generic modules of `scripts/lib/verify-coldstart/` move to `scripts/lib/verify-live/`, `scripts/verify-coldstart.mjs` keeps its output, and the new `scripts/verify-metrics-batching.mjs` runs conditions M1 to M6 on a throwaway function whose cache table and bucket are never created.

No export, declaration, dependency, metric name, unit or dimension changes. The one new variable read is `AWS_LAMBDA_MAX_CONCURRENCY`, which Lambda sets.

## Design goals

1. From the first flush in an execution environment on, each flush writes at most one EMF line per `operation` value, plus one per 100 values of a metric (Requirements 4.3 and 9.1, G1).
2. A function that never flushes, or runs with `AWS_LAMBDA_MAX_CONCURRENCY` set, writes exactly what the Baseline writes (Requirements 3 and 5).
3. No recorded value is lost, duplicated or published under another operation (Requirement 4.5, Property 1).
4. `ColdStart` stays one EMF document at Init (Requirement 6).
5. A metrics failure stays one warning and never reaches the caller (Requirement 7).
6. The coldstart script's `--dry-run` output, options, exit codes and test assertions do not change when its modules move (Requirement 12).
7. Every behavior change has a test that fails on the Baseline, and the property tests read real Powertools output (Requirement 11).

## Version check

Requirement 1.1 is a procedure. The first task of `tasks.md` runs it and stops on any failure.

1. Read `version` from `package.json`. Continue only if it is `1.4.2`.
2. Run the lookup of `.kiro/steering/changelog-convention-package.md` on `CHANGELOG.md`, read-only. Stop and ask the user if `## v1.4.2` has a date, if there is more than one `(unreleased)` heading, or if the `(unreleased)` version differs from `package.json`.
3. The spec directory stays `1-4-2-powertools-metrics-one-emf-document-is-written` (Requirement 1.2).

On 2026-12-19, `package.json` holds `1.4.2` and the only `(unreleased)` heading is `## v1.4.2 (unreleased)` (`CHANGELOG.md:11`), so the check passes today.

## Findings

These came from reading the code at `dev` `32b4170`, the installed `@aws-lambda-powertools/metrics` and `commons` 2.36.0 and `@aws/lambda-invoke-store` 0.3.0 on Node.js 24.15.0, and from the probes named below. Each one names how the design uses it.

- **F1. Default dimensions survive every publish.** Two instances created with `new Metrics({ namespace: "ex-ns", serviceName: "example-service", defaultDimensions: { operation } })` keep separate stores. Every document they wrote had `Dimensions` `[["service","operation"]]` and root `service` and `operation` values, before and after `publishStoredMetrics()`. `setOptions()` builds the defaults as `{ service, ...defaultDimensions }` (`Metrics.js:953-955`), so `service` comes first. Default dimensions live on the instance, not in an invocation-scoped store (`DimensionsStore.js:14-15, 44-47`).
- **F2. Powertools publishes the whole store at 100 values, mid-call.** `storeMetric()` publishes when one metric reaches 100 values or the store holds 100 names (`Metrics.js:994-1001`). A probe that added 101 `EndpointLatency` values and an `EndpointError` after every odd one wrote two documents: 100 latency and 49 error values, then 1 latency and 1 error value. Both had `operation`. The 50th error value was stored after the publish, in the same call. Nothing was lost. With at most three metric names per instance, the 100-name rule never applies.
- **F3. The empty-publish warning goes to standard error.** `publishStoredMetrics()` on an empty store writes `No application metrics to publish...` through the Powertools logger to `process.stderr`, not through `console.warn` (probe: a `console.warn` spy saw nothing, a `process.stderr.write` spy saw the line). Tests of Requirement 4.2 spy on `process.stderr.write`.
- **F4. Spying on `process.stdout.write` after the helper exists works.** The Powertools `Console` holds the stream object and calls `stream.write` at write time. A probe that replaced `process.stdout.write` after `new Metrics()` captured the EMF line. This is the test seam for Requirement 11.5.
- **F5. Outside Lambda, `AWS_LAMBDA_MAX_CONCURRENCY` makes `new Metrics()` throw.** With the variable set and no `globalThis.awslambda.InvokeStore`, the constructor throws `InvokeStore is not available` (`commons/lib/cjs/InvocationScoped.js:169-177`). The Baseline helper is then inactive too. Tests that need an active helper under Multi-concurrency install a fake store, `globalThis.awslambda.InvokeStore = { hasContext: () => false }`, and Powertools then uses its shared store (probe: one document written). The same throw gives a clean way to make the creation of a later Operation instance fail for Requirement 2.3: set the variable after the helper exists, record, then delete it.
- **F6. Under Multi-concurrency an unpublished store is dropped.** With the real `InvokeStore` (`InvokeStore.getInstanceAsync(true)`), a value added inside `store.run()` and not published was gone after the run, and only the value of a later run that published was written. This is the reason for Requirement 5.
- **F7. Powertools trims the variable.** `getStringFromEnv()` returns `value.trim()` (`commons/lib/cjs/envUtils.js:38-50`), and `shouldUseInvokeStore()` compares with `""`. So `"   "` is not Multi-concurrency for Powertools either, and the Glossary rule matches it.
- **F8. No Powertools error message holds a recorded value.** `addMetric()` accepted `NaN`, `Infinity`, `-0` and `1.5` (probe). The package passes only `1` and `Math.round(durationMs)`, which are numbers, so the `${value} is not a valid number` message cannot occur. The unit message lists the allowed units only. Warnings that hold `error.message` therefore meet Requirement 7.3.
- **F9. A batched document carries the flush time.** `serializeMetrics()` uses the stored timestamp or `Date.now()` at publish (`Metrics.js:680`). The package never calls `setTimestamp()`.
- **F10. Nothing in `src/` reads `MetricsHelper.instance`.** Only tests do. Returning the `lambda-init` instance changes no production path.
- **F11. Existing tests spy on `helper.instance` for every operation.** `metrics-helper-tests.jest.mjs`, the five property files of Requirement 11.1 and `full-powertools-integration-tests.jest.mjs` spy on `addDimension`, `addMetric` and `publishStoredMetrics` of `helper.instance` and expect `addDimension("operation", ...)`. After the change `instance` is the `lambda-init` instance and `addDimension()` is never called, so these cases are rewritten (see [Existing tests to update](#existing-tests-to-update)). Spies on `Object.getPrototypeOf(helper.instance)` reach every Operation instance, because all of them are `Metrics` objects from the same module registry.
- **F12. `Response.finalize()` flushes.** `Response.class.js:1120` calls `flushMetrics()`. A test file that shares one helper across cases sees batched mode after the first case that flushes. Every case that asserts when documents are written creates its own helper, with `new MetricsHelper(...)` or `resetForTesting()` and `initPowertools()`.
- **F13. `POWERTOOLS_DEV` and `POWERTOOLS_METRICS_DISABLED` change where EMF goes.** With `POWERTOOLS_DEV` truthy, Powertools writes through the global `console`, which Jest intercepts, and `POWERTOOLS_METRICS_DISABLED` stops writing (`Metrics.js:865-875, 932-939`). Tests that read EMF from `process.stdout` delete both before creating the helper and restore them after.
- **F14. Design probe of the live cache path (G5, Requirement 13.22).** See [Design probe](#design-probe-g5). One `CacheableDataAccess.getData()` call with every AWS client refusing access records `cache-read` (`CacheMiss` and `ReadLatency`), `endpoint-request` (`EndpointLatency`) and `cache-write` (`WriteLatency`), in that order, with no network call. D5 stands.
- **F15. A URL for the 400-or-more status.** `https://checkip.amazonaws.com/` returns 200 for every path (checked with `curl` on 2026-12-19, including `/cachedata-verify-404`). An unauthenticated `GET https://s3.amazonaws.com/cachedata-verify-metrics-3fa9c01b-cache/missing` returned 404 `NoSuchBucket`. If someone else owned that bucket name, S3 would answer 403. Either is 400 or more, and the response holds no account id.
- **F16. The script needs fewer Lambda actions than the coldstart policy lists.** `aws lambda wait function-active` and `wait function-updated` call `GetFunctionConfiguration` (botocore `lambda/2015-03-31/waiters-2.json`, `FunctionActive` and `FunctionUpdated`). The batching suite creates no alias, so its cleanup skips `list-aliases`. Its policy needs neither `lambda:GetFunction` nor `lambda:ListAliases` (Requirement 13.2).
- **F17. A timeout or crash loses unflushed metrics even when the environment is reused.** The Lambda Developer Guide says: "If the Lambda function crashes or times out during the Invoke phase, Lambda resets the execution environment... First, Lambda shuts down the runtime" ([Failures during the invoke phase](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html#runtimes-lifecycle-invoke-with-errors)). The buffer lives in the runtime process, so it is gone after the reset, and the next invocation runs a new Init. Requirement 9.2 first said these metrics "are lost if the environment is not reused", which understated the loss. It was amended on 2026-12-19, at the user's direction, to say they are lost even when Lambda reuses the environment, together with any metrics stored by earlier unflushed invocations. The [Documentation plan](#documentation-plan) uses that wording.
- **F18. Baseline of the coldstart dry run.** `node scripts/verify-coldstart.mjs --dry-run --region us-east-1`, run from the repository root with the run id replaced by `<runId>`, prints 41 lines with SHA-256 `206a7120c712e1da936419db34bf43884bcddedac4eb0bfbf31ed66380f9f48d`. The report path holds the run id, so the one replacement covers both placeholders of Requirement 12.5.

## Architecture

```mermaid
stateDiagram-v2
	[*] --> Inactive: namespace invalid, package missing,\nor lambda-init instance not created
	[*] --> Immediate: constructor creates the lambda-init instance\nand reads AWS_LAMBDA_MAX_CONCURRENCY once
	Immediate --> Immediate: record call: add, then publish that operation
	Immediate --> Immediate: flush() under Multi-concurrency: publish stored, stay
	Immediate --> Batched: first flush() otherwise: switch, then publish stored
	Batched --> Batched: record call: add only (Powertools publishes at 100 values)
	Batched --> Batched: flush(): publish each instance with stored values
	Inactive --> Inactive: every call does nothing
```

`recordColdStart()` adds and publishes the `lambda-init` instance in Immediate and Batched mode alike. `PowertoolsInit` calls it once, at Init, before any flush.

```mermaid
flowchart LR
	R["record call<br/>recordCacheHit / Miss / Write / EndpointRequest"] --> E["_emit(operation, fn)"]
	C["recordColdStart()"] --> E
	E --> I{"instance for operation<br/>(create on first use)"}
	I -- "create throws" --> W1["warn, drop this call"]
	I --> F["fn(instance): addMetric ..."]
	F -- "throws" --> W2["warn, drop the rest of this call"]
	F --> P{"Immediate mode,<br/>or lambda-init?"}
	W2 --> P
	P -- yes --> Q["publish if hasStoredMetrics()"]
	P -- no --> X["keep values for the next flush"]
	FL["flushMetrics() → flush()"] --> S["switch to Batched<br/>(unless Multi-concurrency)"]
	S --> L["for each operation in order:<br/>publish if hasStoredMetrics()"]
```

## Components and interfaces

Code sketches follow the repository style: tabs, double quotes and semicolons. Line numbers refer to `dev` at `32b4170`.

### `src/lib/utils/MetricsHelper.js` (changed, internal)

The class stays `@private`, in `src/lib/utils/`, and is not exported from `src/lib/tools/index.js` or `src/index.js`.

#### Constants and a private function

```javascript
/**
 * Maximum length for a CloudWatch namespace.
 * 
 * @type {number}
 * @private
 */
const NAMESPACE_MAX_LENGTH = 255;

/**
 * The operation dimension values, in the order flush() publishes their instances.
 * 
 * @type {ReadonlyArray<string>}
 * @private
 */
const OPERATIONS = Object.freeze(["lambda-init", "cache-read", "cache-write", "endpoint-request"]);

/**
 * Operation of the ColdStart metric. The constructor creates its instance, and
 * _emit() always publishes it at once.
 * 
 * @type {string}
 * @private
 */
const COLD_START_OPERATION = "lambda-init";

/**
 * Whether invocations can run at the same time in this execution environment.
 * 
 * True when the value is a string that is not empty after trim(), which is the rule
 * of shouldUseInvokeStore() in @aws-lambda-powertools/commons. Powertools then keeps
 * the stored metrics of each invocation apart and drops them when the invocation ends,
 * so the helper must publish at every record call.
 * 
 * @param {string|undefined} value - The value of AWS_LAMBDA_MAX_CONCURRENCY
 * @returns {boolean} True for Multi-concurrency
 * @private
 * @example
 * isMultiConcurrency("10");      // true
 * isMultiConcurrency("   ");     // false
 * isMultiConcurrency(undefined); // false
 */
function isMultiConcurrency(value) {
	return typeof value === "string" && value.trim() !== "";
}
```

`NAMESPACE_PATTERN`, `NAMESPACE_MIN_LENGTH` and `isValidNamespace()` keep their code. The `isValidNamespace()` JSDoc says 1-255 characters, and its last length example becomes `isValidNamespace("a".repeat(256)); // false (too long)` (Requirement 8.5).

#### Fields, constructor, `isActive` and `instance`

```javascript
class MetricsHelper {
	#namespace = null;
	#serviceName = null;
	#Metrics = null;
	#MetricUnit = null;
	#instances = new Map();
	#isMultiConcurrency = false;
	#isBatched = false;
	#coldStartRecorded = false;

	constructor(namespace, serviceName) {
		try {
			// Validate namespace before attempting import
			const resolvedNamespace = namespace || serviceName;
			if (!isValidNamespace(resolvedNamespace)) {
				console.warn(`[WARN] MetricsHelper: Invalid namespace "${resolvedNamespace}" — must be 1-255 chars of alphanumeric, hyphens, underscores, periods, forward slashes, or @`);
				return;
			}

			const { Metrics, MetricUnit } = require("@aws-lambda-powertools/metrics");
			this.#Metrics = Metrics;
			this.#MetricUnit = MetricUnit;
			this.#namespace = resolvedNamespace;
			this.#serviceName = serviceName;
			// >! Reserved variable set by Lambda. Read once, tested for emptiness only, never logged
			this.#isMultiConcurrency = isMultiConcurrency(process.env.AWS_LAMBDA_MAX_CONCURRENCY);
			this.#instances.set(COLD_START_OPERATION, this.#createInstance(COLD_START_OPERATION));
		} catch {
			// @aws-lambda-powertools/metrics not available, or the lambda-init instance
			// could not be created: the helper stays inactive
			this.#instances.clear();
			this.#Metrics = null;
			this.#MetricUnit = null;
		}
	}

	get isActive() {
		return this.#instances.has(COLD_START_OPERATION);
	}

	get instance() {
		return this.#instances.get(COLD_START_OPERATION) ?? null;
	}
```

- The namespace and service name passed to every instance are the ones the Baseline passes to its single instance (Requirement 2.1, 1.6).
- `isActive` is `true` exactly when the `lambda-init` instance exists, and `instance` returns it (Requirement 2.2). The constructor's failure path writes nothing, as in the Baseline.
- The mode is a field of the instance, so a new helper, such as the one `initPowertools()` creates after `resetForTesting()`, starts in Immediate mode (Requirement 3.1, 3.7).

#### Private methods

```javascript
	#createInstance(operation) {
		return new this.#Metrics({
			namespace: this.#namespace,
			serviceName: this.#serviceName,
			defaultDimensions: { operation }
		});
	}

	#instanceFor(operation) {
		let instance = this.#instances.get(operation);
		if (instance === undefined) {
			instance = this.#createInstance(operation);
			this.#instances.set(operation, instance);
		}
		return instance;
	}

	#publishIfStored(operation, instance, source) {
		try {
			if (instance.hasStoredMetrics()) {
				instance.publishStoredMetrics();
			}
		} catch (error) {
			console.warn(`[WARN] MetricsHelper.${source} failed: ${error?.message || "Unknown error"} (operation ${operation})`);
		}
	}
```

A creation that throws leaves no entry in the map, so the next record call for that operation tries again (Requirement 2.3). `#publishIfStored()` never publishes an empty store, so no path writes the Powertools empty-store warning (Requirement 4.2, F3).

#### `_emit(operation, fn)`

```javascript
	_emit(operation, fn) {
		if (!this.isActive) {
			return;
		}
		if (!OPERATIONS.includes(operation)) {
			console.warn(`[WARN] MetricsHelper._emit failed: unknown operation (operation ${operation})`);
			return;
		}
		let instance;
		try {
			instance = this.#instanceFor(operation);
		} catch (error) {
			console.warn(`[WARN] MetricsHelper._emit failed: ${error?.message || "Unknown error"} (operation ${operation})`);
			return;
		}
		try {
			fn(instance);
		} catch (error) {
			console.warn(`[WARN] MetricsHelper._emit failed: ${error?.message || "Unknown error"} (operation ${operation})`);
		}
		if (this.#isBatched && operation !== COLD_START_OPERATION) {
			return;
		}
		this.#publishIfStored(operation, instance, "_emit");
	}
```

- `_emit()` keeps its parameters and stays the only path from a record method to an instance, so `test/powertools/helpers/emit-recorder.mjs` still replaces all emission (Requirement 2.9). With the recorder installed nothing is stored, so `flush()` publishes nothing either.
- `fn` receives the operation's own instance, so a method can only add to the instance of its Baseline operation (Requirement 2.4). The four record methods and `recordColdStart()` keep their bodies.
- No code calls `addDimension()` or `addDimensions()` (Requirement 2.5). Dimensions come from the defaults (F1), which is how a document written by an automatic publish at 100 values keeps `operation` (Requirements 2.6 and 2.7, F2).
- When `fn` throws partway, the values added before the throw stay stored, the rest of the call is dropped, and in Immediate mode the stored values are published at once. A handler that never flushes therefore loses only what the error stopped (Requirements 7.1 and 4.5).
- An unknown operation writes one warning and records nothing. No caller in the package passes one. The code uses no `throw`.
- Warnings start with the Baseline prefixes `MetricsHelper._emit failed:` and `MetricsHelper.flush failed`, hold the error message and the operation, and hold no recorded value, namespace or service name (Requirement 7.3, F8).

#### `flush()`

```javascript
	flush() {
		if (!this.isActive) {
			return;
		}
		if (!this.#isMultiConcurrency) {
			this.#isBatched = true;
		}
		for (const operation of OPERATIONS) {
			const instance = this.#instances.get(operation);
			if (instance !== undefined) {
				this.#publishIfStored(operation, instance, "flush");
			}
		}
	}
```

- The switch happens first, so it happens with an empty store and when publishing fails (Requirements 3.3 and 3.4). It is never undone.
- Each instance is handled in its own `try`, so a failing `hasStoredMetrics()` or `publishStoredMetrics()` skips only that operation (Requirements 4.1, 4.6 and 4.7).
- Under Multi-concurrency, `flush()` still publishes stored values and leaves the mode unchanged (Requirement 5.2, 5.3). In Immediate mode the store is normally empty, so such a flush writes nothing.

#### Record methods

`recordCacheHit()`, `recordCacheMiss()`, `recordCacheWrite()`, `recordEndpointRequest()` and `recordColdStart()` keep their code and values (Requirement 2.8). `recordColdStart()` keeps its `#coldStartRecorded` guard, set before `_emit()` (Requirement 6.1). `markWarm` and a `#coldStart` field are not reintroduced, and no comment names them (Requirement 6.3).

#### `TestHarness.getInternals()`

Adds `OPERATIONS` and `isMultiConcurrency` to the returned object and to its `@returns` type. `NAMESPACE_MAX_LENGTH` is already returned and reads `255`.

#### JSDoc (Requirements 8.5 and 9.5)

- **Module header.** Replaces the Namespace bullet with "Namespace validation (1-255 chars, CloudWatch-valid characters)", and adds:

  > The helper holds one Powertools Metrics instance per operation dimension value (`lambda-init`, `cache-read`, `cache-write`, `endpoint-request`), each created with the operation as a default dimension, so a document never holds two operations. Until the first `flush()`, each record call publishes its operation at once, one EMF document per call. The first `flush()` turns batching on for the life of the helper: record calls only add values, and each `flush()` publishes every operation that holds values, so a flush writes at most one EMF document per operation, plus one each time Powertools publishes a metric that reached 100 values. When `AWS_LAMBDA_MAX_CONCURRENCY` is set, the helper always publishes at once. `recordColdStart()` always publishes at once.

- **Class.** States the same rules in two sentences, and its `@example` becomes:

  ```javascript
   * @example
   * // Used internally by PowertoolsInit
   * const helper = new MetricsHelper("CacheData", "my-service");
   * if (helper.isActive) {
   *   helper.recordCacheHit(45);               // Immediate mode: one EMF document
   *   helper.flush();                          // Turns batching on; nothing stored, writes nothing
   *   helper.recordCacheHit(12);               // Batched: stored
   *   helper.recordEndpointRequest(120, 200);  // Batched: stored
   *   helper.flush();                          // Two documents: cache-read and endpoint-request
   * }
  ```

- **Constructor `@param namespace`.** "(1-255 chars, alphanumeric/hyphens/underscores/periods/slashes/@)". The description adds that the constructor creates the `lambda-init` instance and reads `AWS_LAMBDA_MAX_CONCURRENCY` once.
- **`instance` getter.** "The Powertools Metrics instance of the `lambda-init` operation, created by the constructor, or `null` when the helper is not active. The instances of the other operations are created on their first record call and are not exposed." `@returns {Object|null}`, with an `@example` that reads `helper.instance` after `new MetricsHelper("CacheData", "my-service")`.
- **`flush()`.** Describes the switch, the per-operation publish, the empty-store rule, the per-operation error handling, and Multi-concurrency. The `@example` shows two `recordCacheHit()` calls after a first `flush()` and the second `flush()` writing one `cache-read` document with two values.
- **`_emit()`.** Describes the instance lookup and creation, the publish rule ("publishes at once in Immediate mode and for `lambda-init`; in Batched mode keeps the values for the next `flush()`"), and the error handling. Its `@example` is unchanged except that the dimension is no longer "added".
- **`recordColdStart()`.** The sentence "The metric is published at once by _emit(), as its own EMF line, so it needs no call to flush()" gains "in either mode".

### `src/lib/tools/PowertoolsInit.js` (changed, internal)

- `isValidNamespace()` (`:336-342`): `namespace.length > 256` becomes `namespace.length > 255`. Its JSDoc says "1-255 characters" (Requirements 8.1, 8.5).
- `initMetrics()` (`:347-385`): the JSDoc line and the inline comment say "1-255 chars", and the warning becomes `[WARN] PowertoolsInit.initMetrics: Invalid namespace "${namespace}" (must be 1-255 chars, alphanumeric/hyphens/underscores/periods/slashes/@). Metrics disabled.` (Requirement 8.3). The namespace stays in this warning, which Requirement 7.3 exempts.
- `flushMetrics()` (`:727-737`): code unchanged (Requirement 4.8). New JSDoc:

  ```javascript
  /**
   * Publish the Powertools metrics stored since the last publish.
   * 
   * Response.finalize() calls this function. Handlers that do not use the Response
   * class can call it at the end of each invocation.
   * 
   * The first call in an execution environment turns batching on. From then on, cache
   * reads, cache writes and endpoint requests are stored, and each call writes them as
   * at most one EMF line per operation dimension value, plus one more each time a metric
   * reaches 100 values. Before the first call, and always when AWS_LAMBDA_MAX_CONCURRENCY
   * is set, each operation writes its own line and this function usually finds nothing
   * to publish. A call with no stored metrics writes nothing.
   * 
   * Does nothing unless the Powertools metrics integration is active. Never throws: if
   * publishing fails, a warning is logged and execution continues.
   * 
   * @returns {void}
   * @example
   * // At the end of a Lambda handler that does not use Response.finalize()
   * const { tools } = require("@63klabs/cache-data");
   * 
   * exports.handler = async (event) => {
   *   // ... handler logic ...
   *   tools.flushMetrics();
   *   return result;
   * };
   */
  ```

No other function changes. `recordColdStartAtInit()`, `resetForTesting()` and the Run-once guard keep their code.

### `types/lib/tools/index.d.ts` (comment only)

The comment above `export function flushMetrics(): void;` (`:2386-2391`) becomes:

```typescript
/**
 * Publishes the Powertools metrics stored since the last publish, as at most one EMF line per
 * `operation` value. Response.finalize() calls it. The first call in an execution environment
 * turns batching on, so later cache reads, cache writes and endpoint requests are written at the
 * next call instead of one line each, except when AWS_LAMBDA_MAX_CONCURRENCY is set. Does nothing
 * unless the Powertools metrics integration is active, writes nothing when no metrics are stored,
 * and never throws.
 *
 * @example
 * tools.flushMetrics();
 */
```

The declaration line does not change (Requirement 1.3).

### Files not changed

`src/index.js`, `src/lib/tools/index.js`, `src/lib/dao-cache.js`, `src/lib/dao-endpoint.js`, `src/lib/tools/Response.class.js`, `package.json`, `.gitignore`, `.npmignore`, `test/powertools/helpers/emit-recorder.mjs` and `test/powertools/helpers/mock-powertools.mjs`. `.gitignore` already ignores `.verify-output/`, and `.npmignore` already lists `scripts` (Requirement 12.9).

## Data models

### Operation instances

| Operation | Created | Metrics added | Published |
|-----------|---------|---------------|-----------|
| `lambda-init` | Constructor | `ColdStart` | At once, in every mode |
| `cache-read` | First `recordCacheHit()` or `recordCacheMiss()` | `CacheHit` or `CacheMiss`, and `ReadLatency` | Immediate: at once. Batched: at `flush()`, or by Powertools at 100 values |
| `cache-write` | First `recordCacheWrite()` | `WriteLatency` | As `cache-read` |
| `endpoint-request` | First `recordEndpointRequest()` | `EndpointLatency`, and `EndpointError` for a status of 400 or more | As `cache-read` |

Every instance has namespace `POWERTOOLS_METRICS_NAMESPACE`, or the service name, and service `POWERTOOLS_SERVICE_NAME`, or `@63klabs/cache-data`, as resolved by `initMetrics()`. Seven metric names over four instances bound the buffered data to a few kilobytes (PLAN.md Section 4.1).

### Behavior by state

| Helper state | Record call | `recordColdStart()` | `flush()` |
|--------------|-------------|---------------------|-----------|
| Not active | Nothing | Nothing | Nothing |
| Immediate | Add, then publish: one document | Add, then publish | Switch to Batched, then publish stored values (usually none) |
| Batched | Add. Powertools publishes on its own at 100 values of one metric | Add, then publish | Publish each instance with stored values, in `OPERATIONS` order |
| Immediate, Multi-concurrency | Add, then publish | Add, then publish | Publish stored values, stay Immediate |

### EMF lines per invocation (G1)

For an invocation that makes `r` cache reads, `w` cache writes and `e` endpoint requests, each count under 100, on a function with metrics on:

| Handler and environment | EMF lines in the invocation |
|-------------------------|-----------------------------|
| Never flushes, any invocation | `r + w + e` |
| Flushes, first invocation in the environment | `r + w + e`, and the flush writes nothing |
| Flushes, any later invocation | One per operation with data: up to 3 |
| Flushes, `AWS_LAMBDA_MAX_CONCURRENCY` set | `r + w + e` |
| Skipped its flush, Batched | 0. The next flush in the environment writes these values |

`ColdStart` adds one line at Init, before the first invocation.

### A batched document

From a probe with the real package, namespace `MyApplication`, service `my-service`, two misses and one hit (shown on several lines; Powertools writes one line):

```json
{
	"_aws": {
		"Timestamp": 1797708039379,
		"CloudWatchMetrics": [
			{
				"Namespace": "MyApplication",
				"Dimensions": [["service", "operation"]],
				"Metrics": [
					{ "Name": "CacheMiss", "Unit": "Count" },
					{ "Name": "ReadLatency", "Unit": "Milliseconds" },
					{ "Name": "CacheHit", "Unit": "Count" }
				]
			}
		]
	},
	"service": "my-service",
	"operation": "cache-read",
	"CacheMiss": [1, 1],
	"ReadLatency": [38, 41, 12],
	"CacheHit": 1
}
```

A metric recorded once in the batch keeps a single value, as `CacheHit` shows.

## Error handling

| Failure | Where | Output | Result |
|---------|-------|--------|--------|
| Namespace invalid | Constructor, `initMetrics()` | The Baseline warnings, now with `1-255` | Not active, or metrics off |
| Powertools missing, or the `lambda-init` instance cannot be created | Constructor | Nothing (Baseline) | Not active |
| Creating a `cache-read`, `cache-write` or `endpoint-request` instance throws | `_emit()` | `[WARN] MetricsHelper._emit failed: <message> (operation <op>)` | The call's metrics are dropped. The next call for that operation tries again |
| `addMetric()` throws | `_emit()` | Same format | The rest of the call is dropped. Values added before the throw stay stored, and Immediate mode publishes them |
| `hasStoredMetrics()` or `publishStoredMetrics()` throws in Immediate mode | `_emit()` | `[WARN] MetricsHelper._emit failed: <message> (operation <op>)` | Values that Powertools did not clear stay stored and are published by a later publish |
| Either throws during `flush()` | `flush()` | `[WARN] MetricsHelper.flush failed: <message> (operation <op>)`, one per failing operation | The other operations are published. The mode switch already happened |
| Unknown operation passed to `_emit()` | `_emit()` | `[WARN] MetricsHelper._emit failed: unknown operation (operation <op>)` | Nothing recorded |
| `flush()` throws past its own handlers | `flushMetrics()` | `[WARN] PowertoolsInit.flushMetrics failed: <message>` (Baseline) | `flushMetrics()` returns |

No method of `MetricsHelper` and neither `flushMetrics()` nor `initPowertools()` throws (Requirement 7.2). An inactive helper does nothing and writes nothing (Requirement 7.4). Nothing logs `AWS_LAMBDA_MAX_CONCURRENCY` (Requirement 5.4).

## Correctness properties

Properties 1 to 5 live in a new file, `test/powertools/property/metrics-batching-property-tests.jest.mjs`. Property 6 replaces the length cases of `test/powertools/property/namespace-validation-property-tests.jest.mjs`. All run in the Jest process against the real `@aws-lambda-powertools/metrics`, read EMF documents from `process.stdout` through the capture helper below, run at least 100 times each and pass no `seed` option, so `test/setup/fast-check-seed.mjs` applies `FC_SEED` (Requirements 11.5, 11.9 and 11.10).

Every expected value is computed in the test from the generated steps by a small oracle written in the test file, not by calling the helper's code. No generator is filtered by the predicate its property asserts (Requirement 11.11).

### Setup per run

`beforeEach` saves `POWERTOOLS_ENV_VARS` plus `POWERTOOLS_DEV` and `POWERTOOLS_METRICS_DISABLED`, deletes them (F13), saves `globalThis.awslambda?.InvokeStore`, and silences `console.warn`. Each run creates `new MetricsHelper("ExampleNamespace", "example-service")` after setting the run's environment, asserts `helper.isActive` (so no run passes on an inactive helper), and clears the capture. `afterEach` restores the environment and `InvokeStore`, and `jest.restoreAllMocks()` (Requirement 11.12).

### Generators

```javascript
const duration = fc.double({ min: 0, max: 10000, noNaN: true, noDefaultInfinity: true });
const statusCode = fc.integer({ min: 100, max: 599 });

const recordStep = fc.oneof(
	duration.map((durationMs) => ({ kind: "hit", durationMs })),
	duration.map((durationMs) => ({ kind: "miss", durationMs })),
	duration.map((durationMs) => ({ kind: "write", durationMs })),
	fc.tuple(duration, statusCode).map(([durationMs, code]) => ({ kind: "endpoint", durationMs, statusCode: code }))
);
const flushStep = fc.constant({ kind: "flush" });

// Flushes about one step in ten
const mixed = fc.array(fc.oneof({ weight: 9, arbitrary: recordStep }, { weight: 1, arbitrary: flushStep }), { minLength: 1, maxLength: 300 });

// No flush at all: Immediate mode throughout
const neverFlushed = fc.array(recordStep, { minLength: 1, maxLength: 300 });

// A flush, then 100 to 250 record calls of one kind, then a mixed tail: reaches 100 values of a metric
const longBatch = fc.tuple(
	fc.constantFrom("hit", "miss", "write", "endpoint"),
	fc.array(fc.tuple(duration, statusCode), { minLength: 100, maxLength: 250 }),
	fc.array(fc.oneof(recordStep, flushStep), { maxLength: 49 })
).map(([kind, draws, tail]) => [
	{ kind: "flush" },
	...draws.map(([durationMs, code]) => (kind === "endpoint" ? { kind, durationMs, statusCode: code } : { kind, durationMs })),
	...tail
]);

const steps = fc.oneof(mixed, neverFlushed, longBatch);
```

Every sequence holds 1 to 300 steps. A counter in the file records how many runs had a metric reach 100 values, and a test after the property asserts it is greater than 0. With `longBatch` drawn one time in three, a run of 100 without one has probability below 10^-17, so the check is deterministic in practice and keeps the 100-value branch from going untested.

### Oracle

The test maps each record kind to its operation and metrics with literal tables: `hit` → `cache-read` with `CacheHit` 1 and `ReadLatency`; `miss` → `cache-read` with `CacheMiss` 1 and `ReadLatency`; `write` → `cache-write` with `WriteLatency`; `endpoint` → `endpoint-request` with `EndpointLatency`, plus `EndpointError` 1 when `statusCode >= 400`. Latency values are `Math.round(durationMs)`.

To predict when documents are written, the oracle tracks the mode (Immediate until the first flush, unless the run is Multi-concurrency) and, per operation, a map of metric name to stored count. In Batched mode, each added value increments its count, and a count that reaches 100 counts one automatic publish and resets that operation's map, which is the Powertools rule (F2). A flush counts one document per operation whose map holds a value, then resets it.

The steps are applied in order. Before and after each step the test reads the capture's document count, so each document is attributed to the step that wrote it.

### Property 1: No loss, no duplication

For every `steps` draw, applied to a new helper and followed by one final `flush()`: for each pair of operation and metric name, the sorted list of published values (an array value spread into its elements) equals the sorted list the oracle computed. Validates Requirement 2.4 and 2.8, Requirement 3.2 and 3.5, and Requirement 4.4 and 4.5. `numRuns: 150`.

### Property 2: Right operation

For every `steps` draw, every published document has `_aws.CloudWatchMetrics[0].Dimensions` equal to `[["service","operation"]]`, `service` equal to `example-service`, `operation` in the four values, and every name in its `Metrics` list belongs to that operation by the oracle's table. The root keys are exactly `_aws`, `service`, `operation` and the metric names. Validates Requirement 2.4 to 2.7. `numRuns: 150`.

### Property 3: Immediate until the first flush

For every `steps` draw, each record step before the first flush writes exactly one document, and each record step after it writes exactly as many documents as the oracle's automatic publishes in that step (0 or 1). Validates Requirement 3.1 to 3.3 and 3.5. `numRuns: 150`.

### Property 4: Bounded documents per flush

For every `steps` draw, each flush step writes, for each operation, exactly one document when the oracle says that operation holds values, and none otherwise. Between two flushes, the documents of an operation number at most 1 plus the oracle's automatic publishes for it. Validates Requirement 4.1 to 4.3. `numRuns: 150`.

### Property 5: Multi-concurrency

The generator draws a value that is not empty after `trim()`:

```javascript
const pad = fc.array(fc.constantFrom(" ", "\t"), { maxLength: 2 }).map((chars) => chars.join(""));
const concurrency = fc.tuple(pad, fc.stringMatching(/^[0-9A-Za-z]{1,6}$/), pad).map(([before, core, after]) => before + core + after);
```

Per run, the test installs the fake `InvokeStore` of F5, sets `AWS_LAMBDA_MAX_CONCURRENCY` to the drawn value, asserts it reads back unchanged, creates the helper and asserts it is active. For every `steps` draw, each record step writes exactly one document, whatever flushes come before it, and each flush step writes nothing. Validates Requirement 5.1 to 5.3. `numRuns: 100`.

### Property 6: Namespace rule

```javascript
const VALID_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-/@";
const candidate = fc.oneof(
	fc.string({ unit: fc.constantFrom(...VALID_CHARS.split("")), minLength: 0, maxLength: 300 }),
	fc.string({ maxLength: 300 }),
	fc.constantFrom(0, 1, 254, 255, 256, 257).map((length) => "a".repeat(length))
);
const oracle = (value) => value.length >= 1 && value.length <= 255 && /^[a-zA-Z0-9._\-/@]+$/.test(value);
```

For every draw, `MetricsHelper`'s `isValidNamespace()` and `PowertoolsInit`'s `isValidNamespace()` both return `oracle(value)`. The oracle is written in the test. The existing cases for non-string inputs, spaces and special characters stay. The cases at 256 and 257 change to 255 and 256, and their names and header comments say 1-255. Validates Requirement 8.1 and 8.4. `numRuns: 200`.

## Testing strategy

### Common rules

- Import from `@jest/globals`. Restore `process.env`, `globalThis.awslambda.InvokeStore`, the PowertoolsInit state (`TestHarness.getInternals().resetForTesting()`) and all spies in `afterEach` (Requirement 11.12).
- Tests that read EMF delete `POWERTOOLS_DEV` and `POWERTOOLS_METRICS_DISABLED` first (F13) and create a fresh helper per case (F12).
- Child processes start only with `execFileSync(process.execPath, [fixture, action], { timeout })` or `execFile` with an argument array. No shell, no `npm`, no Jest in a child, no property test in a child (Requirement 11.13).
- No network call. No `seed` option. File names follow AGENTS.md 5.3.

### Test helper: `test/powertools/helpers/emf-capture.mjs`

A new test-only module. The file name does not end in `.jest.mjs`.

```javascript
/**
 * Capture what Powertools writes to process.stdout and process.stderr, and parse the EMF documents.
 * 
 * Powertools Metrics writes through its own Console, which calls process.stdout.write at write
 * time, so a spy installed after the helper exists still sees every document.
 * 
 * WARNING: For tests only. Restore with jest.restoreAllMocks().
 * 
 * @returns {{documents: Function, stderrLines: Function, clear: Function}} The capture
 * @example
 * const capture = installEmfCapture();
 * helper.recordCacheHit(12);
 * expect(capture.documents()).toHaveLength(1);
 */
export function installEmfCapture() { /* spies on process.stdout.write and process.stderr.write */ }

/** Values of one metric in a document, as an array (a single value becomes [value]). */
export function valuesOf(document, name) { /* ... */ }

/** Metric names listed in the document's CloudWatchMetrics directive. */
export function metricNamesOf(document) { /* ... */ }
```

`documents()` splits the captured stdout into lines, parses each with `JSON.parse` inside a `try`, and keeps objects with an `_aws` key. `stderrLines()` returns the captured standard error lines, for the empty-store warning check (F3). The spies return `true` and write nothing.

### Existing tests to update

| File | Change | Requirement |
|------|--------|-------------|
| `test/powertools/helpers/env-helper.mjs` | Add `"AWS_LAMBDA_MAX_CONCURRENCY"` to `POWERTOOLS_ENV_VARS` | 11.8 |
| `test/powertools/unit/metrics-helper-tests.jest.mjs` | The `instance` getter cases assert the `lambda-init` instance: after `helper.instance.addMetric("ExampleProbe", "Count", 1)`, `helper.instance.serializeMetrics().operation` is `lambda-init`, then `clearMetrics()`. The record-method cases (`:71-226`) read EMF through the capture instead of `helper.instance` spies, and assert the document's `operation`, metric names, units and values. The `recordColdStart()` cases drop the `addDimension` expectations and assert one `lambda-init` document. The `flush()` cases record through the helper (`helper.recordCacheHit()` after a first `flush()`), and failures are injected with spies on `Object.getPrototypeOf(helper.instance)` (F11). The `_emit()` block (`:486-528`) replaces "adds 'operation' dimension" and "calls publishStoredMetrics after adding metrics" with: `_emit("cache-read", fn)` passes `fn` an instance whose documents carry `cache-read`, Immediate mode publishes once, and an unknown operation warns once and records nothing. The error block (`:530-592`) injects failures on the prototype; the `addDimension` case is replaced by an `addMetric` failure on the second metric of a call. The source check (`:353-363`) stays | 11.1 |
| `test/powertools/property/operation-dimension-property-tests.jest.mjs` | Each property records through a fresh helper and asserts that the one document written carries the expected `operation` and `Dimensions` `[["service","operation"]]`. The "addDimension before addMetric" property becomes "no instance's `addDimension` or `addDimensions` is called", spied on the prototype with a call-through. Header comment updated | 11.1 |
| `test/powertools/property/latency-metric-accuracy-property-tests.jest.mjs` | Read the latency value from the written document: `valuesOf(doc, "ReadLatency")` equals `[Math.round(d)]` | 11.1 |
| `test/powertools/property/endpoint-error-metric-property-tests.jest.mjs` | Read `EndpointError` and `EndpointLatency` from the written document | 11.1 |
| `test/powertools/property/cache-hit-miss-exclusivity-property-tests.jest.mjs` | Read `CacheHit` and `CacheMiss` from the written document | 11.1 |
| `test/powertools/property/namespace-validation-property-tests.jest.mjs` | Property 6, and the 255 and 256 boundaries | 11.1, 11.6 |
| `test/powertools/integration/full-powertools-integration-tests.jest.mjs` | The metrics cases (`:283-460`) read EMF through the capture, each after `resetForTesting()` and `initPowertools()` in `beforeEach` so each case starts in Immediate mode. "should flush metrics without throwing" asserts that a record after the flush writes nothing and a second flush writes one document. The end-to-end case asserts the documents instead of `addMetric` calls | 11.1 |
| `test/powertools/integration/powertools-module-load-integration-tests.jest.mjs` | Add `"AWS_LAMBDA_MAX_CONCURRENCY"` to `CLEARED_VARIABLES`, and the case of Requirement 11.7 | 11.7 |
| `test/powertools/fixtures/powertools-load-child.cjs` | New action `batching` (below). `ACTIONS` and the usage comment list it | 11.7 |

The case lists of the updated files keep every behavior they checked that still holds: values, units, rounding, the 400 boundary, hit and miss exclusivity, the no-op when inactive, and the no-throw guarantees.

### New test files

#### A. `test/powertools/unit/metrics-batching-unit-tests.jest.mjs`

Imports `MetricsHelper.js` with `await import()`, installs the capture in `beforeEach`. Cases (Requirements 11.2 to 11.4):

- **Immediate at start.** A new helper: one `recordCacheMiss(12.4)` writes one document with `operation` `cache-read`, `CacheMiss` 1 and `ReadLatency` 12, before the call returns.
- **First flush switches with an empty store.** After `flush()` on a new helper (nothing written, no stderr line), `recordCacheMiss(5)` writes nothing, and a second `flush()` writes one `cache-read` document.
- **First flush switches when publishing throws.** `publishStoredMetrics` on the prototype throws for the `cache-read` instance and calls the original for the others. On a new helper, `recordCacheMiss(5)` warns once with `MetricsHelper._emit failed` and leaves its values stored. `flush()` warns once with `MetricsHelper.flush failed` and `(operation cache-read)` and does not throw. A later `recordCacheWrite(3)` writes nothing, which shows the switch. After the spy is restored, the next `flush()` writes the `cache-read` and `cache-write` documents.
- **Batched flush writes one document per operation with data.** After a first `flush()`: two hits, one miss, two writes and three endpoint requests (one with 503) write nothing. The next `flush()` writes exactly three documents, in the order `cache-read`, `cache-write`, `endpoint-request`, with `CacheHit` `[1,1]`, `CacheMiss` 1, three `ReadLatency` values, two `WriteLatency` values, three `EndpointLatency` values and `EndpointError` 1. No `lambda-init` document.
- **Empty flush writes nothing.** A third `flush()` writes no document, and `stderrLines()` holds no `No application metrics to publish` (Requirement 4.2, F3). Also on a new helper.
- **One failing operation does not stop the others.** With stored values in all three operations, `publishStoredMetrics` on the prototype throws only when `this.serializeMetrics().operation` is `cache-write` and otherwise calls the original. `flush()` writes the `cache-read` and `endpoint-request` documents, warns once naming `cache-write`, and does not throw (Requirement 4.6). The same with `hasStoredMetrics` throwing for one operation (Requirement 4.7).
- **ColdStart publishes at once in both modes.** On a new helper, `recordColdStart()` writes one document holding only `ColdStart` 1 with `operation` `lambda-init`. On another helper after a first `flush()`, the same (Requirements 3.6 and 6.2).
- **`instance` and `isActive`.** Active helper: `isActive` is `true` and `instance` is the `lambda-init` instance (serialize check above). `new MetricsHelper("", "")`: `isActive` is `false`, `instance` is `null`, and every method does nothing and writes nothing (Requirements 2.2 and 7.4).
- **Creation failure warns, drops and retries.** After a helper exists, set `AWS_LAMBDA_MAX_CONCURRENCY=1` with no `InvokeStore` (F5) and call `recordCacheWrite(4)`: one warning holding `InvokeStore is not available` and `(operation cache-write)`, no document. Delete the variable: `recordCacheWrite(5)` writes one document with `WriteLatency` 5 (Requirement 2.3).
- **`addMetric` failure drops the rest of the call.** `addMetric` on the prototype throws for `EndpointError` only: `recordEndpointRequest(7, 500)` warns once, does not throw, and writes one document with `EndpointLatency` 7 and no `EndpointError` (Requirements 7.1 and 4.5).
- **Warnings hold no value, namespace or service.** With namespace `ExampleNs7f3a`, service `example-svc-7f3a` and duration `4242`, no warning of the failure cases above contains `ExampleNs7f3a`, `example-svc-7f3a` or `4242` (Requirement 7.3).
- **Multi-concurrency.** With the fake `InvokeStore` and `AWS_LAMBDA_MAX_CONCURRENCY="10"`: after `flush()`, `recordCacheHit(1)` writes one document, and a flush with nothing stored writes nothing. `it.each` over `""`, `"   "` and an absent variable: after `flush()`, `recordCacheHit(1)` writes nothing (Requirement 11.3). `TestHarness.getInternals().isMultiConcurrency` gives the same results for these four values.
- **The variable is read once, in the constructor.** `process.env` is replaced by a `Proxy` over a copy that counts reads of `AWS_LAMBDA_MAX_CONCURRENCY` (Node rejects accessors on `process.env`): one read during `new MetricsHelper(...)`, none during record calls and flushes. Its value `example-concurrency-7f3a` appears in no console argument (Requirements 5.1 and 5.4).
- **101 values in Batched mode.** After a first `flush()`, 101 `recordEndpointRequest(i, 200)` calls write one document during the calls, holding 100 `EndpointLatency` values, and the next `flush()` writes one more holding 1 value. Both have `"operation":"endpoint-request"` in the raw line and `Dimensions` `[["service","operation"]]` (Requirements 11.4 and 2.7).
- **New helper after reset.** With `CACHE_DATA_POWERTOOLS_METRICS=true`: `initPowertools()`, `flushMetrics()`, `resetForTesting()`, `initPowertools()`, then one `getMetricsHelper().recordCacheHit(1)` writes one document (Requirement 3.7).
- **`flushMetrics()` guard.** With a helper whose `isActive` getter is spied to return `false`, `flushMetrics()` does not call `flush()`. With `flush` spied to throw, it warns `PowertoolsInit.flushMetrics failed` and does not throw (Requirement 4.8). `test/powertools/unit/flush-metrics-tests.jest.mjs` already covers this with a mock helper and does not change.
- **Source checks.** `MetricsHelper.js` contains no `addDimension(` and no `addDimensions(`, contains `defaultDimensions` and `AWS_LAMBDA_MAX_CONCURRENCY`, and `NAMESPACE_MAX_LENGTH` from `TestHarness` is `255` (Requirements 2.5 and 8.2).

#### B. `test/powertools/unit/namespace-limit-unit-tests.jest.mjs`

- `it.each` over lengths 0, 1, 255 and 256 of `"a".repeat(n)`: both validators return `false`, `true`, `true`, `false` (Requirement 11.6).
- `initPowertools()` with `CACHE_DATA_POWERTOOLS_METRICS=true` and `POWERTOOLS_METRICS_NAMESPACE` of 256 `a` characters: `getState().metrics` is `false`, `getMetricsHelper()` is `null`, and one `console.warn` contains `Invalid namespace` and `must be 1-255 chars` (Requirement 8.3). With 255 characters, metrics are on.
- `initPowertools()` with `POWERTOOLS_SERVICE_NAME` of 256 characters and no namespace: metrics off, because the namespace falls back to the service name (Requirement 8.4).

#### C. `test/powertools/property/metrics-batching-property-tests.jest.mjs`

Properties 1 to 5.

#### D. Module-load case (Requirement 11.7)

The fixture's new `batching` action, after loading `src/index.js`:

```javascript
if (action === "batching") {
	const helper = internals.getMetricsHelper();
	for (const durationMs of [10, 20, 30]) {
		helper.recordEndpointRequest(durationMs, 200);
	}
	lines.push("[fixture] flush 1");
	tools.flushMetrics();
	for (const durationMs of [40, 50, 60]) {
		helper.recordEndpointRequest(durationMs, 200);
	}
	lines.push("[fixture] flush 2");
	tools.flushMetrics();
}
```

The case runs it with `CACHE_DATA_POWERTOOLS_METRICS=true` and `POWERTOOLS_SERVICE_NAME=example-service` (and the cleared variables, so no `ColdStart` line) and asserts: the Summary line `[PowertoolsInit] tracer=none logger=off metrics=on`; three EMF lines before `[fixture] flush 1`, each `endpoint-request` with one `EndpointLatency` value (10, 20, 30); none between the two markers; one after `[fixture] flush 2` with `EndpointLatency` `[40,50,60]`; and no `No application metrics to publish` line anywhere.

### Requirement 11 coverage

| Criterion | Where |
|-----------|-------|
| 11.1 | The updated files in [Existing tests to update](#existing-tests-to-update) |
| 11.2, 11.3, 11.4 | File A |
| 11.5 | Files A, C and D, and the updated files, through `emf-capture.mjs` or the child's recorded stdout |
| 11.6 | File B and Property 6 |
| 11.7 | File D |
| 11.8 | `env-helper.mjs` |
| 11.9 to 11.11 | File C and Property 6 |
| 11.12, 11.13 | Every new and changed file |

## Documentation plan

### `docs/features/tools/powertools-integration.md` (Requirements 9.1 to 9.4, 9.6, 9.8)

On 2026-12-19 the working tree holds no uncommitted edit to this page. The task still runs `git diff` on the page before and after editing, makes targeted replacements only in the parts listed here, and keeps every other line (Requirement 9.8).

1. **Cost** (`:393`). The Log lines bullet becomes:

   > - **Log lines.** Each EMF document is one log line, and CloudWatch Logs charges for ingestion and storage. Until the first flush in an execution environment, every cache read, cache write, and endpoint call writes its own line. From the first flush on, each flush writes at most one line per `operation` value (`cache-read`, `cache-write`, `endpoint-request`), plus one more line each time a metric reaches 100 values, so a typical invocation writes at most three. `ColdStart` adds one line at Init. With `AWS_LAMBDA_MAX_CONCURRENCY` set, every operation writes its own line. See [Automatic flush](#automatic-flush).

2. **Automatic flush** (`:411-427`). The first sentence and the closing sentence are replaced; the code block stays:

   > `Response.finalize()` flushes the metrics, and so does `tools.flushMetrics()`. For handlers that do not use the `Response` class, call `flushMetrics()` yourself:
   >
   > (existing code block)
   >
   > The first flush in an execution environment turns batching on for the rest of that environment's life. From then on, the package stores each cache read, cache write, and endpoint call, and the next flush writes them as at most one EMF line per `operation` value. A flush with no stored metrics writes nothing.
   >
   > - **A handler that never flushes** keeps one line per operation, as before, and loses no metrics.
   > - **A handler that flushes on some paths only**, for example not on an early error return, has the metrics of an unflushed invocation published by the next flush in the same execution environment. They are lost if the environment shuts down first.
   > - **An invocation that times out or crashes** before its flush, once batching is on, loses its stored metrics and any stored by earlier unflushed invocations in that environment, because Lambda shuts down the runtime after such an invocation even when it reuses the execution environment.
   > - **With `AWS_LAMBDA_MAX_CONCURRENCY` set**, as on Lambda Managed Instances, the package always writes one line per operation and a flush does not turn batching on, because Powertools keeps the stored metrics of each invocation apart and drops them when the invocation ends.
   >
   > A batched document holds an array of values for a metric recorded more than once (shown on several lines; Powertools writes it as one line):
   >
   > (the ```` ```json ```` sample of [A batched document](#a-batched-document), with the timestamp `1797708039379`)
   >
   > Metric names, dimensions, and the CloudWatch series are the same as with one line per operation, and an array of values gives the same `Sum`, `SampleCount`, average, and percentiles as the same values in separate lines. A batched data point carries the time of the flush, not the time of each operation.

3. **Metrics not appearing in CloudWatch** (`:564`). "1-256 characters" becomes "1-255 characters" (Requirement 9.4).

The page does not mention `TestHarness`, `_emit()` or the Operation instances (Requirement 9.6). The JSON sample is in a ` ```json ` fence, which the executable-example tests skip (`test/documentation/property/bug-condition-exploration-tests.jest.mjs:158-205`).

### JSDoc (Requirement 9.5)

As described under [`MetricsHelper.js`](#jsdoc-requirements-85-and-95) and [`PowertoolsInit.js`](#srclibtoolspowertoolsinitjs-changed-internal), and the comment in [`index.d.ts`](#typeslibtoolsindexdts-comment-only). Every `@example` uses only `new MetricsHelper()`, the five record methods, `flush()`, `isActive`, `instance` and `tools.flushMetrics()`, which exist after the change. `npm test -- test/documentation/` checks parameter names, return types and examples.

### `scripts/README.md` (Requirement 9.7)

Two sections after `### verify-coldstart.mjs`, in its form:

- **`### Live-verification library (scripts/lib/verify-live/)`**: what it holds (the modules of [Layout](#layout-of-scriptslibverify-live)), that each script passes a suite definition with its prefix, handler, packages, fix check, conditions, evaluators and report, that it runs every program with an argument array and adds no dependency, and that new suites name their resources `cachedata-verify-<suite>-<runId>`.
- **`### verify-metrics-batching.mjs`**: one paragraph on what it checks and creates (`cachedata-verify-metrics-<runId>`, no table or bucket), a ` ```bash ` usage block (`--dry-run`, a run, `--cleanup <runId>`), the options list, the report location `./.verify-output/<runId>/report.md`, the exit codes, and a link to `.kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/VERIFICATION.md`.

The existing `verify-coldstart.mjs` section does not change.

## CHANGELOG plan

The Final Task repeats the version lookup (Requirement 10.1), runs `git diff CHANGELOG.md` before and after, and adds two entries to `## v1.4.2 (unreleased)`, changing no other line (Requirement 10.6). The issues URL uses the `bugs.url` form of `package.json`, `https://github.com/63klabs/cache-data/issues` (Requirement 10.5).

Under `### Changed`, after the entry that starts `**An unset \`CACHE_DATA_POWERTOOLS*\` variable means off**`, so the Powertools entries stay together:

```markdown
- **Powertools metrics are written once per operation per flush** - With Powertools metrics on, every cache read, cache write and endpoint request wrote its own EMF log line, with the same `_aws` header each time. A function that calls `Response.finalize()` or `tools.flushMetrics()` now writes at most one EMF line per `operation` value per flush, from the first flush in each execution environment on, plus one more each time a metric reaches 100 values. Until that first flush, and in a handler that never flushes, each operation keeps its own line, so no metric is lost. With `AWS_LAMBDA_MAX_CONCURRENCY` set, as on Lambda Managed Instances, the output is unchanged. Metric names, dimensions and CloudWatch series are unchanged, and a batched data point carries the time of the flush. Only functions opted in to the Powertools integration with metrics on are affected. A tool that parses the EMF lines itself must accept an array of values for a metric. [Spec: 1-4-2-powertools-metrics-one-emf-document-is-written](.kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/) addresses [#282](https://github.com/63klabs/cache-data/issues/282)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
```

Under `### Fixed`, after the `**\`ColdStart\` metric is recorded once per on-demand execution environment**` entry and its sub-bullet:

```markdown
- **A 256-character metrics namespace turns metrics off** - The namespace checks accepted 1 to 256 characters, but CloudWatch accepts at most 255, so a 256-character `POWERTOOLS_METRICS_NAMESPACE`, or service name when no namespace is set, wrote EMF lines whose metrics CloudWatch did not publish. Such a namespace now turns metrics off with the `Invalid namespace` warning, and the documented limit is 1 to 255 characters. Affects v1.3.15 through v1.4.1 only for applications that started the Powertools integration themselves. [Spec: 1-4-2-powertools-metrics-one-emf-document-is-written](.kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/) addresses [#282](https://github.com/63klabs/cache-data/issues/282)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
```

The Changed entry covers each point of Requirement 10.3, and the Fixed entry each point of Requirement 10.4.

## Live-function verification

### Design probe (G5)

Run on 2026-12-19 from the repository root, before any script code exists (Requirement 13.22). It blocks every network entry point Node offers, makes every AWS SDK v3 client refuse with `AccessDeniedException`, stubs the HTTP call of the endpoint, and reads the EMF lines that the real Powertools package writes.

```bash
env -i PATH="$PATH" HOME="$HOME" AWS_REGION=us-east-1 CACHE_DATA_POWERTOOLS_METRICS=true POWERTOOLS_SERVICE_NAME=probe-service node -e "$(cat <<'EOF'
"use strict";
const https = require("node:https"), http = require("node:http"), net = require("node:net"), tls = require("node:tls");
const networkCalls = [];
for (const [name, mod, fn] of [["https.request", https, "request"], ["https.get", https, "get"], ["http.request", http, "request"], ["http.get", http, "get"], ["net.connect", net, "connect"], ["net.createConnection", net, "createConnection"], ["tls.connect", tls, "connect"]]) {
	mod[fn] = () => { networkCalls.push(name); throw new Error(`probe: network call blocked (${name})`); };
}
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient } = require("@aws-sdk/lib-dynamodb");
const { S3Client } = require("@aws-sdk/client-s3");
const sdkCalls = [];
for (const base of new Set([DynamoDBClient, DynamoDBDocumentClient, S3Client].map((C) => Object.getPrototypeOf(C.prototype)))) {
	base.send = async function (command) {
		sdkCalls.push(command.constructor.name);
		const error = new Error("User: arn:aws:sts::123456789012:assumed-role/x/y is not authorized to perform this action");
		error.name = "AccessDeniedException"; error.$metadata = { httpStatusCode: 400 };
		throw error;
	};
}
const emf = [];
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = (chunk) => {
	for (const line of String(chunk).split("\n")) { try { const doc = JSON.parse(line); if (doc && doc._aws) { emf.push(doc); } } catch {} }
	return true;
};
console.error = () => {}; console.warn = () => {}; console.info = () => {}; console.debug = () => {};
const { tools, cache, endpoint } = require("./src/index.js");
tools.ApiRequest.prototype.send = async function () { return tools.ApiRequest.responseFormat(true, 200, "SUCCESS", { "content-type": "text/plain" }, "203.0.113.10\n"); };
const runId = "3fa9c01b";
cache.Cache.init({
	dynamoDbTable: `cachedata-verify-metrics-${runId}-cache`,
	s3Bucket: `cachedata-verify-metrics-${runId}-cache`,
	secureDataKey: require("node:crypto").randomBytes(32),
	idHashAlgorithm: "sha256"
});
(async () => {
	const results = [];
	for (let i = 1; i <= 2; i++) {
		const cachePolicy = { hostId: "checkip.amazonaws.com", pathId: "/", profile: "default", overrideOriginHeaderExpiration: true, defaultExpirationInSeconds: 300, expirationIsOnInterval: false, headersToRetain: "", hostEncryption: "public" };
		const connection = { method: "GET", protocol: "https", host: "checkip.amazonaws.com", path: "/", parameters: { probe: String(i) }, headers: {} };
		const before = emf.length;
		const c = await cache.CacheableDataAccess.getData(cachePolicy, endpoint.send, connection, null, { path: "probe", id: String(i) });
		results.push({ call: i, status: c.getStatus(), statusCode: c.getStatusCode?.(), ops: emf.slice(before).map((d) => `${d.operation}:${Object.keys(d).filter((k) => !["_aws", "service", "operation"].includes(k)).join("+")}`) });
	}
	write(JSON.stringify({ powertools: tools.PowertoolsInit.getState(), results, sdkCalls, networkCalls, dimensions: [...new Set(emf.map((d) => JSON.stringify(d._aws.CloudWatchMetrics[0].Dimensions)))] }, null, 1) + "\n");
})();
EOF
)"
```

Result, condensed:

```text
powertools: { tracer: false, logger: false, metrics: true }
call 1: status "original", statusCode 200, ops [cache-read:CacheMiss+ReadLatency, endpoint-request:EndpointLatency, cache-write:WriteLatency]
call 2: status "original", statusCode 200, ops [cache-read:CacheMiss+ReadLatency, endpoint-request:EndpointLatency, cache-write:WriteLatency]
sdkCalls: [GetCommand, PutCommand, GetCommand, PutCommand]
networkCalls: []
dimensions: [[["service","operation"]]]
```

So with the table refused, `DynamoDbCache.read()` logs and resolves empty, `CacheData.read()` records a miss, the origin is called, and `CacheData.write()` records `WriteLatency` even though `PutCommand` is refused, because `DynamoDbCache.write()` resolves on error. S3 is not called for a body under the 10 KB default. No path skips an operation, so D5 stands and the conditions use `getData()` calls (Requirement 13.22).

**`Cache.init()` parameters of the handler** (Requirement 13.22):

```javascript
cache.Cache.init({
	dynamoDbTable: process.env.VERIFY_CACHE_NAME,   // cachedata-verify-metrics-<runId>-cache, never created
	s3Bucket: process.env.VERIFY_CACHE_NAME,        // same name, never created, never called for small bodies
	secureDataKey: crypto.randomBytes(32),           // throwaway key; the cache policy is public, so nothing is encrypted
	idHashAlgorithm: "sha256"
});
```

No `useInMemoryCache` and no `CACHE_USE_IN_MEMORY`, so every `getData()` reaches `CacheData.read()` (G4). The handler returns `Cache.info().useInMemoryCache`, and the responses check requires `false`.

### Shared library (Requirement 12)

#### Layout of `scripts/lib/verify-live/`

| File | Comes from | Role | Pure |
|------|------------|------|------|
| `aws-cli.mjs` | `verify-coldstart/aws-cli.mjs`, unchanged | `AwsCli`, `AwsCliError`, `isNotFound()`, `isAccessDenied()`, `missingAction()` | No |
| `process-runner.mjs` | moved, unchanged | `runProgram()`, `CommandError` | No |
| `zip.mjs` | moved, unchanged | `crc32()`, `createZip()` | Yes |
| `poll.mjs` | moved, unchanged | `pollUntil()`, `retryWhile()`, `defaultSleep()` | Yes |
| `log-analysis.mjs` | moved, plus two functions | `parseEmfLine()`, `analyzeStream()`, `initLinesText()`, `parseInsightsResults()`, `countLines()`, `toNumber()`, `isEmptyCell()`, `countFromRows()`, `isSettled()`, and new `segmentByInvocation()` and `valueCount()` | Yes |
| `logs.mjs` | moved; queries become a parameter | `runQuery()`, `readNewStreams()`, `collectLogs({ aws, logGroup, queries, startMs, sleep })` where `queries` maps names to query strings | No |
| `metrics.mjs` | generic part of `verify-coldstart/metrics.mjs` | `getMetricStatistics({ aws, namespace, metricName, dimensions, statistics, startMs })`, `pollMetrics({ fn, isDone, ... })` | No |
| `options.mjs` | generic part of `verify-coldstart/options.mjs` | `RUN_ID_PATTERN`, `RUNTIMES`, `ARCHITECTURES`, `DEFAULT_OUT_DIR`, `isValidRunId()`, `generateRunId()`, `resourceNames(prefix, runId)`, `parseArgs(argv, env, { flags, validate })` | Yes |
| `build.mjs` | generic part of `verify-coldstart/build.mjs` | `parsePackOutput()`, `buildPackArgs()`, `buildPackage({ repoRoot, workDir, log, build })` | No |
| `resources.mjs` | generic part of `verify-coldstart/resources.mjs` | `BASIC_EXECUTION_POLICY_ARN`, `createRole({ aws, names, description })`, `createFunction({ ..., description })`, `setEnvironment()`, `cleanupProvisioned()`, `cleanupRun({ aws, names, listAliases })`, `isRolePropagationError()` | No |
| `runner.mjs` | generic part of `verify-coldstart/runner.mjs` | `invokeOnce()`, `invokeAll()`, `collectCondition()`, `runCondition(ctx, definition, suite)` | No |
| `plan.mjs` | generic part of `verify-coldstart/plan.mjs` | `UNRESOLVED`, `targetLines()`, `environmentLine()`, `renderCleanupPlan({ title, names, region, identity, extraTargets })` | Yes |
| `report.mjs` | generic part of `verify-coldstart/report.mjs` | `redact()`, `fence()`, `renderReport(model, layout)`, `summaryRow()`, `accountIdLeaks(texts, accountId)` | Yes |
| `cli.mjs` | the body of `scripts/verify-coldstart.mjs` | `runLiveVerification(suite, { argv, env, deps })`: options, preflight, Region, identity gate, plan, confirmation, build, create, conditions, `finally` cleanup, signals, report, exit code | No |
| `suite.mjs` | new | The `LiveSuite` typedef and `assertSuite(suite)`, which checks that every required field is present before anything runs | Yes |

Moves use `git mv` so the history of each module follows it. No module gains a dependency. Every program still runs through `runProgram()` (`execFile` with an argument array), and nothing in `src/`, `types/` or `package.json` changes (Requirement 12.8).

`resourceNames(prefix, runId)` throws `Invalid run id` unless `runId` matches `/^[0-9a-f]{8}$/`, and throws `Invalid resource prefix` unless `prefix` matches `/^[a-z][a-z0-9-]*-$/` and `prefix.length + 8` is at most 64, the limit for role and function names (Requirement 12.7). It returns `{ role, functionName, logGroup }`.

`cleanupRun({ aws, names, listAliases })` keeps the order and the `absent` rule of the Baseline. With `listAliases: false` it skips `list-aliases` and the alias steps, so the batching policy needs no `lambda:ListAliases` (F16).

#### Suite definition

```javascript
/**
 * What a live-verification script passes to runLiveVerification().
 * 
 * @typedef {Object} LiveSuite
 * @property {string} title - First line of the plan and the report, for example "ColdStart live-function verification"
 * @property {string} scriptPath - Printed in commands, for example "scripts/verify-coldstart.mjs"
 * @property {string} resourcePrefix - Prefix of the role and function name, for example "coldstart-verify-"
 * @property {string} usage - Text for --help and option errors
 * @property {(argv: string[], env: Object) => Object} parseArgs - Suite options on top of the shared ones
 * @property {(runId: string) => Object} resourceNames - Names of the run's resources
 * @property {{role: string, function: string}} descriptions - IAM and Lambda description strings
 * @property {boolean} listAliases - Whether cleanup lists and deletes aliases
 * @property {Object} build - { functionPackageName, handlerSource, installPackages, forbiddenPackages, checkFix }
 * @property {(build: Object, names: Object) => Object} setupFromBuild - Values of the Setup results block
 * @property {(options: Object) => Array<Object>} selectConditions - Conditions to run
 * @property {(definition: Object, context: Object) => Object<string, string>} buildEnvironment - All Lambda variables of a condition
 * @property {Object<string, string>} queries - Logs Insights queries by name
 * @property {(id: string) => string[]} queryNames - Queries a condition needs
 * @property {Object} hooks - Optional beforeCondition, runSteps, isComplete and afterCollect
 * @property {(id: string, collected: Object) => Object} evaluateCondition - Pure evaluator
 * @property {(id: string, checks: Array<Object>) => Object} makeResult - Result builder
 * @property {(results: Object, options: Object) => 0|1} exitCodeFor - Verdict rule
 * @property {Function} renderPlan - Plan text
 * @property {Function} renderCleanupPlan - Cleanup plan text
 * @property {(id: string, collected: Object) => Array<Object>} rawBlocks - Raw outputs of a condition
 * @property {(model: Object) => string} renderReport - Markdown report
 * @property {(model: Object) => string[]} summaryRows - Rows for the Summary of results table
 * @property {(options: Object) => Object} reportExtras - Model fields after accountId, for example { withC6 }
 * @property {boolean} failOnAccountIdInReport - Exit 1 when the account id survives redaction
 * @property {string} tmpPrefix - mkdtemp prefix
 */
```

This covers every item of Requirement 12.3: prefix, handler file (`build.handlerSource`), packages to install (`build.installPackages`), packages that must not be installed (`build.forbiddenPackages`), the fix check (`build.checkFix`), conditions, evaluators and report sections.

`build.checkFix({ functionDir, workDir, runProgram })` returns `{ values, failure }`. `buildPackage()` throws `new Error(failure)` when `failure` is not `null`, which happens before `run.created` is set, so nothing exists yet (Requirement 13.21). `buildPackage()` returns `{ zipPath, commit, treeStatus, npmLs, metricsVersion, fix: values }`.

`runCondition(ctx, definition, suite)` runs `hooks.beforeCondition`, records the start time, runs `hooks.runSteps` when it returns a value and otherwise sets the environment, invokes and collects, runs `hooks.afterCollect`, then evaluates and builds the raw blocks. Its log lines are the Baseline's.

`runLiveVerification()` takes `deps` (`runProgram`, `AwsCli`, `fs`, `print`, `now`) with the real ones as defaults, so a unit test can run `--dry-run` and `--help` with dependencies that throw on use. In `finalize()`, the report model keeps the Baseline key order, with `suite.reportExtras(options)` spread after `accountId`, so the coldstart `report.json` is unchanged. When `suite.failOnAccountIdInReport` is set and `accountIdLeaks([markdown, json], accountId)` is true, the script writes neither text, writes a `report.md` that says only that redaction failed, prints the same, and raises an exit code of 0 to 1 (Requirement 13.19).

#### What stays in `scripts/lib/verify-coldstart/`

| File | Content after the move |
|------|------------------------|
| `conditions.mjs` | Unchanged (Requirement 12.2) |
| `evaluators.mjs` | Unchanged except its import of `log-analysis.mjs`, which points to `../verify-live/` |
| `lambda-handler.cjs` | Unchanged, so the handler path in the sibling VERIFICATION.md (`:119`) stays correct |
| `suite.mjs` | New. `COLDSTART_SUITE`, the Baseline queries A, B, C, D and R and `QUERIES_BY_CONDITION`, and `checkFix()`: the `markWarm` count must be 0 and the `lambda-init` count 1 or more, with the Baseline message `The package does not hold the fix: markWarm count ...` |
| `steps.mjs` | New. The C3 quiet gap (`beforeCondition`), the C3 metric polling (`afterCollect`) and the C6 provisioned-concurrency steps (`runSteps`), moved from `runner.mjs` with their log lines |
| `options.mjs` | `USAGE` unchanged; `parseArgs(argv, env)`, `resourceNames(runId)`, `isValidRunId()`, `generateRunId()` and the constants, bound to `coldstart-verify-`, `--with-c6` and the alias `verify-pc`, with the Baseline signatures and results |
| `plan.mjs` | `renderPlan()` and `renderCleanupPlan()`, text unchanged, built from the shared helpers |
| `report.mjs` | `summaryRows()`, `setupResultsBlock()`, `rawBlocks()` and `renderReport(model)`, unchanged in output, on the shared core; `redact()` and `fence()` re-exported |
| `resources.mjs` | `createRole()`, `createFunction()` and `cleanupRun({ aws, runId })` bound to the coldstart descriptions, names and `listAliases: true`; the other exports re-exported |
| `metrics.mjs` | `getColdStartDatapoints()` and `pollColdStartMetric()`, unchanged in arguments, on `getMetricStatistics()` |

`scripts/verify-coldstart.mjs` keeps its header comment and becomes a call of `runLiveVerification(COLDSTART_SUITE)`. Its options, usage text, prompt, plan, report, exit codes, resource names, cleanup mode and IAM actions do not change (Requirement 12.4).

#### Coldstart tests

The five files in `test/scripts/verify-coldstart/` keep every assertion and every call (Requirement 12.6). Only these imports change, to `../../../scripts/lib/verify-live/`:

| Test file | Imports that move |
|-----------|-------------------|
| `build-and-cli-args-tests.jest.mjs` | `aws-cli.mjs`, `build.mjs` (`buildPackArgs`, `parsePackOutput`), `logs.mjs` (`readNewStreams`, `runQuery`), `process-runner.mjs`, `runner.mjs` (`invokeOnce`) |
| `support-modules-tests.jest.mjs` | `log-analysis.mjs`, `poll.mjs`, `zip.mjs` |
| `resources-and-report-tests.jest.mjs` | `aws-cli.mjs` |

Imports of `conditions`, `evaluators`, `options`, `plan`, `report`, `resources` and `metrics` stay, because those files keep their coldstart exports. New tests of the shared modules go in `test/scripts/verify-live/` (see [Tests of the automation](#tests-of-the-automation)).

#### Equality check (Requirement 12.5)

Before the first move and after the last, from the repository root:

```bash
out=$(node scripts/verify-coldstart.mjs --dry-run --region us-east-1)
run=$(printf '%s\n' "$out" | grep -oE 'Run id: +[0-9a-f]{8}' | awk '{print $3}')
printf '%s\n' "$out" | sed -e "s/$run/<runId>/g" | sha256sum
```

Both must print `206a7120c712e1da936419db34bf43884bcddedac4eb0bfbf31ed66380f9f48d` (F18). The task also compares `--help` output byte for byte.

### Batching script (Requirement 13)

```bash
node scripts/verify-metrics-batching.mjs --region us-east-1 --yes
```

#### Layout of `scripts/lib/verify-metrics-batching/`

| File | Role | Pure |
|------|------|------|
| `conditions.mjs` | M1 to M6: id, run, title, anchor, summary text, environment, payload, invocations, mode, expected state, queries | Yes |
| `evaluators.mjs` | `evaluateM1()` to `evaluateM6()`, `evaluateCondition()`, `makeResult()`, `exitCodeFor()`, `evaluateFixCheck()` | Yes |
| `invocations.mjs` | `attributeInvocations(streams, responses)`: per response, the stream, its EMF documents between `START RequestId: <id>` and `REPORT RequestId: <id>`, and its position in the stream | Yes |
| `options.mjs` | `USAGE`, `parseArgs()` with no suite flag, `resourceNames()` bound to `cachedata-verify-metrics-`, `cacheName(runId)` (`cachedata-verify-metrics-<runId>-cache`), `serviceName(runId, id)` (`cachedata-verify-metrics-<runId>-m1`) | Yes |
| `plan.mjs` | `renderPlan()`, `renderCleanupPlan()` | Yes |
| `report.mjs` | `summaryRows()`, `setupResultsBlock()`, `rawBlocks()`, `renderReport()` | Yes |
| `metrics.mjs` | `expectedStatistics(collected)` (pure) and `pollConditionMetrics()` on `getMetricStatistics()` | Mixed |
| `suite.mjs` | `BATCHING_SUITE`, queries, `checkFix()` | No |
| `lambda-handler.cjs` | The test handler | No |
| `fix-check-child.cjs` | Child script for the behavioral fix check, copied next to the installed package, not into the zip | No |

`scripts/verify-metrics-batching.mjs` is the entry: a header comment with the exit codes, then `runLiveVerification(BATCHING_SUITE)`.

#### Options and exit codes

`--region <region>`, `--profile <profile>`, `--runtime nodejs22.x|nodejs24.x` (default `nodejs22.x`), `--arch x86_64|arm64` (default `x86_64`), `--out <dir>` (default `./.verify-output`), `--yes`, `--dry-run`, `--cleanup <runId>` and `--help`. Anything else, or an invalid value, prints the usage and exits 2 (Requirement 13.6). `--cleanup` is checked against `/^[0-9a-f]{8}$/` in `parseArgs()`, before any AWS CLI call (Requirement 13.12.1).

Exit codes are the coldstart ones: `0` every check of M1 to M6 passed, `1` a check failed, a condition stopped on an error, or the account id survived redaction, `2` refused to start and nothing was created, `3` the run stopped on an error and deleted what it created, `4` a deletion failed, `130` and `143` after `SIGINT` and `SIGTERM`. `4` takes precedence (Requirement 13.7).

#### Flow

The shared flow of the coldstart script (Requirements 13.5, 13.10 to 13.13):

1. Parse options. `--help` prints the usage. `--dry-run` prints the plan with `<resolved at run time>` for the account and exits 0, before any program runs, any file is written or any network call is made (Requirement 13.11).
2. Preflight: Node.js 20 or later, AWS CLI v2, npm. Region from `--region`, `AWS_REGION`, `AWS_DEFAULT_REGION`, then `aws configure get region`. The `--out` directory, if inside the repository, must be ignored by Git (`git check-ignore`), otherwise exit 2.
3. Identity gate: `aws sts get-caller-identity`. Failure is exit 2.
4. Plan: account id, Region, profile, caller ARN, run id, the role and function `cachedata-verify-metrics-<runId>` with their settings, the log group Lambda creates, the table and bucket name `cachedata-verify-metrics-<runId>-cache` that the function is pointed at and that are never created, the two URLs the function calls, M1 to M6 with their variables and invocations, the report path, and the duration of 25 to 45 minutes.
5. Confirmation: `--yes`, or a typed `yes` on a terminal. Otherwise exit 2.
6. Build and fix check. Failure is exit 3 before anything exists.
7. Create the role, attach `AWSLambdaBasicExecutionRole`, create the function, wait for `Active`. From here a `finally` and the signal handlers run the cleanup.
8. Run M1 to M6 in order. An error inside a condition is a failed `run` check, and the next condition still runs.
9. Cleanup, then the report, then the exit code.

Waiting is always `pollUntil()` with a timeout, never a fixed sleep: logs every 15 seconds for up to 5 minutes per condition, metrics every 30 seconds for up to 10 minutes per condition (Requirement 13.13).

#### Deployment package and fix check

`buildPackage()` with:

- `functionPackageName`: `cachedata-verify-metrics-function`
- `installPackages`: the tarball of `npm pack` of the working tree, then `@aws-lambda-powertools/metrics@^2`
- `forbiddenPackages`: `@aws-lambda-powertools/logger`, `@aws-lambda-powertools/tracer`, `aws-xray-sdk-core`, so the Summary line is `tracer=none logger=off metrics=on` in M1 to M4
- `handlerSource`: `scripts/lib/verify-metrics-batching/lambda-handler.cjs`, copied to `index.js`

The zip holds `index.js`, `package.json` and `node_modules/`, as in the Baseline. The AWS SDK comes from the Lambda runtime.

**Fix check** (Requirement 13.21). Two parts, both on the installed package in `<workDir>/function`:

1. **Text.** The installed `node_modules/@63klabs/cache-data/src/lib/utils/MetricsHelper.js` has exactly one line containing `NAMESPACE_MAX_LENGTH = 255`.
2. **Behavior.** `fix-check-child.cjs` is copied to `<workDir>/function/fix-check.cjs` (outside the zip filter) and run with `runProgram(process.execPath, ["fix-check.cjs"], { cwd: functionDir, timeoutMs: 30000, env })`, where `env` is `process.env` without `POWERTOOLS_DEV`, `POWERTOOLS_METRICS_DISABLED` and `AWS_LAMBDA_MAX_CONCURRENCY`. The child requires `@63klabs/cache-data/src/lib/utils/MetricsHelper.js` from the installed package, captures `process.stdout`, and on `new MetricsHelper("CacheDataVerifyFixCheck", "fix-check")` calls `recordEndpointRequest(1, 200)`, `flush()`, `recordEndpointRequest(2, 200)`, `recordEndpointRequest(3, 503)` and `flush()`, counting the documents after each step. It prints one line `FIXCHECK {json}`.

`evaluateFixCheck()` (pure) passes only when the helper is active, the first record wrote 1 document, the first flush 0, the next two records 0, and the last flush exactly 1 document with `operation` `endpoint-request`, `EndpointLatency` `[2,3]` and `EndpointError` 1. The Baseline package writes two documents during the last two records, so it fails. The failure message names the counts: `The package does not hold the batching fix: documents per step 1,0,1,1,0 (expected 1,0,0,0,1)`.

#### Resources

| Resource | Created with | Settings |
|----------|--------------|----------|
| IAM role `cachedata-verify-metrics-<runId>` | `aws iam create-role`, trust for `lambda.amazonaws.com`, no tags | Description `Throwaway role for the metrics batching live-function verification` |
| Policy attachment | `aws iam attach-role-policy` with `arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole` | The only policy. No DynamoDB, S3 or SSM access |
| Function `cachedata-verify-metrics-<runId>` | `aws lambda create-function`, no tags | Runtime and architecture from the options, `index.handler`, 512 MB, 30 s, `LogFormat=Text`, tracing `PassThrough`, no layer, no VPC, `VERIFY_RUN=setup` |
| Log group `/aws/lambda/cachedata-verify-metrics-<runId>` | Lambda, on the first invocation | Deleted by the cleanup |

Nothing else is created: no table, bucket, alias, version or provisioned concurrency (Requirements 13.8 and 13.9). `cleanupRun()` deletes the function, the log group, the policy attachment and the role by exact name, with `listAliases: false`. `--cleanup <runId>` runs only that and exits 0 when everything is deleted or absent (Requirement 13.12).

#### Handler

```javascript
"use strict";
/* global setTimeout */
// Test handler for the metrics batching verification. verify-metrics-batching.mjs copies this file
// to index.js in the deployment package. See
// .kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/VERIFICATION.md.

// Required at module scope, so the package loads during the Lambda Init phase
const crypto = require("node:crypto");
const { tools, cache, endpoint } = require("@63klabs/cache-data");

const MAX_CALLS = 20;
const MAX_DELAY_MS = 10000;
const WRITE_STATUSES = new Set(["original", "original:cache-expired", "cache:original-same-as-cache", "original:cache-update-forced"]);

// The table and bucket are never created, and the role cannot reach them (D5)
cache.Cache.init({
	dynamoDbTable: process.env.VERIFY_CACHE_NAME,
	s3Bucket: process.env.VERIFY_CACHE_NAME,
	secureDataKey: crypto.randomBytes(32),
	idHashAlgorithm: "sha256"
});

let invocationInEnvironment = 0;

exports.handler = async (event, context) => { /* ... */ };
```

Per invocation (Requirement 13.15):

1. Increment `invocationInEnvironment`. Read `getDataCalls`, `okCalls`, `errorCalls` and `delayMs` from the payload as integers, clamped to 0 to 20 (0 to 10,000 for the delay).
2. Make `getDataCalls` calls of `cache.CacheableDataAccess.getData()` with the public cache policy and the `checkip.amazonaws.com` connection of the probe, and an API function that calls `endpoint.send(connection, data)`, counts the call and records its `statusCode`. Count a cache read per call and a cache write per call whose `getStatus()` is in `WRITE_STATUSES`, and record the statuses.
3. Make `okCalls` calls of `endpoint.send({ uri: VERIFY_ENDPOINT_URI })` and `errorCalls` calls of `endpoint.send({ uri: VERIFY_ERROR_URI })`, counting each and recording its `statusCode`.
4. Flush with `tools.flushMetrics()` according to `VERIFY_FLUSH`: `always`; `never`; or `skip-once`, which skips the flush only when `invocationInEnvironment` is 2.
5. Wait `delayMs`, so parallel invocations need separate environments.
6. Return, and log as `VERIFY {json}`: `run`, `flushMode`, `flushed`, `invocationInEnvironment`, `initType`, `maxConcurrencySet` (`"AWS_LAMBDA_MAX_CONCURRENCY" in process.env`), `state` (`tools.PowertoolsInit.getState()`), `useInMemoryCache` (`cache.Cache.info().useInMemoryCache`), `counts` (`{ cacheReads, cacheWrites, endpointCalls }`), `endpointStatuses`, `cacheStatuses` and `requestId`.

The handler logs no event content and no environment value other than `VERIFY_RUN` and the flush mode.

#### Conditions

Every condition sets all of the function's variables in one call. Every condition sets `POWERTOOLS_SERVICE_NAME=cachedata-verify-metrics-<runId>-<run>` (Requirement 13.14), `POWERTOOLS_METRICS_NAMESPACE=CacheDataVerify`, `VERIFY_RUN=<run>`, `VERIFY_CACHE_NAME=cachedata-verify-metrics-<runId>-cache`, `VERIFY_ENDPOINT_URI=https://checkip.amazonaws.com/` and `VERIFY_ERROR_URI=https://s3.amazonaws.com/cachedata-verify-metrics-<runId>-cache/verify-missing` (F15). No `AWS_LAMBDA_MAX_CONCURRENCY`, `POWERTOOLS_DEV`, `POWERTOOLS_METRICS_DISABLED`, `CACHE_USE_IN_MEMORY` or X-Ray variable is set.

| Id | Title (VERIFICATION.md heading) | Variables besides the common ones | Invocations | Payload | Expected `state` |
|----|---------------------------------|-----------------------------------|-------------|---------|------------------|
| M1 | Flush on every invocation | `CACHE_DATA_POWERTOOLS_METRICS=true`, `VERIFY_FLUSH=always` | 4, one after another | `{"getDataCalls":3,"okCalls":1,"errorCalls":1}` | `{tracer:false, logger:false, metrics:true}` |
| M2 | Handler never flushes | `CACHE_DATA_POWERTOOLS_METRICS=true`, `VERIFY_FLUSH=never` | 3, one after another | same | same |
| M3 | Flush skipped on one invocation | `CACHE_DATA_POWERTOOLS_METRICS=true`, `VERIFY_FLUSH=skip-once` | 4, one after another | same | same |
| M4 | ColdStart is unchanged | `CACHE_DATA_POWERTOOLS_METRICS=true`, `VERIFY_FLUSH=always` | 3 at the same time | same, plus `"delayMs":5000` | same |
| M5 | Opted in, with metrics turned off | `CACHE_DATA_POWERTOOLS=true`, `CACHE_DATA_POWERTOOLS_METRICS=false`, `VERIFY_FLUSH=always` | 2, one after another | same | all `false` |
| M6 | Not opted in | `VERIFY_FLUSH=always` | 2, one after another | same | all `false` |

Each invocation makes 3 cache reads, 3 cache writes and 5 endpoint requests, of which 1 returns 404 or 403. Every count stays under 100, so no document comes from the 100-value rule.

#### Checks

Invocation attribution: `attributeInvocations()` finds, for each response, the new stream that holds `START RequestId: <requestId>`, and takes the EMF documents after that line and before `REPORT RequestId: <requestId>`. Documents before the first `START` belong to Init. `valueCount(doc, name)` is the array length, 1 for a single value, 0 when absent.

Stream selection: the evaluators check only the new streams that `selectConditionStreams()` keeps, the streams that hold a `START RequestId:` line of one of the condition's responses, and only the Insights rows that `rowsInStreams()` keeps, the rows whose `@logStream` is one of those streams (rows without `@logStream` are kept). Every other new stream is named in a note of the condition result. Run `5617938d` showed why: during M5, Lambda started an environment with M3's settings that received no invocation, and its `metrics=on` start-up line and `ColdStart` document failed `start-up-line` and `no-emf`. `isComplete()` counts Query A rows the same way. In the table below, "new stream" means a kept stream.

"Expected per operation" for one invocation, from its response: `cache-read` holds `CacheMiss` plus `CacheHit` values equal to `counts.cacheReads` and as many `ReadLatency` values; `cache-write` holds `counts.cacheWrites` `WriteLatency` values; `endpoint-request` holds `counts.endpointCalls` `EndpointLatency` values and as many `EndpointError` values as `endpointStatuses` entries of 400 or more.

| Condition | Check id | Passes when |
|-----------|----------|-------------|
| M1 to M6 | `responses` | The expected number of responses, each with the condition's `run`, `flushMode` and `state`, `useInMemoryCache` `false`, `maxConcurrencySet` `false`, and `counts` of 3, 3 and 5 |
| M1 to M6 | `logs-arrived` | The new streams and Query R each hold at least one `REPORT` line per invocation |
| M1 to M3 | `invocations-found` | Every response's `requestId` has a `START` and a `REPORT` line in one new stream |
| M1, M3 | `immediate-first` | Every invocation with `invocationInEnvironment` 1 wrote one document per record call: `counts.cacheReads` `cache-read`, `counts.cacheWrites` `cache-write` and `counts.endpointCalls` `endpoint-request` documents, each with single values |
| M1 | `batched-later` | At least one invocation has `invocationInEnvironment` above 1, and each such invocation wrote exactly one document for each operation, with the expected value counts. More than one document for an operation fails with a detail that names the invocation, the operation and the count (Requirement 13.17) |
| M2 | `immediate-all` | Every invocation wrote one document per record call, as `immediate-first` |
| M3 | `skipped-writes-nothing` | At least one response has `flushed` `false`, and each such invocation wrote no document |
| M3 | `carried-over` | The invocation after each skipped one, in the same stream, wrote exactly one document per operation, with value counts equal to its own expected counts plus the skipped invocation's. When the skipped invocation is the last in its stream, the check fails with "the skipped invocation had no later invocation in its environment; run again" |
| M1 to M3 | `endpoint-error` | The `EndpointError` values of the condition's documents add up to the number of statuses of 400 or more. When no status of 400 or more was received, it fails with "no endpoint status of 400 or more was received, so EndpointError was not checked" (Requirement 13.16) |
| M1 to M4 | `dimensions` | Every EMF document has `Dimensions` `[["service","operation"]]`, the condition's service, an `operation` of the four values, and only metric names of that operation |
| M1 to M4 | `no-empty-warning` | No line of the new streams contains `No application metrics to publish`, and Query W counts 0 (Requirement 13.17) |
| M1 to M3 | `metric-counts` | For each pair of operation and metric, the CloudWatch `SampleCount` summed over the condition's data points equals the expected total from the responses; the `Sum` of `CacheMiss` and `EndpointError` equals that count; the `Sum` of each latency metric equals the sum of its values in the condition's documents; `CacheHit` has no data point |
| M4 | `init-order` | In every new stream: `INIT_START`, then `[PowertoolsInit] tracer=none logger=off metrics=on`, then exactly one `ColdStart` document, then the first `START RequestId:` |
| M4 | `coldstart-document` | Every `ColdStart` document holds only `ColdStart` 1, `Metrics` `[{"Name":"ColdStart","Unit":"Count"}]`, `Dimensions` `[["service","operation"]]`, `operation` `lambda-init` and the M4 service (Requirement 6.2) |
| M4 | `no-coldstart-after-start` | No stream has a `ColdStart` document after its first `START RequestId:` |
| M4 | `query-a-b` | Query A rows (`ColdStart` lines) equal Query B `newEnvironments`, and every row has `operation` `lambda-init` |
| M4 | `metric-sum` | The CloudWatch `Sum` of `ColdStart` for the M4 service and `operation=lambda-init` equals Query B `newEnvironments` |
| M5 | `start-up-line` | Every new stream has `[PowertoolsInit] tracer=none logger=off metrics=off` between `INIT_START` and the first `START RequestId:` |
| M6 | `no-start-up-line` | No new stream has a `[PowertoolsInit]` line |
| M5, M6 | `no-emf` | Query D has no row, and no stream has an EMF line |

`metric-counts` uses the latency values in the logs because the handler cannot know the durations the package measured. The logged values are themselves checked against the handler's counts by the per-invocation checks, so the chain is handler counts, then logs, then CloudWatch (Requirement 13.16).

**Queries.**

| Name | Query | Used by |
|------|-------|---------|
| A | `fields @timestamp, @logStream, operation, ColdStart \| filter ispresent(ColdStart) \| sort @timestamp asc` | M4 |
| B | `filter @type = "REPORT" and ispresent(@initDuration) \| stats count() as newEnvironments` | M1 to M4 |
| D | `fields @timestamp, @logStream, @message \| filter @message like /"_aws"/ \| sort @timestamp asc` | M5, M6 |
| R | `filter @type = "REPORT" \| stats count() as reports` | All |
| W | `filter @message like /No application metrics to publish/ \| stats count() as warnings` | M1 to M4 |

**Settling.** Collection stops when `isSettled()` holds and every response's `requestId` has its `REPORT` line (`hooks.isComplete`), or, for M4, when Query A rows equal Query B, or when two consecutive polls are identical, or at the timeout. The negative checks of M5 and M6 count only when `logs-arrived` passed (Requirement 13.13).

**CloudWatch Metrics.** For M1 to M3, `afterCollect` polls `get-metric-statistics --namespace CacheDataVerify --metric-name <name> --dimensions Name=service,Value=<condition service> Name=operation,Value=<op> --period 60 --statistics SampleCount Sum` from the condition's start for the six metrics, every 30 seconds, until every `SampleCount` equals its expected value or 10 minutes pass. For M4 it polls `ColdStart` with `--statistics Sum` until the sum equals `newEnvironments`. Because the service name holds the run id and the condition id, no other data point can match, so the coldstart script's 70-second quiet gap is not needed.

#### Report

`<out>/<runId>/report.md` and `report.json`, written in the `finally`, in the coldstart form: header, verdict table, Summary rows, Setup results, one section per condition and the cleanup steps. Every log line, response and error message reaches the report through the rendered text, and the whole Markdown and JSON pass through `redact()` (Requirement 13.19).

- **Summary rows** in the Summary of results format, for example `| [M1](#m1-flush-on-every-invocation) | One EMF line per operation per flush after the first flush, no metric lost | Yes | Pass (script run 3fa9c01b, 2026-12-20) |`. The first three cells come from `conditions.mjs`, and a test compares them with the table in VERIFICATION.md (Requirement 13.20).
- **Setup results** lines: `Commit (git rev-parse --short HEAD)`, `Working tree clean (git status --short output, or "clean")`, `NAMESPACE_MAX_LENGTH = 255 lines in the installed MetricsHelper.js (expected 1)`, `Batching fix check of the installed package (expected pass)` with the documents per step, `Installed @aws-lambda-powertools/metrics version`, `npm ls @aws-lambda-powertools/metrics`, `Function name`, `Region`, `Runtime`, `Architecture`, `Log format: Text` (Requirement 13.20).
- **Per condition:** start time, result, the checks table, and raw blocks in the order of the condition's results block: responses; a per-invocation table (request id, stream, position, flushed, documents and value counts per operation); the EMF lines of each invocation; the Query outputs; and for M1 to M4 the `get-metric-statistics` outputs.

#### AWS permissions of the Tester's credentials

| Service | Actions |
|---------|---------|
| STS | `sts:GetCallerIdentity` |
| IAM | `iam:CreateRole`, `iam:AttachRolePolicy`, `iam:DetachRolePolicy`, `iam:DeleteRole`, `iam:PassRole` |
| Lambda | `lambda:CreateFunction`, `lambda:GetFunctionConfiguration`, `lambda:UpdateFunctionConfiguration`, `lambda:InvokeFunction`, `lambda:DeleteFunction` |
| CloudWatch Logs | `logs:StartQuery`, `logs:GetQueryResults`, `logs:DescribeLogStreams`, `logs:GetLogEvents`, `logs:DeleteLogGroup` |
| CloudWatch | `cloudwatch:GetMetricStatistics` |

No DynamoDB or S3 action (Requirement 13.2). The example policy for VERIFICATION.md:

```json
{
	"Version": "2012-10-17",
	"Statement": [
		{ "Effect": "Allow", "Action": "sts:GetCallerIdentity", "Resource": "*" },
		{
			"Effect": "Allow",
			"Action": ["iam:CreateRole", "iam:DeleteRole"],
			"Resource": "arn:aws:iam::ACCOUNT_ID:role/cachedata-verify-*"
		},
		{
			"Effect": "Allow",
			"Action": ["iam:AttachRolePolicy", "iam:DetachRolePolicy"],
			"Resource": "arn:aws:iam::ACCOUNT_ID:role/cachedata-verify-*",
			"Condition": { "ArnEquals": { "iam:PolicyARN": "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole" } }
		},
		{
			"Effect": "Allow",
			"Action": "iam:PassRole",
			"Resource": "arn:aws:iam::ACCOUNT_ID:role/cachedata-verify-*",
			"Condition": { "StringEquals": { "iam:PassedToService": "lambda.amazonaws.com" } }
		},
		{
			"Effect": "Allow",
			"Action": [
				"lambda:CreateFunction", "lambda:GetFunctionConfiguration", "lambda:UpdateFunctionConfiguration",
				"lambda:InvokeFunction", "lambda:DeleteFunction"
			],
			"Resource": "arn:aws:lambda:*:ACCOUNT_ID:function:cachedata-verify-*"
		},
		{
			"Effect": "Allow",
			"Action": ["logs:StartQuery", "logs:DescribeLogStreams", "logs:GetLogEvents", "logs:DeleteLogGroup"],
			"Resource": [
				"arn:aws:logs:*:ACCOUNT_ID:log-group:/aws/lambda/cachedata-verify-*",
				"arn:aws:logs:*:ACCOUNT_ID:log-group:/aws/lambda/cachedata-verify-*:*"
			]
		},
		{ "Effect": "Allow", "Action": ["logs:GetQueryResults", "cloudwatch:GetMetricStatistics"], "Resource": "*" }
	]
}
```

The `iam:PolicyARN` condition limits attach and detach to the one managed policy the script uses, so a shared `cachedata-verify-*` prefix cannot be used to give a role more access. `logs:GetQueryResults` and `cloudwatch:GetMetricStatistics` support no resource limit.

**Cost.** Eighteen invocations of a few seconds, the Logs Insights scans of one small log group, `GetMetricStatistics` calls, and the custom metrics of four service names (about 24 series), billed per hour while they receive data. A few cents per run.

#### VERIFICATION.md structure

In the form of the sibling's file (Requirement 13.1):

1. Title, Status line (`Not run`), Plan, When to run, Who runs it, and the two rules paragraphs (agents and Tester).
2. **Summary of results**: rows M1 to M6, all Required `Yes`, Result empty.
3. **How to run**: Prerequisites (Node.js 20, npm, Git, AWS CLI v2, credentials for a non-production account, internet access from the function to `checkip.amazonaws.com` and `s3.amazonaws.com`, 25 to 45 minutes, cost); AWS permissions with the table and the example policy above; The command; the options and exit-code tables; What the script builds, creates and deletes; How to read the report; Copy the results into this file; If the script stops midway (`--cleanup <runId>`); Reference: what the conditions read (the queries, the handler fields).
4. **Setup results** block with the labels of the report's Setup results.
5. One section per condition, with the headings of the table above (anchors `m1-flush-on-every-invocation` to `m6-not-opted-in`): the exact variables, the invocation plan and payload, what to look for in the logs and metrics, the pass rule (the checks of that condition), and an empty **Results** block (Requirement 13.3).
6. **Cleanup** and **After all conditions** sections, as in the sibling.

#### Tests of the automation

Unit tests, no AWS or network call, no process except where noted (Requirement 13.18):

- `test/scripts/verify-metrics-batching/evaluators-tests.jest.mjs`: each of `evaluateM1()` to `evaluateM6()` and `evaluateFixCheck()` with a passing input and at least one failing input per check, including: a second document for one operation in a batched M1 invocation; an empty-store warning line; a skipped M3 invocation that is last in its stream; no status of 400 or more; a `SampleCount` one short; a `ColdStart` document that also holds `CacheMiss`; an EMF line in M5; a `[PowertoolsInit]` line in M6; logs not arrived; and `exitCodeFor()`.
- `test/scripts/verify-metrics-batching/support-modules-tests.jest.mjs`: `attributeInvocations()`, `parseArgs()` (valid, unknown option, `--with-c6` rejected, invalid run id, `--cleanup` pattern), `resourceNames()` and the other name functions, `renderPlan()` (account, Region, names, table and bucket name, no `aws` call), `expectedStatistics()`, `summaryRows()` against the table in VERIFICATION.md, `setupResultsBlock()`, `renderReport()` with an account id in a raw log line (redacted).
- `test/scripts/verify-metrics-batching/lambda-handler-integration-tests.jest.mjs`: runs `test/scripts/verify-metrics-batching/fixtures/handler-child.cjs` with `execFileSync(process.execPath, [...], { timeout: 30000 })`. The child creates a temporary directory holding `node_modules/@63klabs/cache-data` as a symbolic link to the repository root, copies the handler to `index.js`, blocks the network and refuses AWS calls as the design probe does, stubs `ApiRequest.prototype.send` to answer 200 for the `checkip` host and 404 for the S3 host, and invokes the handler three times with `VERIFY_FLUSH=skip-once`. The test asserts the returned counts (3, 3, 5), the statuses, `flushed` `true`, `false`, `true`, and the EMF documents per invocation (11, 0, 3). It also runs the behavioral fix check child against the repository and asserts that `evaluateFixCheck()` passes. The temporary directory is removed in `afterEach`.
- `test/scripts/verify-live/`: `resourceNames(prefix, runId)` (prefix rule, 64-character limit, run id rule); `cleanupRun()` with `listAliases: false` (no `list-aliases` call, exact names, `absent`); `segmentByInvocation()` and `valueCount()`; `getMetricStatistics()` arguments; `accountIdLeaks()`; `runLiveVerification()` with `--dry-run` and `--help` and dependencies that throw on use (exit 0, plan printed, no call); `assertSuite()` on both suites.

The existing tests in `test/scripts/verify-coldstart/` run unchanged except for the imports listed above.

#### Task gating

1. The live-verification task has agent items (create VERIFICATION.md from the structure above, implement, run `node --check` on every new script file, run the unit tests, run `--help` and `--dry-run`) and one Tester item that points to VERIFICATION.md. The agent does not run the script without `--help` or `--dry-run`, does not run `--cleanup`, calls no `aws` command, writes nothing in the results blocks, the Summary of results table or the Status line, and does not mark the Tester item complete (Requirements 13.23 and 13.24).
2. The Final Task starts only when the Summary of results table has a result for each of M1 to M6. Otherwise the agent stops and asks the user (Requirement 13.25).
3. If M6 failed, the agent reports that the v1.4.2 release is blocked and PLAN.md must be reopened, and does not start the Final Task. If any of M1 to M5 failed, the agent reports the recorded result and does not change the Implementation until the user decides (Requirement 13.26).

## Backwards compatibility

- **Public API.** No export of `src/index.js` or `src/lib/tools/index.js` changes. `tools.flushMetrics()` keeps its signature, guard and no-throw rule. The TypeScript change is a comment (Requirement 1.3).
- **Internal API.** `MetricsHelper.instance` returns the `lambda-init` instance instead of the only instance. `MetricsHelper` is in `src/lib/utils/`, `@private` and not exported, and nothing in `src/` reads `instance` (F10).
- **Environment.** The only new variable read is `AWS_LAMBDA_MAX_CONCURRENCY`, reserved and set by Lambda, read once per helper and never logged (Requirements 1.4 and 5.4).
- **Observable output.** For functions with metrics on that flush: fewer EMF lines, value arrays, and data points at the flush time. Metric names, units, dimension keys and values, namespace and service resolution do not change, so the CloudWatch series, dashboards and alarms are unchanged (Requirement 1.6). Functions that never flush, or run with `AWS_LAMBDA_MAX_CONCURRENCY` set, see no change. A 256-character namespace now turns metrics off.
- **Not opted in, or metrics off.** No new read, line or metric.
- **Performance.** A record call adds a `Map` lookup. In Batched mode it skips the per-call `JSON.stringify` and log write of the Baseline.
- **Rollback.** `CACHE_DATA_POWERTOOLS_METRICS=false`, or the previous package version.

## Files changed

| File | Change |
|------|--------|
| `src/lib/utils/MetricsHelper.js` | Per-operation instances, modes, `NAMESPACE_MAX_LENGTH = 255`, `OPERATIONS`, `isMultiConcurrency()`, `TestHarness` entries, JSDoc |
| `src/lib/tools/PowertoolsInit.js` | `isValidNamespace()` limit 255, `initMetrics()` text, `flushMetrics()` JSDoc |
| `types/lib/tools/index.d.ts` | The `flushMetrics()` comment |
| `docs/features/tools/powertools-integration.md` | Cost, Automatic flush, EMF sample, namespace limit |
| `CHANGELOG.md` | One Changed and one Fixed entry |
| `test/powertools/helpers/env-helper.mjs` | `AWS_LAMBDA_MAX_CONCURRENCY` |
| `test/powertools/helpers/emf-capture.mjs` | New |
| `test/powertools/unit/metrics-helper-tests.jest.mjs` | Updated |
| `test/powertools/unit/metrics-batching-unit-tests.jest.mjs` | New (file A) |
| `test/powertools/unit/namespace-limit-unit-tests.jest.mjs` | New (file B) |
| `test/powertools/property/metrics-batching-property-tests.jest.mjs` | New (file C) |
| `test/powertools/property/operation-dimension-property-tests.jest.mjs`, `latency-metric-accuracy-property-tests.jest.mjs`, `endpoint-error-metric-property-tests.jest.mjs`, `cache-hit-miss-exclusivity-property-tests.jest.mjs`, `namespace-validation-property-tests.jest.mjs` | Updated |
| `test/powertools/integration/full-powertools-integration-tests.jest.mjs` | Updated |
| `test/powertools/integration/powertools-module-load-integration-tests.jest.mjs` | `CLEARED_VARIABLES` and the batching case |
| `test/powertools/fixtures/powertools-load-child.cjs` | `batching` action |
| `scripts/verify-coldstart.mjs` | Calls the shared CLI |
| `scripts/lib/verify-coldstart/` | Generic modules moved out; `suite.mjs` and `steps.mjs` new; `options.mjs`, `plan.mjs`, `report.mjs`, `resources.mjs`, `metrics.mjs` bound to the shared code; `evaluators.mjs` import path |
| `scripts/lib/verify-live/` | New shared library |
| `scripts/verify-metrics-batching.mjs` | New |
| `scripts/lib/verify-metrics-batching/` | New |
| `scripts/README.md` | Two sections |
| `test/scripts/verify-coldstart/` | Import paths only |
| `test/scripts/verify-live/` | New |
| `test/scripts/verify-metrics-batching/` | New |
| `.kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/` | `design.md`, `tasks.md`, `VERIFICATION.md` (instructions only) |

This matches the list of Requirement 14.7.

## Validation plan

Before any test run, check for leftover Jest processes with `ps aux | grep -E "jest" | grep -v grep`.

1. `node --check` on every new or changed file under `scripts/`.
2. Each new or changed test file alone: `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>` (Requirement 14.4).
3. The property files under three seeds (Requirement 14.5):

   ```bash
   for seed in 101 202 303; do
     FC_SEED=$seed node --experimental-vm-modules ./node_modules/jest/bin/jest.js \
       test/powertools/property/metrics-batching-property-tests.jest.mjs \
       test/powertools/property/namespace-validation-property-tests.jest.mjs \
       test/powertools/property/operation-dimension-property-tests.jest.mjs \
       test/powertools/property/latency-metric-accuracy-property-tests.jest.mjs \
       test/powertools/property/endpoint-error-metric-property-tests.jest.mjs \
       test/powertools/property/cache-hit-miss-exclusivity-property-tests.jest.mjs || break
   done
   ```

4. The coldstart equality check and `--help` comparison (Requirement 12.5), then `node scripts/verify-metrics-batching.mjs --help` and `--dry-run --region us-east-1`, with `git status --short` unchanged by the dry run (Requirement 13.11).
5. `npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`, with no new finding for the changed files (Requirement 14.3).
6. `npm run test:types` (Requirement 14.2).
7. `npm test`, exit code 0 (Requirement 14.1).
8. `ps aux | grep -E "jest" | grep -v grep` returns nothing (Requirement 14.6).
9. `git status` shows this feature's changes only in the files of [Files changed](#files-changed) (Requirement 14.7).

## Traceability

| Requirement | Design section |
|-------------|----------------|
| 1 Version check and scope | [Version check](#version-check), [Backwards compatibility](#backwards-compatibility) |
| 2 One Metrics instance per operation | [`MetricsHelper.js`](#srclibutilsmetricshelperjs-changed-internal), [Operation instances](#operation-instances), F1, F2, Properties 1 and 2 |
| 3 Immediate mode until the first flush | [`_emit()`](#_emitoperation-fn), [`flush()`](#flush), [Behavior by state](#behavior-by-state), Property 3 |
| 4 Publishing at a flush | [`flush()`](#flush), [Error handling](#error-handling), Properties 1 and 4 |
| 5 Multi-concurrency | `isMultiConcurrency()`, F5 to F7, Property 5 |
| 6 ColdStart is unchanged | [Record methods](#record-methods), file A, M4 |
| 7 Metrics never interrupt the caller | [Error handling](#error-handling), F8 |
| 8 Namespace limit | [`PowertoolsInit.js`](#srclibtoolspowertoolsinitjs-changed-internal), file B, Property 6 |
| 9 Documentation | [Documentation plan](#documentation-plan) |
| 10 Changelog | [CHANGELOG plan](#changelog-plan) |
| 11 Tests | [Testing strategy](#testing-strategy), [Correctness properties](#correctness-properties) |
| 12 Shared live-verification library | [Shared library](#shared-library-requirement-12), F18 |
| 13 Live-function verification | [Design probe](#design-probe-g5), [Batching script](#batching-script-requirement-13), F14 to F16 |
| 14 Validation | [Validation plan](#validation-plan) |

## Open questions

None. The one question this design raised, the docs wording for timeouts and crashes (F17), was answered on 2026-12-19: the docs use the accurate wording, and requirements.md criterion 9.2 was amended to match. PLAN.md is not changed. The CHANGELOG entries do not mention timeouts, so they are unaffected.
