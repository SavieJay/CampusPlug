/** An expected, user-facing failure. `code` is stable and safe to send to the client. */
export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number = 400,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const notFound = (what = "Resource") => new AppError("not_found", `${what} not found`, 404);
export const forbidden = (message = "You don't have access to this") => new AppError("forbidden", message, 403);
export const unauthorized = () => new AppError("unauthorized", "Please sign in", 401);
