# AWS Lambda Powertools Integration

## Overview

@63klabs/cache-data can use [AWS Lambda Powertools for TypeScript](https://docs.powertools.aws.dev/lambda/typescript/latest/) as the backend for its logging, tracing, and metrics. With it you get structured JSON logs, custom X-Ray subsegments for cache and endpoint operations, and CloudWatch metrics in Embedded Metric Format (EMF).

The integration is **opt-in**. It starts only when you set an environment variable on the function. Installing the Powertools packages or adding the Powertools Layer does not start it, and a function that does not opt in is not changed by this page in any way.

To use it:

1. Make the Powertools packages available to the function ([Installation](#installation)).
2. Set `CACHE_DATA_POWERTOOLS` to `true` ([Quick start](#quick-start)).

To turn it off, remove the variable or set `CACHE_DATA_POWERTOOLS` to `false`, then deploy. To turn on or off one capability at a time, see [Configuration](#configuration). To find the logs, metrics, and traces it produces, see [Where to find logs, metrics, and traces](#where-to-find-logs-metrics-and-traces).

> **Upgrading from v1.3.15 through v1.4.1**: In those versions the integration did not start, even though earlier versions of this page said it did. Functions that had the packages or the layer installed ran without it. v1.4.2 does not turn it on for them. Set `CACHE_DATA_POWERTOOLS` to turn it on. See [#278](https://github.com/63Klabs/cache-data/issues/278).

## Installation

Installing the packages makes the integration *available*. It does not turn it on. After you install by any of the options below, turn it on with the opt-in variable described in [Quick start](#quick-start).

### Option 1: AWS Lambda Powertools Layer (recommended)

Add the Powertools Lambda Layer to your function. This is the simplest approach, with no dependency management.

```yaml
Resources:
  MyFunction:
    Type: AWS::Serverless::Function
    Properties:
      FunctionName: my-function
      Runtime: nodejs24.x
      Handler: index.handler
      Layers:
        - !Sub arn:aws:lambda:${AWS::Region}:094274105915:layer:AWSLambdaPowertoolsTypeScriptV2:22
```

Then turn the integration on by adding `CACHE_DATA_POWERTOOLS: "true"` to the function's environment variables.

### Option 2: Install as dependencies

```bash
npm install @aws-lambda-powertools/tracer @aws-lambda-powertools/logger @aws-lambda-powertools/metrics
```

You can install all three or any subset. Each capability works independently. Then turn the integration on with `CACHE_DATA_POWERTOOLS`.

### Option 3: Install a subset

Only want structured logging? Install just the logger:

```bash
npm install @aws-lambda-powertools/logger
```

Only want metrics? Install just metrics:

```bash
npm install @aws-lambda-powertools/metrics
```

Then opt in. For example, set `CACHE_DATA_POWERTOOLS_LOGGER: "true"` to turn on only the logger. See [Configuration](#configuration).

## What you get

When the function has opted in and a capability's package is installed, @63klabs/cache-data provides:

| Capability | What it does | Requires |
|-----------|-------------|----------|
| Structured Logging | JSON log output with trace IDs and log levels. Lambda context is added to the entries ([Lambda context](#lambda-context)) | @aws-lambda-powertools/logger |
| Enhanced Tracing | Custom X-Ray subsegments for cache-read, cache-write, and endpoint-request operations | @aws-lambda-powertools/tracer |
| CloudWatch Metrics | EMF metrics for cache hits/misses, latency, endpoint errors, and cold starts | @aws-lambda-powertools/metrics |

## Quick start

1. Install the packages or add the layer ([Installation](#installation)).
2. Set the opt-in variable in the function configuration:

```yaml
Environment:
  Variables:
    CACHE_DATA_POWERTOOLS: "true"
    POWERTOOLS_SERVICE_NAME: my-service
    POWERTOOLS_METRICS_NAMESPACE: MyApplication
```

3. Keep your code as it is:

```javascript
const { tools, endpoint } = require("@63klabs/cache-data");

exports.handler = async (event, context) => {
  // Your existing code works as before.
  // With the opt-in variable set, it also produces structured JSON logs,
  // X-Ray subsegments, and CloudWatch metrics.
  const response = await endpoint.send({
    host: "api.example.com",
    path: "/data"
  });

  return response;
};
```

4. Deploy, then check that it started. Look for the [start-up line](#start-up-output) in the cold-start logs, or check the state in code:

```javascript
const { tools } = require("@63klabs/cache-data");

console.log(tools.PowertoolsInit.getState());
// { tracer: true, logger: true, metrics: true }
```

`POWERTOOLS_SERVICE_NAME` and `POWERTOOLS_METRICS_NAMESPACE` are recommended, but not required. See [Configuration](#configuration).

## Configuration

### Environment variables

Control the integration with environment variables on the function. No code changes are needed.

| Variable | Values | Default | Description |
|----------|--------|---------|-------------|
| `CACHE_DATA_POWERTOOLS` | `true` to turn on, `false` to turn off | unset (off) | Master switch. A truthy value turns on every capability whose package is installed. `false` turns everything off |
| `CACHE_DATA_POWERTOOLS_TRACER` | `true` or `false` | unset | Tracer control. A truthy value turns on the tracer capability alone. `false` turns it off |
| `CACHE_DATA_POWERTOOLS_LOGGER` | `true` or `false` | unset | Logger control. A truthy value turns on the logger capability alone. `false` turns it off |
| `CACHE_DATA_POWERTOOLS_METRICS` | `true` or `false` | unset | Metrics control. A truthy value turns on the metrics capability alone. `false` turns it off |
| `POWERTOOLS_SERVICE_NAME` | any string | `@63klabs/cache-data` | Service name for logs, traces, and metrics |
| `POWERTOOLS_METRICS_NAMESPACE` | a valid CloudWatch namespace | the service name | CloudWatch metrics namespace |

**How values are read**

- `0`, `false`, and `no` (in any letter case) mean *false*.
- An unset or empty variable means *unset*.
- Any other value, such as `true`, `1`, or `yes`, means *true*. Use `true` for clarity.
- Values are compared exactly, without trimming spaces. A value of `" false"` (with a leading space) is not `false`, so it counts as *true*.
- The variables are read once, when `@63klabs/cache-data` is first loaded. Set them in the function configuration. Setting `process.env.CACHE_DATA_POWERTOOLS` in your code after `require("@63klabs/cache-data")` has no effect.

### Enablement rule

A function is **opted in** when `CACHE_DATA_POWERTOOLS` is not `false` and at least one of the four `CACHE_DATA_POWERTOOLS*` variables is true. Unset means off. Installing packages, adding the layer, or setting `CacheData_AWSXRayOn` does not opt a function in.

Once the function is opted in, each capability is decided on its own:

| `CACHE_DATA_POWERTOOLS` | Capability variable | Capability |
|-------------------------|---------------------|------------|
| true | unset | On |
| true | true | On |
| true | `false` | Off |
| unset | true | On |
| unset | unset | Off |
| unset | `false` | Off |
| `false` | any | Off (everything is off) |

A capability is also off when its Powertools package is not installed.

### Examples

Everything on:

```yaml
Environment:
  Variables:
    CACHE_DATA_POWERTOOLS: "true"
```

Logger only:

```yaml
Environment:
  Variables:
    CACHE_DATA_POWERTOOLS_LOGGER: "true"
```

Everything except metrics:

```yaml
Environment:
  Variables:
    CACHE_DATA_POWERTOOLS: "true"
    CACHE_DATA_POWERTOOLS_METRICS: "false"
```

Everything off (for example, to roll back without removing the packages):

```yaml
Environment:
  Variables:
    CACHE_DATA_POWERTOOLS: "false"
```

## Where to find logs, metrics, and traces

The integration writes to the services the function already uses. It creates no AWS resources.

| Output | Where to find it |
|--------|------------------|
| Start-up line and `[PowertoolsInit]` warnings | CloudWatch Logs, in the function's log group, in the log stream of each cold start. The log group is `/aws/lambda/<function-name>` unless the function's logging configuration names another one |
| Structured log entries | The same log group. Each `DebugAndLog` entry is one JSON line ([Structured logging](#structured-logging)) |
| EMF metric documents | The same log group. Each is one JSON line with an `_aws` key |
| Metrics | CloudWatch console, **Metrics**, **All metrics**, under the custom namespace. The namespace is `POWERTOOLS_METRICS_NAMESPACE`, or the service name when that is unset. The service name is `POWERTOOLS_SERVICE_NAME`, or `@63klabs/cache-data` when that is unset. Choose the dimension set with `service` and `operation` ([Emitted metrics](#emitted-metrics)) |
| Traces | AWS X-Ray, opened from the CloudWatch console (trace map and traces). The `cache-read`, `cache-write`, and `endpoint-request` subsegments appear inside the function's trace. The function needs active tracing (`Tracing: Active`) ([Enhanced tracing](#enhanced-tracing)) |

To find the lines in the log group, open **Logs Insights** in the CloudWatch console, select the log group, and run one of these queries.

Start-up lines and warnings:

```text
fields @timestamp, @message
| filter @message like /\[PowertoolsInit\]/
| sort @timestamp desc
```

EMF metric documents:

```text
fields @timestamp, @message
| filter @message like /"_aws"/
| sort @timestamp desc
```

## Structured logging

When the function is opted in and `@aws-lambda-powertools/logger` is available, the output of `DebugAndLog` becomes structured JSON.

### Before (plain text)

```text
INFO  Cache hit for key abc123
ERROR Request failed: Connection timeout
```

### After (structured JSON)

```json
{
  "level": "INFO",
  "message": "Cache hit for key abc123",
  "service": "my-service",
  "timestamp": "2026-05-20T14:30:00.000Z",
  "xray_trace_id": "Root=1-abc123-def456;Parent=ghi789;Sampled=1"
}
```

```json
{
  "level": "ERROR",
  "message": "Request failed: Connection timeout",
  "service": "my-service",
  "timestamp": "2026-05-20T14:30:01.000Z",
  "details": { "statusCode": 500, "url": "/api/data" },
  "xray_trace_id": "Root=1-abc123-def456;Parent=ghi789;Sampled=1"
}
```

Entries also carry the Lambda context fields once the context has been added ([Lambda context](#lambda-context)).

The `details` property holds the object passed to `DebugAndLog`, after `sanitize()`, in the same mode as console output. In production, and when no environment is set, every matched value is fully masked. In `DEV` and `TEST` the last few characters are kept. A string becomes `{ "value": "..." }`, or the parsed and masked value when it holds JSON, and an `Error` object becomes `{}`. With no object, the entry has no `details` property. The message is not sanitized.

### Log level

`DebugAndLog` decides what is written. Apart from Lambda Advanced Logging Controls (see below), no second level filter applies, so the same messages are written whether or not the Powertools Logger is active.

`DebugAndLog` tags map to Powertools Logger levels:

| DebugAndLog Level | Powertools Level |
|-------------------|-----------------|
| ERROR | error |
| WARN | warn |
| INFO | info |
| MSG | info |
| LOG | info |
| DIAG | debug |
| DEBUG | debug |

How the level is set:

- **`DebugAndLog`'s level is the only filter.** Set it as described in [DebugAndLog Class](./README.md), with `CACHE_DATA_LOG_LEVEL` or `LOG_LEVEL`. The package creates its Powertools Logger with its own level set to `DEBUG`, so the Logger accepts every entry that `DebugAndLog` decides to write.
- **`POWERTOOLS_LOG_LEVEL` does not filter the package's Logger.** Because the Logger is created with an explicit level, the level variables that Powertools reads (`POWERTOOLS_LOG_LEVEL` and `LOG_LEVEL`) do not set its level. `LOG_LEVEL` still sets the `DebugAndLog` level, as above, and that is the level that filters.
- **Lambda Advanced Logging Controls (ALC) still apply.** When `AWS_LAMBDA_LOG_LEVEL` is set, the Logger uses it as its minimum level, and entries less severe than that level are dropped.

#### Warning line at cold start when ALC is above DEBUG

If `AWS_LAMBDA_LOG_LEVEL` is set to a level less verbose than `DEBUG` (for example `INFO` or `WARN`), the Powertools Logger writes one `WARN` line when it is created. It is written once per cold start, by functions that are opted in with the logger on. With `AWS_LAMBDA_LOG_LEVEL=INFO` it looks like this:

```json
{
  "level": "WARN",
  "message": "Current log level (DEBUG) does not match AWS Lambda Advanced Logging Controls minimum log level (INFO). This can lead to data loss, consider adjusting them.",
  "service": "my-service",
  "timestamp": "2026-05-20T14:29:59.000Z"
}
```

The line is expected and harmless. It is Powertools noting that Lambda will drop entries less severe than the ALC level, which is the behavior you configured. To remove the line, set the ALC application log level to `DEBUG` (and let `DebugAndLog` do the filtering), or turn the logger capability off with `CACHE_DATA_POWERTOOLS_LOGGER=false`.

## Lambda context

Powertools adds Lambda context fields to every log entry once it has been given the context object: function name, function ARN (which contains your account ID), memory size, function version, request ID, and cold start.

**With `ClientRequest`.** `new ClientRequest(event, context)` passes the context on automatically for every request. No extra code is needed.

**Without `ClientRequest`.** Call `tools.DebugAndLog.addLambdaContext(context)` at the start of each invocation:

```javascript
const { tools } = require("@63klabs/cache-data");

exports.handler = async (event, context) => {
  // Call once, first thing in every invocation
  tools.DebugAndLog.addLambdaContext(context);

  await tools.DebugAndLog.info("Handling request", { path: event.path });

  // ... your handler logic ...

  return { statusCode: 200, body: "ok" };
};
```

Call it on every invocation, not once at start-up. Powertools keeps only the last context it was given. If you skip the call, log entries of a later invocation carry the request ID of the previous one.

`DebugAndLog.addLambdaContext(context)` does nothing when the integration is not active, ignores a `context` that is not an object, and never throws.

**Cold start.** Powertools reports `cold_start` from the first context it receives. Use one `ClientRequest` or one `addLambdaContext()` call per invocation. If a handler builds two `ClientRequest` objects in its first invocation, the entries written after the second one show `cold_start: false`.

## Enhanced tracing

When the function is opted in with tracing available, @63klabs/cache-data creates custom X-Ray subsegments for key operations:

- **cache-read** wraps cache read operations (DynamoDB and S3 lookups)
- **cache-write** wraps cache write operations
- **endpoint-request** wraps outbound HTTP requests

These subsegments appear in your X-Ray traces alongside the AWS SDK call tracing. Turn on active tracing on the function (`Tracing: Active`) so that X-Ray receives them.

### Tracer precedence

On a function that is opted in, exactly one tracing provider is selected when the package loads:

| Scenario | Provider | `tracer=` in the start-up line |
|----------|----------|--------------------------------|
| The Powertools Tracer capability is on | Powertools Tracer | `powertools-tracer` |
| The Powertools Tracer capability is off or not installed, X-Ray env is on, and `aws-xray-sdk-core` loads | Raw X-Ray | `raw-xray` |
| Otherwise, including X-Ray env on without `aws-xray-sdk-core` | No tracing (no-op) | `none` |

"X-Ray env is on" means `CacheData_AWSXRayOn` or `CACHE_DATA_AWS_X_RAY_ON` is set to `true` or `1`.

**No Powertools Tracer installed.** If the function is opted in (for example with `CACHE_DATA_POWERTOOLS_LOGGER=true`), has no `@aws-lambda-powertools/tracer`, and X-Ray env is on, the Raw X-Ray provider is selected when `aws-xray-sdk-core` can be loaded. It adds the `cache-read`, `cache-write` and `endpoint-request` subsegments using the X-Ray SDK. You need `aws-xray-sdk-core` installed in the function, but not the Powertools Tracer. See the [Enable X-Ray in cache-data](../../lambda-optimization/README.md#aws-x-ray-tracing) step for how to install it. Without the SDK, the start-up line shows `tracer=none` and one X-Ray warning is written.

**A Powertools Tracer that fails to start.** If the Powertools Tracer capability is on but its provider cannot be created, a `[PowertoolsInit]` warning is written. The Raw X-Ray provider is used when X-Ray env is on and `aws-xray-sdk-core` loads. Otherwise tracing is off, and when X-Ray env is on, one X-Ray warning is written.

**A function that is not opted in.** No provider is selected and the package creates no `cache-read`, `cache-write` or `endpoint-request` subsegments. `CacheData_AWSXRayOn` works as it did in v1.4.1 and earlier.

### Trace data

The X-Ray SDK records the host and path of the URLs it captures and strips the query string. If your paths carry IDs (for example `/users/12345/orders`), those IDs reach X-Ray. Keep sensitive values in the query string or the request body, not in the path, or turn tracing off.

## CloudWatch metrics

When the function is opted in and `@aws-lambda-powertools/metrics` is available, @63klabs/cache-data emits CloudWatch metrics using Embedded Metric Format (EMF). Metrics are written to stdout as structured JSON. No CloudWatch API calls are made.

### Emitted metrics

All metrics use the `service` and `operation` dimensions.

| Metric | Unit | When emitted | `operation` dimension |
|--------|------|-------------|-------------------|
| CacheHit | Count | Cache read finds data | cache-read |
| CacheMiss | Count | Cache read finds no data | cache-read |
| ReadLatency | Milliseconds | Every cache read | cache-read |
| WriteLatency | Milliseconds | Every cache write | cache-write |
| EndpointLatency | Milliseconds | Every endpoint request | endpoint-request |
| EndpointError | Count | Endpoint returns status >= 400 | endpoint-request |
| ColdStart | Count | Once per on-demand execution environment, when the package loads during Init | lambda-init |

#### When ColdStart is emitted

`ColdStart` is emitted once by each on-demand execution environment, when the package loads in the Lambda Init phase, whatever the handler does. It does not depend on endpoint requests. The `endpoint-request` value is used only by `EndpointLatency` and `EndpointError`.

Require the package at module scope, as the [Lambda optimization guide](../../lambda-optimization/README.md) advises. If the package is required inside the handler, the data point is written during the first invocation instead.

Lambda sets the `AWS_LAMBDA_INITIALIZATION_TYPE` environment variable, and its value decides whether the metric is emitted. Only `on-demand` emits it. Environments initialized for provisioned concurrency (`provisioned-concurrency`) or SnapStart (`snap-start`), environments with any other value, and runs outside Lambda, where the variable is not set, emit no `ColdStart`. With provisioned concurrency, requests that spill over to on-demand environments do emit it.

The data point carries the time of the Init phase, not the time of the first invocation. For on-demand environments the gap is usually small.

Two edge cases add to the count:

- Lambda can initialize an on-demand environment ahead of a request and never invoke it.
- When Init times out, Lambda retries it at the first invocation, which loads the package again.

### Cost

- **Log lines.** Each EMF document is one log line, and CloudWatch Logs charges for ingestion and storage. Until the first flush in an execution environment, every cache read, cache write, and endpoint call writes its own line. From the first flush on, each flush writes at most one line per `operation` value (`cache-read`, `cache-write`, `endpoint-request`), plus one more line each time a metric reaches 100 values, so a typical invocation writes at most three. `ColdStart` adds one line at Init. With `AWS_LAMBDA_MAX_CONCURRENCY` set, every operation writes its own line. See [Automatic flush](#automatic-flush).
- **Custom metrics.** CloudWatch bills each distinct combination of metric name and dimension values as a custom metric. See the current CloudWatch pricing for custom metrics.
- **Turning metrics off.** Set `CACHE_DATA_POWERTOOLS_METRICS=false` to keep logging and tracing on without metrics.

### Viewing metrics in CloudWatch

Metrics appear in CloudWatch under the namespace you configure (default: your service name). Filter by the `operation` dimension to compare cache and endpoint performance. The `operation` values are `cache-read`, `cache-write`, `endpoint-request` and `lambda-init`. For example:

```text
Namespace: MyApplication
Dimensions: service = my-service, operation = cache-read
Metrics: CacheHit, CacheMiss, ReadLatency

Namespace: MyApplication
Dimensions: service = my-service, operation = lambda-init
Metrics: ColdStart
```

### Automatic flush

`Response.finalize()` flushes the metrics, and so does `tools.flushMetrics()`. For handlers that do not use the `Response` class, call `flushMetrics()` yourself:

```javascript
const { tools } = require("@63klabs/cache-data");

exports.handler = async (event, context) => {
  // ... your handler logic ...
  const result = { statusCode: 200, body: "ok" };

  tools.flushMetrics();
  return result;
};
```

The first flush in an execution environment turns batching on for the rest of that environment's life. From then on, the package stores each cache read, cache write, and endpoint call, and the next flush writes them as at most one EMF line per `operation` value. A flush with no stored metrics writes nothing.

- **A handler that never flushes** keeps one line per operation, as before, and loses no metrics.
- **A handler that flushes on some paths only**, for example not on an early error return, has the metrics of an unflushed invocation published by the next flush in the same execution environment. They are lost if the environment shuts down first.
- **An invocation that times out or crashes** before its flush, once batching is on, loses its stored metrics and any stored by earlier unflushed invocations in that environment, because Lambda shuts down the runtime after such an invocation even when it reuses the execution environment.
- **With `AWS_LAMBDA_MAX_CONCURRENCY` set**, as on Lambda Managed Instances, the package always writes one line per operation and a flush does not turn batching on, because Powertools keeps the stored metrics of each invocation apart and drops them when the invocation ends.

A batched document holds an array of values for a metric recorded more than once (shown on several lines; Powertools writes it as one line):

```json
{
  "_aws": {
    "Timestamp": 1797708039379,
    "CloudWatchMetrics": [
      {
        "Namespace": "MyApplication",
        "Dimensions": [["service", "operation"]],
        "Metrics": [
          { "Name": "CacheMiss", "Unit": "Count" },
          { "Name": "ReadLatency", "Unit": "Milliseconds" },
          { "Name": "CacheHit", "Unit": "Count" }
        ]
      }
    ]
  },
  "service": "my-service",
  "operation": "cache-read",
  "CacheMiss": [1, 1],
  "ReadLatency": [38, 41, 12],
  "CacheHit": 1
}
```

Metric names, dimensions, and the CloudWatch series are the same as with one line per operation, and an array of values gives the same `Sum`, `SampleCount`, average, and percentiles as the same values in separate lines. A batched data point carries the time of the flush, not the time of each operation.

## Functions that already use Powertools

If your function already creates its own Powertools `Logger` or `Tracer`, opting in adds a second `Logger` and a second `Tracer` created by @63klabs/cache-data. Both write to the same log stream and the same trace.

Set `POWERTOOLS_SERVICE_NAME` on the function so that both loggers, both tracers, and the metrics use the same service name. Without it, the entries written by this package use the service name `@63klabs/cache-data`.

If your function records its own `ColdStart` metric with Powertools `Metrics`, for example with `captureColdStartMetric()`, that series is separate from this package's. The package's `ColdStart` has the `operation` dimension `lambda-init`, and the Powertools one does not, so the two never land in the same series even with the same namespace and service. Both count the same cold starts, so do not add them together as one count.

## Stages and rollback

Use the same Powertools flag settings in every stage (dev, test, prod). If a stage differs, you will test a log format, trace shape, and metric volume that production does not have, or the reverse.

To roll back, remove the opt-in variable or set `CACHE_DATA_POWERTOOLS=false`, then deploy. The function returns to the behavior of a function that is not opted in. You do not need to remove the packages or the layer.

## Programmatic access

Check which capabilities started with `tools.PowertoolsInit.getState()`:

```javascript
const { tools } = require("@63klabs/cache-data");

const state = tools.PowertoolsInit.getState();
console.log(state);
// { tracer: true, logger: true, metrics: false }

if (!state.logger) {
  console.log("Structured logging is not active");
}
```

`getState()` returns `{ tracer, logger, metrics }`, each `true` or `false`. A function that is not opted in returns `false` for all three. `tools.PowertoolsInit` is read-only and holds only `getState`.

`getState().tracer` reports whether the Powertools Tracer capability was turned on. It is not the name of the tracing provider. The provider name is the `tracer=` value in the start-up line. The two can differ: if the Powertools Tracer capability is on, but the provider cannot be created and X-Ray env is on, the Raw X-Ray provider is used, so the start-up line says `tracer=raw-xray` while `getState().tracer` is still `true`.

### Start-up output

A function that is **not opted in** writes nothing at start-up.

A function that **is opted in** writes one line with `console.info` at each cold start:

```text
[PowertoolsInit] tracer=<provider> logger=<on|off> metrics=<on|off>
```

Examples, with all three Powertools packages installed:

| Environment | `getState()` | Start-up line |
|-------------|--------------|---------------|
| no flag set | all `false` | none |
| `CACHE_DATA_POWERTOOLS=true` | all `true` | `[PowertoolsInit] tracer=powertools-tracer logger=on metrics=on` |
| `CACHE_DATA_POWERTOOLS=true`, `CACHE_DATA_POWERTOOLS_METRICS=false` | `{ tracer: true, logger: true, metrics: false }` | `[PowertoolsInit] tracer=powertools-tracer logger=on metrics=off` |
| `CACHE_DATA_POWERTOOLS_LOGGER=true` | `{ tracer: false, logger: true, metrics: false }` | `[PowertoolsInit] tracer=none logger=on metrics=off` |
| `CACHE_DATA_POWERTOOLS_METRICS=true`, `CacheData_AWSXRayOn=true` | `{ tracer: false, logger: false, metrics: true }` | `[PowertoolsInit] tracer=raw-xray logger=off metrics=on` (`tracer=none` and one X-Ray warning when `aws-xray-sdk-core` cannot be loaded) |

Opted-in functions can also write `[PowertoolsInit]` warnings when something fails to start, such as an invalid `POWERTOOLS_METRICS_NAMESPACE`, and the Logger warning described in [Log level](#log-level).

## CloudFormation example

A SAM template with the integration turned on:

```yaml
AWSTemplateFormatVersion: '2010-09-09'
Transform: AWS::Serverless-2016-10-31

Resources:
  MyFunction:
    Type: AWS::Serverless::Function
    Properties:
      FunctionName: !Sub ${AWS::StackName}-handler
      Runtime: nodejs24.x
      Handler: index.handler
      Tracing: Active
      Layers:
        - !Sub arn:aws:lambda:${AWS::Region}:094274105915:layer:AWSLambdaPowertoolsTypeScriptV2:22
      Environment:
        Variables:
          CACHE_DATA_POWERTOOLS: "true"
          POWERTOOLS_SERVICE_NAME: !Sub ${AWS::StackName}
          POWERTOOLS_METRICS_NAMESPACE: !Sub ${AWS::StackName}
          LOG_LEVEL: INFO
```

Without the `CACHE_DATA_POWERTOOLS` line, the layer is attached but the integration stays off.

## Backwards compatibility

- While a function is not opted in, the Powertools integration stays off, as in v1.4.1 and earlier. No Powertools package is loaded and nothing extra is written to the logs.
- No new required dependencies. The Powertools packages remain optional.
- Existing exports, function signatures, and behaviors are unchanged. `tools.PowertoolsInit` and `DebugAndLog.addLambdaContext()` are additions.
- The `CacheData_AWSXRayOn` environment variable still works.
- All deprecated aliases remain available.

## Troubleshooting

### The integration did not start

1. Look for the `[PowertoolsInit]` start-up line in the cold-start logs. If it is missing, the function is not opted in.
2. Check the state in code:

```javascript
const { tools } = require("@63klabs/cache-data");

console.log(tools.PowertoolsInit.getState());
// { tracer: false, logger: false, metrics: false } means the function is not opted in
```

3. Check that the opt-in variable is in the function configuration (for example in the `Environment` block of the template), and that the deployment finished. Variables set in code after `require("@63klabs/cache-data")` are ignored, because the variables are read once when the package loads.
4. Check that `CACHE_DATA_POWERTOOLS` is not `false`, `0`, or `no`. Any of those turns everything off, even when a capability variable is `true`.
5. Check that the packages are importable in the Lambda environment. A capability is off when its package is not installed:

```javascript
try {
  require("@aws-lambda-powertools/logger");
  console.log("Logger available");
} catch {
  console.log("Logger not available");
}
```

### One capability is off while the others are on

Compare the three `getState()` values with your variables. A capability is off when its own variable is `false`, when its package is not installed, or, for metrics, when `POWERTOOLS_METRICS_NAMESPACE` is not a valid CloudWatch namespace. An invalid namespace writes a `[PowertoolsInit]` warning at start-up.

### Disable the integration temporarily

Set `CACHE_DATA_POWERTOOLS=false` in the function's environment variables and deploy. All Powertools features turn off without removing the packages or the layer.

### A WARN line about log levels at every cold start

This is the Powertools warning described in [Warning line at cold start when ALC is above DEBUG](#warning-line-at-cold-start-when-alc-is-above-debug). It appears when `AWS_LAMBDA_LOG_LEVEL` is set above `DEBUG`.

### Metrics not appearing in CloudWatch

- Verify `@aws-lambda-powertools/metrics` is installed, and that `getState().metrics` is `true`
- Check that `CACHE_DATA_POWERTOOLS_METRICS` is not set to `false`
- Ensure `POWERTOOLS_METRICS_NAMESPACE` is a valid CloudWatch namespace (1-255 characters: letters, digits, hyphens, underscores, periods, slashes, or `@`)
- Confirm `Response.finalize()` or `tools.flushMetrics()` is called at the end of your handler
- `ColdStart` appears only for on-demand execution environments, once per environment, at Init. Provisioned-concurrency and SnapStart environments and local runs emit none

## Related documentation

- [Tools features](./README.md) - `DebugAndLog` log levels and `DebugAndLog.addLambdaContext()`
- [ApiRequest X-Ray Tracking](./api-request-xray.md) - Existing X-Ray integration for API requests
- [AWS Lambda Powertools for TypeScript](https://docs.powertools.aws.dev/lambda/typescript/latest/) - Official Powertools documentation
- [CloudWatch Embedded Metric Format](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch_Embedded_Metric_Format.html) - EMF specification

