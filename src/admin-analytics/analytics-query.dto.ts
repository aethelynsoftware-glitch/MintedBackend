import { IsIn, IsOptional, IsString, Matches } from 'class-validator';

export class AnalyticsQueryDto {
  @IsOptional() @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @IsOptional() @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
  @IsOptional() @IsIn(['day', 'week']) group: 'day' | 'week' = 'day';
}
