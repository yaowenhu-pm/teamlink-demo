import { handleRooms, ROOM_LIMITS } from './rooms.mjs';
import { byteRange, HttpError } from './byte-range.mjs';
import { createWorkersAIInterpreter } from './interpret.mjs';

const schemaQuery = `SELECT COUNT(*) AS n FROM sqlite_schema WHERE
  (type = 'table' AND name IN ('rooms','operation_receipts','ai_usage')) OR
  (type = 'trigger' AND tbl_name = 'rooms' AND name IN ('rooms_receipts_insert','rooms_receipts_update','rooms_receipts_delete')) OR
  (type = 'trigger' AND tbl_name = 'operation_receipts' AND name = 'operation_receipts_guard_update')`;

function reply(data, status, head = false) {
  return new Response(head ? null : JSON.stringify(data), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

// Pages may ignore Range on static files. Mobile players probe the first bytes
// before playback. Only buffer the small, build-time-bounded TeamLink media.
async function media(request, assets) {
  const response = await assets.fetch(request);
  const range = request.headers.get('Range');
  const validator = request.headers.get('If-Range');
  if (response.status !== 200 || request.method !== 'GET' || !range ||
      (validator && validator !== response.headers.get('ETag') && validator !== response.headers.get('Last-Modified'))) return response;

  const body = await response.arrayBuffer();
  const size = body.byteLength;
  const headers = new Headers(response.headers);
  headers.set('Accept-Ranges', 'bytes');
  headers.delete('Content-Encoding');
  try {
    const { start, end } = byteRange(range, size);
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    headers.set('Content-Length', String(end - start + 1));
    return new Response(body.slice(start, end + 1), { status: 206, headers });
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 416) throw error;
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (/^\/media\/[a-z0-9-]+\.(mp4|m4a)$/.test(pathname)) return media(request, env.ASSETS);
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const ai = typeof env.AI?.run === 'function';
    const mode = ai ? 'ai' : 'commands';
    const head = request.method === 'HEAD';
    try {
      if (pathname === '/api/health' || pathname === '/api/ready') {
        if (!head && request.method !== 'GET') return reply({ error: 'Method not allowed' }, 405);
        const ok = pathname === '/api/health' || (typeof env.ROOM_IP_SALT === 'string' &&
          env.ROOM_IP_SALT.length >= 16 && (await env.DB?.prepare(schemaQuery).first('n')) === 7);
        return reply({ ok, mode, provider: ai ? 'workers-ai' : null, roomTtlHours: ROOM_LIMITS.ttlMs / 3600000 },
          ok ? 200 : 503, head);
      }
      const response = await handleRooms(request, env, {
        mode, interpret: ai ? createWorkersAIInterpreter(env.AI) : undefined,
      });
      return response ?? reply({ error: '接口不存在。' }, 404, head);
    } catch {
      return reply({ ok: false, error: '服务暂时不可用，请稍后重试。' }, 503, head);
    }
  },
};
