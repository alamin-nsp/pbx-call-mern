import { ApiProperty } from '@nestjs/swagger';
import { CreateCallDto } from './create-call.dto.js';

/** Swagger-only body schema for POST /calls (multipart/form-data). */
export class CreateCallMultipartDto extends CreateCallDto {
  @ApiProperty({
    type: 'string',
    format: 'binary',
    description:
      'Audio file to play (mp3, wav, ogg, m4a, aac, gsm, opus, flac), max 5 MB',
  })
  audio: string;
}
