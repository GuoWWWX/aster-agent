import {
  BUILTIN_WALLPAPER_PRESETS,
  type AppearanceWallpaperConfiguration,
  type CustomWallpaperAsset,
} from "@agent/protocol";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";

import type { AgentClient } from "@agent/client";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import "./workbench-wallpaper-layer.css";

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false,
  );
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = (): void => setReduced(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduced;
}

function useDocumentHidden(): boolean {
  const [hidden, setHidden] = useState(() =>
    typeof document !== "undefined" ? document.hidden : false,
  );
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibilityChange = (): void => setHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);
  return hidden;
}

/** GPU-friendly ambient Canvas backdrop for wave and starfield dynamic wallpaper presets. */
function DynamicCanvasPreset({
  colors,
  isDark,
  paused,
  presetId,
}: {
  colors: readonly [string, string, string];
  isDark: boolean;
  paused: boolean;
  presetId: "dynamic:ocean-waves" | "dynamic:starfield";
}): ReactElement {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const context = canvas.getContext("2d");
    if (context === null) return;

    let frameId = 0;
    let width = 800;
    let height = 600;
    let lastDraw = 0;
    const stars = Array.from({ length: 76 }, (_, index) => ({
      phase: index * 0.71,
      radius: 1.0 + (index % 3) * 0.65,
      speed: 0.25 + (index % 5) * 0.12,
      x: ((index * 173) % 1000) / 1000,
      y: ((index * 293) % 1000) / 1000,
    }));

    const resize = (): void => {
      const bounds = canvas.getBoundingClientRect();
      width = Math.max(320, Math.round(bounds.width || 800));
      height = Math.max(240, Math.round(bounds.height || 600));
      canvas.width = width;
      canvas.height = height;
    };
    resize();

    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
    observer?.observe(canvas);

    const drawFrame = (timestamp: number): void => {
      const t = timestamp * 0.00055;
      const bg = context.createLinearGradient(0, 0, width, height);
      bg.addColorStop(0, colors[0]);
      bg.addColorStop(0.55, colors[1]);
      bg.addColorStop(1, colors[2]);
      context.fillStyle = bg;
      context.fillRect(0, 0, width, height);

      if (presetId === "dynamic:ocean-waves") {
        for (let band = 0; band < 4; band += 1) {
          context.beginPath();
          const baseY = height * (0.36 + band * 0.14);
          const amplitude = 28 + band * 12;
          context.moveTo(0, height);
          for (let x = 0; x <= width; x += 32) {
            const y = baseY + Math.sin(x * 0.0045 + t + band * 1.35) * amplitude;
            context.lineTo(x, y);
          }
          context.lineTo(width, height);
          context.closePath();
          context.fillStyle = isDark
            ? `rgba(186, 210, 255, ${0.14 + band * 0.045})`
            : `rgba(255, 255, 255, ${0.18 + band * 0.04})`;
          context.fill();

          context.beginPath();
          for (let x = 0; x <= width; x += 32) {
            const y = baseY + Math.sin(x * 0.0045 + t + band * 1.35) * amplitude;
            if (x === 0) context.moveTo(x, y);
            else context.lineTo(x, y);
          }
          context.lineWidth = 1.25;
          context.strokeStyle = isDark
            ? "rgba(255, 255, 255, 0.24)"
            : "rgba(255, 255, 255, 0.45)";
          context.stroke();
        }
      } else {
        const nebula = context.createRadialGradient(
          width * 0.72,
          height * 0.28,
          width * 0.04,
          width * 0.72,
          height * 0.28,
          Math.max(width, height) * 0.65,
        );
        nebula.addColorStop(
          0,
          isDark ? "rgba(129, 140, 248, 0.28)" : "rgba(147, 197, 253, 0.35)",
        );
        nebula.addColorStop(1, "rgba(0, 0, 0, 0)");
        context.fillStyle = nebula;
        context.fillRect(0, 0, width, height);

        for (const star of stars) {
          const sx = ((star.x + t * star.speed * 0.04) % 1) * width;
          const sy = star.y * height;
          const alpha = 0.3 + 0.65 * (0.5 + 0.5 * Math.sin(t * 2.2 + star.phase));
          context.beginPath();
          context.arc(sx, sy, star.radius * 1.9, 0, Math.PI * 2);
          context.fillStyle = isDark
            ? `rgba(241, 245, 249, ${alpha})`
            : `rgba(59, 130, 246, ${alpha * 0.52})`;
          context.fill();
        }
      }
    };

    const tick = (timestamp: number): void => {
      if (paused) {
        drawFrame(lastDraw || timestamp);
        return;
      }
      if (timestamp - lastDraw >= 33) {
        lastDraw = timestamp;
        drawFrame(timestamp);
      }
      frameId = window.requestAnimationFrame(tick);
    };

    frameId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(frameId);
      observer?.disconnect();
    };
  }, [colors, isDark, paused, presetId]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="workbench-wallpaper-layer__canvas"
      data-wallpaper-canvas={presetId}
    />
  );
}

