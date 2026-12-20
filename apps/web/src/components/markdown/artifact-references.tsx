import { createContext, useContext, type ReactNode } from "react";

export { standaloneArtifactReferences } from "./markdown-artifacts.js";

const noArtifacts: ReadonlyMap<string, ReactNode> = new Map();
const ArtifactContext = createContext(noArtifacts);
const FilePreviewContext = createContext(false);
export function useFilePreviewReferences(): boolean { return useContext(FilePreviewContext); }

export function MarkdownArtifactScope({ artifacts, children, allowFilePreviews = false }: { allowFilePreviews?: boolean; artifacts: ReadonlyMap<string, ReactNode> | undefined; children: ReactNode }) {
  return <FilePreviewContext.Provider value={allowFilePreviews}>
    <ArtifactContext.Provider value={artifacts ?? noArtifacts}>{children}</ArtifactContext.Provider>
  </FilePreviewContext.Provider>;
}

export function useMarkdownArtifacts(): ReadonlyMap<string, ReactNode> { return useContext(ArtifactContext); }
