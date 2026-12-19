import process from 'node:process';
import {createInterface} from 'node:readline';
import {createProxy} from './proxy.ts';
import {config} from './config.ts';
import {resolveToken} from './configfile.ts';

export type Handler=(request:Request)=>Promise<Response>;

export interface BridgeState {
  sessionId?: string;
  protocolVersion?: string;
}

export interface BridgeOptions {
  token: string;
  write: (chunk: string) => void;
  handler?: Handler;
  url?: string;
  log?: (message: string) => void;
}

export interface Bridge {
  state: BridgeState;
  send: (line: string) => Promise<void>;
}

/** Extract the `data:` payloads of a complete SSE body (keep-alive comments dropped). */
export function ssePayloads(text: string): string[] {
  const payloads: string[] = [];
  for (const block of text.split(/\r?\n\r?\n/)) {
    const data: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      data.push(line.slice(5).replace(/^ /, ''));
    }
    if (data.length) payloads.push(data.join('\n'));
  }
  return payloads;
}

function errorLine(id: unknown, message: string): string {
  return JSON.stringify({jsonrpc: '2.0', id: id === undefined ? null : id, error: {code: -32000, message}}) + '\n';
}

/** One JSON-RPC line in, one or more JSON-RPC lines out. Never throws. */
export function createBridge(options: BridgeOptions): Bridge {
  const state: BridgeState = {};
  const write = options.write;
  const log = options.log ?? (() => {});
  const url = options.url;
  const handler = options.handler;
  if (!url && !handler) throw new Error('createBridge needs a handler or a url');

  async function call(headers: Headers, body: string): Promise<Response> {
    if (url) return fetch(url, {method: 'POST', headers, body});
    return handler!(new Request('http://127.0.0.1/mcp', {method: 'POST', headers, body}));
  }

  async function send(line: string): Promise<void> {
    const trimmed = line.trim();
    if (!trimmed) return;
    let rpc: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('shape');
      rpc = parsed as Record<string, unknown>;
    } catch {
      write(errorLine(null, 'pounce: invalid JSON from the client'));
      return;
    }
    const hasId = 'id' in rpc;
    const id = rpc.id;
    const method = typeof rpc.method === 'string' ? rpc.method : '';
    const params = rpc.params;
    if (typeof params === 'object' && params !== null) {
      const version = (params as Record<string, unknown>).protocolVersion;
      if (typeof version === 'string') state.protocolVersion = version;
    }
    const headers = new Headers({
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: 'Bearer ' + options.token
    });
    if (state.sessionId) headers.set('mcp-session-id', state.sessionId);
    if (state.protocolVersion) headers.set('mcp-protocol-version', state.protocolVersion);
    let response: Response;
    try {
      response = await call(headers, trimmed);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'error';
      log(method + ': ' + message);
      if (hasId) write(errorLine(id, 'pounce: upstream unavailable (' + message + ')'));
      return;
    }
    const session = response.headers.get('mcp-session-id');
    if (session) state.sessionId = session;
    const type = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    let text = '';
    try {
      text = await response.text();
    } catch {
      if (hasId) write(errorLine(id, 'pounce: response body lost'));
      return;
    }
    if (type === 'text/event-stream') {
      const payloads = ssePayloads(text);
      for (const payload of payloads) write(payload + '\n');
      if (!payloads.length && hasId && response.status >= 400) write(errorLine(id, 'pounce: upstream HTTP ' + response.status));
      return;
    }
    const body = text.trim();
    if (!body) {
      if (hasId && response.status >= 400) write(errorLine(id, 'pounce: upstream HTTP ' + response.status));
      return;
    }
    if (body.startsWith('{')) {
      write(body + '\n');
      return;
    }
    if (response.status >= 400) {
      log(method + ': HTTP ' + response.status + ' ' + body.slice(0, 200));
      if (hasId) write(errorLine(id, 'pounce: upstream HTTP ' + response.status + ' ' + body.slice(0, 200)));
      return;
    }
    write(body + '\n');
  }

  return {state, send};
}

/** stdio -> (in-process proxy | remote POUNCE_URL) bridge for desktop MCP clients. */
export async function runStdio(env: Record<string, string | undefined>): Promise<void> {
  const token = resolveToken(env);
  const options = config(env);
  const url = (env.POUNCE_URL ?? '').trim();
  if (url) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error('Invalid POUNCE_URL');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('Invalid POUNCE_URL');
  }
  const bridge = createBridge({
    token,
    url: url || undefined,
    handler: url ? undefined : createProxy(options),
    write: (chunk) => process.stdout.write(chunk),
    log: (message) => console.error('Pounce: ' + message)
  });
  if (options.protocolVersion) bridge.state.protocolVersion = options.protocolVersion;
  const lines = createInterface({input: process.stdin, crlfDelay: Infinity});
  const pending: Promise<void>[] = [];
  lines.on('line', (line) => {
    pending.push(bridge.send(line).catch((error: unknown) => {
      console.error('Pounce: ' + (error instanceof Error ? error.message : String(error)));
    }));
  });
  await new Promise<void>((resolve) => {
    lines.on('close', () => resolve());
  });
  await Promise.all(pending);
}
