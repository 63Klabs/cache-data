# Response.setStatusCode() and setHeaders() switch an HTML or text body to `application/json`

> **Status**: Locked 2026-12-09. Decision 10 and the affected range added on 2026-12-09 while writing requirements.md
> **Issue**: [ISSUE.md](ISSUE.md)
> **Reviewed against**: `dev` at `43019bf` (package version 1.4.2, `(unreleased)`) on 2026-12-09

## 1. Summary

`Response.set()` picks the `Content-Type` for every call by inspecting `obj.body`, even when the call does not carry a body. `setStatusCode()` and `setHeaders()` pass `{ statusCode }` or `{ headers }`, so `obj.body` is `undefined`. `inspectBodyContentType(undefined)` returns the JSON type, that result is truthy, and it wins over the type of the body already on the response (`src/lib/tools/Response.class.js:506-508`). `finalize()` then wraps a string body in a JSON array.

The issue is accurate and its table reproduces. Reading and probing adds four cases the issue does not list, and they shape the fix:

1. A response built from a non-JSON template (`new Response(req, {}, Response.CONTENT_TYPE.HTML)`) and then given `setStatusCode(404)` is sent as `application/json` with the HTML wrapped in an array. No handler has to call `setBody()` to hit this.
2. An application-set `Content-Type` (`addHeader('Content-Type', 'application/atom+xml')`) is overwritten by the same path.
3. `setBodyToNull()` followed by `setStatusCode(204)` flips the header to JSON. The sibling spec 1-4-1 documents that `Content-Type` stays as it is.
4. The same root cause is reachable from `setBody()`: `setBody("")`, `setBody(undefined)`, `setBody(0)` and `setBody(false)` assign nothing but still re-derive `Content-Type` from the unassigned value. `setBody("")` on a JSON object body yields `text/plain` with body `[object Object]`.

