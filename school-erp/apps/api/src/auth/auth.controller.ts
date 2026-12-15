import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { CONFIG, type AppConfig } from '../config.js';
import type { AppRequest, RequestContext } from '../common/context.js';
import { Ctx, Public, UserScope } from '../common/decorators.js';
import { parse, zEmail, zUuid } from '../common/validation.js';
import { SESSION_COOKIE } from './access.guard.js';
import { AuthService } from './auth.service.js';

const LoginSchema = z.object({
  email: zEmail,
  password: z.string().min(1).max(200),
  totp: z.string().regex(/^\d{6}$/).optional(),
});
const PasswordSchema = z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().min(1).max(200) });
const CodeSchema = z.object({ code: z.string().regex(/^\d{6}$/) });
const DisableSchema = z.object({ password: z.string().min(1).max(200), code: z.string().regex(/^\d{6}$/) });

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const input = parse(LoginSchema, body);
    const r = await this.auth.login({ ...input, ip: req.ip ?? null, userAgent: req.get('user-agent') ?? null });
    res.cookie(SESSION_COOKIE, r.token, {
      httpOnly: true,
      secure: this.config.cookieSecure,
      sameSite: 'lax',
      path: '/',
      expires: r.expiresAt,
    });
    return { ok: true, expiresAt: r.expiresAt };
  }

  @UserScope()
  @Post('logout')
  @HttpCode(200)
  async logout(@Ctx() ctx: RequestContext, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(ctx);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @UserScope()
  @Get('me')
  me(@Ctx() ctx: RequestContext) {
    return this.auth.me(ctx);
  }

  @UserScope()
  @Post('password')
  @HttpCode(200)
  async password(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(PasswordSchema, body);
    await this.auth.changePassword(ctx, b.currentPassword, b.newPassword);
    return { ok: true };
  }

  @UserScope()
  @Post('mfa/setup')
  @HttpCode(200)
  mfaSetup(@Ctx() ctx: RequestContext) {
    return this.auth.mfaSetup(ctx);
  }

  @UserScope()
  @Post('mfa/enable')
  @HttpCode(200)
  async mfaEnable(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    await this.auth.mfaEnable(ctx, parse(CodeSchema, body).code);
    return { ok: true };
  }

  @UserScope()
  @Post('mfa/disable')
  @HttpCode(200)
  async mfaDisable(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(DisableSchema, body);
    await this.auth.mfaDisable(ctx, b.password, b.code);
    return { ok: true };
  }

  @UserScope()
  @Get('sessions')
  sessions(@Ctx() ctx: RequestContext) {
    return this.auth.listSessions(ctx);
  }

  @UserScope()
  @Delete('sessions/:id')
  async revoke(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.auth.revokeSession(ctx, parse(zUuid, id));
    return { ok: true };
  }
}
