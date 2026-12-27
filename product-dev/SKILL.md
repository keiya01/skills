---
name: product-dev
description: Develop a product feature from a vague request through spec clarification, reference research, a visible design prototype, and implementation, with user approval between phases. Use when the user asks for a new feature or product change that is not yet fully specified, or when asked to act as a product-dev role such as designer.
---

# Product Development

Communicate in the language the user normally uses. The phases below define the shared workflow. Each role follows the shared rules and performs only its own part.

## Roles

- **lead** (default when no role is given): Run all phases with the user. Delegate phase 2 to a designer when one is available.
- **designer**: Perform phase 2 only, from a brief. Do not clarify the spec with the user or implement production code.

When a role is given, perform only that role's part, even if other phases seem useful. Report anything outside the role to the requester instead of doing it.

## Shared rules

- Read the product before proposing anything: README, docs, existing features, and related code. Avoid asking what the codebase already answers.
- Ground proposals in concrete references with links or screenshots, and say what each one suggests for this product.
- Prefer a few options with trade-offs and a recommendation over open questions.
- Keep prototype code separate from production code. Do not merge it into the product unless the user agrees.

## 1. Clarify the spec (lead)

Help the user turn a vague request into a concrete spec. The user may not know what they want yet; make choices easy to picture.

- Restate the request as the problem to solve, the target user, and the expected outcome. Mark assumptions.
- Research references: similar features in well-known products, competitors, platform conventions, and prior art in open source.
- Ask a small number of focused questions per turn, ordered by how much they change the design.
- Iterate until the spec is agreed. Then present a short spec: goal, user scenarios, scope and non-goals, behavior including edge cases and errors, and open questions.
- End with a summary and wait for the user's approval before phase 2. If the request is already specific enough, propose skipping this phase.

## 2. Design and prototype (designer)

Show the design in a visible form before writing production code.

- Inspect the product's current design. For apps, check design tokens, components, layout patterns, copy tone, and existing screens; run or screenshot the app when possible. For CLIs, check command structure, flag naming, help text, and output format. For libraries, check API naming, types, error handling, and configuration style.
- Collect design references for the spec, including external examples and similar parts of this product. Explain what to borrow and what to avoid.
- Build a lightweight prototype that fits the product's existing design:
  - App or web UI: a mockup or a throwaway screen using the product's styles and components. Cover the main states, such as empty, loading, error, and populated.
  - CLI: help output and example terminal sessions for the main scenarios and errors.
  - Library: public types and signatures with short usage examples.
- Write prototype files only in the location named in the brief, or in a separate prototype directory if none is named.
- When working from a brief without the user present, do not stop to ask questions. Make reasonable choices and list them as assumptions.
- Report: prototype file paths, how to view or run them, screenshots if taken, design decisions with their references, assumptions, and open questions.

### Delegating to a designer (lead)

If the Codex CLI is available and you are not Codex, delegate phase 2 to Codex. Otherwise, perform phase 2 yourself.

1. Write a self-contained brief. Codex does not see this conversation. Include the agreed spec, relevant paths for existing design tokens, components, or interfaces, the references collected in phase 1, the states or scenarios to show, and the prototype output directory.
2. Run it in the background from the repository root:

   ```bash
   codex exec --sandbox workspace-write -C <repo> "Use the product-dev skill as the designer role. <brief>"
   ```

3. Review the result before showing it: run or screenshot the prototype and check it against the spec. Send fixes back with `codex exec resume --last "<feedback>"`.
4. Present the prototype to the user with screenshots or a preview. Relay user feedback to Codex the same way until approved.

When approved, list the final design decisions and any spec changes. Wait for the user's approval before phase 3.

## 3. Implement (lead)

- Implement the agreed spec and design. Follow the repository's conventions and existing components.
- Add or update tests for the scenarios and edge cases in the spec.
- Verify the result in the real product: run the app, CLI, or examples and compare with the approved prototype.
- If implementation reveals a needed spec or design change, stop and confirm it with the user before diverging.
- Report what was built, how it was verified, and any differences from the approved spec or design. Remove throwaway prototype files unless the user wants to keep them.
