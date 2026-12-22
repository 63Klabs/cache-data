# Live-function verification: ColdStart is recorded once per on-demand execution environment

> **Status**: Run 2026-12-19, script run d0bee0b5: C1 to C5 pass, C6 skipped
> **Plan**: [PLAN.md](PLAN.md), decisions D1 to D5, runtime check V1
> **When to run**: after the implementation tasks for this spec are complete and the automated tests pass, and before the v1.4.2 release
> **Who runs it**: the tester, with the one command in [How to run](#how-to-run), in an AWS account that is not production. The script creates its own throwaway function, so no existing function is used or changed.

**Rules for agents:** do not run the script (except `--dry-run` and `--help`), do not run `--cleanup`, do not call any `aws` command, do not fill in any result, and do not change the status line. Only the tester writes in the **Results** blocks, the **Summary of results** table and the **Status** line.

**Rules for the tester:** paste raw output from the report. Do not summarize it. If a condition cannot be run, write `Skipped` and the reason in that condition's result line. Conditions C1 to C5 are required. C6 is optional because it costs money.

## Summary of results

| Condition | What it checks | Required | Result |
|-----------|----------------|----------|--------|
| [C1](#c1-metrics-on-handler-uses-no-cache-data-operation) | One `ColdStart` per new environment when the handler uses no cache-data operation | Yes | Pass (script run d0bee0b5, 2026-12-19) |
| [C2](#c2-metrics-on-handler-calls-an-endpoint) | Endpoint calls no longer emit `ColdStart` | Yes | Pass (script run d0bee0b5, 2026-12-19) |
| [C3](#c3-several-new-environments-at-once) | The `ColdStart` count matches the number of new environments, in logs and in CloudWatch Metrics | Yes | Pass (script run d0bee0b5, 2026-12-19) |
| [C4](#c4-opted-in-with-metrics-turned-off) | No `ColdStart` when metrics are turned off | Yes | Pass (script run d0bee0b5, 2026-12-19) |
| [C5](#c5-not-opted-in) | No Powertools output when the function is not opted in | Yes | Pass (script run d0bee0b5, 2026-12-19) |
| [C6](#c6-provisioned-concurrency-optional) | No `ColdStart` from a provisioned-concurrency environment | No | Skipped (--with-c6 not given) |

## How to run

One command runs every condition. It builds the package, creates a throwaway IAM role and Lambda function, runs C1 to C5, writes a report, and deletes everything it created.

The shared procedure, the roles of agent and tester, and the guarantees of every verification script are in [docs/technical/live-verification.md](../../../docs/technical/live-verification.md). This file holds only what is specific to this verification.

### Prerequisites

1. Node.js 20 or later, npm and Git, and a shell in the root of the cache-data repository on the commit to be released. Commit your changes first: the report records `git status --short`.
2. AWS CLI v2. `aws --version` prints `aws-cli/2.x`.
3. AWS credentials for an account that is **not production**, as a profile (`--profile`), SSO login or environment variables. `aws sts get-caller-identity` must work.
4. Permissions for those credentials, listed below.
5. Internet access: the script installs `@aws-lambda-powertools/metrics@^2` from the npm registry, and C2 calls `https://checkip.amazonaws.com/` from the function.
6. About 15 to 30 minutes. CloudWatch Logs and CloudWatch Metrics take time to show the data, and the script waits for it. The cost is a few cents. C6 adds provisioned concurrency, billed per minute while it exists, and the script deletes it at the end of C6.

#### AWS permissions

The script needs these actions. The example policy limits IAM, Lambda and Logs to names that start with `coldstart-verify-`. Replace `ACCOUNT_ID`.

| Service | Actions |
|---------|---------|
| STS | `sts:GetCallerIdentity` |
| IAM | `CreateRole`, `AttachRolePolicy`, `DetachRolePolicy`, `DeleteRole`, `PassRole` |
| Lambda | `CreateFunction`, `GetFunction`, `GetFunctionConfiguration`, `UpdateFunctionConfiguration`, `InvokeFunction`, `DeleteFunction`. For C6 also `PublishVersion`, `CreateAlias`, `ListAliases`, `DeleteAlias`, `PutProvisionedConcurrencyConfig`, `GetProvisionedConcurrencyConfig`, `DeleteProvisionedConcurrencyConfig` |
| CloudWatch Logs | `StartQuery`, `GetQueryResults`, `DescribeLogStreams`, `GetLogEvents`, `DeleteLogGroup` |
| CloudWatch | `GetMetricStatistics` |

```json
{
	"Version": "2012-10-17",
	"Statement": [
		{ "Effect": "Allow", "Action": "sts:GetCallerIdentity", "Resource": "*" },
		{
			"Effect": "Allow",
			"Action": ["iam:CreateRole", "iam:AttachRolePolicy", "iam:DetachRolePolicy", "iam:DeleteRole"],
			"Resource": "arn:aws:iam::ACCOUNT_ID:role/coldstart-verify-*"
		},
		{
			"Effect": "Allow",
			"Action": "iam:PassRole",
			"Resource": "arn:aws:iam::ACCOUNT_ID:role/coldstart-verify-*",
			"Condition": { "StringEquals": { "iam:PassedToService": "lambda.amazonaws.com" } }
		},
		{
			"Effect": "Allow",
			"Action": [
				"lambda:CreateFunction", "lambda:GetFunction", "lambda:GetFunctionConfiguration",
				"lambda:UpdateFunctionConfiguration", "lambda:InvokeFunction", "lambda:DeleteFunction",
				"lambda:PublishVersion", "lambda:CreateAlias", "lambda:ListAliases", "lambda:DeleteAlias",
				"lambda:PutProvisionedConcurrencyConfig", "lambda:GetProvisionedConcurrencyConfig", "lambda:DeleteProvisionedConcurrencyConfig"
			],
			"Resource": "arn:aws:lambda:*:ACCOUNT_ID:function:coldstart-verify-*"
		},
		{
			"Effect": "Allow",
			"Action": ["logs:StartQuery", "logs:DescribeLogStreams", "logs:GetLogEvents", "logs:DeleteLogGroup"],
			"Resource": ["arn:aws:logs:*:ACCOUNT_ID:log-group:/aws/lambda/coldstart-verify-*", "arn:aws:logs:*:ACCOUNT_ID:log-group:/aws/lambda/coldstart-verify-*:*"]
		},
		{ "Effect": "Allow", "Action": ["logs:GetQueryResults", "cloudwatch:GetMetricStatistics"], "Resource": "*" }
	]
}
```

`logs:GetQueryResults` and `cloudwatch:GetMetricStatistics` do not support a resource limit, so they use `"Resource": "*"`. If a call is refused, the script prints `Access denied. The credentials lack: <service:Action>`, deletes what it had created, and prints the `--cleanup <runId>` command. Nothing is tagged, so no `TagRole` or `TagResource` permission is needed. A role from the `AWSReservedSSO_PowerUserAccess` permission set usually has no `iam:*` actions, so `CreateRole`, `AttachRolePolicy`, `DetachRolePolicy`, `DeleteRole` and `PassRole` may have to be added.

### The command

```bash
node scripts/verify-coldstart.mjs --region us-east-1
```

1. The script prints the **account id, the Region and the list of resources it will create**. Check that this is the account you mean. Type `yes` to continue. Add `--yes` to skip the question. Without a terminal, `--yes` is required.
2. Wait. The script prints one line per step, and then per condition: `C1: Pass`, or `C1: Fail [check: detail]`. A run takes 15 to 30 minutes.
3. At the end it prints the path of the report, the Summary rows, and the exit code.

| Option | Meaning |
|--------|---------|
| `--region <region>` | AWS Region. Default: `AWS_REGION`, `AWS_DEFAULT_REGION`, then the profile's Region |
| `--profile <profile>` | AWS CLI profile |
| `--runtime nodejs22.x\|nodejs24.x` | Lambda runtime. Default `nodejs22.x`. Record which one you used |
| `--arch x86_64\|arm64` | Lambda architecture. Default `x86_64` |
| `--with-c6` | Also run C6 (provisioned concurrency, optional, billed while it exists) |
| `--out <dir>` | Report directory. Default `./.verify-output/`, which Git ignores. A directory inside the repository must be ignored by Git |
| `--yes` | Do not ask for confirmation |
| `--dry-run` | Print the plan and exit. Makes no AWS call. Use it to see what will happen |
| `--cleanup <runId>` | Delete leftover resources of an earlier run (see [If the script stops midway](#if-the-script-stops-midway)) |

| Exit code | Meaning |
|-----------|---------|
| `0` | Every check of C1 to C5 passed (and of C6 with `--with-c6`) |
| `1` | A check failed, or a condition stopped on an error |
| `2` | The script refused to start. Nothing was created |
| `3` | The build or the creation of the role or function failed. What was created was deleted |
| `4` | A deletion failed. Run the `--cleanup` command that the script prints |
| `130`, `143` | Stopped with Ctrl-C or `SIGTERM`. The script deleted what it had created first |

### What the script builds, creates and deletes

- **Package.** `npm pack` of this working tree, installed with `@aws-lambda-powertools/metrics@^2` in a temporary directory. No `@aws-lambda-powertools/logger`, `@aws-lambda-powertools/tracer` or `aws-xray-sdk-core`, and no Powertools layer, so the start-up line is the same in every condition. The script stops before it creates anything if the installed `MetricsHelper.js` still has `markWarm` or lacks `lambda-init`. The handler is `scripts/lib/verify-coldstart/lambda-handler.cjs`.
- **Created**, named `coldstart-verify-<runId>`. Nothing is tagged, so the script needs no tagging permission:

| Resource | Setting |
|----------|---------|
| IAM role | Trust for `lambda.amazonaws.com`. Only the `AWSLambdaBasicExecutionRole` managed policy. No DynamoDB, S3 or SSM access |
| Lambda function | Handler `index.handler`, 512 MB, 30 seconds, log format Text, no layer, X-Ray off, no VPC, runtime and architecture from the options |
| Log group | `/aws/lambda/coldstart-verify-<runId>`, created by Lambda on the first invocation |
| C6 only | One published version, the alias `verify-pc`, and 1 unit of provisioned concurrency |

- **Deleted**: all of the above, at the end of the run, on an error and on Ctrl-C. The script deletes each resource by its exact name `coldstart-verify-<runId>` (the log group by `/aws/lambda/coldstart-verify-<runId>`). It never lists or scans for names, and a resource that is already gone is not an error. It touches nothing else in the account.
- **Each condition** sets all of the function's environment variables in one call, so nothing carries over, and changing them makes Lambda start new execution environments. The variables of each condition are in its section below. No `CACHE_DATA_POWERTOOLS*`, `CacheData_AWSXRayOn`, `CACHE_DATA_AWS_X_RAY_ON`, `POWERTOOLS_DEV`, `POWERTOOLS_METRICS_DISABLED` or `POWERTOOLS_METRICS_FUNCTION_NAME` variable is set unless the condition lists it.
- **Waiting.** The script polls CloudWatch Logs Insights until the `REPORT` lines of the invocations have arrived (up to 5 minutes per condition), and, for C3, polls CloudWatch Metrics for up to 10 minutes. It does not use a fixed sleep. A role that Lambda cannot use yet is retried for up to 60 seconds.

### How to read the report

The report is `./.verify-output/<runId>/report.md` (and `report.json`). It does not contain the account id. Sections, in order:

1. **Verdict**: Pass, Fail or Not run for each condition, and the ids of the failed checks.
2. **Summary rows**: six table rows ready to paste.
3. **Setup results**: the values of the Setup results block.
4. **One section per condition**: start time, Pass or Fail, a table of checks with what was found, and the raw outputs in the order of the condition's results block.
5. **Cleanup**: what was deleted, and the command to run if a deletion failed.

The exit code is `0` only when C1 to C5 passed, and also C6 when `--with-c6` was given.

### Copy the results into this file

1. Replace the six rows of the **Summary of results** table with the rows of the report's **Summary rows** block.
2. Fill in **Tester** and **Date (UTC)** under **Setup results**, and paste the report's **Setup results** values into that block.
3. For each condition, paste the report's raw outputs into the condition's **results** block, and copy its start time and **Result** (`Pass`, `Fail` or `Skipped`, with the reason).
4. Change the **Status** line at the top to `Passed` or `Failed`.

### If the script stops midway

- **Ctrl-C or a terminated run.** The script deletes what it created before it exits. Nothing else is needed.
- **A condition failed.** The report says which check and what was found. Do not edit the result. A failed C5 blocks the v1.4.2 release (Requirement 12.8). Run the command again for a new, full run (each run has its own id and resources).
- **Exit code 3 or 4, or a closed terminal.** Some resources may be left. The run id is in the plan that the script printed at the start (`Run id:`), in the report directory name, and in the resource names `coldstart-verify-<runId>`. Delete them with:

  ```bash
  node scripts/verify-coldstart.mjs --cleanup <runId> --region us-east-1
  ```

  It prints what it deletes and asks for confirmation (`--yes` skips it). It deletes the function, its aliases and provisioned concurrency, the log group and the role, by their exact names. It exits with code 0 when nothing is left. If you no longer know the run id, look in the AWS console for IAM roles, Lambda functions and log groups whose names start with `coldstart-verify-`.

### Reference: what the conditions read

The checks of each condition read the log streams of the function and these CloudWatch Logs Insights queries. The "What to look for" lists below use their names.

- **Log stream lines.** Each execution environment writes its own stream. The lines between `INIT_START` and the first `START RequestId:` are the Init phase. The start-up line is written with `console.info`, so in the Text log format it looks like `... undefined INFO [PowertoolsInit] tracer=none logger=off metrics=on`. A new on-demand environment has a `REPORT` line with `Init Duration`.
- **The ColdStart EMF line** is one JSON object on its own line. After the fix it looks like this, with a different `Timestamp`:

```json
{"_aws":{"Timestamp":1797623873168,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"ColdStart","Unit":"Count"}]}]},"service":"coldstart-verify","operation":"lambda-init","ColdStart":1}
```

**Query A, ColdStart lines:**

```text
fields @timestamp, @logStream, operation, ColdStart
| filter ispresent(ColdStart)
| sort @timestamp asc
```

**Query B, new environments:**

```text
filter @type = "REPORT" and ispresent(@initDuration)
| stats count() as newEnvironments
```

**Query C, endpoint metrics:**

```text
fields @timestamp, @logStream, operation, EndpointLatency, ColdStart
| filter operation = "endpoint-request"
| sort @timestamp asc
```

**Query D, every EMF line:**

```text
fields @timestamp, @logStream, @message
| filter @message like /"_aws"/
| sort @timestamp asc
```

The script also runs Query R (`filter @type = "REPORT" | stats count() as reports`) to confirm that the logs of the invocations have arrived before it accepts an empty result in C4 and C5.

### Setup results

**Tester:**

**Date (UTC):**

```text
Commit (git rev-parse --short HEAD):
Working tree clean (git status --short output, or "clean"):
markWarm count (expected 0):
lambda-init count (expected 1 or more):
npm ls @aws-lambda-powertools/metrics:
Function name:
Region:
Runtime:
Architecture:
Log format:
```

## C1. Metrics on, handler uses no cache-data operation

**Purpose:** confirm that a new on-demand environment writes exactly one `ColdStart` line with `operation=lambda-init` during Init, even though the handler makes no cache, endpoint or `Response` call. Warm invocations write none. (D1, D2, D3)

**Packages:** the deployment package that the script builds (see [What the script builds, creates and deletes](#what-the-script-builds-creates-and-deletes)), with `@aws-lambda-powertools/metrics`. No layer.

**Environment variables:**

| Variable | Value |
|----------|-------|
| `CACHE_DATA_POWERTOOLS_METRICS` | `true` |
| `POWERTOOLS_SERVICE_NAME` | `coldstart-verify` |
| `POWERTOOLS_METRICS_NAMESPACE` | `CacheDataVerify` |
| `VERIFY_MODE` | `none` |
| `VERIFY_RUN` | `c1` |

**Steps:** run by the script. It sets the environment variables above, waits for the update, then makes one invocation on a new environment, then four more one after another (5 in total), each with payload `{}`. It collects the logs by polling and checks the points below.

**What to look for:**

- Every response has `"run":"c1"`, `"initType":"on-demand"` and `"state":{"tracer":false,"logger":false,"metrics":true}`.
- The log stream's Init lines hold, in this order: `INIT_START`, the start-up line `[PowertoolsInit] tracer=none logger=off metrics=on`, then the `ColdStart` EMF line with `"operation":"lambda-init"`. All three come before the first `START RequestId:` line.
- Query A returns as many rows as Query B's `newEnvironments`, usually 1. Every row has `operation` `lambda-init` and `ColdStart` `1`.
- No `ColdStart` line appears after a `START RequestId:` line.

**Pass when:** all four points hold.

## C1. Metrics on, handler uses no cache-data operation

**Start time (UTC):** 2026-12-19T03:29:55.325Z

**Result:** Pass

| Check | Result | Detail |
|-------|--------|--------|
| responses | Pass | 5 responses as expected |
| init-order | Pass | 1 stream(s): INIT_START, start-up line, one ColdStart line, then START |
| query-a-b | Pass | Query A has 1 row(s) = Query B newEnvironments 1, all lambda-init with ColdStart 1 |
| no-coldstart-after-start | Pass | no ColdStart line after a START RequestId line |

Responses from the invocations:

```text
[
  {
    "run": "c1",
    "mode": "none",
    "initType": "on-demand",
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "endpointStatus": null,
    "requestId": "5b7d68af-92c8-42c6-9c43-09852f2e422f"
  },
  {
    "run": "c1",
    "mode": "none",
    "initType": "on-demand",
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "endpointStatus": null,
    "requestId": "3aec0dd8-d79d-4b02-8788-be6b5ba4ba34"
  },
  {
    "run": "c1",
    "mode": "none",
    "initType": "on-demand",
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "endpointStatus": null,
    "requestId": "44e3c416-c01c-405e-9620-bcee41ecd8d6"
  },
  {
    "run": "c1",
    "mode": "none",
    "initType": "on-demand",
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "endpointStatus": null,
    "requestId": "851f6b25-701e-4b68-8e4e-d32852b14ed4"
  },
  {
    "run": "c1",
    "mode": "none",
    "initType": "on-demand",
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "endpointStatus": null,
    "requestId": "b12b7942-61a9-4de4-be12-9674bac5ac87"
  }
]
```

Log stream name, and its lines from INIT_START through the first START RequestId::

```text
Log stream: 2026/12/19/[$LATEST]b1e543fc55004870a01a0d32cbe67b22
INIT_START Runtime Version: nodejs:22.mainline.v197	Runtime Version ARN: arn:aws:lambda:us-east-1::runtime:8e3a785bc9c6f1c1d8514e17ba487a2eed53836b6d0d463720abffeff8d6e8e5
2026-12-19T03:30:02.116Z	undefined	INFO	[PowertoolsInit] tracer=none logger=off metrics=on
{"_aws":{"Timestamp":1797651002120,"CloudWatchMetrics":[{"Namespace":"CacheDataVerify","Dimensions":[["service","operation"]],"Metrics":[{"Name":"ColdStart","Unit":"Count"}]}]},"service":"coldstart-verify","operation":"lambda-init","ColdStart":1}
START RequestId: 5b7d68af-92c8-42c6-9c43-09852f2e422f Version: $LATEST
```

Query A output:

```text
[
  {
    "@timestamp": "2026-12-19 03:30:02.120",
    "@logStream": "2026/12/19/[$LATEST]b1e543fc55004870a01a0d32cbe67b22",
    "operation": "lambda-init",
    "ColdStart": "1"
  }
]
```

Query B output:

```text
[
  {
    "newEnvironments": "1"
  }
]
```

## C2. Metrics on, handler calls an endpoint

**Start time (UTC):** 2026-12-19T03:30:23.286Z

**Result:** Pass

| Check | Result | Detail |
|-------|--------|--------|
| responses | Pass | 3 responses as expected |
| query-a-b | Pass | Query A has 1 row(s) = Query B newEnvironments 1, all lambda-init with ColdStart 1 |
| query-c | Pass | Query C has 3 row(s), each with EndpointLatency and an empty ColdStart |
| no-coldstart-after-start | Pass | no ColdStart line after a START RequestId line |

Responses from the invocations:

```text
[
  {
    "run": "c2",
    "mode": "endpoint",
    "initType": "on-demand",
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "endpointStatus": 200,
    "requestId": "50569a3b-bfa9-4ebc-a5b2-c37c2e058387"
  },
  {
    "run": "c2",
    "mode": "endpoint",
    "initType": "on-demand",
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "endpointStatus": 200,
    "requestId": "d7ed4482-07b2-4c46-b502-dc3051352870"
  },
  {
    "run": "c2",
    "mode": "endpoint",
    "initType": "on-demand",
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "endpointStatus": 200,
    "requestId": "757d954c-40ae-4908-b19c-a3a13b17a7a4"
  }
]
```

Query A output:

```text
[
  {
    "@timestamp": "2026-12-19 03:30:30.131",
    "@logStream": "2026/12/19/[$LATEST]91f4042eb3ed412dace3d078759df686",
    "operation": "lambda-init",
    "ColdStart": "1"
  }
]
```

Query B output:

```text
[
  {
    "newEnvironments": "1"
  }
]
```

Query C output:

```text
[
  {
    "@timestamp": "2026-12-19 03:30:30.258",
    "@logStream": "2026/12/19/[$LATEST]91f4042eb3ed412dace3d078759df686",
    "operation": "endpoint-request",
    "EndpointLatency": "114"
  },
  {
    "@timestamp": "2026-12-19 03:30:30.928",
    "@logStream": "2026/12/19/[$LATEST]91f4042eb3ed412dace3d078759df686",
    "operation": "endpoint-request",
    "EndpointLatency": "3"
  },
  {
    "@timestamp": "2026-12-19 03:30:31.566",
    "@logStream": "2026/12/19/[$LATEST]91f4042eb3ed412dace3d078759df686",
    "operation": "endpoint-request",
    "EndpointLatency": "3"
  }
]
```

## C3. Several new environments at once

**Start time (UTC):** 2026-12-19T03:31:42.618Z

**Result:** Pass

| Check | Result | Detail |
|-------|--------|--------|
| responses | Pass | 3 responses as expected |
| query-a-b | Pass | Query A has 3 row(s) = Query B newEnvironments 3, all lambda-init with ColdStart 1 |
| metric-sum | Pass | ColdStart Sum 3 = newEnvironments 3 |
| no-endpoint-request-metric | Pass | no ColdStart data point with operation=endpoint-request |
| no-coldstart-after-start | Pass | no ColdStart line after a START RequestId line |

- Note: 3 new environment(s) started for 3 concurrent invocations

Responses from the invocations:

```text
[
  {
    "run": "c3",
    "mode": "none",
    "initType": "on-demand",
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "endpointStatus": null,
    "requestId": "fa3f752f-83b1-45b8-a529-e1653ea0d1d0"
  },
  {
    "run": "c3",
    "mode": "none",
    "initType": "on-demand",
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "endpointStatus": null,
    "requestId": "9ff22468-20b0-4fc0-892b-d92d5af3c008"
  },
  {
    "run": "c3",
    "mode": "none",
    "initType": "on-demand",
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": true
    },
    "endpointStatus": null,
    "requestId": "11d31f92-4cf0-46cb-821f-6b3a45e79658"
  }
]
```

Query A output:

```text
[
  {
    "@timestamp": "2026-12-19 03:31:49.370",
    "@logStream": "2026/12/19/[$LATEST]65134ad7ace242d88a0ff3a6dc585596",
    "operation": "lambda-init",
    "ColdStart": "1"
  },
  {
    "@timestamp": "2026-12-19 03:31:49.399",
    "@logStream": "2026/12/19/[$LATEST]70c5af25e6d9488a9a2c11815749ea97",
    "operation": "lambda-init",
    "ColdStart": "1"
  },
  {
    "@timestamp": "2026-12-19 03:31:49.423",
    "@logStream": "2026/12/19/[$LATEST]04bebd3435c84c5c942582b712372145",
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

`get-metric-statistics` output for `operation=lambda-init`:

```text
[
  {
    "Timestamp": "2026-12-18T21:31:00-06:00",
    "Sum": 3,
    "Unit": "Count"
  }
]
```

`get-metric-statistics` output for `operation=endpoint-request`:

```text
[]
```

## C4. Opted in, with metrics turned off

**Start time (UTC):** 2026-12-19T03:32:21.514Z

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
    "run": "c4",
    "mode": "none",
    "initType": "on-demand",
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": false
    },
    "endpointStatus": null,
    "requestId": "aee77b30-e360-4598-b84e-1467ced291a7"
  },
  {
    "run": "c4",
    "mode": "none",
    "initType": "on-demand",
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": false
    },
    "endpointStatus": null,
    "requestId": "0f90f990-d791-4b1f-91e0-de7607b91971"
  }
]
```

Log stream name, and its lines from INIT_START through the first START RequestId::

```text
Log stream: 2026/12/19/[$LATEST]5a40b9511b6a4e6eb38a3a58383c2eb6
INIT_START Runtime Version: nodejs:22.mainline.v197	Runtime Version ARN: arn:aws:lambda:us-east-1::runtime:8e3a785bc9c6f1c1d8514e17ba487a2eed53836b6d0d463720abffeff8d6e8e5
2026-12-19T03:32:28.442Z	undefined	INFO	[PowertoolsInit] tracer=none logger=off metrics=off
START RequestId: aee77b30-e360-4598-b84e-1467ced291a7 Version: $LATEST
```

Query D output:

```text
[]
```

## C5. Not opted in

**Start time (UTC):** 2026-12-19T03:32:48.665Z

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
    "run": "c5",
    "mode": "none",
    "initType": "on-demand",
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": false
    },
    "endpointStatus": null,
    "requestId": "0541ed83-66bc-4c47-acc1-a19b9889c236"
  },
  {
    "run": "c5",
    "mode": "none",
    "initType": "on-demand",
    "state": {
      "tracer": false,
      "logger": false,
      "metrics": false
    },
    "endpointStatus": null,
    "requestId": "3dfc9e21-aa02-4804-aabb-0dda3a1bc644"
  }
]
```

Log stream name, and its lines from INIT_START through the first START RequestId::

```text
Log stream: 2026/12/19/[$LATEST]33e0524ceed14734972adf981f37fdb8
INIT_START Runtime Version: nodejs:22.mainline.v197	Runtime Version ARN: arn:aws:lambda:us-east-1::runtime:8e3a785bc9c6f1c1d8514e17ba487a2eed53836b6d0d463720abffeff8d6e8e5
START RequestId: 0541ed83-66bc-4c47-acc1-a19b9889c236 Version: $LATEST
```

Query D output:

```text
[]
```

## C6. Provisioned concurrency (optional)

Not run (`--with-c6` was not given).

## Cleanup

- deleted: delete function coldstart-verify-d0bee0b5
- deleted: delete log group /aws/lambda/coldstart-verify-d0bee0b5
- deleted: detach role policy coldstart-verify-d0bee0b5 arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
- deleted: delete role coldstart-verify-d0bee0b5


Notes:

## After all conditions

The script has already deleted the function, the role and the log group. Check the report's **Cleanup** section for a failed deletion. Then fill in the **Summary of results** table and the **Status** line as described in [Copy the results into this file](#copy-the-results-into-this-file).
