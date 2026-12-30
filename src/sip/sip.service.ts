import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes, randomInt } from 'crypto';
import * as dgram from 'dgram';
import {
  buildAuth,
  extractUri,
  Hdr,
  header,
  newBranch,
  newTag,
  parseChallenge,
  parseCSeq,
  parseMessage,
  parseSdp,
  rtpPacket,
  serialize,
  SipMessage,
  topBranch,
  txKey,
} from './sip.util.js';
import { IncomingCall, IncomingHandler } from './incoming-call.js';

export type SipCallStatus =
  | 'DIALING'
  | 'RINGING'
  | 'ANSWERED'
  | 'COMPLETED'
  | 'NO_ANSWER'
  | 'BUSY'
  | 'FAILED'
  | 'CANCELLED';

export interface SipConfig {
  server: string;
  port: number;
  extension: string;
  password: string;
}

export interface MakeCallOptions {
  number: string;
  audio: { alaw: Buffer; ulaw: Buffer };
  ringSeconds: number;
  onStatus: (status: SipCallStatus, reason?: string) => void;
  codec?: number;
  onMedia?: (media: CallMedia) => void;
}

export interface CallMedia {
  send: (packet: Buffer) => void;
  onRtp: (cb: (packet: Buffer) => void) => void;
}

interface Tx {
  gotResponse: boolean;
  onResponse: (res: SipMessage) => void;
  retransmit?: NodeJS.Timeout;
  timeout?: NodeJS.Timeout;
}

interface EndInfo {
  status: SipCallStatus;
  reason?: string;
}

interface ActiveCall {
  sipCallId: string;
  requestUri: string;
  fromHeader: string;
  toHeader: string;
  seq: number;
  inviteCSeq: number;
  inviteBranch: string;
  remoteTarget?: string;
  routeSet: string[];
  remoteRtp?: { ip: string; port: number };
  rtpSock: dgram.Socket;
  rtpPort: number;
  state: 'INVITING' | 'RINGING' | 'ANSWERED' | 'ENDING';
  authTried: boolean;
  ended: boolean;
  stopRtp: boolean;
  endAs?: EndInfo;
  audio: { alaw: Buffer; ulaw: Buffer };
  onStatus: (s: SipCallStatus, reason?: string) => void;
  ringTimer?: NodeJS.Timeout;
  cancelTimer?: NodeJS.Timeout;
  rtpTimer?: NodeJS.Timeout;
  codec?: number;
  onMedia?: (media: CallMedia) => void;
}

const ALLOW = 'INVITE, ACK, CANCEL, BYE, OPTIONS, NOTIFY, INFO';
const UA = 'NestCallApi/1.0';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

