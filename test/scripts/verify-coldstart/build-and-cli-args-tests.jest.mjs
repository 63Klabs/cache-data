/**
 * Unit tests of parsePackOutput() and buildPackArgs() in scripts/lib/verify-coldstart/build.mjs,
 * of AwsCli.json(), and of the exact AWS CLI argument arrays that logs.mjs, metrics.mjs,
 * runner.mjs and resources.mjs build.
 *
 * No program is started and no AWS or network call is made. The argument arrays were
 * checked against the AWS CLI v2 service models (botocore data shipped with the CLI).
 *
 * Spec: .kiro/specs/1-4-2-powertools-metrics-coldstart-is-recorded-only-on (Requirements 12.10 to 12.23)
 */
import { afterEach, beforeEach, describe, it, expect } from "@jest/globals";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AwsCli, AwsCliError } from "../../../scripts/lib/verify-coldstart/aws-cli.mjs";
import { buildPackArgs, parsePackOutput } from "../../../scripts/lib/verify-coldstart/build.mjs";
import { readNewStreams, runQuery } from "../../../scripts/lib/verify-coldstart/logs.mjs";
import { getColdStartDatapoints } from "../../../scripts/lib/verify-coldstart/metrics.mjs";
import { CommandError } from "../../../scripts/lib/verify-coldstart/process-runner.mjs";
import { resourceNames } from "../../../scripts/lib/verify-coldstart/options.mjs";
import { invokeOnce } from "../../../scripts/lib/verify-coldstart/runner.mjs";
import { cleanupProvisioned, createFunction, createRole } from "../../../scripts/lib/verify-coldstart/resources.mjs";

const TARBALL = "63klabs-cache-data-1.4.2.tgz";

/** The shape `npm pack --json` printed with npm 12.2.0: an object keyed by package name, with a `files` array inside. */
function npm12Output(overrides = {}) {
	return JSON.stringify({
		"@63klabs/cache-data": {
			id: "@63klabs/cache-data@1.4.2",
			name: "@63klabs/cache-data",
			version: "1.4.2",
			size: 262183,
			unpackedSize: 1007813,
			shasum: "1fa91fd4f0e1af4f82c96ba9f5f7b9d055842e61",
			integrity: "sha512-example",
			filename: TARBALL,
			files: [{ path: "LICENSE.txt", size: 1070, mode: 420 }, { path: "src/index.js", size: 900, mode: 420 }],
			entryCount: 2,
			bundled: [],
			...overrides
		}
	}, null, 2);
}

