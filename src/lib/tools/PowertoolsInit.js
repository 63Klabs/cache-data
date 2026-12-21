/**
 * PowertoolsInit - Opt-in check, environment variable parsing, and initialization
 * orchestration for AWS Lambda Powertools integration.
 * 
 * The Tools index (src/lib/tools/index.js) calls initPowertools() once at module load.
 * The integration starts only when CACHE_DATA_POWERTOOLS or a capability flag
 * (CACHE_DATA_POWERTOOLS_TRACER, CACHE_DATA_POWERTOOLS_LOGGER,
 * CACHE_DATA_POWERTOOLS_METRICS) is truthy and CACHE_DATA_POWERTOOLS is not false.
 * Otherwise the call returns at once with no require() and no output.
 * 
 * When the integration starts, this module detects the installed Powertools packages and
 * configures tracing, logging, and metrics capabilities based on environment variables
 * and package availability. It follows the same guarded initialization pattern as the
 * existing X-Ray integration in AWS.classes.js.
 * 
 * When metrics are on, initPowertools() records the ColdStart metric once, after the
 * start-up line, with the operation dimension "lambda-init", and only when
 * AWS_LAMBDA_INITIALIZATION_TYPE is "on-demand". The package loads in the Lambda Init
 * phase when it is required at module scope, so the record is written during Init.
 * 
 * Environment Variables:
 * - CACHE_DATA_POWERTOOLS: Master switch for all Powertools features
 * - CACHE_DATA_POWERTOOLS_TRACER: Individual tracer control
 * - CACHE_DATA_POWERTOOLS_LOGGER: Individual logger control
 * - CACHE_DATA_POWERTOOLS_METRICS: Individual metrics control
 * - AWS_LAMBDA_INITIALIZATION_TYPE: Set by Lambda. Read only on the Opted-in path and only
 *   when metrics are on. The ColdStart metric is recorded only when it is "on-demand"
 * 
 * @private
 * @module src/lib/tools/PowertoolsInit
 */

"use strict";

const { NoOpTracingProvider, RawXRayProvider, PowertoolsTracerProvider } = require("../utils/TracingProvider.js");
const LoggerBridge = require("../utils/LoggerBridge.js").LoggerBridge;
const MetricsHelper = require("../utils/MetricsHelper.js").MetricsHelper;

/* =============================================================================
 * Module State
 * -------------------------------------------------------------------------- */

/**
 * Guard flag ensuring initialization runs at most once.
 * @type {boolean}
 * @private
 */
let powertoolsInitialized = false;

/**
 * Internal state tracking availability and enablement of each capability.
 * @type {{tracer: {available: boolean, enabled: boolean, instance: Object|null}, logger: {available: boolean, enabled: boolean, instance: Object|null}, metrics: {available: boolean, enabled: boolean, instance: Object|null}}}
 * @private
 */
const powertoolsState = {
	tracer: { available: false, enabled: false, instance: null },
	logger: { available: false, enabled: false, instance: null },
	metrics: { available: false, enabled: false, instance: null }
};

/* =============================================================================
 * Environment Variable Parsing
 * -------------------------------------------------------------------------- */

/**
 * Parse a Powertools environment variable value into a boolean decision.
 * 
 * Values "0", "false", "no" (case-insensitive) are treated as disabled.
 * Unset, null, or empty string are treated as unset (null).
 * All other non-empty string values are treated as enabled.
 * 
 * @param {string|undefined|null} value - The environment variable value
 * @returns {boolean|null} true=enabled, false=disabled, null=unset
 * @example
 * parseEnvFlag("true")     // true
 * parseEnvFlag("1")        // true
 * parseEnvFlag("yes")      // true
 * parseEnvFlag("false")    // false
 * parseEnvFlag("0")        // false
 * parseEnvFlag("no")       // false
 * parseEnvFlag(undefined)  // null
 * parseEnvFlag("")         // null
 * parseEnvFlag("anything") // true
 */
function parseEnvFlag(value) {
	if (value === undefined || value === null || value === "") {
		return null;
	}
	const lower = value.toLowerCase();
	if (lower === "0" || lower === "false" || lower === "no") {
		return false;
	}
	return true;
}

/* =============================================================================
 * Capability Enablement Logic
 * -------------------------------------------------------------------------- */

