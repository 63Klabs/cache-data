/**
 * The command-line flow shared by the live-verification scripts: options, preflight,
 * Region, identity gate, plan, confirmation, build, create, conditions, cleanup, signals,
 * report and exit code.
 *
 * Everything that differs between scripts comes from the `LiveSuite` that the script
 * passes (see `suite.mjs`). The flow, its output and its exit codes are those of the
 * ColdStart script before the move to this module.
 *
 * Exit codes: 0 all required checks passed, 1 a check failed, 2 refused to start
 * (nothing created), 3 the run stopped on an error, 4 a deletion failed,
 * 130 and 143 after SIGINT and SIGTERM.
 *
 * @module scripts/lib/verify-live/cli
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { AwsCli, isAccessDenied, missingAction } from "./aws-cli.mjs";
import { buildPackage } from "./build.mjs";
import { generateRunId } from "./options.mjs";
import { runProgram } from "./process-runner.mjs";
import { accountIdLeaks, redact } from "./report.mjs";
import { cleanupRun, createFunction, createRole } from "./resources.mjs";
import { runCondition } from "./runner.mjs";
import { assertSuite } from "./suite.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const MIN_NODE_MAJOR = 20;

/** Text of the report.md that replaces a report whose redaction failed (`failOnAccountIdInReport`). */
const REDACTION_FAILED_TEXT = "The report was not written: the AWS account id was still present after redaction.\n";

/**
 * Ask the user to type "yes".
 *
 * @param {string} question - Prompt text
 * @returns {Promise<boolean|null>} True for "yes", false for anything else, null when there is no terminal
 */
