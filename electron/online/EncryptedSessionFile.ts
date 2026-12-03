import fs from "node:fs";
import path from "node:path";

/** The system's protected storage (Electron safeStorage: DPAPI on Windows). */
export interface SessionCipher {
  available(): boolean;
  encrypt(text: string): Buffer;
  decrypt(bytes: Buffer): string;
}

const removeFile = (file: string) => { try { fs.unlinkSync(file); } catch { /* Already gone. */ } };

/**
 * One online provider's login session, kept only in encrypted form
 * (`{ v: 1, data, updatedAt }` encrypted as a whole). Without protected
 * storage nothing is written and the caller keeps the session in memory until
 * the app quits; a file that cannot be decrypted (another Windows account, a
 * damaged file) reads as "no session" instead of throwing.
 *
 * NetEase keeps its own netease-session.bin handling in neteaseApi.ts; this
 * class is for providers added later.
 */
export class EncryptedSessionFile<T> {
  constructor(
    private readonly file: string,
    private readonly cipher: SessionCipher,
    private readonly validate: (raw: unknown) => T | null
  ) {}

  private get temporary() { return `${this.file}.tmp`; }

  load(): T | null {
    // A write interrupted between writing and renaming leaves this behind.
    removeFile(this.temporary);
    let bytes: Buffer;
    try { bytes = fs.readFileSync(this.file); }
    catch { return null; }
    try {
      const stored = JSON.parse(this.cipher.decrypt(bytes)) as { v?: unknown; data?: unknown } | null;
      if (!stored || stored.v !== 1) return null;
      return this.validate(stored.data);
    } catch { return null; }
  }

  /** True when the session is on disk, encrypted; false means "memory only". */
  save(value: T): boolean {
    try {
      if (!this.cipher.available()) return false;
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const encrypted = this.cipher.encrypt(JSON.stringify({ v: 1, data: value, updatedAt: Date.now() }));
      fs.writeFileSync(this.temporary, encrypted);
      fs.renameSync(this.temporary, this.file);
      return true;
    } catch {
      removeFile(this.temporary);
      return false;
    }
  }

  clear(): void {
    removeFile(this.file);
    removeFile(this.temporary);
  }
}
