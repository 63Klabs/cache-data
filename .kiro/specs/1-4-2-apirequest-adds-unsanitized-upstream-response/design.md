## Overview

This security correction removes upstream response headers from the two trace objects that `ApiRequest` explicitly creates in its normal-response handler. Both objects retain only `response.status`. The upstream header map continues unchanged through `ApiRequest.responseFormat()` to the caller response.

The source change is limited to the `res.on("end", ...)` callback in `src/lib/tools/ApiRequest.class.js`. It replaces the two `response` literals that currently contain `status` and `headers` with literals containing `status` only. It does not sanitize or allowlist headers, modify direct X-Ray activation, change the AWS X-Ray SDK or Powertools instrumentation, or alter retry, pagination, redirects, 304 responses, DEBUG logging, or the public API.

The implementation adds an isolated child-process test and fixture because `AWSXRay` is selected when `ApiRequest.class.js` loads. The fixture enables direct X-Ray before importing the package, replaces `captureAsyncFunc()` and `https.request()`, then reports the captured segment data to its Jest parent. This reaches the direct-X-Ray branch that the existing X-Ray-named tests do not reach.

Requirement numbers refer to [requirements.md](requirements.md). D and row references refer to [PLAN.md](PLAN.md).

## Design goals

1. Package-created X-Ray metadata and the subsegment HTTP object contain the upstream response status but no response-header name, value, copy, mask, subset, or derived value (Requirements 1 and 2, D5).
2. The caller-visible `ApiRequest` response preserves the original `res.headers` object and all existing success, error, retry, and pagination behavior (Requirements 3 and 4, D2 and D6).
3. Tests prove the direct-X-Ray path was used and inspect both independently serialized trace destinations (Requirement 6, D3).
4. The fixture makes no network or AWS service call, does not depend on a developer's AWS, X-Ray, or Powertools environment, and cannot recursively invoke Jest or `npm test` (Requirement 6 and `test-execution-monitoring.md`).
5. Documentation states the narrow package-owned trace-data boundary without claiming control over telemetry produced independently by the AWS X-Ray SDK or Powertools (Requirement 7, D1 and D6).
6. No public interface, type declaration, dependency, environment variable, AWS call, IAM permission, or deployment configuration changes (Requirement 5).

## Current and target flow

### Current flow

```text
ApiRequest.send()
  └─ AWSXRay.captureAsyncFunc(subsegmentName, callback)       direct X-Ray only
      └─ _httpGetExecute(options, request, subsegment)
          └─ response "end" callback
              ├─ addAnnotation("response_status", res.statusCode)
              ├─ addMetadata("http", {
              │     request: { method, host, url },
              │     response: { status, headers: res.headers }   // vulnerable copy
              │   })
              ├─ subsegment.http = {
              │     request: { method, url, traced: true },
              │     response: { status, headers: res.headers }   // vulnerable copy
              │   }
              └─ responseFormat(success, status, message, res.headers, body)
```

The trace literals and the caller response are separate uses of the same upstream `res.headers` reference. Their separation allows the trace copies to be removed without changing the caller contract.

### Target flow

```text
ApiRequest.send()
  └─ AWSXRay.captureAsyncFunc(subsegmentName, callback)       unchanged
      └─ _httpGetExecute(options, request, subsegment)
          └─ response "end" callback
              ├─ addAnnotation("response_status", res.statusCode)          unchanged
              ├─ addMetadata("http", {
              │     request: { method, host, url },                         unchanged
              │     response: { status: res.statusCode }                    changed
              │   })
              ├─ subsegment.http = {
              │     request: { method, url, traced: true },                 unchanged
              │     response: { status: res.statusCode }                    changed
              │   }
              ├─ existing status fault/error handling                       unchanged
              └─ responseFormat(success, status, message, res.headers, body) unchanged
```

