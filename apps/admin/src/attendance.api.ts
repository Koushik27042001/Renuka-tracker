import type {
  AttendancePage,
  AttendanceRecord,
  AttendanceStats,
  AttendanceStatus,
} from '@renuka/shared';
import { authorized, data } from './api';

export type AttendanceFilters = {
  page?: number;
  limit?: number;
  search?: string;
  department?: string;
  employeeId?: string;
  from?: string;
  to?: string;
  status?: AttendanceStatus;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
};
const base = '/attendance';
function query(filters: AttendanceFilters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    const normalized = value === undefined ? '' : String(value).trim();
    if (normalized) params.set(key, normalized);
  }
  return '?' + params.toString();
}
export const attendanceApi = {
  list: async (filters: AttendanceFilters, signal?: AbortSignal) =>
    data<AttendancePage>(await authorized(base + query(filters), { signal })),
  stats: async (signal?: AbortSignal) =>
    data<AttendanceStats>(await authorized(base + '/stats', { signal })),
  detail: async (id: string, signal?: AbortSignal) =>
    data<{ attendance: AttendanceRecord }>(
      await authorized(base + '/' + encodeURIComponent(id), { signal }),
    ).then((reply) => reply.attendance),
  export: async (filters: AttendanceFilters) => {
    const params = new URLSearchParams({ report: 'attendance' });
    for (const [key, value] of Object.entries({
      from: filters.from,
      to: filters.to,
      department: filters.department,
      employeeId: filters.employeeId,
      search: filters.search,
      attendanceStatus: filters.status,
    })) {
      const normalized = value === undefined ? '' : String(value).trim();
      if (normalized) params.set(key, normalized);
    }
    const result = await authorized('/analytics/export?' + params.toString());
    const url = URL.createObjectURL(await result.blob());
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'attendance-report.csv';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
