/**
 * Logger configuration (pino via Fastify).
 *
 * Privacy rules enforced here:
 *  - Request logs contain the HTTP method, the ROUTE PATTERN (never the raw URL, which may carry
 *    tokens in query strings), status code and duration. No client IPs, no bodies, no headers.
 *  - Known secret-bearing fields are redacted if they ever appear in a log object.
 */
export function loggerOptions(cfg) {
  if (cfg.isTest) return false;
  return {
    level: process.env.LOG_LEVEL || (cfg.isProd ? 'info' : 'debug'),
    redact: {
      paths: [
        'req.headers',
        'headers',
        '*.password',
        '*.token',
        '*.otp',
        '*.capsule',
        '*.envelope',
        '*.ciphertext',
        '*.wrappedPrivateKey',
        '*.wrapSecret',
        '*.apiKey',
        '*.authorization',
        '*.cookie',
      ],
      censor: '[redacted]',
    },
    serializers: {
      req: () => undefined,
      res: () => undefined,
      err: (err) => ({ type: err?.name, code: err?.code, message: err?.message, stack: err?.stack }),
    },
  };
}
