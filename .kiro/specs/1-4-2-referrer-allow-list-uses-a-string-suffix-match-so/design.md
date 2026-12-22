# Design Document

> **Confidential**: This directory is excluded from git by its `.gitignore` (unpublished advisory GHSA-qvp2-w3p9-j6p7). Keep this file out of commits, PRs and issue text until the fix is released and the advisory is published.

## Overview

This design moves every referrer decision into a new internal static class, `ReferrerMatcher` (`src/lib/utils/ReferrerMatcher.class.js`). The class normalizes the `referrers` allow-list once per `ClientRequest.init()` call, parses the stored referrer with the WHATWG `URL` parser once per request, and accepts a hostname only when it equals an entry or ends with `.` plus the entry (Req 1 to 4). It also computes the `Access-Control-Allow-Origin` value (ACAO) for a request and edits the CORS headers of a response (Req 5).

Three existing files call it:

- `ClientRequest.isAuthorizedReferrer()` delegates to the matcher and no longer throws when there is no referrer (Req 3.7, 4).
- `Response.finalize()` sends ACAO only for an accepted referrer (Req 6).
- `Cache.generateResponseForAPIGateway()` stops sending `*` while an allow-list is set and takes an optional `parameters.clientRequest` (Req 7).

The rest is JSDoc, two `.d.ts` files, a reworded comment in one existing test, new tests, user documentation, the CHANGELOG entry and a draft advisory.

Requirement numbers refer to [requirements.md](requirements.md). F, C, D and N numbers refer to [PLAN.md](PLAN.md). Line numbers refer to `dev` at `22ef999`.

## Design goals

1. **One rule, one place.** Matching, parsing and the ACAO value live only in `ReferrerMatcher`. `ClientRequest`, `Response` and `Cache` call it and hold no matching logic of their own (Req 1.7).
2. **Fail closed on bad input.** A missing, empty or unparseable referrer, a non-array allow-list, and an entry that is not a bare hostname all lead to rejection, never to acceptance (Req 2.3, 2.8, 3.2 to 3.4).
3. **Never throw on request data.** Every matcher method is total, so the `ClientRequest` constructor can't throw because of a referrer (Req 1.5, 3.7, 4.11).
4. **The public API doesn't move.** Signatures, return types, exports and the values of `getClientReferrer()`, `getReferrerWhiteList()` and `info()` stay the same. The only addition is the optional `clientRequest` property (Req 10).
5. **Header values come from the parser.** ACAO is built from `URL.protocol` and `URL.host` of an accepted referrer, never from the raw header (Req 5.6, F7).
6. **No new dependency.** The global `URL` class and `node:net` `isIP()` are the only tools (Req 1.4).

## Pre-design measurements

Measured on the development machine with Node.js 24.13.0, fast-check 4.11.1 and Jest 30.5.2 on 2026-12-22. No network or AWS calls.

