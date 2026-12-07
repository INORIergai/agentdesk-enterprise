export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (code: string, message: string, details?: unknown) =>
  new AppError(400, code, message, details);
export const unauthorized = (message = '未认证或登录已过期') =>
  new AppError(401, 'UNAUTHORIZED', message);
export const forbidden = (message = '无权限执行该操作') =>
  new AppError(403, 'FORBIDDEN', message);
export const notFound = (message = '资源不存在') =>
  new AppError(404, 'NOT_FOUND', message);
export const conflict = (code: string, message: string, details?: unknown) =>
  new AppError(409, code, message, details);
export const unprocessable = (code: string, message: string, details?: unknown) =>
  new AppError(422, code, message, details);
export const tooMany = (message = '请求过于频繁') =>
  new AppError(429, 'RATE_LIMITED', message);
