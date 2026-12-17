"use strict";

/**
 * One-time warning written when X-Ray is requested and aws-xray-sdk-core cannot be used.
 *
 * Used by initializeXRay() in AWS.classes.js and by the RawXRayProvider constructor in
 * TracingProvider.js. Writes at most one console.warn line per process, whichever caller
 * is first. Uses console, not DebugAndLog, so AWS.classes.js gains no import of DebugAndLog.
 * Requires no other module, so no require cycle can form.
 *
 * @private
 * @module src/lib/utils/XRayUnavailableWarning
 */

const XRAY_PACKAGE = "aws-xray-sdk-core";
const XRAY_VARIABLES = Object.freeze(["CacheData_AWSXRayOn", "CACHE_DATA_AWS_X_RAY_ON"]);
const FALLBACK_MESSAGE = "Unknown error";
const WARNING_PREFIX = "[WARN] X-Ray tracing is off.";
const LINE_BREAK = /\r\n|\r|\n/;

let hasWarned = false;

/**
 * Whether a value is an Error, including one created in another realm.
 * Jest runs modules in a vm context, so instanceof alone is not enough.
 *
 * @param {*} value - Value to check
 * @returns {boolean} true when the value is an Error
 * @private
 */
function isErrorLike(value) {
	return value instanceof Error || Object.prototype.toString.call(value) === "[object Error]";
}

/**
 * Return the text up to its first line break.
 *
 * @param {*} text - Text to cut
 * @returns {string} The first line
 * @private
 */
function firstLine(text) {
	return String(text).split(LINE_BREAK)[0];
}

/**
 * Whether the error says that aws-xray-sdk-core itself cannot be found.
 * A MODULE_NOT_FOUND for another module does not count, even when the SDK is named
 * in its require stack.
 *
 * @param {*} error - The caught value
 * @returns {boolean} true when the SDK is missing
 * @private
 */
function isSdkMissing(error) {
	// >! Classify by the first line only: later lines are the require stack, which can name the SDK for another module's failure
	return isErrorLike(error)
		&& error.code === "MODULE_NOT_FOUND"
		&& typeof error.message === "string"
		&& firstLine(error.message).includes(`'${XRAY_PACKAGE}'`);
}

/**
 * Whether an environment value requests X-Ray ("true" in any case, or "1").
 * Same rule as isTrue() in AWS.classes.js for string values. Kept here so this module
 * requires nothing and no require cycle can form.
 *
 * @param {*} value - Environment value
 * @returns {boolean} true when the value requests X-Ray
 * @private
 */
function isTruthyValue(value) {
	return typeof value === "string" && (value.toLowerCase() === "true" || value === "1");
}

/**
 * Names of the X-Ray variables that requested tracing, joined for the warning text.
 * When none is truthy (a test changed process.env after load), both names are joined by " or ".
 *
 * @returns {string} The variable names
 * @private
 */
function requestingVariables() {
	const requesting = XRAY_VARIABLES.filter((name) => isTruthyValue(process.env[name]));
	if (requesting.length > 0) {
		return requesting.join(" and ");
	}
	return XRAY_VARIABLES.join(" or ");
}

/**
 * Build the single-line warning for a caught value.
 *
 * @param {*} error - The caught value
 * @returns {string} The warning line, with no line break and no require stack
 * @private
 */
function buildWarning(error) {
	if (isSdkMissing(error)) {
		return `${WARNING_PREFIX} ${requestingVariables()} requested it, but ${XRAY_PACKAGE} is not installed (${String(error.code)}). Run npm install ${XRAY_PACKAGE} in the function.`;
	}
	let detail = FALLBACK_MESSAGE;
	if (isErrorLike(error) && typeof error.message === "string") {
		const line = firstLine(error.message);
		if (line !== "") {
			detail = line;
		}
	}
	return `${WARNING_PREFIX} ${XRAY_PACKAGE} could not be initialized: ${detail}`;
}

/**
 * Reset the once-per-process state. For tests only. No package code calls it.
 *
 * @returns {void}
 * @private
 */
function resetForTesting() {
	hasWarned = false;
}

/**
 * Write one warning that X-Ray tracing is off because aws-xray-sdk-core could not be
 * loaded or initialized. Only the first call in a process writes; later calls return
 * without writing, whichever kind of warning the first call produced. Never throws.
 *
 * @param {*} error - The value caught while requiring or initializing aws-xray-sdk-core
 * @returns {boolean} true when this call wrote the warning, false otherwise
 * @private
 * @example
 * let AWSXRay = null;
 * try {
 *   AWSXRay = require("aws-xray-sdk-core");
 * } catch (error) {
 *   AWSXRay = null;
 *   warnXRayUnavailable(error);
 * }
 */
function warnXRayUnavailable(error) {
	if (hasWarned) {
		return false;
	}
	// Set first, so a failure while building or writing still counts as the one warning
	hasWarned = true;
	try {
		console.warn(buildWarning(error));
		return true;
	} catch {
		return false;
	}
}

/**
 * Test harness for accessing internal functions for testing purposes.
 * WARNING: This class is for testing only and should NEVER be used in production code.
 *
 * @private
 * @example
 * // In tests only - DO NOT use in production
 * const { TestHarness } = require("./XRayUnavailableWarning");
 * const { isSdkMissing } = TestHarness.getInternals();
 */
class TestHarness {
	/**
	 * Get access to internal functions for testing purposes.
	 * WARNING: This method is for testing only and should never be used in production.
	 *
	 * @returns {{buildWarning: function(*): string, isSdkMissing: function(*): boolean, resetForTesting: function(): void}} Object containing internal functions
	 * @private
	 * @example
	 * // In tests only - DO NOT use in production
	 * const { buildWarning, isSdkMissing, resetForTesting } = TestHarness.getInternals();
	 * const error = Object.assign(new Error("Cannot find module 'aws-xray-sdk-core'"), { code: "MODULE_NOT_FOUND" });
	 * expect(isSdkMissing(error)).toBe(true);
	 * expect(buildWarning(error)).toContain("npm install aws-xray-sdk-core");
	 * resetForTesting(); // allow the next warnXRayUnavailable() call to write
	 */
	static getInternals() {
		return {
			buildWarning,
			isSdkMissing,
			resetForTesting
		};
	}
}

module.exports = {
	warnXRayUnavailable,
	TestHarness
};
