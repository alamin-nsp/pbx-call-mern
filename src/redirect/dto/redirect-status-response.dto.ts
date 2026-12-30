import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class RedirectStatusResponseDto {
  @ApiProperty({ description: 'Whether incoming-call redirect is active' })
  enabled: boolean;

  @ApiPropertyOptional({ description: 'Dialed number (present when enabled)' })
  number?: string;

  @ApiPropertyOptional({ description: 'Uploaded music filename' })
  musicName?: string;

  @ApiPropertyOptional({
    description: 'Number of currently active redirected calls',
    example: 0,
  })
  activeCalls?: number;
}