The response object in each package-created trace destination has exactly one own property, `status`. A new object literal is built for each destination, as today; neither literal reads or mutates `res.headers`.

## Architecture and file changes

| File | Change |
|---|---|
| `src/lib/tools/ApiRequest.class.js` | In the normal `res.on("end", ...)` handler only, remove `headers: res.headers` from the `response` object passed to `addMetadata("http", ...)` and from `xRaySegment.http.response`. |
| `test/request/api-request-xray-trace-tests.jest.mjs` | New direct-X-Ray regression suite. Runs the fixture directly in child processes, asserts trace payloads, error flags, caller headers, query removal, empty and array header maps, and the header-map property. |
| `test/request/fixtures/api-request-xray-trace-fixture.cjs` | New non-Jest child fixture. Enables X-Ray before module load, replaces `captureAsyncFunc()` and `https.request()`, records the mock subsegment, and emits one `RESULT:` JSON line. |
| `docs/features/tools/api-request-xray.md` | Clarify that package-created response trace data records status only and excludes upstream headers. State that caller responses retain headers, warn that caller-controlled trace fields must not contain sensitive data, and delimit SDK/Powertools-owned telemetry. |
| `CHANGELOG.md` | One v1.4.2 `Security` entry in the final task only. |
| `.kiro/specs/1-4-2-apirequest-adds-unsanitized-upstream-response/` | This design, the implementation task list, and any spec-local validation record. |

No change is made to `src/index.js`, `src/lib/tools/index.js`, `src/lib/tools/AWS.classes.js`, `types/lib/tools/index.d.ts`, `package.json`, `package-lock.json`, infrastructure files, or the existing X-Ray-off test files.

## Implementation design

### Response-handler data minimization

The existing control flow and the placement of both operations remain unchanged. Only the two response literals change:

```javascript
xRaySegment.addMetadata("http",
	{
		request: {
			method: requestObject.getMethod(),
			host: requestObject.getHost(),
			url: requestObject.getURI(false)
		},
		response: {
			status: res.statusCode
		}
	}
);

xRaySegment.http = {
	request: {
		method: requestObject.getMethod(),
		url: requestObject.getURI(false),
		traced: true
	},
	response: {
		status: res.statusCode
	}
};
```

This is omission rather than transformation:

- Do not call `sanitize()` or add a header-name policy. Any transformed header remains remote input in the trace and would make the resulting payload depend on an incomplete policy.
- Do not pass `res.headers` to a trace helper, assign it to another subsegment field, or compute a trace value from it.
- Keep `res.headers` solely in the existing DEBUG call and as the fourth `responseFormat()` argument. This feature changes neither path.
- Preserve the surrounding `try`/`catch`. If either trace assignment itself throws, the existing catch logs the error, calls `xRaySegment.addError(error)`, and returns the existing 500 `responseFormat()` result.

The handler is reached only for ordinary non-redirect, non-304 responses. Redirect and 304 paths remain untouched, including their existing caller-header behavior.

### Preserved trace behavior

The following calls and values are deliberately outside the two modified literals:

| Value or behavior | Preservation rule |
|---|---|
| Metadata request data | Keep method, host, and `requestObject.getURI(false)` exactly as written. |
| HTTP request data | Keep method, query-free URL, and `traced: true` exactly as written. |
| Response annotation | Call `addAnnotation("response_status", res.statusCode)` before `addMetadata()`. |
| 4xx response | Call `addErrorFlag()` and `addError(new Error(`Response status ${res.statusCode}`))`. |
| 5xx response | Call `addFaultFlag()` and `addError(new Error(`Response status ${res.statusCode}`))`. |
| Below-400 response | Do not add an error or fault flag in this handler. |
| Parent subsegment lifecycle | Keep request annotations, retry/pagination metadata, `note`, `request_note`, names, final annotations, and `close()` unchanged. |
| Caller response | Continue passing the unmodified `res.headers` object to `ApiRequest.responseFormat()`. |

