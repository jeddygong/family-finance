import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { INSTITUTION_PRESETS, MESSAGES, PRESET_CATEGORIES, PRESET_INSTITUTIONS } from '@family-finance/shared';
import { createTestApp, TEST_ORIGIN } from './helpers/create-test-app';
import { createSessionClient, setupAdminAndMember, setupLedger } from './helpers/api-client';

describe('auth & family modules', () => {
  const apps: FastifyInstance[] = [];

  async function makeApp(nowRef?: { current: Date }) {
    const app = await createTestApp({
      now: nowRef ? () => nowRef.current : () => new Date('2026-05-10T04:00:00.000Z'),
    });
    apps.push(app);
    return app;
  }

  afterEach(async () => {
    while (apps.length > 0) {
      const app = apps.pop();
      if (app) await app.close();
    }
  });

  it('TF1: initializes single family with 14 preset categories and 3 preset institutions, then blocks re-setup', async () => {
    const app = await makeApp();
    const guest = createSessionClient(app);

    const beforeBoot = await guest.get('/api/bootstrap');
    expect(beforeBoot.statusCode).toBe(200);
    expect(beforeBoot.json()).toMatchObject({
      initialized: false,
      user: null,
      family: null,
      today: '2026-05-10',
    });

    const missingNameSetup = await guest.post('/api/setup', {
      timezone: 'Asia/Shanghai',
      nickname: '家长',
      email: 'Admin@Example.com',
      password: 'Password123!',
    });
    expect(missingNameSetup.statusCode).toBe(400);
    expect(missingNameSetup.json().fieldErrors).toContainEqual({
      field: 'familyName',
      message: '家庭名称需为 1–20 个字',
    });

    const setupRes = await guest.post('/api/setup', {
      familyName: '温暖小家',
      timezone: 'Asia/Shanghai',
      nickname: '家长',
      email: 'Admin@Example.com',
      password: 'Password123!',
    });
    expect(setupRes.statusCode).toBe(201);
    expect(guest.cookieHeader).toBeTruthy();

    const setupBody = setupRes.json();
    expect(setupBody.family).toMatchObject({ name: '温暖小家', timezone: 'Asia/Shanghai', currency: 'CNY' });
    expect(setupBody.preferences.gainColor).toBe('red-up');
    expect(setupBody.user).toMatchObject({
      email: 'admin@example.com',
      nickname: '家长',
      role: 'admin',
      status: 'active',
    });

    const categoriesRes = await guest.get('/api/categories');
    expect(categoriesRes.statusCode).toBe(200);
    expect(categoriesRes.json().items).toHaveLength(PRESET_CATEGORIES.length);

    const institutionsRes = await guest.get('/api/institutions');
    expect(institutionsRes.statusCode).toBe(200);
    expect(institutionsRes.json().items).toHaveLength(PRESET_INSTITUTIONS.length);

    const logoutRes = await guest.post('/api/auth/logout');
    expect(logoutRes.statusCode).toBe(200);
    expect(guest.cookieHeader).toBeNull();

    const afterLogoutBoot = await guest.get('/api/bootstrap');
    expect(afterLogoutBoot.json()).toMatchObject({
      initialized: true,
      user: null,
      family: null,
    });

    const secondSetup = await guest.post('/api/setup', {
      familyName: '第二个家',
      timezone: 'Asia/Shanghai',
      nickname: '另一个人',
      email: 'other@example.com',
      password: 'Password123!',
    });
    expect(secondSetup.statusCode).toBe(409);
    expect(secondSetup.json().code).toBe('VERSION_CONFLICT');
  });

  it('sets the currency and institution preset independently at setup only', async () => {
    const admin = createSessionClient(await makeApp());
    const setup = {
      familyName: 'Home',
      nickname: 'Alex',
      email: 'alex@example.com',
      password: 'Password123!',
      timezone: 'America/New_York',
      currency: 'EUR',
      institutionPreset: 'US',
    };
    expect((await admin.post('/api/setup', { ...setup, currency: 'XXX' })).statusCode).toBe(400);
    expect((await admin.post('/api/setup', { ...setup, institutionPreset: 'unknown' })).statusCode).toBe(400);
    const result = await admin.post('/api/setup', setup);
    expect(result.statusCode).toBe(201);
    expect(result.json().family.currency).toBe('EUR');
    const institutions = (await admin.get('/api/institutions')).json().items;
    expect(institutions.map((item: { name: string }) => item.name)).toEqual(
      INSTITUTION_PRESETS.US.map((item) => item.name),
    );
    expect((await admin.patch('/api/family', { name: 'Other', currency: 'USD' })).statusCode).toBe(400);
    const renamed = await admin.patch('/api/family', { name: 'New Home' });
    expect(renamed.json().family).toMatchObject({ name: 'New Home', currency: 'EUR' });
    expect((await admin.get('/api/bootstrap')).json().family.currency).toBe('EUR');
    expect((await admin.get('/api/family')).json().family.currency).toBe('EUR');
  });

  it('saves gain colors per member without overwriting their recent choices', async () => {
    const app = await makeApp();
    const { admin, member, institutions, memberAccountId } = await setupLedger(app);
    const route = '/api/me/preferences';
    const choice = { gainColor: 'green-up' };
    expect((await createSessionClient(app).patch(route, choice)).statusCode).toBe(401);
    expect((await member.patch(route, { gainColor: 'other' })).statusCode).toBe(400);
    const institutionId = institutions[0]!.id;
    await member.post('/api/holdings', {
      name: 'Cash', institutionId, funding: 'historical', defaultAccountId: memberAccountId, initialAmount: '5',
    });
    const saved = await member.patch(route, choice);
    expect(saved.json().preferences).toMatchObject({ ...choice, lastInstitutionId: institutionId });
    expect((await member.get('/api/bootstrap')).json().preferences.gainColor).toBe('green-up');
    expect((await admin.get('/api/family')).json().preferences.gainColor).toBe('red-up');
    await member.post('/api/auth/logout');
    const login = await member.post('/api/auth/login', {
      email: 'member@example.com',
      password: 'MemberPass123!',
    });
    expect(login.json().preferences).toMatchObject(choice);
  });

  it('TF2: invite link is single-use, valid for 7 days, revocable, and creates member role', async () => {
    const nowRef = { current: new Date('2026-05-10T04:00:00.000Z') };
    const app = await makeApp(nowRef);
    const admin = createSessionClient(app);

    await admin.post('/api/setup', {
      familyName: '陈家',
      timezone: 'Asia/Shanghai',
      nickname: '爸爸',
      email: 'dad@example.com',
      password: 'Password123!',
    });

    const createInvite = await admin.post('/api/family/invites');
    expect(createInvite.statusCode).toBe(201);
    const { id: inviteId, token } = createInvite.json();
    expect(token).toBeTruthy();

    const listInvites = await admin.get('/api/family/invites');
    expect(listInvites.json().items).toHaveLength(1);
    expect(listInvites.json().items[0].id).toBe(inviteId);
    expect(listInvites.json().items[0].token).toBeUndefined();

    const guest = createSessionClient(app);
    const checkValid = await guest.get(`/api/auth/invites/${token}`);
    expect(checkValid.statusCode).toBe(200);
    expect(checkValid.json()).toMatchObject({ valid: true, familyName: '陈家' });

    // Duplicate nickname rejected without burning invite token
    const dupNickname = await guest.post(`/api/auth/invites/${token}/accept`, {
      nickname: '爸爸',
      email: 'mom@example.com',
      password: 'Password123!',
    });
    expect(dupNickname.statusCode).toBe(400);

    const accepted = await guest.post(`/api/auth/invites/${token}/accept`, {
      nickname: '妈妈',
      email: 'Mom@Example.com',
      password: 'Password123!',
    });
    expect(accepted.statusCode).toBe(201);
    expect(accepted.json().user).toMatchObject({
      email: 'mom@example.com',
      nickname: '妈妈',
      role: 'member',
      status: 'active',
    });

    // Second GET and second POST fail with MESSAGES.inviteInvalid
    const checkReused = await createSessionClient(app).get(`/api/auth/invites/${token}`);
    expect(checkReused.statusCode).toBe(404);
    expect(checkReused.json().message).toBe(MESSAGES.inviteInvalid);

    const acceptReused = await createSessionClient(app).post(`/api/auth/invites/${token}/accept`, {
      nickname: '妹妹',
      email: 'sis@example.com',
      password: 'Password123!',
    });
    expect(acceptReused.statusCode).toBe(404);
    expect(acceptReused.json().message).toBe(MESSAGES.inviteInvalid);

    // Revoking an unused invite invalidates it
    const invite2 = await admin.post('/api/family/invites');
    const revokeRes = await admin.delete(`/api/family/invites/${invite2.json().id}`);
    expect(revokeRes.statusCode).toBe(200);

    const checkRevoked = await createSessionClient(app).get(
      `/api/auth/invites/${invite2.json().token}`,
    );
    expect(checkRevoked.statusCode).toBe(404);
    expect(checkRevoked.json().message).toBe(MESSAGES.inviteInvalid);

    // Expired invite (> 7 days) is rejected
    const invite3 = await admin.post('/api/family/invites');
    nowRef.current = new Date(nowRef.current.getTime() + 7 * 24 * 60 * 60 * 1000 + 1000);
    const checkExpired = await createSessionClient(app).get(
      `/api/auth/invites/${invite3.json().token}`,
    );
    expect(checkExpired.statusCode).toBe(404);
    expect(checkExpired.json().message).toBe(MESSAGES.inviteInvalid);
  });

  it('TF4: per-member default preferences remain isolated across family members', async () => {
    const app = await makeApp();
    const { admin, member, categories, adminAccountId, memberAccountId } = await setupLedger(app);

    const transport = categories.find((c) => c.type === 'expense' && c.name === '交通')!;
    const salary = categories.find((c) => c.type === 'income' && c.name === '工资')!;

    const createTx = await admin.post('/api/transactions', {
      accountId: adminAccountId,
      type: 'expense',
      amount: '15.00',
      categoryId: transport.id,
      date: '2026-05-10',
    });
    expect(createTx.statusCode).toBe(201);

    const adminFamily = await admin.get('/api/family');
    expect(adminFamily.json().preferences.lastExpenseCategoryId).toBe(transport.id);

    const memberFamily = await member.get('/api/family');
    expect(memberFamily.json().preferences.lastExpenseCategoryId).toBeNull();

    // Member records income; does not overwrite admin preferences
    await member.post('/api/transactions', {
      accountId: memberAccountId,
      type: 'income',
      amount: '500.00',
      categoryId: salary.id,
      date: '2026-05-10',
    });

    const memberFamilyAfter = await member.get('/api/family');
    expect(memberFamilyAfter.json().preferences.lastIncomeCategoryId).toBe(salary.id);
    expect(memberFamilyAfter.json().preferences.lastExpenseCategoryId).toBeNull();

    const adminFamilyAfter = await admin.get('/api/family');
    expect(adminFamilyAfter.json().preferences.lastIncomeCategoryId).toBeNull();
    expect(adminFamilyAfter.json().preferences.lastExpenseCategoryId).toBe(transport.id);
  });

  it('TF9: password reset revokes all sessions, self password change revokes other devices, and member removal preserves records', async () => {
    const app = await makeApp();
    const { admin, member, memberUser, categories, memberAccountId } = await setupLedger(app);
    const food = categories.find((c) => c.type === 'expense' && c.name === '餐饮')!;

    // Member logs in on a second device and records a transaction
    const memberDevice2 = createSessionClient(app);
    const login2 = await memberDevice2.post('/api/auth/login', {
      email: 'member@example.com',
      password: 'MemberPass123!',
    });
    expect(login2.statusCode).toBe(200);

    const memberTx = await member.post('/api/transactions', {
      accountId: memberAccountId,
      type: 'expense',
      amount: '35.50',
      categoryId: food.id,
      date: '2026-05-10',
      note: '买菜',
    });
    expect(memberTx.statusCode).toBe(201);

    // Self password change on device 1 keeps device 1 alive but logs out device 2
    const changePw = await member.post('/api/me/password', {
      currentPassword: 'MemberPass123!',
      newPassword: 'NewMemberPass456!',
    });
    expect(changePw.statusCode).toBe(200);

    expect((await member.get('/api/family')).statusCode).toBe(200);
    expect((await memberDevice2.get('/api/family')).statusCode).toBe(401);

    // Admin generates password reset link for member
    const resetLinkRes = await admin.post(
      `/api/family/members/${memberUser.id}/reset-password-link`,
    );
    expect(resetLinkRes.statusCode).toBe(201);
    const { token: resetToken } = resetLinkRes.json();

    const verifyReset = await createSessionClient(app).get(
      `/api/auth/password-resets/${resetToken}`,
    );
    expect(verifyReset.statusCode).toBe(200);
    expect(verifyReset.json()).toMatchObject({ valid: true, nickname: '妈妈' });

    // Confirm reset invalidates member's remaining active session on device 1
    const confirmReset = await createSessionClient(app).post(
      `/api/auth/password-resets/${resetToken}/confirm`,
      { password: 'ResetFinalPass789!' },
    );
    expect(confirmReset.statusCode).toBe(200);

    // Old device 1 session is now dead
    expect((await member.get('/api/family')).statusCode).toBe(401);

    // Reset token cannot be reused
    expect(
      (await createSessionClient(app).get(`/api/auth/password-resets/${resetToken}`)).statusCode,
    ).toBe(404);

    // Member logs back in with reset password
    const relogin = await member.post('/api/auth/login', {
      email: 'member@example.com',
      password: 'ResetFinalPass789!',
    });
    expect(relogin.statusCode).toBe(200);

    // Admin creates a fresh reset link, then removes member
    const pendingReset = await admin.post(
      `/api/family/members/${memberUser.id}/reset-password-link`,
    );
    const removeRes = await admin.delete(`/api/family/members/${memberUser.id}`);
    expect(removeRes.statusCode).toBe(200);
    expect(removeRes.json().member.status).toBe('removed');

    // Member's active session is immediately destroyed
    expect((await member.get('/api/family')).statusCode).toBe(401);
    // Pending reset link is also revoked
    expect(
      (
        await createSessionClient(app).get(
          `/api/auth/password-resets/${pendingReset.json().token}`,
        )
      ).statusCode,
    ).toBe(404);
    // Removed member cannot log in (unified 401 message)
    const removedLogin = await createSessionClient(app).post('/api/auth/login', {
      email: 'member@example.com',
      password: 'ResetFinalPass789!',
    });
    expect(removedLogin.statusCode).toBe(401);
    expect(removedLogin.json().message).toBe(MESSAGES.invalidCredentials);

    // Historical transaction & day totals remain intact and marked removed
    const dayRes = await admin.get('/api/transactions/day?date=2026-05-10');
    expect(dayRes.statusCode).toBe(200);
    expect(dayRes.json().totals.expense).toBe(3550);
    expect(dayRes.json().items).toHaveLength(1);
    expect(dayRes.json().items[0]).toMatchObject({
      createdByNickname: '妈妈',
      createdByStatus: 'removed',
      amountCents: 3550,
    });
  });

  it('locks login after 5 consecutive failures for 15 minutes across IP and email dimensions, and enforces CSRF & last-admin protection', async () => {
    const nowRef = { current: new Date('2026-05-10T04:00:00.000Z') };
    const app = await makeApp(nowRef);
    const { admin, member, adminUser, memberUser } = await setupAdminAndMember(app);

    // CSRF guard blocks missing Origin/Referer and cross-site Origin
    const noOriginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
    });
    expect(noOriginRes.statusCode).toBe(403);

    const evilOriginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { origin: 'https://evil.example.com' },
    });
    expect(evilOriginRes.statusCode).toBe(403);

    // Last admin cannot be demoted or removed
    const demoteLastAdmin = await admin.patch(`/api/family/members/${adminUser.id}/role`, {
      role: 'member',
    });
    expect(demoteLastAdmin.statusCode).toBe(400);

    const removeLastAdmin = await admin.delete(`/api/family/members/${adminUser.id}`);
    expect(removeLastAdmin.statusCode).toBe(400);

    // Non-admin cannot access admin endpoints
    expect((await member.patch('/api/family', { name: '非法修改' })).statusCode).toBe(403);

    // Promote member to admin -> now original admin can be demoted
    const promoteRes = await admin.patch(`/api/family/members/${memberUser.id}/role`, {
      role: 'admin',
    });
    expect(promoteRes.statusCode).toBe(200);
    expect(promoteRes.json().member.role).toBe('admin');

    const demoteNowOk = await member.patch(`/api/family/members/${adminUser.id}/role`, {
      role: 'member',
    });
    expect(demoteNowOk.statusCode).toBe(200);

    // Profile nickname update & family timezone update
    const renameProfile = await admin.patch('/api/me/profile', { nickname: '大爸' });
    expect(renameProfile.statusCode).toBe(200);
    expect(renameProfile.json().user.nickname).toBe('大爸');

    const updateFamilyRes = await member.patch('/api/family', {
      name: '幸福小家',
      timezone: 'Asia/Tokyo',
    });
    expect(updateFamilyRes.statusCode).toBe(200);
    expect(updateFamilyRes.json().family).toMatchObject({
      name: '幸福小家',
      timezone: 'Asia/Tokyo',
    });

    // Login brute-force protection: 4 failures -> 401, 5th failure -> 429 & locked 15 min
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const failRes = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: TEST_ORIGIN },
        remoteAddress: '10.0.0.88',
        payload: { email: 'admin@example.com', password: 'WrongPassword!' },
      });
      expect(failRes.statusCode).toBe(401);
      expect(failRes.json().message).toBe(MESSAGES.invalidCredentials);
    }

    const fifthFail = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: TEST_ORIGIN },
      remoteAddress: '10.0.0.88',
      payload: { email: 'admin@example.com', password: 'WrongPassword!' },
    });
    expect(fifthFail.statusCode).toBe(429);
    expect(fifthFail.json().message).toBe(MESSAGES.loginRateLimited);

    // Even with correct password from a DIFFERENT IP, email dimension is still locked
    const emailLocked = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: TEST_ORIGIN },
      remoteAddress: '10.0.0.99',
      payload: { email: 'admin@example.com', password: 'AdminPass123!' },
    });
    expect(emailLocked.statusCode).toBe(429);

    // Even with a DIFFERENT email from the SAME IP, IP dimension is still locked
    const ipLocked = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: TEST_ORIGIN },
      remoteAddress: '10.0.0.88',
      payload: { email: 'member@example.com', password: 'MemberPass123!' },
    });
    expect(ipLocked.statusCode).toBe(429);

    // Advance 15 minutes + 1s -> unlocked and succeeds
    nowRef.current = new Date(nowRef.current.getTime() + 15 * 60 * 1000 + 1000);
    const unlockedLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: TEST_ORIGIN },
      remoteAddress: '10.0.0.88',
      payload: { email: 'admin@example.com', password: 'AdminPass123!' },
    });
    expect(unlockedLogin.statusCode).toBe(200);
  });
});
