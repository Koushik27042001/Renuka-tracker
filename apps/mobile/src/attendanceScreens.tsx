import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { colors, homeColors } from './theme';
import {
  ActivityIndicator,
  AppState,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AttendanceLocation,
  AttendanceRecord,
  RecordedAttendanceLocation,
  AttendanceSubmission,
  CheckInPlace,
  CurrentAttendance,
} from '@renuka/shared';
import { MobileApiError, mobileAttendance } from './api';

import { MobileVisitSummary } from './MobileVisitSummary';
import { cacheOfflineShift, readOfflineShift } from './offlineStore';
import { subscribeApiReachability } from './apiReachability';
import { uniqueId } from './requestId';
import { captureForegroundLocation } from './foregroundLocation';
import {
  attendanceCaptureLimits,
  locationForConfirmation,
  isExpiredLocationResponse,
} from './attendanceLocation';
import { elapsedClock, formatShiftTime } from './attendanceTime';

export type AttendanceStack = {
  Attendance: undefined;
  CheckIn: { limits: CurrentAttendance['limits'] };
  CheckOut: { limits: CurrentAttendance['limits']; id: string };
  History: undefined;
  Visits: undefined;
  OfflineQueue: undefined;
  Profile: undefined;
  Permissions: undefined;
  VisitDraft: { id?: string };
  VisitCamera: { id: string; limits: CurrentAttendance['limits'] };
  VisitDetail: { id: string };
  Details: { id: string };
};

export function Action({
  title,
  onPress,
  disabled,
  secondary,
  variant,
  selected,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
  variant?: 'attendance' | 'home';
  selected?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        secondary && styles.secondary,
        variant === 'attendance' && styles.attendanceButton,
        variant === 'home' && styles.homeButton,
        disabled && styles.disabled,
        pressed && styles.buttonPressed,
      ]}
    >
      <Text
        style={[
          styles.buttonText,
          secondary && styles.secondaryText,
          disabled && styles.disabledText,
        ]}
      >
        {title}
      </Text>
    </Pressable>
  );
}

function DashboardLink({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.dashboardLink, pressed && styles.dashboardLinkPressed]}
    >
      <View importantForAccessibility="no" style={styles.chevron} />
      <Text style={styles.dashboardLabel}>{title}</Text>
    </Pressable>
  );
}
export function Problem({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <View style={styles.warning}>
      <Text accessibilityRole="alert" style={styles.error}>
        {message}
      </Text>
      {retry && <Action title="Retry" onPress={retry} secondary />}
    </View>
  );
}
export const statusNames = {
  CHECKED_IN: 'On duty',
  CHECKED_OUT: 'Checked out',
  INCOMPLETE: 'Incomplete',
};
function minutesText(minutes: number | null) {
  return minutes === null ? '—' : Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm';
}

export function WorkingTimer({
  checkIn,
  serverTime,
  verifiedAt,
}: {
  checkIn: string;
  serverTime: string;
  verifiedAt: number;
}) {
  const focused = useIsFocused();
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) =>
      setActive(state === 'active'),
    );
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (!focused || !active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, focused]);
  return (
    <Text style={styles.timer}>
      {elapsedClock(checkIn, Date.parse(serverTime) + now - verifiedAt)}
    </Text>
  );
}

