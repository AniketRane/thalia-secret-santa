/** Errors that are safe to show to end users. Anything else becomes a generic 500. */
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.statusCode = status;
    this.code = code;
    this.expose = true;
    if (details) this.details = details;
  }
}

export const badRequest = (message, details) => new AppError(400, 'bad_request', message, details);
export const unauthorized = (message = 'Please sign in to continue.') => new AppError(401, 'unauthorized', message);
export const forbidden = (message = 'You do not have access to this.') => new AppError(403, 'forbidden', message);
export const notFound = (message = 'Not found.') => new AppError(404, 'not_found', message);
export const conflict = (message, code = 'conflict') => new AppError(409, code, message);
export const tooMany = (message = 'Too many attempts. Please wait a moment and try again.') =>
  new AppError(429, 'rate_limited', message);
