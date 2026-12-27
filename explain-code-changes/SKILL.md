---
name: explain-code-changes
description: Explain code changes and verification to the user. Show changed code in fenced code blocks and explain its behavior, rationale, test coverage, and verification results.
---

# Explain Code Changes

Communicate in the language the user normally uses. Check the request and actual diff. If several iterations exist, identify the version the user means. Use the diff, test code, and execution results as evidence.

## Implementation

- Start with the effect on users or callers. For an internal refactor, start with the responsibility or data flow that changed.
- Group related changes by interaction, responsibility, or data flow, including changes spanning several files.
- Pair each main implementation point with a short fenced code block showing the actual changed lines and the context needed to read them. Use the source language as the fence label and link to the file and line when available. Include code blocks even in a brief explanation.
- Show the resulting code by default. Use a fenced `diff` when removed lines or a before-and-after comparison matter. If source is unavailable, say what you could verify and avoid inventing excerpts.
- Explain what the excerpt does and why the change was made. Connect it to the relevant requirement or constraint and distinguish confirmed facts from inferences.

## Tests

- Group added or changed tests by the behavior they verify. Explain why the case matters, its conditions and actions, and the expected outcome. Name the regression it prevents or the requirement it protects.
- Explain what existing tests cover for this change. Distinguish test intent from execution results. Report relevant devices and environments, plus any unrun or unverified checks. A static layout test establishes static placement only. Verifying a bounce on dismissal requires observing that motion on a device.

For a detailed explanation, cover each decision and major test case. In a short completion report, select the most important changes and show their code, rationale, and verification results.