/**
 * Determine if a specific capability is enabled based on environment variable flags
 * and package importability.
 * 
 * A capability is enabled only when all of these hold:
 * - its package is importable
 * - globalFlag is not false
 * - individualFlag is not false
 * - globalFlag or individualFlag is true
 * 
 * Unset (null) never enables a capability on its own.
 * 
 * @param {boolean|null} globalFlag - Parsed value of CACHE_DATA_POWERTOOLS
 * @param {boolean|null} individualFlag - Parsed value of the capability's own variable
 * @param {boolean} isImportable - Whether the capability's package was successfully imported
 * @returns {boolean} Whether the capability should be enabled
 * @private
 * @example
 * isCapabilityEnabled(true, null, true)   // true (master switch on)
 * isCapabilityEnabled(null, true, true)   // true (capability switch on)
 * isCapabilityEnabled(null, null, true)   // false (nothing opts in)
 * isCapabilityEnabled(true, false, true)  // false (capability switched off)
 * isCapabilityEnabled(false, true, true)  // false (master switch off)
 * isCapabilityEnabled(true, true, false)  // false (package not available)
 */
function isCapabilityEnabled(globalFlag, individualFlag, isImportable) {
	if (globalFlag === false || individualFlag === false) {
		return false;
	}
	if (globalFlag !== true && individualFlag !== true) {
		return false;
	}
	return isImportable === true;
}

/**
 * Determine whether the function opted in to the Powertools integration.
 * 
 * Opted in means at least one Powertools flag is truthy and the master flag
 * (CACHE_DATA_POWERTOOLS) is not false. Every other combination is not opted in,
 * and initPowertools() then takes the early return.
 * 
 * @param {boolean|null} globalFlag - Parsed value of CACHE_DATA_POWERTOOLS
 * @param {boolean|null} tracerFlag - Parsed value of CACHE_DATA_POWERTOOLS_TRACER
 * @param {boolean|null} loggerFlag - Parsed value of CACHE_DATA_POWERTOOLS_LOGGER
 * @param {boolean|null} metricsFlag - Parsed value of CACHE_DATA_POWERTOOLS_METRICS
 * @returns {boolean} True when the function is opted in
 * @private
 * @example
 * isOptedIn(true, null, null, null)    // true
 * isOptedIn(null, null, true, null)    // true
 * isOptedIn(null, null, null, null)    // false (nothing set)
 * isOptedIn(false, true, true, true)   // false (master switch off)
 * isOptedIn(null, false, false, false) // false (no flag is truthy)
 */
function isOptedIn(globalFlag, tracerFlag, loggerFlag, metricsFlag) {
	if (globalFlag === false) {
		return false;
	}
	return globalFlag === true || tracerFlag === true || loggerFlag === true || metricsFlag === true;
}

/* =============================================================================
 * Package Detection
 * -------------------------------------------------------------------------- */

/**
 * Attempt to require a package. Returns true if the package is importable,
 * false otherwise. Errors are silently caught.
 * 
 * @param {string} packageName - The npm package name to attempt importing
 * @returns {boolean} true if require() succeeded, false otherwise
 * @example
 * tryImport("@aws-lambda-powertools/tracer")  // true if installed
 * tryImport("nonexistent-package")            // false
 */
function tryImport(packageName) {
	try {
		require(packageName);
		return true;
	} catch {
		return false;
	}
}

/* =============================================================================
 * Capability Initialization Stubs
 * -------------------------------------------------------------------------- */

/**
 * Determine if X-Ray is enabled via the existing environment variables.
 * Checks both `CacheData_AWSXRayOn` and `CACHE_DATA_AWS_X_RAY_ON`.
 * 
 * @returns {boolean} True if either X-Ray env var is truthy
 * @private
 */
function isXRayEnvOn() {
	const val1 = process.env.CacheData_AWSXRayOn;
	const val2 = process.env.CACHE_DATA_AWS_X_RAY_ON;
	return isTruthyEnvValue(val1) || isTruthyEnvValue(val2);
}

/**
 * Check if an environment variable value is truthy.
 * Values "true", "1" (case-insensitive) are truthy.
 * 
 * @param {string|undefined|null} value - The environment variable value
 * @returns {boolean} True if the value is truthy
 * @private
 */
function isTruthyEnvValue(value) {
	if (value === undefined || value === null || value === "") {
		return false;
	}
	const lower = value.toLowerCase();
	return lower === "true" || lower === "1";
}

