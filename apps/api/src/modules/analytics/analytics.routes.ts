import { Router, type RequestHandler } from 'express';

import { authorize } from '../../middleware/authorize.js';
import { limiter } from '../../middleware/rateLimiter.js';
import { validateRequest } from '../../middleware/validateRequest.js';
import { success } from '../auth/auth.controller.js';
import { auditContext, recordAudit } from '../auth/audit.js';
import { Types } from 'mongoose';
import { csvCell } from '../employees/employee.routes.js';
import { visitActor } from '../visits/visit.routes.js';
import { analyticsQuery, analyticsExport, type analyticsService } from './analytics.service.js';
import type { Models } from '../../models/index.js';

export function analyticsRoutes(
  models: Models,
  service: ReturnType<typeof analyticsService>,
  authenticated: RequestHandler,
) {
  const router = Router();
  const activityHeaders = [
    'Attendance Date',
    'Employee Code',
    'Employee Name',
    'Department',
    'Check-in Time',
    'Check-in Location',
    'Checkout Time',
    'Checkout Location',
    'Status',
    'Site visit information 1',
    'Site visit information 2',
    'Site visit information 3',
    'Site visit information 4',
    'Site visit information 5',
  ];
  router.use(authenticated, authorize('ADMIN', 'SUPER_ADMIN'));
  router.get(
    '/overview',
    validateRequest({ query: analyticsQuery }, async ({ query }, req, res) =>
      success(res, 'Overview retrieved', await service.overview(visitActor(req), query)),
    ),
  );
  router.get(
    '/attendance',
    validateRequest({ query: analyticsQuery }, async ({ query }, req, res) =>
      success(
        res,
        'Attendance analytics retrieved',
        await service.attendance(visitActor(req), query),
      ),
    ),
  );
  router.get(
    '/visits',
    validateRequest({ query: analyticsQuery }, async ({ query }, req, res) =>
      success(res, 'Visit analytics retrieved', await service.visits(visitActor(req), query)),
    ),
  );
  router.get(
    '/employees',
    validateRequest({ query: analyticsQuery }, async ({ query }, req, res) =>
      success(res, 'Employee activity retrieved', await service.employees(visitActor(req), query)),
    ),
  );
  router.get(
    '/locations',
    validateRequest({ query: analyticsQuery }, async ({ query }, req, res) =>
      success(res, 'Recorded locations retrieved', await service.locations(visitActor(req), query)),
    ),
  );
  router.get(
    '/reviews',
    validateRequest({ query: analyticsQuery }, async ({ query }, req, res) =>
      success(res, 'Review outcomes retrieved', await service.reviews(visitActor(req), query)),
    ),
  );
  router.get(
    '/export',
    limiter(15, 60_000),
    validateRequest({ query: analyticsExport }, async ({ query }, req, res) => {
      const actor = visitActor(req);
      const rows: unknown[][] =
        query.report === 'employees' || query.report === 'attendance'
          ? [
              activityHeaders,
              ...(await service.employeeDayRows(actor, query)).map((row) => [
                row.date,
                row.employee.employeeCode,
                row.employee.fullName,
                row.employee.department,
                row.checkIns.map(({ time }) => time).join(' | '),
                row.checkIns.map(({ location }) => location).join(' | '),
                row.checkOuts.map(({ time }) => time).join(' | '),
                row.checkOuts.map(({ location }) => location).join(' | '),
                [...new Set(row.statuses)].join(' | '),
                ...Array.from({ length: 5 }, (_, index) =>
                  index === 4 ? row.visits.slice(index).join(' | ') : (row.visits[index] ?? ''),
                ),
              ]),
            ]
          : [
              ['Period start', 'Period end', 'Timezone', 'Metric', 'Value'],
              ...Object.entries(await service.overview(actor, query))
                .filter(([, v]) => typeof v === 'number')
                .map(([key, value]) => [
                  service.range(query).from,
                  service.range(query).to,
                  service.timezone,
                  key,
                  value,
                ]),
            ];
      await recordAudit(models, auditContext(req), {
        actorId: new Types.ObjectId(actor.id),
        action: query.report === 'attendance' ? 'ATTENDANCE_EXPORTED' : 'ANALYTICS_EXPORTED',
        entityType: query.report === 'attendance' ? 'ATTENDANCE' : 'VISIT',
      });
      res
        .type('text/csv')
        .attachment(
          query.report === 'attendance'
            ? 'attendance-report.csv'
            : query.report === 'employees'
              ? 'employee-activity.csv'
              : 'analytics-summary.csv',
        )
        .send('\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n');
    }),
  );
  return router;
}
