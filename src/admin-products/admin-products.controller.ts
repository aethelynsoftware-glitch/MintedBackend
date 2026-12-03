import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { Roles } from '../auth/auth.decorators';
import { UserRole } from '../../generated/prisma/enums';
import { AdminProductsService } from './admin-products.service';
import {
  AdminListDto,
  CreateProductDto,
  InventoryListDto,
  StockDto,
  UpdateProductDto,
  VariantDto,
} from './admin-products.dto';

@Controller('admin')
@Roles(UserRole.ADMIN)
export class AdminProductsController {
  constructor(private readonly products: AdminProductsService) {}
  @Get('products')
  list(
    @Query() query: AdminListDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'private, no-store');
    return this.products.list(query);
  }
  @Get('products/categories')
  @Header('Cache-Control', 'private, no-store')
  categories() {
    return this.products.listCategories();
  }
  @Get('products/:id')
  @Header('Cache-Control', 'private, no-store')
  product(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.get(id);
  }
  @Get('inventory/low-stock')
  lowStock(
    @Query() query: InventoryListDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'private, no-store');
    return this.products.lowStock(query);
  }
  @Post('products')
  create(@Body() body: CreateProductDto) {
    return this.products.create(body);
  }
  @Put('products/:id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateProductDto,
  ) {
    return this.products.update(id, body);
  }
  @Delete('products/:id')
  archive(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.archive(id);
  }
  @Post('products/:id/variants')
  addVariant(@Param('id', ParseUUIDPipe) id: string, @Body() body: VariantDto) {
    return this.products.addVariant(id, body);
  }
  @Put('products/:id/variants/:variantId')
  updateVariant(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() body: VariantDto,
  ) {
    return this.products.updateVariant(id, variantId, body);
  }

  @Put('products/:id/variants/:variantId/stock')
  setStock(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() body: StockDto,
  ) {
    return this.products.setStock(id, variantId, body);
  }
}
