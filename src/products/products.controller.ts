import { Controller, Get, Header, Param, Query, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.guard';
import { OptionalAuth, Public } from '../auth/auth.decorators';
import { ProductIdentifierDto } from './dto/product-identifier.dto';
import { ProductsQueryDto } from './dto/products-query.dto';
import { ProductsService } from './products.service';

@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  @Public()
  @Header('Cache-Control', 'public, max-age=30')
  list(@Query() query: ProductsQueryDto) {
    return this.productsService.list(query);
  }

  @Get(':slugOrId')
  @OptionalAuth()
  detail(
    @Param() params: ProductIdentifierDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.productsService.detail(
      params.slugOrId,
      request.user?.role === 'ADMIN',
    );
  }
}
