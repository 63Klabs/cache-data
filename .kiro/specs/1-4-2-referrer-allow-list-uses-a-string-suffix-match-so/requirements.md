# Requirements Document

> **Confidential**: This directory is excluded from git by its `.gitignore` (unpublished advisory GHSA-qvp2-w3p9-j6p7). Keep this file out of commits, PRs and issue text until the fix is released and the advisory is published.

## Introduction

`ClientRequest.isAuthorizedReferrer()` in `src/lib/tools/ClientRequest.class.js` accepts a referrer when its host string ends with any entry of the `referrers` allow-list. With `referrers: ['example.com']`, hosts such as `evilexample.com` and `notexample.com` are accepted. `Response.finalize()` then sends `Access-Control-Allow-Origin: https://` plus the referrer host whenever an allow-list is set, including when the referrer was rejected. The same line of code also makes the `ClientRequest` constructor throw when a request has neither `Referer` nor `Origin`, accepts every host when an entry is an empty string, and matches a string `referrers` one character at a time.

This feature replaces the suffix test with a hostname match on the parsed referrer: the hostname must equal an entry or end with `.` plus the entry, compared in the lowercase, punycode form the WHATWG `URL` parser produces, with the port ignored. `Access-Control-Allow-Origin` is sent only for an accepted referrer and is built from the parsed host. `Cache.generateResponseForAPIGateway()` stops sending `access-control-allow-origin: *` when an allow-list is set and gains an optional `clientRequest` parameter. A referrer failure keeps reporting 401, and the documentation explains why.

The change ships in v1.4.2 as a patch release with the AGENTS.md section 2.2 departure note (D8). Findings (F1 to F13), claims (C1 to C9) and decisions (D1 to D17) are recorded in [PLAN.md](PLAN.md), and references in parentheses point there. All decisions are locked. The issue is [ISSUE.md](ISSUE.md). The technical design will be written to `design.md` in this directory.

## Glossary

- **Allow-list**: the `referrers` value passed to `ClientRequest.init()`, either at the top level of the options or under the deprecated `validations` key. The default is `['*']`.
- **Original allow-list**: the allow-list value exactly as passed to `init()`. `getReferrerWhiteList()` and `info().referrerWhiteList` return it.
- **Normalized entries**: the private list the matcher uses, built once per `init()` call from the original allow-list (Requirement 2).
- **Wildcard**: an entry exactly equal to the string `*`.
- **Allow-list set**: `ClientRequest.requiresValidReferrer()` returns `true`, meaning the normalized entries contain no wildcard.
- **Matcher**: the internal static class in `src/lib/utils/ReferrerMatcher.class.js` that this feature introduces (D6).
- **Stored referrer**: the value `getClientReferrer(true)` returns: the `Referer` header without its query string, or the `Origin` header when there is no `Referer`, or `null` when there is neither.
- **Parsed referrer**: the result of parsing the stored referrer with the WHATWG `URL` parser: its scheme, its hostname, and its host (hostname plus any non-default port).
- **Bare hostname**: an entry that, after the normalization in Requirement 2, is either an IP literal or one or more labels separated by single dots, each label 1 to 63 characters from `a-z`, `0-9`, `-` and `_`, with no scheme, user info, port, path, query, fragment or `*`.
- **IP literal**: a hostname that the `URL` parser returns as an IPv4 address in dotted decimal form, or as a bracketed IPv6 address.
- **Loopback host**: the hostname `localhost`, a hostname ending in `.localhost`, an IPv4 address in `127.0.0.0/8`, or `[::1]`, each in the form the `URL` parser returns (so `127.1` is `127.0.0.1` and `[0:0:0:0:0:0:0:1]` is `[::1]`).
- **ACAO**: the `Access-Control-Allow-Origin` response header (`access-control-allow-origin` in the cache module).
- **ACAO value**: the value Requirement 5 computes for a request, or none.
- **Look-alike host**: a hostname that ends with the characters of an entry without a `.` immediately before them, for example `evilexample.com` for the entry `example.com`.

