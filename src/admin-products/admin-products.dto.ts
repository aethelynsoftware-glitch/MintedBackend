import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsObject,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class SpecificationsDto {
  @IsOptional() @IsString() @MaxLength(2000) materials?: string;
  @IsOptional() @IsString() @MaxLength(2000) care?: string;
  @IsOptional() @IsString() @MaxLength(2000) shipping?: string;
}
export class VariantDto {
  @IsString() @MinLength(1) @MaxLength(64) sku!: string;
  @IsString() @Matches(/^[A-Za-z0-9./-]{1,16}$/) size!: string;
  @IsString() @MinLength(1) @MaxLength(60) colorName!: string;
  @IsString() @Matches(/^#[0-9a-fA-F]{6}$/) colorHex!: string;
  @IsInt() @Min(0) @Max(2147483647) stockQuantity!: number;
}
export class ImageDto {
  @IsString() @Matches(/^https?:\/\/[^\s]+$/) @MaxLength(2048) url!: string;
  @IsOptional() @IsString() @MaxLength(255) altText?: string;
  @IsInt() @Min(0) @Max(1000) displayOrder!: number;
  @IsBoolean() isHover!: boolean;
}
export class CreateProductDto {
  @IsUUID() categoryId!: string;
  @IsString() @MinLength(1) @MaxLength(64) sku!: string;
  @IsString() @MinLength(1) @MaxLength(160) name!: string;
  @IsString()
  @MaxLength(180)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  slug!: string;
  @IsString() @MinLength(1) @MaxLength(10000) description!: string;
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => SpecificationsDto)
  specifications?: SpecificationsDto;
  @IsString() @Matches(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/) price!: string;
  @IsOptional()
  @IsString()
  @Matches(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/)
  compareAtPrice?: string | null;
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'Nuevo'
      ? 'NUEVO'
      : value === 'Bestseller'
        ? 'BESTSELLER'
        : value === 'Limited'
          ? 'LIMITED'
          : value,
  )
  @IsIn(['NUEVO', 'BESTSELLER', 'LIMITED'])
  badge?: 'NUEVO' | 'BESTSELLER' | 'LIMITED' | null;
  @IsOptional() @IsIn(['ACTIVE', 'DRAFT', 'ARCHIVED']) status?:
    'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  @IsOptional() @IsString() @MaxLength(80) style?: string | null;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => VariantDto)
  variants!: VariantDto[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ImageDto)
  images?: ImageDto[];
}
export class UpdateProductDto {
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(64) sku?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(160) name?: string;
  @IsOptional()
  @IsString()
  @MaxLength(180)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  slug?: string;
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(10000)
  description?: string;
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => SpecificationsDto)
  specifications?: SpecificationsDto;
  @IsOptional()
  @IsString()
  @Matches(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/)
  price?: string;
  @IsOptional()
  @IsString()
  @Matches(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/)
  compareAtPrice?: string | null;
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'Nuevo'
      ? 'NUEVO'
      : value === 'Bestseller'
        ? 'BESTSELLER'
        : value === 'Limited'
          ? 'LIMITED'
          : value,
  )
  @IsIn(['NUEVO', 'BESTSELLER', 'LIMITED'])
  badge?: 'NUEVO' | 'BESTSELLER' | 'LIMITED' | null;
  @IsOptional() @IsIn(['ACTIVE', 'DRAFT', 'ARCHIVED']) status?:
    'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  @IsOptional() @IsString() @MaxLength(80) style?: string | null;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ImageDto)
  images?: ImageDto[];
}
export class StockDto {
  @IsInt() @Min(0) @Max(2147483647) stockQuantity!: number;
}
export class AdminListDto {
  @IsOptional() @IsUUID() categoryId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  @Matches(/^[\p{L}\p{N} ._-]+$/u)
  search?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
  @IsOptional() @IsIn(['ACTIVE', 'DRAFT', 'ARCHIVED']) status?:
    'ACTIVE' | 'DRAFT' | 'ARCHIVED';
}
export class InventoryListDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
}
