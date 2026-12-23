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

// `tab-new --background`: Playwright's newPage() and the daemon's tab-select both activate the
// tab, which raises a headed Chrome over the window the user is working in. This one creates
// the target as a background tab and makes it the session's current tab without activating it.

import { runValue } from './pageShortcuts';

import type { ClientCommand } from '../stealth';

// `context.browser().contexts()[0]` is the session's own context (a --isolated-context tab may be
// current). Its id is passed on, because a throwaway session does not live in Chrome's default one.
// The marker in the URL tells the new page from a popup that opens at the same moment.
// bringToFront is replaced on the daemon's page object, not in the page, and for one call only:
// the tab-select that follows.
export function backgroundTabCode(marker: string): string {
  return `async page => {
  const browser = page.context().browser();
  const context = browser.contexts()[0];
  const opener = context.pages()[0];
  if (!opener)
    throw new Error('--background needs an open tab in the default context; run tab-new without it');
  const url = 'about:blank#${marker}';
  const session = await context.newCDPSession(opener);
  const { targetInfo } = await session.send('Target.getTargetInfo');
  await session.detach();
  const root = await browser.newBrowserCDPSession();
  try {
    const [created] = await Promise.all([
      context.waitForEvent('page', { predicate: p => p.url() === url, timeout: 10000 }),
      root.send('Target.createTarget', { url, background: true, browserContextId: targetInfo.browserContextId }),
    ]);
    created.bringToFront = async () => { delete created.bringToFront; };
  } finally {
    await root.detach();
  }
}`;
}

export function findTab(tabList: string, marker: string): number | undefined {
  const line = tabList.split(/\r?\n/).find(l => l.includes(`(about:blank#${marker})`));
  const index = line?.match(/^- (\d+):/)?.[1];
  return index === undefined ? undefined : Number(index);
}

export const backgroundTabCommand: ClientCommand = {
  name: 'tab-new',
  applies: args => args.background === true,
  async run(ctx) {
    if (ctx.args['isolated-context'] !== undefined)
      throw new Error('--background opens the tab in the default context; it cannot be combined with --isolated-context');
    const marker = `tab-${Date.now().toString(36)}`;
    await runValue(ctx, backgroundTabCode(marker));
    const index = findTab(await ctx.runInSession({ _: ['tab-list'] }, { raw: true, json: false }), marker);
    if (index === undefined)
      throw new Error('The background tab was opened but is not in tab-list');
    const selected = await ctx.runInSession({ _: ['tab-select', String(index)] });
    const url = ctx.args._[1];
    ctx.output.toolResult(url === undefined ? selected : await ctx.runInSession({ _: ['goto', String(url)] }));
  },
};
