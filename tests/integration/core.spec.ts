/**
 * Copyright (c) Microsoft Corporation.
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
import path from 'path';
import { test, expect } from 'patchright/test';

import { runCli } from '../fixtures';

test('open data URL', { annotation: { type: 'issue', description: 'https://github.com/microsoft/playwright-cli/issues/502' } }, async ({}) => {
  const argumentError = "boolean option '--headed' should not be passed with '=value', use '--headed' or '--no-headed' instead";
  expect(await runCli(['open', '--headed=false'])).toEqual({
    output: '',
    error: argumentError,
    exitCode: 1,
  });
  // Upstream also expects `--json` to wrap argument errors as { isError, error } on stdout
  // (microsoft/playwright-cli#522); that client change ships after Playwright 1.64, so it
  // arrives with a later patchright-core roll.

  expect(await runCli(['open', 'data:text/html,hello', '--persistent'])).toEqual(expect.objectContaining({
    output: expect.stringContaining('hello'),
    exitCode: 0,
  }));

  expect(await runCli(['delete-data'])).toEqual(expect.objectContaining({
    output: expect.stringContaining('Deleted user data for'),
    exitCode: 0,
  }));
});

// The check also reads the home directory; point it away from the developer's own copies.
function updateCheckEnv() {
  const home = test.info().outputPath('user');
  return { CI: '', NO_UPDATE_NOTIFIER: '', HOME: home, USERPROFILE: home };
}

test('warns when a skill copy in the home directory is out of date', async ({}) => {
  const env = updateCheckEnv();
  for (const dir of ['.agents', '.codex']) {
    const skillDir = path.join(env.HOME, dir, 'skills', 'patchright-cli');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), 'old');
  }
  const { error } = await runCli(['--help'], env);
  expect(error).toContain(`'~/.agents/skills/patchright-cli'`);
  expect(error).toContain('Run `patchright-cli install --skills=agents --global`');
  expect(error).toContain(`'~/.codex/skills/patchright-cli'`);
  expect(error).toContain('Delete that directory');
  expect(error).not.toContain('.claude');
});

test('warns when installed skill is out of date', async ({}) => {
  expect(await runCli(['install', '--skills'], { NO_UPDATE_NOTIFIER: '1' })).toEqual(expect.objectContaining({
    exitCode: 0,
  }));

  const skillFile = path.join(test.info().outputPath(), '.claude', 'skills', 'patchright-cli', 'SKILL.md');
  fs.appendFileSync(skillFile, 'x');

  // Upstream's default target is `agents` since Playwright 1.67; ours stays `claude`.
  expect(await runCli(['install', '--skills=agents'], { NO_UPDATE_NOTIFIER: '1' })).toEqual(expect.objectContaining({
    exitCode: 0,
  }));
  const agentsSkillFile = path.join(test.info().outputPath(), '.agents', 'skills', 'patchright-cli', 'SKILL.md');
  fs.appendFileSync(agentsSkillFile, 'x');

  const env = updateCheckEnv();
  const { error } = await runCli(['--help'], env);
  expect(error).toContain('does not match the tool version');
  expect(error).toContain('Run `patchright-cli install --skills`');
  expect(error).toContain('Run `patchright-cli install --skills=agents`');

  expect(await runCli(['--help'], env)).toEqual(expect.objectContaining({
    error: expect.not.stringContaining('does not match the tool version'),
  }));
});

test('install --skills --global fills the home directory and leaves no workspace marker', async ({}) => {
  const cwd = test.info().outputPath();
  const home = test.info().outputPath('user');
  fs.mkdirSync(home, { recursive: true });
  const env = { NO_UPDATE_NOTIFIER: '1', HOME: home, USERPROFILE: home };
  const skillDir = path.join(home, '.claude', 'skills', 'patchright-cli');

  const text = await runCli(['install', '--skills', '--global'], env);
  expect(text.exitCode).toBe(0);
  expect(text.output).toContain(`Installed the skill to ${skillDir}`);
  expect(text.output).not.toContain('Workspace initialized');
  expect(fs.existsSync(path.join(skillDir, 'SKILL.md'))).toBe(true);

  const json = JSON.parse((await runCli(['install', '--skills=agents', '-g', '--json'], env)).output);
  expect(json).toEqual({ installed: true, skillDir: path.join(home, '.agents', 'skills', 'patchright-cli') });

  // A marker here would turn the directory, often the home itself, into a shared workspace.
  for (const dir of [cwd, home])
    expect(fs.existsSync(path.join(dir, '.playwright'))).toBe(false);
  expect(fs.existsSync(path.join(cwd, '.claude'))).toBe(false);
});

test('warns when an installed reference file drifts', async ({}) => {
  expect(await runCli(['install', '--skills'], { NO_UPDATE_NOTIFIER: '1' })).toEqual(expect.objectContaining({
    exitCode: 0,
  }));

  const reference = path.join(test.info().outputPath(), '.claude', 'skills', 'patchright-cli', 'references', 'stealth.md');
  fs.appendFileSync(reference, 'x');

  expect(await runCli(['--help'], updateCheckEnv())).toEqual(expect.objectContaining({
    error: expect.stringContaining('does not match the tool version'),
  }));
});

test('does not warn when installed skill only differs in line endings', async ({}) => {
  expect(await runCli(['install', '--skills'], { NO_UPDATE_NOTIFIER: '1' })).toEqual(expect.objectContaining({
    exitCode: 0,
  }));

  const skillFile = path.join(test.info().outputPath(), '.claude', 'skills', 'patchright-cli', 'SKILL.md');
  fs.writeFileSync(skillFile, fs.readFileSync(skillFile, 'utf8').replace(/\n/g, '\r\n'));

  expect(await runCli(['--help'], updateCheckEnv())).toEqual(expect.objectContaining({
    error: expect.not.stringContaining('does not match the tool version'),
  }));
});

test('caches the update check in the default registry directory', async ({}) => {
  // Redirect the home/cache directories so the real user cache is untouched, and
  // leave PATCHRIGHT_CLI_HOME empty so the default path is used.
  const home = test.info().outputPath('home');
  fs.mkdirSync(home, { recursive: true });
  const env = {
    CI: '',
    NO_UPDATE_NOTIFIER: '',
    PATCHRIGHT_CLI_HOME: '',
    HOME: home,
    USERPROFILE: home,
    XDG_CACHE_HOME: path.join(home, '.cache'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
  };

  expect(await runCli(['--version'], env)).toEqual(expect.objectContaining({ exitCode: 0 }));

  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory())
        walk(full);
      else if (entry.name === 'cli-update-check.json')
        found.push(full);
    }
  };
  walk(home);

  expect(found).toHaveLength(1);
  expect(JSON.parse(fs.readFileSync(found[0], 'utf8')).lastCheck).toEqual(expect.any(Number));
});
