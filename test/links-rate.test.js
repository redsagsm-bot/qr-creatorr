'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { listen, Client, tmpDir } = require('./helpers');

test('límite de velocidad por IP al crear enlaces (429)', async () => {
  process.env.DATA_DIR = tmpDir();
  process.env.LINK_RATE_LIMIT = '3';
  process.env.LINK_FREE_LIMIT = '100';
  process.env.LINK_ANON_IP_LIMIT = '100';
  const app = require('../server.js');
  const base = await listen(app.server);
  try {
    const c = new Client(base);
    await c.getConfig();
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await c.req('POST', '/api/links', { url: 'https://example.com/' + i })).status);
    assert.deepEqual(codes, [201, 201, 201, 429, 429]);
  } finally { app.server.close(); }
});
