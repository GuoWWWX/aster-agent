import type { AnnotationItem } from "@agent/protocol";
import type { AnnotationDrawingPlan, AnnotationItemAnimationSpec } from "./annotation-drawing-plan.js";
import {
  ANNOTATION_FONT_STACK,
  assignStepNumbers,
  buildTaperedArrowPath,
  computeTextBlockLayout,
  DEFAULT_ANNOTATION_COLOR,
  DEFAULT_ANNOTATION_LABEL_FONT_SIZE,
  DEFAULT_ANNOTATION_STROKE_WIDTH,
  escapeXml,
  fmt,
  renderAnnotationsSvg,
  renderLabelText,
  renderSmoothSvgPath,
  resolveAnnotationColor,
  resolveEllipseCoords,
  resolveLineArrowGeometry,
} from "./annotation-svg-renderer.js";

function wrapStaticHtml(svg: string): string {
  return `<!doctype html><html><head><meta charset="utf-8" /><style>html,body{margin:0;padding:0;width:100vw;height:100vh;overflow:hidden;background:transparent;}svg{display:block;width:100%;height:100%;}</style></head><body>${svg}</body></html>`;
}

function escapeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

function buildMaskDef(id: string, width: number, height: number, shapeSvg: string): string {
  return `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}">${shapeSvg}</mask>`;
}

