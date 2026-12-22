# Requirements Document
## Introduction
When a function is opted in to the Powertools integration and the Powertools Tracer is selected, `PowertoolsTracerProvider.openSubsegment()` makes each `cache-read`, `cache-write` and `endpoint-request` subsegment the current segment in the shared X-Ray context (`src/lib/utils/TracingProvider.js`). `closeSubsegment()` restores the subsegment's parent. When two cache or endpoint operations overlap, the second subsegment becomes a child of the first, AWS SDK and HTTP subsegments attach to the wrong operation, and the current segment can be left pointing at a closed subsegment. A local probe with the installed `@aws-lambda-powertools/tracer` 2.36.0 and `aws-xray-sdk-core` 3.12.0 reproduced all three effects (PLAN.md Section 2).
This feature (PLAN.md Section 6, decisions D1 to D4):
1. Adds one internal provider method that runs an operation's async callback as a named X-Ray subsegment through the SDK's `captureAsyncFunc()`, which scopes the subsegment to the operation's own async context.
2. Moves `CacheData.read()`, `CacheData.write()` and `Endpoint.send()` to that method, leaving their behavior, results, logging and metrics unchanged.
3. Uses the same method on the Raw X-Ray provider, so both providers nest AWS SDK and HTTP subsegments inside their operation subsegments.
4. Keeps `openSubsegment()` and `closeSubsegment()`, removes the `setSegment()` calls from the Powertools versions, and documents that they do not scope AWS SDK or HTTP subsegments.
5. Adds unit, concurrency, property-based and call-site integration tests, using the real tracing libraries for concurrency.
6. Records one `Fixed` entry in `CHANGELOG.md`, and carries an optional, non-blocking test-stage check in `tasks.md`.
The change is internal (`src/lib/utils/` and three call sites), changes no public API, and ships in the unreleased v1.4.2 as a PATCH under AGENTS.md section 2.2. Decisions and the evidence for them are in [PLAN.md](PLAN.md). References such as (D2) point there. All decisions are locked and there are no open questions.
Not in scope (PLAN.md Sections 5, 6 and 7):
- Verification on Lambda Managed Instances (`AWS_LAMBDA_MAX_CONCURRENCY` set), functions with two copies of `aws-xray-sdk-core`, and a deployed Lambda as a release blocker (D4).
- Removal or renaming of `openSubsegment()` or `closeSubsegment()`, and changes to the `captureHttp()` methods of the providers. The latter is deferred to [#290](https://github.com/63Klabs/cache-data/issues/290).
- Changes to `ApiRequest`, `AWS.classes.js`, `PowertoolsInit` provider selection, public exports, TypeScript declarations, infrastructure, IAM, templates and deployment.
- Creating spin-off issues.
## Glossary
- **Operation method**: the new internal provider method that runs an async operation inside a named subsegment. Its final name is chosen in `design.md`; `captureOperation(name, fn)` is a candidate. It is added to all three providers in `src/lib/utils/TracingProvider.js`.
- **Providers**: `NoOpTracingProvider`, `RawXRayProvider` and `PowertoolsTracerProvider` in `src/lib/utils/TracingProvider.js`. They are internal (`@private`) and are not exported from `src/index.js`.
- **Operation callback**: the `fn` argument passed to the Operation method. It is an async function that takes one subsegment argument and performs a cache read, cache write or endpoint request.
- **Traced operation**: one call to `CacheData.read()`, `CacheData.write()` or `Endpoint.send()` that has a Provider selected.
- **Call sites**: the three Traced operation methods, at their existing locations in `src/lib/dao-cache.js` and `src/lib/dao-endpoint.js`.
- **Capture function**: the `captureAsyncFunc(name, fcn)` function of `aws-xray-sdk-core`, reached either directly (`RawXRayProvider`) or through `tracer.provider.captureAsyncFunc()` (`PowertoolsTracerProvider`). It creates a subsegment under the current segment and runs `fcn` in a `cls-hooked` context that is not shared with concurrent operations.
- **Operation subsegment**: a `cache-read`, `cache-write` or `endpoint-request` subsegment opened by the Operation method.
- **Current segment**: the segment that `getSegment()` returns at a point in the invocation. With the Powertools Tracer it is read through `tracer.getSegment()`; with the Raw X-Ray provider it is read through the SDK's `getSegment()`.
- **Root segment**: the segment that is current when a Traced operation starts, for example the handler segment or the application's `## handler` subsegment.
- **Retained methods**: `openSubsegment()` and `closeSubsegment()` on each provider.
- **Existing tests**: the four files `test/powertools/unit/tracing-provider-tests.jest.mjs`, `test/powertools/property/error-resilience-property-tests.jest.mjs`, `test/powertools/integration/full-powertools-integration-tests.jest.mjs` and `test/powertools/integration/endpoint-coldstart-integration-tests.jest.mjs`.
- **Mock Tracer**: `createMockTracer()` in `test/powertools/helpers/mock-powertools.mjs`.
- **Final Task**: the last task of `tasks.md`.
- **Current implementation**: the package at `dev` commit `97addac`, which PLAN.md was reviewed against. On that commit, ESLint reports 27 errors across the three source files to be edited: 20 in `src/lib/dao-cache.js`, 2 in `src/lib/dao-endpoint.js` and 5 in `src/lib/utils/TracingProvider.js`. They are pre-existing and are not fixed by this spec.
## Requirements
### Requirement 1: Version and release checks
**User Story:** As the maintainer, I want implementation to start only while v1.4.2 is open, so that the spec directory and the changelog entry match the release.
Traces to: PLAN.md header and Section 6 items 1 and 7, `changelog-convention-package.md`, `spec-naming-convention-package.md`.
#### Acceptance Criteria
1. WHEN implementation is about to begin, THE Implementation SHALL run the read-only version lookup of `.kiro/steering/changelog-convention-package.md` and SHALL stop and ask the user if the `version` in `package.json` is not `1.4.2`, the `## v1.4.2` heading in `CHANGELOG.md` has a release date, there is more than one `(unreleased)` heading, or an `(unreleased)` version differs from `package.json`.
2. THE spec directory SHALL stay `1-4-2-powertools-tracer-concurrent-cache-and-endpoint`, and SHALL NOT be renamed or moved.
3. THE Implementation SHALL ship in v1.4.2 as a PATCH, with no breaking change and no change to a public signature, export, default, type declaration or environment variable.
### Requirement 2: Operation method on all providers
**User Story:** As a developer using cache-data with tracing, I want every operation to run in a subsegment that is current only for that operation, so that concurrent work cannot disturb another operation's tracing.
Traces to: PLAN.md Section 6 item 1, D1, D2, Section 4.1.
#### Acceptance Criteria
1. THE Implementation SHALL add the Operation method to `NoOpTracingProvider`, `RawXRayProvider` and `PowertoolsTracerProvider`, with JSDoc containing a description, `@private`, `@param` for the name and the Operation callback, `@returns` for the callback's result, and at least one `@example`.
2. THE Operation method SHALL return the value returned or resolved by the Operation callback.
3. THE Operation method SHALL pass the Operation subsegment as the callback's first and only argument when a subsegment was created, and SHALL pass `null` when no subsegment was created.
4. THE Operation method SHALL close the Operation subsegment after the Operation callback's returned promise settles, whether the callback fulfilled or rejected.
5. IF closing the Operation subsegment throws, THEN THE Operation method SHALL log one `console.warn` line with the `[WARN] <Provider>.<method> failed:` prefix used by the Providers, and SHALL NOT change the value or error returned to the caller.
   5.1. SEC-REQ-2.5-SEM-532-1 [SECURITY: log-redaction] THE Operation method SHALL write only the tracing library's error message after the prefix of a close-failure warning line, without the Operation callback's result, the Operation callback's error or the subsegment's contents.
6. WHEN the Operation method returns or settles, THE Current segment SHALL be the segment that was Current before the operation started, as observed by the caller.
7. THE Operation method SHALL write no log line that the Current implementation does not write in the same situation.
### Requirement 3: The operation runs exactly once
**User Story:** As a developer using cache-data, I want a tracing failure to leave my cache or endpoint operation running once and unchanged, so that a tracing problem cannot repeat a DynamoDB write, an S3 write or an outbound HTTP request.
Traces to: PLAN.md Section 4.1, Section 6 item 1 "Rules for all three", G3.
#### Acceptance Criteria
1. THE Operation method SHALL start the Operation callback at most once per call.
2. IF the tracing library throws before the Operation callback starts, THEN THE Operation method SHALL log one `console.warn` line with the `[WARN] <Provider>.<method> failed:` prefix and SHALL call the Operation callback once with `null`.
3. IF the tracing library throws after the Operation callback starts, THEN THE Operation method SHALL NOT call the Operation callback again.
4. IF the Operation callback throws or rejects, THEN THE Operation method SHALL return or reject with the same error value, unchanged, and SHALL NOT call it again.
5. WHEN `getActiveTracingProvider()` returns `null` at a Call site, THE Call site SHALL run the operation body directly, exactly once.
6. IF the lookup of `getActiveTracingProvider()` throws at a Call site, THEN THE Call site SHALL run the operation body directly, exactly once.
7. THE Implementation SHALL cover each of criteria 1 to 4 with an automated test for each Provider.
### Requirement 4: Powertools Tracer provider behavior
**User Story:** As a developer on the Powertools Tracer path, I want my concurrent operations to have correct parents and a restored current segment, so that the trace reflects what each operation did.
Traces to: PLAN.md Section 6 item 1, D1.
#### Acceptance Criteria
1. WHEN the Powertools Tracer is present and `isTracingEnabled()` returns `true`, THE Operation method SHALL run the Operation callback through `this.#tracer.provider.captureAsyncFunc(name, ...)`, where `name` is the name argument.
2. THE Operation method SHALL pass the subsegment supplied by the Capture function to the Operation callback, or `null` when the Capture function supplies none.
3. THE Operation method SHALL NOT call `this.#tracer.setSegment()`.
4. IF the Powertools Tracer is not available or `isTracingEnabled()` returns `false`, THEN THE Operation method SHALL call the Operation callback once with `null`, without calling the Capture function.
5. WHEN the Capture function supplies no subsegment because there is no Current segment, THE Operation method SHALL call the Operation callback once with `null`, and SHALL NOT add a warning line for that case.
### Requirement 5: Raw X-Ray provider behavior
**User Story:** As a developer on the Raw X-Ray path, I want the same nesting as the Powertools path, so that AWS SDK and HTTP calls appear inside `cache-read`, `cache-write` and `endpoint-request` on both paths (D2).
Traces to: PLAN.md Section 3 "Shared SDK", Section 6 item 1, D2.
#### Acceptance Criteria
1. WHEN `aws-xray-sdk-core` is loaded, THE Operation method SHALL run the Operation callback through the SDK's `captureAsyncFunc(name, ...)`, where `name` is the name argument.
2. THE Operation method SHALL pass the subsegment supplied by the Capture function to the Operation callback, or `null` when the Capture function supplies none.
3. THE Operation method SHALL NOT call the SDK's `setSegment()`.
4. IF `aws-xray-sdk-core` is not loaded, THEN THE Operation method SHALL call the Operation callback once with `null`.
5. THE Operation method SHALL preserve the existing behavior of `RawXRayProvider` that never throws.
### Requirement 6: Call sites use the Operation method
**User Story:** As a maintainer, I want the three operation methods to use one instrumentation path, so that the open/try/close blocks are not repeated and tracing stays separate from cache and endpoint logic.
Traces to: PLAN.md Section 6 item 2, D1, Section 4.2 "Call-site shape" and "Duplicate logic".
#### Acceptance Criteria
1. `CacheData.read()`, `CacheData.write()` and `Endpoint.send()` SHALL run their existing operation bodies through the Operation method when `getActiveTracingProvider()` returns a provider.
2. THE Call sites SHALL use the names `cache-read`, `cache-write` and `endpoint-request` respectively.
   2.1. SEC-REQ-6.2-SEM-532-1 [SECURITY: trace-data-minimization] THE Call sites SHALL pass each subsegment name as a fixed string literal that contains no cache key, ID hash, host, path, query string, header or body value.
3. THE Call sites SHALL NOT call the Retained methods, and SHALL NOT contain a `setSegment()` call.
4. THE Call sites SHALL call `addError(error, subsegment)` with the subsegment passed to the Operation callback, with the same errors and the same `DebugAndLog.error()` calls as the Current implementation.
5. THE Call sites SHALL keep their existing `try { … } catch { }` protection around instrumentation, so a tracing failure does not interrupt the operation.
6. THE Call sites SHALL preserve the return or resolved value, error handling, logging, metric names, metric dimensions and metric timing (`startTime` and `durationMs`) of the Current implementation.
7. THE operation body SHALL move inside the Operation callback without changes to its cache, S3, DynamoDB, encryption, expiration, HTTP or response-parsing logic.
### Requirement 7: Trace tree correctness under concurrency
**User Story:** As a developer investigating a trace, I want every concurrent cache and endpoint operation to have its own correctly nested subsegment, so that latency and errors are attributed to the operation that produced them.
Traces to: PLAN.md Section 2 probe results, Section 6 item 4, ISSUE.md Expected behavior.
#### Acceptance Criteria
1. WHILE two or more Traced operations of any mix of `cache-read`, `cache-write` and `endpoint-request` overlap, THE Operation method SHALL make each Operation subsegment a direct child of the segment that was Current when its operation started.
   1.1. SEC-REQ-7.1-SEM-488-1 [SECURITY: context-isolation] THE Operation method SHALL NOT store an Operation subsegment, an Operation callback or a callback result in a module-level variable or a Provider field.
2. WHILE a Traced operation runs, THE Operation method SHALL make the Operation subsegment the Current segment for work started inside its Operation callback, so AWS SDK and HTTP subsegments created by that work are its descendants.
3. WHEN all overlapping Traced operations settle, THE Current segment SHALL be the segment that was Current before they started.
4. THE Implementation SHALL satisfy criteria 1 to 3 for both the Powertools Tracer provider and the Raw X-Ray provider, and for either completion order of two operations.
5. WHEN a function is not opted in to the Powertools integration and `CacheData_AWSXRayOn` / `CACHE_DATA_AWS_X_RAY_ON` does not select a provider, THE Call sites SHALL create no `cache-read`, `cache-write` or `endpoint-request` subsegment and SHALL leave the Current segment unchanged.
### Requirement 8: Retained methods do not change the current segment
**User Story:** As a maintainer, I want no remaining provider method to write the shared current segment, so that no code path can reintroduce the mis-nesting (D3).
Traces to: PLAN.md Section 6 item 3, D3.
#### Acceptance Criteria
1. THE Implementation SHALL keep `openSubsegment()` and `closeSubsegment()` on all three providers with their existing signatures and their never-throw contract.
2. THE `PowertoolsTracerProvider.openSubsegment()` method SHALL add the subsegment to the segment returned by `tracer.getSegment()`, SHALL NOT call `setSegment()`, and SHALL return the subsegment or `null`.
3. THE `PowertoolsTracerProvider.closeSubsegment()` method SHALL close the given subsegment when it is non-null, SHALL NOT call `setSegment()`, and SHALL leave the Current segment unchanged.
4. THE Retained methods SHALL keep their existing `console.warn` behavior when the underlying library throws.
5. THE JSDoc of both Retained methods on all providers SHALL state that they do not scope AWS SDK or HTTP subsegments and SHALL point readers to the Operation method.
6. THE Implementation SHALL test that calling the Powertools Retained methods, including an open followed by a close, leaves the Current segment unchanged.
### Requirement 9: Concurrency and property tests with the real libraries
**User Story:** As a maintainer, I want deterministic tests that reproduce the defect and verify the fix with the real tracing libraries, so that the release gate does not depend on a deployed function.
Traces to: PLAN.md Section 4.2 "Testability", Section 6 item 4, D4, `test-execution-monitoring.md`.
#### Acceptance Criteria
1. THE tests SHALL use the installed `aws-xray-sdk-core` and `@aws-lambda-powertools/tracer` classes, not a mock Tracer, for the concurrency tests.
2. THE concurrency tests SHALL set a Root segment inside `getNamespace().run()`, set `AWS_EXECUTION_ENV` so the Powertools Tracer is tracing-enabled, control overlap with promises rather than wall-clock timings, and restore all environment variables and mocks in `afterEach`.
3. THE tests SHALL prevent segments from being emitted to an X-Ray daemon.
4. THE tests SHALL cover both completion orders of two operations and both providers, and SHALL assert the parents, the Current segment after the operations, and that a subsegment created inside an operation is a child of that operation's subsegment.
5. A property-based test SHALL generate the number of overlapping operations and their completion order, and SHALL assert the invariants in Requirement 7, criteria 1 and 3.
6. THE property-based test SHALL use fast-check with its default `numRuns`, SHALL NOT pass a `seed` option at any `fc.assert` call site, and SHALL NOT use `Math.random()` in a way that influences an assertion.
7. THE property-based test SHALL generate the interleave order independently of the implementation's parent lookup, so that a wrong parent can fail the assertion.
8. THE concurrency tests SHALL be in `test/powertools/` with the `.jest.mjs` extension and a name matching `*-tests.jest.mjs`.
### Requirement 10: Unit and call-site tests
**User Story:** As a maintainer, I want the new method's error paths and the call sites covered, so that a tracing failure cannot change cache or endpoint behavior without a test failing.
Traces to: PLAN.md Section 6 item 4.
#### Acceptance Criteria
1. Unit tests SHALL cover each Provider's Operation method for: success, callback rejection, a tracing-library error before the callback starts, a tracing-library error after the callback starts, no parent segment, tracing disabled, no Tracer or SDK loaded, and close failure.
2. THE unit tests SHALL assert that the callback runs exactly once in each case, and that the callback receives `null` in every case where no subsegment was created.
3. An integration test SHALL run two `CacheableDataAccess.getData()` calls under `Promise.all` with `tools.AWS.dynamo` mocked through the getter spy pattern, and SHALL assert that each `cache-read` subsegment is a child of the Root segment and the Root segment is Current after both calls.
4. An integration test SHALL run two overlapping `Endpoint.send()` calls with a stubbed outbound request, and SHALL assert that each `endpoint-request` subsegment is a child of the Root segment and the Root segment is Current after both calls.
5. THE Existing tests SHALL pass, with changes limited to: the fake provider in `endpoint-coldstart-integration-tests.jest.mjs` to use the Operation method while keeping its one-operation-per-call and no-error assertions; the Mock Tracer to add `provider.captureAsyncFunc`; and the tests of the Retained methods.
6. THE Mock Tracer SHALL provide `provider.captureAsyncFunc` that supplies a mock subsegment and no `setSegment()` dependency.
7. THE tests SHALL restore all mocks with `jest.restoreAllMocks()` and all environment variables in `afterEach`.
### Requirement 11: Documentation and compatibility
**User Story:** As a developer using cache-data, I want no change to the public API and no stale documentation, so that I can upgrade to v1.4.2 without changes.
Traces to: PLAN.md Sections 4.2, 4.3 and 6 item 5, D2.
#### Acceptance Criteria
1. THE Implementation SHALL leave `module.exports` of `src/index.js`, `src/lib/tools/index.js` and every file in `types/` unchanged.
2. THE Implementation SHALL leave `AWS.classes.js`, including client instrumentation and HTTP capture, and `ApiRequest`'s `captureAsyncFunc()` usage unchanged.
3. THE Implementation SHALL leave `docs/features/tools/powertools-integration.md` unchanged, because the Raw provider's new nesting matches the page's existing description of `cache-read`, `cache-write` and `endpoint-request` (D2).
4. THE Implementation SHALL NOT add a user-facing documentation page or a new environment variable.
5. WHILE a function is not opted in and no provider is selected, THE package SHALL keep the behavior of v1.4.1: no Operation subsegment and no change to the Current segment.
6. THE new Operation method SHALL be documented as internal in its JSDoc and SHALL NOT be exported from `src/index.js` or `src/lib/tools/index.js`.
### Requirement 12: Optional test-stage verification
**User Story:** As the maintainer, I want a recorded way to check the trace tree in a deployed function, so that I can confirm the Lambda facade segment behaves like the automated tests without making it a release blocker (D4).
Traces to: PLAN.md Section 6 item 6, D4, G1.
#### Acceptance Criteria
1. `tasks.md` SHALL contain one user-run test-stage checklist item marked optional and not blocking the v1.4.2 release.
2. THE checklist item SHALL say to use a function with Active tracing, the Powertools Tracer installed and `CACHE_DATA_POWERTOOLS=true`, to run two parallel `CacheableDataAccess.getData()` calls in one invocation, and to record the parent of each `cache-read` subsegment and where its DynamoDB subsegments appear.
3. THE checklist item SHALL say that the automated tests are the release gate.
4. THE agent SHALL NOT mark the checklist item complete, SHALL NOT run it against live AWS infrastructure, and SHALL NOT fill in its result.
### Requirement 13: CHANGELOG entry
**User Story:** As a developer reading the release notes, I want to know how the fix changes traces and which versions are affected, so that I can tell whether my function was affected.
Traces to: PLAN.md Section 6 item 7, D2, `changelog-convention-package.md`.
#### Acceptance Criteria
1. THE Final Task SHALL repeat the version lookup of Requirement 1, criterion 1, and SHALL stop and ask the user if any of its conditions fails.
2. WHEN the lookup finds `## v1.4.2 (unreleased)`, THE Final Task SHALL add one entry under `### Fixed`, creating the category in the correct position if it is absent, with no empty category and no other version section edited.
3. THE entry title SHALL be `Powertools Tracer concurrent cache and endpoint subsegments have the correct parent`.
4. THE entry description SHALL state that, on a function opted in to the Powertools integration, concurrent cache reads, cache writes and endpoint requests each now get a subsegment under the segment that was current when they started, with their own AWS SDK and HTTP subsegments inside, and that cache-data no longer changes the current segment.
5. THE entry description SHALL state that, with the Raw X-Ray provider, AWS SDK and HTTP subsegments now appear inside `cache-read`, `cache-write` and `endpoint-request` rather than beside them.
6. THE entry description SHALL state that the change affects v1.3.15 through v1.4.1 only for applications that started the Powertools integration themselves, matching the version range used by the `ColdStart` entry.
7. THE entry SHALL end with `[Spec: 1-4-2-powertools-tracer-concurrent-cache-and-endpoint](.kiro/specs/1-4-2-powertools-tracer-concurrent-cache-and-endpoint/)` followed by `addresses [#281](https://github.com/63klabs/cache-data/issues/281)`.
8. THE Final Task SHALL NOT write a release date, change the intro prose of any version section, or edit a dated section.
### Requirement 14: Validation before commit
**User Story:** As the maintainer, I want the full suite, documentation checks and lint to pass before the change is committed, so that the npm publish pipeline is not blocked.
Traces to: PLAN.md Section 6 item 4, D4, AGENTS.md sections 2.3 and 13.2, `test-requirements.md`.
#### Acceptance Criteria
1. WHEN implementation is complete, `npm test -- test/powertools/` SHALL pass, including the new concurrency, property, unit and call-site tests.
2. WHEN implementation is complete, `npm test -- test/documentation/` and `node scripts/audit-documentation.mjs` SHALL pass.
3. WHEN implementation is complete, `npx eslint src/lib/utils/TracingProvider.js src/lib/dao-cache.js src/lib/dao-endpoint.js` SHALL report no error or warning beyond the 27 errors already present in the Current implementation. THE Implementation SHALL NOT fix the other 27 findings in the same change.
4. WHEN implementation is complete, `npm test` SHALL exit with code 0.
5. THE Implementation SHALL run the tests with a timeout, SHALL check that no Jest process remains after the run, and SHALL NOT run `npm test` from inside a test file.
6. IF any check in criteria 1 to 4 fails, THEN THE Implementation SHALL find the cause and fix the code or the test, or report to the user, and SHALL NOT skip, disable or weaken a test or a lint rule.
7. THE Implementation SHALL NOT commit any change unless all checks in criteria 1 to 4 pass. A pre-existing failure that fails `npm test` on the unmodified Current implementation is not caused by this spec, and SHALL be reported to the user under the process in `test-requirements.md` instead of being committed around.

## Security Baseline (Cross-Cutting)

These constraints apply to every requirement above. They are stated once here rather than repeated under each requirement.

- SEC-BASELINE-1 [SECURITY: trace-data-minimization] THE Operation method SHALL NOT add annotations or metadata to an Operation subsegment.

<!-- spec-it-safe:reviewed v1
Requirements already hardened by Specification Hardening Engine, as hashes of their text.
A re-run hardens only requirements whose hash is missing here.
f826f7f4ceff e23e9133e2f1 e484f4333542 0c7042c7b021 5cdac3276296 0db2c6720726 0dbef1405ae6 305656125734
2aab3f3a7462 33ae5782c651 e072ebb08578 6f90f9231325 e2562021c7df 9a370df9f357 8dc65e61e2b7 ecd64976d0ae
39f6dc89d113 5f9772ab2c8f 09644b7378c9 9e8c2cfd25bf a1851f89c85e 6e89bfcda936 ae239b4dcbbc 2647cb3e42f7
b1318efc31fe 9eb33f2e8be7 6c608ca14833 f17e8a399e45 4682063fc653 9e561c7d67a2 7cf080194a6c 98701ea53460
b536d5eba06c b429041385cd 0874347b7b57 4e51c1c21092 41f50a1d15d1 9b37436427f8 f227c884d696 69db3e357325
88b3fd145dbd 825225ca31b2 ba7c29681dde b29df6bfc4c0 a205b2a33549 1706cf003ca7 43f88a3a5919 fc8fbfbc4cdf
7ae4ea05f4a7 78cef8eff02c
-->
