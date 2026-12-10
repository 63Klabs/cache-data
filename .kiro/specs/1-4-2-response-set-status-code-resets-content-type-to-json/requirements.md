# Requirements Document

## Introduction

`Response.set()` chooses the `Content-Type` of every call by inspecting `obj.body`, even when the call carries no body. `setStatusCode()` and `setHeaders()` pass `{ statusCode }` or `{ headers }`, `Response.inspectBodyContentType(undefined)` returns the JSON constant, and that result wins over the type of the body already on the response. A handler that sets an HTML or text body and then changes the status code or headers sends `application/json`, and `finalize()` wraps the body in a JSON array. The same path overwrites an application-set `Content-Type`, flips the header of a response built from a non-JSON template, flips it after `setBodyToNull()`, and lets `setBody("")` and the other falsy values change the header while the body stays (PLAN.md C1 to C12).

`reset()` and the constructor have a related defect. For an object without a body they select JSON, so `settings.contentType` is never used, although the JSDoc and `configuration-options.md` say it is the default (PLAN.md Section 5.1, F3). An explicit `body: null` does reach the setting, and throws when the setting is not a format that `getGenericResponses()` accepts.

This feature (1) makes `set()` take the content type from the body only when the call assigns the body; (2) makes `reset()` and the constructor use `settings.contentType` for an object without a body when it names one of the five formats, and JSON otherwise; (3) keeps the three `finalize()` paths that JSON-stringify a reset body on JSON templates; (4) adds tests, JSDoc and documentation; and (5) records the change in `CHANGELOG.md`. It adds, removes or renames no export, signature, type declaration, constant or template.

The change ships in v1.4.2, which is unreleased, as a PATCH, a documented exception to AGENTS.md section 2.2 (Decision 4). Decisions are recorded in [PLAN.md](PLAN.md). References such as (Decision 2) or (C7) point there. All decisions are locked. Decision 10 was added while this document was written. Not in scope (Decisions 5 and 9):

- `setHeaders()` replaces the header object by reference and adds `Content-Type` to the caller's object (X1).
- `setBody()` with a truthy value takes the `Content-Type` from that value and replaces an application-set `Content-Type` (X2).
- `set()` with a `null` or missing object throws `TypeError` (X3).
- A status change does not swap the template body (X4).
- Validation of `settings.contentType` in `Response.init()`, and control characters in a value passed to `set()`, `setHeaders()` or `addHeader()`.
- How the Atlantis starter applications order these calls (C13).

## Glossary

- **Response**: the `Response` class in `src/lib/tools/Response.class.js`, including its constructor and its static and instance methods. Requirements name it as the actor for every behavior of that file.
- **Implementation**, **Documentation**, **Changelog Entries** and **Final Task**: the code, docs, `CHANGELOG.md` entries and last task of `tasks.md` that this feature produces. **Test File** is any one of the new test files named in Requirement 6, and **Tests** are all of them.
- **Format**: one of `JSON`, `HTML`, `XML`, `RSS` and `TEXT`. Each has a **format code** (the same word) and a **constant** (`Response.CONTENT_TYPE[format]`).
- **Assigned body**: the `body` property of the object passed to `set()`, when it is truthy. `set()` assigns `obj.body` to the response only in that case (`if (obj?.body)`), and leaves the body unchanged for `null`, `undefined`, `""`, `0`, `false` and `NaN`.
- **Existing type**: the result of `this.inspectContentType()` at the start of `set()`, before any assignment: the `Content-Type` value of the response's current headers when that key exists, else `Response.inspectBodyContentType()` of the response's current body.
- **Absent body**: in `reset()` and the constructor, a first argument that is `null` or `undefined`, or whose `body` property is `null` or `undefined`.
- **Supplied header**: as defined in [1-4-2-response-generic-template-content-type-header-is-ignored](../1-4-2-response-generic-template-content-type-header-is-ignored/requirements.md): the `"Content-Type"` property of the `headers` object passed to the constructor or `reset()`, when it is a string with at least one non-whitespace character and no control character.
- **Recognized setting**: a `settings.contentType` value that equals a format code or a constant of one of the five formats. `"HTML"` and `"text/html; charset=utf-8"` are recognized. `"text/html"`, `"text/csv"`, `Response.CONTENT_TYPE.CSV`, `undefined` and a number are not.
- **Default format**: the format named by `settings.contentType` when it is a Recognized setting, else `JSON`.
- **Once-per-process rule**: `Response.init()` takes effect on the first call only, so a test of a `settings.contentType` value needs a fresh process or module registry for each value.