/** Renders active preset animated wallpaper or user-imported static/animated image/video behind the workbench. */
export function WorkbenchWallpaperLayer({
  agentClient,
  resolvedThemeMode,
  wallpaper,
}: {
  agentClient?: AgentClient | undefined;
  resolvedThemeMode: "light" | "dark";
  wallpaper: AppearanceWallpaperConfiguration;
}): ReactElement | null {
  const customWallpapersRevision = useWorkbenchUiStore((state) => state.customWallpapersRevision);
  const [customAssets, setCustomAssets] = useState<readonly CustomWallpaperAsset[]>([]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const osReducedMotion = usePrefersReducedMotion();
  const documentHidden = useDocumentHidden();
  const motionPaused = wallpaper.reduceMotion || osReducedMotion || documentHidden;

  useEffect(() => {
    if (agentClient === undefined || wallpaper.kind !== "custom") {
      return;
    }
    let cancelled = false;
    void agentClient.listCustomWallpapers().then(
      (assets) => {
        if (!cancelled) setCustomAssets(assets);
      },
      () => {
        if (!cancelled) setCustomAssets([]);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [agentClient, customWallpapersRevision, wallpaper.kind]);

  const activeCustomAsset = useMemo(
    () =>
      wallpaper.kind === "custom" && wallpaper.customWallpaperId !== null
        ? customAssets.find((asset) => asset.id === wallpaper.customWallpaperId) ?? null
        : null,
    [customAssets, wallpaper.customWallpaperId, wallpaper.kind],
  );

  useEffect(() => {
    const video = videoRef.current;
    if (video === null) return;
    if (motionPaused) {
      video.pause();
    } else {
      void video.play().catch(() => undefined);
    }
  }, [activeCustomAsset?.url, motionPaused]);

  if (wallpaper.kind === "none") {
    return null;
  }

  const preset =
    wallpaper.kind === "preset"
      ? BUILTIN_WALLPAPER_PRESETS.find((item) => item.id === wallpaper.presetId)
        ?? BUILTIN_WALLPAPER_PRESETS[0]
      : undefined;

  if (wallpaper.kind === "custom" && activeCustomAsset === null) {
    return null;
  }

  const mediaStyle: CSSProperties = {
    filter: wallpaper.blur > 0 ? `blur(${wallpaper.blur}px)` : undefined,
    opacity: wallpaper.opacity,
    transform: wallpaper.blur > 0 ? "scale(1.04)" : undefined,
  };

  return (
    <div
      aria-hidden="true"
      className="workbench-wallpaper-layer"
      data-motion-paused={motionPaused ? "true" : undefined}
      data-slot="workbench-wallpaper"
      data-wallpaper-kind={wallpaper.kind}
    >
      <div className="workbench-wallpaper-layer__media" style={mediaStyle}>
        {wallpaper.kind === "custom" && activeCustomAsset !== null ? (
          activeCustomAsset.kind === "video" ? (
            <video
              ref={videoRef}
              autoPlay={!motionPaused}
              className="workbench-wallpaper-layer__media"
              loop
              muted
              playsInline
              src={activeCustomAsset.url}
            />
          ) : (
            <img
              alt=""
              className="workbench-wallpaper-layer__media"
              decoding="async"
              src={activeCustomAsset.url}
            />
          )
        ) : preset !== undefined ? (
          preset.id === "dynamic:ocean-waves" || preset.id === "dynamic:starfield" ? (
            <DynamicCanvasPreset
              colors={resolvedThemeMode === "dark" ? preset.darkColors : preset.lightColors}
              isDark={resolvedThemeMode === "dark"}
              paused={motionPaused}
              presetId={preset.id}
            />
          ) : (
            <div
              className={`workbench-wallpaper-layer__preset ${
                preset.id === "dynamic:aurora"
                  ? "workbench-wallpaper-layer__preset--aurora"
                  : preset.id === "dynamic:mesh-nebula"
                    ? "workbench-wallpaper-layer__preset--mesh"
                    : "workbench-wallpaper-layer__preset--grid"
              }`}
              data-wallpaper-preset={preset.id}
              style={
                {
                  "--wp-color-a": (
                    resolvedThemeMode === "dark" ? preset.darkColors : preset.lightColors
                  )[0],
                  "--wp-color-b": (
                    resolvedThemeMode === "dark" ? preset.darkColors : preset.lightColors
                  )[1],
                  "--wp-color-c": (
                    resolvedThemeMode === "dark" ? preset.darkColors : preset.lightColors
                  )[2],
                } as CSSProperties
              }
            />
          )
        ) : null}
      </div>
    </div>
  );
}