/**
 * Create a RawXRayProvider when X-Ray env is on and aws-xray-sdk-core loads.
 * 
 * When X-Ray env is off, no RawXRayProvider is built, so no require() and no
 * X-Ray warning happen. When X-Ray env is on and aws-xray-sdk-core cannot be loaded,
 * the RawXRayProvider constructor writes the one X-Ray warning and this function
 * returns null.
 * 
 * @param {boolean} xrayOn - Result of isXRayEnvOn()
 * @returns {RawXRayProvider|null} The provider when it holds the X-Ray SDK, null otherwise
 * @private
 * @example
 * const provider = createAvailableRawXRayProvider(isXRayEnvOn());
 * // null when X-Ray env is off, or when aws-xray-sdk-core could not be loaded
 */
function createAvailableRawXRayProvider(xrayOn) {
	if (!xrayOn) {
		return null;
	}
	const provider = new RawXRayProvider();
	return provider.isAvailable ? provider : null;
}

/**
 * Initialize the Tracer capability.
 * Selects a TracingProvider based on the following precedence rules:
 * 1. PowertoolsTracerProvider when tracer is importable and not disabled
 * 2. RawXRayProvider when X-Ray env (CacheData_AWSXRayOn or CACHE_DATA_AWS_X_RAY_ON)
 *    is true and aws-xray-sdk-core loads (the provider's isAvailable is true)
 * 3. NoOpTracingProvider otherwise
 * 
 * If PowertoolsTracerProvider construction fails (instance is null after construction),
 * writes a warning and applies rules 2 and 3: RawXRayProvider when X-Ray env is on and
 * aws-xray-sdk-core loads, NoOpTracingProvider otherwise. When NoOpTracingProvider is
 * selected on this fallback, the tracer capability is marked disabled.
 * 
 * When X-Ray env is on and aws-xray-sdk-core cannot be loaded, NoOpTracingProvider is
 * selected, the start-up line reads tracer=none, and the one X-Ray warning is written
 * by the RawXRayProvider constructor.
 * 
 * Selection reads X-Ray env at call time and nothing from AWS.classes.js.
 * 
 * Stores the selected provider in powertoolsState.tracer.instance.
 * 
 * Called only on the Opted-in path of initPowertools().
 * 
 * @private
 */
function initTracer() {
	try {
		const xrayOn = isXRayEnvOn();
		const serviceName = process.env.POWERTOOLS_SERVICE_NAME || "@63klabs/cache-data";

		if (powertoolsState.tracer.enabled) {
			// Attempt PowertoolsTracerProvider
			const provider = new PowertoolsTracerProvider(serviceName);

			if (provider.instance !== null) {
				powertoolsState.tracer.instance = provider;
				return;
			}

			// PowertoolsTracerProvider construction failed (instance is null)
			console.warn("[PowertoolsInit] PowertoolsTracerProvider initialization failed, falling back");

			const rawProvider = createAvailableRawXRayProvider(xrayOn);

			if (rawProvider !== null) {
				powertoolsState.tracer.instance = rawProvider;
			} else {
				powertoolsState.tracer.instance = new NoOpTracingProvider();
				powertoolsState.tracer.enabled = false;
			}
			return;
		}

		// Tracer not enabled via Powertools - raw X-Ray only when env is on and the SDK loads
		powertoolsState.tracer.instance = createAvailableRawXRayProvider(xrayOn) ?? new NoOpTracingProvider();
	} catch (error) {
		console.warn(`[WARN] PowertoolsInit.initTracer failed: ${error?.message || "Unknown error"}`);
		powertoolsState.tracer.instance = new NoOpTracingProvider();
		powertoolsState.tracer.enabled = false;
	}
}

/**
 * Initialize the Logger capability.
 * Creates a LoggerBridge instance with the service name derived from:
 * 1. POWERTOOLS_SERVICE_NAME environment variable (if set and non-empty)
 * 2. Default package name "@63klabs/cache-data"
 * 
 * Stores the instance in powertoolsState.logger.instance for retrieval
 * via getLoggerBridge().
 * 
 * If LoggerBridge construction fails, logs a warning and disables the logger.
 * 
 * @private
 */
