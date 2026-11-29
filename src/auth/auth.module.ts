import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { validateEnvironment } from '../config/env.validation';
import { PrismaModule } from '../database/prisma.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthGuard } from './auth.guard';
import { CsrfGuard } from './csrf.guard';
import { CsrfService } from './csrf.service';

@Module({
  imports: [
    PrismaModule,
    JwtModule.registerAsync({
      useFactory: () => {
        const environment = validateEnvironment(process.env);
        return {
          secret: environment.JWT_SECRET,
          signOptions: { expiresIn: '15m', algorithm: 'HS256' },
          verifyOptions: { algorithms: ['HS256'] },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, AuthGuard, CsrfGuard, CsrfService],
  exports: [AuthService],
})
export class AuthModule {}
