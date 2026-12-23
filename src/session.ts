/**
 * Copyright (c) Microsoft Corporation.
 * Modifications for patchright-cli (https://github.com/b1zya/patchright-cli).
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// Forked from playwright-core/src/tools/cli-client/session.ts (v1.62.1).
// The daemon is patchright-core's lib/entry/cliDaemon.js; the wire protocol is
// newline-delimited JSON `{id, method, params}` over the socket the daemon announces.

import { spawn } from 'child_process';

import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { cliDaemonPath } from './core';
import { coreProcessEnv } from './daemonEnv';
import { compareSemver, SocketConnection } from './socketConnection';
import { isSessionProfileDir } from './stealth/browsers';

import type { SessionConfig, ClientInfo, SessionFile } from './registry';
import type { MinimistArgs } from './args';
import type { DaemonConfig } from './config/schema';
import type { DaemonFlags } from './stealth';

export type RunResult = {
  text: string;
  isError?: boolean;
};

// Everything needed to start one daemon, as decided by the stealth layer.
export type LaunchSpec = {
  sessionName: string;
  daemonFlags: DaemonFlags;
  daemonConfig: DaemonConfig;
  env?: Record<string, string>;
};

export class Session {
  readonly name: string;
  readonly config: SessionConfig;
  private _sessionFile: SessionFile;

  constructor(sessionFile: SessionFile) {
    this.config = sessionFile.config;
    this.name = this.config.name;
    this._sessionFile = sessionFile;
  }

  // Stricter than upstream, which accepts any older daemon: our run-code snippets are written
  // against the API of the installed patchright-core, and an older one can misread them without
  // an error (before 1.66 `isolatedContext: false` was ignored: main-world reads came back empty).
  isCompatible(clientInfo: ClientInfo): boolean {
    const minor = (version: string) => version.split('.').slice(0, 2).join('.');
    return minor(clientInfo.version) === minor(this.config.version) && compareSemver(clientInfo.version, this.config.version) >= 0;
  }

  async run(clientInfo: ClientInfo, args: MinimistArgs, options?: { raw?: boolean, json?: boolean }): Promise<RunResult> {
    if (!this.isCompatible(clientInfo))
      throw new Error(`Client is v${clientInfo.version}, session '${this.name}' is v${this.config.version}. Run\n\n  patchright-cli${this.name !== 'default' ? ` -s=${this.name}` : ''} open\n\nto restart the browser session.`);

    const { socket } = await this._connect();
    if (!socket)
      throw new Error(`Browser '${this.name}' is not open. Run\n\n  patchright-cli${this.name !== 'default' ? ` -s=${this.name}` : ''} open\n\nto start the browser session.`);
    return await SocketConnectionClient.sendAndClose(socket, 'run', { args, cwd: process.cwd(), raw: options?.raw, json: options?.json });
  }

  async stop(): Promise<{ wasOpen: boolean }> {
    if (!await this.canConnect())
      return { wasOpen: false };
    await this._stopDaemon();
    return { wasOpen: true };
  }

  async deleteData(): Promise<{ existed: boolean, deletedUserDataDir: boolean }> {
    await this.stop();

    const browserToken = this.config.browser.launchOptions.channel ?? this.config.browser.browserName;
    const dataDirs = await fs.promises.readdir(this._sessionFile.daemonDir).catch(() => []);
    const matchingEntries = dataDirs.filter(file => file === `${this.name}.session` || isSessionProfileDir(file, this.name, browserToken));
    if (matchingEntries.length === 0)
      return { existed: false, deletedUserDataDir: false };

    let deletedUserDataDir = false;
    for (const entry of matchingEntries) {
      const userDataDir = path.resolve(this._sessionFile.daemonDir, entry);
      for (let i = 0; i < 5; i++) {
        try {
          await fs.promises.rm(userDataDir, { recursive: true });
          if (entry.startsWith('ud-'))
            deletedUserDataDir = true;
          break;
        } catch (e: any) {
          if (e.code === 'ENOENT')
            break;
          await new Promise(resolve => setTimeout(resolve, 1000));
          if (i === 4)
            throw e;
        }
      }
    }
    return { existed: true, deletedUserDataDir };
  }

  private async _connect(): Promise<{ socket?: net.Socket, error?: Error }> {
    return await new Promise(resolve => {
      const socket = net.createConnection(this.config.socketPath, () => {
        resolve({ socket });
      });
      socket.on('error', error => {
        if (os.platform() !== 'win32')
          void fs.promises.unlink(this.config.socketPath).catch(() => {}).then(() => resolve({ error }));
        else
          resolve({ error });
      });
    });
  }

  async canConnect(): Promise<boolean> {
    const { socket } = await this._connect();
    if (socket) {
      socket.destroy();
      return true;
    }
    return false;
  }

  static daemonArgs(sessionName: string, flags: DaemonFlags, configPath: string): string[] {
    const args = [
      cliDaemonPath,
      sessionName,
    ];
    if (flags.headed)
      args.push('--headed');
    if (flags.mobile)
      args.push('--mobile');
    if (flags.device)
      args.push(`--device=${flags.device}`);
    if (flags.browser)
      args.push(`--browser=${flags.browser}`);
    if (flags.persistent)
      args.push('--persistent');
    if (flags.profile)
      args.push(`--profile=${flags.profile}`);
    if (flags.extension)
      args.push('--extension');
    else if (flags.cdp)
      args.push(`--cdp=${flags.cdp}`);
    else if (flags.endpoint)
      args.push(`--endpoint=${flags.endpoint}`);
    // Always last and always ours: the merged user config plus everything the stealth
    // layer decided. Passing it disables the daemon's own .playwright/cli.config.json lookup.
    args.push(`--config=${configPath}`);
    return args;
  }

  static generatedConfigPath(clientInfo: ClientInfo, sessionName: string): string {
    return path.join(clientInfo.daemonProfilesDir, sessionName + '.daemon.json');
  }

  static async startDaemon(clientInfo: ClientInfo, launch: LaunchSpec): Promise<{ pid: number | undefined, sessionName: string, endpoint: string | undefined }> {
    await fs.promises.mkdir(clientInfo.daemonProfilesDir, { recursive: true });

    const sessionName = launch.sessionName;
    const errLog = path.join(clientInfo.daemonProfilesDir, sessionName + '.err');
    const err = fs.openSync(errLog, 'w');

    // The daemon reads its config once at startup; the file may carry proxy credentials,
    // so it is owner-only and removed as soon as the daemon is up.
    const configPath = Session.generatedConfigPath(clientInfo, sessionName);
    await fs.promises.writeFile(configPath, JSON.stringify(launch.daemonConfig, null, 2), { mode: 0o600 });

    const child = spawn(process.execPath, Session.daemonArgs(sessionName, launch.daemonFlags, configPath), {
      detached: true,
      stdio: ['ignore', 'pipe', err],
      cwd: process.cwd(), // Will be used as root.
      env: coreProcessEnv(launch.env),
      windowsHide: true,
    });

    let signalled = false;
    const sigintHandler = () => {
      signalled = true;
      child.kill('SIGINT');
    };
    const sigtermHandler = () => {
      signalled = true;
      child.kill('SIGTERM');
    };
    process.on('SIGINT', sigintHandler);
    process.on('SIGTERM', sigtermHandler);

    let outLog = '';
    const rejectWithPid = (reject: (e: Error) => void, message: string) =>
      reject(Object.assign(new Error(`Daemon pid=${child.pid}: ${message}`), { daemonPid: child.pid }));
    try {
      await new Promise<void>((resolve, reject) => {
        child.stdout!.on('data', data => {
          outLog += data.toString();
          if (outLog.includes('Daemon listening on'))
            resolve();
        });
        child.on('close', code => {
          if (!signalled) {
            const errLogContent = fs.readFileSync(errLog, 'utf-8');
            rejectWithPid(reject, `Daemon process exited with code ${code}` + (outLog ? '\n' + outLog : '') + (errLogContent ? '\n' + errLogContent : ''));
          }
        });
      });
    } finally {
      process.off('SIGINT', sigintHandler);
      process.off('SIGTERM', sigtermHandler);
      if (!process.env.PATCHRIGHT_CLI_KEEP_DAEMON_CONFIG)
        await fs.promises.rm(configPath, { force: true }).catch(() => {});
    }

    child.stdout!.destroy();
    child.unref();

    return { pid: child.pid, sessionName, endpoint: launch.daemonFlags.endpoint };
  }

  private async _stopDaemon(): Promise<void> {
    const { socket } = await this._connect();
    if (!socket)
      return;

    let error: Error | undefined;
    await SocketConnectionClient.sendAndClose(socket, 'stop', {}).catch(e => error = e);
    if (error && !error?.message?.includes('Session closed'))
      throw error;
  }

  async deleteSessionConfig() {
    await fs.promises.rm(this._sessionFile.file).catch(() => {});
  }
}

class SocketConnectionClient {
  private _connection: SocketConnection;
  private _nextMessageId = 1;
  private _callbacks = new Map<number, { resolve: (o: any) => void, reject: (e: Error) => void, method: string, params: any }>();

  constructor(socket: net.Socket) {
    this._connection = new SocketConnection(socket);
    this._connection.onmessage = message => this._onMessage(message);
    this._connection.onclose = () => this._rejectCallbacks();
  }

  async send(method: string, params: any = {}): Promise<any> {
    const messageId = this._nextMessageId++;
    const message = {
      id: messageId,
      method,
      params,
    };
    const responsePromise = new Promise<any>((resolve, reject) => {
      this._callbacks.set(messageId, { resolve, reject, method, params });
    });
    const [result] = await Promise.all([responsePromise, this._connection.send(message)]);
    return result;
  }

  static async sendAndClose(socket: net.Socket, method: string, params: any = {}): Promise<any> {
    const connection = new SocketConnectionClient(socket);
    try {
      return await connection.send(method, params);
    } finally {
      connection.close();
    }
  }

  close() {
    this._connection.close();
  }

  private _onMessage(object: { id: number, error?: string, result: any }) {
    if (object.id && this._callbacks.has(object.id)) {
      const callback = this._callbacks.get(object.id)!;
      this._callbacks.delete(object.id);
      if (object.error)
        callback.reject(new Error(object.error));
      else
        callback.resolve(object.result);
    } else if (object.id) {
      throw new Error(`Unexpected message id: ${object.id}`);
    } else {
      throw new Error(`Unexpected message without id: ${JSON.stringify(object)}`);
    }
  }

  private _rejectCallbacks() {
    for (const callback of this._callbacks.values())
      callback.reject(new Error('Session closed'));
    this._callbacks.clear();
  }
}