Fix, in two parts: (1) `set()` inspects the body for the content type only when the call assigns it (the same truthy test that guards the assignment at `:513`) and otherwise falls through to the existing type of the response, with `inspectBodyContentType()` unchanged (the issue's candidate 1, tightened); (2) `reset()` and the constructor use `settings.contentType` for an object with no body, so the documented default is honored, guarded so that a value that names no supported format keeps JSON. No signature, export or type changes. Candidate 2 is rejected because it changes a public static and could let an unsupported default throw. Candidate 3 leaves public `set()` broken.

## 2. Assessment of the issue

Probes were read-only `node` runs from a script in `/tmp` (deleted afterwards) on 2026-12-09 against `43019bf`. `git status` is clean. Line numbers in the issue are stale because earlier 1.4.2 specs edited the file; current numbers are used below.

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| C1 | `setStatusCode()` and `setHeaders()` are one-line wrappers over `set()` | Confirmed | `:758-760`, `:770-772` |
| C2 | `set()` uses `inspectContentType(obj)` ahead of the existing body's type | Confirmed | `:506-508`: `contentType = result \|\| thisResult \|\| Response.#settings.contentType` |
| C3 | `inspectContentType(obj)` asks `inspectBodyContentType(obj.body)` and `undefined` yields JSON | Confirmed | `:602-606`, `:618-633` (`body !== null`, not a string, returns JSON). Probe: `inspectBodyContentType(undefined)` is `application/json`, `(null)` is `null`, `("")` is `text/plain` |
| C4 | `addHeader('Content-Type', contentType)` overwrites the correct header | Confirmed | `:515` |
| C5 | The four rows of the issue's table | Confirmed | Probes 1 to 3 reproduced rows 1 to 3 and row 4 (`setBody("plain text")`, `setStatusCode(201)` gives `application/json` and `["plain text"]`). The `setStatusCode()` then `setBody()` order works by reading: `obj.body` is supplied, so `result` is the body's type |
| C6 | JSON bodies are unaffected | Confirmed | JSON result equals the existing header, so the overwrite is a no-op. `response-tests.jest.mjs:79-113` passes today |
| C7 | The impact is any handler that builds a non-JSON body, then changes status or headers | **Partially confirmed, understated** | Also hits template-built responses (probe 4: `new Response(req, {}, HTML)` then `setStatusCode(404)` gives `application/json` and a wrapped HTML template; probe 5 for TEXT), application-set `Content-Type` (probes 6 and 7), and `setBodyToNull()` then `setStatusCode(204)` (probes 12 to 14) |
| C8 | No existing test covers a status or header change after a non-JSON body | Confirmed | `grep` of `test/` for `setStatusCode`, `setHeaders` and `inspectBodyContentType`: no test asserts the flip. Tests that call these use JSON responses (`response-tests.jest.mjs:98,108`, `response-set-body-to-null-unit-tests.jest.mjs:212-229`) |
| C9 | The workaround (status and headers before `setBody()`, or an explicit `contentType`, or `reset()`) works | Confirmed by reading and probes | `set(obj, contentType)` skips the inspection when `contentType` is given (`:504`). `setHeaders({ "Content-Type": "text/plain" })` is honored (probe 8). `addHeader('Content-Type', ...)` after the last call also works, which the docs already say |
| C10 | Candidate 2 changes the result of a public static method for external callers | Confirmed, with a larger effect the issue does not name | `inspectBodyContentType` is public (`types/lib/tools/index.d.ts:1585`). `reset()` also calls it (`:466`) for an object with no body, no `contentType` and no usable header. Today `undefined` yields JSON there, so `settings.contentType` is never used. Probe with `settings.contentType = HTML`: `new Response(req)` and `new Response(req, { statusCode: 404 })` both carry `application/json` and JSON templates. Candidate 2 would switch those to HTML templates |
| C11 | For a null body `inspectBodyContentType(null)` returns `null`, so the sibling's `Content-Type` stays | **Partially confirmed** | True for `setBody(null)` (probe 11 keeps `text/html; charset=utf-8`). False for `setBodyToNull()` followed by `setStatusCode()` or `setHeaders()`: the body stays `null` but the call passes `undefined`, and the header flips to JSON (probes 12 to 14). The JSDoc of `setBodyToNull()` (`:793-803`) says the headers, including `Content-Type`, stay as they are |
| C12 | `set({ headers })` on a response with an application-set `Content-Type` overwrites it unconditionally | Confirmed | Probes 6, 7 and 19 |
| C13 | How the Atlantis starter apps order these calls | Unverifiable from this repository | Not needed for the decision (Decision 9). If wanted, read the app-starter source through the Atlantis MCP `get_starter_info`. Does not block the plan |

## 3. Current state

- **`set(obj, contentType = null)`** (`:503-516`). When `contentType` is `null`, it computes `result = Response.inspectContentType(obj)` and `thisResult = this.inspectContentType()`, then `contentType = result || thisResult || settings.contentType`. It assigns `statusCode`, `headers` and `body` only when truthy (`:511-513`), then always writes `Content-Type` (`:515`). `headers` is assigned by reference and replaces the whole header object.
- **`Response.inspectContentType(obj)`** (`:602-606`): the header value if the key `Content-Type` exists, else the body's type.
- **`this.inspectContentType()`** (`:656-658`): the same, over `this._headers` and `this._body`. The header comes first, so a response that carries a `Content-Type` reports it.
- **`reset()`** (`:453-482`) and the constructor pass an explicit `contentType` into `set(newObj, contentType)`, so they never take the buggy branch. The 1-4-2 template spec (`1675534`) deliberately limited itself to `reset()` and the constructor and handed the `set()` rule to this spec (its Decision 8 and requirements 6 and 7). Its docs text at `docs/01-advanced-implementation-for-web-service/response-management.md:245` says "The rule for these calls is being decided in `1-4-2-response-set-status-code-resets-content-type-to-json`".
- **History.** `git log -L` shows `set()` and `inspectBodyContentType()` unchanged in logic since `53629b9` (2024-11-15). The `|| thisResult` fallback was written to preserve the existing type but is unreachable whenever the call has no body, because `undefined` yields JSON. No commit shows a deliberate decision that a status change should re-infer the type.
- **Constructor JSDoc** (`:305-306`) states that `setBody()`, `setStatusCode()` and `setHeaders()` "can set `Content-Type` again from what they receive". That is accurate today, and wrong for the first two once fixed.
- **Other callers** of the inspectors: `src/` only inside `Response.class.js` (`:466`, `:506-507`, `:604`, `:657`, `:670`, `:696`). Tests: `response-tests.jest.mjs:71-75`, string and object bodies only.
- **Sibling interplay.** `setBodyToNull()` (`:825`) only sets `_body = null`. The 1-4-1 plan (D10) filed this issue as S3. The 1-4-2 template plan (Decision 10) folded finding F3, `settings.contentType` never used for a body-less object, into this spec.

## 4. Review

### 4.1 Security

- **No new attack surface.** No input crosses a new boundary. The change narrows when `Content-Type` is recomputed.
- **Effect on output.** Affected handlers today send HTML or text as an inert JSON string. After the fix they send what the handler built, as `text/html` or `text/plain`. A handler that put unescaped request data in an HTML body was masked by the bug and becomes reflective-XSS-capable. That is the handler's own defect, but the CHANGELOG entry should say that bodies are sent as the type they imply, so review escaping.
- **Header injection (CWE-113).** `set()` still does not validate a `Content-Type` that arrives through `setHeaders()`. The 1-4-2 template spec (Decision 11) chose to check only `reset()` and the constructor. The fix does not widen this: a header passed to `setHeaders()` was already written verbatim. Note only.
- **Fail-open versus fail-closed.** Not applicable. No authorization, cache or logging decision depends on the value, except the `contentType` field of the `RESPONSE` log line (see 4.3).
- **Disclosure.** Not a vulnerability. No handling constraint on the spec files.

### 4.2 Software engineering

- **Correctness.** The defect is one expression. The minimal correct rule is: the body is evidence for `Content-Type` only if this call assigns it. Mirror the assignment guard (`:513`, truthy) so inspection and assignment cannot drift. That also fixes `setBody("")`, `setBody(undefined)`, `setBody(0)` and `setBody(false)` (probes 9 and 10), which today change the header and not the body.
- **Precedence after the fix.** For a call with no assigned body, the header already on the response wins (`this.inspectContentType()` is header first), then the body's type, then `settings.contentType`. A header supplied in the same call still wins over everything, as today (probe 8). A call that assigns a body still re-derives the type from it; the docs already tell users to call `addHeader()` last to keep a custom value.
- **`setHeaders()` side effect.** `set()` evaluates `thisResult` before `this._headers = obj.headers` (`:506-512`), so the previous `Content-Type` is read from the old headers and re-added to the new ones. The existing test (`response-tests.jest.mjs:98-113`) pins that `setHeaders()` replaces the object, so other headers are dropped. Replacing, and mutating the caller's object by adding `Content-Type` (probe 18), are out of scope (Section 7, X1).
- **Backward compatibility.** No signature, export, type or default changes. Observable output changes only for handlers that hit the bug, which is the intent. The fix does not alter `reset()`, the constructor, `inspectBodyContentType()` or `inspectContentType()`.
- **Edge cases to test.** `set({})`; `set({ statusCode: 0 })`; `set({ headers: {} })` with a prior header; an existing `Content-Type` of `""` or `null` (falls to the body type through `||`, as today); a supplied `Content-Type` header with a body in the same call; `Error` bodies; a body of `[]` or `{}` (truthy, so inspected as JSON, as today).
- **Tests.** Required by AGENTS.md 2.3: unit tests for the issue's four rows and the extra cases in Section 1; characterization pins (`inspectBodyContentType(undefined)` still returns JSON, so a later change is deliberate); a property test for call-order independence of `setBody(b)` and `setStatusCode(s)` or `setHeaders(h)` over strings, objects and arrays (generators must not be filtered by the asserted predicate, and no `seed` option per `test-execution-monitoring.md`); an integration test through `finalize()` that checks `Content-Type` and the body string. No existing test is expected to change; run `test/response/` to confirm. New file names follow `*-unit-tests.jest.mjs` and `*-property-tests.jest.mjs` in `test/response/`.
- **Docs and typings.** JSDoc for `set()`, `setStatusCode()`, `setHeaders()` and the constructor text at `:305-306`; replace the sentence at `response-management.md:245`; check the Response section of `docs/features/tools/README.md` (`:1435-1453`); the 1-4-2 template requirement 7 forbids claiming a template header survives these calls, so the new text must say exactly which calls keep it. `types/lib/tools/index.d.ts` needs no change. Run `npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`.
- **Change to `reset()` (Decision 7).** The format selection at `:466` reads `obj.body` and treats `undefined` as JSON. The change reads `obj?.body ?? null`, so an absent or `null` body selects nothing and the format falls through to `settings.contentType`. Every other line of `reset()` already uses `obj?.`, so `reset()` and `reset(null)` stop throwing as a side effect. No test pins that throw (checked in `test/response/`). `set()` with no argument still throws (X3).
- **Unsupported default (Decision 8).** `Response.init()` does not validate `settings.contentType`. Probe: with `contentType: Response.CONTENT_TYPE.CSV` a body-less `new Response(req)` works today and carries JSON, because the setting is never reached. `getGenericResponses()` throws for CSV, CSS and JavaScript (`:555`). Using the setting unguarded would make every body-less constructor call throw, and `finalize()` calls `reset()` inside its own `catch`, so an error there would escape `finalize()`. The change therefore uses the setting only when it names one of the five formats (`Response.#formatCodeOf()`), and otherwise keeps JSON.
- **Maintainability.** Both changes are small statements in two methods and add no class, helper or dependency.

### 4.3 Cloud engineering

- **Deployed topology.** The package runs inside Lambda. The result of `finalize()` goes to API Gateway or a function URL, optionally behind CloudFront. No hop rewrites `Content-Type` except API Gateway REST API, which removes it and the body from a 204 (documented at `response-management.md:340`, `:483`). Nothing in the infrastructure depends on this change.
- **IaC, IAM, KMS.** None.
- **Caching downstream.** CloudFront or an API Gateway cache that stored a mis-typed response keeps it until its TTL ends. A response sent after the fix carries the correct type. No purge is required by the package.
- **Observability.** The `RESPONSE` log line carries `getContentTypeCode()` and the byte size of the body (`_log`, `:1083-1128`). For an affected handler the logged type changes from `JSON` to `HTML` or `TEXT`, and the byte size drops by the array and quote characters. CloudWatch dashboards or metric filters that group by that field, and the dashboard template mentioned at the top of `_log()`, will show the shift. Mention it in the CHANGELOG entry.
- **Stages and rollout.** The behavior is the same in every stage. Roll out by upgrading the dependency, and roll back by pinning 1.4.1, which has the defect.
- **Cost and scale.** One extra truthy check per `set()` call. None measurable.

## 5. Gaps and observations

- The issue's expected behavior says the header stays "unless the caller supplies a `Content-Type` header". It does not say what a supplied header means on a call with no body when the existing header differs. It stays as the supplied value (probe 8). Decision 3 covers the converse case, the existing application-set header.
- The issue treats `setBody("")`, `setBody(undefined)`, `setBody(0)` and `setBody(false)` as out of view. They share the root cause (Section 1, item 4) and the same two lines. Decision 2 includes them.
- The inherited finding F3 (`settings.contentType` ignored for a body-less object in `reset()` and the constructor) shares a root cause with candidate 2 but not with candidate 1. Section 5.1 and Q7.
- `setBodyToNull()` documentation (`:793-803`, `response-management.md:483`) already promises that `Content-Type` stays. The fix makes it true after `setStatusCode()`.
- A response built from a template and then given a different status keeps the first template's body (for example the 200 HTML body under a 404). That is documented in the 1-4-1 plan (C13) and is separate from `Content-Type`.
- Tests that encode the current behavior: none found. Tests that must keep passing: `response-tests.jest.mjs:79-113`, `response-set-body-to-null-unit-tests.jest.mjs:212-229` and `:271-299`, and the template Content-Type tests (`response-template-content-type-*`), which set `Content-Type` after `setBody()`.

### 5.1 Finding F3: `settings.contentType` and what a body-less response should be

Asked in the answer to Q4: does it need a fix, what is recommended, what does HTTP say about a null body, and should `reset()` go back to the original content type. Probes were read-only, run on 2026-12-09 against `43019bf` with `settings.contentType` set to HTML.

**Observed behavior**

| Case | Result |
|------|--------|
| `new Response(req)` and `new Response(req, { statusCode: 404 })` | `application/json` and JSON templates, not the HTML default |
| An HTML response, then `reset({ statusCode: 404 })` | `application/json`, `{"message":"Not Found"}` |
| The same, with `reset({ statusCode: 404 }, Response.CONTENT_TYPE.HTML)` | `text/html; charset=utf-8`, the HTML 404 template |
| An HTML response, then `setBody(new Error("x"))`, `finalize()` | `500`, `application/json` (`finalize()` calls `reset({ statusCode: 500 })`) |
| An HTML response, then `setBody(404)`, `finalize()` | `404`, `application/json` (`finalize()` calls `reset({ statusCode: 404 })`) |
| `reset()` with no argument | Throws `TypeError` at `:466` (`obj.body`). Already tracked as X3 |

**Does it need a fix?** It is a gap between the code and the documentation, and it only shows for an application that sets a non-JSON `settings.contentType`. The constructor and `reset()` JSDoc say the format comes "from the body, and then from the default content type in settings" (`:300-302`, `:433-435`), and `configuration-options.md:52-53` labels the setting "Default content type". Because `inspectBodyContentType(undefined)` returns JSON, the setting is unreachable in `reset()` for an object without a body. No test and no documented example sets a non-JSON default, so nothing shows that anyone relies on either behavior. For the default (JSON) the code and the documentation agree, and no application sees a difference whichever way this is decided.

**What does HTTP say about a body-less response?** RFC 9110 section 8.3 says a sender that generates a message containing content SHOULD send `Content-Type`; it does not require the field when there is no content. A 204 and a 205 cannot carry content (sections 15.3.5 and 15.3.7), and the header fields of a 204 describe the target resource and its selected representation. So HTTP does not require any particular `Content-Type` for a null body, and it does not forbid one. Keeping the existing type (Q3 A) is valid. API Gateway REST API removes `Content-Type` and the body from a 204 itself (`response-management.md:340`).

**Should `reset()` go back to the original content type?** `reset()` is documented as resetting "all properties of the response to default values except those specified" (`:412`), so the documented target is the configured default, `settings.contentType`, and not the format the response happened to have. Returning to the format of the response being reset would discard that documented rule and would depend on a body that may be the reason for the reset (`finalize()` resets after an `Error` body). The configured default gives an HTML application HTML error pages without extra state. A response that needs a different format passes the `contentType` argument, as today.

**Recommended action:** Q7 A, answered A. See Decision 7 and Decision 8.

## 6. Proposed approach

Two changes in `src/lib/tools/Response.class.js`. No export, signature, type, constant or template changes.

**Change 1: `set()` (`:503-516`; Decisions 1 to 3).** When `contentType === null`:

1. Compute `result` from `obj.headers` and from `obj.body` only if `obj.body` is truthy (the guard used at `:513`). Do this by passing `null` as the body to the existing `Response.inspectContentType()`, so no static method changes. For example, `Response.inspectContentType({ headers: obj.headers, body: obj.body ? obj.body : null })`.
2. Keep `thisResult = this.inspectContentType()` and `contentType = result || thisResult || Response.#settings.contentType`.
3. Keep the assignments and the final `addHeader('Content-Type', contentType)`.

`obj.headers` is still read without `?.`, so `set()` with no argument throws as before (X3).

**Change 2: `reset()` (`:462-468`; Decisions 7 and 8).** When `contentType === null` and no usable `Content-Type` header selects a format:

1. Inspect the body as `Response.inspectBodyContentType(obj?.body ?? null)`, so an absent or `null` body selects no format.
2. When no format is selected, use `Response.#settings.contentType` if `Response.#formatCodeOf()` recognizes it as one of the five formats, and otherwise use `Response.CONTENT_TYPE.JSON` (the behavior of v1.4.1 and earlier for body-less objects).
3. A body, a `contentType` argument and a `Content-Type` header keep their precedence over the setting. `reset()` goes to the configured default and not to the format of the response being reset.

**Result matrix** (today, then after):

| Call | Today | After |
|------|-------|-------|
| `setBody(html)`, `setStatusCode(404)` | JSON, `["<html>..."]` | `text/html; charset=utf-8`, `<html>...` |
| `setBody(html)`, `setHeaders({ "X": "1" })` | JSON, wrapped | `text/html; charset=utf-8`, `<html>...` |
| `setBody("plain text")`, `setStatusCode(201)` | JSON, wrapped | `text/plain; charset=utf-8` |
| `new Response(req, {}, HTML)`, `setStatusCode(404)` | JSON, template wrapped | HTML, template body as is |
| `addHeader('Content-Type', 'application/atom+xml')`, `setStatusCode()` | JSON | `application/atom+xml` |
| `setBodyToNull()`, `setStatusCode(204)` on an HTML response | JSON | the HTML type stays |
| `setBody(jsonObject)`, `setBody("")` | `text/plain`, body `[object Object]` | `application/json`, body unchanged |
| `setBody(html)`, `setBody(undefined)` | JSON, wrapped | HTML stays |
| `setHeaders({ "Content-Type": "text/plain" })` | `text/plain` | `text/plain` (unchanged) |
| `setStatusCode(404)`, `setBody(html)` | HTML | HTML (unchanged) |
| `settings.contentType` HTML: `new Response(req)`, `new Response(req, { statusCode: 404 })`, `reset({ statusCode: 404 })` | JSON templates | HTML templates |
| `settings.contentType` HTML: `finalize()` of an `Error` body | `500` as JSON | `500` as HTML, sent as the HTML string |
| `settings.contentType` HTML: `finalize()` of the body `404` under a JSON `Content-Type`, and the two `catch` blocks of `finalize()` | `404` or `500` as JSON | `404` or `500` as JSON (Decision 10) |
| `settings.contentType` HTML: `reset({ statusCode: 404 }, Response.CONTENT_TYPE.JSON)` | JSON | JSON (argument wins) |
| `settings.contentType` CSV, CSS or JavaScript: body-less `new Response(req)` | JSON | JSON (Decision 8) |
| `settings.contentType` JSON (the default): any body-less call | JSON | JSON (unchanged) |
| `reset()` and `reset(null)` | `TypeError` at `:466` | succeeds, default format and status 200 |

**Change 3: `finalize()` (`:1006`, `:1023`, `:1057`; Decision 10).** The three `reset()` calls that are followed by `JSON.stringify` of the body pass `Response.CONTENT_TYPE.JSON` as the `contentType` argument. Their output stays as in v1.4.1. The `reset({ statusCode: 500 })` for an `Error` body (`:995`) is not changed, so it uses the default format and is serialized by the `Content-Type` rule that follows it.

**Not changed:** `inspectBodyContentType()`, `inspectContentType()`, `inspectHeaderContentType()`, the constructor body, `finalize()` apart from Change 3, `getContentType()`, `getGenericResponses()`, typings, `setBody()`'s rule that a call with a body re-derives the type, and the replace-by-reference behavior of `headers`.

**Tests.** All in `test/response/`, names per `*-unit-tests.jest.mjs` and `*-property-tests.jest.mjs`.

- Unit: the call-order table above (issue rows 1 to 4, template-built HTML and TEXT, application-set `Content-Type`, `setBodyToNull()` then `setStatusCode()` and `setHeaders()`, `setBody()` with `""`, `0`, `false`, `null` and `undefined`, a supplied `Content-Type` header with and without a body, `set({})`, an empty existing `Content-Type`). Characterization pins: `Response.inspectBodyContentType(undefined)` is still JSON and `(null)` is still `null`.
- Property: call-order independence of `setBody(b)` with `setStatusCode(s)` or `setHeaders(h)` for string, object and array bodies, and idempotence of `setStatusCode()` and `setHeaders()` for the header and body. Generators are safe by construction, not filtered by the asserted predicate. No `seed` option.
- Integration through `finalize()`: the `Content-Type` and body string for the issue's four rows, plus `setBodyToNull()` with `setStatusCode(204)`.
- `settings.contentType` (Decisions 7 and 8): each case in the matrix, in a subprocess started with the Jest binary directly, because `Response.init()` runs once per process (`test-requirements.md`, `test-execution-monitoring.md`). Cover HTML, XML, RSS, TEXT and a format code string, an unsupported value (CSV), and the default.
- Run the existing `test/response/` suite unchanged. No existing test is expected to change.

**Documentation.**

- JSDoc: `set()`, `setStatusCode()`, `setHeaders()`, `reset()`, and the constructor paragraph at `:305-306`. State which calls keep `Content-Type` and that a call with a body re-derives it. State the `settings.contentType` fallback and that an unsupported value is ignored.
- `docs/01-advanced-implementation-for-web-service/response-management.md`: replace the sentence at `:245` ("being decided in ..."), and the sentence at `:239` that says a header that selects no format gives JSON when there is no body, so it names the default format.
- `docs/01-advanced-implementation-for-web-service/configuration-options.md` (`:52-53`): describe `contentType` as the format for a response with no body, no `contentType` argument and no `Content-Type` header that names a format, and list the five values.
- `docs/features/tools/README.md` Response section (`:1435-1453`): check for the same statements.
- The 1-4-2 template requirement 7 forbids claiming a template header survives these calls; the new text names exactly which calls keep it.
- Run `npm test -- test/documentation/` and `node scripts/audit-documentation.mjs`.

**CHANGELOG** (the last task of `tasks.md`, per `changelog-convention-package.md`; re-run the version lookup first). Two `### Fixed` entries under `## v1.4.2 (unreleased)`, each with the spec link and no issue link:

- **`setStatusCode()` and `setHeaders()` no longer switch an HTML or text body to JSON.** State the call-order example (`setBody(html)` then `setStatusCode(404)`), the template-built case, `setBodyToNull()` then `setStatusCode()`, and `setBody("")` and the other falsy values. State the effect on the `RESPONSE` log line (type and byte size) and tell readers to review escaping of HTML bodies, because bodies are now sent as the type they imply. Affects v1.1.6 through v1.4.1. The logic dates from `53629b9` (2024-11-15, version 1.1.0, then published as `@chadkluck/cache-data`), and v1.1.6 is the first release as `@63klabs/cache-data`. Only `v1.3.16` and later are tagged in git, so the range comes from `git show 53629b9:package.json` and the CHANGELOG.
- **`settings.contentType` is used for a response with no body.** State that a `new Response()`, `reset()` or the 500 and 404 that `finalize()` builds used JSON whatever the default, that an application with a non-JSON default now gets that format, that a default of JSON is unaffected, that an unsupported value is ignored, and that `reset()` with no argument no longer throws. Affects v1.1.6 through v1.4.1, by the same evidence: `reset()` at `53629b9` and at `v1.3.16` computes `inspectContentType(obj)`, which yields JSON for an absent body. An explicit `body: null` reached the setting unguarded and threw for a value such as `text/csv` or `text/html` (probe, 2026-12-09), and Decision 8 also stops that throw.
- The PATCH departure sub-bullet from AGENTS.md 2.2 that the other 1.4.2 entries carry (Decision 4).

**Alternatives considered:**

| Alternative | Why not |
|-------------|---------|
| Candidate 2: `inspectBodyContentType(undefined)` returns `null` | Changes a public static for external callers, and without Decision 8 would let an unsupported default throw. Change 2 reaches the same format result for `reset()` without touching the static |
| Candidate 3: `setStatusCode()` and `setHeaders()` pass the current type explicitly | Leaves `set()` broken for direct callers, for `setBody("")` and the other unassigned falsy bodies, and duplicates the rule in two setters |
| Candidate 1 as worded: inspect `obj.body` only when `!== undefined` | Leaves `setBody("")`, `0` and `false` re-deriving a type from a value that is not assigned (Decision 2) |
| Q7 B: document the current behavior | Rejected by Decision 7 |
| Q7 C: `reset()` keeps the format of the response being reset | Rejected by Decision 7. It would contradict "reset to defaults" and depends on a body that may be the reason for the reset |
| Make `set()` merge headers and never touch `Content-Type` unless a header is given | Larger behavior change; `setBody()` re-deriving the type is documented and used by tests |

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| I1. `setBody("")`, `setBody(undefined)`, `setBody(0)`, `setBody(false)` re-derive `Content-Type` from an unassigned value | Include (Decision 2) | Same two lines, same root cause, the output is corrupt (`[object Object]`) | S | Low |
| I2. `setBodyToNull()` then `setStatusCode()` or `setHeaders()` flips the header | Include | Falls out of the fix and makes the documented `setBodyToNull()` behavior true. Add a test | S | Low |
| I3. Template-built non-JSON responses hit the same bug | Include | Falls out of the fix. Add a test | S | Low |
| X1. `setHeaders()` replaces the header object and adds `Content-Type` to the caller's object | Note only (Decision 5) | Pinned by `response-tests.jest.mjs:98-113`. Changing to merge would change behavior for every `setHeaders()` caller | M | Med |
| X2. `setBody()` replaces an application-set `Content-Type` | Note only (Decision 5) | Documented ("call `addHeader()` last"). The issue asks only about status and headers | M | Med |
| X3. `set()` throws `TypeError` for a null or missing object. `reset()` no longer throws at `:466` (Decision 7) | Note only for `set()` (Decision 5) | Already recorded by the 1-4-2 template plan (S2) | S | Low |
| F3. `settings.contentType` is never used for a body-less object (`reset()`, constructor) | Include (Decisions 6 to 8) | Not spun off. Fixed in `reset()` with a guard for an unsupported default | S | Med |
| X4. A status change does not swap the template body (200 HTML body under 404) | Note only | Documented in the 1-4-1 plan (C13) | M | Med |
| I4. A `settings.contentType` that is not one of the five formats must not make body-less responses throw | Include (Decision 8) | The setting is unvalidated and unused today, so any value is harmless today | S | Low |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| A handler that relied on the JSON wrapping of an HTML or text body now sends `text/html` or `text/plain` | The change is the intended behavior. CHANGELOG entry names the call-order example and says to review escaping and any client that parsed the array |
| A response that carried an application-set `Content-Type` and then `setStatusCode()` now keeps it, so a mismatched header and body can be sent | The header was the application's choice. Unit test pins that the existing header wins on a body-less call |
| The extra rule diverges from the assignment guard later | Use one named local for "body assigned" in `set()` and cover `""`, `0`, `false`, `null`, `undefined` in tests |
| Logged `contentType` and byte size change for affected handlers | State it in the CHANGELOG entry (4.3) |
| PATCH classification departs from AGENTS.md 2.2 (changed observable behavior) | Decision 4 follows the 1.4.2 precedent and repeats its CHANGELOG note |
| Change 2 changes the template for body-less responses in applications that set a non-JSON `settings.contentType`, including `finalize()` error responses | Only those applications are affected, and the change matches their configuration and the documentation. A separate CHANGELOG entry gives the affected range. Tests run in a subprocess because `Response.init()` runs once per process |
| A `settings.contentType` that names no supported format would make body-less responses throw, and `finalize()` calls `reset()` inside its own `catch` | Decision 8: the setting is used only when `#formatCodeOf()` recognizes it, otherwise JSON. Unit-tested for CSV, CSS, JavaScript and a non-string value |
| Documentation drift: the 1-4-2 template docs and requirement 7 describe the old rule | List all four doc locations as tasks, and run the documentation validation suite |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| 1 | Q1, option A: fix the status and header defect in `set()`, not in `inspectBodyContentType()` (the `reset()` change is Decision 7). Inspect the body for the content type only when the call assigns it, otherwise use the response's own type. `inspectBodyContentType()` and the other public inspectors keep their results. | Fixes the root cause without changing a public static or the templates `reset()` and the constructor choose (C10). |
| 2 | Q2, option A: "the call supplies a body" means truthy, the same test as the assignment at `:513`. `setBody("")`, `setBody(undefined)`, `setBody(0)` and `setBody(false)` no longer change `Content-Type`. | One rule for "assigned" keeps the header and body from disagreeing. The cases it adds only change output that is wrong today. |
| 3 | Q3, option A: on a call with no assigned body, an existing `Content-Type` stays, unless the same call supplies a `Content-Type` header. | Matches the issue's expected behavior. `this.inspectContentType()` already returns the header first. |
| 4 | Q5, option A: PATCH in 1.4.2, under Fixed, with the call-order example and the same "departs from AGENTS.md 2.2" note the other 1.4.2 entries carry. | Same path as the other 1.4.2 specs. The contract is already documented. |
| 5 | Q6, option A as amended by Decision 6: create no new issue. X1 to X4 stay as notes in this PLAN only. | X1 and X2 are pinned or documented and unreported. X3 is already tracked in the 1-4-2 template plan. |
| 6 | Q4, answered "A but don't spin off": F3 is not spun off into a separate issue. | Answer to Q4. The follow-up questions in that answer are addressed in Section 5.1. |
| 7 | Q7, option A: fix F3 in this spec. In `reset()`, an absent or `null` body selects no format, so a body-less `reset()` or constructor call uses the format of `settings.contentType`. `reset()` goes to the configured default, not to the format of the response being reset. A body, a `contentType` argument and a `Content-Type` header keep their precedence. | The code contradicts its documentation, the fix has no effect on applications on the JSON default, and it is one line plus tests. HTTP does not constrain the `Content-Type` of a body-less response (Section 5.1). |
| 8 | Added while reviewing the consequences of Decision 7, not an option in a question. The setting is used only when `Response.#formatCodeOf()` recognizes it as one of the five formats. Any other value (such as `CSV`, `CSS`, `JAVASCRIPT` or a non-string) keeps JSON for a body-less object, as in v1.4.1. | `Response.init()` does not validate the setting, and a body-less call never reached it before. Unguarded, such a value would make every body-less `new Response()` throw, and `finalize()` calls `reset()` inside its own `catch`. Keeps the change from breaking an application that works today. |
| 9 | Added at lock, not an option in a question. C13 (how the Atlantis starter apps order these calls) is not verified and does not gate the fix. | The behavior is correct whatever the order, and no repository evidence is needed for the decision. |
| 10 | Added while writing requirements.md (2026-12-09), not an option in a question. `finalize()` passes `Response.CONTENT_TYPE.JSON` to the three `reset()` calls that it follows with `JSON.stringify` (`:1006`, `:1023`, `:1057`). | With Decision 7 and a non-JSON default, those calls would load an HTML, XML, RSS or text template and `finalize()` would send it JSON-quoted under that template's `Content-Type`. Passing JSON keeps their output as in v1.4.1. The `Error` path at `:995` serializes by the header and is left to Decision 7. Reopen if these paths should use the default format instead, which needs `finalize()` to serialize by the header after each reset. |

## 10. Open questions and recommendations

No open questions.

### Question log

Answered questions are kept as the record of the options considered. Each answer is recorded in Section 9.

- **Q1.** Which fix candidate. Options: A change `set()` only, B candidate 2, C candidate 3. Answer: A. Decision 1.
- **Q2.** What counts as "the call supplies a body". Options: A truthy, B `!== undefined`. Answer: A. Decision 2.
- **Q3.** A call with no body and an application-set `Content-Type`. Options: A existing header stays, B re-derive from the body. Answer: A. Decision 3.
- **Q4.** `settings.contentType` ignored for a body-less object. Options: A spin off, B fix here. Answer: "A but don't spin off", plus questions answered in Section 5.1. Decision 6, continued in Q7.
- **Q5.** Release type. Options: A PATCH with the 1.4.2 note, B MINOR. Answer: A. Decision 4.
- **Q6.** Spin-off and note dispositions. Options: A none, B issues for X1 and X2. Answer: A. Decision 5.
- **Q7.** What to do about `settings.contentType` (F3). Options: A fix it here, B document the current behavior, C A plus `reset()` keeps the current response's format. Answer: A. Decisions 7 and 8.
