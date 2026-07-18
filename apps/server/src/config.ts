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
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dataDir = path.resolve(env.DATA_DIR ?? './data');
  return {
    dataDir,
    dbPath: path.join(dataDir, 'dogear.db'),
    assetsDir: path.join(dataDir, 'assets'),
    port: Number(env.PORT ?? 3000),
    isProduction: env.NODE_ENV === 'production',
    allowSignups: env.ALLOW_SIGNUPS === 'true',
    publicOrigin: env.PUBLIC_ORIGIN?.replace(/\/$/, '') || null,
    logLevel: env.LOG_LEVEL ?? 'info',
    webDistDir: env.WEB_DIST_DIR ? path.resolve(env.WEB_DIST_DIR) : null,
  };
}
