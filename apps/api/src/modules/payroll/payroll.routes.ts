import { Router, type RequestHandler } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import type { PayRate, PayrollRow } from '@renuka/shared';
import type { Config } from '../../config.js';
import { authorize } from '../../middleware/authorize.js';
import { AppError } from '../../middleware/errors.js';
import { validateRequest } from '../../middleware/validateRequest.js';
import type { Models } from '../../models/index.js';
import { success } from '../auth/auth.controller.js';
import { objectId } from '../users/user.validation.js';
import { visitActor } from '../visits/visit.routes.js';
import { dayFormat, scopedEmployees } from '../visits/visit.service.js';

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const report = z.strictObject({
  month,
  divisor: z.coerce.number().int().min(1).max(31).optional(),
  search: z.string().trim().min(1).max(80).optional(),
});
const employeeParams = z.strictObject({ id: objectId });
const rate = z.strictObject({
  effectiveMonth: month,
  wageType: z.enum(['DAILY', 'MONTHLY']),
  ratePaise: z.number().int().positive().max(1_000_000_000),
});
const leave = z.strictObject({ date: z.iso.date() });

function salary(rate: PayRate | null, worked: number, leaveDays: number, divisor?: number) {
  if (!rate) return { deductionPaise: null, payablePaise: null };
  if (rate.wageType === 'DAILY')
    return { deductionPaise: 0, payablePaise: rate.ratePaise * worked };
  if (leaveDays && !divisor) return { deductionPaise: null, payablePaise: null };
  const deductionPaise = divisor
    ? Math.round((rate.ratePaise * Math.min(leaveDays, divisor)) / divisor)
    : 0;
  return { deductionPaise, payablePaise: rate.ratePaise - deductionPaise };
}

export function payrollRoutes(models: Models, config: Config, authenticated: RequestHandler) {
  const router = Router();
  const day = dayFormat(config.BUSINESS_TIMEZONE);
  const { payrollRates, payrollLeave, attendance } = models;
  router.use(authenticated, authorize('ADMIN', 'SUPER_ADMIN'));
  router.get(
    '/',
    validateRequest({ query: report }, async ({ query }, req, res) => {
      const employees = await scopedEmployees(models, visitActor(req), { search: query.search });
      const employeeId = { $in: employees.map((employee) => employee._id) };
      const dates = { $gte: query.month + '-01', $lte: query.month + '-31' };
      const [rates, worked, leaveDays] = await Promise.all([
        payrollRates.aggregate<PayRate & { _id: Types.ObjectId }>([
          { $match: { employeeId, effectiveMonth: { $lte: query.month } } },
          { $sort: { employeeId: 1, effectiveMonth: -1 } },
          {
            $group: {
              _id: '$employeeId',
              wageType: { $first: '$wageType' },
              ratePaise: { $first: '$ratePaise' },
              effectiveMonth: { $first: '$effectiveMonth' },
            },
          },
        ]),
        attendance.aggregate<{ _id: Types.ObjectId; count: number }>([
          {
            $match: {
              employeeId,
              attendanceDate: dates,
              status: 'CHECKED_OUT',
              checkInTime: { $type: 'date' },
              checkOutTime: { $type: 'date' },
              $expr: { $gte: ['$checkOutTime', '$checkInTime'] },
            },
          },
          { $group: { _id: { employeeId: '$employeeId', date: '$attendanceDate' } } },
          { $group: { _id: '$_id.employeeId', count: { $sum: 1 } } },
        ]),
        payrollLeave
          .find({ employeeId, date: dates })
          .select('employeeId date')
          .sort({ date: 1 })
          .lean(),
      ]);
      const ratesByEmployee = new Map(rates.map(({ _id, ...value }) => [_id.toString(), value]));
      const workByEmployee = new Map(worked.map(({ _id, count }) => [_id.toString(), count]));
      const leaveByEmployee = new Map<string, string[]>();
      for (const entry of leaveDays) {
        const id = entry.employeeId.toString();
        const dates = leaveByEmployee.get(id) ?? [];
        dates.push(entry.date);
        leaveByEmployee.set(id, dates);
      }
      const rows: PayrollRow[] = employees
        .map(({ _id, fullName, employeeCode, department }) => {
          const id = _id.toString();
          const rate = ratesByEmployee.get(id) ?? null;
          const completedDays = workByEmployee.get(id) ?? 0;
          const unpaidLeave = leaveByEmployee.get(id) ?? [];
          return {
            id,
            fullName,
            employeeCode,
            department,
            rate,
            completedDays,
            unpaidLeave,
            ...salary(rate, completedDays, unpaidLeave.length, query.divisor),
          };
        })
        .sort(
          (a, b) =>
            a.fullName.localeCompare(b.fullName) || a.employeeCode.localeCompare(b.employeeCode),
        );
      success(res, 'Salary preview retrieved', {
        rows,
        currentMonth: day.format(new Date()).slice(0, 7),
      });
    }),
  );

  async function employeeInScope(req: Parameters<typeof visitActor>[0], id: string) {
    const [employee] = await scopedEmployees(models, visitActor(req), { employeeId: id });
    if (!employee) throw new AppError(404, 'Employee not found');
    return employee._id;
  }
  router.patch(
    '/:id/rate',
    validateRequest({ params: employeeParams, body: rate }, async ({ params, body }, req, res) => {
      const employeeId = await employeeInScope(req, params.id);
      await payrollRates.updateOne(
        { _id: employeeId + ':' + body.effectiveMonth },
        { $set: body, $setOnInsert: { employeeId } },
        { upsert: true, runValidators: true },
      );
      success(res, 'Salary settings saved', { rate: body });
    }),
  );
  router.post(
    '/:id/leave',
    validateRequest({ params: employeeParams, body: leave }, async ({ params, body }, req, res) => {
      const employeeId = await employeeInScope(req, params.id);
      const effective = await payrollRates
        .findOne({ employeeId, effectiveMonth: { $lte: body.date.slice(0, 7) } })
        .sort({ effectiveMonth: -1 })
        .select('wageType')
        .lean();
      if (effective?.wageType !== 'MONTHLY')
        throw new AppError(409, 'Unpaid leave applies only to employees on monthly salary.');
      await payrollLeave.updateOne(
        { _id: employeeId + ':' + body.date },
        { $setOnInsert: { employeeId, date: body.date } },
        { upsert: true, runValidators: true },
      );
      success(res, 'Unpaid leave recorded', { date: body.date });
    }),
  );
  router.delete(
    '/:id/leave/:date',
    validateRequest(
      { params: employeeParams.extend(leave.shape) },
      async ({ params }, req, res) => {
        const employeeId = await employeeInScope(req, params.id);
        await payrollLeave.deleteOne({ _id: employeeId + ':' + params.date });
        success(res, 'Unpaid leave removed', {});
      },
    ),
  );
  return router;
}
