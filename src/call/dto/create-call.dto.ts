import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateCallDto {
  // শুধু বাংলাদেশি মোবাইল নম্বর: অন্য নম্বরে কল গিয়ে বিল ওঠা ঠেকাতে
  @ApiProperty({
    description: 'Bangladeshi mobile number to dial',
    example: '01712345678',
    pattern: '^(?:\\+?88)?01[3-9]\\d{8}$',
  })
  @IsString()
  // @Matches(/^(?:\+?88)?01[3-9]\d{8}$/, {
  //   message: 'number must be a valid Bangladeshi mobile number',
  // })
  number: string;

  /** অডিও কতবার বাজবে */
  @ApiPropertyOptional({
    description: 'How many times the audio plays',
    minimum: 1,
    maximum: 3,
    default: 1,
    example: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3)
  repeat?: number = 1;

  /** কত সেকেন্ড রিং হবে */
  @ApiPropertyOptional({
    description: 'How many seconds to ring before giving up',
    minimum: 10,
    maximum: 60,
    example: 30,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(10)
  @Max(60)
  ringSeconds?: number;
}
