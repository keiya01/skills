# Board and portable contracts

The supplied board uses Vite, vanilla TypeScript/CSS, Vitest + fast-check, and Playwright Core with an installed Chrome/Chromium. No server is required beyond a temporary loopback preview/test server. Do not open an untrusted project in this board without review; previews execute local source.

## Run
From the initialized board:
- `npm ci` (review pinned dependencies and lockfile first)
- `npm run dev` opens a local preview (127.0.0.1). No public deployment.
- `npm test` runs pure tests. `npm run test:browser` runs the Chrome interaction suite; set `BOARD_CHROME` if Chrome is not at a standard path.
- `npm run verify` runs the tests, generates a machine result, and builds `dist/`. Add `-- --swift` to include the bundled macOS Swift logic example. This is not a SwiftUI or device test.
- `npm run index` regenerates `.generated/index.json` for programmatic lookup. The generated data, test reports and build are gitignored; never edit the generated index directly.
- To add a testable component, add its manifest, portable fixtures, Vitest file and a browser check to `scripts/browser-check.mjs`. The starter browser suite exercises eight explicit components; extend the check list for new components, or replace the starter suite as appropriate. A component without a matching check remains not_run. Never set success in a manifest.

## Agent and reviewer workflow

Human reviewers use the board or focused review pages, not an editor. The agent uses JSON CLI output, source manifests and tests. From the board directory:

```sh
npm run --silent board -- list status
npm run --silent board -- inspect status-filter
npm run --silent board -- link status-filter:Open
npm run --silent board -- layout
npm run --silent board -- layout set component status-filter 40 20
npm run board -- verify status-filter --swift
npm run --silent board -- capture status-filter:Open
```

The single-component link shows only that component and optional variant, including live previews, reset, Props inspector, event observations, an expandable portable behavior contract and the registered platform evidence. Search can also match a platform or evidence status. Layout CLI edits the **versioned layout**, not ephemeral browser-local placements; export the current browser layout and explicitly apply it to the versioned file if desired. A changed versioned layout invalidates the old browser-local placement key. The verify shortcut runs the whole registered suite and then emits the requested component result; it is not a selective runner. Capture produces a local PNG via a temporary loopback server and installed browser, not an uploaded image.

### Reference → candidate → approval

```sh
# Before editing an existing component:
npm run --silent board -- review start filter-change status-filter:Open --title "Filter change" --check "Choose completed and close the menu"
# Change the implementation and contract as required; verify:
npm run verify -- --swift
# Capture the exact rendered candidate:
npm run --silent board -- review candidate filter-change --summary "Describe the user-facing change"
# Send the returned pinned review URL and full review revision hash to the reviewer.
# ONLY after an explicit approval of that exact revision:
npm run --silent board -- review approve filter-change <revision-hash>
```

Use `--new` for a feature with no prior reference (the target ID may not exist yet). Set `BOARD_URL` for a different local preview port; the default is 127.0.0.1:5173. Fresh boards do not inherit demo review snapshots or review metadata from the skill repository. Multiple components/variants may be selected. `review show <id>` retrieves the current metadata. Do not silently replace a captured reference. Each snapshot is a static Vite bundle with relative assets under `public/review-snapshots/<sha256>/`. Ordinary public assets are copied into the snapshot and included in the source fingerprint; only `reviews/`, `review-revisions/`, and `review-snapshots/` are excluded from public asset copies/hashes. Use Vite imports or `publicAsset("path/to/image.svg")` from src/controls.ts for runtime public URLs. Literal root-relative URLs referring to known public assets in emitted code are rejected. Use bundled, deterministic local fixtures, not runtime network, absolute URLs or shared persistent storage. Snapshot HTML includes a restrictive CSP (including no fetch/connect). This is a trusted local development workflow, not a sandbox for hostile JavaScript; browser same-origin state and dynamically constructed root URLs are not proven isolated. Both independent preview instances can be operated and opened separately; missing components/variants are explicit.

