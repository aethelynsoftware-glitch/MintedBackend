import {
  Controller,
  Get,
  Header,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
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
    @Res({ passthrough: true }) response: Response,
  ) {
    const hasSessionCredentials =
      typeof request.cookies?.['minted_access'] === 'string' ||
      typeof request.cookies?.['minted_refresh'] === 'string' ||
      typeof request.header('authorization') === 'string';

    if (hasSessionCredentials) {
      response.setHeader('Cache-Control', 'private, no-store');
      response.setHeader(
        'Vary',
        request.header('authorization') ? 'Cookie, Authorization' : 'Cookie',
      );
    } else {
      response.setHeader('Cache-Control', 'public, max-age=30');
      response.removeHeader('Vary');
    }

    return this.productsService.detail(
      params.slugOrId,
      request.user?.role === 'ADMIN',
    );
  }
}
