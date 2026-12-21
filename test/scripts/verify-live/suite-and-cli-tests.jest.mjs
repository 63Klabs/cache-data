/**
 * Unit tests of assertSuite() (scripts/lib/verify-live/suite.mjs) and of
 * runLiveVerification() (scripts/lib/verify-live/cli.mjs) with injected dependencies.
 *
 * Every dependency either records its calls or throws when used, so a test proves what the
 * CLI did and did not touch. No process is started and no AWS or network call is made.
 *
 * Spec: .kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written (Requirements 12.3, 12.4, 13.18, 13.19)
 */
import { describe, it, expect, afterEach } from "@jest/globals";
import os from "node:os";
import path from "node:path";
import { runLiveVerification } from "../../../scripts/lib/verify-live/cli.mjs";
import { assertSuite } from "../../../scripts/lib/verify-live/suite.mjs";
import { COLDSTART_SUITE } from "../../../scripts/lib/verify-coldstart/suite.mjs";
import { BATCHING_SUITE } from "../../../scripts/lib/verify-metrics-batching/suite.mjs";

const ACCOUNT_ID = "123456789012";
const RUN_ID = "3fa9c01b";

// The listeners of the process, so a test can prove that the CLI removed what it added
const listenersBefore = { SIGINT: process.listeners("SIGINT"), SIGTERM: process.listeners("SIGTERM") };

afterEach(() => {
	expect(process.listeners("SIGINT")).toEqual(listenersBefore.SIGINT);
	expect(process.listeners("SIGTERM")).toEqual(listenersBefore.SIGTERM);
});

/** An object that throws on every property access, to prove a code path never touches it. */
function throwingObject(label) {
	return new Proxy({}, {
		get(_target, property) {
			throw new Error(`${label}.${String(property)} was used`);
		}
	});
}

/** Dependencies that throw when used, and record what was printed. */
function guardedDeps() {
	const out = [];
	const err = [];
	const deps = {
		runProgram: async (...args) => { throw new Error(`runProgram was called: ${args[0]}`); },
		AwsCli: class { constructor() { throw new Error("AwsCli was constructed"); } },
		fs: throwingObject("fs"),
		confirm: async () => { throw new Error("confirm was called"); },
		now: () => Date.UTC(2026, 11, 19, 12, 0, 0),
		print: (text) => out.push(text),
		printError: (text) => err.push(text)
	};
	return { deps, out, err };
}

