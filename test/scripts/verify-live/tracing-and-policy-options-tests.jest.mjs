/**
 * Unit tests of the optional suite settings of the shared live-verification library:
 * `tracingMode`, `extraPolicyArns` and `build.versionPackage`.
 *
 * Each setting is opt-in. A suite that does not set it gets the arguments and the cleanup
 * steps of the Baseline, which the coldstart and batching tests already pin. These tests show
 * what changes when a suite sets it.
 *
 * No process is started and no AWS or network call is made: every AWS CLI call goes to a fake.
 *
 * Spec: .kiro/specs/1-4-2-powertools-tracer-concurrent-cache-and-endpoint (task 10)
 */
import { describe, it, expect } from "@jest/globals";
import { runLiveVerification } from "../../../scripts/lib/verify-live/cli.mjs";
import { renderCleanupPlan } from "../../../scripts/lib/verify-live/plan.mjs";
import {
	BASIC_EXECUTION_POLICY_ARN,
	MANAGED_POLICY_ARN_PATTERN,
	TRACING_MODES,
	XRAY_WRITE_POLICY_ARN,
	cleanupRun,
	createFunction,
	createRole,
	isRolePropagationError
} from "../../../scripts/lib/verify-live/resources.mjs";
import { assertSuite } from "../../../scripts/lib/verify-live/suite.mjs";
import { BATCHING_SUITE } from "../../../scripts/lib/verify-metrics-batching/suite.mjs";
import { TRACER_SUITE } from "../../../scripts/lib/verify-tracer-concurrency/suite.mjs";

const ACCOUNT_ID = "123456789012";
const RUN_ID = "3fa9c01b";
const names = { role: `cachedata-verify-example-${RUN_ID}`, functionName: `cachedata-verify-example-${RUN_ID}`, logGroup: `/aws/lambda/cachedata-verify-example-${RUN_ID}` };

function fakeAws(respond = () => null) {
	const calls = [];
	const call = async (args) => {
		calls.push(args);
		return respond(args);
	};
	return { calls, run: call, json: call };
}

describe("constants", () => {
	it("names the X-Ray write policy as an AWS managed policy and allows only PassThrough and Active", () => {
		expect(XRAY_WRITE_POLICY_ARN).toBe("arn:aws:iam::aws:policy/AWSXRayDaemonWriteAccess");
		expect(MANAGED_POLICY_ARN_PATTERN.test(XRAY_WRITE_POLICY_ARN)).toBe(true);
		expect(MANAGED_POLICY_ARN_PATTERN.test(BASIC_EXECUTION_POLICY_ARN)).toBe(true);
		expect(MANAGED_POLICY_ARN_PATTERN.test(`arn:aws:iam::${ACCOUNT_ID}:policy/customer-policy`)).toBe(false);
		expect(TRACING_MODES).toEqual(["PassThrough", "Active"]);
	});
});

describe("createRole() with extraPolicyArns", () => {
	it("attaches the basic policy first, then each extra policy, and returns the ARN", async () => {
		const aws = fakeAws((args) => (args[1] === "create-role" ? { Role: { Arn: `arn:aws:iam::${ACCOUNT_ID}:role/${names.role}` } } : null));
		const arn = await createRole({ aws, names, description: "example", extraPolicyArns: [XRAY_WRITE_POLICY_ARN] });
		expect(arn).toBe(`arn:aws:iam::${ACCOUNT_ID}:role/${names.role}`);
		const attached = aws.calls.filter((args) => args[1] === "attach-role-policy").map((args) => args[args.indexOf("--policy-arn") + 1]);
		expect(attached).toEqual([BASIC_EXECUTION_POLICY_ARN, XRAY_WRITE_POLICY_ARN]);
	});

	it("attaches only the basic policy when extraPolicyArns is omitted", async () => {
		const aws = fakeAws((args) => (args[1] === "create-role" ? { Role: { Arn: "arn" } } : null));
		await createRole({ aws, names, description: "example" });
		expect(aws.calls.filter((args) => args[1] === "attach-role-policy")).toHaveLength(1);
	});
});

describe("createFunction() with tracingMode", () => {
	const create = async (extra) => {
		const aws = fakeAws();
		await createFunction({ aws, names, roleArn: "arn", zipPath: "/tmp/function.zip", runtime: "nodejs22.x", arch: "x86_64", description: "example", sleep: async () => {}, now: () => 0, ...extra });
		const args = aws.calls.find((call) => call[1] === "create-function");
		return args[args.indexOf("--tracing-config") + 1];
	};

	it("sets Mode=Active when the suite asks for it", async () => {
		expect(await create({ tracingMode: "Active" })).toBe("Mode=Active");
	});

	it("keeps Mode=PassThrough when tracingMode is omitted", async () => {
		expect(await create({})).toBe("Mode=PassThrough");
	});
});

describe("isRolePropagationError()", () => {
	it("retries the Active tracing message that Lambda returns while the X-Ray policy propagates", () => {
		expect(isRolePropagationError(new Error("An error occurred (InvalidParameterValueException): The provided execution role does not have permissions to call PutTraceSegments on XRAY"))).toBe(true);
		expect(isRolePropagationError(new Error("The role defined for the function cannot be assumed by Lambda."))).toBe(true);
		expect(isRolePropagationError(new Error("An error occurred (AccessDeniedException)"))).toBe(false);
	});
});

