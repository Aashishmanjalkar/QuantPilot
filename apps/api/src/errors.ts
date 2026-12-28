import type { ErrorRequestHandler } from "express";
import type { ZodError, ZodIssue } from "zod";

/** One JSON error shape for the API: {"error": {code, message, details?}}. */
export interface ErrorDetail {
  path: string;
  message: string;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: ErrorDetail[],
  ) {
    super(message);
  }
}

export function zodDetails(error: ZodError): ErrorDetail[] {
  const seen = new Set<string>();
  const details: ErrorDetail[] = [];
  for (const i of flattenUnions(error.issues)) {
    const detail = { path: i.path.join("."), message: i.message };
    const key = `${detail.path}\n${detail.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      details.push(detail);
    }
  }
  return details;
}

/**
 * A failed union (an RSI or breakout condition, or an optional stop loss) reports one
 * generic issue. Replace it with the issues of the branch the input meant, so the form
 * can point at the field: not a branch whose `indicator` tag differs, and not one whose
 * type differs (the null branch of an optional object). If no branch's indicator
 * matched, report that.
 */
function flattenUnions(issues: ZodIssue[]): ZodIssue[] {
  return issues.flatMap((issue) => {
    if (issue.code !== "invalid_union") return [issue];
    const isTagIssue = (x: ZodIssue) =>
      x.path.length === issue.path.length + 1 && x.path[issue.path.length] === "indicator";
    const isTypeMismatch = (x: ZodIssue) =>
      x.code === "invalid_type" && x.path.length === issue.path.length;
    const branches = issue.unionErrors.map((e) => e.issues);
    const typed = branches.filter((b) => !b.some(isTypeMismatch));
    const meant = (typed.length > 0 ? typed : branches).filter((b) => !b.some(isTagIssue));
    const chosen = meant.length > 0 ? meant.flat() : branches.flat().filter(isTagIssue);
    return chosen.length > 0 ? flattenUnions(chosen) : [issue];
  });
}

export const errorHandler: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    });
    return;
  }
  if (bodyErrorType(err) === "entity.too.large") {
    res.status(413).json({ error: { code: "too_large", message: "Request is too large" } });
    return;
  }
  if (bodyErrorType(err) === "entity.parse.failed") {
    res.status(400).json({ error: { code: "bad_request", message: "Malformed JSON body" } });
    return;
  }
  console.error("unhandled error", err instanceof Error ? err.name : typeof err);
  res.status(500).json({ error: { code: "internal_error", message: "Internal server error" } });
};

/** The `type` body-parser puts on its errors. */
function bodyErrorType(err: unknown): unknown {
  return typeof err === "object" && err !== null && "type" in err ? err.type : null;
}
