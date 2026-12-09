import { escapeHtml } from "@agent/markdown";

export type DocxOutlineItem = {
  headingIndex: number;
  level: number;
  pageIndex: number;
  pageNumber: number;
  text: string;
};

export type DocxPageSlice = {
  html: string;
  index: number;
  previewLabel: string;
};

function normalizeLabel(raw: string, fallback: string): string {
  const compact = raw.replace(/\s+/gu, " ").trim();
  if (compact.length === 0) return fallback;
  return compact.length > 26 ? `${compact.slice(0, 26)}…` : compact;
}

/** Splits sanitized DOCX HTML into A4 pages and extracts H1-H6 outline items with exact page numbers. */
export function buildDocxDocumentLayout(
  html: string,
  plainTextPreview: string,
  fallbackHeadings: readonly string[],
  isLandscape: boolean,
): {
  outlineItems: DocxOutlineItem[];
  pages: DocxPageSlice[];
} {
  const pages = splitDocxHtmlIntoPages(html, plainTextPreview, isLandscape);
  const outlineItems: DocxOutlineItem[] = [];

  if (typeof DOMParser !== "undefined") {
    for (const page of pages) {
      const doc = new DOMParser().parseFromString(page.html, "text/html");
      const headingElements = Array.from(doc.body.querySelectorAll("h1, h2, h3, h4, h5, h6"));
      for (const element of headingElements) {
        const text = element.textContent?.replace(/\s+/gu, " ").trim() ?? "";
        if (text.length === 0) continue;
        const level = Number(element.tagName.slice(1)) || 1;
        outlineItems.push({
          headingIndex: outlineItems.length,
          level,
          pageIndex: page.index,
          pageNumber: page.index + 1,
          text,
        });
      }
    }
  }

  if (outlineItems.length === 0 && fallbackHeadings.length > 0) {
    for (const heading of fallbackHeadings) {
      const text = heading.replace(/\s+/gu, " ").trim();
      if (text.length === 0) continue;
      outlineItems.push({
        headingIndex: outlineItems.length,
        level: 1,
        pageIndex: 0,
        pageNumber: 1,
        text,
      });
    }
  }

  return { outlineItems, pages };
}

/** Extracts hierarchical h1-h6 outline headings from rendered DOCX HTML. */
export function extractDocxOutline(
  html: string,
  fallbackHeadings: readonly string[],
): DocxOutlineItem[] {
  return buildDocxDocumentLayout(html, "", fallbackHeadings, false).outlineItems;
}

function isExplicitPageBreak(element: Element): boolean {
  if (element.classList.contains("docx-page-break")) return true;
  const styleAttr = element.getAttribute("style")?.toLowerCase() ?? "";
  return styleAttr.includes("page-break-before") || styleAttr.includes("break-before: page");
}

function estimateBlockUnits(element: Element, isLandscape: boolean): number {
  const tag = element.tagName.toLowerCase();
  const textLen = element.textContent?.trim().length ?? 0;
  const charsPerLine = isLandscape ? 62 : 42;

  if (/^h[1-6]$/u.test(tag)) {
    const level = Number(tag.slice(1));
    const lines = Math.max(1, Math.ceil(textLen / (charsPerLine * 0.72)));
    return (level === 1 ? 34 : 26) + lines * 26;
  }
  if (tag === "table") {
    const rows = Math.max(1, element.querySelectorAll("tr").length);
    return 36 + rows * 32;
  }
  if (tag === "ul" || tag === "ol") {
    const items = Math.max(1, element.querySelectorAll("li").length);
    return 18 + Math.max(items * 26, Math.ceil(textLen / charsPerLine) * 24);
  }
  if (tag === "img" || element.querySelector("img") !== null) {
    return 240 + Math.ceil(textLen / charsPerLine) * 24;
  }
  if (tag === "hr") return 26;
  if (tag === "blockquote") {
    return 32 + Math.max(1, Math.ceil(textLen / Math.max(20, charsPerLine - 6))) * 24;
  }
  return 20 + Math.max(1, Math.ceil(textLen / charsPerLine)) * 24;
}

/** Splits sanitized DOCX HTML into estimated A4 sheet pages for page-by-page preview & card thumbnails. */
export function splitDocxHtmlIntoPages(
  html: string,
  plainTextPreview: string,
  isLandscape: boolean,
): DocxPageSlice[] {
  const fallbackHtml = html.trim().length > 0
    ? html
    : `<p>${escapeHtml(plainTextPreview.trim() || "空文档")}</p>`;

  if (typeof DOMParser === "undefined") {
    return [{
      html: fallbackHtml,
      index: 0,
      previewLabel: normalizeLabel(plainTextPreview, "第 1 页"),
    }];
  }

  const doc = new DOMParser().parseFromString(fallbackHtml, "text/html");
  const blocks: { explicitBreak: boolean; html: string; isHeading: boolean; text: string; units: number }[] = [];

  for (const node of Array.from(doc.body.childNodes)) {
    if (node.nodeType === 1) {
      const element = node as Element;
      const explicitBreak = isExplicitPageBreak(element);
      const text = element.textContent?.trim() ?? "";
      if (explicitBreak && text.length === 0 && element.querySelector("img, table") === null) {
        blocks.push({ explicitBreak: true, html: "", isHeading: false, text: "", units: 0 });
        continue;
      }
      blocks.push({
        explicitBreak,
        html: element.outerHTML,
        isHeading: /^H[1-6]$/u.test(element.tagName),
        text,
        units: estimateBlockUnits(element, isLandscape),
      });
    } else if (node.nodeType === 3) {
      const text = node.textContent?.trim() ?? "";
      if (text.length > 0) {
        blocks.push({
          explicitBreak: false,
          html: `<p>${escapeHtml(text)}</p>`,
          isHeading: false,
          text,
          units: 20 + Math.max(1, Math.ceil(text.length / (isLandscape ? 62 : 42))) * 24,
        });
      }
    }
  }

  if (blocks.length === 0) {
    return [{
      html: fallbackHtml,
      index: 0,
      previewLabel: normalizeLabel(plainTextPreview, "第 1 页"),
    }];
  }

  const pageBudget = isLandscape ? 580 : 900;
  const pages: DocxPageSlice[] = [];
  let currentHtml: string[] = [];
  let currentLabel = "";
  let currentUnits = 0;

  const flushPage = (): void => {
    if (currentHtml.length === 0) return;
    const index = pages.length;
    pages.push({
      html: currentHtml.join(""),
      index,
      previewLabel: normalizeLabel(currentLabel, `第 ${index + 1} 页`),
    });
    currentHtml = [];
    currentLabel = "";
    currentUnits = 0;
  };

  for (const block of blocks) {
    if (block.explicitBreak) {
      flushPage();
      if (block.html.length === 0) continue;
    }

    const wouldOverflow = currentUnits + block.units > pageBudget;
    const orphanHeading = block.isHeading && pageBudget - currentUnits < 140;
    if (currentHtml.length > 0 && (wouldOverflow || orphanHeading)) {
      flushPage();
    }

    currentHtml.push(block.html);
    currentUnits += block.units;
    if (currentLabel.length === 0 && block.text.length > 0) {
      currentLabel = block.text;
    } else if (block.isHeading && currentHtml.length <= 2 && currentLabel.length === 0) {
      currentLabel = block.text;
    }
  }

  flushPage();
  if (pages.length === 0) {
    return [{
      html: fallbackHtml,
      index: 0,
      previewLabel: normalizeLabel(plainTextPreview, "第 1 页"),
    }];
  }
  return pages;
}
