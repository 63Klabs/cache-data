# Requirements Document

## Introduction

`src/lib/tools/AWS.classes.js` holds two pieces of private code that nothing uses: the module-level function `captureHttp()` and the private static getter `AWS.#XRayOn`. A repository search and ESLint both confirm that neither is called or read. The `captureHttp()` JSDoc also says the function is called from `initializeXRay()`, which is not true. The same file has one more ESLint error of the same kind: an unused `catch (error)` binding in `instrumentClient()` (ISSUE.md, PLAN.md Sections 2 and 3).

This feature:

1. Deletes `captureHttp()` and its JSDoc (PLAN.md Section 6 item 1).
2. Deletes `#XRayOn` and its JSDoc (item 2).
3. Changes `catch (error) {` to `catch {` in `instrumentClient()` (item 3, D1).
4. Adds no new test, and records why (D3).
5. Adds no CHANGELOG entry, and records why (D4).
6. Closes [#292](https://github.com/63Klabs/cache-data/issues/292).

No runtime behavior, export, type declaration, default or environment variable changes. The change ships in v1.4.2, which is unreleased, as a PATCH under AGENTS.md section 2.2 ("internal improvements"). Decisions are recorded in [PLAN.md](PLAN.md). References such as (D2) or (item 3) point there. All decisions are locked and there are no open questions.

Not in scope (PLAN.md Sections 5, 7 and 9):

- The `captureHttp()` methods of the `TracingProvider` implementations in `src/lib/utils/TracingProvider.js`, and their tests. They are revisited under [#290](https://github.com/63Klabs/cache-data/issues/290), with no spin-off issue (R2, D2).
- The `xrayInitialized` JSDoc in `AWS.classes.js`, which documents `@returns {object|null}` on a boolean (R4, D1).
- Ticking the entry for this issue in `TODO.md`, which is the maintainer's call (R3).
- Wiring `captureHttp()` up instead of deleting it, and marking either member `@deprecated` (Section 6, alternatives considered).
- Infrastructure, IAM, template and deployment changes (Section 4.3).

## Glossary

- **Target file**: `src/lib/tools/AWS.classes.js`.
- **Module function**: the module-scoped function `captureHttp()` in the Target file, together with the JSDoc block directly above it.
- **Getter**: the private static getter `#XRayOn` of the `AWS` class in the Target file, together with the JSDoc block directly above it.
- **Catch binding**: the `catch (error) {` clause in `instrumentClient()` in the Target file, which surrounds the call to `AWSXRay.captureAWSv3Client(client)`.
- **Provider methods**: the `captureHttp()` methods of the classes in `src/lib/utils/TracingProvider.js`.
- **Final Task**: the last task of `tasks.md`.
- **Current implementation**: the package as of `dev` at `97addac`, the commit PLAN.md was reviewed against. On that commit, `npx eslint src/lib/tools/AWS.classes.js` reports 3 errors: the Catch binding, the Module function and the Getter.

## Requirements

### Requirement 1: Version and working-tree check

**User Story:** As the maintainer, I want implementation to start only after the version and working-tree checks pass, so that the change ships in the open v1.4.2 release and does not collide with other work on the Target file.

Traces to: PLAN.md header, Section 8 rows 2 and 3, `changelog-convention-package.md`.

#### Acceptance Criteria

1. WHEN implementation is about to begin, THE Implementation SHALL run the version lookup of `.kiro/steering/changelog-convention-package.md` and SHALL stop and ask the user if the `version` in `package.json` is not `1.4.2`, the `## v1.4.2` heading in `CHANGELOG.md` is dated, there is more than one `(unreleased)` heading, or the `(unreleased)` version differs from `package.json`.
2. WHEN implementation is about to begin, THE Implementation SHALL check `git status` and `git log` for the Target file, and SHALL stop and ask the user if the Target file has uncommitted changes or commits after `97addac`.
3. THE spec directory SHALL stay `1-4-2-remove-the-unused-capturehttp-function-and-xrayon`, and SHALL NOT be renamed or moved.
4. THE Implementation SHALL ship in the v1.4.2 PATCH release, with no change to any public API.

### Requirement 2: Remove the Module function

**User Story:** As a maintainer, I want the uncalled `captureHttp()` function and its inaccurate JSDoc removed, so that readers are not told about a call that does not happen.

Traces to: Section 2 claim 1, Section 3 "Origin", Section 6 item 1.

#### Acceptance Criteria

1. THE Implementation SHALL locate the Module function by its symbol name, not by line number.
2. THE Implementation SHALL delete the Module function, including its JSDoc block.
3. THE Implementation SHALL keep the "TracingProvider Integration" banner comment, `getTracingProvider()` and `instrumentClient()` in the Target file.
4. WHEN the change is complete, THE Target file SHALL contain no definition of a module-scoped `captureHttp` function and no text stating that `initializeXRay()` calls `captureHttp()`.

### Requirement 3: Remove the Getter

**User Story:** As a maintainer, I want the unread `#XRayOn` getter removed, so that the `AWS` class holds no unreachable private members.

Traces to: Section 2 claim 2, Section 3 "JSDoc layout constraint", Section 6 item 2.

#### Acceptance Criteria

1. THE Implementation SHALL locate the Getter by its symbol name, not by line number.
2. THE Implementation SHALL delete the Getter, including its JSDoc block.
3. THE Implementation SHALL keep `static #secretsSdk = null;` and its JSDoc block unchanged, as the last declaration before `constructor() {}`.
4. WHEN the change is complete, no JSDoc block in the Target file SHALL end directly before `constructor() {}`.
5. WHEN the change is complete, THE Target file SHALL contain no occurrence of `#XRayOn`.

### Requirement 4: Drop the unused Catch binding

**User Story:** As a maintainer, I want the unused `error` binding removed from `instrumentClient()`, so that the Target file reports no ESLint errors.

Traces to: Section 5 first bullet, Section 6 item 3, R1, D1.

#### Acceptance Criteria

1. THE Implementation SHALL locate the Catch binding by its enclosing function, `instrumentClient()`, not by line number.
2. THE Implementation SHALL change the Catch binding from `catch (error) {` to `catch {`.
3. THE Implementation SHALL leave the catch body, `return client;`, unchanged.
4. THE Implementation SHALL NOT change any other `catch` clause in the Target file.

### Requirement 5: Scope of the change

**User Story:** As the maintainer, I want the change limited to the three edits above, so that the review is small and the provider interface is left for #290.

Traces to: Section 6 "No other file ... changes", Section 7 rows R2 to R4, D1, D2.

#### Acceptance Criteria

1. THE Implementation SHALL change no file in `src/`, `types/`, `test/` or `docs/` other than the Target file.
2. THE Implementation SHALL leave the Provider methods, their JSDoc and their tests unchanged (D2).
3. THE Implementation SHALL leave the `xrayInitialized` JSDoc unchanged (D1, R4).
4. THE Implementation SHALL NOT edit `TODO.md` (R3).
5. THE Implementation SHALL NOT create a spin-off issue for the Provider methods (D2).

### Requirement 6: Backwards compatibility

**User Story:** As a developer who uses cache-data, I want my application to behave exactly as before, so that I can upgrade without changes.

Traces to: Section 2 claims 3 to 5, Sections 4.2 and 4.3, AGENTS.md section 2.1.

#### Acceptance Criteria

1. THE Implementation SHALL leave `module.exports` of the Target file, `src/index.js`, `src/lib/tools/index.js` and every file in `types/` unchanged.
2. THE Implementation SHALL leave `initializeXRay()`, including its `AWSXRay.captureHTTPsGlobal()` calls for `http` and `https`, unchanged.
3. WHILE an X-Ray variable is `true` and `aws-xray-sdk-core` loads, THE package SHALL patch `http` and `https` once at module load, as in the Current implementation.
4. THE Implementation SHALL NOT change any public signature, default, environment variable name or environment variable behavior.

### Requirement 7: Tests

**User Story:** As a reviewer, I want the reason for adding no test written down, so that I do not read it as an omission.

Traces to: Section 4.2 "Tests", Section 5 third bullet, Section 8 row 4, D3, AGENTS.md sections 2.3 and 5.4.

#### Acceptance Criteria

1. THE Implementation SHALL add no new test file and no new test case (D3).
2. THE Implementation SHALL NOT edit any existing test.
3. `tasks.md` SHALL state that no test is added because the change deletes unreachable private code, and that the behavior it keeps is covered by `test/tools/aws-xray-load-tests.jest.mjs`, `test/tools/aws-xray-diagnostics-tests.jest.mjs` and `test/tools/aws-classes-tests.jest.mjs`.

### Requirement 8: CHANGELOG

**User Story:** As the maintainer, I want the changelog to stay limited to user-facing changes, so that release notes are not padded with internal cleanup.

Traces to: Section 5 fourth bullet, Section 6 "Final task", D4, `changelog-convention-package.md` "Documentation and internal changes".

#### Acceptance Criteria

1. THE Final Task SHALL repeat the version lookup of `.kiro/steering/changelog-convention-package.md` and SHALL stop and ask the user under the conditions of Requirement 1, criterion 1.
2. WHEN the lookup finds `## v1.4.2 (unreleased)`, THE Final Task SHALL record in `tasks.md` that no CHANGELOG entry is added because the change has no user-facing effect.
3. THE Implementation SHALL NOT change `CHANGELOG.md`.

### Requirement 9: Close GitHub issue #292

**User Story:** As the maintainer, I want issue #292 closed with a note that names the release, so that watchers know where the change ships.

Traces to: convention of the other 1-4-2 specs. Not in PLAN.md.

#### Acceptance Criteria

1. THE Final Task SHALL close the issue only after every criterion of Requirement 10 passes.
2. BEFORE closing, THE Final Task SHALL check with `gh issue view 292 --repo 63Klabs/cache-data --json state,title` that the issue is open and that its title is "Remove the unused captureHttp() function and #XRayOn getter from AWS.classes.js".
3. IF the issue is already closed or its title differs, THEN THE Final Task SHALL NOT comment or close, and SHALL report the state to the user.
4. THE Final Task SHALL close the issue with `gh issue close 292 --repo 63Klabs/cache-data --comment "Addressed in v1.4.2"`, naming the repository explicitly because the `origin` remote is CodeCommit.
5. IF `gh` is not installed, not authenticated, or the command fails, THEN THE Final Task SHALL stop and report the error, and SHALL NOT retry through another tool or API.
6. THE Final Task SHALL NOT close, comment on or edit any other issue.

### Requirement 10: Validation

**User Story:** As a maintainer, I want lint, documentation checks and the full suite to pass before this change is committed, so that the npm publish pipeline is not blocked.

Traces to: Section 6 "Verification", Section 8 row 1, `test-requirements.md`, `test-execution-monitoring.md`, AGENTS.md section 13.2.

#### Acceptance Criteria

1. WHEN the change is complete, `npx eslint src/lib/tools/AWS.classes.js` SHALL report 0 errors.
2. WHEN the change is complete, `npm test -- test/documentation/` and `node scripts/audit-documentation.mjs` SHALL pass.
3. WHEN the change is complete, `npm run test:types` SHALL pass.
4. WHEN the change is complete, THE Implementation SHALL pass `npm test` with exit code 0, with no edits to existing tests.
5. IF any check in criteria 1 to 4 fails, THEN THE Implementation SHALL find the cause and fix the code or report to the user, and SHALL NOT skip, disable or weaken a test or lint rule.

<!-- spec-it-safe:reviewed v1
Requirements already hardened by Specification Hardening Engine, as hashes of their text.
A re-run hardens only requirements whose hash is missing here.
c238ffa15d30 b3f5c1227ad4 b39675e7add2 737f5f207b3c 1a098dbf94f9 f514ee58e6ee 55c57ba3eeb7 685dc954d6f9
7bbc9b2bd333 0d948ea9de71 d9a77ce8dfb2 0c0b42b71ccf 365c3c52eb60 db40716f8eeb 0a27c408748e e90e547967b2
22ffd4aea26d 8b7807b8d185 bf9cd2229f1f 405f522724cc 70dfad9eb6a2 84dbb5f0697f 93d99cfd791c bf9d9922d559
cefd2d54459a 65e876ad0e33 b0dfa2f75d29 c4faf851fd26 3d475640d548 cb9c2864360c 99dbd7b332d7 f0e4d038b684
85ac5d2851ac d30a62b04255 0732a8e37d07 b09535233fac
-->
