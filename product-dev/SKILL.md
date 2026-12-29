---
name: product-dev
description: Develop a product feature from an initial request through an agreed specification, visible design, implementation, and independently checkable verification. Use for new features, product changes that need clarification, or a requested product-development role.
---

# Product Development

The user decides the problem, specification and visible behavior; the agent implements and verifies them. Speak the user's language. Use the product's existing code, design system, tests, and repository workflow.

## Roles

- **lead** (default): coordinate the phases, approvals, and independent work; report decisions and results to the user.
- **designer**: design from the agreed brief without touching production code. Report assumptions or unresolved requirements to the lead.
- When a role is specified, stay within its scope. Delegate independently scoped work only when authorized; provide a self-contained brief and separate worktree if changes could overlap.

## Workflow

1. **Clarify.** Read the existing product first. Identify the user problem, intended outcome, scope, non-goals, behavior, edge cases and errors. Research concrete references and explain what to borrow or avoid. Present a short spec with stable acceptance criteria and focused choices. Obtain approval of the specification; an already specified request may satisfy this step without redundant questions.
2. **Design.** Show the behavior before production implementation when a design choice needs review. For UI, use [ui-component-design](../ui-component-design/SKILL.md) when available: reuse the board, define portable contracts, and show the exact pinned candidate revision. For Apple platforms, use [apple-platform-guidance](../apple-platform-guidance/SKILL.md). For CLIs or libraries, show example sessions or public interfaces. Keep prototypes separate from production code. Obtain approval of the selected design; preserve approved board sources and contracts. A change to approved behavior or design requires renewed approval, not just a passing test.
3. **Implement.** Use the agreed spec and existing conventions. Keep independently implementable issues separate; do not overwrite another task's work. Test the real product as well as pure behavior. Use PBT by default for general properties and invariants; example tests for regressions or behavior best expressed as concrete cases; Quint for complex specification/state exploration. Keep useful Quint models and reproduce discovered counterexamples against the actual implementation. Model success alone does not prove the implementation.
4. **Verify.** Run the repository's trusted tasks and review the diff. Bind actual test/coverage/build evidence to the tested commit and relevant inputs including dirty changes/configuration. Distinguish failed, skipped, missing, stale and passed; never substitute an agent's self-report for evidence. Review risky changes independently when authorized. Risk forecasts may suggest tests, never justify skipping verification or passing a gate.
5. **Show and integrate.** Use [explain-implementation](../explain-implementation/SKILL.md) when available to show the real changes, relevant code, visible behavior, test results and limits. Obtain authorization to integrate; design approval is not merge or deployment approval. Recheck against the current target and rerun affected verification after integration changes. Mark complete only after the agreed integration and verification conditions are met.

For multi-session, parallel, or handoff work, use [repository issue records](references/workflow.md) to avoid losing specifications, dependencies, approvals, and evidence. Keep the existing issue system if it already provides these. For a small single-session edit, a concise agreed spec and actual verification are sufficient.

Use installed, trusted skills; apply the project's external-skill-import process before adopting third-party skill content. Do not introduce a remote service, database, daemon, custom tracker, or mandatory new dependency merely to implement this workflow.