The implementation must not add a TestHarness, private export, test option, environment variable, or production conditional. The public `ApiRequest` interface does not change, so its JSDoc and TypeScript declarations do not change unless inspection finds a statement that says response headers are traced.

## Test design

### Why a fresh child process is required

`AWS.classes.js` reads `CacheData_AWSXRayOn` and `CACHE_DATA_AWS_X_RAY_ON` at module load, and `ApiRequest.class.js` destructures that resulting `AWSXRay` binding at its own module load. An in-process test that imported the tools module with tracing off cannot later make that binding direct-X-Ray capable. The new test therefore runs a fixture in a fresh Node.js process for every scenario.

The fixture is named `.cjs`, not `.jest.mjs`, so `jest.config.mjs` does not collect it through `**/test/**/*.jest.mjs`.

### Parent test runner

`test/request/api-request-xray-trace-tests.jest.mjs` owns a small local runner and parser rather than changing shared helpers for one consumer. It will:

1. Resolve the fixture from `import.meta.url` and invoke `process.execPath` with `execFileSync(process.execPath, [fixturePath, JSON.stringify(input)], options)`.
2. Use `cwd` equal to the repository root, `encoding: "utf8"`, piped stdout/stderr, a bounded buffer, and a child timeout of 10 seconds. `execFileSync` with an argument array prevents shell interpretation of generated header names or values.
3. Set the test timeout to no more than 120 seconds. The suite-level constant is 120 seconds; normal execution should finish in less than 30 seconds.
4. Build a child environment from `process.env` after removing every key whose name begins `AWS`, `POWERTOOLS`, `XRAY`, or `X_RAY`, plus `CacheData_AWSXRayOn`, `CACHE_DATA_AWS_X_RAY_ON`, and `_X_AMZN_TRACE_ID`. It then sets only `CACHE_DATA_AWS_X_RAY_ON: "true"`. This prevents the developer's AWS credentials, profile, region, tracing setting, or Powertools configuration from changing the result.
5. Parse the last stdout line beginning `RESULT:` as JSON. A non-zero child status, a missing result, a fixture-reported load failure, or a false `captureAsyncFuncCalled` fails the parent test.
6. Restore Jest mocks in `afterEach`. The parent changes no global or environment state; the fixture changes module functions only in its terminating child process.

The runner invokes neither `npm test` nor Jest. It starts exactly one fixture process per deterministic case and one per `fast-check` run.

### Trace fixture

The fixture accepts a JSON object with these fixed-shape inputs:

```javascript
{
	statusCode: 200,
	headers: { "set-cookie": "fake-session", "x-api-key": "fake-key" },
	path: "/resource?fakeSecret=query-value"
}
```

It does not connect to a host or construct an AWS client. It performs the following operations in order:

1. Require `AWS.classes.js` after the parent supplied `CACHE_DATA_AWS_X_RAY_ON=true`. Confirm `AWSXRay` is non-null; if it is null, report a serializable load error.
2. Replace the existing `AWSXRay.captureAsyncFunc` method on that object with an async mock. The mock increments `captureAsyncFuncCalls`, invokes the callback with the mock subsegment, and awaits its result. Replacing a method on the loaded object is sufficient because `ApiRequest.class.js` receives the same object reference when it subsequently loads.
3. Replace `https.request` with an in-memory implementation. It calls the supplied response callback and provides a response with the requested `statusCode`, the supplied `headers` object, and `on("data", handler)` / `on("end", handler)` registrations that deliver a fixed body. Its request object implements `on`, `write`, `end`, and `destroy`. No socket, DNS lookup, timer, or real endpoint is used.
4. Only after both replacements, require `ApiRequest.class.js` through the tools entry point, create an ordinary GET request for a fixed fake host and supplied path, and await `send()`.
5. Print exactly one JSON line: `RESULT:` followed by a serializable result. The result includes `captureAsyncFuncCalls`, the caller response, every recorded mock-subsegment call, and the final `http` value.

