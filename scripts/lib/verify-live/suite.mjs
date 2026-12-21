/**
 * The definition of a live-verification suite and the check that it is complete.
 *
 * A script (`scripts/verify-coldstart.mjs`, `scripts/verify-metrics-batching.mjs`) passes a
 * suite to `runLiveVerification()` of `cli.mjs`. `assertSuite()` runs first, so a missing
 * field stops the script before anything runs or is created.
 *
 * Pure module: no I/O.
 *
 * @module scripts/lib/verify-live/suite
 */

/**
 * What a live-verification script passes to runLiveVerification().
 *
 * @typedef {Object} LiveSuite
 * @property {string} title - First line of the plan and the report, for example "ColdStart live-function verification"
 * @property {string} scriptPath - Printed in commands, for example "scripts/verify-coldstart.mjs"
 * @property {string} resourcePrefix - Prefix of the role and function name, for example "coldstart-verify-"
 * @property {string} usage - Text for --help and option errors
 * @property {(argv: string[], env: Object) => Object} parseArgs - Suite options on top of the shared ones
 * @property {(runId: string) => Object} resourceNames - Names of the run's resources
 * @property {{role: string, function: string}} descriptions - IAM and Lambda description strings
 * @property {boolean} listAliases - Whether cleanup lists and deletes aliases
 * @property {Object} build - { functionPackageName, handlerSource, installPackages, forbiddenPackages, checkFix }
 * @property {(build: Object, names: Object) => Object} setupFromBuild - Values of the Setup results block
 * @property {(options: Object) => Array<Object>} selectConditions - Conditions to run
 * @property {(definition: Object, context: {runId: string, names: Object}) => Object<string, string>} buildEnvironment - All Lambda variables of a condition. The runner passes the run id and the names; a suite may ignore them
 * @property {Object<string, string>} queries - Logs Insights queries by name
 * @property {(id: string) => string[]} queryNames - Queries a condition needs
 * @property {Object} hooks - Optional beforeCondition, runSteps, isComplete and afterCollect
 * @property {(id: string, collected: Object) => Object} evaluateCondition - Pure evaluator
 * @property {(id: string, checks: Array<Object>) => Object} makeResult - Result builder
 * @property {(results: Object, options: Object) => 0|1} exitCodeFor - Verdict rule
 * @property {Function} renderPlan - Plan text
 * @property {Function} renderCleanupPlan - Cleanup plan text
 * @property {(id: string, collected: Object) => Array<Object>} rawBlocks - Raw outputs of a condition
 * @property {(model: Object) => string} renderReport - Markdown report
 * @property {(model: Object) => string[]} summaryRows - Rows for the Summary of results table
 * @property {(options: Object) => Object} reportExtras - Model fields after accountId, for example { withC6 }
 * @property {boolean} failOnAccountIdInReport - Exit 1 when the account id survives redaction
 * @property {string} tmpPrefix - mkdtemp prefix
 */

/** Fields that must be a non-empty string. */
const STRING_FIELDS = Object.freeze(["title", "scriptPath", "resourcePrefix", "usage", "tmpPrefix"]);

/** Fields that must be a function. */
const FUNCTION_FIELDS = Object.freeze([
	"parseArgs",
	"resourceNames",
	"setupFromBuild",
	"selectConditions",
	"buildEnvironment",
	"queryNames",
	"evaluateCondition",
	"makeResult",
	"exitCodeFor",
	"renderPlan",
	"renderCleanupPlan",
	"rawBlocks",
	"renderReport",
	"summaryRows",
	"reportExtras"
]);

/** Fields that must be a boolean. */
const BOOLEAN_FIELDS = Object.freeze(["listAliases", "failOnAccountIdInReport"]);

/** Functions that the optional `hooks` object may hold. */
const HOOK_NAMES = Object.freeze(["beforeCondition", "runSteps", "isComplete", "afterCollect"]);

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Check that a suite holds every required field with the right kind of value.
 *
 * It does not call any of the functions. It lists every problem at once, so one run of
 * the script shows all of them.
 *
 * @param {LiveSuite} suite - The suite to check
 * @returns {LiveSuite} The same suite, so a call can wrap the definition
 * @throws {Error} When a required field is missing or has the wrong kind of value. The message names every such field
 * @example
 * assertSuite(COLDSTART_SUITE);
 */
export function assertSuite(suite) {
	if (!isPlainObject(suite)) {
		throw new Error("Invalid live-verification suite: the suite must be an object");
	}
	const problems = [];

	for (const name of STRING_FIELDS) {
		if (typeof suite[name] !== "string" || suite[name] === "") {
			problems.push(`${name} (non-empty string)`);
		}
	}
	for (const name of FUNCTION_FIELDS) {
		if (typeof suite[name] !== "function") {
			problems.push(`${name} (function)`);
		}
	}
	for (const name of BOOLEAN_FIELDS) {
		if (typeof suite[name] !== "boolean") {
			problems.push(`${name} (boolean)`);
		}
	}

	if (!isPlainObject(suite.descriptions) || typeof suite.descriptions.role !== "string" || typeof suite.descriptions.function !== "string") {
		problems.push("descriptions ({ role: string, function: string })");
	}

	const build = suite.build;
	if (!isPlainObject(build)) {
		problems.push("build (object)");
	} else {
		for (const name of ["functionPackageName", "handlerSource"]) {
			if (typeof build[name] !== "string" || build[name] === "") {
				problems.push(`build.${name} (non-empty string)`);
			}
		}
		for (const name of ["installPackages", "forbiddenPackages"]) {
			if (!Array.isArray(build[name])) {
				problems.push(`build.${name} (array)`);
			}
		}
		if (typeof build.checkFix !== "function") {
			problems.push("build.checkFix (function)");
		}
	}

	if (!isPlainObject(suite.queries)) {
		problems.push("queries (object of query strings)");
	} else if (Object.values(suite.queries).some((query) => typeof query !== "string")) {
		problems.push("queries (every value must be a string)");
	}

	if (suite.hooks !== undefined) {
		if (!isPlainObject(suite.hooks)) {
			problems.push("hooks (object)");
		} else {
			for (const name of HOOK_NAMES) {
				if (suite.hooks[name] !== undefined && typeof suite.hooks[name] !== "function") {
					problems.push(`hooks.${name} (function)`);
				}
			}
		}
	}

	if (problems.length > 0) {
		throw new Error(`Invalid live-verification suite. Missing or invalid: ${problems.join(", ")}`);
	}
	return suite;
}
