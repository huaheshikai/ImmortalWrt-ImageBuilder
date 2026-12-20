import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';

test('Worker routes build POST to the existing handler', async () => {
  const request = new Request('https://builder.example/api/build', { method: 'POST', headers: { Origin: 'https://builder.example', 'Content-Type': 'application/json' }, body: '{}' });
  const response = await worker.fetch(request, {});
  assert.equal(response.status, 503);
  assert.match(response.headers.get('Content-Type'), /application\/json/);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
});

test('Worker returns JSON errors for unknown APIs and unsupported methods', async () => {
  const response = await worker.fetch(new Request('https://builder.example/api/build'), {});
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('Allow'), 'POST');
  const statusMethod = await worker.fetch(new Request('https://builder.example/api/status', { method: 'POST' }), {});
  assert.equal(statusMethod.status, 405);
  assert.equal(statusMethod.headers.get('Allow'), 'GET');
  const missing = await worker.fetch(new Request('https://builder.example/api/missing'), {});
  assert.equal(missing.status, 404);
  assert.match(missing.headers.get('Content-Type'), /application\/json/);
});

test('Worker delegates static resource requests to its assets binding', async () => {
  const request = new Request('https://builder.example/catalog.json');
  const response = await worker.fetch(request, { ASSETS: { fetch: async incoming => {
    assert.equal(incoming, request);
    return Response.json({ workflows: [] });
  } } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { workflows: [] });
});
