# Live-function verification: concurrent cache and endpoint subsegments have the correct parent

> **Status**: Not run
> **Plan**: [PLAN.md](PLAN.md), decision D4, Section 6 item 6. [requirements.md](requirements.md), Requirement 12
> **When to run**: after tasks 1 to 9 of [tasks.md](tasks.md) are complete and the automated tests pass. Optional: it does not block the v1.4.2 release (D4). The automated tests in `test/powertools/` are the release gate
> **Who runs it**: the tester, with the one command in [How to run](#how-to-run), in an AWS account that is not production. The script creates its own throwaway function, so no existing function is used or changed. It creates no DynamoDB table and no S3 bucket.

**Rules for agents:** do not run the script (except `--dry-run` and `--help`), do not run `--cleanup`, do not call any `aws` command, do not fill in any result, and do not change the status line (Requirement 12.4). Only the tester writes in the **Results** blocks, the **Summary of results** table and the **Status** line.

**Rules for the tester:** paste raw output from the report. Do not summarize it. If a condition cannot be run, write `Skipped` and the reason in that condition's result line. Conditions T1 to T3 are all required for a `Passed` status. A failed T3 means a function that is not opted in changed behavior, so report it to the maintainer before the release.

## Summary of results

| Condition | What it checks | Required | Result |
|-----------|----------------|----------|--------|
| [T1](#t1-parallel-getdata-calls-under-a-handler-subsegment) | Every `cache-read`, `cache-write` and `endpoint-request` subsegment of two parallel `getData()` calls is a child of the handler subsegment, and each `cache-read` and `cache-write` holds its own DynamoDB subsegment | Yes | Not run |
| [T2](#t2-parallel-getdata-calls-with-no-handler-subsegment) | The same, with no handler subsegment: every package subsegment is a child of the Lambda function segment | Yes | Not run |
| [T3](#t3-not-opted-in) | A function that is not opted in writes no start-up line and creates no `cache-read`, `cache-write` or `endpoint-request` subsegment | Yes | Not run |

## How to run

One command runs every condition. It builds the package, creates a throwaway IAM role and Lambda function with Active tracing, runs T1 to T3, reads the X-Ray trace of each invocation, writes a report, and deletes the role, the function and the log group.

The command follows the shared procedure in [docs/technical/live-verification.md](../../../docs/technical/live-verification.md). This file holds only what is specific to the tracer verification.

### Prerequisites

1. Node.js 20 or later, npm and Git, and a shell in the root of the cache-data repository on the commit to be checked. Commit your changes first: the report records `git status --short`.
2. AWS CLI v2. `aws --version` prints `aws-cli/2.x`.
3. AWS credentials for an account that is **not production**, as a profile (`--profile`), SSO login or environment variables. `aws sts get-caller-identity` must work.
4. Permissions for those credentials, listed below.
5. Internet access: the script installs `@aws-lambda-powertools/tracer@^2` from the npm registry, and the function calls `https://checkip.amazonaws.com/`.
6. About 10 to 20 minutes. CloudWatch Logs and X-Ray take time to show the data, and the script waits for it. The cost is a few cents or less: 6 invocations of a few seconds, Logs Insights scans of one small log group, and up to 6 X-Ray traces (inside the X-Ray free tier for most accounts).

#### AWS permissions

The script needs these actions. The example policy limits IAM, Lambda and Logs to names that start with `cachedata-verify-`. Replace `ACCOUNT_ID`.

| Service | Actions |
|---------|---------|
| STS | `sts:GetCallerIdentity` |
| IAM | `CreateRole`, `AttachRolePolicy`, `DetachRolePolicy`, `DeleteRole`, `PassRole` |
| Lambda | `CreateFunction`, `GetFunctionConfiguration`, `UpdateFunctionConfiguration`, `InvokeFunction`, `DeleteFunction` |
| CloudWatch Logs | `StartQuery`, `GetQueryResults`, `DescribeLogStreams`, `GetLogEvents`, `DeleteLogGroup` |
| X-Ray | `BatchGetTraces` |

The script grants and needs no DynamoDB or S3 action, and no `lambda:GetFunction` or `lambda:ListAliases`. It creates no alias, so it never lists aliases. It reads traces only by the ids that the handler returns, so it needs no `xray:GetTraceSummaries`.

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
			"Condition": {
				"ArnEquals": {
					"iam:PolicyARN": [
						"arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole",
						"arn:aws:iam::aws:policy/AWSXRayDaemonWriteAccess"
					]
				}
			}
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
		{ "Effect": "Allow", "Action": ["logs:GetQueryResults", "xray:BatchGetTraces"], "Resource": "*" }
	]
}
```

`logs:GetQueryResults` and `xray:BatchGetTraces` do not support a resource limit, so they use `"Resource": "*"`. The `iam:PolicyARN` condition limits attach and detach to the two AWS managed policies the script uses, so the shared `cachedata-verify-` prefix cannot be used to give a role more access. If a call is refused, the script prints `Access denied. The credentials lack: <service:Action>`, deletes what it had created, and prints the `--cleanup <runId>` command. Nothing is tagged, so no `TagRole` or `TagResource` permission is needed. A role from the `AWSReservedSSO_PowerUserAccess` permission set usually has no `iam:*` actions, so the IAM actions above may have to be added.

### The command

```bash
node scripts/verify-tracer-concurrency.mjs --region us-east-1
```

1. The script prints the **account id, the Region, the profile (if any) and the list of resources it will create**. Check that this is the account you mean. Type `yes` to continue. Add `--yes` to skip the question. Without a terminal, `--yes` is required.
2. Wait. The script prints one line per step, and then per condition: `T1: Pass`, or `T1: Fail [check: detail]`.
3. At the end it prints the path of the report, the Summary rows, and the exit code.

Run `node scripts/verify-tracer-concurrency.mjs --dry-run --region us-east-1` first to see the plan without any AWS call.

| Option | Meaning |
|--------|---------|
| `--region <region>` | AWS Region. Default: `AWS_REGION`, `AWS_DEFAULT_REGION`, then the profile's Region |
| `--profile <profile>` | AWS CLI profile |
| `--runtime nodejs22.x\|nodejs24.x` | Lambda runtime. Default `nodejs22.x`. Record which one you used |
| `--arch x86_64\|arm64` | Lambda architecture. Default `x86_64` |
| `--out <dir>` | Report directory. Default `./.verify-output/`, which Git ignores. A directory inside the repository must be ignored by Git |
| `--yes` | Do not ask for confirmation |
| `--dry-run` | Print the plan and exit. Makes no AWS call, no network call and no change to the file system |
| `--cleanup <runId>` | Delete leftover resources of an earlier run. `<runId>` is 8 lowercase hexadecimal characters, checked before any AWS call (see [If the script stops midway](#if-the-script-stops-midway)) |
| `--help` | Print the usage |

Any other option, or an invalid value, prints the usage and exits with code 2.

| Exit code | Meaning |
|-----------|---------|
| `0` | Every check of T1 to T3 passed |
| `1` | A check failed, a condition stopped on an error, or the account id was still in a report after redaction |
| `2` | The script refused to start. Nothing was created |
| `3` | The build, the fix check or the creation of the role or function failed. What was created was deleted |
| `4` | A deletion failed. Run the `--cleanup` command that the script prints. `4` takes precedence over the other codes |
| `130`, `143` | Stopped with Ctrl-C or `SIGTERM`. The script deleted what it had created first |

### What the script builds, creates and deletes

- **Package.** `npm pack` of this working tree, installed with `@aws-lambda-powertools/tracer@^2` in a temporary directory. No `@aws-lambda-powertools/logger` or `@aws-lambda-powertools/metrics`, and no Powertools layer, so the start-up line of an opted-in environment is `[PowertoolsInit] tracer=powertools-tracer logger=off metrics=off`. The handler is `scripts/lib/verify-tracer-concurrency/lambda-handler.cjs`.
- **Fix check.** Before it creates anything, the script reads the installed package and the deployment package. It needs 3 `async captureOperation(` methods in `TracingProvider.js`, 2 `runTracedOperation(provider, "` call sites in `dao-cache.js` and 1 in `dao-endpoint.js`, no `setSegment(` code line in `TracingProvider.js`, and exactly one `aws-xray-sdk-core` directory in `node_modules`, so the package's tracing provider and the handler's Tracer share one trace context. If any count differs, the script stops with exit code 3 and names the counts it saw.
- **Created**, named `cachedata-verify-tracer-<runId>`. Nothing is tagged:

| Resource | Setting |
|----------|---------|
| IAM role | Trust for `lambda.amazonaws.com`. Only the `AWSLambdaBasicExecutionRole` and `AWSXRayDaemonWriteAccess` managed policies. No DynamoDB, S3 or SSM access |
| Lambda function | Handler `index.handler`, 512 MB, 30 seconds, log format Text, tracing `Active`, no layer, no VPC, runtime and architecture from the options |
| Log group | `/aws/lambda/cachedata-verify-tracer-<runId>`, created by Lambda on the first invocation |
| X-Ray traces | One per sampled invocation. X-Ray keeps traces for 30 days and has no API to delete them. They hold the function name, subsegment names and ids, and no event content |

- **Never created.** No DynamoDB table, no S3 bucket, no alias, no published version and no provisioned concurrency. The handler calls `Cache.init()` with a table name and a bucket name `cachedata-verify-tracer-<runId>-cache`. Nothing of that name exists, and the role has no access to DynamoDB or S3, so every DynamoDB call fails. The AWS SDK instrumentation still records a DynamoDB subsegment (with an error) for each call, which is what T1 and T2 look for.
- **Deleted**: the function, the log group, both policy attachments and the role, at the end of the run, on an error and on Ctrl-C. The script deletes each resource by its exact name `cachedata-verify-tracer-<runId>`. It never lists or scans for names, and a resource that is already gone is not an error. It touches nothing else in the account.
- **Each condition** sets all of the function's environment variables in one call, so nothing carries over, and changing them makes Lambda start new execution environments. These variables are set in every condition:

| Variable | Value |
|----------|-------|
| `POWERTOOLS_SERVICE_NAME` | `cachedata-verify-tracer-<runId>` |
| `VERIFY_RUN` | The condition's run name: `t1` to `t3` |
| `VERIFY_CACHE_NAME` | `cachedata-verify-tracer-<runId>-cache` |

  No `AWS_LAMBDA_MAX_CONCURRENCY` (Lambda Managed Instances is out of scope, D4), `CacheData_AWSXRayOn`, `CACHE_DATA_AWS_X_RAY_ON`, `POWERTOOLS_TRACE_ENABLED` or `CACHE_USE_IN_MEMORY` is set.
- **Waiting.** The script polls CloudWatch Logs Insights and the log streams until the `REPORT` lines of the invocations have arrived (every 15 seconds, up to 5 minutes per condition), then reads the traces of the sampled invocations by id until each holds what the condition expects and two reads 15 seconds apart are equal (up to 5 minutes per condition). It does not use a fixed sleep. A role that Lambda cannot use yet, including the X-Ray permission message of Active tracing, is retried for up to 60 seconds.

### How to read the report

The report is `./.verify-output/<runId>/report.md` (and `report.json`). The script removes the account id from it. Sections, in order:

1. **Verdict**: Pass, Fail or Not run for each condition, and the ids of the failed checks.
2. **Summary rows**: three table rows ready to paste.
3. **Setup results**: the values of the Setup results block.
4. **One section per condition**: start time, Pass or Fail, a table of checks with what was found, and the raw outputs in the order of the condition's Results block. The trace tree shows each subsegment indented under its parent.
5. **Cleanup**: what was deleted, and the command to run if a deletion failed.

The exit code is `0` only when T1 to T3 passed.

### Copy the results into this file

1. Replace the three rows of the **Summary of results** table with the rows of the report's **Summary rows** block.
2. Fill in **Tester** and **Date (UTC)** under **Setup results**, and paste the report's **Setup results** values into that block.
3. For each condition, paste the report's raw outputs into the condition's **Results** block, and copy its start time and **Result** (`Pass`, `Fail` or `Skipped`, with the reason).
4. Change the **Status** line at the top to `Passed` or `Failed`.
5. In [tasks.md](tasks.md), task 10, replace `_(filled in by the user)_` with the Status and the run id. Only the tester marks task 10 complete.

### If the script stops midway

- **Ctrl-C or a terminated run.** The script deletes what it created before it exits. Nothing else is needed.
- **A condition failed.** The report says which check and what was found. Do not edit the result. Report it to the maintainer. The agent reports the recorded result and changes nothing until the maintainer decides. Run the command again for a new, full run (each run has its own id and resources).
- **`sampled` failed with "Run the command again".** Lambda samples with the default X-Ray rule: the first request each second and 5% of the others. The handler waits 1.5 seconds so that two invocations do not share a second, but a busy account can still use the reservoir. The check names the sampling decision of each invocation. Run the command again.
- **Exit code 3 or 4, or a closed terminal.** Some resources may be left. The run id is in the plan that the script printed at the start (`Run id:`), in the report directory name, and in the resource names `cachedata-verify-tracer-<runId>`. Delete them with:

  ```bash
  node scripts/verify-tracer-concurrency.mjs --cleanup <runId> --region us-east-1
  ```

  It prints what it deletes and asks for confirmation (`--yes` skips it). It deletes the function, the log group, the two policy attachments and the role, by their exact names, and nothing else. It exits with code 0 when nothing is left. If you no longer know the run id, look in the AWS console for IAM roles, Lambda functions and log groups whose names start with `cachedata-verify-tracer-`.

### Reference: what the conditions read

**What each invocation does.** The handler (`scripts/lib/verify-tracer-concurrency/lambda-handler.cjs`) loads the package and creates its own Powertools `Tracer` when the environment starts. Each invocation sends the payload `{"getDataCalls":2,"delayMs":1500}`:

1. With `VERIFY_HANDLER_SUBSEGMENT=true` (T1, T3), the handler adds a `## index.handler` subsegment to the Lambda facade segment and makes it current, as a handler that traces itself does.
2. It runs 2 calls of `CacheableDataAccess.getData()` at the same time with `Promise.all`. The cache read fails (no table), so each call makes one `cache-read` (with a DynamoDB `GetItem` inside), one `endpoint-request` to `https://checkip.amazonaws.com/`, and one `cache-write` (with a DynamoDB `PutItem` inside). The two calls overlap, which is the situation of [#281](https://github.com/63klabs/cache-data/issues/281).
3. It closes the handler subsegment, restores the facade segment, and waits 1.5 seconds.

**Handler response.** The handler returns, and logs as `VERIFY {json}`:

| Field | Meaning |
|-------|---------|
| `run` | The condition's run name |
| `invocationInEnvironment` | 1 for the first invocation in the environment, then 2 |
| `initType` | `on-demand` |
| `maxConcurrencySet` | `true` when `AWS_LAMBDA_MAX_CONCURRENCY` is set. Expected `false` |
| `state` | `tools.PowertoolsInit.getState()`: `tracer`, `logger`, `metrics` |
| `useInMemoryCache` | Expected `false` |
| `traceHeader` | The `_X_AMZN_TRACE_ID` value: `Root` is the trace id, `Parent` is the id of the Lambda facade segment, `Sampled` is the sampling decision |
| `facadeId` | Id of the facade segment as the handler's Tracer saw it. Expected equal to `Parent` |
| `handlerSubsegmentId` | Id of `## index.handler`, or `null` in T2 |
| `counts.getData`, `cacheStatuses` | Expected 2 calls with 2 statuses |
| `requestId` | The Lambda request id |

**Expected trace tree.** In T1 (ids differ in a real run):

```text
## index.handler
  cache-read
    DynamoDB
      AWS::DynamoDB::Table DynamoDB
  cache-read
    DynamoDB
      AWS::DynamoDB::Table DynamoDB
  endpoint-request
    checkip.amazonaws.com
      checkip.amazonaws.com
  endpoint-request
    checkip.amazonaws.com
      checkip.amazonaws.com
  cache-write
    DynamoDB
      AWS::DynamoDB::Table DynamoDB
  cache-write
    DynamoDB
      AWS::DynamoDB::Table DynamoDB
```

Each DynamoDB call has two levels. The AWS SDK instrumentation records a `DynamoDB` subsegment, and X-Ray adds an inferred `DynamoDB` segment with origin `AWS::DynamoDB::Table` under it. The `dynamodb-inside` check assigns every DynamoDB node to its **nearest** package-operation ancestor (`cache-read`, `cache-write` or `endpoint-request`). The node passes when that ancestor is a `cache-read` or `cache-write`. It fails when the ancestor is an `endpoint-request` or when no package operation is above it. Because the nearest ancestor is used, a `cache-read` nested under another `cache-read` owns the DynamoDB tree, and the outer `cache-read` fails as holding none.

> **Note**: Run `e1f7c3b0` (2026-12-22) failed `dynamodb-inside` in T1 and T2 because of a defect in the check, not in the package. The check then required every DynamoDB node to be a direct child of a cache operation, so it reported each inferred `AWS::DynamoDB::Table` segment as stray. The trace trees in that report have the expected shape above. The check has been corrected. Run the command again for a new result. Do not copy the results of `e1f7c3b0` into this file.

In T2 the same six package subsegments have the Lambda facade segment id (`Parent` of the trace header) as their parent. Before the fix (v1.4.1), the second `cache-read` was a child of the first and held both DynamoDB subsegments, and the same happened to `endpoint-request` and `cache-write`. A local run of this handler against the v1.4.1 source shows that shape, and the checks fail on it.

**How the script reads the tree.** X-Ray can return a subsegment nested in its parent's document or as its own document with `parent_id`. The script reads both forms into one list of segments with their parent ids. A check compares ids, not names, so a second handler or a renamed segment cannot pass by accident.

**Query S, start-up lines** (all conditions). Only rows of the log streams that hold one of the condition's `START RequestId:` lines are used:

```text
fields @timestamp, @logStream, @message
| filter @message like /\[PowertoolsInit\]/
| sort @timestamp asc
```

**Query W, tracing warnings** (all conditions). The package's `captureOperation`, `openSubsegment` and `closeSubsegment` warnings, and the X-Ray SDK's facade and missing-context warnings:

```text
fields @timestamp, @logStream, @message
| filter @message like /captureOperation failed|openSubsegment failed|closeSubsegment failed|cannot be called on an AWS Lambda segment|Failed to get the current sub/
| sort @timestamp asc
```

**Query R, REPORT lines** (all conditions). It confirms that the logs of the invocations have arrived before an empty result is accepted:

```text
filter @type = "REPORT"
| stats count() as reports
```

**X-Ray.** For each sampled invocation the script runs `aws xray batch-get-traces --trace-ids <Root>` with the trace id that the handler returned. It checks each id against the X-Ray trace id format before the call.

### Setup results

**Tester:**

**Date (UTC):**

```text
Commit (git rev-parse --short HEAD):
Working tree clean (git status --short output, or "clean"):
captureOperation methods in the installed TracingProvider.js (expected 3):
runTracedOperation call sites in the installed dao-cache.js and dao-endpoint.js (expected 2 and 1):
setSegment( code lines in the installed TracingProvider.js (expected 0):
aws-xray-sdk-core copies in the deployment package (expected 1):
Tracer concurrency fix check of the installed package (expected pass):
Installed @aws-lambda-powertools/tracer version:
npm ls @aws-lambda-powertools/tracer:
Function name:
Region:
Runtime:
Architecture:
Tracing: Active
Log format: Text
```

## T1. Parallel getData() calls under a handler subsegment

**Purpose:** confirm in a deployed function that two overlapping `getData()` calls each get their own `cache-read`, `endpoint-request` and `cache-write` subsegment under the handler subsegment, and that each DynamoDB call is recorded inside the cache subsegment that made it (Requirement 12.2, D4, G1).

**Packages:** the deployment package that the script builds (see [What the script builds, creates and deletes](#what-the-script-builds-creates-and-deletes)), with `@aws-lambda-powertools/tracer`. No layer.

**Environment variables** (besides the three that every condition sets):

| Variable | Value |
|----------|-------|
| `CACHE_DATA_POWERTOOLS` | `true` |
| `VERIFY_HANDLER_SUBSEGMENT` | `true` |

**Invocation plan:** 2 invocations, one after another, each with the payload `{"getDataCalls":2,"delayMs":1500}`. Expected `state`: `{"tracer":true,"logger":false,"metrics":false}`.

**What to look for:**

- Every response has `"run":"t1"`, the expected `state`, `"useInMemoryCache":false`, `"maxConcurrencySet":false`, 2 `getData()` calls, a trace id in `traceHeader` and a `handlerSubsegmentId`.
- Each log stream of the invocations has the line `[PowertoolsInit] tracer=powertools-tracer logger=off metrics=off`, and no line of Query W.
- At least one invocation has `Sampled=1`. Each sampled invocation's trace holds exactly 2 `cache-read`, 2 `cache-write` and 2 `endpoint-request` subsegments, each with the `handlerSubsegmentId` as its parent, and the handler subsegment itself.
- Each `cache-read` and `cache-write` holds at least one DynamoDB subsegment, and no DynamoDB subsegment is anywhere else. A DynamoDB node belongs to its nearest `cache-read`, `cache-write` or `endpoint-request` ancestor, so the inferred `AWS::DynamoDB::Table` segment under a DynamoDB subsegment belongs to the same cache operation (see [Expected trace tree](#reference-what-the-conditions-read)). Every package subsegment is closed.

**Pass when:** these checks pass: `responses`, `logs-arrived`, `startup-line`, `no-warnings`, `sampled`, `traces-found`, `operation-counts`, `parents`, `dynamodb-inside` and `closed`. A `cache-read` under another `cache-read` fails `parents` and names both ids.

### Results

**Start time (UTC):**

**Result:**

Responses from the invocations:

```json
```

Trace tree of each invocation (name, id, parent id when the parent is not in the trace):

```text
```

Query S output ([PowertoolsInit] lines; inConditionStream marks the streams of the invocations):

```json
```

Query W output (tracing warnings; inConditionStream marks the streams of the invocations):

```json
```

Query R output:

```json
```

X-Ray reads (polls, unprocessed trace ids, timed out):

```json
```

## T2. Parallel getData() calls with no handler subsegment

**Purpose:** the same as T1 for a handler that opens no subsegment of its own, so the package subsegments hang directly from the Lambda facade segment. This is the case that the local probe of PLAN.md could not cover (G1).

**Packages:** as in T1.

**Environment variables** (besides the three that every condition sets):

| Variable | Value |
|----------|-------|
| `CACHE_DATA_POWERTOOLS` | `true` |
| `VERIFY_HANDLER_SUBSEGMENT` | `false` |

**Invocation plan:** as in T1. Expected `state`: `{"tracer":true,"logger":false,"metrics":false}`.

**What to look for:**

- As in T1, with `"run":"t2"` and `"handlerSubsegmentId":null`.
- Each sampled invocation's trace holds exactly 2 `cache-read`, 2 `cache-write` and 2 `endpoint-request` subsegments, each with the `Parent` id of the trace header (the Lambda facade segment) as its parent.
- Each `cache-read` and `cache-write` holds at least one DynamoDB subsegment, and no DynamoDB subsegment is anywhere else. A DynamoDB node belongs to its nearest `cache-read`, `cache-write` or `endpoint-request` ancestor, so the inferred `AWS::DynamoDB::Table` segment under a DynamoDB subsegment belongs to the same cache operation (see [Expected trace tree](#reference-what-the-conditions-read)). Every package subsegment is closed.

**Pass when:** these checks pass: `responses`, `logs-arrived`, `startup-line`, `no-warnings`, `sampled`, `traces-found`, `operation-counts`, `parents`, `dynamodb-inside` and `closed`.

### Results

**Start time (UTC):**

**Result:**

Responses from the invocations:

```json
```

Trace tree of each invocation (name, id, parent id when the parent is not in the trace):

```text
```

Query S output ([PowertoolsInit] lines; inConditionStream marks the streams of the invocations):

```json
```

Query W output (tracing warnings; inConditionStream marks the streams of the invocations):

```json
```

Query R output:

```json
```

X-Ray reads (polls, unprocessed trace ids, timed out):

```json
```

## T3. Not opted in

**Purpose:** confirm that a function with Active tracing and the Powertools Tracer installed, but not opted in, gets no package subsegment and no start-up line (Requirement 11, backwards compatibility).

**Packages:** as in T1.

**Environment variables** (besides the three that every condition sets):

| Variable | Value |
|----------|-------|
| `VERIFY_HANDLER_SUBSEGMENT` | `true` |

No `CACHE_DATA_POWERTOOLS*` variable is set.

**Invocation plan:** as in T1. Expected `state`: `{"tracer":false,"logger":false,"metrics":false}`.

**What to look for:**

- Every response has `"run":"t3"`, the expected `state`, 2 `getData()` calls, a trace id and a `handlerSubsegmentId`.
- No `[PowertoolsInit]` line and no line of Query W in the log streams of the invocations.
- At least one invocation has `Sampled=1`, and no sampled trace holds a `cache-read`, `cache-write` or `endpoint-request` subsegment.

**Pass when:** these checks pass: `responses`, `logs-arrived`, `startup-line`, `no-warnings`, `sampled`, `traces-found` and `no-package-subsegments`.

### Results

**Start time (UTC):**

**Result:**

Responses from the invocations:

```json
```

Trace tree of each invocation (name, id, parent id when the parent is not in the trace):

```text
```

Query S output ([PowertoolsInit] lines; inConditionStream marks the streams of the invocations):

```json
```

Query W output (tracing warnings; inConditionStream marks the streams of the invocations):

```json
```

Query R output:

```json
```

X-Ray reads (polls, unprocessed trace ids, timed out):

```json
```

## Cleanup

Paste the report's **Cleanup** section:

```text
```

Notes:

## After all conditions

The script has already deleted the function, the role, both policy attachments and the log group. Check the report's **Cleanup** section for a failed deletion. Then fill in the **Summary of results** table and the **Status** line as described in [Copy the results into this file](#copy-the-results-into-this-file). This check is optional and does not block the v1.4.2 release (D4).
