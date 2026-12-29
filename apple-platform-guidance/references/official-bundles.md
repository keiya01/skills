# Verify the active Xcode and its bundled skills

This skill supplies locally authored guidance and a read-only verifier/exporter, **not** Apple's bundled skill content. Use the matching Xcode installed on the machine. No Xcode version or exported skill name is assumed to exist.

## Verify and export locally

From this skill folder on macOS, with Python 3:

```sh
python3 scripts/apple_skills.py check
# Add --require-mcp if the task uses the Xcode MCP bridge.
```

The verifier resolves the effective developer directory (explicit DEVELOPER_DIR, otherwise xcode-select), checks the Xcode app with normal strict codesign verification, the embedded designated requirement and bundle identifier, and Gatekeeper's enabled, accepted Mac App Store assessment. It checks that xcrun resolves Xcode tools inside that verified developer directory and compares each tool with its SHA-256 seal in Xcode's signed CodeResources. The Xcodebuild and MCP bridge executables also need their own valid Apple signatures. The `agent` launcher can be a shell script; its bundle seal is the evidence, not a nonexistent standalone executable signature. Unavailable optional tools are reported as such. Verification is deliberately limited to Mac App Store-verified Xcode; do not label another source verified without an independently approved policy.

The official exporter may launch Xcode. Only export when launching Xcode and writing the selected output parent are within the task’s authorization; for a read-only documentation question, you can simply use Apple documentation. Choose an existing local output parent outside the tracked repository or in its ignored build directory. Export to a fresh private directory; supply only the names relevant to the task, as supported by the authenticated Xcode:

```sh
python3 scripts/apple_skills.py export \
  --output-parent /absolute/path/to/local-output \
  --skill swiftui-specialist
```

The verifier exports with the active Xcode's official agent tool using a fresh, private output directory. It reports the Xcode version, developer path, selected bundle paths and SHA-256 tree digests. The names above are examples, not a guarantee of availability. Read only successfully verified, selected bundles. Find relevant local topic references in them, not generic instructions unrelated to the task.

To verify already installed/bundled copies, export again from the active Xcode and compare complete selected directories in the same operation:

```sh
python3 scripts/apple_skills.py export \
  --output-parent /absolute/path/to/local-output \
  --skill swiftui-specialist --skill app-resizability \
  --compare-root /absolute/path/to/project/.agents/skills
```

Comparison includes all nested files, relative paths, empty directories, executable bits, and byte contents, with no symlinks or other special files accepted. Metadata/key ordering changes, extra files, missing references, and byte changes are mismatches; do not normalize them silently. The result reports names of differing files, not their contents. Never replace local or installed copies automatically. A failed signature, unavailable tool, incomplete export, missing selected bundle, invalid path, or comparison mismatch is **not verified**. Skip those skills and use Apple documentation, or follow the required external-skill inspection workflow for nonmatching content. Never disable Gatekeeper, change Xcode selection globally, or silently escalate permissions to get a pass. If the environment prevents read-only native trust checks, disclose the blocker and obtain any required authorization or proceed without the bundles.

This is point-in-time verification within a trusted local workflow, not a runtime policy, OS sandbox, proof against concurrent file replacement, or permission to redistribute. Keep provenance and digests rather than publishing Apple bundles. Recheck when Xcode, tool resolution, or selected bundle contents change. The verifier neither installs skills nor connects to Xcode MCP; it does not execute imported skill scripts.

## Choose relevant exported guidance

Once verified, inspect the selected bundles' metadata and task-specific references. For example, a matching Xcode may provide guidance on view structure/data flow, SDK-specific SwiftUI features, resizability/scene context/safe areas, test modernization, or device interaction. Treat these as optional supporting guidance. Project testing/design rules and permissions still govern the actual work.

## Xcode MCP

Read [Apple's current external-agent documentation](https://developer.apple.com/documentation/xcode/giving-external-agents-access-to-xcode) for the matching Xcode and inspect the installed client help. If the user explicitly authorizes setup and `check --require-mcp` passes, typical current CLI registration commands are:

```sh
codex mcp add xcode -- xcrun mcpbridge
# Or, when using Claude Code:
claude mcp add --transport stdio xcode -- xcrun mcpbridge
```

Check the active Developer directory of the client process, not merely the shell used for verification; an agent can launch under a different Xcode selection. Registration may need a user-administered approval inside Xcode; request it through the normal UI and never approve it yourself. Verify the connection and intended workspace with a harmless lookup; do not assume specific tools are offered by all versions. Use only tools whose semantics and permissions are clear. If a matching MCP bridge is missing or unverified, use official Apple documentation and the project's approved local tools instead.
