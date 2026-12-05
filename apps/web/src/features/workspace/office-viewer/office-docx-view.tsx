import { useState, type ReactElement } from "react";
import type { OfficeDocxPreview } from "@agent/protocol";
import { ChevronDown, ChevronRight, ListTree } from "lucide-react";

/** Renders sanitized DOCX HTML inside a clean document canvas with optional heading outline. */
export function OfficeDocxView({ preview }: { preview: OfficeDocxPreview }): ReactElement {
  const [outlineOpen, setOutlineOpen] = useState(false);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {preview.headings.length > 0 ? (
        <div className="shrink-0 border-b border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-3 py-1.5">
          <button
            type="button"
            className="inline-flex items-center gap-1.5 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-muted-foreground)] hover:text-[var(--app-foreground)]"
            onClick={() => setOutlineOpen((open) => !open)}
          >
            <ListTree aria-hidden="true" size={14} />
            <span>文档大纲（{preview.headings.length}）</span>
            {outlineOpen ? <ChevronDown aria-hidden="true" size={14} /> : <ChevronRight aria-hidden="true" size={14} />}
          </button>
          {outlineOpen ? (
            <ul className="mt-1.5 mb-0 grid max-h-32 gap-1 overflow-y-auto pl-5 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-foreground)]">
              {preview.headings.map((heading, index) => (
                <li key={`${heading}-${index}`} className="truncate">{heading}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <article
          className="mx-auto max-w-3xl rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel)] p-6 text-[length:var(--app-font-size-body)] leading-relaxed text-[var(--app-foreground)] shadow-sm [&_h1]:mt-0 [&_h1]:mb-3 [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mt-5 [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:mt-4 [&_h3]:mb-1.5 [&_h3]:text-base [&_h3]:font-semibold [&_li]:my-0.5 [&_ol]:my-2 [&_ol]:pl-6 [&_p]:my-2 [&_table]:my-3 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-[var(--app-border)] [&_td]:px-2.5 [&_td]:py-1.5 [&_th]:border [&_th]:border-[var(--app-border)] [&_th]:bg-[var(--app-panel-subtle)] [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-semibold [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-6"
          // Sanitized through parse5 allowlist in OfficeDocumentService.
          dangerouslySetInnerHTML={{
            __html: preview.html.trim().length > 0 ? preview.html : `<p>${preview.plainTextPreview || "空文档"}</p>`,
          }}
        />
        {preview.warnings.length > 0 ? (
          <p className="mx-auto mt-3 max-w-3xl text-[length:var(--app-font-size-auxiliary)] text-[var(--app-subtle-foreground)]">
            转换提示：{preview.warnings.join("；")}
          </p>
        ) : null}
      </div>
    </div>
  );
}
