/**
 * Markdown report of a verification run.
 *
 * Pure: turns a model into text. The runner builds the model, and `verify-coldstart.mjs`
 * writes the text to disk.
 *
 * @module scripts/lib/verify-coldstart/report
 */

import { CONDITIONS } from "./conditions.mjs";
import { initLinesText } from "./log-analysis.mjs";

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
 * Rows for the Summary of results table of VERIFICATION.md.
 *
 * The first three cells of each row come from `conditions.mjs`, so they match the table.
 *
 * @param {Object} model - Report model
 * @param {string} model.runId - Run id
 * @param {string} model.finishedAt - ISO time
 * @param {boolean} model.withC6 - Whether C6 was requested
 * @param {Object<string, {result: import("./evaluators.mjs").ConditionResult}>} model.conditions - Conditions that ran
 * @returns {string[]} One Markdown table row per condition
 * @example
 * summaryRows({ runId: "3fa9c01b", finishedAt: "2026-12-18T10:00:00Z", withC6: false, conditions: {} })[0];
 */
export function summaryRows(model) {
	return CONDITIONS.map((definition) => {
		const ran = model.conditions[definition.id];
		let result;
		if (ran?.result) {
			result = `${ran.result.status} (script run ${model.runId}, ${dateOf(model.finishedAt)})`;
		} else if (!definition.required && !model.withC6) {
			result = "Skipped (--with-c6 not given)";
		} else {
			result = "Not run";
		}
		return `| [${definition.id}](#${definition.anchor}) | ${definition.summary} | ${definition.required ? "Yes" : "No"} | ${result} |`;
	});
}

/**
 * The values of the Setup results block of VERIFICATION.md.
 *
 * @param {Object} setup - Setup values
 * @param {string} setup.commit - Output of `git rev-parse --short HEAD`
 * @param {string} setup.treeStatus - Output of `git status --short`
 * @param {number} setup.markWarmCount - Lines with `markWarm`
 * @param {number} setup.lambdaInitCount - Lines with `lambda-init`
 * @param {string} setup.npmLs - Output of `npm ls @aws-lambda-powertools/metrics`
 * @param {string} setup.functionName - Function name
 * @param {string} setup.region - Region
 * @param {string} setup.runtime - Runtime
 * @param {string} setup.arch - Architecture
 * @returns {string} Lines to paste into the block
 * @example
 * setupResultsBlock({ commit: "a63cee3", treeStatus: "", markWarmCount: 0, lambdaInitCount: 3, npmLs: "", functionName: "f", region: "r", runtime: "nodejs22.x", arch: "x86_64" });
 */
export function setupResultsBlock(setup) {
	const tree = setup.treeStatus.trim() === "" ? "clean" : setup.treeStatus.trim();
	return [
		`Commit (git rev-parse --short HEAD): ${setup.commit}`,
		`Working tree clean (git status --short output, or "clean"): ${tree}`,
		`markWarm count (expected 0): ${setup.markWarmCount}`,
		`lambda-init count (expected 1 or more): ${setup.lambdaInitCount}`,
		`npm ls @aws-lambda-powertools/metrics: ${setup.npmLs.trim()}`,
		`Function name: ${setup.functionName} (deleted at the end of the run)`,
		`Region: ${setup.region}`,
		`Runtime: ${setup.runtime}`,
		`Architecture: ${setup.arch}`,
		"Log format: Text"
	].join("\n");
}

function json(value) {
	return JSON.stringify(value, null, 2);
}

function streamsText(streams) {
	if (!streams || streams.length === 0) {
		return "(no log stream found)";
	}
	return streams.map((stream) => `Log stream: ${stream.name}\n${initLinesText(stream)}`).join("\n\n");
}

/**
 * The raw outputs of a condition, in the order of the condition's results block in VERIFICATION.md.
 *
 * @param {string} id - "C1" to "C6"
 * @param {Object} collected - Collected data of the condition
 * @returns {Array<{label: string, text: string}>} Labeled raw outputs
 * @example
 * rawBlocks("C5", { responses: [], streams: [], queries: { D: [] } }).length; // 3
 */
export function rawBlocks(id, collected) {
	const responses = { label: "Responses from the invocations", text: json(collected.responses ?? []) };
	const streams = { label: "Log stream name, and its lines from INIT_START through the first START RequestId:", text: streamsText(collected.streams) };
	const query = (name) => ({ label: `Query ${name} output`, text: json(collected.queries?.[name] ?? []) });
	switch (id) {
		case "C1":
			return [responses, streams, query("A"), query("B")];
		case "C2":
			return [responses, query("A"), query("B"), query("C")];
		case "C3":
			return [
				responses,
				query("A"),
				query("B"),
				{ label: "`get-metric-statistics` output for `operation=lambda-init`", text: json(collected.metrics?.lambdaInit ?? []) },
				{ label: "`get-metric-statistics` output for `operation=endpoint-request`", text: json(collected.metrics?.endpointRequest ?? []) }
			];
		case "C4":
		case "C5":
			return [responses, streams, query("D")];
		case "C6":
			return [{ label: "Published version number", text: String(collected.version ?? "") }, responses, streams, query("A")];
		default:
			return [responses];
	}
}

function conditionSection(definition, entry) {
	const lines = [`## ${definition.title}`, ""];
	if (!entry) {
		lines.push(definition.required ? "Not run." : "Not run (`--with-c6` was not given).", "");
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
 * @param {boolean} model.withC6 - Whether C6 was requested
 * @param {number} model.exitCode - The exit code
 * @param {Object|null} model.setup - Setup values, or null when the build did not run
 * @param {Object<string, Object>} model.conditions - Per-condition entries `{ startTime, result, raw, error }`
 * @param {{ok: boolean, steps: Array<{action: string, target: string, status: string, detail?: string}>}|null} model.cleanup - Cleanup outcome
 * @param {string|null} model.fatalError - Error that stopped the run
 * @returns {string} Markdown, without the account id
 * @example
 * const markdown = renderReport(model);
 */
export function renderReport(model) {
	const lines = [];
	const verdict = model.exitCode === 0 ? "PASS" : "FAIL";
	lines.push(`# ColdStart live-function verification: ${verdict}`, "");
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
	for (const definition of CONDITIONS) {
		const entry = model.conditions[definition.id];
		const status = entry?.result?.status ?? (!definition.required && !model.withC6 ? "Skipped" : "Not run");
		const failed = (entry?.result?.checks ?? []).filter((item) => !item.pass).map((item) => item.id).join(", ");
		lines.push(`| ${definition.id} | ${definition.required ? "Yes" : "No"} | ${status} | ${failed} |`);
	}
	lines.push("");

	lines.push("## Summary rows", "", "Replace the rows of the Summary of results table in VERIFICATION.md with these:", "", fence(summaryRows(model).join("\n"), "markdown"), "");

	lines.push("## Setup results", "");
	if (model.setup) {
		lines.push("Paste into the Setup results block of VERIFICATION.md:", "", fence(setupResultsBlock({ ...model.setup, region: model.region, runtime: model.runtime, arch: model.arch })), "");
	} else {
		lines.push("The build did not run, so there are no setup values.", "");
	}

	for (const definition of CONDITIONS) {
		lines.push(...conditionSection(definition, model.conditions[definition.id]));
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
			lines.push(`**Some deletions failed.** Run \`node scripts/verify-coldstart.mjs --cleanup ${model.runId} --region ${model.region}\` and check the console for leftovers named \`coldstart-verify-${model.runId}\`.`, "");
		}
	}

	return redact(lines.join("\n"), model.accountId);
}