## Requirements

### Requirement 1: `set()` keeps the existing type when the call assigns no body (C1 to C12, Decisions 1 to 3)

**User Story:** As a developer who builds an HTML or text response, I want `setStatusCode()` and `setHeaders()` to leave the `Content-Type` alone, so that the result does not depend on the order of my calls.

#### Acceptance Criteria

1. WHEN `set()` is called with a `contentType` argument of `null` and the call has no Assigned body, THE Response SHALL set the `Content-Type` header to the first truthy value of: the `"Content-Type"` value of `obj.headers` when that key exists, the Existing type, and `settings.contentType`.
2. WHEN `set()` is called with a `contentType` argument of `null` and the call has an Assigned body, THE Response SHALL set the `Content-Type` header as before this change: the first truthy value of `Response.inspectContentType(obj)`, the Existing type, and `settings.contentType`.
3. WHEN `set()` is called with a non-null `contentType` argument, THE Response SHALL set the `Content-Type` header to that argument, as before this change.
4. THE Response SHALL read the Existing type before it assigns `statusCode`, `headers` or `body`, so that `setHeaders()` writes the `Content-Type` of the previous headers into the new header object when the new headers have no `"Content-Type"` key.
5. THE Response SHALL keep the assignment rules of `set()` unchanged: `statusCode`, `headers` and `body` are assigned only when truthy, `headers` is assigned by reference, and the `Content-Type` header is written on every call.
6. THE Response SHALL apply criteria 1 to 5 to `setStatusCode()`, `setHeaders()` and `setBody()`, which keep calling `set()` with one property.
7. WHEN a response has a string body and a `Content-Type` of `text/html; charset=utf-8` or `text/plain; charset=utf-8`, and `setStatusCode()` or `setHeaders()` is then called with no `"Content-Type"` in the headers, THE Response SHALL keep that `Content-Type`, and `finalize()` SHALL return the body string unchanged, not wrapped in an array.
8. WHEN a response was built by the constructor or `reset()` with a non-JSON format and no body was set afterwards, and `setStatusCode()` or `setHeaders()` is then called, THE Response SHALL keep the `Content-Type` of the built response.
9. WHEN a response carries a `Content-Type` set by `addHeader()`, and `setStatusCode()` or `setHeaders()` without a `"Content-Type"` key is then called, THE Response SHALL keep that `Content-Type` exactly as written.
10. WHEN `setBodyToNull()` has been called and `setStatusCode()` or `setHeaders()` is then called, THE Response SHALL keep the `Content-Type` that the response had before `setBodyToNull()`.
11. WHEN `setBody()` is called with `null`, `undefined`, `""`, `0` or `false`, THE Response SHALL leave both the body and the `Content-Type` unchanged.
12. WHEN `setHeaders()` is called with a `"Content-Type"` key whose value is truthy, THE Response SHALL set the `Content-Type` to that value, as before this change.
13. WHEN `setStatusCode()` is called before `setBody()`, THE Response SHALL produce the same status code, headers and body as when it is called after `setBody()` with the same arguments.
14. THE Response SHALL leave the output unchanged for every call sequence on a JSON response whose body is an object or array, including the sequences in `test/response/response-tests.jest.mjs`.