The mock subsegment records these operations in call order:

```text
addAnnotation(name, value)
addMetadata(name, value)
addError(error.message)
addErrorFlag()
addFaultFlag()
close()
```

Its `http` property is an ordinary writable property whose final value is included separately in the result. Error instances are recorded as `{ name, message }`, not as raw Error objects, so the test can assert the required error messages after JSON serialization. The fixture does not serialize the caller response into the trace-data assertion; caller headers are intentionally present there.

### Deterministic examples

The new suite uses fake hosts and fake values only. Its deterministic cases are:

| Case | Assertions |
|---|---|
| 200 with `set-cookie`, `x-api-key`, and `content-type` | The `addMetadata("http", value)` call has `request: { method, host, url }` and `response: { status: 200 }`. `http.response` equals `{ status: 200 }`. Every recorded trace call plus `http`, JSON-stringified together, excludes every supplied response-header name and value. `callerResponse.headers` equals the supplied map. |
| 200 with harmless headers only | Its metadata and HTTP trace projection equals the sensitive-labelled case exactly, proving omission rather than conditional masking. |
| 404 with a sensitive-labelled header | Both response objects hold status only; `addErrorFlag()` and `addError({ message: "Response status 404" })` occur; no fault flag occurs; caller headers are preserved. |
| 503 with a sensitive-labelled header | Both response objects hold status only; `addFaultFlag()` and `addError({ message: "Response status 503" })` occur; no error flag occurs; caller headers are preserved. |
| 200 URI with a fake-secret query string | Metadata and HTTP request URLs equal the path without its query string. The serialized trace data does not contain the fake query value. |
| 200 with `{}` | Both response objects still equal `{ status: 200 }`; the caller sees `{}`. |
| 200 with string-array header values | Both response objects still equal `{ status: 200 }`; the caller sees the original arrays. |

The `addMetadata("http", ...)` assertion locates the recorded metadata call by its name. It does not assume the total number or order of the request-level annotations, which are separately preserved behavior. The absence assertion serializes only the trace records and `http`; serializing the complete fixture result would incorrectly include the intentionally unmodified caller response headers.

### Property: trace data is independent of response headers

A property test in the same Jest file uses `fc.asyncProperty()` with a header-map arbitrary. Header names are generated from lowercase letters, digits, and hyphens. Values are either strings from a bounded printable alphabet or bounded arrays of those strings. The generator constructs unique keys and bounded map size directly; it does not filter with the predicate being asserted.

For each generated map, the test runs the fixture with a fixed 200 status and fixed request path. The property compares this trace-only projection:

```javascript
{
	calls: result.calls,
	http: result.http
}
```

against the projection from a fixed baseline header map. It also verifies that the caller response retains the generated map. The property uses `numRuns: 3`, omits the `seed` option entirely so the global `FC_SEED` hook applies, and has the same 120-second maximum test timeout and 10-second per-child timeout as the deterministic tests. It does not use `Math.random()` for assertions.

Because the Current implementation places the generated map in both trace objects, the first generated map that differs from the baseline makes this property fail. The deterministic sensitive-header case independently fails against the Current implementation with assertions identifying the header-bearing `addMetadata("http", ...)` argument and the header-bearing `http` property.

### Test invariants

The implementation is correct when all of these hold for every non-redirect, non-304 response handled by this path:

1. `metadata.response` is deeply equal to `{ status: statusCode }`.
2. `subsegment.http.response` is deeply equal to `{ status: statusCode }`.
3. The serialized package-created trace projection is independent of the response header map.
4. The caller response's `headers` property is deeply equal to the supplied upstream header map.
5. Query text is absent from trace request URLs.
6. Status-specific flags and error messages remain unchanged.

## Documentation design

`docs/features/tools/api-request-xray.md` retains its existing heading order, examples, and all content not affected by this change.