## Requirements

### Requirement 1: Internal ReferrerMatcher class (D6)

**User Story:** As a maintainer, I want the referrer matching rules in one internal class, so that they can be property-tested directly and shared by `ClientRequest`, `Response` and `Cache` without adding to the public API.

#### Acceptance Criteria

1. THE package SHALL contain a static class `ReferrerMatcher` in `src/lib/utils/ReferrerMatcher.class.js`, exported with `module.exports = ReferrerMatcher`.
2. THE ReferrerMatcher class SHALL NOT be exported from `src/index.js` or `src/lib/tools/index.js`, and SHALL NOT be declared in `types/`.
3. THE class JSDoc SHALL include `@private`. EACH static method SHALL have a description, an `@param` for every parameter with a name matching the signature, `@returns`, at least one `@example`, and `@throws` where the method can throw.
4. THE ReferrerMatcher class SHALL parse referrers and entries with the global WHATWG `URL` class, and SHALL require only Node.js built-ins and modules in this package (D2).
5. THE matcher SHALL NOT throw for any allow-list value, stored referrer value, or `clientRequest` argument, including `null`, `undefined`, numbers, objects and arrays with non-string items.
6. THE matcher SHALL NOT log anything per request, and SHALL NOT log any stored referrer value.
   6.1. SEC-REQ-1.6-EC-532-1-1 [SECURITY: log-redaction] THE matcher SHALL exclude stored referrer values, allow-list entries, and request header values from all diagnostics and error messages.
7. `ClientRequest.isAuthorizedReferrer()`, `Response.finalize()` and `Cache.generateResponseForAPIGateway()` SHALL use the matcher for every referrer decision and ACAO value, and SHALL NOT contain their own matching or ACAO-building logic.

### Requirement 2: Allow-list normalization (D4, D10, D12, F2, F3)

**User Story:** As a Lambda function developer, I want a mistake in my allow-list to be reported and to fail closed, so that one typo can't admit every referrer.

#### Acceptance Criteria

1. WHEN the original allow-list is an array, THE normalized entries SHALL be built from its items.
2. WHEN the original allow-list is a string, THE normalized entries SHALL be built from a one-item list holding that string, and THE package SHALL log one `DebugAndLog.warn` saying that `referrers` should be an array. (D12)
3. WHEN the original allow-list is neither an array nor a string, THE normalized entries SHALL be empty, and THE package SHALL log one `DebugAndLog.warn` saying that `referrers` is not an array and that every referrer will be rejected. (D12)
4. AN item exactly equal to `*` SHALL be kept as the wildcard.
5. EACH other string item SHALL be trimmed and lowercased. An item that is then empty SHALL be dropped without a warning. (F2)
6. AN item that, after trimming, starts with a single `.` SHALL be a subdomains-only entry for the hostname that follows the dot. (D4, F8)
7. THE hostname of each entry SHALL be converted to the form the `URL` parser returns for that host, so that a Unicode entry is compared in its punycode form and an IPv4 entry in dotted decimal form. (D1)
8. IF an item is not a string, OR its hostname is not a bare hostname, OR it is a subdomains-only entry whose hostname is an IP literal, OR it becomes `*` only after trimming, THEN THE item SHALL be ignored, and THE package SHALL log one `DebugAndLog.warn` naming the item and saying to use a bare hostname, or a leading dot for subdomains only. (D10)
9. THE package SHALL log each warning in criteria 2, 3 and 8 at most once per distinct value per module instance, however many times `init()` is called with it.
10. THE normalized entries SHALL be built once per `init()` call and SHALL NOT be rebuilt per request.
11. `getReferrerWhiteList()` and `info().referrerWhiteList` SHALL return the original allow-list unchanged. (D3)
12. `ClientRequest.requiresValidReferrer()` SHALL return `false` WHEN the normalized entries contain the wildcard, and `true` otherwise. FOR every array allow-list, THE return value SHALL equal the value v1.4.1 returns.
13. WHEN `init()` is never called, OR is called without `referrers` at either level, THE allow-list SHALL remain `['*']`.

