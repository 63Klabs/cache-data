# Design Document

## Overview

`Response.set()` chooses the `Content-Type` from `obj.body` on every call, including calls that carry no body. `setStatusCode()` and `setHeaders()` pass `{ statusCode }` or `{ headers }`, `Response.inspectBodyContentType(undefined)` returns the JSON constant, and that truthy result wins over the type already on the response. `reset()`, and therefore the constructor, makes the same mistake for an object without a body: it selects JSON, so `settings.contentType` is never used (`src/lib/tools/Response.class.js`).

This design covers the requirements in [requirements.md](requirements.md). Decisions are in [PLAN.md](PLAN.md); references such as (Decision 2) and (C7) point there. The change is confined to `Response.class.js`:

- `set()`: one named local for "this call assigns a body", used by both the inspection and the assignment (Decisions 1 to 3).
- `reset()`: the body-less branch of format selection reads `obj?.body ?? null` and falls back to a guarded default format (Decisions 7 and 8).
- `finalize()`: the three `reset()` calls followed by `JSON.stringify` pass `Response.CONTENT_TYPE.JSON` (Decision 10).
- One private static helper, `#defaultFormatContentType()`.

The public inspectors, `getGenericResponses()`, `Response.CONTENT_TYPE`, `init()`, the generic modules, the exports and the types are not touched (Requirement 4).

## Design goals

1. A call that assigns no body never changes `Content-Type`, unless its headers carry one (Requirement 1).
2. "Assigns a body" has one definition in `set()`, shared by the inspection and the assignment, so they cannot drift (Decision 2, PLAN.md Section 8).
3. A body-less `reset()` or constructor call uses `settings.contentType` when it names one of the five formats, and JSON otherwise. It never throws because of the setting (Requirement 2).
4. The `finalize()` responses that are serialized with `JSON.stringify` stay JSON (Requirement 3).
5. No new export, signature, type, dependency, class or log line.
6. Tests fail on the old code for the cases in Requirement 6, criterion 17, and pass on the new code.

## Pre-design measurements

Read-only probes on 2026-12-09 against `43019bf`, run from a script in `/tmp` that was deleted afterwards. `git status` showed only the untracked spec files before and after. They fix expected values in the tests, together with the probes in PLAN.md Section 2.

| Measurement | Default settings | `settings.contentType` = HTML |
|-------------|------------------|-------------------------------|
| `setBody("<html>x</html>")`, `addHeader("Content-Type", "")`, `setStatusCode(404)`, then the header | `application/json` | `application/json` |
| `setBody("plain")`, `setHeaders(h)` with `h = { "X-A": "1" }`, then `h` | `{ "X-A": "1", "Content-Type": "application/json" }` | same |
| `setBody({ k: 1 })`, `setBody("")`, `finalize()` | `200`, `text/plain`, `[object Object]` | same |
| `setBody({ k: 1n })`, `finalize()` | `500`, `application/json`, `{"message":"Internal Server Error"}` | same |
| `setBody(404)`, `finalize()` | `404`, `application/json`, `{"message":"Not Found"}` | same |
| `setBody(new Error("x"))`, `finalize()` | `500`, `application/json`, JSON 500 template | same (the HTML default is ignored) |
| `new Response(req)` | `application/json`, `{"message":"Success"}` | same (the HTML default is ignored) |
| `new Response(req, { body: null })` | `application/json` | `text/html; charset=utf-8` (the setting is reached unguarded) |
| `reset()` with no argument | Throws `TypeError` (reading `body`) | same |
| `set(null)` | Throws `TypeError` (reading `headers`) | same |
| `set(null, "text/plain")` | No throw | same |

One clarification of PLAN.md Section 4.2, "Edge cases": an existing `Content-Type` of `""` does not fall through to the body type. `this.inspectContentType()` returns `""` because the key exists, `||` skips it, and the result is `settings.contentType`. An existing `Content-Type` of `null` does fall through to the body type, because `inspectHeaderContentType()` returns `null` for it. Requirement 1, criterion 1 ("first truthy value") describes both, and the tests pin both.

## Architecture

### Current

```
set(obj, contentType = null)
  ├─ contentType null → result     = inspectContentType(obj)          header if key exists, else body type
  │                                                                    (undefined body → JSON, always truthy)
  │                     thisResult = this.inspectContentType()        never reached for a call without a body
  │                     contentType = result || thisResult || settings.contentType
  ├─ assign statusCode, headers, body when truthy
  └─ addHeader('Content-Type', contentType)

reset(obj, contentType = null)
  ├─ contentType null → selectFormat(supplied header)
  │                     else inspectBodyContentType(obj.body)         undefined → JSON; obj null → TypeError
  │                     else settings.contentType                     only for body: null; unguarded
  └─ template, headers, body, set(newObj, contentType), final Content-Type   (sibling spec)

finalize(): reset({statusCode: 500}) / reset({statusCode: 404}) → JSON because the body is undefined
```

### New

