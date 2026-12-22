# Security advisory draft: referrer allow-list uses a string suffix match

> **Status**: Draft for the developer. Publishing it, and filing it through the GitHub Security Advisory form for `63Klabs/cache-data` (the repository already has a private draft advisory for this issue), is a separate step that this spec does not perform. The sections below follow the form's fields. Delete this note before publishing.
>
> All hostnames in this draft use the reserved example domains `example.com`, `example.net` and `example.org` (RFC 2606), plus `localhost` and the loopback addresses `127.0.0.1` and `[::1]`. The draft contains no real hostnames, account IDs or endpoint identifiers. Keep it out of commits, PRs and issue text until the fix is released.

## Title

Referrer allow-list uses a string suffix match, so look-alike domains are accepted and reflected in `Access-Control-Allow-Origin`

## CVE ID

Left for GitHub to assign on publication.

## Package and versions

| Field | Value |
|---|---|
| Ecosystem | npm |
| Package | `@63klabs/cache-data` |
| Affected versions | `>= 1.2.2, <= 1.4.1` |
| Patched version | `1.4.2` |

## Severity

Low. The CVSS vector is left for the developer to set in the advisory form. Reasons for Low:

- The allow-list is a browser-facing control. `Referer` and `Origin` can be set freely by a non-browser caller, so the allow-list never defended against a direct caller, before or after the fix.
- Exploitation needs a browser user to visit a page on a look-alike domain, and the look-alike domain has to end with the characters of an allow-list entry.
- The package does not set `Access-Control-Allow-Credentials`, so this flaw alone does not enable credentialed cross-origin reads. An application that adds that header itself, or whose responses are readable without credentials, is exposed to the extent that it relies on the allow-list to limit who can read them.

## Description

### Summary

With a `referrers` allow-list set, `ClientRequest.isAuthorizedReferrer()` accepted a request when the host of its `Referer` (or `Origin`) header ended with the characters of an allow-list entry. A host that only ends the same way passed. With the entry `app.example.com`, the referrer `https://myapp.example.com/` was accepted, although it is not `app.example.com` or one of its subdomains. The documentation said an entry covers the domain and its subdomains.

`Response.finalize()` also sent `Access-Control-Allow-Origin` with the referrer's host whether or not the referrer was accepted. A page on a rejected origin therefore received a header that let a browser expose the response to its scripts.

`Cache.generateResponseForAPIGateway()` always sent `access-control-allow-origin: *`, ignoring the allow-list.

### Impact

- A page served from a domain whose name ends with an allow-listed entry passed the allow-list and, in a browser, received a matching `Access-Control-Allow-Origin`. Its scripts could read the response cross-origin.
- A page on an origin that the allow-list rejected could still read the response, because the header was sent regardless of the result.
- Applications that return responses through `Cache.generateResponseForAPIGateway()` sent `*` to every origin while an allow-list was set.
- Exposure depends on what the responses contain and on whether the application relies on the allow-list to keep other sites from reading them.

The cache storage classes (`S3Cache`, `DynamoDbCache`) and the endpoint module are not affected.

### Related defects fixed in the same release

- **Missing referrer threw.** A request with neither `Referer` nor `Origin` made the `ClientRequest` constructor throw while an allow-list was set (F1). It is now rejected: `isValid()` is `false` and the status is 401.
- **Empty entry accepted every referrer.** An empty string in `referrers` matched every host (F2). Empty entries are now dropped with a warning.
- **A string `referrers` was matched per character.** A string value was iterated one character at a time, so any host ending in one of those characters was accepted (F3). A string is now read as a one-item list, and any other non-array rejects every referrer, each with a warning.
- **Header value shaped by the caller.** The `Access-Control-Allow-Origin` value was built from the raw header text, so a direct caller could shape it (F7). It is now built from the parsed host of an accepted referrer.
- **Cache path ignored the allow-list.** `generateResponseForAPIGateway()` sent `*` (F9). With an allow-list set it now sends a matching value only when given the request, and adds `Origin` to `vary`.

## Patches

Version 1.4.2 moves every referrer decision into one internal matcher:

- The referrer is read as a URL. Only `http` and `https` referrers are accepted. `Origin: null`, other schemes and unparseable values are rejected.
- A referrer is accepted only when its hostname equals an entry or ends with `.` plus the entry. Case is ignored, and so is the port, so any port on an accepted host is accepted. An entry with a leading dot (`.example.com`) still means subdomains only.
- Entries that are not bare hostnames (with a scheme, path, port or `*.` prefix, or not a string) are ignored with a warning at `ClientRequest.init()`. Entries are trimmed and lowercased.
- `Access-Control-Allow-Origin` is sent only for an accepted referrer, built from the parsed host. It uses `http://` for accepted `localhost`, `*.localhost`, `127.0.0.0/8` and `[::1]` referrers. Other accepted `http` referrers stay valid but get no `Access-Control-Allow-Origin`. `Referrer-Policy` and `Vary: Origin` are still sent whenever an allow-list is set.
- `Cache.generateResponseForAPIGateway()` no longer sends `*` while an allow-list is set. Pass the request to keep CORS working:

  ```javascript
  const response = cache.generateResponseForAPIGateway({
  	ifNoneMatch,
  	ifModifiedSince,
  	clientRequest
  });
  ```

  Without `clientRequest`, the header is left out and a warning is logged once.

The public API does not change apart from the optional `clientRequest` property.

## Workarounds

If you cannot upgrade immediately:

