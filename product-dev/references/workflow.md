# Repository issue records

Read this reference when a task spans agents, sessions or branches, has multiple dependencies, or needs durable review. It is a lightweight convention, not a second issue tracker or a security boundary. Prefer the repository's existing equivalent. For a new convention, use a small Git-tracked folder per issue:

```text
.product/issues/PD-001/
  issue.json
  spec.md
```

## Issue metadata

Keep a stable ID; use repo-relative paths or Git references, never private machine paths or secrets. Copy the [issue template](../assets/issue-template/issue.json), fill the title and ID, and use the statuses needed by the project.

- Suggested states: `draft`, `ready`, `in_progress`, `needs_review`, `blocked`, `done`. Mark blocked with the concrete reason or dependency; allow a reviewed issue to return to implementation. A status is not proof of approval or successful tests.
- Record links to actual user decisions under approvals, with the decision kind (spec, design, integration), exact accepted spec digest, design revision hash where applicable, and approved source revision or scope where applicable. Do not generate a synthetic approval from a test result or an agent's recommendation. When the platform exposes no stable message link, record the user's explicit decision, date and approved digest; if the actual decision is uncertain, keep it pending.
- Record references to existing tool-generated evidence, not copies of logs: verifier identity, result path or artifact ID, tested commit, input fingerprint, test/runner scope and acceptance IDs when applicable. Recheck the actual result, not only the status in this JSON. Missing, malformed, stale or incomplete evidence is not a pass. For later integration, retain/reuse the evidence only when it covers the same relevant inputs; otherwise verify again. Never claim this convention makes artifacts tamper-proof.
- Dependencies name issue IDs; a dependency must be satisfied before its dependent integration, even if preparation can happen independently. Assign separate worktrees for disjoint implementations and coordinate shared resources. Keep blockers, changes and evidence in the owning issue instead of repeating the full conversation.

## Specification

Copy the [spec template](../assets/issue-template/spec.md). A concrete example:

```markdown
# Filter a task list

## Problem and outcome
Users can focus on relevant tasks without changing their stored status.

## Scope and non-goals
Filter the existing list; do not add new task states.

## Acceptance criteria
- AC-01: selecting Completed shows only completed tasks.
- AC-02: selecting All restores every task without changing task status.
- AC-03: an empty filtered result shows the empty-state message.

## Edge cases and open decisions
A filter must work with an empty list.
```

Use stable acceptance IDs to connect behavior, tests, evidence and review. Agree on required performance, accessibility, failure behavior, data migration and edge cases where relevant. Keep the source of truth in the spec; board contracts and Quint models may make selected behavior executable rather than duplicate it in multiple prose files.

Fingerprint the approved spec content itself (for example SHA-256 of the exact tracked file bytes), not the surrounding mutable issue metadata. Changing priority or owner does not change the spec approval. Changing an acceptance criterion or approved design does. Link the board's immutable review revision for UI, and keep it available for review.

## Gates

```text
agreed spec -> agreed design (if needed) -> implementation
  -> actual verification + diff review -> integration approval
  -> integrate against current target -> done
```

This flow may iterate or run independent preparation in parallel; the final gates must not be skipped. If the user explicitly authorizes an appropriate stage in advance, record its scope rather than requesting the same permission twice. An implementation approved for one target or scope does not authorize unrelated deployments.

- For specification-level uncertainty, explore the model/invariants (Quint where complexity warrants it), discuss counterexamples, and revise the spec before committing to implementation. Keep the model. For actual code, favor PBT and concrete regression tests; use the real entry point and relevant platform tests.
- For UI, obtain approval of the exact candidate review revision; portable contracts and browser tests complement rather than replace native platform checks.
- A successful build, tests or coverage report does not alone establish conformance. Map required acceptance criteria to relevant evidence, make unverified claims visible, and assess the real diff.
- A `done` record requires current required approvals, valid evidence for the actual integrated target, and confirmation that the intended change is integrated. If inputs, required criteria, or relevant target behavior change, reopen or add a follow-up issue instead of pretending the old evidence is current.

