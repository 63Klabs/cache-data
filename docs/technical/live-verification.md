# Live-function verification

## Overview

Some fixes depend on behavior that only a deployed Lambda function shows: the X-Ray facade segment, the Init phase, CloudWatch ingestion of EMF documents, or the way Lambda reuses execution environments. The automated tests in `test/` simulate these with the real libraries, but they cannot run inside Lambda. A **live-function verification** fills that gap. One command builds the package from the working tree, creates a throwaway IAM role and Lambda function, runs a set of conditions, reads the logs, metrics or traces, writes a report, and deletes everything it created.

This page is the shared procedure for maintainers. Each verification has a script in `scripts/` and a `VERIFICATION.md` in its spec directory that holds only what is specific to it: the conditions, the permissions it adds, and the Results blocks.

It is technical documentation. Nothing here is part of the published package.

> **Note**: A live verification is evidence that the automated tests match a real Lambda. It is a release gate only when the spec says so. Otherwise the automated tests are the gate, and the live check is optional.

## Existing verifications

| Script | Spec | What it checks | Duration |
|--------|------|----------------|----------|
| `scripts/verify-coldstart.mjs` | [1-4-2-powertools-metrics-coldstart-is-recorded-only-on](../../.kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on/VERIFICATION.md) | `ColdStart` is recorded once per on-demand execution environment (C1 to C6) | 15 to 30 minutes |
| `scripts/verify-metrics-batching.mjs` | [1-4-2-powertools-metrics-one-emf-document-is-written](../../.kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/VERIFICATION.md) | One EMF document per operation per flush (M1 to M6) | 25 to 45 minutes |
| `scripts/verify-tracer-concurrency.mjs` | [1-4-2-powertools-tracer-concurrent-cache-and-endpoint](../../.kiro/specs/1-4-2-powertools-tracer-concurrent-cache-and-endpoint/VERIFICATION.md) | Concurrent `cache-read`, `cache-write` and `endpoint-request` subsegments have the correct parent in X-Ray (T1 to T3) | 10 to 20 minutes |

The scripts share `scripts/lib/verify-live/`. See [scripts/README.md](../../scripts/README.md) for the module list.

## Roles

A verification has two roles. The rules are the same for every verification.

| Role | Does | Never does |
|------|------|------------|
| Agent (AI assistant) | Writes the script, its tests and `VERIFICATION.md`. Runs the script with `--help` and `--dry-run` only. Runs the unit and integration tests of the script. Hands over to the tester with the command, the path of `VERIFICATION.md`, the duration and the cost | Runs the script against AWS, runs `--cleanup`, calls any `aws` command for the verification, writes in a Results block, the Summary of results table, the Setup results block or the Status line, or marks the tester's task complete |
| Tester (a person) | Runs the command in an AWS account that is not production, pastes the report's blocks into `VERIFICATION.md`, sets the Status line, and marks the tester's task complete | Summarizes or edits raw output |

After the tester records the results, the agent reads the Summary of results table. A missing result stops the spec. A failed condition is reported to the user, and the agent changes no code until the user decides.

## Running a verification

### Prerequisites

1. Node.js 20 or later, npm and Git, and a shell in the repository root on the commit to be checked. Commit first: the report records `git status --short`.
2. AWS CLI v2 (`aws --version` prints `aws-cli/2.x`).
3. Credentials for an account that is not production: a profile (`--profile`), an SSO login or environment variables. `aws sts get-caller-identity` must work.
4. The permissions listed in the verification's `VERIFICATION.md`. Every verification needs the [baseline permissions](#baseline-permissions). Some add actions, for example `xray:BatchGetTraces`.
5. Internet access for `npm install` of the Powertools packages the suite installs.

### The command

```bash
# See the plan. No AWS call, no network call, no file change
node scripts/<script>.mjs --dry-run --region us-east-1

# Run every condition
node scripts/<script>.mjs --region us-east-1

# Delete what a stopped run left behind
node scripts/<script>.mjs --cleanup <runId> --region us-east-1
```

The script prints the account, the Region and the resources, and asks you to type `yes`. `--yes` skips the question and is required without a terminal.

| Option | Meaning |
|--------|---------|
| `--region <region>` | AWS Region. Default: `AWS_REGION`, `AWS_DEFAULT_REGION`, then the profile's Region |
| `--profile <profile>` | AWS CLI profile |
| `--runtime nodejs22.x\|nodejs24.x` | Lambda runtime. Default `nodejs22.x` |
| `--arch x86_64\|arm64` | Lambda architecture. Default `x86_64` |
| `--out <dir>` | Report directory. Default `./.verify-output/`, which Git ignores. A directory inside the repository must be ignored by Git, or the script refuses to start |
| `--yes` | Do not ask for confirmation |
| `--dry-run` | Print the plan and exit |
| `--cleanup <runId>` | Delete the resources of an earlier run by name. The run id is 8 lowercase hexadecimal characters, checked before any AWS call |
| `--help` | Print the usage |

