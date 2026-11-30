import { Schema, type Connection } from 'mongoose';

const rateSchema = new Schema(
  {
    _id: { type: String, required: true },
    employeeId: { type: Schema.Types.ObjectId, required: true },
    wageType: { type: String, enum: ['DAILY', 'MONTHLY'] as const, required: true },
    ratePaise: { type: Number, required: true },
    effectiveMonth: { type: String, required: true },
  },
  { collection: 'payrollRates', timestamps: true },
);
rateSchema.index({ employeeId: 1, effectiveMonth: -1 });

const leaveSchema = new Schema(
  {
    _id: { type: String, required: true },
    employeeId: { type: Schema.Types.ObjectId, required: true },
    date: { type: String, required: true },
  },
  { collection: 'payrollLeave', timestamps: true },
);
leaveSchema.index({ employeeId: 1, date: 1 });

export function payrollModels(connection: Connection) {
  return {
    payrollRates: connection.model('PayrollRate', rateSchema),
    payrollLeave: connection.model('PayrollLeave', leaveSchema),
  };
}
