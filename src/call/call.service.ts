import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { CallRecord, CallStatus } from './call.types.js';
import { SipService } from '../sip/sip.service.js';
import { AudioService } from './audio.service.js';
import { CreateCallDto } from './dto/create-call.dto.js';

interface CallEntry extends CallRecord {
  handle?: { hangup: () => void };
}

const TERMINAL: CallStatus[] = [
  'COMPLETED',
  'NO_ANSWER',
  'BUSY',
  'FAILED',
  'CANCELLED',
];

@Injectable()
export class CallService {
  private readonly logger = new Logger(CallService.name);
  // মেমরিতে রাখা হচ্ছে: রিস্টার্টে মুছে যাবে। পরে ডাটাবেসে নেবেন
  private readonly calls = new Map<string, CallEntry>();

  constructor(
    private readonly config: ConfigService,
    private readonly sip: SipService,
    private readonly audio: AudioService,
  ) {}

  async create(
    dto: CreateCallDto,
    file: Express.Multer.File,
  ): Promise<CallRecord> {
    if (!file) {
      throw new BadRequestException(
        'audio file is required (form-data field name: audio)',
      );
    }
    if (!this.sip.isRegistered()) {
      throw new ServiceUnavailableException(
        'SIP is not connected. Call POST /sip/connect first',
      );
    }
    if (
      this.activeCount() >= Number(this.config.get('CALL_MAX_CONCURRENT') ?? 3)
    ) {
      throw new HttpException(
        'Too many active calls, try again shortly',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const repeat = dto.repeat ?? 1;
    const audio = await this.audio.toG711(file, repeat);
    const number = this.dialString(dto.number);

    const entry: CallEntry = {
      id: randomUUID(),
      number,
      audioName: file.originalname,
      repeat,
      status: 'DIALING',
      createdAt: new Date().toISOString(),
    };
    this.calls.set(entry.id, entry);
    this.prune();

    try {
      entry.handle = await this.sip.makeCall({
        number,
        audio,
        ringSeconds:
          dto.ringSeconds ?? Number(this.config.get('RING_SECONDS') ?? 30),
        onStatus: (status, reason) => this.onStatus(entry, status, reason),
      });
    } catch (e) {
      const message = (e as Error).message;
      this.onStatus(entry, 'FAILED', message);
      throw new BadGatewayException(`Could not start the call: ${message}`);
    }

    return this.toPublic(entry);
  }

  get(id: string): CallRecord {
    return this.toPublic(this.mustFind(id));
  }

  list(limit = 50): CallRecord[] {
    return [...this.calls.values()]
      .reverse()
      .slice(0, limit)
      .map((e) => this.toPublic(e));
  }

  hangup(id: string): CallRecord {
    const entry = this.mustFind(id);
    if (TERMINAL.includes(entry.status) || !entry.handle) {
      throw new BadRequestException(`Call already ${entry.status}`);
    }
    entry.handle.hangup();
    return this.toPublic(entry);
  }

  // ─── helpers ───────────────────────────────────────────────────────────────

  private onStatus(entry: CallEntry, status: CallStatus, reason?: string) {
    if (TERMINAL.includes(entry.status)) return;

    entry.status = status;
    if (reason) entry.reason = reason;

    const now = new Date().toISOString();
    if (status === 'ANSWERED') entry.answeredAt = now;

    if (TERMINAL.includes(status)) {
      entry.endedAt = now;
      if (entry.answeredAt) {
        entry.durationSec = Math.round(
          (Date.parse(now) - Date.parse(entry.answeredAt)) / 1000,
        );
      }
      entry.handle = undefined;
    }

    this.logger.log(
      `Call ${entry.id} (${entry.number}) -> ${status}${reason ? ` (${reason})` : ''}`,
    );
  }

  private dialString(raw: string): string {
    const digits = raw.replace(/\D/g, '');
    const local = digits.startsWith('88') ? digits.slice(2) : digits;
    const body =
      this.config.get('DIAL_NUMBER_FORMAT') === 'intl' ? `88${local}` : local;
    return `${this.config.get<string>('DIAL_PREFIX') ?? ''}${body}`;
  }

  private activeCount() {
    return [...this.calls.values()].filter((e) => !TERMINAL.includes(e.status))
      .length;
  }

  private mustFind(id: string): CallEntry {
    const entry = this.calls.get(id);
    if (!entry) throw new NotFoundException('Call not found');
    return entry;
  }

  private prune() {
    while (this.calls.size > 500) {
      const oldest = this.calls.keys().next().value as string;
      this.calls.delete(oldest);
    }
  }

  private toPublic(e: CallEntry): CallRecord {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { handle, ...pub } = e;
    return pub;
  }
}
