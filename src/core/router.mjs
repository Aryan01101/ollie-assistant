// Decide what a chat message (desktop, phone or chat app) is: instant (calc, alarm, open), small talk, or a mission.
import { evaluate } from './calc.mjs';
import { parseAlarm } from './alarms.mjs';
import { classify as ollamaClassify } from './ollama.mjs';

// A bare number is not a calculation worth showing.
export const calcOf = (q) => (/^\s*[\d.]+\s*$/.test(q) ? null : evaluate(q));

export async function routeChat(text, { gpuBusy = false, classify = ollamaClassify, now = new Date() } = {}) {
  const value = calcOf(text);
  if (value !== null) return { type: 'calc', value };
  const alarm = parseAlarm(text, now);
  if (alarm) return { type: 'alarm', ...alarm };
  const open = text.trim().match(/^(open|launch|start)\s+(.+)/i);
  if (open) return { type: 'open', query: open[2].trim() };
  if (gpuBusy) return { type: 'mission' };
  // Ollama down or slow: treat as a mission rather than drop the request.
  const kind = await classify(text).catch(() => 'mission');
  return { type: kind === 'chat' ? 'chat' : 'mission' };
}
