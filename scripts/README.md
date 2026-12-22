# Documentation Validation Scripts

This directory contains scripts for validating and auditing documentation in the @63klabs/cache-data package.

## Scripts

### audit-documentation.mjs

Comprehensive documentation audit and validation script that checks:

- **JSDoc Completeness**: Ensures all exported functions have complete JSDoc with required tags (@param, @returns, @example)
- **JSDoc Accuracy**: Verifies that documented parameters match actual function signatures
- **Link Validation**: Checks all links in documentation files to ensure they point to existing files
- **Example Code Validation**: Validates that JavaScript code examples have correct syntax

#### Usage

```bash
node scripts/audit-documentation.mjs
```

#### Output

The script generates a detailed report at:
```
.kiro/specs/1-3-6-documentation-enhancement/audit-report.json
```

The report includes:
- Summary statistics (coverage percentages, error counts)
- List of functions missing JSDoc
- List of functions with incomplete JSDoc
- List of functions with inaccurate JSDoc (hallucinated parameters)
- List of broken links in documentation
- List of invalid code examples

#### Exit Codes

- `0`: All validation checks passed
- `1`: Critical errors found (missing JSDoc, inaccurate JSDoc, broken links, or invalid examples)

### Pre-Commit Hook

A Git pre-commit hook is installed at `.git/hooks/pre-commit` that automatically runs documentation validation before each commit.

#### How It Works

1. When you run `git commit`, the hook automatically executes
2. It runs `audit-documentation.mjs` to validate all documentation
3. If critical errors are found, the commit is blocked
4. You must fix the errors before committing

#### Bypassing the Hook

If you need to commit despite validation errors (not recommended):

```bash
git commit --no-verify
```

#### Installing the Hook

The hook is automatically created when task 16.3 is completed. If you need to reinstall it:

```bash
chmod +x .git/hooks/pre-commit
```

## Validation Requirements

### JSDoc Requirements

All exported functions, methods, and classes must have:

1. **Description**: Clear explanation of what the function does
2. **@param tags**: For each parameter, with type and description
3. **@returns tag**: With detailed type information and description
4. **@example tag**: Demonstrating typical usage
5. **@throws tag**: If the function can throw errors (optional but recommended)

### Type Annotation Standards

- Promises: `{Promise<ResolvedType>}`
- Arrays: `{Array.<ElementType>}`
- Objects: `{Object.<string, Type>}` or detailed property list
- Complex returns: `{Promise<{prop1: Type1, prop2: Type2}>}`
- Optional parameters: `{Type} [paramName=default]`
- Union types: `{Type1|Type2}`

### Example Code Standards

All JavaScript code examples in documentation must:

- Have valid syntax (pass Node.js syntax check)
- Include necessary imports if using package functionality
- Not use deprecated APIs
- Be executable or clearly marked as snippets

### Link Standards

All links in documentation must:

- Point to existing files for internal links
- Be valid URLs for external links
- Use relative paths for internal documentation

## Common Issues and Fixes

### Missing JSDoc

**Issue**: Function has no JSDoc comment

**Fix**: Add a JSDoc comment block above the function:

```javascript
/**
 * Description of what the function does
 * 
 * @param {Type} paramName - Description of parameter
 * @returns {ReturnType} Description of return value
 * @example
 * // Example usage
 * const result = functionName(param);
 */
function functionName(paramName) {
  // ...
}
```

### Incomplete JSDoc

**Issue**: JSDoc is missing required tags

**Fix**: Add the missing tags (@param, @returns, @example)

### Inaccurate JSDoc

**Issue**: JSDoc documents parameters that don't exist in the function signature

**Fix**: Update JSDoc to match the actual function signature, or update the function signature if JSDoc is correct

### Broken Links

**Issue**: Documentation contains links to non-existent files

**Fix**: Update the link to point to the correct file, or create the missing file

### Invalid Code Examples

**Issue**: Code example has syntax errors

**Fix**: Correct the syntax error, or mark the code as a snippet if it's intentionally incomplete

## Integration with CI/CD

To integrate documentation validation into your CI/CD pipeline:

```yaml
# Example GitHub Actions workflow
- name: Validate Documentation
  run: node scripts/audit-documentation.mjs
```

