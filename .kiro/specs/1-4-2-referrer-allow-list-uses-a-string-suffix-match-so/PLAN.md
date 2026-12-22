# Referrer allow-list uses a string suffix match, so look-alike domains are accepted and reflected in Access-Control-Allow-Origin

> **Status**: Locked 2026-12-22. All questions (Q1 to Q10) answered over two rounds; see section 9.
> **Issue**: [ISSUE.md](ISSUE.md) (GHSA-qvp2-w3p9-j6p7, unpublished draft advisory)
> **Reviewed against**: `dev` at `70ac895` on 2026-12-22
> **Confidential**: This file is excluded from git by this directory's `.gitignore` (verified with `git check-ignore`). Keep it out of commits, PRs and issue text until the fix is released and the advisory is published.

## 1. Summary

`ClientRequest.isAuthorizedReferrer()` accepts a referrer when its host string ends with any allow-list entry. With `referrers: ['example.com']`, hosts such as `evilexample.com` are accepted, and `Response.finalize()` then sends `Access-Control-Allow-Origin: https://evilexample.com`. `finalize()` also reflects the referrer host when the referrer was rejected. Reading the code found three more defects on the same line: a request with neither `Referer` nor `Origin` makes the `ClientRequest` constructor throw, an empty string entry accepts every host, and a string passed instead of an array is matched one character at a time.

Recommended fix: parse the referrer with the WHATWG `URL` parser and accept its hostname, ignoring the port, only when it equals an entry or ends with `.` plus the entry, case-insensitively. A missing referrer is rejected. Entries that are not bare hostnames are ignored with a warning, and a string `referrers` is read as a one-item list. Send `Access-Control-Allow-Origin` only for an accepted referrer. The matcher goes in a new internal class under `src/lib/utils/`, following `ClientIpResolver`. The public `getClientReferrer()` output does not change. Ships as a PATCH in v1.4.2 with a drafted advisory update.

Three related defects are folded in at your request: the `https://`-only ACAO (S1), the `*` ACAO from `Cache.generateResponseForAPIGateway()` (S2), and the 401 status for a referrer failure (S3). ACAO reflects `http` only for loopback hosts (D15). `generateResponseForAPIGateway()` takes an optional `clientRequest` and leaves the header out without one when an allow-list is set (D16). A referrer failure keeps reporting 401, because the Atlantis CloudFront distribution rewrites 403 to a 200 landing page, and the docs now say so (D17).

## 2. Assessment of the issue

Probes were run on 2026-12-22 against `70ac895` from the working tree, using `src/index.js` with an in-memory event. No network or AWS calls were made.

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| C1 | `isAuthorizedReferrer()` uses `String.prototype.endsWith` against each entry | **Confirmed** | `src/lib/tools/ClientRequest.class.js:1430` |
| C2 | `getClientReferrer()` returns the host part of `Referer`, or of `Origin` when there is no `Referer`, without scheme or path | **Confirmed, with caveats** | `src/lib/tools/RequestInfo.class.js:200-212` strips `^https?://` and everything after the first `/`. `RequestInfo.class.js:388-392` falls back to `Origin`. It keeps the port, case, user info, `#` and `\`, because it is not a URL parse. |
| C3 | `finalize()` sets `Access-Control-Allow-Origin` to `https://` + that host whenever an allow-list is configured, whether or not the referrer was accepted | **Confirmed** | `src/lib/tools/Response.class.js:1086-1089` checks only `ClientRequest.requiresValidReferrer()` |
| C4 | Reproduction table (5 rows) | **Confirmed**, all 5 rows match | Probe output: `evilexample.com` and `notexample.com` accepted, `example.com.evil.net` rejected, ACAO reflected in all 5 |
| C5 | Docs say `example.com` "Allows example.com and *.example.com" | **Confirmed** | `docs/01-advanced-implementation-for-web-service/request-validation.md:102-104`. Also `best-practices.md:241` ("Only allow example.com and subdomains") and `docs/00-example-implementation/example-validations.js:38` ("and subdomains"). `configuration-options.md:12` and `request-validation.md:101` describe it as "matches from right to left", which is closer to the actual behavior. |
| C6 | `Access-Control-Allow-Credentials` is not set by the package | **Confirmed** | No occurrence in `src/` |
| C7 | Affected range v1.2.2 to v1.4.1; `endsWith` added in `15a7e48` on 2024-11-14 | **Confirmed** for the code | `git show 15a7e48` adds the loop at the `Request.class.js` to `ClientRequest.class.js` rename. Published version range is not checked against npm here (read-only, not needed for the fix). |
| C8 | Severity low; `Referer`/`Origin` are forgeable by non-browser callers | **Agreed** | The allow-list is a browser-facing control. See 4.1. |
| C9 | Suggested fix: equal or `.`+entry, case-insensitive, ignore port, reflect only when accepted | **Sound, with gaps** | Leading-dot entries, IP literals, non-hostname entries, missing referrer and port widening are not addressed. Now decided in D4 and D9 to D11. |

