import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { fetchVisionAsset, PART_BYTES } from '../web/gesture-parts.mjs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import worker from '../worker/cloudflare.mjs';
import { createWorkersAIInterpreter } from '../worker/interpret.mjs';
import { SqliteD1 } from '../server/sqlite-d1.mjs';
import { createScene, SCENE_LIMITS } from '../web/scene-model.mjs';

const origin = 'https://teamlink.example';
const sample = JSON.stringify({ supported: true, patch: { birds: 5, wind: 0.1 }, reply: '调整飞鸟和风力。' });
function environment(t, AI) {
  const DB = new SqliteD1(':memory:', { migrationsDir: fileURLToPath(new URL('../drizzle/', import.meta.url)) });
  t.after(() => DB.close());
  return { DB, ROOM_IP_SALT: 'fixture-for-pages-only', AI };
}
function api(env, path, token, data) {
  const headers = { origin, 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  return worker.fetch(new Request(origin + path, { method: data ? 'POST' : 'GET', headers, body: JSON.stringify(data) }), env);
}

test('Pages keeps assets on CDN, distinguishes liveness, schema readiness and offline commands', async t => {
  const env = environment(t);
  assert.equal((await api({}, '/api/health')).status, 200);
  assert.equal((await api({ DB: env.DB }, '/api/ready')).status, 503);
  assert.deepEqual(await (await api(env, '/api/ready')).json(), { ok: true, mode: 'commands', provider: null, roomTtlHours: 6 });
  assert.equal((await api(env, '/api/missing')).status, 404);
  const assets = { ASSETS: { fetch: r => new Response(new URL(r.url).pathname) } };
  assert.equal(await (await api(assets, '/gesture/')).text(), '/gesture/');
  const room = await (await api(env, '/api/rooms', null, {})).json();
  const edited = await (await api(env, '/api/rooms/' + room.id, room.token,
    { nonce: 'direct', expectedRevision: 0, patch: { hour: 22 } })).json();
  assert.equal(edited.scene.hour, 22);
  assert.equal(edited.mode, 'commands');
  env.DB.database.exec('DROP TRIGGER rooms_receipts_update');
  assert.equal((await api(env, '/api/ready')).status, 503);
});

test('Pages invokes the binding once, passes only editable numbers and the instruction, and shares verified changes', async t => {
  const calls = [];
  const env = environment(t, { run: async (...args) => { calls.push(args); return { response: sample }; } });
  const health = await (await api(env, '/api/health')).json();
  assert.equal(health.provider, 'workers-ai');
  const room = await (await api(env, '/api/rooms', null, {})).json();
  const path = '/api/rooms/' + room.id;
  const operation = { nonce: 'ai-edit', expectedRevision: 0, text: '把鸟改成五只，风调到百分之十' };
  const response = await api(env, path, room.token, operation);
  assert.equal(response.status, 200);
  const state = await response.json();
  assert.equal(state.receipt.kind, 'instruction');
  assert.equal(state.scene.birds, 5);
  assert.equal(state.scene.wind, 0.1);
  assert.equal(state.revision, 2);
  assert.deepEqual((await (await api(env, path, room.token)).json()).scene, state.scene);
  assert.equal((await api(env, path)).status, 401);
  assert.equal((await (await api(env, path, room.token, operation)).json()).receipt.replayed, true);
  assert.equal(calls.length, 1);
  const [[model, input]] = calls;
  assert.equal(model, '@cf/openai/gpt-oss-20b');
  assert.equal(input.stream, false);
  const payload = JSON.parse(input.messages[1].content);
  assert.deepEqual(Object.keys(payload).sort(), ['currentScene', 'instruction']);
  assert.deepEqual(Object.keys(payload.currentScene).sort(), Object.keys(SCENE_LIMITS).sort());
  assert.equal(payload.instruction, operation.text);
  assert.equal(JSON.stringify(input).includes(room.token), false);
});

test('only final, validated model data can change the scene', async () => {
  const run = result => createWorkersAIInterpreter({ run: async () => result })('五只鸟', createScene());
  for (const result of [
    { choices: [{ message: { content: sample }, finish_reason: 'stop' }] },
    { status: 'completed', output: [{ type: 'reasoning' }, { type: 'message', role: 'assistant',
      content: [{ type: 'output_text', text: sample }] }] },
  ]) assert.deepEqual((await run(result)).patch, { birds: 5, wind: 0.1 });
  for (const result of [
    null, { response: sample, tool_calls: [{}] }, { response: sample, status: 'incomplete' },
    { choices: [{ message: { content: sample }, finish_reason: 'length' }] },
    { output: [{ type: 'reasoning', text: sample }] }, { response: ' '.repeat(33000) + sample },
    { response: sample.replace('"birds":5', '"birds":999') },
    { response: sample.replace('"birds":5', '"url":"https://example.org"') },
  ]) await assert.rejects(run(result), { code: 'BAD_MODEL_RESULT' });
  let attempts = 0;
  const interpret = createWorkersAIInterpreter({ run: async () => { attempts++; throw Error('private binding diagnostics'); } });
  assert.equal((await interpret('回到之前', createScene())).supported, false);
  await assert.rejects(interpret('a'.repeat(401), createScene()), { code: 'BAD_MODEL_RESULT' });
  await assert.rejects(interpret('五只鸟', createScene()), error => error.code === 'API_UNAVAILABLE' && !error.message.includes('private'));
  assert.equal(attempts, 1);
});

test('exhausted binding leaves the room editable and the failed nonce final', async t => {
  let calls = 0;
  const env = environment(t, { run: async () => { calls++; throw Error('quota exceeded'); } });
  const room = await (await api(env, '/api/rooms', null, {})).json();
  const path = '/api/rooms/' + room.id;
  const operation = { nonce: 'limit', expectedRevision: 0, text: '改成夜晚' };
  const response = await api(env, path, room.token, operation);
  assert.equal(response.status, 503);
  const { current } = await response.json();
  assert.deepEqual(current.scene, room.scene);
  assert.equal(current.receipt.kind, 'failed');
  assert.match(current.receipt.reply, /直接调景/);
  await api(env, path, room.token, operation);
  assert.equal(calls, 1);
  env.DB.database.exec('UPDATE rooms SET next_message_at = 0');
  const edited = await api(env, path, room.token, { nonce: 'edit', expectedRevision: current.revision, patch: { hour: 12 } });
  assert.equal((await edited.json()).scene.hour, 12);
});

test('Pages supports mobile media probes, seeking, missing ranges and upstream partial responses', async () => {
  const url = origin + '/media/teamlink-intro-v3.mp4';
  const assets = { fetch: async () => new Response('abcdefgh', { headers: { 'Content-Type': 'video/mp4', ETag: '"clip"' } }) };
  const get = (headers, ASSETS = assets) => worker.fetch(new Request(url, { headers }), { ASSETS });
  for (const [range, expected, bytes] of [['bytes=0-1','ab','0-1'],['bytes=5-','fgh','5-7'],['bytes=-3','fgh','5-7']]) {
    const part = await get({ range });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('Content-Range'), 'bytes ' + bytes + '/8');
    assert.equal(part.headers.get('Content-Type'), 'video/mp4');
    assert.equal(await part.text(), expected);
  }
  assert.equal((await get({ range: 'bytes=8-' })).status, 416);
  assert.equal((await get({ range: 'bytes=0-1', 'If-Range': '"older"' })).status, 200);
  assert.equal(await (await get({})).text(), 'abcdefgh');
  const partial = new Response('cd', { status: 206 });
  assert.equal(await get({ range: 'bytes=2-3' }, { fetch: async () => partial }), partial);
});

