import { constants, copyFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { readJsonConfiguration, writeJsonDocument, type SecretCipher } from "@agent/core";
import { createElectronSafeStorageCipher } from "../security/electron-secret-cipher.js";

const openRouterConnectionSchema = z.object({
  providerId: z.string().uuid(),
  label: z.string().min(1).max(100),
  keyLabel: z.string().max(1000).nullable(),
  apiKey: z.string().min(1).nullable(),
}).strict();

export type OpenRouterConnection = z.infer<typeof openRouterConnectionSchema>;

const openRouterDataSchema = z.object({
  connections: z.array(openRouterConnectionSchema).max(100),
}).strict();

const openRouterFileSchema = z.object({
  version: z.literal(1),
  encryptedData: z.string(),
}).strict();

class OpenRouterStorageError extends Error {
  public readonly code = "OPENROUTER_STORAGE_UNREADABLE";
  public constructor(cause: unknown) {
    super("OpenRouter 登录信息已失效，请重新登录。", { cause });
  }
}

export class OpenRouterAccountStore {
  public constructor(
    private readonly filePath: string,
    private readonly cipher: SecretCipher = createElectronSafeStorageCipher({ rejectBasicTextOnLinux: true }),
  ) {}

  public prepareSignIn(): void {
    try {
      this.read();
    } catch (error) {
      if (!(error instanceof OpenRouterStorageError)) throw error;
      copyFileSync(this.filePath, `${this.filePath}.unreadable-${randomUUID()}`, constants.COPYFILE_EXCL);
      this.write({ connections: [] });
    }
  }

  public list(): OpenRouterConnection[] {
    return this.read().connections;
  }

  public find(providerId: string): OpenRouterConnection | undefined {
    return this.list().find((connection) => connection.providerId === providerId);
  }

  public save(connection: OpenRouterConnection): void {
    const record = openRouterConnectionSchema.parse(connection);
    const state = this.read();
    const withoutCurrent = state.connections.filter((item) => item.providerId !== record.providerId);
    this.write({ connections: [...withoutCurrent, record] });
  }

  public remove(providerId: string): boolean {
    const state = this.read();
    const next = state.connections.filter((item) => item.providerId !== providerId);
    if (next.length === state.connections.length) return false;
    this.write({ connections: next });
    return true;
  }

  private read(): z.infer<typeof openRouterDataSchema> {
    if (!this.cipher.isAvailable()) {
      throw new Error("系统安全存储不可用，无法保存 OpenRouter 授权。");
    }
    const file = readJsonConfiguration(this.filePath, openRouterFileSchema, { version: 1, encryptedData: "" });
    if (file.encryptedData !== "") {
      let plaintext: string;
      try {
        plaintext = this.cipher.decrypt(file.encryptedData);
      } catch (error) {
        throw new OpenRouterStorageError(error);
      }
      return openRouterDataSchema.parse(JSON.parse(plaintext));
    }
    const state = { connections: [] };
    this.write(state);
    return state;
  }

  private write(state: z.infer<typeof openRouterDataSchema>): void {
    const value = openRouterDataSchema.parse(state);
    writeJsonDocument(this.filePath, {
      version: 1,
      encryptedData: this.cipher.encrypt(JSON.stringify(value)),
    });
  }
}