### Findings the issue does not mention

| # | Finding | Evidence |
|---|---------|----------|
| F1 | A request with neither `Referer` nor `Origin` throws `TypeError: Cannot read properties of null (reading 'endsWith')` from the `ClientRequest` constructor when a non-wildcard allow-list is set. In a handler this becomes an unhandled error (Lambda error, API Gateway 502) for server-to-server callers, `curl`, and browsers sending `Referrer-Policy: no-referrer` on a same-origin request. | Probe with `headers: {}`. `ClientRequest.class.js:809` calls `isAuthorizedReferrer()` from `#validate()` in the constructor. `RequestInfo.class.js:343` defaults `origin` and `referrer` to `null`. |
| F2 | An empty string entry (`referrers: ['example.com', '']`) accepts every host, because `endsWith('')` is always true. | Probe: `attacker.org` accepted |
| F3 | A string instead of an array (`referrers: 'example.com'`) is iterated per character, so any host whose last character is in the string is accepted (`evil.com` ends in `m`). `init()` does not check the type. | Probe; `ClientRequest.class.js:702-713` assigns without validation |
| F4 | Matching is case-sensitive: `https://EXAMPLE.COM/x` is rejected. Browsers lowercase the host in `Referer` and `Origin`, so this affects non-browser callers only. | Probe |
| F5 | A referrer with a port is rejected: `https://example.com:8443/x` gives host `example.com:8443`, which does not end with `example.com`. | Probe |
| F6 | `http://example.com/x` is accepted, but ACAO is `https://example.com`, which a browser on the `http` origin rejects. | Probe; `Response.class.js:1089` hard-codes `https://` |
| F7 | Strings a browser never sends but a direct caller can (`https://user@evil.net#@example.com`, `https://evil.net\example.com`) are accepted and reflected verbatim into the ACAO header. Not a browser bypass, since browsers strip user info and fragments from `Referer`, but the reflected header value is attacker-shaped. | Probe |
| F8 | A leading-dot entry (`.example.com`) works today as "subdomains only". The issue's suggested rule (`'.' + entry`) would turn it into `..example.com` and stop it matching. | Probe: `.example.com` rejects the apex and accepts `a.example.com` |
| F9 | `Cache.generateResponseForAPIGateway()` always sets `access-control-allow-origin: *`, ignoring the allow-list. The comment says referrer access was already checked. | `src/lib/dao-cache.js:2649` |
| F10 | A referrer failure also makes `hasNoAuthorization()` true, so the validation reason status is 401, not 403. A test encodes this. | `ClientRequest.class.js:1442-1444`; `test/request/validation-reason-property-tests.jest.mjs:213-239` |
| F11 | `isAuthorizedReferrer()` and `requiresValidReferrer()` have no JSDoc and no TypeScript declaration, though they are public methods and `requiresValidReferrer()` is shown in user docs. | `ClientRequest.class.js:1421, 1438`; absent from `types/lib/tools/index.d.ts` |
| F12 | The default `ClientRequest` can never put `none` in its authorizations: `#authenticationIsRequired` is a hard-coded `false` and `#authenticate()` always sets `authenticated = false`. So `hasNoAuthorization()` is true only when the referrer fails, and `Unauthorized`/401 in `getValidationReason()` only ever comes from a referrer failure. | `ClientRequest.class.js:418-419, 1388-1399, 1442-1444` |
| F13 | The package docs tell Atlantis users to send 401, not 403 or 404, because the Atlantis network template's CloudFront distribution rewrites 403 and 404 to its landing page with HTTP 200. | `docs/features/tools/README.md:1382, 1395` |

