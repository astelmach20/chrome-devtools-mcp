// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import assert from 'node:assert';
import {describe, it} from 'node:test';
import sinon from 'sinon';

import {ActionAnimator} from '../src/ActionAnimator.js';
import {TextSnapshot} from '../src/TextSnapshot.js';
import {click, fill, hover, pressKey} from '../src/tools/input.js';
import {screenshot} from '../src/tools/screenshot.js';
import {takeSnapshot} from '../src/tools/snapshot.js';

import {createMockElementHandle, createMockPuppeteerPage} from './mocks.js';
import {html, withMcpContext} from './utils.js';

describe('ActionAnimator', () => {
  it('tracks cursor position across consecutive coordinate clicks', async () => {
    const pptrPage = createMockPuppeteerPage();
    pptrPage.isClosed.returns(false);
    pptrPage.evaluate.onFirstCall().resolves({x: 100, y: 200});
    pptrPage.evaluate.onSecondCall().resolves({x: 320, y: 410});

    const animator = new ActionAnimator(pptrPage);
    await animator.animate({type: 'click', x: 100.4, y: 199.6});
    await animator.animate({
      type: 'click',
      x: 320,
      y: 410,
      dblClick: true,
    });

    sinon.assert.calledTwice(pptrPage.evaluate);
    sinon.assert.calledWithExactly(
      pptrPage.evaluate.firstCall,
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {
        kind: 'click',
        from: null,
        x: 100,
        y: 200,
        rect: null,
        dblClick: false,
        label: 'Click',
      },
    );
    sinon.assert.calledWithExactly(
      pptrPage.evaluate.secondCall,
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {
        kind: 'click',
        from: {x: 100, y: 200},
        x: 320,
        y: 410,
        rect: null,
        dblClick: true,
        label: 'Double Click',
      },
    );
  });

  it('masks password values and formats fill variants', async () => {
    const pptrPage = createMockPuppeteerPage();
    pptrPage.isClosed.returns(false);
    pptrPage.evaluate.resolves({x: 50, y: 25});
    const {handle} = createMockElementHandle();
    Object.defineProperty(handle, 'frame', {
      value: pptrPage.mainFrame(),
      configurable: true,
    });
    handle.evaluate.resolves({
      x: 50,
      y: 25,
      rect: {left: 10, top: 10, width: 80, height: 30},
      isPassword: true,
    });

    const animator = new ActionAnimator(pptrPage);
    await animator.animate({
      type: 'fill',
      element: handle,
      value: 'super-secret',
      kind: 'text',
    });

    sinon.assert.calledOnceWithExactly(
      pptrPage.evaluate,
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {
        kind: 'fill',
        from: null,
        x: 50,
        y: 25,
        rect: {left: 10, top: 10, width: 80, height: 30},
        label: 'Fill',
        preview: '••••••',
      },
    );
  });

  it('formats toggle, select, upload, and keycap commands', async () => {
    const pptrPage = createMockPuppeteerPage();
    pptrPage.isClosed.returns(false);
    pptrPage.evaluate.resolves(null);
    const {handle} = createMockElementHandle();
    Object.defineProperty(handle, 'frame', {
      value: pptrPage.mainFrame(),
      configurable: true,
    });
    handle.evaluate.resolves({
      x: 40,
      y: 20,
      rect: {left: 0, top: 0, width: 80, height: 40},
      isPassword: false,
    });

    const animator = new ActionAnimator(pptrPage);
    await animator.animate({
      type: 'fill',
      element: handle,
      value: 'true',
      kind: 'toggle',
    });
    await animator.animate({
      type: 'upload_file',
      element: handle,
      fileCount: 2,
    });
    await animator.animate({
      type: 'press_key',
      keys: ['Meta', 'Shift', 'r'],
    });
    await animator.animate({
      type: 'type_text',
      text: 'hello world',
      submitKey: 'Enter',
    });

    sinon.assert.calledWithExactly(
      pptrPage.evaluate.getCall(0),
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {
        kind: 'fill',
        from: null,
        x: 40,
        y: 20,
        rect: {left: 0, top: 0, width: 80, height: 40},
        label: 'Toggle On',
        preview: null,
      },
    );
    sinon.assert.calledWithExactly(
      pptrPage.evaluate.getCall(1),
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {
        kind: 'upload_file',
        from: null,
        x: 40,
        y: 20,
        rect: {left: 0, top: 0, width: 80, height: 40},
        label: 'Upload · 2 files',
      },
    );
    sinon.assert.calledWithExactly(
      pptrPage.evaluate.getCall(2),
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {
        kind: 'press_key',
        keys: ['⌘', '⇧', 'R'],
      },
    );
    sinon.assert.calledWithExactly(
      pptrPage.evaluate.getCall(3),
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {
        kind: 'type_text',
        from: null,
        text: 'hello world',
        submitKey: '↵ Enter',
      },
    );
  });

  it('skips hiding when overlay is not mounted and restores visibility on error', async () => {
    const pptrPage = createMockPuppeteerPage();
    pptrPage.isClosed.returns(false);
    pptrPage.evaluate.resolves(null);

    const animator = new ActionAnimator(pptrPage);

    const unmountedResult = await animator.withHiddenOverlay(async () => 'ok');
    assert.strictEqual(unmountedResult, 'ok');
    sinon.assert.notCalled(pptrPage.evaluate);

    await animator.animate({type: 'snapshot'});
    pptrPage.evaluate.resetHistory();

    await assert.rejects(
      () =>
        animator.withHiddenOverlay(async () => {
          throw new Error('capture failed');
        }),
      /capture failed/,
    );
    // Once to hide, once in finally to restore.
    sinon.assert.calledTwice(pptrPage.evaluate);

    // Main-frame navigation resets mounted state so no extra evaluate occurs.
    pptrPage.evaluate.resetHistory();
    pptrPage.emit('framenavigated', pptrPage.mainFrame());
    await animator.withHiddenOverlay(async () => 'clean');
    sinon.assert.notCalled(pptrPage.evaluate);
  });

  it('ignores evaluation errors, aborted signals, and calls after dispose', async () => {
    const pptrPage = createMockPuppeteerPage();
    pptrPage.isClosed.returns(false);
    pptrPage.evaluate.rejects(new Error('Execution context was destroyed'));

    const animator = new ActionAnimator(pptrPage);
    await animator.animate({type: 'snapshot'});
    sinon.assert.calledOnce(pptrPage.evaluate);

    const controller = new AbortController();
    controller.abort(new Error('cancelled'));
    pptrPage.evaluate.resetHistory();
    await animator.animate({type: 'snapshot'}, {signal: controller.signal});
    sinon.assert.notCalled(pptrPage.evaluate);

    animator.dispose();
    await animator.animate({type: 'snapshot'});
    sinon.assert.notCalled(pptrPage.evaluate);
    sinon.assert.calledOnce(pptrPage.off);
  });

  it('tracks adaptive thinking timeout and clears working indicator on dispose', async () => {
    const clock = sinon.useFakeTimers({now: 1000, toFake: ['Date']});
    const pptrPage = createMockPuppeteerPage();
    pptrPage.isClosed.returns(false);
    pptrPage.evaluate.resolves(null);

    const animator = new ActionAnimator(pptrPage);
    await animator.animate({type: 'working_start', label: 'Click'});
    await animator.animate({type: 'working_end', success: true});

    sinon.assert.calledWithExactly(
      pptrPage.evaluate.getCall(0),
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {
        kind: 'working_start',
        label: 'Working · Click',
      },
    );
    sinon.assert.calledWithExactly(
      pptrPage.evaluate.getCall(1),
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {
        kind: 'working_end',
        success: true,
        thinkingTimeoutMs: 18_000,
      },
    );

    // Simulate a fast 2s agent cadence (e.g. Claude / Codex): adapts down to 10s floor.
    clock.tick(2_000);
    await animator.animate({type: 'working_start', label: 'Hover'});
    await animator.animate({type: 'working_end', success: true});

    sinon.assert.calledWithExactly(
      pptrPage.evaluate.getCall(3),
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {
        kind: 'working_end',
        success: true,
        thinkingTimeoutMs: 10_000,
      },
    );

    // Simulate a 25s deep-thinking gap: adapts up to 37.5s (1.5x).
    clock.tick(25_000);
    await animator.animate({type: 'working_start', label: 'Fill'});
    await animator.animate({type: 'working_end', success: true});

    sinon.assert.calledWithExactly(
      pptrPage.evaluate.getCall(5),
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {
        kind: 'working_end',
        success: true,
        thinkingTimeoutMs: 37_500,
      },
    );

    pptrPage.evaluate.resetHistory();
    animator.dispose();
    sinon.assert.calledOnce(pptrPage.evaluate);
  });

  it('formats tab_focus, resize, emulate, dialog, script, inspect, and status commands', async () => {
    const pptrPage = createMockPuppeteerPage();
    pptrPage.isClosed.returns(false);
    pptrPage.evaluate.resolves(null);
    const {handle} = createMockElementHandle();
    Object.defineProperty(handle, 'frame', {
      value: pptrPage.mainFrame(),
      configurable: true,
    });
    handle.evaluate.resolves({
      x: 40,
      y: 20,
      rect: {left: 0, top: 0, width: 80, height: 40},
      isPassword: false,
    });

    const animator = new ActionAnimator(pptrPage);
    await animator.animate({type: 'tab_focus', pageId: 2, title: 'Docs'});
    await animator.animate({type: 'resize', width: 1280, height: 720});
    await animator.animate({type: 'emulate', summary: 'Dark · Slow 3G'});
    await animator.animate({type: 'dialog', action: 'accept'});
    await animator.animate({type: 'script', elements: [handle]});
    await animator.animate({
      type: 'inspect',
      element: handle,
      label: 'Inspect · CSS',
    });
    await animator.animate({
      type: 'status',
      label: 'Mock · /api/*',
      tone: 'warning',
    });

    sinon.assert.calledWithExactly(
      pptrPage.evaluate.getCall(0),
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {kind: 'tab_focus', label: 'Tab #2 · Docs', cursor: null},
    );
    sinon.assert.calledWithExactly(
      pptrPage.evaluate.getCall(1),
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {kind: 'resize', label: 'Resize · 1280×720'},
    );
    sinon.assert.calledWithExactly(
      pptrPage.evaluate.getCall(2),
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {kind: 'emulate', label: 'Emulate · Dark · Slow 3G'},
    );
    sinon.assert.calledWithExactly(
      pptrPage.evaluate.getCall(3),
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {kind: 'dialog', label: '✓ Dialog Accepted', accepted: true},
    );
    sinon.assert.calledWithExactly(
      pptrPage.evaluate.getCall(4),
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {kind: 'script', rects: [{left: 0, top: 0, width: 80, height: 40}]},
    );
    sinon.assert.calledWithExactly(
      pptrPage.evaluate.getCall(5),
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {
        kind: 'inspect',
        rect: {left: 0, top: 0, width: 80, height: 40},
        label: 'Inspect · CSS',
      },
    );
    sinon.assert.calledWithExactly(
      pptrPage.evaluate.getCall(6),
      sinon.match.func,
      '__chrome_devtools_mcp_overlay__',
      {kind: 'status', label: 'Mock · /api/*', color: '#f59e0b'},
    );
  });

  it('mounts Shadow DOM overlay outside body and stays hidden from accessibility snapshots', async () => {
    await withMcpContext(
      async (response, context, args) => {
        const mcpPage = context.getSelectedMcpPage();
        const page = mcpPage.pptrPage;
        await page.setContent(html`
          <button
            id="btn"
            onclick="this.textContent = 'Clicked!'"
          >
            Press me
          </button>
          <input
            id="field"
            type="text"
            aria-label="Name"
          />
        `);
        mcpPage.textSnapshot = await TextSnapshot.create(mcpPage);

        const buttonNode = [...mcpPage.textSnapshot.idToNode.values()].find(
          node => node.role === 'button',
        );
        const inputNode = [...mcpPage.textSnapshot.idToNode.values()].find(
          node => node.role === 'textbox',
        );
        assert.ok(buttonNode);
        assert.ok(inputNode);

        await hover(args).handler(
          {params: {uid: buttonNode.id}, page: mcpPage},
          response,
          context,
        );
        await click(args).handler(
          {params: {uid: buttonNode.id}, page: mcpPage},
          response,
          context,
        );
        await fill(args).handler(
          {params: {uid: inputNode.id, value: 'Ada'}, page: mcpPage},
          response,
          context,
        );
        await pressKey(args).handler(
          {params: {key: ['Enter']}, page: mcpPage},
          response,
          context,
        );
        await takeSnapshot(args).handler(
          {params: {}, page: mcpPage},
          response,
          context,
        );
        await screenshot(args).handler(
          {params: {format: 'png'}, page: mcpPage},
          response,
          context,
        );

        const overlayState = await page.evaluate(() => {
          const host = document.getElementById(
            '__chrome_devtools_mcp_overlay__',
          );
          const field = document.getElementById('field');
          return {
            exists: Boolean(host),
            parentTag: host?.parentElement?.tagName,
            inBody: Boolean(host && document.body.contains(host)),
            ariaHidden: host?.getAttribute('aria-hidden'),
            hasShadowRoot: Boolean(host?.shadowRoot),
            hasCursor: Boolean(host?.shadowRoot?.getElementById('cursor')),
            buttonText: document.getElementById('btn')?.textContent,
            inputValue: field instanceof HTMLInputElement ? field.value : null,
          };
        });

        assert.deepStrictEqual(overlayState, {
          exists: true,
          parentTag: 'HTML',
          inBody: false,
          ariaHidden: 'true',
          hasShadowRoot: true,
          hasCursor: true,
          buttonText: 'Clicked!',
          inputValue: 'Ada',
        });

        // Overlay must not appear in the accessibility tree snapshot.
        const freshSnapshot = await TextSnapshot.create(mcpPage);
        const allNames = [...freshSnapshot.idToNode.values()]
          .map(node => node.name ?? '')
          .join(' ');
        assert.ok(!allNames.includes('Screenshot'));
        assert.ok(!allNames.includes('Snapshot'));
      },
      {},
      {actionAnimations: true},
    );
  });
});