describe("parsePackOutput", () => {
	it("reads the array that npm 10 and earlier print", () => {
		expect(parsePackOutput(`[{"id":"x","filename":"${TARBALL}","files":[{"path":"a"}]}]\n`)).toBe(TARBALL);
	});

	it("reads the object keyed by package name that npm 12 prints", () => {
		expect(parsePackOutput(npm12Output())).toBe(TARBALL);
	});

	it("reproduces the first real failure: slicing npm 12 output from the first [ is not valid JSON", () => {
		const output = npm12Output();
		const oldSlice = output.slice(output.indexOf("["));
		expect(() => JSON.parse(oldSlice)).toThrow("Unexpected non-whitespace character after JSON");
	});

	it("reads a single object with a filename", () => {
		expect(parsePackOutput(`{"filename":"${TARBALL}"}`)).toBe(TARBALL);
	});

	it("ignores text before the JSON", () => {
		expect(parsePackOutput(`> @63klabs/cache-data@1.4.2 prepack\n> node build.js\nbuilding\n${npm12Output()}\n`)).toBe(TARBALL);
	});

	it("ignores text after the JSON", () => {
		expect(parsePackOutput(`[{"filename":"${TARBALL}"}]\n> postpack done\nnpm notice done\n`)).toBe(TARBALL);
	});

	it.each([
		["a [npm] notice line", "[npm] notice New major version available\n"],
		["a lifecycle line with brackets", "> prepack\n[build] compiled 12 files [ok]\n[1/2\n"],
		["an unclosed bracket and a brace", "start [ of something {\n"],
		["a bracket pair that is not JSON", "[not json]\n"]
	])("finds the JSON after %s", (_name, prefix) => {
		expect(parsePackOutput(`${prefix}${npm12Output()}`)).toBe(TARBALL);
		expect(parsePackOutput(`${prefix}[{"filename":"${TARBALL}"}]`)).toBe(TARBALL);
	});

	it("ignores warnings before and after the JSON", () => {
		expect(parsePackOutput(`npm warn config something [deprecated]\n${npm12Output()}\nnpm warn tarball [x]\n`)).toBe(TARBALL);
	});

	it("is not confused by brackets and braces inside JSON strings", () => {
		const output = npm12Output({ files: [{ path: "a[1].js", size: 1, mode: 420 }, { path: "b}{.js", size: 1, mode: 420 }] });
		expect(parsePackOutput(`lead [\n${output}`)).toBe(TARBALL);
	});

	it("uses the last value that holds a filename when text holds more than one", () => {
		expect(parsePackOutput(`[{"filename":"first.tgz"}]\nnoise\n[{"filename":"${TARBALL}"}]`)).toBe(TARBALL);
	});

	it("fails with the first 500 characters of the output when the JSON holds no filename (the shape of the real run)", () => {
		const output = npm12Output({ filename: undefined });
		let message = "";
		try {
			parsePackOutput(output);
		} catch (error) {
			message = error.message;
		}
		expect(message.split("\n")[0]).toContain("npm pack --json printed no tarball file name");
		expect(message).toContain(output.slice(0, 500));
		expect(message).not.toContain(output.slice(0, 501));
	});

	it.each([
		["empty output", ""],
		["only text", "npm notice nothing useful\n"],
		["an empty array", "[]"],
		["a filename that is empty", "[{\"filename\":\"\"}]"],
		["a filename that is not a string", "[{\"filename\":7}]"],
		["a filename with a directory part", "[{\"filename\":\"../evil.tgz\"}]"],
		["a filename with a backslash", "[{\"filename\":\"..\\\\evil.tgz\"}]"]
	])("throws for %s", (_name, output) => {
		expect(() => parsePackOutput(output)).toThrow("npm pack --json printed no tarball file name");
	});

	it("does not throw a SyntaxError for any text", () => {
		for (const text of ["[", "{", "]}", "[{", "\"[", "[\"", "{\"a\":[1,2", "[1,2]{3}"]) {
			expect(() => parsePackOutput(text)).toThrow("printed no tarball file name");
		}
	});
});

describe("buildPackArgs", () => {
	it("adds --ignore-scripts when the package has no pack lifecycle script", () => {
		expect(buildPackArgs("/tmp/work", { test: "jest", lint: "eslint ." })).toEqual(["pack", "--json", "--ignore-scripts", "--pack-destination", "/tmp/work"]);
		expect(buildPackArgs("/tmp/work", undefined)).toEqual(["pack", "--json", "--ignore-scripts", "--pack-destination", "/tmp/work"]);
	});

	it.each(["prepack", "prepare", "postpack"])("leaves scripts on when the package defines %s, so what is packed does not change", (name) => {
		expect(buildPackArgs("/tmp/work", { [name]: "node build.js" })).toEqual(["pack", "--json", "--pack-destination", "/tmp/work"]);
	});

	it("matches the real package.json of this repository", async () => {
		const pkg = JSON.parse(await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "package.json"), "utf8"));
		expect(buildPackArgs("/tmp/work", pkg.scripts)).toContain("--ignore-scripts");
	});
});

