export type WageType = 'DAILY' | 'MONTHLY';
export type PayRate = { wageType: WageType; ratePaise: number; effectiveMonth: string };
export type PayrollRow = {
  id: string;
  employeeCode: string;
  fullName: string;
  department: string;
  rate: PayRate | null;
  completedDays: number;
  unpaidLeave: string[];
  deductionPaise: number | null;
  payablePaise: number | null;
};