function initLogger() {
	try {
		const serviceName = process.env.POWERTOOLS_SERVICE_NAME || "@63klabs/cache-data";
		const bridge = new LoggerBridge(serviceName);
		powertoolsState.logger.instance = bridge;
	} catch (error) {
		console.warn(`[WARN] PowertoolsInit.initLogger failed: ${error?.message || "Unknown error"}`);
		powertoolsState.logger.enabled = false;
	}
}

/**
 * Validate a CloudWatch metrics namespace string.
 * CloudWatch namespace rules: 1-255 characters, containing only alphanumeric characters,
 * hyphens, underscores, periods, forward slashes, and the @ symbol.
 * 
 * @param {string} namespace - The namespace string to validate
 * @returns {boolean} True if the namespace is valid, false otherwise
 * @private
 */
function isValidNamespace(namespace) {
	if (typeof namespace !== "string" || namespace.length === 0 || namespace.length > 255) {
		return false;
	}
	// CloudWatch namespace valid characters: alphanumeric, hyphens, underscores, periods,
	// forward slashes, and @ symbol (for scoped package names)
	return /^[a-zA-Z0-9._\-/@]+$/.test(namespace);
}

/**
 * Initialize the Metrics capability.
 * Creates a MetricsHelper instance with namespace derived from:
 * 1. POWERTOOLS_METRICS_NAMESPACE environment variable (if set and non-empty)
 * 2. POWERTOOLS_SERVICE_NAME environment variable (if set and non-empty)
 * 3. Default package name "@63klabs/cache-data"
 * 
 * The service name is derived from:
 * 1. POWERTOOLS_SERVICE_NAME environment variable (if set and non-empty)
 * 2. Default package name "@63klabs/cache-data"
 * 
 * Validates the namespace (1-255 chars, CloudWatch-valid characters).
 * If validation fails or MetricsHelper construction fails, logs a warning and disables metrics.
 * 
 * Stores the instance in powertoolsState.metrics.instance for retrieval via getMetricsHelper().
 * 
 * @private
 */
function initMetrics() {
	try {
		const defaultName = "@63klabs/cache-data";
		const serviceName = process.env.POWERTOOLS_SERVICE_NAME || defaultName;
		const namespace = process.env.POWERTOOLS_METRICS_NAMESPACE || serviceName;

		// Validate namespace (1-255 chars, CloudWatch-valid characters)
		if (!isValidNamespace(namespace)) {
			console.warn(`[WARN] PowertoolsInit.initMetrics: Invalid namespace "${namespace}" (must be 1-255 chars, alphanumeric/hyphens/underscores/periods/slashes/@). Metrics disabled.`);
			powertoolsState.metrics.enabled = false;
			return;
		}

		const helper = new MetricsHelper(namespace, serviceName);
		powertoolsState.metrics.instance = helper;
	} catch (error) {
		console.warn(`[WARN] PowertoolsInit.initMetrics failed: ${error?.message || "Unknown error"}`);
		powertoolsState.metrics.enabled = false;
	}
}

/**
 * Write the one start-up line of the Opted-in path with console.info.
 * Format: [PowertoolsInit] tracer=<provider name> logger=<on|off> metrics=<on|off>
 * 
 * Uses console, not DebugAndLog, so this module adds no import of DebugAndLog.
 * 
 * @returns {void}
 * @private
 * @example
 * writeSummaryLine();
 * // [PowertoolsInit] tracer=powertools-tracer logger=on metrics=off
 */
function writeSummaryLine() {
	const state = getState();
	const providerName = powertoolsState.tracer.instance?.name || "none";
	console.info(`[PowertoolsInit] tracer=${providerName} logger=${state.logger ? "on" : "off"} metrics=${state.metrics ? "on" : "off"}`);
}

/**
 * The one AWS_LAMBDA_INITIALIZATION_TYPE value that records the ColdStart metric.
 * @type {string}
 * @private
 */
const ON_DEMAND_INITIALIZATION_TYPE = "on-demand";

