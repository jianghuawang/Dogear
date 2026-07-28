import path from 'node:path';

export interface Config {
  dataDir: string;
  dbPath: string;
  assetsDir: string;
  port: number;
  isProduction: boolean;
  allowSignups: boolean;
  publicOrigin: string | null;
  logLevel: string;
  /** Directory containing the built web SPA, or null to skip static serving. */
  webDistDir: string | null;
  /**
   * Trust exactly one reverse-proxy hop: read the client address from the
   * rightmost `X-Forwarded-For` entry and the scheme from
   * `X-Forwarded-Proto`. OFF by default — when the server is reachable
   * directly, those headers are attacker-controlled and would let anyone
   * forge a fresh rate-limit identity per request.
   */
  trustProxy: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dataDir = path.resolve(env.DATA_DIR ?? './data');
  const port = Number(env.PORT ?? 3000);
  return {
    dataDir,
    dbPath: path.join(dataDir, 'dogear.db'),
    assetsDir: path.join(dataDir, 'assets'),
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 3000,
    isProduction: env.NODE_ENV === 'production',
    allowSignups: env.ALLOW_SIGNUPS === 'true',
    publicOrigin: env.PUBLIC_ORIGIN?.replace(/\/$/, '') || null,
    logLevel: env.LOG_LEVEL ?? 'info',
    webDistDir: env.WEB_DIST_DIR ? path.resolve(env.WEB_DIST_DIR) : null,
    trustProxy: env.TRUST_PROXY === 'true',
  };
}