### Requirement 2: `reset()` and the constructor use the default format for an absent body (F3, Decisions 6 to 8)

**User Story:** As a developer who sets `settings.contentType` to HTML, I want a response built without a body to use the HTML templates, so that the setting does what its documentation says.

#### Acceptance Criteria

1. WHEN `reset()` or the constructor is called with a `contentType` argument of `null`, no Supplied header selects a format, and the body is an Absent body, THE Response SHALL use the templates of the Default format.
2. WHEN the `contentType` argument is `null`, no Supplied header selects a format, and the `body` property is neither `null` nor `undefined`, THE Response SHALL select the format from `Response.inspectBodyContentType(obj.body)`, as before this change. This includes `""`, `0` and `false`.
3. WHEN the `contentType` argument is not `null`, THE Response SHALL select the format from the argument, as before this change, including the error thrown for an argument that `getGenericResponses()` does not accept.
4. WHEN a Supplied header selects a format, THE Response SHALL use that format, as before this change.
5. IF `settings.contentType` is not a Recognized setting, THEN THE Response SHALL use the JSON templates for an Absent body and SHALL NOT throw. Before this change an explicit `body: null` threw for such a value.
6. THE Response SHALL NOT write a log entry because `settings.contentType` is not a Recognized setting.
7. WHEN `reset()` is called with no argument, `undefined` or `null`, or the constructor is called with `null` as the object, THE Response SHALL NOT throw, and SHALL produce status 200 with the headers and body of the 200 template of the Default format.
8. THE Response SHALL set the `Content-Type` of a response built under criterion 1 by the rule of the sibling spec: the Supplied header, else the template's `Content-Type`, else the constant of the selected format.
9. WHEN `settings.contentType` is `Response.CONTENT_TYPE.JSON`, the value set when `Response.init()` is not given one, THE Response SHALL produce the same status code, headers and body from `reset()` and the constructor as before this change for every argument that did not throw before.
10. THE Response SHALL keep the status code, header copy and body rules of `reset()` unchanged, including that a `null` template body clears the body and that a falsy supplied body keeps the previous body.
11. THE Response SHALL leave the static `Response.getContentType()` unchanged: it returns `settings.contentType` as configured, whether or not it is a Recognized setting.

### Requirement 3: `finalize()` keeps JSON for the resets it serializes as JSON (Decision 10)

**User Story:** As a developer whose default format is HTML, I want the 404 and 500 responses that `finalize()` builds and then stringifies as JSON to stay valid JSON, so that the body and the `Content-Type` agree.

#### Acceptance Criteria

1. WHEN `finalize()` finds the body `404` under a JSON `Content-Type` and resets the response to status 404, THE Response SHALL pass `Response.CONTENT_TYPE.JSON` as the `contentType` argument of that `reset()`.
2. WHEN `finalize()` catches an error while serializing the body, or in its header and logging block, and resets the response to status 500, THE Response SHALL pass `Response.CONTENT_TYPE.JSON` as the `contentType` argument of that `reset()`.
3. WHEN criterion 1 or 2 applies, THE Response SHALL return the same status code, `Content-Type` and body string as before this change.
4. WHEN `finalize()` finds an `Error` body, THE Response SHALL reset the response to status 500 with no `contentType` argument, so that Requirement 2 selects the Default format, and SHALL serialize the result by its `Content-Type` as before this change.
5. THE Response SHALL leave every other behavior of `finalize()` unchanged, including the `Content-Type` rule when the key is absent, the JSON media type rule, CORS headers, cache headers, `x-exec-ms`, the response log and the metrics flush.

### Requirement 4: Everything else is unchanged (Decisions 1, 5 and 8)

**User Story:** As an existing user, I want every other call on `Response` to behave as before, so that upgrading to v1.4.2 changes only the cases named in this document.

#### Acceptance Criteria