### Requirement 3: Referrer parsing (D2, D11, F1, F7)

**User Story:** As a Lambda function developer, I want the referrer read the way a browser reads a URL, so that a crafted header value can't be mistaken for an allow-listed host.

#### Acceptance Criteria

1. THE matcher SHALL parse the stored referrer with `new URL(storedReferrer)`.
2. IF the stored referrer is `null`, `undefined`, not a string, or empty, THEN the referrer SHALL be rejected. (D11, F1)
3. IF the `URL` constructor throws, THEN the referrer SHALL be rejected. This includes `Origin: null` and values without a scheme.
4. IF the parsed scheme is neither `http:` nor `https:`, THEN the referrer SHALL be rejected.
5. THE matcher SHALL use the parsed hostname for matching and the parsed host for the ACAO value. User info, path, query and fragment SHALL NOT affect either, so that `https://user@evil.net#@example.com` has hostname `evil.net` and `https://evil.net\example.com` has hostname `evil.net`. (F7)
6. `ClientRequest` SHALL parse the stored referrer at most once per instance.
7. THE `ClientRequest` constructor SHALL NOT throw because of a missing, empty or unparseable referrer. (F1)

### Requirement 4: Matching rule (D1, D4, D9, D11, F4, F5, F8)

**User Story:** As a Lambda function developer, I want `example.com` in my allow-list to admit `example.com` and its subdomains and nothing else, as the documentation says.

#### Acceptance Criteria

1. WHILE an allow-list is not set, `isAuthorizedReferrer()` SHALL return `true` for every request, including one with no referrer.
2. WHILE an allow-list is set, `isAuthorizedReferrer()` SHALL return `true` only WHEN the referrer parses under Requirement 3 AND its hostname matches at least one normalized entry under criteria 3 to 5.
3. A hostname SHALL match an entry that is not subdomains-only WHEN it equals the entry, OR WHEN neither is an IP literal and the hostname ends with `.` followed by the entry.
4. A hostname SHALL match a subdomains-only entry `.e` WHEN it is not an IP literal and ends with `.` followed by `e`. It SHALL NOT match when it equals `e`. (D4)
5. AN IP literal hostname SHALL match only an entry equal to it. (D4)
6. THE port SHALL be ignored, so that `https://example.com:8443/x` matches the entry `example.com`. (D9, F5)
7. Matching SHALL compare the parsed hostname with the normalized entries, so that `https://EXAMPLE.COM/x` matches the entry `example.com`. (F4)
8. A hostname with a trailing dot (`example.com.`) SHALL NOT match the entry `example.com`.
9. WITH the allow-list `['example.com']`, THE results SHALL be: `https://example.com/page` accepted, `https://api.example.com/x` accepted, `https://evilexample.com/x` rejected, `https://notexample.com` rejected, and `https://example.com.evil.net/x` rejected. (C4)
10. AN allow-list whose normalized entries are empty SHALL reject every referrer.
11. `isAuthorizedReferrer()` SHALL keep its signature, SHALL return a boolean, and SHALL NOT throw.

### Requirement 5: Access-Control-Allow-Origin value (D5, D9, D15, F6, F7)

**User Story:** As a Lambda function developer, I want `Access-Control-Allow-Origin` sent only to origins my allow-list accepts, so that a page on another domain can't read my responses in a browser.

#### Acceptance Criteria

