import { ApiProperty } from '@nestjs/swagger';
import { SetRedirectDto } from './set-redirect.dto.js';

/** Swagger-only body schema for POST /redirect (multipart/form-data). */
export class SetRedirectMultipartDto extends SetRedirectDto {
  @ApiProperty({
    type: 'string',
    format: 'binary',
    description:
      'Music played to the caller while the redirect call connects (max 5 MB)',
  })
  music: string;
}
