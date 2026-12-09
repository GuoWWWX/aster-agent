import { copyFileSync, constants } from "node:fs";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { readJsonConfiguration, writeJsonDocument, type SecretCipher } from "@agent/core";
import { createElectronSafeStorageCipher } from "../security/electron-secret-cipher.js";

const connectionSchema = z.object({
  providerId: z.string().uuid(),
  clientId: z.string().min(1),
  label: z.string().min(1).max(100),
  subject: z.string().nullable(),
  email: z.string().nullable(),
  idToken: z.string().nullable(),
  accessToken: z.string().nullable(),
  refreshToken: z.string().nullable(),
  expiresAt: z.number().nonnegative(),
  scopes: z.array(z.string()),
}).strict();

export type ChatGptConnection = z.infer<typeof connectionSchema>;
const dataSchema = z.object({
  hostId: z.string().startsWith("urn:uuid:"),
  connections: z.array(connectionSchema).max(100),
}).strict();
const fileSchema = z.object({ version: z.literal(1), encryptedData: z.string() }).strict();

class AuthorizationStorageError extends Error {
  public readonly code = "AUTHORIZATION_STORAGE_UNREADABLE";
  public constructor(cause: unknown) { super("登录信息已失效，请重新登录。", { cause }); }
}

export class ChatGptPlanStore {
  public constructor(
    private readonly filePath: string,
    private readonly cipher: SecretCipher = createElectronSafeStorageCipher({ rejectBasicTextOnLinux: true }),
  ) {}

  public prepareSignIn(): void {
    try { this.read(); } catch (error) {
      if (!(error instanceof AuthorizationStorageError)) throw error;
      // Preserve inaccessible credentials before starting a new registration.
      copyFileSync(this.filePath, `${this.filePath}.unreadable-${randomUUID()}`, constants.COPYFILE_EXCL);
      this.write({ hostId: `urn:uuid:${randomUUID()}`, connections: [] });
    }
  }

  public hostId(): string {
    return this.read().hostId;
  }

  public list(): ChatGptConnection[] {
    return this.read().connections;
  }

  public find(providerId: string): ChatGptConnection | undefined {
    return this.list().find((connection) => connection.providerId === providerId);
  }

  public save(connection: ChatGptConnection): void {
    const record = connectionSchema.parse(connection);
    const state = this.read();
    this.write({ ...state, connections: [...state.connections.filter((item) => item.providerId !== record.providerId), record] });
  }

  public remove(providerId: string): boolean {
    const state = this.read();
    const next = state.connections.filter((item) => item.providerId !== providerId);
    if (next.length === state.connections.length) return false;
    this.write({ ...state, connections: next });
    return true;
  }

  private read(): z.infer<typeof dataSchema> {
    if (!this.cipher.isAvailable()) {
      throw new Error("系统安全存储不可用，无法保存 ChatGPT 授权。");
    }
    const file = readJsonConfiguration(this.filePath, fileSchema, { version: 1, encryptedData: "" });
    if (file.encryptedData !== "") {
      let plaintext: string;
      try { plaintext = this.cipher.decrypt(file.encryptedData); }
      catch (error) { throw new AuthorizationStorageError(error); }
      return dataSchema.parse(JSON.parse(plaintext));
    }
    const state = { hostId: `urn:uuid:${randomUUID()}`, connections: [] };
    this.write(state);
    return state;
  }

  private write(state: z.infer<typeof dataSchema>): void {
    const value = dataSchema.parse(state);
    writeJsonDocument(this.filePath, {
      version: 1,
      encryptedData: this.cipher.encrypt(JSON.stringify(value)),
    });
  }
}
