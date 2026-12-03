// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AnalyticsDashboard } from '../src/AnalyticsDashboard';
import { analyticsApi, fieldApi } from '../src/field.api';
import { attendanceApi } from '../src/attendance.api';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('shows recent attendance with its Office or Site place on the dashboard', async () => {
  vi.spyOn(analyticsApi, 'overview').mockResolvedValue({
    from: '2026-11-24',
    to: '2026-12-03',
    timezone: 'Asia/Kolkata',
    departments: ['Operations'],
    totalEmployees: 2,
    activeEmployees: 2,
    currentlyCheckedIn: 1,
    completedAttendanceToday: 1,
    totalVisits: 0,
    visitsToday: 0,
    pendingReviews: 0,
    approvedVisits: 0,
    rejectedVisits: 0,
    averageWorkingHours: null,
    totalWorkingMinutes: 0,
  });
  vi.spyOn(analyticsApi, 'attendance').mockResolvedValue({
    trend: [],
    total: null,
    byDepartment: [],
  });
  vi.spyOn(analyticsApi, 'visits').mockResolvedValue({
    trend: [],
    total: null,
    byDepartment: [],
  });
  vi.spyOn(analyticsApi, 'reviews').mockResolvedValue({
    pending: 0,
    approved: 0,
    rejected: 0,
    averageReviewHours: null,
  });
  vi.spyOn(analyticsApi, 'employees').mockResolvedValue({
    employees: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  vi.spyOn(fieldApi, 'list').mockResolvedValue({
    visits: [],
    pagination: { page: 1, limit: 5, total: 0, totalPages: 0 },
  });
  const list = vi.spyOn(attendanceApi, 'list').mockResolvedValue({
    records: [
      {
        id: '0123456789abcdef01234567',
        employeeId: '0123456789abcdef01234567',
        attendanceDate: '2026-12-03',
        timezone: 'Asia/Kolkata',
        checkInTime: '2026-12-03T03:00:00Z',
        checkOutTime: null,
        workingMinutes: null,
        status: 'CHECKED_IN',
        checkInPlace: 'Site',
        employee: {
          employeeCode: 'EMP0001',
          fullName: 'Ravi Worker',
          department: 'Operations',
        },
      },
      {
        id: '1123456789abcdef01234567',
        employeeId: '1123456789abcdef01234567',
        attendanceDate: '2026-12-02',
        timezone: 'Asia/Kolkata',
        checkInTime: '2026-12-02T03:00:00Z',
        checkOutTime: null,
        workingMinutes: null,
        status: 'CHECKED_IN',
        checkInPlace: 'Office',
        employee: {
          employeeCode: 'EMP0002',
          fullName: 'Mina Worker',
          department: 'Operations',
        },
      },
    ],
    pagination: { page: 1, limit: 5, total: 2, totalPages: 1 },
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <AnalyticsDashboard />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  expect(await screen.findByRole('link', { name: /Ravi Worker/ })).toBeTruthy();
  expect(screen.getByText(/Site/)).toBeTruthy();
  expect(screen.getByText(/Office/)).toBeTruthy();
  expect(list).toHaveBeenCalledWith(
    expect.objectContaining({ page: 1, limit: 5, sortBy: 'checkInTime', sortOrder: 'desc' }),
    expect.anything(),
  );
});
