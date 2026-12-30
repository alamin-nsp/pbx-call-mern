import { BadRequestException, HttpException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'child_process';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

@Injectable()
export class AudioService {
  constructor(private readonly config: ConfigService) {}

  async toG711(
    file: Express.Multer.File,
    repeat: number,
  ): Promise<{ alaw: Buffer; ulaw: Buffer }> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'call-audio-'));
    const input = path.join(
      dir,
      `in${path.extname(file.originalname).toLowerCase()}`,
    );

    try {
      await fs.writeFile(input, file.buffer);

      const [a, u] = await Promise.all([
        this.ffmpeg(input, 'alaw'),
        this.ffmpeg(input, 'mulaw'),
      ]);

      const maxSec = Number(this.config.get('MAX_AUDIO_SECONDS') ?? 120);
      if (a.length > maxSec * 8000) {
        throw new BadRequestException(`Audio is longer than ${maxSec} seconds`);
      }

      return {
        alaw: this.compose(a, 0xd5, repeat),
        ulaw: this.compose(u, 0xff, repeat),
      };
    } catch (e) {
      if (e instanceof HttpException) throw e;
      throw new BadRequestException(
        `Audio conversion failed: ${(e as Error).message}`,
      );
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  /** শুরুতে সামান্য নীরবতা (প্রথম শব্দ কাটা ঠেকাতে) + রিপিটের মাঝে ১ সেকেন্ড বিরতি */
  private compose(data: Buffer, silence: number, repeat: number): Buffer {
    const leadMs = Number(this.config.get('AUDIO_LEADING_SILENCE_MS') ?? 500);
    const parts: Buffer[] = [Buffer.alloc(leadMs * 8, silence)];
    for (let i = 0; i < repeat; i++) {
      if (i > 0) parts.push(Buffer.alloc(8000, silence));
      parts.push(data);
    }
    return Buffer.concat(parts);
  }

  private ffmpeg(input: string, format: 'alaw' | 'mulaw'): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const p = spawn(this.config.get<string>('FFMPEG_PATH') ?? 'ffmpeg', [
        '-v',
        'error',
        '-i',
        input,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '8000',
        '-f',
        format,
        'pipe:1',
      ]);

      const chunks: Buffer[] = [];
      let stderr = '';
      p.stdout.on('data', (c: Buffer) => chunks.push(c));
      p.stderr.on('data', (d) => (stderr += d));
      p.on('error', (e) =>
        reject(
          new Error(`ffmpeg could not start (is it installed?): ${e.message}`),
        ),
      );
      p.on('close', (code) =>
        code === 0 && chunks.length
          ? resolve(Buffer.concat(chunks))
          : reject(
              new Error(stderr.trim().slice(-200) || `ffmpeg exited ${code}`),
            ),
      );
    });
  }
}
