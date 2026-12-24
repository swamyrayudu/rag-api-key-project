/** Every error of the public API. Used by the documentation and by the prompt for AI agents. */
export const API_ERRORS = [
  ["400", "BAD_REQUEST", "The body is not valid JSON.", "Fix the request."],
  ["401", "INVALID_API_KEY", "The key is missing or wrong.", "Check the Authorization header."],
  ["401", "API_KEY_REVOKED", "The key was revoked or replaced for good.", "Create a new key."],
  ["401", "API_KEY_EXPIRED", "The key has expired.", "Create a new key."],
  ["403", "API_KEY_DISABLED", "The key is switched off.", "Enable it on the API keys page."],
  ["403", "ACCOUNT_SUSPENDED", "The account is suspended.", "Contact support."],
  ["404", "NOT_FOUND", "There is no such knowledge base in your account.", "Check knowledgeBaseId."],
  ["409", "CONFLICT", "The Idempotency-Key was used for another request.", "Use a new one."],
  ["422", "VALIDATION_ERROR", "A field is missing or not allowed. The list details names it.", "Fix the request."],
  ["422", "AI_BLOCKED", "The AI declined to answer this question.", "Rephrase the question."],
  ["429", "RATE_LIMIT_EXCEEDED", "Too many requests within 60 seconds.", "Wait for Retry-After seconds."],
  ["429", "RATE_LIMITED", "Too many requests from your network address.", "Wait for Retry-After seconds."],
  ["429", "QUOTA_EXCEEDED", "The weekly or monthly limit is reached.", "Wait for the reset, or upgrade."],
  ["500", "INTERNAL_ERROR", "Something went wrong on our side.", "Try again later."],
  ["503", "AI_UNAVAILABLE", "The AI does not answer at the moment.", "Wait for Retry-After seconds."],
  ["503", "SERVICE_UNAVAILABLE", "The service is not available at the moment.", "Wait for Retry-After seconds."],
] as const;
