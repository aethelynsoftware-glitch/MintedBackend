import { Body, Controller, Get, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { UserRole } from '../../generated/prisma/enums';
import { Public, Roles } from '../auth/auth.decorators';
import { StoreSettingsService } from './store-settings.service';
import { UpdateSettingsDto, ResetDemoDto } from './update-settings.dto';

@Controller()
export class StoreSettingsController {
  constructor(private readonly settings: StoreSettingsService) {}
  @Get('settings')
  @Public()
  publicSettings(@Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    return this.settings.get();
  }
  @Get('admin/settings')
  @Roles(UserRole.ADMIN)
  adminSettings(@Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'private, no-store');
    return this.settings.get();
  }
  @Put('admin/settings')
  @Roles(UserRole.ADMIN)
  update(
    @Body() dto: UpdateSettingsDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'private, no-store');
    return this.settings.update(dto);
  }
  @Post('admin/demo/reset')
  @Roles(UserRole.ADMIN)
  reset(
    @Body() dto: ResetDemoDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    void dto;
    response.setHeader('Cache-Control', 'private, no-store');
    return this.settings.resetDemo();
  }
}
