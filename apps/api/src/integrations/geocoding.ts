import type { Config } from '../config.js';
import type { AttendanceAddressPrecision } from '@renuka/shared';

type Address = {
  address: string | null;
  provider: string | null;
  precision?: AttendanceAddressPrecision;
};
type ReverseResult = {
  display_name?: unknown;
  lat?: unknown;
  lon?: unknown;
  boundingbox?: unknown;
  address?: Record<string, unknown>;
};

const clean = (value: unknown) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
const numeric = (value: unknown) =>
  typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN;

function distanceMetres(aLat: number, aLon: number, bLat: number, bLon: number) {
  const radians = Math.PI / 180;
  const h =
    Math.sin(((aLat - bLat) * radians) / 2) ** 2 +
    Math.cos(aLat * radians) *
      Math.cos(bLat * radians) *
      Math.sin(((aLon - bLon) * radians) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function attendanceAddress(
  value: ReverseResult,
  latitude: number,
  longitude: number,
  accuracy: number,
) {
  const lat = numeric(value.lat);
  const lon = numeric(value.lon);
  const distance =
    Math.abs(lat) <= 90 && Math.abs(lon) <= 180
      ? distanceMetres(latitude, longitude, lat, lon)
      : Infinity;
  const box = Array.isArray(value.boundingbox) ? value.boundingbox.map(numeric) : [];
  const [south, north, west, east] = box;
  const containsPoint =
    box.length === 4 &&
    south <= latitude &&
    latitude <= north &&
    west <= longitude &&
    longitude <= east;
  if (distance > Math.max(500, accuracy * 4) && !containsPoint) return;
  const fields = value.address;
  if (!fields) return;
  const part = (...keys: string[]) => keys.map((key) => clean(fields[key])).find(Boolean) ?? '';
  const street =
    accuracy <= 50 && distance <= Math.max(25, accuracy + 10)
      ? part('road', 'street', 'residential', 'pedestrian', 'living_street')
      : '';
  const number =
    street && accuracy <= 25 && distance <= Math.max(15, accuracy) ? part('house_number') : '';
  const locality = [
    part('neighbourhood', 'quarter', 'hamlet', 'locality'),
    part('suburb', 'city_district', 'borough'),
    part('village', 'town', 'city', 'municipality', 'county'),
  ];
  if (!street && !locality.some(Boolean)) return;
  const parts = [
    [number, street].filter(Boolean).join(' '),
    ...locality,
    part('state', 'region'),
    part('postcode', 'postal_code'),
    part('country'),
  ];
  const unique = new Map<string, string>();
  for (const item of parts) {
    const key = item.toLowerCase();
    if (item && !unique.has(key)) unique.set(key, item);
  }
  return {
    address: [...unique.values()].join(', '),
    precision: street ? ('street' as const) : ('area' as const),
  };
}

export function reverseGeocoder(config: Config) {
  const { GEOCODING_REVERSE_URL: endpoint, GEOCODING_USER_AGENT: userAgent } = config;
  const locationIQ = config.GEOCODING_PROVIDER === 'locationiq';
  const apiKey = config.GEOCODING_API_KEY;
  const cache = new Map<string, { result: Address; until: number }>();
  const pending = new Map<string, Promise<Address>>();
  let next = 0;
  return async (
    latitude: number,
    longitude: number,
    accuracy: number,
    mode: 'attendance' | 'visit' = 'visit',
  ): Promise<Address> => {
    const unavailable = { address: null, provider: null };
    if (!endpoint || !userAgent) return unavailable;
    const zoom =
      accuracy <= 25 || (mode === 'attendance' && accuracy <= 50) ? 18 : accuracy <= 50 ? 17 : 14;
    const key = [
      mode,
      latitude.toFixed(6),
      longitude.toFixed(6),
      zoom,
      mode === 'attendance' ? accuracy : '',
    ].join(':');
    const old = cache.get(key);
    if (old && old.until > Date.now()) return old.result;
    const inFlight = pending.get(key);
    if (inFlight) return inFlight;
    const now = Date.now();
    const delay = Math.max(0, next - now);
    if (delay > 3_300) return unavailable;
    next = now + delay + 1100;
    const lookup = async (): Promise<Address> => {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        const url = new URL(endpoint);
        url.searchParams.set('lat', String(latitude));
        url.searchParams.set('lon', String(longitude));
        url.searchParams.set('format', locationIQ ? 'json' : 'jsonv2');
        if (locationIQ && apiKey) url.searchParams.set('key', apiKey);
        url.searchParams.set('zoom', String(zoom));
        url.searchParams.set('addressdetails', '1');
        if (!locationIQ && mode === 'attendance') url.searchParams.set('layer', 'address');
        const response = await fetch(url, {
          redirect: 'error',
          signal: AbortSignal.timeout(3500),
          headers: {
            'User-Agent': userAgent,
            ...(!locationIQ && apiKey ? { Authorization: 'Bearer ' + apiKey } : {}),
          },
        });
        if (!response.ok) return unavailable;
        const value = (await response.json()) as ReverseResult;
        const matched =
          mode === 'attendance'
            ? attendanceAddress(value, latitude, longitude, accuracy)
            : { address: clean(value.display_name) };
        const result =
          matched?.address && matched.address.length <= 2000
            ? { ...matched, provider: url.hostname }
            : unavailable;
        if (cache.size >= 500) cache.delete(cache.keys().next().value!);
        cache.set(key, { result, until: Date.now() + (result.address ? 3600_000 : 60_000) });
        return result;
      } catch {
        return unavailable;
      }
    };
    const request = lookup().finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
  };
}
