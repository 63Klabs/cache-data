# ApiRequest adds unsanitized upstream response headers to X-Ray metadata

> **Status**: Locked 2026-12-12
> **Issue**: [ISSUE.md](ISSUE.md) (GitHub [#279](https://github.com/63Klabs/cache-data/issues/279))
> **Reviewed against**: `dev` at `a727004` on 2026-12-12. `package.json` is `1.4.2` and `CHANGELOG.md` contains exactly one matching `## v1.4.2 (unreleased)` heading, so the required version check passes.

## 1. Summary

When X-Ray is enabled, `ApiRequest` copies every header from an applicable upstream response into two objects attached to the request subsegment. Upstream headers are outside the package's trust boundary and can contain credentials, session state, or application-specific sensitive values. The recommended fix removes response headers from both explicit trace payloads and retains only the response status. It leaves the `ApiRequest` response object, including its `headers`, unchanged for callers.

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | `ApiRequest` adds raw upstream response headers to X-Ray metadata. | **Confirmed** | The response-end handler passes `res.headers` as `metadata.default.http.response.headers` in `src/lib/tools/ApiRequest.class.js:275-287`. |
| 2 | `ApiRequest` also assigns raw upstream response headers to the subsegment HTTP response object. | **Confirmed** | `src/lib/tools/ApiRequest.class.js:289-299` assigns `xRaySegment.http.response.headers = res.headers`. |
| 3 | This path runs when direct X-Ray tracing is enabled. | **Confirmed** | `AWS.classes.js:15-42` enables and loads `aws-xray-sdk-core` when either `CacheData_AWSXRayOn` or `CACHE_DATA_AWS_X_RAY_ON` is truthy. `send_get()` enters `AWSXRay.captureAsyncFunc()` when that module binding is present (`ApiRequest.class.js:1345-1412`). |
| 4 | The request URI recorded by this code omits a query string. | **Confirmed** | Both metadata and the HTTP object call `getURI(false)` (`ApiRequest.class.js:280,292`); `getURI(false)` splits the stored URI before `?` (`ApiRequest.class.js:1165-1171`). |
| 5 | Response headers can carry credential or session values and must not be copied unfiltered to package-created trace data. | **Confirmed by code and protocol role** | The package receives `res.headers` directly from the upstream `https` response (`ApiRequest.class.js:204-301`) and makes no trust or schema check. The installed X-Ray SDK serializes a subsegment's enumerable fields with `JSON.stringify()` (`node_modules/aws-xray-sdk-core/dist/lib/segments/attributes/subsegment.js:347-352`), so fields assigned by cache-data are retained. |
| 6 | X-Ray metadata can hold the header object. | **Confirmed** | AWS documents that Node.js X-Ray metadata accepts any value serializable to a JSON object or array, and `addMetadata()` records it on the current segment or subsegment ([AWS X-Ray Node.js metadata documentation](https://docs.aws.amazon.com/xray/latest/devguide/xray-sdk-nodejs-segment.html)). |
| 7 | The X-Ray SDK or Powertools may independently capture data; that behavior is out of scope. | **Confirmed as scope, not re-verified at runtime** | The package explicitly adds the two objects above. Separately, it globally instruments HTTP and HTTPS when direct X-Ray is enabled (`AWS.classes.js:30-40`). The installed SDK's normal remote-request helper records response status and `content-length`, not arbitrary response headers (`node_modules/aws-xray-sdk-core/dist/lib/segments/segment_utils.js:45-58`). This plan changes only cache-data's explicit assignments. |
| 8 | Existing X-Ray tests assert this trace payload. | **Not confirmed** | `test/request/api-request-xray-tests.jest.mjs` and its property counterpart exercise requests only with X-Ray disabled. They do not provide a mock subsegment or assert `addMetadata()` arguments. |
| 9 | Other annotations and metadata in `ApiRequest` contain only configuration. | **Partially confirmed** | Method, host, URI without query, response status, page offsets, labels, limits, counts, and retry/pagination defaults are configuration or derived values (`ApiRequest.class.js:1088-1104,1357-1402`). `request_note` and `note` are arbitrary caller strings (`:624,1190-1195,1361,1402`), while `Object.assign()` retains unrecognised keys in caller-supplied retry and pagination objects (`:629-640`). They are application-controlled, not enforced configuration-only values. Decision D6 keeps their behavior unchanged and adds a documentation warning. |

No live Lambda, X-Ray daemon, deployed trace, or upstream endpoint was contacted. Runtime verification is not needed to prove the package's explicit assignments: the mocked-subsegment tests in Section 6 will exercise both fields. A post-release trace inspection in a non-production account is optional operational confirmation that no package-created response-header object appears in the X-Ray console.

## 3. Current state

- **Tracing lifecycle.** `ApiRequest.send_get()` creates one `ApiRequest/<host>/<timestamp>` subsegment under direct X-Ray tracing, adds request annotations and optional retry/pagination metadata, calls the request/retry flow, then closes the subsegment (`src/lib/tools/ApiRequest.class.js:1345-1412`). Page fetches create their own subsegments with offset metadata (`:1080-1112`).
- **The vulnerable request completion path.** `_httpGetExecute()` reads an `https` response, collects its body, then adds status and headers to both `addMetadata("http", ...)` and `xRaySegment.http` before returning the normal response (`ApiRequest.class.js:265-323`). This occurs for any non-redirect, non-304 response, including unsuccessful HTTP statuses.
- **Caller-visible response stays separate.** `ApiRequest.responseFormat()` returns the upstream `headers` object to the caller (`ApiRequest.class.js:314-320`); `send()` exposes that response unchanged except for opt-in retry/pagination metadata (`:1213-1283,1429-1454`). Removing trace copies must not alter this API contract.
- **Current sanitization is not a complete header policy.** `tools.sanitize()` supports labelled secret masking and Full mode (`src/lib/tools/utils.js:693-737`), including the recent built-in and caller-supplied label rules. It cannot establish that arbitrary upstream header values are safe because an upstream may place sensitive data under an unrecognised name or in an otherwise harmless header. It is therefore not a sufficient control for trace export.
- **Existing documentation.** The X-Ray guide describes response metadata as status and timing information (`docs/features/tools/api-request-xray.md:25-31`) and does not promise that response headers are recorded. It does document caller-provided notes and retry/pagination metadata (`:109-261`).
- **Prior decision.** The locked #275 plan identified this exact exposure, kept it out of the Powertools logger fix as a separate `ApiRequest` concern, and filed #279 (`.kiro/specs/1-4-2-debugandlog-objects-bypass-sanitize-on-the/PLAN.md:105,133`). The raw-header assignments themselves date to the original ApiRequest X-Ray enhancement (`git blame`, commits `110cc961` and `b5853a56`); the released changelog records the feature in v1.1.4 (`CHANGELOG.md:601-605`).

## 4. Review

### 4.1 Security

- **Trust boundary and impact.** Upstream HTTP headers are remote input. The package copies them to a long-lived observability service without validation, minimization, or an allowlist. This can expose credentials or session values to principals who can inspect traces, separately from application response handling.
- **Preferred control.** Dropping response headers is data minimization. It does not depend on a denylist being current, label rules matching a header name, or a server behaving conventionally. It also avoids retaining opaque identifiers whose sensitivity cannot be inferred from the name.
- **Why masking is insufficient.** `sanitize(res.headers, { shouldMaskAll: true })` masks known or configured labels, but preserves unknown header values. It also has documented oversize/error return objects, which would make trace metadata shape depend on response content. A redaction failure is unacceptable at this export boundary.
- **Why an allowlist is weaker.** A small allowlist would reduce exposure but still exports values that may be opaque identifiers or contain application data. It also creates maintenance work as upstream integrations change. Q1 lets the user select it if header-level diagnostics outweigh the residual risk.
- **Other explicit trace inputs.** The request method, host, query-free URI, status, retry counts, pagination counts and fixed labels are configuration or derived values. `note`, `request_note`, `retry_config`, `pagination_config`, and page `parentNote` can carry caller-controlled content. They are not an upstream-response path. Decision D6 keeps them unchanged and adds documentation that callers must not put credentials or personal data there.
- **Disclosure.** The public issue and published spec describe the class of exposure. Keep the eventual changelog entry concise, state that older traces may contain sensitive response-header values, and do not include header-value examples or reproduction steps. The security reporting path remains `SECURITY.md`.
- **IAM.** This library change neither adds AWS calls nor changes IAM, KMS, resource policies, or which role emits trace data. Trace-read permissions remain an application account responsibility.

### 4.2 Software engineering

- **Smallest compatible implementation.** Change only the two explicit response objects in `_httpGetExecute()`: retain `response.status` and omit `response.headers`. Do not change the response returned by `ApiRequest`, request construction, retry/pagination behavior, direct-X-Ray activation, or Powertools behavior.
- **Compatibility.** No exported name, method signature, configuration option, or response shape changes. The observable change is that existing traces no longer expose a field that was undocumented. This is an intentional security correction. The current `v1.4.2` Security entries use a PATCH release while recording the departure from the general changed-behavior rule in `AGENTS.md`; this plan follows that established release decision.
- **Test seam.** `AWSXRay` is loaded and destructured at module load (`ApiRequest.class.js:2,137`; `AWS.classes.js:25-42`), so the current in-process tests that import the tools module with X-Ray off cannot observe the direct-X-Ray path. Reuse the existing child-process pattern from `test/tools/aws-xray-load-tests.jest.mjs`: set the X-Ray environment before loading the module, replace `captureAsyncFunc()` with a mocked segment, and replace `https.request()` with an in-memory response. The child process must be a fixture, not a nested test-suite invocation.
- **Tests to add or strengthen.**
  - A deterministic request-level test with headers that include session/credential-labelled names and a benign header. Assert that `addMetadata("http", value)` receives the method, host, query-free URL, and `{ status }` only; assert that `segment.http.response` is exactly `{ status }`; assert the `ApiRequest` response still returns the original headers.
  - A second response containing only benign headers. Assert the same trace payload, proving headers are omitted rather than conditionally masked.
  - Cover both a successful response and a non-2xx non-redirect response so the status/error-flag behavior remains intact while headers stay absent.
  - Preserve existing X-Ray-off request tests. Add `afterEach` cleanup for mocks and fixture environment. Give any child process a bounded timeout and invoke only the fixture with the Node executable, never `npm test` from a test.
- **Documentation and types.** No public method or type declaration changes are needed. Update the X-Ray guide to explicitly say that package-created response metadata contains status but does not include upstream response headers, and add the D6 caller-data warning.

### 4.3 Cloud engineering

- **Deployment topology.** The change runs entirely inside the Lambda process after an upstream HTTPS response arrives and before the package finishes its X-Ray subsegment. It has no CloudFormation, deployment-pipeline, networking, scaling, or stage-configuration change.
- **Operations and cost.** Trace documents become smaller. Removing header maps reduces trace payload volume and trace-inspection exposure; it introduces no new X-Ray API calls, alarms, metrics, or retention policy changes.
- **Stages and rollout.** The behavior applies wherever direct X-Ray is enabled through either supported environment variable. Release normally as the next `1.4.2` package build. Consumers that need historical trace-header diagnostics can inspect existing traces subject to their account retention policy; rolling back by pinning an older package restores the prior unsafe trace payload and is not recommended.
- **Scope boundary.** AWS X-Ray SDK HTTP auto-capture and any Powertools tracer behavior remain unmodified. The installed SDK's standard remote response representation is restricted to status and optional content length, supporting a minimal package-owned record without asserting control over SDK-owned telemetry.

## 5. Gaps and observations

- The issue's line-number claim is accurate, but it does not distinguish the two output paths. Both `addMetadata()` and `segment.http` must change; changing only metadata leaves the response headers in the serialized subsegment.
- The existing X-Ray unit and property files are named as X-Ray tests but run only with tracing disabled. They provide compatibility coverage, not inspection of X-Ray values.
- `ApiRequest` logs the same upstream headers at DEBUG (`ApiRequest.class.js:301`). That object passes through `DebugAndLog` sanitization, unlike the direct trace assignments, and production filters DEBUG output. It remains a separate logging policy with limitations for unrecognised header names; it is not a reason to retain headers in X-Ray.
- `getURI(false)` excludes the query but retains any user info that a caller puts in the base URI. Recent `sanitize()` handling protects the debug log path, but this plan does not alter the X-Ray request URI model. It belongs with a broader caller-supplied trace-data policy, not this upstream-header correction.
- The current code accepts arbitrary properties in retry and pagination configuration and writes the full merged objects to metadata. It is a trace-data governance concern, but Decision D6 keeps behavior unchanged and records the safe-use warning rather than expanding this response-header fix.
- The X-Ray guide's examples and the source use `note` as a troubleshooting value. No code validates it as non-sensitive. A documentation warning is low risk and should be included even if Q2 keeps behavior unchanged.

## 6. Proposed approach

Modify `src/lib/tools/ApiRequest.class.js`, focused request/X-Ray tests and fixture(s), `docs/features/tools/api-request-xray.md`, and `CHANGELOG.md`. Do not add dependencies, exports, environment variables, IAM permissions, infrastructure files, or a follow-up issue.

1. **Minimize response data in package-created traces.** In the response-end handler, preserve `status` in both explicit response objects and remove `headers`. Request method, host, and query-free URL remain as written today. The ordinary `ApiRequest` result continues to return upstream response headers to the calling application.
2. **Do not use masking or an allowlist.** Do not call `sanitize()` for this trace payload and do not introduce a header configuration option. Omitting the field is stable for every header name and value, including unknown future headers.
3. **Keep caller-controlled trace values unchanged.** Keep the current annotations and retry/pagination metadata behavior. Add a guide note stating that `note`, retry/pagination configuration, host and path supplied by an application are trace data and must not carry credentials or personal data. No trace-data-policy issue will be created from this work.
4. **Tests.** Add the isolated direct-X-Ray test fixture and deterministic tests described in Section 4.2. Assert the exact `addMetadata()` input and `segment.http` object for sensitive-labelled and harmless response-header maps, preserve status/error behavior, and assert that the caller's response headers are unchanged. Use an ordinary Node child fixture with an explicit timeout; do not recursively run Jest or an npm script from a test.
5. **Documentation.** Update `docs/features/tools/api-request-xray.md` to say that response tracing records status, not upstream response headers. Add the caller-data warning from step 3. Do not make claims about data the X-Ray SDK or Powertools captures independently.
6. **CHANGELOG.** In the final `tasks.md` task, add one entry under `## v1.4.2 (unreleased)`, `### Security`. It should say that `ApiRequest` no longer adds upstream response headers to its X-Ray metadata or HTTP subsegment data; advise users to upgrade; state that traces written by v1.1.4 through v1.4.1 may contain such values; and link `[Spec: 1-4-2-apirequest-adds-unsanitized-upstream-response](.kiro/specs/1-4-2-apirequest-adds-unsanitized-upstream-response/)` and [#279](https://github.com/63klabs/cache-data/issues/279). It should carry the established v1.4.2 PATCH-departure sub-bullet and omit secret-value examples.

### Alternatives considered

| Alternative | Why it is not recommended |
|---|---|
| A. Drop response headers and retain status only | **Recommended.** It minimizes data at the service boundary, is deterministic for all upstream integrations, and preserves the caller response contract. |
| B. `sanitize(res.headers, { shouldMaskAll: true })` | Label-based masking cannot prove unknown headers safe and changes behavior based on response content and environment settings. |
| C. Keep an allowlist of diagnostic headers | Safer than raw forwarding but still exports opaque values, requires ongoing policy maintenance, and gives no need that status and standard SDK capture do not meet. |
| D. Change SDK/Powertools capture settings | Out of scope. Those components' independently captured data is not data explicitly added by cache-data. |

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|---|---|---|---|---|
| I1. Test both `addMetadata()` and `segment.http` with a mocked direct-X-Ray segment | Include | The two independent assignments must both remain free of response headers. | S | Low |
| I2. Preserve caller-visible `ApiRequest` response headers in the direct-X-Ray test | Include | Prevents a security fix for observability data from breaking the public response contract. | S | Low |
| I3. Add response-header and caller-trace-data guidance to the X-Ray guide | Include | The guide currently describes the data broadly and needs an explicit safe-use boundary. | S | Low |
| S1. Define a compatibility-aware policy for caller-supplied `note`, host/path, and unknown retry/pagination configuration keys in X-Ray annotations and metadata | Note only, declined by Q2 | These fields are application controlled and can carry sensitive data, but the user chose not to expand this upstream-header fix or create a follow-up. The X-Ray guide warning remains in scope. | — | — |
| N1. DEBUG logging of upstream response headers | Note only | It runs through `DebugAndLog` sanitization and is filtered in production; it needs its own logging-data policy if further hardening is wanted. | — | — |
| N2. HTTP data captured independently by the X-Ray SDK or Powertools | Note only | The issue expressly excludes it; changing it requires separate ownership and compatibility analysis. | — | — |

## 8. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Developers lose an undocumented header-level trace diagnostic | Keep status, method, host, and query-free URI; retain the normal `ApiRequest` response headers; state the change in the changelog. |
| A future edit removes headers from metadata but leaves them on `segment.http`, or vice versa | Assert both serialized-data inputs in one isolated X-Ray test. |
| A test accidentally exercises the no-X-Ray proxy and gives false confidence | Set the direct-X-Ray environment before module load in a fresh child process and assert the mocked `captureAsyncFunc()` receives the request. |
| The fix is mistaken for control over SDK/Powertools telemetry | Documentation names only package-created fields; Section 4.3 keeps SDK/Powertools behavior out of scope. |
| Sensitive caller strings continue to be placed in notes or configuration metadata | Add the safe-use warning; Q2 chose no policy expansion or follow-up issue. |
| The Security changelog discloses unnecessary detail | Describe impact and remediation only, without values, payloads, or reproduction instructions. |
| A consumer treats all behavior changes as requiring a major release | Record the security PATCH departure exactly as the other unreleased `1.4.2` Security entries do. No API signature or caller response contract changes. |

## 9. Locked decisions

| # | Decision | Rationale |
|---|---|---|
| D1 | The change covers only data cache-data explicitly adds to X-Ray. | This is the issue's stated scope and avoids changing SDK/Powertools-owned telemetry. |
| D2 | Preserve the caller-facing `ApiRequest` response, including its `headers` property. | X-Ray trace contents and the public response contract are separate; changing the latter would be an unnecessary breaking behavior change. |
| D3 | Use isolated direct-X-Ray tests rather than treating existing X-Ray-off tests as coverage. | `AWSXRay` is selected at module load, and existing tests do not inspect an X-Ray segment. |
| D4 | Ship the security correction in the current `v1.4.2 (unreleased)` section with the established PATCH-departure note. | The package has already adopted this release treatment for equivalent security hardening in the same cycle. |
| D5 (Q1: A) | Drop all upstream response headers from both explicit package-created X-Ray response objects; retain status only. | Upstream headers have no stable safe schema. Status and standard SDK fields retain useful failure diagnosis without exporting values. |
| D6 (Q2: A) | Keep caller-controlled notes and retry/pagination metadata unchanged, add a safe-use warning, and create no follow-up issue. | This keeps the response-header security correction narrow. A policy that redacts or removes existing trace data needs a separate compatibility decision if it is reconsidered. |

## 10. Open questions and recommendations

No open questions.