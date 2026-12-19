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

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { AwsCli, isAccessDenied, missingAction } from "./lib/verify-coldstart/aws-cli.mjs";
import { buildPackage } from "./lib/verify-coldstart/build.mjs";
import { selectConditions } from "./lib/verify-coldstart/conditions.mjs";
import { exitCodeFor, makeResult } from "./lib/verify-coldstart/evaluators.mjs";
import { USAGE, generateRunId, parseArgs, resourceNames } from "./lib/verify-coldstart/options.mjs";
import { renderCleanupPlan, renderPlan } from "./lib/verify-coldstart/plan.mjs";
import { runProgram } from "./lib/verify-coldstart/process-runner.mjs";
import { redact, renderReport, summaryRows } from "./lib/verify-coldstart/report.mjs";
import { cleanupRun, createFunction, createRole } from "./lib/verify-coldstart/resources.mjs";
import { runCondition } from "./lib/verify-coldstart/runner.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIN_NODE_MAJOR = 20;

function log(message) {
	console.log(`[${new Date().toISOString().slice(11, 19)}] ${message}`);
}

function fail(message, code = 2) {
	console.error(`Error: ${message}`);
	process.exit(code);
}

/**
 * Ask the user to type "yes".
 *
 * @param {string} question - Prompt text
 * @returns {Promise<boolean|null>} True for "yes", false for anything else, null when there is no terminal
 */
async function confirm(question) {
	if (!process.stdin.isTTY) {
		return null;
	}
	const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
	try {
		const answer = await rl.question(question);
		return answer.trim().toLowerCase() === "yes";
	} finally {
		rl.close();
	}
}

async function preflight(options, needsNpm) {
	const major = Number(process.versions.node.split(".")[0]);
	if (major < MIN_NODE_MAJOR) {
		fail(`Node.js ${MIN_NODE_MAJOR} or later is required (found ${process.versions.node})`);
	}
	try {
		const { stdout, stderr } = await runProgram("aws", ["--version"], { timeoutMs: 20000 });
		if (!/aws-cli\/2\./.test(`${stdout} ${stderr}`)) {
			fail("AWS CLI v2 is required (aws --version did not report version 2)");
		}
	} catch {
		fail("AWS CLI v2 is required and was not found on PATH");
	}
	if (needsNpm) {
		try {
			await runProgram("npm", ["--version"], { timeoutMs: 20000 });
		} catch {
			fail("npm was not found on PATH");
		}
	}
	return options;
}

async function resolveRegion(options, regionFromEnv) {
	if (options.region) {
		return options.region;
	}
	if (regionFromEnv) {
		return regionFromEnv;
	}
	try {
		const args = ["configure", "get", "region", ...(options.profile ? ["--profile", options.profile] : [])];
		const { stdout } = await runProgram("aws", args, { timeoutMs: 20000 });
		return stdout.trim() || null;
	} catch {
		return null;
	}
}

// >! The report directory must be ignored by Git when it is inside the repository, so a report is never committed by accident
async function assertOutputIgnored(outDir, runId) {
	const relative = path.relative(REPO_ROOT, outDir);
	if (relative.startsWith("..") || path.isAbsolute(relative)) {
		return;
	}
	try {
		await runProgram("git", ["check-ignore", "-q", "--", path.join(relative, runId, "report.md")], { cwd: REPO_ROOT, timeoutMs: 20000 });
	} catch (error) {
		if (error.code === 1) {
			fail(`The report directory ${outDir} is inside the repository and not ignored by Git. Use --out with a path outside the repository, or add it to .gitignore`);
		}
	}
}

async function printPlanAndConfirm(planText, options, prompt) {
	console.log(planText);
	if (options.yes) {
		return;
	}
	const answer = await confirm(prompt);
	if (answer === null) {
		fail("No terminal to ask for confirmation. Pass --yes to proceed");
	}
	if (!answer) {
		fail("Not confirmed. Nothing was created");
	}
}

/** The command that deletes the resources of a run by name. */
function cleanupCommand({ runId, region, profile }) {
	return `node scripts/verify-coldstart.mjs --cleanup ${runId} --region ${region}${profile ? ` --profile ${profile}` : ""}`;
}

/** Names the permissions that an access-denied failure was missing, so the user can ask for them. */
function printMissingPermissions(actions) {
	if (actions.length > 0) {
		console.error(`Access denied. The credentials lack: ${actions.join(", ")}. Add them to the permissions of the credentials and run again.`);
	}
}

