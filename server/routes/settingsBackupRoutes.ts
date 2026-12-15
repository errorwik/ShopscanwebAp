import { Router } from 'express';
import multer from 'multer';
import { updateSettingsSchema } from '../../shared/schemas';
import { requireAdmin, requireAuth } from '../auth/middleware';
import {
  createBackupZipBuffer,
  listLocalBackups,
  restoreFromZipBuffer,
  runScheduledBackup,
} from '../backup/backupService';
import type { AppConfig } from '../config';
import type { DatabaseManager } from '../db/connection';
import { getSettings, updateSettings } from '../services/settingsService';
import { recordAudit } from '../util/audit';
import { AppError } from '../util/errors';

export function createSettingsBackupRouter(dbManager: DatabaseManager, config: AppConfig): Router {
  const router = Router();
  router.use(requireAuth, requireAdmin);

  const zipUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 100 * 1024 * 1024 },
  });

  router.get('/settings', (_req, res) => {
    res.json({ settings: getSettings(dbManager.db) });
  });

  router.patch('/settings', (req, res, next) => {
    try {
      const parsed = updateSettingsSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid settings'
        );
      }
      const updated = updateSettings(dbManager.db, parsed.data);
      recordAudit(dbManager.db, {
        userId: req.authSession!.user.id,
        action: 'SETTINGS_UPDATE',
        entityType: 'settings',
        details: { keys: Object.keys(parsed.data) },
      });
      res.json({ settings: updated });
    } catch (err) {
      next(err);
    }
  });

  router.get('/backups', (_req, res) => {
    const settings = getSettings(dbManager.db);
    res.json({
      lastBackupAt: settings.last_backup_at,
      backups: listLocalBackups(config),
    });
  });

  router.get('/backups/download', async (req, res, next) => {
    try {
      const { buffer, filename } = await createBackupZipBuffer(dbManager, config);
      recordAudit(dbManager.db, {
        userId: req.authSession!.user.id,
        action: 'BACKUP_DOWNLOAD',
        entityType: 'backup',
        details: { filename },
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (err) {
      next(err);
    }
  });

  router.post('/backups/run', async (req, res, next) => {
    try {
      const result = await runScheduledBackup(dbManager, config);
      recordAudit(dbManager.db, {
        userId: req.authSession!.user.id,
        action: 'BACKUP_RUN',
        entityType: 'backup',
        details: { filename: result.filename },
      });
      res.status(201).json({ filename: result.filename });
    } catch (err) {
      next(err);
    }
  });

  router.post('/backups/restore', zipUpload.single('backup'), async (req, res, next) => {
    try {
      if (!req.file) {
        throw new AppError(400, 'NO_FILE', 'Backup .zip file is required');
      }
      const manifest = await restoreFromZipBuffer(dbManager, config, req.file.buffer);
      recordAudit(dbManager.db, {
        userId: req.authSession!.user.id,
        action: 'BACKUP_RESTORE',
        entityType: 'backup',
        details: { createdAt: manifest.createdAt, schemaVersion: manifest.schemaVersion },
      });
      res.json({ ok: true, manifest });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
