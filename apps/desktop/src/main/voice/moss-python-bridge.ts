// Runs under the pinned StreamVox interpreter, independent of the selected model directory.
export const mossPythonBridge = String.raw`import sys, json, base64, pathlib, os, queue, threading
sys.stdin.reconfigure(encoding="utf-8")
wire = sys.stdout
sys.stdout = sys.stderr
import numpy as np
from streamvox import TTSEngine
from streamvox.models.moss_tts_nano.runtime import prompt_asset_from_codes

def send(message):
    print(json.dumps(message, separators=(",", ":")), file=wire, flush=True)

# The parent owns the inference process. Closing stdin also stops a busy Windows venv child.
cancel_through = 0

def receive(requests):
    global cancel_through
    for line in sys.stdin:
        packet = json.loads(line)
        if "cancel" in packet:
            cancel_through = max(cancel_through, packet["cancel"])
        else:
            requests.put(packet)
    os._exit(0)

def main():
    requests = queue.Queue()
    threading.Thread(target=receive, args=(requests,), daemon=True).start()
    model = pathlib.Path(sys.argv[1])
    engine = TTSEngine(model=str(model), device="cpu", onnx_provider="cpu", verify_model_sha256=True)
    try:
        metadata = json.loads((model / "ckpt/MOSS-TTS-Nano-100M-ONNX/browser_poc_manifest.json").read_text(encoding="utf-8"))
        voices = {v["voice"]: v["prompt_audio_codes"] for v in metadata["builtin_voices"]}
        rate = engine.runtime.sample_rate
        send({"type": "ready", "rate": rate})
        while True:
            request = requests.get()
            generation = request["id"]
            if generation <= cancel_through:
                continue
            prompt = prompt_asset_from_codes(role_name=request["voice"], model_name="moss-tts-nano-onnx", sample_rate=rate,
                prompt_audio_codes=voices[request["voice"]], prompt_text=None, default_mode="voice_clone")
            for chunk in engine.stream(text=request["text"], role_name=prompt, mode="voice_clone", seed=42):
                if generation <= cancel_through:
                    break
                samples = np.asarray(chunk, dtype=np.float32)
                if samples.ndim == 2:
                    samples = samples.mean(axis=1 if samples.shape[1] <= 2 else 0)
                pcm = (np.clip(samples, -1, 1) * 32767).astype("<i2")
                if pcm.size:
                    send({"type": "audio", "id": generation, "pcm": base64.b64encode(pcm.tobytes()).decode("ascii")})
            send({"type": "done", "id": generation})
    finally:
        engine.shutdown()

if __name__ == "__main__":
    main()
`;