## 3. Current state

- **Configuration.** `ClientRequest.#validations.referrers` defaults to `['*']` (`ClientRequest.class.js:413-416`). `init()` accepts `referrers` at the top level or under the deprecated `validations` key, with no type or content checks (`ClientRequest.class.js:700-719`). `getReferrerWhiteList()` and `info().referrerWhiteList` return the stored array as given.
- **Referrer source.** `_clientRequestInfo()` stores `Referer` without its query string, else `Origin` (`RequestInfo.class.js:387-392`). `getClientReferrer(false)` removes the scheme and path by string operations (`RequestInfo.class.js:200-212`). `getClientReferrer(true)` returns the stored value and is used in the `RESPONSE` log line (`Response.class.js:1160`).
- **Decision.** `#validate()` calls `isAuthorizedReferrer()` and, through `hasNoAuthorization()`, calls it again (`ClientRequest.class.js:809, 1443`). A failure adds `Forbidden` and `Unauthorized` to the reasons and sets `isValid()` false. The application decides what to send; the package does not stop the request.
- **CORS headers.** `finalize()` adds `Referrer-Policy: strict-origin-when-cross-origin`, `Vary: Origin` and the reflected ACAO when an allow-list is set, else `Access-Control-Allow-Origin: *` (`Response.class.js:1085-1092`).
- **History.** The suffix test has been unchanged since `15a7e48` (2024-11-14). Its comment says "matches the end of the referrer". Later commits (`53629b9`, `a1cb59d`) changed surrounding code but not the test. No spec covers referrer matching. The `1-4-1-trusted-client-ip` spec is the precedent for this kind of fix: an internal resolver class in `src/lib/utils/`, a `security-advisory.md` draft, and a PATCH release.
- **Tests that touch referrers.** Non-wildcard allow-lists appear in `test/helpers/test-validations.js:18-21` (`example.com`, `acme.com`), `test/request/validation/property/preservation-property-tests.jest.mjs:292` (`https://allowed-domain.com`, expected to reject `https://malicious-domain.com`), `test/request/validation-reason-property-tests.jest.mjs:33-38` (invalid referrers on unrelated domains), `test/response/cache-header-preservation-property-tests.jest.mjs:186`, and `test/request/client-request-tests.jest.mjs:57-59` (`internal.example.com`). All of them keep their outcome under the proposed rule. No test asserts the ACAO value or a look-alike acceptance.

## 4. Review

### 4.1 Security

