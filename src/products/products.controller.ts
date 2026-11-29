import { Controller, Get, Query } from '@nestjs/common';
import { Public } from '../auth/auth.decorators';
import { ProductsQueryDto } from './dto/products-query.dto';
import { ProductsService } from './products.service';

@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  @Public()
  list(@Query() query: ProductsQueryDto) {
    return this.productsService.list(query);
  }
}
