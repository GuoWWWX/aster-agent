/** Electron accepts hex colors. Resolve CSS expressions only on theme changes. */
export function nativeThemeToken(tokens: Readonly<Record<string, string>> | null, name: string): string | undefined {
  const token = tokens?.[name]?.trim();
  if (!token) return undefined;
  if (/^#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/iu.test(token)) return token;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (!value || typeof CSS === "undefined" || !CSS.supports("color", value)) return undefined;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  const rgba = context.getImageData(0, 0, 1, 1).data;
  return "#" + Array.from(rgba.slice(0, rgba[3] === 255 ? 3 : 4), n => n.toString(16).padStart(2, "0")).join("");
}
