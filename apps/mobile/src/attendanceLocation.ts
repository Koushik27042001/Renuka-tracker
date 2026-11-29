import type { AttendanceLocation, CurrentAttendance } from '@renuka/shared';
import { MobileApiError } from './api';
import { isFreshLocation } from './foregroundLocation';

type Limits = CurrentAttendance['limits'];

export function attendanceCaptureLimits(limits: Limits): Limits {
  // Leave time for the request to reach the server before the fix expires.
  return { ...limits, maximumAgeSeconds: Math.max(1, limits.maximumAgeSeconds - 3) };
}

export function isExpiredLocationResponse(error: unknown) {
  return (
    error instanceof MobileApiError &&
    error.status === 400 &&
    error.fields.some(
      ({ field, message }) => field === 'location.capturedAt' && message === 'Expired',
    )
  );
}

export async function locationForConfirmation(
  location: AttendanceLocation,
  limits: Limits,
  recapture: () => Promise<AttendanceLocation>,
) {
  const { maximumAgeSeconds } = attendanceCaptureLimits(limits);
  return isFreshLocation(Date.parse(location.capturedAt), maximumAgeSeconds)
    ? location
    : recapture();
}