@Injectable()
export class SipService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SipService.name);
  private debug = false;

  private sock: dgram.Socket | null = null;
  private cfg: SipConfig | null = null;
  private localIp = '';
  private localPort = 0;

  private state: 'DISCONNECTED' | 'REGISTERING' | 'REGISTERED' | 'FAILED' =
    'DISCONNECTED';
  private lastError?: string;

  private regTimer?: NodeJS.Timeout;
  private regCallId = '';
  private regTag = '';
  private regSeq = 0;

  private readonly txs = new Map<string, Tx>();
  private readonly calls = new Map<string, ActiveCall>();
  private readonly incoming = new Map<string, IncomingCall>();
  private readonly pending = new Set<string>();
  private incomingHandler?: IncomingHandler;

  setIncomingHandler(handler: IncomingHandler) {
    this.incomingHandler = handler;
  }

  constructor(private readonly config: ConfigService) {}

  onModuleInit() {
    this.debug = this.config.get('SIP_DEBUG') === 'true';

    const server = this.config.get<string>('SIP_SERVER');
    const extension = this.config.get<string>('SIP_EXTENSION');
    const password = this.config.get<string>('SIP_PASSWORD');
    if (server && extension && password) {
      this.connect({
        server,
        extension,
        password,
        port: Number(this.config.get('SIP_PORT') ?? 5060),
      }).catch((e: Error) =>
        this.logger.error(`Auto-connect failed: ${e.message}`),
      );
    }
  }

  async onModuleDestroy() {
    await this.disconnect();
  }

  // ─── public API ────────────────────────────────────────────────────────────

  isRegistered() {
    return this.state === 'REGISTERED';
  }

  getStatus() {
    return {
      state: this.state,
      registered: this.state === 'REGISTERED',
      server: this.cfg?.server,
      port: this.cfg?.port,
      extension: this.cfg?.extension,
      localIp: this.localIp || undefined,
      activeCalls: this.calls.size,
      lastError: this.lastError,
    };
  }

  async connect(cfg: SipConfig): Promise<void> {
    await this.disconnect();

    this.cfg = cfg;
    this.state = 'REGISTERING';
    this.lastError = undefined;

    try {
      this.localIp =
        this.config.get<string>('SIP_LOCAL_IP') ||
        (await this.detectLocalIp(cfg.server, cfg.port));
      await this.openSocket();

      this.regCallId = `${randomBytes(8).toString('hex')}@${this.localIp}`;
      this.regTag = newTag();
      this.regSeq = 0;

      await this.register(3600);
    } catch (e) {
      this.lastError = (e as Error).message;
      this.state = 'FAILED';
      this.closeSocket();
      throw e;
    }
  }

  async disconnect(): Promise<void> {
    for (const c of [...this.incoming.values()]) c.hangup();

    clearTimeout(this.regTimer);

    if (this.calls.size) {
      for (const call of [...this.calls.values()]) this.hangup(call);
      await sleep(400);
    }
    if (this.state === 'REGISTERED' && this.sock) {
      await this.register(0).catch(() => undefined);
    }

    for (const key of [...this.txs.keys()]) this.closeTx(key);
    this.closeSocket();
    this.state = 'DISCONNECTED';
  }

  async makeCall(opts: MakeCallOptions): Promise<{ hangup: () => void }> {
    if (this.state !== 'REGISTERED' || !this.cfg) {
      throw new Error('SIP is not connected');
    }

    const cfg = this.cfg;
    const domain = this.domain();
    const rtp = await this.openRtpSocket();
    const sipCallId = `${randomBytes(8).toString('hex')}@${this.localIp}`;

    const call: ActiveCall = {
      sipCallId,
      requestUri: `sip:${opts.number}@${domain}`,
      fromHeader: `"${cfg.extension}" <sip:${cfg.extension}@${domain}>;tag=${newTag()}`,
      toHeader: `<sip:${opts.number}@${domain}>`,
      seq: 0,
      inviteCSeq: 0,
      inviteBranch: '',
      routeSet: [],
      rtpSock: rtp.sock,
      rtpPort: rtp.port,
      state: 'INVITING',
      authTried: false,
      ended: false,
      stopRtp: false,
      audio: opts.audio,
      onStatus: opts.onStatus,
      codec: opts.codec,
      onMedia: opts.onMedia,
    };

    this.calls.set(sipCallId, call);
    call.onStatus('DIALING');

    call.ringTimer = setTimeout(
      () =>
        this.cancelInvite(call, {
          status: 'NO_ANSWER',
          reason: `No answer within ${opts.ringSeconds} seconds`,
        }),
      opts.ringSeconds * 1000,
    );

    this.sendInvite(call);
    return { hangup: () => this.hangup(call) };
  }

  // ─── registration ──────────────────────────────────────────────────────────

  private register(expires: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const cfg = this.cfg as SipConfig;
      const domain = this.domain();
      const uri = `sip:${domain}`;

      const attempt = (auth?: { header: string; value: string }) => {
        const branch = newBranch();
        const key = txKey(branch, 'REGISTER');

        const headers: Hdr[] = [
          ['Via', this.via(branch)],
          ['Max-Forwards', '70'],
          ['From', `<sip:${cfg.extension}@${domain}>;tag=${this.regTag}`],
          ['To', `<sip:${cfg.extension}@${domain}>`],
          ['Call-ID', this.regCallId],
          ['CSeq', `${++this.regSeq} REGISTER`],
          [
            'Contact',
            `<sip:${cfg.extension}@${this.localIp}:${this.localPort}>`,
          ],
          ['Expires', String(expires)],
          ['Allow', ALLOW],
          ['User-Agent', UA],
        ];
        if (auth) headers.push([auth.header, auth.value]);

        this.sendTx(
          serialize(`REGISTER ${uri} SIP/2.0`, headers),
          key,
          (res) => {
            this.closeTx(key);
            const code = res.status ?? 0;
            if (code < 200) return;

            if (code === 200) {
              if (expires === 0) return resolve();
              const granted = this.grantedExpires(res, expires);
              this.state = 'REGISTERED';
              this.lastError = undefined;
              this.scheduleRefresh(granted);
              this.logger.log(
                `SIP registered as ${cfg.extension}@${domain} (expires in ${granted}s)`,
              );
              return resolve();
            }

            if ((code === 401 || code === 407) && !auth) {
              const a = this.authFor(res, 'REGISTER', uri);
              if (!a) {
                return reject(new Error('Unsupported SIP authentication'));
              }
              return attempt(a);
            }

            if (code === 401 || code === 403 || code === 407) {
              return reject(
                new Error(
                  'Authentication failed: check the extension and password',
                ),
              );
            }
            reject(new Error(`Registration rejected: ${code} ${res.reason}`));
          },
          () =>
            reject(
              new Error(
                'No response from the SIP server (check server IP and port)',
              ),
            ),
          8000,
        );
      };

      attempt();
    });
  }

  private grantedExpires(res: SipMessage, fallback: number): number {
    const raw =
      /expires=(\d+)/i.exec(header(res, 'contact') ?? '')?.[1] ??
      header(res, 'expires');
    const n = Number(raw);
    return n > 0 ? n : fallback;
  }

  private scheduleRefresh(expires: number) {
    clearTimeout(this.regTimer);
    this.regTimer = setTimeout(
      this.refresh,
      Math.max(30, Math.floor(expires * 0.8)) * 1000,
    );
  }

  private refresh = () => {
    this.register(3600).catch((e: Error) => {
      this.state = 'FAILED';
      this.lastError = `Registration failed: ${e.message}`;
      this.logger.error(this.lastError);
      this.regTimer = setTimeout(this.refresh, 30000);
    });
  };

  // ─── making a call ─────────────────────────────────────────────────────────

  private sendInvite(
    call: ActiveCall,
    auth?: { header: string; value: string },
  ) {
    const cfg = this.cfg as SipConfig;
    const branch = newBranch();
    call.inviteBranch = branch;
    call.seq += 1;
    call.inviteCSeq = call.seq;

    const headers: Hdr[] = [
      ['Via', this.via(branch)],
      ['Max-Forwards', '70'],
      ['From', call.fromHeader],
      ['To', call.toHeader],
      ['Call-ID', call.sipCallId],
      ['CSeq', `${call.inviteCSeq} INVITE`],
      ['Contact', `<sip:${cfg.extension}@${this.localIp}:${this.localPort}>`],
      ['Allow', ALLOW],
      ['User-Agent', UA],
    ];
    if (auth) headers.push([auth.header, auth.value]);
    headers.push(['Content-Type', 'application/sdp']);

    this.sendTx(
      serialize(
        `INVITE ${call.requestUri} SIP/2.0`,
        headers,
        this.buildSdp(call),
      ),
      txKey(branch, 'INVITE'),
      (res) => this.onInviteResponse(call, res),
      () => this.fail(call, 'FAILED', 'No response from the PBX'),
      32000,
    );
  }

  private buildSdp(call: ActiveCall): string {
    const sid = Date.now();
    return [
      'v=0',
      `o=- ${sid} ${sid} IN IP4 ${this.localIp}`,
      's=Call',
      `c=IN IP4 ${this.localIp}`,
      't=0 0',
      `m=audio ${call.rtpPort} RTP/AVP ${call.codec ?? '8 0'}`,
      ...(call.codec !== 0 ? ['a=rtpmap:8 PCMA/8000'] : []),
      ...(call.codec !== 8 ? ['a=rtpmap:0 PCMU/8000'] : []),
      'a=ptime:20',
      'a=sendrecv',
      '',
    ].join('\r\n');
  }

  private onInviteResponse(call: ActiveCall, res: SipMessage) {
    const code = res.status ?? 0;

    if (code < 200) {
      if (code >= 180 && call.state === 'INVITING') {
        call.state = 'RINGING';
        call.onStatus('RINGING');
      }
      return;
    }

    this.closeTx(txKey(topBranch(res) ?? '', 'INVITE'));

    if (code < 300) return this.onInvite2xx(call, res);

    this.sendAckNon2xx(call, res);
    if (call.endAs) return this.finish(call);

    if (code === 401 || code === 407) {
      if (call.authTried) {
        return this.fail(
          call,
          'FAILED',
          'Authentication failed: check the extension and password',
        );
      }
      const auth = this.authFor(res, 'INVITE', call.requestUri);
      if (!auth) {
        return this.fail(call, 'FAILED', 'Unsupported SIP authentication');
      }
      call.authTried = true;
      return this.sendInvite(call, auth);
    }

    const f = this.mapFailure(code, res.reason);
    this.fail(call, f.status, f?.reason ?? 'Unknown SIP error');
  }

  private onInvite2xx(call: ActiveCall, res: SipMessage) {
    call.toHeader = header(res, 'to') ?? call.toHeader;
    call.remoteTarget = extractUri(header(res, 'contact')) ?? call.requestUri;
    call.routeSet = [...(res.headers.get('record-route') ?? [])].reverse();

    this.sendAck2xx(call);

    // ring শেষ/ইউজার কাটার সাথে রেস: ধরেই কেটে দেওয়া হয়
    if (call.endAs) return this.sendBye(call, call.endAs);

    const sdp = parseSdp(res.body);
    const pt = sdp?.payloads.find((p) =>
      call.codec === undefined ? p === 8 || p === 0 : p === call.codec,
    );
    if (!sdp || pt === undefined) {
      return this.sendBye(call, {
        status: 'FAILED',
        reason: 'PBX did not accept PCMA/PCMU audio',
      });
    }

    clearTimeout(call.ringTimer);
    call.state = 'ANSWERED';
    call.remoteRtp = { ip: sdp.ip, port: sdp.port };
    call.onStatus('ANSWERED');

    if (call.onMedia) {
      call.onMedia({
        send: (packet) => {
          if (!call.ended) call.rtpSock.send(packet, sdp.port, sdp.ip);
        },
        onRtp: (cb) => call.rtpSock.on('message', cb),
      });
      return;
    }

    const data = pt === 8 ? call.audio.alaw : call.audio.ulaw;
    const silence = pt === 8 ? 0xd5 : 0xff;

    void this.playAudio(call, pt, data, silence).then(async () => {
      if (call.state !== 'ANSWERED') return;
      await sleep(500);
      if (call.state !== 'ANSWERED') return;
      this.sendBye(call, { status: 'COMPLETED' });
    });
  }

  // ─── audio (RTP) ───────────────────────────────────────────────────────────

  private async playAudio(
    call: ActiveCall,
    pt: number,
    data: Buffer,
    silence: number,
  ) {
    const dest = call.remoteRtp as { ip: string; port: number };
    const FRAME = 160; // 20ms of 8kHz G.711
    let seq = randomInt(0, 65535);
    let ts = randomInt(0, 2 ** 31);
    const ssrc = randomInt(1, 2 ** 31);
    const started = process.hrtime.bigint();
    let sent = 0;
    let offset = 0;

    await new Promise<void>((resolve) => {
      const tick = () => {
        if (call.stopRtp || call.ended) return resolve();

        const elapsed = Number(process.hrtime.bigint() - started) / 1e6;
        while (offset < data.length && sent * 20 <= elapsed) {
          let payload = data.subarray(offset, offset + FRAME);
          if (payload.length < FRAME) {
            payload = Buffer.concat([
              payload,
              Buffer.alloc(FRAME - payload.length, silence),
            ]);
          }
          call.rtpSock.send(
            rtpPacket(seq, ts, ssrc, pt, sent === 0, payload),
            dest.port,
            dest.ip,
          );
          seq = (seq + 1) & 0xffff;
          ts = (ts + FRAME) >>> 0;
          offset += FRAME;
          sent += 1;
        }

        if (offset >= data.length) return resolve();
        call.rtpTimer = setTimeout(tick, Math.max(1, sent * 20 - elapsed));
      };
      tick();
    });
  }

  // ─── hangup / cancel ───────────────────────────────────────────────────────

  private hangup(call: ActiveCall) {
    if (call.ended || call.state === 'ENDING') return;
    if (call.state === 'ANSWERED') {
      return this.sendBye(call, {
        status: 'COMPLETED',
        reason: 'Ended by user',
      });
    }
    this.cancelInvite(call, {
      status: 'CANCELLED',
      reason: 'Cancelled by user',
    });
  }

  private cancelInvite(call: ActiveCall, endAs: EndInfo) {
    if (call.ended || call.state === 'ENDING' || call.state === 'ANSWERED') {
      return;
    }
    call.state = 'ENDING';
    call.endAs = endAs;
    clearTimeout(call.ringTimer);

    const headers: Hdr[] = [
      ['Via', this.via(call.inviteBranch)],
      ['Max-Forwards', '70'],
      ['From', call.fromHeader],
      ['To', call.toHeader],
      ['Call-ID', call.sipCallId],
      ['CSeq', `${call.inviteCSeq} CANCEL`],
      ['User-Agent', UA],
    ];
    const key = txKey(call.inviteBranch, 'CANCEL');
    this.sendTx(
      serialize(`CANCEL ${call.requestUri} SIP/2.0`, headers),
      key,
      (res) => {
        if ((res.status ?? 0) >= 200) this.closeTx(key);
      },
      () => undefined,
      8000,
    );

    // 487 না এলেও আটকে থাকবে না
    call.cancelTimer = setTimeout(() => this.finish(call), 6000);
  }

  private sendBye(call: ActiveCall, endAs: EndInfo) {
    if (call.ended) return;
    call.state = 'ENDING';
    call.endAs = call.endAs ?? endAs;
    call.stopRtp = true;
    clearTimeout(call.ringTimer);
    clearTimeout(call.rtpTimer);

    const branch = newBranch();
    const key = txKey(branch, 'BYE');
    const headers: Hdr[] = [
      ['Via', this.via(branch)],
      ['Max-Forwards', '70'],
      ...call.routeSet.map((r): Hdr => ['Route', r]),
      ['From', call.fromHeader],
      ['To', call.toHeader],
      ['Call-ID', call.sipCallId],
      ['CSeq', `${++call.seq} BYE`],
      ['User-Agent', UA],
    ];

    this.sendTx(
      serialize(`BYE ${call.remoteTarget ?? call.requestUri} SIP/2.0`, headers),
      key,
      (res) => {
        if ((res.status ?? 0) >= 200) {
          this.closeTx(key);
          this.finish(call);
        }
      },
      () => this.finish(call),
      5000,
    );
  }

  private onRemoteBye(call: ActiveCall) {
    call.stopRtp = true;
    call.endAs = call.endAs ?? {
      status: 'COMPLETED',
      reason: call.state === 'ANSWERED' ? 'Remote party hung up' : undefined,
    };
    this.finish(call);
  }

  private fail(call: ActiveCall, status: SipCallStatus, reason: string) {
    if (call.ended) return;
    call.endAs = call.endAs ?? { status, reason };
    this.finish(call);
  }

  private finish(call: ActiveCall) {
    if (call.ended) return;
    call.ended = true;
    call.stopRtp = true;
    clearTimeout(call.ringTimer);
    clearTimeout(call.cancelTimer);
    clearTimeout(call.rtpTimer);
    this.closeTx(txKey(call.inviteBranch, 'INVITE'));
    try {
      call.rtpSock.close();
    } catch {
      /* already closed */
    }
    this.calls.delete(call.sipCallId);

    const end = call.endAs ?? {
      status: 'FAILED' as SipCallStatus,
      reason: 'Call ended unexpectedly',
    };
    call.onStatus(end.status, end.reason);
  }

  private mapFailure(code: number, reason?: string): EndInfo {
    switch (code) {
      case 486:
        return { status: 'BUSY', reason: 'Busy' };
      case 600:
      case 603:
        return { status: 'BUSY', reason: 'Declined by the callee' };
      case 480:
        return { status: 'NO_ANSWER', reason: 'Temporarily unavailable' };
      case 408:
        return { status: 'NO_ANSWER', reason: 'Request timeout' };
      case 404:
        return {
          status: 'FAILED',
          reason: 'Number not found (check DIAL_PREFIX and the outbound route)',
        };
      case 403:
        return {
          status: 'FAILED',
          reason: 'Forbidden: this extension may not call this number',
        };
      case 488:
        return { status: 'FAILED', reason: 'No compatible audio codec' };
      default:
        return { status: 'FAILED', reason: `${code} ${reason ?? ''}`.trim() };
    }
  }

  // ─── ACK ───────────────────────────────────────────────────────────────────

  private sendAckNon2xx(call: ActiveCall, res: SipMessage) {
    const cseq = parseCSeq(header(res, 'cseq'));
    const branch = topBranch(res);
    if (!cseq || !branch) return;

    const headers: Hdr[] = [
      ['Via', `SIP/2.0/UDP ${this.localIp}:${this.localPort};branch=${branch}`],
      ['Max-Forwards', '70'],
      ['From', header(res, 'from') ?? call.fromHeader],
      ['To', header(res, 'to') ?? call.toHeader],
      ['Call-ID', call.sipCallId],
      ['CSeq', `${cseq.num} ACK`],
    ];
    this.raw(serialize(`ACK ${call.requestUri} SIP/2.0`, headers));
  }

  private sendAck2xx(call: ActiveCall) {
    const headers: Hdr[] = [
      ['Via', this.via(newBranch())],
      ['Max-Forwards', '70'],
      ...call.routeSet.map((r): Hdr => ['Route', r]),
      ['From', call.fromHeader],
      ['To', call.toHeader],
      ['Call-ID', call.sipCallId],
      ['CSeq', `${call.inviteCSeq} ACK`],
    ];
    this.raw(
      serialize(`ACK ${call.remoteTarget ?? call.requestUri} SIP/2.0`, headers),
    );
  }

  // ─── incoming packets ──────────────────────────────────────────────────────

  private onPacket(buf: Buffer, rinfo: dgram.RemoteInfo) {
    const text = buf.toString('utf8');
    if (this.debug) {
      this.logger.log(`<<< ${rinfo.address}:${rinfo.port}\n${text}`);
    }
    const msg = parseMessage(text);
    if (!msg) return;
    if (msg.isRequest) this.onRequest(msg, rinfo);
    else this.onResponse(msg);
  }

  private onResponse(res: SipMessage) {
    const branch = topBranch(res);
    const cseq = parseCSeq(header(res, 'cseq'));
    if (!branch || !cseq) return;

    const tx = this.txs.get(txKey(branch, cseq.method));
    if (!tx) return this.onStrayResponse(res, cseq.method);

    if (!tx.gotResponse) {
      tx.gotResponse = true;
      clearTimeout(tx.retransmit);
      clearTimeout(tx.timeout);
    }
    tx.onResponse(res);
  }

  // রিট্রান্সমিট হওয়া 200/ফাইনাল রেসপন্সে আবার ACK
  private onStrayResponse(res: SipMessage, method: string) {
    if (method !== 'INVITE') return;
    const call = this.calls.get(header(res, 'call-id') ?? '');
    if (!call) return;
    const code = res.status ?? 0;
    if (code >= 300) this.sendAckNon2xx(call, res);
    else if (code >= 200) this.sendAck2xx(call);
  }

  //   for incomeing call
  private async onIncomingInvite(req: SipMessage, rinfo: dgram.RemoteInfo) {
    const id = header(req, 'call-id') ?? '';
    const existing = this.incoming.get(id);
    if (existing) return existing.reinvite(req, rinfo);
    if (this.pending.has(id)) return;

    // শুধু PBX থেকে আসা কল নেওয়া হবে
    if (
      rinfo.address !== this.cfg?.server ||
      !this.incomingHandler?.canAccept()
    ) {
      return this.reply(req, rinfo, 486, 'Busy Here');
    }
    const sdp = parseSdp(req.body);
    const pt = sdp?.payloads.find((p) => p === 8 || p === 0);
    if (!sdp || pt === undefined) {
      return this.reply(req, rinfo, 488, 'Not Acceptable Here');
    }

    this.pending.add(id);
    try {
      const rtp = await this.openRtpSocket();
      const call = new IncomingCall(
        req,
        rinfo,
        { ip: sdp.ip, port: sdp.port },
        pt,
        rtp,
        {
          localIp: this.localIp,
          localPort: this.localPort,
          extension: this.cfg.extension,
          send: (buf, port, host) => this.sock?.send(buf, port, host),
          onClosed: () => this.incoming.delete(id),
        },
      );
      this.incoming.set(id, call);
      this.incomingHandler.handle(call);
    } catch (e) {
      this.logger.error(`Incoming call failed: ${(e as Error).message}`);
      this.reply(req, rinfo, 500, 'Server Error');
    } finally {
      this.pending.delete(id);
    }
  }

  private onRequest(req: SipMessage, rinfo: dgram.RemoteInfo) {
    switch (req.method) {
      case 'ACK':
        this.incoming.get(header(req, 'call-id') ?? '')?.ack();
        return;
      case 'OPTIONS':
      case 'NOTIFY':
      case 'INFO':
        return this.reply(req, rinfo, 200, 'OK', [['Allow', ALLOW]]);
      case 'BYE': {
        this.reply(req, rinfo, 200, 'OK');
        const id = header(req, 'call-id') ?? '';
        this.incoming.get(id)?.close();
        const call = this.calls.get(id);
        if (call) this.onRemoteBye(call);
        return;
      }

      case 'INVITE':
        void this.onIncomingInvite(req, rinfo);
        return; // ইনকামিং কল
      case 'CANCEL':
        return this.reply(req, rinfo, 481, 'Call/Transaction Does Not Exist');
      default:
        return this.reply(req, rinfo, 501, 'Not Implemented');
    }
  }

  private reply(
    req: SipMessage,
    rinfo: dgram.RemoteInfo,
    status: number,
    reason: string,
    extra: Hdr[] = [],
  ) {
    const headers: Hdr[] = [];
    for (const v of req.headers.get('via') ?? []) headers.push(['Via', v]);

    let to = header(req, 'to') ?? '';
    if (!/;tag=/i.test(to)) to += `;tag=${newTag()}`;

    headers.push(
      ['From', header(req, 'from') ?? ''],
      ['To', to],
      ['Call-ID', header(req, 'call-id') ?? ''],
      ['CSeq', header(req, 'cseq') ?? ''],
      ['User-Agent', UA],
      ...extra,
    );

    const buf = serialize(`SIP/2.0 ${status} ${reason}`, headers);
    if (this.debug)
      this.logger.log(`>>> ${rinfo.address}:${rinfo.port}\n${buf}`);
    this.sock?.send(buf, rinfo.port, rinfo.address);
  }

  // ─── transactions & transport ──────────────────────────────────────────────

  private sendTx(
    raw: Buffer,
    key: string,
    onResponse: (res: SipMessage) => void,
    onTimeout: () => void,
    timeoutMs: number,
  ) {
    const tx: Tx = { gotResponse: false, onResponse };
    this.txs.set(key, tx);
    this.raw(raw);

    let interval = 500;
    const retry = () => {
      if (tx.gotResponse || !this.txs.has(key)) return;
      this.raw(raw);
      interval = Math.min(interval * 2, 4000);
      tx.retransmit = setTimeout(retry, interval);
    };
    tx.retransmit = setTimeout(retry, interval);

    tx.timeout = setTimeout(() => {
      if (!this.txs.has(key)) return;
      this.closeTx(key);
      onTimeout();
    }, timeoutMs);
  }

  private closeTx(key: string) {
    const tx = this.txs.get(key);
    if (!tx) return;
    clearTimeout(tx.retransmit);
    clearTimeout(tx.timeout);
    this.txs.delete(key);
  }

  private raw(buf: Buffer) {
    if (!this.sock || !this.cfg) return;
    if (this.debug) {
      this.logger.log(`>>> ${this.cfg.server}:${this.cfg.port}\n${buf}`);
    }
    this.sock.send(buf, this.cfg.port, this.cfg.server);
  }

  private authFor(res: SipMessage, method: string, uri: string) {
    const cfg = this.cfg as SipConfig;
    const proxy = res.status === 407;
    const values =
      res.headers.get(proxy ? 'proxy-authenticate' : 'www-authenticate') ?? [];

    for (const v of values) {
      const ch = parseChallenge(v);
      if (ch.algorithm && ch.algorithm.toUpperCase() !== 'MD5') continue;
      return {
        header: proxy ? 'Proxy-Authorization' : 'Authorization',
        value: buildAuth(ch, cfg.extension, cfg.password, method, uri),
      };
    }
    return null;
  }

  private via(branch: string) {
    return `SIP/2.0/UDP ${this.localIp}:${this.localPort};branch=${branch};rport`;
  }

  private domain() {
    const { server, port } = this.cfg as SipConfig;
    return port === 5060 ? server : `${server}:${port}`;
  }

  private openSocket(): Promise<void> {
    return new Promise((resolve, reject) => {
      const s = dgram.createSocket('udp4');
      s.on('message', (msg, rinfo) => this.onPacket(msg, rinfo));
      s.on('error', (e) => this.logger.error(`SIP socket error: ${e.message}`));
      s.once('error', reject);
      s.bind(Number(this.config.get('SIP_LOCAL_PORT') ?? 0), () => {
        s.removeListener('error', reject);
        this.sock = s;
        this.localPort = s.address().port;
        resolve();
      });
    });
  }

  private closeSocket() {
    try {
      this.sock?.close();
    } catch {
      /* already closed */
    }
    this.sock = null;
  }

  private detectLocalIp(host: string, port: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const s = dgram.createSocket('udp4');
      s.once('error', (e) => {
        s.close();
        reject(e);
      });
      s.connect(port, host, () => {
        const ip = s.address().address;
        s.close();
        resolve(ip);
      });
    });
  }

  private async openRtpSocket(): Promise<{ sock: dgram.Socket; port: number }> {
    for (let i = 0; i < 20; i++) {
      const port = 20000 + randomInt(0, 10000) * 2; // জোড় পোর্ট
      const sock = dgram.createSocket('udp4');
      try {
        await new Promise<void>((resolve, reject) => {
          sock.once('error', reject);
          sock.bind(port, () => {
            sock.removeListener('error', reject);
            resolve();
          });
        });
        sock.on('error', () => undefined);
        sock.on('message', () => undefined); // ওপারের অডিও দরকার নেই
        return { sock, port };
      } catch {
        sock.close();
      }
    }
    throw new Error('No free RTP port available');
  }
}
