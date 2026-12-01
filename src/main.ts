import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApplication } from './app.setup';
import { validateEnvironment } from './config/env.validation';

async function bootstrap() {
  const environment = validateEnvironment(process.env);
  const app = await NestFactory.create(AppModule, { rawBody: true });
  configureApplication(app, environment);
  await app.listen(environment.PORT);
}

bootstrap().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
