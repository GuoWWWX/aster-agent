import {
  DEFAULT_VOICE_CONFIGURATION,
  voiceConfigurationSchema,
  type VoiceConfiguration,
} from "@agent/protocol";
import { SettingsJsoncFile } from "./settings-jsonc-file.js";

export class VoiceConfigurationStore {
  public constructor(private readonly settings: SettingsJsoncFile) {}

  public getConfiguration(): VoiceConfiguration {
    return this.settings.read("voice", voiceConfigurationSchema, DEFAULT_VOICE_CONFIGURATION);
  }

  public saveConfiguration(input: VoiceConfiguration): VoiceConfiguration {
    return this.settings.write("voice", voiceConfigurationSchema, input);
  }
}
