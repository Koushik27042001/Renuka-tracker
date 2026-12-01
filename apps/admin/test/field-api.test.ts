// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { signIn } from '../src/api';
import { fieldApi } from '../src/field.api';

afterEach(() => vi.unstubAllGlobals());

it('refreshes an expired grant once and omits analytics filters from visit requests', async () => {
  const token = (exp: number) => 'header.' + btoa(JSON.stringify({ exp })) + '.signature';
  const now = Math.floor(Date.now() / 1000);
  const expired = token(now - 1);
  const fresh = token(now + 600);
  const user = { id: 'admin-id', fullName: 'Admin', role: 'ADMIN', department: 'Operations' };
  const fetcher = vi.fn(async (url: string, options: RequestInit) => {
    if (url.endsWith('/auth/login')) return Response.json({ data: { accessToken: expired, user } });
    if (url.endsWith('/auth/refresh')) return Response.json({ data: { accessToken: fresh, user } });
    expect(new Headers(options.headers).get('Authorization')).toBe('Bearer ' + fresh);
    if (url.endsWith('/evidence/photo/view')) return new Response('image');
    if (url.endsWith('/visits/visit-id')) return Response.json({ data: { visit: { id: 'visit-id' } } });
    expect(url).toMatch(/\/visits\?page=1&limit=5$/);
    return Response.json({ data: { visits: [], total: 0, page: 1, limit: 5 } });
  });
  vi.stubGlobal('fetch', fetcher);

  await signIn('admin', 'password');
  await Promise.all([
    fieldApi.list({ interval: 'day', page: 1, limit: 5 }),
    fieldApi.detail('visit-id'),
    fieldApi.image('photo'),
  ]);

  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/auth/refresh'))).toHaveLength(1);
  expect(fetcher).toHaveBeenCalledTimes(5);
});