```
set(obj, contentType = null)
  ├─ isBodyAssigned = Boolean(obj?.body)                               one rule for inspection and assignment
  ├─ contentType null → result     = inspectContentType({ headers: obj.headers,
  │                                                      body: isBodyAssigned ? obj.body : null })
  │                     thisResult = this.inspectContentType()        read before any assignment
  │                     contentType = result || thisResult || settings.contentType
  ├─ assign statusCode, headers when truthy; body when isBodyAssigned
  └─ addHeader('Content-Type', contentType)

reset(obj, contentType = null)
  ├─ contentType null → selectFormat(supplied header)                 unchanged
  │                     else inspectBodyContentType(obj?.body ?? null)
  │                     else #defaultFormatContentType()              constant of a recognized setting, else JSON
  └─ rest unchanged

finalize(): the 404 for the body 404 and both catch-block 500s pass Response.CONTENT_TYPE.JSON
            the 500 for an Error body is unchanged and follows the default format
```

`obj.headers` in `set()` is still read without `?.`, so `set(null)` and `set(undefined)` keep throwing `TypeError` (Requirement 4, criterion 5). `set(null, contentType)` with a non-null `contentType` still does not throw.

### Files

| File | Change |
|------|--------|
| `src/lib/tools/Response.class.js` | `set()`, `reset()`, `finalize()`, new `#defaultFormatContentType()`, JSDoc of the constructor, `reset()`, `set()`, `setStatusCode()`, `setHeaders()`, `setBody()` and `finalize()` |
| `test/response/response-set-content-type-unit-tests.jest.mjs` | New, file A |
| `test/response/response-set-content-type-integration-tests.jest.mjs` | New, file B |
| `test/response/response-set-content-type-property-tests.jest.mjs` | New, file C |
| `test/response/response-default-content-type-unit-tests.jest.mjs` | New, file D (child processes) |
| `docs/01-advanced-implementation-for-web-service/response-management.md` | Content Types section, Custom Response Templates section |
| `docs/01-advanced-implementation-for-web-service/configuration-options.md` | Response Configuration section |
| `docs/features/tools/README.md` | No change expected (see Documentation design) |
| `CHANGELOG.md` | Two `### Fixed` entries (final task) |

## Components and interfaces

### `set()`

```javascript
set = (obj, contentType = null) => {

	// The body is evidence for Content-Type only when this call assigns it
	const isBodyAssigned = Boolean(obj?.body);

	if (contentType === null) {
		const result = Response.inspectContentType({
			headers: obj.headers,
			body: isBodyAssigned ? obj.body : null
		});
		const thisResult = this.inspectContentType();
		contentType = result || thisResult || Response.#settings.contentType;
	}

	if (obj?.statusCode) this._statusCode = parseInt(obj.statusCode);
	if (obj?.headers) this._headers = obj.headers;
	if (isBodyAssigned) this._body = obj.body;

	this.addHeader('Content-Type', contentType);
}
```

- `Boolean(obj?.body)` is the same test as the old `if (obj?.body)`, so the assignment rule is unchanged (Requirement 1, criterion 5). `null`, `undefined`, `""`, `0`, `false` and `NaN` assign nothing and are not inspected.
- Passing `null` as the body makes `Response.inspectBodyContentType(null)` return `null`, so `result` is the header of `obj.headers` when the key exists, else `null`. No public static changes (Requirement 4, criterion 1).
- When the call assigns a body, the object passed to `inspectContentType()` has the same `headers` and `body` as `obj`, so the result equals the old `Response.inspectContentType(obj)` (Requirement 1, criterion 2).
- `thisResult` is computed before `this._headers = obj.headers`, so `setHeaders(h)` copies the previous `Content-Type` into `h` when `h` has no `"Content-Type"` key (Requirement 1, criterion 4, X1).
- `setStatusCode()`, `setHeaders()` and `setBody()` are not edited. They still call `set()` with one property (Requirement 1, criterion 6).

Resulting precedence for a call with `contentType === null`:

| Call | `Content-Type` written |
|------|------------------------|
| Assigns a body | Header in `obj.headers` if the key exists and the value is truthy, else the type of the assigned body (as before) |
| Assigns no body | Header in `obj.headers` if the key exists and the value is truthy, else the existing header if truthy, else the type of the existing body, else `settings.contentType` |

### `reset()`

Only the body-less branch of format selection changes:

```javascript
if (contentType === null) {
	const code = Response.#selectFormat(supplied);
	if (code !== null) {
		contentType = Response.CONTENT_TYPE[code];
	} else {
		// An absent or null body selects no format, so the default format applies
		const result = Response.inspectBodyContentType(obj?.body ?? null);
		contentType = (result !== null) ? result : Response.#defaultFormatContentType();
	}
}
```

