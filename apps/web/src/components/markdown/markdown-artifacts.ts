import MarkdownIt from "markdown-it";
import { artifactDisplayRefSchema, codeBlockReferenceSchema, presentHtmlToolInputSchema, previewFileLanguage } from "@agent/protocol";

const referenceParser = new MarkdownIt({ html: false });
type MarkdownRenderer = InstanceType<typeof MarkdownIt>;
type Token = ReturnType<MarkdownRenderer["parse"]>[number];

export function filePreviewPath(ref: string): string | null {
  if (!ref.startsWith("preview:")) return null;
  try {
    const result = presentHtmlToolInputSchema.safeParse({ path: decodeURIComponent(ref.slice(8)) });
    return result.success ? result.data.path ?? null : null;
  } catch { return null; }
}

export function isPageEmbed(src: string): boolean {
  const language = previewFileLanguage(src);
  return language === "react" || language === "html" || language === "vue";
}

function paragraphReference(tokens: Token[], index: number): { ref: string; link: number } | null {
  const opening = tokens[index], inline = tokens[index + 1], closing = tokens[index + 2];
  if (opening?.type !== "paragraph_open" || opening.level !== 0 || inline?.type !== "inline" || closing?.type !== "paragraph_close") return null;
  const children = inline.children;
  if (!children) return null;
  const image = children[0];
  if (children.length === 1 && image?.type === "image") {
    const src = image.attrGet("src");
    if (typeof src !== "string" || !isPageEmbed(src)) return null;
    const ref = `preview:${src}`;
    return filePreviewPath(ref) === null ? null : { ref, link: 0 };
  }
  if (children.length < 3) return null;
  const last = children.at(-1);
  const trailingStop = last?.type === "text" && /^[。.!！]$/u.test(last.content);
  const link = children.length - (trailingStop ? 4 : 3);
  if (children[link]?.type !== "link_open" || children[link + 1]?.type !== "text" || children[link + 2]?.type !== "link_close") return null;
  const href = String(children[link]?.attrGet("href") ?? "").replace(/^aster:\/\/display\//u, "");
  // A final "Preview: [label](codeblock:...)." can occupy its own delivery
  // slot without turning arbitrary inline references into executable embeds.
  if (link > 0) {
    const before = children[link - 1];
    if (before?.type !== "text" || !/[:：]\s*$/u.test(before.content) || !href.startsWith("codeblock:")) return null;
  }
  if (link === 0 && filePreviewPath(href) !== null) return { ref: href, link };
  const ref = artifactDisplayRefSchema.or(codeBlockReferenceSchema).safeParse(href);
  return ref.success ? { ref: ref.data, link } : null;
}

/** Use Markdown tokens, so fenced examples, quotes, lists and unfinished sentences stay text. */
export function standaloneArtifactReferences(content: string, streaming = false): ReadonlySet<string> {
  if (!content.includes("artifact:") && !content.includes("codeblock:") && !content.includes("preview:") && !content.includes("![")) return new Set();
  const tokens = referenceParser.parse(content, {});
  const lines = content.split("\n");
  return new Set(tokens.flatMap((_token, index) => {
    const ref = paragraphReference(tokens, index)?.ref ?? null;
    const end = tokens[index]?.map?.[1];
    return ref === null || (streaming && (end === undefined || end >= lines.length - 1)) ? [] : [ref];
  }));
}

export function markdownArtifactPlugin(markdown: MarkdownRenderer): void {
  markdown.core.ruler.after("inline", "artifact_references", state => {
    const env: unknown = state.env;
    if (typeof env !== "object" || env === null || !("artifactRefs" in env) || !Array.isArray(env.artifactRefs)) return;
    const available = new Set(env.artifactRefs), rendered = new Set<string>();
    const complete = "streaming" in env && env.streaming === true && "markdown" in env && typeof env.markdown === "string"
      ? standaloneArtifactReferences(env.markdown, true) : null;
    for (let index = 0; index < state.tokens.length; index += 1) {
      const match = paragraphReference(state.tokens, index);
      if (!match) continue;
      const { ref, link } = match;
      if (!available.has(ref) || rendered.has(ref) || (complete !== null && !complete.has(ref))) continue;
      rendered.add(ref);
      const slot = new state.Token("artifact_reference", "div", 0);
      slot.content = ref;
      slot.block = true;
      if (link === 0) state.tokens.splice(index, 3, slot);
      else {
        const children = state.tokens[index + 1]!.children!;
        children.splice(link);
        state.tokens.splice(index + 3, 0, slot);
        index += 3;
      }
    }
  });
  markdown.renderer.rules.artifact_reference = (tokens, index) => `<div data-artifact-reference="${markdown.utils.escapeHtml(tokens[index]?.content ?? "")}"></div>\n`;
}
