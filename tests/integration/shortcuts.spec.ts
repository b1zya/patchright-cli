/**
 * Copyright (c) 2026 b1zya (https://github.com/b1zya/patchright-cli).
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

import fs from 'fs';
import { test, expect } from 'patchright/test';

import { parseJson, runCli } from '../fixtures';

const page = `data:text/html,<title>Short</title><p id="p">Hello <b>world</b></p><button id="b" onclick="setTimeout(()=>document.getElementById('p').hidden=true,500)">hide</button><div style="height:3000px"></div><a id="far">far</a>`;

test('url, title, text, wait, wait-for and scroll-to print just the value', async ({}) => {
  expect((await runCli(['open', page])).exitCode).toBe(0);
  expect((await runCli(['title'])).output).toBe('Short');
  expect((await runCli(['url'])).output).toMatch(/^data:text\/html,/);
  expect(parseJson(await runCli(['text', '#p', '--json']))).toEqual({ text: 'Hello world' });
  expect((await runCli(['text', '--max-chars=5'])).output).toBe('Hello');
  expect((await runCli(['wait', '100'])).output).toBe('Waited 100ms');

  expect((await runCli(['click', '#b'])).exitCode).toBe(0);
  expect((await runCli(['wait-for', '#p', '--state=hidden', '--timeout=5000'])).output).toBe('#p is hidden');
  const missing = await runCli(['wait-for', '#nope', '--timeout=300']);
  expect(missing.exitCode).toBe(1);
  expect(missing.error).toContain('Timeout 300ms exceeded');

  expect((await runCli(['scroll-to', '#far'])).output).toMatch(/^Scrolled #far into view at x=\d+ y=\d+/);
  expect((await runCli(['close'])).exitCode).toBe(0);
});

test('cookie-import reads a cookies.txt and cookie-export writes it back without printing values', async ({}) => {
  const input = test.info().outputPath('in.txt');
  fs.writeFileSync(input, '# Netscape HTTP Cookie File\n.example.com\tTRUE\t/\tTRUE\t2000000000\tsid\tsecret-value\n#HttpOnly_example.org\tFALSE\t/\tFALSE\t0\ttok\tother\n');
  expect((await runCli(['open', 'data:text/html,cookies'])).exitCode).toBe(0);

  const imported = await runCli(['cookie-import', input]);
  expect(imported.output).toContain('Imported 2 cookies');
  expect(imported.output).not.toContain('secret-value');

  const output = test.info().outputPath('out.txt');
  const exported = parseJson(await runCli(['cookie-export', output, '--format=netscape', '--domain=example.com', '--json']));
  expect(exported).toEqual({ file: output, count: 1, format: 'netscape' });
  expect(fs.readFileSync(output, 'utf8')).toMatch(/^\.example\.com\tTRUE\t\/\tTRUE\t\d+\tsid\tsecret-value$/m);
  expect((await runCli(['close'])).exitCode).toBe(0);
});

test('cookie-clear --domain clears one site and never falls back to all of them', async ({}) => {
  expect((await runCli(['open', 'data:text/html,cookies'])).exitCode).toBe(0);
  for (const domain of ['.example.com', 'www.example.com', 'notexample.com', 'other.test'])
    expect((await runCli(['cookie-set', 'sid', '1', `--domain=${domain}`])).exitCode).toBe(0);

  for (const bad of ['--domain', '--domain=', '--domain=https://example.com/'])
    expect((await runCli(['cookie-clear', bad])).exitCode).toBe(1);
  expect(parseJson(await runCli(['cookie-clear', '--domain=example.com', '--json']))).toEqual({ domain: 'example.com', count: 2 });
  // The daemon's own --domain still reaches it.
  expect((await runCli(['cookie-delete', 'sid', '--domain=other.test'])).exitCode).toBe(0);
  const left = (await runCli(['cookie-list'])).output;
  expect(left).toContain('notexample.com');
  expect(left).not.toMatch(/domain: (\.|www\.)?(example\.com|other\.test)/);

  expect((await runCli(['cookie-clear'])).exitCode).toBe(0);
  expect((await runCli(['cookie-list'])).output).not.toContain('sid');
  expect((await runCli(['close'])).exitCode).toBe(0);
});

for (const flags of [[], ['--isolated']]) {
  test(`tab-new --background opens the current tab without activating it ${flags.join(' ')}`, async ({}) => {
    expect((await runCli(['open', 'data:text/html,<title>first</title>', ...flags])).exitCode).toBe(0);
    const opened = await runCli(['tab-new', `data:text/html,<title>back</title><button onclick="document.title='clicked'">go</button>`, '--background']);
    expect(opened.exitCode, opened.output + opened.error).toBe(0);
    expect(opened.output).toContain('### Snapshot');
    expect((await runCli(['click', 'button'])).exitCode).toBe(0);
    expect((await runCli(['title'])).output).toBe('clicked');
    expect((await runCli(['tab-list'])).output).toMatch(/- 0: \[first\].*\n- 1: \(current\) \[clicked\]/);

    // Activation is held back for that one selection only.
    expect((await runCli(['tab-select', '0'])).exitCode).toBe(0);
    expect((await runCli(['tab-select', '1'])).exitCode).toBe(0);
    expect(await runCli(['run-code', 'async page => Object.hasOwn(page, "bringToFront")', '--raw'])).toEqual(expect.objectContaining({ output: 'false' }));

    const refused = await runCli(['tab-new', '--background', '--isolated-context=x']);
    expect(refused.exitCode).toBe(1);
    expect(refused.error).toContain('cannot be combined');
    expect((await runCli(['close'])).exitCode).toBe(0);
  });
}