- `obj?.body ?? null` maps an `undefined` body and a `null` or `undefined` object to `null`. `""`, `0` and `false` are kept and inspected as before (Requirement 2, criterion 2).
- `reset()`, `reset(undefined)`, `reset(null)` and `new Response(req, null)` no longer throw. Every other line of `reset()` already uses `obj?.`, so they produce status 200 with the headers and body of the 200 template of the default format (Requirement 2, criterion 7).
- The `contentType` argument and a selecting supplied header are evaluated first, as before (Requirement 2, criteria 3 and 4). An unsupported argument still throws in `getGenericResponses()`.
- The final `Content-Type` is still written by the sibling rule: the supplied header, else the template's `Content-Type`, else the constant of the selected format (Requirement 2, criterion 8). `#defaultFormatContentType()` returns a constant, so `#formatCodeOf(contentType)` finds its code for the last step.
- Status code, header copy and body rules are not touched (Requirement 2, criterion 10).

### `#defaultFormatContentType()`

```javascript
/**
 * Get the Response.CONTENT_TYPE constant of the default format. The default format is
 * the format that settings.contentType names, as a format code or a constant of one of
 * the five formats. Any other value, such as Response.CONTENT_TYPE.CSV, "text/html" or
 * undefined, gives the JSON constant. Never throws and never logs.
 *
 * @private
 * @returns {string} A Response.CONTENT_TYPE constant of JSON, HTML, XML, RSS or TEXT
 * @example
 * // With settings.contentType "HTML" or Response.CONTENT_TYPE.HTML
 * Response.#defaultFormatContentType(); // "text/html; charset=utf-8"
 *
 * @example
 * // With settings.contentType Response.CONTENT_TYPE.CSV
 * Response.#defaultFormatContentType(); // "application/json"
 */
static #defaultFormatContentType() {
	const code = Response.#formatCodeOf(Response.#settings.contentType);
	return Response.CONTENT_TYPE[code ?? "JSON"];
}
```

- `#formatCodeOf()` compares with `===` against the five codes and constants, so a number, `undefined` or an object returns `null` without throwing (Requirement 2, criterion 5). `"text/html"` is not recognized, because `#formatCodeOf()` does not match by media type (glossary, "Recognized setting").
- The helper reads the setting on every call and holds no state. It writes no log (Requirement 2, criterion 6).
- `Response.getContentType()` still returns `settings.contentType` as configured (Requirement 2, criterion 11). The helper is used only by `reset()`. The `|| Response.#settings.contentType` fallback in `set()` is left as it is, because Requirement 1, criterion 1 names `settings.contentType` there.

### `finalize()`

| Line (today) | Today | After |
|--------------|-------|-------|
| `:995`, `Error` body | `this.reset({statusCode: 500})` | Unchanged. Uses the default format; the `Content-Type` rule that follows serializes the result (Requirement 3, criterion 4) |
| `:1006`, body `404` under a JSON `Content-Type` | `this.reset({statusCode: 404})` | `this.reset({statusCode: 404}, Response.CONTENT_TYPE.JSON)` |
| `:1023`, first `catch` | `this.reset({statusCode: 500})` | `this.reset({statusCode: 500}, Response.CONTENT_TYPE.JSON)` |
| `:1057`, header and logging `catch` | `this.reset({statusCode: 500})` | `this.reset({statusCode: 500}, Response.CONTENT_TYPE.JSON)` |

Under the JSON default each changed call produces what it did before, because the body was `undefined` and selected JSON. Under any other default the argument keeps the result JSON, so the body that `JSON.stringify` produces matches the header (Requirement 3, criteria 1 to 3). Nothing else in `finalize()` changes (Requirement 3, criterion 5).

For an `Error` body under an HTML default, `reset({statusCode: 500})` loads the HTML 500 template and its headers, the `Content-Type` is HTML, and `finalize()` sends `${body}`, the HTML string.

### Types and exports

No change to `src/lib/tools/index.js`, `src/index.js` or `types/lib/tools/index.d.ts`. `npm run test:types` runs unchanged (Requirement 4, criterion 3; Requirement 9, criterion 2).

## Result matrix

The expected values for the tests. "HTML type" is `text/html; charset=utf-8`, "TEXT type" is `text/plain; charset=utf-8`.

