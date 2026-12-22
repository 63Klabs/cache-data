/**
 * Unit and property tests of scripts/lib/verify-live/report.mjs and
 * scripts/lib/verify-live/plan.mjs: redaction, the account id leak check, report
 * rendering with a suite layout, and the plan building blocks.
 *
 * Pure modules. No process is started and no AWS or network call is made.
 *
 * Spec: .kiro/specs/1-4-2-powertools-metrics-one-emf-document-is-written (Requirements 12.3, 13.18, 13.19)
 */
import { describe, it, expect } from "@jest/globals";
import fc from "fast-check";
import { UNRESOLVED, environmentLine, invocationLine, renderCleanupPlan, targetLines } from "../../../scripts/lib/verify-live/plan.mjs";
import { accountIdLeaks, fence, redact, renderReport, summaryRow } from "../../../scripts/lib/verify-live/report.mjs";
import { resourceNames } from "../../../scripts/lib/verify-live/options.mjs";

const ACCOUNT_ID = "123456789012";
const RUN_ID = "3fa9c01b";

describe("redact() and accountIdLeaks()", () => {
	it("replaces every occurrence of the account id", () => {
		expect(redact(`arn:aws:iam::${ACCOUNT_ID}:role/x and ${ACCOUNT_ID}`, ACCOUNT_ID)).toBe("arn:aws:iam::<account-id>:role/x and <account-id>");
	});

	it.each([null, undefined, "", "12345", "12345678901a", "1234567890123"])("returns the text unchanged for the account id %j", (accountId) => {
		expect(redact(`x ${ACCOUNT_ID}`, accountId)).toBe(`x ${ACCOUNT_ID}`);
	});

	it("reports a leak when any text holds the id, and none when the id is absent or invalid", () => {
		expect(accountIdLeaks(["clean", `arn::${ACCOUNT_ID}:`], ACCOUNT_ID)).toBe(true);
		expect(accountIdLeaks(["clean", "also clean"], ACCOUNT_ID)).toBe(false);
		expect(accountIdLeaks([], ACCOUNT_ID)).toBe(false);
		expect(accountIdLeaks([`holds ${ACCOUNT_ID}`], null)).toBe(false);
		expect(accountIdLeaks([`holds ${ACCOUNT_ID}`], "short")).toBe(false);
	});

	it("finds no leak in a redacted text", () => {
		const text = `{"log":"role arn:aws:iam::${ACCOUNT_ID}:role/r","again":"${ACCOUNT_ID}"}`;
		expect(accountIdLeaks([text], ACCOUNT_ID)).toBe(true);
		expect(accountIdLeaks([redact(text, ACCOUNT_ID)], ACCOUNT_ID)).toBe(false);
	});
});

describe("Property: redact() removes the account id", () => {
	const digitId = fc.array(fc.integer({ min: 0, max: 9 }), { minLength: 12, maxLength: 12 }).map((digits) => digits.join(""));
	const filler = fc.constantFrom("arn:aws:iam::", ":role/x", " ", "\n", "abc", "{\"k\":", "}");

	it("replaces each id piece by <account-id>, leaves the other pieces and reports no leak afterwards", () => {
		fc.assert(
			fc.property(digitId, fc.array(fc.oneof(fc.constant(null), filler), { maxLength: 20 }), (accountId, slots) => {
				// null stands for the account id, so the expected text comes from the pieces and not from redact()
				const original = slots.map((piece) => (piece === null ? accountId : piece)).join("");
				const expected = slots.map((piece) => (piece === null ? "<account-id>" : piece)).join("");
				const actual = redact(original, accountId);
				expect(actual).toBe(expected);
				expect(accountIdLeaks([actual], accountId)).toBe(false);
				expect(accountIdLeaks([original], accountId)).toBe(slots.includes(null));
			}),
			{ numRuns: 200 }
		);
	});
});