Use existing local verification tasks and artifacts. A protected verifier, sandbox, approval gate, or signed evidence requires actual enforcement beyond these Markdown instructions; do not imply this process prevents bypass. Bug-risk assessment is only a guide to selecting additional verification, not a source of correctness or a replacement for tests.

## Staged verification

When the full suite is expensive, use an explicitly agreed project policy instead of reducing PBT inputs or skipping assertions. Keep the existing workflow until the selection and full-run gates have been validated. For a small or tightly coupled project, full verification on each change may remain simpler.

- **Before integration:** determine the exact changed paths against the current integration target, including staged, unstaged and new files and both ends of renames. Select related tests with a versioned, mechanically audited file/suite or feature dependency map and reverse transitive closure. Independently review the map for missing dependencies; a map or previous coverage is not proof of sound selection. Unknown/new/removed/renamed files, unclassified changes, shared code, schema/build/test infrastructure, resources or uncertain dependencies require full verification. Never accept an empty selection or use risk prediction, an LLM's judgment, filename matching or past coverage alone to exclude tests.
- **Evidence:** run all cases of every selected test (including all PBT cases), required builds and static checks, plus relevant integration/platform checks. Mechanically compare expected and executed test IDs, test/case counts, skips, failures and tool exit statuses; bind results to the tested source state, selection policy, dependencies and configuration. A partial result cannot establish full coverage. Keep existing coverage goals and record actual scope. Reverify against the current target if integration changes inputs.
- **Production branch:** after integration, mark the new revision full-pending. Run the full suite, coverage gate, required platforms and Release build on the latest immutable production revision at an agreed interval (for example, hourly). The production branch may be local or remote; use the project's actual source of truth. Reuse existing scheduling and resource coordination rather than introducing a service or daemon. Skip only when valid full-green evidence matches revision/content/toolchain/dependencies/configuration; if a shared resource is busy, defer rather than queue duplicate runs. Coalesce to the latest revision and retain old results as historical, never as evidence for a newer revision.
- **Failure and release:** if the production branch fails full verification, stop ordinary integrations until the failure is resolved; allow targeted fixes and reverify. Missing evidence, timeouts, infrastructure errors or stale results are not passes. Require exact current full-green evidence and any relevant deployment/device/data-migration safeguards before release or installation. Related-test success alone is not deployable evidence.

Validate a new selector against the actual suite inventory, known regressions and representative changes; compare related and full execution and coverage before adopting it. Keep mappings coarse enough to maintain but conservative enough to cover shared dependencies. Optimize measured bottlenecks or refactor dependency boundaries rather than removing tests to achieve a target runtime.

## Codex execution

Apply this optional local CLI workflow when the lead is authorized to delegate, including when Claude prepares the spec and Codex implements it. Do not delegate merely because the skill is loaded. A clear spec enables lower effort; it does not eliminate review or verification.

### Model and effort

- Explicit user/project requirements take precedence. For an agreed, narrow implementation brief, prefer `gpt-6.3-astra` at `low`. If no model was explicitly requested and Astra is confirmed unavailable, use `gpt-6.2-sol` at low only when that fallback is authorized. An explicit user-approved fallback also applies when requested Astra is unavailable. Otherwise report the blocker; never silently switch providers/models or bypass usage limits.
- Existing complexity or unclear behavior may justify `medium` implementation effort; resolve unapproved requirements with the lead/user first. Raise to `high` when difficult state transitions, migrations, elusive bugs or failed bounded attempts need deeper reasoning, not by default. Match independent review effort to the classified implementation difficulty: low reviews low-effort implementation, medium reviews medium, high reviews high. Reclassify upward if previously unknown risks emerge. Independence comes from a fresh reviewer and separate assessment, not a higher effort setting.
- Avoid nested subagents for an ordinary implementation task. Delegate additional independent work only for a concrete benefit and within authorization. Parallel sessions can reduce waiting time, not necessarily total token use.

### Handoff and resume

The following flags were checked against Codex CLI 0.180.0. Check the installed CLI's `--version` and relevant `--help` before using them; do not assume a flag exists on older versions. For another version, use its documented equivalent or stop if a required constraint cannot be met.

