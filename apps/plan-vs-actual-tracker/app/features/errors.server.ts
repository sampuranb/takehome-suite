export type DomainErrorCode =
  | "VALIDATION"
  | "NOT_FOUND"
  | "CONFLICT"
  | "MONTH_LOCKED"
  | "CATEGORY_IN_USE"
  | "SERVICE_UNAVAILABLE"
  | "INTERNAL";

export class DomainError extends Error {
  constructor(
    public readonly code: DomainErrorCode,
    message: string,
    public readonly fieldErrors?: Record<string, string[]>,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

export type ActionError = {
  ok: false;
  error: {
    code: DomainErrorCode;
    message: string;
    fieldErrors?: Record<string, string[]>;
  };
};

type DatabaseError = { code?: string; constraint?: string };

export function getDatabaseError(error: unknown): DatabaseError {
  let current = error;
  for (let depth = 0; depth < 8; depth += 1) {
    if (typeof current !== "object" || current === null) return {};
    const candidate = current as DatabaseError;
    if (candidate.code || candidate.constraint) return candidate;
    if (!("cause" in current)) return {};
    current = current.cause;
  }
  return {};
}

export function statusForError(code: DomainErrorCode): number {
  if (code === "VALIDATION") return 400;
  if (code === "NOT_FOUND") return 404;
  if (code === "CONFLICT" || code === "MONTH_LOCKED" || code === "CATEGORY_IN_USE") {
    return 409;
  }
  if (code === "SERVICE_UNAVAILABLE") return 503;
  return 500;
}

export function toDomainError(error: unknown): DomainError {
  if (error instanceof DomainError) return error;

  const databaseError = getDatabaseError(error);
  if (databaseError?.code === "23505") {
    return new DomainError("CONFLICT", "That record already exists.");
  }
  if (databaseError?.code === "23503") {
    return new DomainError(
      "CATEGORY_IN_USE",
      "This category is still referenced and cannot be deleted.",
    );
  }
  if (databaseError?.code === "23514") {
    return new DomainError("VALIDATION", "The submitted values are outside the allowed range.");
  }
  return new DomainError("INTERNAL", "The request could not be completed.");
}

export function toActionError(error: unknown): ActionError {
  const domainError = toDomainError(error);
  return {
    ok: false,
    error: {
      code: domainError.code,
      message: domainError.message,
      ...(domainError.fieldErrors ? { fieldErrors: domainError.fieldErrors } : {}),
    },
  };
}
