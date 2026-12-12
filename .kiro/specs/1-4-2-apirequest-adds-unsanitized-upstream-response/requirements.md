# Requirements Document

## Introduction

When direct X-Ray tracing is on, `ApiRequest` copies every header of an upstream HTTP response into two objects that it attaches to the request subsegment: the `http` metadata passed to `addMetadata()` and the `http` property assigned to the subsegment. Upstream headers are remote input and can carry credentials, session values or application data, such as `set-cookie`. They are written to X-Ray traces, a long-lived observability store, with no filtering (ISSUE.md, PLAN.md Section 2, rows 1 to 5).

This feature (1) removes `headers` from `response` in both package-created X-Ray objects and keeps `status` (Decision D5); (2) leaves the `ApiRequest` response, including its `headers`, unchanged for callers (D2); (3) leaves every other annotation and metadata value unchanged, including caller-supplied `note`, `retry_config` and `pagination_config` (D6); (4) adds isolated direct-X-Ray tests that inspect both objects, because the existing X-Ray test files run with tracing off (row 8, D3); (5) updates `docs/features/tools/api-request-xray.md`; (6) records the change in `CHANGELOG.md`; and (7) closes GitHub issue #279. The change adds no export, option, environment variable, dependency or AWS call.

The change ships in v1.4.2, which is unreleased, as a PATCH. This is a documented exception to AGENTS.md section 2.2 and follows the other `### Security` entries of the release (D4). Decisions are recorded in [PLAN.md](PLAN.md). References such as (D5) or (row 8) point there. All decisions are locked and there are no open questions.

Not in scope (PLAN.md Sections 5, 6 and 7):

- Masking the response headers with `sanitize()` and an allowlist of response headers (alternatives B and C).
- Data that the AWS X-Ray SDK or the Powertools Tracer capture on their own (D1, N2). This includes the HTTP and HTTPS instrumentation that `AWS.classes.js` enables.
- Redacting or removing caller-controlled trace data: `note`, `request_note`, host, path, and keys of `retry_config` and `pagination_config` (D6, S1). No follow-up issue is created.
- The DEBUG log of response headers in `_httpGetExecute()` (N1).
- User information in a base URI that a caller supplies, which `getURI(false)` keeps (PLAN.md Section 5).
- Any change to the response that `ApiRequest` returns, to retry or pagination behavior, to the redirect and 304 paths, or to how direct X-Ray is activated.

## Glossary

- **ApiRequest**: the `ApiRequest` class in `src/lib/tools/ApiRequest.class.js`, exported as `tools.ApiRequest`.
- **Response handler**: the `res.on("end", ...)` callback of `_httpGetExecute()` in ApiRequest that handles a completed upstream response, other than a redirect or a 304.
- **Direct X-Ray tracing**: the state in which `AWS.classes.js` has loaded `aws-xray-sdk-core` because `CacheData_AWSXRayOn` or `CACHE_DATA_AWS_X_RAY_ON` was truthy when the module loaded, so ApiRequest runs its request inside `AWSXRay.captureAsyncFunc()`.
- **Subsegment**: the object that `captureAsyncFunc()` passes to the request callback, referred to in the code as `xRaySegment`.
- **Metadata object**: the second argument of the `xRaySegment.addMetadata("http", ...)` call made by the Response handler.
- **HTTP object**: the value that the Response handler assigns to `xRaySegment.http`.
- **Trace response data**: the `response` property of the Metadata object and of the HTTP object.
- **Response headers**: `res.headers` of the upstream response as received by the Response handler.
- **Caller response**: the object that `ApiRequest.responseFormat()` builds and `ApiRequest.send()` returns to the calling application, with the properties `success`, `statusCode`, `message`, `headers` and `body`.
- **Sensitive-labelled header**: a response header whose name or value is one a credential or session would use, for example `set-cookie`, `authorization`, `x-api-key` or `x-session-id`. The Tests use fake values only.
- **Trace fixture**: the Node.js script, run in a fresh child process, that sets the X-Ray environment before the package loads, replaces `captureAsyncFunc()` with a mock Subsegment, replaces `https.request()` with an in-memory response and prints the captured values as one result line.
- **Tests**, **Documentation**, **Changelog Entry** and **Final Task**: the new and changed tests of Requirement 6, the `docs/features/tools/api-request-xray.md` changes, the `CHANGELOG.md` entry, and the last task of `tasks.md` that this feature produces.
- **Current implementation**: ApiRequest as of `dev` at `a727004`, the commit PLAN.md was reviewed against.

## Requirements

### Requirement 1: Response headers are not added to the X-Ray metadata (rows 1, 3 and 5, D5)

