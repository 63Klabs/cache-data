/**
 * Markdown report of a live-verification run.
 *
 * Pure: turns a model into text. The CLI builds the model and writes the text to disk.
 * Each suite gives `renderReport()` a layout with its title, conditions and sections.
 *
 * @module scripts/lib/verify-live/report
 */

/**
 * Replace the account id in text with a placeholder.
 *
 * @param {string} text - Text that may hold the account id
 * @param {string|null|undefined} accountId - The 12-digit account id
 * @returns {string} The text with every occurrence replaced by `<account-id>`
 * @example
 * redact("arn:aws:iam::123456789012:role/x", "123456789012"); // "arn:aws:iam::<account-id>:role/x"
 */
export function redact(text, accountId) {
	if (typeof accountId !== "string" || !/^\d{12}$/.test(accountId)) {
		return String(text);
	}
	return String(text).split(accountId).join("<account-id>");
}

/**
 * Whether the account id is still in any of the texts.
 *
 * Used after `redact()` to prove that a report holds no account id.
 *
 * @param {string[]} texts - Texts to search
 * @param {string|null|undefined} accountId - The 12-digit account id
 * @returns {boolean} True when the id is valid and at least one text holds it. False when the id is not a 12-digit string
 * @example
 * accountIdLeaks(["arn:aws:iam::123456789012:role/x"], "123456789012"); // true
 */
export function accountIdLeaks(texts, accountId) {
	if (typeof accountId !== "string" || !/^\d{12}$/.test(accountId)) {
		return false;
	}
	return texts.some((text) => String(text).includes(accountId));
}

/**
 * Wrap text in a fenced code block that the text cannot close early.
 *
 * @param {string} text - Block content
 * @param {string} [language] - Fence language
 * @returns {string} The fenced block
 * @example
 * fence("a"); // "```text\na\n```"
 */