1. THE matcher SHALL provide one function that takes a `clientRequest` and returns the ACAO value as a string, or `null`.
2. IT SHALL return `null` WHEN the argument is not an object with an `isAuthorizedReferrer` function, OR WHEN `isAuthorizedReferrer()` returns `false`, OR WHEN the referrer does not parse under Requirement 3.
3. FOR an accepted referrer with scheme `https:`, IT SHALL return `https://` followed by the parsed host, keeping a non-default port and omitting the default one. (D9)
4. FOR an accepted referrer with scheme `http:` whose hostname is a loopback host, IT SHALL return `http://` followed by the parsed host. (D15, F6)
5. FOR an accepted referrer with scheme `http:` whose hostname is not a loopback host, IT SHALL return `null`. `isAuthorizedReferrer()` SHALL still return `true` for that referrer. (D15)
6. EVERY non-null value SHALL consist only of a scheme, `://`, and a host the `URL` parser produced, and SHALL contain no user info, path, query or fragment. (F7)
7. WHILE an allow-list is not set, THE function's return value SHALL NOT be used; callers send `*` as in Requirements 6.4 and 7.2.

### Requirement 6: Response.finalize() headers (D5, C3)

**User Story:** As a Lambda function developer, I want `finalize()` to send CORS headers that match my allow-list's decision, while keeping shared caches correct.

#### Acceptance Criteria

1. WHILE an allow-list is set, `finalize()` SHALL add `Referrer-Policy: strict-origin-when-cross-origin` and `Vary: Origin` for every response, whether or not the referrer was accepted.
2. WHILE an allow-list is set, `finalize()` SHALL add `Access-Control-Allow-Origin` with the ACAO value WHEN it is non-null.
3. WHILE an allow-list is set, `finalize()` SHALL NOT add `Access-Control-Allow-Origin` WHEN the ACAO value is `null`. (C3)
4. WHILE an allow-list is not set, `finalize()` SHALL add `Access-Control-Allow-Origin: *`, as today.
5. `finalize()` SHALL keep its signature, its return value shape, and its other headers.

### Requirement 7: Cache.generateResponseForAPIGateway() headers (D16, F9)

**User Story:** As a Lambda function developer who serves cached responses with `generateResponseForAPIGateway()`, I want my allow-list applied there too, so that the cache path doesn't send `*` to every origin.

#### Acceptance Criteria

1. `generateResponseForAPIGateway(parameters)` SHALL accept an optional `parameters.clientRequest`. Existing callers that omit it SHALL keep working without an error.
2. WHILE an allow-list is not set, THE response SHALL carry `access-control-allow-origin: *`, as today, whether or not `clientRequest` is passed.
3. WHILE an allow-list is set, THE response SHALL NOT carry `access-control-allow-origin: *`.
4. WHILE an allow-list is set AND `parameters.clientRequest` is an object with an `isAuthorizedReferrer` function, THE response SHALL carry `access-control-allow-origin` with the ACAO value WHEN it is non-null, and SHALL NOT carry the header WHEN it is `null`.
5. WHILE an allow-list is set AND `parameters.clientRequest` is missing or has no `isAuthorizedReferrer` function, THE response SHALL NOT carry `access-control-allow-origin`, and THE package SHALL log one `DebugAndLog.warn` per module instance naming the `clientRequest` parameter.
6. WHILE an allow-list is set, THE response's `vary` header SHALL include `Origin`. WHEN the cached response already has a `vary` header, `Origin` SHALL be appended to it unless it is already listed (compared case-insensitively), and the existing values SHALL be kept.
7. Criteria 2 to 6 SHALL apply to a 200 response and to a 304 response.
8. THE method's other headers, status codes and body SHALL be unchanged.
9. THE JSDoc and the declaration in `types/lib/dao-cache.d.ts` SHALL declare `clientRequest` as an optional `tools.ClientRequest`, and the JSDoc SHALL include an example that passes it.

### Requirement 8: Validation result and status (D11, D17, F10, F12, F13)

**User Story:** As a Lambda function developer behind the Atlantis CloudFront distribution, I want a referrer failure to keep the status I handle today, and to know why it is 401.

#### Acceptance Criteria