**User Story:** As a developer who runs Lambda functions with X-Ray enabled, I want upstream response headers kept out of my traces, so that credentials and session values in them are not stored in X-Ray.

#### Acceptance Criteria

1. WHEN the Response handler runs under Direct X-Ray tracing, THE ApiRequest SHALL call `xRaySegment.addMetadata("http", value)` with a `value.response` that holds the property `status` and no other property.
2. THE ApiRequest SHALL set `value.response.status` to `res.statusCode`, as the Current implementation does.
3. THE ApiRequest SHALL NOT include `res.headers`, a copy of it, a subset of it, a masked or sanitized version of it, or any value derived from a header, anywhere in the Metadata object.
4. THE ApiRequest SHALL NOT call `sanitize()` to build the Metadata object, and SHALL NOT use a list of header names to build it (D5, alternatives B and C).
5. THE ApiRequest SHALL produce the same Metadata object for every set of Response headers, including an empty set, a set with only harmless headers, a set with a Sensitive-labelled header, and a set with header names the package has never seen.

### Requirement 2: Response headers are not added to the subsegment HTTP object (rows 2, 3 and 5, D5)

**User Story:** As a developer, I want the subsegment's own HTTP data kept free of response headers too, so that removing them from metadata alone does not leave them in the serialized trace.

#### Acceptance Criteria

1. WHEN the Response handler runs under Direct X-Ray tracing, THE ApiRequest SHALL assign to `xRaySegment.http` an object whose `response` property holds the property `status` and no other property.
2. THE ApiRequest SHALL set `xRaySegment.http.response.status` to `res.statusCode`, as the Current implementation does.
3. THE ApiRequest SHALL NOT include `res.headers`, a copy, a subset, a masked version or a value derived from a header, anywhere in the HTTP object.
4. THE ApiRequest SHALL produce the same HTTP object for every set of Response headers, as Requirement 1 criterion 5 states for the Metadata object.
5. THE ApiRequest SHALL NOT assign a response header to any other property of the Subsegment, to any annotation, or to the value of any `addMetadata()` call, in the Response handler or elsewhere in `ApiRequest.class.js`.

### Requirement 3: The request side and the rest of the trace stay as they are (row 4, row 9, D6)

**User Story:** As a developer who filters traces by annotation and reads the request details, I want everything except the response headers to stay as it is, so that my filters and dashboards keep working.

#### Acceptance Criteria

1. THE ApiRequest SHALL keep `request.method`, `request.host` and `request.url` in the Metadata object, with `url` equal to `requestObject.getURI(false)`, so that a query string is not recorded.
2. THE ApiRequest SHALL keep `request.method`, `request.url` and `request.traced === true` in the HTTP object, with `url` equal to `requestObject.getURI(false)`.
3. THE ApiRequest SHALL keep the annotation `response_status` set to `res.statusCode` before it adds the Metadata object.
4. WHEN `res.statusCode` is 500 or more, THE ApiRequest SHALL call `addFaultFlag()` and `addError()` with an `Error` whose message is `Response status <code>`. WHEN `res.statusCode` is 400 to 499, THE ApiRequest SHALL call `addErrorFlag()` and `addError()` with the same kind of `Error`. WHEN `res.statusCode` is below 400, THE ApiRequest SHALL call none of these.
5. THE ApiRequest SHALL keep every other annotation and metadata call unchanged: the request annotations, the retry and pagination annotations, the `retry_config` and `pagination_config` metadata, the page offset metadata, the `note` and `request_note` values, and the subsegment names.
6. THE ApiRequest SHALL NOT filter, mask, remove or validate `note`, `request_note`, host, path, or a key of `retry_config` or `pagination_config` in this change (D6).
7. THE ApiRequest SHALL NOT change the redirect and 304 handling or the request error and timeout handling, which do not copy Response headers into the trace.

### Requirement 4: The caller response is unchanged (row 3, D2)

**User Story:** As a developer who reads response headers from `ApiRequest.send()`, I want them returned exactly as before, so that this security fix breaks no application.

#### Acceptance Criteria

1. WHEN the Response handler completes, THE ApiRequest SHALL pass `res.headers`, the same object it receives and unmodified, to `ApiRequest.responseFormat()`, so the Caller response `headers` property equals the upstream response headers.
2. THE ApiRequest SHALL NOT change the properties, values or structure of the Caller response for a success status, a 4xx or 5xx status, or an error inside the handler.
3. THE ApiRequest SHALL NOT mutate `res.headers`, so that building the Metadata object and the HTTP object has no effect on what a caller or a later step reads.
4. THE ApiRequest SHALL keep the existing DEBUG call that logs the status, method, host, URL and headers, so that its output is unchanged (N1).
5. IF building the Metadata object or the HTTP object throws, THEN THE ApiRequest SHALL keep the Current implementation's error path: log the error, add it to the Subsegment and resolve with `responseFormat(false, 500, "https.get resulted in error")`.