- **Trust boundary.** `Referer` and `Origin` are client-controlled. The allow-list only means something for browsers, which set these headers themselves, and for ACAO, which only browsers enforce. The fix closes the browser case: a page on `evilexample.com` gets no ACAO and cannot read the response cross-origin. A direct caller is unaffected by any fix here and must be handled with authentication.
- **Fail-open paths.** F2 (empty entry) and F3 (string config) are fail-open misconfigurations: one typo allows everything or nearly everything. The new matcher rejects an empty entry by construction. A string `referrers` is read as a one-item list and any other non-array as an empty list, each with a one-time warning (D12).
- **Fail-closed path that crashes.** F1 is closed in effect, since the request never succeeds, but through an exception. A crash in the constructor skips the application's own error handling and logging. A missing referrer is now rejected like any other referrer that does not match (D11).
- **Header reflection.** Today an attacker-shaped string can land in `Access-Control-Allow-Origin` (F7). After the fix, ACAO is built from the parsed `URL.host` of an accepted referrer only, so its value is always a scheme plus a lowercase, punycode-normalized host (with any non-default port) that matched the allow-list. `http` is reflected only for loopback hosts; every other host gets `https` (D15).
- **Widening.** Ignoring the port (D9) accepts any port on an allow-listed host, which is rejected today. Entries that are not bare hostnames are ignored, not normalized (D10), so they do not widen anything. Reflecting `http` only for loopback hosts (D15) keeps `http` pages on production domains from reading responses. An allow-list that keeps `localhost` in production lets a page served on the user's own machine read responses; the docs say to list it only in development stages.
- **Allow-list bypass in the cache module (S2).** `Cache.generateResponseForAPIGateway()` sends `access-control-allow-origin: *` whatever the allow-list says (F9), so an application on that path gets no browser-side protection from the allow-list at all. Fixed by D16: with an allow-list set, the method sends no `*`; it sends a matching ACAO only when given the `clientRequest`.
- **Status code (S3).** A referrer failure keeps reporting 401 (D17), because behind the Atlantis distribution a 403 becomes a 200 landing page (F13). Only the documentation changes.
- **No new data exposure.** The `RESPONSE` log keeps `getClientReferrer(true)` through `sanitizeLogField`. The matcher logs nothing per request.
- **Disclosure.** The repository is public on GitHub (`github/main`). This directory is git-ignored, so `ISSUE.md` and `PLAN.md` stay local. `requirements.md`, `design.md` and `tasks.md` would also be ignored by the `*` rule, so they stay local until the user changes the `.gitignore`. The fix itself, its tests and the CHANGELOG entry will be public once pushed to `dev`, before the npm release. Keep commit messages neutral, and do not reference the GHSA ID in public text until it is published. A `security-advisory.md` draft is written in this directory as the final task (D13). The CHANGELOG entry carries no GHSA link until the advisory is published (D14).

### 4.2 Software engineering

- **Parsing.** The WHATWG `URL` parser (built into Node 20+, no dependency) handles case, punycode, user info, fragments, backslashes and ports correctly (probe: `new URL("https://user@evil.net#@example.com").hostname === "evil.net"`). The stored referrer always comes from a header that should be an absolute URL. `Origin: null` and other unparseable values throw in `URL` and become a rejection.
- **Public API stability.** `getClientReferrer()` and `getClientReferer()` keep their current string output. Changing them is a separate behavior change, and the `RESPONSE` log and applications may depend on it. The matcher reads `getClientReferrer(true)` and parses it.
- **Placement.** A pure internal class, for example `src/lib/utils/ReferrerMatcher.class.js` marked `@private`, matches `ClientIpResolver` and `ValidationMatcher`. It can be property-tested directly. `ClientRequest.isAuthorizedReferrer()` keeps its signature and delegates.
- **Matching rule.** The port is ignored (D9). A hostname `h` matches an entry `e` when `h === e`, or when `h` ends with `.` + `e` and `h` is not an IP literal. An entry with a leading dot keeps its current meaning: subdomains only (F8). An IP literal (`127.0.0.1`, `[::1]`) only matches exactly, so an entry `0.0.1` cannot match `127.0.0.1`. A trailing-dot host (`example.com.`) is a different origin to a browser and stays rejected, as today.
- **Performance.** Entries are normalized once in `init()` and the referrer is parsed once per request and cached on the instance. `isAuthorizedReferrer()` is called at least twice per request today, plus once more from `finalize()` after the fix.
- **Response.** `finalize()` keeps `Referrer-Policy` and `Vary: Origin` whenever an allow-list is set (`Vary` must not depend on acceptance, or shared caches mix responses), and adds ACAO only when `this._clientRequest.isAuthorizedReferrer()` is true.
- **Tests.**
  - Unit: the issue's 5 rows, F1 to F8 cases, leading-dot entries, IP literals, IDN, `Origin: null`, uppercase, ports, ignored entries and their warning, string and non-array `referrers`, ACAO present or absent, `http` reflected for loopback hosts only (including the normalized forms `127.1` and `[0:0:0:0:0:0:0:1]`), `generateResponseForAPIGateway()` with and without `clientRequest`, with an accepted and a rejected referrer, on 200 and 304, with an upstream `vary` header, and the one-time warning.
  - Property: (P1) for any label `x` and allow-listed `e`, `x + e` with no dot separator is rejected unless it equals `e`; (P2) any `sub + '.' + e` is accepted; (P3) ACAO is absent whenever `isAuthorizedReferrer()` is false; (P4) case and port variations give the same result as the base host. Generators must build hosts safe by construction rather than filter on the matcher (steering: `test-execution-monitoring.md`, "Gate predicate vs the predicate under test"). Hostname generators with `.` separators should be checked against the "Finding new audit candidates" guidance.
  - Existing tests listed in section 3 should pass unchanged, including the 401 status tests, which keep their assertions; only the comment in `validation-reason-property-tests.jest.mjs:215-218` is reworded to state the documented reason (D17). `preservation-property-tests.jest.mjs:292` will now log the ignored-entry warning for `https://allowed-domain.com` and still reject, as it expects. If any other test changes, that is a behavior change to report.
