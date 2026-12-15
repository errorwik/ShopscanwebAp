import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import {
  createProductSchema,
  csvImportConfirmSchema,
  updateProductSchema,
} from '../../shared/schemas';
import type { AppConfig } from '../config';
import { requireAdmin, requireAuth } from '../auth/middleware';
import type { DatabaseManager } from '../db/connection';
import {
  commitCsvImport,
  createProduct,
  deleteProduct,
  exportProductsCsv,
  generateInternalBarcode,
  getProductByBarcode,
  getProductById,
  listProducts,
  previewCsvImport,
  updateProduct,
} from '../services/productService';
import { getSettings } from '../services/settingsService';
import { AppError } from '../util/errors';

const ALLOWED_IMAGE_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

export function createProductRouter(dbManager: DatabaseManager, config: AppConfig): Router {
  const router = Router();
  router.use(requireAuth);

  const imageUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 2 * 1024 * 1024 },
  });

  router.get('/', (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const categoryId =
      typeof req.query.categoryId === 'string' && req.query.categoryId
        ? Number.parseInt(req.query.categoryId, 10)
        : undefined;
    const filterRaw = typeof req.query.filter === 'string' ? req.query.filter : 'all';
    const filter =
      filterRaw === 'low_stock' ||
      filterRaw === 'expired' ||
      filterRaw === 'expiring_soon' ||
      filterRaw === 'inactive'
        ? filterRaw
        : 'all';
    const limit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 50;
    const offset = typeof req.query.offset === 'string' ? Number.parseInt(req.query.offset, 10) : 0;

    const result = listProducts(dbManager.db, req.authSession!.user.role, {
      search,
      categoryId: Number.isFinite(categoryId) ? categoryId : undefined,
      filter,
      limit: Number.isFinite(limit) ? limit : 50,
      offset: Number.isFinite(offset) ? offset : 0,
    });
    res.json(result);
  });

  router.get('/barcode/:barcode', (req, res, next) => {
    try {
      const product = getProductByBarcode(
        dbManager.db,
        req.params.barcode,
        req.authSession!.user.role
      );
      if (!product) {
        throw new AppError(404, 'PRODUCT_NOT_FOUND', 'No active product matches this barcode');
      }
      res.json({ product });
    } catch (err) {
      next(err);
    }
  });

  router.get('/generate-barcode', requireAdmin, (_req, res) => {
    const barcode = generateInternalBarcode(dbManager.db);
    res.json({ barcode });
  });

  router.get('/export-csv', requireAdmin, (_req, res) => {
    const settings = getSettings(dbManager.db);
    const csv = exportProductsCsv(dbManager.db, settings.currency_decimals);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="shopscan-products.csv"');
    res.send(csv);
  });

  router.post('/import-csv/preview', requireAdmin, (req, res, next) => {
    try {
      const csvText = typeof req.body?.csv === 'string' ? req.body.csv : '';
      if (!csvText.trim()) {
        throw new AppError(400, 'EMPTY_CSV', 'CSV content is empty');
      }
      const settings = getSettings(dbManager.db);
      const preview = previewCsvImport(dbManager.db, csvText, settings.currency_decimals);
      res.json(preview);
    } catch (err) {
      next(err);
    }
  });

  router.post('/import-csv/commit', requireAdmin, (req, res, next) => {
    try {
      const parsed = csvImportConfirmSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid import rows'
        );
      }
      const result = commitCsvImport(dbManager.db, req.authSession!.user.id, parsed.data.rows);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/upload-image', requireAdmin, imageUpload.single('image'), (req, res, next) => {
    try {
      const file = req.file;
      if (!file) throw new AppError(400, 'NO_FILE', 'Image file is required');
      const ext = ALLOWED_IMAGE_MIME[file.mimetype];
      if (!ext) {
        throw new AppError(
          400,
          'INVALID_IMAGE_TYPE',
          'Only JPEG, PNG, and WebP images are supported'
        );
      }

      const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
      const targetPath = path.resolve(config.uploadsDir, filename);
      if (!targetPath.startsWith(config.uploadsDir + path.sep)) {
        throw new AppError(400, 'INVALID_PATH', 'Invalid upload destination');
      }

      fs.writeFileSync(targetPath, file.buffer);
      res.status(201).json({ path: `/uploads/${filename}` });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', (req, res, next) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isFinite(id)) throw new AppError(400, 'INVALID_ID', 'Invalid product ID');
      const product = getProductById(dbManager.db, id, req.authSession!.user.role);
      if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
      res.json({ product });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', requireAdmin, (req, res, next) => {
    try {
      const parsed = createProductSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid product'
        );
      }
      const product = createProduct(dbManager.db, req.authSession!.user.id, parsed.data);
      res.status(201).json({ product });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id', requireAdmin, (req, res, next) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isFinite(id)) throw new AppError(400, 'INVALID_ID', 'Invalid product ID');
      const parsed = updateProductSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid update'
        );
      }
      const product = updateProduct(dbManager.db, req.authSession!.user.id, id, parsed.data);
      res.json({ product });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', requireAdmin, (req, res, next) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isFinite(id)) throw new AppError(400, 'INVALID_ID', 'Invalid product ID');
      const result = deleteProduct(dbManager.db, req.authSession!.user.id, id);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