function buildAnimatedOverlayScript(specs: readonly AnnotationItemAnimationSpec[], totalDurationMs: number): string {
  const payload = escapeJsonForScript({ specs, totalDurationMs });
  return `<script>(function(){
var DATA=${payload};
var started=false,finished=false,rafId=0,fallbackTimer=0,t0=0;
function clamp01(v){return v<0?0:(v>1?1:v);}
function ease(u){var t=clamp01(u);return t<0.5?2*t*t:1-Math.pow(-2*t+2,2)/2;}
function easeOut(u){var t=clamp01(u);return 1-(1-t)*(1-t);}
function byId(id){return document.getElementById(id);}
function setOp(id,v){var el=byId(id);if(el)el.setAttribute("opacity",String(Number(v.toFixed(3))));}
function applySpec(spec,elapsed){
  var i=spec.itemIndex;
  var raw=elapsed<=spec.startMs?0:(spec.endMs<=spec.startMs?1:clamp01((elapsed-spec.startMs)/(spec.endMs-spec.startMs)));
  var u=ease(raw);
  var g=byId("aster-g-"+i);
  var targetOp=g?Number(g.getAttribute("data-op")||"1"):1;
  var startedItem=elapsed>=spec.startMs;
  if(g)g.setAttribute("opacity",startedItem?String(targetOp):"0");
  if(spec.kind==="stroke"){
    var s=byId("aster-s-"+i);
    if(s){s.setAttribute("opacity",startedItem?"1":"0");s.setAttribute("stroke-dashoffset",String(1000*(1-u)));}
    var ms=byId("aster-ms-"+i);
    if(ms){ms.setAttribute("stroke-dashoffset",String(1000*(1-u)));}
    if(byId("aster-f-"+i))setOp("aster-f-"+i,clamp01((u-0.65)/0.35));
    if(byId("aster-lbl-"+i))setOp("aster-lbl-"+i,clamp01((u-0.78)/0.22));
  } else if(spec.kind==="tapered_arrow"){
    var cpr=byId("aster-cpr-"+i);
    if(cpr){var maxW=Number(cpr.getAttribute("data-w")||"0");cpr.setAttribute("width",String(Number((maxW*u).toFixed(2))));}
    if(byId("aster-lbl-"+i))setOp("aster-lbl-"+i,clamp01((u-0.78)/0.22));
  } else if(spec.kind==="line_arrow"){
    var uShaft=clamp01(u/0.85);
    var s2=byId("aster-s-"+i);
    if(s2){s2.setAttribute("opacity",startedItem?"1":"0");s2.setAttribute("stroke-dashoffset",String(1000*(1-uShaft)));}
    var ms2=byId("aster-ms-"+i);
    if(ms2){ms2.setAttribute("stroke-dashoffset",String(1000*(1-uShaft)));}
    setOp("aster-ah-"+i,clamp01((u-0.72)/0.28));
    if(byId("aster-lbl-"+i))setOp("aster-lbl-"+i,clamp01((u-0.78)/0.22));
  } else if(spec.kind==="highlight"||spec.kind==="text"){
    var cr=byId("aster-cpr-"+i);
    if(cr){var mw=Number(cr.getAttribute("data-w")||"0");cr.setAttribute("width",String(Number((mw*u).toFixed(2))));}
    if(byId("aster-lbl-"+i))setOp("aster-lbl-"+i,clamp01((u-0.65)/0.35));
  } else if(spec.kind==="step"){
    var stampEnd=spec.stampEndMs||spec.endMs;
    var pStamp=elapsed<=spec.startMs?0:clamp01((elapsed-spec.startMs)/Math.max(1,stampEnd-spec.startMs));
    var badge=byId("aster-badge-"+i);
    if(badge){
      var cx=badge.getAttribute("data-cx")||"0",cy=badge.getAttribute("data-cy")||"0";
      var sc=pStamp<0.7?0.25+0.83*easeOut(pStamp/0.7):1.08-0.08*((pStamp-0.7)/0.3);
      if(pStamp>=1)sc=1;
      badge.setAttribute("opacity",String(Number(clamp01(pStamp*2.5).toFixed(3))));
      badge.setAttribute("transform","translate("+cx+" "+cy+") scale("+Number(sc.toFixed(4))+") translate(-"+cx+" -"+cy+")");
    }
    if(spec.arrowStartMs!==undefined&&spec.arrowEndMs!==undefined){
      var rawA=elapsed<=spec.arrowStartMs?0:clamp01((elapsed-spec.arrowStartMs)/Math.max(1,spec.arrowEndMs-spec.arrowStartMs));
      var uA=ease(rawA);
      var sa=byId("aster-sa-"+i);
      if(sa)sa.setAttribute("opacity",elapsed>=spec.arrowStartMs?"1":"0");
      var scpr=byId("aster-cpr-"+i);
      if(scpr){var sw2=Number(scpr.getAttribute("data-w")||"0");scpr.setAttribute("width",String(Number((sw2*uA).toFixed(2))));}
      var sl=byId("aster-s-"+i);
      if(sl)sl.setAttribute("stroke-dashoffset",String(1000*(1-clamp01(uA/0.85))));
      setOp("aster-ah-"+i,clamp01((uA-0.72)/0.28));
      if(byId("aster-lbl-"+i))setOp("aster-lbl-"+i,clamp01((uA-0.45)/0.55));
    } else if(byId("aster-lbl-"+i)){
      setOp("aster-lbl-"+i,clamp01((pStamp-0.55)/0.45));
    }
  }
}
function finish(){
  if(finished)return;
  finished=true;started=true;
  if(rafId)cancelAnimationFrame(rafId);
  if(fallbackTimer)clearTimeout(fallbackTimer);
  var doneT=DATA.totalDurationMs+1;
  for(var k=0;k<DATA.specs.length;k++)applySpec(DATA.specs[k],doneT);
}
function tick(){
  if(finished)return;
  var elapsed=performance.now()-t0;
  for(var k=0;k<DATA.specs.length;k++)applySpec(DATA.specs[k],elapsed);
  if(elapsed>=DATA.totalDurationMs){finish();return;}
  rafId=requestAnimationFrame(tick);
}
function start(){
  finished=false;started=true;
  if(rafId){cancelAnimationFrame(rafId);rafId=0;}
  if(fallbackTimer){clearTimeout(fallbackTimer);fallbackTimer=0;}
  for(var k=0;k<DATA.specs.length;k++)applySpec(DATA.specs[k],0);
  t0=performance.now();
  rafId=requestAnimationFrame(tick);
}
window.__asterStartAnnotationDrawing=start;
window.__asterFinishAnnotationDrawing=finish;
fallbackTimer=setTimeout(function(){if(!started&&!finished)start();},4000);
})();</script>`;
}

