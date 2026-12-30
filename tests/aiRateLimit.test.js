import test from 'node:test';
import assert from 'node:assert/strict';
import { AiService } from '../server/ai.js';

function makeAiConfig(overrides = {}) {
  return {
    aiProvider: 'gemini',
    geminiApiKey: 'dummy-test-key',
    geminiModel: 'gemini-3.5-flash-lite',
    groqApiKey: '',
    groqModel: 'llama-3.1-8b-instant',
    aiTimeoutMs: 2000,
    aiMaxConcurrency: 1,
    aiMaxCallsPerMinute: 4,
    aiMaxCallsPerDay: 10,
    aiCommentaryMinIntervalMs: 30000,
    aiCommentaryKeyMomentsOnly: true,
    aiCooldownMs: 60000,
    aiAskCacheTtlMs: 15000,
    ...overrides,
  };
}

test('commentary skips AI calls when zero clients are connected', async () => {
  const ai = new AiService(makeAiConfig());
  const originalFetch = global.fetch;
  let fetchCalls = 0;
  global.fetch = async () => {
    fetchCalls += 1;
    throw new Error('Should not be called');
  };

  try {
    const res = await ai.generateBallCommentary(
      { overDisplay: '0.1', batter: 'A', bowler: 'B', battingRuns: 6, isWicket: false, deliveryType: 'six' },
      { connectedClients: 0 }
    );
    assert.equal(res.source, 'fallback');
    assert.equal(fetchCalls, 0);
    assert.equal(ai.getRateLimitStatus().skippedNoClients, 1);
  } finally {
    global.fetch = originalFetch;
  }
});

test('commentary skips non-key deliveries and enforces minimum interval', async () => {
  const ai = new AiService(makeAiConfig({ aiCommentaryMinIntervalMs: 60000 }));
  const originalFetch = global.fetch;
  let fetchCalls = 0;
  global.fetch = async () => {
    fetchCalls += 1;
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'Massive six over long-on!' }] } }],
      }),
    };
  };

  try {
    // Dot ball -> skipped
    const dot = await ai.generateBallCommentary(
      { overDisplay: '0.1', batter: 'A', bowler: 'B', battingRuns: 0, isWicket: false, deliveryType: 'dot' },
      { connectedClients: 2 }
    );
    assert.equal(dot.source, 'fallback');
    assert.equal(fetchCalls, 0);

    // First six -> calls LLM once
    const six1 = await ai.generateBallCommentary(
      { overDisplay: '0.2', batter: 'A', bowler: 'B', battingRuns: 6, isWicket: false, deliveryType: 'six' },
      { connectedClients: 2 }
    );
    assert.equal(six1.source, 'ai');
    assert.equal(fetchCalls, 1);

    // Immediate wicket within 60s cooldown interval -> throttled
    const wkt = await ai.generateBallCommentary(
      { overDisplay: '0.3', batter: 'A', bowler: 'B', battingRuns: 0, isWicket: true, deliveryType: 'wicket' },
      { connectedClients: 2 }
    );
    assert.equal(wkt.source, 'fallback');
    assert.equal(fetchCalls, 1);
    assert.equal(ai.getRateLimitStatus().skippedThrottled, 2);
  } finally {
    global.fetch = originalFetch;
  }
});

test('global per-minute cap and headroom reserve protect interactive calls', async () => {
  const ai = new AiService(
    makeAiConfig({
      aiMaxCallsPerMinute: 3,
      aiMaxCallsPerDay: 50,
      aiCommentaryMinIntervalMs: 0,
    })
  );
  const originalFetch = global.fetch;
  let fetchCalls = 0;
  global.fetch = async () => {
    fetchCalls += 1;
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'OK' }] } }],
      }),
    };
  };

  try {
    // Background commentary can only use 3 - 2 = 1 call/min (reserves 2 for moderation/ask)
    await ai.callLlm({ kind: 'commentary', systemPrompt: 's', userPrompt: 'u' });
    await assert.rejects(
      () => ai.callLlm({ kind: 'commentary', systemPrompt: 's', userPrompt: 'u' }),
      /AI_RATE_LIMIT_MINUTE/
    );

    // Interactive moderation can still use the reserved 2 calls
    await ai.callLlm({ kind: 'moderation', systemPrompt: 's', userPrompt: 'u' });
    await ai.callLlm({ kind: 'ask', systemPrompt: 's', userPrompt: 'u' });

    // 4th call exceeds global cap
    await assert.rejects(
      () => ai.callLlm({ kind: 'moderation', systemPrompt: 's', userPrompt: 'u' }),
      /AI_RATE_LIMIT_MINUTE/
    );
    assert.equal(fetchCalls, 3);
  } finally {
    global.fetch = originalFetch;
  }
});

test('429 trips circuit breaker immediately without retrying', async () => {
  const ai = new AiService(makeAiConfig({ aiCooldownMs: 60000 }));
  const originalFetch = global.fetch;
  let fetchCalls = 0;
  global.fetch = async () => {
    fetchCalls += 1;
    return {
      ok: false,
      status: 429,
      text: async () => 'Rate limit exceeded',
    };
  };

  try {
    await assert.rejects(
      () => ai.callLlm({ kind: 'ask', systemPrompt: 's', userPrompt: 'u' }),
      /429/
    );
    assert.equal(fetchCalls, 1); // No retry storm!

    // Subsequent call blocked locally by cooldown without touching fetch
    await assert.rejects(
      () => ai.callLlm({ kind: 'ask', systemPrompt: 's', userPrompt: 'u' }),
      /AI_COOLDOWN/
    );
    assert.equal(fetchCalls, 1);

    const status = ai.getRateLimitStatus();
    assert.equal(status.cooldownActive, true);
    assert.equal(status.cooldownTrips, 1);
  } finally {
    global.fetch = originalFetch;
  }
});