| Finding | Consequence for the design |
|---|---|
| `new URL()` lowercases and punycodes the hostname: `https://EXAMPLE.COM/x` → `example.com`; `https://bücher.example/` → `xn--bcher-kva.example` | Matching compares `URL.hostname` with entries normalized through the same parser (Req 2.7, 4.7) |
| `URL.hostname` drops the port and `URL.host` keeps a non-default one: `https://example.com:443/` → host `example.com`; `https://example.com:8443/` → `example.com:8443`; `https://example.com:80/` → `example.com:80` | Match on `hostname` (Req 4.6). Build ACAO from `host` (Req 5.3) |
| IPv4 shorthand and IPv6 forms are normalized: `http://127.1/` → `127.0.0.1`; `http://[0:0:0:0:0:0:0:1]:3000/` → hostname `[::1]`, host `[::1]:3000`; `https://0x7f.1/` → `127.0.0.1` | Loopback and IP-literal checks run on the normalized hostname (Req 5.4, glossary) |
| `https://user@evil.net#@example.com` → hostname `evil.net`; `https://evil.net\example.com` → `evil.net`; `https://evil.net?.example.com` → `evil.net` | F7 is closed by parsing (Req 3.5) |
| `new URL("null")` and `new URL("example.com")` throw `ERR_INVALID_URL`. `ftp:`, `file:` and `javascript:` URLs parse | A throw rejects (Req 3.3). The scheme check rejects the others (Req 3.4) |
| `https://example.com./x` → hostname `example.com.` | A trailing dot fails both the equality and the `.` + entry test, with no special case (Req 4.8) |
| For entries parsed as `http://` + entry: `*.example.com` parses with hostname `*.example.com`; `example.com:80` parses with the port dropped; `a..b` and `example.com.` parse; `ex%61mple.com` becomes `example.com`; a tab inside an entry is removed; a 64-character label parses | The parser alone does not decide what a bare hostname is. Entries are checked before parsing (no `:` outside brackets, no `/ \ ? # @ % * [ ]`, whitespace or control character) and after it (labels `[a-z0-9_-]{1,63}` joined by single dots, or an IP literal) |
| `0.0.1` parses as `0.0.0.1`, `1.2.3` as `1.2.0.3`, `1.2.3.4.5` throws | Numeric entries become IP literals that match only exactly, so `0.0.1` can't match `127.0.0.1` |
| `isIP("127.0.0.1")` is 4, `isIP("[::1]")` is 0, `isIP("::1")` is 6 | A hostname is an IP literal when it starts with `[` or `isIP()` returns 4 |
| `http://[::ffff:127.0.0.1]/` → hostname `[::ffff:7f00:1]` | Not a loopback host under the glossary; an IPv4-mapped address gets no `http` ACAO |
| One successful parse takes about 0.25 µs, a failing parse (a throw) about 2.6 µs | One parse per request is negligible next to a Lambda invocation |
| A prototype of the matcher in this design gives the five rows of Req 4.9 exactly: accepted, accepted, rejected, rejected, rejected | The rule below is the one the requirements describe |
| The label generator in [Correctness properties](#correctness-properties) gave 300,000 hostnames (100,000 each of entry, subdomain and look-alike shapes) with 0 that failed `new URL("https://" + h + "/").hostname === h && isIP(h) === 0` | Generators are valid by construction. A local premise test guards it |
| A label beginning `xn--` that is not valid punycode makes `URL` throw | Generated labels start with `q`, so none can begin `xn--` |
| `Cache.generateResponseForAPIGateway()` reads only `this.getResponse()`, `this.getCacheControlHeaderValue()` and `this.getSourceStatus()`, no private field | Unit tests call `Cache.prototype.generateResponseForAPIGateway.call(stub, parameters)` with no `Cache.init()` |
| `Cache.init({ inMemoryOnly: true })` and `CacheableDataAccess.getData()` with a stubbed origin ran in-process with no AWS call. `headersToRetain: "vary"` kept an upstream `vary`, under a lowercase key | The integration test runs in-process in its own Jest file, with no child process |
| `getResponse()` returns the cached headers object itself, and `generateResponseForAPIGateway()` writes into it with `Object.assign` (pre-existing) | Header edits are idempotent: ACAO is removed and set again on every call, and `Origin` is appended to `vary` only when it is not already listed |
| Cached header keys are lowercase (`dao-cache.js:2970-2977`), and an application can retain `access-control-allow-origin` through `headersToRetain` | With an allow-list set, every key equal to `access-control-allow-origin` in any case is removed before the computed value is set |
| `DebugAndLog.warn()` is `async` and called without `await` by `ClientIpResolver` | The matcher does the same; Jest spies on `DebugAndLog.warn` see the call |
| ESLint baseline: `ClientRequest.class.js` 0, `Response.class.js` 0, `dao-cache.js` 20 errors (`no-async-promise-executor` 11, `no-undef` 5, `no-useless-assignment` 2, `no-case-declarations` 1, `no-unused-vars` 1), `test/request/validation-reason-property-tests.jest.mjs` 0, `docs/00-example-implementation/example-validations.js` 1 (`no-useless-escape`, line 77). The two `.d.ts` files are outside the ESLint config | The baseline for Req 9.10. Existing errors stay; the count must not grow |
| `jest.config.mjs` matches `**/test/**/*.jest.mjs` and sets `restoreMocks: true`. `test/types/tsconfig.json` includes `test/types/*.ts` | New test directories and a new type-consumer file need no configuration change |
| No test asserts an ACAO value or a look-alike acceptance. Only `test/response/cache-header-preservation-property-tests.jest.mjs:35` names the header, in a set of reserved names | Existing tests keep their outcomes (Req 9.2) |

## Architecture

### Current

```
ClientRequest.init(options)
  #validations.referrers = options.referrers (or options.validations.referrers)   no checks

ClientRequest constructor → #validate()
  isAuthorizedReferrer()
    "*" in list → true
    else for each entry: getClientReferer().endsWith(entry)   throws when the referrer is null
  hasNoAuthorization() → calls isAuthorizedReferrer() again

Response.finalize()
  allow-list set: Referrer-Policy, Vary: Origin,
                  Access-Control-Allow-Origin: "https://" + getClientReferrer()   accepted or not
  else:           Access-Control-Allow-Origin: *

Cache.generateResponseForAPIGateway(parameters)
  access-control-allow-origin: *                                                  always
```

### New

```
ClientRequest.init(options)
  #validations.referrers = the value as given                                     unchanged
  #referrerRules = ReferrerMatcher.normalizeEntries(that value)                   once per init() call

ClientRequest constructor → #validate()
  isAuthorizedReferrer()
    #referrerRules.hasWildcard → true
    else ReferrerMatcher.isAllowed(ReferrerMatcher.getParsedReferrer(this), #referrerRules.entries)
  hasNoAuthorization()                                                            unchanged

ReferrerMatcher.getParsedReferrer(clientRequest)
  WeakMap hit → parsed value
  else parseReferrer(clientRequest.getClientReferrer(true)) → store → return     one parse per instance

Response.finalize()
  allow-list set: Referrer-Policy, Vary: Origin                                   unchanged
                  setAllowOriginHeader(headers, "Access-Control-Allow-Origin",
                                       accessControlAllowOrigin(clientRequest))   value or no header
  else:           Access-Control-Allow-Origin: *                                  unchanged

Cache.generateResponseForAPIGateway(parameters)
  allow-list not set: access-control-allow-origin: *                              unchanged
  allow-list set:     setAllowOriginHeader(headers, "access-control-allow-origin",
                                           value from parameters.clientRequest, or null with a one-time warning)
                      appendVaryOrigin(headers)
```

### Files

| File | Change | Requirements |
|---|---|---|
| `src/lib/utils/ReferrerMatcher.class.js` (new) | The matcher | 1 to 5 |
| `src/lib/tools/ClientRequest.class.js` | Require the matcher; `#referrerRules`; `init()` normalizes; `isAuthorizedReferrer()` and `requiresValidReferrer()` delegate; JSDoc for both, for `init()` `options.referrers`, and for `getValidationReason()` | 1.7, 2, 3.6, 3.7, 4, 8, 11.1 |
| `src/lib/tools/Response.class.js` | Require the matcher; ACAO through the matcher in `finalize()`; JSDoc of `finalize()` | 1.7, 6 |
| `src/lib/dao-cache.js` | Require the matcher; `parameters.clientRequest`; no `*` with an allow-list; `vary`; one-time warning; JSDoc | 1.7, 7 |
| `types/lib/tools/index.d.ts` | Declare `isAuthorizedReferrer()` and `requiresValidReferrer()`; doc comments of `init()`, `getReferrerWhiteList()` and `getValidationReason()` | 10.4, 11.2 |
| `types/lib/dao-cache.d.ts` | `clientRequest?: tools.ClientRequest`; doc comment | 7.9, 10.4 |
| `test/request/validation-reason-property-tests.jest.mjs` | Comment at lines 215 to 218 only | 9.2 |
| `test/helpers/referrer-host-arbitraries.mjs` (new) | Hostname, entry and referrer arbitraries | 9.5 |
| `test/request/referrer/unit/` (4 new files) | Matcher and `ClientRequest` unit tests | 9.3 |
| `test/request/referrer/property/referrer-matcher-property-tests.jest.mjs` (new) | P1, P2, P4, P5, P6 and the generator premise | 9.4, 9.5 |
| `test/response/response-referrer-cors-unit-tests.jest.mjs` (new) | `finalize()` headers | 9.3 |
| `test/response/response-referrer-cors-property-tests.jest.mjs` (new) | P3 through `finalize()` | 9.4 |
| `test/cache/cache-api-gateway-cors-unit-tests.jest.mjs` (new) | `generateResponseForAPIGateway()` headers | 9.3 |
| `test/cache/cache-api-gateway-cors-warning-unit-tests.jest.mjs` (new) | The one-time warning, in its own module instance | 9.3, 9.6 |
| `test/cache/cache-api-gateway-cors-integration-tests.jest.mjs` (new) | In-memory cache, real `ClientRequest`, 200 and 304 | 9.3 |
| `test/cache/cache-api-gateway-cors-property-tests.jest.mjs` (new) | P3 through `generateResponseForAPIGateway()` | 9.4 |
| `test/types/consumer-referrer.ts` (new) | Compiles the new declarations | 9.10 |
| `docs/01-advanced-implementation-for-web-service/request-validation.md` | Rewritten "Referrer Validation" section; line 15 | 11.3, 11.6, 11.7 |
| `docs/01-advanced-implementation-for-web-service/configuration-options.md` | Lines 12 to 13 | 11.3 |
| `docs/01-advanced-implementation-for-web-service/best-practices.md` | Line 241 | 11.4 |
| `docs/01-advanced-implementation-for-web-service/response-management.md` | Line 374 and a sentence after the list | 11.4 |
| `docs/00-example-implementation/example-validations.js` | JSDoc at lines 32 to 38 | 11.4 |
| `docs/features/tools/request-validation.md` | One paragraph after the Quick Start example | 11.5, 11.6 |
| `CHANGELOG.md` | One `### Security` entry under `v1.4.2 (unreleased)` | 12.1 to 12.4 |
| `.kiro/specs/1-4-2-referrer-allow-list-uses-a-string-suffix-match-so/security-advisory.md` (new) | Draft advisory | 12.5, 12.6 |

## Components and interfaces

### ReferrerMatcher

```javascript
// src/lib/utils/ReferrerMatcher.class.js
"use strict";
const { isIP } = require("node:net");
const DebugAndLog = require("../tools/DebugAndLog.class.js");

const WILDCARD = "*";
const ACAO_HEADER_KEY = "access-control-allow-origin";
const HOSTNAME_LABELS = /^[a-z0-9_-]{1,63}(?:\.[a-z0-9_-]{1,63})*$/;
const BRACKETED_IPV6 = /^\[[0-9a-f:.]+\]$/;
const NOT_IN_A_BARE_HOSTNAME = /[\s/\\?#@:%*[\]]/;

/** Parsed referrer per request object. Entries are collected with the request. */
const parsedReferrers = new WeakMap();

/** Values already warned about, per warning kind. Lives for the module instance. */
const warned = { stringList: new Set(), notArray: { values: new Set(), objects: new WeakSet() }, entry: { values: new Set(), objects: new WeakSet() } };

class ReferrerMatcher {
	static normalizeEntries(referrers) { }               // → { hasWildcard, entries }
	static parseReferrer(storedReferrer) { }             // → { scheme, hostname, host, isIpLiteral } | null
	static getParsedReferrer(clientRequest) { }          // → parsed referrer | null, one parse per object
	static isAllowed(parsedReferrer, entries) { }        // → boolean
	static isIpLiteral(hostname) { }                     // → boolean
	static isLoopbackHost(hostname) { }                  // → boolean
	static allowOriginFor(parsedReferrer) { }            // → string | null
	static isClientRequestLike(value) { }                // → boolean
	static accessControlAllowOrigin(clientRequest) { }   // → string | null
	static setAllowOriginHeader(headers, headerName, value) { }   // → void
	static appendVaryOrigin(headers) { }                 // → void
}

module.exports = ReferrerMatcher;
```

The class has no instance members and no reset. The JSDoc of the class carries `@private`, and every static method has a description, `@param` tags named as in the signature, `@returns` and an `@example` (Req 1.3). No method throws, so none has `@throws`. The module requires only `node:net` and `DebugAndLog` (Req 1.4). It is not exported from `src/index.js` or `src/lib/tools/index.js` and has no declaration in `types/` (Req 1.2).

`normalizeEntries()` is the only method that logs, and it is called only from `ClientRequest.init()`. No method logs per request (Req 1.6). No message contains a referrer value, an allow-list entry or a header value (Req 1.6.1). See [Warnings](#warnings).

#### `normalizeEntries(referrers)`

Returns a frozen `{ hasWildcard: boolean, entries: ReadonlyArray<Entry> }`, where each `Entry` is a frozen `{ hostname: string, suffix: string, isSubdomainsOnly: boolean, isIpLiteral: boolean }` and `suffix` is `"." + hostname`, computed once so matching allocates nothing. The input is never modified, so a frozen array such as `test/helpers/test-validations.js` works.

1. Choose the items (Req 2.1 to 2.3):
   - An array: its items.
   - A string: `[referrers]`, and warning `stringList` for that string.
   - Anything else (`null`, `undefined`, a number, an object, a function): no items, and warning `notArray`.
2. For each item at index `i`:
   1. Exactly `"*"`: set `hasWildcard` (Req 2.4).
   2. Not a string: warning `entry` with reason "it is not a string" (Req 2.8).
   3. `candidate = item.trim().toLowerCase()`. Empty: drop it with no warning (Req 2.5).
   4. `candidate === "*"`: warning `entry`, reason "only an entry that is exactly * is the wildcard" (Req 2.8).
   5. A leading `.`: `isSubdomainsOnly = true`; remove that one dot (Req 2.6).
   6. Pre-check. Reject when `candidate` is empty, holds a character with code 0x00 to 0x1F or 0x7F (checked by character code, as `ClientIpResolver` does, because ESLint's `no-control-regex` flags a regex), or, unless it matches `BRACKETED_IPV6`, matches `NOT_IN_A_BARE_HOSTNAME`. This keeps a scheme, user info, port, path, query, fragment, `%` escape, `*` and stray brackets out before the parser can drop or decode them.
   7. Parse `new URL("http://" + candidate + "/")` inside `try`. A throw, `url.host !== url.hostname`, or `url.pathname !== "/"` rejects. Otherwise `hostname = url.hostname`, which is the punycode, lowercase, dotted-decimal form (Req 2.7).
   8. Post-check. `isIpLiteral = ReferrerMatcher.isIpLiteral(hostname)`. Reject when the hostname is not an IP literal and does not match `HOSTNAME_LABELS` (empty labels, a trailing dot, a 64-character label, `*`).
   9. An IP literal with `isSubdomainsOnly`: warning `entry`, reason "a leading dot cannot be used with an IP address" (Req 2.8).
   10. Any rejection in steps 6 to 8: warning `entry`, reason "it is not a bare hostname".
   11. Otherwise add the entry.

Duplicates are kept; they cost one comparison each. With `hasWildcard` set the entries are still built and still warn, so a list such as `['*', 'https://example.com']` reports its mistake before the wildcard is removed.

`ClientRequest.requiresValidReferrer()` returns `!hasWildcard`. For an array, `hasWildcard` is true exactly when an item is `"*"`, which is what `Array.prototype.includes("*")` tests in v1.4.1, so the result is the same for every array (Req 2.12, P6).

#### `parseReferrer(storedReferrer)`

```javascript
if (typeof storedReferrer !== "string" || storedReferrer === "") { return null; }   // Req 3.2
let url;
try { url = new URL(storedReferrer); } catch { return null; }                       // Req 3.3
if (url.protocol !== "https:" && url.protocol !== "http:") { return null; }          // Req 3.4
return Object.freeze({
	scheme: url.protocol,
	hostname: url.hostname,
	host: url.host,
	isIpLiteral: ReferrerMatcher.isIpLiteral(url.hostname)
});
```

`https:` and `http:` are special schemes, so `hostname` is never empty when the parse succeeds. User info, path, query and fragment are not read (Req 3.5).

#### `getParsedReferrer(clientRequest)`

Returns `null` when `clientRequest` is not a non-null object or has no `getClientReferrer` function. Otherwise returns the value stored in `parsedReferrers` for that object, or parses `clientRequest.getClientReferrer(true)`, stores the result (including `null`) and returns it. `isAuthorizedReferrer()`, `finalize()` and `generateResponseForAPIGateway()` all reach the parse through this method, so a request is parsed at most once (Req 3.6). A `WeakMap` keeps the cache off the public object and lets it be collected with the request. The call to `getClientReferrer()` sits inside `try`; a throw stores and returns `null`.

#### `isAllowed(parsedReferrer, entries)`

```javascript
if (parsedReferrer === null || typeof parsedReferrer !== "object" || !Array.isArray(entries)) { return false; }
const { hostname, isIpLiteral } = parsedReferrer;
for (const entry of entries) {
	if (isIpLiteral || entry.isIpLiteral) {
		// >! An IP address matches only itself, so the entry 0.0.1 can't match 127.0.0.1
		if (!entry.isSubdomainsOnly && hostname === entry.hostname) { return true; }
		continue;
	}
	if (!entry.isSubdomainsOnly && hostname === entry.hostname) { return true; }
	// >! A "." before the entry is required, so evilexample.com does not match example.com
	if (hostname.endsWith(entry.suffix)) { return true; }
}
return false;
```

This is Req 4.2 to 4.5. The port never reaches the comparison (Req 4.6), and both sides come from the same parser (Req 4.7). An empty `entries` rejects every referrer (Req 4.10). The loop is linear in the number of entries and uses no regex on request data.

#### `isIpLiteral(hostname)` and `isLoopbackHost(hostname)`

`isIpLiteral(h)`: `typeof h === "string" && (h.startsWith("[") || isIP(h) === 4)`. The parser returns IPv6 in brackets and IPv4 in dotted decimal, so this covers every IP the parser can produce.

`isLoopbackHost(h)`: `h === "localhost"`, `h.endsWith(".localhost")`, `isIP(h) === 4 && h.startsWith("127.")`, or `h === "[::1]"` (the glossary's definition, on the parser's form).

#### `allowOriginFor(parsedReferrer)`

| Parsed referrer | Result |
|---|---|
| `null` or not an object | `null` |
| `scheme === "https:"` | `"https://" + host` (Req 5.3) |
| `scheme === "http:"` and `isLoopbackHost(hostname)` | `"http://" + host` (Req 5.4) |
| `scheme === "http:"`, other hosts | `null` (Req 5.5) |

`host` is `URL.host`, which holds only the hostname, an optional `:` and port digits, so the value contains no user info, path, query, fragment, CR or LF (Req 5.6).

#### `isClientRequestLike(value)` and `accessControlAllowOrigin(clientRequest)`

`isClientRequestLike(value)` is `value !== null && typeof value === "object" && typeof value.isAuthorizedReferrer === "function"`.

```javascript
static accessControlAllowOrigin(clientRequest) {
	try {
		if (!ReferrerMatcher.isClientRequestLike(clientRequest)) { return null; }
		// >! Only an accepted referrer is reflected. A rejected one gets no ACAO header at all
		if (clientRequest.isAuthorizedReferrer() !== true) { return null; }
		return ReferrerMatcher.allowOriginFor(ReferrerMatcher.getParsedReferrer(clientRequest));
	} catch {
		return null;
	}
}
```

This is Req 5.1 and 5.2. `!== true` means a mock returning a truthy non-boolean gets no header. The `catch` covers an `isAuthorizedReferrer` that throws on an object other than a `ClientRequest`; it logs nothing, because it runs per request (Req 1.6) and fails closed. While no allow-list is set, callers ignore the value (Req 5.7).

#### `setAllowOriginHeader(headers, headerName, value)` and `appendVaryOrigin(headers)`

Both do nothing when `headers` is not a non-null object.

`setAllowOriginHeader` deletes every own key whose lowercase form is `access-control-allow-origin`, then sets `headers[headerName] = value` when `value` is a string. Deleting first means a value set earlier, by the application, by an upstream header retained in the cache, or by an earlier call on the same cached headers object, can't survive a rejection.

`appendVaryOrigin` finds the first own key whose lowercase form is `vary`:

- No such key: `headers.vary = "Origin"`.
- A value whose comma-separated tokens, trimmed and lowercased, include `origin`: unchanged.
- Otherwise: `String(value)`, trimmed; `"Origin"` when that is empty, else that value plus `", Origin"`, written back under the same key (Req 7.6).

#### Warnings

Each warning is logged with `DebugAndLog.warn()`, at most once per distinct value per module instance (Req 2.9). Primitive values are remembered in a `Set` and objects in a `WeakSet`. An `init()` that repeats a value logs nothing new.

| Kind | When | Message |
|---|---|---|
| `stringList` | `referrers` is a string | `ClientRequest.init(): referrers should be an array of hostnames. The string given is read as a one-item list.` |
| `notArray` | `referrers` is neither an array nor a string | `ClientRequest.init(): referrers is not an array (received <type>). Every referrer will be rejected. Pass an array of hostnames, or ['*'] to allow every referrer.` |
| `entry` | An item is ignored | `ClientRequest.init(): referrers[<index>] is ignored because <reason>. Use a bare hostname such as example.com, or a leading dot such as .example.com for subdomains only.` |

`<type>` is `null` for `null` and `typeof` otherwise. `<index>` is the item's position, `0` for a string `referrers`. `<reason>` is one of the four fixed phrases in the steps above.

The warning names the item by its position, not by its value. Req 2.8 asks for a warning "naming the item", and SEC-REQ-1.6-EC-532-1-1 asks the matcher to keep allow-list entries out of every diagnostic. The index satisfies both. See [Decisions this design makes](#decisions-this-design-makes).

### `ClientRequest`

```javascript
const ReferrerMatcher = require('../utils/ReferrerMatcher.class');
...
	static #validations = { referrers: ['*'], parameters: {} };                      // unchanged
	/* Normalized copy of #validations.referrers. Built once per init() call. */
	static #referrerRules = ReferrerMatcher.normalizeEntries(ClientRequest.#validations.referrers);
```

**`init(options)`.** The assignments at lines 702 to 716 are unchanged. A local `let referrersChanged = false` is set wherever `referrers` is assigned. After both blocks, `if (referrersChanged) ClientRequest.#referrerRules = ReferrerMatcher.normalizeEntries(ClientRequest.#validations.referrers)`. So the rules are built once per call even when both `options.referrers` and `options.validations.referrers` are present (the deprecated key still wins, as today), and a call without `referrers` keeps the current rules (Req 2.10, 2.13). The `else` branch that throws for a non-object is unchanged. `init(null)` still throws the `TypeError` from `'referrers' in null`, as in v1.4.1.

**`getReferrerWhiteList()` and `info()`** still return `#validations.referrers`, the value as given (Req 2.11, 10.2). Mutating that array no longer changes matching, because matching reads the normalized copy (N1).

**`isAuthorizedReferrer()`**

```javascript
	isAuthorizedReferrer() {
		try {
			const rules = ClientRequest.#referrerRules;
			if (rules.hasWildcard) {
				return true;                                                             // Req 4.1, no parse
			}
			// >! Hostname match on the parsed referrer: equal to an entry or ending with "." + entry
			return ReferrerMatcher.isAllowed(ReferrerMatcher.getParsedReferrer(this), rules.entries);
		} catch (error) {
			DebugAndLog.error(`ClientRequest.isAuthorizedReferrer() failed, so the referrer is rejected: ${error?.name || "Error"}`);
			return false;
		}
	};
```

The decision is computed on each call from the current rules, as in v1.4.1; only the parse is cached. Caching the decision would let a request decided under `['*']` keep `true` after an `init()` that sets a list, while `requiresValidReferrer()` reads the new list, and `finalize()` would then reflect a referrer the list rejects. Each call costs one `WeakMap` lookup and a loop over the entries.

The `catch` is unreachable with the matcher as designed. It logs the error name only, because a message or stack could carry request data (Req 1.6.1), and returns `false` (Req 4.11).

**`requiresValidReferrer()`** returns `!ClientRequest.#referrerRules.hasWildcard` (Req 2.12).

**`hasNoAuthorization()` and `#validate()`** are unchanged. A rejected referrer, including a missing one, still adds `Forbidden` and `Unauthorized` with status 401 (Req 8.1 to 8.4). A request with no `Referer` and no `Origin` now reaches that path instead of throwing (Req 3.7, 8.3).

**JSDoc.**

- `isAuthorizedReferrer()`: description of the rule with accepted and rejected examples; the ignored port; leading-dot entries; IP literals; ignored entries; the string and non-array handling; that a missing or unparseable referrer is rejected while an allow-list is set; `@returns {boolean}`; `@example` (Req 11.1).
- `requiresValidReferrer()`: `false` when the allow-list holds `*`, else `true`; `@returns {boolean}`; `@example`.
- `init()` `options.referrers`: the same rule in one paragraph, typed `{Array<string>}` with a note on strings and other types.
- `getValidationReason()`: a paragraph stating that a referrer failure reports 401 with `Forbidden` and `Unauthorized`, because the Atlantis network template's CloudFront distribution rewrites 403 and 404 to its landing page with status 200 (Req 8.5).

### `Response.finalize()`

Lines 1086 to 1092 become:

```javascript
			if (ClientRequest.requiresValidReferrer()) {
				this.addHeader("Referrer-Policy", "strict-origin-when-cross-origin");
				// >! Vary: Origin is sent whether or not the referrer was accepted, so a shared cache can't serve one origin's response to another
				this.addHeader("Vary", "Origin");
				// >! ACAO only for an accepted referrer, built from the parsed host. A rejected referrer gets no ACAO header
				ReferrerMatcher.setAllowOriginHeader(this._headers, "Access-Control-Allow-Origin", ReferrerMatcher.accessControlAllowOrigin(this._clientRequest));
			} else {
				this.addHeader("Access-Control-Allow-Origin", "*");
			}
```

`Referrer-Policy`, `Vary` (still a plain set, as today), the wildcard branch, the signature and the return value are unchanged (Req 6.1, 6.4, 6.5). The file gains `const ReferrerMatcher = require('../utils/ReferrerMatcher.class');`. The `finalize()` JSDoc gains one sentence: with an allow-list set, `Access-Control-Allow-Origin` is sent only for an accepted referrer.

### `Cache.generateResponseForAPIGateway()`

```javascript
	static #hasWarnedMissingClientRequest = false;
	...
	generateResponseForAPIGateway( parameters ) {
		const ifNoneMatch = ...;                                                        // unchanged
		const ifModifiedSince = ...;                                                    // unchanged
		const requiresValidReferrer = tools.ClientRequest.requiresValidReferrer();
		const response = this.getResponse(false);
		const additionalHeaders = {
			"cache-control": this.getCacheControlHeaderValue(),
			"x-cprxy-data-source": this.getSourceStatus()
		};
		if (!requiresValidReferrer) {
			additionalHeaders["access-control-allow-origin"] = "*";                     // Req 7.2
		}
		... 304 check and status default, unchanged ...
		response.headers = Object.assign(response.headers, additionalHeaders);
		if (requiresValidReferrer) {
			// >! With an allow-list set, never "*": the matching origin for an accepted referrer, or no header
			const clientRequest = parameters.clientRequest;
			let allowOrigin = null;
			if (ReferrerMatcher.isClientRequestLike(clientRequest)) {
				allowOrigin = ReferrerMatcher.accessControlAllowOrigin(clientRequest);
			} else if (!Cache.#hasWarnedMissingClientRequest) {
				Cache.#hasWarnedMissingClientRequest = true;
				tools.DebugAndLog.warn("Cache.generateResponseForAPIGateway(): a referrer allow-list is set but parameters.clientRequest was not given, so access-control-allow-origin is not sent. Pass the ClientRequest: generateResponseForAPIGateway({ ifNoneMatch, ifModifiedSince, clientRequest }).");
			}
			ReferrerMatcher.setAllowOriginHeader(response.headers, "access-control-allow-origin", allowOrigin);
			ReferrerMatcher.appendVaryOrigin(response.headers);
		}
		return response;
	};
```

The CORS block runs after the 304 decision, so a 304 carries the same headers as a 200 (Req 7.7). Status codes, body and the other two headers are unchanged (Req 7.8). The old comment on the `*` line is removed. The file gains `const ReferrerMatcher = require("./utils/ReferrerMatcher.class.js");`.

`parameters.clientRequest` is read with plain property access. An existing caller that passes `{}` or only the conditional headers gets `undefined`, which takes the warning branch (Req 7.1, 7.5). The warning holds no request data and is logged once per module instance.

JSDoc: `@param {tools.ClientRequest} [parameters.clientRequest]`, described as "The request. Required for an `access-control-allow-origin` header while a referrer allow-list is set", a paragraph on the three header outcomes, and a second `@example` that passes `clientRequest` (Req 7.9).

### Types

`types/lib/tools/index.d.ts`, inside `export class ClientRequest`:

```typescript
	/**
	 * Whether the referrer of this request is on the `referrers` allow-list.
	 * ... rule, port, leading dot, IP literals, missing referrer ...
	 * @returns true when no allow-list is set, or when the referrer's hostname equals an entry or ends with "." plus the entry
	 * @example
	 * if (!clientRequest.isAuthorizedReferrer()) { ... }
	 */
	isAuthorizedReferrer(): boolean;
	/**
	 * Whether a `referrers` allow-list is set, meaning it does not contain `*`.
	 * @returns false when the allow-list contains `*`, otherwise true
	 * @example
	 * if (ClientRequest.requiresValidReferrer()) { ... }
	 */
	static requiresValidReferrer(): boolean;
```

Doc comments only for `init()`, `getReferrerWhiteList()` and `getValidationReason()`.

`types/lib/dao-cache.d.ts:509` becomes `generateResponseForAPIGateway(parameters: { ifNoneMatch?: string; ifModifiedSince?: string; clientRequest?: tools.ClientRequest }): ...`, with a doc comment on the parameter. The file already imports `tools` (line 10). These are the only `types/` changes (Req 10.4).

## Execution flows

### A request with an allow-list set

```
new ClientRequest(event, context)
  RequestInfo stores Referer (query removed) or Origin, or null                        unchanged
  #validate() → isAuthorizedReferrer() → getParsedReferrer(this): one URL parse, stored in the WeakMap
             → hasNoAuthorization() → isAuthorizedReferrer(): WeakMap hit, loop over entries
response.finalize() → accessControlAllowOrigin(clientRequest) → isAuthorizedReferrer(): WeakMap hit
                    → getParsedReferrer(): WeakMap hit → allowOriginFor()
```

### A request with the default `['*']`

`isAuthorizedReferrer()` returns `true` without parsing. `finalize()` and `generateResponseForAPIGateway()` send `*` and never call the matcher for a value.

### `ClientRequest.init()` with mistakes

`normalizeEntries()` runs once, logs up to one warning per bad item, and stores the rules. Repeated `init()` calls with the same values log nothing more.

## Error handling

| Condition | Behavior | Requirements |
|---|---|---|
| `referrers` is a string | One-item list; one warning per distinct string | 2.2, 2.9 |
| `referrers` is `null`, `undefined`, a number, an object or a function | No entries, so every referrer is rejected; one warning per distinct value | 2.3, 2.9, 4.10 |
| An item is not a string, not a bare hostname, a dotted IP, or `*` only after trimming | Ignored; one warning per distinct item, naming its index | 2.8, 2.9 |
| An item is empty after trimming | Dropped, no warning | 2.5 |
| No `Referer` and no `Origin` | Stored referrer is `null`; rejected while an allow-list is set; valid as far as the referrer is concerned otherwise | 3.2, 4.1, 8.3 |
| `Origin: null`, a value without a scheme, any other unparseable value | `URL` throws; rejected | 3.3 |
| A scheme other than `http:` or `https:` | Rejected | 3.4 |
| An accepted `http` referrer on a non-loopback host | `isAuthorizedReferrer()` is `true`; no ACAO | 5.5 |
| `clientRequest` passed to `generateResponseForAPIGateway()` is missing or has no `isAuthorizedReferrer` function, with an allow-list set | No ACAO; one warning per module instance | 7.5 |
| `isAuthorizedReferrer()` of a passed object throws or returns a non-boolean | No ACAO, nothing logged | 1.5, 5.2 |
| Unexpected exception inside `ClientRequest.isAuthorizedReferrer()` | `DebugAndLog.error` with the error name only; `false` | 4.11 |
| `init(null)` or a non-object `options.validations` | Throws as in v1.4.1 (outside this spec) | 10.3 |

## Correctness properties

P1, P2, P4, P5 and P6 run in `test/request/referrer/property/referrer-matcher-property-tests.jest.mjs`. P3 runs in `test/response/response-referrer-cors-property-tests.jest.mjs` and `test/cache/cache-api-gateway-cors-property-tests.jest.mjs`. No property test spawns a child process. Each uses at least 100 runs: 200 for P1, P2, P4, P5 and P6, and 100 for P3, which builds a request per run. None passes `seed` (Req 9.5).

### Arbitraries

`test/helpers/referrer-host-arbitraries.mjs` (new) exports:

- `labelArb`: `fc.stringMatching(/^[a-z0-9-]{0,20}$/).map((s) => "q" + s)`. 1 to 21 characters. It starts with `q`, so it never begins `xn--` and is never all digits.
- `tldArb`: `fc.stringMatching(/^[a-z]{2,10}$/)`. Letters only, so a hostname ending with it is never parsed as IPv4.
- `entryHostArb`: 0 to 3 `labelArb` values and one `tldArb`, joined with `.`.
- `prefixArb`: 1 to 4 `labelArb` values joined with `.`. Labels are non-empty, so the prefix never ends with `.`.
- `subdomainHostArb`: `fc.tuple(prefixArb, entryHostArb)` as `{ entry, host: prefix + "." + entry }`.
- `lookAlikeHostArb`: `fc.tuple(prefixArb, entryHostArb)` as `{ entry, host: prefix + entry }`.
- `portArb`: `fc.integer({ min: 1, max: 65535 })`.
- `caseVariant(host)`: an arbitrary that uppercases a generated subset of the host's characters.

Look-alike and subdomain hosts are built by construction and never filtered on the matcher (Req 9.5). The matcher's rule applies to substructure (the `.` before the entry, per-label rules in the parser), so under the steering section "Finding new audit candidates" these generators are audit candidates. The premise they rely on is asserted in the property file itself: 20,000 draws each of `entryHostArb`, `subdomainHostArb` and `lookAlikeHostArb` must satisfy `new URL("https://" + h + "/").hostname === h && isIP(h) === 0`. That check is on the parser, not on the matcher, so it does not make P1 or P2 vacuous. The arbitraries are not added to `AUDITED_ARBITRARIES` in `test/helpers/parameter-key-arbitraries.mjs`, which would change an existing test file (Req 9.2).

### Properties

**P1 — Look-alike hosts are rejected.** *For any* `{ entry, host }` from `lookAlikeHostArb`, with the allow-list `[entry]`, and again with `["." + entry]`: `isAllowed(parseReferrer("https://" + host + "/x"), normalizeEntries(list).entries)` is `false`. The prefix is non-empty, so `host !== entry`; the "unless it equals `e`" clause is covered by the Req 4.9 examples. The same property runs through `new ClientRequest(event)` with `referer` set, asserting `isAuthorizedReferrer() === false` and `isValid() === false`. **Validates: Req 4.2, 4.3, 4.9**

**P2 — Subdomains are accepted.** *For any* `{ entry, host }` from `subdomainHostArb`, with `[entry]` and with `["." + entry]`: `isAllowed(...)` is `true`. Also run through `ClientRequest`, asserting `isAuthorizedReferrer() === true`. **Validates: Req 4.3, 4.4**

**P3 — No ACAO without acceptance.** *For any* allow-list drawn as 1 to 4 items from `fc.oneof(entryHostArb, entryHostArb.map((e) => "." + e), fc.string({ maxLength: 20 }), fc.constantFrom("", " ", " * ", "*.example.com", "https://example.com", "example.com:443", "127.0.0.1", "[::1]", "localhost"))`, and *any* request whose headers are one of: none, `referer` only, `origin` only, both, with values from `fc.oneof` of a URL built from an item of the list, a subdomain of one, a look-alike of one, a loopback URL, `"null"`, and `fc.string()`, each with `http` or `https` and an optional port: when `new ClientRequest(event, context).isAuthorizedReferrer()` is `false`, no key of `new Response(req).finalize().headers`, and no key of `generateResponseForAPIGateway({ clientRequest: req })` for a cached 200 and for a 304, lowercases to `access-control-allow-origin`. Each run calls `ClientRequest.init({ referrers: list })`. After `fc.assert`, the test asserts that both accepted and rejected requests occurred, so the implication was exercised. **Validates: Req 5.2, 6.3, 7.4, 7.7**

**P4 — Case and port don't change the decision.** *For any* `{ entry, host }` from `fc.oneof(subdomainHostArb, lookAlikeHostArb)` or `entry` itself, any case variant `v` of the host and any port `p`: `isAllowed(parse("https://" + v + ":" + p + "/"), entries)` equals `isAllowed(parse("https://" + host + "/"), entries)`. **Validates: Req 4.6, 4.7**

**P5 — ACAO shape.** *For any* accepted referrer built from `subdomainHostArb` with an optional port, and from a loopback host with `http`, the value `v` from `accessControlAllowOrigin(req)` satisfies `new URL(v).origin === v`, starts with `https://` unless the hostname is a loopback host, and equals `parsed.scheme + "//" + parsed.host`. **Validates: Req 5.3, 5.4, 5.6**

**P6 — `requiresValidReferrer()` matches v1.4.1 for arrays.** *For any* array from `fc.array(fc.oneof(fc.string(), fc.constant("*"), fc.constant(" * "), entryHostArb))`: after `ClientRequest.init({ referrers: list })`, `ClientRequest.requiresValidReferrer() === !list.includes("*")`. The right side is the v1.4.1 formula, so this is a differential check. **Validates: Req 2.12**

## Testing strategy

Every new test file is `.jest.mjs`, imports its globals from `@jest/globals`, and imports CommonJS modules with `(await import(path)).default` or named exports. No test spawns a child process, makes a network call or calls AWS (Req 9.8, 9.11).

Files that call `ClientRequest.init()` save `ClientRequest.getReferrerWhiteList()` and `ClientRequest.getParameterValidations()` in `beforeAll` and pass them back to `ClientRequest.init()` in `afterEach` (Req 9.7). Files that change `process.env` save and restore it in `beforeEach` and `afterEach`. Files that spy rely on `restoreMocks: true` and also call `jest.restoreAllMocks()` in `afterEach`.

Log output is captured with `jest.spyOn(DebugAndLog, "warn")` (and `log`, `error`), using the `DebugAndLog` class imported from `src/lib/tools/DebugAndLog.class.js`, the same object the matcher requires (Req 9.6). Property tests spy on `warn` and `log` with an empty implementation to keep output quiet. A test that asserts a one-time warning uses a value no other test in its file uses, because the memo lives for the file's module instance. The `generateResponseForAPIGateway()` warning is a single boolean, so it is tested alone in its own file.

### Test files

| File | What it checks |
|---|---|
| `test/request/referrer/unit/referrer-matcher-normalize-unit-tests.jest.mjs` | Req 2: arrays, strings, non-arrays, each ignored kind and its warning, trimming, lowercasing, empty items, leading dots, IDN and IPv4 normalization, the memo, frozen input |
| `test/request/referrer/unit/referrer-matcher-match-unit-tests.jest.mjs` | Req 3, 4 and 5 on the matcher directly |
| `test/request/referrer/unit/client-request-referrer-unit-tests.jest.mjs` | Req 2, 3, 4, 8 and 10 through `ClientRequest` |
| `test/request/referrer/unit/referrer-matcher-module-unit-tests.jest.mjs` | Req 1: placement, exports, JSDoc tags, no per-request logging |
| `test/request/referrer/property/referrer-matcher-property-tests.jest.mjs` | Generator premise; P1, P2, P4, P5, P6 |
| `test/response/response-referrer-cors-unit-tests.jest.mjs` | Req 6 |
| `test/response/response-referrer-cors-property-tests.jest.mjs` | P3 through `finalize()` |
| `test/cache/cache-api-gateway-cors-unit-tests.jest.mjs` | Req 7.1 to 7.8 with a stub `this` |
| `test/cache/cache-api-gateway-cors-warning-unit-tests.jest.mjs` | Req 7.5 one-time warning |
| `test/cache/cache-api-gateway-cors-integration-tests.jest.mjs` | Req 7 through `Cache.init({ inMemoryOnly: true })` and `CacheableDataAccess.getData()` |
| `test/cache/cache-api-gateway-cors-property-tests.jest.mjs` | P3 through `generateResponseForAPIGateway()` |
| `test/types/consumer-referrer.ts` | `isAuthorizedReferrer(): boolean`, `requiresValidReferrer(): boolean`, and `generateResponseForAPIGateway({ clientRequest })` compile; a wrong type for `clientRequest` is rejected with `// @ts-expect-error` |

`referrer-matcher-normalize-unit-tests.jest.mjs` checks:

- `["example.com"]` gives one entry; `["  Example.COM "]` gives `example.com`; `[".example.com"]` gives a subdomains-only entry; `["*"]` sets `hasWildcard`; `["*", "example.com"]` sets it and keeps the entry.
- `["bücher.example"]` gives `xn--bcher-kva.example`; `["127.1"]` gives `127.0.0.1`; `["[0:0:0:0:0:0:0:1]"]` gives `[::1]`; `["0.0.1"]` gives the IP literal `0.0.0.1`.
- `["", "   "]` gives no entries and no warning (F2).
- Ignored, each with one warning naming `referrers[<index>]` and the reason, and none containing the item's text: `42`, `null`, `{}`, `" * "`, `"*.example.com"`, `"https://example.com"`, `"example.com/path"`, `"example.com:443"`, `"user@example.com"`, `"ex%61mple.com"`, `"exa\tmple.com"`, `"a..b"`, `"example.com."`, a 64-character label, `"[::1"`, `".127.0.0.1"`, `".[::1]"`, `"."`.
- `"example.com"` as a string gives one entry and the `stringList` warning; `"https://example.com"` as a string gives the `stringList` warning and an `entry` warning for `referrers[0]` (F3).
- `null`, `undefined`, `42`, `{}` and `new Map()` as `referrers` give no entries, `hasWildcard` false, and the `notArray` warning with the type.
- The same ignored item in five calls warns once; a second distinct item warns once more.
- A frozen array is accepted and left unchanged; the result and its entries are frozen.

`referrer-matcher-match-unit-tests.jest.mjs` checks:

- The five rows of Req 4.9 with `["example.com"]` (C4).
- `https://example.com:8443/x` and `http://example.com:80/` match `example.com` (F5); `https://EXAMPLE.COM/x` matches (F4); `https://example.com./x` does not (Req 4.8).
- `.example.com` rejects `https://example.com/` and accepts `https://a.example.com/` (F8, D4).
- `127.0.0.1` matches `http://127.0.0.1/` and `http://127.1/`; `0.0.1` does not match `http://127.0.0.1/`; `[::1]` matches `http://[0:0:0:0:0:0:0:1]:3000/`; `example.com` does not match an IP hostname.
- `bücher.example` matches both `https://xn--bcher-kva.example/` and `https://bücher.example/`.
- `parseReferrer()` returns `null` for `null`, `undefined`, `""`, `42`, `{}`, `"null"`, `"example.com"`, `"ftp://example.com/"`, `"javascript:alert(1)"` and `"file:///etc/passwd"`, and parses `https://user@evil.net#@example.com` and `https://evil.net\example.com` to hostname `evil.net` (F7), which `example.com` rejects.
- `allowOriginFor()`: `https://example.com/x` → `https://example.com`; `https://example.com:443/` → `https://example.com`; `https://example.com:8443/` → `https://example.com:8443`; `http://localhost:3000/` → `http://localhost:3000`; `http://app.localhost/` → `http://app.localhost`; `http://127.1:8080/` → `http://127.0.0.1:8080`; `http://[0:0:0:0:0:0:0:1]/` → `http://[::1]`; `http://example.com/` → `null`; `http://[::ffff:127.0.0.1]/` → `null` (F6, D15).
- `accessControlAllowOrigin()` returns `null` for `null`, `{}`, an object whose `isAuthorizedReferrer` returns `false`, returns `"yes"`, or throws, and for an accepted object whose referrer doesn't parse.
- `setAllowOriginHeader()` removes `Access-Control-Allow-Origin` and `ACCESS-CONTROL-ALLOW-ORIGIN` keys and sets the given name only for a string value. `appendVaryOrigin()` adds `Origin` to no header, to `Accept-Encoding`, keeps `accept-encoding, origin` and `ORIGIN` unchanged, handles an empty value, keeps the existing key's case, and is idempotent over three calls.
- No method throws for `null`, `undefined`, numbers, objects, arrays with non-string items and `Symbol` values (Req 1.5).

`client-request-referrer-unit-tests.jest.mjs` checks, with events built on `test/helpers/test-event.js`:

- The Req 4.9 table through `isAuthorizedReferrer()` and `isValid()`.
- `headers: {}` with `["example.com"]`: the constructor doesn't throw, `isAuthorizedReferrer()` is `false`, `getValidationReason()` is `{ isValid: false, statusCode: 401 }` with `Forbidden` and `Unauthorized`, and `hasNoAuthorization()` is `true` (F1, Req 8.1, 8.3). With `['*']`, the same event is valid as far as the referrer is concerned.
- `Origin` is used when there is no `Referer`; `Origin: null` is rejected; `Referer` wins when both are present.
- `["example.com", ""]` rejects `https://attacker.example.net/` (F2). `referrers: "example.com"` accepts `https://example.com/` and rejects `https://evil.com/` (F3).
- `requiresValidReferrer()` for `['*']`, `['example.com']`, `[' * ']` (true), `'*'` (false), `null` (true).
- `getReferrerWhiteList()` and `info().referrerWhiteList` return the very value passed to `init()` (`toBe`), for an array, a string and `null` (Req 2.11, 10.2).
- `init()` with no `referrers`, and `init({ parameters: {} })`, keep the previous list; `init({ validations: { referrers } })` still wins over the top-level key; `init()` is never called in a fresh module instance (the file's own first assertion) → `['*']` (Req 2.13).
- `getClientReferrer()`, `getClientReferer()`, `getClientReferrer(true)` and the referrer field of the `RESPONSE` log line are unchanged for the test event and for an uppercase, ported referrer (Req 10.2, 10.5).
- The referrer is parsed once per request: with `jest.spyOn(ReferrerMatcher, "parseReferrer")`, constructing a request and calling `isAuthorizedReferrer()`, `hasNoAuthorization()` and `new Response(req).finalize()` gives one call (Req 3.6). `getParsedReferrer()` calls `parseReferrer()` through the class, so the spy sees it.
- `validation-reason` messages for parameter failures are unchanged with an accepted referrer (Req 8.4).

`referrer-matcher-module-unit-tests.jest.mjs` checks that `src/index.js`, `src/lib/tools/index.js` and every file under `types/` don't mention `ReferrerMatcher`; that the module exports a class with exactly the eleven static methods above plus `length`, `name` and `prototype`; that the class JSDoc has `@private` and every method JSDoc has `@param` names matching its signature, `@returns` and `@example` (parsed with `test/helpers/jsdoc-parser.mjs`); and that `normalizeEntries()` is the only method that calls `DebugAndLog` (spies on every `DebugAndLog` method stay at zero calls through 1,000 `parseReferrer`, `isAllowed` and `accessControlAllowOrigin` calls) (Req 1.1 to 1.3, 1.6, 10.1).

`response-referrer-cors-unit-tests.jest.mjs` checks, with `ClientRequest.init({ referrers: ["example.com"] })`:

- An accepted `https` referrer: `Access-Control-Allow-Origin: https://api.example.com`, plus `Referrer-Policy` and `Vary: Origin`.
- A rejected referrer, a missing one and `Origin: null`: no `Access-Control-Allow-Origin`, with `Referrer-Policy` and `Vary: Origin` still present (C3, Req 6.1, 6.3).
- An application-set `Access-Control-Allow-Origin: *` or `access-control-allow-origin: *` before `finalize()`: replaced for an accepted referrer, removed for a rejected one.
- `https://example.com:8443/` → `https://example.com:8443`; `http://example.com/` accepted with no ACAO; `["localhost"]` with `http://localhost:3000/` → `http://localhost:3000`.
- With `['*']`: `Access-Control-Allow-Origin: *` and no `Referrer-Policy` (Req 6.4).
- The return value keys, `x-exec-ms`, `Content-Type`, `Cache-Control` and `Expires` are unchanged (Req 6.5).

`cache-api-gateway-cors-unit-tests.jest.mjs` calls `Cache.prototype.generateResponseForAPIGateway.call(stub, parameters)`, where `stub.getResponse()` returns a fresh `{ statusCode: "200", headers: { "content-type": "application/json", etag: "\"e1\"", ...extra }, body: "{}" }` and the other two methods return fixed strings. It checks:

- `['*']`, with and without `clientRequest`: `access-control-allow-origin: *`, no `vary` added (Req 7.2).
- An allow-list, an accepted request: the matching value; a rejected request: no header; neither has `*` (Req 7.3, 7.4).
- Each case on a 200 and on a 304 from `ifNoneMatch: "\"e1\""` (Req 7.7).
- `vary`: absent → `Origin`; `Accept-Encoding` → `Accept-Encoding, Origin`; `Origin, Accept-Encoding` unchanged; a cached `access-control-allow-origin` is removed for a rejected request (Req 7.6).
- `cache-control`, `x-cprxy-data-source`, `statusCode` and `body` equal the stub's values (Req 7.8).
- `{}` and `{ ifNoneMatch }` without `clientRequest` don't throw (Req 7.1).

`cache-api-gateway-cors-warning-unit-tests.jest.mjs` sets an allow-list and calls the method five times without `clientRequest` and twice with `{ clientRequest: {} }`: one `DebugAndLog.warn` call in total, whose message contains `clientRequest` and no header value (Req 7.5).

`cache-api-gateway-cors-integration-tests.jest.mjs` initializes `Cache` with `{ inMemoryOnly: true }` once for the file, caches a stubbed origin response with `headersToRetain: "vary"` and an upstream `vary: Accept-Encoding`, then calls `generateResponseForAPIGateway({ ifNoneMatch, clientRequest })` with real `ClientRequest` objects: an accepted one, a rejected one, then the accepted one again, on 200 and 304. It checks the ACAO sequence (value, none, value), that `vary` stays `Accept-Encoding, Origin` across calls, and the other headers.

### Changes to existing tests

**`test/request/validation-reason-property-tests.jest.mjs`, lines 215 to 218.** The comment becomes:

```javascript
		// A referrer failure reports 401, not 403: hasNoAuthorization() is true when
		// isAuthorizedReferrer() is false, and 401 outranks 403. This is intended. The
		// Atlantis network template's CloudFront distribution rewrites 403 and 404 to its
		// landing page with status 200, so a 403 would reach the browser as a 200.
```

No assertion changes. Every other existing test file is unchanged. The files in PLAN.md section 3 keep their outcomes: their allow-lists are bare hostnames, except `https://allowed-domain.com` in `test/request/validation/property/preservation-property-tests.jest.mjs:292`, which is now ignored with one warning and still rejects, as that test expects. Any other existing test that changes outcome is a behavior change to report (Req 9.2).

### Lint

`npx eslint` on each modified file must report no more errors than the baseline in [Pre-design measurements](#pre-design-measurements), and on each new file, 0 (Req 9.10). `npm run test:types` must pass.

### Full-suite gate

1. Check for running Jest processes and stop any.
2. `npm test -- test/request/referrer test/response test/cache` until green.
3. `npm test -- test/documentation/` and `node scripts/audit-documentation.mjs` (Req 11.9).
4. `npm run test:types`.
5. `npm test` once, with `timeout`, and confirm exit code 0 (Req 9.1).

## Documentation design

### `docs/01-advanced-implementation-for-web-service/request-validation.md`

Line 15 lists `'subdomain.example.com'` next to `'example.com'`; the comment becomes `// example.com also covers its subdomains, so subdomain.example.com is redundant`. The "Referrer Validation" section (lines 89 to 113) is rewritten as:

- **How an entry matches.** A referrer is accepted when its hostname equals an entry or ends with `.` plus the entry. Accepted for `example.com`: `example.com`, `api.example.com`. Rejected: `myexample.com`, `example.com.evil.example`. The port is ignored, so any port on an accepted host is accepted. Case doesn't matter, and internationalized names match in either form.
- **Leading dot.** `.example.com` accepts subdomains only, not `example.com` itself.
- **IP addresses.** An IP address matches only itself and can't take a leading dot.
- **Ignored entries.** An entry with a scheme, path, port, `*.` prefix or any character a hostname can't hold, or one that is not a string, is ignored with a warning at `init()`. Empty entries are dropped. A string is read as a one-item list with a warning; anything else that is not an array rejects every referrer, with a warning.
- **No referrer.** A request with no `Referer` and no `Origin` is rejected while an allow-list is set.
- **Result.** A rejected referrer makes `isValid()` false, and `getValidationReason()` reports 401 with `Forbidden` and `Unauthorized`. 401 is used because the Atlantis network template's CloudFront distribution rewrites 403 and 404 to its landing page with status 200.
- **CORS headers.** With an allow-list set, `finalize()` sends `Referrer-Policy` and `Vary: Origin` on every response, and `Access-Control-Allow-Origin` only for an accepted referrer. The header uses `https`, except that `http` is kept for `localhost`, `*.localhost`, `127.0.0.0/8` and `[::1]`. List `localhost` only in development stages.
- **`generateResponseForAPIGateway()`.** Pass `clientRequest` to get the same header on cached responses.
- **Limits.** `Referer` and `Origin` can be set by any non-browser caller. The allow-list limits which web pages can read responses in a browser. It does not replace authentication.

The code block keeps the `referrers: ['*']` and `['example.com']` examples, adds `['.example.com']` and `['localhost']` (commented "development stage only"), and removes "matches from right to left" (Req 11.3, 11.6, 11.7). It describes behavior, not the matcher (Req 11.8).

### Other pages

| File | Change |
|---|---|
| `configuration-options.md` lines 12 to 13 | Comment `// Allowed referrer hostnames. Each entry also covers its subdomains.`; the list becomes `['example.com']` with a trailing comment that `subdomain.example.com` would be redundant, and a link to the request-validation section |
| `best-practices.md` line 241 | `// Allows example.com and its subdomains, such as api.example.com` |
| `response-management.md` line 374 | `- Sets CORS headers: with a referrer allow-list, Access-Control-Allow-Origin is sent only for an accepted referrer` |
| `example-validations.js` lines 32 to 38 | "Domain matching is from right to left" replaced by the rule in one sentence, `example.com` admitting `sub.example.com` but not `myexample.com` |
| `docs/features/tools/request-validation.md` | After the Quick Start code block, one paragraph: `referrers` lists hostnames, each entry also covers its subdomains, and the full rules are in the advanced request-validation page (linked). This page describes no other matching (Req 11.5) |

### CHANGELOG

Written in the final task, after repeating the version lookup (Req 12.4). One entry at the end of `### Security` in `## v1.4.2 (unreleased)`:

```markdown
- **Referrer allow-list matches hostnames, and `Access-Control-Allow-Origin` is sent only for an accepted referrer** - With a `referrers` allow-list set, a referrer was accepted when its host ended with the characters of an entry, so an entry also admitted other domains whose names end the same way, and `Response.finalize()` sent `Access-Control-Allow-Origin` with the referrer's host whether or not it was accepted. A referrer is now accepted only when its hostname equals an entry or ends with `.` plus the entry, and `Access-Control-Allow-Origin` is sent only for an accepted referrer. Affects v1.2.2 through v1.4.1. If an entry was meant to admit other domains by suffix, such as `example.com` admitting `myexample.com`, list each domain. [Spec: 1-4-2-referrer-allow-list-uses-a-string-suffix-match-so](.kiro/specs/1-4-2-referrer-allow-list-uses-a-string-suffix-match-so/)
  - The referrer is read as a URL. Values without an `http` or `https` scheme, `Origin: null` and other unparseable values are rejected. Case is ignored, and so is the port, so any port on an accepted host is accepted.
  - A request with no `Referer` and no `Origin` is rejected (`isValid()` is `false`, status 401) while an allow-list is set. Before, the `ClientRequest` constructor threw.
  - `Access-Control-Allow-Origin` is built from the parsed host. It uses `http://` for accepted `localhost`, `*.localhost`, `127.0.0.0/8` and `[::1]` referrers. Other accepted `http` referrers stay valid but get no `Access-Control-Allow-Origin`. `Referrer-Policy` and `Vary: Origin` are still sent whenever an allow-list is set.
  - Entries that are not bare hostnames (with a scheme, path, port or `*.` prefix, or not a string) are ignored with a warning at `ClientRequest.init()`. Empty entries, which accepted every referrer, are dropped. Entries are trimmed and lowercased. A string `referrers` is read as a one-item list, and any other value that is not an array rejects every referrer, each with a warning.
  - `Cache.generateResponseForAPIGateway()` no longer sends `access-control-allow-origin: *` while an allow-list is set, and adds `Origin` to `vary`. Pass the request to keep CORS working: `cache.generateResponseForAPIGateway({ ifNoneMatch, ifModifiedSince, clientRequest })`. Without it the header is left out and a warning is logged once.
  - Entries with a leading dot (`.example.com`) still mean subdomains only, and a referrer failure still reports 401. Both are now documented.
  - This release ships these changes as a PATCH. That departs from AGENTS.md section 2.2, as the other entries of this release do.
```

It covers rows 1 to 10 of the consumer-visible behavior table, the affected range, what operators should check, the `clientRequest` call and the departure note. It has no exploit steps, payloads, GHSA ID or advisory link (Req 12.1 to 12.3, D14).

### Security advisory draft

`security-advisory.md` in this directory, written as the final task, follows the fields of the GitHub advisory form (Req 12.5):

| Field | Content |
|---|---|
| Title | The issue title |
| CVE ID | Left for GitHub to assign on publication |
| Ecosystem and package | npm, `@63klabs/cache-data` |
| Affected versions | `>= 1.2.2, <= 1.4.1` |
| Patched version | `1.4.2` |
| Severity | Low, with the reasons from the issue (browser-only control; no `Access-Control-Allow-Credentials`) |
| CWE | CWE-346 Origin Validation Error |
| Description | Impact; the fix (hostname match, ACAO only for accepted referrers, the cache path); the folded-in defects (F1, F2, F3, F7, F9) in one line each |
| Workarounds for earlier versions | In the handler, check `new URL(clientRequest.getClientReferrer(true)).hostname` against the exact rule and, when it fails, remove `Access-Control-Allow-Origin` from the object `finalize()` returns. Remove empty entries; pass an array; guard against a missing referrer before constructing |
| What operators should check | Allow-lists that relied on suffix matching; string or non-array `referrers`; empty entries; `localhost` in production lists; calls to `generateResponseForAPIGateway()` with an allow-list |

It uses only reserved example domains and contains no account IDs or endpoint identifiers (Req 12.6). Publishing stays with the developer.

## Backwards compatibility analysis

| Surface | Change |
|---|---|
| Exports and `types/` exports | None added or removed. `ReferrerMatcher` is internal (Req 10.1) |
| `getClientReferrer()`, `getClientReferer()`, `getReferrerWhiteList()`, `info()` | Same values (Req 10.2) |
| `isAuthorizedReferrer()` | Same signature and type. Look-alikes, unparseable values, other schemes and a missing referrer now give `false`; uppercase hosts and ported hosts now give `true`. It no longer throws |
| `requiresValidReferrer()` | Same result for every array. For a string containing `*` other than `"*"` itself, such as `"*.example.com"`, v1.4.1 returned `false` (the string contains `*`) and the new code returns `true` and rejects every referrer. For `null` and other non-arrays, v1.4.1 threw at request time |
| `hasNoAuthorization()`, `getValidationReason()`, `isValid()` | Same results for the same `isAuthorizedReferrer()` value (Req 8) |
| `init()` | Same signature. May log warnings |
| `finalize()` | ACAO only for accepted referrers. With an allow-list set, an `Access-Control-Allow-Origin` header the application added in any letter case is replaced or removed. v1.4.1 overwrote only the exact key `Access-Control-Allow-Origin` and left a lowercase one in place next to it |
| `generateResponseForAPIGateway()` | Optional `clientRequest`. With an allow-list set: no `*`, ACAO only with `clientRequest`, `Origin` in `vary`, one-time warning |
| `RESPONSE` log line | Unchanged (Req 10.5) |
| Mutating the array from `getReferrerWhiteList()` after `init()` | Changed matching in v1.4.1; has no effect now (N1) |

These narrow what is accepted, which AGENTS.md section 2.2 classes as MAJOR. They ship as a PATCH with the departure note, as the other v1.4.2 security entries do (D8, Req 10.6).

## Decisions this design makes

The requirements leave these points open. Each is chosen here and can be changed before implementation.

1. **The `entry` warning names the item by index, not by value.** Req 2.8 asks for a warning naming the item; SEC-REQ-1.6-EC-532-1-1 excludes allow-list entries from all diagnostics. Logging `referrers[2]` with a fixed reason satisfies both. The alternative, quoting the value through `JSON.stringify` as `ClientIpResolver` does for its environment value, would be easier to act on but contradicts SEC-REQ-1.6-EC-532-1-1.
2. **ACAO in any letter case is removed before the computed value is set**, in both `finalize()` and `generateResponseForAPIGateway()`, while an allow-list is set. Req 7.4 requires it for the cache path, where an upstream header can be retained and the cached headers object is reused across calls. `finalize()` does the same so P3 holds when an application added the header itself.
3. **The decision in `isAuthorizedReferrer()` is not cached; only the parse is.** See [`ClientRequest`](#clientrequest).
4. **The parse is cached in a `WeakMap` inside the matcher**, keyed by the request object, so `Response` and `Cache` reuse it without a new method on `ClientRequest`.
5. **`Response.finalize()` keeps setting `Vary: Origin` with `addHeader()`**, which replaces an application's `Vary`, as in v1.4.1. Only the cache path appends, because Req 7.6 asks for it there and Req 6.5 asks `finalize()` to keep its other headers as they are.
6. **The new hostname arbitraries are not registered in `AUDITED_ARBITRARIES`**, which would change an existing test file. Their premise is checked in the new property file.

## Known limitations

- A browser on an accepted `http` page on a non-loopback host gets no ACAO and can't read the response cross-origin. That is the intent of D15.
- `localhost` left in a production allow-list admits pages served on the user's own machine. Only the documentation addresses it (D15).
- `Vary: Origin` matters to CloudFront only when its cache policy includes `Origin`. That is application configuration and is unchanged.
- A direct caller can send any `Referer` or `Origin`. This spec changes what browsers can read, not who can call (C8).
- `info().referrerWhiteList` still returns the stored value by reference (N1, out of scope).

## Follow-ups (outside this spec)

- Register the referrer hostname arbitraries in `AUDITED_ARBITRARIES` if the audit registry moves to a shared helper.
- Decide whether `finalize()` should append to an application's `Vary` instead of replacing it, as the cache path now does.
- `docs/00-example-implementation/example-validations-enhanced.js:286` lists `api.myapp.com` next to `myapp.com`, which is now plainly redundant. Harmless, so not changed here.
