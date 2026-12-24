import { redactErrorIdentifiers } from "@agent/protocol";

const MAX_ERROR_DETAIL_LENGTH = 600;

export class ModelRequestError extends Error {
  public constructor(
    public readonly status: number,
    message: string,
    public readonly retryable?: boolean,
  ) {
    super(message);
    this.name = "ModelRequestError";
  }
}

export class ModelResponseError extends Error {
  public readonly code = "MODEL_RESPONSE_INVALID";

  public constructor(
    message: string,
    public readonly issue?: "socket_interrupted" | "incomplete" | "provider_error" | "empty" | "invalid_tool",
  ) {
    super(message);
    this.name = "ModelResponseError";
  }
}

function compact(value: string): string {
  const normalized = redactErrorIdentifiers(value.replace(/\s+/g, " ").trim());
  return normalized.length <= MAX_ERROR_DETAIL_LENGTH
    ? normalized
    : `${normalized.slice(0, MAX_ERROR_DETAIL_LENGTH)}...`;
}

function gatewayTitle(value: string): string | null {
  const title = value.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1];
  if (title === undefined) return null;
  const compactTitle = compact(title);
  return compactTitle.length > 0 ? compactTitle : null;
}

export function summarizeModelErrorText(value: string): string {
  const isHtml = /<\/?(?:html|head|body|title|!doctype)\b/iu.test(value);
  if (isHtml) {
    const title = gatewayTitle(value);
    return title === null
      ? "Model provider returned an HTML gateway error page."
      : `Model provider returned an HTML gateway error: ${title}`;
  }
  return compact(value) || "The model provider did not return error details.";
}

function errorMessageFromJson(value: unknown): string | null {
  if (value === null || typeof value !== "object") return null;
  const error = (value as { error?: unknown }).error;
  if (typeof error === "string") return compact(error);
  if (error !== null && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return compact(message);
  }
  const message = (value as { message?: unknown }).message;
  return typeof message === "string" ? compact(message) : null;
}

/**
 * Returns an actionable provider error without exposing entire proxy/CDN HTML pages in chat.
 */
export async function readModelErrorBody(response: Response): Promise<string> {
  const body = await response.text();
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  const isHtml = contentType.includes("text/html") || /^\s*<!doctype html/i.test(body);
  if (isHtml) {
    const title = gatewayTitle(body);
    return title === null
      ? "Model provider returned an HTML gateway error page."
      : `Model provider returned an HTML gateway error: ${title}`;
  }

  try {
    const jsonMessage = errorMessageFromJson(JSON.parse(body) as unknown);
    if (jsonMessage !== null) return jsonMessage;
  } catch {
    // Plain-text provider errors are handled below.
  }

  return summarizeModelErrorText(body);
}

export async function createModelRequestError(response: Response): Promise<ModelRequestError> {
  const details = await readModelErrorBody(response);
  return new ModelRequestError(
    response.status,
    `Model request failed (${response.status}): ${details}`
  );
}