1. THE Response SHALL leave `Response.inspectContentType()`, `Response.inspectBodyContentType()`, `Response.inspectHeaderContentType()` and their instance forms unchanged. `Response.inspectBodyContentType(undefined)` still returns the JSON constant, and `Response.inspectBodyContentType(null)` still returns `null`.
2. THE Response SHALL leave `Response.init()`, `Response.getGenericResponses()`, `Response.CONTENT_TYPE`, `getContentType()`, `getContentTypeCode()`, `setBodyToNull()`, `addHeader()`, `addToJsonBody()` and `setMessage()` unchanged.
3. THE Implementation SHALL leave the generic response modules (`generic.response*.js`), `src/lib/tools/index.js`, `src/index.js` and `types/lib/tools/index.d.ts` unchanged. No export, signature or type is added or removed.
4. THE Implementation SHALL keep any new helper private to `Response.class.js`, as a `#` static member or an unexported function.
5. THE Response SHALL keep throwing `TypeError` from `set()` when the object is `null` or `undefined` (X3).
6. THE Response SHALL keep the control character rule of the sibling spec for Supplied and template headers in `reset()` and the constructor, and SHALL add no validation of a `Content-Type` value in `set()`.
7. THE Response SHALL NOT write a `Content-Type` value or a body to a log because of this change.
8. THE Implementation SHALL NOT modify an existing test file.
9. IF an existing test fails because of this change, THEN THE Implementation SHALL stop and report the failing test to the user, and SHALL NOT edit the test to pass.
10. THE Implementation SHALL NOT add, remove or update a dependency in `package.json` or `package-lock.json`.

### Requirement 5: Security considerations for the changed output (Section 4.1)

**User Story:** As a maintainer, I want the change to add no new way to inject headers or execute content, and I want users told what changes in what they send.

#### Acceptance Criteria

1. THE Response SHALL write to the `Content-Type` header only values that it wrote before this change for the same inputs, or the Existing type, or the constant or template header of the Default format.
2. THE Response SHALL NOT derive a `Content-Type` value from request data.
3. THE Documentation SHALL state that a string body is sent with the `Content-Type` its content implies, for example `text/html` for a body that contains `</html>`, so request data placed in an HTML body must be escaped by the application.

### Requirement 6: Tests (Decisions 1 to 3, 7, 8 and 10; AGENTS.md 2.3)

**User Story:** As a maintainer, I want tests that fail on the old behavior and pin the new rules, so that the call-order defect and the ignored default cannot return.

#### Acceptance Criteria

