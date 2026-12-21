#!/usr/bin/env node
/**
 * One-command live-function verification of metrics batching (spec
 * 1-4-2-powertools-metrics-one-emf-document-is-written, Requirement 13).
 *
 * Creates a throwaway IAM role and Lambda function, runs conditions M1 to M6 against them,
 * writes a Markdown report, and deletes everything it created. It creates no DynamoDB table
 * and no S3 bucket. It makes real AWS calls. Run
 * `node scripts/verify-metrics-batching.mjs --help`.
 *
 * Exit codes: 0 every check of M1 to M6 passed, 1 a check failed, a condition stopped on an
 * error, or the account id survived redaction, 2 refused to start (nothing created),
 * 3 the run stopped on an error and deleted what it created, 4 a deletion failed,
 * 130 and 143 after SIGINT and SIGTERM.
 */
import { runLiveVerification } from "./lib/verify-live/cli.mjs";
import { BATCHING_SUITE } from "./lib/verify-metrics-batching/suite.mjs";

process.exitCode = await runLiveVerification(BATCHING_SUITE);
