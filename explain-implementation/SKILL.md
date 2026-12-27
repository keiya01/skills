---
name: explain-implementation
description: Explain a finished implementation as a visual HTML page so the user can review it and catch up. Use for requests such as "実装を説明して", "コードとファイル構成を説明して", or "レビューできるようにまとめて".
---

# Explain Implementation

Write a self-contained HTML page for a person reviewing an implementation you or another agent made. After reading it, they should be able to say why it exists, what each feature does, where its code is, and what to question. Write in the language the user normally uses unless asked otherwise, and set `lang` on the page's `<html>` to match.

## 1. Collect evidence

- Read the current source, tests, docs, and the request history. Confirm which version is being explained.
- List the features a user or caller can see: UI, commands, APIs, file formats. For each, find the reason, the interface, the files, and the tests.
- Take reasons from the user's words, specs, or commits. Mark a reason as an inference (推測) when it is yours, and as the implementer's decision (実装者の判断) when nobody asked for it.
- Run one representative example. Capture real input, intermediate values, and output. Run the tests.
- Look for problems as a reviewer would. Reproduce each one before listing it. Do not change the code.

## 2. Structure by feature

Organize by feature, not by file or execution order. Use this order:

1. **Overview**: what it is in two sentences, the result as a picture, what to review first with links, and what is verified or not.
2. **Whole picture**: one flow from input to output, with the feature number and file for each stage. Follow with the file tree, one role per file.
3. **Features**: one numbered section each, always with the same five parts. The build writes their headings in Japanese when the page's `lang` is `ja`, and in English otherwise:
   - Why: the problem or request, and its source
   - What: the interface with a real example and its result
   - How: the related files, the concept behind the approach, then the steps in order, each with a short explanation and the code that does it
   - Test: the tests that protect it, and what they do not cover
   - Review: decisions, trade-offs, and known problems, written so the reader can agree or object
4. **Reference**: shared data shapes, where to make common changes, full source.

Explain the concept before the code: what problem the approach solves and how it thinks about it, in words a reader new to the topic can follow. Then show how the code does it.

Explain each thing once, in the feature that owns it, and link to it elsewhere. Introduce a term before using it. For a large codebase, cover the features that matter for the review, and say what was left out.

## 3. Build the page from components

Copy `assets/template.html` and fill it in with the components in [references/components.md](references/components.md). They provide the table of contents, headings, code blocks, file table, figures, and flow diagram, so do not write your own versions. Build with `scripts/build.mjs`.

- Give each feature a figure where one helps: a screenshot, a before-and-after pair, an intermediate state, or a flow. Prefer output captured from the real code over drawings. Say in the caption what to notice.
- Put real values next to the code that produces them.
- Quote only the lines that carry the point, always with `x-code`, so that excerpts come from the current source. Say what the code does and why it is written that way; do not paraphrase it line by line.
- Leave out secrets, personal data, and images that may not be shared.

If a component is missing, add it to `scripts/build.mjs` and `references/components.md` when other pages would use it too. Otherwise use plain HTML and `--css`.

## 4. Check before delivery

- Fix every error the build reports.
- View the page at desktop and phone widths and in dark mode if supported. Scroll a long code block to its right end.
- Confirm that every listed problem was reproduced or is marked as unconfirmed.
- Read only the overview and headings. If they do not tell the whole story, fix the structure.

Deliver the file with a short message: what the page covers, the review points that matter most, and what remains unverified.