Check the dedicated worktree, clean/expected state and expected base commit before delegation. Use a trusted brief file with issue ID, exact approved spec digest and references, acceptance criteria, allowed scope, non-goals, design revision if applicable, required test commands, expected evidence and stopping conditions. Keep approval and integration decisions with the lead; never authorize merge, publication or installation implicitly. Example for a fresh local implementation session:

```sh
codex exec --model gpt-6.3-astra --effort low --verbosity low \
  --no-subagents --sandbox workspace-write -C "$worktree" --json - < "$brief"
```

Use the project's existing stricter sandbox/approval controls if needed; `workspace-write` is not a promise that every protected path is enforced. Never bypass sandbox, approval, or hook trust to make automation run. Do not add cloud execution or disclose repository contents to a new provider without authorization.

Consume stdout as JSONL with a local run record: capture the thread ID from `thread.started`, completion/error and usage from the emitted events (e.g. `turn.completed`), and actual process exit. Retain a concise outcome and references to the real verifier artifacts. Keep private session IDs and raw logs in local metadata, not public Git records. Schema-constrained agent output is still an agent claim. A finished turn or successful exit is not test evidence.

For a follow-up on the same issue, use the recorded persistent session ID, verify its worktree/permissions and current spec, then provide a small delta brief. Do not use `--last` when tasks overlap. For example, after a specific failure justifies medium effort:

```sh
(cd "$worktree" && codex exec resume --effort medium --json "$session_id" - < "$followup")
```

Do not use ephemeral sessions when resume is required. Keep the brief and actual evidence even if sessions are lost. Do not resume an unrelated or ambiguously identified session. When execution fails, distinguish unavailable model/quota, permission, infrastructure and product failures. Retry only a concrete fix within the issue's agreed scope and bounded retry budget; stop on repeated failure, approval/permission blockers, invalid evidence or changed spec requiring approval. Do not increase effort automatically for infrastructure errors.

For an independently scoped review of committed candidate changes, use a fresh reviewer against the intended base branch/ref (validate the base and candidate first). Example when implementation difficulty was medium:

```sh
(cd "$worktree" && codex exec review --base "$base" \
  --model gpt-6.3-astra --effort medium --json)
```

Use `--commit <SHA>` for one commit or `--uncommitted` for the working-tree change instead, according to the actual scope. Do not assume a base-branch review includes uncommitted work. Give the reviewer the agreed spec/AC context and inspect findings; independently verify the actual candidate, including relevant dirty inputs. Keep review read-only in intent and permissions, not just a title; verify the effective review permissions or use the existing isolated review workflow. Findings are not verifier results.

### Goal and Hooks

- For long, already-approved repetitive work, use interactive Codex Goal only when available. State measurable stopping conditions (actual required checks passed and candidate ready for review), retry/time budget, and blockers requiring pause. The goal must not include automatic integration or changing the approved spec. Use `/goal`, `/goal pause`, `/goal resume`, `/goal clear` in supported interactive clients. Do not assume the slash command runs from noninteractive `codex exec`.
- A trusted Stop Hook may trigger the existing verifier; supported blocking output (e.g. `{"decision":"block","reason":"Verification failed; fix the reported failure."}`) can request a bounded correction. Respect the hook's existing configuration and guard repeat invocations (including `stop_hook_active`). Hook execution failure, timeout, skipped/untrusted hook, or forced termination does not prove verification ran. A hook is not a security boundary; keep verification and its evidence protected separately where required. Never bypass trust or grant extra permissions merely to run a hook. Use the repository's independently executable deterministic checks for final acceptance; do not launch expensive shared device/simulator checks from hooks without the existing resource coordination.

Official references for CLI behavior: [model selection](https://learn.chatgpt.com/docs/model-selection), [CLI reference](https://learn.chatgpt.com/docs/cli/reference), [noninteractive mode](https://learn.chatgpt.com/docs/non-interactive-mode), [changelog](https://learn.chatgpt.com/docs/changelog), [Goals](https://learn.chatgpt.com/docs/use-cases/follow-goals), [Hooks](https://learn.chatgpt.com/docs/hooks), [Subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents).
