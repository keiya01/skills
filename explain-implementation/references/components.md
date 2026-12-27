# Page components

Write the page as HTML with the `x-*` components below. `scripts/build.mjs` expands them into one self-contained file. Start from `assets/template.html`, which already contains the full structure, and set `<html lang>` to the language of the page. Fixed headings and labels are in Japanese for `ja` and in English for any other language. Use plain HTML for paragraphs, lists, and tables.

```sh
npm install --prefix <skill>/scripts   # first time only
node <skill>/scripts/build.mjs page.html --root <repository> --out report.html
```

Paths in `file` and `files` are relative to `--root`. Image paths are relative to `page.html`. Pass `--css extra.css` for page-specific styles. The CSS variables at the top of `assets/page.css` set colors and fonts.

In attribute values, `` `text` `` becomes inline code. Write `"` as `&quot;`, `<` as `&lt;`, and `>` as `&gt;`.

## Structure

| Component | Use |
| --- | --- |
| `<x-toc />` | Table of contents, generated from sections, features, and `<h3 id>` inside sections. |
| `<x-section id="" title="">…</x-section>` | Overview and reference sections. |
| `<x-feature title="">…</x-feature>` | One feature. Numbered automatically as `#f1`, `#f2`. Contains the seven components below. |
| `<x-lede>…</x-lede>` | Required first child of a feature: what it does, in one sentence. |
| `<x-why>` `<x-what>` `<x-how files="">` `<x-test>` `<x-review>` | The five headings, each exactly once and in this order. They get ids such as `#f1-review`. `files` lists the related files, separated by spaces. |
| `<x-idea>…</x-idea>` | The concept behind a feature, before its first code block. |
| `<x-part title="">…</x-part>` | One numbered step inside `x-how`. |

## Code and data

| Component | Use |
| --- | --- |
| `<x-code file="" find="" lines="" />` | Excerpt from the current source. `find` is a regular expression that matches only the first line; `lines` is the number of lines. Adds highlighting, fixed line numbers, and a link to the full source. |
| `<x-text title="" lang="">…</x-text>` | A command or a snippet that is not in the repository. Write the content as is, without escaping. |
| `<x-text title="" data>…</x-text>` | Real input, intermediate values, or output, on a yellow background. |
| `<x-source files="" />` | Full source of the listed files, collapsed, with a function index. Accepts `*` in the file name, such as `src/*.js`. Links from `x-code` and `x-files` work for the files listed here. |
| `<x-files>…</x-files>` | File table. One file per line: `path \| role \| feature numbers`. A line starting with `#` begins a group: `# src/ \| description`. Line counts are filled in. |

## Figures

| Component | Use |
| --- | --- |
| `<x-figures cols="4">…</x-figures>` | A row of images to compare. Add a `<figcaption>` that says what to notice. |
| `<x-figure src="" alt="" label="" />` | One image in the row. |
| `<x-image src="" alt="" />` | A single image. Wrap it in `<figure>` to add a caption. |
| `<x-flow>…</x-flow>` | A flow diagram, left to right, or top to bottom on phones. Up to five steps. |
| `<x-step title="" files="" out="" href="">…</x-step>` | One step. `out` names the data passed on. `files` and `href` are optional. |

Resize images to about twice their displayed width before embedding.

Useful classes: `columns` places two blocks side by side, and `<span class="tag">推測</span>` (or `Inference`) marks an inference.

The build stops with the reason when a component or attribute is unknown, `find` matches zero or several lines, a file is missing, a feature lacks a heading, or an internal link has no target.
