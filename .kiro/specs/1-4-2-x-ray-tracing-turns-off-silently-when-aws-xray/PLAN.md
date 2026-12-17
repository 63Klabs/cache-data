# X-Ray tracing turns off silently when aws-xray-sdk-core is not installed, and the docs never say to install it

> **Status**: Locked on 2026-12-17. All recommendations adopted (D4 to D10).
> **Issue**: [ISSUE.md](ISSUE.md) ([#289](https://github.com/63Klabs/cache-data/issues/289))
> **Reviewed against**: `dev` at `6247445` on 2026-12-17. The working tree has one uncommitted change outside this spec (`.kiro/specs/1-4-2-powertools-integration-never-starts-the-package/tasks.md`). `package.json` is `1.4.2` and `CHANGELOG.md` has `## v1.4.2 (unreleased)`, so the version check passes. `node_modules` is not installed in this checkout, so nothing was run; SDK behavior was read from the published `aws-xray-sdk-core@3.12.0` tarball.
> **Target release**: v1.4.2 (PATCH), following the release's documented departure from AGENTS.md section 2.2 that other v1.4.2 entries already state.

## 1. Summary

With `CACHE_DATA_AWS_X_RAY_ON` or `CacheData_AWSXRayOn` set to `true`, cache-data requires `aws-xray-sdk-core` from the function's dependency tree. When the package cannot be loaded, cache-data turns tracing off and writes nothing, so a user who followed the docs gets no S3, DynamoDB, SSM, Secrets Manager or HTTP subsegments and no hint why. The Lambda Node.js runtime does not include the SDK, cache-data does not declare it, and no doc page says to install it. On the Powertools path the start-up line claims `tracer=raw-xray` while tracing is off. Separately, when the SDK *is* installed, `ApiRequest.class.js` calls `getSegment()` at module load and the SDK logs a "Missing AWS Lambda trace data" error with a stack trace on every cold start.

Fix: one warning per process when X-Ray is requested and the SDK cannot be loaded; select `NoOpTracingProvider` on the Powertools path in that case; add `AWS.INFO.AWSXRayLoaded` without changing `AWSXRayOn`; declare the SDK as an optional peer dependency (`^3.3.0`); remove the module-level `getSegment()` call; and add the install step to every X-Ray setup page. No change to behavior when the SDK is present, and no new throw.

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| C1 | `initializeXRay()` wraps the require in a `try` whose `catch` sets `AWSXRay = null` and logs nothing | **Confirmed** | `src/lib/tools/AWS.classes.js:33-50`, catch at `:44-46`. The same catch also swallows a failure of `captureHTTPsGlobal()` (`:42-43`), so a loadable but failing SDK is equally silent. Code dates from `1ce6f69` (2025-07-15). |
| C2 | `AWS.INFO.AWSXRayOn` reports the environment variable, not whether the SDK loaded | **Confirmed** | `AWS.classes.js:336` returns `USE_XRAY`, defined at `:18` from the two variables only. |
| C3 | On the Powertools opted-in path without the Tracer, `initTracer()` picks `RawXRayProvider` from the variable alone, the start-up line says `tracer=raw-xray`, and the first client logs `RawXRayProvider.instrumentClient failed: Cannot read properties of null (reading 'captureAWSv3Client')` | **Confirmed by reading; runtime check per D9** | Selection uses `isXRayEnvOn()` only (`PowertoolsInit.js:189-193`, `:244-246`, `:254-256`). `RawXRayProvider` constructor swallows the require failure and keeps `#xray = null` (`TracingProvider.js:97-104`); `instrumentClient()` then dereferences null and warns (`:119-125`). `writeSummaryLine()` prints the provider name (`PowertoolsInit.js:359-363`). `AWS.classes.js:87-92` routes every client through the provider when one exists. The exact log text needs runtime confirmation, but the code path is unambiguous. |
| C4 | `aws-xray-sdk-core` is a devDependency only, never runtime or peer | **Confirmed** | `package.json:45` (`^3.12.0` in `devDependencies`); `peerDependencies` (`:19-28`) lists only the three Powertools packages. |
| C5 | The Lambda Node.js runtime does not include the SDK | **Confirmed (AWS docs)** | Lambda guide "Using the X-Ray SDK to instrument your Node.js functions" (https://docs.aws.amazon.com/lambda/latest/dg/nodejs-tracing.html) says to add the `aws-xray-sdk-core` package to the function. |
| C6 | `docs/lambda-optimization/README.md` lists three steps with no install step | **Confirmed** | `docs/lambda-optimization/README.md:370-379`. The checklist at `:606` and the template at `:670` have the same gap. |
| C7 | `docs/features/tools/api-request-xray.md` says tracking is automatic and mentions neither the variable nor the SDK | **Confirmed** | "X-Ray tracking is automatic when your Lambda function has X-Ray enabled", and its setup section covers only `TracingConfig`/`Tracing: Active`. |
| C8 | `docs/features/tools/powertools-integration.md` says the Raw X-Ray provider works "without installing a Powertools Tracer" | **Confirmed** | `powertools-integration.md:316`. The precedence table (`:308-314`) and the start-up table row at `:434` also imply `raw-xray` from the variable alone. |
| C9 | `types/lib/tools/index.d.ts` describes `AWSXRay` as null "if X-Ray is not enabled", omitting the missing-SDK case | **Confirmed** | `types/lib/tools/index.d.ts:254-255` and `:263-267`. The JSDoc of the `AWS.XRay` getter is already correct (`AWS.classes.js:611-626`). |
| C10 | `ApiRequest.class.js` calls `AWS.XRay.getSegment()` at module load; in Lambda this logs `Missing AWS Lambda trace data for X-Ray...` with a stack on every cold start | **Confirmed by reading the SDK; runtime check per D9** | `ApiRequest.class.js:137`. In SDK 3.12.0, `getSegment()` calls `segment.resolveLambdaTraceData()` on the Lambda facade segment when `LAMBDA_TASK_ROOT` is set (`dist/lib/context_utils.js:85-93`). With no trace ID from `InvokeStore` or `_X_AMZN_TRACE_ID`, it calls `contextMissing('Missing AWS Lambda trace data for X-Ray. ...')` (`dist/lib/env/aws_lambda.js:73-92`). The default strategy is `LOG_ERROR`, which logs `err.stack` (`context_utils.js:20-24`, `:199-200`). During init there is no trace ID. |
| C11 | The segment read at load is used only when X-Ray is off, so the call has no purpose | **Confirmed** | `xRayProxy` is used as the default of `_httpGetExecute(..., xRaySegment = xRayProxy)` (`:154`) and is passed explicitly only in the `else` branch where `AWSXRay` is falsy (`:1413`). Every X-Ray-on path passes a real subsegment (`:1349-1355`, `:772`). So when X-Ray is on, the facade segment captured at `:137` is never used. |
| C12 | Reproduced locally with a fake daemon: subsegments with the SDK present, none and no log with it unresolvable | **Unverifiable by reading; consistent with the code; runtime check per D9** | Existing child test `test/tools/aws-xray-load-tests.jest.mjs:86-97` already blocks the SDK (`blockXray`) and asserts `AWSXRay` is null, but checks no output, which is why the silence was never caught. |
| C13 | X-Ray SDK in maintenance mode since 2026-02-25 | **Confirmed** | `aws/aws-xray-sdk-node` README: "The AWS X-Ray SDKs will enter maintenance mode on February 25, 2026." |
| C14 | A nested second copy could split trace context and double-patch `http`/`https` | **Plausible, not verified** | The SDK keeps context in its own module state, and `captureHTTPsGlobal` patches the shared core modules. Not tested here. It is a reason against a regular dependency, not something this plan needs to prove. |

Facts the issue does not mention:

- `@aws-lambda-powertools/tracer` 2.x depends on `aws-xray-sdk-core` `^3.12.0` (`npm view @aws-lambda-powertools/tracer dependencies`). A function that installed the Powertools Tracer from npm normally has the SDK hoisted, and the Powertools Layer ships it, so those users are usually not affected. The users hit are the ones who set only the cache-data variable.
- `captureAWSv3Client`, which cache-data calls, first appears in `aws-xray-sdk-core` 3.3.0 (absent in the 3.2.0 tarball, present in 3.3.0).
- The AWS X-Ray docs state 3.12.0 is the minimum SDK version for Lambda Managed Instances (https://docs.aws.amazon.com/xray/latest/devguide/xray-nodejs.html).

## 3. Current state

**Load order.** `src/lib/tools/index.js:22` requires `AWS.classes.js` first. `AWS.classes.js` evaluates `USE_XRAY` once (`:18`) and, when true, calls `initializeXRay()` at module load (`:637-639`) so that `AWSXRay`, its alias, and the binding `ApiRequest.class.js:4` destructures are set before `module.exports` is assigned. That was a deliberate decision of spec `1-4-0-convert-aws-to-lazy-accessors` and is guarded by `test/tools/aws-xray-load-tests.jest.mjs`. `ApiRequest.class.js` then loads (`index.js:23`) and computes `xRayProxy` at `:137`. `initPowertools()` runs last (`index.js:647`).

**Two X-Ray paths.**
- *Direct path* (not opted in to Powertools): `instrumentClient()` falls back to `AWSXRay.captureAWSv3Client()` (`AWS.classes.js:94-100`); HTTP is patched in `initializeXRay()`; `ApiRequest` creates its own `ApiRequest/<host>/...` subsegments via `AWSXRay.captureAsyncFunc` (`ApiRequest.class.js:1344-1356`, `:1079-1082`).
- *Powertools opted-in path*: `initTracer()` picks exactly one provider (`PowertoolsInit.js:227-262`). `dao-cache.js` and `dao-endpoint.js` open `cache-read`, `cache-write` and `endpoint-request` subsegments through it (`dao-cache.js:794-796`, `:906-908`; `dao-endpoint.js:318-320`). `RawXRayProvider` does its own `require("aws-xray-sdk-core")` (`TracingProvider.js:99`), independent of `AWS.classes.js`.

**Why selection reads the variable at call time.** `isXRayEnvOn()` re-reads `process.env` on each `initPowertools()` run. The property tests depend on this: they set `CacheData_AWSXRayOn` at runtime after `resetForTesting()` and expect `raw-xray` (`test/powertools/property/tracer-provider-selection-property-tests.jest.mjs:156-180`). `USE_XRAY` in `AWS.classes.js` is a load-time constant, so the fix must not make `initTracer()` depend on `AWS.XRay` alone.

**Related work in the same release.** Spec `1-4-2-powertools-integration-never-starts-the-package` (#278) made `initPowertools()` run and added the start-up line. Its code tasks (1-15) are done; task 16 (user's test-stage verification), 17 (finalize `powertools-integration.md`, which still holds `TASK-17-PLACEHOLDER` notes at `:322`, `:324`, `:438`), 18 and 19 are open. This spec edits the same `initTracer()` and the same doc section. Spec `1-4-2-apirequest-adds-unsanitized-upstream-response` changed the `ApiRequest` X-Ray data and is complete.

**Dead code noticed.** `captureHttp()` in `AWS.classes.js:119-127` has no caller, and the private `#XRayOn` getter (`:228-230`) is unused.

## 4. Review

### 4.1 Security

- **Fail mode.** Missing SDK fails open for the application (requests still served) and closed for tracing. That is the right default for availability. Throwing at load would be safer for observability but would take down production functions on upgrade, so it is ruled out (D1).
- **Observability as a control.** Silent loss of traces hides latency and error evidence that teams may rely on for incident response. A visible warning restores that signal.
- **Warning content.** A `MODULE_NOT_FOUND` error message from Node includes a "Require stack" with absolute paths (`/var/task/...`). Low sensitivity, but noisy. The warning should be a fixed sentence naming the package, the variable that requested it, and the install command, plus `error.code`, without the require stack. For a non-`MODULE_NOT_FOUND` failure (SDK present but throws), include `error.message` only.
- **Dependency footprint.** An optional peer dependency adds no installed code and no supply-chain surface for users who do not trace. A regular dependency would install a maintenance-mode package into every consumer.
- **IAM.** No change. X-Ray still needs `xray:PutTraceSegments` and `xray:PutTelemetryRecords`, which Active tracing grants through `AWSXRayDaemonWriteAccess`.
- **Disclosure.** Not a vulnerability. No special handling of the public spec directory is needed.

### 4.2 Software engineering

- **One warning, two loaders.** Both `initializeXRay()` and `RawXRayProvider`'s constructor require the SDK. If each warns, an opted-in function with the variable set gets two warnings. A small internal once-per-process helper used by both keeps it to one.
- **Selection must reflect loadability at call time.** `initTracer()` should select `RawXRayProvider` only when the variable is on *and* the provider actually holds the SDK (for example an `available` getter on `RawXRayProvider`), else `NoOpTracingProvider`. This keeps the runtime-env property tests valid and matches the existing `PowertoolsTracerProvider` fallback pattern (`PowertoolsInit.js:236-249`, which checks `provider.instance !== null`).
- **Same change on the Tracer-fallback branch.** When the Powertools Tracer fails to construct and the variable is on, the same loadability check applies (`:244-246`).
- **Distinguish "not installed" from "failed".** `MODULE_NOT_FOUND` for `aws-xray-sdk-core` itself gets the install hint. A `MODULE_NOT_FOUND` for one of the SDK's own dependencies, or any other error, gets a generic "could not be initialized" warning. Checking that the error message names `'aws-xray-sdk-core'` is enough; `require.resolve` first is an alternative.
- **Backward compatibility.** `AWS.INFO.AWSXRayOn` keeps its meaning. `AWSXRay`/`AwsXRay`/`AWS.XRay` keep returning `null` when not loaded. A new `AWS.INFO` field is additive. `INFO` is typed `object` (`types/lib/tools/index.d.ts:258`), so no type breaks. The start-up line changes from `tracer=raw-xray` to `tracer=none` only in the case where tracing never worked.
- **`xRayProxy`.** Making it always the mock object is behavior-neutral (C11) and removes the cold-start error. `_httpGetExecute`'s default parameter keeps working.
- **Tests that change or are added.**
  - `test/tools/aws-xray-load-tests.jest.mjs` Req 5.5 case: extend to assert exactly one warning on stderr naming the package; add a case asserting no warning when X-Ray is off, and none when the SDK loads.
  - New child-process case on the Powertools path with the SDK blocked: start-up line says `tracer=none`, one warning total, no `RawXRayProvider.instrumentClient failed` line on first client read.
  - New child-process case with `LAMBDA_TASK_ROOT` set, no `_X_AMZN_TRACE_ID`, SDK present, X-Ray on: loading the package writes no "Missing AWS Lambda trace data" line. This is deterministic per C10.
  - `AWS.INFO` unit tests for the new field (on/off, loaded/blocked), and a `RawXRayProvider` unit test for the availability getter.
  - Property test on `initTracer()` selection: for all combinations of opted-in, tracer flag, variable and SDK loadability, the provider is `raw-xray` only if the variable is on and the SDK loaded. The SDK-loadability input must be simulated (child process or module stub), not filtered on the asserted predicate.
  - The existing `raw-xray` property tests keep passing because the SDK is a devDependency.
- **Docs and types to update.** `docs/lambda-optimization/README.md` (`:370-385`, `:606`, `:670`), `docs/features/tools/api-request-xray.md` (setup section), `docs/features/tools/powertools-integration.md` (`:308-320`, `:434`), `docs/00-example-implementation/README.md:226`, `types/lib/tools/index.d.ts:254-267`, JSDoc of `AWS.INFO` (`AWS.classes.js:321-323`) and `RawXRayProvider`.

### 4.3 Cloud engineering

- **Topology.** All changes run inside the Lambda init phase. No infrastructure, template or IAM change. The example SAM templates that set `CACHE_DATA_AWS_X_RAY_ON` (`docs/00-example-implementation/example-template-lambda-function.yml:53`, `example-template-parameters.yml:106`) need only a comment or README pointer to the install step.
- **Packaging options for users.** Install `aws-xray-sdk-core` in the function's `package.json`, or provide it from a layer (`/opt/nodejs/node_modules`), or use the Powertools Layer which ships it. The docs should name the first and mention the others in one line.
- **Log volume and cost.** One warning per execution environment cold start. Removing the cold-start error line reduces log volume for every traced function.
- **Stages.** Behavior is the same in every stage. A function that sets the variable only in production will see the warning only there, which is the point.
- **Lambda Managed Instances.** AWS docs require SDK 3.12.0 or later there. The peer range stays `^3.3.0` (D5) and the docs carry a one-line note.
- **Rollout and rollback.** Additive and log-only. Rolling back the package restores the silent behavior with no data impact.
- **Verification in Lambda.** The cold-start error and the warning are both observable in CloudWatch Logs of a test-stage function. Two user-run checks are added (D9) and can share the session of #278 task 16.

## 5. Gaps and observations

- **G1. Loaded-state name.** Resolved: `AWSXRayLoaded` (D6).
- **G2. Peer range.** Resolved: `^3.3.0` (D5). Residual risk recorded in section 8 for functions that have SDK 2.x installed.
- **G3. Sequencing with #278.** Resolved: implement now, edit only X-Ray-specific sentences of `powertools-integration.md` (D7).
- **G4. Atlantis starters.** Spin-off S3, to be created in the Atlantis repositories (D10).
- **G5. Runtime confirmation.** Resolved: local child-process tests plus two user-run test-stage checks (D9).
- **G6. `AWS_XRAY_CONTEXT_MISSING`.** Users can silence SDK context errors with this variable. After removing the module-level call, cache-data itself should cause none; docs need not mention it. Note only.
- **G7. SDK 2.x installs.** `aws-xray-sdk-core` 2.x has no `captureAWSv3Client`, so on the direct path `instrumentClient()` fails inside its `catch` and returns the client uninstrumented with no message (`AWS.classes.js:95-100`). Such functions get HTTP subsegments but no AWS SDK subsegments today. Note only; the peer range and CHANGELOG text tell those users to upgrade.

## 6. Proposed approach

1. **Single warning helper.** Add an internal, once-per-process function in `src/lib/utils/`, marked `@private` and reachable from tests through the TestHarness pattern. When X-Ray is requested and `aws-xray-sdk-core` itself cannot be found, it writes one `console.warn` line that names the variable that was set, the package, and `npm install aws-xray-sdk-core`, and states that X-Ray tracing is off. For any other initialization failure (including `MODULE_NOT_FOUND` for one of the SDK's own dependencies, detected by the error message not naming `'aws-xray-sdk-core'`) it writes one generic line with `error.message`. It never prints the require stack. `console.warn` matches the existing warnings in `AWS.classes.js` and `TracingProvider.js` and keeps `DebugAndLog` out of `AWS.classes.js`.
2. **`initializeXRay()`** (`AWS.classes.js:33-50`) calls the helper from its `catch`. Otherwise unchanged: `AWSXRay` stays `null` and load never throws.
3. **`RawXRayProvider`** (`TracingProvider.js:94-193`) calls the same helper when its require fails and exposes a read-only getter that is `true` only when it holds the SDK. The getter name is chosen in design.
4. **`initTracer()`** (`PowertoolsInit.js:227-262`) selects `RawXRayProvider` only when `isXRayEnvOn()` is true and the constructed provider's availability getter is `true`; otherwise `NoOpTracingProvider`. The same rule applies on the branch where the Powertools Tracer fails to construct. The start-up line then reads `tracer=none` in that case. `isXRayEnvOn()` keeps reading `process.env` at call time.
5. **`AWS.INFO`** (`AWS.classes.js:324-338`) gains `AWSXRayLoaded`, a boolean that is `true` when `AWS.XRay !== null`. `AWSXRayOn` is unchanged. Update the `AWS` class JSDoc, the `INFO` getter JSDoc, and the comments in `types/lib/tools/index.d.ts:254-267`.
6. **`ApiRequest.class.js:137`**: `xRayProxy` is always the mock object. No `getSegment()` call at module load.
7. **`package.json`**: add `"aws-xray-sdk-core": "^3.3.0"` to `peerDependencies` and `{ "optional": true }` to `peerDependenciesMeta`. Keep the `^3.12.0` devDependency.
8. **Documentation.**
   - `docs/lambda-optimization/README.md`: add "install `aws-xray-sdk-core`" to "Enable X-Ray in cache-data" (`:370-385`), to the checklist (`:606`), and as a comment beside the template variable (`:670`).
   - `docs/features/tools/api-request-xray.md`: state that ApiRequest subsegments need `CACHE_DATA_AWS_X_RAY_ON=true` and the installed SDK, in addition to Active tracing.
   - `docs/00-example-implementation/README.md:226`: add the install requirement to the variable's description.
   - `docs/features/tools/powertools-integration.md`: in the precedence table (`:308-314`), the "No Powertools Tracer installed" paragraph (`:316`), the Tracer-failed paragraph (`:318`) and the start-up table row (`:434`), state that `raw-xray` needs the SDK and that the line shows `none` with one warning when it is missing. Do not touch the `TASK-17-PLACEHOLDER` notes; #278 task 17 finishes them.
   - Where the install step is added, one line each: the SDK can also come from a layer or the Powertools Layer; Lambda Managed Instances need 3.12.0 or later; X-Ray SDK tracing is in maintenance mode and [#290](https://github.com/63Klabs/cache-data/issues/290) tracks an OpenTelemetry provider.
9. **Tests**, as listed in section 4.2: the extended Req 5.5 child test, the Powertools-path child test with the SDK blocked, the `LAMBDA_TASK_ROOT` cold-start child test, `AWS.INFO.AWSXRayLoaded` unit tests, the `RawXRayProvider` availability unit test, the warning-helper unit tests (once-only, both message shapes, no require stack), and the `initTracer()` selection property test with simulated SDK loadability. All existing tests keep passing.
10. **Test-stage verification (user-run).** `tasks.md` includes a checklist the user runs in a test-stage Lambda before v1.4.2 is released; the agent must not mark it complete. Check 1: variable on, SDK not packaged, once not opted in and once opted in to Powertools without the Tracer. Expect one warning per cold start, `tracer=none` in the start-up line when opted in, and no `RawXRayProvider.instrumentClient failed` line. Check 2: variable on and SDK packaged. Expect no `Missing AWS Lambda trace data` line at cold start, and DynamoDB, S3 and `ApiRequest/...` subsegments in X-Ray. The checks may share the session of #278 task 16.
11. **CHANGELOG** under `## v1.4.2 (unreleased)`, with spec link and [#289](https://github.com/63Klabs/cache-data/issues/289), each entry carrying the release's PATCH-departure note where it adds or changes behavior:
    - Fixed: silent X-Ray off now warns; Powertools start-up line and provider reflect the SDK; no cold-start X-Ray error from `ApiRequest`; X-Ray setup docs list the install step.
    - Added: `AWS.INFO.AWSXRayLoaded`.
    - Dependencies: `aws-xray-sdk-core` `^3.3.0` as an optional peer dependency, with a sub-bullet that a function with SDK 2.x installed must upgrade to 3.3.0 or later.

Alternatives considered and not chosen:
- *Throw at load when the SDK is missing*: breaks running functions on upgrade (D1).
- *Regular dependency*: adds a maintenance-mode package to every consumer, risks a second copy beside the Powertools Tracer's, and cache-data has no runtime dependencies today (D4).
- *Peer range `^3.12.0`*: rejects users on 3.3 to 3.11 although cache-data needs nothing newer than 3.3.0 (D5).
- *Change `AWSXRayOn` to mean "loaded"*: silently changes a public diagnostic (D2).
- *Make `initTracer()` read `AWS.XRay`*: ties selection to a load-time constant and breaks the runtime-env property tests (section 3).

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| Warn on any SDK initialization failure, not only missing package | Include | Same catch swallows `captureHTTPsGlobal` failures (C1) | S | L |
| `RawXRayProvider` availability getter | Include | Needed for correct selection and testable | S | L |
| Doc note on Lambda Managed Instances needing SDK 3.12.0+ | Include | One line where the install step is added; from AWS docs | S | L |
| S1. Remove dead `captureHttp()` and unused `#XRayOn` in `AWS.classes.js` | Spin off (create, D10) | Unrelated cleanup; private, no behavior change | S | L |
| S2. Duplicate HTTP subsegments with both X-Ray paths on | Note only | Already tracked as R1 of the #278 spec | - | - |
| S3. Check Atlantis starters/templates that set `CACHE_DATA_AWS_X_RAY_ON` for a missing SDK | Spin off (create in the Atlantis repositories, D10) | Users of those starters hit this bug | S | L |
| #290 OpenTelemetry provider (v1.5.0) and #291 remove direct X-Ray (v2.0.0) | Note only | Already filed by the reporter | - | - |
| Consolidate `isXRayEnvOn()` and `USE_XRAY` parsing | Note only | Two parsers with the same rule today; merging touches load-time semantics | S | M |
| Warn when `captureAWSv3Client` is missing (SDK 2.x) on the direct path | Note only | G7; peer range and CHANGELOG cover it | S | L |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| Warning appears twice on the Powertools path | Once-per-process helper shared by both loaders; child test asserts exactly one |
| Optional peer range rejects an installed SDK 2.x at `npm install` (npm 7+ is expected to report a peer conflict; confirm the exact behavior during implementation) | Range is the widest with the APIs cache-data calls (D5). The CHANGELOG Dependencies entry tells those users to upgrade to 3.3.0 or later, which also restores their AWS SDK subsegments (G7) |
| Users who parse the start-up line see `none` instead of `raw-xray` | Only where tracing never worked; CHANGELOG entry explains it |
| Conflicting edits with #278's open docs tasks | Edit only X-Ray-specific sentences and cells; leave the placeholders (D7) |
| Removing `getSegment()` changes ApiRequest traces | It is unused on X-Ray-on paths (C11); `api-request-xray-trace-tests` must still pass |
| Child-process tests flaky or slow | Reuse `test/helpers/aws-classes-child-runner.mjs` and its `blockModules` support; timeouts per test-execution-monitoring |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| D1 | A missing or failing X-Ray SDK never throws; tracing turns off with one warning | Throwing would break production functions on upgrade (AGENTS.md 2.1) |
| D2 | `AWS.INFO.AWSXRayOn` keeps reporting the variable | Public diagnostic; the issue requires it unchanged |
| D3 | Target v1.4.2 as a PATCH with the release's standard departure note | Consistent with every other additive v1.4.2 entry in `CHANGELOG.md` |
| D4 | Q1: declare `aws-xray-sdk-core` as an optional peer dependency | Matches the Powertools pattern, installs nothing for non-tracing users |
| D5 | Q2: peer range `^3.3.0` | Oldest 3.x with `captureAWSv3Client`; avoids install failures for users on 3.3 to 3.11 |
| D6 | Q3: new field is `AWS.INFO.AWSXRayLoaded` | Says what it reports; avoids Lambda's "Active tracing" term |
| D7 | Q4: implement now on the current code; edit only the X-Ray-specific sentences and cells of `powertools-integration.md` and leave #278's `TASK-17-PLACEHOLDER` notes for its task 17 | #278 code is complete and the overlap is small; avoids blocking on the user-run session |
| D8 | Answer history: Q1 A, Q2 A, Q3 A, Q4 A, Q5 B; S1 create, S3 create | All recommendations adopted by the user on 2026-12-17 |
| D9 | Q5: local child-process tests plus two user-run test-stage Lambda checks (section 6 item 10), which may share #278 task 16's session | The cold-start line depends on the real Lambda facade segment and `InvokeStore` |
| D10 | S1 (dead `captureHttp()` and `#XRayOn`) is created as a separate cache-data issue; S3 (Atlantis starters missing the SDK) is created in the Atlantis repositories. Neither is in this spec's scope | Separable from this fix |

## 10. Open questions and recommendations

No open questions.
