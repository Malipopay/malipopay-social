import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import dns from 'node:dns';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import axios from 'axios';
import Parser from 'rss-parser';
import { isBlockedIp } from './webhook.url.validator';
import {
  guardedDispatcher,
  installOutboundGuard,
  refuseTarget,
} from './outbound.guard';

// A stand-in for an internal service. Nothing in this file leaves the machine.
let internal: http.Server;
let internal6: http.Server | undefined;
let port = 0;
let hits: string[] = [];

const listen = (server: http.Server, host: string, p = 0) =>
  new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(p, host, () => resolve((server.address() as net.AddressInfo).port));
  });

beforeAll(async () => {
  const answer: http.RequestListener = (req, res) => {
    hits.push(req.url!);
    res.end('INTERNAL DATA');
  };
  internal = http.createServer(answer);
  port = await listen(internal, '127.0.0.1');
  internal6 = http.createServer(answer);
  await listen(internal6, '::1', port).catch(() => (internal6 = undefined));
});
afterAll(() => {
  internal.close();
  internal6?.close();
});
afterEach(() => {
  vi.restoreAllMocks();
  hits = [];
});

describe('isBlockedIp', () => {
  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.5.4', '192.168.1.1', '169.254.169.254',
    '100.64.0.1', '0.0.0.0', '192.0.0.8', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'febf::1', 'fd00::1', 'ff02::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '0:0:0:0:0:ffff:0a01:0203',
    '::127.0.0.1', '64:ff9b::a9fe:a9fe', '2002:7f00:1::', '2001:0:1::1', 'fe80::1%lo0', 'nonsense',
  ])('refuses %s', (ip) => expect(isBlockedIp(ip)).toBe(true));

  it.each(['8.8.8.8', '172.15.0.1', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])(
    'allows %s', (ip) => expect(isBlockedIp(ip)).toBe(false));
});

// The listeners use random ports, so these tests open that port: what stops
// the call must be the address, not the port rule.
const REFUSED = /address is not allowed/;
const reason = async (call: Promise<unknown>) => {
  try {
    await call;
  } catch (e: any) {
    return `${e.message} ${e.cause?.message ?? ''}`;
  }
  return 'it connected';
};

describe('refuseTarget', () => {
  it('refuses private addresses, in brackets too', () => {
    expect(refuseTarget('10.1.2.3', 80)).toBeTruthy();
    expect(refuseTarget('[::1]', 443)).toBeTruthy();
  });
  it('allows only the web ports', () => {
    expect(refuseTarget('example.com', 443)).toBeNull();
    expect(refuseTarget('example.com', '')).toBeNull();
    for (const p of [22, 5050, 5060, 9200, 15672]) expect(refuseTarget('example.com', p)).toBeTruthy();
  });
  it('lets a named internal host through only when the server is configured to', () => {
    expect(refuseTarget('listmonk.internal', 9000)).toBeTruthy();
    expect(refuseTarget('listmonk.internal', 9000, { allowedHosts: 'listmonk.internal' })).toBeNull();
  });
});

describe('guardedDispatcher (fetch)', () => {
  const guarded = (url: string) =>
    // @ts-ignore undici option
    fetch(url, { dispatcher: guardedDispatcher({ ports: [port] }) });

  it.each(['127.0.0.1', '[::1]', 'localhost', '[::ffff:127.0.0.1]', '2130706433'])(
    'never connects to %s', async (host) => {
      expect(await reason(guarded(`http://${host}:${port}/direct`))).toMatch(REFUSED);
      expect(hits).toEqual([]);
    });
});

const viaHttp = (mod: typeof http | typeof https, url: string) =>
  new Promise((resolve, reject) => {
    mod.get(url, (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject);
  });

const clients: [string, (url: string) => Promise<unknown>][] = [
  ['fetch', (u) => fetch(u)],
  ['axios', (u) => axios.get(u)],
  ['rss-parser', (u) => new Parser().parseURL(u)],
  ['http.get', (u) => viaHttp(http, u)],
];

describe('installOutboundGuard', () => {
  let restore: () => void;
  beforeAll(() => { restore = installOutboundGuard({ ports: [80, port] }); });
  afterAll(() => restore());

  for (const [name, call] of clients) {
    it.each(['127.0.0.1', '[::1]', 'localhost'])(`${name} never connects to %s`, async (host) => {
      expect(await reason(call(`http://${host}:${port}/x`))).toMatch(REFUSED);
      expect(hits).toEqual([]);
    });

    it(`${name} refuses a public name that resolves to a private address`, async () => {
      vi.spyOn(dns, 'lookup').mockImplementation(((_h: string, o: any, cb: any) =>
        o?.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) as any);
      expect(await reason(call(`http://rebind.example:${port}/x`))).toMatch(REFUSED);
      expect(hits).toEqual([]);
    });
  }

  it('https.get never connects to a private address', async () => {
    await expect(viaHttp(https, 'https://127.0.0.1/x')).rejects.toThrow(/not allowed/);
  });
});

// A public page answers with a redirect to a plain private address.
describe('installOutboundGuard, redirects', () => {
  let hop: http.Server;
  let hopPort = 0;
  let undo: () => void;
  beforeAll(async () => {
    hop = http.createServer((_q, res) => {
      res.writeHead(302, { location: `http://127.0.0.1:${port}/latest/meta-data` });
      res.end();
    });
    hopPort = await listen(hop, '127.0.0.1');
    // Only the name "localhost" is let through, to play the public first hop.
    undo = installOutboundGuard({ allowedHosts: 'localhost', ports: [port] });
  });
  afterAll(() => { undo(); hop.close(); });

  for (const [name, call] of clients.filter(([n]) => n !== 'http.get')) {
    it(`${name} stops at the redirect`, async () => {
      expect(await reason(call(`http://localhost:${hopPort}/start`))).toMatch(REFUSED);
      expect(hits).toEqual([]);
    });
  }
});

describe('without the guard', () => {
  it('the listener is reachable, so the refusals above are real', async () => {
    expect(await (await fetch(`http://127.0.0.1:${port}/control`)).text()).toBe('INTERNAL DATA');
    expect(hits).toEqual(['/control']);
  });
});