- **Docs to update.** `docs/01-advanced-implementation-for-web-service/request-validation.md:101-104` and `configuration-options.md:12-13` (replace "matches from right to left" with the exact rule, list `subdomain.example.com` correctly as redundant), `best-practices.md:241`, `response-management.md:374` (ACAO only for an accepted referrer), `docs/00-example-implementation/example-validations.js:38`, `docs/features/tools/request-validation.md` if it describes matching, JSDoc of `init()` `options.referrers`, the JSDoc and `.d.ts` for `isAuthorizedReferrer()` and `requiresValidReferrer()` (F11), the JSDoc and `.d.ts` of `generateResponseForAPIGateway()` for the new `clientRequest` parameter (D16), and the `getValidationReason()` JSDoc and request-validation docs: a referrer failure reports 401 with `Forbidden` and `Unauthorized`, and why (D17). The request-validation docs also say to list `localhost` only in development stages (D15).

### 4.3 Cloud engineering

- **Where it lands.** Lambda code only. No templates, IAM, KMS, or parameters change. CloudFront and API Gateway pass `Referer` and `Origin` through; neither changes how the package reads them.
- **Caching at the edge.** Responses already carry `Vary: Origin` when an allow-list is set. Keeping it unconditional means a CloudFront or browser cache cannot serve an accepted response's ACAO to a rejected origin. CloudFront only varies on `Origin` when the cache policy includes it; that is application configuration and is unchanged.
- **Behavior across stages.** Developers who test from `localhost:3000` or a non-default port with `referrers: ['localhost']` are rejected today (F5). They are accepted after the fix (D9). Browsers on `http://localhost` get an `https://` ACAO and fail CORS today (F6); After the fix they get `http://localhost:3000` (D15).
- **Observability.** A rejected referrer is visible today only through the application's handling of `isValid()` and the referrer column of the `RESPONSE` log line. No metric is added. One-time warnings at `init()` for ignored entries and a non-array `referrers` are new, plus a one-time warning from `generateResponseForAPIGateway()` when an allow-list is set and no `clientRequest` is passed (D16).
- **Atlantis CloudFront.** The Atlantis network template's distribution rewrites 403 and 404 to its landing page with HTTP 200, per the package docs (F13). This is why a referrer failure keeps reporting 401 (D17). This review did not re-check the template; it relies on `docs/features/tools/README.md:1395`.
- **Rollout and rollback.** Applications get the fix by upgrading the package. Rollback is pinning v1.4.1. The behavior change (look-alikes rejected) is called out in the CHANGELOG so operators can check allow-lists that relied on suffix matching, for example an entry `example.com` intended to admit `myexample.com`.
- **Cost and scaling.** One `URL` parse per request, no I/O. Negligible.

## 5. Gaps and observations

