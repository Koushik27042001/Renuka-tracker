import { Router, type RequestHandler } from 'express';
import { mongo } from 'mongoose';
import { z } from 'zod';
import { authorize } from '../../middleware/authorize.js';
import { AppError } from '../../middleware/errors.js';
import { validateRequest } from '../../middleware/validateRequest.js';
import type { Models } from '../../models/index.js';
import { success } from '../auth/auth.controller.js';

const monthQuery = z.strictObject({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });
const holidayInput = z.strictObject({
  date: z.iso.date(),
  name: z.string().trim().min(1).max(120),
});
const dateParams = z.strictObject({ date: z.iso.date() });

export function holidayRoutes({ holidays }: Models, authenticated: RequestHandler) {
  const router = Router();
  router.use(authenticated, authorize('ADMIN', 'SUPER_ADMIN'));
  router.get(
    '/',
    validateRequest({ query: monthQuery }, async ({ query }, _req, res) => {
      const entries = await holidays
        .find({ _id: { $gte: query.month + '-01', $lte: query.month + '-31' } })
        .sort({ _id: 1 })
        .lean();
      success(res, 'Holidays retrieved', {
        holidays: entries.map(({ _id, name }) => ({ date: _id, name })),
      });
    }),
  );
  router.post(
    '/',
    validateRequest({ body: holidayInput }, async ({ body }, _req, res) => {
      try {
        await holidays.create({ _id: body.date, name: body.name });
      } catch (error) {
        if (error instanceof mongo.MongoServerError && error.code === 11000)
          throw new AppError(409, 'This date already has a holiday.');
        throw error;
      }
      success(res.status(201), 'Holiday added', { holiday: body });
    }),
  );
  router.delete(
    '/:date',
    validateRequest({ params: dateParams }, async ({ params }, _req, res) => {
      await holidays.deleteOne({ _id: params.date });
      success(res, 'Holiday removed', {});
    }),
  );
  return router;
}
