# Changelog

All notable changes to this project will be documented in this file.

> **Note:** This project is still in beta. While every effort is made to prevent breaking changes, they may still occur. If after upgrading to a new version you experience any issue, please report the issue and go back to a previous version until a fix is released.

To report an issue, or to see proposed and upcoming enhancements, check out [63Klabs/cache-data Issues](https://github.com/63Klabs/cache-data/issues) page on GitHub.

Report all vulnerabilities under the [Security menu](https://github.com/63Klabs/cache-data/security/advisories) in the Cache-Data GitHub repository.

## v1.4.3 (unreleased)

### Changed
- **Smaller npm package** - The published package now lists what it ships in the `files` field of `package.json` (`src/` and `types/`) instead of excluding files with `.npmignore`, which is removed. `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`, `TODO.md` and `eslint.config.js` are no longer in the package. `src/` and `types/` are unchanged, so code and type imports are not affected. The changelog is available in the [GitHub repository](https://github.com/63Klabs/cache-data/blob/main/CHANGELOG.md).


## v1.4.2 (2026-12-22)

### Security
- **`sanitize()` masks the whole secret value** - A value under a `key`, `secret` or `token` label, an `Authorization` value and a secret array element were masked only up to the first character outside `a-z 0-9 + _ : . - /`, and the rest was printed. Values starting with such a character, starting with `null`, `true` or `false`, or longer than 1,024 characters were printed too. They are now masked in full whatever characters they contain. Values made only of the old characters keep their output outside production. `DebugAndLog` output in production, or with no environment set, now shows no character of a matched value; `DEV` and `TEST` keep the last few characters. An input over 200,000 characters returns only the message and no longer carries `truncated_input`. A bare `label:value` pair inside a string is now padded with `*`. An `Authorization` value that ends in a backslash or holds `$` sequences no longer replaces the whole logged object with an error message. Affects v1.1.5 through v1.4.1. Logs written by those versions may hold such values; secrets containing punctuation are worth rotating where debug logging was on. [Spec: 1-4-2-sanitize-masks-only-part-of-a-secret-value](.kiro/specs/1-4-2-sanitize-masks-only-part-of-a-secret-value/)
  - `sanitize()` takes an optional `options` parameter with `shouldMaskAll`.
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.

- **`sanitize()` masks more credential labels** - Values under labels that contain `password`, `passwd`, `pwd`, `passphrase`, `credential`, `cookie`, `session` or `jwt` were printed in full. They are now masked like `key`, `secret` and `token`, as object keys, as `label=value` pairs in strings and as arrays, so `cookies` and `set-cookie` arrays are masked per element. Keys and pairs whose whole label is `pass`, `pin` or `otp` are masked too; names that only contain those words, such as `userPin`, are not. Every key whose name ends in `authorization`, such as `x-authorization` and `proxy-authorization`, is masked like `Authorization`: the scheme word stays and the rest is masked. An `Authorization` value with no scheme word is now masked whole, and an array such as `multiValueHeaders.Authorization` is masked per element. A key name that holds a `label=value` pair, such as `"token=id_key"`, no longer stops a label at the end of the name from masking the key's value. More values are masked in every environment, including some non-secret fields such as `cookieDomain` and `sessionTimeout`, so log queries that match those values need updating. Affects v1.0.18 through v1.4.1. Logs written by those versions may hold these values. [Spec: 1-4-2-sanitize-does-not-mask-common-credential-labels](.kiro/specs/1-4-2-sanitize-does-not-mask-common-credential-labels/) addresses [#274](https://github.com/63klabs/cache-data/issues/274)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.

- **`sanitize()` masks the user info of URLs** - A password in the user info of a URL, such as a database connection string or a URL with Basic credentials, was printed in full unless the key that held the URL contained a masked label. This includes the request URI that `ApiRequest` logs when a request fails. `sanitize()` now masks the user info of any `scheme://` URL in any string value, user name and password together, up to the last `@` before the host, in the same mode as a labelled secret. The scheme, host, port and path stay readable. URLs that a label rule already masks, such as a URL under a `tokenUrl` key or one whose user info holds `apikey:`, keep their output. More values are masked in every environment, including database user names in URLs, so log queries that match them need updating. Affects v1.0.18 through v1.4.1. Logs written by those versions may hold such passwords. [Spec: 1-4-2-sanitize-does-not-mask-the-password-in-a-url-s](.kiro/specs/1-4-2-sanitize-does-not-mask-the-password-in-a-url-s/) addresses [#277](https://github.com/63klabs/cache-data/issues/277)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.

- **`sanitize()` masks secrets inside JSON held in a string** - A labelled value inside a string value that holds a JSON object or array, such as an API Gateway `event.body`, an SQS record `body` or a cached response body that the package logs at debug level, was printed in full in every environment. `sanitize()` now parses such a string, masks it with the same rules and mode as a top-level object, up to 3 levels deep, and puts it back as a string. A body with nothing masked is unchanged. A body with something masked is written as compact JSON, so a log query or metric filter on its exact text may stop matching. A `label=value` pair inside such a body no longer hides the rest of the body. At most 1,000 such strings are parsed per call; later ones, JSON inside free text, base64 bodies and multipart bodies are not masked. Affects v1.0.18 through v1.4.1. [Spec: 1-4-2-sanitize-does-not-mask-a-secret-inside-a-json](.kiro/specs/1-4-2-sanitize-does-not-mask-a-secret-inside-a-json/) addresses [#273](https://github.com/63klabs/cache-data/issues/273)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
- **`DebugAndLog` sanitizes objects sent to the Powertools Logger** - When the Powertools Logger integration was active, `DebugAndLog` passed the logged object to the Powertools Logger without `sanitize()`, so a value under a masked label was written in full to the `details` property of the log entry, in every environment. `details` is now masked in the same mode as console output: no character of a matched value in production or with no environment set, and the last few characters in `DEV` and `TEST`. A string `details` becomes `{ value: ... }`, or the parsed and masked value when it holds JSON, and an `Error` object becomes `{}`, as console output already shows. Log queries or metric filters that match raw `details.*` values may stop matching. The message string is still not sanitized. Affects v1.3.15 through v1.4.1, only for applications that start the Powertools integration themselves, because the package does not start it on its own. From this release, the integration starts only when the function opts in. See `docs/features/tools/powertools-integration.md`. [Spec: 1-4-2-debugandlog-objects-bypass-sanitize-on-the](.kiro/specs/1-4-2-debugandlog-objects-bypass-sanitize-on-the/) addresses [#275](https://github.com/63klabs/cache-data/issues/275)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
- **`ApiRequest` no longer adds upstream response headers to X-Ray traces** - With direct X-Ray tracing on, `ApiRequest` copied every header of an upstream HTTP response into the `http` metadata and into the HTTP data of its request subsegment. Upstream headers can carry credentials or session values, so they were stored in the trace. `ApiRequest` no longer adds response headers to either object. The response status is kept, and the response that `ApiRequest.send()` returns to the application, headers included, is unchanged. Data that the AWS X-Ray SDK or the Powertools Tracer captures on its own is not changed by this release. Affects v1.1.4 through v1.4.1, only for applications that run with X-Ray tracing enabled. Upgrade, and review the retention and access of traces that those versions wrote. `docs/features/tools/api-request-xray.md` now states what `ApiRequest` writes to a trace and warns against putting credentials or personal data in `note` and `request_note`. [Spec: 1-4-2-apirequest-adds-unsanitized-upstream-response](.kiro/specs/1-4-2-apirequest-adds-unsanitized-upstream-response/) addresses [#279](https://github.com/63klabs/cache-data/issues/279)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
- **Referrer allow-list matches hostnames, and `Access-Control-Allow-Origin` is sent only for an accepted referrer** - With a `referrers` allow-list set, a referrer was accepted when its host ended with the characters of an entry, so an entry also admitted other domains whose names end the same way, and `Response.finalize()` sent `Access-Control-Allow-Origin` with the referrer's host whether or not it was accepted. A referrer is now accepted only when its hostname equals an entry or ends with `.` plus the entry, and `Access-Control-Allow-Origin` is sent only for an accepted referrer. Affects v1.2.2 through v1.4.1. If an entry was meant to admit other domains by suffix, such as `example.com` admitting `myexample.com`, list each domain. [Spec: 1-4-2-referrer-allow-list-uses-a-string-suffix-match-so](.kiro/specs/1-4-2-referrer-allow-list-uses-a-string-suffix-match-so/)
  - The referrer is read as a URL. Values without an `http` or `https` scheme, `Origin: null` and other unparseable values are rejected. Case is ignored, and so is the port, so any port on an accepted host is accepted.
  - A request with no `Referer` and no `Origin` is rejected (`isValid()` is `false`, status 401) while an allow-list is set. Before, the `ClientRequest` constructor threw.
  - `Access-Control-Allow-Origin` is built from the parsed host. It uses `http://` for accepted `localhost`, `*.localhost`, `127.0.0.0/8` and `[::1]` referrers. Other accepted `http` referrers stay valid but get no `Access-Control-Allow-Origin`. `Referrer-Policy` and `Vary: Origin` are still sent whenever an allow-list is set.
  - Entries that are not bare hostnames (with a scheme, path, port or `*.` prefix, or not a string) are ignored with a warning at `ClientRequest.init()`. Empty entries, which accepted every referrer, are dropped. Entries are trimmed and lowercased. A string `referrers` is read as a one-item list, and any other value that is not an array rejects every referrer, each with a warning.
  - `Cache.generateResponseForAPIGateway()` no longer sends `access-control-allow-origin: *` while an allow-list is set, and adds `Origin` to `vary`. Pass the request to keep CORS working: `cache.generateResponseForAPIGateway({ ifNoneMatch, ifModifiedSince, clientRequest })`. Without it the header is left out and a warning is logged once.
  - Entries with a leading dot (`.example.com`) still mean subdomains only, and a referrer failure still reports 401. Both are now documented.
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
### Fixed
- **Generic Response Generators documentation** - The "Generic Response Generators" section of the tools documentation showed `jsonGenericResponse(200, ...)` and the other four modules called as functions. They are objects with `response(statusCode)`, `response<code>` templates and a format helper. The section now shows the real API. Documentation only; no code behavior changed for this entry. [Spec: 1-4-2-generic-responses-for-unlisted-status-codes](.kiro/specs/1-4-2-generic-responses-for-unlisted-status-codes/)
- **`Response.init()` applies `xmlResponses` to the XML templates** - `Response.init()` merged `xmlResponses` into the HTML template slot instead of the XML slot. Custom XML templates were never used, and generic HTML responses came back with an XML `Content-Type` and XML bodies. Any `htmlResponses` passed in the same call were replaced. `xmlResponses` now applies to XML responses, and the HTML templates are no longer replaced. Affects v1.2.2 through v1.4.1. Applications that do not pass `xmlResponses` are not affected. If you pass `xmlResponses`, review any code or test that expected the old HTML or XML output. [Spec: 1-4-2-response-init-xmlresponses-overwrites-html-templates](.kiro/specs/1-4-2-response-init-xmlresponses-overwrites-html-templates/)
- **A template's `Content-Type` header is used, and a `Content-Type` header no longer throws** - A `Response` built from a template, by the constructor or `reset()`, replaced the template's `Content-Type` with the `Response.CONTENT_TYPE` value for the format, and a `Content-Type` in the constructor or `reset()` headers threw unless it was one of the five `CONTENT_TYPE` values. It now carries the supplied header, else the template header, else the format constant, and a header such as `text/html` or `application/atom+xml` is accepted and sent as written. `finalize()` serializes `+json` types and `application/json; charset=utf-8` as JSON, where it sent `[object Object]` for an object body, and `getContentTypeCode()` and the response log report `HTML` for `text/html` and `JSON` for a JSON media type. A `Content-Type` that contains a control character is ignored and logged once. Affects v1.2.2 through v1.4.1. If your template's `Content-Type` differs from the default for its format, review the header you now send. This includes an HTML template written as `text/html`, which now sends `text/html` where it used to send the constant `text/html; charset=utf-8`. [Spec: 1-4-2-response-generic-template-content-type-header-is-ignored](.kiro/specs/1-4-2-response-generic-template-content-type-header-is-ignored/)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
- **`setStatusCode()` and `setHeaders()` keep the `Content-Type` of an HTML, text, XML or RSS response** - `Response.setStatusCode()` and `Response.setHeaders()` sent the body through `set()`, which set `Content-Type` again from the headers alone and replaced an HTML, text, XML or RSS type with `application/json`. For example, `response.setBody("<html><body>Hello</body></html>")` followed by `response.setStatusCode(404)` sent `Content-Type: application/json` and the body `["<html><body>Hello</body></html>"]`, an HTML string wrapped in a JSON array. It now sends `Content-Type: text/html; charset=utf-8` and the body `<html><body>Hello</body></html>`. The same applies to a response built from a non-JSON template, to a `Content-Type` set with `addHeader()`, and to `setBodyToNull()` followed by `setStatusCode()`. `setBody()` with `null`, `undefined`, `""`, `0` or `false` no longer changes `Content-Type`. Affects v1.1.6 through v1.4.1. Handlers that call `setStatusCode()` or `setHeaders()` after setting a non-JSON body now send that body as the type it implies. Escape request data you place in an HTML body, and update any client that parsed the JSON array. The content type and byte size in the `RESPONSE` log line change for these handlers. [Spec: 1-4-2-response-set-status-code-resets-content-type-to-json](.kiro/specs/1-4-2-response-set-status-code-resets-content-type-to-json/)
- **`settings.contentType` is used for a response with no body** - A `Response` built with no body, by the constructor or by `reset()`, used the JSON templates whatever `settings.contentType` said in `Response.init()`. It now uses the templates of the configured format when the setting names one of the five formats (JSON, HTML, XML, RSS or text). The JSON default is unaffected. Any other value is ignored and JSON is used, where an explicit `body: null` used to throw. The 404 that `finalize()` builds for a body of `404` and the 500 it builds after a serialization or header error stay JSON, and the 500 for an `Error` body uses the default format. `reset()` with no argument no longer throws `TypeError`; it resets to status 200 and the 200 template of the default format. Affects v1.1.6 through v1.4.1. Applications that set `settings.contentType` to a value other than JSON should check the bodies they send when no body is set. [Spec: 1-4-2-response-set-status-code-resets-content-type-to-json](.kiro/specs/1-4-2-response-set-status-code-resets-content-type-to-json/)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
- **`sanitize()` return value documentation** - The JSDoc and the type declaration comment of `sanitize()` said it returns an object. It can also return a string, number, boolean or `null`: for a string that holds a JSON primitive, such as `"123"` or `"null"`, and for an object that serializes to one, such as a `Date`. The JSDoc, the type declaration comment and the tools documentation now list these results. The declared TypeScript return type stays `object`, and no output changed. Affects the documentation of v1.1.0 through v1.4.1. [Spec: 1-4-2-sanitize-parses-an-oversize-json-string-before](.kiro/specs/1-4-2-sanitize-parses-an-oversize-json-string-before/)
- **X-Ray warns when `aws-xray-sdk-core` cannot be loaded** - With `CACHE_DATA_AWS_X_RAY_ON` or `CacheData_AWSXRayOn` set to `true`, cache-data loads `aws-xray-sdk-core` from the function. When the package was not installed, or failed to start, tracing turned off with no message, so no S3, DynamoDB, SSM, Secrets Manager or HTTP subsegments were recorded. cache-data now writes one warning per cold start. For a missing package, the warning names the variable and the package and gives `npm install aws-xray-sdk-core`. For a package that fails to start, it gives the first line of the error. The function keeps loading and serving requests. Affects v1.2.10 through v1.4.1. Install `aws-xray-sdk-core` in the function, or provide it from a layer. [Spec: 1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray](.kiro/specs/1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray/) addresses [#289](https://github.com/63klabs/cache-data/issues/289)
  - On a function opted in to the Powertools integration without the Powertools Tracer, the Raw X-Ray provider is selected only when `aws-xray-sdk-core` loads. Otherwise the start-up line shows `tracer=none`, and AWS clients no longer log `RawXRayProvider.instrumentClient failed`. The start-up line is new in this release, so no released version is affected.
  - The X-Ray setup steps in `docs/lambda-optimization/README.md`, `docs/features/tools/api-request-xray.md`, `docs/features/tools/powertools-integration.md` and `docs/00-example-implementation/README.md` now include installing `aws-xray-sdk-core`.
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
- **No X-Ray error at cold start from `ApiRequest`** - With X-Ray on and `aws-xray-sdk-core` installed, loading `ApiRequest` asked the X-Ray SDK for the current segment before any trace existed. In Lambda the SDK logged `Missing AWS Lambda trace data for X-Ray` with a stack trace on every cold start. Outside Lambda it logged `Failed to get the current sub/segment from the context`. The call is removed. `ApiRequest` subsegments, annotations and metadata are unchanged. Affects v1.1.4 through v1.4.1. [Spec: 1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray](.kiro/specs/1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray/) addresses [#289](https://github.com/63klabs/cache-data/issues/289)
- **Powertools documentation and the v1.3.15 entry corrected** - The v1.3.15 entry and `docs/features/tools/powertools-integration.md` said that the Powertools integration was detected and started when the package loaded, once the Powertools packages were installed, and that `tools.PowertoolsInit.getState()` was exported. Neither was true in v1.3.15 through v1.4.1. The package never started the integration, and `tools.PowertoolsInit` did not exist. Functions with the packages or the Powertools layer installed ran without structured logging, Powertools subsegments or metrics. `docs/features/tools/powertools-integration.md` is rewritten for this release, in which the integration starts when the function opts in (see Added). It lists how to turn the integration on and off and where to find its logs, metrics and traces. Affects the documentation of v1.3.15 through v1.4.1. [Spec: 1-4-2-powertools-integration-never-starts-the-package](.kiro/specs/1-4-2-powertools-integration-never-starts-the-package/) addresses [#278](https://github.com/63klabs/cache-data/issues/278)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
- **Powertools Logger writes DEBUG and DIAG lines, an empty metrics flush writes no warning, and `flushMetrics()` is declared** - The package created its Powertools Logger with no level, so the Logger used its own level (`INFO` unless `POWERTOOLS_LOG_LEVEL` or `LOG_LEVEL` set another) and dropped `DebugAndLog.debug()` and `DebugAndLog.diag()` lines that `DebugAndLog` allowed. The Logger is now created with level `DEBUG`, so `DebugAndLog`'s level is the only filter. Lambda Advanced Logging Controls still apply. A metrics flush with no stored metrics, from `tools.flushMetrics()` or `Response.finalize()`, made Powertools write a `No application metrics to publish` warning. It now writes nothing. These two fixes affect v1.3.15 through v1.4.1, only for applications that started the integration themselves. `tools.flushMetrics()` had no TypeScript declaration, so every TypeScript user of v1.3.15 through v1.4.1 got a type error when calling it. It is now declared. [Spec: 1-4-2-powertools-integration-never-starts-the-package](.kiro/specs/1-4-2-powertools-integration-never-starts-the-package/) addresses [#278](https://github.com/63klabs/cache-data/issues/278)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
- **`ColdStart` metric is recorded once per on-demand execution environment** - With Powertools metrics on, `ColdStart` was recorded by the first endpoint request in the process, under `operation` `endpoint-request`. A function that never called an endpoint never recorded it, and a first endpoint request on a later invocation recorded it for a warm invocation. `ColdStart` is now recorded once, when the package loads in the Lambda Init phase, whatever the handler does, under `operation` `lambda-init`. Endpoint requests no longer record it. It is recorded only when `AWS_LAMBDA_INITIALIZATION_TYPE` is `on-demand`, so provisioned-concurrency and SnapStart environments, and runs outside Lambda, record none. Affects v1.3.15 through v1.4.1, only for applications that started the Powertools integration themselves. Those applications must repoint any dashboard or alarm on `ColdStart` from `operation` `endpoint-request` to `lambda-init`. [Spec: 1-4-2-powertools-metrics-coldstart-is-recorded-only-on](.kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on/) addresses [#283](https://github.com/63klabs/cache-data/issues/283)
  - The `ColdStart` series under `operation=endpoint-request` stops with this release. Endpoint latency and error metrics are unchanged.
- **A 256-character metrics namespace turns metrics off** - The namespace checks accepted 1 to 256 characters, but CloudWatch accepts at most 255, so a 256-character `POWERTOOLS_METRICS_NAMESPACE`, or service name when no namespace is set, wrote EMF lines whose metrics CloudWatch did not publish. Such a namespace now turns metrics off with the `Invalid namespace` warning, and the documented limit is 1 to 255 characters. Affects v1.3.15 through v1.4.1 only for applications that started the Powertools integration themselves. [Spec: 1-4-2-powertools-metrics-one-emf-document-is-written](.kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/) addresses [#282](https://github.com/63klabs/cache-data/issues/282)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
- **Powertools Tracer concurrent cache and endpoint subsegments have the correct parent** - On a function opted in to the Powertools integration with the Powertools Tracer, cache reads, cache writes and endpoint requests that ran at the same time could nest one operation's subsegment inside another's, attach AWS SDK and HTTP subsegments to the wrong operation, and leave a closed subsegment as the current segment. Each concurrent cache read, cache write and endpoint request now gets a subsegment under the segment that was current when it started, with its own AWS SDK and HTTP subsegments inside, and cache-data no longer changes the current segment. With the Raw X-Ray provider, AWS SDK and HTTP subsegments now appear inside `cache-read`, `cache-write` and `endpoint-request` rather than beside them. Affects v1.3.15 through v1.4.1, only for applications that started the Powertools integration themselves. [Spec: 1-4-2-powertools-tracer-concurrent-cache-and-endpoint](.kiro/specs/1-4-2-powertools-tracer-concurrent-cache-and-endpoint/) addresses [#281](https://github.com/63klabs/cache-data/issues/281)

### Added
- **Generic response templates for 201, 202, 204, 409, 422, 429 and 503** - `jsonGenericResponse`, `htmlGenericResponse`, `xmlGenericResponse`, `rssGenericResponse` and `textGenericResponse` now provide `response201`, `response202`, `response204`, `response409`, `response422`, `response429` and `response503`. A `Response` built or reset with one of these statuses and no body now carries "Created", "Accepted", "Conflict" and so on, where it used to carry "Internal Server Error". Applications that pass their own body see no change. [Spec: 1-4-2-generic-responses-for-unlisted-status-codes](.kiro/specs/1-4-2-generic-responses-for-unlisted-status-codes/) addresses [#252](https://github.com/63klabs/cache-data/issues/252)
  - `response204` has a `null` body in all five modules.
  - The `GenericResponseModule` type declares the new members.
- **`sanitize()` masks values under label names you add** - Two new environment variables add label names to the ones `sanitize()` masks. `CACHE_DATA_SANITIZE_LABELS` adds words matched anywhere in a label, as `key` is, and `CACHE_DATA_SANITIZE_EXACT_LABELS` adds words matched only as the whole label, as `pin` is. Each holds a comma-separated list of entries of 1 to 64 characters of `A-Z`, `a-z`, `0-9`, `_` and `-`, folded to lowercase, with at most 50 entries per variable. `sanitize()` reads them on every call, so they apply to direct calls, to `DebugAndLog` and to the Powertools Logger path. An invalid entry is dropped, the other entries apply, and one warning names the variable and the positions of the dropped entries without their text. With both variables unset, nothing changes. Set the same lists in every stage, because a list set only in production leaves other stages printing the last few characters of those values. [Spec: 1-4-2-sanitize-let-an-application-add-its-own-label](.kiro/specs/1-4-2-sanitize-let-an-application-add-its-own-label/) addresses [#276](https://github.com/63klabs/cache-data/issues/276)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
- **`AWS.INFO.AWSXRayLoaded`** - `true` when `aws-xray-sdk-core` loaded and X-Ray tracing is active, `false` otherwise. `AWSXRayOn` is unchanged and still reports whether an X-Ray variable requests tracing. So `AWSXRayOn: true` with `AWSXRayLoaded: false` means tracing was requested but the SDK did not load. [Spec: 1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray](.kiro/specs/1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray/) addresses [#289](https://github.com/63klabs/cache-data/issues/289)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
- **Powertools integration starts when the function opts in** - Set `CACHE_DATA_POWERTOOLS` to `true` to turn on every capability whose Powertools package is installed, or set `CACHE_DATA_POWERTOOLS_TRACER`, `CACHE_DATA_POWERTOOLS_LOGGER` or `CACHE_DATA_POWERTOOLS_METRICS` to `true` to turn on one capability. `CACHE_DATA_POWERTOOLS=false` turns everything off. The variables are read once, when the package loads. An opted-in function writes one start-up line per cold start, such as `[PowertoolsInit] tracer=powertools-tracer logger=on metrics=on`. Without one of these variables nothing changes: no Powertools package is loaded and nothing extra is written. Installing the packages or adding the Powertools layer does not opt a function in. [Spec: 1-4-2-powertools-integration-never-starts-the-package](.kiro/specs/1-4-2-powertools-integration-never-starts-the-package/) addresses [#278](https://github.com/63klabs/cache-data/issues/278)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
- **`tools.PowertoolsInit.getState()`** - Returns `{ tracer, logger, metrics }`, each `true` when that capability started. All three are `false` for a function that is not opted in. `tools.PowertoolsInit` is frozen and holds only `getState`. The TypeScript types declare it. [Spec: 1-4-2-powertools-integration-never-starts-the-package](.kiro/specs/1-4-2-powertools-integration-never-starts-the-package/) addresses [#278](https://github.com/63klabs/cache-data/issues/278)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
- **`DebugAndLog.addLambdaContext()`, and Lambda context from `ClientRequest`** - `DebugAndLog.addLambdaContext(context)` passes the Lambda context to the Powertools Logger, so log entries carry the function name, request ID and cold-start fields. `new ClientRequest(event, context)` now calls it, so handlers that use `ClientRequest` need no change. Handlers that do not use `ClientRequest` should call it at the start of every invocation, because Powertools keeps the last context it was given. It does nothing when the Powertools Logger is not active, ignores a `context` that is not an object, and never throws. [Spec: 1-4-2-powertools-integration-never-starts-the-package](.kiro/specs/1-4-2-powertools-integration-never-starts-the-package/) addresses [#278](https://github.com/63klabs/cache-data/issues/278)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.

### Changed
- **Statuses without a template use the template of their class** - `response(n)`, the `Response` constructor and `Response.reset()` used to return the `response500` template ("Internal Server Error") for any status code that had no template. They now use the template of the status class: 2xx uses `response200`, 4xx uses `response400` and 5xx uses `response500`. For example, 201 returned `{"message":"Internal Server Error"}` before this release and now returns `{"message":"Created"}` from its own template (see Added), and 410 now returns `{"message":"Bad Request"}` from `response400` where it returned `{"message":"Internal Server Error"}`. Values that are not a status code (`0`, `-1`, `999`, `"abc"`, `NaN`) still use `response500`. The object returned by `response(n)` is the template itself, so its `statusCode` is the template's (`response(410).statusCode` is `400`); a `Response` keeps the status code you gave it. Affects v1.2.2 through v1.4.1, every published release. Review any code or test that expects "Internal Server Error" for an unlisted 2xx or 4xx status. [Spec: 1-4-2-generic-responses-for-unlisted-status-codes](.kiro/specs/1-4-2-generic-responses-for-unlisted-status-codes/)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, which classes new exports as MINOR and changed default behavior as MAJOR.
- **1xx, 3xx and 205 return no body** - `response(n)` for 100 to 199, 205 and 300 to 399 returns the `response204` template, whose body is `null`, instead of the `response500` template with its "Internal Server Error" body. A `Response` with one of these statuses and no body of your own has a `null` body. Affects v1.2.2 through v1.4.1. Set a body yourself if your application sends one with a redirect. [Spec: 1-4-2-generic-responses-for-unlisted-status-codes](.kiro/specs/1-4-2-generic-responses-for-unlisted-status-codes/)
- **A custom `response500` no longer serves unlisted 2xx and 4xx statuses** - An application that supplies its own `response500` through `Response.init()` used to see it returned for every status without a template, including 2xx and 4xx. Unlisted 2xx and 4xx statuses now use `response200` and `response400`, and a custom `response200`, `response400` or `response500` serves the unlisted statuses of its class. Affects v1.2.2 through v1.4.1. Supply `response200` or `response400` if the application relied on its `response500` for these statuses. [Spec: 1-4-2-generic-responses-for-unlisted-status-codes](.kiro/specs/1-4-2-generic-responses-for-unlisted-status-codes/)
- **`reset()` clears the body for a template with a `null` body** - `Response.reset()` kept the previous body when the resolved template body was `null`. It now clears the body, so `reset({ statusCode: 204 })` on a response that held `{ a: 1 }` ends with a `null` body. A body passed to `reset()` is still used. [Spec: 1-4-2-generic-responses-for-unlisted-status-codes](.kiro/specs/1-4-2-generic-responses-for-unlisted-status-codes/)
- **XML and RSS render 2xx as success** - The XML and RSS generic responses rendered only 200 as `<hello>`, and every other status as `<error>`. They now render every 2xx status as `<hello>`, so `response201` and `response202` read `<hello>Created</hello>` and `<hello>Accepted</hello>`. The output for the statuses listed before this release is unchanged. [Spec: 1-4-2-generic-responses-for-unlisted-status-codes](.kiro/specs/1-4-2-generic-responses-for-unlisted-status-codes/)
- **`sanitize()` rejects a string longer than 200,000 characters before parsing it** - A string argument longer than 200,000 characters now returns `{ message: "Input exceeds maximum allowed length" }` without being parsed, so the time and memory spent on a rejected string no longer grow with its size. This includes a string passed to `DebugAndLog`. A JSON string longer than 200,000 characters whose compact form is 200,000 characters or fewer, such as pretty-printed JSON or JSON padded with whitespace or `\uXXXX` escapes, used to be masked and logged, and now returns the message. Strings of 200,000 characters or fewer and objects give the same result as before. Affects v1.1.5 through v1.4.1. To have such a body masked, pass the parsed object instead of the string. [Spec: 1-4-2-sanitize-parses-an-oversize-json-string-before](.kiro/specs/1-4-2-sanitize-parses-an-oversize-json-string-before/) addresses [#280](https://github.com/63klabs/cache-data/issues/280)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
- **An unset `CACHE_DATA_POWERTOOLS*` variable means off** - The documentation said that an unset variable meant auto-detect, so the integration would start when its packages were installed. That never took effect. From this release, unset means off, and a function must set a variable to opt in (see Added). Applications that required `PowertoolsInit` directly and called `initPowertools()` to start the integration themselves must now set `CACHE_DATA_POWERTOOLS=true` or a capability variable. Without one, `initPowertools()` starts nothing and returns all `false`. [Spec: 1-4-2-powertools-integration-never-starts-the-package](.kiro/specs/1-4-2-powertools-integration-never-starts-the-package/) addresses [#278](https://github.com/63klabs/cache-data/issues/278)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
- **Powertools metrics are written once per operation per flush** - With Powertools metrics on, every cache read, cache write and endpoint request wrote its own EMF log line, with the same `_aws` header each time. A function that calls `Response.finalize()` or `tools.flushMetrics()` now writes at most one EMF line per `operation` value per flush, from the first flush in each execution environment on, plus one more each time a metric reaches 100 values. Until that first flush, and in a handler that never flushes, each operation keeps its own line, so no metric is lost. With `AWS_LAMBDA_MAX_CONCURRENCY` set, as on Lambda Managed Instances, the output is unchanged. Metric names, dimensions and CloudWatch series are unchanged, and a batched data point carries the time of the flush. Only functions opted in to the Powertools integration with metrics on are affected. A tool that parses the EMF lines itself must accept an array of values for a metric. [Spec: 1-4-2-powertools-metrics-one-emf-document-is-written](.kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/) addresses [#282](https://github.com/63klabs/cache-data/issues/282)
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.

### Deprecated
- **`response427`** - 427 is not a registered HTTP status. Use `response429` ("Too Many Requests"). The `response427` template is kept through all of v1.x and will be removed no earlier than v2.0.0. `response()` logs one `warn` line per container the first time it resolves 427. [Spec: 1-4-2-generic-responses-for-unlisted-status-codes](.kiro/specs/1-4-2-generic-responses-for-unlisted-status-codes/)

### Dependencies
- **`aws-xray-sdk-core` `^3.3.0` as an optional peer dependency** - npm now shows the supported range, and installs nothing for a function that does not trace. 3.3.0 is the first release with `captureAWSv3Client`, which cache-data calls. [Spec: 1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray](.kiro/specs/1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray/) addresses [#289](https://github.com/63klabs/cache-data/issues/289)
  - A function with `aws-xray-sdk-core` 2.x installed must upgrade to 3.3.0 or later. With npm 11, installing this release beside 2.x fails with `ERESOLVE` (conflicting peer dependency). SDK 2.x also has no `captureAWSv3Client`, so those functions record no AWS SDK subsegments today.
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
- **`@aws-lambda-powertools/tracer` 2.36.0 to 2.37.0** - Development dependency. The optional peer dependency range stays `^2.0.0`, so functions with any 2.x Tracer installed are unaffected.

## v1.4.1 (2026-11-12)

### Security

- **Client IP can no longer be chosen by the client** — `getClientIp()`, `getProps().client.ip`, and the `RESPONSE` log line used the first `X-Forwarded-For` entry, which the client controls: CloudFront and API Gateway append to whatever the client sends. The IP now comes from `CloudFront-Viewer-Address`, then the `X-Forwarded-For` entry counted from the right by the number of trusted proxies (`CACHE_DATA_TRUSTED_PROXY_HOPS`), then `identity.sourceIp`. Affects v1.3.11 through v1.4.0. [Spec: 1-4-1-trusted-client-ip](.kiro/specs/1-4-1-trusted-client-ip/)
  - The default is `0`: the IP is `identity.sourceIp`, which is the client for an edge-optimized REST API with no CloudFront of your own, for a Regional REST API, and for your own CloudFront in front of a Regional REST API, and no topology lets a client choose it. With your own CloudFront in front of an edge-optimized REST API, set `CACHE_DATA_TRUSTED_PROXY_HOPS=3`; until then the logged IP is your distribution's edge address, not a forged one. [Spec: 1-4-1-docs-a-cache-data-trusted-proxy-hops-value-that](.kiro/specs/1-4-1-docs-a-cache-data-trusted-proxy-hops-value-that/) addresses [#253](https://github.com/63Klabs/cache-data/issues/253)
  - Requests that reach API Gateway without passing through your own CloudFront can still forge `X-Forwarded-For`. Restricting the API to CloudFront needs an origin-verify header checked by AWS WAF or an authorizer. See the ClientRequest documentation.
- **`queryKeys` logs keys only** — The `queryKeys` field of `getRequestLog()` and of the `RESPONSE` log line contained `key=value` pairs, although documented as keys only, so query values such as tokens or email addresses reached CloudWatch. It now lists the keys. Use `addQueryLog()` to log chosen values. [Spec: 1-4-1-trusted-client-ip](.kiro/specs/1-4-1-trusted-client-ip/)

### Added

- **`Response.setBodyToNull()`** — Sends a response with no body, such as a `202 Accepted` or `204 No Content`. `setBody(null)` cannot do this: `setBody()` ignores `null`, `undefined`, `''`, `0`, and `false`, so a new response always kept its template body (`{"message":"Success"}` for a 200). `setBodyToNull()` sets the body to `null` and `finalize()` returns `body: null`. Nothing else about `Response` changes. `finalize()` still adds `Cache-Control: max-age` to a bodiless 2xx response when `routeExpirationInSeconds` is above 0, so set `Cache-Control` yourself when the response must not be cached. [Spec: 1-4-1-response-setbody-null-is-ignored-so-a-response](.kiro/specs/1-4-1-response-setbody-null-is-ignored-so-a-response/) addresses [#252](https://github.com/63Klabs/cache-data/issues/252)
- **`CACHE_DATA_TRUSTED_PROXY_HOPS`** — The number of trusted proxies that append to `X-Forwarded-For` in front of the function. Defaults to `0`, which uses only `identity.sourceIp`; set `3` with your own CloudFront in front of an edge-optimized API. `CloudFront-Viewer-Address` is read only when the count is 2 or more. A count that is too high is not safe: a client that adds `X-Forwarded-For` entries can choose the selected entry, so set a count only when you know your chain. An invalid value logs one warning and uses `0`. [Spec: 1-4-1-trusted-client-ip](.kiro/specs/1-4-1-trusted-client-ip/), [Spec: 1-4-1-docs-a-cache-data-trusted-proxy-hops-value-that](.kiro/specs/1-4-1-docs-a-cache-data-trusted-proxy-hops-value-that/) addresses [#253](https://github.com/63Klabs/cache-data/issues/253)
- **CloudFront and API Gateway observations** — `docs/cloudfront-notes/README.md` records how API Gateway and CloudFront treat `X-Forwarded-For`, `CloudFront-Viewer-Address`, and `identity.sourceIp`, with the date of each observation and whether AWS documents it. It replaces the ClientRequest documentation's statement that the AWS managed `AllViewerExceptHostHeader` policy does not forward CloudFront headers: it forwarded `CloudFront-Viewer-Address` when measured. [Spec: 1-4-1-docs-a-cache-data-trusted-proxy-hops-value-that](.kiro/specs/1-4-1-docs-a-cache-data-trusted-proxy-hops-value-that/) addresses [#253](https://github.com/63Klabs/cache-data/issues/253)
- **Lambda proxy response body observations** — `docs/cloudfront-notes/lambda-proxy-response-body.md` records what API Gateway REST API does with a `null`, missing, or empty `body` and with `Cache-Control` and `Content-Type` on a bodiless 202 or 204, with the date of each observation and whether AWS documents it. [Spec: 1-4-1-response-setbody-null-is-ignored-so-a-response](.kiro/specs/1-4-1-response-setbody-null-is-ignored-so-a-response/) addresses [#252](https://github.com/63Klabs/cache-data/issues/252)
- **Debug-level client IP resolution line** — At debug level, one line per request reports the number of `X-Forwarded-For` entries, the hop count, and which source produced the IP. It contains no addresses. [Spec: 1-4-1-trusted-client-ip](.kiro/specs/1-4-1-trusted-client-ip/)
- **Ingress verification** — When `CACHE_DATA_INGRESS_SECRET_NAME` names a Secrets Manager secret, `ClientRequest` compares the `X-Atlantis-Origin-Secret` header that the Atlantis network template adds at CloudFront with the secret's current and previous values and reports `getProps().client.ingress` as `direct` (not configured), `cloudfront` (verified), or `unverified`. Rejection stays in your handler. A request that skips your distribution can no longer pass as one that went through it. [Spec: 1-4-1-clientrequest-report-whether-a-request-came](.kiro/specs/1-4-1-clientrequest-report-whether-a-request-came/) addresses [#254](https://github.com/63Klabs/cache-data/issues/254)
  - New `ClientRequest.isIngressVerified()` (true only for `cloudfront`) and `ClientRequest.prime()` (loads the secret; not needed if you call `CachedParameterSecrets.prime()`).
  - New `getProps().client.sourceIp`, the address API Gateway received. `client.ip` is unchanged.
  - New `CACHE_DATA_INGRESS_SECRET_REFRESH_SECONDS` (default `3600`, 60 to 86400). A header that matches neither value reloads the secret, at most once a minute per container, so a rotation heals itself.
  - Every unverified request writes one `INGRESS_UNVERIFIED` log line with a reason code. The `RESPONSE` line is unchanged.
  - Requires `secretsmanager:GetSecretValue` on the secret. Documentation: the ingress verification section of `docs/features/tools/README.md`, and observation O9 in `docs/cloudfront-notes/README.md`.

### Changed

- **Own CloudFront in front of an edge-optimized API logs the edge address until you set `CACHE_DATA_TRUSTED_PROXY_HOPS=3`** — With the default left unset, the logged IP for this deployment is your distribution's edge address rather than the viewer's. It is not a forged value. Set `CACHE_DATA_TRUSTED_PROXY_HOPS=3` to get the viewer address. [Spec: 1-4-1-trusted-client-ip](.kiro/specs/1-4-1-trusted-client-ip/)
- **Clients behind a corporate proxy are reported as the proxy's egress address** — A client whose corporate proxy adds its own `X-Forwarded-For` entry is now reported as the proxy's address, which is the address CloudFront saw. [Spec: 1-4-1-trusted-client-ip](.kiro/specs/1-4-1-trusted-client-ip/)
- **Invalid selected values fall through** — If the value chosen from a header is not a valid IP address, resolution moves on to the next source instead of returning it. Requests with malformed headers can now log a different address than before. [Spec: 1-4-1-trusted-client-ip](.kiro/specs/1-4-1-trusted-client-ip/)
- **Empty client IP is logged as `-`** — The `RESPONSE` log line wrote an empty field when the client IP was empty or missing. It now writes `-`. Dashboards or queries that match an empty field need updating. [Spec: 1-4-1-trusted-client-ip](.kiro/specs/1-4-1-trusted-client-ip/)

### Fixed

- **`RESPONSE` log fields can't add or shift fields** — Request-derived fields (client IP, user agent, origin, referrer, resource, query keys, route and query logs, API key) are now written with `|` and control characters removed. The user-agent clean-up previously removed nothing, so a value containing `|` could add or shift fields in the line. [Spec: 1-4-1-trusted-client-ip](.kiro/specs/1-4-1-trusted-client-ip/)
- **`Response` examples in the documentation** — The delete handler in the routing patterns documentation called `response.setBody(null)`, which sent the template body, and the `Response` sample in the tools documentation used methods that do not exist. Both now use methods that exist. [Spec: 1-4-1-response-setbody-null-is-ignored-so-a-response](.kiro/specs/1-4-1-response-setbody-null-is-ignored-so-a-response/) addresses [#252](https://github.com/63Klabs/cache-data/issues/252)

## v1.4.0 (2026-11-02)

This release is another milestone in Cache-Data's release history!

Node 20 is no longer supported (AWS already removed it from the Lambda runtime), cache-data is Node 26 compatible and is ready for GA in Lambda later this year (AWS does not yet recommend for production until GA), cache-data is now production dependency free (removed object-hash and moment-timezone for internal tooling), and AWS SDK clients (DynamoDB, S3, etc) are now lazy-loaded on first request rather than initialized during cold starts. (see impact report, very minimal, but as cache-data adds support for other SDKs this will be pivotal.)

### Added

- **Generator precondition audit** — `test/security/property/generator-precondition-audit-tests.jest.mjs` samples every fast-check arbitrary registered in the new `test/helpers/parameter-key-arbitraries.mjs` and asserts zero precondition violations, at a per-entry draw budget sized to each arbitrary's measured violation rate (200,000 baseline; 2,600,000 for the ARN entry). Deterministic by default, so it either always passes or always fails rather than becoming a randomly-timed release block. Includes a guard asserting the runtime premise the ARN generator rests on (no reserved key contains a digit). [Spec: 1-4-0-property-test-generator-preconditions](.kiro/specs/1-4-0-property-test-generator-preconditions/)
- **Manual property seed sweep workflow** — `.github/workflows/property-seed-sweep.yml` runs the suite across a configurable range of fast-check seeds. `workflow_dispatch` only, with no `schedule`, `push`, or `pull_request` trigger, so it cannot block a merge or a release.
- **`Cache.info()` reports `saltSource`** — `Cache.info()` now returns a `saltSource` field (`"sharedCacheId"`, `"AWS_LAMBDA_FUNCTION_NAME"`, or `"none"`) identifying which tier supplied the cache-key salt, for diagnosing shared-cache drift. The field is additive; no existing field is removed or renamed. [Spec: 1-4-0-cache-key-generation-docs](.kiro/specs/1-4-0-cache-key-generation-docs/) addresses [#235](https://github.com/63Klabs/cache-data/issues/235)
- **`Cache.info()` reports `tzDataVersion`** — The version of the IANA time zone data in the Node.js runtime (`process.versions.tz`), or `null` if the runtime doesn't report one. Interval boundaries follow these rules now that `moment-timezone` is gone. The field is additive and declared in the TypeScript types. [Spec: 1-4-0-fully-implement-timezone](.kiro/specs/1-4-0-fully-implement-timezone/)

### Fixed

- **`Cache.getBody(true)` no longer logs an `[ERROR]` for non-JSON content** — Calling `getBody(true)` (or `getResponse(true)`) on an HTML, RSS, XML, or plain-text body logged `[ERROR] Cache.getBody() parse error: Unexpected token '<' ...` with a stack trace, even though the original string was returned and nothing was thrown. Returning the original string is the documented behavior for content that isn't JSON, so the entry is now logged at debug level only. Return values are unchanged, and JSON bodies are still parsed.
- **Property-test generator preconditions** — Two fast-check generators in `test/security/parameter-key-safety-tests.jest.mjs` had preconditions weaker than the acceptance rule `ParameterKeySafety` applies, so each could emit a draw the implementation is specified to reject while the property asserted acceptance. Measured pre-fix rates over 4,000,000 draws each: ~1 in 49,383 for the `setGroupedSecret` round-trip generator (whole-string-only filter) and ~1 in 666,667 for the `Property A5` ARN generator (unfiltered secret-name portion). One instance of this defect class blocked the v1.3.17 release package build. [Spec: 1-4-0-property-test-generator-preconditions](.kiro/specs/1-4-0-property-test-generator-preconditions/)
  - Both generators now draw from shared arbitraries in `test/helpers/parameter-key-arbitraries.mjs`. The round-trip generator gates on the implementation's own `checkSecretName` — a precondition rather than a tautology, since the property asserts downstream assignment behavior. The ARN generator is safe by construction (every `/`-delimited segment carries a digit and no reserved key contains a digit), because that property asserts `isSafeSecretName` itself and filtering on it would make the property vacuous.
  - The `setGroupedSecretMap` round-trip generator, fixed by hand in v1.3.17, converged onto the same shared arbitrary, removing the drift risk of a hand-written mirror of the implementation's segment rule.
  - Six deterministic `setGroupedSecret` rejection cases added, covering both `dangerous-segment` and `prototype-segment` with exact reason strings — including the observed counterexamples `toString/p` and `+_8@/valueOf` — so those paths are exercised on every run rather than by rare random draw.
- **Unseeded test input** — Seven `Math.random()` call sites that selected or constructed test input across four property-test files were replaced with fast-check arbitraries, so a fixed seed now reproduces those inputs. The 9 remaining `Math.random()` call sites across 3 test files only build unique temp-file and temp-resource names (scratch script files, throwaway DynamoDB table and S3 bucket names) and influence no assertion.
- **`CacheableDataAccess.getData` no longer mutates the caller's `connection`** — Conditional-request headers (`if-none-match` / `if-modified-since`) are now prepared on an internal deep copy rather than on the object the caller passed in. This ends `id_hash` drift for callers that reuse a single `connection` reference across invocations, and removes an undocumented side effect in which the injected revalidation markers appeared on the caller's object. Callers that pass a fresh `connection` per request — including the documented `Connection.toObject()` path, which returns a new object on each call — see no change to their cache keys. This is hardening for the documented fresh-object path and a latent-bug fix for reused-reference callers. [Spec: 1-4-0-cache-key-generation-docs](.kiro/specs/1-4-0-cache-key-generation-docs/) addresses [#235](https://github.com/63Klabs/cache-data/issues/235)
- **Documentation: `tools.AWS`** — Corrected the `tools.AWS` section of the tools README (`AWS.dynamodb` → `AWS.dynamo`, an undefined variable in the S3 example, the SDK and Node.js version notes) and the `AWS` class JSDoc (AWS SDK v2 references and `sdk` member lists). [Spec: 1-4-0-convert-aws-to-lazy-accessors](.kiro/specs/1-4-0-convert-aws-to-lazy-accessors/)
- **Interval boundaries after a DST change** — The UTC offset was sampled once at `Cache.init()`, so an execution environment that stayed up across a DST change put boundaries an hour off: a 24-hour interval expired at 11:00 PM instead of midnight. Each calculation now uses the offset at the timestamp being rounded. A boundary calculated shortly before a change but falling after it is still off by the DST delta. [Spec: 1-4-0-fully-implement-timezone](.kiro/specs/1-4-0-fully-implement-timezone/)
- **`timeZoneForInterval` in in-memory-only mode** — In-memory-only mode ignored the setting and aligned intervals to UTC. It now honors it, so an invalid timezone also fails `Cache.init()` in that mode. [Spec: 1-4-0-fully-implement-timezone](.kiro/specs/1-4-0-fully-implement-timezone/)
- **Retrying `Cache.init()` after an invalid timezone** — The failed call left the cache half-initialized, so a corrected retry was ignored and the invalid name stayed in effect. The timezone is now validated before anything else is set. [Spec: 1-4-0-fully-implement-timezone](.kiro/specs/1-4-0-fully-implement-timezone/)
- **Time helpers with no timestamp** — `Cache.generateInternetFormattedDate(0)` threw `TypeError: Date.now(...).getTime is not a function`, as did `isExpired()` and `needsRefresh()` on a `Cache` instance with no stored data. `generateInternetFormattedDate(0)` now formats the current time, and the other two return `true`. `Cache.parseToSeconds()` returns 0 for unparsable input, as documented, instead of `NaN`. [Spec: 1-4-0-fully-implement-timezone](.kiro/specs/1-4-0-fully-implement-timezone/)
- **TypeScript: `Cache.info()` declares `saltSource`** — The field was returned at runtime but missing from the type. [Spec: 1-4-0-fully-implement-timezone](.kiro/specs/1-4-0-fully-implement-timezone/)
- **Documentation: timezone and interval expiration** — Corrected the JSDoc for the offset sign, the `parseToSeconds` examples, and which intervals align to local midnight. Added an interval-expiration section to the cache feature README, and `docs/technical/interval-expiration.md`. [Spec: 1-4-0-fully-implement-timezone](.kiro/specs/1-4-0-fully-implement-timezone/)

### Changed

- **Single `FC_SEED` seeding mechanism** — Suite-wide fast-check seeding now comes from one `FC_SEED` environment variable via `test/setup/fast-check-seed.mjs`, registered in `jest.config.mjs` under `setupFilesAfterEnv`. It reaches every `fc.assert` that omits a `seed` option. With `FC_SEED` unset, seeding behavior is unchanged; a non-integer value fails the run loudly rather than falling back to random. Replay a counterexample with `FC_SEED=<seed> npm test -- <test file>`.
  - The 69 per-call-site `seed: process.env.FC_SEED ? parseInt(process.env.FC_SEED) : undefined` options across 12 files were removed, because an explicit `seed: undefined` overrides `fc.configureGlobal` and restores random seeding.
- **Property-testing guardrails** — `.kiro/steering/test-execution-monitoring.md` extended with the generator precondition rule, the gate-predicate vs predicate-under-test distinction, and the `FC_SEED` / `FC_AUDIT_DRAWS` documentation.
- **Cache-key hashing always uses the built-in hasher** — `Cache.generateIdHash()` now always computes hashes through the internal `DataHasher` class (via `tools.hashThisData`); the external `object-hash` library is no longer used on any code path. The hashing logic moved into a dedicated internal `DataHasher` class (`src/lib/utils/DataHasher.class.js`) with `tools.hashThisData` reduced to a thin wrapper, so the public `tools.hashThisData` signature and export are unchanged. [Spec: 1-4-0-fully-implement-hashThisData](.kiro/specs/1-4-0-fully-implement-hashThisData/)
- **Array element order is now significant in hashing (behavior change)** — Hashing now distinguishes array element order: `['apple', 'orange']` and `['orange', 'apple']` produce different hashes. Object property order remains insignificant at every nesting depth (`{a: 1, b: 2}` and `{b: 2, a: 1}` still hash identically). Both previous hashing paths ignored array order; this change corrects that deliberately. [Spec: 1-4-0-fully-implement-hashThisData](.kiro/specs/1-4-0-fully-implement-hashThisData/)
- **AWS SDK clients are created on first use** — `tools.AWS.dynamo`, `tools.AWS.s3`, and `tools.AWS.ssm` now load their AWS SDK package and construct their client the first time each accessor is read, as `tools.AWS.secrets` already did, instead of when the package is required. Accessor shapes are unchanged. [Spec: 1-4-0-convert-aws-to-lazy-accessors](.kiro/specs/1-4-0-convert-aws-to-lazy-accessors/)
  - Functions that use only some of these services, or none, load less at import. For services in use, the work moves to the first read, which in Lambda can move it from the init phase into the first invocation. To keep it in the init phase, for example with provisioned concurrency, read the accessor at module scope.
  - A missing AWS SDK package now fails only when its accessor is first read, with the original `require()` error, instead of failing `require("@63klabs/cache-data")`.
  - The S3 client is now constructed with `{ region: AWS.REGION }`, like DynamoDB and SSM. Where `AWS_REGION` is unset (never in Lambda), S3 now uses `us-east-1` instead of a region from the shared config file.
  - The region is read when the first client is constructed rather than at import, so the missing-`AWS_REGION` warning appears then, and only if an AWS accessor is used.
  - Each client is instrumented by the tracing provider that is active when it is first read.
  - With X-Ray enabled, `tools.AWSXRay` is still initialized at import, now even if a tracing provider is already active.
  - On Node.js < 18 the package now stops at the existing Node.js 22 version check instead of throwing "AWS SDK v2 is no longer supported"; the AWS accessors still throw that error if `AWS.classes.js` is loaded directly.
  - **Benchmark** — Measured against the eager implementation with the spec's benchmark script. Each figure is the median of 20 runs, each in a fresh Node.js process (Node.js v24.15.0, linux x64), timing the package load plus the listed accessor reads. An A/A run on identical code agreed within 0.6 ms. Full results: [benchmark/RESULTS.md](.kiro/specs/1-4-0-convert-aws-to-lazy-accessors/benchmark/RESULTS.md)
    - Load the package without reading an accessor: 77.4 ms → 21.2 ms (-56 ms, -73%)
    - Load the package and read `tools.AWS.ssm`: 77.8 ms → 58.3 ms (-20 ms, -25%)
    - Load the package and read `dynamo`, `s3`, and `ssm`: 76.9 ms → 80.3 ms (+3.4 ms; +1.6 ms in a 40-run repeat)
    - Summary: functions that use none or only some of these services load faster. Functions that use all three do the same work, about 58 ms of it now at the first accessor reads instead of at `require()`, so their total stays within a few milliseconds of before. These are local measurements, not Lambda cold starts.
- **Documentation: cache-key generation corrected** — The "Cache Key Generation" section of the cache feature README now lists all three hash inputs (`data`, `connection` minus its `options`, and the full `cachePolicy` including behavioral fields), the two-tier salt, and value-type and `undefined`-key sensitivity; adds a "Shared cache pitfalls" callout and a shared-cache drift troubleshooting walkthrough; reconciles stale `CACHE_DATA_USE_TOOLS_HASH_METHOD` references in the example-implementation docs; and removes a duplicate `idHashAlgorithm` options-table row. Adds `docs/technical/cache-key-hashing.md` documenting the `DataHasher` mechanism, and aligns the `Cache.generateIdHash` / `Cache.getIdHash` and `Connection` JSDoc with the corrected README. [Spec: 1-4-0-cache-key-generation-docs](.kiro/specs/1-4-0-cache-key-generation-docs/) addresses [#235](https://github.com/63Klabs/cache-data/issues/235)
- **Hard runtime floor raised to Node.js 22** — The hard version floor in `src/lib/tools/vars.js` now refuses to run on any Node.js major below 22; Node.js 20 and 21 processes exit with a clear message directing an upgrade to Node.js 22 or later, instead of warning. The advisory floor (`package.json` `engines.node`) and README minimums were already `>=22.0.0` and are unchanged. [Spec: 1-4-0-remove-node-20-support](.kiro/specs/1-4-0-remove-node-20-support/)
- **Interval expiration uses the Node.js runtime's time zone support** — UTC offsets now come from the built-in `Intl.DateTimeFormat`, through an internal `TimeUtils` class (`src/lib/utils/TimeUtils.class.js`), instead of `moment-timezone`. Public `Cache` methods keep their names and signatures. [Spec: 1-4-0-fully-implement-timezone](.kiro/specs/1-4-0-fully-implement-timezone/)
  - DST rules come from the runtime's tz data instead of the copy bundled with `moment-timezone`, so they update with Node.js. When this was written, Node.js 22.23.2 and 24.15.0 (tzdata 2026a) differed from `moment-timezone` 0.6.5 (2026e) for 11 zones from September or November 2026, and Node.js 26.10.0 (2026c) for 4.
  - `timeZoneForInterval` values that are `undefined`, `null`, empty, or whitespace-only now fall through to `CACHE_DATA_TIME_ZONE_FOR_INTERVAL`, then `Etc/UTC`, instead of throwing. `timeZoneForInterval: process.env.CACHE_DATA_TIME_ZONE_FOR_INTERVAL` now works when the variable is unset. Names are trimmed, and fixed offsets such as `+05:30` are accepted.
  - An invalid timezone makes `Cache.init()` throw `Invalid timezone "<name>". Expected an IANA time zone name such as "America/Chicago" or "Etc/UTC".` instead of a `TypeError`, adding `from CACHE_DATA_TIME_ZONE_FOR_INTERVAL` when the variable supplied the name. A non-string value throws `Invalid timezone of type <type>. ...` instead of `timeZoneForInterval must be a non-empty string`.
  - `Cache.info().offsetInMinutes` is the offset when `info()` is called rather than at init. Before `Cache.init()`, the timezone reports as `Etc/UTC` rather than `UTC`.

### Deprecated

- **`useToolsHash` parameter and `CACHE_DATA_USE_TOOLS_HASH` environment variable** — The experimental hashing switch (`Cache.init({ useToolsHash })`, the `CACHE_DATA_USE_TOOLS_HASH` environment variable, and `CACHE_DATA_USE_TOOLS_HASH_METHOD`) is no longer consulted. Passing the parameter or setting the environment variables is silently ignored (no-op, no error), because hashing now always uses the built-in hasher. The TypeScript `useToolsHash?` property is retained in the type definitions and marked `@deprecated` to avoid a compile-time break for existing callers; it is slated for removal in a future major version. [Spec: 1-4-0-fully-implement-hashThisData](.kiro/specs/1-4-0-fully-implement-hashThisData/)

### Removed

- **`object-hash` dependency** — The `object-hash` package has been removed from `dependencies`; it is no longer required at runtime. [Spec: 1-4-0-fully-implement-hashThisData](.kiro/specs/1-4-0-fully-implement-hashThisData/)
- **Node.js 20 support and CI testing** — Node.js 20 is no longer supported or tested. It was removed from the CI test matrix (`.github/workflows/test.yml`), and its deprecation-registry entry was set inactive (retained for audit history). [Spec: 1-4-0-remove-node-20-support](.kiro/specs/1-4-0-remove-node-20-support/)
- **`moment-timezone` dependency** — `moment-timezone`, and `moment` with it, is no longer installed, and the package has no runtime dependencies. Measured locally, loading them took about 12 ms per cold process and 8.4 MB in `node_modules`. [Spec: 1-4-0-fully-implement-timezone](.kiro/specs/1-4-0-fully-implement-timezone/)

### Dependencies

Production dependencies are no longer necessary.

- Removed `object-hash` (was `^3.0.0`) now that cache-key hashing uses the built-in `DataHasher`.
- Removed `moment-timezone` now that cache-data's `time-utils` uses built in Node timezone information. (Was only used for setting time zone on init.)

### Upgrade Notes

- **One-time cache invalidation on upgrade** — Because the new `DataHasher` output differs from the previous `object-hash` output (regardless of array ordering), cache-key hashes change on upgrade. Existing cache entries will miss once and then repopulate from origin. No action is required; the cache self-heals after the first request per key. [Spec: 1-4-0-fully-implement-hashThisData](.kiro/specs/1-4-0-fully-implement-hashThisData/)

## v1.3.17 (2026-10-02)

### Added

- **Node.js 26 support** — The package is now verified against Node.js 26 and Node 26 is added to the CI test matrix. Node.js 26 is currently available on AWS Lambda as a public preview runtime (no SLA), so it is added to CI as a non-blocking (`continue-on-error`) leg and is not yet the default example runtime. The example CloudFormation templates continue to target `nodejs24.x`. [Spec: 1-3-17-node-26-support](.kiro/specs/1-3-17-node-26-support/)

### Deprecated

- **Node.js 20** — Node.js 20 reached end-of-life on 2026-04-30 and is no longer tested by @63klabs/cache-data. It remains fully functional in this release and is not removed; a deprecation notice is logged at most once per process when the running Node.js major version is 20, advising an upgrade to Node.js 22 or later. Node 20 is deprecated with no fixed sunset date. Removal is deferred to a future v1.4.0 release, gated on AWS Lambda's `nodejs26.x` runtime reaching general availability. [Spec: 1-3-17-node-26-support](.kiro/specs/1-3-17-node-26-support/)

### Changed

- **Minimum Node.js version guidance reconciled** — `engines.node` and the README "Requirements" section now state a single, consistent minimum of Node.js 22 (`>=22.0.0`). This is advisory per npm's default behavior and does not cause `npm install` to fail on Node 20. The hard version floor in `src/lib/tools/vars.js` now enforces a minimum of Node.js 20 with an updated message (Node 20 still runs and only warns).

### Notes

- **Node.js 26 verification** — Running the full Jest suite on Node.js 26 confirmed the static-analysis conclusion that `src/` contains no deprecated-API usage removed in the Node 26 semver-major line; no source changes were required for Node 26 compatibility.
- **Changelog convention follow-up** — The `changelog-convention` steering document describes a CloudFormation-specific "24-month support period" sunset format for deprecations. That format is aimed at CloudFormation template releases and does not clearly apply to npm package runtime deprecations, so this entry uses the project's plain "deprecated, no fixed sunset date" format (matching the v1.3.16 `AppConfig._initParameters()` precedent). Reviewing that stray CloudFormation 24-month-sunset reference for npm applicability is tracked as a Phase 2 / v1.4.0 follow-up and is not resolved in this spec.

## v1.3.16 (2026-09-03)

### Added

- **SSM Parameter Store and Secrets Manager SDK Transport** — `CachedSsmParameter` and `CachedSecret` now fall back to the AWS SDK automatically when the `AWS-Parameters-and-Secrets-Lambda-Extension` layer is unavailable. Transport is selected once per container: if `AWS_SESSION_TOKEN` is absent the SDK is used immediately; otherwise the extension is tried and a `ECONNREFUSED` transparently falls back to SDK. No application code changes required to benefit. [Spec: 1-3-16-fully-implement-ssm-parameter-store-and-secrets-manager-sdk](.kiro/specs/1-3-16-fully-implement-ssm-parameter-store-and-secrets-manager-sdk/)
  - **Action required for consumers removing the layer**: Add `ssm:GetParameters`, `ssm:GetParametersByPath`, `secretsmanager:GetSecretValue`, and `kms:Decrypt` to your Lambda execution role. See [docs/features/ssm-secrets-sdk-transport.md](docs/features/ssm-secrets-sdk-transport.md).

- **Secrets Manager in the configuration path** — `AppConfig.init()` now accepts an `options.secrets` array (`{ group, names, parseJson? }`). Secrets are retrieved in parallel with other initialization, and the resolved store is accessible via `AppConfig.secrets()` after `AppConfig.promise()` settles.

- **`AppConfig.parameters()` and `AppConfig.secrets()` accessors** — Synchronous accessors returning `null` until `AppConfig.promise()` settles, then the resolved stores. Follow the same pattern as `settings()` and `connections()`.

- **`CachedParameterSecrets.init()`** — Accepts `{ ssmParameters, secrets }` groupings (same shape as `AppConfig.init()`), constructs and registers `CachedSsmParameter` / `CachedSecret` instances, seeds discovered values to avoid redundant retrieval, and returns a promise suitable for `AppConfig.add()`.

- **`CachedParameterSecrets.info()`** — Returns a diagnostic snapshot of availability state, transport, hostname, port, and registered entries. Never includes parameter or secret values.

- **`CachedParameterSecrets.clear()`** — Resets the registry. Primarily a test seam for isolating tests.

- **`AWS.secrets` accessor** — Lazy Secrets Manager client accessor following the same shape as `AWS.ssm`. The SDK package is loaded on first access; if absent, `AWS.secrets.available` is false rather than throwing.

- **Recursive path retrieval** — `ssmParameters` entries now accept `recursive: true` to retrieve parameters from nested hierarchies. Defaults to false. See [docs/features/ssm-secrets-sdk-transport.md](docs/features/ssm-secrets-sdk-transport.md) for the transitive-access security note.

### Fixed

- **Path pagination truncation (silent data loss)** — `GetParametersByPath` has a hard ceiling of 10 results per call. The previous implementation did not follow `NextToken`, so any application with more than 10 parameters under a configured path silently received only the first 10 with no error or warning. The loader now follows `NextToken` until exhausted and sets `MaxResults: 10` explicitly on every call.

- **Name batching limit** — `GetParameters` rejects with a `ValidationException` when more than 10 names are requested. The previous implementation sent all names in a single call. The loader now partitions names into chunks of 10 and issues parallel calls.

- **Prototype-reachable key leakage (CWE-471, expanded)** — The 1.3.10 guard checked only `__proto__`, `constructor`, and `prototype`. The `in` operator also resolves to inherited properties (`toString`, `valueOf`, `hasOwnProperty`, etc.), causing parameter values to be written onto process-global built-in function objects and silently disappear from `Object.keys(store)`. All `Object.prototype` own-property names are now blocked via a secondary denylist in addition to the allowlist.

- **Path mismatch `TypeError`** — A configured path without a trailing slash caused `parameters.find()` to return `undefined`, throwing `TypeError: Cannot read properties of undefined (reading 'group')` and rejecting `AppConfig.promise()`. Paths are now normalised to a trailing slash before use, and unmatched parameters warn-and-skip rather than throwing.

- **Secrets Manager: unsafe secret names silently corrupted results** — A secret whose name matched a dangerous key (`__proto__`, `constructor`, `prototype`) or any inherited `Object.prototype` member (e.g. `toString`, `hasOwnProperty`) previously caused the value to be silently discarded, or in some cases corrupted the internal object holding retrieved secrets so that other values became unreadable or a native method stopped working. Loading a secret with such a name now throws a clear, diagnosable error at initialization instead of failing silently. [Spec: 1-3-16-fix-ssm-param-security](.kiro/specs/1-3-16-fix-ssm-param-security/)
- **Secrets Manager: invalid secret configuration now rejected before any API call** — An unsafe secret name or group is now detected and rejected before any Secrets Manager request is issued, avoiding a wasted call for a configuration that could never have succeeded.
- **`normalizePath` performance** — Path normalization no longer uses a regular expression pattern that could take polynomially longer to evaluate on certain crafted inputs, removing a potential denial-of-service vector during initialization.

Behavior for every secret name that worked correctly before is unchanged, including multi-segment names (e.g. `myapp/db/credentials`) and full ARNs.

### Changed

- **`AppConfig.promise()` no longer rejects on `ssmParameters` failure** — Previously the `ssmParameters` init block was the only option that allowed a rejection to escape into `AppConfig.promise()`. It now matches the error-containment pattern of `settings`, `connections`, `validations`, and `responses`. If SSM retrieval fails, `promise()` still resolves (the registered promise resolves `false`) and `AppConfig.parameters()` returns `null`.

### Deprecated

- **`AppConfig._initParameters()`**, **`AppConfig._getParameters()`**, **`AppConfig._getParametersFromStore()`** — These three internal methods remain fully functional and now include all the pagination, batching, and key-safety fixes. They are deprecated in favour of `AppConfig.init({ ssmParameters })` with `AppConfig.parameters()`. A deprecation notice is logged at most once per process when any of them is called.

## v1.3.15 (2026-06-11)

### Added

- **AWS Lambda Powertools Integration** — Transparent backend enhancement providing structured JSON logging, enhanced X-Ray tracing with custom subsegments, and CloudWatch EMF metrics when Powertools packages are installed. All capabilities are opt-in via optional peer dependencies and auto-detected at module load time. Existing users are completely unaffected unless they install Powertools packages. [Spec: 1-3-15-powertools-integration](.kiro/specs/1-3-15-powertools-integration/) addresses [#228](https://github.com/63Klabs/cache-data/issues/228)
  - **Tracer**: TracingProvider abstraction with PowertoolsTracerProvider, RawXRayProvider, and NoOpTracingProvider. Powertools Tracer takes precedence over raw X-Ray when both are available, preventing double-instrumentation. Custom subsegments for cache-read, cache-write, and endpoint-request operations.
  - **Logger**: LoggerBridge delegates DebugAndLog output to Powertools Logger for structured JSON with Lambda context enrichment and X-Ray trace ID correlation. Level mapping preserves existing filtering semantics.
  - **Metrics**: MetricsHelper emits CloudWatch EMF metrics for CacheHit, CacheMiss, ReadLatency, WriteLatency, EndpointLatency, EndpointError, and ColdStart with operation dimensions. Auto-flushed via Response.finalize().
  - **Configuration**: Environment variables `CACHE_DATA_POWERTOOLS`, `CACHE_DATA_POWERTOOLS_TRACER`, `CACHE_DATA_POWERTOOLS_LOGGER`, `CACHE_DATA_POWERTOOLS_METRICS` for granular control. Master switch disables all; individual flags disable specific capabilities.
  - **Exported**: `tools.flushMetrics()` for manual metrics flush in handlers not using Response.finalize(). `tools.PowertoolsInit.getState()` for programmatic capability querying.

### Dependencies

- Added @aws-lambda-powertools/tracer ^2.0.0 as optional peerDependency
- Added @aws-lambda-powertools/logger ^2.0.0 as optional peerDependency
- Added @aws-lambda-powertools/metrics ^2.0.0 as optional peerDependency
- Added all three Powertools packages to devDependencies for testing

## v1.3.14 (2026-05-16)

### Added

- **Force Refresh Option** - Added `forceRefresh` option in `connection.options` to bypass cache expiration and always fetch from origin. Sends conditional headers (ETag, If-Modified-Since) for bandwidth efficiency, falls back to stale cache on origin failure, and sets status to `"original:cache-update-forced"` after successful forced update. [Spec: 1-3-14-force-refresh-option](.kiro/specs/1-3-14-force-refresh-option/) from [Feature Request: Force Refresh Option for CacheableDataAccess.getData() #227](https://github.com/63Klabs/cache-data/issues/227)
- **Shared Cache Identifier** - Added `sharedCacheId` parameter to `Cache.init()` that allows multiple Lambda functions to share cached data by overriding the default per-function salt used in cache key hash generation. Supports configuration via parameter or `CACHE_SHARED_ID` environment variable with priority chain resolution. [Spec: 1-3-14-shared-cache-identifier](.kiro/specs/1-3-14-shared-cache-identifier/) from [Feature Request: Shared Cache Identifier for Cross-Function Cache Sharing #226](https://github.com/63Klabs/cache-data/issues/226)
- **In-Memory Only Cache Mode** - Added `inMemoryOnly` option to `Cache.init()` that allows the entire cache system to operate without DynamoDB, S3, or encryption infrastructure. When enabled, the existing InMemoryCache (L0 layer) becomes the sole storage mechanism. Supports configuration via parameter or `CACHE_IN_MEMORY_ONLY` environment variable. Useful for heartbeat services, development environments, and lightweight applications that don't need persistent caching. [Spec: 1-3-14-in-memory-only-cache-mode](.kiro/specs/1-3-14-in-memory-only-cache-mode/) from [Feature Request: In-Memory Only Cache Mode #224](https://github.com/63Klabs/cache-data/issues/224)
- **TypeScript Type Definitions** - Added hand-written `.d.ts` declaration files providing IntelliSense support (autocomplete, parameter hints, return types, hover documentation) for all public APIs without converting the source to TypeScript. Declaration files ship with the package via the `types` field in `package.json`. [Spec: 1-3-14-typescript-type-definitions](.kiro/specs/1-3-14-typescript-type-definitions/)
  - Tools module: all 18 public classes, 4 utility functions, 4 version variables, 5 generic response modules
  - Cache module: Cache, CacheableDataAccess, TestHarness classes and related interfaces
  - Endpoint module: send, get, getDataDirectFromURI functions and EndpointResponse interface
  - Shared interfaces: ConnectionObject, CacheProfileObject, CacheDataFormat, AppConfigInitOptions
  - Deprecated exports annotated with `@deprecated` JSDoc tags
  - AppConfig declared as extensible (supports `class Config extends AppConfig`)

### Fixed

- **Connection class dropping `pagination` and `retry` properties** - `Connection._init()` now stores `pagination` and `retry` configuration objects, and `toObject()` includes them in its output. Previously these properties were silently ignored, causing `ApiRequest` to always default to `{ enabled: false }` for both pagination and retry when configured at the connection level. [Spec: 1-3-14-connection-drops-pagination-retry](.kiro/specs/1-3-14-connection-drops-pagination-retry/) from [Connection class drops pagination and retry properties — ApiRequest never receives them #229](https://github.com/63Klabs/cache-data/issues/229)

### Dependencies

- Added typescript ^6.0.3 as devDependency (not shipped with package)

## v1.3.13 (2026-05-04)

### Added

- **ClientRequest: getMethod() accessor** - Added `getMethod()` instance method that returns the HTTP method in uppercase, providing a direct alternative to `getProps().method`. The `method` property in `#props` is now normalized to uppercase during construction regardless of how the API Gateway event provides it. [Spec: 1-3-13-add-getmethod-to-clientrequest](.kiro/specs/1-3-13-add-getmethod-to-clientrequest/)

## v1.3.12 (2026-05-03)

### Fixed

- **Response: finalize() overwriting application-set Cache-Control and Expires headers** - `finalize()` now preserves `Cache-Control` and `Expires` headers set via `addHeader()` instead of unconditionally replacing them with config defaults. Default behavior unchanged when headers are not pre-set. [Spec: 1-3-12-fix-cache-response-headers](.kiro/specs/1-3-12-fix-cache-response-headers/) addresses [#223](https://github.com/63Klabs/cache-data/issues/223)
- **Connections.info() throwing on unresolved CachedParameterSecret values** - `CachedParameterSecret.toString()` and `toJSON()` now return a `[Pending: <name>]` placeholder string when the cached value has not yet been resolved, instead of throwing via `sync_getValue()`. This fixes `AppConfig.init()` failing with `debug: true` when connections use `CachedSsmParameter` or `CachedSecret` instances for authentication credentials. The `sync_getValue()` throw contract is unchanged. [Spec: 1-3-12-connections-info-cached-ssm-param-error](.kiro/specs/1-3-12-connections-info-cached-ssm-param-error/) addresses [#225](https://github.com/63Klabs/cache-data/issues/225)

## v1.3.11 (2026-04-09)

### Fixed

- **ClientRequest / RequestInfo: X-Forwarded-For and User-Agent header priority** - When API Gateway is behind CloudFront (or any reverse proxy), `getClientIp()` and `getClientUserAgent()` now return the original client values from the `x-forwarded-for` and `user-agent` headers instead of CloudFront's identity values. Falls back to `identity.sourceIp` and `identity.userAgent` when headers are absent. [Spec: 1-3-11-client-request-update-forwarded-for](.kiro/specs/1-3-11-client-request-update-forwarded-for/)

## v1.3.10 (2026-03-15)

### Fixes

- **Security Fixes** in tests and SSM Parameter Store legacy access [Spec: 1-3-10-security-fixes-for-tests](.kiro/specs/1-3-10-security-fixes-for-tests/)
- **GitHub Workflow fix** for testing matrix. Node24 was failing while Node 20, 22 were passing [Spec: 1-3-10-github-workflow-test-fix](.kiro/specs/1-3-10-github-workflow-test-fix/)

### Changes

- **Complete Mocha to Jest Test Migration** [Spec: 1-3-10-test-migration-phase-6](.kiro/specs/1-3-10-test-migration-phase-6/)
  - Migrated all 38 remaining Mocha test files to Jest, completing the full test suite migration
  - Jest is now the sole test framework for the project
  - All tests use the `.jest.mjs` file extension
  - Updated `npm test` to run Jest directly
  - Updated all module-specific test scripts (`test:cache`, `test:config`, `test:endpoint`) to use Jest
  - Updated CI/CD configuration to run Jest only
  - Updated documentation (README, CONTRIBUTING, AGENTS, steering documents) to reflect Jest-only testing
- **ApiRequest** and **CachedSsmParameter** renaming to conform to naming conventions:
  - `APIRequest` has been renamed to `ApiRequest`.
  - `APIRequest` is now aliased to `ApiRequest` and will still work. 
  - `CachedSSMParameter` has been renamed to `CachedSsmParameter`.
  - `CachedSSMParameter` is now aliased to `CachedSsmParameter` and will still work. 
  - While there is no timeframe to deprecate and remove the old naming, it will happen with a future **major** version update.
  - New code should use the new conventions. Old code should be updated.
- **tools.endpoint.get()** deprecated in favor of **tools.endpoint.send()**
  - `tools.endpoint.send()` removes any confusion about it accepting more than just `GET` requests and that it will send immediately when called.
- **Optimized Generic Response** for easier maintenance

### Added

- **Enhanced Invalid Request Messaging**
- **New Response Formatting to ApiRequest**


### Removed

- **Mocha, Chai, and Sinon Dependencies** [Spec: 1-3-10-test-migration-phase-6](.kiro/specs/1-3-10-test-migration-phase-6/)
  - Removed `mocha` from devDependencies
  - Removed `chai` from devDependencies
  - Removed `sinon` from devDependencies
  - Removed `chai-http` from devDependencies
  - Removed all legacy Mocha test files (`*-tests.mjs`)
  - Removed `test:all` script (no longer needed with single test framework)


## v1.3.9 (2026-03-09)

### Added
- **Body Parameter Validation for ClientRequest** [Spec: 1-3-9-body-validation-and-header-format-fix](.kiro/specs/1-3-9-body-validation-and-header-format-fix/)
  - **Body Parameter Validation**: ClientRequest now validates body parameters using the same validation framework as path, query, header, and cookie parameters
    - Automatic JSON parsing with error handling for request bodies
    - Support for both API Gateway v1 and v2 formats
    - Validation using existing ValidationMatcher and ValidationExecutor classes
    - Body validation integrated into validation chain after cookie validation
    - `getBodyParameters()` method now returns validated body parameters
  - **Header Key Conversion Utility**: New static method `convertHeaderKeyToCamelCase(headerKey)` helps developers determine correct validation rule keys
    - Converts HTTP header names from kebab-case to camelCase (e.g., `content-type` → `contentType`)
    - Handles multiple hyphens and uppercase input correctly
    - Documented with examples of common HTTP headers
  - **Enhanced Documentation**: Comprehensive JSDoc documentation for header key conversion behavior
    - Header key conversion reference table showing HTTP headers and their camelCase equivalents
    - Detailed explanation of conversion algorithm and why it's necessary
    - Examples showing validation configuration with converted header keys
    - Complete body validation examples with error handling
  - **Backwards Compatible**: All new features are opt-in and maintain full backwards compatibility
    - Existing code continues to work without modification
    - Body validation only activates when configured
    - No changes to existing validation behavior for other parameter types
  - **Comprehensive Testing**: 8 property-based tests and extensive unit/integration tests validate correctness properties
    - Body validation round-trip property
    - Validation failure propagation
    - JSON parsing precondition
    - Header key conversion correctness
    - Backwards compatibility preservation
    - Common validation pattern support
    - Multi-parameter validation interface

### Security
- **Fixed npm security vulnerabilities in serialize-javascript dependency** [Spec: 1-3-9-npm-security-vulnerabilities-fix](.kiro/specs/1-3-9-npm-security-vulnerabilities-fix/)
  - Fixed 2 high severity vulnerabilities in serialize-javascript (RCE via RegExp.flags and Date.prototype.toISOString)
  - Added npm override for serialize-javascript >=7.0.3 to force secure version
  - No breaking changes to public APIs
  - All existing tests pass

### Added
- **Enhanced Validation System for ClientRequest** [Spec: 1-3-9-improve-validations-object](.kiro/specs/1-3-9-improve-validations-object/)
  - **Route-Specific Validations**: Define different validation rules for the same parameter name in different routes (e.g., `id` in `/product/{id}` vs `/employee/{id}`)
  - **Method-Specific Validations**: Define different validation rules based on HTTP method (e.g., stricter validation for `POST` than `GET`)
  - **Method-and-Route Validations**: Most precise control with validation rules for specific method-route combinations (e.g., `POST:join/{id}`)
  - **Multi-Parameter Validations**: Validate multiple parameters together to enforce cross-parameter constraints
  - **Clear Priority Order**: Four-tier priority system (method-and-route > route-only > method-only > global)
  - **Backwards Compatible**: Existing global parameter validations continue to work without any code changes
  - **Performance Optimized**: Pattern normalization caching and early exit optimization for minimal overhead
  - **Comprehensive Testing**: 15 correctness properties validated through property-based testing

### Enhancement
- **AppConfig Async Initialization Optimization** [Spec: 1-3-9-appconfig-async-init-optimization](.kiro/specs/1-3-9-appconfig-async-init-optimization/)
  - **Parallel Initialization**: All AppConfig.init() operations now execute asynchronously in parallel, improving Lambda cold start performance by 10-20%
  - **Backwards Compatible**: No API changes - existing code continues to work without modifications
  - **Optimized Operations**: Settings, connections, validations, responses, and SSM parameters all initialize concurrently
  - **Error Resilient**: Individual initialization failures don't block other operations
  - **Transparent**: Debug logging and error handling work identically to previous implementation
  - **Performance**: Cold start time reduced from 62-212ms to 50-200ms (sequential to parallel execution)

## v1.3.8 (2026-03-02)

### Security
- **Updated the way dependencies are listed reduce npm Security Vulnerabilities** [Spec: 1-3-8-npm-security-vulnerabilities-fix](.kiro/specs/1-3-8-npm-security-vulnerabilities-fix/)
  - Fixed 1 low, 20 high, and 1 critical severity vulnerabilities in development dependencies
  - Updated devDependencies to specific secure versions:
    - `@aws-sdk/client-dynamodb`, `@aws-sdk/client-s3`, `@aws-sdk/client-ssm`, `@aws-sdk/lib-dynamodb`: Updated from `3.x` to `^3.995.0`
    - `mocha`: Updated from `^11.x` to `^11.7.5`
    - `chai`: Updated from `^6.x` to `^6.2.2`
    - `chai-http`: Updated from `^5.x` to `^5.1.2`
    - `sinon`: Updated from `^21.x` to `^21.0.1`
    - `fast-check`: Updated from `^4.x` to `^4.5.3`
  - Added npm overrides for transitive dependencies:
    - `diff`: `>=8.0.3` (fixes low severity DoS vulnerability)
    - `minimatch`: `>=10.2.2` (fixes high severity ReDoS vulnerability)
    - `glob`: `>=13.0.6` (fixes transitive vulnerabilities)
  - No breaking changes to public APIs
  - All existing tests pass
  - Production dependencies remain secure (0 vulnerabilities)

### Added
- **ApiRequest Pagination, Retry, and X-Ray Enhancements** [Spec: 1-3-8-api-request-pagination-retries-xray](.kiro/specs/1-3-8-api-request-pagination-retries-xray/) addresses [#171](https://github.com/63Klabs/cache-data/issues/171), [#172](https://github.com/63Klabs/cache-data/issues/172), [#173](https://github.com/63Klabs/cache-data/issues/173)
  - **Automatic Pagination**: ApiRequest now supports automatic pagination for APIs that return paginated results
    - Configurable pagination labels for different API response structures
    - Batch processing for concurrent page requests
    - Support for both offset-based and token-based pagination
    - Automatic result combination into single response
    - Pagination metadata in response (total pages, total items, incomplete status)
  - **Automatic Retry Logic**: ApiRequest now includes built-in retry functionality for transient failures
    - Configurable retry attempts (default: 1 retry after initial attempt)
    - Automatic retry on network errors, empty responses, parse errors, and 5xx status codes
    - Optional retry on 4xx status codes (disabled by default)
    - Retry metadata in response (attempts made, final attempt number)
  - **Enhanced X-Ray Subsegments**: Improved AWS X-Ray tracing for better observability
    - Unique subsegment names for each request using timestamps
    - Retry and pagination metadata included in X-Ray traces
    - Separate subsegments for each paginated request
    - Detailed annotations and metadata for debugging
  - **Response Metadata**: New optional metadata field in responses
    - Retry information (occurred, attempts, final attempt)
    - Pagination information (occurred, total pages, total items, incomplete status)
    - Only present when retries or pagination occur
  - **Backwards Compatibility Maintained**: All new features are opt-in via configuration
    - Existing code continues to work without modification
    - No breaking changes to public API
    - Default behavior unchanged when new features not configured
  - See documentation: [Pagination Guide](docs/features/tools/api-request-pagination.md), [Retry Guide](docs/features/tools/api-request-retry.md), [X-Ray Guide](docs/features/tools/api-request-xray.md)
- **tools.AppConfig** replaces `tools._ConfigSuperClass` and receives an `.init()` to simplify initialization
  - Updated documentation to reflect how `Config` can be implemented to extend `tools._ConfigSuperClass`
  - Instead of separate `Response.init()`, `ClientRequest.init()` and `Connections.init()` a single `AppConfig.init()` can be used within the `Config.init()`

### Enhancement

- **Expanded Generic Responses** - Additional responses for status codes
  - Added responses for 408, 418, and 427
  - Ensured all generic responses have the same statuses
- **Revised Documentation** - Clarified and revised documentation
  - Reviewed all code examples
  - Reviewed implementation instructions

## v1.3.7 (2026-02-06)

### Fixed
- **Cache DAO Undefined Header Bug** [Spec: 1-3-7-cache-dao-fix](.kiro/specs/1-3-7-cache-dao-fix/) - Fixed production bug where undefined values were passed to HTTP headers, causing request failures with "Invalid value 'undefined' for header" errors
  - Cache.getHeader() now normalizes undefined to null for consistent behavior
  - Added defensive validation at header assignment points in CacheableDataAccess.getData()
  - Added Cache._isValidHeaderValue() helper method for header validation
  - **Most likely cause:** The move from over-use of JSON Stringify/parse cycles in favor of cloning in v1.3.6. JSON stringify/parse removed undefined values from objects, covering an underlying issue that is now fixed.

### Added
- **Jest Testing Framework** [Spec: 1-3-7-cache-dao-fix](.kiro/specs/1-3-7-cache-dao-fix/) - Set up Jest alongside Mocha for better AWS integration testing
  - Configured Jest with ES module support
  - Added npm scripts: `test:jest`, `test:all`, `test:cache:jest`
  - Jest tests use `*.jest.mjs` pattern to avoid conflicts with Mocha tests

## v1.3.6 (2025-02-02)

### Enhancement

- Added in-memory cache option for `Cache`. Even though concurrent functions will not be able to make use of another function's in memory cache, it will improve response time and lessen calls to DynamoDb.
- Documentation has been enhanced and expanded
- Added override for `"fast-xml-parser": ">=5.3.4"` to ensure no vulnerabilities during `npm install`.
- Reduced internal use of JSON.parse() and JSON.stringify() to improve speed (1-2x improvement)
- New `Config.getConnCacheProfile("myConnection", "myProfile")` method to get both `conn` and `cacheProfile` in one line rather than 3
- New `Config.getConn("myConnection")` to get the connection object directly in one line rather than 2

```js
// OLD: Config.getConnection('name') object in 2 lines:
const connection = Config.getConnection('myConnection');
const conn = connection.toObject();

// NEW: Config.getConn('name') in 1 line:
const conn = Config.getConn('myConnection');

// OLD: Get connection object and cache profile in 3 lines:
const connection = Config.getConnection('myConnection');
const conn = connection.toObject();
const cacheProfile = connection.getCacheProfile();

// NEW: Get connection object and cache profile in 1 line:
const { conn, cacheProfile } = Config.getConnCacheProfile('myConnection', 'myProfile');
```

## v1.3.5 (2025-01-13)

### Enhancements

- `endpoint.getDataDirectFromURI()` has been renamed to `endpoint.get()` and the old name is now a deprecated alias. This was just to simplify naming.

Example Use:

```javascript
const { endpoint } = require("@63klabs/cache-data");
const data = await endpoint.get({host: "api.example.com", path: "data"}, { parameters: {q: "Chicago" }});
```

## v1.3.4 (2025-01-12)

### Fixes

- `Cache.CachableDataAccess` - Lambda function may end before writes to S3 completed on large objects resulting in a cached object not being found. When caching an object the `CachableDataAccess` now waits for all writes to complete.
- Updated dependencies resolving the deprecated `lodash` dependency of `sinon`. This only affected `devDependencies`. [lodash.get deprecation warning (used by sinon) #214](https://github.com/63Klabs/cache-data/issues/214)
- **CI:** Use npm Trusted Publishing (OIDC) for `npm publish` and removed the `NPM_TOKEN` fallback to avoid classic token deprecation warnings; configure the package on npm to trust this workflow to publish.


## v1.3.3 (2025-09-14)

### Enhancements

- `DebugAndLog`: The environment variable `AWS_LAMBDA_LOG_LEVEL` is now checked as well for setting logging level. `LOG_LEVEL` has priority. (v1.3.2)
- `DebugAndLog`: The log level environment variable now accepts strings as well as numbers `ERROR`, `WARN`, `INFO`, `MSG`, `DIAG`, `DEBUG` or `0`, `1`, `2`, `3`, `4`, `5` respectively.

### Fixes

- `DebugAndLog`: Environment and Logging Level value checks are fixed (v1.3.2)

## 1.3.0 (2025-07-16)

### Enhancements

- Removed AWS SDK V2 support which closes [issue-213](https://github.com/63Klabs/cache-data/issues/213). AWS SDK V2 was for versions of Node 16 and under, and since they are no longer supported Lambda runtimes, support has been removed from cache-data.

### Fixes

- Addressed deprecation warnings (handled by Amazon Q Developer):
  - Eliminated Warning:
    - querystring@0.2.0 - From aws-sdk v2 (removed aws-sdk v2)
  - Remaining Warning (unavoidable):
    - lodash.get@4.4.2 - From sinon dependency (external package)

## 1.2.10 (2025-07-15)

### Enhancements

- Added check for `CACHE_DATA_` environment variables during init so they don't need to be set during Cache initialization. (Closes [issue-212](https://github.com/63Klabs/cache-data/issues/212))
- Cleaner documentation, CloudFormation templates, and code now that defaults and environment variables can be used.
- Added ability to pass an array of objects to `new Connections(connections)` to make it easy when importing a connections file

### Fixes

- Addressed deprecation warnings (handled by Amazon Q Developer):
  - Eliminated Warnings:
    - @extra-number/significant-digits@1.3.9 - REMOVED by eliminating lambda-tester
    - uuid@3.4.0 (2 instances) - REMOVED by eliminating lambda-tester
  - Remaining Warnings (unavoidable):
    - lodash.get@4.4.2 - From sinon dependency (external package)
    - querystring@0.2.0 - From aws-sdk v2 (required for compatibility)
- Fixed variable misname in cache S3 init from v1.2.6
- Fixed to check for environment variable CACHE_DATA_AWS_X_RAY_ON from v1.2.6

The `querystring` warning will be addressed when aws-sdk v2 compatibility is removed from cache-data. (Required for Node <18 which is no longer available as a Lambda runtime.) Opened [issue-213](https://github.com/63Klabs/cache-data/issues/213)

### AI Usage Note

Amazon Q Developer was used to generate tests to ensure backward compatibility, no breaking changes were introduced, and enhancements work as expected. It was used for some additional code generation and reviewed by a human for accuracy.

## 1.2.5 (2025-06-23)

- Updated suggested Lambda environment variables to uppercase: `CACHE_DATA_`
- Added check for environment variable `DEPLOY_ENVIRONMENT` among current list of variables checked to determine environment.

## 1.1.6 (2025-05-05) Moving to @63Klabs

This package has come a long way and is stable. To enhance its longevity I am moving it out of my personal GitHub and NPM accounts an into an organizational account managed by me (chadkluck).

## 1.1.5 (2025-04-08) Security and Optimization for DebugAndLog and utils.sanitize()

- Polynomial regular expression used on uncontrolled data in utils.sanitize()
- Use of externally-controlled format string in DebugAndLog

Malformed strings could be passed to `DebugAndLog` and `utils.sanitize()` that could cause unexpected results.

`utils.sanitize()` will now only handle strings/stringified objects that are of a maximum length of 200,000 characters to prevent Denial of Service. As a result, objects or strings longer than the maximum length will be returned with the message: "Input exceeds maximum allowed length" rather than sanitized output. This will affect the logging of any objects or text strings that are longer than 200,000 characters when stringified.

`utils.sanitize()` is used by DebugAndLog when outputting log data that might contain sensitive information.

> Some regular expressions take a long time to match certain input strings to the point where the time it takes to match a string of length n is proportional to nk or even 2n. Such regular expressions can negatively affect performance, or even allow a malicious user to perform a Denial of Service ("DoS") attack by crafting an expensive input string for the regular expression to match.

While `DebugAndLog` has also been optimized, there is no change to its results. Internally, it was enhanced to prevent malformed messages that are sent to it.

> Functions like the Node.js standard library function util.format accept a format string that is used to format the remaining arguments by providing inline format specifiers. If the format string contains unsanitized input from an untrusted source, then that string may contain unexpected format specifiers that cause garbled output.

## 1.1.4 (2025-03-18) Added XRay sub-segment for API requests

- Feature: Added XRay Segment for ApiRequest class

When using the tools.ApiRequest class, each remote request is now annotated and provided meta data.

## 1.1.3 (2025-02-17) Additional Options for Sending Parameters via Query String

- Fix v1.1.3: The options property of connection was getting lost when passed to CacheableDataAccess.getData() due to an issue with the way the cache hash Id was calculated.
- Feature v1.1.2: Added new options to specify how duplicate parameters in a query string should be handled. This allows you to craft your query string to match what your endpoint expects when it parses the query string.

```javascript
connections.add({
  method: "POST",
  host: "api.chadkluck.net",
  path: "/echo/",
  headers: headers,
  uri: "",
  protocol: "https",
  body: null,
  parameters: {
    greeting: "Hello",
    planets: ["Earth", "Mars"]
  },
  options: {
    timeout: 8000,
    separateDuplicateParameters: false, // default is false
    separateDuplicateParametersAppendToKey: "", // "" "[]", or "0++", "1++"
    combinedDuplicateParameterDelimiter: ','
	}
})
```

By default the query string used for the request will be:

```text
?greeting=Hello&planets=Earth,Mars
```

However, by changing `separateDuplicateParameters` to `true` and `separateDuplicateParametersAppendToKey` to `[]`:

```text
?greeting=Hello&planets[]=Earth&planets[]=Mars
```

You can also append an index to the end of the parameter:

```javascript
options = {
    separateDuplicateParameters: true,
    separateDuplicateParametersAppendToKey: "0++", // "" "[]", or "0++", "1++"
}
// ?greeting=Hello&planets0=Earth&planets1=Mars
```

Similarly, you can start at index 1 instead of 0:

```javascript
options = {
    separateDuplicateParameters: true,
    separateDuplicateParametersAppendToKey: "1++", // "" "[]", or "0++", "1++"
}
// ?greeting=Hello&planets1=Earth&planets2=Mars
```

## 1.1.1 (2024-11-25) First Minor Release!

There should be no breaking changes, but this is being released as a minor release instead of a patch.

- 1.1.0 Enhancement: Shared cache stores are readily available. You can utilize one DynamoDb table and one S3 bucket and share it among your applications. As always, the data encryption key keeps your data secure. As an added feature, each Cache Id is hashed with the application name (Lambda function name) to keep the data separate among applications and instances. (There is currently no support to share cached data among different applications.)
- 1.1.0 Feature: New Response and ClientRequest classes. In the past you needed to extend the RequestDataModel and RequestInfo classes. While the RequestDataModel and RequestInfo classes are still available, these classes should help with organizing your application and logging. The ClientRequest class can handle incoming parameter validation and route parsing. The Response class can handle assembling the response and logging.
- 1.1.0 Began restructuring of the library. No noticeable differences on the end user end, but this better organizes the underlying Classes and methods.
- 1.1.1 Removes Options from the cache identifier so that dynamic timeouts and other options that don't affect the data can be used.


## 1.0.39 (2024-05-06)

3 of 3 new features added in April are now fully functional and documented. See documentation for AWS X-Ray and AWS Parameters and Secrets Lambda Extension.

The experimental feature tools.hashThisData() from v1.0.33 is still experimental and undocumented.

- Feature: Added AWS XRay to HTTP, SSM, S3, and DynamoDb requests. Add Lambda environment variable `CacheData_AWSXRayOn` and set to `true` to enable. Check the X-Ray traces using CloudWatch.
- Feature: Added a switch for experimental tools.hashThisData(). Passing the `useToolsHash: true` property during Cache.init() will use the provided `tools.hashThisData()` function rather than the current hash object package. By default it is `false` and the current hash object function is used.
- Documentation: Added documentation for both X-Ray and CachedParameterSecret
- Chore: Updated tests so it would work with chai 5.x

## 1.0.38 (2024-04-29)

- Feature: Added experimental tools.CachedSecret, tools.CachedParameterSecret classes for use with the [AWS Parameters and Secrets Lambda Extension](https://aws.amazon.com/blogs/compute/using-the-aws-parameter-and-secrets-lambda-extension-to-cache-parameters-and-secrets/). Usage will be documented in a future release.

## 1.0.37 (2024-04-18)

- Fix: [Issue #109 Write to DynamoDb failed for id_hash](https://github.com/chadkluck/npm-chadkluck-cache-data/issues/109)

## 1.0.36 (2024-04-16)

- Security: Fixed a security recommendation for generating message log strings for tools.DebugAndLog.x
- Feature: Added an experimental tools.hashThisData() function for possible future replacement of the dependency object-hash when generating cache-ids.
- Chore: Bump actions/setup-node from 3 to 4 [Pull ClientRequest #108 Dependabot](https://github.com/chadkluck/npm-chadkluck-cache-data/pull/108)
- Chore: Bump chai from 4.3.10 to 5.0.0 [Pull ClientRequest #107 Dependabot](https://github.com/chadkluck/npm-chadkluck-cache-data/pull/107)
- Chore: Reverted chai 5.x back to 4.x and pinned dependency because 5.x doesn't work with node require

## 1.0.33 (2023-09-18)

### Features

- Added additional variables to tools.AWS including `tools.AWS.NODE_VER` (see AWS-SDK section in README)
- Added additional DynamoDb methods:
  - `tools.AWS.dynamo.scan`
  - `tools.AWS.dynamo.delete`
  - `tools.AWS.dynamo.update`
  - `tools.AWS.dynamo.sdk.ScanCommand`
  - `tools.AWS.dynamo.sdk.DeleteCommand`
  - `tools.AWS.dynamo.sdk.UpdateCommand`

## 1.0.32 (2023-09-17)

AWS-SDK version 3 is now available for use. This also means cache-data may be installed on Lambda functions using Node 18 or later, but is still backwards compatible with Node 16.

This version will not run if the Node version is less than 16. AWS will be deprecating version 16 on Lambda in 2024.

### Features

- Fully implemented AWS-SDK version 3 for Node 18 and above. AWS-SDK version 2 will be used for Node 16. (Below Node 16 not supported).
- To assist in development using the SDKs, DynamoDB, S3, and SSM Parameter Store SDKs are accessible when tools are imported. `tools.AWS.dynamo.sdk`. You can also utilize generic `put` and `get` functions for these resources that will automatically use the proper SDK (See AWS-SDK section in README).
- Improved error reporting. Stack traces now logged across all tools.

## 1.0.25 (2023-09-13)

### Fix

- Mitigation for [Issue #80 Applications hang and time out when reading cached items from S3 (no errors reported)](https://github.com/chadkluck/npm-chadkluck-cache-data/issues/80). Large encrypted cached items may still hang.

### Chores

- Bumped some dependencies up.
- Switched to AWS-SDK version 3 from version 2

## 1.0.24 (2023-09-09)

### Fix

- Fix for [Issue #80 Applications hang and time out when reading cached items from S3 (no errors reported)](https://github.com/chadkluck/npm-chadkluck-cache-data/issues/80)

### Chores

- Changelog file had info from a different project cluttering up the first half.
- Bump chai from 4.3.7 to 4.3.8 [Pull ClientRequest #76 Dependabot](https://github.com/chadkluck/npm-chadkluck-cache-data/pull/76)
- Bump aws-sdk from 2.1440.0 to 2.1445.0 [Pull ClientRequest #75 Dependabot](https://github.com/chadkluck/npm-chadkluck-cache-data/pull/75)
- Preparing for aws-sdk v3
- Added lambda-test, sinon, and proxyquire to dev dependencies for testing
- Bump @aws-sdk/client-s3 from 3.400.0 to 3.405.0 [Pull ClientRequest #77 Dependabot](https://github.com/chadkluck/npm-chadkluck-cache-data/pull/77)
- Bump @aws-sdk/client-dynamodb from 3.398.0 to 3.405.0 [Pull ClientRequest #79 Dependabot](https://github.com/chadkluck/npm-chadkluck-cache-data/pull/79)
- Bump aws-sdk from 2.1445.0 to 2.1453.0 [Pull ClientRequest #81 Dependabot](https://github.com/chadkluck/npm-chadkluck-cache-data/pull/81)

## 1.0.22 (2023-08-23)

### Updates

- Cache data access object: Added additional debug messages for read/write functions in DynamoDb, S3, and General Cache
- Improved error message logging for read/write functions in DynamoDb, S3, and General Cache

## 1.0.21 (2023-08-06)

### Fix

- Cleaned up an issue that came up when renaming cache policy profile properties to hostId and pathId.

## 1.0.20 (2023-08-04)

### Updates

- Bumped package dependencies up for aws-sdk
- Updated tests to use `api.chadkluck.net/echo` endpoint instead of `labkit.api.63klabs.net` (both are maintained by the script's author). 
- `defaultExpirationInSeconds` and `expirationIsOnInterval` are now accepted aliases for `defaultExpiresInSeconds` and `expiresIsOnInterval` respectively for Connection Cache Profile configuration. [Resolves Issue #71](https://github.com/chadkluck/npm-chadkluck-cache-data/issues/71)

## 1.0.18 (2023-04-03)

- Added tools.obfuscate() and tools.sanitize() and now attempts to sanitize objects sent to DebugAndLog. Regular Expression used in the stringified object may be [inspected on RegEx101](https://regex101.com/library/IJp35p)

## 1.0.17 (2023-02-04)

- Bumped package dependencies up for aws-sdk and cookiejar

## 1.0.16 (2022-09-14)

- Added extra logging information to API errors in tools. Added host and note to the log for better troubleshooting endpoints.

## 1.0.15 (2022-09-08)
  
- Updated dependencies moment-timezone and aws-sdk

## 1.0.10 (2022-04-13)

- Added a log entry for a warning if timeout is reached in https get tool.

## 1.0.9 (2022-04-12)

- Fixed issue where submitting null header or options to endpoint would fail

## 1.0.8 (2022-04-12)

- Updated timeout to [follow https specs](https://nodejs.org/api/http.html#httprequestoptions-callback) and implemented on("timeout")

## 1.0.2 (2022-02-12)

- Initial Release
