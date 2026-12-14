import assert from 'node:assert/strict';
import test from 'node:test';
import {
  backoffDelayMs,
  parseRetryDelayMs,
  reportGeminiOverload,
  reportGeminiSuccess,
  resetGeminiGate,
  withGeminiSlot,
} from './gemini.gate.ts';

test('backoffDelayMs grows exponentially with jitter and is capped', () => {
  for (let i = 0; i < 50; i++) {
    const d0 = backoffDelayMs(0);
    const d2 = backoffDelayMs(2);
    const d9 = backoffDelayMs(9);
    assert.ok(d0 >= 1000 && d0 <= 2000, `attempt 0: ${d0}`);
    assert.ok(d2 >= 4000 && d2 <= 8000, `attempt 2: ${d2}`);
    assert.ok(d9 >= 10000 && d9 <= 20000, `capped: ${d9}`);
  }
});

test("parseRetryDelayMs follows Google's retryDelay hint", () => {
  const err = new Error('429 RESOURCE_EXHAUSTED {"details":[{"retryDelay":"31s"}]}');
  assert.equal(parseRetryDelayMs(err), 31_000);
  assert.equal(parseRetryDelayMs(new Error('503 high demand')), null);
});

test('after an overload, only one Gemini call runs at a time until it recovers', async () => {
  resetGeminiGate();
  reportGeminiOverload(0, new Error('retryDelay: "0s"'));

  let running = 0;
  let maxRunning = 0;
  const call = () =>
    withGeminiSlot(async () => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((r) => setTimeout(r, 10));
      running--;
    });
  await Promise.all([call(), call(), call()]);
  assert.equal(maxRunning, 1);

  for (let i = 0; i < 3; i++) reportGeminiSuccess();
  maxRunning = 0;
  await Promise.all([call(), call(), call()]);
  assert.equal(maxRunning, 2);
  resetGeminiGate();
});