The script will exit with code 1 if validation fails, causing the CI/CD pipeline to fail.

### verify-coldstart.mjs

One-command live-function verification of the `ColdStart` metric (spec `1-4-2-powertools-metrics-coldstart-is-recorded-only-on`, conditions C1 to C6). It makes real AWS calls: it creates a throwaway IAM role and Lambda function named `coldstart-verify-<runId>`, runs the conditions, writes a Markdown report, and deletes everything it created. It is not part of the published package.

#### Usage

```bash
# Show the plan. Makes no AWS call
node scripts/verify-coldstart.mjs --dry-run --region us-east-1

# Run C1 to C5 (add --with-c6 for provisioned concurrency, which is billed while it exists)
node scripts/verify-coldstart.mjs --region us-east-1

# Delete resources that a failed run left behind
node scripts/verify-coldstart.mjs --cleanup <runId> --region us-east-1
```

Options: `--region`, `--profile`, `--runtime nodejs22.x|nodejs24.x`, `--arch x86_64|arm64`, `--with-c6`, `--out <dir>`, `--yes`, `--dry-run`, `--cleanup <runId>`, `--help`.

The report is written to `./.verify-output/<runId>/report.md`, which `.gitignore` excludes. Exit codes: `0` all required checks passed, `1` a check failed, `2` refused to start, `3` the run stopped on an error, `4` a deletion failed. Nothing the script creates is tagged. It finds its resources again by the exact name `coldstart-verify-<runId>`, so `--cleanup <runId>` needs no tag permission and exits with `0` when nothing is left. When a call is refused, it prints the missing action (for example `iam:AttachRolePolicy`) and the `--cleanup` command. See `.kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on/VERIFICATION.md` for the prerequisites, the AWS permissions and how to read the report.

### Live-verification library (scripts/lib/verify-live/)

The code that `verify-coldstart.mjs`, `verify-metrics-batching.mjs` and `verify-tracer-concurrency.mjs` share. Each script passes `runLiveVerification()` in `scripts/lib/verify-live/cli.mjs` a suite definition, and the library runs the same flow for each: options, preflight, Region, identity check, plan, confirmation, build, create, conditions, cleanup, report and exit code. The suite definition holds what differs between scripts: the resource prefix, the handler, the packages to install and the packages that must not be installed, the fix check, the conditions, the evaluators and the report. `assertSuite()` in `suite.mjs` stops a script that lacks a field before anything runs or is created. It is not part of the published package.

The modules are:

| Module | Content |
|--------|---------|
| `cli.mjs`, `suite.mjs` | The shared flow and the suite definition check |
| `options.mjs` | Option parsing, run ids, resource names |
| `plan.mjs`, `report.mjs` | Plan text helpers, report rendering and redaction |
| `build.mjs`, `zip.mjs` | Package build and zip writer |
| `resources.mjs`, `aws-cli.mjs`, `process-runner.mjs` | IAM and Lambda create and delete, AWS CLI wrapper, program runner |
| `runner.mjs`, `poll.mjs` | Condition runner and polling |
| `logs.mjs`, `log-analysis.mjs`, `metrics.mjs` | CloudWatch Logs queries, EMF line analysis, CloudWatch Metrics statistics |

Every program runs through `runProgram()`, which uses `execFile` with an argument array and no shell. The library adds no dependency. A new suite names its role and function `cachedata-verify-<suite>-<runId>`, where `<runId>` is 8 lowercase hexadecimal characters, so `--cleanup <runId>` can find them again by name.

A suite may also set `tracingMode` (`PassThrough` by default, `Active` to record X-Ray traces), `extraPolicyArns` (AWS managed policies attached to the role after `AWSLambdaBasicExecutionRole` and detached again by cleanup; `assertSuite()` refuses any other policy) and `build.versionPackage` (the package whose version the Setup results record, `@aws-lambda-powertools/metrics` by default). A suite that sets none of them runs exactly as before.

The procedure for running a verification and the checklist for writing a new one are in [docs/technical/live-verification.md](../docs/technical/live-verification.md).

### verify-metrics-batching.mjs

