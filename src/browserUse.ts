/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Minimal client for Browser Use Cloud browsers (v4 API). A cloud browser
 * bills until it is stopped or its timeout passes; closing the CDP
 * connection does not stop it.
 */

export const BROWSER_USE_API_BASE = 'https://api.browser-use.com/api/v4';

export interface CloudBrowser {
  id: string;
  wsEndpoint: string;
  liveUrl: string;
  timeoutAt: string;
}

export interface CreateCloudBrowserOptions {
  /** Minutes until Browser Use stops the browser on its own. */
  timeoutMinutes: number;
  profileId?: string;
  proxyCountryCode?: string;
}

export interface StoppedCloudBrowser {
  id: string;
  status: string;
  browserCost: string;
  proxyCost: string;
}

type Fetch = typeof fetch;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readString(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== 'string') {
    throw new Error(`Browser Use response is missing "${key}"`);
  }
  return value;
}

export class BrowserUseClient {
  #apiKey: string;
  #fetch: Fetch;

  constructor(apiKey: string, fetchImpl: Fetch = fetch) {
    this.#apiKey = apiKey;
    this.#fetch = fetchImpl;
  }

  static fromEnv(env: NodeJS.ProcessEnv = process.env): BrowserUseClient {
    const apiKey = env['BROWSER_USE_API_KEY'];
    if (!apiKey) {
      throw new Error(
        'BROWSER_USE_API_KEY is not set, so a remote browser cannot be created.',
      );
    }
    return new BrowserUseClient(apiKey);
  }

  async #request(
    method: string,
    url: string,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const response = await this.#fetch(url, {
      method,
      headers: {
        'X-Browser-Use-API-Key': this.#apiKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(
        `Browser Use ${method} ${url} failed with ${response.status}: ${text}`,
      );
    }
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) {
      throw new Error(`Browser Use ${method} ${url} returned non-object JSON`);
    }
    return parsed;
  }

  async create(options: CreateCloudBrowserOptions): Promise<CloudBrowser> {
    const body: Record<string, unknown> = {timeout: options.timeoutMinutes};
    if (options.profileId) {
      body['profileId'] = options.profileId;
    }
    if (options.proxyCountryCode) {
      body['proxyCountryCode'] = options.proxyCountryCode;
    }
    const created = await this.#request(
      'POST',
      `${BROWSER_USE_API_BASE}/browsers`,
      body,
    );
    const id = readString(created, 'id');
    try {
      const cdpUrl = readString(created, 'cdpUrl');
      const versionResponse = await this.#fetch(`${cdpUrl}/json/version`);
      if (!versionResponse.ok) {
        throw new Error(
          `Browser Use CDP endpoint returned ${versionResponse.status}`,
        );
      }
      const version: unknown = await versionResponse.json();
      if (!isRecord(version)) {
        throw new Error('Browser Use /json/version returned non-object JSON');
      }
      return {
        id,
        wsEndpoint: readString(version, 'webSocketDebuggerUrl'),
        liveUrl: readString(created, 'liveUrl'),
        timeoutAt: readString(created, 'timeoutAt'),
      };
    } catch (err) {
      // The browser is already billing; do not leave it running.
      await this.stop(id);
      throw err;
    }
  }

  async stop(id: string): Promise<StoppedCloudBrowser> {
    const stopped = await this.#request(
      'PATCH',
      `${BROWSER_USE_API_BASE}/browsers/${encodeURIComponent(id)}`,
      {action: 'stop'},
    );
    return {
      id,
      status: readString(stopped, 'status'),
      browserCost: readString(stopped, 'browserCost'),
      proxyCost: readString(stopped, 'proxyCost'),
    };
  }
}