1. THE Test File `test/response/response-set-content-type-unit-tests.jest.mjs` (file A) SHALL use the default `settings.contentType` and SHALL assert Requirement 1, criteria 1 to 13, including the four rows of the ISSUE.md table, a template-built HTML and TEXT response, an `addHeader()` value of `application/atom+xml`, `setBodyToNull()` followed by `setStatusCode(204)` and by `setHeaders()`, `setBody()` with each value of criterion 11, `set({})`, and an existing `Content-Type` of `""`.
2. THE Test File A SHALL include characterization tests for Requirement 4, criteria 1 and 5.
3. THE Test File `test/response/response-set-content-type-integration-tests.jest.mjs` (file B) SHALL assert, through `finalize()`, the status code, `Content-Type` and body string for the four rows of the ISSUE.md table, for `setBodyToNull()` followed by `setStatusCode(204)`, and for a JSON object body followed by `setStatusCode()` and `setHeaders()`.
4. THE Test File `test/response/response-set-content-type-property-tests.jest.mjs` (file C) SHALL include a property that, for any Assigned body and any status code from 100 to 599, `setBody()` followed by `setStatusCode()` and the reverse order give the same status code, headers and body, and the same `finalize()` status code, `Content-Type` and body string.
5. THE Test File C SHALL include a property that, for any Assigned body and any header object whose keys are built as `X-` followed by characters from `[a-z0-9-]`, `setBody()` followed by `setHeaders()` and the reverse order give the same headers and body.
6. THE Test File C SHALL include a property that, for any response with an Assigned body or a `Content-Type` set by `addHeader()` from values built as `application/x-` followed by characters from `[a-z0-9.+-]`, any sequence of `setStatusCode()` and `setHeaders()` calls whose headers have no `"Content-Type"` key leaves the `Content-Type` and the body unchanged.
7. THE Test File C SHALL include a property that `setBody()` with any value of Requirement 1, criterion 11 leaves the `Content-Type` and the body unchanged.
8. THE Test File C SHALL build Assigned bodies so that every draw is truthy by construction: non-empty strings, strings containing `</html>`, `</rss>` or `<?xml`, plain objects, non-empty arrays and non-zero finite numbers. It SHALL NOT filter a generator by the predicate that the property asserts.
9. THE Test File C SHALL use a `numRuns` of at least 100 in each property and SHALL NOT pass a `seed` option to `fc.assert`.
10. THE Test File `test/response/response-default-content-type-unit-tests.jest.mjs` (file D) SHALL run each `settings.contentType` value in its own child process, started with `spawnSync(process.execPath, ["-e", script, PROJECT_ROOT])` with no shell, no npm and no Jest, a timeout of 30 seconds per child, and a test timeout of no more than 120 seconds, following `test/response/generic-response-deprecation-427-tests.jest.mjs`.
11. THE Test File D SHALL cover the values `Response.CONTENT_TYPE.HTML`, `XML`, `RSS`, `TEXT` and `JSON`, the code `"HTML"`, and the values `"text/html"`, `Response.CONTENT_TYPE.CSV`, `undefined` and a number, and the case where `Response.init()` is given no `contentType`.
12. THE Test File D SHALL assert, for each value, Requirement 2, criteria 1 to 9, including `new Response(req)`, `new Response(req, { statusCode: 404 })`, `new Response(req, null)`, `new Response(req, { body: null })`, `reset()`, `reset(null)`, `reset({ statusCode: 404 })`, a `contentType` argument and a selecting Supplied header that override the default, and a body that overrides the default.
13. THE Test File D SHALL assert Requirement 3 for an HTML default: an `Error` body gives a 500 in the HTML format, the body `404` under a JSON `Content-Type` gives a JSON 404, and a body that `JSON.stringify` cannot serialize gives a JSON 500.
14. THE Test File SHALL carry a header comment in the format of `test/response/response-set-body-to-null-unit-tests.jest.mjs` (purpose, setup, teardown, related tests).
15. THE Test File SHALL call `jest.restoreAllMocks()` in `afterEach` when it uses a spy.
16. THE Test Files A, B and C SHALL NOT start a child process, and no Test File SHALL call `npm test` or AWS.
17. WHEN the new tests run before the code change, THE Tests SHALL fail for at least one case of each of Requirement 1, criteria 7 to 10, Requirement 1, criterion 11 (`undefined`, `""`, `0` and `false`; `null` already passes), and Requirement 2, criteria 1, 5 and 7. Tests for Requirement 3 pass before the change, because the resets it covers already produce JSON.
18. WHEN the new tests run after the code change, THE Tests SHALL pass.

### Requirement 7: JSDoc and documentation (Section 6 "Documentation")

**User Story:** As a developer, I want the documentation to say which calls keep the `Content-Type` and what the default format does, so that I do not have to read the source.

#### Acceptance Criteria