1. WHEN `isAuthorizedReferrer()` returns `false`, `isValid()` SHALL return `false`, and the validation reasons SHALL include `Forbidden` and `Unauthorized` with status 401, as today. (D17)
2. `hasNoAuthorization()` SHALL keep its return value for every combination of authorizations and referrer result.
3. A request with no `Referer` and no `Origin` SHALL produce the result in criterion 1 WHILE an allow-list is set, and SHALL be valid as far as the referrer is concerned WHILE it is not. (D11)
4. `getValidationReason()` messages and status codes for every other failure SHALL be unchanged.
5. THE `getValidationReason()` JSDoc SHALL state that a referrer failure reports 401 with `Forbidden` and `Unauthorized`, because the Atlantis network template's CloudFront distribution rewrites 403 and 404 to its landing page with status 200. (F13)

### Requirement 9: Verification and tests

**User Story:** As a maintainer, I want the matching rules covered by tests, so that a later change can't bring back suffix matching or unconditional reflection.

#### Acceptance Criteria

1. THE full suite (`npm test`) SHALL pass.
2. THE existing test files listed in PLAN.md section 3 SHALL pass with their assertions unchanged. In `test/request/validation-reason-property-tests.jest.mjs`, only the comment at lines 215 to 218 SHALL change, to state the documented reason for 401 (D17). Any other change to an existing test file SHALL be reported as a behavior change.
3. Unit tests SHALL verify Requirements 2 to 8, including: the five rows of Requirement 4.9; F1 to F8; leading-dot entries; IP literal entries and hostnames; an IDN entry and its punycode referrer; `Origin: null`; uppercase hostnames; ports; each kind of ignored entry and its warning; string and non-array allow-lists and their warnings; ACAO present, absent, its scheme and its value; `http` reflected for loopback hosts only, including `127.1` and `[0:0:0:0:0:0:0:1]`; and `generateResponseForAPIGateway()` with and without `clientRequest`, with an accepted and a rejected referrer, on 200 and 304, with and without an upstream `vary` header, and its one-time warning.
4. Property-based tests SHALL verify:
   - **P1**: for every label `x` that does not end with `.` and every allow-listed entry `e`, the hostname `x + e` is rejected unless it equals `e`.
   - **P2**: for every subdomain prefix `s` and every allow-listed entry `e`, the hostname `s + "." + e` is accepted.
   - **P3**: for every allow-list and referrer, no ACAO header is sent by `finalize()` or `generateResponseForAPIGateway()` WHEN `isAuthorizedReferrer()` is `false`.
   - **P4**: changing the case of the hostname or adding a port gives the same `isAuthorizedReferrer()` result as the base hostname.
5. Property generators SHALL build look-alike and subdomain hosts by construction, and SHALL NOT be filtered on the matcher. Hostname generators that use `.` separators SHALL be checked against the "Finding new audit candidates" guidance in `.kiro/steering/test-execution-monitoring.md`. Property tests SHALL use at least 100 runs and SHALL NOT pass a `seed` option to `fc.assert`.
6. Tests that assert on `DebugAndLog` output SHALL capture it through a Jest spy. Tests that assert a one-time warning SHALL account for the per-module-instance memo, by using distinct values or a fresh module instance.
7. Tests that change `ClientRequest.init()` configuration or `process.env` SHALL restore them in `afterEach`.
8. Tests that spawn child processes SHALL invoke Jest or Node directly with an argument array, SHALL set a timeout of at most 120 seconds, SHALL NOT invoke `npm test`, and, if they are property tests, SHALL use at most 10 runs.
   8.1. SEC-REQ-9.8-EC-78-1-1 [SECURITY: command-parameterization] THE test suite SHALL invoke Jest or Node child processes without an OS command interpreter.
   8.2. SEC-REQ-9.8-EC-78-1-2 [SECURITY: command-parameterization] THE test suite SHALL pass only executable options and test-file paths in child-process argument arrays.