describe("fence() and summaryRow()", () => {
	it("wraps text in a fence that is longer than any run of backticks in it", () => {
		expect(fence("a\n\n")).toBe("```text\na\n```");
		expect(fence("x ```` y", "json")).toBe("`````json\nx ```` y\n`````");
	});

	const definition = { id: "X1", anchor: "x1-first", summary: "First check", required: true };

	it("renders the result cell from the entry of the condition, or the not-run text", () => {
		expect(summaryRow({ definition, ran: { result: { status: "PASS" } }, runId: RUN_ID, finishedAt: "2026-12-19T10:00:00Z", notRunText: "Not run" }))
			.toBe(`| [X1](#x1-first) | First check | Yes | PASS (script run ${RUN_ID}, 2026-12-19) |`);
		expect(summaryRow({ definition: { ...definition, required: false }, ran: undefined, runId: RUN_ID, finishedAt: "x", notRunText: "Not run" }))
			.toBe("| [X1](#x1-first) | First check | No | Not run |");
	});
});

describe("renderReport() with a suite layout", () => {
	const layout = {
		title: "Example live verification",
		scriptPath: "scripts/example.mjs",
		resourcePrefix: "example-verify-",
		conditions: [
			{ id: "X1", title: "X1: first condition", required: true },
			{ id: "X2", title: "X2: second condition", required: false }
		],
		summaryRows: () => ["| X1 | row |"],
		setupBlock: (model) => `commit ${model.setup.commit}`,
		notRunStatus: () => "Skipped",
		notRunText: (definition) => `${definition.id} was not run.`
	};

	const baseModel = () => ({
		runId: RUN_ID,
		startedAt: "2026-12-19T10:00:00.000Z",
		finishedAt: "2026-12-19T10:05:00.000Z",
		region: "us-east-1",
		runtime: "nodejs22.x",
		arch: "x86_64",
		accountId: ACCOUNT_ID,
		exitCode: 0,
		setup: { commit: "abc1234" },
		conditions: {
			X1: {
				startTime: "2026-12-19T10:01:00.000Z",
				result: { status: "PASS", checks: [{ id: "one", pass: true, detail: "fine" }, { id: "two", pass: false, detail: "a | b\nc" }], notes: ["be careful"] },
				raw: [{ label: "Log line", text: `{"role":"arn:aws:iam::${ACCOUNT_ID}:role/r"}` }]
			}
		},
		cleanup: { ok: true, steps: [{ action: "delete function", target: "f", status: "deleted" }, { action: "delete role", target: "r", status: "absent", detail: "gone" }] },
		fatalError: null
	});

	it("never holds the account id, even when a raw log line does, and shows <account-id> in its place", () => {
		const markdown = renderReport(baseModel(), layout);
		expect(accountIdLeaks([markdown], ACCOUNT_ID)).toBe(false);
		expect(markdown).toContain("arn:aws:iam::<account-id>:role/r");
	});

	it("writes the title with the verdict, the verdict table and the per-condition sections", () => {
		const markdown = renderReport(baseModel(), layout);
		expect(markdown.split("\n")[0]).toBe("# Example live verification: PASS");
		expect(markdown).toContain("| X1 | Yes | PASS | two |");
		expect(markdown).toContain("| X2 | No | Skipped |  |");
		expect(markdown).toContain("| two | Fail | a \\| b c |");
		expect(markdown).toContain("- Note: be careful");
		expect(markdown).toContain("X2 was not run.");
		expect(markdown).toContain("Paste into the Setup results block of VERIFICATION.md:");
		expect(markdown).toContain("commit abc1234");
		expect(markdown).toContain("- absent: delete role r (gone)");
	});

	it("says FAIL with the fatal error, and omits the setup block when the build did not run", () => {
		const model = { ...baseModel(), exitCode: 3, setup: null, conditions: {}, cleanup: null, fatalError: "npm pack failed" };
		const markdown = renderReport(model, layout);
		expect(markdown.split("\n")[0]).toBe("# Example live verification: FAIL");
		expect(markdown).toContain("- Run stopped on an error: npm pack failed");
		expect(markdown).toContain("The build did not run, so there are no setup values.");
		expect(markdown).toContain("Nothing was created, so there was nothing to delete.");
	});

	it("names the cleanup command and the resource name when a deletion failed", () => {
		const model = { ...baseModel(), exitCode: 4, cleanup: { ok: false, steps: [{ action: "delete role", target: "r", status: "failed" }] } };
		const markdown = renderReport(model, layout);
		expect(markdown).toContain(`node scripts/example.mjs --cleanup ${RUN_ID} --region us-east-1`);
		expect(markdown).toContain(`example-verify-${RUN_ID}`);
	});
});

