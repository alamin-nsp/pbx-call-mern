import { createHash, randomBytes } from 'crypto';

export type Hdr = [string, string];

export interface SipMessage {
  isRequest: boolean;
  method?: string;
  uri?: string;
  status?: number;
  reason?: string;
  headers: Map<string, string[]>;
  body: string;
}

const COMPACT: Record<string, string> = {
  v: 'via',
  f: 'from',
  t: 'to',
  i: 'call-id',
  m: 'contact',
  l: 'content-length',
  c: 'content-type',
};

export const md5 = (s: string) => createHash('md5').update(s).digest('hex');
export const newBranch = () => `z9hG4bK${randomBytes(8).toString('hex')}`;
export const newTag = () => randomBytes(5).toString('hex');
export const txKey = (branch: string, method: string) => `${branch}|${method}`;

export const header = (m: SipMessage, name: string): string | undefined =>
  m.headers.get(name)?.[0];

export function parseMessage(raw: string): SipMessage | null {
  const sep = raw.indexOf('\r\n\r\n');
  const head = sep === -1 ? raw : raw.slice(0, sep);
  const body = sep === -1 ? '' : raw.slice(sep + 4);
  const [startLine, ...lines] = head.split('\r\n');
  if (!startLine) return null;

  const msg: SipMessage = { isRequest: true, headers: new Map(), body };

  if (startLine.startsWith('SIP/2.0')) {
    const m = /^SIP\/2\.0\s+(\d{3})\s*(.*)$/.exec(startLine);
    if (!m) return null;
    msg.isRequest = false;
    msg.status = Number(m[1]);
    msg.reason = m[2];
  } else {
    const m = /^([A-Z]+)\s+(\S+)\s+SIP\/2\.0$/.exec(startLine);
    if (!m) return null;
    msg.method = m[1];
    msg.uri = m[2];
  }

  for (const line of lines) {
    const i = line.indexOf(':');
    if (i < 1) continue;
    let name = line.slice(0, i).trim().toLowerCase();
    name = COMPACT[name] ?? name;
    const value = line.slice(i + 1).trim();
    const list = msg.headers.get(name) ?? [];
    if (name === 'record-route') {
      list.push(...value.split(/,(?=\s*<)/).map((s) => s.trim()));
    } else {
      list.push(value);
    }
    msg.headers.set(name, list);
  }
  return msg;
}

export function serialize(
  startLine: string,
  headers: Hdr[],
  body = '',
): Buffer {
  const lines = [
    startLine,
    ...headers.map(([k, v]) => `${k}: ${v}`),
    `Content-Length: ${Buffer.byteLength(body)}`,
  ];
  return Buffer.from(`${lines.join('\r\n')}\r\n\r\n${body}`);
}

export function parseCSeq(v?: string) {
  const m = /^(\d+)\s+([A-Z]+)/.exec(v ?? '');
  return m ? { num: Number(m[1]), method: m[2] } : null;
}

export function topBranch(m: SipMessage): string | undefined {
  return /branch=([^;,\s]+)/.exec(header(m, 'via') ?? '')?.[1];
}

export function extractUri(h?: string): string | undefined {
  if (!h) return undefined;
  const m = /<([^>]+)>/.exec(h);
  return (m ? m[1] : h.split(';')[0]).trim();
}

// ─── digest authentication ───────────────────────────────────────────────────

export function parseChallenge(h: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /(\w+)=(?:"([^"]*)"|([^\s,]+))/g;
  const text = h.replace(/^Digest\s+/i, '');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out[m[1].toLowerCase()] = m[2] ?? m[3];
  }
  return out;
}

export function buildAuth(
  ch: Record<string, string>,
  user: string,
  pass: string,
  method: string,
  uri: string,
): string {
  const ha1 = md5(`${user}:${ch.realm}:${pass}`);
  const ha2 = md5(`${method}:${uri}`);
  const useQop = (ch.qop ?? '')
    .split(',')
    .map((s) => s.trim())
    .includes('auth');

  let response: string;
  let extra = '';

  if (useQop) {
    const nc = '00000001';
    const cnonce = randomBytes(8).toString('hex');
    response = md5(`${ha1}:${ch.nonce}:${nc}:${cnonce}:auth:${ha2}`);
    extra = `, qop=auth, nc=${nc}, cnonce="${cnonce}"`;
  } else {
    response = md5(`${ha1}:${ch.nonce}:${ha2}`);
  }

  return (
    `Digest username="${user}", realm="${ch.realm}", nonce="${ch.nonce}", ` +
    `uri="${uri}", response="${response}", algorithm=MD5${extra}` +
    (ch.opaque ? `, opaque="${ch.opaque}"` : '')
  );
}

// ─── SDP & RTP ───────────────────────────────────────────────────────────────

export function parseSdp(
  body: string,
): { ip: string; port: number; payloads: number[] } | null {
  let sessionIp: string | undefined;
  let mediaIp: string | undefined;
  let port = 0;
  let payloads: number[] = [];
  let inAudio = false;

  for (const line of body.split(/\r?\n/)) {
    if (line.startsWith('m=')) {
      inAudio = line.startsWith('m=audio');
      if (inAudio) {
        const parts = line.slice(2).split(' ');
        port = Number(parts[1]);
        payloads = parts
          .slice(3)
          .map(Number)
          .filter((n) => !Number.isNaN(n));
      }
    } else if (line.startsWith('c=')) {
      const ip = /^c=IN IP4 (\S+)/.exec(line)?.[1];
      if (ip) {
        if (inAudio) mediaIp = ip;
        else sessionIp = ip;
      }
    }
  }

  const ip = mediaIp ?? sessionIp;
  return ip && port > 0 ? { ip, port, payloads } : null;
}

export function rtpPacket(
  seq: number,
  ts: number,
  ssrc: number,
  pt: number,
  marker: boolean,
  payload: Buffer,
): Buffer {
  const h = Buffer.alloc(12);
  h[0] = 0x80;
  h[1] = (marker ? 0x80 : 0) | pt;
  h.writeUInt16BE(seq & 0xffff, 2);
  h.writeUInt32BE(ts >>> 0, 4);
  h.writeUInt32BE(ssrc >>> 0, 8);
  return Buffer.concat([h, payload]);
}
