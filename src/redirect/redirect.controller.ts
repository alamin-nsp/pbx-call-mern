import {
  Body,
  Controller,
  Delete,
  Get,
  Post,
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
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ApiKeyGuard } from '../  common/api-key.guard.js';
import { RedirectService } from './redirect.service.js';
import { SetRedirectDto } from './dto/set-redirect.dto.js';
import { SetRedirectMultipartDto } from './dto/set-redirect-multipart.dto.js';
import { RedirectStatusResponseDto } from './dto/redirect-status-response.dto.js';

@ApiTags('redirect')
@ApiSecurity('api-key')
@ApiUnauthorizedResponse({ description: 'Missing or invalid x-api-key header' })
@UseGuards(ApiKeyGuard)
@Controller('redirect')
export class RedirectController {
  constructor(private readonly redirect: RedirectService) {}

  @Post()
  @ApiOperation({
    summary: 'Set incoming call redirect',
    description:
      'Answer incoming calls, play the uploaded music while dialing the given Bangladeshi mobile number, then bridge the calls.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: SetRedirectMultipartDto })
  @ApiCreatedResponse({
    description: 'Redirect configured',
    type: RedirectStatusResponseDto,
  })
  @ApiBadRequestResponse({
    description: 'Invalid number or missing/invalid music file',
  })
  @UseInterceptors(
    FileInterceptor('music', { limits: { fileSize: 5 * 1024 * 1024 } }),
  )
  set(@Body() dto: SetRedirectDto, @UploadedFile() file: Express.Multer.File) {
    return this.redirect.set(dto.number, file);
  }

  @Get()
  @ApiOperation({ summary: 'Get current redirect setting' })
  @ApiOkResponse({ type: RedirectStatusResponseDto })
  get() {
    return this.redirect.get();
  }

  @Delete()
  @ApiOperation({ summary: 'Clear the incoming call redirect' })
  @ApiOkResponse({ type: RedirectStatusResponseDto })
  clear() {
    return this.redirect.clear();
  }
}
