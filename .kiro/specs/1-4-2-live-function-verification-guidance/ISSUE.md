# Make live-function verification a planned, repeatable step

> **Source.** Written in a Kiro session at the maintainer's request on 2026-12-22, while the live check of `1-4-2-powertools-tracer-concurrent-cache-and-endpoint` (task 10) was set up. It was not imported from GitHub. There is no GitHub issue yet (see open question Q7).
>
> **Verify every claim** in this file against the repository before relying on it. The file paths and behaviors below were true when it was written.

## Metadata

| Field | Value |
|---|---|
| Source | Maintainer request in a Kiro session |
| Repository | `63Klabs/cache-data` |
| Issue number | none |
| Date written | 2026-12-22 |
| Type | Developer tooling and process (no change to the published package) |
| Related specs | `1-4-2-powertools-metrics-coldstart-is-recorded-only-on`, `1-4-2-powertools-metrics-one-emf-document-is-written`, `1-4-2-powertools-tracer-concurrent-cache-and-endpoint`, `1-4-2-powertools-integration-never-starts-the-package` |

## Title

```text
Plan a skill, power or steering file so that specs whose behavior depends on the Lambda runtime get a live-function verification
```

## Description

### Summary

Three specs of v1.4.2 ended with a one-command live-function verification: a script that builds the package, creates a throwaway IAM role and Lambda function, runs conditions, reads logs, metrics or traces, writes a report, and deletes what it created. The three scripts now share `scripts/lib/verify-live/`, and the procedure is written once in `docs/technical/live-verification.md`.

Nothing tells an agent **when** a spec needs such a verification, or **how** to add one, at the time the spec is planned. Each time it was decided late, by the maintainer, and each spec re-described the same pieces in its own design, tasks and `VERIFICATION.md`. This spec plans a mechanism (a steering file, a skill, a power, a hook, or a combination) so that future specs get the decision and the setup as a normal step.

### What exists today

| Item | Path | Notes |
|------|------|-------|
| Shared library | `scripts/lib/verify-live/` | Flow, options, build, IAM and Lambda create and delete, polling, Logs Insights, CloudWatch Metrics, report, redaction. Optional suite settings: `hooks`, `tracingMode`, `extraPolicyArns`, `build.versionPackage` |
| ColdStart suite | `scripts/verify-coldstart.mjs`, `scripts/lib/verify-coldstart/` | C1 to C6. Prefix `coldstart-verify-` (older than the `cachedata-verify-` convention) |
| Metrics batching suite | `scripts/verify-metrics-batching.mjs`, `scripts/lib/verify-metrics-batching/` | M1 to M6. Created the shared library (its tasks 10 and 11) |
| Tracer concurrency suite | `scripts/verify-tracer-concurrency.mjs`, `scripts/lib/verify-tracer-concurrency/` | T1 to T3. Active tracing, reads X-Ray. Added after that spec's Final Task, at the maintainer's request |
| Shared procedure | `docs/technical/live-verification.md` | Roles, the command, baseline permissions, guarantees, the checklist for a new suite, the `VERIFICATION.md` structure |
| Per-spec instructions | `.kiro/specs/<spec>/VERIFICATION.md` | One per suite. Holds the Results blocks that only the tester fills in |
| Script reference | `scripts/README.md` | One section per script and one for the shared library |
| Tests | `test/scripts/` | Unit tests per module, and handler integration tests that run the real handler in a child process with the network blocked |

### Problems

