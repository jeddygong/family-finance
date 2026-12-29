import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import type { AccountView, CurrencyCode, InstitutionPreset } from '@family-finance/shared';
import { TEST_ORIGIN } from './create-test-app';

export interface SessionClient {
  cookieHeader: string | null;
  request: (options: InjectOptions) => Promise<LightMyRequestResponse>;
  get: (url: string, headers?: Record<string, string>) => Promise<LightMyRequestResponse>;
  post: (
    url: string,
    payload?: unknown,
    headers?: Record<string, string>,
  ) => Promise<LightMyRequestResponse>;
  patch: (
    url: string,
    payload?: unknown,
    headers?: Record<string, string>,
  ) => Promise<LightMyRequestResponse>;
  delete: (url: string, headers?: Record<string, string>) => Promise<LightMyRequestResponse>;
}

export function extractSessionCookie(
  response: LightMyRequestResponse,
  cookieName = 'family_finance_session',
): string | null {
  const matched = response.cookies.find((item) => item.name === cookieName);
  if (!matched) return null;
  if (!matched.value) return null;
  return `${matched.name}=${matched.value}`;
}

export function createSessionClient(
  app: FastifyInstance,
  initialCookie: string | null = null,
): SessionClient {
  const client: SessionClient = {
    cookieHeader: initialCookie,

    async request(options: InjectOptions) {
      const method = (options.method ?? 'GET').toString().toUpperCase();
      const headers: Record<string, string> = {};
      if (options.headers) {
        for (const [key, value] of Object.entries(options.headers)) {
          if (value !== undefined) {
            headers[key.toLowerCase()] = Array.isArray(value) ? value.join('; ') : String(value);
          }
        }
      }

      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && !headers.origin && !headers.referer) {
        headers.origin = TEST_ORIGIN;
      }

      if (client.cookieHeader && !headers.cookie) {
        headers.cookie = client.cookieHeader;
      }

      const response = await app.inject({
        ...options,
        headers,
      });

      const cookieRecord = response.cookies.find((item) => item.name === app.env.COOKIE_NAME);
      if (cookieRecord) {
        client.cookieHeader =
          cookieRecord.value && cookieRecord.maxAge !== 0
            ? `${cookieRecord.name}=${cookieRecord.value}`
            : null;
      }

      return response;
    },

    get(url: string, headers?: Record<string, string>) {
      return client.request({ method: 'GET', url, headers });
    },

    post(url: string, payload?: unknown, headers?: Record<string, string>) {
      return client.request({
        method: 'POST',
        url,
        payload: payload as InjectOptions['payload'],
        headers,
      });
    },

    patch(url: string, payload?: unknown, headers?: Record<string, string>) {
      return client.request({
        method: 'PATCH',
        url,
        payload: payload as InjectOptions['payload'],
        headers,
      });
    },

    delete(url: string, headers?: Record<string, string>) {
      return client.request({ method: 'DELETE', url, headers });
    },
  };

  return client;
}

export async function setupAdminAndMember(
  app: FastifyInstance,
  options?: {
    familyName?: string;
    timezone?: string;
    currency?: CurrencyCode;
    institutionPreset?: InstitutionPreset;
    adminEmail?: string;
    adminPassword?: string;
    adminNickname?: string;
    memberEmail?: string;
    memberPassword?: string;
    memberNickname?: string;
  },
) {
  const admin = createSessionClient(app);
  const setupRes = await admin.post('/api/setup', {
    familyName: options?.familyName ?? '陈家账本',
    timezone: options?.timezone ?? 'Asia/Shanghai',
    currency: options?.currency,
    institutionPreset: options?.institutionPreset,
    nickname: options?.adminNickname ?? '爸爸',
    email: options?.adminEmail ?? 'admin@example.com',
    password: options?.adminPassword ?? 'AdminPass123!',
  });
  if (setupRes.statusCode !== 201) {
    throw new Error(`Setup failed: ${setupRes.statusCode} ${setupRes.body}`);
  }
  const setupBody = setupRes.json() as {
    family: { id: string; name: string; timezone: string; currency: CurrencyCode };
    user: { id: string; email: string; nickname: string; role: 'admin'; status: 'active' };
    today: string;
  };

  const inviteRes = await admin.post('/api/family/invites');
  if (inviteRes.statusCode !== 201) {
    throw new Error(`Invite creation failed: ${inviteRes.statusCode} ${inviteRes.body}`);
  }
  const { token: inviteToken } = inviteRes.json() as { id: string; token: string };

  const member = createSessionClient(app);
  const acceptRes = await member.post(`/api/auth/invites/${inviteToken}/accept`, {
    nickname: options?.memberNickname ?? '妈妈',
    email: options?.memberEmail ?? 'member@example.com',
    password: options?.memberPassword ?? 'MemberPass123!',
  });
  if (acceptRes.statusCode !== 201) {
    throw new Error(`Invite accept failed: ${acceptRes.statusCode} ${acceptRes.body}`);
  }
  const memberBody = acceptRes.json() as {
    user: { id: string; email: string; nickname: string; role: 'member'; status: 'active' };
  };

  const categoriesRes = await admin.get('/api/categories');
  const categories = (categoriesRes.json() as {
    items: Array<{
      id: string;
      type: 'expense' | 'income';
      name: string;
      isPreset: boolean;
      disabled: boolean;
      sort: number;
      isUsed: boolean;
    }>;
  }).items;

  const institutionsRes = await admin.get('/api/institutions');
  const institutions = (institutionsRes.json() as {
    items: Array<{
      id: string;
      name: string;
      isPreset: boolean;
      sort: number;
      inUse: boolean;
    }>;
  }).items;

  return {
    admin,
    member,
    family: setupBody.family,
    adminUser: setupBody.user,
    memberUser: memberBody.user,
    today: setupBody.today,
    categories,
    institutions,
  };
}

/** Give each recorder a valid account for the ledger fixtures, including backdated entries. */
export async function setupLedger(
  app: FastifyInstance,
  options?: Parameters<typeof setupAdminAndMember>[1],
) {
  const context = await setupAdminAndMember(app, options);
  const { admin, adminUser, memberUser } = context;
  for (const ownerUserId of [adminUser.id, memberUser.id]) {
    const response = await admin.post('/api/accounts', {
      name: 'Cash', type: 'cash', ownerUserId, openingAmount: '0', openedOn: '2026-04-01',
    });
    if (response.statusCode !== 201) throw new Error(`Account setup failed: ${response.body}`);
  }
  const accounts = (await admin.get('/api/accounts')).json().items as AccountView[];
  return {
    ...context,
    adminAccountId: accounts.find(account => account.ownerUserId === adminUser.id)!.id,
    memberAccountId: accounts.find(account => account.ownerUserId === memberUser.id)!.id,
  };
}
