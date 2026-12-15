import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { backup as sqliteBackup, DatabaseSync } from 'node:sqlite';
import JSZip from 'jszip';
import type { BackupManifest } from '../../shared/types';
import type { AppConfig } from '../config';
import type { DatabaseManager } from '../db/connection';
import { getSchemaVersion, LATEST_SCHEMA_VERSION, runMigrations } from '../db/migrate';
import { getSettings, updateSettings } from '../services/settingsService';
import { AppError, nowIso } from '../util/errors';

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export async function createBackupZipBuffer(
  dbManager: DatabaseManager,
  config: AppConfig
): Promise<{ buffer: Buffer; filename: string; manifest: BackupManifest }> {
  const stamp = nowIso().replace(/[:.]/g, '-');
  const tmpDbPath = path.join(config.tmpDir, `snapshot-${stamp}.db`);

  try {
    await sqliteBackup(dbManager.db, tmpDbPath);
    const dbBuffer = fs.readFileSync(tmpDbPath);
    const dbSha256 = sha256Buffer(dbBuffer);

    const zip = new JSZip();
    zip.file('database.db', dbBuffer);

    const uploadFiles = fs.existsSync(config.uploadsDir)
      ? fs.readdirSync(config.uploadsDir).filter((f) => !f.startsWith('.'))
      : [];

    const uploadsFolder = zip.folder('uploads');
    if (uploadsFolder) {
      for (const file of uploadFiles) {
        const full = path.join(config.uploadsDir, file);
        const stat = fs.statSync(full);
        if (stat.isFile()) {
          uploadsFolder.file(file, fs.readFileSync(full));
        }
      }
    }

    const manifest: BackupManifest = {
      app: 'shopscan-pos',
      schemaVersion: getSchemaVersion(dbManager.db),
      createdAt: nowIso(),
      dbSha256,
      uploadsCount: uploadFiles.length,
    };

    zip.file('manifest.json', JSON.stringify(manifest, null, 2));

    const buffer = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });

    updateSettings(dbManager.db, { last_backup_at: manifest.createdAt });

    return {
      buffer,
      filename: `shopscan-backup-${stamp}.zip`,
      manifest,
    };
  } finally {
    if (fs.existsSync(tmpDbPath)) {
      fs.unlinkSync(tmpDbPath);
    }
  }
}

export async function restoreFromZipBuffer(
  dbManager: DatabaseManager,
  config: AppConfig,
  zipBuffer: Buffer
): Promise<BackupManifest> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(zipBuffer);
  } catch {
    throw new AppError(400, 'INVALID_BACKUP_ZIP', 'Backup file is not a valid ZIP archive');
  }

  const manifestFile = zip.file('manifest.json');
  const dbFile = zip.file('database.db');
  if (!manifestFile || !dbFile) {
    throw new AppError(
      400,
      'INVALID_BACKUP_STRUCTURE',
      'Backup archive is missing manifest.json or database.db'
    );
  }

  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(await manifestFile.async('string')) as BackupManifest;
  } catch {
    throw new AppError(400, 'INVALID_MANIFEST', 'Backup manifest.json is corrupted');
  }

  if (manifest.app !== 'shopscan-pos' || typeof manifest.schemaVersion !== 'number') {
    throw new AppError(400, 'INVALID_MANIFEST', 'Backup archive does not belong to ShopScan POS');
  }

  if (manifest.schemaVersion > LATEST_SCHEMA_VERSION) {
    throw new AppError(
      400,
      'INCOMPATIBLE_SCHEMA',
      `Backup schema v${manifest.schemaVersion} is newer than this app (v${LATEST_SCHEMA_VERSION})`
    );
  }

  const dbBuf = await dbFile.async('nodebuffer');
  const actualSha = sha256Buffer(dbBuf);
  if (actualSha !== manifest.dbSha256) {
    throw new AppError(400, 'CHECKSUM_MISMATCH', 'Backup database checksum verification failed');
  }

  const stamp = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const stagedDbPath = path.join(config.tmpDir, `restore-${stamp}.db`);
  const oldBackupPath = `${config.dbPath}.bak-${stamp}`;

  try {
    fs.writeFileSync(stagedDbPath, dbBuf);

    // Validate SQLite integrity before touching live database
    const testDb = new DatabaseSync(stagedDbPath);
    try {
      const integrity = testDb.prepare('PRAGMA integrity_check').get() as {
        integrity_check: string;
      };
      if (integrity.integrity_check !== 'ok') {
        throw new AppError(
          400,
          'CORRUPTED_DATABASE',
          `SQLite integrity check failed: ${integrity.integrity_check}`
        );
      }
      runMigrations(testDb);
    } finally {
      testDb.close();
    }

    // Close live DB, keep old DB as .bak until atomic swap completes
    dbManager.close();
    try {
      if (fs.existsSync(config.dbPath)) {
        fs.copyFileSync(config.dbPath, oldBackupPath);
      }
      for (const sidecar of [`${config.dbPath}-wal`, `${config.dbPath}-shm`]) {
        if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
      }
      fs.copyFileSync(stagedDbPath, config.dbPath);

      // Restore uploads safely (confine filenames strictly inside uploadsDir)
      const uploadEntries = Object.keys(zip.files).filter(
        (k) => k.startsWith('uploads/') && !zip.files[k].dir
      );
      for (const entryKey of uploadEntries) {
        const baseName = path.basename(entryKey);
        if (!baseName || baseName.startsWith('.')) continue;
        const target = path.resolve(config.uploadsDir, baseName);
        if (!target.startsWith(config.uploadsDir + path.sep)) continue;
        const data = await zip.files[entryKey].async('nodebuffer');
        fs.writeFileSync(target, data);
      }

      dbManager.reopen();
      if (fs.existsSync(oldBackupPath)) {
        fs.unlinkSync(oldBackupPath);
      }
    } catch (swapErr) {
      if (fs.existsSync(oldBackupPath)) {
        fs.copyFileSync(oldBackupPath, config.dbPath);
      }
      dbManager.reopen();
      throw swapErr;
    }

    return manifest;
  } finally {
    if (fs.existsSync(stagedDbPath)) {
      fs.unlinkSync(stagedDbPath);
    }
  }
}

