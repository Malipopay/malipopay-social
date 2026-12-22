import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import {
  Agent,
  buildConnector,
  getGlobalDispatcher,
  setGlobalDispatcher,
} from 'undici';
import { isBlockedIp } from './webhook.url.validator';

/**
 * Stops this process from calling internal addresses on someone else's behalf.
 *
 * Callers hand us addresses in many places: channel sign-ins (WordPress, Lemmy,
 * Listmonk, Mastodon), post media, webhooks, feeds, uploads. Checking the text
 * of an address first is not enough. A public page can redirect to
 * http://169.254.169.254, and a public name can resolve to 10.x. So the check
 * sits where the connection is opened, which every request and every redirect
 * has to pass.
 *
 * A custom `lookup` alone does not do it: Node skips `lookup` when the host is
 * already an IP address. `refuseTarget` covers that case.
 */
export interface OutboundRules {
  /** Comma-separated host names that may be internal and use any port. */
  allowedHosts?: string;
  /** Our own public addresses answer on more ports from inside, so web ports only. */
  ports?: number[];
}

const WEB_PORTS = [80, 443];

const bare = (host: string) =>
  host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');

const isAllowedHost = (host: string, rules: OutboundRules) =>
  (rules.allowedHosts || '')
    .split(',')
    .map((h) => bare(h.trim()))
    .filter(Boolean)
    .includes(bare(host));

/** Why a connection must not be opened, or null when the name may be looked up. */
export function refuseTarget(
  host: string | null | undefined,
  port: string | number | null | undefined,
  rules: OutboundRules = {}
): Error | null {
  if (!host) return new Error('Outbound address is not allowed');
  if (isAllowedHost(host, rules)) return null;
  if (net.isIP(bare(host)) && isBlockedIp(bare(host))) {
    return new Error('Outbound address is not allowed');
  }
  // An empty port means the default one for the protocol
  if (port && !(rules.ports || WEB_PORTS).includes(Number(port))) {
    return new Error('Outbound port is not allowed');
  }
  return null;
}

/** Resolves a name and refuses it when any answer is internal. */
const guardedLookup =
  (rules: OutboundRules): net.LookupFunction =>
  (hostname, options, callback) => {
    dns.lookup(hostname, options as any, (err: any, address: any, family: any) => {
      if (err) return callback(err, '', 0);
      const found: string[] = Array.isArray(address)
        ? address.map((a) => a.address)
        : [address];
      if (!isAllowedHost(hostname, rules) && found.some(isBlockedIp)) {
        return callback(new Error('Outbound address is not allowed'), '', 0);
      }
      // The socket connects to exactly these addresses, so a second DNS answer cannot swap them
      callback(null, address, family);
    });
  };

/** For `fetch(url, { dispatcher })`. */
export function guardedDispatcher(rules: OutboundRules = {}) {
  const connect = buildConnector({ lookup: guardedLookup(rules) } as any);
  return new Agent({
    connect(options, callback) {
      const refused = refuseTarget(options.hostname, options.port, rules);
      if (refused) return callback(refused, null);
      connect(options, callback);
    },
  });
}

function guardAgent(agent: any, rules: OutboundRules) {
  const original = agent.createConnection;
  agent.createConnection = function (options: any, callback: any) {
    const refused = refuseTarget(options.host, options.port, rules);
    if (refused) {
      process.nextTick(callback, refused);
      return undefined;
    }
    return original.call(
      this,
      { ...options, lookup: guardedLookup(rules) },
      callback
    );
  };
  return () => {
    agent.createConnection = original;
  };
}

/**
 * Guards the default connections of the process: global `fetch`, and
 * `http`/`https` (axios, rss-parser and most SDKs). Call it once at startup.
 * Returns a function that puts the previous behaviour back, for tests.
 */
export function installOutboundGuard(
  rules: OutboundRules = { allowedHosts: process.env.OUTBOUND_ALLOWED_HOSTS }
) {
  const previous = getGlobalDispatcher();
  setGlobalDispatcher(guardedDispatcher(rules));
  const undo = [
    guardAgent(http.globalAgent, rules),
    guardAgent(https.globalAgent, rules),
  ];
  return () => {
    setGlobalDispatcher(previous);
    undo.forEach((u) => u());
  };
}
