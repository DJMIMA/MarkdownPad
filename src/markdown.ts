import DOMPurify from "dompurify";
import MarkdownIt from "markdown-it";

export interface MarkdownPrintDocument {
  title: string;
  bodyHtml: string;
  styles: string;
}

const renderer = new MarkdownIt({
  html: true,
  linkify: false,
  // Print what the editor shows: no smart quotes, (c) -> (C) or -- -> dash.
  typographer: false,
});

type ImageResolver = (source: string) => string | null;

// GFM task list items ("- [ ] todo", "- [x] done") print as check boxes,
// like the editor shows them, instead of the literal brackets.
renderer.core.ruler.after("inline", "markdownpad-task-lists", (state) => {
  const tokens = state.tokens;

  for (let index = 2; index < tokens.length; index += 1) {
    const inline = tokens[index];

    if (
      inline.type !== "inline" ||
      tokens[index - 1].type !== "paragraph_open" ||
      tokens[index - 2].type !== "list_item_open"
    ) {
      continue;
    }

    const match = /^\[([ xX])\][ \t]+/.exec(inline.content);
    const first = inline.children?.[0];

    if (!match || !first || first.type !== "text" || !first.content.startsWith(match[0])) {
      continue;
    }

    const checked = match[1] !== " ";
    first.content = first.content.slice(match[0].length);
    const box = new state.Token("html_inline", "", 0);
    box.content = `<span class="task-box${checked ? " checked" : ""}" aria-hidden="true">${checked ? "☑" : "☐"}</span> `;
    inline.children?.unshift(box);
    tokens[index - 2].attrJoin("class", "task-list-item");
  }
});

// Image paths are resolved like in the editor (relative to the file), since
// the print window has no notion of the document's folder. An image that
// cannot be shown prints its alt text (or its source) instead of a
// broken-image icon, like the editor.
const defaultImageRule = renderer.renderer.rules.image;

function unavailableImageHtml(alt: string, source: string) {
  return `<span class="image-unavailable" title="${escapeHtml(
    `画像を表示できません: ${source}`,
  )}">${escapeHtml(alt || source)}</span>`;
}

renderer.renderer.rules.image = (tokens, index, options, env, self) => {
  const token = tokens[index];
  const source = token.attrGet("src");
  const resolveImage = (env as { resolveImage?: ImageResolver } | undefined)?.resolveImage;

  if (resolveImage) {
    const resolved = source ? resolveImage(String(source)) : null;

    if (!resolved) {
      return unavailableImageHtml(
        self.renderInlineAsText(token.children ?? [], options, env),
        String(source ?? ""),
      );
    }

    token.attrSet("src", resolved);
  }

  return defaultImageRule
    ? defaultImageRule(tokens, index, options, env, self)
    : self.renderToken(tokens, index, options);
};

const printStyles = `
  @media print {
    body {
      margin: 0;
      background: #ffffff;
    }
  }

  .markdown-print-document {
    margin: 48px auto;
    max-width: 760px;
    color: #222222;
    font-family: "Segoe UI Variable Text", "Segoe UI", "Yu Gothic UI",
      "Hiragino Sans", "Meiryo", system-ui, sans-serif;
    line-height: 1.6;
  }

  .markdown-print-document h1,
  .markdown-print-document h2,
  .markdown-print-document h3,
  .markdown-print-document h4,
  .markdown-print-document h5,
  .markdown-print-document h6 {
    color: #222222;
    line-height: 1.3;
  }

  .markdown-print-document h1 {
    font-size: 1.8em;
  }

  .markdown-print-document code,
  .markdown-print-document pre {
    font-family: "Cascadia Mono", "Consolas", "BIZ UDGothic", monospace;
    font-size: 0.875em;
  }

  .markdown-print-document :not(pre) > code {
    padding: 0.1em 0.25em;
    border-radius: 3px;
    background: #f2f2f2;
  }

  .markdown-print-document pre code {
    font-size: 1em;
  }

  .markdown-print-document pre {
    padding: 12px 16px;
    overflow: auto;
    border-radius: 4px;
    background: #f6f6f6;
  }

  .markdown-print-document li.task-list-item {
    list-style: none;
  }

  .markdown-print-document .task-box {
    display: inline-block;
    width: 1.2em;
    margin-left: -1.3em;
  }

  .markdown-print-document blockquote {
    margin-left: 0;
    padding-left: 1em;
    border-left: 2px solid #2f6bd0;
    color: #3d3d3d;
  }

  .markdown-print-document table {
    width: auto;
    max-width: 100%;
    border-collapse: collapse;
  }

  .markdown-print-document th,
  .markdown-print-document td {
    border: 1px solid #dedede;
    padding: 5px 12px;
    text-align: left;
  }

  .markdown-print-document th {
    background: #f6f6f6;
  }

  .markdown-print-document a {
    color: #2f6bd0;
  }

  .markdown-print-document img {
    max-width: 100%;
  }

  .markdown-print-document .image-unavailable {
    color: #6b6b6b;
    font-size: 0.86em;
  }

  @page {
    margin: 18mm;
  }

  @media print {
    .markdown-print-document {
      margin: 0;
      max-width: none;
    }

    /* Paper cannot scroll: wrap long code lines and table cells instead of
       cutting them off at the page edge. */
    .markdown-print-document pre {
      overflow: visible;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }

    .markdown-print-document th,
    .markdown-print-document td {
      overflow-wrap: anywhere;
    }

    .markdown-print-document pre,
    .markdown-print-document tr,
    .markdown-print-document img {
      break-inside: avoid;
    }
  }
`;

