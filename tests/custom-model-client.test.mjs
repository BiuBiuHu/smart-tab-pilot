import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { classifyPage, tryModelSameGroupJudge } from '../background/classifier.js';

test('both custom model entry points send the fixed client name to the configured endpoint', async (t) => {
  const received = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    received.push({ method: req.method, url: req.url, headers: req.headers, body: JSON.parse(body) });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      choices: [{ message: { content: received.length === 1 ? 'Project Planning' : '{"merges":[[1,2]]}' } }],
      usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
    }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}/v1`;
  const settings = { customBaseUrl: base, customApiKey: 'test-key', customModel: 'test-model' };
  Object.defineProperty(globalThis, 'chrome', {
    configurable: true, value: { storage: { sync: { get: async () => settings } } },
  });
  Object.defineProperty(globalThis, 'LanguageModel', { configurable: true, value: undefined });
  t.after(() => { delete globalThis.chrome; delete globalThis.LanguageModel; });
  const classified = await classifyPage({ title: 'Planning a project', text: 'Synthetic planning page' });
  assert.equal(classified.source, 'custom');
  settings.customBaseUrl = base + '/chat/completions';
  const judgment = await tryModelSameGroupJudge({ clusters: [], candidates: [] });
  assert.deepEqual(judgment, { merges: [[1, 2]] });
  assert.equal(received.length, 2);
  for (const request of received) {
    assert.equal(request.method, 'POST');
    assert.equal(request.url, '/v1/chat/completions');
    assert.equal(request.headers['x-client-name'], 'smarttabpilot');
    assert.equal(request.headers.authorization, 'Bearer test-key');
    assert.equal(request.headers['content-type'], 'application/json');
    assert.equal(request.body.model, 'test-model');
  }
  assert.equal(received[0].body.max_tokens, 32);
  assert.equal(received[1].body.max_tokens, 512);
});

test('Chrome on-device Nano continues to run without sending a network request', async (t) => {
  let prompts = 0;
  Object.defineProperty(globalThis, 'LanguageModel', {
    configurable: true,
    value: {
      availability: async () => 'available',
      create: async () => ({
        prompt: async () => ++prompts === 1 ? 'Project Planning' : '{"merges":[[1,2]]}',
        destroy() {},
      }),
    },
  });
  t.after(() => { delete globalThis.LanguageModel; });
  const network = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Nano must not make a network request');
  });
  assert.equal((await classifyPage({ title: 'Planning', text: 'Synthetic' })).source, 'nano');
  assert.deepEqual(await tryModelSameGroupJudge({ clusters: [], candidates: [] }), { merges: [[1, 2]] });
  assert.equal(network.mock.callCount(), 0);
  assert.equal(prompts, 2);
});
