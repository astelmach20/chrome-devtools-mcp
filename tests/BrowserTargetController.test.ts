/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert';
import {describe, it} from 'node:test';

import type {BrowserTarget} from '../src/BrowserManager.js';
import {BrowserTargetController} from '../src/BrowserTargetController.js';
import {BrowserUseClient} from '../src/browserUse.js';

interface Call {
  method: string;
  url: string;
  body?: string;
}

function fakeBrowserUse(): {client: BrowserUseClient; calls: Call[]} {
  const calls: Call[] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({method, url, body: init?.body?.toString()});
    if (method === 'POST') {
      return Response.json({
        id: 'b1',
        cdpUrl: 'https://b1.cdp.example',
        liveUrl: 'https://live.example#b1',
        timeoutAt: '2026-12-02T00:15:00Z',
      });
    }
    if (method === 'PATCH') {
      return Response.json({
        status: 'stopped',
        browserCost: '0.001',
        proxyCost: '0',
      });
    }
    return Response.json({webSocketDebuggerUrl: 'wss://b1.cdp.example/x'});
  };
  return {client: new BrowserUseClient('key', fakeFetch), calls};
}

function setup(connect: () => Promise<unknown> = async () => undefined) {
  const fake = fakeBrowserUse();
  const targets: BrowserTarget[] = [];
  let teardowns = 0;
  const controller = new BrowserTargetController({
    pause: async () => ({[Symbol.dispose]: () => undefined}),
    teardownBrowser: async () => {
      teardowns++;
    },
    setTarget: target => targets.push(target),
    connect,
    createClient: () => fake.client,
  });
  return {controller, calls: fake.calls, targets, teardowns: () => teardowns};
}

describe('BrowserTargetController', () => {
  it('creates, connects and stops a remote browser', async () => {
    const {controller, calls, targets} = setup();
    const opened = await controller.open({
      target: 'remote',
      timeoutMinutes: 5,
    });
    assert.match(opened, /Live view: https:\/\/live\.example#b1/);
    assert.deepStrictEqual(targets.at(-1), {
      kind: 'remote',
      wsEndpoint: 'wss://b1.cdp.example/x',
    });
    assert.deepStrictEqual(JSON.parse(calls[0]?.body ?? ''), {timeout: 5});

    const closed = await controller.close();
    assert.match(closed, /Stopped remote browser b1/);
    assert.deepStrictEqual(targets.at(-1), {kind: 'local'});
    assert.deepStrictEqual(
      calls.map(c => c.method),
      ['POST', 'GET', 'PATCH'],
    );
    assert.strictEqual(controller.remote, undefined);
  });

  it('stops the previous remote browser when switching to local', async () => {
    const {controller, calls} = setup();
    await controller.open({target: 'remote'});
    const opened = await controller.open({target: 'local'});
    assert.match(opened, /Local Chrome selected/);
    assert.match(opened, /Stopped remote browser b1/);
    assert.strictEqual(calls.at(-1)?.method, 'PATCH');
  });

  it('stops the remote browser when connecting fails', async () => {
    const {controller, calls, targets} = setup(async () => {
      throw new Error('connect failed');
    });
    await assert.rejects(controller.open({target: 'remote'}), /connect failed/);
    assert.strictEqual(calls.at(-1)?.method, 'PATCH');
    assert.deepStrictEqual(targets.at(-1), {kind: 'local'});
    assert.strictEqual(controller.remote, undefined);
  });

  it('stops the remote browser on shutdown', async () => {
    const {controller, calls} = setup();
    await controller.open({target: 'remote'});
    await controller.shutdown();
    assert.strictEqual(calls.at(-1)?.method, 'PATCH');
  });

  it('does not call Browser Use when closing a local browser', async () => {
    const {controller, calls, teardowns} = setup();
    const closed = await controller.close();
    assert.match(closed, /Browser closed/);
    assert.strictEqual(calls.length, 0);
    assert.strictEqual(teardowns(), 1);
  });
});
