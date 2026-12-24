import { createHash, randomBytes } from "node:crypto";
import { API_KEY_PREFIX } from "../config/constants.ts";

const SECRET_BYTES = 32;
const VISIBLE_SECRET_CHARACTERS = 4;
/** 32 bytes are always 43 base64url characters. */
const FORMAT = new RegExp(`^${API_KEY_PREFIX}[A-Za-z0-9_-]{43}$`);

export interface NewKey {
  /** The full key. Never log it, and store it only encrypted. */
  key: string;
  keyPrefix: string;
  keyHash: string;
}

export function generateApiKey(): NewKey {
  const key = API_KEY_PREFIX + randomBytes(SECRET_BYTES).toString("base64url");
  return { key, keyPrefix: key.slice(0, API_KEY_PREFIX.length + VISIBLE_SECRET_CHARACTERS), keyHash: hashApiKey(key) };
}

/**
 * A fast hash is right here. Slow ones such as bcrypt protect passwords that people make up and others can
 * guess, but nobody can guess 256 random bits, and this runs on every API request.
 */
export const hashApiKey = (key: string) => createHash("sha256").update(key).digest("hex");

/** Saves a database query for text that cannot be one of our keys. */
export const looksLikeApiKey = (text: string) => FORMAT.test(text);