9. New matcher tests SHALL live under `test/request/referrer/` in `unit/` and `property/` directories, new `finalize()` tests under `test/response/`, and new `generateResponseForAPIGateway()` tests under `test/cache/`. They SHALL follow the `*-tests.jest.mjs` and `*-property-tests.jest.mjs` naming conventions.
10. Modified files SHALL NOT gain ESLint errors relative to the baseline recorded in design.md, new files SHALL report no ESLint errors, and `npm run test:types` SHALL pass.
11. No test SHALL make network or AWS calls.

Criteria 5 to 8 apply `.kiro/steering/test-execution-monitoring.md`, `.kiro/steering/test-requirements.md` and `.kiro/steering/secure-coding-practices.md`.

### Requirement 10: Backwards compatibility (D3, D8)

**User Story:** As an existing user of @63klabs/cache-data, I want to upgrade to v1.4.2 without changing my code, unless my allow-list relied on suffix matching or I call `generateResponseForAPIGateway()` with an allow-list.

#### Acceptance Criteria

1. THE package exports SHALL keep their names and kinds, and no export SHALL be added for the matcher.
2. `getClientReferrer()`, `getClientReferer()`, `getReferrerWhiteList()` and `info().referrerWhiteList` SHALL return the same values as in v1.4.1 for every request and configuration. (D3)
3. `isAuthorizedReferrer()`, `requiresValidReferrer()`, `hasNoAuthorization()`, `init()`, `finalize()` and `generateResponseForAPIGateway()` SHALL keep their signatures and return types. The only signature change SHALL be the optional `clientRequest` property of `generateResponseForAPIGateway()`'s `parameters`.
4. THE only changes in `types/` SHALL be the declarations of `isAuthorizedReferrer()` and `requiresValidReferrer()` (Requirement 11.2), the optional `clientRequest` property (Requirement 7.9), and doc comments.
5. THE `RESPONSE` log line SHALL be unchanged, including its referrer field from `getClientReferrer(true)`.
6. THE change SHALL ship in v1.4.2 as a patch release, and the CHANGELOG entry SHALL carry the AGENTS.md section 2.2 departure note. (D8)

### Requirement 11: Documentation (F11, D15, D17, C5)

**User Story:** As a Lambda function developer, I want the docs to state exactly what an allow-list entry admits and what CORS headers I get, so that I configure it correctly.

#### Acceptance Criteria

1. JSDoc SHALL be added for `isAuthorizedReferrer()` and `requiresValidReferrer()`, and updated for `init()` `options.referrers`, describing the matching rule, leading-dot entries, IP literals, the ignored port, ignored entries, the string and non-array handling, and the missing-referrer result. (F11)
2. `types/lib/tools/index.d.ts` SHALL declare `isAuthorizedReferrer(): boolean` on `ClientRequest` instances and `static requiresValidReferrer(): boolean`, with doc comments. (F11)
3. `docs/01-advanced-implementation-for-web-service/request-validation.md` (lines 101 to 104) and `configuration-options.md` (lines 12 to 13) SHALL replace "matches from right to left" with the exact rule, and SHALL show `subdomain.example.com` as redundant next to `example.com`. (C5)
4. `best-practices.md` line 241, `response-management.md` line 374, and `docs/00-example-implementation/example-validations.js` line 38 SHALL match the new rule, and `response-management.md` SHALL state that ACAO is sent only for an accepted referrer.
5. `docs/features/tools/request-validation.md` SHALL be updated wherever it describes referrer matching.
6. THE request-validation docs SHALL state: the matching rule with examples of accepted and rejected hosts; that the port is ignored; that leading-dot entries admit subdomains only; that entries which are not bare hostnames are ignored with a warning; that a request with no referrer is rejected while an allow-list is set; that ACAO reflects `http` only for loopback hosts; that `localhost` should be listed only in development stages (D15); and that a referrer failure reports 401 and why (D17).
7. THE docs SHALL state that `Referer` and `Origin` can be set by non-browser callers, so the allow-list limits browsers and does not replace authentication. (C8)
8. User documentation SHALL describe behavior rather than matcher internals.
9. Modified JSDoc and documentation SHALL pass the validation tests in `test/documentation/` and `node scripts/audit-documentation.mjs`.

