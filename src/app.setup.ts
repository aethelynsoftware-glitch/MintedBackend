import helmet from 'helmet';
import {
  INestApplication,
  RequestMethod,
  ValidationPipe,
} from '@nestjs/common';

export function configureApplication(app: INestApplication): void {
  app.setGlobalPrefix('api/v1', {
    exclude: [{ path: 'health', method: RequestMethod.GET }],
  });
  app.use(helmet());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
}