One-command live-function verification that a function with the Powertools metrics integration on writes one EMF document per operation per flush (spec `1-4-2-powertools-metrics-one-emf-document-is-written`, conditions M1 to M6). It makes real AWS calls: it creates a throwaway IAM role and Lambda function named `cachedata-verify-metrics-<runId>`, runs the conditions, writes a Markdown report, and deletes everything it created. It creates no DynamoDB table and no S3 bucket. The function is pointed at the name `cachedata-verify-metrics-<runId>-cache`, which is never created. It is not part of the published package.

A condition's checks use only the new log streams that hold one of the condition's invocations, and the Logs Insights rows of those streams. A stream of an environment that received none of them, such as one Lambda started with an earlier condition's settings, is named in a note of the report and not checked.

#### Usage

```bash
# Show the plan. Makes no AWS call
node scripts/verify-metrics-batching.mjs --dry-run --region us-east-1

# Run M1 to M6 (takes about 25 to 45 minutes, because CloudWatch needs time to ingest)
node scripts/verify-metrics-batching.mjs --region us-east-1

# Delete resources that a failed run left behind
node scripts/verify-metrics-batching.mjs --cleanup <runId> --region us-east-1
```

Options: `--region`, `--profile`, `--runtime nodejs22.x|nodejs24.x`, `--arch x86_64|arm64`, `--out <dir>`, `--yes`, `--dry-run`, `--cleanup <runId>`, `--help`. The script has no `--with-c6` option. An unknown option or an invalid value prints the usage and exits with `2`. `--cleanup` accepts only a run id of 8 lowercase hexadecimal characters, and checks it before any AWS CLI call.

The report is written to `./.verify-output/<runId>/report.md`, with a `report.json` next to it, in the `--out` directory (default `./.verify-output`, which `.gitignore` excludes). When `--out` is inside the repository, Git must ignore it. Exit codes: `0` every check of M1 to M6 passed, `1` a check failed, a condition stopped on an error, or the account id survived redaction, `2` refused to start and nothing was created, `3` the run stopped on an error and deleted what it created, `4` a deletion failed, `130` and `143` after `SIGINT` and `SIGTERM`. Nothing the script creates is tagged. It finds its resources again by the exact name `cachedata-verify-metrics-<runId>`, so `--cleanup <runId>` needs no tag permission. See [VERIFICATION.md](../.kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written/VERIFICATION.md) for the prerequisites, the AWS permissions and how to read the report.

### verify-tracer-concurrency.mjs

One-command live-function verification that concurrent `cache-read`, `cache-write` and `endpoint-request` subsegments have the correct parent in X-Ray (spec `1-4-2-powertools-tracer-concurrent-cache-and-endpoint`, conditions T1 to T3). It makes real AWS calls: it creates a throwaway IAM role (with `AWSLambdaBasicExecutionRole` and `AWSXRayDaemonWriteAccess`) and a Lambda function with Active tracing named `cachedata-verify-tracer-<runId>`, runs two parallel `CacheableDataAccess.getData()` calls per invocation, reads each sampled invocation's trace with `aws xray batch-get-traces`, writes a Markdown report, and deletes the role, the function and the log group. It creates no DynamoDB table and no S3 bucket. X-Ray keeps the traces for 30 days and has no delete API. It is not part of the published package.

#### Usage

```bash
# Show the plan. Makes no AWS call
node scripts/verify-tracer-concurrency.mjs --dry-run --region us-east-1

# Run T1 to T3 (takes about 10 to 20 minutes)
node scripts/verify-tracer-concurrency.mjs --region us-east-1

# Delete resources that a failed run left behind
node scripts/verify-tracer-concurrency.mjs --cleanup <runId> --region us-east-1
```

Options and exit codes are those of `verify-metrics-batching.mjs`. The credentials also need `xray:BatchGetTraces`, and the attach and detach permissions must allow `AWSXRayDaemonWriteAccess`. See [VERIFICATION.md](../.kiro/specs/1-4-2-powertools-tracer-concurrent-cache-and-endpoint/VERIFICATION.md) for the prerequisites, the AWS permissions and how to read the report.

## Maintenance

The validation script should be updated when:

- New JSDoc requirements are added
- New documentation standards are established
- New types of validation checks are needed
- Deprecated APIs change

See `.kiro/specs/1-3-6-documentation-enhancement/STEERING.md` for documentation standards and maintenance procedures.