- **Check the host in the handler.** Apply the exact rule yourself before you trust the request, and remove the header when the check fails. `getClientReferrer(true)` returns the full `Referer` (or `Origin`) string.

  ```javascript
  // Hostnames from your allow-list, lowercase, one per entry
  const ALLOWED_HOSTS = ["app.example.com", "www.example.org"];

  function isAllowedReferrer(fullReferrer) {
  	try {
  		const url = new URL(fullReferrer);
  		if (url.protocol !== "https:" && url.protocol !== "http:") {
  			return false;
  		}
  		return ALLOWED_HOSTS.some((entry) => url.hostname === entry || url.hostname.endsWith(`.${entry}`));
  	} catch (error) {
  		return false; // missing or unparseable referrer
  	}
  }

  // After response.finalize(), drop the header unless the referrer passed.
  // Keys can differ in letter case, so remove every spelling.
  function stripAllowOrigin(headers) {
  	for (const key of Object.keys(headers)) {
  		if (key.toLowerCase() === "access-control-allow-origin") {
  			delete headers[key];
  		}
  	}
  }
  ```

  Call `isAllowedReferrer(clientRequest.getClientReferrer(true))` and, when it returns `false`, reject the request and call `stripAllowOrigin()` on the headers of the object `finalize()` returns.
- **Remove empty entries** from `referrers`. An empty entry accepts every referrer.
- **Pass an array.** Do not pass a string or another non-array value as `referrers`.
- **Guard against a missing referrer** before constructing `ClientRequest`, for example by checking that the event has a `referer` or `origin` header, because the constructor throws without one.
- **On the cache path**, remove `access-control-allow-origin` from the headers that `generateResponseForAPIGateway()` returns, or set it from your own check.
- **Do not use the allow-list as the only access control.** It limits what browsers expose, not who can call.

## What operators should check after upgrading

1. Upgrade to 1.4.2:

   ```bash
   npm install @63klabs/cache-data@1.4.2
   ```

2. **Allow-lists that relied on suffix matching.** If an entry such as `example.com` was meant to admit other domains that end with the same characters, list each domain. An entry now covers only itself and its subdomains.
3. **String or non-array `referrers`.** A string is read as a one-item list. Any other non-array value rejects every referrer, with a warning. Pass an array.
4. **Empty entries.** They are dropped with a warning. If you relied on one to accept every referrer, use `"*"` on purpose instead.
5. **Entries that are not bare hostnames.** Entries with a scheme, path, port or `*.` prefix, and non-string items, are ignored with a warning at `ClientRequest.init()`. Read the logs after the first start.
6. **`localhost` in production lists.** An accepted `localhost` referrer also gets an `http://localhost` `Access-Control-Allow-Origin`, so pages served on a user's own machine can read responses. Keep `localhost` in development stages only.
7. **Calls to `generateResponseForAPIGateway()` with an allow-list.** Add the `clientRequest` argument. Without it, the `access-control-allow-origin` header is left out.
8. **Callers without a referrer.** A request with no `Referer` and no `Origin` is now rejected with status 401 instead of making the constructor throw. Server-to-server callers and `curl` do not send these headers.
9. **`http` pages on non-loopback hosts.** They stay valid but get no `Access-Control-Allow-Origin`, so a browser cannot read the response cross-origin.
10. **Review earlier exposure.** Review what the cross-origin readable responses contained during the affected versions, and whether any of it was sensitive.

## Behavior changes to expect

- Look-alike hosts are rejected. Hosts with uppercase letters or a port are now accepted when the hostname matches.
- `Access-Control-Allow-Origin` appears only for accepted referrers. A rejected referrer gets `Referrer-Policy` and `Vary: Origin` but no allow-origin header.
- An `Access-Control-Allow-Origin` header the application added itself, in any letter case, is replaced or removed while an allow-list is set.
- A referrer failure still reports 401. This is deliberate: some CloudFront configurations rewrite 403 and 404 responses to a page with status 200.
- These changes narrow what is accepted. They ship as a PATCH release, which departs from the project's semantic versioning policy, as the other v1.4.2 security entries do.

## Known limitations

- A direct caller can send any `Referer` or `Origin`. The fix changes what browsers can read, not who can call.
- A browser on an accepted `http` page on a non-loopback host gets no `Access-Control-Allow-Origin` and cannot read the response cross-origin. This is intended.
- `localhost` left in a production allow-list admits pages served on the user's own machine.
- `Vary: Origin` matters to CloudFront only when its cache policy includes `Origin`. That is application configuration and is unchanged.
- `info().referrerWhiteList` still returns the stored value by reference.

## References

- `CHANGELOG.md`, entry under `### Security` in `v1.4.2`: "Referrer allow-list matches hostnames, and `Access-Control-Allow-Origin` is sent only for an accepted referrer".
- `docs/01-advanced-implementation-for-web-service/request-validation.md`, "Referrer Validation" section.
- `docs/01-advanced-implementation-for-web-service/response-management.md`, CORS notes.
- Spec: `.kiro/specs/1-4-2-referrer-allow-list-uses-a-string-suffix-match-so/`.

## Weaknesses

Suggested CWE identifier for the form:

- CWE-346: Origin Validation Error

## Credits

- Reporter: _placeholder, to be completed by the developer_
- Analyst: _placeholder, to be completed by the developer_
- Remediation developer: _placeholder, to be completed by the developer_
- Remediation reviewer: _placeholder, to be completed by the developer_
