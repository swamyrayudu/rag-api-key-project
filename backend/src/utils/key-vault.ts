import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * Encrypts API keys, so that their owner can copy them again. The secret is only in the server's settings:
 * a copy of the database alone is not enough to read a key.
 */
export class KeyVault {
  private readonly secret: Buffer;

  constructor(secret: string) {
    // Its own key, also when "secret" is used for something else too.
    this.secret = Buffer.from(hkdfSync("sha256", secret, "", "askdoc api key encryption v1", 32));
  }

  /** The id is tied to the result, so an encrypted key moved to another row cannot be opened there. */
  seal(id: string, key: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.secret, iv, { authTagLength: TAG_BYTES }).setAAD(Buffer.from(id));
    const text = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), text]).toString("base64url");
  }

  /** Null when it was changed, or encrypted with another secret. */
  open(id: string, sealed: string): string | null {
    const data = Buffer.from(sealed, "base64url");
    try {
      const decipher = createDecipheriv(ALGORITHM, this.secret, data.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES })
        .setAAD(Buffer.from(id))
        .setAuthTag(data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      return Buffer.concat([decipher.update(data.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
    } catch {
      return null;
    }
  }
}