| Sequence (default settings unless stated) | Today | After |
|-------------------------------------------|-------|-------|
| `setBody(html)`, `setStatusCode(404)` | `404`, JSON, `["<html>..."]` | `404`, HTML type, `<html>...` |
| `setStatusCode(404)`, `setBody(html)` | `404`, HTML type | unchanged |
| `setBody(html)`, `setHeaders({ "X-Custom": "1" })` | JSON, wrapped | HTML type, `<html>...` |
| `setBody("plain text")`, `setStatusCode(201)` | `201`, JSON, `["plain text"]` | `201`, TEXT type, `plain text` |
| `new Response(req, {}, HTML)`, `setStatusCode(404)` | JSON, HTML 200 template wrapped | HTML type, HTML 200 template |
| `new Response(req, {}, TEXT)`, `setHeaders({ "X-A": "1" })` | JSON | TEXT type |
| `addHeader("Content-Type", "application/atom+xml")`, `setStatusCode(500)` | JSON | `application/atom+xml` |
| HTML response, `setBodyToNull()`, `setStatusCode(204)` | JSON, body `null` | HTML type, body `null` |
| HTML response, `setBodyToNull()`, `setHeaders({ "X-A": "1" })` | JSON | HTML type |
| JSON object body, `setBody("")` | TEXT type, `[object Object]` | JSON, the object |
| HTML body, `setBody(undefined)`, `setBody(0)` or `setBody(false)` | JSON | HTML type |
| any body, `setBody(null)` | unchanged | unchanged |
| HTML body, `setHeaders({ "Content-Type": "text/plain" })` | `text/plain` | `text/plain` |
| `set({ headers: { "Content-Type": "application/x-y" }, body: html })` | `application/x-y` | `application/x-y` |
| HTML body, `set({})` or `set({ statusCode: 0 })` | JSON | HTML type |
| HTML body, `set({ headers: {} })` | JSON, written into the new object | HTML type, written into the new object |
| HTML body, `addHeader("Content-Type", "")`, `setStatusCode(404)` | JSON | JSON (`settings.contentType`) |
| HTML body, `addHeader("Content-Type", null)`, `setStatusCode(404)` | JSON | HTML type (body type) |
| JSON object or array body, any `setStatusCode()` and `setHeaders()` | JSON | JSON (unchanged) |
| Default HTML: `new Response(req)`, `new Response(req, { statusCode: 404 })` | JSON templates | HTML templates |
| Default HTML: `reset({ statusCode: 404 })`, `reset()`, `reset(null)` | JSON, or `TypeError` | HTML 404, or HTML 200 |
| Default HTML: `reset({ statusCode: 404 }, JSON)` | JSON | JSON |
| Default HTML: `finalize()` of an `Error` body | `500`, JSON | `500`, HTML type, HTML 500 template string |
| Default HTML: `finalize()` of body `404`, of `{ k: 1n }`, and of a header-block error | JSON | JSON |
| Default CSV, `"text/html"`, `undefined` or `42`: `new Response(req)` | JSON | JSON |
| Default CSV, `"text/html"`, `undefined` or `42`: `new Response(req, { body: null })` | Throws `Content Type: ... is not implemented` | JSON |
| Default JSON (or `init()` without `contentType`): any body-less call | JSON | JSON |

## Data Models

No data model changes. The `Response` instance fields (`_statusCode`, `_headers`, `_body`), the private `#settings` object, the shape of the object passed to `set()` and `reset()`, the generic template objects and the object returned by `finalize()` keep their structure. `settings.contentType` keeps its type (any value is accepted by `Response.init()`); only how `reset()` reads it changes, as described in `#defaultFormatContentType()`.

## Error handling

- `set()` adds no throw. `set(null)` and `set(undefined)` keep their `TypeError`.
- `reset()` stops throwing for a `null` or missing object, and for an unrecognized `settings.contentType` with `body: null`. It still throws for an unsupported `contentType` argument.
- `#defaultFormatContentType()` cannot throw: it reads a private field and compares with `===`.
- `finalize()` gains no new failure path. Its `catch` blocks now call `reset()` with an explicit JSON argument, which selects the JSON templates and cannot reach the unsupported-format throw. Before this change, the same calls under an unrecognized default could not throw either, because the body was `undefined` and selected JSON.

## Security design

- **Values written to `Content-Type`.** After the change, `set()` writes a value from `obj.headers`, the existing header or body type, or `settings.contentType`, all of which it could write before. `reset()` writes the supplied header, the template header or a constant, as before, and the constant of the default format is one of five fixed strings (Requirement 5, criterion 1).
- **No request data.** No new code reads the client request. The default format comes from application configuration only (Requirement 5, criterion 2).
- **Header injection.** `set()` still does not validate a value passed through `setHeaders()` or `addHeader()` (Requirement 4, criterion 6). The change does not widen that, and the sibling's control-character rule in `reset()` is untouched.
- **Output that becomes executable.** A handler that put unescaped request data into an HTML body was masked by the JSON wrapping and becomes reflective-XSS-capable once the body is sent as `text/html`. The defect is the handler's, and the documentation and CHANGELOG say so (Requirement 5, criterion 3; Requirement 8, criterion 5).
- **Logging.** No new log line. No `Content-Type` value or body is logged because of the change (Requirement 4, criterion 7). The `RESPONSE` log line's type and byte size change for affected handlers, which the CHANGELOG states.
- **Tests.** File D starts children with `spawnSync(process.execPath, ["-e", script, PROJECT_ROOT, caseId])` and no shell. `caseId` comes from a fixed list in the test file and selects a value from a fixed table inside the child, so no value is interpolated into the script.

## Performance

`set()` adds one `Boolean()` call and one object literal per call when `contentType` is `null`. `reset()` adds at most one `#formatCodeOf()` loop over five codes on the body-less path. Neither is measurable against `finalize()`.

## Documentation design

### `response-management.md`, "Content Types"

After the code block, add:

```markdown
A string body is sent with the `Content-Type` its content implies: `text/html; charset=utf-8` for a body that contains `</html>`, `application/rss+xml` for `</rss>`, `application/xml` for `<?xml`, and `text/plain; charset=utf-8` for any other string. An object, array or number is sent as JSON.

`setStatusCode()`, `setHeaders()` and `set()` without a body keep the `Content-Type` of the response, so `setBody()` can come before or after them:

(example: setBody(html), setStatusCode(404), finalize() → text/html; charset=utf-8 and the HTML string)

> **Security Note**: An HTML body is sent as `text/html`, so the browser renders it. Escape any request data that you place in an HTML body.
```

The example is written in full in the file, with `clientRequest` as in the surrounding examples and no host name or credential.

### `response-management.md`, "Custom Response Templates"

- Line 239: replace "(JSON when there is no body)" with "(the default format when there is no body, see `contentType` in [Configuration Options](./configuration-options.md#response-configuration))".
- Line 245: replace the paragraph with:

  "`setStatusCode()`, `setHeaders()` and `set()` without a body keep the `Content-Type`, including a template's header, unless their headers carry a `Content-Type`. `setBody()` with a body sets `Content-Type` from that body, and `setBody()` with `null`, `undefined`, `""`, `0` or `false` changes nothing. To keep a custom type, call `addHeader('Content-Type', ...)` after the last `setBody()`."

  This states exactly which calls keep a template header, as the sibling requirement 7 asks (Requirement 7, criterion 6).

### `configuration-options.md`, "Response Configuration"

- Change the comment `// Default content type` to `// Format for a response built with no body (JSON, HTML, XML, RSS or TEXT)`.
- After the code block, add a paragraph: "`settings.contentType` is the format of a response built by the constructor or `reset()` with no body, no `contentType` argument and no `Content-Type` header that names a format. Use one of `Response.CONTENT_TYPE.JSON`, `HTML`, `XML`, `RSS` or `TEXT`, or the code itself (`"HTML"`). Another value, such as `Response.CONTENT_TYPE.CSV` or `text/html`, is ignored and JSON is used. `finalize()` builds the 404 for a body of `404`, and the 500 after a serialization error, as JSON whatever this setting is." (Requirement 7, criterion 8.)

### `docs/features/tools/README.md`

The Response section (`:1435-1453`) shows `setStatusCode(200)` before a JSON `setBody()` and makes no claim about `Content-Type`. No change is planned. The implementation task re-reads the section and changes it only if it describes changed behavior (Requirement 7, criterion 10).

### JSDoc

| Method | Change |
|--------|--------|
| Constructor | Replace "`setBody()`, `setStatusCode()` and `setHeaders()` can set `Content-Type` again from what they receive" with the rule from the docs paragraph above. Replace "and then from the default content type in settings" with: with no body, the format of `settings.contentType` when it is one of the five formats, else JSON. Same wording in the `@param contentType` description |
| `reset()` | Same default-format text. Add that `reset()` with no argument or `null` resets to status 200 and the 200 template of the default format. Add an `@example` of `response.reset()`. Make the `obj` parameter optional in the tag: `[obj]` |
| `set()` | State that a call without a truthy body keeps the existing `Content-Type` unless `obj.headers` carries one, and that a call with a body sets it from the body |
| `setStatusCode()` | State that `Content-Type` and the body are kept. Add the `@example` `setBody('<html>...</html>')` then `setStatusCode(404)` with the resulting header in a comment (Requirement 7, criterion 5) |
| `setHeaders()` | State that the previous `Content-Type` is copied into the new headers when they have none, and that a `"Content-Type"` key replaces it |
| `setBody()` | State that a truthy body sets `Content-Type` from the body, and that a falsy value changes neither the body nor `Content-Type` |
| `finalize()` | State that the 404 for a body of `404` and the 500 after a serialization or header error are JSON, and that the 500 for an `Error` body uses the default format |
| `#defaultFormatContentType()` | New, `@private`, as shown above |

`@param` names, `@returns`, `@throws` and `@example` stay in agreement with the code. The constructor and `reset()` keep their `@throws` for an unsupported `contentType` argument. `npm test -- test/documentation/` and `node scripts/audit-documentation.mjs` are run (Requirement 7, criterion 12).

### CHANGELOG (final task)

The final task repeats the version lookup in `.kiro/steering/changelog-convention-package.md` and stops if `## v1.4.2` carries a date or `package.json` is not 1.4.2. It then adds two entries at the end of `### Fixed` under `## v1.4.2 (unreleased)`, after the existing template entry and its sub-bullet, and changes nothing else (Requirement 8).