Mutable review metadata under `public/reviews/<id>.json` references the latest revision. The actual review URL is pinned to `?review=<id>&revision=<sha256>`; immutable canonical JSON under `public/review-revisions/<revisionHash>.json` binds the review ID, title, target components/variants, checklist, both bundle hashes, source fingerprints, captured target specifications/evidence and author summary when available. The browser checks the revision file digest. Old links display that exact revision, not a substituted candidate, and show historical/unapprovable status when no longer current. Approval checks that current metadata still matches the envelope, the current source fingerprint matches, and both saved bundles rehash correctly. Legacy unpinned candidates cannot be approved; recapture them. Old pinned revisions without captured specifications retain their frozen preview but cannot display a structured comparison; recapture before using the new review interface for approval. The CLI still validates its original immutable envelope and bundle hashes. A summary is authored text, not generated evidence. Structured changes compare registered descriptions, props, scoped variants and behavior contracts (not arbitrary source diffs). A missing or unchanged specification is explicit; source-only changes can still affect behavior. A single board-level, fail-closed exclusive lock serializes review mutations (start, candidate, approval). If a crash leaves `.generated/review-write.lock`, inspect owner.json and confirm that process has ended before manually removing it; never bypass a live lock. Promotion updates only the reference pointer, not the app, Git state or native platform. It does not authenticate a human or constitute OS-enforced approval. Historical snapshots and immutable revision JSON remain available; retain them together with their review metadata.

Test status reflects captured registered tests, not independent production verification. A snapshot with stale/not_run results may be reviewed for design only and must not be called a passing implementation. The browser validates the immutable revision manifest hash; full bundle digest is checked at promotion, not every browser resource fetch. No guarantees against malicious local code or tampering with the verifier itself. Do not include credentials or private production data.

## Authoring
One directory under `components/<stable-id>/` per component, with component.json and optional contract.json. Match the ID to the directory. See the status-filter fixture for the format. The preview source must be within `src/previews.ts` or `src/previews/` and named exportName must be a function returning a live HTMLElement from props and an event callback. Web components already belonging to the production app can be imported by a thin preview adapter instead of duplicated. Keep previews free of production credentials or live writes. Use DTCG 2025.10 tokens for shared visual values; native rendering mapping is platform-specific.

The nonmodal right Inspector leaves the board visible (bottom overlay on narrow screens); Close or Escape restores focus to the original control. Props with string, boolean, bounded number and enum types generate Inspector inputs from the manifest. Select a variant, edit only its live preview, reset it, and inspect contracts and verification evidence in the same panel. Variants are named overrides of default props. The user only selects variants, adjusts the live preview and resets it. After agreement, the agent reads the component via the board CLI and writes the named variant override into its component manifest JSON, updates tests/contracts as needed, and regenerates the index and verification. There is no browser-side variant creation, saving or export. Drag group headings or card headers (not preview controls). Pan on the background, scroll or trackpad to pan, Ctrl/Cmd-wheel or toolbar controls to zoom, Fit for the whole board or group. Auto layout resets locations. Positions are stored in browser local storage by board title and exported/imported as board-layout.json; explicitly replace the versioned file when content is approved. Use list mode for narrow screens. Group IDs are the manifest's group values. Prefer stable names and IDs; rename deliberately. Layout is separate from component definitions.

## Index schema
The manifest has schemaVersion: 1, id, name, group, feature (optional), description, preview (board-relative), exportName, props, variants, contract (relative to component directory), implementations keyed by platform. Each implementation has source and tests arrays of references, optional testSupport for helpers/fixtures/build configuration, and an explicit verification runner:
```json
{"kind":"directory","path":"App/Components/StatusFilter","entry":"StatusFilter.swift","symbol":"StatusFilter"}
```
`kind` is file or directory, entry is optional inside a directory, symbol optional. Paths are relative to projectRoot in board.config.json. Multiple files and directories are allowed. The index validates resolution, rejects paths escaping the project and symlink references, and hashes files, shared contract and common board inputs. Missing files are shown as missing; missing results as not_run. A changed fingerprint means stale. Scope is explicitly registered inputs, not the entire app or dependency graph: register additional relevant source or configuration paths. Report generation relies on the fixed verification script, not on an LLM declaration; this is not an OS-enforced independent verifier.

