---
name: apple-platform-guidance
description: Use current official Apple documentation and Human Interface Guidelines for Apple-platform UI/UX, Swift and SwiftUI development, reviews, SDK compatibility, accessibility, and authorized Xcode-based verification. Optionally use Apple skills exported directly from a trusted local Xcode.
---

# Apple platform guidance

Follow the project's instructions and the user's requested scope first. A design or code review does not authorize edits, tool registration, device access, or builds/tests.

## Establish the platform context

- Find the project's scheme, supported platforms, deployment target, SDK/Xcode version, Swift language mode, default actor isolation, and existing architecture/test conventions. Do not infer the deployment target from the installed SDK. Confirm API availability and preserve the supported fallback path; do not raise minimum requirements just to use a new API.
- Use the selected development environment and relevant checkout/worktree. Preserve unrelated changes and repository-specific build commands, device leases, Simulator coordination, and approval steps. Never switch the global Xcode selection, modify tool permissions, or start a device session without authorization.

## Design and implementation

- Before designing, implementing, or reviewing UI/UX, open the current, relevant [Apple Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/) pages and platform sections. Choose topics from [references/hig.md](references/hig.md). Name the pages used in user-facing designs and reviews. Disclose if live guidance could not be checked.
- Start with standard components, accessible semantics, safe areas, Dynamic Type, localized content, system appearance and motion settings, and the platform's input conventions. On custom behavior, distinguish Apple API guarantees, HIG recommendations, project decisions, and hypotheses. Respect explicitly approved project design departures; explain new deviations and their user benefit, and obtain approval when the project's design workflow requires it.
- Read the relevant [Apple API documentation](https://developer.apple.com/documentation/) and official WWDC material before replacing a standard control, adopting a version-specific API, or introducing a keyboard/gesture/animation workaround. Prefer safe-area or UIKeyboardLayoutGuide handling over fixed keyboard offsets; use observed behavior to justify custom timing.
- Improve state ownership, dependency boundaries, and stable view identity without mechanical abstractions or file-size targets. Use measured performance evidence; do not claim a Simulator or a logic test proves real-device rendering, VoiceOver, touch interactions, or motion.

## Optional Apple-bundled skills

Use only the matching, relevant skills exported from the active, user-installed and trusted local Xcode; see [references/official-bundles.md](references/official-bundles.md) before reading or updating any such bundle. Availability and names vary by Xcode version. Confirm the resolved Developer and tool paths, then use a fresh official export. For optional verification of existing copies, compare their complete tree, including references, against that fresh export. Path checks assume the user trusts the installation; they do not authenticate Apple signatures. Do not copy Apple-bundled material into this reusable skill or redistribute it.

Use the freshly exported directory under this trust exception. An optional complete comparison can detect changes in existing copies; it does not waive the required import workflow for downloaded or modified content. Modified, downloaded, separately installed, and third-party skills are not covered by this trust exception. Follow the project's external-skill-import workflow (for example the sibling [external-skill-import](../external-skill-import/SKILL.md) if installed) before reading such skill content. If the path/export/comparison check or the required external import workflow cannot finish cleanly, do not use the content; continue with official Apple documentation and project guidance.

## Xcode MCP and verification

- If Xcode MCP is available, prefer its documentation search when it is suitable; otherwise use official Apple documentation directly. For registration and authorization see [Apple's external-agent guidance](https://developer.apple.com/documentation/xcode/giving-external-agents-access-to-xcode) and [references/official-bundles.md](references/official-bundles.md). Registration alone does not prove a connection; inspect available tools and verify a harmless workspace/documentation lookup before reporting access.
- Use the exact workspace identifier for the intended project/worktree, when the tool supports it. Xcode operations can regenerate string catalogs or project files; inspect the diff and keep only authorized changes. Use the project's normal verification tasks or local CLI when MCP is unavailable. Coordinate shared devices before any Simulator/debug/preview/test operation, including MCP.
- For implementation, derive tests from specified behavior and the project's strategy. Separate deterministic logic tests from UI and real-device verification. Report actual checks, platform/OS versions, coverage where measured, and remaining unverified behavior.