export async function runScheduledBackup(
  dbManager: DatabaseManager,
  config: AppConfig
): Promise<{ filename: string; path: string }> {
  const { buffer, filename } = await createBackupZipBuffer(dbManager, config);
  const targetPath = path.join(config.backupsDir, filename);
  fs.writeFileSync(targetPath, buffer);

  // Prune to keep last 7 backups
  const files = fs
    .readdirSync(config.backupsDir)
    .filter((f) => f.startsWith('shopscan-backup-') && f.endsWith('.zip'))
    .sort()
    .reverse();

  for (const old of files.slice(7)) {
    const oldPath = path.join(config.backupsDir, old);
    if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
  }

  // Optional mirror to attached USB/SD directory
  const settings = getSettings(dbManager.db);
  const mirrorDir = (settings.backup_mirror_dir || config.backupMirrorDir || '').trim();
  if (mirrorDir) {
    try {
      const resolvedMirror = path.resolve(mirrorDir);
      fs.mkdirSync(resolvedMirror, { recursive: true });
      fs.writeFileSync(path.join(resolvedMirror, filename), buffer);
    } catch (err) {
      console.warn('[backup] Failed to mirror backup to external directory:', err);
    }
  }

  return { filename, path: targetPath };
}

export function listLocalBackups(config: AppConfig): Array<{
  filename: string;
  sizeBytes: number;
  createdAt: string;
}> {
  if (!fs.existsSync(config.backupsDir)) return [];
  return fs
    .readdirSync(config.backupsDir)
    .filter((f) => f.startsWith('shopscan-backup-') && f.endsWith('.zip'))
    .sort()
    .reverse()
    .map((filename) => {
      const stat = fs.statSync(path.join(config.backupsDir, filename));
      return {
        filename,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    });
}

export function startBackupScheduler(dbManager: DatabaseManager, config: AppConfig): () => void {
  const checkAndRun = async () => {
    try {
      const settings = getSettings(dbManager.db);
      const last = settings.last_backup_at ? Date.parse(settings.last_backup_at) : 0;
      const elapsedHours = (Date.now() - last) / 3600_000;
      if (!last || elapsedHours >= 24) {
        await runScheduledBackup(dbManager, config);
      }
    } catch (err) {
      console.error('[backup] Scheduled backup error:', err);
    }
  };

  // Check every 6 hours; also check 30s after boot if backup is overdue
  const initialTimer = setTimeout(() => {
    void checkAndRun();
  }, 30_000);
  initialTimer.unref();

  const interval = setInterval(() => {
    void checkAndRun();
  }, 6 * 3600_000);
  interval.unref();

  return () => {
    clearTimeout(initialTimer);
    clearInterval(interval);
  };
}