describe("AwsCli", () => {
	it("adds the Region, the profile and the output options after the operation arguments", () => {
		const aws = new AwsCli({ region: "us-east-1", profile: "example" });
		expect(aws.buildArgs(["sts", "get-caller-identity"])).toEqual(["sts", "get-caller-identity", "--region", "us-east-1", "--profile", "example", "--output", "json", "--no-cli-pager"]);
	});

	it("parses JSON output and returns null for empty output", async () => {
		const aws = new AwsCli({ region: "us-east-1", profile: null, run: async () => ({ stdout: "{\"a\":1}", stderr: "" }) });
		expect(await aws.json(["x", "y"])).toEqual({ a: 1 });
		const empty = new AwsCli({ region: "us-east-1", profile: null, run: async () => ({ stdout: "  \n", stderr: "" }) });
		expect(await empty.json(["x", "y"])).toBeNull();
	});

	it("names the command and shows the output when the output is not JSON", async () => {
		const aws = new AwsCli({ region: "us-east-1", profile: null, run: async () => ({ stdout: "Warning: something\n{\"a\":1}", stderr: "" }) });
		await expect(aws.json(["lambda", "get-function"])).rejects.toThrow(/aws lambda get-function printed output that is not JSON[\s\S]*Warning: something/);
	});

	it("turns a failed program into an AwsCliError", async () => {
		const details = { file: "aws", args: [], code: 255, stdout: "", stderr: "boom" };
		const aws = new AwsCli({ region: null, profile: null, run: async () => { throw new CommandError("boom", details); } });
		await expect(aws.run(["x", "y"])).rejects.toBeInstanceOf(AwsCliError);
	});
});

