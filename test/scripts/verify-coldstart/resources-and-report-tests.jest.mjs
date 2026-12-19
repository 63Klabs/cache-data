/**
 * Unit tests of scripts/lib/verify-coldstart/resources.mjs (with a fake AwsCli) and
 * scripts/lib/verify-coldstart/report.mjs.
 *
 * The fake AwsCli records its calls. No process is started and no AWS or network
 * call is made.
 *
 * Spec: .kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on (Requirements 12.11, 12.12, 12.17, 12.18, 12.21)
 */

import { describe, it, expect } from "@jest/globals";
import fs from "node:fs";
import { URL, fileURLToPath } from "node:url";
import { CONDITIONS } from "../../../scripts/lib/verify-coldstart/conditions.mjs";
import { evaluateC1, evaluateC5 } from "../../../scripts/lib/verify-coldstart/evaluators.mjs";
import { resourceNames } from "../../../scripts/lib/verify-coldstart/options.mjs";
import { fence, rawBlocks, redact, renderReport, setupResultsBlock, summaryRows } from "../../../scripts/lib/verify-coldstart/report.mjs";
import { isAccessDenied, missingAction } from "../../../scripts/lib/verify-coldstart/aws-cli.mjs";
import { BASIC_EXECUTION_POLICY_ARN, cleanupProvisioned, cleanupRun, createFunction, createRole, isRolePropagationError, setEnvironment } from "../../../scripts/lib/verify-coldstart/resources.mjs";
import { passingC1, passingC5 } from "./sample-data.mjs";

const RUN_ID = "3fa9c01b";
const ACCOUNT_ID = "123456789012";
const names = resourceNames(RUN_ID);

/** An AwsCli stand-in. `respond(args)` returns a value or throws. */
function fakeAws(respond) {
	const calls = [];
	const call = async (args) => {
		calls.push(args);
		return respond(args);
	};
	return { calls, run: call, json: call, summary: () => calls.map((args) => args.slice(0, 2).join(" ")) };
}

function awsError(message, stderr = message) {
	const error = new Error(message);
	error.stderr = stderr;
	return error;
}

const notFound = () => awsError("An error occurred (ResourceNotFoundException)");

