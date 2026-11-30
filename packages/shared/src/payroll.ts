export type WageType = 'DAILY' | 'MONTHLY';
export type PayRate = { wageType: WageType; ratePaise: number; effectiveMonth: string };
export type PayrollRow = {
  id: string;
  employeeCode: string;
  fullName: string;
  department: string;
  rate: PayRate | null;
  completedDays: number;
  workedMinutes: number;
  unpaidLeave: string[];
  deductionPaise: number | null;
  payablePaise: number | null;
};

export type PayrollPreview = {
  rows: PayrollRow[];
  currentMonth: string;
  workingDays: number;
};

export function isPayrollSunday(date: string) {
  return new Date(date + 'T00:00:00Z').getUTCDay() === 0;
}