1. **`setStatusCode()` and `setHeaders()` keep the `Content-Type` of an HTML or text body.** Content: the `setBody(html)` then `setStatusCode(404)` example and its old output; the same for XML, RSS, a template-built non-JSON response and an `addHeader()` value; `setBodyToNull()` then `setStatusCode()`; `setBody()` with `null`, `undefined`, `""`, `0` or `false` no longer changes `Content-Type`; affected handlers now send their body as the type it implies, so escape request data in HTML bodies and update clients that parsed the JSON array; the type and byte size of the `RESPONSE` log line change for those handlers; "Affects v1.1.6 through v1.4.1"; spec link. No claim that `setBody()` with a body keeps a custom type (Requirement 8, criterion 10).
2. **`settings.contentType` is used for a response with no body.** Content: `new Response()` and `reset()` with no body used JSON whatever the setting; they now use the setting when it names one of the five formats; the default (JSON) is unaffected; another value is ignored, where `body: null` used to throw; the 404 and 500 that `finalize()` serializes as JSON stay JSON, and the 500 for an `Error` body uses the default format; `reset()` with no argument no longer throws; "Affects v1.1.6 through v1.4.1"; spec link.
   - Sub-bullet: "This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do."

Both entries link `[Spec: 1-4-2-response-set-status-code-resets-content-type-to-json](.kiro/specs/1-4-2-response-set-status-code-resets-content-type-to-json/)` and carry no `addresses [#N]`.

## Testing Strategy

All files are in `test/response/`, carry the header comment format of `response-set-body-to-null-unit-tests.jest.mjs` (purpose, setup, teardown, related tests), import `Response` and `ClientRequest` from `../../src/lib/tools/index.js`, call `ClientRequest.init({ validations: testValidationsA })` once, and spy on `DebugAndLog.log`, `warn` and `error` where `finalize()` runs, with `jest.restoreAllMocks()` in `afterEach` (Requirement 6, criteria 14 and 15). Files A, B and C call `Response.init({ settings: { errorExpirationInSeconds: 180, routeExpirationInSeconds: 0 } })` and leave `contentType` at its default. They start no child process, and no file calls `npm test` or AWS (Requirement 6, criterion 16).

Shared builders, local to each file: `html = "<html><body>Hello</body></html>"`, `mk()` returns `new Response(new ClientRequest(testEventA, testContextA))`, and `htmlResponse()` returns `mk()` after `setBody(html)`.

### File A: `response-set-content-type-unit-tests.jest.mjs`

| Block | Cases | Requirement |
|-------|-------|-------------|
| "ISSUE.md table" | The four rows, asserting status, `Content-Type` and `getBody()` | 1.7, 1.13 |
| "status and headers keep the type" | HTML and TEXT bodies with `setStatusCode()` and with `setHeaders({ "X-A": "1" })`; `setHeaders(h)` writes the previous type into `h` | 1.1, 1.4, 1.7 |
| "template-built responses" | `new Response(req, {}, HTML)` and `(…, TEXT)` then `setStatusCode(404)` and `setHeaders()`; body is the template body by reference | 1.8 |
| "application-set Content-Type" | `addHeader("Content-Type", "application/atom+xml")` then `setStatusCode()` and `setHeaders()`; kept exactly | 1.9 |
| "after setBodyToNull()" | HTML response, `setBodyToNull()`, then `setStatusCode(204)` and `setHeaders()`; type kept, body `null` | 1.10 |
| "falsy setBody()" | Each of `null`, `undefined`, `""`, `0`, `false` and `NaN` on an HTML response and on a JSON object response; body and type unchanged | 1.11 |
| "supplied Content-Type" | `setHeaders({ "Content-Type": "text/plain" })` on an HTML body; `set({ headers: { "Content-Type": "application/x-y" }, body: html })`; a supplied `""` falls through to the existing type | 1.1, 1.2, 1.12 |
| "set() edge cases" | `set({})`, `set({ statusCode: 0 })`, `set({ headers: {} })` on an HTML body; an existing `""` gives the JSON setting; an existing `null` gives the body type; `set(obj, Response.CONTENT_TYPE.XML)` writes XML | 1.1, 1.3, 1.5 |
| "JSON responses unchanged" | Object and array bodies through `setStatusCode()`, `setHeaders()` and both orders | 1.14 |
| "characterization" | `Response.inspectBodyContentType(undefined)` is the JSON constant; `(null)` is `null`; `set(null)` and `set(undefined)` throw `TypeError`; `set(null, "text/plain")` does not throw | 4.1, 4.5 |

### File B: `response-set-content-type-integration-tests.jest.mjs`

Each case runs a sequence and asserts the `finalize()` status code, `headers["Content-Type"]` and `body` string:

- The four ISSUE.md rows: `404`/HTML type/`html`; `404`/HTML type/`html` (status first); `200`/HTML type/`html` with `X-Custom: "1"` present; `201`/TEXT type/`"plain text"`.
- HTML response, `setBodyToNull()`, `setStatusCode(204)`: `204`, HTML type, body `null`.
- `setBody({ a: 1 })` then `setStatusCode(201)` and `setHeaders({ "X-A": "1" })`: JSON, `'{"a":1}'`.

### File C: `response-set-content-type-property-tests.jest.mjs`

Generators, all safe by construction (Requirement 6, criterion 8):