- **Gaps in the issue.** It does not address leading-dot entries (F8), entries that are not bare hostnames, IP literals, the missing-referrer crash (F1), the empty-entry and string-config fail-opens (F2, F3), or the fact that ignoring the port widens acceptance. All are now decided (D4 and D9 to D12).
- **Assumption.** Browsers send `Referer` and `Origin` with lowercase, punycode hosts and without user info or fragments. This follows the Fetch and Referrer Policy specs and was not re-checked against browser behavior in this review; the matcher normalizes anyway, so the fix does not depend on it.
- **Contradiction in the docs.** Two pages say "matches from right to left" and list `subdomain.example.com` next to `example.com`, which suggests subdomains need their own entry. Others say `example.com` covers subdomains. The fix makes the "and subdomains" pages true and the right-to-left pages need rewording.
- **Not verified at runtime.** No deployed stage was exercised. Nothing in this fix needs a live check: the change is pure request parsing, and the probes above reproduce it in-process.
- **Version.** `package.json` is `1.4.2` and `CHANGELOG.md` has `## v1.4.2 (unreleased)`, so the spec prefix is valid. Narrowing what is accepted is a changed default behavior, which AGENTS.md section 2.2 classes as MAJOR. Every other security entry in this unreleased section ships as a PATCH with an explicit departure note. This fix does the same (D8). The new optional `clientRequest` parameter (D16) is also MINOR under section 2.2 and is covered by the same note.


## 6. Proposed approach

1. **Internal matcher** (`src/lib/utils/ReferrerMatcher.class.js`, `@private`, not exported).
   - `normalizeEntries(referrers)`: a string becomes a one-item list, and any other non-array becomes an empty list, each with a one-time warning (D12). Each entry is trimmed and lowercased. `*` stays the wildcard. A leading-dot entry means subdomains only (D4). Empty entries are dropped. An entry that is not a bare hostname (it has a scheme, path, port, `*.` prefix or other character a hostname cannot hold) is ignored with a one-time warning that names the entry and says to use a bare hostname or a leading dot (D10).
   - `parseReferrer(referrer)`: `new URL(referrer)`. Reject on a throw or a scheme other than `http:` and `https:`. Return the hostname, the host with any non-default port, the scheme, and whether the hostname is an IP literal.
   - `matches(parsed, entries)`: the hostname equals an entry, or ends with `.` + entry when it is not an IP literal. The port is ignored (D9).
   - `allowOrigin(parsed)`: the `Access-Control-Allow-Origin` value for an accepted referrer. For an `https` referrer it is `https://` + host. For an `http` referrer it is `http://` + host when the hostname is a loopback host (`localhost`, a name ending in `.localhost`, an address in `127.0.0.0/8`, or `[::1]`, checked on the hostname as the `URL` parser normalizes it), and no value otherwise (D15).
   - `accessControlAllowOrigin(clientRequest)`: returns the `allowOrigin()` value when `clientRequest.isAuthorizedReferrer()` is true, else `null`. `Response.finalize()` and `generateResponseForAPIGateway()` both use it, so the two paths cannot drift.
2. **`ClientRequest`.**
   - `init()` keeps storing the original value for `getReferrerWhiteList()` and `info()`, unchanged, and stores a private normalized copy for matching.
   - `isAuthorizedReferrer()` keeps its signature, delegates to the matcher, and caches the result per instance. A missing or unparseable referrer returns `false` (D11).
   - Validation status and messages for a referrer failure are unchanged: 401, with `Forbidden` and `Unauthorized`. `hasNoAuthorization()` keeps its return value. The `getValidationReason()` JSDoc states this and the Atlantis reason (D17).
   - JSDoc for `isAuthorizedReferrer()` and `requiresValidReferrer()`, updated JSDoc for `init()` `options.referrers`, and declarations of both methods in `types/lib/tools/index.d.ts` (F11).