describe("cleanupRun", () => {
	it("deletes the function, its alias and provisioned concurrency, the log group and the role, in that order, by exact name", async () => {
		const aws = fakeAws((args) => {
			const key = args.slice(0, 2).join(" ");
			if (key === "lambda list-aliases") { return { Aliases: [{ Name: "verify-pc" }] }; }
			return null;
		});
		const outcome = await cleanupRun({ aws, runId: RUN_ID });
		expect(outcome.ok).toBe(true);
		expect(aws.summary()).toEqual([
			"lambda list-aliases", "lambda delete-provisioned-concurrency-config", "lambda delete-alias",
			"lambda delete-function", "logs delete-log-group", "iam detach-role-policy", "iam delete-role"
		]);
		expect(outcome.steps.map((step) => `${step.action}:${step.status}`)).toEqual([
			"delete provisioned concurrency:deleted", "delete alias:deleted", "delete function:deleted",
			"delete log group:deleted", "detach role policy:deleted", "delete role:deleted"
		]);
		expect(aws.calls.find((args) => args[1] === "delete-function")).toEqual(["lambda", "delete-function", "--function-name", names.functionName]);
		expect(aws.calls.find((args) => args[1] === "delete-log-group")).toEqual(["logs", "delete-log-group", "--log-group-name", `/aws/lambda/${names.functionName}`]);
		expect(aws.calls.find((args) => args[1] === "detach-role-policy")).toEqual(["iam", "detach-role-policy", "--role-name", names.role, "--policy-arn", BASIC_EXECUTION_POLICY_ARN]);
		expect(aws.calls.find((args) => args[1] === "delete-role")).toEqual(["iam", "delete-role", "--role-name", names.role]);
	});

	it("never lists or scans for resources, never reads tags, and every call names this run's resources", async () => {
		const aws = fakeAws(() => null);
		await cleanupRun({ aws, runId: RUN_ID });
		const flat = aws.calls.flat();
		expect(aws.summary().filter((key) => /\blist-(functions|roles|log-groups)|describe-log-groups|get-role|get-function|list-tags|list-role-tags|list-attached/.test(key))).toEqual([]);
		expect(flat).not.toContain("--tags");
		expect(flat.filter((arg) => /^coldstart-verify|^\/aws\/lambda\//.test(arg)).every((arg) => arg.endsWith(RUN_ID))).toBe(true);
	});

	it("treats resources that are already gone as absent, exits ok, and stops after one call per resource", async () => {
		const aws = fakeAws((args) => {
			throw args[0] === "iam" ? awsError("An error occurred (NoSuchEntity) when calling the DetachRolePolicy operation: The role with name x cannot be found.") : notFound();
		});
		const outcome = await cleanupRun({ aws, runId: RUN_ID });
		expect(outcome.ok).toBe(true);
		expect(outcome.steps.map((step) => `${step.action}:${step.status}`)).toEqual([
			"delete function:absent", "delete log group:absent", "detach role policy:absent", "delete role:absent"
		]);
		expect(aws.summary()).toEqual(["lambda list-aliases", "lambda delete-function", "logs delete-log-group", "iam detach-role-policy", "iam delete-role"]);
	});

	it("deletes a role that was created but never had the policy attached", async () => {
		const aws = fakeAws((args) => {
			const key = args.slice(0, 2).join(" ");
			if (key === "lambda list-aliases" || key === "lambda delete-function" || key === "logs delete-log-group") { throw notFound(); }
			if (key === "iam detach-role-policy") { throw awsError("x", "An error occurred (NoSuchEntity) when calling the DetachRolePolicy operation: Policy arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole was not found."); }
			return null;
		});
		const outcome = await cleanupRun({ aws, runId: RUN_ID });
		expect(outcome.ok).toBe(true);
		expect(outcome.steps.find((step) => step.action === "delete role").status).toBe("deleted");
		expect(aws.summary()).toContain("iam delete-role");
	});

	it("collects a failed deletion, keeps going, and reports ok false", async () => {
		const aws = fakeAws((args) => {
			const key = args.slice(0, 2).join(" ");
			if (key === "lambda list-aliases") { return { Aliases: [] }; }
			if (key === "lambda delete-function") { throw awsError("denied", "An error occurred (AccessDeniedException)"); }
			return null;
		});
		const outcome = await cleanupRun({ aws, runId: RUN_ID });
		expect(outcome.ok).toBe(false);
		expect(outcome.steps.find((step) => step.status === "failed").action).toBe("delete function");
		expect(aws.summary()).toContain("iam delete-role");
	});

	it("names the missing action of an access-denied deletion", async () => {
		const aws = fakeAws((args) => {
			if (args[1] === "delete-role") { throw awsError("aws iam delete-role --role-name: An error occurred (AccessDenied) when calling the DeleteRole operation: User: arn:aws:sts::123456789012:assumed-role/x/y is not authorized to perform: iam:DeleteRole on resource: arn:aws:iam::123456789012:role/x because no identity-based policy allows the iam:DeleteRole action"); }
			return null;
		});
		const outcome = await cleanupRun({ aws, runId: RUN_ID });
		expect(outcome.ok).toBe(false);
		expect(outcome.steps.find((step) => step.status === "failed")).toMatchObject({ action: "delete role", missingAction: "iam:DeleteRole" });
	});

	it("rejects an invalid run id before any AWS call", async () => {
		const aws = fakeAws(() => null);
		await expect(cleanupRun({ aws, runId: "../x" })).rejects.toThrow("Invalid run id");
		expect(aws.calls).toEqual([]);
	});
});

describe("access-denied errors", () => {
	const denied = "aws iam create-role --role-name: An error occurred (AccessDenied) when calling the CreateRole operation: User: arn:aws:sts::123456789012:assumed-role/AWSReservedSSO_PowerUserAccess_x/me is not authorized to perform: iam:TagRole on resource: arn:aws:iam::123456789012:role/coldstart-verify-3fa9c01b because no identity-based policy allows the iam:TagRole action";
	it("recognizes access denial and reads the action from the message", () => {
		expect(isAccessDenied(awsError(denied))).toBe(true);
		expect(missingAction(awsError(denied))).toBe("iam:TagRole");
		expect(missingAction(awsError("x", "User: y is not authorized to perform: lambda:CreateFunction on resource: z"))).toBe("lambda:CreateFunction");
	});
	it("does not call other errors access denied, and returns null when no action is named", () => {
		expect(isAccessDenied(notFound())).toBe(false);
		expect(missingAction(awsError("An error occurred (AccessDeniedException)"))).toBeNull();
	});
});

describe("cleanupProvisioned", () => {
	it("deletes provisioned concurrency, then the alias, then the version, and tolerates absent ones", async () => {
		const aws = fakeAws((args) => {
			if (args[1] === "delete-alias") { throw notFound(); }
			return null;
		});
		const steps = await cleanupProvisioned({ aws, names, version: "7" });
		expect(aws.summary()).toEqual(["lambda delete-provisioned-concurrency-config", "lambda delete-alias", "lambda delete-function"]);
		expect(aws.calls[2]).toEqual(["lambda", "delete-function", "--function-name", names.functionName, "--qualifier", "7"]);
		expect(steps.map((step) => step.status)).toEqual(["deleted", "absent", "deleted"]);
	});

	it("skips the version when none was published", async () => {
		const aws = fakeAws(() => null);
		await cleanupProvisioned({ aws, names, version: null });
		expect(aws.summary()).toEqual(["lambda delete-provisioned-concurrency-config", "lambda delete-alias"]);
	});
});

describe("createRole, createFunction and setEnvironment", () => {
	it("creates the role with the Lambda trust policy and no tags, and attaches only the basic execution policy", async () => {
		const aws = fakeAws((args) => (args[1] === "create-role" ? { Role: { Arn: "arn:aws:iam::123456789012:role/example" } } : null));
		const arn = await createRole({ aws, names });
		expect(arn).toBe("arn:aws:iam::123456789012:role/example");
		const create = aws.calls[0];
		expect(JSON.parse(create[create.indexOf("--assume-role-policy-document") + 1]).Statement[0].Principal.Service).toBe("lambda.amazonaws.com");
		expect(create).not.toContain("--tags");
		expect(aws.calls[1]).toEqual(["iam", "attach-role-policy", "--role-name", names.role, "--policy-arn", BASIC_EXECUTION_POLICY_ARN]);
		expect(aws.calls).toHaveLength(2);
	});

	it("marks a refused create-role as nothing created, and leaves a failed attach-role-policy as a created role", async () => {
		const refused = fakeAws(() => { throw awsError("aws iam create-role --role-name: An error occurred (AccessDenied) ... is not authorized to perform: iam:CreateRole on resource: r"); });
		await expect(createRole({ aws: refused, names })).rejects.toMatchObject({ nothingCreated: true });
		const attachDenied = fakeAws((args) => {
			if (args[1] === "attach-role-policy") { throw awsError("aws iam attach-role-policy --role-name: An error occurred (AccessDenied) ... is not authorized to perform: iam:AttachRolePolicy on resource: r"); }
			return { Role: { Arn: "arn:aws:iam::123456789012:role/example" } };
		});
		const error = await createRole({ aws: attachDenied, names }).catch((caught) => caught);
		expect(error.nothingCreated).toBeUndefined();
		expect(missingAction(error)).toBe("iam:AttachRolePolicy");
	});

	it("recognizes the role propagation error and no other", () => {
		expect(isRolePropagationError(awsError("x", "InvalidParameterValueException: The role defined for the function cannot be assumed by Lambda."))).toBe(true);
		expect(isRolePropagationError(awsError("AccessDeniedException"))).toBe(false);
	});

	it("retries create-function while the role cannot be assumed, then waits for the function", async () => {
		let attempts = 0;
		const sleeps = [];
		const aws = fakeAws((args) => {
			if (args[1] === "create-function" && ++attempts < 3) {
				throw awsError("x", "The role defined for the function cannot be assumed by Lambda.");
			}
			return null;
		});
		let time = 0;
		await createFunction({ aws, names, roleArn: "arn:aws:iam::123456789012:role/example", zipPath: "/tmp/function.zip", runtime: "nodejs22.x", arch: "arm64", sleep: async (ms) => { sleeps.push(ms); time += ms; }, now: () => time });
		expect(attempts).toBe(3);
		expect(sleeps).toEqual([5000, 5000]);
		const create = aws.calls[0];
		expect(create).toEqual(expect.arrayContaining(["--runtime", "nodejs22.x", "--architectures", "arm64", "--zip-file", "fileb:///tmp/function.zip", "--memory-size", "512", "--timeout", "30"]));
		expect(create).not.toContain("--tags");
		expect(aws.calls[aws.calls.length - 1].slice(0, 3)).toEqual(["lambda", "wait", "function-active"]);
	});

	it("does not retry another create-function error", async () => {
		let attempts = 0;
		const aws = fakeAws(() => { attempts++; throw awsError("x", "AccessDeniedException"); });
		await expect(createFunction({ aws, names, roleArn: "r", zipPath: "/z", runtime: "nodejs22.x", arch: "x86_64", sleep: async () => {}, now: () => 0 })).rejects.toThrow("x");
		expect(attempts).toBe(1);
	});

	it("replaces all environment variables in one call, then waits for the update", async () => {
		const aws = fakeAws(() => null);
		await setEnvironment({ aws, functionName: names.functionName, variables: { VERIFY_RUN: "c1" } });
		expect(aws.calls[0]).toEqual(["lambda", "update-function-configuration", "--function-name", names.functionName, "--environment", JSON.stringify({ Variables: { VERIFY_RUN: "c1" } })]);
		expect(aws.calls[1].slice(0, 3)).toEqual(["lambda", "wait", "function-updated"]);
	});
});

describe("report helpers", () => {
	it("replaces the account id everywhere and leaves other text alone", () => {
		expect(redact(`arn:aws:iam::${ACCOUNT_ID}:role/x and ${ACCOUNT_ID}`, ACCOUNT_ID)).toBe("arn:aws:iam::<account-id>:role/x and <account-id>");
		expect(redact("no id here", ACCOUNT_ID)).toBe("no id here");
		expect(redact("keep 123456789012", null)).toBe("keep 123456789012");
	});

	it("uses a longer fence when the text holds a fence", () => {
		expect(fence("a")).toBe("```text\na\n```");
		expect(fence("x\n```\ny")).toMatch(/^````text\n/);
	});

	it("formats the Setup results values with the labels of VERIFICATION.md", () => {
		const block = setupResultsBlock({ commit: "a63cee3", treeStatus: "", markWarmCount: 0, lambdaInitCount: 4, npmLs: "x@1\n", functionName: names.functionName, region: "us-east-1", runtime: "nodejs22.x", arch: "x86_64" });
		expect(block).toContain("Commit (git rev-parse --short HEAD): a63cee3");
		expect(block).toContain("clean");
		expect(block).toContain("markWarm count (expected 0): 0");
		expect(block).toContain("lambda-init count (expected 1 or more): 4");
	});

	it("returns the raw blocks of each condition in the order of its results block", () => {
		expect(rawBlocks("C1", passingC1()).map((block) => block.label.split(" ")[0])).toEqual(["Responses", "Log", "Query", "Query"]);
		expect(rawBlocks("C3", { responses: [], streams: [], queries: {}, metrics: {} })).toHaveLength(5);
		expect(rawBlocks("C6", { responses: [], streams: [], queries: {}, version: "4" })[0].text).toBe("4");
	});
});

describe("summary rows", () => {
	const model = {
		runId: RUN_ID,
		finishedAt: "2026-12-18T10:30:00.000Z",
		withC6: false,
		conditions: { C1: { result: evaluateC1(passingC1()) }, C5: { result: evaluateC5({ responses: [], streams: [], queries: {} }) } }
	};

	it("marks Pass, Fail, Not run and Skipped", () => {
		const rows = summaryRows(model);
		expect(rows).toHaveLength(6);
		expect(rows[0]).toContain("| Pass (script run 3fa9c01b, 2026-12-18) |");
		expect(rows[4]).toContain("| Fail (script run 3fa9c01b, 2026-12-18) |");
		expect(rows[1]).toMatch(/\| Not run \|$/);
		expect(rows[5]).toMatch(/\| Skipped \(--with-c6 not given\) \|$/);
	});

	it("has the same first three cells as the Summary of results table in VERIFICATION.md", () => {
		const path = fileURLToPath(new URL("../../../.kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on/VERIFICATION.md", import.meta.url));
		const table = fs.readFileSync(path, "utf8").split("\n").filter((line) => line.startsWith("| [C"));
		expect(table).toHaveLength(CONDITIONS.length);
		const firstCells = (line) => line.split("|").slice(1, 4).map((cell) => cell.trim());
		expect(summaryRows({ ...model, conditions: {} }).map(firstCells)).toEqual(table.map(firstCells));
	});
});

describe("renderReport", () => {
	it("holds the verdict, the summary rows, the setup values, the raw outputs and the cleanup, without the account id", () => {
		const text = renderReport({
			runId: RUN_ID,
			startedAt: "2026-12-18T10:00:00.000Z",
			finishedAt: "2026-12-18T10:30:00.000Z",
			region: "us-east-1",
			runtime: "nodejs22.x",
			arch: "x86_64",
			accountId: ACCOUNT_ID,
			withC6: false,
			exitCode: 1,
			setup: { commit: "a63cee3", treeStatus: "", markWarmCount: 0, lambdaInitCount: 4, npmLs: `arn:aws:iam::${ACCOUNT_ID}:x`, functionName: names.functionName },
			conditions: {
				C1: { startTime: "2026-12-18T10:01:00.000Z", result: evaluateC1(passingC1()), raw: rawBlocks("C1", passingC1()) },
				C5: { startTime: "2026-12-18T10:20:00.000Z", result: evaluateC5({ ...passingC5(), queries: { D: [{ "@logStream": "s" }], R: [{ reports: "2" }] } }), raw: rawBlocks("C5", passingC5()) }
			},
			cleanup: { ok: false, steps: [{ action: "delete role", target: names.role, status: "failed", detail: `denied for ${ACCOUNT_ID}` }] },
			fatalError: null
		});
		expect(text).toContain("# ColdStart live-function verification: FAIL");
		expect(text).toContain("## Summary rows");
		expect(text).toContain("## Setup results");
		expect(text).toContain("## C1. Metrics on, handler uses no cache-data operation");
		expect(text).toContain("| no-emf | Fail |");
		expect(text).toContain("Query A output:");
		expect(text).toContain(`--cleanup ${RUN_ID}`);
		expect(text).toContain("Not run (`--with-c6` was not given).");
		expect(text).not.toContain(ACCOUNT_ID);
		expect(text).toContain("<account-id>");
	});
});
