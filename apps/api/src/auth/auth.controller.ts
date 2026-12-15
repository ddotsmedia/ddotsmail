import { All, Controller, Inject, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Public } from '../access/access.js';
import { AUTH } from './tokens.js';
import type { Auth } from './auth.js';

/** Forwards /auth/* to Better Auth's fetch-style handler. */
@Public()
@Controller('auth')
export class AuthController {
  constructor(@Inject(AUTH) private readonly auth: Auth) {}

  @All('*')
  async handle(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    const url = new URL(req.url, `${req.protocol}://${req.headers.host ?? 'localhost'}`);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
      else if (v !== undefined) headers.set(k, v);
    }
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && req.body !== undefined;
    const request = new Request(url, {
      method: req.method,
      headers,
      body: hasBody ? JSON.stringify(req.body) : undefined,
    });
    const res = await this.auth.handler(request);
    res.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'set-cookie') return;
      void reply.header(key, value);
    });
    const cookies = res.headers.getSetCookie();
    if (cookies.length) void reply.header('set-cookie', cookies);
    void reply.status(res.status).send(Buffer.from(await res.arrayBuffer()));
  }
}