```javascript
const nonZeroFinite = fc.oneof(
	fc.double({ min: Number.MIN_VALUE, max: Number.MAX_VALUE, noNaN: true }),
	fc.double({ min: -Number.MAX_VALUE, max: -Number.MIN_VALUE, noNaN: true }),
	fc.integer({ min: 1 }),
	fc.integer({ max: -1 })
);
const jsonLeaf = fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null));
const assignedBody = fc.oneof(
	fc.string({ minLength: 1 }),
	fc.tuple(fc.string(), fc.string()).map(([a, b]) => `${a}</html>${b}`),
	fc.tuple(fc.string(), fc.string()).map(([a, b]) => `${a}</rss>${b}`),
	fc.tuple(fc.string(), fc.string()).map(([a, b]) => `${a}<?xml${b}`),
	fc.dictionary(fc.string(), jsonLeaf),
	fc.array(jsonLeaf, { minLength: 1 }),
	nonZeroFinite
);
const statusCode = fc.integer({ min: 100, max: 599 });
const extraHeaders = fc.dictionary(
	fc.stringMatching(/^[a-z0-9-]{1,20}$/).map((s) => `X-${s}`),
	fc.stringMatching(/^[ -~]{0,20}$/)
);
const customType = fc.stringMatching(/^[a-z0-9.+-]{1,20}$/).map((s) => `application/x-${s}`);
const falsyBody = fc.constantFrom(null, undefined, "", 0, false);
```

Every `assignedBody` draw is truthy: strings have at least one character, objects and arrays are objects, numbers exclude `0`, `-0` and `NaN`. No generator is filtered.

| Property | Statement | Requirement |
|----------|-----------|-------------|
| P1 order, status | For any `assignedBody` b and `statusCode` s, `setBody(b)` then `setStatusCode(s)` and the reverse give equal status, headers and body, and equal `finalize()` status, `Content-Type` and body string | 6.4, 1.13 |
| P2 order, headers | For any b and `extraHeaders` h, `setBody(b)` then `setHeaders({...h})` and the reverse give equal headers and body. Each order gets its own copy of `h`, because `set()` writes into the object | 6.5 |
| P3 invariance | For a response with `setBody(b)` or `addHeader("Content-Type", t)` with `t` from `customType`, any array (length 0 to 10) of `setStatusCode(s)` and `setHeaders({...h})` calls leaves `Content-Type` equal and `getBody()` the same reference | 6.6, 1.1 |
| P4 falsy | For any b and v from `falsyBody`, `setBody(v)` after `setBody(b)` leaves `Content-Type` and the body unchanged | 6.7, 1.11 |

Each property uses `numRuns: 100` and no `seed` option, so the global `FC_SEED` hook applies (Requirement 6, criterion 9). `finalize()` output is compared on status, `Content-Type` and body only, because `x-exec-ms` and `Expires` depend on time.

### File D: `response-default-content-type-unit-tests.jest.mjs`

`Response.init()` takes effect once per process, so each `settings.contentType` value runs in its own child, following `generic-response-deprecation-427-tests.jest.mjs` (Requirement 6, criterion 10):

- `spawnSync(process.execPath, ["-e", script, PROJECT_ROOT, caseId], { encoding: "utf8", timeout: 30000 })`, no shell, no npm, no Jest. `jest.setTimeout(120000)`.
- The child is CommonJS. It reads `process.argv[1]` (root) and `process.argv[2]` (case id), builds every path with `path.join`, requires `src/lib/tools/index.js`, `DebugAndLog.class.js` and the three CommonJS test helpers, replaces `DebugAndLog.log`, `warn` and `error` with recorders, and prints one `RESULT:` line of JSON.

Case ids and settings, from a fixed table in the child:

| Case id | `settings.contentType` | Expected default format |
|---------|------------------------|-------------------------|
| `html` | `Response.CONTENT_TYPE.HTML` | HTML |
| `xml` | `Response.CONTENT_TYPE.XML` | XML |
| `rss` | `Response.CONTENT_TYPE.RSS` | RSS |
| `text` | `Response.CONTENT_TYPE.TEXT` | TEXT |
| `json` | `Response.CONTENT_TYPE.JSON` | JSON |
| `html-code` | `"HTML"` | HTML |
| `text-html` | `"text/html"` | JSON |
| `csv` | `Response.CONTENT_TYPE.CSV` | JSON |
| `undefined` | `undefined` (the key present) | JSON |
| `number` | `42` | JSON |
| `omitted` | key absent from `settings` | JSON |

Scenarios run in every child. Each reports status, `Content-Type`, body, and a `threw` message if it threw:

