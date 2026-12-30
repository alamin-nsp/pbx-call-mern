import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { CallRecord, CallStatus } from '../call.types.js';

const CALL_STATUSES: readonly CallStatus[] = [
  'DIALING',
  'RINGING',
  'ANSWERED',
  'COMPLETED',
  'NO_ANSWER',
  'BUSY',
  'FAILED',
  'CANCELLED',
];

export class CallResponseDto implements CallRecord {
  @ApiProperty({ example: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d' })
  id: string;

  @ApiProperty({ example: '01712345678' })
  number: string;

  @ApiProperty({ example: 'greeting.mp3' })
  audioName: string;

  @ApiProperty({ example: 1 })
  repeat: number;

  @ApiProperty({ enum: CALL_STATUSES, example: 'DIALING' })
  status: CallStatus;

  @ApiPropertyOptional({ description: 'Failure or hangup reason' })
  reason?: string;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  createdAt: string;

  @ApiPropertyOptional({ example: '2026-01-01T00:00:10.000Z' })
  answeredAt?: string;

  @ApiPropertyOptional({ example: '2026-01-01T00:00:25.000Z' })
  endedAt?: string;

  @ApiPropertyOptional({ description: 'Call duration in seconds' })
  durationSec?: number;
}
