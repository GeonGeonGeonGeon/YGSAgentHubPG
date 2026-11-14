import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { apiErrorHandler, catchAsyncRoutes } from './async-routes.js';

test('async 라우트 예외는 500 JSON 응답이 되고 서버는 계속 응답', async () => {
  const app = express();
  catchAsyncRoutes(app);
  app.get('/boom', async () => { throw new TypeError('async boom'); });
  app.get('/sync-boom', () => { throw new Error('sync boom'); });
  app.get('/ok', async (req, res) => res.json({ ok: true }));
  app.use(apiErrorHandler);
  assert.equal(app.get('env'), process.env.NODE_ENV ?? 'development', '인자 하나짜리 app.get 은 설정 조회');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const originalError = console.error;
  console.error = () => {};
  try {
    for (const route of ['/boom', '/sync-boom']) {
      const response = await fetch(base + route);
      assert.equal(response.status, 500);
      assert.match((await response.json()).error, /boom/);
    }
    assert.deepEqual(await (await fetch(`${base}/ok`)).json(), { ok: true });
  } finally {
    console.error = originalError;
    server.close();
  }
});
