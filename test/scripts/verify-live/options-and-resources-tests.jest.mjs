/**
 * Unit and property tests of scripts/lib/verify-live/options.mjs and
 * scripts/lib/verify-live/resources.mjs (cleanupRun with a fake AwsCli).
 *
 * The fake AwsCli records its calls. No process is started and no AWS or network
 * call is made.
 *
 * Spec: .kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written (Requirements 12.3, 12.7, 13.18)
 */
import { describe, it, expect } from "@jest/globals";
import fc from "fast-check";
import {
	ARCHITECTURES,
	DEFAULT_OUT_DIR,
	MAX_RESOURCE_NAME_LENGTH,
	RUNTIMES,
	generateRunId,
	isValidRunId,
	parseArgs,
	resourceNames
} from "../../../scripts/lib/verify-live/options.mjs";
import { BASIC_EXECUTION_POLICY_ARN, cleanupRun } from "../../../scripts/lib/verify-live/resources.mjs";

const RUN_ID = "3fa9c01b";
const PREFIX = "coldstart-verify-";

/** An AwsCli stand-in. `respond(args)` returns a value or throws. */
function fakeAws(respond = () => null) {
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

describe("resourceNames(prefix, runId)", () => {
	it("returns the role, function and log group names for a valid prefix and run id", () => {
		expect(resourceNames(PREFIX, RUN_ID)).toEqual({
			role: "coldstart-verify-3fa9c01b",
			functionName: "coldstart-verify-3fa9c01b",
			logGroup: "/aws/lambda/coldstart-verify-3fa9c01b"
		});
	});

	it.each([
		["Upper-", "starts with an uppercase letter"],
		["1abc-", "starts with a digit"],
		["-abc-", "starts with a hyphen"],
		["abc", "does not end with a hyphen"],
		["ab_c-", "holds an underscore"],
		["ab c-", "holds a space"],
		["ab/c-", "holds a slash"],
		["-", "is one hyphen"],
		["", "is empty"]
	])("rejects the prefix %j (%s)", (prefix) => {
		expect(() => resourceNames(prefix, RUN_ID)).toThrow("Invalid resource prefix");
	});

	it.each([null, undefined, 42, {}])("rejects a prefix that is not a string (%j)", (prefix) => {
		expect(() => resourceNames(prefix, RUN_ID)).toThrow("Invalid resource prefix");
	});

	it("accepts a prefix that makes a name of exactly 64 characters and rejects one more character", () => {
		const longest = `${"a".repeat(MAX_RESOURCE_NAME_LENGTH - 8 - 1)}-`;
		expect(longest.length + 8).toBe(64);
		expect(resourceNames(longest, RUN_ID).functionName).toHaveLength(64);
		const tooLong = `${"a".repeat(MAX_RESOURCE_NAME_LENGTH - 8)}-`;
		expect(tooLong.length + 8).toBe(65);
		expect(() => resourceNames(tooLong, RUN_ID)).toThrow("Invalid resource prefix");
	});

	it.each([
		["3FA9C01B", "uppercase"],
		["3fa9c01", "7 characters"],
		["3fa9c01bb", "9 characters"],
		["3fa9c01g", "a non-hexadecimal letter"],
		["../x", "a path"],
		["3fa9c01b\n", "a trailing newline"],
		["", "empty"]
	])("rejects the run id %j (%s)", (runId) => {
		expect(() => resourceNames(PREFIX, runId)).toThrow("Invalid run id");
	});

	it.each([null, undefined, 12345678, {}])("rejects a run id that is not a string (%j)", (runId) => {
		expect(() => resourceNames(PREFIX, runId)).toThrow("Invalid run id");
	});

	it("checks the prefix before the run id", () => {
		expect(() => resourceNames("BAD", "bad")).toThrow("Invalid resource prefix");
	});
});

describe("isValidRunId() and generateRunId()", () => {
	it("accepts 8 lowercase hexadecimal characters only", () => {
		expect(isValidRunId("00000000")).toBe(true);
		expect(isValidRunId("abcdef09")).toBe(true);
		expect(isValidRunId("abcdef0")).toBe(false);
		expect(isValidRunId(undefined)).toBe(false);
	});

	it("generates 8 hexadecimal characters from the injected random source", () => {
		const id = generateRunId(() => Buffer.from([0x3f, 0xa9, 0xc0, 0x1b]));
		expect(id).toBe("3fa9c01b");
		expect(isValidRunId(generateRunId())).toBe(true);
	});
});

describe("parseArgs() of the shared options", () => {
	it("returns the defaults for no arguments", () => {
		const result = parseArgs([]);
		expect(result.ok).toBe(true);
		expect(result.options).toEqual({
			help: false,
			dryRun: false,
			yes: false,
			region: null,
			profile: null,
			runtime: RUNTIMES[0],
			arch: ARCHITECTURES[0],
			out: DEFAULT_OUT_DIR,
			cleanup: null
		});
		expect(result.regionFromEnv).toBeNull();
	});

	it("adds a suite flag after yes and sets it only when given", () => {
		const flags = [{ name: "--extra", key: "extra" }];
		expect(Object.keys(parseArgs([], {}, { flags }).options).slice(0, 4)).toEqual(["help", "dryRun", "yes", "extra"]);
		expect(parseArgs([], {}, { flags }).options.extra).toBe(false);
		expect(parseArgs(["--extra"], {}, { flags }).options.extra).toBe(true);
	});

	it("rejects a suite flag the suite did not declare", () => {
		expect(parseArgs(["--with-c6"])).toEqual({ ok: false, error: "Unknown option: --with-c6" });
	});

	it("accepts --name value and --name=value", () => {
		expect(parseArgs(["--region", "us-east-1", "--arch=arm64", "--out", "/tmp/x"]).options).toMatchObject({ region: "us-east-1", arch: "arm64", out: "/tmp/x" });
	});

	it("rejects an invalid --cleanup run id, region, runtime and architecture", () => {
		expect(parseArgs(["--cleanup", "not-a-run"]).ok).toBe(false);
		expect(parseArgs(["--region", "mars"]).ok).toBe(false);
		expect(parseArgs(["--runtime", "nodejs18.x"]).ok).toBe(false);
		expect(parseArgs(["--arch", "sparc"]).ok).toBe(false);
		expect(parseArgs(["--cleanup", RUN_ID]).options.cleanup).toBe(RUN_ID);
	});

	it("rejects an unknown option, a missing value, a value on a flag and a bare argument", () => {
		expect(parseArgs(["--bogus"])).toEqual({ ok: false, error: "Unknown option: --bogus" });
		expect(parseArgs(["--region"]).error).toBe("Option --region needs a value");
		expect(parseArgs(["--region", "--yes"]).error).toBe("Option --region needs a value");
		expect(parseArgs(["--yes=1"]).error).toBe("Option --yes takes no value");
		expect(parseArgs(["extra"]).error).toBe("Unexpected argument: extra");
	});

	it("runs the suite's validate() last and returns its error text", () => {
		const validate = (options) => (options.dryRun ? "no dry runs here" : null);
		expect(parseArgs(["--dry-run"], {}, { validate })).toEqual({ ok: false, error: "no dry runs here" });
		expect(parseArgs(["--bogus", "--dry-run"], {}, { validate }).error).toBe("Unknown option: --bogus");
		expect(parseArgs([], {}, { validate }).ok).toBe(true);
	});

	it("reads the Region from AWS_REGION and then AWS_DEFAULT_REGION, ignoring invalid values", () => {
		expect(parseArgs([], { AWS_REGION: "eu-west-1", AWS_DEFAULT_REGION: "us-east-1" }).regionFromEnv).toBe("eu-west-1");
		expect(parseArgs([], { AWS_REGION: "nope", AWS_DEFAULT_REGION: "us-east-1" }).regionFromEnv).toBe("us-east-1");
	});
});

describe("Property: resourceNames() accepts exactly the prefixes and run ids of the rule", () => {
	// The oracle is written out here by character, not with the module's regular expressions
	const LOWER = "abcdefghijklmnopqrstuvwxyz";
	const DIGITS = "0123456789";
	const HEX = "0123456789abcdef";

	function prefixIsValid(prefix) {
		if (prefix.length < 2 || prefix.length + 8 > 64) { return false; }
		if (!LOWER.includes(prefix[0])) { return false; }
		if (prefix[prefix.length - 1] !== "-") { return false; }
		return [...prefix].every((char) => LOWER.includes(char) || DIGITS.includes(char) || char === "-");
	}

	function runIdIsValid(runId) {
		return runId.length === 8 && [...runId].every((char) => HEX.includes(char));
	}

	const anyPrefix = fc.array(fc.constantFrom(..."abcxyz09-_AZ /"), { maxLength: 62 }).map((chars) => chars.join(""));
	const shapedPrefix = fc
		.tuple(fc.constantFrom(...LOWER), fc.array(fc.constantFrom(..."abcxyz09-"), { maxLength: 60 }).map((chars) => chars.join("")))
		.map(([first, rest]) => `${first}${rest}-`);
	const anyRunId = fc.array(fc.constantFrom(..."0123456789abcdefABCDEFgz"), { minLength: 6, maxLength: 10 }).map((chars) => chars.join(""));
	const hexRunId = fc.array(fc.constantFrom(...HEX), { minLength: 8, maxLength: 8 }).map((chars) => chars.join(""));

	it("throws when the oracle says the input is invalid and returns names built from both when it is valid", () => {
		const seen = { valid: 0, badPrefix: 0, badRunId: 0 };
		fc.assert(
			fc.property(fc.oneof(anyPrefix, shapedPrefix), fc.oneof(anyRunId, hexRunId), (prefix, runId) => {
				const okPrefix = prefixIsValid(prefix);
				const okRunId = runIdIsValid(runId);
				if (okPrefix && okRunId) {
					seen.valid++;
					const names = resourceNames(prefix, runId);
					expect(names).toEqual({ role: prefix + runId, functionName: prefix + runId, logGroup: `/aws/lambda/${prefix}${runId}` });
				} else if (!okPrefix) {
					seen.badPrefix++;
					expect(() => resourceNames(prefix, runId)).toThrow("Invalid resource prefix");
				} else {
					seen.badRunId++;
					expect(() => resourceNames(prefix, runId)).toThrow("Invalid run id");
				}
			}),
			{ numRuns: 300 }
		);
		// The generators reach all three outcomes, so the property is not vacuous
		expect(seen.valid).toBeGreaterThan(0);
		expect(seen.badPrefix).toBeGreaterThan(0);
		expect(seen.badRunId).toBeGreaterThan(0);
	});
});

describe("cleanupRun() with listAliases false", () => {
	const names = resourceNames("metrics-verify-", RUN_ID);

	it("makes no list-aliases call and deletes the function, log group and role by exact name, in order", async () => {
		const aws = fakeAws();
		const outcome = await cleanupRun({ aws, names, listAliases: false });
		expect(outcome.ok).toBe(true);
		expect(aws.calls).toEqual([
			["lambda", "delete-function", "--function-name", "metrics-verify-3fa9c01b"],
			["logs", "delete-log-group", "--log-group-name", "/aws/lambda/metrics-verify-3fa9c01b"],
			["iam", "detach-role-policy", "--role-name", "metrics-verify-3fa9c01b", "--policy-arn", BASIC_EXECUTION_POLICY_ARN],
			["iam", "delete-role", "--role-name", "metrics-verify-3fa9c01b"]
		]);
		expect(aws.summary()).not.toContain("lambda list-aliases");
		expect(outcome.steps.map((step) => `${step.action}:${step.status}`)).toEqual([
			"delete function:deleted",
			"delete log group:deleted",
			"detach role policy:deleted",
			"delete role:deleted"
		]);
	});

	it("never lists aliases, even when list-aliases would have returned some", async () => {
		const aws = fakeAws((args) => (args[1] === "list-aliases" ? { Aliases: [{ Name: "verify-pc" }] } : null));
		await cleanupRun({ aws, names, listAliases: false });
		expect(aws.calls.some((args) => args.includes("list-aliases") || args.includes("delete-alias") || args.includes("delete-provisioned-concurrency-config"))).toBe(false);
	});

	it("reports a resource that is already gone as absent, not failed", async () => {
		const aws = fakeAws(() => { throw notFound(); });
		const outcome = await cleanupRun({ aws, names, listAliases: false });
		expect(outcome.ok).toBe(true);
		expect(outcome.steps.map((step) => step.status)).toEqual(["absent", "absent", "absent", "absent"]);
	});

	it("keeps going after a failed step, marks ok false and names the missing action of an access error", async () => {
		const aws = fakeAws((args) => {
			if (args[1] === "delete-function") {
				throw awsError("denied", "User: x is not authorized to perform: lambda:DeleteFunction on resource: y (AccessDenied)");
			}
			return null;
		});
		const outcome = await cleanupRun({ aws, names, listAliases: false });
		expect(outcome.ok).toBe(false);
		expect(aws.calls).toHaveLength(4);
		expect(outcome.steps[0]).toMatchObject({ action: "delete function", status: "failed", missingAction: "lambda:DeleteFunction" });
		expect(outcome.steps.slice(1).every((step) => step.status === "deleted")).toBe(true);
	});

	it("lists, and deletes each alias with its provisioned concurrency first, when listAliases is true", async () => {
		const aws = fakeAws((args) => (args[1] === "list-aliases" ? { Aliases: [{ Name: "verify-pc" }] } : null));
		const outcome = await cleanupRun({ aws, names, listAliases: true });
		expect(outcome.ok).toBe(true);
		expect(aws.summary()).toEqual([
			"lambda list-aliases",
			"lambda delete-provisioned-concurrency-config",
			"lambda delete-alias",
			"lambda delete-function",
			"logs delete-log-group",
			"iam detach-role-policy",
			"iam delete-role"
		]);
	});

	it("lists aliases when listAliases is not given", async () => {
		const aws = fakeAws();
		await cleanupRun({ aws, names });
		expect(aws.summary()[0]).toBe("lambda list-aliases");
	});
});
