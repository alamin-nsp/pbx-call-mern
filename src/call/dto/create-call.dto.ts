import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';

export class CreateCallDto {
  // শুধু বাংলাদেশি মোবাইল নম্বর: অন্য নম্বরে কল গিয়ে বিল ওঠা ঠেকাতে
  @IsString()
  @Matches(/^(?:\+?88)?01[3-9]\d{8}$/, {
    message: 'number must be a valid Bangladeshi mobile number',
  })
  number: string;

  /** অডিও কতবার বাজবে */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3)
  repeat?: number = 1;

  /** কত সেকেন্ড রিং হবে */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(10)
  @Max(60)
  ringSeconds?: number;
}
