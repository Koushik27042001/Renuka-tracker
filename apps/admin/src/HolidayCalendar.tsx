import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { holidayApi, type Holiday } from './api';
import { LoadError } from './EmployeesPage';

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

export function HolidayCalendar() {
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [date, setDate] = useState(today);
  const [name, setName] = useState('');
  const query = useQueryClient();
  const holidays = useQuery({
    queryKey: ['holidays', month],
    queryFn: ({ signal }) => holidayApi.list(month, signal),
  });
  const create = useMutation({
    mutationFn: holidayApi.create,
    onSuccess: async (_, holiday) => {
      setMonth(holiday.date.slice(0, 7));
      setName('');
      await query.invalidateQueries({ queryKey: ['holidays'] });
    },
  });
  const remove = useMutation({
    mutationFn: holidayApi.remove,
    onSuccess: () => query.invalidateQueries({ queryKey: ['holidays'] }),
  });
  const entries = new Map(holidays.data?.map((holiday) => [holiday.date, holiday]));
  const first = new Date(month + '-01T00:00:00Z');
  const next = new Date(first);
  next.setUTCMonth(first.getUTCMonth() + 1, 0);
  const pending = create.isPending || remove.isPending;
  const error = create.error ?? remove.error;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !date || !name.trim()) return;
    remove.reset();
    create.mutate({ date, name });
  }
  function removeHoliday(holiday: Holiday) {
    if (!window.confirm('Remove ' + holiday.name + ' from the holiday calendar?')) return;
    create.reset();
    remove.mutate(holiday.date);
  }

  return (
    <>
      <header className="page-heading">
        <h1>Holiday calendar</h1>
      </header>
      <form className="panel form-panel" onSubmit={submit}>
        <h2>Add a holiday</h2>
        <div className="form-grid">
          <label className="form-field">
            Holiday date
            <input
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              required
              disabled={pending}
            />
          </label>
          <label className="form-field">
            Holiday name
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={120}
              required
              disabled={pending}
            />
          </label>
        </div>
        <div className="row-actions">
          <button className="primary" disabled={pending || !name.trim()}>
            Add holiday
          </button>
        </div>
        {error && (
          <p className="error-text" role="alert">
            {error.message}
          </p>
        )}
        <div role="status">
          {create.isSuccess && 'Holiday added.'}
          {remove.isSuccess && 'Holiday removed.'}
        </div>
      </form>
      <section className="panel profile-panel">
        <label className="form-field">
          Calendar month
          <input
            type="month"
            value={month}
            onChange={(event) => {
              if (/^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value)) setMonth(event.target.value);
            }}
          />
        </label>
        {holidays.error && (
          <LoadError error={holidays.error} retry={() => void holidays.refetch()} />
        )}
        <div className="holiday-grid" aria-busy={holidays.isPending}>
          {weekdays.map((day) => (
            <span className="holiday-weekday" key={day}>
              {day}
            </span>
          ))}
          {Array.from({ length: first.getUTCDay() }, (_, index) => (
            <span key={'blank-' + index} />
          ))}
          {Array.from({ length: next.getUTCDate() }, (_, index) => {
            const day = index + 1;
            const key = month + '-' + String(day).padStart(2, '0');
            const holiday = entries.get(key);
            return (
              <button
                className={holiday ? 'holiday-day has-holiday' : 'holiday-day'}
                key={key}
                type="button"
                aria-label={key + (holiday ? ', ' + holiday.name : '')}
                aria-pressed={date === key}
                onClick={() => setDate(key)}
                disabled={pending}
              >
                <span className="holiday-date">
                  {day}
                  {holiday && (
                    <span className="holiday-star" aria-hidden="true">
                      ★
                    </span>
                  )}
                </span>
                {holiday && <span className="holiday-name">{holiday.name}</span>}
              </button>
            );
          })}
        </div>
        {holidays.isSuccess &&
          (holidays.data.length ? (
            <ul className="holiday-list">
              {holidays.data.map((holiday) => (
                <li key={holiday.date}>
                  <span>
                    <time dateTime={holiday.date}>{holiday.date}</time> · {holiday.name}
                  </span>
                  <button
                    type="button"
                    className="secondary"
                    disabled={pending}
                    aria-label={'Remove ' + holiday.name}
                    onClick={() => removeHoliday(holiday)}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p>No holidays this month.</p>
          ))}
      </section>
    </>
  );
}
