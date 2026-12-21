# Live-function verification: one EMF document is written per operation per flush

> **Status**: Failed
> **Plan**: [PLAN.md](PLAN.md), decisions D1 to D7, runtime checks V1 and V2, Section 6.5
> **When to run**: after the implementation tasks for this spec are complete and the automated tests pass, and before the v1.4.2 release
> **Who runs it**: the tester, with the one command in [How to run](#how-to-run), in an AWS account that is not production. The script creates its own throwaway function, so no existing function is used or changed. It creates no DynamoDB table and no S3 bucket.

**Rules for agents:** do not run the script (except `--dry-run` and `--help`), do not run `--cleanup`, do not call any `aws` command, do not fill in any result, and do not change the status line. Only the tester writes in the **Results** blocks, the **Summary of results** table and the **Status** line.

**Rules for the tester:** paste raw output from the report. Do not summarize it. If a condition cannot be run, write `Skipped` and the reason in that condition's result line. Conditions M1 to M6 are all required. A failed M6 blocks the v1.4.2 release, because the failure would affect functions that are not opted in.

## Summary of results

| Condition | What it checks | Required | Result |
|-----------|----------------|----------|--------|
| [M1](#m1-flush-on-every-invocation) | One EMF document per operation per flush after the first flush, no metric lost | Yes | Pass (script run 5617938d, 2026-12-21) |
| [M2](#m2-handler-never-flushes) | One EMF document per record call when the handler never flushes, no metric lost | Yes | Pass (script run 5617938d, 2026-12-21) |
| [M3](#m3-flush-skipped-on-one-invocation) | A skipped flush writes nothing, and its values appear in the next flush | Yes | Pass (script run 5617938d, 2026-12-21) |
| [M4](#m4-coldstart-is-unchanged) | One `ColdStart` document at Init per new environment, none after the first `START` | Yes | Pass (script run 5617938d, 2026-12-21) |
| [M5](#m5-opted-in-with-metrics-turned-off) | No EMF document when metrics are turned off | Yes | Fail (script run 5617938d, 2026-12-21) |
| [M6](#m6-not-opted-in) | No Powertools output when the function is not opted in | Yes | Pass (script run 5617938d, 2026-12-21) |

## How to run

One command runs every condition. It builds the package, creates a throwaway IAM role and Lambda function, runs M1 to M6, writes a report, and deletes everything it created.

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

**Tester:**

**Date (UTC):** 2026-12-21

```text
Commit (git rev-parse --short HEAD): 32b4170
Working tree clean (git status --short output, or "clean"): M docs/features/tools/powertools-integration.md
 M scripts/README.md
 M scripts/lib/verify-coldstart/evaluators.mjs
 M scripts/lib/verify-coldstart/metrics.mjs
 M scripts/lib/verify-coldstart/options.mjs
 M scripts/lib/verify-coldstart/plan.mjs
 M scripts/lib/verify-coldstart/report.mjs
 M scripts/lib/verify-coldstart/resources.mjs
RM scripts/lib/verify-coldstart/aws-cli.mjs -> scripts/lib/verify-live/aws-cli.mjs
RM scripts/lib/verify-coldstart/build.mjs -> scripts/lib/verify-live/build.mjs
RM scripts/lib/verify-coldstart/log-analysis.mjs -> scripts/lib/verify-live/log-analysis.mjs
RM scripts/lib/verify-coldstart/logs.mjs -> scripts/lib/verify-live/logs.mjs
RM scripts/lib/verify-coldstart/poll.mjs -> scripts/lib/verify-live/poll.mjs
RM scripts/lib/verify-coldstart/process-runner.mjs -> scripts/lib/verify-live/process-runner.mjs
RM scripts/lib/verify-coldstart/runner.mjs -> scripts/lib/verify-live/runner.mjs
RM scripts/lib/verify-coldstart/zip.mjs -> scripts/lib/verify-live/zip.mjs
 M scripts/verify-coldstart.mjs
 M src/lib/tools/PowertoolsInit.js
 M src/lib/utils/MetricsHelper.js
 M test/powertools/fixtures/powertools-load-child.cjs
 M test/powertools/helpers/env-helper.mjs
 M test/powertools/integration/full-powertools-integration-tests.jest.mjs
 M test/powertools/integration/powertools-module-load-integration-tests.jest.mjs
 M test/powertools/property/cache-hit-miss-exclusivity-property-tests.jest.mjs
 M test/powertools/property/endpoint-error-metric-property-tests.jest.mjs
 M test/powertools/property/latency-metric-accuracy-property-tests.jest.mjs
 M test/powertools/property/namespace-validation-property-tests.jest.mjs
 M test/powertools/property/operation-dimension-property-tests.jest.mjs
 M test/powertools/unit/metrics-helper-tests.jest.mjs
 M test/scripts/verify-coldstart/build-and-cli-args-tests.jest.mjs
 M test/scripts/verify-coldstart/resources-and-report-tests.jest.mjs
 M test/scripts/verify-coldstart/support-modules-tests.jest.mjs
 M types/lib/tools/index.d.ts
?? .kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/
?? scripts/lib/verify-coldstart/steps.mjs
?? scripts/lib/verify-coldstart/suite.mjs
?? scripts/lib/verify-live/cli.mjs
?? scripts/lib/verify-live/metrics.mjs
?? scripts/lib/verify-live/options.mjs
?? scripts/lib/verify-live/plan.mjs
?? scripts/lib/verify-live/report.mjs
?? scripts/lib/verify-live/resources.mjs
?? scripts/lib/verify-live/suite.mjs
?? scripts/lib/verify-metrics-batching/
?? scripts/verify-metrics-batching.mjs
?? test/powertools/helpers/emf-capture.mjs
?? test/powertools/property/metrics-batching-property-tests.jest.mjs
?? test/powertools/unit/metrics-batching-unit-tests.jest.mjs
?? test/powertools/unit/namespace-limit-unit-tests.jest.mjs
?? test/scripts/verify-live/
?? test/scripts/verify-metrics-batching/
NAMESPACE_MAX_LENGTH = 255 lines in the installed MetricsHelper.js (expected 1): 1
Batching fix check of the installed package (expected pass), documents per step: 1,0,0,0,1 (pass)
Installed @aws-lambda-powertools/metrics version: 2.37.0
npm ls @aws-lambda-powertools/metrics: cachedata-verify-metrics-function@1.0.0 /tmp/cachedata-verify-metrics-f0ZRO5/function
├─┬ @63klabs/cache-data@1.4.2
│ └── @aws-lambda-powertools/metrics@2.37.0 deduped
└── @aws-lambda-powertools/metrics@2.37.0
Function name: cachedata-verify-metrics-5617938d (deleted at the end of the run)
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

**Start time (UTC):** 2026-12-21T20:41:14.126Z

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
    "requestId": "8b1749ca-6448-4f69-9581-0d4712cb35d4"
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
    "requestId": "8b814383-efe2-45bd-9df1-2a0f6a1534a1"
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
    "requestId": "03e3c398-2f81-409a-b514-528656bb3e65"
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
    "requestId": "11a26e5f-04f0-4d3d-b5cd-cbf187b56019"
  }
]
```

Per-invocation table (request id, stream, position, flushed, documents and value counts per operation):

```text
request 8b1749ca-6448-4f69-9581-0d4712cb35d4 | stream 2026/12/21/[$LATEST]d27de3ba81d846d29afa757fba0530df position 1 | flushed true | cache-read: 3 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 3 document(s) [WriteLatency=3]; endpoint-request: 5 document(s) [EndpointLatency=5,EndpointError=1]
request 8b814383-efe2-45bd-9df1-2a0f6a1534a1 | stream 2026/12/21/[$LATEST]d27de3ba81d846d29afa757fba0530df position 2 | flushed true | cache-read: 1 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 1 document(s) [WriteLatency=3]; endpoint-request: 1 document(s) [EndpointLatency=5,EndpointError=1]
request 03e3c398-2f81-409a-b514-528656bb3e65 | stream 2026/12/21/[$LATEST]d27de3ba81d846d29afa757fba0530df position 3 | flushed true | cache-read: 1 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 1 document(s) [WriteLatency=3]; endpoint-request: 1 document(s) [EndpointLatency=5,EndpointError=1]
request 11a26e5f-04f0-4d3d-b5cd-cbf187b56019 | stream 2026/12/21/[$LATEST]d27de3ba81d846d29afa757fba0530df position 4 | flushed true | cache-read: 1 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 1 document(s) [WriteLatency=3]; endpoint-request: 1 document(s) [EndpointLatency=5,EndpointError=1]
```

EMF lines of each invocation:

```text
request 8b1749ca-6448-4f69-9581-0d4712cb35d4 (stream 2026/12/21/[$LATEST]d27de3ba81d846d29afa757fba0530df, position 1), 11 EMF line(s)
{"_aws":{"Timestamp":1797885681779,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"cache-read","CacheMiss":1,"ReadLatency":669}
{"_aws":{"Timestamp":1797885681861,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"endpoint-request","EndpointLatency":68}
{"_aws":{"Timestamp":1797885681892,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"cache-write","WriteLatency":21}
{"_aws":{"Timestamp":1797885681914,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"cache-read","CacheMiss":1,"ReadLatency":20}
{"_aws":{"Timestamp":1797885681931,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"endpoint-request","EndpointLatency":16}
{"_aws":{"Timestamp":1797885681941,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"cache-write","WriteLatency":10}
{"_aws":{"Timestamp":1797885681972,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"cache-read","CacheMiss":1,"ReadLatency":30}
{"_aws":{"Timestamp":1797885681989,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"endpoint-request","EndpointLatency":16}
{"_aws":{"Timestamp":1797885682035,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"cache-write","WriteLatency":46}
{"_aws":{"Timestamp":1797885682073,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"endpoint-request","EndpointLatency":38}
{"_aws":{"Timestamp":1797885682181,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"endpoint-request","EndpointLatency":108,"EndpointError":1}

request 8b814383-efe2-45bd-9df1-2a0f6a1534a1 (stream 2026/12/21/[$LATEST]d27de3ba81d846d29afa757fba0530df, position 2), 3 EMF line(s)
{"_aws":{"Timestamp":1797885682958,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"cache-read","CacheMiss":[1,1,1],"ReadLatency":[10,22,11]}
{"_aws":{"Timestamp":1797885682958,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"cache-write","WriteLatency":[9,10,8]}
{"_aws":{"Timestamp":1797885682958,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"endpoint-request","EndpointLatency":[16,16,20,19,17],"EndpointError":1}

request 03e3c398-2f81-409a-b514-528656bb3e65 (stream 2026/12/21/[$LATEST]d27de3ba81d846d29afa757fba0530df, position 3), 3 EMF line(s)
{"_aws":{"Timestamp":1797885683724,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"cache-read","CacheMiss":[1,1,1],"ReadLatency":[8,20,9]}
{"_aws":{"Timestamp":1797885683724,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"cache-write","WriteLatency":[9,9,9]}
{"_aws":{"Timestamp":1797885683724,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"endpoint-request","EndpointLatency":[15,15,15,15,17],"EndpointError":1}

request 11a26e5f-04f0-4d3d-b5cd-cbf187b56019 (stream 2026/12/21/[$LATEST]d27de3ba81d846d29afa757fba0530df, position 4), 3 EMF line(s)
{"_aws":{"Timestamp":1797885684528,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"cache-read","CacheMiss":[1,1,1],"ReadLatency":[8,8,8]}
{"_aws":{"Timestamp":1797885684528,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"cache-write","WriteLatency":[8,8,8]}
{"_aws":{"Timestamp":1797885684528,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-5617938d-m1","operation":"endpoint-request","EndpointLatency":[15,15,16,15,17],"EndpointError":1}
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
    "Timestamp": "2026-12-21T14:41:00-06:00",
    "SampleCount": 12,
    "Sum": 12,
    "Unit": "Count"
  }
]

cache-read/ReadLatency:
[
  {
    "Timestamp": "2026-12-21T14:41:00-06:00",
    "SampleCount": 12,
    "Sum": 823,
    "Unit": "Milliseconds"
  }
]

cache-read/CacheHit:
[]

cache-write/WriteLatency:
[
  {
    "Timestamp": "2026-12-21T14:41:00-06:00",
    "SampleCount": 12,
    "Sum": 155,
    "Unit": "Milliseconds"
  }
]

endpoint-request/EndpointLatency:
[
  {
    "Timestamp": "2026-12-21T14:41:00-06:00",
    "SampleCount": 20,
    "Sum": 489,
    "Unit": "Milliseconds"
  }
]

endpoint-request/EndpointError:
[
  {
    "Timestamp": "2026-12-21T14:41:00-06:00",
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

**Start time (UTC):** 2026-12-21T20:41:43.612Z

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
    "requestId": "094affb8-56b6-4498-979c-5eb2a311853b"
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
    "requestId": "14e5dcb1-9e8b-40b5-a6b5-920680301a5d"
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
    "requestId": "410c8d1e-5002-4501-b225-8688cd8d9c37"
  }
]
```

Per-invocation table (request id, stream, position, flushed, documents and value counts per operation):

```text
request 094affb8-56b6-4498-979c-5eb2a311853b | stream 2026/12/21/[$LATEST]89267ebf43e345c29f97e34992d6de21 position 1 | flushed false | cache-read: 3 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 3 document(s) [WriteLatency=3]; endpoint-request: 5 document(s) [EndpointLatency=5,EndpointError=1]
request 14e5dcb1-9e8b-40b5-a6b5-920680301a5d | stream 2026/12/21/[$LATEST]89267ebf43e345c29f97e34992d6de21 position 2 | flushed false | cache-read: 3 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 3 document(s) [WriteLatency=3]; endpoint-request: 5 document(s) [EndpointLatency=5,EndpointError=1]
request 410c8d1e-5002-4501-b225-8688cd8d9c37 | stream 2026/12/21/[$LATEST]89267ebf43e345c29f97e34992d6de21 position 3 | flushed false | cache-read: 3 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 3 document(s) [WriteLatency=3]; endpoint-request: 5 document(s) [EndpointLatency=5,EndpointError=1]
```

EMF lines of each invocation:

```text
request 094affb8-56b6-4498-979c-5eb2a311853b (stream 2026/12/21/[$LATEST]89267ebf43e345c29f97e34992d6de21, position 1), 11 EMF line(s)
{"_aws":{"Timestamp":1797885711333,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":677}
{"_aws":{"Timestamp":1797885711390,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"endpoint-request","EndpointLatency":57}
{"_aws":{"Timestamp":1797885711411,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-write","WriteLatency":20}
{"_aws":{"Timestamp":1797885711439,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":10}
{"_aws":{"Timestamp":1797885711453,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"endpoint-request","EndpointLatency":14}
{"_aws":{"Timestamp":1797885711464,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-write","WriteLatency":10}
{"_aws":{"Timestamp":1797885711479,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":9}
{"_aws":{"Timestamp":1797885711492,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"endpoint-request","EndpointLatency":13}
{"_aws":{"Timestamp":1797885711530,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-write","WriteLatency":37}
{"_aws":{"Timestamp":1797885711569,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"endpoint-request","EndpointLatency":38}
{"_aws":{"Timestamp":1797885711676,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"endpoint-request","EndpointLatency":88,"EndpointError":1}

request 14e5dcb1-9e8b-40b5-a6b5-920680301a5d (stream 2026/12/21/[$LATEST]89267ebf43e345c29f97e34992d6de21, position 2), 11 EMF line(s)
{"_aws":{"Timestamp":1797885712364,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":9}
{"_aws":{"Timestamp":1797885712378,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"endpoint-request","EndpointLatency":14}
{"_aws":{"Timestamp":1797885712387,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-write","WriteLatency":9}
{"_aws":{"Timestamp":1797885712411,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":23}
{"_aws":{"Timestamp":1797885712425,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"endpoint-request","EndpointLatency":14}
{"_aws":{"Timestamp":1797885712434,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-write","WriteLatency":9}
{"_aws":{"Timestamp":1797885712450,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":14}
{"_aws":{"Timestamp":1797885712463,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"endpoint-request","EndpointLatency":13}
{"_aws":{"Timestamp":1797885712476,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-write","WriteLatency":13}
{"_aws":{"Timestamp":1797885712490,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"endpoint-request","EndpointLatency":14}
{"_aws":{"Timestamp":1797885712503,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"endpoint-request","EndpointLatency":13,"EndpointError":1}

request 410c8d1e-5002-4501-b225-8688cd8d9c37 (stream 2026/12/21/[$LATEST]89267ebf43e345c29f97e34992d6de21, position 3), 11 EMF line(s)
{"_aws":{"Timestamp":1797885713186,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":8}
{"_aws":{"Timestamp":1797885713200,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"endpoint-request","EndpointLatency":14}
{"_aws":{"Timestamp":1797885713208,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-write","WriteLatency":8}
{"_aws":{"Timestamp":1797885713230,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":21}
{"_aws":{"Timestamp":1797885713243,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"endpoint-request","EndpointLatency":13}
{"_aws":{"Timestamp":1797885713252,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-write","WriteLatency":8}
{"_aws":{"Timestamp":1797885713270,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-read","CacheMiss":1,"ReadLatency":17}
{"_aws":{"Timestamp":1797885713283,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"endpoint-request","EndpointLatency":13}
{"_aws":{"Timestamp":1797885713292,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"cache-write","WriteLatency":9}
{"_aws":{"Timestamp":1797885713306,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"endpoint-request","EndpointLatency":13}
{"_aws":{"Timestamp":1797885713319,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-5617938d-m2","operation":"endpoint-request","EndpointLatency":13,"EndpointError":1}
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
    "Timestamp": "2026-12-21T14:41:00-06:00",
    "SampleCount": 9,
    "Sum": 9,
    "Unit": "Count"
  }
]

cache-read/ReadLatency:
[
  {
    "Timestamp": "2026-12-21T14:41:00-06:00",
    "SampleCount": 9,
    "Sum": 788,
    "Unit": "Milliseconds"
  }
]

cache-read/CacheHit:
[]

cache-write/WriteLatency:
[
  {
    "Timestamp": "2026-12-21T14:41:00-06:00",
    "SampleCount": 9,
    "Sum": 123,
    "Unit": "Milliseconds"
  }
]

endpoint-request/EndpointLatency:
[
  {
    "Timestamp": "2026-12-21T14:41:00-06:00",
    "SampleCount": 15,
    "Sum": 344,
    "Unit": "Milliseconds"
  }
]

endpoint-request/EndpointError:
[
  {
    "Timestamp": "2026-12-21T14:41:00-06:00",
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

**Start time (UTC):** 2026-12-21T20:42:13.298Z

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
    "requestId": "44acc615-f61c-46ed-b009-246cd5a17d6a"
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
    "requestId": "19d4bf36-e796-4cce-bf3b-b0821e149046"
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
    "requestId": "d3b7800f-9453-4acb-8249-e15c46b44886"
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
    "requestId": "d1efc3be-8c6f-4f4d-a244-a1f8e77efb7a"
  }
]
```

Per-invocation table (request id, stream, position, flushed, documents and value counts per operation):

```text
request 44acc615-f61c-46ed-b009-246cd5a17d6a | stream 2026/12/21/[$LATEST]6de99c7f250a4a108b61ffb1a281a5d3 position 1 | flushed true | cache-read: 3 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 3 document(s) [WriteLatency=3]; endpoint-request: 5 document(s) [EndpointLatency=5,EndpointError=1]
request 19d4bf36-e796-4cce-bf3b-b0821e149046 | stream 2026/12/21/[$LATEST]6de99c7f250a4a108b61ffb1a281a5d3 position 2 | flushed false | cache-read: 0 document(s) [CacheMiss=0,CacheHit=0,ReadLatency=0]; cache-write: 0 document(s) [WriteLatency=0]; endpoint-request: 0 document(s) [EndpointLatency=0,EndpointError=0]
request d3b7800f-9453-4acb-8249-e15c46b44886 | stream 2026/12/21/[$LATEST]6de99c7f250a4a108b61ffb1a281a5d3 position 3 | flushed true | cache-read: 1 document(s) [CacheMiss=6,CacheHit=0,ReadLatency=6]; cache-write: 1 document(s) [WriteLatency=6]; endpoint-request: 1 document(s) [EndpointLatency=10,EndpointError=2]
request d1efc3be-8c6f-4f4d-a244-a1f8e77efb7a | stream 2026/12/21/[$LATEST]6de99c7f250a4a108b61ffb1a281a5d3 position 4 | flushed true | cache-read: 1 document(s) [CacheMiss=3,CacheHit=0,ReadLatency=3]; cache-write: 1 document(s) [WriteLatency=3]; endpoint-request: 1 document(s) [EndpointLatency=5,EndpointError=1]
```

EMF lines of each invocation:

```text
request 44acc615-f61c-46ed-b009-246cd5a17d6a (stream 2026/12/21/[$LATEST]6de99c7f250a4a108b61ffb1a281a5d3, position 1), 11 EMF line(s)
{"_aws":{"Timestamp":1797885740928,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"cache-read","CacheMiss":1,"ReadLatency":628}
{"_aws":{"Timestamp":1797885740990,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"endpoint-request","EndpointLatency":60}
{"_aws":{"Timestamp":1797885741007,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"cache-write","WriteLatency":15}
{"_aws":{"Timestamp":1797885741034,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"cache-read","CacheMiss":1,"ReadLatency":9}
{"_aws":{"Timestamp":1797885741049,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"endpoint-request","EndpointLatency":15}
{"_aws":{"Timestamp":1797885741059,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"cache-write","WriteLatency":10}
{"_aws":{"Timestamp":1797885741074,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"cache-read","CacheMiss":1,"ReadLatency":9}
{"_aws":{"Timestamp":1797885741090,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"endpoint-request","EndpointLatency":16}
{"_aws":{"Timestamp":1797885741107,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"cache-write","WriteLatency":16}
{"_aws":{"Timestamp":1797885741125,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"endpoint-request","EndpointLatency":18}
{"_aws":{"Timestamp":1797885741245,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"endpoint-request","EndpointLatency":120,"EndpointError":1}

request 19d4bf36-e796-4cce-bf3b-b0821e149046 (stream 2026/12/21/[$LATEST]6de99c7f250a4a108b61ffb1a281a5d3, position 2), 0 EMF line(s)

request d3b7800f-9453-4acb-8249-e15c46b44886 (stream 2026/12/21/[$LATEST]6de99c7f250a4a108b61ffb1a281a5d3, position 3), 3 EMF line(s)
{"_aws":{"Timestamp":1797885742819,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"cache-read","CacheMiss":[1,1,1,1,1,1],"ReadLatency":[9,21,7,8,16,11]}
{"_aws":{"Timestamp":1797885742819,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"cache-write","WriteLatency":[8,9,12,8,8,9]}
{"_aws":{"Timestamp":1797885742819,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"endpoint-request","EndpointLatency":[15,15,15,15,15,14,14,14,14,15],"EndpointError":[1,1]}

request d1efc3be-8c6f-4f4d-a244-a1f8e77efb7a (stream 2026/12/21/[$LATEST]6de99c7f250a4a108b61ffb1a281a5d3, position 4), 3 EMF line(s)
{"_aws":{"Timestamp":1797885743576,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"CacheMiss","Unit":"Count"},{"Name":"ReadLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"cache-read","CacheMiss":[1,1,1],"ReadLatency":[8,7,8]}
{"_aws":{"Timestamp":1797885743576,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"WriteLatency","Unit":"Milliseconds"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"cache-write","WriteLatency":[8,7,7]}
{"_aws":{"Timestamp":1797885743576,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"EndpointLatency","Unit":"Milliseconds"},{"Name":"EndpointError","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"endpoint-request","EndpointLatency":[14,14,18,14,16],"EndpointError":1}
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
    "Timestamp": "2026-12-21T14:42:00-06:00",
    "SampleCount": 12,
    "Sum": 12,
    "Unit": "Count"
  }
]

cache-read/ReadLatency:
[
  {
    "Timestamp": "2026-12-21T14:42:00-06:00",
    "SampleCount": 12,
    "Sum": 741,
    "Unit": "Milliseconds"
  }
]

cache-read/CacheHit:
[]

cache-write/WriteLatency:
[
  {
    "Timestamp": "2026-12-21T14:42:00-06:00",
    "SampleCount": 12,
    "Sum": 117,
    "Unit": "Milliseconds"
  }
]

endpoint-request/EndpointLatency:
[
  {
    "Timestamp": "2026-12-21T14:42:00-06:00",
    "SampleCount": 20,
    "Sum": 451,
    "Unit": "Milliseconds"
  }
]

endpoint-request/EndpointError:
[
  {
    "Timestamp": "2026-12-21T14:42:00-06:00",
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

**Start time (UTC):** 2026-12-21T20:42:43.553Z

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
    "requestId": "bb641bb0-ae73-4644-8d69-e0719b3e8c4b"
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
    "requestId": "cd59917e-cbbc-482f-baff-205678af3b74"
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
    "requestId": "cbd2870d-9097-41e0-9ab5-d6997f969ece"
  }
]
```

Log stream name, and its lines from INIT_START through the first START RequestId: (one per stream):

```text
Log stream: 2026/12/21/[$LATEST]c057dbb66eb440198216e3f3343067e4
INIT_START Runtime Version: nodejs:22.mainline.v197	Runtime Version ARN: arn:aws:lambda:us-east-2::runtime:8e3a785bc9c6f1c1d8514e17ba487a2eed53836b6d0d463720abffeff8d6e8e5
2026-12-21T20:42:50.803Z	undefined	INFO	[PowertoolsInit] tracer=none logger=off metrics=on
{"_aws":{"Timestamp":1797885770806,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"ColdStart","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-5617938d-m4","operation":"lambda-init","ColdStart":1}
START RequestId: cbd2870d-9097-41e0-9ab5-d6997f969ece Version: $LATEST

Log stream: 2026/12/21/[$LATEST]622cb89cf1aa4303b449ac3c2c0a3546
INIT_START Runtime Version: nodejs:22.mainline.v197	Runtime Version ARN: arn:aws:lambda:us-east-2::runtime:8e3a785bc9c6f1c1d8514e17ba487a2eed53836b6d0d463720abffeff8d6e8e5
2026-12-21T20:42:50.749Z	undefined	INFO	[PowertoolsInit] tracer=none logger=off metrics=on
{"_aws":{"Timestamp":1797885770752,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"ColdStart","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-5617938d-m4","operation":"lambda-init","ColdStart":1}
START RequestId: bb641bb0-ae73-4644-8d69-e0719b3e8c4b Version: $LATEST

Log stream: 2026/12/21/[$LATEST]e1e6af6f05b04d98acde28f8784add4a
INIT_START Runtime Version: nodejs:22.mainline.v197	Runtime Version ARN: arn:aws:lambda:us-east-2::runtime:8e3a785bc9c6f1c1d8514e17ba487a2eed53836b6d0d463720abffeff8d6e8e5
2026-12-21T20:42:50.695Z	undefined	INFO	[PowertoolsInit] tracer=none logger=off metrics=on
{"_aws":{"Timestamp":1797885770698,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"ColdStart","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-5617938d-m4","operation":"lambda-init","ColdStart":1}
START RequestId: cd59917e-cbbc-482f-baff-205678af3b74 Version: $LATEST
```

Query A output:

```text
[
  {
    "@timestamp": "2026-12-21 20:42:50.699",
    "@logStream": "2026/12/21/[$LATEST]e1e6af6f05b04d98acde28f8784add4a",
    "operation": "lambda-init",
    "ColdStart": "1"
  },
  {
    "@timestamp": "2026-12-21 20:42:50.754",
    "@logStream": "2026/12/21/[$LATEST]622cb89cf1aa4303b449ac3c2c0a3546",
    "operation": "lambda-init",
    "ColdStart": "1"
  },
  {
    "@timestamp": "2026-12-21 20:42:50.807",
    "@logStream": "2026/12/21/[$LATEST]c057dbb66eb440198216e3f3343067e4",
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
    "Timestamp": "2026-12-21T14:42:00-06:00",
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

**Start time (UTC):** 2026-12-21T20:43:18.719Z

**Result:** Fail

| Check | Result | Detail |
|-------|--------|--------|
| responses | Pass | 2 responses as expected |
| logs-arrived | Pass | 2 or more REPORT lines found in streams and in Logs Insights |
| start-up-line | Fail | stream 2026/12/21/[$LATEST]966f230407ee4b5387358d3f0ce53573: start-up line is tracer=none logger=off metrics=on, expected metrics=off |
| no-emf | Fail | Query D returned 1 EMF row(s), expected none; stream 2026/12/21/[$LATEST]966f230407ee4b5387358d3f0ce53573: 1 EMF line(s), expected none |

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
    "requestId": "9f16a791-52e5-4c84-b71b-84dcae7f9ae1"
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
    "requestId": "5480ed7b-00dc-41a4-b86d-6a6949279f6e"
  }
]
```

Log stream name, and its lines from INIT_START through the first START RequestId::

```text
Log stream: 2026/12/21/[$LATEST]2e54a44109eb4c3fb893b2506255ff21
INIT_START Runtime Version: nodejs:22.mainline.v197	Runtime Version ARN: arn:aws:lambda:us-east-2::runtime:8e3a785bc9c6f1c1d8514e17ba487a2eed53836b6d0d463720abffeff8d6e8e5
2026-12-21T20:43:25.643Z	undefined	INFO	[PowertoolsInit] tracer=none logger=off metrics=off
START RequestId: 9f16a791-52e5-4c84-b71b-84dcae7f9ae1 Version: $LATEST

Log stream: 2026/12/21/[$LATEST]966f230407ee4b5387358d3f0ce53573
INIT_START Runtime Version: nodejs:22.mainline.v197	Runtime Version ARN: arn:aws:lambda:us-east-2::runtime:8e3a785bc9c6f1c1d8514e17ba487a2eed53836b6d0d463720abffeff8d6e8e5
2026-12-21T20:43:19.247Z	undefined	INFO	[PowertoolsInit] tracer=none logger=off metrics=on
{"_aws":{"Timestamp":1797885799251,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"ColdStart","Unit":"Count"}]}]},"service":"cachedata-verify-metrics-5617938d-m3","operation":"lambda-init","ColdStart":1}
```

Query D output:

```text
[
  {
    "@timestamp": "2026-12-21 20:43:19.252",
    "@logStream": "2026/12/21/[$LATEST]966f230407ee4b5387358d3f0ce53573",
    "@message": "{\"_aws\":{\"Timestamp\":1797885799251,\"CloudWatchMetrics\":[{\"Namespace\":\"CacheDataVerify\",\"Dimensions\":[[\"service\",\"operation\"]],\"Metrics\":[{\"Name\":\"ColdStart\",\"Unit\":\"Count\"}]}]},\"service\":\"cachedata-verify-metrics-5617938d-m3\",\"operation\":\"lambda-init\",\"ColdStart\":1}\n"
  }
]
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

**Start time (UTC):** 2026-12-21T20:43:47.768Z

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
    "requestId": "e482073d-3cf4-4f6f-81b1-cb9bc3a3bcd6"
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
    "requestId": "1f35e30b-f214-4da4-b05f-dbf6fc7642ce"
  }
]
```

Log stream name, and its lines from INIT_START through the first START RequestId::

```text
Log stream: 2026/12/21/[$LATEST]05c532dc3a16430797ed46c16b5240a8
INIT_START Runtime Version: nodejs:22.mainline.v197	Runtime Version ARN: arn:aws:lambda:us-east-2::runtime:8e3a785bc9c6f1c1d8514e17ba487a2eed53836b6d0d463720abffeff8d6e8e5
START RequestId: e482073d-3cf4-4f6f-81b1-cb9bc3a3bcd6 Version: $LATEST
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
- deleted: delete function cachedata-verify-metrics-5617938d
- deleted: delete log group /aws/lambda/cachedata-verify-metrics-5617938d
- deleted: detach role policy cachedata-verify-metrics-5617938d arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
- deleted: delete role cachedata-verify-metrics-5617938d
```

Notes:

## After all conditions

The script has already deleted the function, the role and the log group. Check the report's **Cleanup** section for a failed deletion. Then fill in the **Summary of results** table and the **Status** line as described in [Copy the results into this file](#copy-the-results-into-this-file). The final task of the spec starts only when the table has a result for each of M1 to M6.
