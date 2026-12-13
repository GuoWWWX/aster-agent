import { createContext, useContext, type ReactNode } from "react";

export { standaloneArtifactReferences } from "./markdown-artifacts.js";

const noArtifacts: ReadonlyMap<string, ReactNode> = new Map();
const ArtifactContext = createContext(noArtifacts);

export function MarkdownArtifactScope({ artifacts, children }: { artifacts: ReadonlyMap<string, ReactNode> | undefined; children: ReactNode }) {
  return <ArtifactContext.Provider value={artifacts ?? noArtifacts}>{children}</ArtifactContext.Provider>;
}

export function useMarkdownArtifacts(): ReadonlyMap<string, ReactNode> { return useContext(ArtifactContext); }
