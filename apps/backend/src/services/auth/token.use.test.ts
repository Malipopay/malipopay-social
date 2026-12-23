import 'reflect-metadata';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ValidationPipe } from '@nestjs/common';

// native module, not needed here
vi.mock('bcrypt', () => ({ hashSync: () => 'hash', compareSync: () => true }));

import { AuthService as Tokens } from '@gitroom/helpers/auth/auth.service';
import { AddTeamMemberDto } from '@gitroom/nestjs-libraries/dtos/settings/add.team.member.dto';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';

const extra = { id: 'victim', activated: true, isSuperAdmin: true, expires: '2999-01-01 00:00:00', aud: 'session' };

async function invite() {
  const body = await new ValidationPipe({ transform: true }).transform(
    { role: 'USER', sendEmail: false, email: 'a@example.com', ...extra },
    { type: 'body', metatype: AddTeamMemberDto }
  );
  const service = Object.create(OrganizationService.prototype) as OrganizationService;
  const { url } = await service.inviteTeamMember('org-1', body);
  return url.split('?org=')[1];
}

const signIn = async (token: string) => {
  const orgs = { getOrgsByUserId: async () => [{ id: 'org-1', apiKey: 'k', users: [{ disabled: false }] }] };
  const req: any = { headers: { auth: token }, cookies: {} };
  const next = vi.fn();
  await new AuthMiddleware(orgs as any, {} as any).use(req, {} as any, next);
  expect(next).toHaveBeenCalledOnce();
  return req.user;
};

describe('a token works only for the use it was signed for', () => {
  beforeAll(() => {
    process.env.JWT_SECRET = 'local-test-only';
    process.env.FRONTEND_URL = 'https://social.example.com';
  });

  it('an invite carries only its own fields', async () => {
    const claims = Tokens.verifyJWT(await invite()) as any;
    expect(Object.keys(claims).sort()).toEqual(['email', 'iat', 'id', 'orgId', 'role', 'timeLimit']);
    expect(claims.id).not.toBe('victim');
  });

  it('an invite is refused as a sign-in', async () => {
    await expect(signIn(await invite())).rejects.toThrow();
  });

  it('any other signed value is refused as a sign-in, even with the right fields', async () => {
    const { aud, ...claims } = extra;
    await expect(signIn(Tokens.signJWT(claims))).rejects.toThrow();
    await expect(signIn(Tokens.signFor('password-reset', claims))).rejects.toThrow();
  });

  it('a real sign-in still works, and its user can be signed again', async () => {
    const user = await signIn(Tokens.signFor('session', { id: 'u1', activated: true }));
    expect(user.id).toBe('u1');
    expect((await signIn(Tokens.signFor('session', user))).id).toBe('u1');
  });

  it('password reset takes only a reset token', () => {
    const updatePassword = vi.fn(() => 'saved');
    const auth = Object.create(AuthService.prototype);
    auth._userService = { updatePassword };
    const claims = { id: 'u1', expires: '2999-01-01 00:00:00' };
    const send = (token: string) => auth.forgotReturn({ token, password: 'x', repeatPassword: 'x' });
    expect(() => send(Tokens.signJWT(claims))).toThrow();
    expect(() => send(Tokens.signFor('session', claims))).toThrow();
    expect(updatePassword).not.toHaveBeenCalled();
    expect(send(Tokens.signFor('password-reset', claims))).toBe('saved');
  });
});