/**
 * Whether Lambda initialized this execution environment on demand.
 * 
 * Reads AWS_LAMBDA_INITIALIZATION_TYPE once. Returns true only when the value, with
 * surrounding whitespace removed, is exactly "on-demand" in the same case. Every other
 * value, including an absent or empty variable, "provisioned-concurrency", "snap-start"
 * and values Lambda may add later, returns false.
 * 
 * The value is compared with a fixed string and is never logged.
 * 
 * @returns {boolean} True for an on-demand execution environment
 * @private
 * @example
 * // AWS_LAMBDA_INITIALIZATION_TYPE=on-demand
 * isOnDemandInitialization(); // true
 * 
 * // AWS_LAMBDA_INITIALIZATION_TYPE=provisioned-concurrency, or unset outside Lambda
 * isOnDemandInitialization(); // false
 */
function isOnDemandInitialization() {
	// >! Reserved variable set by Lambda. Compared with a fixed string, never logged
	const value = process.env.AWS_LAMBDA_INITIALIZATION_TYPE;
	return typeof value === "string" && value.trim() === ON_DEMAND_INITIALIZATION_TYPE;
}

/**
 * Record the ColdStart metric once, while the package loads in the Lambda Init phase.
 * 
 * Does nothing unless Metrics is on: the metrics capability is enabled and the Metrics
 * helper exists and is active. Only then reads AWS_LAMBDA_INITIALIZATION_TYPE, and records
 * ColdStart (operation "lambda-init") only for an on-demand execution environment.
 * 
 * Called once, from initPowertools(), after the Summary line. Has no try/catch of its own:
 * an error goes to the handler of initPowertools(), and an emission error to the handler
 * of MetricsHelper._emit().
 * 
 * @returns {void}
 * @private
 * @example
 * // CACHE_DATA_POWERTOOLS_METRICS=true and AWS_LAMBDA_INITIALIZATION_TYPE=on-demand
 * recordColdStartAtInit();
 * // stdout: {"_aws":{...},"service":"my-service","operation":"lambda-init","ColdStart":1}
 */
function recordColdStartAtInit() {
	const helper = powertoolsState.metrics.instance;
	if (!powertoolsState.metrics.enabled || helper === null || !helper.isActive) {
		return;
	}
	if (!isOnDemandInitialization()) {
		return;
	}
	helper.recordColdStart();
}

/* =============================================================================
 * Main Initialization
 * -------------------------------------------------------------------------- */

/**
 * Initialize Powertools integration. Called once from tools/index.js at module load time.
 * 
 * Run-once guard: the first call sets the guard before any work, on both paths below.
 * Every later call returns the current state at once, reads no environment variable
 * and writes no output.
 * 
 * Reads the four CACHE_DATA_POWERTOOLS* environment variables once, then takes one of
 * two paths:
 * 
 * Early return (not opted in): CACHE_DATA_POWERTOOLS is false, or no Powertools flag
 * is truthy. The function calls no require(), selects no Tracer provider, creates no
 * Logger bridge or Metrics helper and writes no output. All three capabilities stay
 * false.
 * 
 * Opted-in path: CACHE_DATA_POWERTOOLS or a capability flag is truthy and
 * CACHE_DATA_POWERTOOLS is not false.
 * 1. Attempts to import each Powertools package independently
 * 2. Determines enabled state for each capability
 * 3. Selects exactly one Tracer provider
 * 4. Initializes the Logger and Metrics when enabled
 * 5. Writes one Summary line with console.info:
 *    [PowertoolsInit] tracer=<provider name> logger=<on|off> metrics=<on|off>
 * 6. When metrics are on (the capability is enabled and the Metrics helper is active)
 *    and AWS_LAMBDA_INITIALIZATION_TYPE, trimmed, is exactly "on-demand", records
 *    ColdStart once with operation "lambda-init", published at once as its own EMF line.
 *    Other values, and an unset variable, record nothing.
 * 
 * Warnings for failures (invalid metrics namespace, a failed capability initialization)
 * are kept on the Opted-in path.
 * 
 * This function never throws. All errors are caught and logged as warnings, and the
 * current state is returned.
 * 
 * @returns {{tracer: boolean, logger: boolean, metrics: boolean}} Current enabled state
 * @example
 * // CACHE_DATA_POWERTOOLS=true and the devDependency Powertools packages are installed
 * const state = initPowertools();
 * // state is { tracer: true, logger: true, metrics: true }
 * // Console: [PowertoolsInit] tracer=powertools-tracer logger=on metrics=on
 * // With AWS_LAMBDA_INITIALIZATION_TYPE=on-demand, one ColdStart EMF line follows
 * 
 * @example
 * // CACHE_DATA_POWERTOOLS_METRICS=true, AWS_LAMBDA_INITIALIZATION_TYPE=on-demand,
 * // only @aws-lambda-powertools/metrics installed
 * const state = initPowertools();
 * // state is { tracer: false, logger: false, metrics: true }
 * // Console: [PowertoolsInit] tracer=none logger=off metrics=on
 * // Then one EMF line with "operation":"lambda-init" and "ColdStart":1
 * 
 * @example
 * // No CACHE_DATA_POWERTOOLS* variable is set (Early return, no output)
 * const state = initPowertools();
 * // state is { tracer: false, logger: false, metrics: false }
 */
