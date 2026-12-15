import { Router } from 'express';
import { eodCloseSchema } from '../../shared/schemas';
import { requireAdmin, requireAuth } from '../auth/middleware';
import type { DatabaseManager } from '../db/connection';
import {
  createEndOfDayClose,
  getDashboardStats,
  getExpectedCashForToday,
  getReportData,
  listEndOfDayCloses,
} from '../services/reportService';
import { AppError } from '../util/errors';

export function createReportRouter(dbManager: DatabaseManager): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/dashboard', (req, res) => {
    const stats = getDashboardStats(dbManager.db, req.authSession!.user.role);
    res.json(stats);
  });

  router.get('/reports', requireAdmin, (req, res, next) => {
    try {
      const now = new Date();
      const defaultFrom = new Date(now.getTime() - 29 * 86400_000).toISOString().slice(0, 10);
      const defaultTo = now.toISOString().slice(0, 10);

      const fromDate =
        typeof req.query.from === 'string' && req.query.from ? req.query.from : defaultFrom;
      const toDate = typeof req.query.to === 'string' && req.query.to ? req.query.to : defaultTo;

      const fromIso = `${fromDate.slice(0, 10)}T00:00:00.000Z`;
      const toIso = `${toDate.slice(0, 10)}T23:59:59.999Z`;

      const report = getReportData(dbManager.db, req.authSession!.user.role, fromIso, toIso);
      res.json(report);
    } catch (err) {
      next(err);
    }
  });

  router.get('/eod', requireAdmin, (_req, res) => {
    const today = getExpectedCashForToday(dbManager.db);
    const history = listEndOfDayCloses(dbManager.db);
    res.json({ today, history });
  });

  router.post('/eod', requireAdmin, (req, res, next) => {
    try {
      const parsed = eodCloseSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid EOD input'
        );
      }
      const close = createEndOfDayClose(dbManager.db, req.authSession!.user, parsed.data);
      res.status(201).json({ close });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