### Requirement 12: Changelog and advisory (D13, D14)

**User Story:** As an existing user, I want the release notes and a security advisory to tell me what changed, which versions are affected, and what I should check.

#### Acceptance Criteria

1. THE change SHALL be recorded as one entry under `### Security` in `## v1.4.2 (unreleased)` of `CHANGELOG.md`, per `.kiro/steering/changelog-convention-package.md`, linking `[Spec: 1-4-2-referrer-allow-list-uses-a-string-suffix-match-so](.kiro/specs/1-4-2-referrer-allow-list-uses-a-string-suffix-match-so/)`, without modifying other entries.
2. THE entry SHALL cover every row of [Consumer-visible behavior changes](#consumer-visible-behavior-changes), SHALL state the affected range v1.2.2 through v1.4.1, SHALL tell operators to list every domain they meant to admit through suffix matching, SHALL show the `clientRequest` argument applications on the `generateResponseForAPIGateway()` path must pass to keep CORS working, and SHALL carry the departure note in Requirement 10.6.
3. THE entry SHALL contain no exploit steps or payloads, and SHALL NOT contain the GHSA ID or a link to the advisory until the advisory is published. (D14)
4. IF `package.json` is not `1.4.2`, or `CHANGELOG.md` has no `## v1.4.2 (unreleased)` heading, when the changelog task runs, THEN the task SHALL stop and ask the developer.
5. A draft GitHub Security Advisory SHALL be written to `.kiro/specs/1-4-2-referrer-allow-list-uses-a-string-suffix-match-so/security-advisory.md` as the final task, laid out by the fields of the GitHub advisory form: title, CVE ID, description, ecosystem and package, affected versions `>= 1.2.2, <= 1.4.1`, patched version `1.4.2`, severity, and CWE-346. It SHALL describe the impact, the fix, the workaround for earlier versions, and what operators should check. Publishing it is the developer's step. (D13)
6. THE advisory draft SHALL NOT contain real hostnames other than reserved example domains, account IDs, or endpoint identifiers.

## Consumer-visible behavior changes

| # | Change | Who is affected | Decisions |
|---|--------|-----------------|-----------|
| 1 | A referrer hostname is accepted only when it equals an entry or ends with `.` plus the entry. Look-alike hosts such as `evilexample.com` for `example.com` are rejected | Applications whose allow-list relied on suffix matching, for example `example.com` intended to admit `myexample.com` | D1, C1, C4 |
| 2 | The referrer is parsed as a URL. Values without an `http` or `https` scheme, `Origin: null`, and other unparseable values are rejected. User info and fragments no longer affect the host | Non-browser callers sending malformed headers | D2, F7 |
| 3 | Uppercase hostnames and hostnames with a port now match, so any port on an allow-listed host is accepted | Non-browser callers; local development on a non-default port | D9, F4, F5 |
| 4 | A request with no `Referer` and no `Origin` is rejected (`isValid()` is `false`, status 401) while an allow-list is set, instead of making the `ClientRequest` constructor throw | Server-to-server callers, `curl`, and browsers sending `Referrer-Policy: no-referrer` | D11, F1 |
| 5 | `Access-Control-Allow-Origin` is sent only for an accepted referrer, built from the parsed host. `Referrer-Policy` and `Vary: Origin` are still sent whenever an allow-list is set | Pages on origins the allow-list rejects | D5, C3 |
| 6 | ACAO uses `http://` for accepted loopback referrers. Accepted `http` referrers on other hosts stay valid but get no ACAO | Local development on `http://localhost`; `http` pages on production domains | D15, F6 |
| 7 | Entries that are not bare hostnames (a scheme, path, port, `*.` prefix, or a non-string item) are ignored with a warning. Empty entries are dropped. Entries are trimmed and lowercased | Allow-lists with such entries; none of them matched a browser referrer before, except empty entries, which matched everything | D10, F2 |
| 8 | A string `referrers` is read as a one-item list, and any other non-array as an empty list that rejects every referrer, each with a warning | Applications that passed a string or another non-array | D12, F3 |
| 9 | `generateResponseForAPIGateway()` no longer sends `access-control-allow-origin: *` while an allow-list is set. It sends a matching ACAO when given the new optional `clientRequest`, omits it otherwise with a one-time warning, and appends `Origin` to `vary` | Applications on the cache response path with an allow-list | D16, F9 |
| 10 | Leading-dot entries keep their meaning (subdomains only), and a referrer failure keeps reporting 401. Both are now documented | Documentation readers only | D4, D17, F8 |

## Traceability

| Requirement | PLAN.md references |
|---|---|
| 1. Internal ReferrerMatcher class | D2, D6 |
| 2. Allow-list normalization | D3, D4, D10, D12, F2, F3, F8 |
| 3. Referrer parsing | D2, D11, F1, F7 |
| 4. Matching rule | D1, D4, D9, D11, C4, F4, F5, F8 |
| 5. Access-Control-Allow-Origin value | D5, D9, D15, F6, F7 |
| 6. Response.finalize() headers | D5, C3 |
| 7. Cache.generateResponseForAPIGateway() headers | D7, D16, F9 |
| 8. Validation result and status | D11, D17, F10, F12, F13 |
| 9. Verification and tests | Section 4.2 Tests, section 3 |
| 10. Backwards compatibility | D3, D8 |
| 11. Documentation | F11, D15, D17, C5, C8, section 4.2 Docs |
| 12. Changelog and advisory | D8, D13, D14 |

## Out of scope

- Changing the output of `getClientReferrer()` or `getClientReferer()` to the parsed hostname (D3).
- Deciding validity from `Origin` instead of `Referer` when both are present (PLAN.md section 6, alternatives).
- Regular-expression or `*.` wildcard entries (PLAN.md section 6, alternatives).
- Setting `Access-Control-Allow-Credentials`, which the package does not set today (C6).
- Changing the 401 status for a referrer failure (D17).
- A metric for rejected referrers.
- Returning a copy from `info().referrerWhiteList`, which hands out the stored array by reference (N1).
- Checking the published npm version range (C7) and re-checking the Atlantis network template's error responses (F13).
- Publishing the advisory and changing this directory's `.gitignore`.

<!-- spec-it-safe:reviewed v1
Requirements already hardened by Specification Hardening Engine, as hashes of their text.
A re-run hardens only requirements whose hash is missing here.
118a27d87be9 bbb175584db8 3f900bdf800d 756eb16b3106 462a57bfd2b3 1af4f35b6c28 cdfcce69fec3 dac778de063f
6d05d8a0d865 84442baba269 9c6d341f051d 157ac3497dc0 ef1790f8a6d4 08eab0fab728 6042b15e70a7 1ecd89a1b0d0
a517bd2e85ab 3a70795f9c0a dd8e181c8d00 07d5cc45dab1 c7bab56775bc d0c166e38ee8 47e0bad432f0 5d46d1ab0d45
43e792518823 2e59fcc3a9d5 2341926a5966 3a6a424125e0 2d616c912f10 0f7f4efad429 f9888e809f5e 67bbf7516d6b
6277b300cea2 6d98a05340f6 c0bada85899b bfb836594e8b 48691a968923 6a26ccd9510b f4f752ccad83 efe5f14b27c3
75f2eee2eb2c 024b5cbf8aab 39bc1e0cb47c f3ec359e9ba6
-->
