export function redactOwnerzCredentials(text: string): string {
  return String(text).replace(/\bow_(?:sk_test|pk_test|sess|code|whsec)_[A-Za-z0-9_-]{8,}/g, "[redacted]");
}
export class OwnerzValidationError extends Error {
  readonly code = "validation_error";
  constructor(message: string) { super(redactOwnerzCredentials(message)); this.name = "OwnerzValidationError"; }
}
export class OwnerzApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryable = status >= 500 || status === 429,
    readonly details: Record<string, unknown> = {},
  ) {
    super(redactOwnerzCredentials(message));
    this.name = "OwnerzApiError";
  }
}
export class OwnerzNetworkError extends Error {
  readonly code = "network_error";
  constructor(message = "Network request failed") {
    super(redactOwnerzCredentials(message));
    this.name = "OwnerzNetworkError";
  }
}
export function errorFromResponse(status: number, body: unknown): OwnerzApiError {
  const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const code = typeof record.code === "string" ? record.code : "api_error";
  const detail = typeof record.detail === "string" ? record.detail : `Ownerz API request failed (${status})`;
  const retryable = typeof record.retryable === "boolean" ? record.retryable : status >= 500 || status === 429;
  return new OwnerzApiError(status, code, detail, retryable, record);
}
