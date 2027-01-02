// Servidor do controle pelo celular. Só roda enquanto a opção estiver ligada.
import { app } from 'electron';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import * as http from 'node:http';
import { networkInterfaces } from 'node:os';
import * as path from 'node:path';
import { toDataURL } from 'qrcode';

const PORT = 47800;

export interface RemoteHost {
  version(): number;
  playing(): string[];
  library(): { categories: Category[]; sounds: Array<Pick<Sound, 'id' | 'name' | 'image' | 'categoryId' | 'groupId' | 'loop'>> };
  play(id: string): void;
  stop(id: string): void;
  stopAll(): void;
  setLoop(id: string, loop: boolean): void;
}

// Só estes arquivos são servidos; o caminho pedido nunca vira caminho no disco.
const FILES: Record<string, [string, string]> = {
  '/': ['src/remote/index.html', 'text/html; charset=utf-8'],
  '/style.css': ['src/remote/style.css', 'text/css; charset=utf-8'],
  '/remote.js': ['dist/remote/remote.js', 'text/javascript; charset=utf-8'],
};

let server: http.Server | null = null;
let failure = '';

const tokenPath = () => path.join(app.getPath('userData'), 'remote.token');

function newToken(): string {
  const value = randomBytes(16).toString('base64url');
  mkdirSync(path.dirname(tokenPath()), { recursive: true });
  writeFileSync(tokenPath(), value);
  return value;
}

const token = () => (existsSync(tokenPath()) ? readFileSync(tokenPath(), 'utf8') : newToken());

function authorized(request: http.IncomingMessage): boolean {
  const given = Buffer.from(String(request.headers['x-token'] ?? ''));
  const expected = Buffer.from(token());
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function handle(host: RemoteHost, request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://local');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:");

  const send = (status: number, body?: unknown) => {
    response.writeHead(status, body === undefined ? {} : { 'Content-Type': 'application/json' });
    response.end(body === undefined ? undefined : JSON.stringify(body));
  };

  const file = FILES[url.pathname];
  if (file && request.method === 'GET') {
    const content = await readFile(path.join(__dirname, '..', file[0]));
    response.writeHead(200, { 'Content-Type': file[1] });
    response.end(content);
    return;
  }

  if (!url.pathname.startsWith('/api/')) return send(404);
  if (!authorized(request)) return send(401);

  if (request.method === 'GET' && url.pathname === '/api/status') {
    return send(200, { version: host.version(), playing: host.playing() });
  }
  if (request.method === 'GET' && url.pathname === '/api/library') return send(200, host.library());
  if (request.method !== 'POST') return send(405);

  const id = url.searchParams.get('id') ?? '';
  if (url.pathname === '/api/stop-all') host.stopAll();
  else if (!host.library().sounds.some((s) => s.id === id)) return send(404);
  else if (url.pathname === '/api/play') host.play(id);
  else if (url.pathname === '/api/stop') host.stop(id);
  else if (url.pathname === '/api/loop') host.setLoop(id, url.searchParams.get('on') === '1');
  else return send(404);
  send(204);
}

export function start(host: RemoteHost): Promise<void> {
  if (server) return Promise.resolve();
  failure = '';
  const next = http.createServer((request, response) => {
    handle(host, request, response).catch(() => {
      response.writeHead(500);
      response.end();
    });
  });
  server = next;
  return new Promise((resolve) => {
    next.once('error', (error: NodeJS.ErrnoException) => {
      failure =
        error.code === 'EADDRINUSE'
          ? `A porta ${PORT} está em uso por outro programa.`
          : `Não foi possível iniciar o controle pelo celular (${error.message}).`;
      server = null;
      resolve();
    });
    next.listen(PORT, '0.0.0.0', () => resolve());
  });
}

export function stop(): void {
  server?.close();
  server?.closeAllConnections();
  server = null;
  failure = '';
}

/** Troca o código de acesso: quem leu o QR code antigo perde o acesso. */
export const resetToken = () => void newToken();

/** Endereços IPv4 deste PC, com as redes domésticas mais comuns primeiro. */
function addresses(): Array<{ name: string; address: string }> {
  return Object.entries(networkInterfaces())
    .flatMap(([name, list]) =>
      (list ?? [])
        .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
        .map((a) => ({ name, address: a.address })),
    )
    .sort((a, b) => Number(b.address.startsWith('192.168.')) - Number(a.address.startsWith('192.168.')));
}

export async function info(enabled: boolean): Promise<RemoteInfo> {
  if (!server) return { enabled, error: failure, addresses: [] };
  const list = await Promise.all(
    addresses().map(async ({ name, address }) => {
      // O código vai depois do "#", que o navegador não envia nas requisições.
      const url = `http://${address}:${PORT}/#${token()}`;
      return { name, address, url, qr: await toDataURL(url, { width: 240, margin: 2 }) };
    }),
  );
  return { enabled, error: list.length ? '' : 'Este PC não está conectado a uma rede.', addresses: list };
}
