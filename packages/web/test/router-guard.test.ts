import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';
import { createAppRouter } from '../src/router';
import { useAuthStore } from '../src/stores/auth';

function mockBootstrapResponse(payload: {
  initialized: boolean;
  user: null | {
    id: string;
    email: string;
    nickname: string;
    role: 'admin' | 'member';
    status: 'active';
  };
  family: null | { id: string; name: string; timezone: string };
  today?: string;
}) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          preferences: null,
          today: payload.today ?? '2026-05-10',
          ...payload,
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      ),
    ),
  );
}

describe('router auth guard state machine', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('redirects all routes to /setup when family is not initialized', async () => {
    setActivePinia(createPinia());
    mockBootstrapResponse({ initialized: false, user: null, family: null });

    const router = createAppRouter(createMemoryHistory());
    await router.push('/');
    await router.isReady();
    expect(router.currentRoute.value.path).toBe('/setup');

    await router.push('/login');
    expect(router.currentRoute.value.path).toBe('/setup');
  });

  it('redirects unauthenticated users to /login while allowing public invite and reset-password links', async () => {
    setActivePinia(createPinia());
    mockBootstrapResponse({ initialized: true, user: null, family: null });

    const router = createAppRouter(createMemoryHistory());
    await router.push('/holdings');
    await router.isReady();
    expect(router.currentRoute.value.path).toBe('/login');
    expect(router.currentRoute.value.query.redirect).toBe('/holdings');

    await router.push('/invite/sample-token-123456');
    expect(router.currentRoute.value.path).toBe('/invite/sample-token-123456');

    await router.push('/reset-password/reset-token-123456');
    expect(router.currentRoute.value.path).toBe('/reset-password/reset-token-123456');
  });

  it('enforces admin-only settings routes and redirects authenticated users away from /login and /setup', async () => {
    setActivePinia(createPinia());
    mockBootstrapResponse({
      initialized: true,
      user: {
        id: 'u-member',
        email: 'member@example.com',
        nickname: '妈妈',
        role: 'member',
        status: 'active',
      },
      family: { id: 'f-1', name: '陈家', timezone: 'Asia/Shanghai' },
    });

    const router = createAppRouter(createMemoryHistory());
    await router.push('/login');
    await router.isReady();
    expect(router.currentRoute.value.path).toBe('/');

    await router.push('/setup');
    expect(router.currentRoute.value.path).toBe('/');

    // Regular member blocked from admin-only management views
    await router.push('/settings/members');
    expect(router.currentRoute.value.path).toBe('/settings');

    // Promote user to admin in store -> allowed into admin routes
    const auth = useAuthStore();
    auth.setUser({
      id: 'u-admin',
      email: 'admin@example.com',
      nickname: '爸爸',
      role: 'admin',
      status: 'active',
    });
    await router.push('/settings/members');
    expect(router.currentRoute.value.path).toBe('/settings/members');
  });
});
