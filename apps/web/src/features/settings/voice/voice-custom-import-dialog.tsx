import { useMemo, useState, type ReactElement } from "react";
import { Archive, FolderOpen } from "lucide-react";
import type { VoiceCustomModelEngine, VoiceCustomModelImportInput } from "@agent/protocol";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@agent/ui";

const TTS_ENGINE_OPTIONS: ReadonlyArray<{ value: VoiceCustomModelEngine; label: string }> = [
  { label: "自动识别（推荐）", value: "auto" },
  { label: "VITS（如 MeloTTS / 社区 VITS）", value: "vits" },
  { label: "Kokoro（多音色 voices.bin + tokens.txt）", value: "kokoro" },
  { label: "Matcha-TTS（acoustic + vocos 声码器）", value: "matcha" },
];

const STT_ENGINE_OPTIONS: ReadonlyArray<{ value: VoiceCustomModelEngine; label: string }> = [
  { label: "自动识别（推荐）", value: "auto" },
  { label: "SenseVoice / 离线单文件识别", value: "sense-voice" },
  { label: "Whisper（encoder + decoder + tokens）", value: "whisper" },
  { label: "FireRedASR（encoder + decoder + tokens）", value: "fire-red-asr" },
  { label: "Streaming Paraformer（流式双编码器）", value: "streaming-paraformer" },
  { label: "Offline Paraformer（离线单文件）", value: "offline-paraformer" },
  { label: "Zipformer Transducer（流式三件套）", value: "streaming-transducer" },
];

function VoiceCustomImportDialogBody({
  initialKind,
  busy,
  onClose,
  onImport,
}: {
  initialKind: "stt" | "tts";
  busy: boolean;
  onClose: () => void;
  onImport: (input: VoiceCustomModelImportInput) => Promise<void>;
}): ReactElement {
  const [kind, setKind] = useState<"stt" | "tts">(initialKind);
  const [name, setName] = useState("");
  const [engine, setEngine] = useState<VoiceCustomModelEngine>("auto");

  const engineOptions = useMemo(
    () => (kind === "tts" ? TTS_ENGINE_OPTIONS : STT_ENGINE_OPTIONS),
    [kind],
  );

  const submitImport = (sourceMode: "directory" | "file"): void => {
    const trimmedName = name.trim();
    void onImport({
      engine,
      kind,
      ...(trimmedName.length > 0 ? { name: trimmedName } : {}),
      sourceMode,
    });
  };

  return (
    <DialogContent className="max-w-md p-5">
      <DialogHeader>
        <DialogTitle>导入自定义本地语音模型</DialogTitle>
        <DialogDescription>
          支持导入自行下载的 sherpa-onnx 离线模型文件夹或 .tar.bz2 / .tar.gz 压缩包，导入后会自动校验权重与词表文件并识别内置音色。
        </DialogDescription>
      </DialogHeader>

      <div className="mt-4 space-y-3.5">
        <label className="grid gap-1.5 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
          <span>模型用途</span>
          <Select
            value={kind}
            disabled={busy}
            onValueChange={(next) => {
              if (next === "stt" || next === "tts") {
                setKind(next);
                setEngine("auto");
              }
            }}
          >
            <SelectTrigger aria-label="自定义模型用途" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              <SelectItem value="tts">文字转语音 · 音色模型（TTS）</SelectItem>
              <SelectItem value="stt">语音转文字 · 识别模型（STT）</SelectItem>
            </SelectContent>
          </Select>
        </label>

        <label className="grid gap-1.5 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
          <span>引擎架构</span>
          <Select
            value={engine}
            disabled={busy}
            onValueChange={(next) => setEngine(next as VoiceCustomModelEngine)}
          >
            <SelectTrigger aria-label="自定义模型引擎架构" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              {engineOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>

        <label className="grid gap-1.5 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
          <span>显示名称（可选）</span>
          <Input
            aria-label="自定义模型名称"
            disabled={busy}
            maxLength={120}
            placeholder="留空则自动使用所选文件夹或压缩包名称"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>

        <p className="m-0 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-3 py-2 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
          可前往{" "}
          <a
            href="https://github.com/k2-fsa/sherpa-onnx/releases"
            target="_blank"
            rel="noreferrer"
            className="text-[var(--app-accent)] underline underline-offset-2"
          >
            sherpa-onnx 官方模型发布页
          </a>{" "}
          下载更多 ONNX 模型包后直接从下方导入使用。
        </p>
      </div>

      <DialogFooter className="mt-5">
        <button
          type="button"
          className="settings-secondary-button inline-flex items-center gap-1.5"
          disabled={busy}
          onClick={onClose}
        >
          取消
        </button>
        <button
          type="button"
          className="settings-secondary-button inline-flex items-center gap-1.5"
          disabled={busy}
          onClick={() => submitImport("file")}
        >
          <Archive aria-hidden="true" size={14} />
          选择压缩包
        </button>
        <button
          type="button"
          className="settings-primary-button inline-flex items-center gap-1.5"
          disabled={busy}
          onClick={() => submitImport("directory")}
        >
          <FolderOpen aria-hidden="true" size={14} />
          选择文件夹
        </button>
      </DialogFooter>
    </DialogContent>
  );
}

export function VoiceCustomImportDialog({
  open,
  initialKind,
  busy,
  onClose,
  onImport,
}: {
  open: boolean;
  initialKind: "stt" | "tts";
  busy: boolean;
  onClose: () => void;
  onImport: (input: VoiceCustomModelImportInput) => Promise<void>;
}): ReactElement {
  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen && !busy) onClose(); }}>
      {open ? (
        <VoiceCustomImportDialogBody
          key={initialKind}
          initialKind={initialKind}
          busy={busy}
          onClose={onClose}
          onImport={onImport}
        />
      ) : null}
    </Dialog>
  );
}