describe("assertSuite()", () => {
	it("accepts COLDSTART_SUITE and returns the same object", () => {
		expect(assertSuite(COLDSTART_SUITE)).toBe(COLDSTART_SUITE);
	});

	it("accepts BATCHING_SUITE and returns the same object", () => {
		expect(assertSuite(BATCHING_SUITE)).toBe(BATCHING_SUITE);
	});
	it("rejects a suite that is not an object", () => {
		for (const value of [null, undefined, "suite", 42, [], () => {}]) {
			expect(() => assertSuite(value)).toThrow("Invalid live-verification suite: the suite must be an object");
		}
	});

	it.each([
		["title", "title (non-empty string)"],
		["scriptPath", "scriptPath (non-empty string)"],
		["resourcePrefix", "resourcePrefix (non-empty string)"],
		["usage", "usage (non-empty string)"],
		["tmpPrefix", "tmpPrefix (non-empty string)"],
		["parseArgs", "parseArgs (function)"],
		["resourceNames", "resourceNames (function)"],
		["setupFromBuild", "setupFromBuild (function)"],
		["selectConditions", "selectConditions (function)"],
		["buildEnvironment", "buildEnvironment (function)"],
		["queryNames", "queryNames (function)"],
		["evaluateCondition", "evaluateCondition (function)"],
		["makeResult", "makeResult (function)"],
		["exitCodeFor", "exitCodeFor (function)"],
		["renderPlan", "renderPlan (function)"],
		["renderCleanupPlan", "renderCleanupPlan (function)"],
		["rawBlocks", "rawBlocks (function)"],
		["renderReport", "renderReport (function)"],
		["summaryRows", "summaryRows (function)"],
		["reportExtras", "reportExtras (function)"],
		["listAliases", "listAliases (boolean)"],
		["failOnAccountIdInReport", "failOnAccountIdInReport (boolean)"],
		["descriptions", "descriptions ({ role: string, function: string })"],
		["build", "build (object)"],
		["queries", "queries (object of query strings)"]
	])("names the missing field %s", (field, expected) => {
		const { [field]: _removed, ...rest } = COLDSTART_SUITE;
		expect(() => assertSuite(rest)).toThrow(`Invalid live-verification suite. Missing or invalid: ${expected}`);
	});

	it("lists every problem at once", () => {
		const { title: _t, listAliases: _l, ...rest } = COLDSTART_SUITE;
		expect(() => assertSuite(rest)).toThrow(/title \(non-empty string\), listAliases \(boolean\)/);
	});

	it("checks the fields of build, the values of queries and the functions of hooks", () => {
		expect(() => assertSuite({ ...COLDSTART_SUITE, build: { ...COLDSTART_SUITE.build, handlerSource: "" } })).toThrow("build.handlerSource (non-empty string)");
		expect(() => assertSuite({ ...COLDSTART_SUITE, build: { ...COLDSTART_SUITE.build, installPackages: "x" } })).toThrow("build.installPackages (array)");
		expect(() => assertSuite({ ...COLDSTART_SUITE, build: { ...COLDSTART_SUITE.build, forbiddenPackages: undefined } })).toThrow("build.forbiddenPackages (array)");
		expect(() => assertSuite({ ...COLDSTART_SUITE, build: { ...COLDSTART_SUITE.build, checkFix: null } })).toThrow("build.checkFix (function)");
		expect(() => assertSuite({ ...COLDSTART_SUITE, queries: { A: 1 } })).toThrow("queries (every value must be a string)");
		expect(() => assertSuite({ ...COLDSTART_SUITE, hooks: { runSteps: "x" } })).toThrow("hooks.runSteps (function)");
		expect(() => assertSuite({ ...COLDSTART_SUITE, hooks: "x" })).toThrow("hooks (object)");
	});

	it("accepts a suite without hooks", () => {
		const { hooks: _hooks, ...rest } = COLDSTART_SUITE;
		expect(assertSuite(rest)).toBe(rest);
	});

	it("keeps the Baseline settings of COLDSTART_SUITE", () => {
		expect(COLDSTART_SUITE.listAliases).toBe(true);
		expect(COLDSTART_SUITE.failOnAccountIdInReport).toBe(false);
		expect(COLDSTART_SUITE.resourcePrefix).toBe("coldstart-verify-");
	});
});

