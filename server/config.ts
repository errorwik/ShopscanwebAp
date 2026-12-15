import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export interface AppConfig {
  port: number;
  host: string;
  dataDir: string;
  dbPath: string;
  uploadsDir: string;
  backupsDir: string;
  tmpDir: string;
  sessionSecret: string;
  forceSecureCookies: boolean;
  backupMirrorDir: string;
  nodeEnv: string;
}

export function loadConfig(overrides: Partial<{ dataDir: string; port: number }> = {}): AppConfig {
  const port = overrides.port ?? (Number.parseInt(process.env.PORT || '3000', 10) || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const dataDir = path.resolve(overrides.dataDir ?? process.env.DATA_DIR ?? './data');
  const uploadsDir = path.join(dataDir, 'uploads');
  const backupsDir = path.join(dataDir, 'backups');
  const tmpDir = path.join(dataDir, 'tmp');
  const dbPath = path.join(dataDir, 'shopscan.db');

  for (const dir of [dataDir, uploadsDir, backupsDir, tmpDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  let sessionSecret = process.env.SESSION_SECRET?.trim() || '';
  if (!sessionSecret) {
    const secretFile = path.join(dataDir, '.session-secret');
    if (fs.existsSync(secretFile)) {
      sessionSecret = fs.readFileSync(secretFile, 'utf8').trim();
    }
    if (!sessionSecret) {
      sessionSecret = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(secretFile, sessionSecret, { mode: 0o600 });
    }
  }

  return {
    port,
    host,
    dataDir,
    dbPath,
    uploadsDir,
    backupsDir,
    tmpDir,
    sessionSecret,
    forceSecureCookies: process.env.FORCE_SECURE_COOKIES === 'true',
    backupMirrorDir: process.env.BACKUP_MIRROR_DIR?.trim() || '',
    nodeEnv: process.env.NODE_ENV || 'development',
  };
}