describe("cleanupRun() with extraPolicyArns", () => {
	it("detaches each extra policy before the basic policy, then deletes the role", async () => {
		const aws = fakeAws();
		const { ok, steps } = await cleanupRun({ aws, names, listAliases: false, extraPolicyArns: [XRAY_WRITE_POLICY_ARN] });
		expect(ok).toBe(true);
		expect(steps.map((step) => `${step.action}:${step.target}`)).toEqual([
			`delete function:${names.functionName}`,
			`delete log group:${names.logGroup}`,
			`detach role policy:${names.role} ${XRAY_WRITE_POLICY_ARN}`,
			`detach role policy:${names.role} ${BASIC_EXECUTION_POLICY_ARN}`,
			`delete role:${names.role}`
		]);
		expect(aws.calls.some((args) => args[1] === "list-aliases")).toBe(false);
	});

	it("reports an extra policy that was never attached as absent, not as a failure", async () => {
		const aws = fakeAws((args) => {
			if (args[1] === "detach-role-policy" && args.includes(XRAY_WRITE_POLICY_ARN)) {
				const error = new Error("An error occurred (NoSuchEntity) when calling the DetachRolePolicy operation");
				error.stderr = error.message;
				throw error;
			}
			return null;
		});
		const { ok, steps } = await cleanupRun({ aws, names, listAliases: false, extraPolicyArns: [XRAY_WRITE_POLICY_ARN] });
		expect(ok).toBe(true);
		expect(steps.find((step) => step.target.endsWith(XRAY_WRITE_POLICY_ARN)).status).toBe("absent");
	});
});

describe("renderCleanupPlan() detachedPolicies", () => {
	const base = { title: "Example: cleanup", runId: RUN_ID, names, region: "us-east-1", identity: null };

	it("keeps the Baseline role line when detachedPolicies is omitted", () => {
		expect(renderCleanupPlan(base)).toContain(`IAM role         ${names.role} (after detaching AWSLambdaBasicExecutionRole)`);
	});

	it("names every detached policy when the suite lists them", () => {
		expect(renderCleanupPlan({ ...base, detachedPolicies: ["AWSXRayDaemonWriteAccess", "AWSLambdaBasicExecutionRole"] }))
			.toContain("(after detaching AWSXRayDaemonWriteAccess and AWSLambdaBasicExecutionRole)");
	});
});

describe("assertSuite() optional fields", () => {
	it("accepts TRACER_SUITE, which sets Active tracing and the X-Ray policy", () => {
		expect(assertSuite(TRACER_SUITE)).toBe(TRACER_SUITE);
		expect(TRACER_SUITE.tracingMode).toBe("Active");
		expect(TRACER_SUITE.extraPolicyArns).toEqual([XRAY_WRITE_POLICY_ARN]);
	});

	it("accepts a suite without the optional fields", () => {
		expect(BATCHING_SUITE.tracingMode).toBeUndefined();
		expect(BATCHING_SUITE.extraPolicyArns).toBeUndefined();
		expect(assertSuite(BATCHING_SUITE)).toBe(BATCHING_SUITE);
	});

	it("rejects an unknown tracing mode", () => {
		expect(() => assertSuite({ ...BATCHING_SUITE, tracingMode: "On" })).toThrow("tracingMode (one of PassThrough, Active)");
	});

	it("rejects a customer policy, a non-string and a non-array in extraPolicyArns", () => {
		for (const extraPolicyArns of [[`arn:aws:iam::${ACCOUNT_ID}:policy/admin`], [42], XRAY_WRITE_POLICY_ARN]) {
			expect(() => assertSuite({ ...BATCHING_SUITE, extraPolicyArns })).toThrow("extraPolicyArns (array of AWS managed policy ARNs)");
		}
	});
});

describe("runLiveVerification() --cleanup with extraPolicyArns", () => {
	it("detaches the suite's extra policy by name, with the confirmation skipped by --yes", async () => {
		const calls = [];
		const out = [];
		const deps = {
			runProgram: async (program) => ({ stdout: program === "aws" ? "aws-cli/2.15.0 Python/3.11" : "10.2.0", stderr: "" }),
			AwsCli: class {
				async json(args) {
					if (args[0] === "sts") {
						return { Account: ACCOUNT_ID, Arn: `arn:aws:iam::${ACCOUNT_ID}:user/tester` };
					}
					calls.push(args);
					return null;
				}
				async run(args) {
					calls.push(args);
					return { stdout: "", stderr: "" };
				}
			},
			fs: {},
			confirm: async () => { throw new Error("confirm was called"); },
			now: () => Date.UTC(2026, 11, 22, 12, 0, 0),
			print: (text) => out.push(text),
			printError: () => {}
		};
		const code = await runLiveVerification(TRACER_SUITE, { argv: ["--cleanup", RUN_ID, "--yes", "--region", "us-east-1"], env: {}, deps });
		expect(code).toBe(0);
		const detached = calls.filter((args) => args[1] === "detach-role-policy").map((args) => args[args.indexOf("--policy-arn") + 1]);
		expect(detached).toEqual([XRAY_WRITE_POLICY_ARN, BASIC_EXECUTION_POLICY_ARN]);
		expect(calls.every((args) => !args.includes("list-aliases"))).toBe(true);
		expect(calls.filter((args) => args[1] === "delete-role").map((args) => args[args.indexOf("--role-name") + 1])).toEqual([`cachedata-verify-tracer-${RUN_ID}`]);
		expect(out.join("\n")).toContain("Cleanup finished.");
	});
});
