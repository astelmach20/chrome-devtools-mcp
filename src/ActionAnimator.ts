// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import type {ElementHandle, Frame, Page} from './third_party/browser.js';
import {logger} from './utils/logger.js';
import {raceWithSignal} from './utils/raceWithSignal.js';

export type NavigationAnimationType = 'url' | 'back' | 'forward' | 'reload';

export type PageActionAnimation =
  | {
      type: 'click';
      element?: ElementHandle<Element>;
      x?: number;
      y?: number;
      dblClick?: boolean;
      label?: string;
    }
  | {
      type: 'hover';
      element: ElementHandle<Element>;
    }
  | {
      type: 'fill';
      element: ElementHandle<Element>;
      value?: string;
      kind?: 'text' | 'select' | 'toggle';
    }
  | {
      type: 'type_text';
      text: string;
      submitKey?: string;
    }
  | {
      type: 'press_key';
      keys: string[];
    }
  | {
      type: 'drag';
      from: ElementHandle<Element>;
      to: ElementHandle<Element>;
    }
  | {
      type: 'upload_file';
      element: ElementHandle<Element>;
      fileCount: number;
    }
  | {
      type: 'screenshot';
      element?: ElementHandle<Element>;
      fullPage?: boolean;
    }
  | {
      type: 'snapshot';
    }
  | {
      type: 'navigate_start';
      navigationType: NavigationAnimationType;
      url?: string;
    }
  | {
      type: 'navigate_end';
      navigationType: NavigationAnimationType;
    }
  | {
      type: 'wait_start';
      text: string[];
    }
  | {
      type: 'wait_end';
      found: boolean;
    }
  | {
      type: 'working_start';
      label: string;
    }
  | {
      type: 'working_end';
      success: boolean;
    }
  | {
      type: 'tab_focus';
      pageId: number;
      title?: string;
    }
  | {
      type: 'resize';
      width: number;
      height: number;
    }
  | {
      type: 'emulate';
      summary: string;
    }
  | {
      type: 'dialog';
      action: 'accept' | 'dismiss';
    }
  | {
      type: 'script';
      elements?: Array<ElementHandle<Element>>;
    }
  | {
      type: 'inspect';
      element?: ElementHandle<Element>;
      label: string;
    }
  | {
      type: 'status';
      label: string;
      tone?: 'info' | 'accent' | 'success' | 'warning';
    };

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface TargetGeometry {
  x: number;
  y: number;
  rect: Rect;
  isPassword: boolean;
}

interface Point {
  x: number;
  y: number;
}

type OverlayCommand =
  | {
      kind: 'click';
      from: Point | null;
      x: number;
      y: number;
      rect: Rect | null;
      dblClick: boolean;
      label: string;
    }
  | {
      kind: 'hover';
      from: Point | null;
      x: number;
      y: number;
      rect: Rect;
    }
  | {
      kind: 'fill';
      from: Point | null;
      x: number;
      y: number;
      rect: Rect;
      label: string;
      preview: string | null;
    }
  | {
      kind: 'type_text';
      from: Point | null;
      text: string;
      submitKey: string | null;
    }
  | {
      kind: 'press_key';
      keys: string[];
    }
  | {
      kind: 'drag';
      from: Point | null;
      startX: number;
      startY: number;
      startRect: Rect;
      endX: number;
      endY: number;
      endRect: Rect;
    }
  | {
      kind: 'upload_file';
      from: Point | null;
      x: number;
      y: number;
      rect: Rect;
      label: string;
    }
  | {
      kind: 'screenshot';
      rect: Rect | null;
      fullPage: boolean;
    }
  | {
      kind: 'snapshot';
    }
  | {
      kind: 'navigate_start';
      label: string;
    }
  | {
      kind: 'navigate_end';
      cursor: Point | null;
    }
  | {
      kind: 'wait_start';
      label: string;
    }
  | {
      kind: 'wait_end';
      found: boolean;
    }
  | {
      kind: 'working_start';
      label: string;
    }
  | {
      kind: 'working_end';
      success: boolean;
      thinkingTimeoutMs: number;
    }
  | {
      kind: 'tab_focus';
      label: string;
      cursor: Point | null;
    }
  | {
      kind: 'resize';
      label: string;
    }
  | {
      kind: 'emulate';
      label: string;
    }
  | {
      kind: 'dialog';
      label: string;
      accepted: boolean;
    }
  | {
      kind: 'script';
      rects: Rect[];
    }
  | {
      kind: 'inspect';
      rect: Rect | null;
      label: string;
    }
  | {
      kind: 'status';
      label: string;
      color: string;
    };

const OVERLAY_HOST_ID = '__chrome_devtools_mcp_overlay__';
const ANIMATION_TIMEOUT_MS = 1_500;
const DEFAULT_THINKING_TIMEOUT_MS = 30_000;
const MIN_THINKING_TIMEOUT_MS = 20_000;
const MAX_THINKING_TIMEOUT_MS = 45_000;
const MAX_PREVIEW_GRAPHEMES = 36;
const GRAPHEME_SEGMENTER = new Intl.Segmenter('en', {granularity: 'grapheme'});

function truncateGraphemes(text: string, maxLength: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  const segments = [...GRAPHEME_SEGMENTER.segment(normalized)];
  if (segments.length <= maxLength) {
    return normalized;
  }
  return `${segments
    .slice(0, maxLength - 1)
    .map(segment => segment.segment)
    .join('')}…`;
}

function formatKeyCap(key: string): string {
  switch (key) {
    case 'Meta':
      return '⌘';
    case 'Control':
      return '⌃';
    case 'Alt':
      return '⌥';
    case 'Shift':
      return '⇧';
    case 'Enter':
      return '↵ Enter';
    case 'Tab':
      return '⇥ Tab';
    case 'Escape':
      return '⎋ Esc';
    case 'Backspace':
      return '⌫';
    case 'Delete':
      return '⌦ Del';
    case 'ArrowUp':
      return '↑';
    case 'ArrowDown':
      return '↓';
    case 'ArrowLeft':
      return '←';
    case 'ArrowRight':
      return '→';
    case ' ':
    case 'Space':
      return 'Space';
    default:
      return key.length === 1 ? key.toUpperCase() : key;
  }
}

function formatNavigationLabel(
  navigationType: NavigationAnimationType,
  url?: string,
): string {
  switch (navigationType) {
    case 'back':
      return '← Back';
    case 'forward':
      return 'Forward →';
    case 'reload':
      return '↻ Reload';
    case 'url': {
      if (!url) {
        return 'Navigating…';
      }
      try {
        const parsed = new URL(url);
        return `Navigating · ${truncateGraphemes(parsed.host || url, 28)}`;
      } catch {
        return `Navigating · ${truncateGraphemes(url, 28)}`;
      }
    }
  }
}

