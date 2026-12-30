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
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiSecurity,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ApiKeyGuard } from '../  common/api-key.guard.js';
import { CallService } from './call.service.js';
import { CreateCallDto } from './dto/create-call.dto.js';
import { CreateCallMultipartDto } from './dto/create-call-multipart.dto.js';
import { CallResponseDto } from './dto/call-response.dto.js';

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

@ApiTags('calls')
@ApiSecurity('api-key')
@ApiUnauthorizedResponse({ description: 'Missing or invalid x-api-key header' })
@UseGuards(ApiKeyGuard)
@Controller('calls')
export class CallController {
  constructor(private readonly calls: CallService) {}

  @Post()
  @ApiOperation({
    summary: 'Start an outbound call',
    description:
      'Upload an audio file to play and dial a Bangladeshi mobile number. SIP must be connected first (POST /sip/connect).',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: CreateCallMultipartDto })
  @ApiCreatedResponse({
    description: 'Call created',
    type: CallResponseDto,
  })
  @ApiBadRequestResponse({
    description: 'Invalid input or missing/invalid audio file',
  })
  @ApiServiceUnavailableResponse({ description: 'SIP is not connected' })
  @ApiTooManyRequestsResponse({ description: 'Too many active calls' })
  @UseInterceptors(FileInterceptor('audio', audioUpload))
  create(
    @Body() dto: CreateCallDto,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.calls.create(dto, file);
  }

  @Get()
  @ApiOperation({ summary: 'List calls' })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Maximum number of calls to return (most recent first)',
    example: 50,
  })
  @ApiOkResponse({ type: [CallResponseDto] })
  list(@Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number) {
    return this.calls.list(limit);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a call by ID' })
  @ApiParam({ name: 'id', description: 'Call UUID' })
  @ApiOkResponse({ type: CallResponseDto })
  @ApiNotFoundResponse({ description: 'Call not found' })
  get(@Param('id') id: string) {
    return this.calls.get(id);
  }

  @Post(':id/hangup')
  @ApiOperation({ summary: 'Hang up an active call' })
  @ApiParam({ name: 'id', description: 'Call UUID' })
  @ApiOkResponse({ type: CallResponseDto })
  @ApiBadRequestResponse({ description: 'Call already ended' })
  @ApiNotFoundResponse({ description: 'Call not found' })
  hangup(@Param('id') id: string) {
    return this.calls.hangup(id);
  }
}