// Used when DOMPurify cannot run (no DOM, e.g. in Node): raw HTML in the
// Markdown is escaped instead of passed through, so output is always safe.
const htmlFreeRenderer = new MarkdownIt({
  html: false,
  linkify: false,
  typographer: false,
});
htmlFreeRenderer.core.ruler = renderer.core.ruler;
htmlFreeRenderer.renderer.rules.image = (...args) => renderer.renderer.rules.image!(...args);

function canSanitize() {
  const purifier = DOMPurify as typeof DOMPurify & {
    sanitize?: typeof DOMPurify.sanitize;
  };

  return typeof purifier.sanitize === "function" && purifier.isSupported !== false;
}

function escapeHtml(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function markdownToSafeHtml(
  markdown: string,
  resolveImage?: (source: string) => string | null,
) {
  if (!canSanitize()) {
    return htmlFreeRenderer.render(markdown, { resolveImage });
  }

  // Markdown images are left as written here and resolved below together
  // with raw HTML <img>, so both follow the same rules.
  const sanitized = DOMPurify.sanitize(renderer.render(markdown), {
    USE_PROFILES: {
      html: true,
    },
  });

  return resolveImage ? resolveHtmlImages(sanitized, resolveImage) : sanitized;
}

/**
 * Resolves every <img> in sanitized HTML like a Markdown image, and turns
 * those that cannot be shown into their alt text (or source). The HTML is
 * parsed in an inert template, so nothing loads while this runs.
 */
function resolveHtmlImages(html: string, resolveImage: ImageResolver) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const content = template.content;

  // srcset would load other files than the resolved src.
  content.querySelectorAll("picture source").forEach((source) => source.remove());

  content.querySelectorAll("img").forEach((image) => {
    const source = image.getAttribute("src") ?? "";
    const resolved = source ? resolveImage(source) : null;
    image.removeAttribute("srcset");
    image.removeAttribute("sizes");

    if (resolved) {
      image.setAttribute("src", resolved);
      return;
    }

    const placeholder = content.ownerDocument.createElement("span");
    placeholder.className = "image-unavailable";
    placeholder.title = `画像を表示できません: ${source}`;
    placeholder.textContent = image.getAttribute("alt") || source;
    image.replaceWith(placeholder);
  });

  return template.innerHTML;
}

export function markdownPrintDocument(
  markdown: string,
  title: string,
  resolveImage?: (source: string) => string | null,
) {
  return {
    title,
    bodyHtml: markdownToSafeHtml(markdown, resolveImage),
    styles: printStyles,
  };
}

export function markdownPrintDocumentHtml(document: MarkdownPrintDocument) {
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <title>${escapeHtml(document.title)}</title>
    <style>${document.styles}</style>
  </head>
  <body>
    <main class="markdown-print-document">${document.bodyHtml}</main>
  </body>
</html>`;
}
