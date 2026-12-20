import type { SecretCipher } from "@agent/core";
import { safeStorage } from "electron";

export function createElectronSafeStorageCipher(
  options: { rejectBasicTextOnLinux?: boolean } = {},
): SecretCipher {
  const rejectBasicTextOnLinux = options.rejectBasicTextOnLinux ?? true;
  return {
    isAvailable(): boolean {
      if (!safeStorage.isEncryptionAvailable()) return false;
      if (rejectBasicTextOnLinux && process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text") {
        return false;
      }
      return true;
    },
    encrypt(plaintext: string): string {
      return safeStorage.encryptString(plaintext).toString("base64");
    },
    decrypt(ciphertextBase64: string): string {
      return safeStorage.decryptString(Buffer.from(ciphertextBase64, "base64"));
    },
  };
}
