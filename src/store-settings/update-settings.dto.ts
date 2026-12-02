import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

function amount({ value }: { value: unknown }): unknown {
  return typeof value === 'number' && Number.isFinite(value)
    ? String(value)
    : value;
}
export class UpdateSettingsDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Matches(/\S/)
  storeName?: string;
  @IsOptional() @IsIn(['USD']) currency?: 'USD';
  @IsOptional()
  @Transform(amount)
  @IsString()
  @Matches(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/)
  freeShippingThreshold?: string;
  @IsOptional()
  @Transform(amount)
  @IsString()
  @Matches(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/)
  standardShippingRate?: string;
  @IsOptional() @IsEmail() @MaxLength(320) supportEmail?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) bannerMessage?: string | null;
  @IsOptional() @IsBoolean() enableDiscounts?: boolean;
}

export class ResetDemoDto {
  @IsIn(['RESET_DEMO']) confirm!: 'RESET_DEMO';
}
