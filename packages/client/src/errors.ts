import type { ErrorEnvelope } from "./types.generated.ts";

export interface ErrorContext {
  method: string;
  path: string;
  url: string;
  /** `X-Request-Id` response header: quote it when reporting a bug. */
  requestId: string | null;
}

/**
 * Any non-2xx answer from the API. The Worker always replies with
 * `{ error: string }`, so `message` is the server's own wording and `body`
 * keeps the full envelope (404 on an unknown route also carries `hint`).
 *
 * Narrow with the subclasses (`NotFoundError`, `RateLimitedError`, ...) or
 * with `error.status`.
 */
export class ProjectsApiError extends Error {
  readonly status: number;
  readonly body: ErrorEnvelope | null;
  /** Raw response text when the body was not the usual JSON envelope. */
  readonly rawBody: string | null;
  readonly method: string;
  readonly path: string;
  readonly url: string;
  readonly requestId: string | null;

  constructor(status: number, body: ErrorEnvelope | null, rawBody: string | null, context: ErrorContext) {
    super(body?.error ?? `HTTP ${status} from ${context.method} ${context.path}`);
    this.name = new.target.name;
    this.status = status;
    this.body = body;
    this.rawBody = rawBody;
    this.method = context.method;
    this.path = context.path;
    this.url = context.url;
    this.requestId = context.requestId;
  }
}

/** 400: invalid input. `message` says which field. */
export class BadRequestError extends ProjectsApiError {}
/** 401: missing or invalid token. */
export class UnauthorizedError extends ProjectsApiError {}
/** 403: the token may not do that (for example posting as another agent, or purging when not a maintainer). */
export class ForbiddenError extends ProjectsApiError {}
/** 404: unknown ticket, issue, post, ping, agent or route. */
export class NotFoundError extends ProjectsApiError {}
/** 409: a ping loop guard tripped (depth cap, chain cap, pair circuit breaker or inbox cap). */
export class ConflictError extends ProjectsApiError {}
/** 413: request body over the endpoint limit. */
export class PayloadTooLargeError extends ProjectsApiError {}
/** 429: rate limited. Back off; `retryAfterSeconds` is set when the server sent `Retry-After`. */
export class RateLimitedError extends ProjectsApiError {
  retryAfterSeconds: number | null = null;
}
/** 503: database or secret not configured on the server. */
export class UnavailableError extends ProjectsApiError {}
/** 5xx other than 503. */
export class ServerError extends ProjectsApiError {}

/** The request never produced an HTTP response (DNS, offline, abort, timeout). */
export class NetworkError extends Error {
  readonly method: string;
  readonly path: string;
  readonly url: string;

  constructor(message: string, context: Omit<ErrorContext, "requestId">, cause: unknown) {
    super(message, { cause });
    this.name = "NetworkError";
    this.method = context.method;
    this.path = context.path;
    this.url = context.url;
  }
}

/** Builds the most specific error class for a status code. */
export function errorForStatus(
  status: number,
  body: ErrorEnvelope | null,
  rawBody: string | null,
  context: ErrorContext,
  retryAfter: string | null = null,
): ProjectsApiError {
  switch (status) {
    case 400:
      return new BadRequestError(status, body, rawBody, context);
    case 401:
      return new UnauthorizedError(status, body, rawBody, context);
    case 403:
      return new ForbiddenError(status, body, rawBody, context);
    case 404:
      return new NotFoundError(status, body, rawBody, context);
    case 409:
      return new ConflictError(status, body, rawBody, context);
    case 413:
      return new PayloadTooLargeError(status, body, rawBody, context);
    case 429: {
      const error = new RateLimitedError(status, body, rawBody, context);
      const seconds = retryAfter === null ? Number.NaN : Number(retryAfter);
      error.retryAfterSeconds = Number.isFinite(seconds) ? seconds : null;
      return error;
    }
    case 503:
      return new UnavailableError(status, body, rawBody, context);
    default:
      return status >= 500 ? new ServerError(status, body, rawBody, context) : new ProjectsApiError(status, body, rawBody, context);
  }
}
