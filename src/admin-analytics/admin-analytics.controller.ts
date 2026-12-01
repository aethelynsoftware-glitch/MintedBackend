import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { UserRole } from '../../generated/prisma/enums';
import { Roles } from '../auth/auth.decorators';
import { AnalyticsQueryDto } from './analytics-query.dto';
import { AdminAnalyticsService } from './admin-analytics.service';

@Controller('admin/analytics')
@Roles(UserRole.ADMIN)
export class AdminAnalyticsController {
  constructor(private readonly analytics: AdminAnalyticsService) {}
  @Get('dashboard')
  dashboard(
    @Query() query: AnalyticsQueryDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'private, no-store');
    return this.analytics.dashboard(query);
  }
}