1. THE JSDoc of `set()`, `setStatusCode()`, `setHeaders()` and `setBody()` SHALL state that a call without an Assigned body keeps the existing `Content-Type` unless its headers carry one, and that `setBody()` with a truthy value sets the `Content-Type` from that value.
2. THE JSDoc of the constructor and `reset()` SHALL state that a call without a body, a `contentType` argument or a selecting `Content-Type` header uses the format of `settings.contentType` when it is one of the five formats, and JSON otherwise, and SHALL replace the constructor text that says `setStatusCode()` and `setHeaders()` can set `Content-Type` again.
3. THE JSDoc of `reset()` SHALL state that `reset()` with no argument or `null` resets to the 200 template of the default format.
4. THE JSDoc of `finalize()` SHALL state that the 404 for the body `404` and the 500 built after a serialization or header error are JSON.
5. THE JSDoc of each method named in criteria 1 to 4 SHALL keep its `@param` names, `@returns`, `@example` and `@throws` tags in agreement with the implementation, and SHALL include an `@example` of `setBody()` with an HTML body followed by `setStatusCode(404)`.
6. THE Documentation `docs/01-advanced-implementation-for-web-service/response-management.md` SHALL replace the sentence that says the rule for `setBody()`, `setStatusCode()` and `setHeaders()` "is being decided in `1-4-2-response-set-status-code-resets-content-type-to-json`", and SHALL state which calls keep the `Content-Type` and that `addHeader('Content-Type', ...)` after `setBody()` keeps a custom type.
7. THE Documentation `response-management.md` SHALL replace the statement that a header that selects no format gives JSON when there is no body with one that names the default format.
8. THE Documentation `docs/01-advanced-implementation-for-web-service/configuration-options.md` SHALL describe `settings.contentType` as the format of a response built with no body, no `contentType` argument and no `Content-Type` header that names a format, list the five accepted values, and state that another value is ignored.
9. THE Documentation SHALL include the statement of Requirement 5, criterion 3.
10. THE Documentation SHALL change `docs/features/tools/README.md` only if it describes behavior that this feature changes.
11. THE Documentation examples SHALL follow `documentation-standards-markdown.md`, SHALL run as written, and SHALL contain no credentials, account identifiers or real host names.
12. THE documentation tests under `test/documentation/` and `node scripts/audit-documentation.mjs` SHALL pass.

### Requirement 8: CHANGELOG (Decision 4)

**User Story:** As a developer who upgrades, I want to know that status and header calls no longer switch my body to JSON and that the default format now applies, so that I can review handlers and clients that depended on the old output.

#### Acceptance Criteria

1. THE Final Task of `tasks.md` SHALL repeat the version lookup in `.kiro/steering/changelog-convention-package.md`.
2. IF the `## v1.4.2` heading of `CHANGELOG.md` carries a date, or `package.json` is no longer 1.4.2, THEN THE Final Task SHALL stop and ask the user.
3. THE Changelog Entries SHALL be two entries under `### Fixed` in `## v1.4.2 (unreleased)`, in the format `- **Title** - Description. [Spec: ...](...)`.
4. THE first Changelog Entry SHALL state that `setStatusCode()` and `setHeaders()` keep the `Content-Type` of an HTML, text, XML or RSS response, with the example of `setBody(html)` followed by `setStatusCode(404)`, and that `setBody()` with `null`, `undefined`, `""`, `0` or `false` no longer changes the `Content-Type`.
5. THE first Changelog Entry SHALL tell readers that affected handlers now send their body as the type it implies, that request data in an HTML body must be escaped, that clients that parsed the JSON array must be updated, and that the type and byte size in the `RESPONSE` log line change for those handlers.
6. THE second Changelog Entry SHALL state that a response built with no body uses `settings.contentType` when it names one of the five formats, that the default (JSON) is unaffected, that another value is ignored where an explicit `body: null` used to throw, that the 404 and 500 that `finalize()` builds for the body `404` and after an error stay JSON, and that `reset()` with no argument no longer throws.
7. THE Changelog Entries SHALL each state "Affects v1.1.6 through v1.4.1", per PLAN.md Section 6 "CHANGELOG".
8. THE Changelog Entries SHALL carry one sub-bullet stating that this ships as a PATCH and departs from AGENTS.md section 2.2, as the existing entries of this release do.
9. THE Changelog Entries SHALL each link `[Spec: 1-4-2-response-set-status-code-resets-content-type-to-json](.kiro/specs/1-4-2-response-set-status-code-resets-content-type-to-json/)` and SHALL NOT contain an `addresses [#N]` reference, because no GitHub issue exists.
10. THE Changelog Entries SHALL NOT claim that `setBody()` with a truthy value preserves a custom `Content-Type`.
11. THE Implementation SHALL leave every heading, dated section, intro text and existing entry of `CHANGELOG.md` unchanged.