In **X-Ray in ApiRequest**, the response-metadata bullet will say that package-created response trace data records the status code and does not include upstream response headers. It will also state that `ApiRequest.send()` still returns those headers to the application.

In **Metadata**, a short response-data paragraph will state that the package-created `http` metadata records the response status code only and does not include upstream response headers. A security note will state that the package writes `note`, `request_note`, the host and path, and the supplied retry and pagination configuration to trace annotations or metadata as provided. Applications must not place credentials, session values, or personal data in those fields. This note does not imply that the package filters them.

The same sections will state that data captured independently by the AWS X-Ray SDK or Powertools Tracer is outside `ApiRequest` control. The guide will not assert which data either component captures, document an allowlist or masking option, or add a response-header example. No other documentation file changes.

## CHANGELOG and issue closure design

These actions belong in the final `tasks.md` task after implementation and validation, not in source work.

1. Repeat the version lookup. Continue only when `package.json` is `1.4.2` and exactly one `## v1.4.2 (unreleased)` heading exists. Stop and ask the user if the version or heading state differs.
2. Add one entry after the current entries in `### Security`. It will state that `ApiRequest` no longer adds upstream response headers to X-Ray metadata or subsegment HTTP data, retains response status, and leaves application responses unchanged. It will say that v1.1.4 through v1.4.1 traces created with X-Ray enabled may contain response-header values, advise upgrading and reviewing trace retention and access, and state that SDK/Powertools-captured data is not changed.
3. Use the required spec and issue links, with the issue URL derived from `package.json` `bugs.url`, and include the required PATCH-departure sub-bullet. Do not include header values or reproduction steps.
4. Only after the changelog is written and all validation passes, use `gh issue view 279 --repo 63Klabs/cache-data --json state,title`. Proceed only if it reports the required open issue title. Then run exactly `gh issue close 279 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`. If `gh` is unavailable, unauthenticated, errors, or reports a different state or title, stop and report it without retrying through another channel.

## Validation plan

Implementation tasks validate in increasing scope:

1. Run the new trace test alone with `node --experimental-vm-modules ./node_modules/jest/bin/jest.js test/request/api-request-xray-trace-tests.jest.mjs`.
2. Run that file under three distinct integer `FC_SEED` values. The fixture itself is not a Jest invocation, and each property draw starts exactly one direct Node child process.
3. Run `npm run test:types`.
4. Run documentation tests, `node scripts/audit-documentation.mjs`, then `npm test` with a bounded outer timeout while monitoring for runaway test processes.
5. Confirm no Jest or fixture process remains with `ps aux | grep -E "jest|xray" | grep -v grep`.
6. Confirm the final `git status --short` contains only the permitted source, test, fixture, documentation, changelog, and spec-directory paths from Requirement 10.6.

The expected source diff is two deleted `headers: res.headers` properties. No behavior unrelated to the direct trace payload is intentionally changed.

## Requirement traceability

| Requirements | Design element |
|---|---|
| 1 and 2 | Response-handler data-minimization literals and trace invariants 1–3. |
| 3 and 4 | Preserved trace behavior table; deterministic 404/503 and caller-response assertions. |
| 5 | File-change table and explicit non-changes. |
| 6 | Fresh-process runner, fixture, deterministic cases, property, and process bounds. |
| 7 | Documentation design. |
| 8 and 9 | CHANGELOG and issue-closure design. |
| 10 | Validation plan. |

## Out of scope

This design does not modify response-header DEBUG logging, direct SDK HTTP instrumentation, Powertools tracing, request-URI user information, caller-controlled notes or configuration metadata, redirect or 304 paths, or response retry/pagination behavior. It deliberately does not create a header allowlist, masking mode, trace-data option, type change, dependency, AWS call, IAM change, or follow-up issue.

<!-- design-it-safe:reviewed v1 -->