describe("plan building blocks", () => {
	it("targetLines() prints the unresolved account and caller in a dry run and the identity otherwise", () => {
		const dry = targetLines({ identity: null, region: null, profile: null, runId: RUN_ID });
		expect(dry).toEqual([
			`  Account:      ${UNRESOLVED} (aws sts get-caller-identity)`,
			`  Caller:       ${UNRESOLVED}`,
			`  Region:       ${UNRESOLVED}`,
			"  Profile:      (default credentials)",
			`  Run id:       ${RUN_ID}`
		]);
		const real = targetLines({ identity: { account: ACCOUNT_ID, arn: "arn:x" }, region: "us-east-1", profile: "dev", runId: RUN_ID });
		expect(real[0]).toBe(`  Account:      ${ACCOUNT_ID}`);
		expect(real[1]).toBe("  Caller:       arn:x");
		expect(real[3]).toBe("  Profile:      dev");
	});

	it("environmentLine() and invocationLine() describe a condition", () => {
		expect(environmentLine({ VERIFY_RUN: "m1", A: "b" })).toBe("      environment: VERIFY_RUN=m1 A=b");
		expect(invocationLine({ invocations: 5, mode: "sequential" })).toBe("      invocations: 5 one after another");
		expect(invocationLine({ invocations: 3, mode: "parallel" })).toBe("      invocations: 3 at the same time");
	});

	it("renderCleanupPlan() lists only the exact names of the run and the extra targets", () => {
		const names = resourceNames("example-verify-", RUN_ID);
		const plan = renderCleanupPlan({ title: "Example: cleanup", runId: RUN_ID, names, region: "us-east-1", identity: null, functionNote: " (with its aliases)", extraTargets: ["  Extra            thing"] });
		const lines = plan.split("\n");
		expect(lines[0]).toBe("Example: cleanup");
		expect(plan).toContain(`  Account:  ${UNRESOLVED}`);
		expect(plan).toContain("  Region:   us-east-1");
		expect(plan).toContain(`  Lambda function  example-verify-${RUN_ID} (with its aliases)`);
		expect(plan).toContain(`  Log group        /aws/lambda/example-verify-${RUN_ID}`);
		expect(plan).toContain(`  IAM role         example-verify-${RUN_ID} (after detaching AWSLambdaBasicExecutionRole)`);
		expect(lines.indexOf("  Extra            thing")).toBeGreaterThan(lines.findIndex((line) => line.startsWith("  IAM role")));
		expect(plan).toContain("Nothing else is listed, scanned or deleted.");
		expect(plan).not.toContain("aws ");
	});

	it("renderCleanupPlan() shows the account when it is known", () => {
		const names = resourceNames("example-verify-", RUN_ID);
		const plan = renderCleanupPlan({ title: "t", runId: RUN_ID, names, region: null, identity: { account: ACCOUNT_ID, arn: "a" } });
		expect(plan).toContain(`  Account:  ${ACCOUNT_ID}`);
		expect(plan).toContain(`  Region:   ${UNRESOLVED}`);
	});
});
