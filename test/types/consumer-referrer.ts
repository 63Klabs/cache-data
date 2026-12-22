/**
 * Consumer compilation test for the referrer allow-list declarations.
 * This file exercises type resolution for ClientRequest.isAuthorizedReferrer(),
 * ClientRequest.requiresValidReferrer() and the optional clientRequest parameter
 * of Cache.generateResponseForAPIGateway(). Compiled with `tsc --noEmit` only.
 *
 * Validates: Requirements 7.9, 9.10, 10.4, 11.2
 */

import cacheData = require("@63klabs/cache-data");

const tools = cacheData.tools;
const cache = cacheData.cache;

// ---------------------------------------------------------------------------
// ClientRequest referrer methods
// ---------------------------------------------------------------------------
tools.ClientRequest.init({
	referrers: ["example.com"]
});

const clientReq = new tools.ClientRequest({}, {});

const isAuthorized: boolean = clientReq.isAuthorizedReferrer();
const needsValidReferrer: boolean = tools.ClientRequest.requiresValidReferrer();

// @ts-expect-error isAuthorizedReferrer() returns boolean, not string
const authorizedAsString: string = clientReq.isAuthorizedReferrer();

// @ts-expect-error requiresValidReferrer() returns boolean, not string
const requiresAsString: string = tools.ClientRequest.requiresValidReferrer();

// ---------------------------------------------------------------------------
// Cache.generateResponseForAPIGateway() with clientRequest
// ---------------------------------------------------------------------------
const cacheInstance = new cache.Cache(
	{ host: "api.example.com", path: "/users" },
	{ profile: "default", defaultExpirationInSeconds: 300, encrypt: false }
);

// clientRequest is optional: the existing call shapes still compile
const withoutClientRequest = cacheInstance.generateResponseForAPIGateway({});
const withConditionalHeaders = cacheInstance.generateResponseForAPIGateway({
	ifNoneMatch: '"etag123"',
	ifModifiedSince: "Wed, 28 Jul 2021 12:24:11 GMT"
});

// clientRequest accepts a ClientRequest, alone or with the conditional headers
const withClientRequest = cacheInstance.generateResponseForAPIGateway({ clientRequest: clientReq });
const withAll = cacheInstance.generateResponseForAPIGateway({
	ifNoneMatch: '"etag123"',
	ifModifiedSince: "Wed, 28 Jul 2021 12:24:11 GMT",
	clientRequest: clientReq
});

const gwStatusCode: string = withClientRequest.statusCode;
const gwHeaders: Record<string, string> = withClientRequest.headers;
const gwBody: string | null = withAll.body;

// A value that is not a ClientRequest is rejected
// @ts-expect-error clientRequest must be a ClientRequest, not a string
cacheInstance.generateResponseForAPIGateway({ clientRequest: "example.com" });

// @ts-expect-error clientRequest must be a ClientRequest, not a plain object
cacheInstance.generateResponseForAPIGateway({ clientRequest: { referrer: "example.com" } });
