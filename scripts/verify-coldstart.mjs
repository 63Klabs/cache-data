#!/usr/bin/env node
/**
 * One-command live-function verification of the ColdStart metric (spec
 * 1-4-2-powertools-metrics-coldstart-is-recorded-only-on, Requirement 12).
 *
 * Creates a throwaway IAM role and Lambda function, runs conditions C1 to C5 (and C6
 * with --with-c6) against them, writes a Markdown report, and deletes everything it
 * created. It makes real AWS calls. Run `node scripts/verify-coldstart.mjs --help`.
 *
 * Exit codes: 0 all required checks passed, 1 a check failed, 2 refused to start
 * (nothing created), 3 the run stopped on an error, 4 a deletion failed,
 * 130 and 143 after SIGINT and SIGTERM.
 */

import { runLiveVerification } from "./lib/verify-live/cli.mjs";
import { COLDSTART_SUITE } from "./lib/verify-coldstart/suite.mjs";

process.exitCode = await runLiveVerification(COLDSTART_SUITE);
