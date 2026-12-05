import { useState, type ReactElement } from "react";
import type { OfficePptxPreview } from "@agent/protocol";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@agent/ui";

/** Renders PPTX slides as a paginated 16:9 deck preview with bullet points, tables, and speaker notes. */
export function OfficePptxView({ preview }: { preview: OfficePptxPreview }): ReactElement {
  const [slideIndex, setSlideIndex] = useState(0);
  const total = preview.slides.length;
  const safeIndex = Math.min(slideIndex, Math.max(0, total - 1));
  const slide = preview.slides[safeIndex] ?? null;

  if (slide === null) {
    return (
      <div className="flex flex-1 items-center justify-center p-4 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
        该演示文稿没有可预览的幻灯片。
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-3 py-1.5">
        <div className="flex items-center gap-1.5">
          <Button
            aria-label="上一页幻灯片"
            size="sm"
            type="button"
            variant="outline"
            disabled={safeIndex <= 0}
            onClick={() => setSlideIndex((i) => Math.max(0, i - 1))}
          >
            <ChevronLeft aria-hidden="true" size={14} />
          </Button>
          <span className="text-[length:var(--app-font-size-control)] text-[var(--app-foreground)]">
            第 {safeIndex + 1} / {total} 页
          </span>
          <Button
            aria-label="下一页幻灯片"
            size="sm"
            type="button"
            variant="outline"
            disabled={safeIndex >= total - 1}
            onClick={() => setSlideIndex((i) => Math.min(total - 1, i + 1))}
          >
            <ChevronRight aria-hidden="true" size={14} />
          </Button>
        </div>

        <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
          {preview.slides.map((candidate, index) => (
            <button
              key={candidate.index}
              type="button"
              className={index === safeIndex
                ? "shrink-0 rounded-[var(--app-radius-small)] border border-[var(--app-accent)] bg-[var(--app-selection)] px-2 py-0.5 text-[length:var(--app-font-size-auxiliary)] font-medium text-[var(--app-foreground)]"
                : "shrink-0 rounded-[var(--app-radius-small)] px-2 py-0.5 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)]"}
              onClick={() => setSlideIndex(index)}
            >
              {index + 1}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <section
          aria-label={`幻灯片 ${slide.index}`}
          className="mx-auto flex aspect-[16/9] w-full max-w-3xl flex-col justify-between rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel)] p-6 shadow-sm"
        >
          <div className="grid gap-4">
            <h2 className="m-0 border-b border-[var(--app-border)] pb-2 text-lg font-semibold text-[var(--app-foreground)]">
              {slide.title}
            </h2>
            {slide.texts.length > 0 ? (
              <ul className="m-0 grid gap-2 pl-5 text-[length:var(--app-font-size-body)] text-[var(--app-foreground)]">
                {slide.texts.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            ) : null}
            {slide.tables.map((table, tableIndex) => (
              <div key={tableIndex} className="overflow-x-auto">
                <table className="w-full border-collapse text-[length:var(--app-font-size-control)]">
                  <tbody>
                    {table.map((row, rowIndex) => (
                      <tr key={rowIndex} className={rowIndex === 0 ? "bg-[var(--app-panel-subtle)] font-semibold" : ""}>
                        {row.map((cell, cellIndex) => (
                          <td key={cellIndex} className="border border-[var(--app-border)] px-2 py-1 text-[var(--app-foreground)]">
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
          <footer className="text-right text-[length:var(--app-font-size-auxiliary)] text-[var(--app-subtle-foreground)]">
            {preview.name} · #{slide.index}
          </footer>
        </section>

        {slide.notes.trim().length > 0 ? (
          <aside className="mx-auto mt-3 max-w-3xl rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] p-3">
            <div className="mb-1 text-[length:var(--app-font-size-auxiliary)] font-medium text-[var(--app-muted-foreground)]">
              演讲者备注
            </div>
            <p className="m-0 whitespace-pre-wrap text-[length:var(--app-font-size-control)] text-[var(--app-foreground)]">
              {slide.notes}
            </p>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