### Requirement 5: The public surface is unchanged (D1, AGENTS.md 2.1)

**User Story:** As a maintainer of a package used in production, I want no API change, so that every existing application keeps working.

#### Acceptance Criteria

1. THE ApiRequest SHALL keep every exported name, method signature, parameter name, default value, and the type declarations in `types/lib/tools/index.d.ts`.
2. THE Implementation SHALL NOT add an option, a method, an environment variable or an export to control which response data is traced.
3. THE Implementation SHALL NOT add a dependency to `package.json`, an AWS service call, or a change to IAM permissions, infrastructure files or deployment files.
4. THE Implementation SHALL NOT change how Direct X-Ray tracing is activated, the lines of `AWS.classes.js` that load and instrument the X-Ray SDK, or the Powertools integration.
5. THE Implementation SHALL change only the Response handler of `src/lib/tools/ApiRequest.class.js` among the source files.

### Requirement 6: Tests that inspect the trace data (row 8, D3, I1 and I2)

**User Story:** As a maintainer, I want tests that read the values handed to X-Ray, so that a later edit cannot put response headers back, in either object, without a test failing.

#### Acceptance Criteria

1. THE Tests SHALL load the package in a fresh Node.js child process, run through a Trace fixture, with the X-Ray environment set before the package loads, because ApiRequest binds `AWSXRay` at load time and the existing in-process tests run with tracing off.
2. THE Trace fixture SHALL replace `captureAsyncFunc()` with a function that passes a mock Subsegment to the request callback, and the Tests SHALL assert that the mock was called, so that a run that took the no-X-Ray path fails.
3. THE mock Subsegment SHALL record every call to `addAnnotation()`, `addMetadata()`, `addError()`, `addErrorFlag()`, `addFaultFlag()` and `close()`, and the final value of its `http` property.
4. THE Trace fixture SHALL replace `https.request()` with an in-memory response, so that no network connection is made, and SHALL return a status code and a header map that the Test supplies.
5. THE Tests SHALL include, for a 200 response with a Sensitive-labelled header such as `set-cookie` and `x-api-key` and a harmless header such as `content-type`, assertions that:
   1. the `addMetadata()` call for `"http"` received `response` equal to `{ status: 200 }`, and `request` equal to the method, host and query-free URL;
   2. `xRaySegment.http.response` is equal to `{ status: 200 }`;
   3. no recorded call and no property of the mock Subsegment contains a header name or a header value from the response, found by serializing every recorded call and the `http` property with `JSON.stringify()`;
   4. the Caller response `headers` equal the supplied header map.
6. THE Tests SHALL include a 200 response with only harmless headers and assert the same trace data as criterion 5, which shows that headers are omitted and not masked on a match.
7. THE Tests SHALL include a 404 response and a 503 response, each with a Sensitive-labelled header, and assert that the trace response data holds the status only, that `addErrorFlag()` is called for the 404, that `addFaultFlag()` is called for the 503, and that the Caller response headers are unchanged.
8. THE Tests SHALL include a request whose URI has a query string that holds a fake secret, and assert that the recorded URL has no query string.
9. THE Tests SHALL include a response with an empty header map and a response whose header values are arrays, and assert the same trace data.
10. THE Tests SHALL include a property-based test that generates header maps of lowercase names and string or string-array values, runs them through the Trace fixture, and asserts that the serialized trace data is identical for every map. IT SHALL use fast-check, SHALL NOT pass a `seed` option to `fc.assert`, SHALL NOT filter a generator by the predicate it asserts, and SHALL use `numRuns` of at most 3 with one child process per run, because each run spawns a child process (`test-execution-monitoring.md`, Rules 5 and 6).
11. EACH Test that runs a child process SHALL invoke the Node.js executable on the Trace fixture directly, SHALL NOT run `npm test`, SHALL NOT run Jest, SHALL set a timeout of at most 120 seconds on the child and on the test, and SHALL pass an environment that removes any X-Ray, Powertools and AWS variable it does not set.
12. THE Trace fixture SHALL NOT be matched by the `testMatch` pattern `**/test/**/*.jest.mjs` of `jest.config.mjs`, so that Jest does not run it as a test.
13. THE Tests SHALL restore any environment variable, mock or global that they change, in `afterEach`, and SHALL use fake values only for headers, secrets and hosts.
14. THE Tests SHALL be deterministic, use no real AWS service and no real network, and run in less than 30 seconds in total.
15. THE Implementation SHALL keep the existing tests in `test/request/api-request-xray-tests.jest.mjs` and its property counterpart, and `test/tools/aws-xray-load-tests.jest.mjs`, unchanged and passing.
16. THE Tests SHALL fail when run against the Current implementation, with failures that name the header-bearing `addMetadata()` argument and the header-bearing `http` property, so that the Tests are shown to detect the defect.