describe("AWS CLI argument arrays", () => {
	const names = resourceNames("3fa9c01b");
	let tmpDir;

	beforeEach(async () => {
		tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "coldstart-args-test-"));
	});

	afterEach(async () => {
		await fs.rm(tmpDir, { recursive: true, force: true });
	});

	function fakeAws(respond) {
		const calls = [];
		const call = async (args) => {
			calls.push(args);
			return respond(args);
		};
		return { calls, run: call, json: call };
	}

	it("create-role: has no --tags, so iam:TagRole is not needed", async () => {
		const aws = fakeAws((args) => (args[1] === "create-role" ? { Role: { Arn: "arn:aws:iam::123456789012:role/example" } } : null));
		await createRole({ aws, names });
		const create = aws.calls[0];
		expect(create).not.toContain("--tags");
		expect(create).toEqual([
			"iam", "create-role",
			"--role-name", names.role,
			"--assume-role-policy-document", expect.any(String),
			"--description", "Throwaway role for the ColdStart live-function verification"
		]);
	});
	it("create-function: structure options use shorthand, the zip is fileb://, and there is no --tags", async () => {
		const aws = fakeAws(() => null);
		await createFunction({ aws, names, roleArn: "arn:aws:iam::123456789012:role/example", zipPath: "/tmp/function.zip", runtime: "nodejs22.x", arch: "x86_64", sleep: async () => {}, now: () => 0 });
		expect(aws.calls[0]).toEqual([
			"lambda", "create-function",
			"--function-name", names.functionName,
			"--runtime", "nodejs22.x",
			"--architectures", "x86_64",
			"--handler", "index.handler",
			"--role", "arn:aws:iam::123456789012:role/example",
			"--zip-file", "fileb:///tmp/function.zip",
			"--memory-size", "512",
			"--timeout", "30",
			"--environment", JSON.stringify({ Variables: { VERIFY_RUN: "setup" } }),
			"--tracing-config", "Mode=PassThrough",
			"--logging-config", "LogFormat=Text",
			"--description", "Throwaway function for the ColdStart live-function verification"
		]);
		expect(aws.calls[0]).not.toContain("--tags");
		expect(aws.calls[1]).toEqual(["lambda", "wait", "function-active", "--function-name", names.functionName]);
	});

	it("invoke: the output file is the positional argument after the options", async () => {
		const aws = fakeAws(async (args) => {
			await fs.writeFile(args[args.indexOf("--payload") + 2], "{\"ok\":true}");
			return { StatusCode: 200 };
		});
		const result = await invokeOnce({ aws, names, tmpDir, state: {} }, { payload: { a: 1 }, qualifier: "verify-pc", label: "c6", index: 2 });
		expect(result).toEqual({ ok: true });
		expect(aws.calls[0]).toEqual([
			"lambda", "invoke", "--function-name", names.functionName, "--qualifier", "verify-pc",
			"--cli-binary-format", "raw-in-base64-out", "--payload", "{\"a\":1}", path.join(tmpDir, "response-c6-2.json")
		]);
	});

	it("start-query: times are epoch seconds as integers, and the query is one argument", async () => {
		const aws = fakeAws((args) => (args[1] === "start-query" ? { queryId: "q1" } : { status: "Complete", results: [] }));
		const startMs = 1_700_000_000_123;
		await runQuery({ aws, logGroup: names.logGroup, queryString: "filter a\n| stats count()", startMs, sleep: async () => {} });
		const start = aws.calls[0];
		expect(start.slice(0, 4)).toEqual(["logs", "start-query", "--log-group-name", names.logGroup]);
		expect(start[start.indexOf("--start-time") + 1]).toBe("1700000000");
		expect(start[start.indexOf("--end-time") + 1]).toMatch(/^\d{10}$/);
		expect(start[start.indexOf("--query-string") + 1]).toBe("filter a\n| stats count()");
		expect(aws.calls[1]).toEqual(["logs", "get-query-results", "--query-id", "q1"]);
	});

	it("get-log-events: --start-from-head is a flag without a value, and the stream is listed by last event time", async () => {
		const aws = fakeAws((args) => {
			if (args[1] === "describe-log-streams") { return { logStreams: [{ logStreamName: "s1", creationTime: 2000 }, { logStreamName: "old", creationTime: 1 }] }; }
			return { events: [{ timestamp: 1, message: "m" }] };
		});
		const streams = await readNewStreams({ aws, logGroup: names.logGroup, startMs: 1000 });
		expect(aws.calls[0]).toEqual(["logs", "describe-log-streams", "--log-group-name", names.logGroup, "--order-by", "LastEventTime", "--descending"]);
		expect(aws.calls[1]).toEqual(["logs", "get-log-events", "--log-group-name", names.logGroup, "--log-stream-name", "s1", "--start-from-head"]);
		expect(streams.map((stream) => stream.name)).toEqual(["s1"]);
	});

	it("get-metric-statistics: dimensions are separate Name=,Value= arguments and times are ISO 8601", async () => {
		const aws = fakeAws(() => ({ Datapoints: [] }));
		await getColdStartDatapoints({ aws, operation: "lambda-init", startMs: Date.UTC(2026, 0, 2, 3, 4, 5) });
		const call = aws.calls[0];
		expect(call.slice(0, 6)).toEqual(["cloudwatch", "get-metric-statistics", "--namespace", "CacheDataVerify", "--metric-name", "ColdStart"]);
		expect(call.slice(call.indexOf("--dimensions"), call.indexOf("--dimensions") + 3)).toEqual(["--dimensions", "Name=service,Value=coldstart-verify", "Name=operation,Value=lambda-init"]);
		expect(call[call.indexOf("--start-time") + 1]).toBe("2026-01-02T03:04:05.000Z");
		expect(call.slice(call.indexOf("--period"))).toEqual(["--period", "60", "--statistics", "Sum"]);
	});

	it("provisioned concurrency cleanup passes the alias as --qualifier and the version as --qualifier of delete-function", async () => {
		const aws = fakeAws(() => null);
		await cleanupProvisioned({ aws, names, version: "7" });
		expect(aws.calls).toEqual([
			["lambda", "delete-provisioned-concurrency-config", "--function-name", names.functionName, "--qualifier", names.alias],
			["lambda", "delete-alias", "--function-name", names.functionName, "--name", names.alias],
			["lambda", "delete-function", "--function-name", names.functionName, "--qualifier", "7"]
		]);
	});
});
