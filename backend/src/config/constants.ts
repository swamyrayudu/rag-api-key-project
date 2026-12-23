/** Must match the vector(768) column. Changing it requires a migration and re-embedding everything. */
export const EMBEDDING_DIMENSIONS = 768;
export const STORAGE_BUCKET = "rag-documents";
export const PDF_MIME_TYPE = "application/pdf";
export const DOCUMENT_QUEUE = "document-processing";
export const AUTH_COOKIE = "ragflow_token";
/** Short-lived cookie that ties the reply from Google to the browser that started signing in. */
export const OAUTH_COOKIE = "ragflow_oauth";
export const API_PREFIX = "/api/v1";
/** Google sends people back here. Must match an "Authorized redirect URI" of the Google client exactly. */
export const GOOGLE_CALLBACK_PATH = "/api/auth/callback/google";
/** How many earlier messages are sent to Gemini so that follow-up questions make sense. */
export const HISTORY_MESSAGES = 6;
