import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gpuLoaded } from './sysstats.mjs';

test('gpuLoaded: busy GPU or near-full VRAM holds background model work; no GPU data does not', () => {
  assert.equal(gpuLoaded(null), false);
  assert.equal(gpuLoaded({ util: 10, memUsed: 2000, memTotal: 16000 }), false);
  assert.equal(gpuLoaded({ util: 80, memUsed: 2000, memTotal: 16000 }), true);
  assert.equal(gpuLoaded({ util: 5, memUsed: 14000, memTotal: 16000 }), true); // another app holding VRAM
});

test("gpuLoaded: Ollie's own loaded Ollama models don't count as the GPU being busy", () => {
  const g = { util: 5, memUsed: 14868, memTotal: 16311 }; // qwen3:8b + qwen2.5vl:7b resident, nothing else
  assert.equal(gpuLoaded(g), true);
  assert.equal(gpuLoaded(g, 13700), false);
  assert.equal(gpuLoaded({ util: 5, memUsed: 14868 + 9000, memTotal: 24000 }, 13700), false);
  assert.equal(gpuLoaded({ util: 5, memUsed: 15500, memTotal: 16311 }, 2000), true); // another app holds the rest
});