### Requirement 9: Validation

**User Story:** As a maintainer, I want the full suite to pass before this change is committed, so that the npm publish pipeline is not blocked.

#### Acceptance Criteria

1. WHEN the change is complete, THE Implementation SHALL pass `npm test` with exit code 0.
2. WHEN the change is complete, THE Implementation SHALL pass `npm run test:types`.
3. WHEN a new test file is run alone with `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>`, THE Test File SHALL pass.
4. WHEN a test run ends, THE Implementation SHALL leave no Jest process and no child process started by a Test File running (`ps aux | grep -E "jest" | grep -v grep`).
5. WHEN the change is complete, THE Implementation SHALL show changes in `git status` only in `src/lib/tools/Response.class.js`, the four new test files, `docs/01-advanced-implementation-for-web-service/response-management.md`, `docs/01-advanced-implementation-for-web-service/configuration-options.md`, optionally `docs/features/tools/README.md`, `CHANGELOG.md` and this spec directory.

## Traceability

| Requirement | Plan decisions and findings |
|-------------|-----------------------------|
| 1 `set()` keeps the existing type | Decisions 1, 2 and 3, C1 to C12, I1 to I3 |
| 2 Default format for an absent body | Decisions 6, 7 and 8, F3, Section 5.1 |
| 3 `finalize()` JSON resets | Decision 10 |
| 4 Unchanged surface | Decisions 1, 5 and 8, X1 to X4 |
| 5 Security | Section 4.1 |
| 6 Tests | Decisions 1 to 3, 7, 8 and 10, Section 6 "Tests" |
| 7 JSDoc and documentation | Section 4.2 "Docs and typings", Section 6 "Documentation" |
| 8 CHANGELOG | Decision 4, Section 6 "CHANGELOG" |
| 9 Validation | Sections 4.2 and 8 |
| Not in scope | Decisions 5 and 9: X1 to X4, C13 |

<!-- spec-it-safe:reviewed v1
Requirements already hardened by Specification Hardening Engine, as hashes of their text.
A re-run hardens only requirements whose hash is missing here.
2df448d33534 d3cd0bacdf7f acc82e949c82 84ecf7d66ed3 fec8ecfa84ad 50edc870726e c30471fc1121 55cd84483ed4
07072206de36 3b71b420769b 28e9f45b3f1b b45761db5ad9 cf094e577065 7d28640644cb 261dc91735bd 88d9b3887c80
cd6067312a6a 4049ec4218ad c382efc04ba3 542d46337add 7fac0e5821d8 dc7a6237bd15 f8eb0f4cb308 7f67c9a7b6de
07863cafd5e4 c7223449c057 216be9de004b f03af0fa1440 f2d37abd2e57 5e3cc17855b3 b4576e21f4b2 229bc45d703a
5ee4805929c1 96a295f4d46b ce9d07cb4263 a7cb071f0fc5 1a3125be19b9 4aa61b053d72 95f44dd707e2 638a4321bcde
07fa698d6830 bd72205130ed f48fc190f4c2 83a19e6b2638 7a3aa2d3a318 7256eac142b6 e43791fd777d 392e7dddf68c
5e423b37f2a8 f81b21fe7d96 f241c23b52e5 91add04690de f17f1883e728 5543045234d3 9f8c3bd36048 33d914a1ff67
c704c873c3fe 9f65d19c934e
-->