/** Builds transparent click-through overlay HTML with progressive synchronized SVG drawing animations. */
export function buildAnnotationOverlayHtml(input: {
  width: number;
  height: number;
  items: readonly AnnotationItem[];
  plan: AnnotationDrawingPlan;
  includeDropShadow?: boolean;
}): string {
  if (!input.plan.animated || input.plan.itemSpecs.length === 0) {
    return wrapStaticHtml(renderAnnotationsSvg({
      width: input.width,
      height: input.height,
      coordinateMode: "pixel",
      items: input.items,
      ...(input.includeDropShadow === undefined ? {} : { includeDropShadow: input.includeDropShadow }),
    }));
  }

  const width = Math.max(1, Math.round(input.width));
  const height = Math.max(1, Math.round(input.height));
  const useShadow = input.includeDropShadow !== false;
  const { items: resolvedItems } = assignStepNumbers(input.items, 1);
  const specMap = new Map<number, AnnotationItemAnimationSpec>(input.plan.itemSpecs.map((spec) => [spec.itemIndex, spec]));
  const defs: string[] = useShadow
    ? [`<filter id="aster-ann-shadow" filterUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}"><feDropShadow dx="0" dy="1.5" stdDeviation="2.2" flood-color="#000000" flood-opacity="0.45" /></filter>`]
    : [];
  const layers: string[] = [];

  for (let i = 0; i < resolvedItems.length; i++) {
    const item = resolvedItems[i]!;
    if (!specMap.has(i)) {
      const staticSvg = renderAnnotationsSvg({ width, height, coordinateMode: "pixel", items: [item], includeDropShadow: false });
      const inner = staticSvg.replace(/^<svg[^>]*>/u, "").replace(/<\/svg>$/u, "");
      layers.push(inner);
      continue;
    }

    const color = resolveAnnotationColor(item.color);
    const dataOp = item.opacity !== undefined ? ` data-op="${fmt(item.opacity)}"` : "";
    const labelFontSize = "fontSize" in item && item.fontSize !== undefined
      ? item.fontSize
      : DEFAULT_ANNOTATION_LABEL_FONT_SIZE;
    const labelTextColor = "textColor" in item && item.textColor !== undefined ? resolveAnnotationColor(item.textColor, color) : color;
    const lblAttrs = `id="aster-lbl-${i}" opacity="0"`;

    switch (item.type) {
      case "highlight": {
        const hlColor = resolveAnnotationColor(item.color, DEFAULT_ANNOTATION_COLOR);
        const clipMaxW = Math.max(1, item.width + 8);
        defs.push(`<clipPath id="aster-cp-${i}"><rect id="aster-cpr-${i}" data-w="${fmt(clipMaxW)}" x="${fmt(item.x - 4)}" y="${fmt(item.y - 4)}" width="0" height="${fmt(item.height + 8)}" /></clipPath>`);
        const rect = `<rect x="${fmt(item.x)}" y="${fmt(item.y)}" width="${fmt(item.width)}" height="${fmt(item.height)}" rx="${fmt(item.borderRadius)}" fill="${hlColor}" fill-opacity="${fmt(item.opacity)}"${item.strokeWidth > 0 ? ` stroke="${hlColor}" stroke-width="${fmt(item.strokeWidth)}"` : ""} clip-path="url(#aster-cp-${i})" />`;
        const lbl = item.label !== undefined ? renderLabelText(item.x, item.y, item.label, resolveAnnotationColor(item.textColor ?? item.color, DEFAULT_ANNOTATION_COLOR), labelFontSize, width, height, false, lblAttrs) : "";
        layers.push(`<g id="aster-g-${i}" opacity="0">${rect}${lbl}</g>`);
        break;
      }
      case "rect":
      case "circle":
      case "ellipse":
      case "line":
      case "polyline": {
        const sw = item.strokeWidth ?? DEFAULT_ANNOTATION_STROKE_WIDTH;
        const dash = item.dashed ? ` stroke-dasharray="${fmt(sw * 2.5)} ${fmt(sw * 1.6)}"` : "";
        const fill = "fillColor" in item && item.fillColor !== undefined ? resolveAnnotationColor(item.fillColor) : null;
        const fillOpacity = "fillOpacity" in item && item.fillOpacity !== undefined ? item.fillOpacity : 0.18;
        let fillEl = "";
        let maskShape: string;
        let strokeEl: string;
        let lbl = "";
        if (item.type === "rect") {
          const base = `<rect x="${fmt(item.x)}" y="${fmt(item.y)}" width="${fmt(item.width)}" height="${fmt(item.height)}" rx="${fmt(item.borderRadius)}"`;
          if (fill !== null) fillEl = `${base} id="aster-f-${i}" opacity="0" fill="${fill}" fill-opacity="${fmt(fillOpacity)}" stroke="none" />`;
          maskShape = `${base} id="aster-ms-${i}" fill="none" stroke="#FFFFFF" stroke-width="${fmt(sw + 6)}" pathLength="1000" stroke-dasharray="1000" stroke-dashoffset="1000" />`;
          strokeEl = item.dashed
            ? `<g mask="url(#aster-m-${i})">${base} fill="none" stroke="${color}" stroke-width="${fmt(sw)}"${dash} /></g>`
            : `${base} id="aster-s-${i}" opacity="0" fill="none" stroke="${color}" stroke-width="${fmt(sw)}" pathLength="1000" stroke-dasharray="1000" stroke-dashoffset="1000" />`;
          if (item.label !== undefined) lbl = renderLabelText(item.x, item.y, item.label, labelTextColor, labelFontSize, width, height, false, lblAttrs);
        } else if (item.type === "circle") {
          const base = `<circle cx="${fmt(item.cx)}" cy="${fmt(item.cy)}" r="${fmt(item.r)}"`;
          if (fill !== null) fillEl = `${base} id="aster-f-${i}" opacity="0" fill="${fill}" fill-opacity="${fmt(fillOpacity)}" stroke="none" />`;
          maskShape = `${base} id="aster-ms-${i}" fill="none" stroke="#FFFFFF" stroke-width="${fmt(sw + 6)}" pathLength="1000" stroke-dasharray="1000" stroke-dashoffset="1000" />`;
          strokeEl = item.dashed
            ? `<g mask="url(#aster-m-${i})">${base} fill="none" stroke="${color}" stroke-width="${fmt(sw)}"${dash} /></g>`
            : `${base} id="aster-s-${i}" opacity="0" fill="none" stroke="${color}" stroke-width="${fmt(sw)}" pathLength="1000" stroke-dasharray="1000" stroke-dashoffset="1000" />`;
          if (item.label !== undefined) lbl = renderLabelText(item.cx - item.r, item.cy - item.r, item.label, labelTextColor, labelFontSize, width, height, false, lblAttrs);
        } else if (item.type === "ellipse") {
          const { cx, cy, rx, ry } = resolveEllipseCoords(item, 1, 1);
          const base = `<ellipse cx="${fmt(cx)}" cy="${fmt(cy)}" rx="${fmt(rx)}" ry="${fmt(ry)}"`;
          if (fill !== null) fillEl = `${base} id="aster-f-${i}" opacity="0" fill="${fill}" fill-opacity="${fmt(fillOpacity)}" stroke="none" />`;
          maskShape = `${base} id="aster-ms-${i}" fill="none" stroke="#FFFFFF" stroke-width="${fmt(sw + 6)}" pathLength="1000" stroke-dasharray="1000" stroke-dashoffset="1000" />`;
          strokeEl = item.dashed
            ? `<g mask="url(#aster-m-${i})">${base} fill="none" stroke="${color}" stroke-width="${fmt(sw)}"${dash} /></g>`
            : `${base} id="aster-s-${i}" opacity="0" fill="none" stroke="${color}" stroke-width="${fmt(sw)}" pathLength="1000" stroke-dasharray="1000" stroke-dashoffset="1000" />`;
          if (item.label !== undefined) lbl = renderLabelText(cx - rx, cy - ry, item.label, labelTextColor, labelFontSize, width, height, false, lblAttrs);
        } else if (item.type === "line") {
          const base = `<line x1="${fmt(item.x1)}" y1="${fmt(item.y1)}" x2="${fmt(item.x2)}" y2="${fmt(item.y2)}" stroke-linecap="round"`;
          maskShape = `${base} id="aster-ms-${i}" fill="none" stroke="#FFFFFF" stroke-width="${fmt(sw + 6)}" pathLength="1000" stroke-dasharray="1000" stroke-dashoffset="1000" />`;
          strokeEl = item.dashed
            ? `<g mask="url(#aster-m-${i})">${base} stroke="${color}" stroke-width="${fmt(sw)}"${dash} /></g>`
            : `${base} id="aster-s-${i}" opacity="0" stroke="${color}" stroke-width="${fmt(sw)}" pathLength="1000" stroke-dasharray="1000" stroke-dashoffset="1000" />`;
          if (item.label !== undefined) lbl = renderLabelText((item.x1 + item.x2) / 2 - 20, Math.min(item.y1, item.y2), item.label, labelTextColor, labelFontSize, width, height, false, lblAttrs);
        } else {
          const d = item.smooth
            ? renderSmoothSvgPath(item.points, item.closed)
            : `${item.points.map((p, idx) => `${idx === 0 ? "M" : "L"}${fmt(p.x)} ${fmt(p.y)}`).join(" ")}${item.closed ? " Z" : ""}`;
          const base = `<path d="${d}" stroke-linecap="round" stroke-linejoin="round"`;
          if (fill !== null) fillEl = `${base} id="aster-f-${i}" opacity="0" fill="${fill}" fill-opacity="${fmt(fillOpacity)}" stroke="none" />`;
          maskShape = `${base} id="aster-ms-${i}" fill="none" stroke="#FFFFFF" stroke-width="${fmt(sw + 6)}" pathLength="1000" stroke-dasharray="1000" stroke-dashoffset="1000" />`;
          strokeEl = item.dashed
            ? `<g mask="url(#aster-m-${i})">${base} fill="none" stroke="${color}" stroke-width="${fmt(sw)}"${dash} /></g>`
            : `${base} id="aster-s-${i}" opacity="0" fill="none" stroke="${color}" stroke-width="${fmt(sw)}" pathLength="1000" stroke-dasharray="1000" stroke-dashoffset="1000" />`;
          if (item.label !== undefined && item.points[0] !== undefined) lbl = renderLabelText(item.points[0].x, item.points[0].y, item.label, labelTextColor, labelFontSize, width, height, false, lblAttrs);
        }
        if (item.dashed) defs.push(buildMaskDef(`aster-m-${i}`, width, height, maskShape));
        layers.push(`<g id="aster-g-${i}" opacity="0"${dataOp}>${fillEl}${strokeEl}${lbl}</g>`);
        break;
      }
      case "arrow": {
        const from = { x: item.fromX, y: item.fromY };
        const to = { x: item.toX, y: item.toY };
        const sw = item.strokeWidth ?? DEFAULT_ANNOTATION_STROKE_WIDTH;
        const dist = Math.hypot(to.x - from.x, to.y - from.y);
        let arrowBody = "";
        if (item.style === "tapered" && !item.dashed && dist >= 2) {
          const angle = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
          const halfPad = Math.max(36, (item.headSize ?? 24) + sw * 3);
          const clipMaxW = dist + 14;
          defs.push(`<clipPath id="aster-cp-${i}"><g transform="translate(${fmt(from.x)} ${fmt(from.y)}) rotate(${fmt(angle)})"><rect id="aster-cpr-${i}" data-w="${fmt(clipMaxW)}" x="-6" y="${fmt(-halfPad)}" width="0" height="${fmt(halfPad * 2)}" /></g></clipPath>`);
          arrowBody = `<path d="${buildTaperedArrowPath(from, to, sw, item.headSize)}" fill="${color}" clip-path="url(#aster-cp-${i})" />`;
        } else {
          const geom = resolveLineArrowGeometry(from, to, sw, item.headSize);
          if (geom !== null) {
            const dash = item.dashed ? ` stroke-dasharray="${fmt(sw * 2.5)} ${fmt(sw * 1.6)}"` : "";
            const lineBase = `<line x1="${fmt(from.x)}" y1="${fmt(from.y)}" x2="${fmt(geom.shaftEndX)}" y2="${fmt(geom.shaftEndY)}" stroke-linecap="round"`;
            if (item.dashed) {
              defs.push(buildMaskDef(`aster-m-${i}`, width, height, `${lineBase} id="aster-ms-${i}" stroke="#FFFFFF" stroke-width="${fmt(sw + 6)}" pathLength="1000" stroke-dasharray="1000" stroke-dashoffset="1000" />`));
              arrowBody += `<g mask="url(#aster-m-${i})">${lineBase} stroke="${color}" stroke-width="${fmt(sw)}"${dash} /></g>`;
            } else {
              arrowBody += `${lineBase} id="aster-s-${i}" opacity="0" stroke="${color}" stroke-width="${fmt(sw)}" pathLength="1000" stroke-dasharray="1000" stroke-dashoffset="1000" />`;
            }
            arrowBody += `<polygon id="aster-ah-${i}" opacity="0" points="${fmt(geom.tipX)},${fmt(geom.tipY)} ${fmt(geom.wing1X)},${fmt(geom.wing1Y)} ${fmt(geom.notchX)},${fmt(geom.notchY)} ${fmt(geom.wing2X)},${fmt(geom.wing2Y)}" fill="${color}" />`;
          }
        }
        const lbl = item.label !== undefined ? renderLabelText(from.x, from.y, item.label, labelTextColor, labelFontSize, width, height, false, lblAttrs) : "";
        layers.push(`<g id="aster-g-${i}" opacity="0"${dataOp}>${arrowBody}${lbl}</g>`);
        break;
      }
      case "step": {
        const r = item.radius;
        const sw = item.strokeWidth ?? DEFAULT_ANNOTATION_STROKE_WIDTH;
        const fontSize = item.fontSize ?? Math.max(11, Math.round(r * 1.05));
        const parts: string[] = [];
        if (item.targetX !== undefined && item.targetY !== undefined) {
          const dx = item.targetX - item.x;
          const dy = item.targetY - item.y;
          const dist = Math.hypot(dx, dy);
          if (dist > r + 6) {
            const start = { x: item.x + (dx / dist) * (r + 4), y: item.y + (dy / dist) * (r + 4) };
            const to = { x: item.targetX, y: item.targetY };
            if (item.arrowStyle === "tapered") {
              const angle = (Math.atan2(to.y - start.y, to.x - start.x) * 180) / Math.PI;
              const adist = Math.hypot(to.x - start.x, to.y - start.y);
              defs.push(`<clipPath id="aster-cp-${i}"><g transform="translate(${fmt(start.x)} ${fmt(start.y)}) rotate(${fmt(angle)})"><rect id="aster-cpr-${i}" data-w="${fmt(adist + 14)}" x="-6" y="${fmt(-Math.max(36, sw * 5))}" width="0" height="${fmt(Math.max(72, sw * 10))}" /></g></clipPath>`);
              parts.push(`<g id="aster-sa-${i}" opacity="0" clip-path="url(#aster-cp-${i})"><path d="${buildTaperedArrowPath(start, to, sw)}" fill="${color}" /></g>`);
            } else {
              const geom = resolveLineArrowGeometry(start, to, sw);
              if (geom !== null) {
                parts.push(`<g id="aster-sa-${i}" opacity="0"><line id="aster-s-${i}" x1="${fmt(start.x)}" y1="${fmt(start.y)}" x2="${fmt(geom.shaftEndX)}" y2="${fmt(geom.shaftEndY)}" stroke="${color}" stroke-width="${fmt(sw)}" stroke-linecap="round" pathLength="1000" stroke-dasharray="1000" stroke-dashoffset="1000" /><polygon id="aster-ah-${i}" opacity="0" points="${fmt(geom.tipX)},${fmt(geom.tipY)} ${fmt(geom.wing1X)},${fmt(geom.wing1Y)} ${fmt(geom.notchX)},${fmt(geom.notchY)} ${fmt(geom.wing2X)},${fmt(geom.wing2Y)}" fill="${color}" /></g>`);
              }
            }
          }
        }
        parts.push(`<g id="aster-badge-${i}" opacity="0" data-cx="${fmt(item.x)}" data-cy="${fmt(item.y)}"><circle cx="${fmt(item.x)}" cy="${fmt(item.y)}" r="${fmt(r)}" fill="${color}" /><text x="${fmt(item.x)}" y="${fmt(item.y)}" fill="#FFFFFF" font-size="${fmt(fontSize)}" font-weight="700" text-anchor="middle" dominant-baseline="central" font-family='${ANNOTATION_FONT_STACK}'>${item.number ?? 1}</text></g>`);
        if (item.label !== undefined) {
          parts.push(renderLabelText(item.x + r + 8, item.y, item.label, resolveAnnotationColor(item.textColor ?? item.color, color), item.fontSize ?? DEFAULT_ANNOTATION_LABEL_FONT_SIZE, width, height, true, lblAttrs));
        }
        layers.push(`<g id="aster-g-${i}" opacity="0"${dataOp}>${parts.join("")}</g>`);
        break;
      }
      case "text": {
        const txtColor = resolveAnnotationColor(item.textColor ?? item.color, DEFAULT_ANNOTATION_COLOR);
        const { clampedX, clampedY, maxLineW, lineHeight, totalH, lines } = computeTextBlockLayout(item.text, item.x, item.y, item.fontSize, width, height);
        defs.push(`<clipPath id="aster-cp-${i}"><rect id="aster-cpr-${i}" data-w="${fmt(maxLineW + 12)}" x="${fmt(clampedX - 4)}" y="${fmt(clampedY - 4)}" width="0" height="${fmt(totalH + 8)}" /></clipPath>`);
        const textLines = lines.map((line, index) => `<text x="${fmt(clampedX)}" y="${fmt(clampedY + lineHeight * (index + 0.5))}" fill="${txtColor}" font-size="${fmt(item.fontSize)}" font-weight="600" dominant-baseline="central" font-family='${ANNOTATION_FONT_STACK}'>${escapeXml(line)}</text>`).join("");
        layers.push(`<g id="aster-g-${i}" opacity="0"${dataOp} clip-path="url(#aster-cp-${i})">${textLines}</g>`);
        break;
      }
    }
  }

  const content = useShadow ? `<g filter="url(#aster-ann-shadow)">${layers.join("")}</g>` : layers.join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${defs.length > 0 ? `<defs>${defs.join("")}</defs>` : ""}${content}</svg>`;
  return `<!doctype html><html><head><meta charset="utf-8" /><style>html,body{margin:0;padding:0;width:100vw;height:100vh;overflow:hidden;background:transparent;}svg{display:block;width:100%;height:100%;}</style></head><body>${svg}${buildAnimatedOverlayScript(input.plan.itemSpecs, input.plan.totalDurationMs)}</body></html>`;
}
