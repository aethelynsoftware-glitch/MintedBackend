import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { validateEnvironment } from '../config/env.validation';
import { CartModule } from '../cart/cart.module';
import { PrismaModule } from '../database/prisma.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './auth.guard';
import { CsrfGuard } from './csrf.guard';
import { CsrfService } from './csrf.service';
import { RolesGuard } from './roles.guard';

@Module({
  imports: [
    PrismaModule,
    CartModule,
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
  providers: [
    AuthService,
    JwtAuthGuard,
    RolesGuard,
    CsrfGuard,
    CsrfService,
    { provide: APP_GUARD, useExisting: JwtAuthGuard },
    { provide: APP_GUARD, useExisting: RolesGuard },
    { provide: APP_GUARD, useExisting: CsrfGuard },
  ],
  exports: [AuthService, CsrfGuard, CsrfService],
})
export class AuthModule {}
