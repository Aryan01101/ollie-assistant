// Mail poll glue: new mail -> local triage -> store 'mail'. Urgent is told at once, normal mail goes in an hourly digest.
import { triage, digest, draftText, outLine } from './triage.mjs';

const HOUR = 3600_000;
const time = (iso) => Date.parse(iso) || 0;

// mail: createMail(...) instance; tell(text, { urgent }) delivers; chat: ollama chat.
export function createInbox({ mail, store, chat, tell, now = Date.now }) {
  let running = false;
  let lastDigest = 0; // shortcut: in memory, so a restart can send one digest early; persist it if that annoys

  async function poll() {
    if (running) return; // triage of a big batch can outlast the 5-minute interval
    running = true;
    try {
      const cfg = store.getSettings().mail;
      // First run: only the last hour, not the whole inbox.
      const since = cfg.lastSeen || new Date(now() - HOUR).toISOString();
      const fresh = (await mail.listNew(since)).filter((m) => !store.get('mail', m.id))
        .sort((a, b) => time(a.receivedDateTime) - time(b.receivedDateTime));
      let newest = since;
      for (const m of fresh) {
        const t = await triage(m, { chat });
        store.put('mail', { ...m, ...t, digested: t.level !== 'normal' });
        if (t.level === 'urgent') tell(`Urgent mail from ${outLine(m.fromName || m.from) || 'someone'}: ${outLine(t.summary)}\nReply "pc mail" for the list.`, { urgent: true });
        if (time(m.receivedDateTime) > time(newest)) newest = m.receivedDateTime;
      }
      if (newest !== cfg.lastSeen) store.setSettings({ mail: { ...store.getSettings().mail, lastSeen: newest } });

      const pending = store.list('mail', (x) => x.level === 'normal' && !x.digested);
      if (pending.length && now() - lastDigest >= HOUR) {
        lastDigest = now();
        tell(digest(pending));
        for (const x of pending) store.patch('mail', x.id, { digested: true });
      }
    } finally { running = false; }
  }

  // The facade handleCommand expects.
  const latest = (n) => store.list('mail').sort((a, b) => time(b.receivedDateTime) - time(a.receivedDateTime)).slice(0, n);
  const draft = async (item, text) => mail.createReplyDraft(item.id, await draftText(item, text, { chat }));

  return { poll, latest, draft };
}