3. **`Response.finalize()`.** With an allow-list set: add `Referrer-Policy` and `Vary: Origin` as today, and add `Access-Control-Allow-Origin` only when `accessControlAllowOrigin()` returns a value. With `*`: unchanged (`Access-Control-Allow-Origin: *`).
4. **`Cache.generateResponseForAPIGateway()`** gets an optional `parameters.clientRequest` (D16). With `*`: unchanged (`access-control-allow-origin: *`). With an allow-list set, `access-control-allow-origin` is never `*`, and `Origin` is appended to any `vary` header from the cached response instead of replacing it:
   - `clientRequest` passed: `access-control-allow-origin` is the `accessControlAllowOrigin()` value, or absent when it returns `null`.
   - `clientRequest` not passed, or a value without an `isAuthorizedReferrer` function: the header is absent, and a one-time warning per cold start names the `clientRequest` parameter.
   - The same headers apply to a 304. The JSDoc and `types/lib/dao-cache.d.ts` declare the parameter as `tools.ClientRequest`, which that file already imports.
5. **Tests** per 4.2: unit and property tests for the matcher, `ClientRequest` integration tests for the issue's table and F1 to F8, `finalize()` tests for ACAO presence, absence, scheme and value, `generateResponseForAPIGateway()` tests per 4.2, and the existing validation-reason tests unchanged apart from the reworded comment.
6. **Docs** per 4.2, and one CHANGELOG `### Security` entry in `v1.4.2 (unreleased)` per `changelog-convention-package.md`. It says that look-alike domains are now rejected, that a missing referrer is rejected, that ACAO is sent only for an accepted referrer, that `http` is reflected only for loopback hosts, what happens with ignored entries, the new `clientRequest` parameter of `generateResponseForAPIGateway()` and what applications on that path must pass to keep CORS working, what operators should check, and the affected range v1.2.2 through v1.4.1. It carries the PATCH departure note (D8) and no GHSA link until publication (D14).
7. **Advisory draft.** `security-advisory.md` in this directory as the final task, laid out by the GitHub advisory form's fields, with the patched version 1.4.2 (D13). Publishing it stays with you.

