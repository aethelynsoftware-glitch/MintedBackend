import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { UserRole } from '../../generated/prisma/enums';
import { Roles } from '../auth/auth.decorators';
import { AdminOrdersQueryDto, UpdateOrderStatusDto } from './admin-orders.dto';
import { AdminOrdersService } from './admin-orders.service';

@Controller('admin/orders')
@Roles(UserRole.ADMIN)
export class AdminOrdersController {
  constructor(private readonly service: AdminOrdersService) {}
  @Get()
  list(
    @Query() query: AdminOrdersQueryDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'private, no-store');
    return this.service.list(query);
  }
  @Patch(':id/status')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOrderStatusDto,
  ) {
    return this.service.updateStatus(id, dto);
  }
}
