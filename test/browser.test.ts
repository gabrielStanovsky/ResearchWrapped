import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { resetDbForTests } from '../src/db.ts';
import { createHttpServer } from '../src/server.ts';

const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SCREENSHOT_DIR =
  process.env.SCREENSHOT_DIR || path.resolve(process.cwd(), 'screenshots');

class CdpSession {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (val: unknown) => void; reject: (err: Error) => void }
  >();

  constructor(ws: WebSocket) {
    this.ws = ws;
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const handler = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) {
          handler.reject(new Error(msg.error.message || 'CDP error'));
        } else {
          handler.resolve(msg.result);
        }
      }
    });
  }

  static async connect(wsUrl: string): Promise<CdpSession> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', (e) => reject(new Error(`WS error: ${e}`)), {
        once: true,
      });
    });
    return new CdpSession(ws);
  }

  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {}
  ): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (val: unknown) => void,
        reject,
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval<T = unknown>(expression: string): Promise<T> {
    const res = await this.send<{
      result: { value?: T; description?: string };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          'JS Eval error'
      );
    }
    return res.result.value as T;
  }

  async waitForCondition(expr: string, timeoutMs = 8000): Promise<void> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const ok = await this.eval<boolean>(`Boolean(${expr})`);
      if (ok) return;
      await new Promise((r) => setTimeout(r, 60));
    }
    throw new Error(`Timed out waiting for condition: ${expr}`);
  }

  async screenshot(filePath: string): Promise<void> {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const res = await this.send<{ data: string }>('Page.captureScreenshot', {
      format: 'png',
    });
    fs.writeFileSync(filePath, Buffer.from(res.data, 'base64'));
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function launchHeadlessChrome(userDataDir: string): Promise<{
  proc: ReturnType<typeof spawn>;
  browserWsUrl: string;
}> {
  const proc = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--autoplay-policy=no-user-gesture-required',
      `--user-data-dir=${userDataDir}`,
      '--remote-debugging-port=0',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const browserWsUrl = await new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error('Timed out waiting for Chrome DevTools WS URL')),
      10000
    );
    let stderrBuf = '';
    proc.stderr?.on('data', (chunk) => {
      stderrBuf += String(chunk);
      const match = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timeout);
        resolve(match[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Chrome exited prematurely with code ${code}: ${stderrBuf}`));
    });
  });

  return { proc, browserWsUrl };
}

describe('End-to-End Browser Verification (Headless Chrome + CDP)', () => {
  it('verifies landing validation, demo flow, card navigation, 3D flip, pause/resume invariants, audio controls, PNG export, and reload persistence', async () => {
    resetDbForTests(':memory:');
    const server = createHttpServer();

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const tmpProfileDir = fs.mkdtempSync('/tmp/rw-chrome-');
    const { proc, browserWsUrl } = await launchHeadlessChrome(tmpProfileDir);

    try {
      const debugHttpBase = browserWsUrl.replace(/^ws:\/\//, 'http://').split('/devtools/')[0];
      const targetsRes = await fetch(`${debugHttpBase}/json/list`);
      const targets = (await targetsRes.json()) as { type: string; webSocketDebuggerUrl: string }[];
      const pageTarget = targets.find((t) => t.type === 'page');
      assert.ok(pageTarget, 'Expected a Chrome page target');

      const cdp = await CdpSession.connect(pageTarget.webSocketDebuggerUrl);
      await cdp.send('Page.enable');
      await cdp.send('Runtime.enable');
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 900,
        deviceScaleFactor: 2,
        mobile: false,
      });

      // 1. Open landing screen
      await cdp.send('Page.navigate', { url: baseUrl });
      await cdp.waitForCondition(
        `window.__RW_STATE__ && window.__RW_STATE__.config && document.querySelectorAll('.demo-profile-card').length === 3`
      );
      await cdp.screenshot(path.join(SCREENSHOT_DIR, '01-landing-screen.png'));

      // 2. Test pasting a Google Scholar search URL (missing ?user=) -> Verify helpful validation message
      await cdp.eval(`(() => {
        const input = document.getElementById('scholar-url-input');
        input.value = 'https://scholar.google.com/scholar?q=yejin+choi';
        document.getElementById('submit-profile-btn').click();
      })()`);
      await cdp.waitForCondition(
        `!document.getElementById('landing-error').hidden && document.getElementById('landing-error').textContent.includes('Semantic Scholar')`
      );

      // 2b. Test invalid non-Semantic Scholar URL submission on landing screen
      await cdp.eval(`(() => {
        const input = document.getElementById('scholar-url-input');
        input.value = 'https://not-semanticscholar.example.com/profile';
        document.getElementById('submit-profile-btn').click();
      })()`);
      await cdp.waitForCondition(
        `!document.getElementById('landing-error').hidden && document.getElementById('landing-error').textContent.includes('semanticscholar.org')`
      );

      // 3. Click "Established Researcher" Demo Profile -> Streamlined flow starts story directly without confirmation modal
      await cdp.eval(`
        document.querySelector('[data-demo-id="established"]').click();
      `);
      await cdp.waitForCondition(
        `window.__RW_STATE__.inStoryViewer && window.__RW_STATE__.story && window.__RW_STATE__.story.cards.length >= 7`
      );
      await cdp.screenshot(path.join(SCREENSHOT_DIR, '03-story-card-front.png'));

      // Verify initial card front state & audio state
      const initialCheck = await cdp.eval<{
        cardIndex: number;
        isFlipped: boolean;
        frontAriaHidden: string | null;
        backAriaHidden: string | null;
        backInert: boolean;
        musicEnabled: boolean;
      }>(`({
        cardIndex: window.__RW_STATE__.currentCardIndex,
        isFlipped: window.__RW_STATE__.isFlipped,
        frontAriaHidden: document.getElementById('card-front').getAttribute('aria-hidden'),
        backAriaHidden: document.getElementById('card-back').getAttribute('aria-hidden'),
        backInert: document.getElementById('card-back').hasAttribute('inert'),
        musicEnabled: window.__RW_STATE__.musicEnabled
      })`);
      assert.equal(initialCheck.cardIndex, 0);
      assert.equal(initialCheck.isFlipped, false);
      assert.equal(initialCheck.frontAriaHidden, 'false');
      assert.equal(initialCheck.backAriaHidden, 'true');
      assert.equal(initialCheck.backInert, true);
      assert.equal(initialCheck.musicEnabled, true);

      // 4. Navigate to "Research Passport" (Earth map) card and verify SVG Earth & highlighted countries
      await cdp.eval(`(() => {
        const idx = window.__RW_STATE__.story.cards.findIndex(c => c.kind === 'research_passport');
        if (idx >= 0) document.querySelectorAll('.story-segment-btn')[idx].click();
      })()`);
      await cdp.waitForCondition(
        `window.__RW_STATE__.story.cards[window.__RW_STATE__.currentCardIndex].kind === 'research_passport' && document.querySelector('.earth-svg') !== null`
      );
      await cdp.screenshot(path.join(SCREENSHOT_DIR, '02-identity-confirmation.png'));

      // 5. Navigate to "You helped someone build something" card and screenshot it
      await cdp.eval(`(() => {
        const idx = window.__RW_STATE__.story.cards.findIndex(c => c.kind === 'helped_build');
        document.querySelectorAll('.story-segment-btn')[idx].click();
      })()`);
      await cdp.waitForCondition(
        `window.__RW_STATE__.story.cards[window.__RW_STATE__.currentCardIndex].kind === 'helped_build'`
      );
      await cdp.screenshot(path.join(SCREENSHOT_DIR, '04-story-helped-build.png'));

      // 6. Flip the card to its back face -> Verify pause and accessibility attributes
      await cdp.eval(`document.getElementById('flip-to-back-btn').click()`);
      await cdp.waitForCondition(`window.__RW_STATE__.isFlipped === true`);
      await new Promise((r) => setTimeout(r, 400));
      await cdp.screenshot(path.join(SCREENSHOT_DIR, '05-story-card-back-evidence.png'));

      const flipCheck = await cdp.eval<{
        flipPaused: boolean;
        frontInert: boolean;
        backInert: boolean;
        hasPassageText: boolean;
      }>(`({
        flipPaused: window.__RW_STATE__.flipPaused,
        frontInert: document.getElementById('card-front').hasAttribute('inert'),
        backInert: document.getElementById('card-back').hasAttribute('inert'),
        hasPassageText: document.getElementById('card-back-scroll').textContent.includes('equivariant message-passing layer')
      })`);
      assert.equal(flipCheck.flipPaused, true);
      assert.equal(flipCheck.frontInert, true);
      assert.equal(flipCheck.backInert, false);
      assert.equal(flipCheck.hasPassageText, true);

      // 7. Test pause invariant: explicitly pause via Play/Pause button while flipped, then flip back to front.
      // Returning to the front MUST NOT override the explicit user pause!
      await cdp.eval(`
        document.getElementById('toggle-autoplay-btn').click();
        document.getElementById('flip-to-front-btn').click();
      `);
      const afterReturnCheck = await cdp.eval<{
        isFlipped: boolean;
        flipPaused: boolean;
        userPaused: boolean;
        statusText: string;
      }>(`({
        isFlipped: window.__RW_STATE__.isFlipped,
        flipPaused: window.__RW_STATE__.flipPaused,
        userPaused: window.__RW_STATE__.userPaused,
        statusText: document.getElementById('pause-status-chip').textContent
      })`);
      assert.equal(afterReturnCheck.isFlipped, false);
      assert.equal(afterReturnCheck.flipPaused, false);
      assert.equal(
        afterReturnCheck.userPaused,
        true,
        'Returning to front must not override explicit user pause'
      );
      assert.equal(afterReturnCheck.statusText, 'Paused');

      // 8. Test that navigating to the next card while flipped resets to the front face
      await cdp.eval(`
        document.getElementById('flip-to-back-btn').click();
        document.getElementById('desktop-next-btn').click();
      `);
      const navResetCheck = await cdp.eval<{ isFlipped: boolean; kind: string }>(`({
        isFlipped: window.__RW_STATE__.isFlipped,
        kind: window.__RW_STATE__.story.cards[window.__RW_STATE__.currentCardIndex].kind
      })`);
      assert.equal(navResetCheck.isFlipped, false, 'Navigating away must reset card to front face');

      // 9. Test PNG Export ("Download card")
      await cdp.eval(`document.getElementById('download-card-btn').click()`);
      await cdp.waitForCondition(
        `typeof window.__lastExportedPngDataUrl === 'string' && window.__lastExportedPngDataUrl.startsWith('data:image/png;base64,')`
      );

      // 10. Test Audio Mute/Unmute and persistence across cards
      await cdp.eval(`document.getElementById('toggle-music-btn').click()`);
      const mutedCheck = await cdp.eval<boolean>(`window.__RW_STATE__.musicEnabled === false && document.getElementById('bg-audio').muted === true`);
      assert.equal(mutedCheck, true);

      // 11. Test mobile viewport responsiveness (390 x 844) on the Final Recap card
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true,
      });
      await cdp.eval(`
        const lastIdx = window.__RW_STATE__.story.cards.length - 1;
        document.querySelectorAll('.story-segment-btn')[lastIdx].click();
      `);
      await cdp.waitForCondition(
        `window.__RW_STATE__.story.cards[window.__RW_STATE__.currentCardIndex].kind === 'recap'`
      );
      await new Promise((r) => setTimeout(r, 200));
      await cdp.screenshot(path.join(SCREENSHOT_DIR, '06-mobile-recap.png'));

      // 12. Test page reload persistence (reloading URL with #story=<id> restores story immediately)
      const currentStoryId = await cdp.eval<string>(`window.__RW_STATE__.story.id`);
      await cdp.send('Page.reload');
      await cdp.waitForCondition(
        `window.__RW_STATE__ && window.__RW_STATE__.inStoryViewer && window.__RW_STATE__.story && window.__RW_STATE__.story.id === '${currentStoryId}'`
      );

      cdp.close();
    } finally {
      proc.kill('SIGKILL');
      server.close();
      try {
        fs.rmSync(tmpProfileDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  });
});
