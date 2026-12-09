export type TtsRequest = {
  text: string; sid: number; speed: number; enableExternalBuffer?: boolean;
  onProgress?: (info: { samples: Float32Array; progress: number }) => boolean | number | void;
  generationConfig?: { phonemeCodepoints: number[][]; speed: number; sid: number };
};

export type GeneratedSpeech = { samples: Float32Array; sampleRate: number };

export type VoiceTtsEngine = {
  numSpeakers: number;
  sampleRate: number;
  generate?(request: TtsRequest): GeneratedSpeech;
  generateAsync(request: TtsRequest): Promise<GeneratedSpeech>;
  warmUp?(): Promise<void>;
  cancel?(): void;
  dispose?(): Promise<void>;
};