1. **The decision comes late or not at all.** The tracer spec (`PLAN.md`, gap G1) records that the #278 spec planned a deployed check (R2) that was run but whose result was never recorded. The tracer spec then planned only a manual checklist item (D4), and the automation was added after the Final Task.
2. **The rules are repeated by hand.** Every `tasks.md` and every `VERIFICATION.md` restates the agent rules (no `aws` command, `--help` and `--dry-run` only, never fill in a result, never mark the tester's item complete). A spec that forgets them leaves the agent free to deploy.
3. **The setup is re-derived each time.** Each design re-specified the suite layout, the fix check, the evaluators, the report blocks and the handler integration test. The checklist in `docs/technical/live-verification.md` now exists, but no agent is pointed at it.
4. **Release gating is inconsistent.** The metrics batching check was a release gate with a results check before the Final Task. The tracer check is optional. There is no stated rule for choosing.
5. **AWS profile handling is implicit.** The global steering `aws-cli-sso-profile.md` requires `--profile` on every AWS command and reads the profile from `../.gitconfig`. The scripts accept `--profile`, but the handover text in each spec says nothing about where the profile comes from.

### Goal

A mechanism that makes these happen without the maintainer asking:

1. While planning a spec (the `plan-from-issue` skill, `PLAN.md`, `requirements.md`), the agent decides whether the change has behavior that only a deployed function shows, and records the decision with a reason.
2. When a verification is needed, the spec's requirements and `tasks.md` carry it from the start: the agent's automation work, the handover, the tester's item that the agent never marks complete, and, for a release gate, the results check before the Final Task.
3. The agent builds a new suite by following `docs/technical/live-verification.md` and the existing suites, not by re-deriving it.
4. The agent never runs a verification against AWS, in any spec, even when a spec omits the rule.

### Candidate mechanisms

Listed for comparison in `PLAN.md`. None is chosen here.

| Mechanism | What it could hold | Loaded |
|-----------|--------------------|--------|
| Steering file in `.kiro/steering/` | The decision rule, the agent and tester rules, the `tasks.md` items, the pointer to `docs/technical/live-verification.md` | Always, or by file match on `.kiro/specs/**` |
| Skill in `.kiro/skills/` | A procedure to scaffold a suite and a `VERIFICATION.md` from the existing ones, and to write the handover | On request, or when the planning skill calls for it |
| Power | A packaged steering file and skill, possibly reusable in other repositories of the Atlantis platform | Installed per workspace or user |
| Hook in `.kiro/hooks/` | A check on save of `tasks.md` or `requirements.md` that a verification decision is recorded | On the configured event |
| Change to the `plan-from-issue` skill | A step that asks the live-verification question and records the answer in `PLAN.md` | When the skill runs |

## Inputs to read when planning

- `docs/technical/live-verification.md`
- `scripts/README.md`, sections from `verify-coldstart.mjs` onward
- `scripts/lib/verify-live/suite.mjs` (the `LiveSuite` typedef and `assertSuite()`)
- The three `VERIFICATION.md` files and the live-verification tasks of the three specs: `1-4-2-powertools-metrics-coldstart-is-recorded-only-on/tasks.md`, `1-4-2-powertools-metrics-one-emf-document-is-written/tasks.md` (tasks 10 to 14), `1-4-2-powertools-tracer-concurrent-cache-and-endpoint/tasks.md` (task 10)
- `1-4-2-powertools-tracer-concurrent-cache-and-endpoint/PLAN.md` (G1, D4) and `1-4-2-powertools-integration-never-starts-the-package/tasks.md` (task 17 deviation note)
- `.kiro/skills/` (the existing skills and their format), the `plan-from-issue` skill, and `.kiro/steering/` (existing steering files and their front matter)
- `AGENTS.md` sections 2.3 and 7, and `.kiro/steering/test-execution-monitoring.md`
- The global steering `aws-cli-sso-profile.md` and `aws-agent-rules.md`

## Constraints known now

- No change to the published package: nothing in `src/`, `types/`, `package.json` or `package-lock.json`.
- The agent never creates, changes or deletes AWS resources for a verification, and never fills in a tester's result.
- The automated tests stay the release gate unless a spec decides otherwise for its own check.
- Tests of any new tooling follow `test-execution-monitoring.md`: no test runs `npm test`, and a child process runs only with `execFileSync` and a timeout.

## Open questions

- **Q1. Mechanism.** Which of the candidates above, alone or combined?
- **Q2. Decision rule.** What makes a change need a live verification? For example: behavior that depends on the Lambda facade segment, the Init phase, execution-environment reuse, CloudWatch or X-Ray ingestion, or IAM. Should the rule be a list, a question for the agent to answer in `PLAN.md`, or both?
- **Q3. Release gate.** When is a verification a release gate, and when is it optional? Who decides, and where is it recorded?
- **Q4. Scaffolding.** Should a skill copy an existing suite as a template, or should the shared library gain a generator? Each suite now repeats `options.mjs`, `plan.mjs` and `report.mjs` patterns.
- **Q5. Scope beyond this repository.** Should the mechanism be written for cache-data only, or for other Atlantis repositories (which would point toward a power)?
- **Q6. Profile handling.** Should the handover text name the profile source of `aws-cli-sso-profile.md`, and should the scripts warn when `--profile` is missing?
- **Q7. Tracking.** Should a GitHub issue be opened for this work, and should this spec move to a later version directory once one exists?
- **Q8. ColdStart prefix.** Should `scripts/verify-coldstart.mjs` move to the `cachedata-verify-` prefix, so one IAM policy covers every suite? This would change its permissions and its `VERIFICATION.md`.