function initPowertools() {
	if (powertoolsInitialized) {
		return getState();
	}
	// Set before any work, so a later call on either path returns at once and reads nothing
	powertoolsInitialized = true;

	try {
		// Read environment variable flags once
		const globalFlag = parseEnvFlag(process.env.CACHE_DATA_POWERTOOLS);
		const tracerFlag = parseEnvFlag(process.env.CACHE_DATA_POWERTOOLS_TRACER);
		const loggerFlag = parseEnvFlag(process.env.CACHE_DATA_POWERTOOLS_LOGGER);
		const metricsFlag = parseEnvFlag(process.env.CACHE_DATA_POWERTOOLS_METRICS);

		// Early return: no require(), no Tracer provider, no Logger bridge, no Metrics helper, no output
		if (!isOptedIn(globalFlag, tracerFlag, loggerFlag, metricsFlag)) {
			return getState();
		}

		// Opted-in path. Attempt imports independently - each detection is isolated
		powertoolsState.tracer.available = tryImport("@aws-lambda-powertools/tracer");
		powertoolsState.logger.available = tryImport("@aws-lambda-powertools/logger");
		powertoolsState.metrics.available = tryImport("@aws-lambda-powertools/metrics");

		// Determine enabled state using capability enablement logic
		powertoolsState.tracer.enabled = isCapabilityEnabled(
			globalFlag, tracerFlag, powertoolsState.tracer.available
		);
		powertoolsState.logger.enabled = isCapabilityEnabled(
			globalFlag, loggerFlag, powertoolsState.logger.available
		);
		powertoolsState.metrics.enabled = isCapabilityEnabled(
			globalFlag, metricsFlag, powertoolsState.metrics.available
		);

		// Exactly one Tracer provider on the Opted-in path, whichever capabilities are enabled
		initTracer();

		// Initialize other enabled capabilities
		if (powertoolsState.logger.enabled) {
			initLogger();
		}
		if (powertoolsState.metrics.enabled) {
			initMetrics();
		}

		writeSummaryLine();

		// ColdStart once per on-demand execution environment, after the Summary line
		recordColdStartAtInit();
	} catch (error) {
		// Never throw from initialization - log warning and continue
		console.warn(`[WARN] PowertoolsInit.initPowertools failed: ${error?.message || "Unknown error"}`);
	}

	return getState();
}

/* =============================================================================
 * State Accessors
 * -------------------------------------------------------------------------- */

/**
 * Get the current Powertools state for programmatic querying.
 * Returns which capabilities are currently enabled.
 * 
 * @returns {{tracer: boolean, logger: boolean, metrics: boolean}} Enabled state for each capability
 * @example
 * const state = getState();
 * if (state.tracer) {
 *   console.log("Tracer is active");
 * }
 */
function getState() {
	return {
		tracer: powertoolsState.tracer.enabled,
		logger: powertoolsState.logger.enabled,
		metrics: powertoolsState.metrics.enabled
	};
}

/**
 * Get the active TracingProvider instance.
 * Returns the provider selected during initialization based on precedence rules:
 * PowertoolsTracerProvider > RawXRayProvider > NoOpTracingProvider.
 * 
 * @returns {Object|null} The active TracingProvider instance, or null if not yet initialized
 * @example
 * const provider = getActiveTracingProvider();
 * if (provider) {
 *   provider.instrumentClient(client);
 * }
 */
function getActiveTracingProvider() {
	return powertoolsState.tracer.instance;
}

/**
 * Get the active LoggerBridge instance.
 * Returns the LoggerBridge created during initialization, or null if logger is disabled.
 * 
 * @returns {Object|null} The active LoggerBridge instance, or null if logger is disabled
 * @example
 * const bridge = getLoggerBridge();
 * if (bridge && bridge.isActive) {
 *   bridge.log("info", "Hello", { key: "value" });
 * }
 */
