import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApplication } from './app.setup';
import { validateEnvironment } from './config/env.validation';
import {
  createStagingGate,
  validateStagingSettings,
} from './staging/staging-gate';

async function bootstrap(): Promise<void> {
  const secret = validateStagingSettings(process.env);
  const environment = validateEnvironment(process.env);
  const app = await NestFactory.create(AppModule, {
    rawBody: true,
    logger: false,
    abortOnError: false,
  });
  app.use(createStagingGate(secret));
  configureApplication(app, environment);
  await app.listen(environment.PORT);
}

bootstrap().catch(() => {
  // Configuration or provider errors can include sensitive values; do not log them.
  process.stderr.write('Staging startup failed.\n');
  process.exitCode = 1;
});
