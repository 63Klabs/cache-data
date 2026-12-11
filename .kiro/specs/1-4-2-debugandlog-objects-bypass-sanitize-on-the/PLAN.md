# DebugAndLog: objects bypass sanitize() on the Powertools Logger path, and initPowertools() is never called by the package

> **Status**: Locked on 2026-12-11
> **Issue**: [ISSUE.md](ISSUE.md) ([#275](https://github.com/63Klabs/cache-data/issues/275))
> **Reviewed against**: `dev` at `64c67e8` on 2026-12-11. The issue was checked against `a4a9b63`. Four `sanitize()` specs (`1-4-2-sanitize-masks-only-part…`, `…-common-credential-labels`, `…-password-in-a-url-s`, `…-a-secret-inside-a-json`) landed around or after it. None of them touched the Powertools path.

## 1. Summary

When the Powertools Logger bridge is active, `DebugAndLog.writeLog()` hands the caller's object to `LoggerBridge.log()` unchanged, so it reaches CloudWatch as `details` with no `sanitize()` call. The console path masks the same object. The fix is one change in `writeLog()`: pass `sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() })` to the bridge, the same call the console path makes. Nothing about how Powertools itself works changes.

The second observation is also true: no code in `src/` calls `initPowertools()`, so the whole Powertools integration (logger, tracer, metrics) is inert unless an application deep-requires `src/lib/tools/PowertoolsInit.js` and calls it. That limits today's exposure to such applications. Wiring up automatic start-up is a separate behavior change and is spun off to its own issue (Decision 7). This change adds a short note to the Powertools docs so they stop claiming the integration starts on its own.

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | With the bridge active, `writeLog()` passes `obj` to `bridge.log()` without `sanitize()` | **Confirmed** | `src/lib/tools/DebugAndLog.class.js:443-480` (`bridge.log(level, message, obj)` at 479); console path calls `sanitize()` at `:519`. `LoggerBridge.log()` puts `obj` in `extra.details` as is (`src/lib/utils/LoggerBridge.js:165-183`). |
| 2 | Reproduction: `details.token` holds the whole value in `PROD`, console path prints `**********` | **Confirmed** | Probe on `64c67e8`: with `initPowertools()` called first, `CACHE_DATA_ENV=PROD` and `DEV` both wrote `"details":{"token":"EXAMPLE-not-a-real-token-0123456789",...}`. Without it, the console path wrote `'**********'` (PROD) and `'******6789'` (DEV). |
| 3 | `CACHE_DATA_POWERTOOLS=true` is needed to activate the bridge | **Not confirmed (minor)** | Not needed. `isCapabilityEnabled(null, null, true)` returns `true` (`PowertoolsInit.js:105-113`), so installed packages are enough once `initPowertools()` runs. The probe ran without the variable. |
| 4 | Nothing in `src/` calls `initPowertools()` | **Confirmed** | `grep` finds the definition only (`PowertoolsInit.js:336`). `tools/index.js:39` imports only `flushMetrics`. The 1.3.15 design called for the call in `tools/index.js` (`.kiro/specs/1-3-15-powertools-integration/design.md:69-76`) and its locked answer was "automatically at module load" (`recommendations.md:276`). The JSDoc at `PowertoolsInit.js:319` still says "Called from tools/index.js". The call was never added in `2b1e257`. |
| 5 | `docs/features/tools/powertools-integration.md` says the integration starts automatically | **Confirmed** | "Overview" and "Option 1" sections. The doc and the 1.3.15 CHANGELOG entry (`CHANGELOG.md:237`) also promise `tools.PowertoolsInit.getState()`, which is not exported (`"PowertoolsInit" in tools` is `false`). |
| 6 | `docs/features/tools/README.md` says `sanitize()` is not applied on the Powertools path | **Confirmed** | `docs/features/tools/README.md:459`, added by spec `1-4-2-sanitize-masks-only-part-of-a-secret-value` (its `design.md:610`, finding S4). |
| 7 | Fixing #4 alone would send every logged object unmasked | **Confirmed (conditional)** | Follows from #1 and #4. It is the reason this fix must land first. |
| 8 | `sanitize()` wraps a non-JSON string as `{ value: ... }` | **Confirmed** | `sanitize("plain")` returns `{"value":"plain"}`; the console path already prints that shape. |
| — | Behavior with the Powertools Lambda Layer on a deployed function | **Needs runtime verification, low value** | The layer only supplies the packages. Activation still depends on `initPowertools()` (#4), so a layer alone does not reach the bridge. Optional check after the fix: deploy a test function with the layer and an explicit `initPowertools()` call and confirm `details` is masked. Decided (Decision 11): not required for this change; optional after release. |

## 3. Current state

- **Logging flow.** `DebugAndLog.writeLog()` first asks `_getLoggerBridge()` (`DebugAndLog.class.js:13-24`), which returns `powertoolsState.logger.instance` or `null`. If a bridge is active it applies the same level filter as the console path, then calls `bridge.log()` and returns. Otherwise `baseLog()` formats `util.inspect(sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() }))` (`:519`).
- **Why the gap exists.** The bridge branch was added in 1.3.15 (`2b1e257`) before `sanitize()` had modes. Spec `1-4-2-sanitize-masks-only-part-of-a-secret-value` limited its change to the console call site (its Requirement 7.6) and recorded the bridge as finding S4.
- **LoggerBridge** (`src/lib/utils/LoggerBridge.js`) is internal (`@private`, `utils/`), a thin transport over `new Logger({ serviceName })`. It never imports `DebugAndLog` or `sanitize()`, which avoids a circular require (`DebugAndLog` lazy-loads it for the same reason).
- **Activation.** `initPowertools()` is reachable only by deep require. `package.json` has no `exports` map, so `require("@63klabs/cache-data/src/lib/tools/PowertoolsInit")` works, but nothing documents it.
- **Other data cache-data passes to Powertools.** Tracer: fixed subsegment names (`cache-read`, `cache-write`, `endpoint-request`) and caught `Error` objects via `subsegment.addError()` (`dao-cache.js:796-1026`, `dao-endpoint.js:320-381`). Metrics: fixed metric names, numeric durations and a fixed `operation` dimension (`MetricsHelper.js:196-349`). Neither carries caller data, so the Logger is the only Powertools path that needs `sanitize()`.

## 4. Review

### 4.1 Security

- **Data exposure.** Confirmed for applications that start the bridge themselves: a secret under any `sanitize()` label is written in full, in every environment. The message string is not sanitized on either path, which is already documented (`README.md:459`).
- **Exposure today is latent.** Because the package never starts the bridge, a function gets the unmasked path only if its code deep-requires `PowertoolsInit` and calls `initPowertools()`. No such call appears in the docs or examples.
- **Fail-safe mode.** `isProduction()` treats an unset or unrecognized environment as `PROD` (`DebugAndLog.class.js:180-200`), so the fix inherits Full mode by default.
- **Production log-level cap holds.** `DebugAndLog` caps production at level 2 before the bridge, so Powertools settings such as `POWERTOOLS_LOG_LEVEL=DEBUG` or debug sampling cannot surface DIAG/DEBUG objects that the cap filters out.
- **No-cost SDK options (per your scope).** Checked Powertools v2 docs (v2.33.1 docs; 2.36.0 installed):
  - Logger: `logEvent` / `POWERTOOLS_LOGGER_LOG_EVENT` default to off and only act through `injectLambdaContext()` or `logEventIfEnabled()`, which cache-data never calls. No built-in masking option was found in the TypeScript Logger. `jsonReplacerFn` could mask, but duplicating `sanitize()` there is over-engineering when cache-data is the only caller of that Logger instance.
  - Tracer: `captureResult` / `POWERTOOLS_TRACER_CAPTURE_RESPONSE` and `POWERTOOLS_TRACER_CAPTURE_ERROR` apply only to `captureMethod()` / `captureLambdaHandler()`, which cache-data does not use, and the Tracer instance is not exposed. HTTP capture is the service's own behavior; the X-Ray SDK strips query strings from recorded URLs (`node_modules/aws-xray-sdk-core/dist/lib/segments/attributes/remote_request_data.js:16`).
  - Metrics: no option relevant to sensitive data.
  - **Result: no SDK init change is recommended.**
- **Disclosure.** The issue is already public and the related finding (S4) ships in the 1.4.2 spec directory. Exposure requires an undocumented opt-in. A public fix with a Security changelog entry is proportionate; an advisory is not needed. Keep exploit detail out of the CHANGELOG entry.

### 4.2 Software engineering

- **Where to sanitize.** In the bridge branch of `writeLog()`, after the level filter. `DebugAndLog` owns the mode decision (`isProduction()`); `LoggerBridge` stays a transport with no dependency on `DebugAndLog`. Sanitizing after the filter means suppressed DEBUG/DIAG calls cost nothing, matching the console path.
- **`null` and `undefined`.** Today the bridge omits `details` for both (`LoggerBridge.js:169`). Passing them through unchanged keeps that. Sanitizing `undefined` would produce `{ message: "Error sanitizing object" }`, which the console path prints today for calls like `error(msg, err?.stack)` when the stack is missing; the bridge should not start doing that.
- **Non-object values.** Parity with the console path: a string becomes `{ value: ... }` (or a parsed, masked object if it is JSON), numbers and booleans pass through. This changes `details` from a bare string to an object for such calls, only on the bridge path.
- **`Error` objects.** `sanitize(new Error(...))` returns `{}` (JSON has no own enumerable fields). The console path already prints `{}` for this. With the fix, the bridge does too, where Powertools would otherwise serialize name, message and stack. Package code passes `error?.stack` strings, not `Error` objects (no `DebugAndLog.error(msg, err)` call in `src/`). Noted in Section 7, not changed here.
- **Backward compatibility.** No signature or export changes. Behavior changes only for applications that start the bridge themselves, and only in the masked values and the shape of non-object `details`. PATCH, consistent with the other 1.4.2 Security entries.
- **Tests that change.** None. Existing Powertools tests call `LoggerBridge.log()` directly (`test/powertools/property/logger-delegation-property-tests.jest.mjs:95` asserts `details` is the same object) and stay valid because `LoggerBridge` is unchanged. No current test drives `DebugAndLog` through an active bridge, so that path needs new tests.
- **Tests to add.**
  - Unit (`test/powertools/unit/`): activate the bridge with `TestHarness.getInternals().resetForTesting()` plus `initPowertools()` (the Powertools packages are devDependencies), spy on `bridge.instance.<level>`, and assert `details` for an object with a secret under `DEV`, `TEST`, `PROD` and no environment set; `null` and `undefined` give no `details`; a non-JSON string gives `{ value }`; a filtered-out level makes no call. Restore env and state in `afterEach`.
  - Property: for generated objects carrying labelled values, `details` deep-equals `sanitize(obj, { shouldMaskAll: isProduction() })`, the console-path output, across environments. This is a parity property, so it does not filter the generator by the asserted predicate.
- **Docs to update.** `docs/features/tools/README.md:459` (remove "sanitize() is not applied"); `powertools-integration.md` "Structured logging" (state that `details` is sanitized like console output); `LoggerBridge.log()` JSDoc (note that the caller passes sanitized data). The `writeLog()` JSDoc already says objects are sanitized, and becomes true for both paths.

### 4.3 Cloud engineering

- No infrastructure, IAM, KMS, or template impact. No new AWS calls.
- CloudWatch: affected functions see masked values in `details`. Logs Insights queries or metric filters that match raw `details.*` values stop matching, as with the other 1.4.2 entries.
- Cost and scaling: unchanged. One `sanitize()` call per emitted log line with an object, the same as the console path.
- Rollout and rollback: package version bump only; rollback is pinning 1.4.1.
- For the spin-off (Decision 7): starting Powertools automatically would, for every function with the Powertools layer or packages present, switch log output to JSON, swap the tracer provider, and start emitting EMF metrics. EMF metrics are billed as CloudWatch custom metrics. That deserves its own decision and changelog entry.

## 5. Gaps and observations

- The issue's open point "is observation 2 intended?" is answered by the 1.3.15 spec: it is a defect. Automatic start-up was the locked decision and was never implemented.
- The docs and the 1.3.15 CHANGELOG promise `tools.PowertoolsInit.getState()`, which does not exist. This belongs with the observation 2 spin-off.
- `LoggerBridge.addContext()` has no public caller either, so Lambda context enrichment described in the docs is also unreachable. Same spin-off.
- Affected versions for the CHANGELOG: the bridge branch shipped in v1.3.15, so v1.3.15 through v1.4.1, for applications that call `initPowertools()` themselves.

- The spin-off issues were filed as [#278](https://github.com/63Klabs/cache-data/issues/278) (Decision 7) and [#279](https://github.com/63Klabs/cache-data/issues/279) (Decision 10).

## 6. Proposed approach

What will be built:

1. **Code.** In `DebugAndLog.writeLog()`, bridge branch, inside `if (shouldLog)`: compute `details` as `obj` when `obj` is `null` or `undefined`, otherwise `sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() })`, and pass it to `bridge.log()`. Add a `// >!` comment like the one at `:518`. No other source file changes. `LoggerBridge`, `PowertoolsInit`, `TracingProvider`, `MetricsHelper`, and the construction of every Powertools utility stay as they are.
2. **Tests.**
   - Unit tests in `test/powertools/unit/`: activate the bridge with `TestHarness.getInternals().resetForTesting()` plus `initPowertools()`, spy on `bridge.instance.<level>`, and assert `details` for an object with a secret under `DEV`, `TEST`, `PROD` and no environment set (Full mask in `PROD` and unset, Tail mask in `DEV` and `TEST`). `null` and `undefined` give no `details`. A non-JSON string gives `{ value }`. A filtered-out level makes no Logger call. Restore env and Powertools state in `afterEach`.
   - Property test in `test/powertools/property/`: for generated objects carrying labelled values, `details` deep-equals `sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() })` across environments. The generator is not filtered by the asserted predicate.
3. **JSDoc.** `LoggerBridge.log()`: state that the caller passes data that is already sanitized. The `writeLog()` JSDoc already describes the sanitized behavior and needs no change.
4. **User docs.**
   - `docs/features/tools/README.md:459`: replace the sentence saying `sanitize()` is not applied with one saying the object is sanitized the same way when the Powertools Logger is active.
   - `docs/features/tools/powertools-integration.md`, "Structured logging": state that `details` is sanitized as console output is, and that a string becomes `{ value: ... }`.
   - Same page, near the top: a short note saying that in v1.3.15 through v1.4.2 the package does not start the integration on its own, so the automatic behavior and the `tools.PowertoolsInit` examples on the page do not apply in these versions. The rest of the page is left for the spin-off. The note links [#278](https://github.com/63Klabs/cache-data/issues/278).
5. **CHANGELOG.** One new entry under `## v1.4.2 (unreleased)`, `### Security`, titled along the lines of "`DebugAndLog` sanitizes objects sent to the Powertools Logger". It says that affected applications are those that start the integration themselves, v1.3.15 through v1.4.1. It covers the masked `details` values, the `{ value: ... }` shape for strings, and that log queries on raw `details.*` values may stop matching. It mentions the docs note in the same entry and includes no exploit detail. It ends with `[Spec: 1-4-2-debugandlog-objects-bypass-sanitize-on-the](.kiro/specs/1-4-2-debugandlog-objects-bypass-sanitize-on-the/) addresses [#275](https://github.com/63klabs/cache-data/issues/275)` and adds the PATCH sub-bullet the other 1.4.2 entries carry.

Alternatives considered and not chosen:
- **Sanitize inside `LoggerBridge.log()`**: it would make an internal transport import `DebugAndLog` (circular-require risk) and duplicate the mode policy.
- **Mask through Powertools `jsonReplacerFn`**: a per-value hook that duplicates `sanitize()` and changes how the Logger is configured.
- **Fix observation 2 in the same change**: a separate, larger behavior change (Decision 7).

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| Start Powertools automatically (call `initPowertools()` from `tools/index.js`), fix the `tools.PowertoolsInit.getState()` docs/export gap, give `addContext()` a caller, rewrite the rest of `powertools-integration.md` | Spin off, filed as [#278](https://github.com/63Klabs/cache-data/issues/278) (Decision 7) | Implements the 1.3.15 design but changes log format, tracing and metrics (cost) for every function with Powertools present. Depends on this fix. | M | M |
| `ApiRequest` passes upstream response headers to X-Ray metadata (`ApiRequest.class.js:275-285`) | Spin off, filed as [#279](https://github.com/63Klabs/cache-data/issues/279) (Decision 10) | Data cache-data hands to X-Ray. Headers such as `set-cookie` from an upstream API end up in traces unsanitized. | S | L |
| `Error` objects passed as `obj` become `{}` on both paths | Note only | Existing console behavior; package code passes stack strings. Changing it touches `sanitize()` semantics. | — | — |
| `getEnvType()` tests `DebugAndLog.nodeEnvHasChanged` without calling it (`DebugAndLog.class.js:200`), so the environment is re-read on every call | Note only | Harmless today and makes the new tests easier; unrelated to this issue. | — | — |
| `RawXRayProvider.captureHttp()` and `AWS.classes.js:36-43` pass an options object where `captureHTTPsGlobal` expects a boolean `downstreamXRayEnabled` | Note only | Only adds `traced: true` to subsegments; no data exposure. | — | — |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| Log queries on raw `details.*` values stop matching for applications that start the bridge | Stated in the CHANGELOG entry, as the other 1.4.2 entries do |
| A string `details` becomes `{ value: ... }` on the bridge path | Matches console output; stated in the docs and the CHANGELOG |
| The spin-off enables start-up before this fix ships | This fix ships in 1.4.2; the spin-off depends on it |
| The docs note goes stale when the spin-off lands | The spin-off rewrites `powertools-integration.md` and removes the note |
| Tests leak Powertools state or env between cases | `resetForTesting()` and env restore in `afterEach`, using `test/powertools/helpers/env-helper.mjs` |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| D1 | Sanitize in `DebugAndLog.writeLog()`'s bridge branch, after the level filter | `DebugAndLog` owns the mode; `LoggerBridge` stays a dependency-free transport; filtered calls cost nothing |
| D2 | Use the console path's exact call, `sanitize(obj, { shouldMaskAll: DebugAndLog.isProduction() })` | Parity; inherits the fail-safe `PROD` default |
| D3 | `null` and `undefined` pass through, so `details` is omitted; other values follow `sanitize()` output | Keeps existing bridge behavior for absent objects; parity for everything else (answers the issue's open point on non-object `details`) |
| D4 | No change to how Powertools Logger, Tracer or Metrics are constructed | No no-cost SDK option applies to data cache-data passes (Section 4.1); what the services capture on their own is out of scope |
| D5 | The message string stays unsanitized on both paths | Existing, documented behavior; out of scope |
| D6 | Ship as PATCH in v1.4.2 | Consistent with the other 1.4.2 Security entries |
| D7 (Q1: A) | Observation 2 (auto-start, `tools.PowertoolsInit` export gap, `addContext()`) goes to a separate issue, filed as #278 | Keeps this change to one code change; auto-start changes log format, tracing and metrics cost and needs its own decisions |
| D8 (Q2: A) | Add a short note to `powertools-integration.md` that v1.3.15 through v1.4.2 do not start the integration on their own. The note links the spin-off, #278 | Keeps the docs truthful in 1.4.2 without rewriting a page the spin-off changes again. The note also covers the page's `tools.PowertoolsInit` examples, which fail for the same reason |
| D9 (Q3: A) | One new Security entry; the docs note is described in the same entry, with no separate Fixed entry | One issue, one entry; easier to read |
| D10 (Q4: A) | `ApiRequest` response headers in X-Ray metadata go to a separate issue, filed as #279 | Same principle, different path and module; keeps this change small |
| D11 | The deployed-layer runtime check is not required for this change | The layer alone cannot reach the bridge (Section 2); unit tests use the real Powertools Logger package. Optional smoke test after release |

## 10. Open questions and recommendations

No open questions.