function missingActionsOf(steps) {
	return steps.filter((step) => step.status === "failed" && step.missingAction).map((step) => step.missingAction);
}

async function runCleanupMode(options, aws, identity, region) {
	await printPlanAndConfirm(renderCleanupPlan({ runId: options.cleanup, region, identity: { account: identity.Account, arn: identity.Arn } }), options, "Type yes to delete these resources: ");
	const outcome = await cleanupRun({ aws, runId: options.cleanup });
	for (const step of outcome.steps) {
		console.log(`  ${step.status}: ${step.action} ${step.target}${step.detail ? ` (${step.detail})` : ""}`);
	}
	if (!outcome.ok) {
		printMissingPermissions([...new Set(missingActionsOf(outcome.steps))]);
		console.error(`Some deletions failed. Run the same command again, or delete the resources named ${resourceNames(options.cleanup).functionName} in the console.`);
		return 4;
	}
	console.log("Cleanup finished.");
	return 0;
}

async function main() {
	const parsed = parseArgs(process.argv.slice(2), process.env);
	if (!parsed.ok) {
		console.error(`Error: ${parsed.error}\n\n${USAGE}`);
		return 2;
	}
	const { options, regionFromEnv } = parsed;
	if (options.help) {
		console.log(USAGE);
		return 0;
	}

	const runId = options.cleanup ?? generateRunId();
	const outDir = path.resolve(options.out);
	const reportPath = path.join(outDir, runId, "report.md");

	if (options.dryRun) {
		const region = options.region ?? regionFromEnv;
		console.log(options.cleanup
			? renderCleanupPlan({ runId, region, identity: null })
			: renderPlan({ options, runId, region, identity: null, reportPath: path.relative(process.cwd(), reportPath) || reportPath }));
		console.log("Dry run: no AWS call, no network call and no file change was made.");
		return 0;
	}

	await preflight(options, options.cleanup === null);
	const region = await resolveRegion(options, regionFromEnv);
	if (!region) {
		fail("The Region could not be determined. Pass --region, or set AWS_REGION or a Region in the AWS CLI profile");
	}
	const aws = new AwsCli({ region, profile: options.profile });
	let identity;
	try {
		identity = await aws.json(["sts", "get-caller-identity"], { timeoutMs: 30000 });
	} catch (error) {
		fail(`The AWS account could not be identified (aws sts get-caller-identity failed): ${String(error.message).split("\n")[0]}`);
	}
	if (!identity?.Account) {
		fail("The AWS account could not be identified");
	}

	if (options.cleanup) {
		return runCleanupMode(options, aws, identity, region);
	}

	await assertOutputIgnored(outDir, runId);
	await printPlanAndConfirm(
		renderPlan({ options, runId, region, identity: { account: identity.Account, arn: identity.Arn }, reportPath }),
		options,
		`Create these resources in account ${identity.Account}, Region ${region}? Type yes to continue: `
	);

	return runVerification({ options, runId, region, aws, identity, reportPath });
}