### Requirement 7: Documentation (row 9, I3, D1 and D6)

**User Story:** As a developer who reads the X-Ray guide, I want to know what the package records about a response and which data I must keep out of traces, so that I use notes and configuration safely.

#### Acceptance Criteria

1. THE Documentation SHALL state in `docs/features/tools/api-request-xray.md`, in the "X-Ray in ApiRequest" section and in the "Metadata" section, that the response data ApiRequest adds to a trace is the status code, and that upstream response headers are not added.
2. THE Documentation SHALL state that the response returned to the application still carries the upstream headers.
3. THE Documentation SHALL state that `note`, `request_note`, the host and path, and the contents of retry and pagination configuration are written to traces as given, and that an application SHALL NOT put credentials, session values or personal data in them.
4. THE Documentation SHALL state that data the AWS X-Ray SDK or the Powertools Tracer capture on their own is outside what ApiRequest controls, and SHALL NOT describe what they capture.
5. THE Documentation SHALL NOT describe a header allowlist, a masking option or any other feature that does not exist.
6. THE Documentation SHALL correct any statement in `docs/features/tools/api-request-xray.md` that says or implies that response headers or response data beyond the status code are recorded.
7. THE Documentation SHALL keep the existing section order, headings and examples, and SHALL NOT change any file under `docs/` other than `docs/features/tools/api-request-xray.md`, unless that file's statement about response headers or trace data is wrong.
8. THE documentation tests under `test/documentation/` and `node scripts/audit-documentation.mjs` SHALL pass.
9. THE Documentation SHALL NOT change the JSDoc of ApiRequest, because no public parameter, return value or behavior of the Caller response changes. IF a JSDoc comment on ApiRequest says that response headers are traced, THEN THE Implementation SHALL correct it.

### Requirement 8: CHANGELOG (D4, Section 6 item 6)

**User Story:** As a developer who upgrades, I want to know that older traces may hold sensitive header values and that I should upgrade, so that I can review my trace retention.

#### Acceptance Criteria

1. THE Final Task SHALL repeat the version lookup in `.kiro/steering/changelog-convention-package.md`.
2. IF the `## v1.4.2` heading of `CHANGELOG.md` carries a date, or `package.json` is no longer 1.4.2, THEN THE Final Task SHALL stop and ask the user.
3. THE Changelog Entry SHALL be one new entry under `### Security` in `## v1.4.2 (unreleased)`, after the existing entries of that section, in the format `- **Title** - Description. [Spec: ...](...) addresses [#279](...)`.
4. THE Changelog Entry SHALL say that `ApiRequest` no longer adds upstream response headers to the X-Ray metadata or to the HTTP data of its subsegment, that the response status is kept, and that the response returned to the application is unchanged.
5. THE Changelog Entry SHALL say that traces written by v1.1.4 through v1.4.1 with X-Ray enabled may contain response header values, and SHALL advise users to upgrade and to review the retention and access of those traces.
6. THE Changelog Entry SHALL say that data captured by the X-Ray SDK or the Powertools Tracer is not changed by this release.
7. THE Changelog Entry SHALL link `[Spec: 1-4-2-apirequest-adds-unsanitized-upstream-response](.kiro/specs/1-4-2-apirequest-adds-unsanitized-upstream-response/)` followed by `addresses [#279](https://github.com/63klabs/cache-data/issues/279)`, with the issues URL taken from `bugs.url` in `package.json`.
8. THE Changelog Entry SHALL carry the sub-bullet "This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do."
9. THE Changelog Entry SHALL contain no header-value example and no reproduction steps.
10. THE Implementation SHALL leave every other heading, dated section, intro text and existing entry of `CHANGELOG.md` unchanged.

### Requirement 9: Close GitHub issue #279

**User Story:** As the maintainer, I want issue #279 closed with a note that names the release, so that the reporter and watchers know where the fix ships.

#### Acceptance Criteria

