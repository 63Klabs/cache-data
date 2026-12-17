# Requirements Document

## Introduction

When `CACHE_DATA_AWS_X_RAY_ON` or `CacheData_AWSXRayOn` is `true`, cache-data requires `aws-xray-sdk-core` from the function's dependency tree. If that package cannot be loaded, `initializeXRay()` turns tracing off and writes nothing, so a function that followed the docs gets no S3, DynamoDB, SSM, Secrets Manager or HTTP subsegments and no hint why. The Lambda Node.js runtime does not include the SDK, cache-data does not declare it, and no doc page says to install it. On the Powertools path the start-up line says `tracer=raw-xray` while tracing is off. Separately, when the SDK is installed, `ApiRequest.class.js` calls `getSegment()` at module load, and in Lambda the SDK logs a "Missing AWS Lambda trace data" error with a stack trace on every cold start (ISSUE.md, PLAN.md Section 2, rows C1 to C11).

This feature:

1. Writes one warning per process when X-Ray is requested and the SDK cannot be loaded or initialized, without a require stack (PLAN.md Section 6 items 1 to 3, D1).
2. Selects `NoOpTracingProvider` on the Powertools path when the SDK cannot be loaded, so the start-up line reads `tracer=none` (item 4).
3. Adds `AWS.INFO.AWSXRayLoaded` and leaves `AWS.INFO.AWSXRayOn` unchanged (item 5, D2, D6).
4. Removes the module-level `getSegment()` call from `ApiRequest.class.js` (item 6, C10, C11).
5. Declares `aws-xray-sdk-core` `^3.3.0` as an optional peer dependency (item 7, D4, D5).
6. Adds the install step to every X-Ray setup page and corrects the type comments (item 8).
7. Adds tests, a user-run test-stage checklist, CHANGELOG entries, drafts of two spin-off issues, and closes [#289](https://github.com/63klabs/cache-data/issues/289) (items 9 to 11, D9, D10).

Behavior when the SDK is present is unchanged, and no code path gains a throw. The change ships in v1.4.2, which is unreleased, as a PATCH. This is a documented departure from AGENTS.md section 2.2 that the other additive v1.4.2 entries already state (D3). Decisions are recorded in [PLAN.md](PLAN.md). References such as (D5), (C10) or (item 4) point there. All decisions are locked and there are no open questions.

Not in scope (PLAN.md Sections 5, 7 and 9):

- S1: removing the dead `captureHttp()` function and the unused `#XRayOn` getter in `AWS.classes.js`. Requirement 14 drafts the issue only (D10).
- S3: Atlantis starters and templates that set `CACHE_DATA_AWS_X_RAY_ON` without the SDK. Requirement 14 drafts the issue only (D10).
- Duplicate HTTP subsegments when both X-Ray paths are on (S2), tracked as R1 of spec `1-4-2-powertools-integration-never-starts-the-package`.
- The `TASK-17-PLACEHOLDER` notes in `docs/features/tools/powertools-integration.md`, which task 17 of that spec finishes (D7).
- An OpenTelemetry provider ([#290](https://github.com/63Klabs/cache-data/issues/290)) and removal of direct X-Ray ([#291](https://github.com/63Klabs/cache-data/issues/291)).
- Merging the two X-Ray variable parsers, `isTrue()` in `AWS.classes.js` and `isXRayEnvOn()` in `PowertoolsInit.js` (Section 7, note only).
- A warning when `captureAWSv3Client` is missing because SDK 2.x is installed (G7, note only).
- Documenting `AWS_XRAY_CONTEXT_MISSING` (G6).
- Infrastructure, IAM, template and deployment changes (Section 4.3).

## Glossary

- **X-Ray variables**: the environment variables `CacheData_AWSXRayOn` and `CACHE_DATA_AWS_X_RAY_ON`.
- **X-Ray SDK**: the npm package `aws-xray-sdk-core`.
- **Direct path**: X-Ray tracing through `AWS.classes.js` on a function that is not opted in to the Powertools integration. X-Ray is requested on this path when `USE_XRAY` (`AWS.classes.js`) is `true`, which is evaluated once when the module loads.
- **Powertools path**: tracer selection by `initTracer()` in `src/lib/tools/PowertoolsInit.js` on a function that is opted in to the Powertools integration. X-Ray is requested on this path when `isXRayEnvOn()` returns `true`, which reads `process.env` each time it is called.
- **SDK missing**: `require("aws-xray-sdk-core")` throws an error whose `code` is `MODULE_NOT_FOUND` and whose message, up to its first line break, names `aws-xray-sdk-core` as the module that cannot be found. A `MODULE_NOT_FOUND` error for any other module does not count, even when `aws-xray-sdk-core` appears in its require stack.
- **SDK initialization failure**: any other error thrown while the X-Ray SDK is required or while `captureHTTPsGlobal()` patches `http` or `https`, including `MODULE_NOT_FOUND` for one of the SDK's own dependencies.
- **Warning helper**: the new internal function in `src/lib/utils/` that writes the X-Ray warning.
- **Missing-SDK warning**: the warning line written for SDK missing.
- **Initialization-failure warning**: the warning line written for an SDK initialization failure.
- **X-Ray warning**: either the Missing-SDK warning or the Initialization-failure warning.
- **RawXRayProvider**: the class of that name in `src/lib/utils/TracingProvider.js`.
- **Availability getter**: the new read-only getter on RawXRayProvider that reports whether the provider holds the X-Ray SDK. Its name is chosen in design.
- **Start-up line**: the `[PowertoolsInit] tracer=... logger=... metrics=...` line that `writeSummaryLine()` writes.
- **Cold-start error line**: a line written by the X-Ray SDK that contains `Missing AWS Lambda trace data`.
- **Child test**: a test that loads the package in a fresh Node.js process, because module-load behavior can only be seen in a fresh process.
- **Tests**, **Documentation**, **Changelog Entries**, **Test-stage checklist** and **Final Task**: the new and changed tests of Requirement 11, the documentation, JSDoc and type changes of Requirement 10, the `CHANGELOG.md` entries of Requirement 13, the user-run checklist of Requirement 12, and the last task of `tasks.md`.
- **Current implementation**: the package as of `dev` at `6247445`, the commit PLAN.md was reviewed against.

## Requirements

### Requirement 1: Version check

**User Story:** As the maintainer, I want implementation to start only after the version check passes, so that the change ships in the open v1.4.2 release.

Traces to: D3, PLAN.md header.

#### Acceptance Criteria

1. WHEN implementation is about to begin, THE Implementation SHALL run the version lookup of `.kiro/steering/changelog-convention-package.md` and SHALL stop and ask the user if the `version` in `package.json` is not `1.4.2`, the `## v1.4.2` heading in `CHANGELOG.md` is dated, there is more than one `(unreleased)` heading, or the `(unreleased)` version differs from `package.json`.
2. THE spec directory SHALL stay `1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray`, and SHALL NOT be renamed or moved.
3. THE Implementation SHALL ship in the v1.4.2 PATCH release, with no breaking change to any public API.

### Requirement 2: One X-Ray warning per process

**User Story:** As a developer who set an X-Ray variable, I want one clear warning when the X-Ray SDK cannot be used, so that I know tracing is off and how to fix it.

Traces to: C1, Section 4.1 "Warning content", Section 4.2 "One warning, two loaders" and "Distinguish not installed from failed", Section 6 item 1, D1.

#### Acceptance Criteria

1. THE Implementation SHALL add the Warning helper as an internal function in a module under `src/lib/utils/`, marked `@private` in its JSDoc.
2. THE Warning helper SHALL NOT be exported from `src/index.js` or `src/lib/tools/index.js`, and SHALL NOT be declared in `types/`.
3. WHEN the Warning helper is called with an error that is SDK missing, THE Warning helper SHALL write one Missing-SDK warning with `console.warn`.
4. THE Missing-SDK warning SHALL name the X-Ray variable or variables that requested tracing, name the package `aws-xray-sdk-core`, give the command `npm install aws-xray-sdk-core`, state that X-Ray tracing is off, and include the error's `code`.
5. WHEN the Warning helper is called with an error that is an SDK initialization failure, THE Warning helper SHALL write one Initialization-failure warning with `console.warn`.
6. THE Initialization-failure warning SHALL name the package `aws-xray-sdk-core`, state that it could not be initialized and that X-Ray tracing is off, and include the error's `message` up to its first line break only.
7. IF the value passed to the Warning helper is not an `Error` or has no string `message`, THEN THE Warning helper SHALL write the Initialization-failure warning with a fixed fallback text in place of the message.
8. THE X-Ray warning SHALL be a single line, and SHALL NOT contain a stack trace, the text `Require stack`, or any line of the error message after its first line break.
9. THE Warning helper SHALL write at most one X-Ray warning per process, however many times and from however many callers it is called, and whichever kind of warning the first call produced.
10. THE Warning helper SHALL NOT throw. IF building or writing the warning throws, THEN THE Warning helper SHALL return without writing.
11. THE Warning helper SHALL use `console.warn` and SHALL NOT import `DebugAndLog`, so that `AWS.classes.js` gains no import of `DebugAndLog`.
12. THE module of the Warning helper SHALL provide a way for tests to reset its once-per-process state, following `.kiro/steering/test-harness-for-private-classes-and-methods.md`, and SHALL NOT call it from package code.
13. THE Warning helper SHALL have complete JSDoc with a description, `@param`, `@returns`, `@example` and `@private`.

### Requirement 3: Direct path warns and keeps loading

**User Story:** As a developer on the Direct path, I want the package to keep loading and to tell me why tracing is off, so that my function keeps serving requests and I can fix the setup.

Traces to: C1, D1, Section 3 "Load order", Section 6 item 2.

#### Acceptance Criteria

1. WHEN X-Ray is requested on the Direct path and requiring the X-Ray SDK or calling `captureHTTPsGlobal()` throws, THE `initializeXRay()` function SHALL pass the error to the Warning helper, leave `AWSXRay` as `null`, mark X-Ray as initialized, and return `null` without throwing.
2. WHEN X-Ray is not requested on the Direct path, THE `initializeXRay()` function SHALL NOT require the X-Ray SDK and SHALL NOT call the Warning helper, as in the Current implementation.
3. WHEN X-Ray is requested on the Direct path and the X-Ray SDK loads and patches `http` and `https`, THE `initializeXRay()` function SHALL behave as in the Current implementation and SHALL NOT call the Warning helper.
4. THE `AWS.classes.js` module SHALL keep calling `initializeXRay()` at module load before `module.exports` is assigned, so that `AWSXRay`, `AwsXRay`, `AWS.XRay` and the binding that `ApiRequest.class.js` destructures stay identical (spec `1-4-0-convert-aws-to-lazy-accessors`).
5. THE package SHALL NOT throw at load, on the first AWS client read, or on any request because the X-Ray SDK is missing or fails to initialize.
6. WHEN the X-Ray SDK is missing on the Direct path, THE package SHALL still serve AWS client reads and HTTP requests without instrumentation, as in the Current implementation.

### Requirement 4: RawXRayProvider reports whether it holds the SDK

**User Story:** As a maintainer, I want RawXRayProvider to say whether it loaded the X-Ray SDK, so that tracer selection can rely on it and tests can check it.

Traces to: C3, Section 4.2 "One warning, two loaders" and "Selection must reflect loadability at call time", Section 6 item 3, Section 7 row 2.

#### Acceptance Criteria

1. WHEN requiring the X-Ray SDK throws in the RawXRayProvider constructor, THE RawXRayProvider SHALL pass the error to the Warning helper, keep its private SDK reference `null`, and not throw.
2. THE RawXRayProvider SHALL expose the Availability getter, which returns `true` when the provider holds the X-Ray SDK and `false` otherwise.
3. THE Availability getter SHALL be read-only and SHALL NOT require the X-Ray SDK again.
4. WHEN the Availability getter is `true`, THE RawXRayProvider SHALL behave as in the Current implementation in `name`, `instrumentClient()`, `captureHttp()`, `openSubsegment()`, `closeSubsegment()` and `addError()`.
5. THE RawXRayProvider SHALL stay an internal class, and the JSDoc of the class and of the Availability getter SHALL describe the getter and the warning.
6. WHEN X-Ray is requested on both paths in one process and the X-Ray SDK is missing, THE package SHALL write exactly one X-Ray warning in total.

### Requirement 5: Powertools tracer selection reflects the SDK

**User Story:** As a developer opted in to Powertools without the Powertools Tracer, I want the start-up line and the selected provider to show that tracing is off when the X-Ray SDK is missing, so that the line tells the truth and no per-client warning is written.

Traces to: C3, C8, Section 3 "Why selection reads the variable at call time", Section 4.2, Section 6 item 4.

#### Acceptance Criteria

1. WHEN `initTracer()` reaches the branch where the Powertools Tracer capability is not enabled, THE `initTracer()` function SHALL select RawXRayProvider only when `isXRayEnvOn()` returns `true` and the constructed RawXRayProvider's Availability getter is `true`, and SHALL select `NoOpTracingProvider` otherwise.
2. WHEN the Powertools Tracer capability is enabled and the `PowertoolsTracerProvider` instance is `null`, THE `initTracer()` function SHALL keep its existing `[PowertoolsInit] PowertoolsTracerProvider initialization failed, falling back` warning and SHALL apply the rule of criterion 1.
3. WHEN criterion 2 selects `NoOpTracingProvider`, THE `initTracer()` function SHALL set `powertoolsState.tracer.enabled` to `false`, as its existing `NoOpTracingProvider` branch does.
4. THE `isXRayEnvOn()` function SHALL keep reading `process.env` at call time, and THE `initTracer()` function SHALL NOT base its selection on `USE_XRAY`, `AWS.XRay`, `AWSXRay` or `AWS.INFO`.
5. WHEN `NoOpTracingProvider` is selected because the X-Ray SDK is missing, THE Start-up line SHALL read `tracer=none`, with its `logger=` and `metrics=` fields unchanged.
6. WHEN `NoOpTracingProvider` is selected because the X-Ray SDK is missing, THE package SHALL NOT write a `RawXRayProvider.instrumentClient failed` line on any AWS client read.
7. WHEN the X-Ray SDK loads, THE `initTracer()` function SHALL select the same provider as the Current implementation for every combination of flags, and the Start-up line SHALL be unchanged.
8. THE `initTracer()` function SHALL keep its outer `catch`, which selects `NoOpTracingProvider` and writes its existing warning, and SHALL NOT throw.
9. WHEN a function is not opted in to the Powertools integration, THE `initPowertools()` function SHALL behave as in the Current implementation.
10. THE JSDoc of `initTracer()` SHALL state the rule of criterion 1.

### Requirement 6: `AWS.INFO.AWSXRayLoaded`

**User Story:** As a developer diagnosing a function, I want to tell "X-Ray requested" apart from "X-Ray SDK loaded", so that I can see why traces are missing without the meaning of `AWSXRayOn` changing.

Traces to: C2, C9, D2, D6, Section 6 item 5.

#### Acceptance Criteria

1. THE `AWS.INFO` getter SHALL return a new boolean property `AWSXRayLoaded` that is `true` when `AWS.XRay !== null` at the time `AWS.INFO` is read, and `false` otherwise.
2. THE `AWS.INFO.AWSXRayOn` property SHALL keep reporting `USE_XRAY`, as in the Current implementation.
3. THE `AWS.INFO` getter SHALL keep every other property name and value unchanged.
4. WHEN the X-Ray variables do not request tracing, THE `AWS.INFO` getter SHALL report `AWSXRayOn: false` and `AWSXRayLoaded: false`, SHALL NOT require the X-Ray SDK, and SHALL NOT call the Warning helper.
5. WHEN X-Ray is requested on the Direct path and the X-Ray SDK loads, THE `AWS.INFO` getter SHALL report `AWSXRayOn: true` and `AWSXRayLoaded: true`.
6. WHEN X-Ray is requested on the Direct path and the X-Ray SDK is missing or fails to initialize, THE `AWS.INFO` getter SHALL report `AWSXRayOn: true` and `AWSXRayLoaded: false`.
7. THE JSDoc of the `AWS` class and of the `INFO` getter SHALL describe `AWSXRayOn` as "requested by an X-Ray variable" and `AWSXRayLoaded` as "the X-Ray SDK loaded and tracing is active".
8. THE declared type of `INFO` in `types/lib/tools/index.d.ts` SHALL stay `object`.

### Requirement 7: No X-Ray call at ApiRequest load

**User Story:** As a developer with X-Ray on, I want no X-Ray error in my cold-start logs from cache-data, so that real errors stand out and log volume drops.

Traces to: C10, C11, Section 6 item 6, Section 8 row "Removing getSegment()".

#### Acceptance Criteria

1. THE `ApiRequest.class.js` module SHALL NOT call `getSegment()` or any other X-Ray SDK method at module load.
2. THE `xRayProxy` value in `ApiRequest.class.js` SHALL always be the mock object built from `xRayProxyFunc` with `addNewSubsegment()`, whether or not the X-Ray SDK loaded.
3. THE `_httpGetExecute()` function SHALL keep `xRaySegment = xRayProxy` as the default of its third parameter.
4. WHEN X-Ray is on and the X-Ray SDK loads, THE `ApiRequest` class SHALL create the same subsegments, annotations and metadata as the Current implementation.
5. WHEN the package loads with `LAMBDA_TASK_ROOT` set, `_X_AMZN_TRACE_ID` unset, an X-Ray variable set to `true` and the X-Ray SDK present, THE package SHALL write no Cold-start error line.

### Requirement 8: Optional peer dependency

**User Story:** As a developer installing cache-data, I want `aws-xray-sdk-core` declared as an optional peer, so that npm shows the supported range without installing the SDK for functions that do not trace.

Traces to: C4, D4, D5, Section 6 item 7, Section 8 row "Optional peer range".

#### Acceptance Criteria

1. THE `package.json` SHALL add `"aws-xray-sdk-core": "^3.3.0"` to `peerDependencies` and `"aws-xray-sdk-core": { "optional": true }` to `peerDependenciesMeta`.
2. THE `package.json` SHALL keep `"aws-xray-sdk-core": "^3.12.0"` in `devDependencies`, and SHALL NOT add `aws-xray-sdk-core` or any other package to `dependencies`.
3. THE `package.json` SHALL keep every other field, dependency and range unchanged.
4. THE `package-lock.json` root package entry SHALL show the same `peerDependencies` and `peerDependenciesMeta` as `package.json`, and no resolved version of any other package SHALL change.
5. THE Implementation SHALL record in the design the observed result of `npm install` with `aws-xray-sdk-core` 2.x present beside the new peer range, on the npm version used, because PLAN.md Section 8 expects a peer conflict but did not confirm it.

### Requirement 9: Backwards compatibility

**User Story:** As a maintainer of a package used in production, I want behavior with the SDK present to stay the same, so that no existing function breaks on upgrade.

Traces to: D1, D2, Section 4.2 "Backward compatibility", AGENTS.md 2.1.

#### Acceptance Criteria

1. THE Implementation SHALL keep every exported name, method signature, parameter name and default value of the public API.
2. THE `AWSXRay`, `AwsXRay` and `AWS.XRay` bindings SHALL keep returning `null` when the X-Ray SDK is not loaded and the SDK object when it is.
3. THE Implementation SHALL add no environment variable, no option, no AWS service call and no IAM permission.
4. THE Start-up line SHALL change only in the case where RawXRayProvider would have been selected without the X-Ray SDK.
5. THE Implementation SHALL change no behavior when the X-Ray variables do not request tracing, apart from the `AWSXRayLoaded: false` field in `AWS.INFO`.
6. THE Implementation SHALL change no source file other than `src/lib/tools/AWS.classes.js`, `src/lib/tools/PowertoolsInit.js`, `src/lib/tools/ApiRequest.class.js`, `src/lib/utils/TracingProvider.js` and the new module of the Warning helper.

### Requirement 10: Documentation, JSDoc and types

**User Story:** As a developer setting up X-Ray, I want every setup page to tell me to install `aws-xray-sdk-core`, so that tracing works the first time.

Traces to: C5 to C9, G6, Section 4.3 "Packaging options" and "Lambda Managed Instances", Section 6 item 8, D7.

#### Acceptance Criteria

1. THE Documentation SHALL add "install `aws-xray-sdk-core` in the function" as a setup step in `docs/lambda-optimization/README.md` under "Enable X-Ray in cache-data", in its checklist item for `CACHE_DATA_AWS_X_RAY_ON`, and as a comment beside `CACHE_DATA_AWS_X_RAY_ON` in its template example.
2. THE Documentation SHALL state in `docs/features/tools/api-request-xray.md`, in its X-Ray setup section, that `ApiRequest` subsegments need an X-Ray variable set to `true` and the X-Ray SDK installed, in addition to Active tracing, and SHALL correct the statement that tracking is automatic when the function has X-Ray enabled.
3. THE Documentation SHALL add the install requirement to the description of `CACHE_DATA_AWS_X_RAY_ON` in `docs/00-example-implementation/README.md`.
4. THE Documentation SHALL state in `docs/features/tools/powertools-integration.md`, in the tracer precedence table, the "No Powertools Tracer installed" paragraph, the "A Powertools Tracer that fails to start" paragraph and the start-up table row for `CacheData_AWSXRayOn=true`, that the Raw X-Ray provider needs the X-Ray SDK, and that without it the Start-up line shows `tracer=none` and one X-Ray warning is written.
5. THE Documentation SHALL NOT edit, move or remove the `TASK-17-PLACEHOLDER` notes in `docs/features/tools/powertools-integration.md`, and SHALL change only X-Ray-specific sentences and table cells of that page (D7).
6. WHERE the install step is added, THE Documentation SHALL add one line each stating that the SDK can also come from a Lambda layer or the Powertools Layer, that Lambda Managed Instances need SDK 3.12.0 or later, and that X-Ray SDK tracing is in maintenance mode, with a link to [#290](https://github.com/63Klabs/cache-data/issues/290).
7. THE Documentation SHALL describe the X-Ray warning and `AWS.INFO.AWSXRayLoaded` where the X-Ray setup is described, and SHALL NOT quote warning text that differs from the implementation.
8. THE Documentation SHALL NOT change `docs/00-example-implementation/example-template-lambda-function.yml` or `example-template-parameters.yml`, other than adding a comment beside the X-Ray variable that points to the install step.
9. THE comments of `XRay` and `AWSXRay` in `types/lib/tools/index.d.ts` SHALL state that the value is `null` when X-Ray is not requested or when `aws-xray-sdk-core` could not be loaded.
10. THE Documentation SHALL NOT mention `AWS_XRAY_CONTEXT_MISSING` (G6) and SHALL NOT describe any feature that does not exist.
11. THE documentation tests under `test/documentation/` and `node scripts/audit-documentation.mjs` SHALL pass.

### Requirement 11: Tests

**User Story:** As a maintainer, I want tests that read what the package writes when the X-Ray SDK is missing or present, so that the silence and the cold-start error cannot return unnoticed.

Traces to: C12, Section 4.2 "Tests that change or are added", Section 6 item 9, Section 8 rows 1, 5 and 6, `test-execution-monitoring.md`.

#### Acceptance Criteria

1. THE Tests SHALL extend the Req 5.5 case of `test/tools/aws-xray-load-tests.jest.mjs` to assert that the child writes exactly one X-Ray warning, that it names `aws-xray-sdk-core` and the X-Ray variable that was set, and that it contains no `Require stack` text.
2. THE Tests SHALL include Child tests asserting that no X-Ray warning is written when the X-Ray variables are unset and when the X-Ray SDK loads.
3. THE Tests SHALL include a Child test on the Powertools path, opted in without the Powertools Tracer, with an X-Ray variable set to `true` and the X-Ray SDK blocked, that asserts the Start-up line reads `tracer=none`, exactly one X-Ray warning is written in total, and no `RawXRayProvider.instrumentClient failed` line is written on the first AWS client read.
4. THE Tests SHALL include a Child test with `LAMBDA_TASK_ROOT` set, `_X_AMZN_TRACE_ID` unset, an X-Ray variable set to `true` and the X-Ray SDK present, that asserts loading the package writes no Cold-start error line.
5. THE Tests SHALL include unit tests of `AWS.INFO.AWSXRayLoaded` for X-Ray off, X-Ray on with the SDK loaded, and X-Ray on with the SDK blocked, and SHALL assert `AWSXRayOn` in each case.
6. THE Tests SHALL include unit tests of the Availability getter with the SDK loadable and with the SDK blocked.
7. THE Tests SHALL include unit tests of the Warning helper for: a Missing-SDK warning; an Initialization-failure warning for a `MODULE_NOT_FOUND` error of another module whose require stack names `aws-xray-sdk-core`; an Initialization-failure warning for a non-`MODULE_NOT_FOUND` error; a non-`Error` value; a second call writing nothing; and a multi-line message whose later lines are not written.
8. THE Tests SHALL include a property-based test of `initTracer()` selection over every combination of Powertools Tracer capability on or off, Powertools Tracer instance created or `null`, X-Ray variable on or off, and X-Ray SDK loadable or not, asserting Property 1.
9. THE property-based test of criterion 8 SHALL simulate X-Ray SDK loadability by a Child test or a module stub, and SHALL NOT filter a generator by the predicate it asserts.
10. THE Tests SHALL include a property-based test asserting Properties 2 and 3 of the Warning helper.
11. EACH property-based test SHALL use fast-check, SHALL NOT pass a `seed` option to `fc.assert`, and SHALL use `numRuns` of at most 10 when each run spawns a child process.
12. EACH Child test SHALL reuse `test/helpers/aws-classes-child-runner.mjs` and its fixture, or `test/powertools/fixtures/powertools-load-child.cjs`, where they fit, SHALL invoke the Node.js executable directly, SHALL NOT run `npm test` or Jest in the child, SHALL set a timeout of at most 120 seconds, and SHALL pass an environment that removes any X-Ray, Powertools and Lambda variable it does not set.
13. ANY new child fixture SHALL NOT be matched by the `testMatch` pattern of `jest.config.mjs`.
14. THE Tests SHALL restore every environment variable, mock and global they change in `afterEach`, SHALL reset the Warning helper state between in-process tests, and SHALL use no real AWS service and no real network.
15. THE Tests of criteria 1, 3 and 4 SHALL fail when run against the Current implementation.
16. THE existing tests, including `test/request/api-request-xray-tests.jest.mjs`, its property counterpart, `api-request-xray-trace-tests`, `test/tools/aws-xray-load-tests.jest.mjs` and `test/powertools/property/tracer-provider-selection-property-tests.jest.mjs`, SHALL keep passing. IF an existing assertion encodes `raw-xray` selection without the X-Ray SDK, THEN THE Implementation SHALL change that assertion and record the reason in the design.

### Requirement 12: Test-stage verification (user-run)

**User Story:** As the maintainer, I want the warning and the cold-start fix checked in a real Lambda before release, so that the docs and the CHANGELOG state observed behavior.

Traces to: D9, Section 4.3 "Verification in Lambda", Section 6 item 10.

#### Acceptance Criteria

1. THE `tasks.md` SHALL include a Test-stage checklist for the user to run in a test-stage Lambda before v1.4.2 is released.
2. THE Test-stage checklist SHALL include Check 1: an X-Ray variable set to `true` and the X-Ray SDK not packaged, run once not opted in and once opted in to Powertools without the Powertools Tracer. Expected: one X-Ray warning per cold start, `tracer=none` in the Start-up line when opted in, and no `RawXRayProvider.instrumentClient failed` line.
3. THE Test-stage checklist SHALL include Check 2: an X-Ray variable set to `true` and the X-Ray SDK packaged. Expected: no Cold-start error line, and DynamoDB, S3 and `ApiRequest/...` subsegments in X-Ray.
4. THE Test-stage checklist SHALL state that it may share the session of task 16 of spec `1-4-2-powertools-integration-never-starts-the-package`.
5. IF a check does not match its expected result, THEN THE user SHALL treat it as blocking the v1.4.2 release and reopen PLAN.md.
6. THE agent SHALL NOT mark the Test-stage checklist complete; the user records the results.

### Requirement 13: CHANGELOG

**User Story:** As a developer who upgrades, I want to know that missing-SDK tracing now warns, what the new field is, and what the new peer range means for me, so that I can fix my setup.

Traces to: D3, D5, G7, Section 6 item 11, `changelog-convention-package.md`.

#### Acceptance Criteria

1. THE Final Task SHALL repeat the version lookup of `.kiro/steering/changelog-convention-package.md` and SHALL stop and ask the user under the conditions of Requirement 1, criterion 1.
2. THE Changelog Entries SHALL be added under `## v1.4.2 (unreleased)`, after the existing entries of each category, in the categories `### Fixed`, `### Added` and `### Dependencies`, in the category order of the convention.
3. THE `### Fixed` entries SHALL say that a missing or failing X-Ray SDK now writes one warning; that the Powertools provider and Start-up line reflect whether the SDK loaded; that `ApiRequest` no longer causes a Cold-start error line; and that the X-Ray setup docs list the install step. Closely related entries MAY be merged.
4. THE `### Fixed` entries SHALL state the affected version range, established from `CHANGELOG.md` and git history. IF the range cannot be established, THEN THE Final Task SHALL ask the user.
5. THE `### Added` entry SHALL describe `AWS.INFO.AWSXRayLoaded` and state that `AWSXRayOn` is unchanged.
6. THE `### Dependencies` entry SHALL describe `aws-xray-sdk-core` `^3.3.0` as an optional peer dependency, with a sub-bullet that a function with SDK 2.x installed must upgrade to 3.3.0 or later.
7. EACH entry that adds or changes behavior SHALL carry the sub-bullet "This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do."
8. EACH entry SHALL end with `[Spec: 1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray](.kiro/specs/1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray/) addresses [#289](https://github.com/63klabs/cache-data/issues/289)`, with the issues URL taken from `bugs.url` in `package.json`.
9. THE Implementation SHALL leave every other heading, dated section, intro text and existing entry of `CHANGELOG.md` unchanged.

### Requirement 14: Spin-off issue drafts

**User Story:** As the maintainer, I want the two spin-offs I approved written up, so that they are tracked outside this fix.

Traces to: D8, D10, Section 7 rows S1 and S3.

#### Acceptance Criteria

1. THE Final Task SHALL draft a title and body for S1, removal of the dead `captureHttp()` function and the unused `#XRayOn` getter in `src/lib/tools/AWS.classes.js`, for the `63Klabs/cache-data` repository.
2. THE Final Task SHALL draft a title and body for S3, checking Atlantis starters and templates that set `CACHE_DATA_AWS_X_RAY_ON` for a missing `aws-xray-sdk-core`.
3. THE Final Task SHALL show both drafts to the user and SHALL create an issue only after the user confirms its text and, for S3, names the target repository.
4. THE drafts SHALL contain no credentials, account IDs or internal hostnames.
5. IF `gh` is not installed, not authenticated, or the command fails, THEN THE Final Task SHALL stop and report the error, and SHALL NOT retry through another tool or API.
6. THE Implementation SHALL NOT change code for S1 or S3 in this spec.

### Requirement 15: Close GitHub issue #289

**User Story:** As the maintainer, I want issue #289 closed with a note that names the release, so that the reporter and watchers know where the fix ships.

Traces to: convention of the other 1-4-2 specs. Not in PLAN.md.

#### Acceptance Criteria

1. THE Final Task SHALL close the issue only after the Changelog Entries are written and every criterion of Requirement 16 passes.
2. IF the Test-stage checklist has no recorded results, THEN THE Final Task SHALL ask the user whether to close the issue now or after the checks, and SHALL follow the answer.
3. BEFORE closing, THE Final Task SHALL check with `gh issue view 289 --repo 63Klabs/cache-data --json state,title` that the issue is open and that its title is "X-Ray tracing turns off silently when aws-xray-sdk-core is not installed, and the docs never say to install it".
4. IF the issue is already closed or its title differs, THEN THE Final Task SHALL NOT comment or close, and SHALL report the state to the user.
5. THE Final Task SHALL close the issue with `gh issue close 289 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`, naming the repository explicitly because the `origin` remote is CodeCommit.
6. IF `gh` is not installed, not authenticated, or the command fails, THEN THE Final Task SHALL stop and report the error, and SHALL NOT retry through another tool or API.
7. THE Final Task SHALL NOT close, comment on or edit any other issue, other than creating the issues of Requirement 14.

### Requirement 16: Validation

**User Story:** As a maintainer, I want the full suite to pass before this change is committed, so that the npm publish pipeline is not blocked.

Traces to: `test-requirements.md`, `test-execution-monitoring.md`, AGENTS.md 13.2.

#### Acceptance Criteria

1. WHEN the change is complete, THE Implementation SHALL pass `npm test` with exit code 0.
2. WHEN the change is complete, THE Implementation SHALL pass `npm run test:types`.
3. WHEN the documentation tests run with `npm test -- test/documentation/` and `node scripts/audit-documentation.mjs` runs, they SHALL pass.
4. WHEN a new or changed test file is run alone with `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`, it SHALL pass.
5. WHEN the property-based tests of this feature run under three different `FC_SEED` values, they SHALL pass each time.
6. WHEN a test run ends, no Jest process and no child fixture process SHALL be left running (`ps aux | grep -E "jest|child" | grep -v grep`).
7. WHEN the change is complete, `git status` SHALL show changes only in the source files of Requirement 9 criterion 6, `types/lib/tools/index.d.ts`, `docs/lambda-optimization/README.md`, `docs/features/tools/api-request-xray.md`, `docs/features/tools/powertools-integration.md`, `docs/00-example-implementation/`, `test/`, `package.json`, `package-lock.json`, `CHANGELOG.md` and this spec directory, apart from the uncommitted change that existed before this spec started (`.kiro/specs/1-4-2-powertools-integration-never-starts-the-package/tasks.md`).

## Correctness properties

**Property 1: Tracer selection.** For every combination of Powertools Tracer capability (on, off), Powertools Tracer instance (created, `null`), X-Ray variable (on, off) and X-Ray SDK (loadable, not loadable) on an opted-in function, the provider selected by `initTracer()` is `powertools-tracer` when the capability is on and the instance is created; otherwise `raw-xray` when the X-Ray variable is on and the X-Ray SDK is loadable; otherwise `none`. In particular, `raw-xray` is never selected when the X-Ray SDK is not loadable. Validates Requirement 5, criteria 1 to 3 and 7.

**Property 2: One warning per process.** For every non-empty sequence of calls to the Warning helper with values drawn from SDK-missing errors, SDK initialization failures and non-`Error` values, exactly one line is written to `console.warn`, and its kind matches the first call. Validates Requirement 2, criteria 3, 5, 7 and 9.

**Property 3: No require stack in the warning.** For every error whose message is a first line followed by a line break and any further text, including `Require stack:` and absolute paths, the X-Ray warning contains no line break and none of the text after the first line break. Generators build the further text separately from the first line, so a violating draw is reachable by construction. Validates Requirement 2, criteria 6 and 8.

## Traceability

| Requirement | Plan decisions and findings |
|-------------|-----------------------------|
| 1 Version check | D3, PLAN.md header |
| 2 One X-Ray warning per process | C1, D1, Section 4.1 "Warning content", Section 4.2, Section 6 item 1, Section 7 row 1, Section 8 row 1 |
| 3 Direct path | C1, D1, Section 3 "Load order", Section 6 item 2 |
| 4 RawXRayProvider availability | C3, Section 4.2, Section 6 item 3, Section 7 row 2 |
| 5 Powertools tracer selection | C3, C8, Section 3 "Why selection reads the variable at call time", Section 6 item 4, Section 8 row 3 |
| 6 `AWS.INFO.AWSXRayLoaded` | C2, C9, D2, D6, Section 6 item 5 |
| 7 No X-Ray call at ApiRequest load | C10, C11, Section 6 item 6, Section 8 row 5 |
| 8 Optional peer dependency | C4, D4, D5, G2, G7, Section 6 item 7, Section 8 row 2 |
| 9 Backwards compatibility | D1, D2, Section 4.2 "Backward compatibility", AGENTS.md 2.1 |
| 10 Documentation, JSDoc and types | C5 to C9, G6, D7, Section 4.3, Section 6 item 8, Section 7 row 3 |
| 11 Tests | C12, Section 4.2, Section 6 item 9, Section 8 rows 1, 5 and 6 |
| 12 Test-stage verification | D9, G5, Section 4.3, Section 6 item 10 |
| 13 CHANGELOG | D3, D5, G7, Section 6 item 11 |
| 14 Spin-off issue drafts | D8, D10, G4, Section 7 rows S1 and S3 |
| 15 Close #289 | Convention of the other 1-4-2 specs. Not in PLAN.md |
| 16 Validation | Sections 4.2 and 8 |
| Not in scope | D7, D10, G6, G7, Section 7 rows S2, #290/#291, parser consolidation |