function getLoggerBridge() {
	return powertoolsState.logger.instance;
}

/**
 * Get the active MetricsHelper instance.
 * Returns the MetricsHelper created during initialization, or null if metrics is disabled.
 * 
 * @returns {Object|null} The active MetricsHelper instance, or null if metrics is disabled
 * @example
 * const metrics = getMetricsHelper();
 * if (metrics && metrics.isActive) {
 *   metrics.recordCacheHit(45);
 * }
 */
function getMetricsHelper() {
	return powertoolsState.metrics.instance;
}

/* =============================================================================
 * Test Harness
 * -------------------------------------------------------------------------- */

/**
 * Test harness for accessing internal functions for testing purposes.
 * WARNING: This class is for testing only and should NEVER be used in production code.
 * 
 * @private
 */
class TestHarness {
	/**
	 * Get access to internal functions for testing purposes.
	 * WARNING: This method is for testing only and should never be used in production.
	 * 
	 * @returns {{parseEnvFlag: Function, isCapabilityEnabled: Function, isOptedIn: Function, tryImport: Function, isValidNamespace: Function, isOnDemandInitialization: Function, powertoolsState: Object, resetForTesting: Function}} Object containing internal functions
	 * @private
	 * @example
	 * // In tests only - DO NOT use in production
	 * const { parseEnvFlag, isCapabilityEnabled, isOptedIn } = TestHarness.getInternals();
	 * expect(parseEnvFlag("false")).toBe(false);
	 * expect(isOptedIn(true, null, null, null)).toBe(true);
	 */
	static getInternals() {
		return {
			parseEnvFlag,
			isCapabilityEnabled,
			isOptedIn,
			tryImport,
			isValidNamespace,
			isOnDemandInitialization,
			powertoolsState,
			/**
			 * Reset initialization state for testing. Allows initPowertools() to run again.
			 * WARNING: For testing only.
			 * @private
			 */
			resetForTesting() {
				powertoolsInitialized = false;
				powertoolsState.tracer.available = false;
				powertoolsState.tracer.enabled = false;
				powertoolsState.tracer.instance = null;
				powertoolsState.logger.available = false;
				powertoolsState.logger.enabled = false;
				powertoolsState.logger.instance = null;
				powertoolsState.metrics.available = false;
				powertoolsState.metrics.enabled = false;
				powertoolsState.metrics.instance = null;
			}
		};
	}
}

/* =============================================================================
 * Metrics Flush
 * -------------------------------------------------------------------------- */

/**
 * Publish the Powertools metrics stored since the last publish.
 * 
 * Response.finalize() calls this function. Handlers that do not use the Response
 * class can call it at the end of each invocation.
 * 
 * The first call in an execution environment turns batching on. From then on, cache
 * reads, cache writes and endpoint requests are stored, and each call writes them as
 * at most one EMF line per operation dimension value, plus one more each time a metric
 * reaches 100 values. Before the first call, and always when AWS_LAMBDA_MAX_CONCURRENCY
 * is set, each operation writes its own line and this function usually finds nothing
 * to publish. A call with no stored metrics writes nothing.
 * 
 * Does nothing unless the Powertools metrics integration is active. Never throws: if
 * publishing fails, a warning is logged and execution continues.
 * 
 * @returns {void}
 * @example
 * // At the end of a Lambda handler that does not use Response.finalize()
 * const { tools } = require("@63klabs/cache-data");
 * 
 * exports.handler = async (event) => {
 *   // ... handler logic ...
 *   tools.flushMetrics();
 *   return result;
 * };
 */
function flushMetrics() {
	try {
		const metricsHelper = getMetricsHelper();
		if (metricsHelper && metricsHelper.isActive) {
			metricsHelper.flush();
		}
	} catch (error) {
		// Never throw from flush — log warning and continue
		console.warn(`[WARN] PowertoolsInit.flushMetrics failed: ${error?.message || "Unknown error"}`);
	}
}

/* =============================================================================
 * Module Exports
 * -------------------------------------------------------------------------- */

module.exports = {
	initPowertools,
	getState,
	getActiveTracingProvider,
	getLoggerBridge,
	getMetricsHelper,
	flushMetrics,
	TestHarness
};