test('vision parts reconstruct exact bytes in order and retry only interrupted parts', async () => {
  const original = Buffer.alloc(PART_BYTES * 4 + 22);
  for (let i = 0; i < original.length; i++) original[i] = i % 251;
  const asset = { bytes: original.length, sha256: 'a'.repeat(64) };
  const url = origin + '/vendor/hand-vision/hand_landmarker.task';
  const attempts = Array(5).fill(0);
  const options = { signal: new AbortController().signal };
  const response = fetchVisionAsset(url, options, asset, { enabled: true, async fetchImpl(partUrl, init) {
    const location = new URL(partUrl);
    assert.equal(location.origin, origin);
    const part = Number(location.pathname.match(/-(\d+)\.bin$/)[1]);
    attempts[part]++;
    if (part === 1 && attempts[part] === 1) throw new TypeError('interrupted');
    if (part === 2 && attempts[part] === 1) return new Response(gzipSync('truncated'));
    assert.equal(init.cache, attempts[part] === 1 ? 'default' : 'reload');
    return new Response(gzipSync(original.subarray(part * PART_BYTES, (part + 1) * PART_BYTES)));
  } });
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), original);
  assert.deepEqual(attempts, [1, 2, 2, 1, 1]);
  const fallback = await fetchVisionAsset(url, options, asset, { enabled: false, fetchImpl: value => value });
  assert.equal(fallback, url);
});

test('vision part failures stay bounded and a cancelled load stops outstanding requests', async () => {
  for (const interrupt of [true, false]) {
    const controller = new AbortController();
    let calls = 0;
    const response = fetchVisionAsset(origin + '/vision.wasm', { signal: controller.signal },
      { bytes: 10, sha256: 'f'.repeat(64) }, { enabled: true, async fetchImpl() {
        calls++;
        if (interrupt) controller.abort();
        throw Error('not available');
      } });
    await assert.rejects(response.arrayBuffer());
    assert.equal(calls, interrupt ? 1 : 3);
  }
});
