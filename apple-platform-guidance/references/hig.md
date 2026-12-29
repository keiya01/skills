# HIG topic selection

Open and use the relevant **current** Apple [Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/) pages. Choose the platform and check release/change notes where relevant.

| Topic | Search the HIG for |
| --- | --- |
| Layout and presentation | Layout, typography, color, icons, SF Symbols, materials |
| Navigation and input | Tab bars, toolbars, sidebars, search fields, modality, sheets, menus, buttons, pickers, gestures |
| Feedback | Motion, feedback, haptics, Reduce Motion |
| Accessibility | Accessibility, VoiceOver, Dynamic Type, inclusion, Dark Mode, input and contrast |
| Form factor | Designing for iOS, iPadOS, macOS, watchOS, tvOS or visionOS; windows, multitasking, keyboards and pointing devices |
| Content and interaction | Writing, entering data, alerts, onboarding |

Use Apple-hosted pages, not cached summaries. If the rendered site needs JavaScript, Apple hosts DocC JSON for many pages at `https://developer.apple.com/tutorials/data/design/human-interface-guidelines/<page>.json`. Resolve the actual page slug from Apple's site; do not invent one. If official pages cannot be opened, state the limitation rather than claiming a current HIG review.

For new behaviors, keep a short decision record: **HIG recommendation → project choice → reason and user benefit → accessible/platform verification**. Preserve the user's approved design; only change it with a concrete rationale and the project's required approval.
