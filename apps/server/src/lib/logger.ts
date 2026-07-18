import pino from 'pino';

/**
 * Structured logger with aggressive redaction. Never log passwords, cookies,
 * Authorization headers, tokens, provider keys, or captured content.
 */
export function createLogger(level: string): pino.Logger {
  return pino({
    level,
    redact: {
      paths: [
        'password',
        '*.password',
        'req.headers.authorization',
        'req.headers.cookie',
        'headers.authorization',
        'headers.cookie',
        'token',
        '*.token',
        'apiKey',
        '*.apiKey',
        'openrouterKey',
        '*.openrouterKey',
        'contentHTML',
        '*.contentHTML',
        'textContent',
        '*.textContent',
        'body',
      ],
      censor: '[REDACTED]',
    },
  });
}

export type Logger = pino.Logger;
