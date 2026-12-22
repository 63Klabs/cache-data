# Design Document

## Overview

`src/lib/tools/AWS.classes.js` (the Target file) contains a module-scoped `captureHttp()` function that nothing calls and a private static getter `AWS.#XRayOn` that nothing reads. The `captureHttp()` JSDoc also says `initializeXRay()` calls it, which is false. ESLint reports both, plus an unused `catch (error)` binding in `instrumentClient()`.

This design covers the requirements in [requirements.md](requirements.md). Decisions are in [PLAN.md](PLAN.md); references such as (D1) or (R2) point there. The change is three deletions in one file:

1. Delete `captureHttp()` and its JSDoc block (Requirement 2).
2. Delete `#XRayOn` and its JSDoc block (Requirement 3).
3. Change `catch (error) {` to `catch {` in `instrumentClient()` (Requirement 4, D1).

No other file changes. No test is added (D3) and no CHANGELOG entry is added (D4). The final task closes [#292](https://github.com/63Klabs/cache-data/issues/292) (Requirement 9).

## Design goals

1. `npx eslint src/lib/tools/AWS.classes.js` goes from 3 errors to 0 (Requirement 10.1).
2. Runtime behavior is identical: the deleted code is unreachable, and the edited `catch` keeps its body (Requirement 6).
3. No public export, signature, type declaration, default or environment variable changes (Requirements 1.4 and 6).
4. The documentation tests keep matching the same JSDoc blocks they match today (Requirement 3.4).
5. The diff is limited to the Target file (Requirement 5).

## Pre-design state

Read-only checks on `dev` at `97addac`, the commit PLAN.md was reviewed against. `HEAD` is still `97addac`, `git log 97addac..HEAD -- src/lib/tools/AWS.classes.js` is empty, and `git status` shows only this untracked spec directory. Requirement 1 repeats these checks before implementation starts, because they can change between design and implementation.

| Check | Result |
|-------|--------|
| `package.json` `version` | `1.4.2` |
| First `CHANGELOG.md` version heading | `## v1.4.2 (unreleased)`; the next is `## v1.4.1 (2026-11-12)` |
| `npx eslint src/lib/tools/AWS.classes.js` | 3 errors: `'error' is defined but never used` (`instrumentClient()`), `'captureHttp' is defined but never used`, `'#XRayOn' is defined but never used` |
| `grep -rn "#XRayOn" src test types docs` | One hit, the getter definition |
| `grep -rn "captureHttp" src test types docs`, excluding `TracingProvider.js` and its two test files | Three hits, all inside the Module function and its JSDoc |

`grep "XRayOn"` without the `#` also matches `INFO.AWSXRayOn`, which is public and unrelated. The implementation must search for `#XRayOn`, with the `#`.

## Architecture

### Current

```
AWS.classes.js
  initializeXRay()          loads aws-xray-sdk-core, captureHTTPsGlobal(http), captureHTTPsGlobal(https)
  ── TracingProvider Integration ──
  getTracingProvider()      used by instrumentClient()
  instrumentClient(client)  provider → provider.instrumentClient(client)
                            else X-Ray → try captureAWSv3Client(client) catch (error) { return client; }
  captureHttp()             no caller; JSDoc claims initializeXRay() calls it
  class AWS
    static #secretsSdk = null;
    static get #XRayOn()    never read; would call initializeXRay()
    constructor() {}
```

### New

```
AWS.classes.js
  initializeXRay()          unchanged
  ── TracingProvider Integration ──
  getTracingProvider()      unchanged
  instrumentClient(client)  same, with catch { return client; }
  class AWS
    static #secretsSdk = null;   last declaration before the constructor
    constructor() {}
```

HTTP capture keeps coming from `initializeXRay()` at module load, when an X-Ray variable is `true` and `aws-xray-sdk-core` loads (Requirement 6.3). Nothing on that path referenced the deleted members.

### Files

| File | Change |
|------|--------|
| `src/lib/tools/AWS.classes.js` | Three edits below |
| `.kiro/specs/1-4-2-remove-the-unused-capturehttp-function-and-xrayon/tasks.md` | Created later; records the reasons for no test and no CHANGELOG entry |

Not changed: `src/lib/utils/TracingProvider.js` and its tests (D2), `types/`, `test/`, `docs/`, `CHANGELOG.md` (D4), `TODO.md` (R3), and the `xrayInitialized` JSDoc (R4).

## Components and interfaces

Each edit is located by symbol, not by line number (Requirements 2.1, 3.1 and 4.1). Line numbers in PLAN.md have already moved once. The file has no blank lines between these blocks, so the deletions leave no blank lines to tidy up.

### Edit 1: delete the Module function (Requirement 2)

Delete from the `/**` that opens "Capture HTTP/HTTPS using the active TracingProvider or direct AWSXRay." through the closing `}` of `function captureHttp() {`. That is the whole JSDoc block and the whole function, and nothing else.

Before and after, the neighbors are:

- Above: the closing `}` of `instrumentClient()`. Kept.
- Below: the `/**` that opens "AWS Helper Functions - Functions to perform common get and put operations ...", the class JSDoc of `AWS`. Kept.

After the edit, `instrumentClient()` ends and the `AWS` class JSDoc starts on the next line. The "TracingProvider Integration" banner, `getTracingProvider()` and `instrumentClient()` stay (Requirement 2.3).

Done when: the file has no `function captureHttp` and no text "called during initializeXRay()" (Requirement 2.4).

### Edit 2: delete the Getter (Requirement 3)

Delete the JSDoc block that contains `@returns {boolean} True if X-Ray is enabled and initialized` and the getter `static get #XRayOn() { return initializeXRay() !== null; }` under it.

Result:

```javascript
	/**
	 * Memoized Secrets Manager SDK. Null until first access.
	 * { client, sdk } on success; { client: null, sdk: null, error } when unavailable.
	 * @private
	 */
	static #secretsSdk = null;
	constructor() {}
```

The `#secretsSdk` JSDoc and declaration are unchanged (Requirement 3.3).

**JSDoc layout constraint (Requirement 3.4).** The 1.4.0 design warns that no JSDoc block may end directly before `constructor() {}`. Today the `#XRayOn` JSDoc ends before the getter, so the constraint holds. After the edit, the line before `constructor() {}` is `static #secretsSdk = null;`, a field declaration, and the nearest JSDoc block ends before that field. The function-matching regexes in `test/documentation/property/` require `(` after the name, and `#secretsSdk = null;` has none, so no test starts matching a new block. The `test/documentation/` run in Requirement 10.2 confirms this.

Done when: the file has no `#XRayOn` (Requirement 3.5).

### Edit 3: drop the Catch binding (Requirement 4)

Inside `instrumentClient()`, in the `try` around `AWSXRay.captureAWSv3Client(client)`:

```javascript
// Before
		} catch (error) {
			return client;
		}
// After
		} catch {
			return client;
		}
```

Only this `catch` changes (Requirement 4.4). The other `catch (error)` clauses, in `initializeXRay()` and in the `secrets` accessor, use `error` and stay. The bare form matches `getTracingProvider()` in the same section, and optional catch binding is supported on every Node.js version the package supports (>= 20).

## Error handling

Behavior is unchanged. `instrumentClient()` still returns the uninstrumented client when `captureAWSv3Client()` throws, and still logs nothing, as before. The edit removes a binding that was never read. `initializeXRay()` and its `warnXRayUnavailable(error)` call are not touched (Requirement 6.2).

## Correctness properties

These are invariants of the result. They are checked by ESLint, `grep` and the existing suite in the Validation plan, not by new tests (D3, Requirement 7).

1. **No unused code in the Target file.** ESLint reports 0 errors for `src/lib/tools/AWS.classes.js`.
2. **Removed symbols are gone.** The Target file contains no `function captureHttp`, no `#XRayOn`, and no claim that `initializeXRay()` calls `captureHttp()`.
3. **Surface unchanged.** `git diff` shows no change to `module.exports` of the Target file, `src/index.js`, `src/lib/tools/index.js`, `types/`, `test/`, `docs/`, `src/lib/utils/TracingProvider.js`, `CHANGELOG.md` or `TODO.md`.
4. **Load-time behavior unchanged.** With X-Ray enabled and the SDK present, `http` and `https` are patched once at module load. With X-Ray off or the SDK missing, they are not patched. Covered by `test/tools/aws-xray-load-tests.jest.mjs` and `test/tools/aws-xray-diagnostics-tests.jest.mjs`.
5. **Client instrumentation unchanged.** `instrumentClient()` returns the same values for the provider, X-Ray and no-tracing paths. Covered by `test/tools/aws-classes-tests.jest.mjs` and the Powertools tracer tests.

## Testing strategy

No test is added and no test is edited (Requirements 7.1 and 7.2, D3).

Reason, to be copied into `tasks.md` (Requirement 7.3): the change deletes unreachable private code. Neither deleted member is reachable from outside the module, and no test reads either. The behavior the file keeps is covered by `test/tools/aws-xray-load-tests.jest.mjs`, `test/tools/aws-xray-diagnostics-tests.jest.mjs` and `test/tools/aws-classes-tests.jest.mjs`. A test that read the source text or ran ESLint would test implementation details, which AGENTS.md section 5.4 advises against.

Property-based tests are not added. AGENTS.md section 2.3 asks for them for core logic, and this change adds no logic.

Existing tests that mention `captureHttp` test the `TracingProvider` methods (`test/powertools/unit/tracing-provider-tests.jest.mjs`, `test/powertools/property/error-resilience-property-tests.jest.mjs`). They stay as they are (D2) and must keep passing.

## Validation plan

Run in this order after the three edits (Requirement 10). Any failure is investigated and the code fixed or reported. No test or lint rule is skipped, disabled or weakened (Requirement 10.5).

| Step | Command | Expected |
|------|---------|----------|
| 1 | `npx eslint src/lib/tools/AWS.classes.js` | 0 errors |
| 2 | `grep -n "function captureHttp\|#XRayOn\|called during initializeXRay" src/lib/tools/AWS.classes.js` | No output, exit code 1 |
| 3 | `git diff --stat` | Only `src/lib/tools/AWS.classes.js` |
| 4 | `npm test -- test/documentation/` | Pass |
| 5 | `node scripts/audit-documentation.mjs` | Pass |
| 6 | `npm run test:types` | Pass |
| 7 | `npm test` | Exit code 0 |

Before steps 4 and 7, run the health check from `test-execution-monitoring.md` and make sure no Jest process is already running.

## CHANGELOG plan

No entry (D4, Requirement 8). The change has no user-facing effect, and `changelog-convention-package.md` keeps internal changes out of the changelog.

The final task still repeats the version lookup (Requirement 8.1). It stops and asks the user if `package.json` is not `1.4.2`, the `## v1.4.2` heading is dated, there is more than one `(unreleased)` heading, or the `(unreleased)` version differs from `package.json`. When the lookup finds `## v1.4.2 (unreleased)`, the task records in `tasks.md` that no entry is added and why, and does not touch `CHANGELOG.md`.

## Closing #292 (final task, Requirement 9)

Only after every step of the Validation plan passes:

1. `gh issue view 292 --repo 63Klabs/cache-data --json state,title`. Continue only if `state` is `OPEN` and `title` is "Remove the unused captureHttp() function and #XRayOn getter from AWS.classes.js". Otherwise do not comment or close, and report the state to the user.
2. `gh issue close 292 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`.

`--repo` is required because `origin` is CodeCommit. If `gh` is missing, unauthenticated or fails, stop and report. Do not retry through another tool or API, and do not touch any other issue.

## Backwards compatibility

| Item | Before | After | Impact |
|------|--------|-------|--------|
| `module.exports` (`AWS`, `Aws`, `AWSXRay`, `AwsXRay`) | | Unchanged | None |
| `src/index.js`, `src/lib/tools/index.js`, `types/` | | Unchanged | None |
| `captureHttp()` | Module-scoped, not exported, never called | Removed | None; not reachable by users |
| `AWS.#XRayOn` | `#` private, never read | Removed | None; private names cannot be read outside the class |
| `instrumentClient()` on SDK error | Returns the client | Returns the client | None |
| HTTP patching at load | `initializeXRay()` | `initializeXRay()` | None |
| `INFO.AWSXRayOn` | Public property | Unchanged | None; different name, not touched |
| Environment variables, defaults | | Unchanged | None |

PATCH under AGENTS.md section 2.2 ("internal improvements"). No deprecation is needed because nothing public is removed.

## Traceability

| Requirement | Where in this design |
|-------------|----------------------|
| 1. Version and working-tree check | Pre-design state; repeated by the first task |
| 2. Remove the Module function | Edit 1 |
| 3. Remove the Getter | Edit 2, JSDoc layout constraint |
| 4. Drop the Catch binding | Edit 3 |
| 5. Scope of the change | Files; Correctness property 3; Validation step 3 |
| 6. Backwards compatibility | Backwards compatibility; Correctness properties 3 to 5 |
| 7. Tests | Testing strategy |
| 8. CHANGELOG | CHANGELOG plan |
| 9. Close #292 | Closing #292 |
| 10. Validation | Validation plan |

## Follow-ups (outside this spec)

- The `TracingProvider` implementations' `captureHttp()` methods also have no caller in `src/`. Revisit under [#290](https://github.com/63Klabs/cache-data/issues/290), with no spin-off issue (D2, R2).
- The `xrayInitialized` JSDoc documents `@returns {object|null}` on a boolean (R4).
- `TODO.md` entry for #292 is the maintainer's to tick (R3).

## Open questions

None.