export function fence(text, language = "text") {
	const body = String(text).replace(/\n+$/, "");
	const longest = Math.max(2, ...(body.match(/`+/g) ?? []).map((run) => run.length));
	const marks = "`".repeat(longest + 1);
	return `${marks}${language}\n${body}\n${marks}`;
}

function dateOf(isoString) {
	return typeof isoString === "string" ? isoString.slice(0, 10) : "";
}

/**
 * One row of the Summary of results table.
 *
 * The first three cells come from the condition definition, so they match the table of
 * the Verification file.
 *
 * @param {Object} params - Parameters
 * @param {{id: string, anchor: string, summary: string, required: boolean}} params.definition - The condition
 * @param {{result?: {status: string}}|undefined} params.ran - The entry of the condition in the model, if it ran
 * @param {string} params.runId - Run id
 * @param {string} params.finishedAt - ISO time
 * @param {string} params.notRunText - Text of the Result cell when the condition has no result, for example `Not run`
 * @returns {string} One Markdown table row
 * @example
 * summaryRow({ definition, ran: undefined, runId: "3fa9c01b", finishedAt: "2026-12-18T10:00:00Z", notRunText: "Not run" });
 */
export function summaryRow({ definition, ran, runId, finishedAt, notRunText }) {
	const result = ran?.result ? `${ran.result.status} (script run ${runId}, ${dateOf(finishedAt)})` : notRunText;
	return `| [${definition.id}](#${definition.anchor}) | ${definition.summary} | ${definition.required ? "Yes" : "No"} | ${result} |`;
}

function conditionSection(definition, entry, notRunText) {
	const lines = [`## ${definition.title}`, ""];
	if (!entry) {
		lines.push(notRunText, "");
		return lines;
	}
	lines.push(`**Start time (UTC):** ${entry.startTime}`, "");
	if (entry.error) {
		lines.push(`**Error:** ${entry.error}`, "");
	}
	if (entry.result) {
		lines.push(`**Result:** ${entry.result.status}`, "");
		lines.push("| Check | Result | Detail |", "|-------|--------|--------|");
		for (const item of entry.result.checks) {
			lines.push(`| ${item.id} | ${item.pass ? "Pass" : "Fail"} | ${item.detail.replace(/\|/g, "\\|").replace(/\n/g, " ")} |`);
		}
		lines.push("");
		for (const note of entry.result.notes) {
			lines.push(`- Note: ${note}`);
		}
		if (entry.result.notes.length > 0) {
			lines.push("");
		}
	}
	for (const block of entry.raw ?? []) {
		lines.push(`${block.label}:`, "", fence(block.text), "");
	}
	return lines;
}

/**
 * What a suite says about the layout of its report.
 *
 * @typedef {Object} ReportLayout
 * @property {string} title - Title without the verdict, for example `ColdStart live-function verification`
 * @property {string} scriptPath - Script that the cleanup advice names, for example `scripts/verify-coldstart.mjs`
 * @property {string} resourcePrefix - Prefix of the resource names, for example `coldstart-verify-`
 * @property {ReadonlyArray<{id: string, title: string, required: boolean}>} conditions - Condition definitions, in report order
 * @property {(model: Object) => string[]} summaryRows - Rows of the Summary of results table
 * @property {(model: Object) => string|null} setupBlock - Text of the Setup results block, or null when the build did not run
 * @property {(definition: Object, model: Object) => string} notRunStatus - Value of the Result column of the Verdict table for a condition without a result, for example `Skipped` or `Not run`
 * @property {(definition: Object, model: Object) => string} notRunText - Sentence in the section of a condition that did not run
 */

/**
 * Render the Markdown report.
 *
 * @param {Object} model - Report model
 * @param {string} model.runId - Run id
 * @param {string} model.startedAt - ISO start time
 * @param {string} model.finishedAt - ISO end time
 * @param {string} model.region - Region
 * @param {string} model.runtime - Runtime
 * @param {string} model.arch - Architecture
 * @param {string|null} model.accountId - Account id, removed from the text
 * @param {number} model.exitCode - The exit code
 * @param {Object|null} model.setup - Setup values, or null when the build did not run
 * @param {Object<string, Object>} model.conditions - Per-condition entries `{ startTime, result, raw, error }`
 * @param {{ok: boolean, steps: Array<{action: string, target: string, status: string, detail?: string}>}|null} model.cleanup - Cleanup outcome
 * @param {string|null} model.fatalError - Error that stopped the run
 * @param {ReportLayout} layout - The suite's layout
 * @returns {string} Markdown, without the account id
 * @example
 * const markdown = renderReport(model, layout);
 */
export function renderReport(model, layout) {
	const lines = [];
	const verdict = model.exitCode === 0 ? "PASS" : "FAIL";
	lines.push(`# ${layout.title}: ${verdict}`, "");
	lines.push(`- Run id: \`${model.runId}\``);
	lines.push(`- Started (UTC): ${model.startedAt}`);
	lines.push(`- Finished (UTC): ${model.finishedAt}`);
	lines.push(`- Region: ${model.region}`);
	lines.push(`- Runtime and architecture: ${model.runtime}, ${model.arch}`);
	lines.push(`- Exit code: ${model.exitCode}`);
	if (model.fatalError) {
		lines.push(`- Run stopped on an error: ${model.fatalError}`);
	}
	lines.push("");

	lines.push("## Verdict", "", "| Condition | Required | Result | Failed checks |", "|-----------|----------|--------|---------------|");
	for (const definition of layout.conditions) {
		const entry = model.conditions[definition.id];
		const status = entry?.result?.status ?? layout.notRunStatus(definition, model);
		const failed = (entry?.result?.checks ?? []).filter((item) => !item.pass).map((item) => item.id).join(", ");
		lines.push(`| ${definition.id} | ${definition.required ? "Yes" : "No"} | ${status} | ${failed} |`);
	}
	lines.push("");

	lines.push("## Summary rows", "", "Replace the rows of the Summary of results table in VERIFICATION.md with these:", "", fence(layout.summaryRows(model).join("\n"), "markdown"), "");

	lines.push("## Setup results", "");
	const setup = model.setup ? layout.setupBlock(model) : null;
	if (setup !== null) {
		lines.push("Paste into the Setup results block of VERIFICATION.md:", "", fence(setup), "");
	} else {
		lines.push("The build did not run, so there are no setup values.", "");
	}

	for (const definition of layout.conditions) {
		lines.push(...conditionSection(definition, model.conditions[definition.id], layout.notRunText(definition, model)));
	}

	lines.push("## Cleanup", "");
	if (!model.cleanup) {
		lines.push("Nothing was created, so there was nothing to delete.", "");
	} else {
		for (const step of model.cleanup.steps) {
			lines.push(`- ${step.status}: ${step.action} ${step.target}${step.detail ? ` (${step.detail})` : ""}`);
		}
		lines.push("");
		if (!model.cleanup.ok) {
			lines.push(`**Some deletions failed.** Run \`node ${layout.scriptPath} --cleanup ${model.runId} --region ${model.region}\` and check the console for leftovers named \`${layout.resourcePrefix}${model.runId}\`.`, "");
		}
	}

	return redact(lines.join("\n"), model.accountId);
}