export function AttendanceHome({
  navigation,
  employee,
  onLogout,
  updateNotice,
}: NativeStackScreenProps<AttendanceStack, 'Attendance'> & {
  employee: { id: string; fullName: string; employeeCode: string };
  onLogout: () => Promise<void>;
  updateNotice?: ReactNode;
}) {
  const [logoutError, setLogoutError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const current = useQuery({
    queryKey: ['attendance', 'current'],
    queryFn: ({ signal }) => mobileAttendance.current(signal),
  });
  const saved = useQuery({
    queryKey: ['saved-attendance', employee.id],
    queryFn: async () => (await readOfflineShift(employee.id)) ?? null,
    enabled: !current.data,
  });
  const refetch = current.refetch;
  useFocusEffect(
    useCallback(() => {
      void refetch({ cancelRefetch: false });
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') void refetch({ cancelRefetch: false });
      });
      let hadFailure = false;
      const unsubscribe = subscribeApiReachability((reachable) => {
        if (!reachable) hadFailure = true;
        else if (hadFailure) {
          hadFailure = false;
          void refetch({ cancelRefetch: false });
        }
      });
      return () => {
        subscription.remove();
        unsubscribe();
      };
    }, [refetch]),
  );
  const live = current.data;
  const data = live ?? saved.data;
  const unverified = !live || current.isError;
  useEffect(() => {
    if (live) void cacheOfflineShift(employee.id, live).catch(() => undefined);
  }, [employee.id, live]);
  const checkoutDeadline = live?.checkoutDeadline;
  const serverTime = live?.serverTime;
  useEffect(() => {
    if (!checkoutDeadline || !serverTime) return;
    const remaining = Date.parse(checkoutDeadline) - Date.parse(serverTime);
    const refreshAt = current.dataUpdatedAt + remaining;
    const timer = setTimeout(() => void refetch(), Math.max(0, refreshAt - Date.now()));
    return () => clearTimeout(timer);
  }, [checkoutDeadline, serverTime, current.dataUpdatedAt, refetch]);
  const row = data?.attendance;
  const checkedIn = row?.status === 'CHECKED_IN';
  const onDuty = checkedIn && !unverified;
  async function logout() {
    setLogoutError('');
    setSigningOut(true);
    try {
      await onLogout();
    } catch (error) {
      setLogoutError(error instanceof Error ? error.message : 'Sign-out failed');
    } finally {
      setSigningOut(false);
    }
  }
  return (
    <ScrollView
      contentContainerStyle={[styles.page, styles.homePage]}
      refreshControl={
        <RefreshControl
          refreshing={current.isRefetching}
          onRefresh={() => void refetch()}
          colors={[homeColors.red]}
          tintColor={homeColors.red}
        />
      }
    >
      <View style={styles.homeIdentity}>
        <Text accessibilityRole="header" style={styles.homeName}>
          {employee.fullName}
        </Text>
        <View style={styles.homeMetaRow}>
          <Text style={styles.homeCode}>{employee.employeeCode}</Text>
          {data?.attendanceDate && (
            <Text style={styles.homeDate}>
              {new Date(data.attendanceDate + 'T00:00:00Z').toLocaleDateString(undefined, {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
                timeZone: 'UTC',
              })}
            </Text>
          )}
        </View>
      </View>
      {updateNotice}
      {current.isPending && (
        <View>
          <ActivityIndicator color={homeColors.red} accessibilityLabel="Loading attendance" />
          <Text style={styles.muted}>Checking attendance with the server…</Text>
        </View>
      )}
      {current.error && <Problem message={current.error.message} retry={() => void refetch()} />}
      {data && (
        <View style={[styles.card, styles.homeCard]}>
          <View style={styles.shiftHeading}>
            <Text accessibilityRole="header" style={styles.shiftTitle}>
              Attendance
            </Text>
            <View style={[styles.statusBadge, onDuty && styles.statusOnDuty]}>
              <View style={[styles.statusDot, onDuty && styles.statusDotOnDuty]} />
              <Text style={[styles.statusText, onDuty && styles.statusTextOnDuty]}>
                {unverified ? 'Last saved' : row ? statusNames[row.status] : 'Not checked in'}
              </Text>
            </View>
          </View>
          {unverified && <Text style={styles.muted}>Waiting for server confirmation.</Text>}
          {row && !unverified && (checkedIn || row.workingMinutes != null) && (
            <View style={styles.durationPanel}>
              <Text style={styles.timeLabel}>{checkedIn ? 'Time on duty' : 'Hours worked'}</Text>
              {checkedIn ? (
                <WorkingTimer
                  checkIn={row.checkInTime}
                  serverTime={data.serverTime}
                  verifiedAt={current.dataUpdatedAt}
                />
              ) : (
                <Text style={styles.timer}>{minutesText(row.workingMinutes)}</Text>
              )}
            </View>
          )}
          {row && (
            <View style={styles.punches}>
              <View style={styles.punch}>
                <Text style={styles.timeLabel}>Check-in</Text>
                <Text style={styles.timeValue}>
                  {formatShiftTime(row.checkInTime, row.timezone)}
                </Text>
              </View>
              <View style={styles.punch}>
                <Text style={styles.timeLabel}>Checkout</Text>
                <Text style={styles.timeValue}>
                  {row.checkOutTime
                    ? formatShiftTime(row.checkOutTime, row.timezone)
                    : checkedIn
                      ? 'Pending'
                      : 'Not recorded'}
                </Text>
              </View>
            </View>
          )}
          {checkedIn && checkoutDeadline && (
            <Text style={styles.muted}>
              Check out before {formatShiftTime(checkoutDeadline, data.timezone)}
            </Text>
          )}
          {checkedIn && row ? (
            <Action
              title="Check out"
              variant="home"
              disabled={unverified}
              onPress={() => navigation.navigate('CheckOut', { limits: data.limits, id: row.id })}
            />
          ) : (
            <Action
              title="Check in"
              variant="home"
              disabled={unverified}
              onPress={() => navigation.navigate('CheckIn', { limits: data.limits })}
            />
          )}
        </View>
      )}
      <Point label="Check-in" location={row?.checkInLocation} />
      <Point label="Checkout" location={row?.checkOutLocation} />
      <View style={styles.dashboardLinks} accessibilityLabel="Quick actions">
        <DashboardLink title="Field visits" onPress={() => navigation.navigate('Visits')} />
        <DashboardLink title="Attendance history" onPress={() => navigation.navigate('History')} />
        <DashboardLink
          title="Visit sync queue"
          onPress={() => navigation.navigate('OfflineQueue')}
        />
      </View>
      <MobileVisitSummary
        owner={employee.id}
        open={(id) => navigation.navigate('VisitDetail', { id })}
      />
      {logoutError && <Problem message={logoutError} />}
      <Action
        title={signingOut ? 'Signing out…' : 'Sign out'}
        secondary
        disabled={signingOut}
        onPress={() => void logout()}
      />
    </ScrollView>
  );
}

