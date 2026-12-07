// 测试环境变量：确保 loadConfig 能拿到强密钥（DATABASE_URL 由仓库根 .env 提供）。
// 仅测试用固定假密钥，不含任何真实凭据。
process.env.NODE_ENV = 'test';
if (!process.env.JWT_SECRET) process.env.JWT_SECRET = 'test-jwt-secret-0123456789abcdef0123456789abcdef';
if (!process.env.MANDATE_HMAC_SECRET)
  process.env.MANDATE_HMAC_SECRET = 'test-mandate-secret-0123456789abcdef0123456789abcdef';
