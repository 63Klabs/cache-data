/**
 * Emit recorder test helper for MetricsHelper.
 *
 * The Powertools Metrics instance writes through its own Console bound to
 * process.stdout, so jest.spyOn(console, ...) does not see EMF lines. This
 * helper stubs MetricsHelper.prototype._emit and records what would have been
 * emitted instead.
 *
 * File name does not end in .jest.mjs, so Jest does not run it as a test file.
 */

import { jest } from "@jest/globals";

/**
 * Replace MetricsHelper.prototype._emit with a recorder that writes nothing.
 * Each record is { operation, metrics: [{ name, unit, value }] }.
 *
 * The recorder calls the emit callback with an arrow function argument object
 * holding only addMetric, so this.#MetricUnit inside the callback still
 * resolves on the real, active helper.
 *
 * WARNING: For tests only. Restore with jest.restoreAllMocks().
 *
 * @param {Function} MetricsHelper - The MetricsHelper class from the test's module registry
 * @returns {{records: Array<{operation: string, metrics: Array<{name: string, unit: *, value: number}>}>, spy: Object, clear: Function, coldStartRecords: Function, metricCount: Function}} The recorder. spy is the jest spy on _emit, so tests can read spy.mock.invocationCallOrder to compare order with other spies.
 * @example
 * const recorder = installEmitRecorder(MetricsHelper);
 * initPowertools();
 * expect(recorder.coldStartRecords()).toHaveLength(1);
 * expect(recorder.metricCount("ColdStart")).toBe(1);
 * recorder.clear();
 */
export function installEmitRecorder(MetricsHelper) {
	const records = [];

	const spy = jest.spyOn(MetricsHelper.prototype, "_emit").mockImplementation(function (operation, fn) {
		const metrics = [];
		fn({ addMetric: (name, unit, value) => metrics.push({ name, unit, value }) });
		records.push({ operation, metrics });
	});

	return {
		records,
		spy,
		clear() {
			records.length = 0;
		},
		coldStartRecords() {
			return records.filter((record) => record.metrics.some((metric) => metric.name === "ColdStart"));
		},
		metricCount(name) {
			return records.flatMap((record) => record.metrics).filter((metric) => metric.name === name).length;
		}
	};
}