1. THE Final Task SHALL close the issue only after the Changelog Entry is written and every criterion of Requirement 10 passes.
2. THE Final Task SHALL close the issue with `gh issue close 279 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`, naming the repository explicitly because the `origin` remote is CodeCommit and the GitHub remote is `github`.
3. THE comment on the issue SHALL be exactly `Addressed in v1.4.2`.
4. BEFORE closing, THE Final Task SHALL check with `gh issue view 279 --repo 63Klabs/cache-data --json state,title` that the issue is open and that its title is "ApiRequest adds unsanitized upstream response headers to X-Ray metadata".
5. IF the issue is already closed, or its title differs, THEN THE Final Task SHALL NOT comment or close, and SHALL report the state to the user.
6. IF `gh` is not installed, not authenticated, or the command fails, THEN THE Final Task SHALL stop and report the error to the user, and SHALL NOT retry through another tool or API.
7. THE Final Task SHALL NOT close, comment on or edit any other issue.

### Requirement 10: Validation

**User Story:** As a maintainer, I want the full suite to pass before this change is committed, so that the npm publish pipeline is not blocked.

#### Acceptance Criteria

1. WHEN the change is complete, THE Implementation SHALL pass `npm test` with exit code 0.
2. WHEN the change is complete, THE Implementation SHALL pass `npm run test:types`.
3. WHEN a new test file is run alone with `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`, THE test file SHALL pass.
4. WHEN the new property-based test runs under three different `FC_SEED` values, it SHALL pass each time.
5. WHEN a test run ends, THE Implementation SHALL leave no Jest process and no Trace fixture process running (`ps aux | grep -E "jest|xray" | grep -v grep`).
6. WHEN the change is complete, THE Implementation SHALL show changes in `git status` only in `src/lib/tools/ApiRequest.class.js`, the new test file and Trace fixture, `docs/features/tools/api-request-xray.md`, `CHANGELOG.md` and the `.kiro/specs/1-4-2-apirequest-adds-unsanitized-upstream-response/` directory.

## Traceability

| Requirement | Plan decisions and findings |
|-------------|-----------------------------|
| 1 Metadata object | Rows 1, 3, 5 and 6, D5, Section 6 items 1 and 2, alternatives A to C |
| 2 HTTP object | Row 2, row 5, D5, Section 5 first bullet, Section 6 item 1 |
| 3 Request side and rest of trace | Row 4, row 9, D6, Section 4.1 "Other explicit trace inputs", Section 6 item 3 |
| 4 Caller response | Row 3, D2, Section 3 "Caller-visible response stays separate", N1, I2 |
| 5 Public surface | D1, Section 4.2 "Compatibility", Section 6 intro, AGENTS.md 2.1 |
| 6 Tests | Row 8, D3, I1, I2, Section 4.2 "Test seam" and "Tests to add or strengthen", Section 8, `test-execution-monitoring.md` |
| 7 Documentation | Row 9, I3, S1, D1, D6, Section 4.2 "Documentation and types", Section 6 item 5 |
| 8 CHANGELOG | D4, Section 4.1 "Disclosure", Section 6 item 6, Section 8 |
| 9 Close #279 | Convention of the other 1-4-2 specs. Not in PLAN.md |
| 10 Validation | Sections 4.2 and 8 |
| Not in scope | D1, D6, alternatives B to D, S1, N1, N2, Section 5 |

<!-- spec-it-safe:reviewed v1
Requirements already hardened by Specification Hardening Engine, as hashes of their text.
A re-run hardens only requirements whose hash is missing here.
1b8e76043d14 2b120adb6dbf 1257d85de986 3d6de7af5c44 9dc0f0512d84 cccd394c48d8 36f9ce305628 60376a2f5747
a360e2552c26 467aa6992679 e48ea5d8d05e 483f2156d97d b13b4f3c260e c3a94c223a4b 326f4625e760 da5a66316de3
ddd5e1cbd662 e380baa1f2ab 5a282064d5f8 7056965dd89c 22c8283f6df2 c45531e25309 8cb06c50169a 490f84c3364d
ff7d23f84ca6 30fbb3ea020f 6e6c4517c6a0 ab9f730679fb 61eb2f617f02 183fa7379fa3 3f93a7974e5e 05ab97aec525
9baf455c1346 654f74def566 2a9757ae4058 41fe3862ef03 94a2155691be 58d2275b4d19 a1e7debd04c2 9845bb0b5b0c
2e2201ac7a33 e0202ed0c6b3 d5911316815c 5a988b602104 80f579b4d479 16c8932955ed 07198edf6212 f241c23b52e5
cbd2e5c688a3 8ee9109c5ed8 b165ad7bc4f6 59bf4b43850d 5543045234d3 9f8c3bd36048 e4bff422d0ef 432d5fe13f0d
2a61900902de edbe7ab86037
-->