**Alternatives considered.**
- *Keep the string parse from `getClientReferrer()` and only change the comparison.* Smaller, but leaves F7 (attacker-shaped values) and case and port handling to ad hoc string code. Not chosen.
- *Change `getClientReferrer()` to return the parsed hostname.* Fixes everything in one place but changes a public method's output and the `RESPONSE` log. Not chosen (D3).
- *Regex per entry.* Harder to reason about and a ReDoS surface if entries are ever user-shaped. Not chosen.
- *Match on `Origin` instead of `Referer` when both exist.* Changes which header decides validity. Browsers send the same origin in both, so the ACAO built from the validated value matches the `Origin` a browser compares it with. Not chosen.

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| F1: reject a missing referrer instead of throwing | Include (D11) | Same line of code | S | S |
| F2: empty entry accepts everything | Include | Closed by the new matcher; add a test | S | S |
| F3: string `referrers` matched per character | Include (D12) | Fail-open misconfiguration on the same input | S | S |
| F7: build ACAO from the parsed host | Include | Removes attacker-shaped header values | S | S |
| F8: keep leading-dot entries as "subdomains only" | Include (D4) | Otherwise the fix breaks a working configuration | S | S |
| F11: JSDoc and `.d.ts` for `isAuthorizedReferrer()` and `requiresValidReferrer()` | Include | AGENTS.md requires JSDoc on changed public APIs | S | S |
| S1: ACAO scheme for `http` origins (F6) | Include (D7, D15) | Loopback hosts only | S | S |
| S2: `generateResponseForAPIGateway()` sends `*` regardless of the allow-list (F9) | Include (D7, D16) | Optional `clientRequest`, fail closed without it | M | M |
| S3: a referrer failure reports 401 rather than 403 (F10) | Include (D7, D17) | Documentation only; 401 kept because of F13 | S | S |
| N1: `info().referrerWhiteList` returns the stored array by reference, so a caller can mutate it | Note | Present before this change; the normalized private copy means mutation no longer affects matching | S | S |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| An application relied on suffix matching (an entry `example.com` admitting `myexample.com`) | CHANGELOG entry names the change and tells operators to list every domain |
| Ignoring the port admits any port on an allow-listed host (D9) | Documented in the CHANGELOG and the request-validation docs |
| An entry such as `https://example.com` was silently inert and is now ignored with a warning, so a list made only of such entries rejects every referrer | Same outcome as today (they never matched); the warning names each ignored entry |
| A missing referrer is rejected (D11), which blocks server-to-server callers | They crash today (F1), so no working caller loses access; documented |
| An application that calls `generateResponseForAPIGateway()` with an allow-list loses its CORS header until it passes `clientRequest` (D16) | One-time warning names the parameter; CHANGELOG and JSDoc show the call; the method is not in the user docs, so few applications are likely affected |
| `localhost` left in a production allow-list (D15) | Docs say to list it only in development stages |
| A property generator filters on the matcher and becomes vacuous | Build look-alike and subdomain hosts by construction; review against the steering rules |
| The fix is visible on public `dev` before the advisory is published | Neutral commit messages; no GHSA ID in public text until published (D14); spec files stay git-ignored |
| `Vary: Origin` made conditional, or a cached `vary` header overwritten | Tests for both responses and for an upstream `vary` value |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| D1 | Accept a referrer hostname only when it equals an entry or ends with `.` + entry; compare lowercased, punycode-normalized hostnames | Matches the documented "example.com and *.example.com" and the issue's suggestion. Proposed in Round 1, not vetoed. |
| D2 | Parse the referrer with the WHATWG `URL` parser; reject unparseable values and schemes other than `http:` and `https:` | Correct handling of user info, fragments, backslashes and IDN (F7) with no dependency. Not vetoed. |
| D3 | `getClientReferrer()`, `getClientReferer()` and `getReferrerWhiteList()` keep their current output | Public API stability (AGENTS.md 2.1). Not vetoed. |
| D4 | A leading-dot entry means subdomains only; IP literals match exactly only | Preserves a working configuration (F8). Not vetoed. |
| D5 | ACAO is sent only for an accepted referrer and is built from the parsed host; `Referrer-Policy` and `Vary: Origin` stay unconditional when an allow-list is set | Closes the reflection in C3 and keeps caches correct. Not vetoed. |
| D6 | The matcher is an internal class in `src/lib/utils/`, not exported | AGENTS.md 3.4; follows `ClientIpResolver`. Not vetoed. |
| D7 | S1, S2 and S3 are folded into this spec (Q7) | Your answer. Each needed a design decision, raised as Q8 to Q10. |
| D8 | Ship as a PATCH in v1.4.2 with the AGENTS.md 2.2 departure note (Q1, A) | Consistent with the rest of the v1.4.2 security entries |
| D9 | Ignore the port when matching; ACAO keeps a non-default port (Q2, A) | The allow-list is a list of domains |
| D10 | Ignore entries that are not bare hostnames, with a one-time warning at `init()` (Q3, B) | No widening from the fix itself; the misconfiguration becomes visible |
| D11 | Reject a request with no `Referer` and no `Origin` when an allow-list is set (Q4, A) | Fail-closed; no working traffic is lost because such requests throw today |
| D12 | A string `referrers` becomes a one-item list; any other non-array becomes an empty list; each warns once (Q5, A) | Honors a single-domain string, fails closed otherwise |
| D13 | Draft `security-advisory.md` in this directory as the final task (Q6, A) | Follows the 1.4.1 precedent; stays local |
| D14 | The CHANGELOG entry has no GHSA link until the advisory is published | The plan's stated default under Q6; you did not override it |
| D15 | ACAO reflects `http` only for loopback hosts; other `http` referrers stay valid but get no ACAO (Q8, B) | Fixes local development without letting `http` pages on production domains read responses |
| D16 | `generateResponseForAPIGateway()` takes an optional `clientRequest`; with an allow-list set it never sends `*`, and without `clientRequest` it omits the header and warns once (Q9, A) | Closes the bypass by default and gives applications a one-line fix |
| D17 | A referrer failure keeps reporting 401 with `Forbidden` and `Unauthorized`; only the documentation and a test comment change (Q10, A) | The Atlantis distribution rewrites 403 to a 200 landing page (F13) |

## 10. Open questions and recommendations

No open questions.

Round 1 (Q1 to Q7) produced D7 to D14, and Round 2 (Q8 to Q10) produced D15 to D17. Section 9 is the record of every answer.
