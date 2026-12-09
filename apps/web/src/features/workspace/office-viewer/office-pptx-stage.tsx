import type { ReactElement } from "react";
import type { OfficePptxSlidePreview, OfficePptxVisualElement } from "@agent/protocol";

function renderVisualElement(el: OfficePptxVisualElement, index: number, mini: boolean): ReactElement {
  const boxStyle = {
    height: `${el.h}%`,
    left: `${el.x}%`,
    position: "absolute" as const,
    top: `${el.y}%`,
    width: `${el.w}%`,
  };

  if (el.kind === "image") {
    return (
      <img
        key={index}
        alt={el.alt ?? "幻灯片图片"}
        src={el.dataUrl}
        style={{
          ...boxStyle,
          objectFit: "contain",
        }}
      />
    );
  }

  if (el.kind === "table") {
    return (
      <div
        key={index}
        style={{
          ...boxStyle,
          overflow: "hidden",
        }}
      >
        <table
          style={{
            borderCollapse: "collapse",
            fontSize: mini ? "3.5px" : "12px",
            height: "100%",
            tableLayout: "fixed",
            width: "100%",
          }}
        >
          <tbody>
            {el.rows.map((row, rIdx) => (
              <tr key={rIdx}>
                {row.map((cell, cIdx) => (
                  <td
                    key={cIdx}
                    style={{
                      backgroundColor: cell.fillColor ?? "#ffffff",
                      border: `${mini ? 0.5 : 1}px solid ${el.borderColor ?? "#cbd5e1"}`,
                      color: cell.color ?? "#1f2328",
                      fontWeight: cell.bold ? 700 : 400,
                      overflow: "hidden",
                      padding: mini ? "1px 2px" : "4px 8px",
                      textAlign: cell.align ?? "left",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {cell.text}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  const radius = el.shape === "ellipse" ? "9999px" : el.shape === "roundRect" ? (mini ? "3px" : "10px") : "0px";
  return (
    <div
      key={index}
      style={{
        ...boxStyle,
        backgroundColor: el.fillColor ?? "transparent",
        border: el.borderColor
          ? `${mini ? 0.6 : Math.max(1, el.borderWidth ?? 1)}px solid ${el.borderColor}`
          : undefined,
        borderRadius: radius,
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        justifyContent:
          el.verticalAlign === "middle"
            ? "center"
            : el.verticalAlign === "bottom"
              ? "flex-end"
              : "flex-start",
        overflow: "hidden",
        padding: el.paragraphs && el.paragraphs.length > 0 ? (mini ? "2px 3px" : "6px 10px") : undefined,
      }}
    >
      {el.paragraphs?.map((p, pIdx) => (
        <div
          key={pIdx}
          style={{
            lineHeight: 1.38,
            marginBottom: mini ? "1px" : "4px",
            textAlign: p.align ?? "left",
            wordBreak: "break-word",
          }}
        >
          {p.runs.map((run, rIdx) => {
            const basePx = run.fontSize ?? 14;
            const scaledFont = mini
              ? `${Math.max(3.5, Math.round(basePx * 0.14))}px`
              : `${Math.max(10, Math.round(basePx * 0.92))}px`;
            return (
              <span
                key={rIdx}
                style={{
                  color: run.color ?? "#1f2328",
                  fontSize: scaledFont,
                  fontStyle: run.italic ? "italic" : undefined,
                  fontWeight: run.bold ? 700 : undefined,
                  textDecoration: run.underline ? "underline" : undefined,
                }}
              >
                {run.text}
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** Renders a faithful 16:9 PPT slide canvas from extracted OOXML elements or falls back to structured text/tables. */
export function OfficePptxStage({
  deckName,
  mini = false,
  slide,
  totalSlides,
}: {
  deckName: string;
  mini?: boolean;
  slide: OfficePptxSlidePreview;
  totalSlides: number;
}): ReactElement {
  const hasElements = slide.elements !== undefined && slide.elements.length > 0;
  if (hasElements) {
    return (
      <section
        aria-label={mini ? undefined : `幻灯片 ${slide.index}`}
        className={mini ? "office-pptx-canvas office-pptx-canvas--mini" : "office-pptx-canvas mx-auto"}
        style={{ backgroundColor: slide.backgroundColor ?? "#ffffff" }}
      >
        {slide.elements?.map((el, index) => renderVisualElement(el, index, mini))}
      </section>
    );
  }

  return (
    <section
      aria-label={mini ? undefined : `幻灯片 ${slide.index}`}
      className={mini ? "office-pptx-stage office-pptx-stage--mini" : "office-pptx-stage mx-auto"}
    >
      <div className={mini ? "grid gap-1" : "grid gap-3.5"}>
        <h2 className={mini ? "office-pptx-stage__title office-pptx-stage__title--mini" : "office-pptx-stage__title"}>
          {slide.title}
        </h2>
        {!mini && slide.texts.length > 0 ? (
          <ul className="m-0 grid gap-2 pl-5 text-[14px] leading-relaxed text-[#334155]">
            {slide.texts.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        ) : null}
        {!mini && slide.tables.map((table, tableIndex) => (
          <div key={tableIndex} className="overflow-x-auto">
            <table className="w-full border-collapse text-[12.5px]">
              <tbody>
                {table.map((row, rowIndex) => (
                  <tr key={rowIndex} className={rowIndex === 0 ? "bg-[#f1f5f9] font-semibold" : ""}>
                    {row.map((cell, cellIndex) => (
                      <td key={cellIndex} className="border border-[#cbd5e1] px-2.5 py-1.5 text-[#1f2328]">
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
      {!mini ? (
        <footer className="flex items-center justify-between border-t border-[#e2e8f0] pt-2 text-[11px] text-[#64748b]">
          <span className="truncate">{deckName}</span>
          <span className="tabular-nums">{slide.index} / {totalSlides}</span>
        </footer>
      ) : null}
    </section>
  );
}
