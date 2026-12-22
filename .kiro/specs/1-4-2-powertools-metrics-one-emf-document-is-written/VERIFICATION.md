# Live-function verification: one EMF document is written per operation per flush

> **Status**: Passed
> **Plan**: [PLAN.md](PLAN.md), decisions D1 to D7, runtime checks V1 and V2, Section 6.5
> **When to run**: after the implementation tasks for this spec are complete and the automated tests pass, and before the v1.4.2 release
> **Who runs it**: the tester, with the one command in [How to run](#how-to-run), in an AWS account that is not production. The script creates its own throwaway function, so no existing function is used or changed. It creates no DynamoDB table and no S3 bucket.

**Rules for agents:** do not run the script (except `--dry-run` and `--help`), do not run `--cleanup`, do not call any `aws` command, do not fill in any result, and do not change the status line. Only the tester writes in the **Results** blocks, the **Summary of results** table and the **Status** line.

**Rules for the tester:** paste raw output from the report. Do not summarize it. If a condition cannot be run, write `Skipped` and the reason in that condition's result line. Conditions M1 to M6 are all required. A failed M6 blocks the v1.4.2 release, because the failure would affect functions that are not opted in.

## Summary of results

| Condition | What it checks | Required | Result |
|-----------|----------------|----------|--------|
| [M1](#m1-flush-on-every-invocation) | One EMF document per operation per flush after the first flush, no metric lost | Yes | Pass (script run 69c7c307, 2026-12-21) |
| [M2](#m2-handler-never-flushes) | One EMF document per record call when the handler never flushes, no metric lost | Yes | Pass (script run 69c7c307, 2026-12-21) |
| [M3](#m3-flush-skipped-on-one-invocation) | A skipped flush writes nothing, and its values appear in the next flush | Yes | Pass (script run 69c7c307, 2026-12-21) |
| [M4](#m4-coldstart-is-unchanged) | One `ColdStart` document at Init per new environment, none after the first `START` | Yes | Pass (script run 69c7c307, 2026-12-21) |
| [M5](#m5-opted-in-with-metrics-turned-off) | No EMF document when metrics are turned off | Yes | Pass (script run 69c7c307, 2026-12-21) |
| [M6](#m6-not-opted-in) | No Powertools output when the function is not opted in | Yes | Pass (script run 69c7c307, 2026-12-21) |

## How to run

One command runs every condition. It builds the package, creates a throwaway IAM role and Lambda function, runs M1 to M6, writes a report, and deletes everything it created.

The shared procedure, the roles of agent and tester, and the guarantees of every verification script are in [docs/technical/live-verification.md](../../../docs/technical/live-verification.md). This file holds only what is specific to this verification.

### Prerequisites

1. Node.js 20 or later, npm and Git, and a shell in the root of the cache-data repository on the commit to be released. Commit your changes first: the report records `git status --short`.
2. AWS CLI v2. `aws --version` prints `aws-cli/2.x`.
3. AWS credentials for an account that is **not production**, as a profile (`--profile`), SSO login or environment variables. `aws sts get-caller-identity` must work.
4. Permissions for those credentials, listed below.
5. Internet access: the script installs `@aws-lambda-powertools/metrics@^2` from the npm registry, and the function calls `https://checkip.amazonaws.com/` and `https://s3.amazonaws.com/` (an unauthenticated request that returns 404 or 403, so the checks have a status of 400 or more to count).
6. About 25 to 45 minutes. CloudWatch Logs and CloudWatch Metrics take time to show the data, and the script waits for it. The cost is a few cents: 18 invocations of a few seconds, Logs Insights scans of one small log group, `GetMetricStatistics` calls, and the custom metrics of four service names (about 24 series).

#### AWS permissions

The script needs these actions. The example policy limits IAM, Lambda and Logs to names that start with `cachedata-verify-`. Replace `ACCOUNT_ID`.

| Service | Actions |
|---------|---------|
| STS | `sts:GetCallerIdentity` |
| IAM | `CreateRole`, `AttachRolePolicy`, `DetachRolePolicy`, `DeleteRole`, `PassRole` |
| Lambda | `CreateFunction`, `GetFunctionConfiguration`, `UpdateFunctionConfiguration`, `InvokeFunction`, `DeleteFunction` |
| CloudWatch Logs | `StartQuery`, `GetQueryResults`, `DescribeLogStreams`, `GetLogEvents`, `DeleteLogGroup` |
| CloudWatch | `GetMetricStatistics` |

The script grants and needs no DynamoDB or S3 action, and no `lambda:GetFunction` or `lambda:ListAliases`. The Lambda waiters it uses call `GetFunctionConfiguration`, and it creates no alias, so it never lists aliases.

```json
{
	"Version": "2012-10-17",
	"Statement": [
		{ "Effect": "Allow", "Action": "sts:GetCallerIdentity", "Resource": "*" },
		{
			"Effect": "Allow",
			"Action": ["iam:CreateRole", "iam:DeleteRole"],
			"Resource": "arn:aws:iam::ACCOUNT_ID:role/cachedata-verify-*"
		},
		{
			"Effect": "Allow",
			"Action": ["iam:AttachRolePolicy", "iam:DetachRolePolicy"],
			"Resource": "arn:aws:iam::ACCOUNT_ID:role/cachedata-verify-*",
			"Condition": { "ArnEquals": { "iam:PolicyARN": "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole" } }
		},
		{
			"Effect": "Allow",
			"Action": "iam:PassRole",
			"Resource": "arn:aws:iam::ACCOUNT_ID:role/cachedata-verify-*",
			"Condition": { "StringEquals": { "iam:PassedToService": "lambda.amazonaws.com" } }
		},
		{
			"Effect": "Allow",
			"Action": [
				"lambda:CreateFunction", "lambda:GetFunctionConfiguration", "lambda:UpdateFunctionConfiguration",
				"lambda:InvokeFunction", "lambda:DeleteFunction"
			],
			"Resource": "arn:aws:lambda:*:ACCOUNT_ID:function:cachedata-verify-*"
		},
		{
			"Effect": "Allow",
			"Action": ["logs:StartQuery", "logs:DescribeLogStreams", "logs:GetLogEvents", "logs:DeleteLogGroup"],
			"Resource": [
				"arn:aws:logs:*:ACCOUNT_ID:log-group:/aws/lambda/cachedata-verify-*",
				"arn:aws:logs:*:ACCOUNT_ID:log-group:/aws/lambda/cachedata-verify-*:*"
			]
		},
		{ "Effect": "Allow", "Action": ["logs:GetQueryResults", "cloudwatch:GetMetricStatistics"], "Resource": "*" }
	]
}
```

`logs:GetQueryResults` and `cloudwatch:GetMetricStatistics` do not support a resource limit, so they use `"Resource": "*"`. The `iam:PolicyARN` condition limits attach and detach to the one managed policy the script uses, so the shared `cachedata-verify-` prefix cannot be used to give a role more access. If a call is refused, the script prints `Access denied. The credentials lack: <service:Action>`, deletes what it had created, and prints the `--cleanup <runId>` command. Nothing is tagged, so no `TagRole` or `TagResource` permission is needed. A role from the `AWSReservedSSO_PowerUserAccess` permission set usually has no `iam:*` actions, so the IAM actions above may have to be added.

### The command

```bash
node scripts/verify-metrics-batching.mjs --region us-east-1
```

1. The script prints the **account id, the Region, the profile (if any) and the list of resources it will create**. Check that this is the account you mean. Type `yes` to continue. Add `--yes` to skip the question. Without a terminal, `--yes` is required.
2. Wait. The script prints one line per step, and then per condition: `M1: Pass`, or `M1: Fail [check: detail]`. A run takes 25 to 45 minutes.
3. At the end it prints the path of the report, the Summary rows, and the exit code.

| Option | Meaning |
|--------|---------|
| `--region <region>` | AWS Region. Default: `AWS_REGION`, `AWS_DEFAULT_REGION`, then the profile's Region |
| `--profile <profile>` | AWS CLI profile |
| `--runtime nodejs22.x\|nodejs24.x` | Lambda runtime. Default `nodejs22.x`. Record which one you used |
| `--arch x86_64\|arm64` | Lambda architecture. Default `x86_64` |
| `--out <dir>` | Report directory. Default `./.verify-output/`, which Git ignores. A directory inside the repository must be ignored by Git |
| `--yes` | Do not ask for confirmation |
| `--dry-run` | Print the plan and exit. Makes no AWS call, no network call and no change to the file system. Use it to see what will happen |
| `--cleanup <runId>` | Delete leftover resources of an earlier run. `<runId>` is 8 lowercase hexadecimal characters, checked before any AWS call (see [If the script stops midway](#if-the-script-stops-midway)) |
| `--help` | Print the usage |

Any other option, or an invalid value, prints the usage and exits with code 2.

| Exit code | Meaning |
|-----------|---------|
| `0` | Every check of M1 to M6 passed |
| `1` | A check failed, a condition stopped on an error, or the account id was still in a report after redaction |
| `2` | The script refused to start. Nothing was created |
| `3` | The build, the fix check or the creation of the role or function failed. What was created was deleted |
| `4` | A deletion failed. Run the `--cleanup` command that the script prints. `4` takes precedence over the other codes |
| `130`, `143` | Stopped with Ctrl-C or `SIGTERM`. The script deleted what it had created first |

### What the script builds, creates and deletes

- **Package.** `npm pack` of this working tree, installed with `@aws-lambda-powertools/metrics@^2` in a temporary directory. No `@aws-lambda-powertools/logger`, `@aws-lambda-powertools/tracer` or `aws-xray-sdk-core`, and no Powertools layer, so the start-up line is the same in M1 to M4. The handler is `scripts/lib/verify-metrics-batching/lambda-handler.cjs`.
- **Fix check.** Before it creates anything, the script checks the installed package in two ways. The text check needs exactly one line with `NAMESPACE_MAX_LENGTH = 255` in the installed `MetricsHelper.js`. The behavior check runs a child process that records, flushes and records again, and counts the EMF documents after each step. It must see `1,0,0,0,1`. If the package does not hold the batching fix, the script stops with exit code 3 and names the counts it saw.
- **Created**, named `cachedata-verify-metrics-<runId>`. Nothing is tagged:

| Resource | Setting |
|----------|---------|
| IAM role | Trust for `lambda.amazonaws.com`. Only the `AWSLambdaBasicExecutionRole` managed policy. No DynamoDB, S3 or SSM access |
| Lambda function | Handler `index.handler`, 512 MB, 30 seconds, log format Text, tracing `PassThrough`, no layer, no VPC, runtime and architecture from the options |
| Log group | `/aws/lambda/cachedata-verify-metrics-<runId>`, created by Lambda on the first invocation |

- **Never created.** No DynamoDB table, no S3 bucket, no alias, no published version and no provisioned concurrency. The handler calls `Cache.init()` with a table name and a bucket name `cachedata-verify-metrics-<runId>-cache`. Nothing of that name exists, and the role has no access to DynamoDB or S3, so the cache is never reachable. The design probe showed that each `getData()` call still records `cache-read` (`CacheMiss` and `ReadLatency`), `endpoint-request` and `cache-write`, which is why `CacheHit` is expected to have no data point.
- **Deleted**: all of the above, at the end of the run, on an error and on Ctrl-C. The script deletes each resource by its exact name `cachedata-verify-metrics-<runId>` (the log group by `/aws/lambda/cachedata-verify-metrics-<runId>`). It never lists or scans for names, and a resource that is already gone is not an error. It touches nothing else in the account.
- **Each condition** sets all of the function's environment variables in one call, so nothing carries over, and changing them makes Lambda start new execution environments. The variables of each condition are in its section below. These variables are set in every condition:

| Variable | Value |
|----------|-------|
| `POWERTOOLS_SERVICE_NAME` | `cachedata-verify-metrics-<runId>-<run>`, for example `cachedata-verify-metrics-3fa9c01b-m1`. The run id and the condition id keep the CloudWatch Metrics checks to the data points of that condition and that run |
| `POWERTOOLS_METRICS_NAMESPACE` | `CacheDataVerify` |
| `VERIFY_RUN` | The condition's run name: `m1` to `m6` |
| `VERIFY_CACHE_NAME` | `cachedata-verify-metrics-<runId>-cache` |
| `VERIFY_ENDPOINT_URI` | `https://checkip.amazonaws.com/` |
| `VERIFY_ERROR_URI` | `https://s3.amazonaws.com/cachedata-verify-metrics-<runId>-cache/verify-missing` |

  No `AWS_LAMBDA_MAX_CONCURRENCY`, `POWERTOOLS_DEV`, `POWERTOOLS_METRICS_DISABLED`, `CACHE_USE_IN_MEMORY` or X-Ray variable is set.
- **Waiting.** The script polls CloudWatch Logs Insights and the log streams until the `REPORT` lines of the invocations have arrived (every 15 seconds, up to 5 minutes per condition), and, for M1 to M4, polls CloudWatch Metrics (every 30 seconds, up to 10 minutes per condition). It does not use a fixed sleep. A role that Lambda cannot use yet is retried for up to 60 seconds. An empty result in M5 and M6 counts only after the `REPORT` lines have arrived.

### How to read the report

The report is `./.verify-output/<runId>/report.md` (and `report.json`). The script removes the account id from it. Sections, in order:

1. **Verdict**: Pass, Fail or Not run for each condition, and the ids of the failed checks.
2. **Summary rows**: six table rows ready to paste.
3. **Setup results**: the values of the Setup results block.
4. **One section per condition**: start time, Pass or Fail, a table of checks with what was found, and the raw outputs in the order of the condition's results block.
5. **Cleanup**: what was deleted, and the command to run if a deletion failed.

The exit code is `0` only when M1 to M6 passed.

### Copy the results into this file

1. Replace the six rows of the **Summary of results** table with the rows of the report's **Summary rows** block.
2. Fill in **Tester** and **Date (UTC)** under **Setup results**, and paste the report's **Setup results** values into that block.
3. For each condition, paste the report's raw outputs into the condition's **Results** block, and copy its start time and **Result** (`Pass`, `Fail` or `Skipped`, with the reason).
4. Change the **Status** line at the top to `Passed` or `Failed`.

### If the script stops midway

- **Ctrl-C or a terminated run.** The script deletes what it created before it exits. Nothing else is needed.
- **A condition failed.** The report says which check and what was found. Do not edit the result. If M6 failed, the v1.4.2 release is blocked. If M1 to M5 failed, the agent reports the recorded result to the user and changes nothing until the user decides. Run the command again for a new, full run (each run has its own id and resources).
- **A condition says "run again".** Sequential invocations normally reuse one execution environment. If Lambda started a second environment, M1 can find no invocation after the first in an environment, and M3 can find a skipped invocation with no later invocation in its environment. The check names the cause. Run the command again.
- **Exit code 3 or 4, or a closed terminal.** Some resources may be left. The run id is in the plan that the script printed at the start (`Run id:`), in the report directory name, and in the resource names `cachedata-verify-metrics-<runId>`. Delete them with:

  ```bash
  node scripts/verify-metrics-batching.mjs --cleanup <runId> --region us-east-1
  ```

  It prints what it deletes and asks for confirmation (`--yes` skips it). It deletes the function, the log group, the policy attachment and the role, by their exact names, and nothing else. It exits with code 0 when nothing is left. If you no longer know the run id, look in the AWS console for IAM roles, Lambda functions and log groups whose names start with `cachedata-verify-metrics-`.

### Reference: what the conditions read

**What each invocation does.** The handler (`scripts/lib/verify-metrics-batching/lambda-handler.cjs`) loads the package when the environment starts. Each invocation of M1 to M6 sends the payload `{"getDataCalls":3,"okCalls":1,"errorCalls":1}` (M4 adds `"delayMs":5000`) and makes:

- 3 calls of `CacheableDataAccess.getData()`. Each records one cache read, one endpoint request and one cache write.
- 1 extra endpoint call that returns 200, and 1 that returns a status of 400 or more.

So each invocation records 3 cache reads, 3 cache writes and 5 endpoint requests, one of them with `EndpointError`. Every count stays under 100, so no document comes from Powertools' 100-value rule. With metrics on and the helper in Immediate mode, one invocation writes 11 documents (3 + 3 + 5). In Batched mode a flush writes 3 documents: one each for `cache-read`, `cache-write` and `endpoint-request`.

**Handler response.** The handler returns, and logs as `VERIFY {json}`:

| Field | Meaning |
|-------|---------|
| `run` | The condition's run name |
| `flushMode`, `flushed` | `VERIFY_FLUSH` (`always`, `never` or `skip-once`), and whether this invocation flushed |
| `invocationInEnvironment` | 1 for the first invocation in the environment, then 2, 3 and so on |
| `initType` | `on-demand` |
| `maxConcurrencySet` | `true` when `AWS_LAMBDA_MAX_CONCURRENCY` is set. Expected `false` |
| `state` | `tools.PowertoolsInit.getState()`: `tracer`, `logger`, `metrics` |
| `useInMemoryCache` | Expected `false` |
| `counts` | `cacheReads`, `cacheWrites`, `endpointCalls`. Expected 3, 3 and 5 |
| `endpointStatuses`, `cacheStatuses` | The statuses received |
| `requestId` | The Lambda request id |

**Log stream lines.** Each execution environment writes its own stream. The lines between `INIT_START` and the first `START RequestId:` are the Init phase. The start-up line is written with `console.info`, so in the Text log format it looks like `... undefined INFO [PowertoolsInit] tracer=none logger=off metrics=on`. A new on-demand environment has a `REPORT` line with `Init Duration`. The EMF documents of one invocation are the lines after its `START RequestId:` line and before its `REPORT RequestId:` line.

**Which streams are checked.** A condition's checks use only the new streams that hold the `START RequestId:` line of one of its invocations, and only the Query A and Query D rows whose `@logStream` is one of those streams. Lambda can start an environment that receives none of the condition's invocations, for example one started with the settings of an earlier condition just after the condition began (run `5617938d`, M5). Its lines say nothing about the condition, so it is not checked. The report names each such stream in a note, with its start-up line, its EMF lines and their service, and its lines stay in the raw outputs. Rows of Query B, R and W have no `@logStream` and are always used.

**An EMF document** is one JSON object on its own line. Metric values of a batched document are arrays. A metric recorded once keeps a single value. A batched `cache-read` document looks like this (values and `Timestamp` differ in a real run):

```json
{"_aws":{"Timestamp":1797708039379,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-3fa9c01b-m1","operation":"cache-read","CacheMiss":[1,1,1],"ReadLatency":[38,41,12]}
```

The `ColdStart` document is one line with `operation` `lambda-init`:

```json
{"_aws":{"Timestamp":1797708030112,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"ColdStart","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-3fa9c01b-m4","operation":"lambda-init","ColdStart":1}
```

**Query A, ColdStart lines** (M4):

```text
fields @timestamp, @logStream, operation, ColdStart
| filter ispresent(ColdStart)
| sort @timestamp asc
```

**Query B, new environments** (M1 to M4):

```text
filter @type = "REPORT" and ispresent(@initDuration)
| stats count() as newEnvironments
```

**Query D, every EMF line** (M5, M6):

```text
fields @timestamp, @logStream, @message
| filter @message like /"_aws"/
| sort @timestamp asc
```

**Query R, REPORT lines** (all conditions). It confirms that the logs of the invocations have arrived before an empty result is accepted:

```text
filter @type = "REPORT"
| stats count() as reports
```

**Query W, empty-store warning** (M1 to M4):

```text
filter @message like /No application metrics to publish/
| stats count() as warnings
```

**CloudWatch Metrics.** For M1 to M3 the script runs `get-metric-statistics` with `--namespace CacheDataVerify`, the condition's `service` dimension, `operation` of `cache-read`, `cache-write` or `endpoint-request`, `--period 60` and the statistics `SampleCount` and `Sum`, for `CacheMiss`, `ReadLatency`, `WriteLatency`, `EndpointLatency`, `EndpointError` and `CacheHit`. It adds up the data points of the condition. `CacheHit` is expected to have no data point, because the cache is never reachable. For M4 it reads `ColdStart` with `Sum` and `operation=lambda-init`.

### Setup results

**Tester:** Chad Kluck

**Date (UTC):** 2026-12-21

```text
Commit (git rev-parse --short HEAD): ac77356
Working tree clean (git status --short output, or "clean"): clean
NAMESPACE_MAX_LENGTH = 255 lines in the installed MetricsHelper.js (expected 1): 1
Batching fix check of the installed package (expected pass), documents per step: 1,0,0,0,1 (pass)
Installed @aws-lambda-powertools/metrics version: 2.37.0
npm ls @aws-lambda-powertools/metrics: cachedata-verify-metrics-function@1.0.0 /tmp/cachedata-verify-metrics-81jGkG/function
├─┬ @63klabs/cache-data@1.4.2
│ └── @aws-lambda-powertools/metrics@2.37.0 deduped
└── @aws-lambda-powertools/metrics@2.37.0
Function name: cachedata-verify-metrics-69c7c307 (deleted at the end of the run)
Region: us-east-2
Runtime: nodejs22.x
Architecture: x86_64
Log format: Text
```

## M1. Flush on every invocation

**Purpose:** confirm that, once a handler flushes, every later invocation in the same environment writes one EMF document per operation instead of one per record call, and that no metric value is lost. The first invocation in an environment still writes one document per record call. (D1, D2, D3)

**Packages:** the deployment package that the script builds (see [What the script builds, creates and deletes](#what-the-script-builds-creates-and-deletes)), with `@aws-lambda-powertools/metrics`. No layer.

**Environment variables** (besides the six that every condition sets):

| Variable | Value |
|----------|-------|
| `CACHE_DATA_POWERTOOLS_METRICS` | `true` |
| `VERIFY_FLUSH` | `always` |

**Invocation plan:** 4 invocations, one after another, each with the payload `{"getDataCalls":3,"okCalls":1,"errorCalls":1}`. Expected `state`: `{"tracer":false,"logger":false,"metrics":true}`.

**What to look for:**

- Every response has `"run":"m1"`, `"flushMode":"always"`, the expected `state`, `"useInMemoryCache":false`, `"maxConcurrencySet":false` and `counts` of 3, 3 and 5.
- Every invocation with `"invocationInEnvironment":1` wrote 3 `cache-read`, 3 `cache-write` and 5 `endpoint-request` documents, each with single values (11 documents).
- Every invocation with `"invocationInEnvironment"` above 1 wrote exactly one document for each of `cache-read`, `cache-write` and `endpoint-request` (3 documents), with value counts that equal the response's `counts`: 3 `ReadLatency`, 3 `WriteLatency`, 5 `EndpointLatency` and 1 `EndpointError`. At least one invocation is above 1.
- The `EndpointError` values of all documents add up to the number of endpoint statuses of 400 or more that the responses list.
- Every document has `Dimensions` `[["service","operation"]]`, the condition's service name and an `operation` of `lambda-init`, `cache-read`, `cache-write` or `endpoint-request`, with only that operation's metric names.
- No log line and no Query W row holds `No application metrics to publish`.
- In CloudWatch Metrics, the `SampleCount` of each metric equals the total the handler made (for example `ReadLatency` `SampleCount` equals the sum of `counts.cacheReads`), the `Sum` of `CacheMiss` and `EndpointError` equals its `SampleCount`, the `Sum` of each latency metric equals the sum of its values in the documents, and `CacheHit` has no data point.

**Pass when:** these checks pass: `responses`, `logs-arrived`, `invocations-found`, `immediate-first`, `batched-later`, `endpoint-error`, `dimensions`, `no-empty-warning` and `metric-counts`. A second document for one operation in a batched invocation fails `batched-later` and names the invocation, the operation and the count.

### Results

**Start time (UTC):** 2026-12-21T22:11:32.117Z

**Result:** Pass

| Check | Result | Detail |
|-------|--------|--------|
| responses | Pass | 4 responses as expected |
| logs-arrived | Pass | 4 or more REPORT lines found in streams and in Logs Insights |
| invocations-found | Pass | 4 invocation(s) have a START and a REPORT line in one new stream |
| immediate-first | Pass | every first invocation in an environment wrote one document per record call |
| batched-later | Pass | 3 later invocation(s) wrote one document per operation with the expected value counts |
| endpoint-error | Pass | EndpointError values add up to 4 = 4 endpoint status(es) of 400 or more |
| dimensions | Pass | 21 EMF document(s) have Dimensions [["service","operation"]], the condition's service and only the metrics of their operation |
| no-empty-warning | Pass | no line holds "No application metrics to publish" |
| metric-counts | Pass | CloudWatch SampleCount and Sum of every metric equal the totals of the responses and the documents |

Responses from the invocations:

```text
[
  {
    "run": "m1",
    "flushMode": "always",
    "flushed": true,
    "invocationInEnvironment": 1,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "2ed422ae-1f54-48f3-989b-b33b44ceccd2"
  },
  {
    "run": "m1",
    "flushMode": "always",
    "flushed": true,
    "invocationInEnvironment": 2,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "6b446ec9-de4f-4787-8cbe-d3091f84873c"
  },
  {
    "run": "m1",
    "flushMode": "always",
    "flushed": true,
    "invocationInEnvironment": 3,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "2e1ed780-b658-4cfe-8311-cd6933710eb5"
  },
  {
    "run": "m1",
    "flushMode": "always",
    "flushed": true,
    "invocationInEnvironment": 4,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "13752a73-6916-4659-9431-c8947c4f5206"
  }
]
```

Per-invocation table (request id, stream, position, flushed, documents and value counts per operation):

```text
request 2ed422ae-1f54-48f3-989b-b33b44ceccd2 | stream 2026/12/21/[$LATEST]a4813f5234d94208b68251ad8031b096 position 1 | flushed true | cache-read: 3 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 3 document(s) [WriteLatency=3]; endpoint-request: 5 document(s) [EndpointLatency=5,EndpointError=1]
request 6b446ec9-de4f-4787-8cbe-d3091f84873c | stream 2026/12/21/[$LATEST]a4813f5234d94208b68251ad8031b096 position 2 | flushed true | cache-read: 1 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 1 document(s) [WriteLatency=3]; endpoint-request: 1 document(s) [EndpointLatency=5,EndpointError=1]
request 2e1ed780-b658-4cfe-8311-cd6933710eb5 | stream 2026/12/21/[$LATEST]a4813f5234d94208b68251ad8031b096 position 3 | flushed true | cache-read: 1 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 1 document(s) [WriteLatency=3]; endpoint-request: 1 document(s) [EndpointLatency=5,EndpointError=1]
request 13752a73-6916-4659-9431-c8947c4f5206 | stream 2026/12/21/[$LATEST]a4813f5234d94208b68251ad8031b096 position 4 | flushed true | cache-read: 1 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 1 document(s) [WriteLatency=3]; endpoint-request: 1 document(s) [EndpointLatency=5,EndpointError=1]
```

EMF lines of each invocation:

```text
request 2ed422ae-1f54-48f3-989b-b33b44ceccd2 (stream 2026/12/21/[$LATEST]a4813f5234d94208b68251ad8031b096, position 1), 11 EMF line(s)
{"_aws":{"Timestamp":1797891100255,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"cache-read","CacheMiss":1,"ReadLatency":677}
{"_aws":{"Timestamp":1797891100320,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"endpoint-request","EndpointLatency":64}
{"_aws":{"Timestamp":1797891100343,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"cache-write","WriteLatency":21}
{"_aws":{"Timestamp":1797891100375,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"cache-read","CacheMiss":1,"ReadLatency":30}
{"_aws":{"Timestamp":1797891100391,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"endpoint-request","EndpointLatency":16}
{"_aws":{"Timestamp":1797891100401,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"cache-write","WriteLatency":9}
{"_aws":{"Timestamp":1797891100415,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"cache-read","CacheMiss":1,"ReadLatency":13}
{"_aws":{"Timestamp":1797891100433,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"endpoint-request","EndpointLatency":18}
{"_aws":{"Timestamp":1797891100455,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"cache-write","WriteLatency":21}
{"_aws":{"Timestamp":1797891100494,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"endpoint-request","EndpointLatency":38}
{"_aws":{"Timestamp":1797891100594,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"endpoint-request","EndpointLatency":100,"EndpointError":1}

request 6b446ec9-de4f-4787-8cbe-d3091f84873c (stream 2026/12/21/[$LATEST]a4813f5234d94208b68251ad8031b096, position 2), 3 EMF line(s)
{"_aws":{"Timestamp":1797891101469,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"cache-read","CacheMiss":[1,1,1],"ReadLatency":[9,28,8]}
{"_aws":{"Timestamp":1797891101469,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"cache-write","WriteLatency":[10,8,8]}
{"_aws":{"Timestamp":1797891101469,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"endpoint-request","EndpointLatency":[15,16,16,16,43],"EndpointError":1}

request 2e1ed780-b658-4cfe-8311-cd6933710eb5 (stream 2026/12/21/[$LATEST]a4813f5234d94208b68251ad8031b096, position 3), 3 EMF line(s)
{"_aws":{"Timestamp":1797891102281,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"cache-read","CacheMiss":[1,1,1],"ReadLatency":[8,12,8]}
{"_aws":{"Timestamp":1797891102282,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"cache-write","WriteLatency":[14,9,8]}
{"_aws":{"Timestamp":1797891102282,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"endpoint-request","EndpointLatency":[16,27,15,15,16],"EndpointError":1}

request 13752a73-6916-4659-9431-c8947c4f5206 (stream 2026/12/21/[$LATEST]a4813f5234d94208b68251ad8031b096, position 4), 3 EMF line(s)
{"_aws":{"Timestamp":1797891103137,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"cache-read","CacheMiss":[1,1,1],"ReadLatency":[8,10,8]}
{"_aws":{"Timestamp":1797891103137,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"cache-write","WriteLatency":[9,8,8]}
{"_aws":{"Timestamp":1797891103137,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-69c7c307-m1","operation":"endpoint-request","EndpointLatency":[29,15,16,15,17],"EndpointError":1}
```

Query B output:

```text
[
  {
    "newEnvironments": "1"
  }
]
```

Query R output:

```text
[
  {
    "reports": "4"
  }
]
```

Query W output:

```text
[]
```

`get-metric-statistics` outputs, one per metric and operation:

```text
cache-read/CacheMiss:
[
  {
    "Timestamp": "2026-12-21T16:11:00-06:00",
    "SampleCount": 12,
    "Sum": 12,
    "Unit": "Count"
  }
]

cache-read/ReadLatency:
[
  {
    "Timestamp": "2026-12-21T16:11:00-06:00",
    "SampleCount": 12,
    "Sum": 819,
    "Unit": "Milliseconds"
  }
]

cache-read/CacheHit:
[]

cache-write/WriteLatency:
[
  {
    "Timestamp": "2026-12-21T16:11:00-06:00",
    "SampleCount": 12,
    "Sum": 133,
    "Unit": "Milliseconds"
  }
]

endpoint-request/EndpointLatency:
[
  {
    "Timestamp": "2026-12-21T16:11:00-06:00",
    "SampleCount": 20,
    "Sum": 523,
    "Unit": "Milliseconds"
  }
]

endpoint-request/EndpointError:
[
  {
    "Timestamp": "2026-12-21T16:11:00-06:00",
    "SampleCount": 4,
    "Sum": 4,
    "Unit": "Count"
  }
]
```

## M2. Handler never flushes

**Purpose:** confirm that a handler that never calls `tools.flushMetrics()` behaves as before the change: one EMF document per record call in every invocation, and no metric lost. (D2)

**Packages:** as M1.

**Environment variables** (besides the six that every condition sets):

| Variable | Value |
|----------|-------|
| `CACHE_DATA_POWERTOOLS_METRICS` | `true` |
| `VERIFY_FLUSH` | `never` |

**Invocation plan:** 3 invocations, one after another, each with the payload `{"getDataCalls":3,"okCalls":1,"errorCalls":1}`. Expected `state`: `{"tracer":false,"logger":false,"metrics":true}`.

**What to look for:**

- Every response has `"run":"m2"`, `"flushMode":"never"`, `"flushed":false`, the expected `state`, and `counts` of 3, 3 and 5.
- Every invocation wrote 3 `cache-read`, 3 `cache-write` and 5 `endpoint-request` documents, each with single values (11 documents), however high its `invocationInEnvironment`.
- The `EndpointError` values add up to the number of endpoint statuses of 400 or more.
- Every document has `Dimensions` `[["service","operation"]]`, the condition's service name and the right metric names for its operation. No `No application metrics to publish` line.
- In CloudWatch Metrics, the `SampleCount` of each metric equals the total the handler made, as in M1.

**Pass when:** these checks pass: `responses`, `logs-arrived`, `invocations-found`, `immediate-all`, `endpoint-error`, `dimensions`, `no-empty-warning` and `metric-counts`.

### Results

**Start time (UTC):** 2026-12-21T22:12:03.062Z

**Result:** Pass

| Check | Result | Detail |
|-------|--------|--------|
| responses | Pass | 3 responses as expected |
| logs-arrived | Pass | 3 or more REPORT lines found in streams and in Logs Insights |
| invocations-found | Pass | 3 invocation(s) have a START and a REPORT line in one new stream |
| immediate-all | Pass | every invocation wrote one document per record call |
| endpoint-error | Pass | EndpointError values add up to 3 = 3 endpoint status(es) of 400 or more |
| dimensions | Pass | 34 EMF document(s) have Dimensions [["service","operation"]], the condition's service and only the metrics of their operation |
| no-empty-warning | Pass | no line holds "No application metrics to publish" |
| metric-counts | Pass | CloudWatch SampleCount and Sum of every metric equal the totals of the responses and the documents |

Responses from the invocations:

```text
[
  {
    "run": "m2",
    "flushMode": "never",
    "flushed": false,
    "invocationInEnvironment": 1,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "a18425b6-feda-41ff-bd4d-ee4943a31387"
  },
  {
    "run": "m2",
    "flushMode": "never",
    "flushed": false,
    "invocationInEnvironment": 2,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "e31d8453-5428-4c36-b445-18dfa881c614"
  },
  {
    "run": "m2",
    "flushMode": "never",
    "flushed": false,
    "invocationInEnvironment": 3,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "467eb2f8-63b8-4a27-a432-a2b78d85623d"
  }
]
```

Per-invocation table (request id, stream, position, flushed, documents and value counts per operation):

```text
request a18425b6-feda-41ff-bd4d-ee4943a31387 | stream 2026/12/21/[$LATEST]9c1ab124b21142f4ae51374f7c30c029 position 1 | flushed false | cache-read: 3 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 3 document(s) [WriteLatency=3]; endpoint-request: 5 document(s) [EndpointLatency=5,EndpointError=1]
request e31d8453-5428-4c36-b445-18dfa881c614 | stream 2026/12/21/[$LATEST]9c1ab124b21142f4ae51374f7c30c029 position 2 | flushed false | cache-read: 3 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 3 document(s) [WriteLatency=3]; endpoint-request: 5 document(s) [EndpointLatency=5,EndpointError=1]
request 467eb2f8-63b8-4a27-a432-a2b78d85623d | stream 2026/12/21/[$LATEST]9c1ab124b21142f4ae51374f7c30c029 position 3 | flushed false | cache-read: 3 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 3 document(s) [WriteLatency=3]; endpoint-request: 5 document(s) [EndpointLatency=5,EndpointError=1]
```

EMF lines of each invocation:

```text
request a18425b6-feda-41ff-bd4d-ee4943a31387 (stream 2026/12/21/[$LATEST]9c1ab124b21142f4ae51374f7c30c029, position 1), 11 EMF line(s)
{"_aws":{"Timestamp":1797891131006,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":641}
{"_aws":{"Timestamp":1797891131069,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"endpoint-request","EndpointLatency":62}
{"_aws":{"Timestamp":1797891131087,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-write","WriteLatency":16}
{"_aws":{"Timestamp":1797891131114,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":9}
{"_aws":{"Timestamp":1797891131130,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"endpoint-request","EndpointLatency":14}
{"_aws":{"Timestamp":1797891131152,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-write","WriteLatency":22}
{"_aws":{"Timestamp":1797891131171,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":17}
{"_aws":{"Timestamp":1797891131186,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"endpoint-request","EndpointLatency":15}
{"_aws":{"Timestamp":1797891131264,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-write","WriteLatency":78}
{"_aws":{"Timestamp":1797891131305,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"endpoint-request","EndpointLatency":40}
{"_aws":{"Timestamp":1797891131371,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"endpoint-request","EndpointLatency":66,"EndpointError":1}

request e31d8453-5428-4c36-b445-18dfa881c614 (stream 2026/12/21/[$LATEST]9c1ab124b21142f4ae51374f7c30c029, position 2), 11 EMF line(s)
{"_aws":{"Timestamp":1797891132008,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":9}
{"_aws":{"Timestamp":1797891132023,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"endpoint-request","EndpointLatency":15}
{"_aws":{"Timestamp":1797891132033,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-write","WriteLatency":10}
{"_aws":{"Timestamp":1797891132053,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":19}
{"_aws":{"Timestamp":1797891132068,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"endpoint-request","EndpointLatency":15}
{"_aws":{"Timestamp":1797891132078,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-write","WriteLatency":9}
{"_aws":{"Timestamp":1797891132091,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":12}
{"_aws":{"Timestamp":1797891132105,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"endpoint-request","EndpointLatency":14}
{"_aws":{"Timestamp":1797891132113,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-write","WriteLatency":7}
{"_aws":{"Timestamp":1797891132128,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"endpoint-request","EndpointLatency":14}
{"_aws":{"Timestamp":1797891132145,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"endpoint-request","EndpointLatency":16,"EndpointError":1}

request 467eb2f8-63b8-4a27-a432-a2b78d85623d (stream 2026/12/21/[$LATEST]9c1ab124b21142f4ae51374f7c30c029, position 3), 11 EMF line(s)
{"_aws":{"Timestamp":1797891132799,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":8}
{"_aws":{"Timestamp":1797891132814,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"endpoint-request","EndpointLatency":15}
{"_aws":{"Timestamp":1797891132823,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-write","WriteLatency":8}
{"_aws":{"Timestamp":1797891132831,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":7}
{"_aws":{"Timestamp":1797891132846,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"endpoint-request","EndpointLatency":15}
{"_aws":{"Timestamp":1797891132854,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-write","WriteLatency":8}
{"_aws":{"Timestamp":1797891132872,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":16}
{"_aws":{"Timestamp":1797891132899,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"endpoint-request","EndpointLatency":15}
{"_aws":{"Timestamp":1797891132908,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"cache-write","WriteLatency":9}
{"_aws":{"Timestamp":1797891132923,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"endpoint-request","EndpointLatency":14}
{"_aws":{"Timestamp":1797891132942,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-69c7c307-m2","operation":"endpoint-request","EndpointLatency":17,"EndpointError":1}
```

Query B output:

```text
[
  {
    "newEnvironments": "1"
  }
]
```

Query R output:

```text
[
  {
    "reports": "3"
  }
]
```

Query W output:

```text
[]
```

`get-metric-statistics` outputs, one per metric and operation:

```text
cache-read/CacheMiss:
[
  {
    "Timestamp": "2026-12-21T16:12:00-06:00",
    "SampleCount": 9,
    "Sum": 9,
    "Unit": "Count"
  }
]

cache-read/ReadLatency:
[
  {
    "Timestamp": "2026-12-21T16:12:00-06:00",
    "SampleCount": 9,
    "Sum": 738,
    "Unit": "Milliseconds"
  }
]

cache-read/CacheHit:
[]

cache-write/WriteLatency:
[
  {
    "Timestamp": "2026-12-21T16:12:00-06:00",
    "SampleCount": 9,
    "Sum": 167,
    "Unit": "Milliseconds"
  }
]

endpoint-request/EndpointLatency:
[
  {
    "Timestamp": "2026-12-21T16:12:00-06:00",
    "SampleCount": 15,
    "Sum": 347,
    "Unit": "Milliseconds"
  }
]

endpoint-request/EndpointError:
[
  {
    "Timestamp": "2026-12-21T16:12:00-06:00",
    "SampleCount": 3,
    "Sum": 3,
    "Unit": "Count"
  }
]
```

## M3. Flush skipped on one invocation

**Purpose:** confirm that an invocation whose flush is skipped writes no EMF document, and that its values appear in the next flush in the same environment, so no metric is lost. (D2, V2)

**Packages:** as M1.

**Environment variables** (besides the six that every condition sets):

| Variable | Value |
|----------|-------|
| `CACHE_DATA_POWERTOOLS_METRICS` | `true` |
| `VERIFY_FLUSH` | `skip-once` |

`skip-once` skips the flush only when `invocationInEnvironment` is 2.

**Invocation plan:** 4 invocations, one after another, each with the payload `{"getDataCalls":3,"okCalls":1,"errorCalls":1}`. Expected `state`: `{"tracer":false,"logger":false,"metrics":true}`.

**What to look for:**

- Every response has `"run":"m3"`, `"flushMode":"skip-once"`, the expected `state`, and `counts` of 3, 3 and 5. At least one response has `"flushed":false`.
- The invocation with `invocationInEnvironment` 1 wrote 11 documents, one per record call.
- Each invocation with `"flushed":false` wrote no EMF document.
- The invocation after each skipped one, in the same stream, wrote exactly one document per operation, with value counts equal to its own counts plus the skipped invocation's: 6 `ReadLatency`, 6 `WriteLatency`, 10 `EndpointLatency` and 2 `EndpointError`.
- The `EndpointError` values add up to the number of endpoint statuses of 400 or more.
- Every document has `Dimensions` `[["service","operation"]]`, the condition's service name and the right metric names. No `No application metrics to publish` line.
- In CloudWatch Metrics, the `SampleCount` of each metric equals the total the handler made, as in M1.

**Pass when:** these checks pass: `responses`, `logs-arrived`, `invocations-found`, `immediate-first`, `skipped-writes-nothing`, `carried-over`, `endpoint-error`, `dimensions`, `no-empty-warning` and `metric-counts`. If the skipped invocation is the last in its stream, `carried-over` fails with "the skipped invocation had no later invocation in its environment; run again". Run the command again.

### Results

**Start time (UTC):** 2026-12-21T22:12:33.311Z

**Result:** Pass

| Check | Result | Detail |
|-------|--------|--------|
| responses | Pass | 4 responses as expected |
| logs-arrived | Pass | 4 or more REPORT lines found in streams and in Logs Insights |
| invocations-found | Pass | 4 invocation(s) have a START and a REPORT line in one new stream |
| immediate-first | Pass | every first invocation in an environment wrote one document per record call |
| skipped-writes-nothing | Pass | 1 skipped invocation(s) wrote no EMF document |
| carried-over | Pass | 1 skipped invocation(s): the next flush in the same stream holds their values |
| endpoint-error | Pass | EndpointError values add up to 4 = 4 endpoint status(es) of 400 or more |
| dimensions | Pass | 18 EMF document(s) have Dimensions [["service","operation"]], the condition's service and only the metrics of their operation |
| no-empty-warning | Pass | no line holds "No application metrics to publish" |
| metric-counts | Pass | CloudWatch SampleCount and Sum of every metric equal the totals of the responses and the documents |

Responses from the invocations:

```text
[
  {
    "run": "m3",
    "flushMode": "skip-once",
    "flushed": true,
    "invocationInEnvironment": 1,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "81b1b503-ac21-484b-b047-0ac28a14be5c"
  },
  {
    "run": "m3",
    "flushMode": "skip-once",
    "flushed": false,
    "invocationInEnvironment": 2,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "fcca561e-4b5f-48b3-a906-01ef05c5f06c"
  },
  {
    "run": "m3",
    "flushMode": "skip-once",
    "flushed": true,
    "invocationInEnvironment": 3,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "d14d5901-90d2-4c28-9a3b-a7d8044045f3"
  },
  {
    "run": "m3",
    "flushMode": "skip-once",
    "flushed": true,
    "invocationInEnvironment": 4,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "e3649707-66ca-45c1-8bd8-5db59cf44f2f"
  }
]
```

Per-invocation table (request id, stream, position, flushed, documents and value counts per operation):

```text
request 81b1b503-ac21-484b-b047-0ac28a14be5c | stream 2026/12/21/[$LATEST]0b5f0c03cce14bd8b4078e56c07ca64c position 1 | flushed true | cache-read: 3 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 3 document(s) [WriteLatency=3]; endpoint-request: 5 document(s) [EndpointLatency=5,EndpointError=1]
request fcca561e-4b5f-48b3-a906-01ef05c5f06c | stream 2026/12/21/[$LATEST]0b5f0c03cce14bd8b4078e56c07ca64c position 2 | flushed false | cache-read: 0 document(s) [CacheMiss=0,CacheHit=0,ReadLatency=0]; cache-write: 0 document(s) [WriteLatency=0]; endpoint-request: 0 document(s) [EndpointLatency=0,EndpointError=0]
request d14d5901-90d2-4c28-9a3b-a7d8044045f3 | stream 2026/12/21/[$LATEST]0b5f0c03cce14bd8b4078e56c07ca64c position 3 | flushed true | cache-read: 1 document(s) [CacheMiss=6,CacheHit=0,ReadLatency=6]; cache-write: 1 document(s) [WriteLatency=6]; endpoint-request: 1 document(s) [EndpointLatency=10,EndpointError=2]
request e3649707-66ca-45c1-8bd8-5db59cf44f2f | stream 2026/12/21/[$LATEST]0b5f0c03cce14bd8b4078e56c07ca64c position 4 | flushed true | cache-read: 1 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 1 document(s) [WriteLatency=3]; endpoint-request: 1 document(s) [EndpointLatency=5,EndpointError=1]
```

EMF lines of each invocation:

```text
request 81b1b503-ac21-484b-b047-0ac28a14be5c (stream 2026/12/21/[$LATEST]0b5f0c03cce14bd8b4078e56c07ca64c, position 1), 11 EMF line(s)
{"_aws":{"Timestamp":1797891161577,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m3","operation":"cache-read","CacheMiss":1,"ReadLatency":652}
{"_aws":{"Timestamp":1797891161658,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m3","operation":"endpoint-request","EndpointLatency":80}
{"_aws":{"Timestamp":1797891161680,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m3","operation":"cache-write","WriteLatency":21}
{"_aws":{"Timestamp":1797891161700,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m3","operation":"cache-read","CacheMiss":1,"ReadLatency":18}
{"_aws":{"Timestamp":1797891161716,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m3","operation":"endpoint-request","EndpointLatency":16}
{"_aws":{"Timestamp":1797891161733,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m3","operation":"cache-write","WriteLatency":16}
{"_aws":{"Timestamp":1797891161753,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m3","operation":"cache-read","CacheMiss":1,"ReadLatency":18}
{"_aws":{"Timestamp":1797891161768,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m3","operation":"endpoint-request","EndpointLatency":15}
{"_aws":{"Timestamp":1797891161851,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m3","operation":"cache-write","WriteLatency":82}
{"_aws":{"Timestamp":1797891161891,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m3","operation":"endpoint-request","EndpointLatency":40}
{"_aws":{"Timestamp":1797891161958,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-69c7c307-m3","operation":"endpoint-request","EndpointLatency":65,"EndpointError":1}

request fcca561e-4b5f-48b3-a906-01ef05c5f06c (stream 2026/12/21/[$LATEST]0b5f0c03cce14bd8b4078e56c07ca64c, position 2), 0 EMF line(s)

request d14d5901-90d2-4c28-9a3b-a7d8044045f3 (stream 2026/12/21/[$LATEST]0b5f0c03cce14bd8b4078e56c07ca64c, position 3), 3 EMF line(s)
{"_aws":{"Timestamp":1797891163719,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m3","operation":"cache-read","CacheMiss":[1,1,1,1,1,1],"ReadLatency":[9,15,7,8,20,8]}
{"_aws":{"Timestamp":1797891163719,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m3","operation":"cache-write","WriteLatency":[9,9,11,9,9,8]}
{"_aws":{"Timestamp":1797891163719,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-69c7c307-m3","operation":"endpoint-request","EndpointLatency":[16,16,15,16,16,15,15,15,15,16],"EndpointError":[1,1]}

request e3649707-66ca-45c1-8bd8-5db59cf44f2f (stream 2026/12/21/[$LATEST]0b5f0c03cce14bd8b4078e56c07ca64c, position 4), 3 EMF line(s)
{"_aws":{"Timestamp":1797891164606,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m3","operation":"cache-read","CacheMiss":[1,1,1],"ReadLatency":[8,7,11]}
{"_aws":{"Timestamp":1797891164606,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-69c7c307-m3","operation":"cache-write","WriteLatency":[8,7,9]}
{"_aws":{"Timestamp":1797891164606,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-69c7c307-m3","operation":"endpoint-request","EndpointLatency":[15,15,15,15,15],"EndpointError":1}
```

Query B output:

```text
[
  {
    "newEnvironments": "1"
  }
]
```

Query R output:

```text
[
  {
    "reports": "4"
  }
]
```

Query W output:

```text
[]
```

`get-metric-statistics` outputs, one per metric and operation:

```text
cache-read/CacheMiss:
[
  {
    "Timestamp": "2026-12-21T16:12:00-06:00",
    "SampleCount": 12,
    "Sum": 12,
    "Unit": "Count"
  }
]

cache-read/ReadLatency:
[
  {
    "Timestamp": "2026-12-21T16:12:00-06:00",
    "SampleCount": 12,
    "Sum": 781,
    "Unit": "Milliseconds"
  }
]

cache-read/CacheHit:
[]

cache-write/WriteLatency:
[
  {
    "Timestamp": "2026-12-21T16:12:00-06:00",
    "SampleCount": 12,
    "Sum": 198,
    "Unit": "Milliseconds"
  }
]

endpoint-request/EndpointLatency:
[
  {
    "Timestamp": "2026-12-21T16:12:00-06:00",
    "SampleCount": 20,
    "Sum": 446,
    "Unit": "Milliseconds"
  }
]

endpoint-request/EndpointError:
[
  {
    "Timestamp": "2026-12-21T16:12:00-06:00",
    "SampleCount": 4,
    "Sum": 4,
    "Unit": "Count"
  }
]
```

## M4. ColdStart is unchanged

**Purpose:** confirm that batching did not change `ColdStart`: each new on-demand environment writes exactly one `ColdStart` document with `operation` `lambda-init` during Init, before its first `START RequestId:`, and none later. (Requirement 6)

**Packages:** as M1.

**Environment variables** (besides the six that every condition sets):

| Variable | Value |
|----------|-------|
| `CACHE_DATA_POWERTOOLS_METRICS` | `true` |
| `VERIFY_FLUSH` | `always` |

**Invocation plan:** 3 invocations at the same time, each with the payload `{"getDataCalls":3,"okCalls":1,"errorCalls":1,"delayMs":5000}`. The 5-second delay keeps each environment busy, so the three invocations need separate environments. Expected `state`: `{"tracer":false,"logger":false,"metrics":true}`.

**What to look for:**

- Every response has `"run":"m4"`, `"initType":"on-demand"`, the expected `state` and `counts` of 3, 3 and 5.
- In every new stream the Init lines hold, in this order: `INIT_START`, the start-up line `[PowertoolsInit] tracer=none logger=off metrics=on`, then one `ColdStart` document. All three come before the first `START RequestId:`.
- Every `ColdStart` document holds only the metric `ColdStart` with value 1 and unit `Count`, `Dimensions` `[["service","operation"]]`, `operation` `lambda-init` and the condition's service name.
- No stream has a `ColdStart` document after its first `START RequestId:`.
- Query A returns as many rows as Query B's `newEnvironments` (usually 3), and every row has `operation` `lambda-init`.
- In CloudWatch Metrics, the `Sum` of `ColdStart` for the condition's service and `operation=lambda-init` equals `newEnvironments`.
- Every EMF document has the right `Dimensions`, and no line holds `No application metrics to publish`.

**Pass when:** these checks pass: `responses`, `logs-arrived`, `init-order`, `coldstart-document`, `no-coldstart-after-start`, `query-a-b`, `metric-sum`, `dimensions` and `no-empty-warning`.

### Results

**Start time (UTC):** 2026-12-21T22:13:04.636Z

**Result:** Pass

| Check | Result | Detail |
|-------|--------|--------|
| responses | Pass | 3 responses as expected |
| logs-arrived | Pass | 3 or more REPORT lines found in streams and in Logs Insights |
| init-order | Pass | 3 stream(s): INIT_START, start-up line, one ColdStart document, then START |
| coldstart-document | Pass | 3 ColdStart document(s) hold only ColdStart 1 for operation lambda-init |
| no-coldstart-after-start | Pass | no ColdStart document after a START RequestId line |
| query-a-b | Pass | Query A has 3 row(s) = Query B newEnvironments 3, all lambda-init |
| metric-sum | Pass | ColdStart Sum 3 = newEnvironments 3 |
| dimensions | Pass | 36 EMF document(s) have Dimensions [["service","operation"]], the condition's service and only the metrics of their operation |
| no-empty-warning | Pass | no line holds "No application metrics to publish" |

- Note: 3 new environment(s) started for 3 concurrent invocations

Responses from the invocations:

```text
[
  {
    "run": "m4",
    "flushMode": "always",
    "flushed": true,
    "invocationInEnvironment": 1,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "8147b360-f00e-4711-9d4e-a6caaaa78b33"
  },
  {
    "run": "m4",
    "flushMode": "always",
    "flushed": true,
    "invocationInEnvironment": 1,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "62c37fa9-92ab-4f00-88ec-7fec03c865ce"
  },
  {
    "run": "m4",
    "flushMode": "always",
    "flushed": true,
    "invocationInEnvironment": 1,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "a8227e60-5ba6-4242-8529-263a351999c7"
  }
]
```

Log stream name, and its lines from INIT_START through the first START RequestId: (one per stream):

```text
Log stream: 2026/12/21/[$LATEST]cdfd480375f541a7b1b57a12f08c4080
INIT_START Runtime Version: nodejs:22.mainline.v197	Runtime Version ARN: arn:aws:lambda:us-east-2::runtime:8e3a785bc9c6f1c1d8514e17ba487a2eed53836b6d0d463720abffeff8d6e8e5
2026-12-21T22:13:11.992Z	undefined	INFO	[PowertoolsInit] tracer=none logger=off metrics=on
{"_aws":{"Timestamp":1797891191995,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"ColdStart","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-69c7c307-m4","operation":"lambda-init","ColdStart":1}
START RequestId: 8147b360-f00e-4711-9d4e-a6caaaa78b33 Version: $LATEST

Log stream: 2026/12/21/[$LATEST]fc235396c379409392fe8616fb398413
INIT_START Runtime Version: nodejs:22.mainline.v197	Runtime Version ARN: arn:aws:lambda:us-east-2::runtime:8e3a785bc9c6f1c1d8514e17ba487a2eed53836b6d0d463720abffeff8d6e8e5
2026-12-21T22:13:12.011Z	undefined	INFO	[PowertoolsInit] tracer=none logger=off metrics=on
{"_aws":{"Timestamp":1797891192015,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"ColdStart","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-69c7c307-m4","operation":"lambda-init","ColdStart":1}
START RequestId: 62c37fa9-92ab-4f00-88ec-7fec03c865ce Version: $LATEST

Log stream: 2026/12/21/[$LATEST]57233da06cb94d70965d70f861878baf
INIT_START Runtime Version: nodejs:22.mainline.v197	Runtime Version ARN: arn:aws:lambda:us-east-2::runtime:8e3a785bc9c6f1c1d8514e17ba487a2eed53836b6d0d463720abffeff8d6e8e5
2026-12-21T22:13:12.043Z	undefined	INFO	[PowertoolsInit] tracer=none logger=off metrics=on
{"_aws":{"Timestamp":1797891192047,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"ColdStart","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-69c7c307-m4","operation":"lambda-init","ColdStart":1}
START RequestId: a8227e60-5ba6-4242-8529-263a351999c7 Version: $LATEST
```

Query A output:

```text
[
  {
    "@timestamp": "2026-12-21 22:13:11.996",
    "@logStream": "2026/12/21/[$LATEST]cdfd480375f541a7b1b57a12f08c4080",
    "operation": "lambda-init",
    "ColdStart": "1"
  },
  {
    "@timestamp": "2026-12-21 22:13:12.015",
    "@logStream": "2026/12/21/[$LATEST]fc235396c379409392fe8616fb398413",
    "operation": "lambda-init",
    "ColdStart": "1"
  },
  {
    "@timestamp": "2026-12-21 22:13:12.047",
    "@logStream": "2026/12/21/[$LATEST]57233da06cb94d70965d70f861878baf",
    "operation": "lambda-init",
    "ColdStart": "1"
  }
]
```

Query B output:

```text
[
  {
    "newEnvironments": "3"
  }
]
```

Query R output:

```text
[
  {
    "reports": "3"
  }
]
```

Query W output:

```text
[]
```

`get-metric-statistics` output for `ColdStart` with `operation=lambda-init`:

```text
[
  {
    "Timestamp": "2026-12-21T16:13:00-06:00",
    "Sum": 3,
    "Unit": "Count"
  }
]
```

## M5. Opted in, with metrics turned off

**Purpose:** confirm that a function that is opted in to Powertools with metrics turned off writes no EMF document, although the handler flushes and the package records operations. (Requirement 3)

**Packages:** as M1.

**Environment variables** (besides the six that every condition sets):

| Variable | Value |
|----------|-------|
| `CACHE_DATA_POWERTOOLS` | `true` |
| `CACHE_DATA_POWERTOOLS_METRICS` | `false` |
| `VERIFY_FLUSH` | `always` |

**Invocation plan:** 2 invocations, one after another, each with the payload `{"getDataCalls":3,"okCalls":1,"errorCalls":1}`. Expected `state`: `{"tracer":false,"logger":false,"metrics":false}`.

**What to look for:**

- Every response has `"run":"m5"`, the expected `state` and `counts` of 3, 3 and 5.
- Every new stream has the start-up line `[PowertoolsInit] tracer=none logger=off metrics=off` between `INIT_START` and the first `START RequestId:`.
- Query D has no row, and no line of any stream contains an EMF document.
- The `REPORT` lines of both invocations have arrived (Query R and the streams). An empty result counts only after that.

**Pass when:** these checks pass: `responses`, `logs-arrived`, `start-up-line` and `no-emf`.

### Results

**Start time (UTC):** 2026-12-21T22:13:40.407Z

**Result:** Pass

| Check | Result | Detail |
|-------|--------|--------|
| responses | Pass | 2 responses as expected |
| logs-arrived | Pass | 2 or more REPORT lines found in streams and in Logs Insights |
| start-up-line | Pass | 1 stream(s) have the start-up line with metrics=off in the Init lines |
| no-emf | Pass | Query D has no row and no stream has an EMF line |

Responses from the invocations:

```text
[
  {
    "run": "m5",
    "flushMode": "always",
    "flushed": true,
    "invocationInEnvironment": 1,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": false
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "0e014592-57a5-4a46-abb0-57d655b8c09c"
  },
  {
    "run": "m5",
    "flushMode": "always",
    "flushed": true,
    "invocationInEnvironment": 2,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": false
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "0ab56032-6500-41dc-93ed-207f74190c00"
  }
]
```

Log stream name, and its lines from INIT_START through the first START RequestId::

```text
Log stream: 2026/12/21/[$LATEST]6b19727b0b144ad780db24a00d8f5224
INIT_START Runtime Version: nodejs:22.mainline.v197	Runtime Version ARN: arn:aws:lambda:us-east-2::runtime:8e3a785bc9c6f1c1d8514e17ba487a2eed53836b6d0d463720abffeff8d6e8e5
2026-12-21T22:13:47.825Z	undefined	INFO	[PowertoolsInit] tracer=none logger=off metrics=off
START RequestId: 0e014592-57a5-4a46-abb0-57d655b8c09c Version: $LATEST
```

Query D output:

```text
[]
```

Query R output:

```text
[
  {
    "reports": "2"
  }
]
```

## M6. Not opted in

**Purpose:** confirm that a function that is not opted in to Powertools writes no Powertools output at all: no start-up line and no EMF document. A failure here blocks the v1.4.2 release. (Requirement 3)

**Packages:** as M1.

**Environment variables** (besides the six that every condition sets):

| Variable | Value |
|----------|-------|
| `VERIFY_FLUSH` | `always` |

No `CACHE_DATA_POWERTOOLS` or `CACHE_DATA_POWERTOOLS_METRICS` variable is set.

**Invocation plan:** 2 invocations, one after another, each with the payload `{"getDataCalls":3,"okCalls":1,"errorCalls":1}`. Expected `state`: `{"tracer":false,"logger":false,"metrics":false}`.

**What to look for:**

- Every response has `"run":"m6"`, the expected `state` and `counts` of 3, 3 and 5.
- No new stream has a `[PowertoolsInit]` line.
- Query D has no row, and no line of any stream contains an EMF document.
- The `REPORT` lines of both invocations have arrived (Query R and the streams). An empty result counts only after that.

**Pass when:** these checks pass: `responses`, `logs-arrived`, `no-start-up-line` and `no-emf`.

### Results

**Start time (UTC):** 2026-12-21T22:14:09.107Z

**Result:** Pass

| Check | Result | Detail |
|-------|--------|--------|
| responses | Pass | 2 responses as expected |
| logs-arrived | Pass | 2 or more REPORT lines found in streams and in Logs Insights |
| no-start-up-line | Pass | no [PowertoolsInit] line in any new stream |
| no-emf | Pass | Query D has no row and no stream has an EMF line |

Responses from the invocations:

```text
[
  {
    "run": "m6",
    "flushMode": "always",
    "flushed": true,
    "invocationInEnvironment": 1,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": false
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "edd9b9ad-59ad-4955-892a-6aa26622a5cb"
  },
  {
    "run": "m6",
    "flushMode": "always",
    "flushed": true,
    "invocationInEnvironment": 2,
    "initType": "on-demand",
    "maxConcurrencySet": false,
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": false
    },
    "useInMemoryCache": false,
    "counts": {
      "cacheReads": 3,
      "cacheWrites": 3,
      "endpointCalls": 5
    },
    "endpointStatuses": [
      200,
      200,
      200,
      200,
      404
    ],
    "cacheStatuses": [
      "original",
      "original",
      "original"
    ],
    "requestId": "ac978475-2973-4a5a-a7b0-84fffadb2f2b"
  }
]
```

Log stream name, and its lines from INIT_START through the first START RequestId::

```text
Log stream: 2026/12/21/[$LATEST]4918e7b85bb04c5dbd6dd28aca357463
INIT_START Runtime Version: nodejs:22.mainline.v197	Runtime Version ARN: arn:aws:lambda:us-east-2::runtime:8e3a785bc9c6f1c1d8514e17ba487a2eed53836b6d0d463720abffeff8d6e8e5
START RequestId: edd9b9ad-59ad-4955-892a-6aa26622a5cb Version: $LATEST
```

Query D output:

```text
[]
```

Query R output:

```text
[
  {
    "reports": "2"
  }
]
```

## Cleanup

Paste the report's **Cleanup** section here.

```text
- deleted: delete function cachedata-verify-metrics-69c7c307
- deleted: delete log group /aws/lambda/cachedata-verify-metrics-69c7c307
- deleted: detach role policy cachedata-verify-metrics-69c7c307 arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
- deleted: delete role cachedata-verify-metrics-69c7c307
```

Notes:

## After all conditions

The script has already deleted the function, the role and the log group. Check the report's **Cleanup** section for a failed deletion. Then fill in the **Summary of results** table and the **Status** line as described in [Copy the results into this file](#copy-the-results-into-this-file). The final task of the spec starts only when the table has a result for each of M1 to M6.
