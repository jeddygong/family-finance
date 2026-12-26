import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@family-finance/shared';
import {
  ApiError,
  apiRequest,
  mapFieldErrors,
  setUnauthorizedHandler,
} from '../src/api/client';

describe('api client', () => {
  afterEach(() => {
    setUnauthorizedHandler(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('sends credentials: include and JSON content-type for object payloads', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const data = await apiRequest<{ ok: boolean }>('/api/test', {
      method: 'POST',
      body: { amount: '12.50' },
    });

    expect(data).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/test',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({ amount: '12.50' }),
        headers: expect.objectContaining({
          Accept: 'application/json',
          'Content-Type': 'application/json',
        }),
      }),
    );
  });

  it('parses structured ApiError with fieldErrors and triggers unauthorized handler on 401', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            code: 'UNAUTHORIZED',
            message: '请先登录',
          }),
          {
            status: 401,
            headers: { 'content-type': 'application/json' },
          },
        ),
      ),
    );

    await expect(apiRequest('/api/family')).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
      message: '请先登录',
    });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    // Suppressed 401 does not invoke global redirect handler
    await expect(
      apiRequest('/api/transactions', {
        method: 'POST',
        body: {},
        suppressUnauthorizedHandler: true,
      }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('maps network failure to MESSAGES.networkSaveFailed and maps fieldErrors cleanly', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    await expect(apiRequest('/api/transactions', { method: 'POST', body: {} })).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
      message: MESSAGES.networkSaveFailed,
    });

    expect(
      mapFieldErrors([
        { field: 'amount', message: '请输入金额' },
        { field: 'amount', message: '第二条忽略' },
        { field: 'note', message: '备注过长' },
      ]),
    ).toEqual({
      amount: '请输入金额',
      note: '备注过长',
    });
  });
});