export function ShiftScreen(
  props:
    | NativeStackScreenProps<AttendanceStack, 'CheckIn'>
    | NativeStackScreenProps<AttendanceStack, 'CheckOut'>,
) {
  const checkout = props.route.name === 'CheckOut';
  const attendanceId = props.route.name === 'CheckOut' ? props.route.params.id : undefined;
  const { limits } = props.route.params;
  const query = useQueryClient();
  const lock = useRef(false);
  const locationRequest = useRef<AbortController>(null);
  const [fix, setFix] = useState<AttendanceLocation>();
  const [place, setPlace] = useState<CheckInPlace>();
  const [pending, setPending] = useState<AttendanceSubmission>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [locationProgress, setLocationProgress] = useState('');
  const [confirmed, setConfirmed] = useState<AttendanceRecord>();
  const confirmedDetail = useQuery({
    queryKey: ['attendance', 'detail', confirmed?.id],
    enabled: !!confirmed,
    queryFn: ({ signal }) => mobileAttendance.detail(confirmed!.id, signal),
  });
  const title = checkout ? 'checkout' : 'check-in';
  useFocusEffect(useCallback(() => () => locationRequest.current?.abort(), []));

  async function readLocation(request: AbortController) {
    locationRequest.current = request;
    try {
      const result = await captureForegroundLocation(attendanceCaptureLimits(limits), undefined, {
        requirePreciseFix: true,
        signal: request.signal,
        onProgress: setLocationProgress,
      });
      if (request.signal.aborted) throw new Error('Location capture stopped.');
      setFix(result);
      return result;
    } finally {
      locationRequest.current = null;
      setLocationProgress('');
    }
  }

  async function capture() {
    if (lock.current || pending) return;
    lock.current = true;
    const request = new AbortController();
    setBusy(true);
    setFix(undefined);
    setMessage('');
    try {
      await readLocation(request);
    } catch (error) {
      if (!request.signal.aborted)
        setMessage(error instanceof Error ? error.message : 'Could not obtain a location.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function submit() {
    if (lock.current || !fix || (!checkout && !place)) return;
    lock.current = true;
    setBusy(true);
    setMessage('');
    const request = new AbortController();
    try {
      const recapture = () => {
        setFix(undefined);
        return readLocation(request);
      };
      const newSubmission = (location: AttendanceLocation): AttendanceSubmission => ({
        location,
        idempotencyKey: uniqueId(),
        ...(attendanceId ? { attendanceId } : {}),
        ...(!checkout ? { checkInPlace: place } : {}),
      });
      const send = (payload: AttendanceSubmission) => {
        setPending(payload);
        return mobileAttendance.submit(checkout ? 'check-out' : 'check-in', payload);
      };
      const payload =
        pending ?? newSubmission(await locationForConfirmation(fix, limits, recapture));
      if (request.signal.aborted) return;
      const saved = await send(payload).catch(async (error) => {
        if (pending || !isExpiredLocationResponse(error)) throw error;
        setPending(undefined);
        const fresh = await recapture();
        return send(newSubmission(fresh));
      });
      setConfirmed(saved);
      setPending(undefined);
    } catch (error) {
      if (
        error instanceof MobileApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 429
      ) {
        setPending(undefined);
        setFix(undefined);
      }
      if (!request.signal.aborted)
        setMessage(error instanceof Error ? error.message : 'Attendance could not be confirmed.');
    } finally {
      lock.current = false;
      setBusy(false);
      void query.invalidateQueries({ queryKey: ['attendance'] });
    }
  }
  return (
    <ScrollView contentContainerStyle={styles.page}>
      {confirmed ? (
        <View style={styles.card}>
          <Text style={styles.label}>{checkout ? 'Checkout confirmed' : 'Check-in confirmed'}</Text>
          <Text style={styles.muted}>
            {formatShiftTime(
              checkout ? confirmed.checkOutTime : confirmed.checkInTime,
              confirmed.timezone,
            )}
          </Text>
          {checkout && (
            <Text style={styles.muted}>Working time {minutesText(confirmed.workingMinutes)}</Text>
          )}
          <Point
            label={checkout ? 'Checkout' : 'Check-in'}
            location={
              checkout
                ? (confirmedDetail.data?.checkOutLocation ?? confirmed.checkOutLocation)
                : (confirmedDetail.data?.checkInLocation ?? confirmed.checkInLocation)
            }
          />
          <Action title="Done" onPress={() => props.navigation.goBack()} />
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={styles.muted}>Your current location is attached to this {title}.</Text>
          {!checkout && (
            <>
              <Text style={styles.label}>Check-in location</Text>
              <View style={styles.row}>
                {(['Site', 'Office'] as const).map((option) => (
                  <Action
                    key={option}
                    title={option}
                    selected={place === option}
                    secondary={place !== option}
                    disabled={!!pending || busy}
                    onPress={() => setPlace(option)}
                  />
                ))}
              </View>
            </>
          )}
          {fix && (
            <View>
              <Text style={styles.label}>
                {fix.latitude.toFixed(6)}, {fix.longitude.toFixed(6)}
              </Text>
              <Text style={styles.muted}>
                Location captured · Accuracy ±{Math.round(fix.accuracy)} m
              </Text>
              {fix.accuracy > attendanceCaptureLimits(limits).preferredAccuracy && (
                <Text style={styles.muted}>You can capture again for a more precise reading.</Text>
              )}
            </View>
          )}
          {message && <Problem message={message} />}
          {pending && !busy && (
            <Text accessibilityLiveRegion="polite" style={styles.muted}>
              Confirmation pending. Retry this submission to reconcile it with the server.
            </Text>
          )}
          {busy && (
            <View>
              <ActivityIndicator color={colors.hunter} />
              <Text accessibilityLiveRegion="polite" style={styles.muted}>
                {pending ? 'Submitting attendance' : locationProgress}
              </Text>
            </View>
          )}
          {!pending && (
            <Action
              title={fix ? 'Capture again' : message ? 'Retry location' : 'Capture location'}
              onPress={() => void capture()}
              disabled={busy}
              secondary={!!fix}
            />
          )}
          {!!fix && (
            <Action
              title={pending ? 'Retry submission' : 'Confirm ' + title}
              variant="attendance"
              onPress={() => void submit()}
              disabled={busy || (!checkout && !place)}
            />
          )}
          {!fix && /permission|precise|Location Services/i.test(message) && (
            <Action
              title="Open settings"
              onPress={() =>
                void (
                  Platform.OS === 'android' && message.includes('Location Services')
                    ? Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS')
                    : Linking.openSettings()
                ).catch(() => undefined)
              }
              secondary
            />
          )}
        </View>
      )}
    </ScrollView>
  );
}

export function AttendanceHistory({
  navigation,
}: NativeStackScreenProps<AttendanceStack, 'History'>) {
  const [page, setPage] = useState(1);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [range, setRange] = useState({ from: '', to: '' });
  const [filterError, setFilterError] = useState('');
  const history = useQuery({
    queryKey: ['attendance', 'history', page, range],
    queryFn: ({ signal }) => mobileAttendance.history(page, range.from, range.to, signal),
  });
  function filter() {
    const valid = (value: string) =>
      !value ||
      (/^\d{4}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString().slice(0, 10) === value);
    const [start, end] = [from.trim(), to.trim()];
    if (!valid(start) || !valid(end) || (start && end && start > end)) {
      setFilterError('Enter a valid date range in YYYY-MM-DD format.');
      return;
    }
    setFilterError('');
    Keyboard.dismiss();
    setRange({ from: start, to: end });
    setPage(1);
  }
  return (
    <ScrollView
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
      refreshControl={
        <RefreshControl
          refreshing={history.isRefetching}
          onRefresh={() => void history.refetch()}
        />
      }
    >
      <View style={styles.card}>
        <Text style={styles.label}>Date range</Text>
        <Text style={styles.muted}>From date</Text>
        <TextInput
          accessibilityLabel="From date"
          placeholder="YYYY-MM-DD"
          placeholderTextColor={colors.muted}
          style={styles.input}
          value={from}
          onChangeText={setFrom}
        />
        <Text style={styles.muted}>To date</Text>
        <TextInput
          accessibilityLabel="To date"
          placeholder="YYYY-MM-DD"
          placeholderTextColor={colors.muted}
          style={styles.input}
          value={to}
          onChangeText={setTo}
        />
        {filterError && <Problem message={filterError} />}
        <Action title="Apply dates" onPress={filter} secondary />
        <Action
          title="Clear dates"
          onPress={() => {
            Keyboard.dismiss();
            setFrom('');
            setTo('');
            setRange({ from: '', to: '' });
            setFilterError('');
            setPage(1);
          }}
          secondary
        />
      </View>
      {history.isPending ? (
        <ActivityIndicator accessibilityLabel="Loading history" />
      ) : history.error ? (
        <Problem message={history.error.message} retry={() => void history.refetch()} />
      ) : history.data?.records.length ? (
        history.data.records.map((row) => (
          <Pressable
            key={row.id}
            accessibilityRole="button"
            style={styles.card}
            onPress={() => navigation.navigate('Details', { id: row.id })}
          >
            <Text style={styles.label}>
              {row.attendanceDate} · {statusNames[row.status]}
            </Text>
            <Text style={styles.muted}>
              Check-in {formatShiftTime(row.checkInTime, row.timezone)}
              {row.checkInPlace ? ' · ' + row.checkInPlace : ''}
            </Text>
            <Text style={styles.muted}>
              Checkout {formatShiftTime(row.checkOutTime, row.timezone)}
            </Text>
            <Text style={styles.muted}>Working time {minutesText(row.workingMinutes)}</Text>
          </Pressable>
        ))
      ) : (
        <Text style={styles.muted}>No attendance sessions in this date range.</Text>
      )}
      <View style={styles.row}>
        <Action
          title="Previous"
          disabled={page === 1 || history.isFetching}
          onPress={() => setPage(page - 1)}
          secondary
        />
        <Text style={styles.muted}>Page {page}</Text>
        <Action
          title="Next"
          disabled={page >= (history.data?.pagination.totalPages ?? 1) || history.isFetching}
          onPress={() => setPage(page + 1)}
          secondary
        />
      </View>
    </ScrollView>
  );
}

function Point({ label, location }: { label: string; location?: RecordedAttendanceLocation }) {
  const [error, setError] = useState(false);
  if (!location) return null;
  const open = () => {
    const point = encodeURIComponent(location.latitude + ',' + location.longitude);
    void Linking.openURL('https://www.google.com/maps/search/?api=1&query=' + point).catch(() =>
      setError(true),
    );
  };
  return (
    <View style={styles.card}>
      <Text style={styles.label}>{label} location</Text>
      <Text style={styles.muted}>
        {location.latitude.toFixed(6)}, {location.longitude.toFixed(6)} · ±
        {Math.round(location.accuracy)} m
      </Text>
      <Text style={styles.muted}>
        {location.address
          ? (location.addressPrecision === 'area' ? 'Approximate area · ' : '') + location.address
          : 'Address unavailable'}
      </Text>
      {location.attribution && <Text style={styles.muted}>{location.attribution}</Text>}
      {error && <Problem message="Could not open Maps." />}
      <Action title="Open in Maps" onPress={open} secondary />
    </View>
  );
}
export function AttendanceDetails({ route }: NativeStackScreenProps<AttendanceStack, 'Details'>) {
  const detail = useQuery({
    queryKey: ['attendance', 'detail', route.params.id],
    queryFn: ({ signal }) => mobileAttendance.detail(route.params.id, signal),
  });
  const row = detail.data;
  return (
    <ScrollView contentContainerStyle={styles.page}>
      {detail.isPending ? (
        <ActivityIndicator accessibilityLabel="Loading record" />
      ) : detail.error ? (
        <Problem message={detail.error.message} retry={() => void detail.refetch()} />
      ) : (
        row && (
          <>
            <View style={styles.card}>
              <Text style={styles.label}>
                {row.attendanceDate} · {statusNames[row.status]}
              </Text>
              <Text style={styles.muted}>Record {row.id}</Text>
              <Text style={styles.muted}>
                Check-in {formatShiftTime(row.checkInTime, row.timezone)}
                {row.checkInPlace ? ' · ' + row.checkInPlace : ''}
              </Text>
              <Text style={styles.muted}>
                Checkout {formatShiftTime(row.checkOutTime, row.timezone)}
              </Text>
              <Text style={styles.muted}>Working time {minutesText(row.workingMinutes)}</Text>
            </View>
            <Point label="Check-in" location={row.checkInLocation} />
            <Point label="Checkout" location={row.checkOutLocation} />
          </>
        )
      )}
    </ScrollView>
  );
}
export const styles = StyleSheet.create({
  page: { flexGrow: 1, gap: 14, padding: 20, backgroundColor: colors.ivory },
  title: { fontSize: 29, fontWeight: '700', color: colors.forest },
  label: { fontSize: 18, fontWeight: '600', color: colors.forest },
  muted: { fontSize: 15, color: colors.muted, lineHeight: 22 },
  card: {
    padding: 17,
    borderRadius: 16,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    gap: 10,
  },
  hero: { padding: 22, borderRadius: 20, backgroundColor: colors.forest, gap: 6 },
  homePage: { gap: 16, paddingHorizontal: 18, paddingBottom: 28 },
  homeIdentity: { gap: 9, paddingHorizontal: 4, paddingTop: 6 },
  homeName: { color: colors.forest, fontSize: 30, fontWeight: '800' },
  homeMetaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  homeCode: {
    color: colors.hunter,
    backgroundColor: colors.greenWash,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
    fontSize: 13,
    fontWeight: '800',
  },
  homeDate: { color: colors.muted, fontSize: 14 },
  homeCard: {
    gap: 15,
    padding: 18,
    borderRadius: 22,
    borderTopWidth: 3,
    borderTopColor: homeColors.red,
  },
  shiftHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'space-between',
  },
  shiftTitle: { color: colors.forest, fontSize: 21, fontWeight: '800' },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: colors.driedGreen,
  },
  statusOnDuty: { backgroundColor: colors.greenWash },
  statusDot: { height: 7, width: 7, borderRadius: 4, backgroundColor: colors.muted },
  statusDotOnDuty: { backgroundColor: colors.hunter },
  statusText: { color: colors.muted, fontSize: 13, fontWeight: '700' },
  statusTextOnDuty: { color: colors.hunter },
  durationPanel: { padding: 14, gap: 2, backgroundColor: colors.greenWash, borderRadius: 14 },
  punches: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  punch: {
    flexGrow: 1,
    flexBasis: '44%',
    minWidth: 115,
    borderTopWidth: 1,
    borderColor: colors.line,
    paddingTop: 10,
    gap: 3,
  },
  timeLabel: { color: colors.muted, fontSize: 13, fontWeight: '600' },
  timeValue: { color: colors.ink, fontSize: 15, fontWeight: '700' },
  heroTitle: { color: colors.white, fontFamily: 'serif', fontSize: 29, fontWeight: '700' },
  heroMeta: { color: colors.sand, fontSize: 15, lineHeight: 22 },
  dashboardLinks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  dashboardLink: {
    flexGrow: 1,
    flexBasis: '29%',
    minWidth: 92,
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    minHeight: 84,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    gap: 9,
  },
  dashboardLabel: { color: colors.forest, fontSize: 14, fontWeight: '800' },
  chevron: {
    width: 8,
    height: 8,
    borderTopWidth: 2,
    borderRightWidth: 2,
    borderColor: colors.hunter,
    transform: [{ rotate: '45deg' }],
    alignSelf: 'flex-end',
  },
  dashboardLinkPressed: { backgroundColor: colors.greenWash },
  timer: { fontSize: 34, color: colors.forest, fontVariant: ['tabular-nums'], fontWeight: '700' },
  button: {
    padding: 12,
    minHeight: 48,
    backgroundColor: colors.hunter,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { color: 'white', fontSize: 16, fontWeight: '600', textAlign: 'center' },
  buttonPressed: { opacity: 0.78, transform: [{ scale: 0.99 }] },
  secondary: { backgroundColor: colors.greenWash },
  attendanceButton: { backgroundColor: colors.rust },
  homeButton: { backgroundColor: homeColors.red },
  secondaryText: { color: colors.hunter },
  disabled: { backgroundColor: colors.driedGreen },
  disabledText: { color: colors.muted },
  warning: { backgroundColor: colors.warning, padding: 12, borderRadius: 10, gap: 8 },
  error: { color: colors.error, fontSize: 15 },
  input: {
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    borderRadius: 9,
    color: colors.forest,
    padding: 12,
    minHeight: 46,
  },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
});
