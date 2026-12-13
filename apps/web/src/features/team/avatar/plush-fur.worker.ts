import type { AgentAvatarPreset } from "@agent/protocol";
import { bakePlushAvatar, type PlushPaletteColors } from "./plush-fur-baker.js";

export type AvatarJob = { key: string; preset: AgentAvatarPreset; palette: PlushPaletteColors; toolbar: boolean };
export type AvatarResult = { key: string; url: string | null };

self.onmessage = async ({ data }: MessageEvent<AvatarJob>) => {
  const { key, preset, palette, toolbar } = data;
  const finish = (url: string | null): void => self.postMessage({ key, url } satisfies AvatarResult);
  try {
    const image = await bakePlushAvatar(preset, palette, toolbar);
    if (!image) return finish(null);
    const reader = new FileReader();
    reader.onloadend = () => finish(typeof reader.result === "string" ? reader.result : null);
    reader.readAsDataURL(image);
  } catch {
    // Keep the existing vector artwork if a graphics context is unavailable.
    finish(null);
  }
};
