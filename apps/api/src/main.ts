import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DEV_HOST, parseEnv } from '@ddotmail/config';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const env = parseEnv();
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter());
  app.enableShutdownHooks();
  const host = env.NODE_ENV === 'production' ? '0.0.0.0' : DEV_HOST;
  await app.listen(env.API_PORT, host);
}

bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});
