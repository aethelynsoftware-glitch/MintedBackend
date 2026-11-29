import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  Validate,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

const SORT_OPTIONS = ['price-asc', 'price-desc', 'newest'] as const;
const STYLE_OPTIONS = [
  'Casual',
  'Oversized',
  'Streetwear',
  'Formal minimal',
] as const;

function normalizeStyle({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  const trimmed = value.trim();
  return (
    STYLE_OPTIONS.find(
      (style) => style.toLowerCase() === trimmed.toLowerCase(),
    ) ?? trimmed
  );
}

function splitCommaSeparated({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  return value.split(',').map((item) => item.trim());
}

@ValidatorConstraint({ name: 'priceRange', async: false })
class PriceRangeConstraint implements ValidatorConstraintInterface {
  validate(maxPrice: unknown, args: ValidationArguments): boolean {
    const minPrice = (args.object as { minPrice?: unknown }).minPrice;
    return (
      typeof maxPrice !== 'number' ||
      typeof minPrice !== 'number' ||
      minPrice <= maxPrice
    );
  }

  defaultMessage(): string {
    return 'minPrice must be less than or equal to maxPrice';
  }
}

export class ProductsQueryDto {
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  @MaxLength(120)
  category?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(99_999_999.99)
  minPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(99_999_999.99)
  @Validate(PriceRangeConstraint)
  maxPrice?: number;

  @IsOptional()
  @Transform(splitCommaSeparated)
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @Matches(/^[A-Za-z0-9./-]{1,16}$/, { each: true })
  sizes?: string[];

  @IsOptional()
  @Transform(splitCommaSeparated)
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(60, { each: true })
  colors?: string[];

  @IsOptional()
  @Transform(normalizeStyle)
  @IsString()
  @IsIn(STYLE_OPTIONS)
  style?: (typeof STYLE_OPTIONS)[number];

  @IsOptional()
  @IsIn(SORT_OPTIONS)
  sort: (typeof SORT_OPTIONS)[number] = 'newest';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(48)
  limit = 12;
}