async function defaultConfirm(question) {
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

/**
 * Thrown to end the run with a message and an exit code before anything is created.
 *
 * @private
 */
class CliExit extends Error {
	constructor(message, code) {
		super(message);
		this.exitCode = code;
	}
}

/**
 * End the run with an error message.
 *
 * @param {string} message - Text printed after `Error: `
 * @param {number} [code=2] - Exit code
 * @throws {CliExit} Always
 */
function fail(message, code = 2) {
	throw new CliExit(message, code);
}

/** Names the permissions that an access-denied failure was missing, so the user can ask for them. */
function printMissingPermissions(actions, printError) {
	if (actions.length > 0) {
		printError(`Access denied. The credentials lack: ${actions.join(", ")}. Add them to the permissions of the credentials and run again.`);
	}
}

function missingActionsOf(steps) {
	return steps.filter((step) => step.status === "failed" && step.missingAction).map((step) => step.missingAction);
}

/**
 * Run a live verification from the command line.
 *
 * `deps` defaults to the real implementations. A unit test passes dependencies that throw
 * when used, to prove that `--dry-run` and `--help` make no call.
 *
 * @param {import("./suite.mjs").LiveSuite} suite - What the script verifies
 * @param {Object} [params] - Parameters
 * @param {string[]} [params.argv] - Arguments after the script name. Default: `process.argv.slice(2)`
 * @param {Object<string, string|undefined>} [params.env] - Environment. Default: `process.env`
 * @param {Object} [params.deps] - Replaceable dependencies
 * @param {typeof runProgram} [params.deps.runProgram] - Runs a program with an argument array
 * @param {typeof AwsCli} [params.deps.AwsCli] - AWS CLI caller class
 * @param {typeof fs} [params.deps.fs] - `node:fs/promises`
 * @param {(text: string) => void} [params.deps.print] - Standard output. Default: `console.log`
 * @param {(text: string) => void} [params.deps.printError] - Standard error. Default: `console.error`
 * @param {() => number} [params.deps.now] - Clock in milliseconds. Default: `Date.now`
 * @param {(question: string) => Promise<boolean|null>} [params.deps.confirm] - Asks for "yes". Returns null when there is no terminal
 * @returns {Promise<number>} The exit code. The caller sets `process.exitCode`
 * @throws {Error} When the suite is incomplete (from `assertSuite()`), before anything runs
 * @example
 * process.exitCode = await runLiveVerification(COLDSTART_SUITE);
 */
export async function runLiveVerification(suite, { argv = process.argv.slice(2), env = process.env, deps = {} } = {}) {
	assertSuite(suite);
	const d = {
		runProgram,
		AwsCli,
		fs,
		print: (text) => console.log(text),
		printError: (text) => console.error(text),
		now: () => Date.now(),
		confirm: defaultConfirm,
		...deps
	};
	try {
		return await main(suite, argv, env, d);
	} catch (error) {
		if (error instanceof CliExit) {
			d.printError(`Error: ${error.message}`);
			return error.exitCode;
		}
		d.printError(`Unexpected error: ${error?.stack ?? error}`);
		return 3;
	}
}

function makeLog(d) {
	return (message) => d.print(`[${new Date(d.now()).toISOString().slice(11, 19)}] ${message}`);
}

async function preflight(d, needsNpm) {
	const major = Number(process.versions.node.split(".")[0]);
	if (major < MIN_NODE_MAJOR) {
		fail(`Node.js ${MIN_NODE_MAJOR} or later is required (found ${process.versions.node})`);
	}
	try {
		const { stdout, stderr } = await d.runProgram("aws", ["--version"], { timeoutMs: 20000 });
		if (!/aws-cli\/2\./.test(`${stdout} ${stderr}`)) {
			fail("AWS CLI v2 is required (aws --version did not report version 2)");
		}
	} catch (error) {
		if (error instanceof CliExit) {
			throw error;
		}
		fail("AWS CLI v2 is required and was not found on PATH");
	}
	if (needsNpm) {
		try {
			await d.runProgram("npm", ["--version"], { timeoutMs: 20000 });
		} catch {
			fail("npm was not found on PATH");
		}
	}
}

async function resolveRegion(d, options, regionFromEnv) {
	if (options.region) {
		return options.region;
	}
	if (regionFromEnv) {
		return regionFromEnv;
	}
	try {
		const args = ["configure", "get", "region", ...(options.profile ? ["--profile", options.profile] : [])];
		const { stdout } = await d.runProgram("aws", args, { timeoutMs: 20000 });
		return stdout.trim() || null;
	} catch {
		return null;
	}
}

// >! The report directory must be ignored by Git when it is inside the repository, so a report is never committed by accident
async function assertOutputIgnored(d, outDir, runId) {
	const relative = path.relative(REPO_ROOT, outDir);
	if (relative.startsWith("..") || path.isAbsolute(relative)) {
		return;
	}
	try {
		// >! git is run with an argument array, so the path is never interpreted by a shell
		await d.runProgram("git", ["check-ignore", "-q", "--", path.join(relative, runId, "report.md")], { cwd: REPO_ROOT, timeoutMs: 20000 });
	} catch (error) {
		if (error.code === 1) {
			fail(`The report directory ${outDir} is inside the repository and not ignored by Git. Use --out with a path outside the repository, or add it to .gitignore`);
		}
	}
}

async function printPlanAndConfirm(d, planText, options, prompt) {
	d.print(planText);
	if (options.yes) {
		return;
	}
	const answer = await d.confirm(prompt);
	if (answer === null) {
		fail("No terminal to ask for confirmation. Pass --yes to proceed");
	}
	if (!answer) {
		fail("Not confirmed. Nothing was created");
	}
}

/** The command that deletes the resources of a run by name. */
function cleanupCommand(suite, { runId, region, profile }) {
	return `node ${suite.scriptPath} --cleanup ${runId} --region ${region}${profile ? ` --profile ${profile}` : ""}`;
}

async function runCleanupMode(suite, d, options, aws, identity, region) {
	await printPlanAndConfirm(
		d,
		suite.renderCleanupPlan({ runId: options.cleanup, region, identity: { account: identity.Account, arn: identity.Arn } }),
		options,
		"Type yes to delete these resources: "
	);
	const names = suite.resourceNames(options.cleanup);
	const outcome = await cleanupRun({ aws, names, listAliases: suite.listAliases, extraPolicyArns: suite.extraPolicyArns ?? [] });
	for (const step of outcome.steps) {
		d.print(`  ${step.status}: ${step.action} ${step.target}${step.detail ? ` (${step.detail})` : ""}`);
	}
	if (!outcome.ok) {
		printMissingPermissions([...new Set(missingActionsOf(outcome.steps))], d.printError);
		d.printError(`Some deletions failed. Run the same command again, or delete the resources named ${names.functionName} in the console.`);
		return 4;
	}
	d.print("Cleanup finished.");
	return 0;
}

async function main(suite, argv, env, d) {
	const parsed = suite.parseArgs(argv, env);
	if (!parsed.ok) {
		d.printError(`Error: ${parsed.error}\n\n${suite.usage}`);
		return 2;
	}
	const { options, regionFromEnv } = parsed;
	if (options.help) {
		d.print(suite.usage);
		return 0;
	}

	const runId = options.cleanup ?? generateRunId();
	const outDir = path.resolve(options.out);
	const reportPath = path.join(outDir, runId, "report.md");

	if (options.dryRun) {
		const region = options.region ?? regionFromEnv;
		d.print(options.cleanup
			? suite.renderCleanupPlan({ runId, region, identity: null })
			: suite.renderPlan({ options, runId, region, identity: null, reportPath: path.relative(process.cwd(), reportPath) || reportPath }));
		d.print("Dry run: no AWS call, no network call and no file change was made.");
		return 0;
	}

	await preflight(d, options.cleanup === null);
	const region = await resolveRegion(d, options, regionFromEnv);
	if (!region) {
		fail("The Region could not be determined. Pass --region, or set AWS_REGION or a Region in the AWS CLI profile");
	}
	const aws = new d.AwsCli({ region, profile: options.profile });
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
		return runCleanupMode(suite, d, options, aws, identity, region);
	}

	await assertOutputIgnored(d, outDir, runId);
	await printPlanAndConfirm(
		d,
		suite.renderPlan({ options, runId, region, identity: { account: identity.Account, arn: identity.Arn }, reportPath }),
		options,
		`Create these resources in account ${identity.Account}, Region ${region}? Type yes to continue: `
	);

	return runVerification(suite, d, { options, runId, region, aws, identity, reportPath });
}

