# Request Validation

Configure validation rules for path parameters, query strings, headers, and cookies.

## Setting Up Validation

Initialize `ClientRequest` with validation functions:

```javascript
const { tools } = require('@63klabs/cache-data');
const { ClientRequest } = tools;

// Define validation functions
const validations = {
  referrers: ['example.com', 'subdomain.example.com'], // example.com also covers its subdomains, so subdomain.example.com is redundant
  parameters: {
    pathParameters: {
      id: (value) => /^[0-9]+$/.test(value), // Numeric IDs only
      slug: (value) => /^[a-z0-9-]+$/.test(value) // Lowercase alphanumeric with hyphens
    },
    queryStringParameters: {
      format: (value) => ['json', 'xml', 'html'].includes(value),
      limit: (value) => {
        const num = parseInt(value);
        return !isNaN(num) && num > 0 && num <= 100;
      },
      page: (value) => /^[0-9]+$/.test(value)
    },
    headerParameters: {
      authorization: (value) => value.startsWith('Bearer '),
      contentType: (value) => value.includes('application/json')
    }
  }
};

// Initialize ClientRequest with validations
ClientRequest.init({ validations });
```

## Validation Behavior

- **Automatic Validation**: `ClientRequest` constructor automatically validates all parameters
- **Invalid Requests**: `clientRequest.isValid()` returns `false` if any validation fails
- **Filtered Parameters**: Only validated parameters are included in `getPathParameters()`, `getQueryStringParameters()`, etc.
- **Security**: Invalid parameters are logged as warnings and excluded from the request

## Example with Validation

```javascript
const { tools } = require('@63klabs/cache-data');
const { ClientRequest, Response } = tools;

// Initialize validation rules (do this once, outside the handler)
ClientRequest.init({
  validations: {
    referrers: ['example.com'],
    parameters: {
      pathParameters: {
        id: (value) => /^[0-9]+$/.test(value)
      },
      queryStringParameters: {
        format: (value) => ['json', 'xml'].includes(value)
      }
    }
  }
});

exports.handler = async (event, context) => {
  const clientRequest = new ClientRequest(event, context);
  const response = new Response(clientRequest);
  
  // Check if request passed validation
  if (!clientRequest.isValid()) {
    response.setStatusCode(400);
    response.setBody({ error: 'Invalid request parameters' });
    return response.finalize();
  }
  
  // Access validated parameters safely
  const { id } = clientRequest.getPathParameters();
  const { format } = clientRequest.getQueryStringParameters();
  
  // Process request...
  response.setBody({ id, format });
  return response.finalize();
};
```

## Referrer Validation

Control which web pages can call your API. The `referrers` list holds hostnames. The request's `Referer` header is checked first, and the `Origin` header is checked if there is no `Referer`.

```javascript
// Allow all referrers (default)
ClientRequest.init({
  validations: {
    referrers: ['*']
  }
});

// Allow a domain and all of its subdomains
ClientRequest.init({
  validations: {
    referrers: ['example.com'] // Accepts example.com and api.example.com
  }
});

// Allow subdomains only, not example.com itself
ClientRequest.init({
  validations: {
    referrers: ['.example.com'] // Accepts api.example.com, rejects example.com
  }
});

// Allow local development (development stage only)
ClientRequest.init({
  validations: {
    referrers: ['example.com', 'localhost'] // List localhost only in development stages
  }
});

// Check if referrer validation is required
if (ClientRequest.requiresValidReferrer()) {
  console.log('Referrer validation is enabled');
}
```

### How an entry matches

A referrer is accepted when its hostname equals an entry, or ends with a `.` followed by the entry.

| Entry | Referrer host | Result |
|-------|---------------|--------|
| `example.com` | `example.com` | Accepted |
| `example.com` | `api.example.com` | Accepted |
| `example.com` | `myexample.com` | Rejected |
| `example.com` | `example.com.example.net` | Rejected |

- The port is ignored. Any port on an accepted host is accepted.
- Case does not matter. Internationalized names match in either their Unicode or their `xn--` form.
- A referrer that is not an `http` or `https` URL, such as `Origin: null`, is rejected.
- Because an entry already covers its subdomains, listing both `example.com` and `subdomain.example.com` is redundant.

### Leading dot

An entry that starts with a dot accepts subdomains only. `.example.com` accepts `api.example.com` and rejects `example.com`.

### IP addresses

An IP address entry matches only that address. It cannot take a leading dot.

### Entries that are ignored

Each entry must be a bare hostname. At `ClientRequest.init()`, an entry is ignored with a warning when it:

- includes a scheme, a path, a port or a `*.` prefix
- includes any character a hostname cannot hold
- is not a string

Empty entries are dropped. A `referrers` value that is a single string is read as a one-item list, with a warning. Any other value that is not an array rejects every referrer, with a warning. Warnings do not include the entry or any header value.

### Requests with no referrer

While an allow-list is set, a request with no `Referer` and no `Origin` header is rejected. The default `['*']` accepts all requests, including those with no referrer.

### Validation result

A rejected referrer makes `clientRequest.isValid()` return `false`. `clientRequest.getValidationReason()` reports status code 401 with the messages `Forbidden` and `Unauthorized`. The status is 401 rather than 403 because the Atlantis network template's CloudFront distribution rewrites 403 and 404 responses to its landing page with status 200.

### CORS response headers

While an allow-list is set, `response.finalize()` sends these headers:

- `Referrer-Policy` and `Vary: Origin` on every response
- `Access-Control-Allow-Origin` only when the referrer was accepted

The `Access-Control-Allow-Origin` value uses `https`. The exception is `localhost`, `*.localhost`, `127.0.0.0/8` and `[::1]`, which keep `http`. An accepted referrer on any other `http` host stays valid but receives no `Access-Control-Allow-Origin` header.

To get the same header on cached responses, pass the request to `Cache.generateResponseForAPIGateway()`:

```javascript
const response = cache.generateResponseForAPIGateway({
  ifNoneMatch,
  ifModifiedSince,
  clientRequest // Adds Access-Control-Allow-Origin for an accepted referrer
});
```

### Limits of referrer validation

Any caller that is not a browser can set the `Referer` and `Origin` headers. The allow-list limits which web pages can read responses in a browser. It does not replace authentication.

---

Next: [Routing Patterns](./routing-patterns.md)
