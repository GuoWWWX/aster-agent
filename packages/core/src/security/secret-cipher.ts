/** Host-provided secret encryption boundary so credential stores stay Electron-free. */
export interface SecretCipher {
  isAvailable(): boolean;
  encrypt(plaintext: string): string;
  decrypt(ciphertextBase64: string): string;
}
