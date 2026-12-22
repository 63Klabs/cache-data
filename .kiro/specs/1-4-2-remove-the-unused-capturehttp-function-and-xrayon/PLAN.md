# Remove the unused captureHttp() function and #XRayOn getter from AWS.classes.js

> **Status**: Locked, 2026-12-21
> **Issue**: [ISSUE.md](ISSUE.md) ([#292](https://github.com/63Klabs/cache-data/issues/292))
> **Reviewed against**: `dev` at `97addac` on 2026-12-21

## 1. Summary

`src/lib/tools/AWS.classes.js` holds two pieces of private code that nothing uses: the module-level function `captureHttp()` and the private static getter `AWS.#XRayOn`. Both are confirmed unused by search and by ESLint. Removing them changes no runtime behavior, no export, and no type declaration. The fix deletes the two members and their JSDoc, drops the unused `catch (error)` binding in `instrumentClient()` so the file reports no ESLint errors (D1), and relies on the existing test suite to show that nothing else moved (D3). The provider-level `captureHttp()` methods stay until #290 (D2), and the change gets no CHANGELOG entry (D4).

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | `captureHttp()` in `AWS.classes.js` has no caller | **Confirmed** | Defined at `src/lib/tools/AWS.classes.js:122-130`. A repository search finds no call to the module function. Every other `captureHttp` hit is the `TracingProvider` method (`src/lib/utils/TracingProvider.js:52`, `:151`, `:283`) or a test of that method. ESLint reports `'captureHttp' is defined but never used` at `:122`. |
| 2 | The private static getter `#XRayOn` is never read | **Confirmed** | Defined at `AWS.classes.js:230-236`. No read of `#XRayOn` exists in the file, and private names cannot be read from outside the class. ESLint reports `'#XRayOn' is defined but never used` (`no-unused-private-class-members`) at `:234`. |
| 3 | HTTP capture on the direct path happens in `initializeXRay()` | **Confirmed** | `AWSXRay.captureHTTPsGlobal()` for `http` and `https` at `AWS.classes.js:44-45`, run at module load when `USE_XRAY` is true (`:656-658`). |
| 4 | The Powertools path uses its own provider | **Partially confirmed** | The provider is chosen by `PowertoolsInit` and reached through `getTracingProvider()` (`AWS.classes.js:68-76`), which `instrumentClient()` still uses (`:92`). But no code in `src/` calls `provider.captureHttp()` either, so the provider path does not do HTTP capture through that method. On the Raw X-Ray provider path, HTTP is still patched by `initializeXRay()` at load, because the provider is selected only when the same X-Ray variables are set. Neither point changes the outcome: removing the module function affects no path. See Section 7, item R2. |
| 5 | Both are private, so removing them changes no behavior | **Confirmed** | `module.exports` (`AWS.classes.js:659-665`) exports `AWS`, `Aws`, `AWSXRay` and `AwsXRay` only. `captureHttp` is a module-scoped function and `#XRayOn` is a `#` private member. Neither appears in `src/lib/tools/index.js` or the type declarations. The getter's only effect would be a call to `initializeXRay()`, and it is never invoked, so no side effect is lost. |

Line numbers in the source spec's PLAN.md (`:119-127`, `:228-230`) were taken before spec `1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray` added the `warnXRayUnavailable` import. The code itself is unchanged; the lines moved by three to six.

No claim needs runtime verification.

## 3. Current state

- **Origin.** Both members arrived with the Powertools integration (`2b1e257`, "feature: added Lambda Power Tools [#228]"). The 1.3.15 design (`.kiro/specs/1-3-15-powertools-integration/design.md:244-360`) defined `captureHttp()` as part of the `TracingProvider` interface. The module-level wrapper in `AWS.classes.js` was written to dispatch to it, but no call site was ever added. Its JSDoc says "This is called during initializeXRay() for backwards compatibility" (`AWS.classes.js:117`), which is not true: `initializeXRay()` (`:35-53`) does not call it.
- **Prior deferrals.** Spec `1-4-0-convert-aws-to-lazy-accessors` listed the removal as out of scope (`requirements.md:237`) and as a follow-up (`design.md:521`), and recorded an ESLint baseline of 4 errors in this file, two of them these members (`design.md:38`). Spec `1-4-2-x-ray-tracing-turns-off-silently-when-aws-xray` noticed them again (`PLAN.md:51`), kept them out of scope (`requirements.md:21`, Requirement 14.6) and drafted this issue (D10). That spec's tasks are all complete, so this spec does not overlap with open work on the file.
- **ESLint today.** `npx eslint src/lib/tools/AWS.classes.js` reports 3 errors: the unused `catch (error)` binding in `instrumentClient()` at `:101`, `captureHttp` at `:122`, and `#XRayOn` at `:234`. The other unused binding from the 1.4.0 baseline is already gone. `npm run lint` exists (`package.json:71`) but is not run in CI.
- **JSDoc layout constraint.** The 1.4.0 design (`design.md:410-413`) warns that no JSDoc block may end directly before `constructor() {}`, because the regexes in `test/documentation/property/` would then start checking the constructor. After `#XRayOn` is removed, the `#secretsSdk` JSDoc block ends before `static #secretsSdk = null;`, not before the constructor. The patterns (for example `test/documentation/property/jsdoc-no-hallucination-tests.jest.mjs:136`) need `(` after the name, and `= null;` does not match, so the constraint still holds.
- **Baseline.** `test/documentation`, `test/tools` and `test/powertools` pass on `97addac`: 64 suites, 1,015 tests.

## 4. Review

### 4.1 Security

- No trust boundary, input, secret or IAM permission is touched. Removing unreachable code shrinks the surface slightly and removes no control.
- The `#XRayOn` getter would have triggered `initializeXRay()`, which loads `aws-xray-sdk-core` and patches `http` and `https` globally. Since it is never read, that path cannot run, and removing it removes nothing that could fail open or closed.
- Not a security weakness; no disclosure handling is needed.

### 4.2 Software engineering

- **Backward compatibility.** No exported symbol, signature, default or environment variable changes. This is a PATCH under AGENTS.md section 2.2 ("internal improvements").
- **Misleading documentation goes with it.** The `captureHttp()` JSDoc describes a call from `initializeXRay()` that does not exist. Deleting the function removes that false statement.
- **Keep `getTracingProvider()`.** It stays in use by `instrumentClient()` (`:92`). Only `captureHttp()` is removed from the "TracingProvider Integration" section.
- **Tests.** No test reads either member. Tests that read `AWS.classes.js` as text (`test/migration/property/test-migration-completeness-property-tests.jest.mjs:123`, `test/powertools/integration/backwards-compatibility-tests.jest.mjs:322`) mention the file only in comments or exclusions. Behavior is covered by `test/tools/aws-xray-load-tests.jest.mjs`, `aws-xray-diagnostics-tests.jest.mjs` and `aws-classes-tests.jest.mjs`. No new test is added (D3).
- **Style.** Tabs, double quotes, semicolons. The `catch` fix (D1) follows the bare `catch {` already used in `getTracingProvider()` (`:72`). Optional catch binding is supported on every Node.js version the package supports (>= 20).

### 4.3 Cloud engineering

- No template, IAM, KMS or stage change. Lambda cold-start work is unchanged: neither member runs today.
- Observability is unchanged. X-Ray HTTP subsegments still come from `initializeXRay()` on the direct path and on the Raw X-Ray provider path.
- Rollout and rollback are a normal package release. There is nothing to verify in a deployed stage.

## 5. Gaps and observations

- The issue does not mention the third ESLint error in the same file, the unused `catch (error)` in `instrumentClient()` (`:101`). Included (D1).
- The issue does not mention that the `TracingProvider` implementations' own `captureHttp()` methods (`TracingProvider.js:52`, `:151-163`, `:283`) also have no caller in `src/`. They are internal (`src/lib/utils/`, not exported), but they are part of an interface the 1.3.15 design specified and that tests in `test/powertools/unit/tracing-provider-tests.jest.mjs` and `test/powertools/property/error-resilience-property-tests.jest.mjs` assert. Left in place and noted for #290 (D2).
- AGENTS.md section 2.3 says all changes include tests. For a pure deletion of unreachable private code, the meaningful check is that the existing suite still passes. No new test (D3).
- AGENTS.md asks for CHANGELOG entries for user-facing changes, and this change has no user-facing effect. No entry (D4).
- `TODO.md:16` tracks this issue. Ticking it is the maintainer's call and is listed as a note.
- The `xrayInitialized` JSDoc (`AWS.classes.js:28-33`) documents `@returns {object|null}` on a boolean variable. Noted only (Section 7, R4).

## 6. Proposed approach

In `src/lib/tools/AWS.classes.js`, locating each edit by symbol rather than by line number:

1. Delete the `captureHttp()` JSDoc block and function (`:109-130`). Keep the "TracingProvider Integration" banner, `getTracingProvider()` and `instrumentClient()`.
2. Delete the `#XRayOn` JSDoc block and getter (`:230-236`). Keep `static #secretsSdk = null;` as the last declaration before `constructor() {}`, so no JSDoc block ends directly before the constructor.
3. In `instrumentClient()`, change `catch (error) {` to `catch {` (`:101`). The catch body, `return client;`, is unchanged (D1).

No other file in `src/`, `test/` or `docs/` changes. The `TracingProvider` implementations and their tests are not touched (D2).

Verification:

- `npx eslint src/lib/tools/AWS.classes.js` reports 0 errors.
- `npm test -- test/documentation/` and `node scripts/audit-documentation.mjs` pass.
- `npm test` passes with no edits to existing tests.
- No new test is added. The tasks record the reason: the change deletes unreachable private code, and the behavior it keeps is covered by `test/tools/aws-xray-load-tests.jest.mjs`, `aws-xray-diagnostics-tests.jest.mjs` and `aws-classes-tests.jest.mjs` (D3).
- Final task: repeat the `CHANGELOG.md` version lookup from `.kiro/steering/changelog-convention-package.md`, confirm `## v1.4.2 (unreleased)` is still open, and add no entry (D4).

Alternatives considered:

- **Wire `captureHttp()` up instead of deleting it.** HTTP is already patched by `initializeXRay()`. Calling the provider method as well would patch `http` and `https` a second time on the Raw X-Ray path. Rejected.
- **Mark them `@deprecated` first.** Deprecation applies to public API. Neither member is reachable by users. Rejected.

## 7. Related improvements

| Item | Class (Include / Spin off / Note) | Rationale | Effort | Risk |
|------|-----------------------------------|-----------|--------|------|
| R1. Unused `catch (error)` binding in `instrumentClient()` (`:101`) | Include (D1) | Same file, same kind of cleanup, leaves `AWS.classes.js` with no ESLint errors | S | L |
| R2. `TracingProvider.captureHttp()` methods with no caller in `src/` | Note (D2) | Internal, but an interface method with tests. Revisit when #290 designs the OpenTelemetry provider | M | L |
| R3. Tick `TODO.md:16` | Note | Maintainer's tracking file | S | L |
| R4. `xrayInitialized` JSDoc says `@returns {object|null}` for a boolean (`:28-33`) | Note | Private, inaccurate but harmless. Not included (D1 covers the `catch` binding only) | S | L |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| A documentation-test regex starts matching a different block after the deletion | Checked against the patterns in Section 3. The full `test/documentation/` run is part of verification. |
| Another spec in v1.4.2 edits `AWS.classes.js` at the same time and the edits conflict | The X-Ray spec is complete. Check `git status` and `git log` on the file before starting the tasks. |
| Deleting the wrong `catch` or block by line number | Locate by symbol, not by line. Lines moved three to six since the source spec's PLAN. |
| AGENTS.md section 2.3 says all changes include tests, and this spec adds none (D3) | The change adds no behavior. The existing suite and the ESLint check are the gate, and the tasks state the reason so a reviewer does not read it as an omission. |
| The provider `captureHttp()` methods stay uncalled and could be found again as dead code (D2) | Recorded here as R2 against #290, which will redefine the provider interface. |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| D1 (Q1) | A. Also change `catch (error) {` to `catch {` in `instrumentClient()`. The `xrayInitialized` JSDoc (R4) is not included | One-token change of the same kind in the same section. The file ends with no ESLint errors |
| D2 (Q2) | B. Leave the `TracingProvider` implementations' `captureHttp()` methods and their tests unchanged. Revisit under #290. No spin-off issue | #290 (v1.5.0) will reshape the same interface. Removing the method now edits tests and a design contract for no runtime effect |
| D3 (Q3) | A. No new test. Verification is the existing suite plus ESLint, and the tasks record why | The kept behavior is already covered by the X-Ray and `AWS` class tests. Source-text or lint tests would test implementation, which AGENTS.md section 5.4 advises against |
| D4 (Q4) | A. No CHANGELOG entry. The final task repeats the version lookup and records that no entry is needed | No user-facing change. AGENTS.md asks for entries for user-facing changes |

## 10. Open questions and recommendations

No open questions.
