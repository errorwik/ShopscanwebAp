import { Router } from 'express';
import { categorySchema, supplierSchema } from '../../shared/schemas';
import { requireAdmin, requireAuth } from '../auth/middleware';
import type { DatabaseManager } from '../db/connection';
import { AppError, nowIso } from '../util/errors';

export function createCatalogMetaRouter(dbManager: DatabaseManager): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/categories', (_req, res) => {
    const categories = dbManager.db
      .prepare('SELECT id, name, created_at FROM categories ORDER BY name ASC')
      .all();
    res.json({ categories });
  });

  router.post('/categories', requireAdmin, (req, res, next) => {
    try {
      const parsed = categorySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid category'
        );
      }
      const name = parsed.data.name.trim();
      const existing = dbManager.db
        .prepare('SELECT id FROM categories WHERE name = ? COLLATE NOCASE')
        .get(name);
      if (existing) {
        throw new AppError(409, 'DUPLICATE_CATEGORY', `Category "${name}" already exists`);
      }
      const now = nowIso();
      const result = dbManager.db
        .prepare('INSERT INTO categories (name, created_at) VALUES (?, ?)')
        .run(name, now);
      res.status(201).json({
        category: { id: Number(result.lastInsertRowid), name, created_at: now },
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/categories/:id', requireAdmin, (req, res, next) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isFinite(id)) throw new AppError(400, 'INVALID_ID', 'Invalid category ID');
      dbManager.db.prepare('DELETE FROM categories WHERE id = ?').run(id);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/suppliers', requireAdmin, (_req, res) => {
    const suppliers = dbManager.db
      .prepare('SELECT id, name, phone, notes, created_at FROM suppliers ORDER BY name ASC')
      .all();
    res.json({ suppliers });
  });

  router.post('/suppliers', requireAdmin, (req, res, next) => {
    try {
      const parsed = supplierSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid supplier'
        );
      }
      const { name, phone, notes } = parsed.data;
      const existing = dbManager.db
        .prepare('SELECT id FROM suppliers WHERE name = ? COLLATE NOCASE')
        .get(name.trim());
      if (existing) {
        throw new AppError(409, 'DUPLICATE_SUPPLIER', `Supplier "${name}" already exists`);
      }
      const now = nowIso();
      const result = dbManager.db
        .prepare('INSERT INTO suppliers (name, phone, notes, created_at) VALUES (?, ?, ?, ?)')
        .run(name.trim(), phone.trim(), notes.trim(), now);
      res.status(201).json({
        supplier: {
          id: Number(result.lastInsertRowid),
          name: name.trim(),
          phone: phone.trim(),
          notes: notes.trim(),
          created_at: now,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/suppliers/:id', requireAdmin, (req, res, next) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isFinite(id)) throw new AppError(400, 'INVALID_ID', 'Invalid supplier ID');
      dbManager.db.prepare('DELETE FROM suppliers WHERE id = ?').run(id);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