async function runBounded<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
): Promise<T | undefined> {
  if (signal?.aborted) {
    return undefined;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>(resolve => {
    timer = setTimeout(() => resolve(undefined), ANIMATION_TIMEOUT_MS);
    timer.unref?.();
  });
  try {
    const raced = Promise.race([promise, timeout]);
    return signal ? await raceWithSignal(raced, signal) : await raced;
  } catch (error) {
    logger?.('Action animation skipped', error);
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Browser-executed function that ensures the Shadow DOM overlay exists on
 * `document.documentElement` (outside `document.body` so body MutationObservers
 * are unaffected) and plays the requested animation command.
 */
async function executeOverlayCommandInPage(
  hostId: string,
  command: OverlayCommand,
): Promise<Point | null> {
  const docEl = document.documentElement;
  if (!docEl) {
    return null;
  }

  const OVERLAY_CSS = `
    :host {
      all: initial;
      position: fixed !important;
      inset: 0 !important;
      width: 100vw !important;
      height: 100vh !important;
      pointer-events: none !important;
      z-index: 2147483647 !important;
      overflow: visible !important;
      contain: layout style !important;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    }
    .layer {
      position: fixed;
      inset: 0;
      pointer-events: none;
      overflow: hidden;
    }
    .cursor-wrap {
      position: fixed;
      left: 0;
      top: 0;
      pointer-events: none;
      will-change: transform, opacity;
      opacity: 0;
      transition: opacity 220ms ease;
      z-index: 20;
    }
    .cursor-wrap.visible {
      opacity: 1;
    }
    .cursor-wrap.idle {
      opacity: 0.38;
    }
    .cursor-svg {
      display: block;
      width: 24px;
      height: 24px;
      transform: translate(-3px, -2px);
      transform-origin: 3px 2px;
      filter: drop-shadow(0 3px 8px rgba(15, 23, 42, 0.35))
        drop-shadow(0 0 6px rgba(37, 99, 235, 0.35));
    }
    .cursor-badge {
      position: absolute;
      left: 18px;
      top: 18px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 9px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.9);
      color: #f8fafc;
      font-size: 11px;
      font-weight: 600;
      line-height: 1.2;
      letter-spacing: 0.01em;
      white-space: nowrap;
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 6px 18px rgba(15, 23, 42, 0.28);
      backdrop-filter: blur(8px);
      opacity: 0;
      transform: translateY(3px) scale(0.95);
      transition: opacity 150ms ease, transform 150ms ease;
    }
    .cursor-badge.shown {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
    .cursor-badge.flip-x {
      left: auto;
      right: 12px;
    }
    .cursor-badge.flip-y {
      top: auto;
      bottom: 14px;
    }
    .badge-dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: #3b82f6;
      box-shadow: 0 0 8px currentColor;
      flex-shrink: 0;
    }
    .trail-dot {
      position: fixed;
      left: 0;
      top: 0;
      width: 7px;
      height: 7px;
      margin-left: -3.5px;
      margin-top: -3.5px;
      border-radius: 999px;
      background: rgba(59, 130, 246, 0.45);
      pointer-events: none;
      z-index: 15;
    }
    .ripple {
      position: fixed;
      left: 0;
      top: 0;
      width: 14px;
      height: 14px;
      margin-left: -7px;
      margin-top: -7px;
      border-radius: 999px;
      border: 2.5px solid #3b82f6;
      background: rgba(59, 130, 246, 0.16);
      box-shadow: 0 0 12px rgba(59, 130, 246, 0.45);
      pointer-events: none;
      z-index: 16;
    }
    .highlight {
      position: fixed;
      border-radius: 8px;
      border: 2px solid #3b82f6;
      background: rgba(59, 130, 246, 0.1);
      box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.14);
      box-sizing: border-box;
      pointer-events: none;
      overflow: hidden;
      z-index: 10;
    }
    .highlight-shimmer {
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      height: 3px;
      background: linear-gradient(90deg, transparent, #38bdf8, #0ea5e9, transparent);
    }
    .hud-bottom {
      position: fixed;
      left: 50%;
      bottom: 26px;
      transform: translateX(-50%);
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 8px 14px;
      border-radius: 12px;
      background: rgba(15, 23, 42, 0.9);
      color: #f8fafc;
      font-size: 13px;
      font-weight: 600;
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 12px 32px rgba(15, 23, 42, 0.34);
      backdrop-filter: blur(10px);
      z-index: 25;
      max-width: min(80vw, 480px);
    }
    .keycap {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 26px;
      height: 26px;
      padding: 0 8px;
      border-radius: 7px;
      background: linear-gradient(180deg, rgba(51, 65, 85, 0.95), rgba(30, 41, 59, 0.95));
      border: 1px solid rgba(255, 255, 255, 0.22);
      border-bottom-width: 2.5px;
      color: #f8fafc;
      font-size: 12px;
      font-weight: 700;
      box-shadow: 0 2px 4px rgba(0, 0, 0, 0.25);
    }
    .key-sep {
      color: rgba(148, 163, 184, 0.9);
      font-size: 12px;
      font-weight: 600;
    }
    .typing-caret {
      width: 2px;
      height: 15px;
      border-radius: 1px;
      background: #38bdf8;
      box-shadow: 0 0 8px #38bdf8;
    }
    .typing-text {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: #e2e8f0;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12.5px;
      font-weight: 500;
    }
    .drag-svg {
      position: fixed;
      inset: 0;
      width: 100vw;
      height: 100vh;
      pointer-events: none;
      z-index: 12;
    }
    .shutter-flash {
      position: fixed;
      inset: 0;
      background: #ffffff;
      pointer-events: none;
      z-index: 18;
    }
    .viewfinder {
      position: fixed;
      pointer-events: none;
      z-index: 19;
    }
    .vf-corner {
      position: absolute;
      width: 18px;
      height: 18px;
      border-color: #3b82f6;
      border-style: solid;
      border-width: 0;
      filter: drop-shadow(0 0 6px rgba(59, 130, 246, 0.6));
    }
    .vf-tl { top: 0; left: 0; border-top-width: 3px; border-left-width: 3px; border-top-left-radius: 4px; }
    .vf-tr { top: 0; right: 0; border-top-width: 3px; border-right-width: 3px; border-top-right-radius: 4px; }
    .vf-bl { bottom: 0; left: 0; border-bottom-width: 3px; border-left-width: 3px; border-bottom-left-radius: 4px; }
    .vf-br { bottom: 0; right: 0; border-bottom-width: 3px; border-right-width: 3px; border-bottom-right-radius: 4px; }
    .scanline {
      position: fixed;
      left: 0;
      right: 0;
      top: 0;
      height: 64px;
      background: linear-gradient(
        180deg,
        rgba(6, 182, 212, 0) 0%,
        rgba(6, 182, 212, 0.14) 70%,
        rgba(6, 182, 212, 0.55) 100%
      );
      border-bottom: 2px solid rgba(34, 211, 238, 0.85);
      box-shadow: 0 4px 16px rgba(6, 182, 212, 0.35);
      pointer-events: none;
      z-index: 17;
    }
    .nav-bar {
      position: fixed;
      left: 0;
      top: 0;
      height: 3px;
      width: 100vw;
      transform-origin: left center;
      background: linear-gradient(90deg, #2563eb, #38bdf8, #818cf8);
      box-shadow: 0 0 10px rgba(56, 189, 248, 0.65);
      pointer-events: none;
      z-index: 30;
    }
    .status-pill {
      position: fixed;
      right: 16px;
      top: 16px;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 6px 12px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.9);
      color: #f8fafc;
      font-size: 12px;
      font-weight: 600;
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 8px 22px rgba(15, 23, 42, 0.28);
      backdrop-filter: blur(8px);
      z-index: 26;
    }
    .status-pill.bottom {
      top: auto;
      bottom: 16px;
    }
    .upload-arrow {
      position: fixed;
      left: 0;
      top: 0;
      width: 28px;
      height: 28px;
      margin-left: -14px;
      margin-top: -14px;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 999px;
      background: rgba(245, 158, 11, 0.92);
      color: #ffffff;
      font-size: 15px;
      font-weight: 800;
      box-shadow: 0 4px 14px rgba(245, 158, 11, 0.5);
      z-index: 19;
    }
    .working-frame {
      position: fixed;
      inset: 0;
      pointer-events: none;
      opacity: 0;
      transition: opacity 240ms ease, box-shadow 260ms ease;
      z-index: 5;
    }
    .working-frame.active {
      opacity: 1;
      box-shadow: inset 0 0 0 2.5px rgba(59, 130, 246, 0.62),
        inset 0 0 22px rgba(59, 130, 246, 0.14);
      animation: agy-breathe 1.6s ease-in-out infinite;
    }
    .working-frame.thinking {
      opacity: 0.72;
      box-shadow: inset 0 0 0 2px rgba(99, 102, 241, 0.42),
        inset 0 0 14px rgba(99, 102, 241, 0.09);
      animation: agy-breathe 2.4s ease-in-out infinite;
    }
    .working-pill {
      position: fixed;
      left: 16px;
      bottom: 16px;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 6px 12px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.9);
      color: #f8fafc;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.01em;
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.3);
      backdrop-filter: blur(8px);
      opacity: 0;
      transform: translateY(6px) scale(0.96);
      transition: opacity 180ms ease, transform 180ms ease;
      z-index: 28;
    }
    .working-pill.visible {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
    .spinner {
      width: 11px;
      height: 11px;
      border-radius: 999px;
      border: 2px solid rgba(56, 189, 248, 0.25);
      border-top-color: #38bdf8;
      animation: agy-spin 0.75s linear infinite;
      flex-shrink: 0;
    }
    .thinking-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: #818cf8;
      box-shadow: 0 0 8px #818cf8;
      animation: agy-pulse 1.3s ease-in-out infinite;
      flex-shrink: 0;
    }
    .error-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: #f43f5e;
      box-shadow: 0 0 8px #f43f5e;
      flex-shrink: 0;
    }
    .focus-frame {
      position: fixed;
      inset: 0;
      pointer-events: none;
      box-sizing: border-box;
      border: 3px solid #10b981;
      box-shadow: inset 0 0 24px rgba(16, 185, 129, 0.22);
      z-index: 18;
    }
    @keyframes agy-spin {
      to { transform: rotate(360deg); }
    }
    @keyframes agy-breathe {
      0%, 100% { opacity: 0.65; }
      50% { opacity: 1; }
    }
    @keyframes agy-pulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.35; transform: scale(0.72); }
    }
  `;

  let host = document.getElementById(hostId);
  if (!host) {
    host = document.createElement('div');
    host.id = hostId;
    host.setAttribute('aria-hidden', 'true');
    host.setAttribute('role', 'presentation');
    host.inert = true;
    host.style.cssText =
      'position:fixed!important;inset:0!important;width:100vw!important;' +
      'height:100vh!important;pointer-events:none!important;' +
      'z-index:2147483647!important;margin:0!important;padding:0!important;' +
      'border:0!important;background:transparent!important;overflow:visible!important;';
    const shadow = host.attachShadow({mode: 'open'});
    const style = document.createElement('style');
    style.textContent = OVERLAY_CSS;
    shadow.appendChild(style);

    const layer = document.createElement('div');
    layer.className = 'layer';
    layer.id = 'effects-layer';
    shadow.appendChild(layer);

    const workingFrame = document.createElement('div');
    workingFrame.className = 'working-frame';
    workingFrame.id = 'working-frame';
    shadow.appendChild(workingFrame);

    const workingPill = document.createElement('div');
    workingPill.className = 'working-pill';
    workingPill.id = 'working-pill';
    shadow.appendChild(workingPill);

    const cursorWrap = document.createElement('div');
    cursorWrap.className = 'cursor-wrap';
    cursorWrap.id = 'cursor';
    cursorWrap.innerHTML =
      '<svg class="cursor-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M4.2 2.4L19.6 11.4C20.4 11.9 20.2 13.1 19.3 13.3L12.7 14.9L9.4 20.9C8.9 21.7 7.7 21.5 7.5 20.5L3.6 3.5C3.4 2.7 3.5 2.0 4.2 2.4Z" ' +
      'fill="#0f172a" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/>' +
      '</svg>' +
      '<div class="cursor-badge" id="cursor-badge">' +
      '<span class="badge-dot" id="badge-dot"></span>' +
      '<span id="badge-text"></span>' +
      '</div>';
    shadow.appendChild(cursorWrap);
    docEl.appendChild(host);
  }

  const root = host.shadowRoot;
  if (!root) {
    return null;
  }

  const effectsLayer = root.getElementById('effects-layer');
  const workingFrame = root.getElementById('working-frame');
  const workingPill = root.getElementById('working-pill');
  const cursorWrap = root.getElementById('cursor');
  const cursorSvg = cursorWrap?.querySelector('.cursor-svg');
  const badgeEl = root.getElementById('cursor-badge');
  const badgeDot = root.getElementById('badge-dot');
  const badgeText = root.getElementById('badge-text');

  if (!effectsLayer || !cursorWrap || !badgeEl || !badgeDot || !badgeText) {
    return null;
  }

  const clearTimerAttr = (attr: string): void => {
    const raw = host?.dataset[attr];
    if (raw) {
      window.clearTimeout(Number(raw));
      delete host.dataset[attr];
    }
  };

  const scheduleIdleDim = (): void => {
    clearTimerAttr('idleTimer');
    cursorWrap.classList.remove('idle');
    cursorWrap.classList.add('visible');
    const id = window.setTimeout(() => {
      cursorWrap.classList.add('idle');
      badgeEl.classList.remove('shown');
    }, 3800);
    host.dataset['idleTimer'] = String(id);
  };

  const setBadge = (
    label: string,
    color: string,
    x: number,
    y: number,
  ): void => {
    clearTimerAttr('badgeTimer');
    badgeText.textContent = label;
    badgeDot.style.background = color;
    badgeDot.style.color = color;
    badgeEl.classList.toggle('flip-x', x > window.innerWidth - 170);
    badgeEl.classList.toggle('flip-y', y > window.innerHeight - 64);
    badgeEl.classList.add('shown');
    const id = window.setTimeout(() => {
      badgeEl.classList.remove('shown');
    }, 1100);
    host.dataset['badgeTimer'] = String(id);
  };

  const getCurrentPos = (fallback: Point | null): Point => {
    const dsX = host.dataset['x'];
    const dsY = host.dataset['y'];
    if (dsX !== undefined && dsY !== undefined) {
      return {x: Number(dsX), y: Number(dsY)};
    }
    if (fallback) {
      return fallback;
    }
    return {
      x: Math.round(window.innerWidth * 0.5),
      y: Math.round(window.innerHeight * 0.5),
    };
  };

  const setCurrentPos = (x: number, y: number): void => {
    host.dataset['x'] = String(x);
    host.dataset['y'] = String(y);
    cursorWrap.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  };

  const spawnTrailDot = (
    x: number,
    y: number,
    color: string,
    delay: number,
  ): void => {
    const dot = document.createElement('div');
    dot.className = 'trail-dot';
    dot.style.background = color;
    dot.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    effectsLayer.appendChild(dot);
    const anim = dot.animate(
      [
        {opacity: 0.65, transform: `translate3d(${x}px, ${y}px, 0) scale(1)`},
        {opacity: 0, transform: `translate3d(${x}px, ${y}px, 0) scale(0.15)`},
      ],
      {duration: 280, delay, easing: 'ease-out', fill: 'forwards'},
    );
    anim.onfinish = (): void => dot.remove();
  };

  const glideCursorTo = async (
    targetX: number,
    targetY: number,
    fallbackStart: Point | null,
    options?: {color?: string; durationScale?: number},
  ): Promise<void> => {
    const start = getCurrentPos(fallbackStart);
    scheduleIdleDim();
    const dx = targetX - start.x;
    const dy = targetY - start.y;
    const distance = Math.hypot(dx, dy);

    if (distance < 4) {
      setCurrentPos(targetX, targetY);
      return;
    }

    const baseDuration = Math.round(
      Math.min(320, Math.max(115, 95 + Math.sqrt(distance) * 7.5)),
    );
    const duration = Math.round(baseDuration * (options?.durationScale ?? 1));

    // Gentle perpendicular curve for natural pointer motion over longer moves.
    const curveOffset =
      distance > 75 ? Math.min(28, distance * 0.08) * (dx >= 0 ? -1 : 1) : 0;
    const ctrlX = (start.x + targetX) / 2 + (-dy / distance) * curveOffset;
    const ctrlY = (start.y + targetY) / 2 + (dx / distance) * curveOffset;

    const steps = 12;
    const keyframes: Keyframe[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const inv = 1 - t;
      const px = inv * inv * start.x + 2 * inv * t * ctrlX + t * t * targetX;
      const py = inv * inv * start.y + 2 * inv * t * ctrlY + t * t * targetY;
      keyframes.push({
        transform: `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0)`,
      });
    }

    if (distance > 65) {
      const trailColor = options?.color ?? 'rgba(59, 130, 246, 0.45)';
      for (const fraction of [0.28, 0.54, 0.78]) {
        const inv = 1 - fraction;
        const tx =
          inv * inv * start.x +
          2 * inv * fraction * ctrlX +
          fraction * fraction * targetX;
        const ty =
          inv * inv * start.y +
          2 * inv * fraction * ctrlY +
          fraction * fraction * targetY;
        spawnTrailDot(
          tx,
          ty,
          trailColor,
          Math.round(duration * fraction * 0.55),
        );
      }
    }

    setCurrentPos(start.x, start.y);
    const animation = cursorWrap.animate(keyframes, {
      duration,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      fill: 'forwards',
    });
    await animation.finished.catch(() => undefined);
    setCurrentPos(targetX, targetY);
    animation.cancel();
  };

  const pulseCursorPress = (scale = 0.82): void => {
    if (!cursorSvg) {
      return;
    }
    cursorSvg.animate(
      [
        {transform: 'translate(-3px, -2px) scale(1)'},
        {transform: `translate(-3px, -2px) scale(${scale})`},
        {transform: 'translate(-3px, -2px) scale(1.04)'},
        {transform: 'translate(-3px, -2px) scale(1)'},
      ],
      {duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)'},
    );
  };

  const spawnRipple = (
    x: number,
    y: number,
    color: string,
    bgColor: string,
    delay = 0,
  ): void => {
    const ripple = document.createElement('div');
    ripple.className = 'ripple';
    ripple.style.borderColor = color;
    ripple.style.background = bgColor;
    ripple.style.boxShadow = `0 0 12px ${color}`;
    effectsLayer.appendChild(ripple);
    const anim = ripple.animate(
      [
        {
          transform: `translate3d(${x}px, ${y}px, 0) scale(0.5)`,
          opacity: 0.95,
        },
        {
          transform: `translate3d(${x}px, ${y}px, 0) scale(3.5)`,
          opacity: 0,
        },
      ],
      {
        duration: 440,
        delay,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
        fill: 'forwards',
      },
    );
    anim.onfinish = (): void => ripple.remove();
  };

  const spawnHighlight = (
    rect: Rect,
    options: {
      borderColor: string;
      bgColor: string;
      glowColor: string;
      duration?: number;
      dashed?: boolean;
      shimmer?: boolean;
    },
  ): void => {
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }
    const pad = 3;
    const box = document.createElement('div');
    box.className = 'highlight';
    box.style.left = `${Math.max(0, rect.left - pad)}px`;
    box.style.top = `${Math.max(0, rect.top - pad)}px`;
    box.style.width = `${Math.min(window.innerWidth, rect.width + pad * 2)}px`;
    box.style.height = `${Math.min(window.innerHeight, rect.height + pad * 2)}px`;
    box.style.borderColor = options.borderColor;
    box.style.background = options.bgColor;
    box.style.boxShadow = `0 0 0 4px ${options.glowColor}`;
    if (options.dashed) {
      box.style.borderStyle = 'dashed';
    }
    if (options.shimmer) {
      const shimmer = document.createElement('div');
      shimmer.className = 'highlight-shimmer';
      box.appendChild(shimmer);
      shimmer.animate(
        [{transform: 'translateX(-100%)'}, {transform: 'translateX(100%)'}],
        {duration: 520, easing: 'ease-in-out'},
      );
    }
    effectsLayer.appendChild(box);
    const duration = options.duration ?? 680;
    const anim = box.animate(
      [
        {opacity: 0, transform: 'scale(1.035)'},
        {opacity: 1, transform: 'scale(1)', offset: 0.22},
        {opacity: 1, transform: 'scale(1)', offset: 0.72},
        {opacity: 0, transform: 'scale(0.99)'},
      ],
      {duration, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards'},
    );
    anim.onfinish = (): void => box.remove();
  };

  const showBottomHud = (content: HTMLElement, holdMs = 950): void => {
    const existing = root.getElementById('hud-bottom');
    if (existing) {
      existing.remove();
    }
    clearTimerAttr('hudTimer');
    content.id = 'hud-bottom';
    content.className = 'hud-bottom';
    effectsLayer.appendChild(content);
    content.animate(
      [
        {opacity: 0, transform: 'translate(-50%, 10px) scale(0.94)'},
        {opacity: 1, transform: 'translate(-50%, 0) scale(1)'},
      ],
      {
        duration: 170,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards',
      },
    );
    const id = window.setTimeout(() => {
      const out = content.animate(
        [
          {opacity: 1, transform: 'translate(-50%, 0) scale(1)'},
          {opacity: 0, transform: 'translate(-50%, 6px) scale(0.96)'},
        ],
        {duration: 200, easing: 'ease-in', fill: 'forwards'},
      );
      out.onfinish = (): void => content.remove();
    }, holdMs);
    host.dataset['hudTimer'] = String(id);
  };

  const showStatusPill = (
    id: string,
    label: string,
    dotColor: string,
    options?: {bottom?: boolean; autoHideMs?: number; pulse?: boolean},
  ): void => {
    const existing = root.getElementById(id);
    if (existing) {
      existing.remove();
    }
    const pill = document.createElement('div');
    pill.id = id;
    pill.className = options?.bottom ? 'status-pill bottom' : 'status-pill';
    const dot = document.createElement('span');
    dot.className = 'badge-dot';
    dot.style.background = dotColor;
    dot.style.color = dotColor;
    if (options?.pulse) {
      dot.animate(
        [
          {opacity: 1, transform: 'scale(1)'},
          {opacity: 0.35, transform: 'scale(0.75)'},
          {opacity: 1, transform: 'scale(1)'},
        ],
        {duration: 900, iterations: Infinity, easing: 'ease-in-out'},
      );
    }
    const textNode = document.createElement('span');
    textNode.textContent = label;
    pill.appendChild(dot);
    pill.appendChild(textNode);
    effectsLayer.appendChild(pill);

    pill.animate(
      [
        {opacity: 0, transform: 'translateY(-6px) scale(0.95)'},
        {opacity: 1, transform: 'translateY(0) scale(1)'},
      ],
      {
        duration: 160,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards',
      },
    );

    if (options?.autoHideMs !== undefined) {
      window.setTimeout(() => {
        if (!pill.isConnected) {
          return;
        }
        const out = pill.animate(
          [
            {opacity: 1, transform: 'translateY(0) scale(1)'},
            {opacity: 0, transform: 'translateY(-4px) scale(0.96)'},
          ],
          {duration: 180, easing: 'ease-in', fill: 'forwards'},
        );
        out.onfinish = (): void => pill.remove();
      }, options.autoHideMs);
    }
  };

  switch (command.kind) {
    case 'click': {
      setBadge(command.label, '#3b82f6', command.x, command.y);
      await glideCursorTo(command.x, command.y, command.from);
      if (command.rect) {
        spawnHighlight(command.rect, {
          borderColor: '#2563eb',
          bgColor: 'rgba(37, 99, 235, 0.11)',
          glowColor: 'rgba(59, 130, 246, 0.18)',
        });
      }
      pulseCursorPress(0.8);
      spawnRipple(command.x, command.y, '#3b82f6', 'rgba(59, 130, 246, 0.18)');
      if (command.dblClick) {
        spawnRipple(
          command.x,
          command.y,
          '#60a5fa',
          'rgba(96, 165, 250, 0.14)',
          110,
        );
        window.setTimeout(() => pulseCursorPress(0.82), 110);
      }
      await new Promise(resolve => window.setTimeout(resolve, 45));
      return {x: command.x, y: command.y};
    }

    case 'hover': {
      setBadge('Hover', '#6366f1', command.x, command.y);
      await glideCursorTo(command.x, command.y, command.from, {
        color: 'rgba(99, 102, 241, 0.45)',
      });
      spawnHighlight(command.rect, {
        borderColor: '#6366f1',
        bgColor: 'rgba(99, 102, 241, 0.1)',
        glowColor: 'rgba(99, 102, 241, 0.18)',
        duration: 850,
      });
      spawnRipple(command.x, command.y, '#6366f1', 'rgba(99, 102, 241, 0.12)');
      return {x: command.x, y: command.y};
    }

    case 'fill': {
      setBadge(command.label, '#0ea5e9', command.x, command.y);
      await glideCursorTo(command.x, command.y, command.from, {
        color: 'rgba(14, 165, 233, 0.45)',
      });
      pulseCursorPress(0.88);
      spawnHighlight(command.rect, {
        borderColor: '#0ea5e9',
        bgColor: 'rgba(14, 165, 233, 0.09)',
        glowColor: 'rgba(14, 165, 233, 0.18)',
        duration: 780,
        shimmer: true,
      });
      if (command.preview) {
        const hud = document.createElement('div');
        const caret = document.createElement('span');
        caret.className = 'typing-caret';
        const textSpan = document.createElement('span');
        textSpan.className = 'typing-text';
        textSpan.textContent = command.preview;
        hud.appendChild(caret);
        hud.appendChild(textSpan);
        showBottomHud(hud, 900);
      }
      return {x: command.x, y: command.y};
    }

    case 'type_text': {
      const active = document.activeElement;
      let isPassword = false;
      let cursorTarget: Point | null = null;
      if (
        active instanceof HTMLElement &&
        active !== document.body &&
        active !== document.documentElement
      ) {
        if (active instanceof HTMLInputElement && active.type === 'password') {
          isPassword = true;
        }
        const rect = active.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          spawnHighlight(
            {
              left: rect.left,
              top: rect.top,
              width: rect.width,
              height: rect.height,
            },
            {
              borderColor: '#0ea5e9',
              bgColor: 'rgba(14, 165, 233, 0.08)',
              glowColor: 'rgba(14, 165, 233, 0.16)',
              duration: 780,
              shimmer: true,
            },
          );
          cursorTarget = {
            x: Math.min(window.innerWidth - 16, Math.round(rect.right - 8)),
            y: Math.round(rect.top + rect.height / 2),
          };
        }
      }
      if (cursorTarget) {
        setBadge('Type', '#0ea5e9', cursorTarget.x, cursorTarget.y);
        await glideCursorTo(cursorTarget.x, cursorTarget.y, command.from, {
          color: 'rgba(14, 165, 233, 0.45)',
          durationScale: 0.75,
        });
      }
      const hud = document.createElement('div');
      const caret = document.createElement('span');
      caret.className = 'typing-caret';
      caret.animate([{opacity: 1}, {opacity: 0.15}, {opacity: 1}], {
        duration: 500,
        iterations: 3,
      });
      const textSpan = document.createElement('span');
      textSpan.className = 'typing-text';
      textSpan.textContent = isPassword ? '••••••' : command.text;
      hud.appendChild(caret);
      hud.appendChild(textSpan);
      if (command.submitKey) {
        const cap = document.createElement('span');
        cap.className = 'keycap';
        cap.textContent = command.submitKey;
        hud.appendChild(cap);
      }
      showBottomHud(hud, 1050);
      return cursorTarget;
    }

    case 'press_key': {
      const hud = document.createElement('div');
      for (let i = 0; i < command.keys.length; i++) {
        if (i > 0) {
          const sep = document.createElement('span');
          sep.className = 'key-sep';
          sep.textContent = '+';
          hud.appendChild(sep);
        }
        const cap = document.createElement('span');
        cap.className = 'keycap';
        cap.textContent = command.keys[i];
        hud.appendChild(cap);
      }
      showBottomHud(hud, 900);
      return null;
    }

    case 'drag': {
      setBadge('Grab', '#8b5cf6', command.startX, command.startY);
      await glideCursorTo(command.startX, command.startY, command.from, {
        color: 'rgba(139, 92, 246, 0.45)',
      });
      spawnHighlight(command.startRect, {
        borderColor: '#8b5cf6',
        bgColor: 'rgba(139, 92, 246, 0.12)',
        glowColor: 'rgba(139, 92, 246, 0.18)',
        duration: 850,
      });
      pulseCursorPress(0.84);

      const svgNs = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNs, 'svg');
      svg.setAttribute('class', 'drag-svg');
      const line = document.createElementNS(svgNs, 'path');
      const midX = (command.startX + command.endX) / 2;
      const midY = (command.startY + command.endY) / 2 - 24;
      line.setAttribute(
        'd',
        `M ${command.startX} ${command.startY} Q ${midX} ${midY} ${command.endX} ${command.endY}`,
      );
      line.setAttribute('fill', 'none');
      line.setAttribute('stroke', '#8b5cf6');
      line.setAttribute('stroke-width', '2.5');
      line.setAttribute('stroke-dasharray', '6 5');
      line.setAttribute('stroke-linecap', 'round');
      svg.appendChild(line);
      effectsLayer.appendChild(svg);

      setBadge('Drop', '#8b5cf6', command.endX, command.endY);
      await glideCursorTo(
        command.endX,
        command.endY,
        {x: command.startX, y: command.startY},
        {color: 'rgba(139, 92, 246, 0.5)', durationScale: 1.15},
      );
      spawnHighlight(command.endRect, {
        borderColor: '#8b5cf6',
        bgColor: 'rgba(139, 92, 246, 0.12)',
        glowColor: 'rgba(139, 92, 246, 0.2)',
        dashed: true,
        duration: 750,
      });
      spawnRipple(
        command.endX,
        command.endY,
        '#8b5cf6',
        'rgba(139, 92, 246, 0.18)',
      );
      const fade = svg.animate([{opacity: 0.9}, {opacity: 0}], {
        duration: 420,
        delay: 140,
        fill: 'forwards',
      });
      fade.onfinish = (): void => svg.remove();
      return {x: command.endX, y: command.endY};
    }

    case 'upload_file': {
      setBadge(command.label, '#f59e0b', command.x, command.y);
      await glideCursorTo(command.x, command.y, command.from, {
        color: 'rgba(245, 158, 11, 0.45)',
      });
      spawnHighlight(command.rect, {
        borderColor: '#f59e0b',
        bgColor: 'rgba(245, 158, 11, 0.1)',
        glowColor: 'rgba(245, 158, 11, 0.18)',
        duration: 820,
      });
      const arrow = document.createElement('div');
      arrow.className = 'upload-arrow';
      arrow.textContent = '↑';
      effectsLayer.appendChild(arrow);
      const anim = arrow.animate(
        [
          {
            transform: `translate3d(${command.x}px, ${command.y + 8}px, 0) scale(0.75)`,
            opacity: 0,
          },
          {
            transform: `translate3d(${command.x}px, ${command.y - 6}px, 0) scale(1)`,
            opacity: 1,
            offset: 0.3,
          },
          {
            transform: `translate3d(${command.x}px, ${command.y - 34}px, 0) scale(0.9)`,
            opacity: 0,
          },
        ],
        {
          duration: 580,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'forwards',
        },
      );
      anim.onfinish = (): void => arrow.remove();
      return {x: command.x, y: command.y};
    }

    case 'screenshot': {
      const flash = document.createElement('div');
      flash.className = 'shutter-flash';
      effectsLayer.appendChild(flash);
      const flashAnim = flash.animate([{opacity: 0.28}, {opacity: 0}], {
        duration: 280,
        easing: 'ease-out',
        fill: 'forwards',
      });
      flashAnim.onfinish = (): void => flash.remove();

      const vf = document.createElement('div');
      vf.className = 'viewfinder';
      const targetRect: Rect = command.rect ?? {
        left: 16,
        top: 16,
        width: Math.max(40, window.innerWidth - 32),
        height: Math.max(40, window.innerHeight - 32),
      };
      vf.style.left = `${Math.max(4, targetRect.left)}px`;
      vf.style.top = `${Math.max(4, targetRect.top)}px`;
      vf.style.width = `${Math.min(window.innerWidth - 8, targetRect.width)}px`;
      vf.style.height = `${Math.min(window.innerHeight - 8, targetRect.height)}px`;
      for (const cls of ['vf-tl', 'vf-tr', 'vf-bl', 'vf-br']) {
        const corner = document.createElement('div');
        corner.className = `vf-corner ${cls}`;
        vf.appendChild(corner);
      }
      effectsLayer.appendChild(vf);
      const vfAnim = vf.animate(
        [
          {opacity: 0, transform: 'scale(1.03)'},
          {opacity: 1, transform: 'scale(1)', offset: 0.2},
          {opacity: 1, transform: 'scale(1)', offset: 0.65},
          {opacity: 0, transform: 'scale(0.99)'},
        ],
        {
          duration: 520,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'forwards',
        },
      );
      vfAnim.onfinish = (): void => vf.remove();
      showStatusPill(
        'screenshot-pill',
        command.fullPage ? 'Full-Page Screenshot' : 'Screenshot',
        '#3b82f6',
        {autoHideMs: 850},
      );
      return null;
    }

    case 'snapshot': {
      const scanline = document.createElement('div');
      scanline.className = 'scanline';
      effectsLayer.appendChild(scanline);
      const anim = scanline.animate(
        [
          {transform: 'translateY(-64px)', opacity: 0.9},
          {transform: `translateY(${window.innerHeight}px)`, opacity: 0.25},
        ],
        {
          duration: 420,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'forwards',
        },
      );
      anim.onfinish = (): void => scanline.remove();
      showStatusPill('snapshot-pill', 'Snapshot', '#06b6d4', {autoHideMs: 750});
      return null;
    }

    case 'navigate_start': {
      const existingBar = root.getElementById('nav-bar');
      if (existingBar) {
        existingBar.remove();
      }
      const bar = document.createElement('div');
      bar.id = 'nav-bar';
      bar.className = 'nav-bar';
      effectsLayer.appendChild(bar);
      bar.animate(
        [
          {transform: 'scaleX(0.05)', opacity: 1},
          {transform: 'scaleX(0.72)', opacity: 1},
        ],
        {
          duration: 500,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'forwards',
        },
      );
      showStatusPill('nav-pill', command.label, '#3b82f6', {pulse: true});
      return null;
    }

    case 'navigate_end': {
      if (command.cursor) {
        setCurrentPos(command.cursor.x, command.cursor.y);
        scheduleIdleDim();
      }
      const existingPill = root.getElementById('nav-pill');
      if (existingPill) {
        existingPill.remove();
      }
      const existingBar = root.getElementById('nav-bar');
      const bar = existingBar ?? document.createElement('div');
      bar.id = 'nav-bar';
      bar.className = 'nav-bar';
      if (!existingBar) {
        effectsLayer.appendChild(bar);
      }
      const anim = bar.animate(
        [
          {transform: 'scaleX(0.65)', opacity: 1},
          {transform: 'scaleX(1)', opacity: 1, offset: 0.55},
          {transform: 'scaleX(1)', opacity: 0},
        ],
        {duration: 380, easing: 'ease-out', fill: 'forwards'},
      );
      anim.onfinish = (): void => bar.remove();
      return null;
    }

    case 'wait_start': {
      showStatusPill('wait-pill', command.label, '#06b6d4', {
        bottom: true,
        pulse: true,
      });
      return null;
    }

    case 'wait_end': {
      const existing = root.getElementById('wait-pill');
      if (existing) {
        existing.remove();
      }
      if (command.found) {
        showStatusPill('wait-pill', '✓ Found', '#10b981', {
          bottom: true,
          autoHideMs: 650,
        });
      }
      return null;
    }

    case 'working_start': {
      clearTimerAttr('workingTimer');
      host.dataset['workingActive'] = '1';
      if (workingFrame) {
        workingFrame.classList.remove('thinking');
        workingFrame.classList.add('active');
      }
      if (workingPill) {
        workingPill.replaceChildren();
        const spinner = document.createElement('span');
        spinner.className = 'spinner';
        const textNode = document.createElement('span');
        textNode.textContent = command.label;
        workingPill.appendChild(spinner);
        workingPill.appendChild(textNode);
        workingPill.classList.add('visible');
      }
      return null;
    }

    case 'working_end': {
      clearTimerAttr('workingTimer');
      delete host.dataset['workingActive'];
      const clearWorkingUi = (): void => {
        clearTimerAttr('workingTimer');
        workingFrame?.classList.remove('active', 'thinking');
        workingPill?.classList.remove('visible');
      };
      if (command.success) {
        if (workingFrame) {
          workingFrame.classList.remove('active');
          workingFrame.classList.add('thinking');
        }
        if (workingPill) {
          workingPill.replaceChildren();
          const dot = document.createElement('span');
          dot.className = 'thinking-dot';
          const textNode = document.createElement('span');
          textNode.textContent = 'Agent active · Thinking…';
          workingPill.appendChild(dot);
          workingPill.appendChild(textNode);
          workingPill.classList.add('visible');
        }
        const onUserTakeover = (): void => {
          if (host.dataset['workingActive'] === '1') {
            return;
          }
          clearWorkingUi();
          window.removeEventListener('pointerdown', onUserTakeover, true);
          window.removeEventListener('keydown', onUserTakeover, true);
        };
        window.addEventListener('pointerdown', onUserTakeover, {
          capture: true,
          passive: true,
        });
        window.addEventListener('keydown', onUserTakeover, {
          capture: true,
          passive: true,
        });
        const id = window.setTimeout(() => {
          window.removeEventListener('pointerdown', onUserTakeover, true);
          window.removeEventListener('keydown', onUserTakeover, true);
          if (host.dataset['workingActive'] === '1') {
            return;
          }
          clearWorkingUi();
        }, command.thinkingTimeoutMs);
        host.dataset['workingTimer'] = String(id);
      } else {
        if (workingFrame) {
          workingFrame.classList.remove('active', 'thinking');
        }
        if (workingPill) {
          workingPill.replaceChildren();
          const dot = document.createElement('span');
          dot.className = 'error-dot';
          const textNode = document.createElement('span');
          textNode.textContent = 'Action failed';
          workingPill.appendChild(dot);
          workingPill.appendChild(textNode);
          workingPill.classList.add('visible');
        }
        const id = window.setTimeout(() => {
          if (host.dataset['workingActive'] === '1') {
            return;
          }
          workingPill?.classList.remove('visible');
        }, 1800);
        host.dataset['workingTimer'] = String(id);
      }
      return null;
    }

    case 'tab_focus': {
      if (command.cursor) {
        setCurrentPos(command.cursor.x, command.cursor.y);
        scheduleIdleDim();
      }
      const frame = document.createElement('div');
      frame.className = 'focus-frame';
      effectsLayer.appendChild(frame);
      const anim = frame.animate(
        [
          {opacity: 0, transform: 'scale(1.01)'},
          {opacity: 0.95, transform: 'scale(1)', offset: 0.25},
          {opacity: 0, transform: 'scale(1)'},
        ],
        {
          duration: 650,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'forwards',
        },
      );
      anim.onfinish = (): void => frame.remove();
      showStatusPill('tab-pill', command.label, '#10b981', {autoHideMs: 1200});
      return null;
    }

    case 'resize': {
      const frame = document.createElement('div');
      frame.className = 'focus-frame';
      frame.style.borderColor = '#3b82f6';
      frame.style.boxShadow = 'inset 0 0 22px rgba(59, 130, 246, 0.2)';
      effectsLayer.appendChild(frame);
      const anim = frame.animate(
        [{opacity: 0}, {opacity: 0.9, offset: 0.25}, {opacity: 0}],
        {duration: 600, easing: 'ease-out', fill: 'forwards'},
      );
      anim.onfinish = (): void => frame.remove();
      showStatusPill('resize-pill', command.label, '#3b82f6', {
        autoHideMs: 1200,
      });
      return null;
    }

    case 'emulate': {
      const frame = document.createElement('div');
      frame.className = 'focus-frame';
      frame.style.borderColor = '#6366f1';
      frame.style.boxShadow = 'inset 0 0 22px rgba(99, 102, 241, 0.2)';
      effectsLayer.appendChild(frame);
      const anim = frame.animate(
        [{opacity: 0}, {opacity: 0.85, offset: 0.25}, {opacity: 0}],
        {duration: 580, easing: 'ease-out', fill: 'forwards'},
      );
      anim.onfinish = (): void => frame.remove();
      showStatusPill('emulate-pill', command.label, '#6366f1', {
        autoHideMs: 1300,
      });
      return null;
    }

    case 'dialog': {
      showStatusPill(
        'dialog-pill',
        command.label,
        command.accepted ? '#10b981' : '#f59e0b',
        {autoHideMs: 1100},
      );
      return null;
    }

    case 'script': {
      for (const rect of command.rects) {
        spawnHighlight(rect, {
          borderColor: '#a855f7',
          bgColor: 'rgba(168, 85, 247, 0.1)',
          glowColor: 'rgba(168, 85, 247, 0.18)',
          duration: 720,
        });
      }
      showStatusPill('script-pill', '⚡ Script', '#a855f7', {autoHideMs: 850});
      return null;
    }

    case 'inspect': {
      if (command.rect) {
        spawnHighlight(command.rect, {
          borderColor: '#14b8a6',
          bgColor: 'rgba(20, 184, 166, 0.12)',
          glowColor: 'rgba(20, 184, 166, 0.2)',
          duration: 820,
        });
      }
      showStatusPill('inspect-pill', command.label, '#14b8a6', {
        autoHideMs: 950,
      });
      return null;
    }

    case 'status': {
      showStatusPill('action-status-pill', command.label, command.color, {
        autoHideMs: 950,
      });
      return null;
    }
  }
}

/**
 * Renders non-intrusive cursor and visual feedback animations in a Shadow DOM
 * overlay attached to `document.documentElement`.
 */
export class ActionAnimator {
  #page: Page;
  #cursorPos: Point | null = null;
  #overlayMounted = false;
  #disposed = false;
  #lastCallEndedAt?: number;
  #recentGapsMs: number[] = [];
  #frameNavigatedHandler: (frame: Frame) => void;

  constructor(page: Page) {
    this.#page = page;
    this.#frameNavigatedHandler = (frame: Frame): void => {
      if (frame === this.#page.mainFrame()) {
        this.#overlayMounted = false;
      }
    };
    this.#page.on('framenavigated', this.#frameNavigatedHandler);
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    const wasMounted = this.#overlayMounted;
    this.#disposed = true;
    this.#overlayMounted = false;
    this.#page.off('framenavigated', this.#frameNavigatedHandler);
    if (wasMounted && !this.#page.isClosed()) {
      void this.#page
        .evaluate(hostId => {
          const host = document.getElementById(hostId);
          const root = host?.shadowRoot;
          if (!host || !root) {
            return;
          }
          delete host.dataset['workingActive'];
          const raw = host.dataset['workingTimer'];
          if (raw) {
            window.clearTimeout(Number(raw));
            delete host.dataset['workingTimer'];
          }
          root
            .getElementById('working-frame')
            ?.classList.remove('active', 'thinking');
          root.getElementById('working-pill')?.classList.remove('visible');
        }, OVERLAY_HOST_ID)
        .catch(() => undefined);
    }
  }

  async animate(
    action: PageActionAnimation,
    options?: {signal?: AbortSignal},
  ): Promise<void> {
    if (this.#disposed || this.#page.isClosed()) {
      return;
    }

    const command = await runBounded(
      this.#buildCommand(action),
      options?.signal,
    );
    if (!command || this.#disposed || this.#page.isClosed()) {
      return;
    }

    let succeeded = false;
    const updatedPos = await runBounded(
      this.#page
        .evaluate(executeOverlayCommandInPage, OVERLAY_HOST_ID, command)
        .then(pos => {
          succeeded = true;
          return pos;
        }),
      options?.signal,
    );
    if (!this.#disposed && succeeded) {
      this.#overlayMounted = true;
      if (updatedPos) {
        this.#cursorPos = updatedPos;
      }
    }
  }

  /**
   * Temporarily hides the overlay while capturing clean screenshots, then
   * restores it in `finally`. Avoids extra CDP round-trips when no overlay is
   * currently mounted on the document.
   */
  async withHiddenOverlay<T>(fn: () => Promise<T>): Promise<T> {
    if (this.#disposed || !this.#overlayMounted || this.#page.isClosed()) {
      return await fn();
    }
    await runBounded(
      this.#page.evaluate(async hostId => {
        const host = document.getElementById(hostId);
        if (host) {
          host.style.visibility = 'hidden';
          await new Promise(resolve => window.requestAnimationFrame(resolve));
        }
      }, OVERLAY_HOST_ID),
    );
    try {
      return await fn();
    } finally {
      if (!this.#disposed && !this.#page.isClosed()) {
        await runBounded(
          this.#page.evaluate(hostId => {
            const host = document.getElementById(hostId);
            if (host) {
              host.style.visibility = '';
            }
          }, OVERLAY_HOST_ID),
        );
      }
    }
  }

  async #resolveElementGeometry(
    element: ElementHandle<Element>,
  ): Promise<TargetGeometry | undefined> {
    const mainFrame = this.#page.mainFrame();
    if (element.frame === mainFrame) {
      const info = await element.evaluate(node => {
        const target =
          node instanceof HTMLOptionElement
            ? (node.closest('select') ?? node)
            : node;
        let rect = target.getBoundingClientRect();
        const outOfView =
          rect.bottom < 0 ||
          rect.top > window.innerHeight ||
          rect.right < 0 ||
          rect.left > window.innerWidth;
        if (outOfView && (rect.width > 0 || rect.height > 0)) {
          target.scrollIntoView({
            block: 'center',
            inline: 'center',
            behavior: 'instant',
          });
          rect = target.getBoundingClientRect();
        }
        if (rect.width <= 0 || rect.height <= 0) {
          return null;
        }
        const clampedLeft = Math.max(0, Math.min(window.innerWidth, rect.left));
        const clampedRight = Math.max(
          0,
          Math.min(window.innerWidth, rect.right),
        );
        const clampedTop = Math.max(0, Math.min(window.innerHeight, rect.top));
        const clampedBottom = Math.max(
          0,
          Math.min(window.innerHeight, rect.bottom),
        );
        const x = Math.round((clampedLeft + clampedRight) / 2);
        const y = Math.round((clampedTop + clampedBottom) / 2);
        const isPassword =
          target instanceof HTMLInputElement && target.type === 'password';
        return {
          x,
          y,
          rect: {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          },
          isPassword,
        };
      });
      return info ?? undefined;
    }

    // Fallback for iframe elements where boundingBox() returns top-viewport coordinates.
    const box = await element.boundingBox();
    if (!box || box.width <= 0 || box.height <= 0) {
      return undefined;
    }
    return {
      x: Math.round(box.x + box.width / 2),
      y: Math.round(box.y + box.height / 2),
      rect: {
        left: box.x,
        top: box.y,
        width: box.width,
        height: box.height,
      },
      isPassword: false,
    };
  }

  async #buildCommand(
    action: PageActionAnimation,
  ): Promise<OverlayCommand | undefined> {
    switch (action.type) {
      case 'click': {
        if (action.element) {
          const geom = await this.#resolveElementGeometry(action.element);
          if (!geom) {
            return undefined;
          }
          return {
            kind: 'click',
            from: this.#cursorPos,
            x: geom.x,
            y: geom.y,
            rect: geom.rect,
            dblClick: Boolean(action.dblClick),
            label: action.label ?? (action.dblClick ? 'Double Click' : 'Click'),
          };
        }
        if (action.x !== undefined && action.y !== undefined) {
          return {
            kind: 'click',
            from: this.#cursorPos,
            x: Math.round(action.x),
            y: Math.round(action.y),
            rect: null,
            dblClick: Boolean(action.dblClick),
            label: action.label ?? (action.dblClick ? 'Double Click' : 'Click'),
          };
        }
        return undefined;
      }

      case 'hover': {
        const geom = await this.#resolveElementGeometry(action.element);
        if (!geom) {
          return undefined;
        }
        return {
          kind: 'hover',
          from: this.#cursorPos,
          x: geom.x,
          y: geom.y,
          rect: geom.rect,
        };
      }

      case 'fill': {
        const geom = await this.#resolveElementGeometry(action.element);
        if (!geom) {
          return undefined;
        }
        let label = 'Fill';
        let preview: string | null = null;
        if (action.kind === 'toggle') {
          label = action.value === 'true' ? 'Toggle On' : 'Toggle Off';
        } else if (action.kind === 'select') {
          label = 'Select';
          if (action.value) {
            preview = truncateGraphemes(action.value, MAX_PREVIEW_GRAPHEMES);
          }
        } else if (action.value !== undefined && action.value.length > 0) {
          preview = geom.isPassword
            ? '••••••'
            : truncateGraphemes(action.value, MAX_PREVIEW_GRAPHEMES);
        }
        return {
          kind: 'fill',
          from: this.#cursorPos,
          x: geom.x,
          y: geom.y,
          rect: geom.rect,
          label,
          preview,
        };
      }

      case 'type_text': {
        return {
          kind: 'type_text',
          from: this.#cursorPos,
          text: truncateGraphemes(action.text, MAX_PREVIEW_GRAPHEMES),
          submitKey: action.submitKey ? formatKeyCap(action.submitKey) : null,
        };
      }

      case 'press_key': {
        return {
          kind: 'press_key',
          keys: action.keys.map(formatKeyCap),
        };
      }

      case 'drag': {
        const [fromGeom, toGeom] = await Promise.all([
          this.#resolveElementGeometry(action.from),
          this.#resolveElementGeometry(action.to),
        ]);
        if (!fromGeom || !toGeom) {
          return undefined;
        }
        return {
          kind: 'drag',
          from: this.#cursorPos,
          startX: fromGeom.x,
          startY: fromGeom.y,
          startRect: fromGeom.rect,
          endX: toGeom.x,
          endY: toGeom.y,
          endRect: toGeom.rect,
        };
      }

      case 'upload_file': {
        const geom = await this.#resolveElementGeometry(action.element);
        if (!geom) {
          return undefined;
        }
        return {
          kind: 'upload_file',
          from: this.#cursorPos,
          x: geom.x,
          y: geom.y,
          rect: geom.rect,
          label:
            action.fileCount === 1
              ? 'Upload · 1 file'
              : `Upload · ${action.fileCount} files`,
        };
      }

      case 'screenshot': {
        const geom = action.element
          ? await this.#resolveElementGeometry(action.element)
          : undefined;
        return {
          kind: 'screenshot',
          rect: geom?.rect ?? null,
          fullPage: Boolean(action.fullPage),
        };
      }

      case 'snapshot': {
        return {kind: 'snapshot'};
      }

      case 'navigate_start': {
        return {
          kind: 'navigate_start',
          label: formatNavigationLabel(action.navigationType, action.url),
        };
      }

      case 'navigate_end': {
        return {
          kind: 'navigate_end',
          cursor: this.#cursorPos,
        };
      }

      case 'wait_start': {
        const preview = truncateGraphemes(action.text[0] ?? '', 24);
        return {
          kind: 'wait_start',
          label: preview ? `Waiting for "${preview}"` : 'Waiting…',
        };
      }

      case 'wait_end': {
        return {
          kind: 'wait_end',
          found: action.found,
        };
      }

      case 'working_start': {
        if (this.#lastCallEndedAt !== undefined) {
          const gap = Date.now() - this.#lastCallEndedAt;
          if (gap > 500 && gap < 120_000) {
            this.#recentGapsMs.push(gap);
            if (this.#recentGapsMs.length > 5) {
              this.#recentGapsMs.shift();
            }
          }
        }
        return {
          kind: 'working_start',
          label: `Working · ${truncateGraphemes(action.label, 26)}`,
        };
      }

      case 'working_end': {
        this.#lastCallEndedAt = Date.now();
        let thinkingTimeoutMs = DEFAULT_THINKING_TIMEOUT_MS;
        if (this.#recentGapsMs.length > 0) {
          const maxGap = Math.max(...this.#recentGapsMs);
          thinkingTimeoutMs = Math.min(
            MAX_THINKING_TIMEOUT_MS,
            Math.max(MIN_THINKING_TIMEOUT_MS, Math.round(maxGap * 1.35)),
          );
        }
        return {
          kind: 'working_end',
          success: action.success,
          thinkingTimeoutMs,
        };
      }

      case 'tab_focus': {
        const title = action.title
          ? truncateGraphemes(action.title, 26)
          : undefined;
        return {
          kind: 'tab_focus',
          label: title
            ? `Tab #${action.pageId} · ${title}`
            : `Tab #${action.pageId} Active`,
          cursor: this.#cursorPos,
        };
      }

      case 'resize': {
        return {
          kind: 'resize',
          label: `Resize · ${action.width}×${action.height}`,
        };
      }

      case 'emulate': {
        return {
          kind: 'emulate',
          label: `Emulate · ${truncateGraphemes(action.summary, 32)}`,
        };
      }

      case 'dialog': {
        return {
          kind: 'dialog',
          label:
            action.action === 'accept'
              ? '✓ Dialog Accepted'
              : '✕ Dialog Dismissed',
          accepted: action.action === 'accept',
        };
      }

      case 'script': {
        const rects: Rect[] = [];
        for (const element of action.elements ?? []) {
          const geom = await this.#resolveElementGeometry(element);
          if (geom) {
            rects.push(geom.rect);
          }
        }
        return {
          kind: 'script',
          rects,
        };
      }

      case 'inspect': {
        const geom = action.element
          ? await this.#resolveElementGeometry(action.element)
          : undefined;
        return {
          kind: 'inspect',
          rect: geom?.rect ?? null,
          label: truncateGraphemes(action.label, 30),
        };
      }

      case 'status': {
        const color =
          action.tone === 'success'
            ? '#10b981'
            : action.tone === 'warning'
              ? '#f59e0b'
              : action.tone === 'accent'
                ? '#8b5cf6'
                : '#0ea5e9';
        return {
          kind: 'status',
          label: truncateGraphemes(action.label, 34),
          color,
        };
      }
    }
  }
}
