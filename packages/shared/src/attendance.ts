import { z } from 'zod';

export const attendanceStatus = z.enum(['CHECKED_IN', 'CHECKED_OUT', 'INCOMPLETE']);
export const attendanceLocation = z.strictObject({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().positive().max(100000),
  capturedAt: z.iso.datetime(),
});
export const checkInPlace = z.enum(['Site', 'Office']);
export type CheckInPlace = z.infer<typeof checkInPlace>;

export const attendanceSubmission = z.strictObject({
  location: attendanceLocation,
  idempotencyKey: z.uuid(),
});
export const checkInSubmission = attendanceSubmission.extend({
  checkInPlace,
});
export const checkoutSubmission = attendanceSubmission.extend({
  attendanceId: z
    .string()
    .regex(/^[a-fA-F0-9]{24}$/)
    .optional(),
});
export type AttendanceLocation = z.infer<typeof attendanceLocation>;
export type CheckInSubmission = z.infer<typeof checkInSubmission>;
export type AttendanceSubmission = z.infer<typeof checkoutSubmission> & {
  checkInPlace?: CheckInPlace;
};
export type AttendanceStatus = z.infer<typeof attendanceStatus>;
export type AttendanceAddressPrecision = 'street' | 'area';
export type RecordedAttendanceLocation = AttendanceLocation & {
  address?: string;
  addressPrecision?: AttendanceAddressPrecision;
  attribution?: string;
};
export type AttendanceRecord = {
  id: string;
  employeeId: string;
  attendanceDate: string;
  timezone: string;
  checkInTime: string;
  checkInPlace?: CheckInPlace;
  checkOutTime: string | null;
  workingMinutes: number | null;
  status: AttendanceStatus;
  employee?: { employeeCode: string; fullName: string; department: string };
  checkInLocation?: RecordedAttendanceLocation;
  checkOutLocation?: RecordedAttendanceLocation;
};
export type AttendancePage = {
  records: AttendanceRecord[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
};
export type CurrentAttendance = {
  attendanceDate: string;
  timezone: string;
  serverTime: string;
  attendance: AttendanceRecord | null;
  checkoutDeadline?: string;
  limits: { preferredAccuracy: number; maximumAccuracy: number; maximumAgeSeconds: number };
};
export type AttendanceStats = {
  totalEmployees: number;
  currentlyOnDuty: number;
  checkedOutToday: number;
  notCheckedInToday: number;
  incompleteSessions: number;
  attendanceDate: string;
  timezone: string;
  departments: string[];
};