1. `new Response(req)`, `new Response(req, { statusCode: 404 })`, `new Response(req, null)`, `new Response(req, { body: null })`.
2. `reset()`, `reset(undefined)`, `reset(null)`, `reset({ statusCode: 404 })` on a response that held `{ a: 1 }`.
3. `reset({ statusCode: 404 }, Response.CONTENT_TYPE.JSON)` and `(…, Response.CONTENT_TYPE.TEXT)`; `reset({ statusCode: 200, headers: { "Content-Type": "text/plain" } })` and with `"application/json"`; `new Response(req, { body: { a: 1 } })` and `{ body: html }`.
4. `Response.getContentType()`, reported as `typeof` and `String()`.
5. The count of `warn` and `error` calls during scenarios 1 to 4.
6. `finalize()` of: an `Error` body; `setBody(404)` on `new Response(req, {}, JSON)`; `setBody({ k: 1n })`; an HTML body on a `Response` whose client request is a stub with a throwing `getFinalExecutionTime()`.
7. The templates of all five formats for 200 and 404, from `Response.getGenericResponses()`, as the oracle for expected headers and bodies.

Assertions per case (Requirement 6, criteria 11 to 13):

- Scenarios 1 and 2 match the template of the expected default format, with no throw. For HTML cases the `Content-Type` is also pinned to the literal `text/html; charset=utf-8`.
- Scenario 3 matches the argument, header or body format, not the default.
- Scenario 4 returns the configured value (`"undefined"` for `undefined`, `42` as a number).
- Scenario 5 is `0`.
- Scenario 6: the `Error` body gives `500` with the default format's template and `Content-Type`, sent as a string (the HTML 500 template for `html`); the other three give `404` or `500` with `application/json` and a JSON-stringified JSON template body, in every case.
- The `json` and `omitted` cases match the values recorded in "Pre-design measurements" for default settings, for every scenario that did not throw before (Requirement 2, criterion 9).

### Fail-before checks (Requirement 6, criterion 17)

The new files are written and run first against the unfixed `Response.class.js`. Expected failures, recorded in the task notes:

| Test | Fails on `43019bf` because |
|------|----------------------------|
| File A "ISSUE.md table" rows 1, 3, 4; "status and headers keep the type" | `Content-Type` becomes JSON (1.7) |
| File A "template-built responses" | `Content-Type` becomes JSON (1.8) |
| File A "application-set Content-Type" | `application/atom+xml` is replaced (1.9) |
| File A "after setBodyToNull()" | `Content-Type` becomes JSON (1.10) |
| File A "falsy setBody()" for `undefined`, `0`, `false` on HTML and `""` on JSON | `Content-Type` changes. `null` passes before (1.11) |
| File D `html` scenario 1 and 2 | JSON templates (2.1) |
| File D `csv`, `text-html`, `undefined`, `number` with `{ body: null }` | Throws `is not implemented` (2.5) |
| File D `reset()`, `reset(null)` | Throws `TypeError` (2.7) |
| File D scenario 6, except the `Error` body for non-JSON defaults | Passes before, as expected (Requirement 3) |

### Existing tests

No existing test file is edited (Requirement 4, criterion 8). After the change, `npm test -- test/response/` and the full `npm test` are run. A failing existing test stops the work and is reported to the user (Requirement 4, criterion 9). Tests expected to keep passing: `response-tests.jest.mjs:79-113` (JSON responses and `setHeaders()` replacement), `response-set-body-to-null-*`, and `response-template-content-type-*`, which set `Content-Type` after `setBody()` or use JSON bodies.

## Correctness properties

| # | Property | Requirements | Checked by |
|---|----------|--------------|------------|
| P1 | For any truthy body and status, `setBody()` and `setStatusCode()` commute, before and through `finalize()` | 1.13 | File C P1 |
| P2 | For any truthy body and `X-` headers, `setBody()` and `setHeaders()` commute | 1.1, 1.4 | File C P2 |
| P3 | A call that assigns no body and supplies no `Content-Type` leaves `Content-Type` and the body unchanged | 1.1, 1.7 to 1.10 | File C P3, File A |
| P4 | A falsy `setBody()` changes nothing | 1.11 | File C P4, File A |
| P5 | A call that assigns a body sets the same `Content-Type` as before the change | 1.2, 1.14 | File A, existing `response-tests.jest.mjs` |
| P6 | A body-less constructor or `reset()` call uses the default format, never throws because of the setting, and logs nothing about it | 2.1, 2.5 to 2.7 | File D |
| P7 | Under the JSON default, every body-less call produces the same output as before | 2.9 | File D `json`, `omitted` |
| P8 | The three JSON-serialized resets in `finalize()` produce JSON under every default | 3.1 to 3.3 | File D scenario 6 |

## Requirement coverage

| Requirement | Design section |
|-------------|----------------|
| 1 `set()` keeps the existing type | `set()`, Result matrix, Files A, B and C |
| 2 Default format for an absent body | `reset()`, `#defaultFormatContentType()`, File D |
| 3 `finalize()` JSON resets | `finalize()`, File D scenario 6 |
| 4 Unchanged surface | Overview, Types and exports, Error handling, File A "characterization", Existing tests |
| 5 Security | Security design, Documentation design |
| 6 Tests | Testing Strategy |
| 7 JSDoc and documentation | Documentation design, JSDoc |
| 8 CHANGELOG | CHANGELOG (final task) |
| 9 Validation | Testing Strategy, Files (the `git status` list), Types and exports (`npm run test:types`) |