describe("BATCHING_SUITE settings", () => {
	it("creates no alias, names its resources cachedata-verify-metrics-<runId> and checks the account id in the report", () => {
		expect(BATCHING_SUITE.listAliases).toBe(false);
		expect(BATCHING_SUITE.failOnAccountIdInReport).toBe(true);
		expect(BATCHING_SUITE.resourcePrefix).toBe("cachedata-verify-metrics-");
		expect(BATCHING_SUITE.resourceNames(RUN_ID)).toEqual({
			role: `cachedata-verify-metrics-${RUN_ID}`,
			functionName: `cachedata-verify-metrics-${RUN_ID}`,
			logGroup: `/aws/lambda/cachedata-verify-metrics-${RUN_ID}`
		});
	});
	it("builds the environment of a condition from the run id the runner passes", () => {
		const [m1] = BATCHING_SUITE.selectConditions({});
		const environment = BATCHING_SUITE.buildEnvironment(m1, { runId: RUN_ID, names: BATCHING_SUITE.resourceNames(RUN_ID) });
		expect(environment.POWERTOOLS_SERVICE_NAME).toBe(`cachedata-verify-metrics-${RUN_ID}-m1`);
		expect(environment.VERIFY_CACHE_NAME).toBe(`cachedata-verify-metrics-${RUN_ID}-cache`);
	});
});
describe("runLiveVerification() of BATCHING_SUITE, without any call", () => {
	it("prints the usage for --help and returns 0", async () => {
		const { deps, out, err } = guardedDeps();
		expect(await runLiveVerification(BATCHING_SUITE, { argv: ["--help"], env: {}, deps })).toBe(0);
		expect(out).toEqual([BATCHING_SUITE.usage]);
		expect(err).toEqual([]);
	});
	it("prints the plan for --dry-run and returns 0", async () => {
		const { deps, out, err } = guardedDeps();
		expect(await runLiveVerification(BATCHING_SUITE, { argv: ["--dry-run", "--region", "us-east-1"], env: {}, deps })).toBe(0);
		expect(err).toEqual([]);
		expect(out[0]).toContain("Metrics batching live-function verification");
		expect(out[0]).toContain("<resolved at run time>");
		expect(out[0]).toContain("cachedata-verify-metrics-");
		for (const id of ["M1", "M2", "M3", "M4", "M5", "M6"]) {
			expect(out[0]).toContain(`  ${id}  `);
		}
		expect(out[1]).toBe("Dry run: no AWS call, no network call and no file change was made.");
	});
	it("returns 2 with the usage for --with-c6 and for an invalid run id, before any call", async () => {
		for (const argv of [["--with-c6"], ["--cleanup", "not-a-run"], ["--selftest"]]) {
			const { deps, out, err } = guardedDeps();
			expect(await runLiveVerification(BATCHING_SUITE, { argv, env: {}, deps })).toBe(2);
			expect(out).toEqual([]);
			expect(err[0]).toContain(BATCHING_SUITE.usage);
		}
	});
});
describe("runLiveVerification() before anything runs", () => {
	it("throws for an incomplete suite before it parses the arguments or touches a dependency", async () => {
		const { deps, out, err } = guardedDeps();
		const { usage: _usage, ...incomplete } = COLDSTART_SUITE;
		await expect(runLiveVerification(incomplete, { argv: ["--dry-run"], env: {}, deps })).rejects.toThrow("usage (non-empty string)");
		expect(out).toEqual([]);
		expect(err).toEqual([]);
	});

	it("prints the usage text and returns 0 for --help, without any call", async () => {
		const { deps, out, err } = guardedDeps();
		const code = await runLiveVerification(COLDSTART_SUITE, { argv: ["--help"], env: {}, deps });
		expect(code).toBe(0);
		expect(out).toEqual([COLDSTART_SUITE.usage]);
		expect(err).toEqual([]);
	});

	it("prints the plan and returns 0 for --dry-run, without any call", async () => {
		const { deps, out, err } = guardedDeps();
		const code = await runLiveVerification(COLDSTART_SUITE, { argv: ["--dry-run", "--region", "us-east-1"], env: {}, deps });
		expect(code).toBe(0);
		expect(err).toEqual([]);
		expect(out).toHaveLength(2);
		expect(out[0]).toContain("ColdStart live-function verification");
		expect(out[0]).toContain("coldstart-verify-");
		expect(out[0]).toContain("<resolved at run time>");
		expect(out[0]).toContain("Region:       us-east-1");
		expect(out[1]).toBe("Dry run: no AWS call, no network call and no file change was made.");
	});

	it("takes the Region of a dry run from the environment when --region is absent", async () => {
		const { deps, out } = guardedDeps();
		const code = await runLiveVerification(COLDSTART_SUITE, { argv: ["--dry-run"], env: { AWS_REGION: "eu-west-1" }, deps });
		expect(code).toBe(0);
		expect(out[0]).toContain("Region:       eu-west-1");
	});

	it("prints the cleanup plan and returns 0 for --cleanup with --dry-run, without any call", async () => {
		const { deps, out, err } = guardedDeps();
		const code = await runLiveVerification(COLDSTART_SUITE, { argv: ["--dry-run", "--cleanup", RUN_ID, "--region", "us-east-1"], env: {}, deps });
		expect(code).toBe(0);
		expect(err).toEqual([]);
		expect(out[0]).toContain(`coldstart-verify-${RUN_ID}`);
		expect(out[0]).toContain("Deletes these resources by their exact names");
		expect(out[0]).not.toContain("Conditions");
	});

	it("returns 2 with the usage text for an unknown option or an invalid run id, before any call", async () => {
		for (const argv of [["--bogus"], ["--cleanup", "not-a-run"], ["--dry-run", "--cleanup", "../x"]]) {
			const { deps, out, err } = guardedDeps();
			const code = await runLiveVerification(COLDSTART_SUITE, { argv, env: {}, deps });
			expect(code).toBe(2);
			expect(out).toEqual([]);
			expect(err).toHaveLength(1);
			expect(err[0]).toMatch(/^Error: /);
			expect(err[0]).toContain(COLDSTART_SUITE.usage);
		}
	});
});

