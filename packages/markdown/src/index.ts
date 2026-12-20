export {
  defaultObsidianWikilinkLabel,
  documentLinkFragment,
  findBareExternalLinks,
  findMarkdownHeadingLine,
  findObsidianWikilinks,
  isExternalDocumentLink,
  isMarkdownWikilinkTarget,
  markdownHeadingAnchor,
  nextMarkdownHeadingAnchor,
  normalizeBareExternalLink,
  parseLineRangeFragment,
  parseObsidianWikilink,
  resolveVaultDocumentLink,
  type LineRange,
  type ObsidianWikilink,
  type ObsidianWikilinkMatch,
} from "./document/document-links.js";
export {
  createDocumentReference,
  formatReferenceLineBadge,
  referenceLineLabel,
  referenceMetadata,
  referencePathCandidates,
  resolveDocumentReference,
  stripReferenceMetadata,
  type ReferenceDocument,
  type ReferencePreview,
  type ReferenceRange,
} from "./document/document-references.js";
export {
  buildMarkdownOutlineTree,
  collectOutlineParentLines,
  markdownOutlineRevealEvent,
  parseMarkdownOutline,
  type MarkdownOutlineItem,
  type MarkdownOutlineNode,
  type MarkdownOutlineRevealTarget,
} from "./document/document-outline.js";
export {
  isSupportedTextFile,
  markdownFileAccept,
  preserveSupportedTextExtension,
  readMarkdownFile,
  stripSupportedTextExtension,
} from "./document/markdown-files.js";
export {
  parseYamlFrontmatter,
  splitYamlFrontmatter,
  type MarkdownFrontmatter,
  type MarkdownFrontmatterEntry,
  type MarkdownFrontmatterValue,
  type ParsedYamlFrontmatter,
} from "./document/markdown-frontmatter.js";
export {
  HORIZONTAL_RULE_TEXT_PATTERN,
  parseHorizontalRuleText,
  type ParsedHorizontalRuleText,
} from "./syntax/horizontal-rule-text.js";
export {
  markdownCaptionText,
  mermaidFenceCaption,
} from "./syntax/mermaid-fence.js";
export {
  parseMarkdownCalloutHeader,
  separateMarkdownCallouts,
  type MarkdownCalloutHeader,
  type MarkdownCalloutTone,
} from "./syntax/markdown-callout.js";
export {
  isConventionalUnnumberedHeading,
  parseUnnumberedHeadingText,
} from "./syntax/markdown-heading-attributes.js";
export { normalizeAdjacentBoldTableCaptions } from "./syntax/markdown-block-caption.js";
export {
  extractExplicitImageCaptions,
  type ImageCaptionExtraction,
} from "./syntax/markdown-image-caption.js";
export {
  findBlockMarkdownMath,
  findInlineMarkdownMath,
  normalizeMathSource,
  stripMarkdownQuotePrefix,
  type MarkdownMathRange,
} from "./syntax/markdown-math.js";
export {
  markdownHtmlObjectEnd,
  markdownInlineHtmlPlugin,
  markdownInlineHtmlTagRanges,
  markdownInlineHtmlTags,
  markdownInlineHtmlVoidTags,
  parseMarkdownInlineHtmlTag,
  splitMarkdownInlineHtml,
  type MarkdownInlineHtmlPart,
  type MarkdownInlineHtmlTag,
} from "./plugins/markdown-inline-html.js";
export { markdownMathPlugin } from "./plugins/markdown-math-plugin.js";
export { imageLengthPixels, markdownImageSizePlugin } from "./plugins/markdown-image-size.js";
export { obsidianWikilinkPlugin } from "./plugins/obsidian-wikilinks.js";
export {
  findRelaxedEmphasisRanges,
  relaxedEmphasisPlugin,
  type RelaxedEmphasisRange,
} from "./plugins/relaxed-emphasis.js";
export {
  findRelaxedStrongRanges,
  relaxedStrongPlugin,
  type RelaxedStrongRange,
} from "./plugins/relaxed-strong.js";
export { escapeHtml } from "./text/html.js";
