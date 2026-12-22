// "pc <cmd>" commands (chat, the bar, WhatsApp; the prefix is config assistant.commandPrefix) -> engine calls. Returns the reply text.
import { existsSync } from 'node:fs';
import { config } from './config.mjs';
import { outLine, PREFIX } from './triage.mjs';

const P = PREFIX;
const esc = P.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const CMD = new RegExp(`^\\s*${esc}\\s+(\\S[\\s\\S]*)$`, 'i');

const HELP = `pc <task> - start a mission
pc more <task> - continue the last mission
pc status - summarise the board
pc stop - stop everything
pc stop <n> - stop one card
pc allow <n> / pc deny <n> - answer an approval card
pc new [folder] - set the default folder for new missions
pc sessions [word] - list recent Claude sessions
pc resume <number|id> - continue that session as a mission
pc mail - list the latest mail
pc draft <n> <what to say> - save a reply to mail n in Drafts (you send it)`.replace(/\bpc /g, `${P} `);

const NO_MAIL = `Mail isn't set up yet. Turn it on in ${config.assistant.name}'s settings and sign in.`;

// v2 stream commands (coach, scout, mind, upgrade): [{ help, run(verb, arg, cmd) -> reply string | undefined }]. First reply wins.
// "pc <command>" -> "<command>", else null. Chat and bar text is a command only with the prefix.
export const pcCommand = (text) => CMD.exec(String(text ?? ''))?.[1] ?? null;

export async function runExtra(cmd, extra = []) {
  const [word = '', ...rest] = String(cmd).trim().split(/\s+/);
  for (const h of extra) {
    const r = await h.run(word.toLowerCase(), rest.join(' '), String(cmd).trim());
    if (typeof r === 'string' && r) return r;
  }
}

// mail facade (optional): latest(n) -> [{ id, from, fromName, subject, summary?, level? }], draft(item, whatToSay) -> saves a reply draft.
export async function handleCommand(cmd, { engine, store, sessions, state, mail, extra = [] }) {
  const [word, ...rest] = cmd.trim().split(/\s+/);
  const arg = rest.join(' ');
  const verb = word.toLowerCase();

  if (!verb || verb === 'help') return [HELP, ...extra.map((h) => h.help?.replace(/^pc /gm, `${P} `))].filter(Boolean).join('\n');
  if (verb === 'status') return engine.statusText();
  if (verb === 'stop' && !arg) { await engine.stop('all'); return 'Stopping everything.'; }
  if (verb === 'stop' && /^\d+$/.test(arg)) { await engine.stopByNumber(Number(arg)); return `Stopping card ${arg}.`; }
  if ((verb === 'allow' || verb === 'deny') && /^\d+$/.test(arg)) {
    await engine.answerCardByNumber(Number(arg), verb === 'allow');
    return `${verb === 'allow' ? 'Allowed' : 'Denied'} card ${arg}.`;
  }
  if (verb === 'new') {
    if (arg && !existsSync(arg)) return `Folder not found: ${arg}`;
    const cwd = arg || store.getSettings().defaultCwd;
    store.setSettings({ defaultCwd: cwd });
    return `New missions start in ${cwd}.`;
  }
  if (verb === 'sessions') {
    state.lastList = sessions(arg.toLowerCase(), 10);
    if (!state.lastList.length) return 'No matching sessions.';
    return state.lastList.map((s, i) => `${i + 1}. ${s.title}\n   ${s.when} · ${s.cwd}`).join('\n') + `\n\nReply: ${P} resume <number>`;
  }
  if (verb === 'resume' && arg) {
    const s = /^\d{1,2}$/.test(arg) ? state.lastList?.[Number(arg) - 1] : sessions('', 1000).find((x) => x.id.startsWith(arg));
    if (!s) return `Not found. Send "${P} sessions" first, then "${P} resume <number>".`;
    await engine.resumeSession(s.id, s.cwd, s.title);
    return `Resumed: ${s.title}\nNext "${P} more <task>" continues it in ${s.cwd}.`;
  }
  if (verb === 'mail' || verb === 'draft') {
    if (!mail) return NO_MAIL;
    if (verb === 'mail') {
      state.mailList = await mail.latest(10);
      if (!state.mailList.length) return 'No mail yet.';
      return state.mailList.map((m, i) => `${i + 1}. ${m.level === 'urgent' ? '[urgent] ' : ''}${outLine(m.fromName || m.from)}: ${outLine(m.subject)}${m.summary ? `\n   ${outLine(m.summary)}` : ''}`)
        .join('\n') + `\n\nReply: ${P} draft <number> <what to say>`;
    }
    const [, n, text] = arg.match(/^(\d{1,2})\s+([\s\S]+)$/) ?? [];
    if (!n) return `Usage: ${P} draft <number> <what to say>. Send "${P} mail" first for the numbers.`;
    const m = state.mailList?.[Number(n) - 1];
    if (!m) return `Not found. Send "${P} mail" first, then "${P} draft <number> <what to say>".`;
    await mail.draft(m, text.trim());
    return `Draft saved in Outlook Drafts: reply to "${outLine(m.subject)}". Check it and send it yourself.`;
  }
  const ext = await runExtra(cmd, extra); // after the v1 verbs, so a stream can't shadow stop/allow/deny
  if (ext) return ext;
  if (verb === 'more' && arg) { await engine.continueLast(arg); return 'On it. Continuing the last mission.'; }
  await engine.submit(cmd.trim(), 'whatsapp');
  return 'On it. Mission started (tasks soon on the board).';
}
