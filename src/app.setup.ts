import helmet from 'helmet';
import {
  INestApplication,
  RequestMethod,
  ValidationPipe,
} from '@nestjs/common';
import cookieParser from 'cookie-parser';
import type { Express } from 'express';
import { AppEnvironment } from './config/env.validation';

export function configureApplication(
  app: INestApplication,
  environment: AppEnvironment,
): void {
  app.setGlobalPrefix('api/v1', {
    exclude: [{ path: 'health', method: RequestMethod.GET }],
  });
  app.use(helmet());
  app.use(cookieParser());
  const expressApp = app.getHttpAdapter().getInstance() as Express;
  expressApp.set('trust proxy', environment.TRUST_PROXY_HOPS);
  app.enableCors({
    origin: environment.CORS_ORIGIN,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'X-CSRF-Token',
      'Idempotency-Key',
      'X-Order-Access-Token',
    ],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
}