async function runVerification({ options, runId, region, aws, identity, reportPath }) {
	const names = resourceNames(runId);
	const run = {
		startedAt: new Date().toISOString(),
		created: false,
		interrupted: null,
		fatalError: null,
		missingActions: new Set(),
		setup: null,
		conditions: {},
		cleanup: null,
		tmpDir: null,
		finalizing: null
	};
	const state = { lastInvokeAtMs: 0, runStartMs: Date.now() };

	/** Delete what was created, remove temporary files, write the report, and choose the exit code. Runs once. */
	const finalize = () => {
		run.finalizing ??= (async () => {
			if (run.created) {
				log(`Deleting the resources of run ${runId}`);
				try {
					run.cleanup = await cleanupRun({ aws, runId });
				} catch (error) {
					run.cleanup = { ok: false, steps: [{ action: "cleanup", target: runId, status: "failed", detail: String(error?.message ?? error).split("\n")[0] }] };
				}
			}
			if (run.tmpDir) {
				await fs.rm(run.tmpDir, { recursive: true, force: true });
			}
			const results = Object.fromEntries(Object.entries(run.conditions).map(([id, entry]) => [id, entry.result]));
			let exitCode = run.fatalError ? 3 : exitCodeFor(results, options);
			if (run.interrupted && !run.fatalError) {
				exitCode = run.interrupted === "SIGINT" ? 130 : 143;
			}
			if (run.cleanup && !run.cleanup.ok) {
				exitCode = 4;
			}
			const model = {
				runId,
				startedAt: run.startedAt,
				finishedAt: new Date().toISOString(),
				region,
				runtime: options.runtime,
				arch: options.arch,
				accountId: identity.Account,
				withC6: options.withC6,
				exitCode,
				setup: run.setup,
				conditions: run.conditions,
				cleanup: run.cleanup,
				fatalError: run.fatalError ?? (run.interrupted ? `interrupted by ${run.interrupted}` : null)
			};
			try {
				await fs.mkdir(path.dirname(reportPath), { recursive: true });
				await fs.writeFile(reportPath, renderReport(model));
				await fs.writeFile(path.join(path.dirname(reportPath), "report.json"), redact(JSON.stringify(model, null, 2), identity.Account));
				console.log(`\nReport: ${reportPath}`);
			} catch (error) {
				console.error(`The report could not be written: ${error.message}`);
			}
			console.log(`\n${summaryRows(model).join("\n")}\n`);
			for (const action of missingActionsOf(run.cleanup?.steps ?? [])) {
				run.missingActions.add(action);
			}
			printMissingPermissions([...run.missingActions]);
			if (run.cleanup && !run.cleanup.ok) {
				console.error(`Some resources were not deleted. Run: ${cleanupCommand({ runId, region, profile: options.profile })}`);
			} else if (run.missingActions.size > 0) {
				console.error(`${run.created ? `The resources of run ${runId} were deleted.` : `Run ${runId} created nothing that needs deleting.`} To check for leftovers, run: ${cleanupCommand({ runId, region, profile: options.profile })}`);
			}
			console.log(exitCode === 0 ? "All required checks passed." : `Finished with exit code ${exitCode}.`);
			return exitCode;
		})();
		return run.finalizing;
	};

	const onSignal = (signal) => {
		if (run.interrupted) {
			console.error("Cleanup is running. Please wait.");
			return;
		}
		run.interrupted = signal;
		console.error(`\n${signal} received. Deleting the resources of run ${runId}, then exiting.`);
		finalize().then((code) => process.exit(code), () => process.exit(4));
	};
	process.on("SIGINT", onSignal);
	process.on("SIGTERM", onSignal);

	try {
		run.tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "coldstart-verify-"));
		const build = await buildPackage({ repoRoot: REPO_ROOT, workDir: run.tmpDir, log });
		run.setup = {
			commit: build.commit,
			treeStatus: build.treeStatus,
			markWarmCount: build.markWarmCount,
			lambdaInitCount: build.lambdaInitCount,
			npmLs: build.npmLs,
			functionName: names.functionName
		};

		// The resources may exist after a failed call, so cleanup runs from here on
		run.created = true;
		log(`Creating IAM role ${names.role}`);
		let roleArn;
		try {
			roleArn = await createRole({ aws, names });
		} catch (error) {
			// IAM refused create-role, so there is nothing to delete and cleanup would only make more calls that can be refused
			if (error?.nothingCreated) {
				run.created = false;
			}
			throw error;
		}
		log(`Creating function ${names.functionName} (${options.runtime}, ${options.arch})`);
		await createFunction({ aws, names, roleArn, zipPath: build.zipPath, runtime: options.runtime, arch: options.arch });

		const ctx = { aws, names, tmpDir: run.tmpDir, log, isInterrupted: () => run.interrupted !== null, state };
		for (const definition of selectConditions(options)) {
			if (run.interrupted) {
				break;
			}
			try {
				const outcome = await runCondition(ctx, definition);
				run.conditions[definition.id] = { startTime: outcome.startTime, result: outcome.result, raw: outcome.raw };
			} catch (error) {
				const message = String(error?.message ?? error).split("\n")[0];
				log(`${definition.id}: stopped on an error: ${message}`);
				if (isAccessDenied(error)) {
					run.missingActions.add(missingAction(error) ?? "an unknown action (see the message above)");
				}
				run.conditions[definition.id] = {
					startTime: new Date().toISOString(),
					error: message,
					result: makeResult(definition.id, [{ id: "run", pass: false, detail: message }])
				};
			}
		}
	} catch (error) {
		// The report holds the first line. The console shows the whole message, which can hold program output
		const fullMessage = String(error?.message ?? error);
		run.fatalError = fullMessage.split("\n")[0];
		if (isAccessDenied(error)) {
			run.missingActions.add(missingAction(error) ?? "an unknown action (see the message above)");
		}
		console.error(`Error: ${fullMessage}`);
	}
	return finalize();
}

main().then(
	(code) => {
		process.exitCode = code;
	},
	(error) => {
		console.error(`Unexpected error: ${error?.stack ?? error}`);
		process.exitCode = 3;
	}
);
