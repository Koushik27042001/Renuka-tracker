import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  csvCell,
  isPayrollSunday,
  type PayRate,
  type PayrollPreview,
  type PayrollRow,
  type WageType,
} from '@renuka/shared';
import { authorized, data, downloadFile } from './api';
import { LoadError } from './EmployeesPage';

const currentMonth = () =>
  new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(new Date())
    .slice(0, 7);
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const wageLabel = { DAILY: 'Daily wages', MONTHLY: 'Monthly salary' };
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
const payrollColumns: [string, (row: PayrollRow) => string | number][] = [
  ['Wage type', ({ rate }) => (rate ? wageLabel[rate.wageType] : 'Unassigned')],
  ['Rate', ({ rate }) => (rate ? money.format(rate.ratePaise / 100) : '—')],
  ['Completed days', ({ completedDays }) => completedDays],
  [
    'Total hours',
    ({ workedMinutes }) =>
      workedMinutes == null
        ? '—'
        : Math.floor(workedMinutes / 60) +
          ' h ' +
          String(workedMinutes % 60).padStart(2, '0') +
          ' m',
  ],
  ['Unpaid leave days', (row) => (row.rate?.wageType === 'MONTHLY' ? row.unpaidLeave.length : '—')],
  [
    'Deduction',
    ({ deductionPaise }) => (deductionPaise === null ? '—' : money.format(deductionPaise / 100)),
  ],
  [
    'Estimated gross pay',
    ({ payablePaise }) => (payablePaise === null ? 'Set a rate' : money.format(payablePaise / 100)),
  ],
];
const payrollHeadings = ['Employee', ...payrollColumns.map(([label]) => label)];

function downloadPayroll(rows: PayrollRow[], month: string) {
  const lines = [
    payrollHeadings,
    ...rows.map((row) => [
      [row.fullName, row.employeeCode, row.department].join(' · '),
      ...payrollColumns.map(([, value]) => value(row)),
    ]),
  ];
  downloadFile(
    new Blob(['\uFEFF', lines.map((row) => row.map(csvCell).join(',')).join('\r\n'), '\r\n'], {
      type: 'text/csv;charset=utf-8',
    }),
    'salary-' + month + '.csv',
  );
}

