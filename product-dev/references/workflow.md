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