A suite may add flags, for example `--with-c6` of the ColdStart script.

| Exit code | Meaning |
|-----------|---------|
| `0` | Every required check passed |
| `1` | A check failed, a condition stopped on an error, or the account id survived redaction |
| `2` | Refused to start. Nothing was created |
| `3` | The build, the fix check or the creation failed. What was created was deleted |
| `4` | A deletion failed. Run the printed `--cleanup` command. Takes precedence over other codes |
| `130`, `143` | Stopped by Ctrl-C or `SIGTERM`, after deleting what was created |

### Baseline permissions

Every verification needs these actions. Limit IAM, Lambda and Logs to names that start with `cachedata-verify-` (the ColdStart script uses `coldstart-verify-`). Limit `iam:AttachRolePolicy` and `iam:DetachRolePolicy` with an `iam:PolicyARN` condition to the managed policies the suite attaches, so the shared prefix cannot be used to give a role more access.

| Service | Actions |
|---------|---------|
| STS | `sts:GetCallerIdentity` |
| IAM | `CreateRole`, `AttachRolePolicy`, `DetachRolePolicy`, `DeleteRole`, `PassRole` (with `iam:PassedToService` `lambda.amazonaws.com`) |
| Lambda | `CreateFunction`, `GetFunctionConfiguration`, `UpdateFunctionConfiguration`, `InvokeFunction`, `DeleteFunction` |
| CloudWatch Logs | `StartQuery`, `GetQueryResults`, `DescribeLogStreams`, `GetLogEvents`, `DeleteLogGroup` |

Each `VERIFICATION.md` has the complete example policy for its script. A role from the `AWSReservedSSO_PowerUserAccess` permission set usually has no `iam:*` actions, so the IAM actions may have to be added.

### The report

