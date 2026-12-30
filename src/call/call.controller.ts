import 'multer';
import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiKeyGuard } from '../  common/api-key.guard.js';
import { CallService } from './call.service.js';
import { CreateCallDto } from './dto/create-call.dto.js';

const audioUpload = {
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (
    _req: unknown,
    file: Express.Multer.File,
    cb: (err: Error | null, accept: boolean) => void,
  ) =>
    /\.(mp3|wav|ogg|m4a|aac|gsm|opus|flac)$/i.test(file.originalname)
      ? cb(null, true)
      : cb(
          new BadRequestException(
            'Only audio files are allowed (mp3, wav, ogg, m4a, aac, gsm, opus, flac)',
          ),
          false,
        ),
};

@UseGuards(ApiKeyGuard)
@Controller('calls')
export class CallController {
  constructor(private readonly calls: CallService) {}

  @Post()
  @UseInterceptors(FileInterceptor('audio', audioUpload))
  create(
    @Body() dto: CreateCallDto,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.calls.create(dto, file);
  }

  @Get()
  list(@Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number) {
    return this.calls.list(limit);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.calls.get(id);
  }

  @Post(':id/hangup')
  hangup(@Param('id') id: string) {
    return this.calls.hangup(id);
  }
}