async function changePayroll(path: string, method: string, body?: unknown) {
  return data(
    await authorized('/payroll/' + path, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

function EmployeePaySettings({ row, month }: { row: PayrollRow; month: string }) {
  const [type, setType] = useState<WageType | ''>(row.rate?.wageType ?? '');
  const [amount, setAmount] = useState(row.rate ? (row.rate.ratePaise / 100).toFixed(2) : '');
  const [date, setDate] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const sunday = isPayrollSunday(date);
  const query = useQueryClient();
  const first = month + '-01';
  const end = new Date(first + 'T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  const save = useMutation({
    mutationFn: (rate: PayRate) => changePayroll(row.id + '/rate', 'PATCH', rate),
    onSuccess: async () => {
      await query.invalidateQueries({ queryKey: ['payroll'] });
      setNotice('Pay settings saved.');
    },
  });
  const changeLeave = useMutation({
    mutationFn: ({ date, remove }: { date: string; remove: boolean }) =>
      remove
        ? changePayroll(row.id + '/leave/' + encodeURIComponent(date), 'DELETE')
        : changePayroll(row.id + '/leave', 'POST', { date }),
    onSuccess: async (_, { remove }) => {
      setDate('');
      await query.invalidateQueries({ queryKey: ['payroll'] });
      setNotice(remove ? 'Unpaid leave removed.' : 'Unpaid leave recorded.');
    },
  });
  const busy = save.isPending || changeLeave.isPending;
  const problem = error || save.error?.message || changeLeave.error?.message;

  function saveRate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice('');
    changeLeave.reset();
    const value = amount.trim();
    if (!type || !/^\d{1,8}(\.\d{1,2})?$/.test(value)) {
      setError('Choose a wage type and enter a positive amount with up to two decimal places.');
      return;
    }
    const [rupees, paise = ''] = value.split('.');
    const ratePaise = Number(rupees) * 100 + Number(paise.padEnd(2, '0'));
    if (!ratePaise || ratePaise > 1_000_000_000) {
      setError('Enter an amount between ₹0.01 and ₹1,00,00,000.');
      return;
    }
    setError('');
    save.mutate({ wageType: type, ratePaise, effectiveMonth: month });
  }

  function modifyLeave(leaveDate: string, remove = false) {
    if (!leaveDate || busy || (!remove && isPayrollSunday(leaveDate))) return;
    setNotice('');
    setError('');
    save.reset();
    changeLeave.mutate({ date: leaveDate, remove });
  }

  return (
    <section className="panel profile-panel">
      <h2 id="employee-pay-settings" tabIndex={-1}>
        Salary settings for {row.fullName}
      </h2>
      <p>Saved rates apply from {month} until a later rate takes effect.</p>
      <form className="form-grid" onSubmit={saveRate}>
        <label className="form-field">
          Wage type
          <select
            value={type}
            onChange={(event) => {
              setType(event.target.value as WageType | '');
              setAmount('');
            }}
            required
            disabled={busy}
          >
            <option value="">Select a wage type</option>
            <option value="DAILY">Daily wages</option>
            <option value="MONTHLY">Monthly salary</option>
          </select>
        </label>
        <label className="form-field">
          {type === 'DAILY'
            ? 'Daily rate (₹)'
            : type === 'MONTHLY'
              ? 'Monthly salary (₹)'
              : 'Rate (₹)'}
          <input
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            required
            disabled={busy}
          />
        </label>
        <div className="row-actions">
          <button className="primary" disabled={busy}>
            Save pay settings
          </button>
        </div>
      </form>
      {row.rate?.wageType === 'MONTHLY' && (
        <>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              modifyLeave(date);
            }}
            className="form-grid"
          >
            <label className="form-field">
              Unpaid leave date
              <input
                type="date"
                min={first}
                max={end.toISOString().slice(0, 10)}
                value={date}
                onChange={(event) => setDate(event.target.value)}
                required
                disabled={busy}
              />
            </label>
            <div className="row-actions">
              <button className="secondary" disabled={busy || !date || sunday}>
                Record unpaid leave
              </button>
            </div>
          </form>
          {sunday && <p role="status">Sundays are excluded from unpaid leave.</p>}
          {row.unpaidLeave.length > 0 && (
            <ul className="holiday-list">
              {row.unpaidLeave.map((leaveDate) => (
                <li key={leaveDate}>
                  <time dateTime={leaveDate}>{leaveDate}</time>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    aria-label={'Remove unpaid leave on ' + leaveDate}
                    onClick={() => modifyLeave(leaveDate, true)}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {problem && (
        <p className="error-text" role="alert">
          {problem}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}

export function PayrollPage() {
  const [month, setMonth] = useState(currentMonth);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState('');
  const payroll = useQuery({
    queryKey: ['payroll', month, search],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ month });
      if (search.trim()) params.set('search', search.trim());
      return data<PayrollPreview>(await authorized('/payroll?' + params, { signal }));
    },
  });
  const rows = payroll.data?.rows ?? [];
  const employee = rows.find((row) => row.id === selected);

  return (
    <>
      <header className="page-heading">
        <div>
          <h1>Salary</h1>
          <p>Review gross pay estimates for the selected month.</p>
        </div>
        <button
          className="secondary"
          type="button"
          disabled={!payroll.isSuccess || !rows.length}
          onClick={() => downloadPayroll(rows, month)}
        >
          Export CSV
        </button>
      </header>
      <section className="panel profile-panel">
        <div className="form-grid">
          <label className="form-field">
            Payroll month
            <input
              type="month"
              value={month}
              onChange={(event) => {
                if (!monthPattern.test(event.target.value)) return;
                setMonth(event.target.value);
              }}
            />
          </label>
          <label className="form-field">
            Find employee
            <input
              type="search"
              maxLength={80}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
        {payroll.data && (
          <p>
            Monthly leave deductions use {payroll.data.workingDays} days this month, excluding
            Sundays.
          </p>
        )}
        {payroll.data && month >= payroll.data.currentMonth && (
          <p>Attendance and leave can still change for this month.</p>
        )}
        {payroll.isPending && <p role="status">Loading salary estimates…</p>}
        {payroll.error && <LoadError error={payroll.error} retry={() => void payroll.refetch()} />}
        {payroll.isSuccess &&
          (rows.length ? (
            <div className="table-scroll" tabIndex={0} role="region" aria-label="Salary estimates">
              <table className="payroll-table">
                <thead>
                  <tr>
                    {[...payrollHeadings, 'Actions'].map((label) => (
                      <th key={label} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <strong>{row.fullName}</strong>
                        <br />
                        {row.employeeCode} · {row.department}
                      </td>
                      {payrollColumns.map(([label, value]) => (
                        <td key={label}>{value(row)}</td>
                      ))}
                      <td>
                        <button
                          className="secondary"
                          type="button"
                          aria-pressed={selected === row.id}
                          aria-label={'Manage salary for ' + row.fullName}
                          onClick={() => {
                            setSelected(row.id);
                            requestAnimationFrame(() =>
                              document.getElementById('employee-pay-settings')?.focus(),
                            );
                          }}
                        >
                          Manage
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>No employees match your search.</p>
          ))}
      </section>
      {employee && <EmployeePaySettings key={month + employee.id} row={employee} month={month} />}
    </>
  );
}