The report is `<out>/<runId>/report.md`, with `report.json` next to it. The account id is replaced by `<account-id>`. Its sections are the Verdict table, the Summary rows, the Setup results, one section per condition (checks and raw outputs in the order of the condition's Results block), and Cleanup. Copy the blocks into `VERIFICATION.md` as its "Copy the results into this file" section says.

## What every script guarantees

These come from `scripts/lib/verify-live/` and hold for every suite:

- **Fix check before anything is created.** The build installs the packed working tree and checks that it holds the fix. If not, the script stops with exit code 3 and nothing exists in AWS.
- **Names, not tags.** Every resource is named `<prefix><runId>`. Nothing is tagged. Cleanup deletes each resource by its exact name and never lists or scans for names, so it cannot touch another run or another resource.
- **Cleanup on every path.** The script deletes what it created at the end, on an error, and on Ctrl-C or `SIGTERM`. A resource that is already gone is not an error.
- **Least privilege for the function.** The role has `AWSLambdaBasicExecutionRole` and only the AWS managed policies the suite names (for example `AWSXRayDaemonWriteAccess` for Active tracing). `assertSuite()` refuses a customer-managed policy. No verification gives the function DynamoDB, S3 or SSM access: the cache is pointed at a name that does not exist.
- **No shell.** Every program runs through `runProgram()`, which uses `execFile` with an argument array.
- **No fixed sleeps.** Every wait polls with a timeout: logs, metrics, traces and IAM propagation.
- **Redaction.** The report never holds the account id. A suite can refuse to write a report in which redaction failed.

## Writing a new verification

Write one when a spec decides that a behavior needs a deployed observation. Record that decision in `PLAN.md` and add a requirement for it, as Requirement 12 of the tracer spec and Requirement 13 of the metrics batching spec do.

### Files

| File | Content |
|------|---------|
| `scripts/verify-<topic>.mjs` | A header comment with the exit codes, and `process.exitCode = await runLiveVerification(SUITE)` |
| `scripts/lib/verify-<topic>/options.mjs` | Resource prefix `cachedata-verify-<topic>-`, usage text, `parseArgs()`, `resourceNames()` |
| `scripts/lib/verify-<topic>/conditions.mjs` | One frozen definition per condition: `id`, `run`, `title`, `anchor`, `summary`, `required`, `env`, `invocations`, `mode`, `payload`, expected state and queries |
| `scripts/lib/verify-<topic>/evaluators.mjs` | Pure checks per condition, `makeResult()`, `exitCodeFor()` and the fix-check verdict |
| `scripts/lib/verify-<topic>/plan.mjs`, `report.mjs` | Plan text, summary rows, Setup results block and raw blocks, built on the shared modules |
| `scripts/lib/verify-<topic>/suite.mjs` | The suite object, the fix check and any hooks (for example reading metrics or traces after the logs) |
| `scripts/lib/verify-<topic>/lambda-handler.cjs` | The test handler. It logs no event content and no environment value other than the run name |
| `test/scripts/verify-<topic>/` | Tests of every module, and a handler integration test |
| `.kiro/specs/<spec>/VERIFICATION.md` | The tester's instructions and the empty Results blocks |

### Suite fields

`assertSuite()` in `scripts/lib/verify-live/suite.mjs` checks every field before the script does anything. The `LiveSuite` typedef there is the full list. The optional fields are:

| Field | Default | Use |
|-------|---------|-----|
| `hooks.beforeCondition`, `hooks.runSteps`, `hooks.isComplete`, `hooks.afterCollect` | none | Extra steps of a condition, for example reading CloudWatch Metrics or X-Ray after the logs |
| `tracingMode` | `PassThrough` | `Active` for a verification that reads X-Ray traces |
| `extraPolicyArns` | none | AWS managed policies attached to the role after the basic one and detached by cleanup, for example `XRAY_WRITE_POLICY_ARN` from `resources.mjs` |
| `build.versionPackage` | `@aws-lambda-powertools/metrics` | The installed package whose `npm ls` output and version the Setup results record |

### Checklist

- [ ] The fix check reads the installed package (text, behavior, or both) and fails before anything is created when the fix is missing.
- [ ] Every condition sets all of the function's variables in one call, and names the variables it must not set.
- [ ] The handler returns what the evaluators need, including ids that let a check compare identities instead of names.
- [ ] Each evaluator check has a passing input and at least one failing input in the tests, including the defect shape the spec fixes.
- [ ] A handler integration test runs the real handler in a child process with `execFileSync(process.execPath, [...], { timeout })`, a clean environment and the network blocked, and passes its output to the evaluators.
- [ ] The summary rows of the report equal the Summary of results table of `VERIFICATION.md`, and the raw blocks follow the order of each Results block. A test checks both.
- [ ] `--help`, `--dry-run`, an unknown option and an invalid `--cleanup` run id behave as in the other scripts, and the dry run leaves `git status --short` unchanged.
- [ ] `grep -rn "exec(\|execSync(\|shell: true"` finds nothing in the new script files.
- [ ] `scripts/README.md` has a section for the script, and the table on this page lists it.
- [ ] `tasks.md` has an agent item for the automation, a tester item the agent never marks complete, and, when the check is a release gate, an item that reads the recorded results before the Final Task.

### VERIFICATION.md structure

Use the existing files as the template. The sections, in order:

1. Title, then a block with **Status** (`Not run`), **Plan**, **When to run** and **Who runs it**.
2. **Rules for agents** and **Rules for the tester**.
3. **Summary of results**: one row per condition, Result `Not run`.
4. **How to run**: prerequisites, the permissions table and example policy, the command, the options and exit codes, what the script builds, creates and deletes, how to read the report, how to copy the results, what to do if the script stops, and a reference of what the conditions read (handler, response fields, queries).
5. **Setup results**: Tester, Date, and a block with the labels of the report's Setup results.
6. One section per condition: purpose, packages, environment variables, invocation plan, what to look for, the check ids that must pass, and an empty **Results** block with one labeled fence per raw block.
7. **Cleanup** and **After all conditions**.

Link this page from the **How to run** section instead of repeating the shared procedure.

## Troubleshooting

### `Access denied. The credentials lack: <action>`

**Problem**: The credentials lack an action of the permissions table.

**Solution**: Add the named action to the credentials' policy and run again. The script has already deleted what it created. If it printed a `--cleanup` command, run it after the permission is added.

### A condition says "run again"

**Problem**: Lambda did something the conditions did not control: it started an extra execution environment, or X-Ray did not sample an invocation.

**Solution**: Run the command again. Each run has its own id and resources. The check names the cause.

### The role cannot be used yet

**Problem**: A new role or a newly attached policy is not visible to Lambda for some seconds.

**Solution**: Nothing. The script retries `create-function` for up to 60 seconds, including the `PutTraceSegments` message that Lambda returns for Active tracing while the X-Ray policy propagates.

## Related documentation

- [scripts/README.md](../../scripts/README.md) - the scripts and the shared library modules
- [Powertools integration](../features/tools/powertools-integration.md) - the behavior the 1.4.2 verifications check