## Verification runners and scopes

`tests` means runnable tests, not arbitrary test-directory contents. Put reusable fixtures and helpers in `testSupport` so they are hashed but do not have to appear as independent executed tests. The board records the runner, scope, concrete test file paths, available test IDs, status and reason. Reports from old schemas or nonmatching inputs/runner identity are not evidence.

- Web preview: `"verification":{"runner":"vitest-browser","scope":"preview","browserCheck":"status-filter"}`. Every registered runnable test file must appear in Vitest's JSON output, have assertions and no failures/skips; the browser report must contain the exact component check ID and typecheck/build must pass.
- Swift model: `"verification":{"runner":"swift-package","scope":"model","package":"examples/swift","testTarget":"FilterModelTests","testIds":["FilterModelTests.portableCases()"]}`. Paths are project-relative; include Package.swift, Package.resolved if present, source target dependencies and test support. The fixed runner first validates SwiftPM's package description (source and test files/target dependencies match registered paths), then runs the whole declared Swift Testing target with xUnit output and checks the exact IDs, counts and no skips/failures. It does not claim per-file execution traces from xUnit; the files are validated as package target inputs. Only dependency-free local Swift model packages (no package dependencies/resources; Swift Testing, not XCTest) are supported by this sample runner. Request via `npm run verify -- --swift`. Other implementations stay not_run unless a real runner is configured.
- Actual iOS UI/device verification is deliberately unimplemented by this model runner. A future dedicated adapter would bind the Xcode project/workspace, scheme, test target, simulator/device and relevant build configuration, execute xcodebuild tests, parse the result bundle, and match declared test IDs. Do not set UI/device status from a SwiftPM model test.

Application-specific runners should have fixed argument schemas, deterministic structured results and no arbitrary shell commands read from manifests. Input hashes include build/test configuration, tests/support files, contracts and registered implementation files; Web includes shared board source/public assets. Run verification to completion before capturing the candidate; verification operations are serialized by a separate fail-closed lock. These are deterministic local checks, not a verifier separated from agent permissions or a production CI attestation.

## Contract schema
The contract is semantic, not coupled to DOM or SwiftUI. Each case has an ID, initial state, sequence of actions with type/value as relevant, and expected observation. The target adapter must run the same cases against its actual implementation. The included Swift package consumes the same status-filter/contract.json as Vitest; the generic task status example maps Pending to an empty checkbox, Completed to a checked checkbox, All to a list, and an unset selection to the filter icon. Web behavior is implemented in src/models.ts (filterReduce/filterObserve), the Web preview in src/previews.ts (filterPreview), and the Swift model adapter in examples/swift/Sources/FilterModel/FilterModel.swift (FilterState.apply). Do not mistake this example for a native UI implementation. Add property checks for broad invariants, example tests for regressions and Quint for complex state specifications. For real UI check accessibility, focus, input, motion, rendering and platform behavior in addition to model tests. Apple HIG and WAI-ARIA APG inform platform-specific behavior; do not force Web style onto native controls.

References: [DTCG stable format](https://www.designtokens.org/tr/2025.10/format/), [WAI-ARIA APG](https://www.w3.org/WAI/ARIA/apg/), [Apple HIG](https://developer.apple.com/design/human-interface-guidelines), [Storybook stories](https://storybook.js.org/docs/writing-stories), [Vitest component testing](https://vitest.dev/guide/browser/). A headless library such as Zag can be useful with its supported frameworks, but don't introduce one without a specific need.