async function runVerification(suite, d, { options, runId, region, aws, identity, reportPath }) {
	const log = makeLog(d);
	const names = suite.resourceNames(runId);
	const run = {
		startedAt: new Date(d.now()).toISOString(),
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
	const state = { lastInvokeAtMs: 0, runStartMs: d.now() };

	/** Delete what was created, remove temporary files, write the report, and choose the exit code. Runs once. */
	const finalize = () => {
		run.finalizing ??= (async () => {
			if (run.created) {
				log(`Deleting the resources of run ${runId}`);
				try {
					run.cleanup = await cleanupRun({ aws, names, listAliases: suite.listAliases, extraPolicyArns: suite.extraPolicyArns ?? [] });
				} catch (error) {
					run.cleanup = { ok: false, steps: [{ action: "cleanup", target: runId, status: "failed", detail: String(error?.message ?? error).split("\n")[0] }] };
				}
			}
			if (run.tmpDir) {
				await d.fs.rm(run.tmpDir, { recursive: true, force: true });
			}
			const results = Object.fromEntries(Object.entries(run.conditions).map(([id, entry]) => [id, entry.result]));
			let exitCode = run.fatalError ? 3 : suite.exitCodeFor(results, options);
			if (run.interrupted && !run.fatalError) {
				exitCode = run.interrupted === "SIGINT" ? 130 : 143;
			}
			if (run.cleanup && !run.cleanup.ok) {
				exitCode = 4;
			}
			const model = {
				runId,
				startedAt: run.startedAt,
				finishedAt: new Date(d.now()).toISOString(),
				region,
				runtime: options.runtime,
				arch: options.arch,
				accountId: identity.Account,
				...suite.reportExtras(options),
				exitCode,
				setup: run.setup,
				conditions: run.conditions,
				cleanup: run.cleanup,
				fatalError: run.fatalError ?? (run.interrupted ? `interrupted by ${run.interrupted}` : null)
			};
			try {
				await d.fs.mkdir(path.dirname(reportPath), { recursive: true });
				const markdown = suite.renderReport(model);
				const json = redact(JSON.stringify(model, null, 2), identity.Account);
				// >! Some suites refuse to write a report that still holds the account id after redaction
				if (suite.failOnAccountIdInReport && accountIdLeaks([markdown, json], identity.Account)) {
					await d.fs.writeFile(reportPath, REDACTION_FAILED_TEXT);
					d.printError(REDACTION_FAILED_TEXT.trim());
					if (model.exitCode === 0) {
						model.exitCode = 1;
						exitCode = 1;
					}
				} else {
					await d.fs.writeFile(reportPath, markdown);
					await d.fs.writeFile(path.join(path.dirname(reportPath), "report.json"), json);
					d.print(`\nReport: ${reportPath}`);
				}
			} catch (error) {
				d.printError(`The report could not be written: ${error.message}`);
			}
			d.print(`\n${suite.summaryRows(model).join("\n")}\n`);
			for (const action of missingActionsOf(run.cleanup?.steps ?? [])) {
				run.missingActions.add(action);
			}
			printMissingPermissions([...run.missingActions], d.printError);
			if (run.cleanup && !run.cleanup.ok) {
				d.printError(`Some resources were not deleted. Run: ${cleanupCommand(suite, { runId, region, profile: options.profile })}`);
			} else if (run.missingActions.size > 0) {
				d.printError(`${run.created ? `The resources of run ${runId} were deleted.` : `Run ${runId} created nothing that needs deleting.`} To check for leftovers, run: ${cleanupCommand(suite, { runId, region, profile: options.profile })}`);
			}
			d.print(exitCode === 0 ? "All required checks passed." : `Finished with exit code ${exitCode}.`);
			return exitCode;
		})();
		return run.finalizing;
	};

	const onSignal = (signal) => {
		if (run.interrupted) {
			d.printError("Cleanup is running. Please wait.");
			return;
		}
		run.interrupted = signal;
		d.printError(`\n${signal} received. Deleting the resources of run ${runId}, then exiting.`);
		finalize().then((code) => process.exit(code), () => process.exit(4));
	};
	process.on("SIGINT", onSignal);
	process.on("SIGTERM", onSignal);

	try {
		try {
			run.tmpDir = await d.fs.mkdtemp(path.join(os.tmpdir(), suite.tmpPrefix));
			const build = await buildPackage({ repoRoot: REPO_ROOT, workDir: run.tmpDir, log, build: suite.build });
			run.setup = suite.setupFromBuild(build, names);

			// The resources may exist after a failed call, so cleanup runs from here on
			run.created = true;
			log(`Creating IAM role ${names.role}`);
			let roleArn;
			try {
				roleArn = await createRole({ aws, names, description: suite.descriptions.role, extraPolicyArns: suite.extraPolicyArns ?? [] });
			} catch (error) {
				// IAM refused create-role, so there is nothing to delete and cleanup would only make more calls that can be refused
				if (error?.nothingCreated) {
					run.created = false;
				}
				throw error;
			}
			log(`Creating function ${names.functionName} (${options.runtime}, ${options.arch})`);
			await createFunction({ aws, names, roleArn, zipPath: build.zipPath, runtime: options.runtime, arch: options.arch, description: suite.descriptions.function, tracingMode: suite.tracingMode ?? "PassThrough" });

			const ctx = { aws, names, runId, tmpDir: run.tmpDir, log, isInterrupted: () => run.interrupted !== null, state };
			for (const definition of suite.selectConditions(options)) {
				if (run.interrupted) {
					break;
				}
				try {
					const outcome = await runCondition(ctx, definition, suite);
					run.conditions[definition.id] = { startTime: outcome.startTime, result: outcome.result, raw: outcome.raw };
				} catch (error) {
					const message = String(error?.message ?? error).split("\n")[0];
					log(`${definition.id}: stopped on an error: ${message}`);
					if (isAccessDenied(error)) {
						run.missingActions.add(missingAction(error) ?? "an unknown action (see the message above)");
					}
					run.conditions[definition.id] = {
						startTime: new Date(d.now()).toISOString(),
						error: message,
						result: suite.makeResult(definition.id, [{ id: "run", pass: false, detail: message }])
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
			d.printError(`Error: ${fullMessage}`);
		}
		return await finalize();
	} finally {
		process.off("SIGINT", onSignal);
		process.off("SIGTERM", onSignal);
	}
}
