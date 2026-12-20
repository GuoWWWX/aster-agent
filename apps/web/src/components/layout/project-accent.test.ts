import { describe, expect, it } from "vitest";
import {
  deriveProjectAccentPair,
  hexToHsv,
  hsvToHex,
  normalizeProjectAccentColor,
  PROJECT_ACCENT_PRESETS,
  projectAccent,
} from "./project-accent.js";
describe("project titlebar accent", () => {
  it("is stable across reloads and leaves projectless pages neutral", () => {
    expect(projectAccent(null)).toBeNull();
    expect(projectAccent({ id: "aster-project" })).toEqual(projectAccent({ id: "aster-project" }));
    const palettes = new Set(Array.from({ length: 30 }, (_, id) => JSON.stringify(projectAccent({ id: String(id) }))));
    expect(palettes.size).toBeGreaterThan(3);
  });
  it("gives sixteen projects distinct bases and keeps colors when navigation order or names change", () => {
    const projects = Array.from({ length: 16 }, (_, index) => ({ id: `project-${String(index).padStart(2, "0")}`, name: `项目 ${index}` }));
    const accents = projects.map((project) => projectAccent(project, projects));
    expect(new Set(accents.map((accent) => JSON.stringify(accent))).size).toBe(16);
    for (const [index, project] of projects.entries()) {
      const renamed = { ...project, name: "重命名" };
      expect(projectAccent(renamed, [...projects].reverse())).toEqual(accents[index]);
    }
    // Even colliding hashes in a small project set use the five separated primary bases.
    const small = projects.slice(0, 5).map((project) => projectAccent(project, projects.slice(0, 5))?.[0]);
    expect(new Set(small)).toEqual(new Set(["#df676d", "#c8bb57", "#6095e1", "#62b181", "#ca77b2"]));
  });
  it("uses bounded blends only after the fixed bases are exhausted", () => {
    const projects = Array.from({ length: 48 }, (_, index) => ({ id: `project-${String(index).padStart(2, "0")}` }));
    const accents = projects.map((project) => projectAccent(project, projects));
    expect(accents.slice(0, 16).every((accent) => accent?.[0].startsWith("#"))).toBe(true);
    expect(accents.slice(16).every((accent) => accent?.[0].startsWith("color-mix("))).toBe(true);
    expect(new Set(accents.map((accent) => JSON.stringify(accent))).size).toBe(48);
    expect(projectAccent(null, projects)).toBeNull();
  });

  it("normalizes hex inputs and uses manual project accent overrides when valid", () => {
    expect(normalizeProjectAccentColor(" #AbC ")).toBe("#aabbcc");
    expect(normalizeProjectAccentColor("#6095E1")).toBe("#6095e1");
    expect(normalizeProjectAccentColor("blue")).toBeNull();
    expect(normalizeProjectAccentColor(null)).toBeNull();

    const preset = PROJECT_ACCENT_PRESETS[5]!;
    expect(PROJECT_ACCENT_PRESETS).toHaveLength(16);
    for (const item of PROJECT_ACCENT_PRESETS) {
      expect(deriveProjectAccentPair(item.start)).toEqual([item.start, item.end]);
    }
    expect(deriveProjectAccentPair(preset.start)).toEqual([preset.start, preset.end]);

    expect(hsvToHex(hexToHsv("#2288ff"))).toBe("#2288ff");
    expect(hsvToHex(hexToHsv("#df676d"))).toBe("#df676d");
    expect(hexToHsv("#ffffff").s).toBe(0);
    expect(hexToHsv("#ffffff").v).toBe(1);

    const customPair = deriveProjectAccentPair("#2288ff");
    expect(customPair[0]).toBe("#2288ff");
    expect(customPair[1]).toMatch(/^#[0-9a-f]{6}$/u);
    expect(customPair[1]).not.toBe(customPair[0]);

    const project = { id: "custom-project" };
    const autoPair = projectAccent(project);
    expect(projectAccent(project, [], preset.start)).toEqual([preset.start, preset.end]);
    expect(projectAccent(project, [], { [project.id]: "#2288ff" })).toEqual(customPair);
    expect(projectAccent(project, [], { [project.id]: "invalid" })).toEqual(autoPair);
    expect(projectAccent(project, [], null)).toEqual(autoPair);
  });
});
