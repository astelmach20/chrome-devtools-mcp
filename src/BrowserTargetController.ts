/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import type {BrowserTarget} from './BrowserManager.js';
import type {
  BrowserUseClient,
  CloudBrowser,
  StoppedCloudBrowser,
} from './browserUse.js';

export const DEFAULT_REMOTE_TIMEOUT_MINUTES = 15;

export interface BrowserOpenParams {
  target: 'local' | 'remote';
  timeoutMinutes?: number;
  profileId?: string;
  proxyCountryCode?: string;
}

export interface BrowserTargetControllerDeps {
  /** Waits for running tool calls and holds new ones until disposed. */
  pause(): Promise<Disposable>;
  /** Releases context state bound to the current browser and closes it. */
  teardownBrowser(): Promise<void>;
  setTarget(target: BrowserTarget): void;
  /** Connects to the current target, so a bad endpoint fails here. */
  connect(): Promise<unknown>;
  createClient(): BrowserUseClient;
}

/**
 * Switches the server between the local browser and a Browser Use cloud
 * browser, and makes sure a cloud browser is stopped when it is no longer used.
 */
export class BrowserTargetController {
  #deps: BrowserTargetControllerDeps;
  #client?: BrowserUseClient;
  #remote?: CloudBrowser;

  constructor(deps: BrowserTargetControllerDeps) {
    this.#deps = deps;
  }

  get remote(): CloudBrowser | undefined {
    return this.#remote;
  }

  #getClient(): BrowserUseClient {
    this.#client ??= this.#deps.createClient();
    return this.#client;
  }

  async #stopRemote(): Promise<StoppedCloudBrowser | undefined> {
    const remote = this.#remote;
    if (!remote) {
      return undefined;
    }
    this.#remote = undefined;
    return await this.#getClient().stop(remote.id);
  }

  async #closeCurrent(): Promise<StoppedCloudBrowser | undefined> {
    await this.#deps.teardownBrowser();
    this.#deps.setTarget({kind: 'local'});
    return await this.#stopRemote();
  }

  async open(params: BrowserOpenParams): Promise<string> {
    using _guard = await this.#deps.pause();
    const stopped = await this.#closeCurrent();
    const stoppedLine = stopped ? `\n${describeStopped(stopped)}` : '';
    if (params.target === 'local') {
      return `Local Chrome selected. It starts on the next tool call.${stoppedLine}`;
    }
    const remote = await this.#getClient().create({
      timeoutMinutes: params.timeoutMinutes ?? DEFAULT_REMOTE_TIMEOUT_MINUTES,
      profileId: params.profileId,
      proxyCountryCode: params.proxyCountryCode,
    });
    this.#remote = remote;
    this.#deps.setTarget({kind: 'remote', wsEndpoint: remote.wsEndpoint});
    try {
      await this.#deps.connect();
    } catch (err) {
      await this.#closeCurrent();
      throw err;
    }
    return [
      `Remote Browser Use browser ${remote.id} is open; all browser tools now use it.`,
      `Live view: ${remote.liveUrl}`,
      `Browser Use stops it at ${remote.timeoutAt}. Call browser_close when done to stop billing now.`,
      ...(stopped ? [describeStopped(stopped)] : []),
    ].join('\n');
  }

  async close(): Promise<string> {
    using _guard = await this.#deps.pause();
    const stopped = await this.#closeCurrent();
    return stopped
      ? `${describeStopped(stopped)}\nLocal Chrome is selected again.`
      : 'Browser closed. Local Chrome is selected again.';
  }

  /**
   * Stops the cloud browser on server shutdown. Does not wait for tool calls,
   * since the server is going away.
   */
  async shutdown(): Promise<void> {
    await this.#stopRemote();
  }
}

function describeStopped(stopped: StoppedCloudBrowser): string {
  return `Stopped remote browser ${stopped.id} (status ${stopped.status}, browser cost $${stopped.browserCost}, proxy cost $${stopped.proxyCost}).`;
}
