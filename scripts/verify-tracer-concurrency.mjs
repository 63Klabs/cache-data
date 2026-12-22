#!/usr/bin/env node
/**
 * One-command live-function verification of the tracer concurrency fix (spec
 * 1-4-2-powertools-tracer-concurrent-cache-and-endpoint, Requirement 12, task 10).
 *
 * Creates a throwaway IAM role and Lambda function with Active tracing, runs conditions T1 to T3
 * against them, reads the X-Ray traces of the invocations, writes a Markdown report, and deletes
 * the role, the function and the log group. It creates no DynamoDB table and no S3 bucket. It
 * makes real AWS calls. Run `node scripts/verify-tracer-concurrency.mjs --help`.
 *
 * Exit codes: 0 every check of T1 to T3 passed, 1 a check failed, a condition stopped on an
 * error, or the account id survived redaction, 2 refused to start (nothing created),
 * 3 the run stopped on an error and deleted what it created, 4 a deletion failed,
 * 130 and 143 after SIGINT and SIGTERM.
 */
import { runLiveVerification } from "./lib/verify-live/cli.mjs";
import { TRACER_SUITE } from "./lib/verify-tracer-concurrency/suite.mjs";

process.exitCode = await runLiveVerification(TRACER_SUITE);
