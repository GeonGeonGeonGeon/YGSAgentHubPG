// 허브 서버가 직접 코드그래프 MCP(codegraph serve --mcp)에 묻는 작은 클라이언트 (작업 패널 코드 지도, server/code-map.js)
// 폴더마다 프로세스 하나를 띄워 두고 줄 단위 JSON-RPC 로 tools/call. 1분 동안 안 쓰면 닫음
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { codegraphMcpConfig, hasCodegraphIndex } from './codegraph.js';

const IDLE_MS = 60_000;
const START_TIMEOUT_MS = 30_000;
const clients = new Map();

// dir 또는 그 위 폴더 중 .codegraph 색인이 있는 가장 가까운 폴더 (없으면 null)
export function codegraphRootOf(dir) {
  let current = path.resolve(dir);
  for (;;) {
    if (hasCodegraphIndex(current)) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function startClient(root) {
  const server = codegraphMcpConfig(root)?.mcpServers?.codegraph;
  if (!server) throw new Error(`코드그래프 색인이 없습니다: ${root}`);
  const child = spawn(server.command, server.args, { cwd: root, env: { ...process.env, ...server.env }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const pending = new Map();
  let nextId = 1;
  let buffer = '';
  let closed = false;
  const failAll = (error) => {
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      const waiter = message.id !== undefined && pending.get(message.id);
      if (!waiter) continue;
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message ?? '코드그래프 오류'));
      else waiter.resolve(message.result);
    }
  });
  const onEnd = (error) => {
    closed = true;
    clients.delete(root);
    failAll(error ?? new Error('코드그래프 MCP 가 종료되었습니다'));
  };
  child.on('error', onEnd);
  child.on('exit', () => onEnd());
  child.stdin.on('error', () => {});
  const send = (method, params, timeoutMs) => new Promise((resolve, reject) => {
    if (closed) return reject(new Error('코드그래프 MCP 가 종료되었습니다'));
    const id = nextId++;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('코드그래프 응답 시간 초과')); }, timeoutMs);
    pending.set(id, { resolve: (value) => { clearTimeout(timer); resolve(value); }, reject: (error) => { clearTimeout(timer); reject(error); } });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  let idleTimer = null;
  const close = () => {
    clearTimeout(idleTimer);
    clients.delete(root);
    // stdin 을 닫으면 MCP 서버가 스스로 끝남 (cmd /c 를 직접 죽이면 안쪽 node 가 남을 수 있음)
    child.stdin.end();
    setTimeout(() => { if (!closed) child.kill(); }, 3000).unref();
  };
  const touch = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(close, IDLE_MS);
    idleTimer.unref();
  };
  const ready = send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'agenthub', version: '1' } }, START_TIMEOUT_MS)
    .then(() => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`));
  ready.catch(() => close());
  return { ready, send, touch, close };
}

// 도구 결과의 글 (content 의 text 를 이어 붙임)
export async function callCodegraphTool(root, name, args, { timeoutMs = 20_000 } = {}) {
  if (!fs.existsSync(path.join(root, '.codegraph'))) throw new Error(`코드그래프 색인이 없습니다: ${root}`);
  let client = clients.get(root);
  if (!client) {
    client = startClient(root);
    clients.set(root, client);
  }
  client.touch();
  await client.ready;
  const result = await client.send('tools/call', { name, arguments: { ...args, projectPath: root } }, timeoutMs);
  client.touch();
  return (result?.content ?? []).filter((item) => item.type === 'text').map((item) => item.text).join('\n');
}