describe("runLiveVerification() report writing with injected dependencies", () => {
	// The account id survives the suite's renderReport() here, so the redaction check has something to catch
	const LEAKY_MARKDOWN = `# report\nrole arn:aws:iam::${ACCOUNT_ID}:role/r\n`;
	const outDir = path.join(os.tmpdir(), "verify-live-tests-not-created");

	/**
	 * Dependencies for a run that stops at mkdtemp, which is the first thing after the identity
	 * gate. Nothing is built, created or deleted, and the report goes to a recording fake.
	 */
	function runDeps() {
		const programs = [];
		const files = [];
		const out = [];
		const err = [];
		const deps = {
			runProgram: async (program, args) => {
				programs.push([program, ...args]);
				return { stdout: program === "aws" ? "aws-cli/2.15.0 Python/3.11" : "10.2.0", stderr: "" };
			},
			AwsCli: class {
				async json() { return { Account: ACCOUNT_ID, Arn: `arn:aws:iam::${ACCOUNT_ID}:user/tester` }; }
				async run() { throw new Error("AwsCli.run was called"); }
			},
			fs: {
				mkdtemp: async () => { throw new Error(`mkdtemp refused for account ${ACCOUNT_ID}`); },
				mkdir: async () => undefined,
				writeFile: async (file, text) => { files.push({ file, text }); },
				rm: async () => { throw new Error("rm was called, but nothing was created"); }
			},
			confirm: async () => { throw new Error("confirm was called"); },
			now: () => Date.UTC(2026, 11, 19, 12, 0, 0),
			print: (text) => out.push(text),
			printError: (text) => err.push(text)
		};
		return { deps, programs, files, out, err };
	}

	const leakySuite = (failOnAccountIdInReport) => ({
		...COLDSTART_SUITE,
		failOnAccountIdInReport,
		renderPlan: () => "the plan",
		renderReport: () => LEAKY_MARKDOWN,
		summaryRows: () => ["| row |"]
	});

	const argv = ["--yes", "--region", "us-east-1", "--out", outDir];

	it("with failOnAccountIdInReport, writes only a redaction-failed text and no report.json, and prints it", async () => {
		const { deps, programs, files, out, err } = runDeps();
		const code = await runLiveVerification(leakySuite(true), { argv, env: {}, deps });
		// The run stopped on an error before it created anything, so the exit code is 3 and cleanup did not run
		expect(code).toBe(3);
		expect(programs).toEqual([["aws", "--version"], ["npm", "--version"]]);
		expect(files).toHaveLength(1);
		expect(files[0].file.endsWith(path.join("report.md"))).toBe(true);
		expect(files[0].text).toBe("The report was not written: the AWS account id was still present after redaction.\n");
		expect(accountIdIn(files.map((item) => item.text))).toBe(false);
		expect(err).toContain("The report was not written: the AWS account id was still present after redaction.");
		expect(out.join("\n")).not.toContain("Report:");
	});

	it("without failOnAccountIdInReport, writes the Markdown as the suite rendered it and a redacted report.json", async () => {
		const { deps, files, out } = runDeps();
		const code = await runLiveVerification(leakySuite(false), { argv, env: {}, deps });
		expect(code).toBe(3);
		expect(files.map((item) => path.basename(item.file))).toEqual(["report.md", "report.json"]);
		expect(files[0].text).toBe(LEAKY_MARKDOWN);
		expect(files[1].text).not.toContain(ACCOUNT_ID);
		expect(files[1].text).toContain("mkdtemp refused for account <account-id>");
		expect(out.join("\n")).toContain("Report: ");
	});

	it("prints the summary rows and the exit line to standard output, and no account id", async () => {
		const { deps, out } = runDeps();
		await runLiveVerification(leakySuite(true), { argv, env: {}, deps });
		const text = out.join("\n");
		expect(text).toContain("| row |");
		expect(text).toContain("Finished with exit code 3.");
		expect(accountIdIn([text])).toBe(false);
	});

	function accountIdIn(texts) {
		return texts.some((text) => text.includes(ACCOUNT_ID));
	}
});
