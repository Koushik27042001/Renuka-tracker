// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import type { PayrollRow } from '@renuka/shared';
import { authorized } from '../src/api';
import { PayrollPage } from '../src/PayrollPage';

vi.mock('../src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api')>()),
  authorized: vi.fn(),
}));

afterEach(cleanup);

it('assigns a wage type and saves a daily rate in paise', async () => {
  const row: PayrollRow = {
    id: '123456789012345678901234',
    fullName: 'Ravi Worker',
    employeeCode: 'EMP0001',
    department: 'Operations',
    rate: null,
    completedDays: 2,
    unpaidLeave: [],
    deductionPaise: null,
    payablePaise: null,
  };
  const call = vi.mocked(authorized);
  call.mockImplementation(async (path, options) => {
    if (options?.method === 'PATCH') {
      row.rate = JSON.parse(String(options.body));
      row.payablePaise = 150_100;
      row.deductionPaise = 0;
      return Response.json({ data: { rate: row.rate } });
    }
    expect(path).toMatch(/^\/payroll\?month=/);
    return Response.json({ data: { rows: [row], currentMonth: '2026-11' } });
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PayrollPage />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Manage salary for Ravi Worker' }));
  fireEvent.change(screen.getByLabelText('Wage type'), { target: { value: 'DAILY' } });
  fireEvent.change(screen.getByLabelText('Daily rate (₹)'), { target: { value: '750.50' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save pay settings' }));
  await waitFor(() => {
    const save = call.mock.calls.find(([path]) => path.endsWith('/rate'));
    expect(JSON.parse(String(save?.[1]?.body))).toMatchObject({
      wageType: 'DAILY',
      ratePaise: 75_050,
    });
  });
  expect(await screen.findByRole('cell', { name: 'Daily wages' })).toBeTruthy();
  expect(screen.getByRole('cell', { name: '₹1,501.00' })).toBeTruthy();
});
