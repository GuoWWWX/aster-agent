import type { MarkdownIt } from "markdown-it";

/** Pandoc 图片尺寸属性插件：`![alt](img.png){width=240px height="120px"}`。 */
export function markdownImageSizePlugin(md: MarkdownIt): void {
  md.inline.ruler.before("text", "image_size", (state, silent) => {
    const image = state.tokens[state.tokens.length - 1];
    if (image?.type !== "image" || state.pending || state.src[state.pos] !== "{") return false;
    const match = /^\{([^{}\n]+)\}/u.exec(state.src.slice(state.pos));
    const rawAttrs = match?.[1];
    if (match === null || rawAttrs === undefined) return false;
    const attributes: Array<[string, string]> = [];
    for (const part of rawAttrs.trim().split(/\s+/u)) {
      const attribute = /^(width|height)=(?:"((?:\d+(?:\.\d+)?|\.\d+)(?:cm|mm|in|pt|px))"|((?:\d+(?:\.\d+)?|\.\d+)(?:cm|mm|in|pt|px)))$/iu.exec(part);
      if (attribute === null) return false;
      const attrName = attribute[1];
      const value = attribute[2] ?? attribute[3];
      if (
        attrName === undefined
        || value === undefined
        || !(Number.parseFloat(value) > 0)
        || attributes.some(([name]) => name === attrName.toLowerCase())
      ) {
        return false;
      }
      attributes.push([attrName.toLowerCase(), value.toLowerCase()]);
    }
    if (!silent) {
      for (const [name, value] of attributes) image.attrSet(name, value);
    }
    state.pos += match[0].length;
    return true;
  });
}

export function imageLengthPixels(value?: string): number | undefined {
  if (!value) return undefined;
  const match = /^(\d+(?:\.\d+)?|\.\d+)(cm|mm|in|pt|px)$/iu.exec(value);
  const amount = match?.[1];
  const unitRaw = match?.[2];
  if (amount === undefined || unitRaw === undefined) return undefined;
  const unit = unitRaw.toLowerCase();
  const scale = unit === "cm" ? 96 / 2.54 : unit === "mm" ? 96 / 25.4 : unit === "in" ? 96 : unit === "pt" ? 96 / 72 : 1;
  return Number(amount) * scale;
}
