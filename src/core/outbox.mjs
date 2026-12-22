// Protected core: the only path that sends anything in the user's name. A draft goes out only when the user
// approved that exact text (dashboard echoes the text it rendered; WhatsApp sends the 4-hex code of it).
import { createHash } from 'node:crypto';

const LINKEDIN_IN = /^https:\/\/(www\.)?linkedin\.com\/in\/[\w-]+\/?$/;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const DONE = ['sent', 'saved_draft', 'copied'];
const EDITABLE = ['draft', 'failed'];
const str = (s) => typeof s === 'string' && s.trim() !== '';

export const code = (text) => createHash('sha256').update(String(text)).digest('hex').slice(0, 4);

// senders: { email(d) -> 'sent'|'saved_draft', linkedin(d) -> 'copied' }; rewrite(text, instruction) -> new text.
export function createOutbox({ store, senders, rewrite, now = Date.now }) {
  const sending = new Set();

  function get(id) {
    const d = store.get('outbox', id);
    if (!d) throw new Error('No such draft');
    return d;
  }
  function editable(id) {
    const d = get(id);
    if (sending.has(id) || !EDITABLE.includes(d.status)) throw new Error(`Draft ${d.n} is ${d.status}`);
    return d;
  }
  const edit = (d, kind, text, note) => store.patch('outbox', d.id, { text, status: 'draft', history: [...d.history, { at: now(), kind, text, ...(note ? { note } : {}) }] });

  function create({ channel, to = {}, why, subject = '', text, opportunityId = null }) {
    if (!str(to.name) || !str(to.role)) throw new Error('A draft needs who: to.name and to.role');
    if (!str(why)) throw new Error('A draft needs why');
    if (!str(text)) throw new Error('A draft needs text');
    if (channel === 'email') { if (!EMAIL.test(to.email ?? '')) throw new Error('Email drafts need a valid to.email'); }
    else if (channel === 'linkedin') { if (!LINKEDIN_IN.test(to.linkedin ?? '')) throw new Error('LinkedIn drafts need a https://linkedin.com/in/... profile'); }
    else throw new Error('channel must be email or linkedin');
    const who = { name: to.name.trim(), role: to.role.trim(), company: String(to.company ?? '').trim(),
      ...(channel === 'email' ? { email: to.email } : { linkedin: to.linkedin }) };
    return store.put('outbox', { n: store.nextNumber(), opportunityId, channel, to: who, why: why.trim(), subject: String(subject), text,
      status: 'draft', history: [{ at: now(), kind: 'draft', text }], sentAt: null, via: null });
  }

  async function revise(id, instruction) {
    const d = editable(id);
    const text = await rewrite(d.text, String(instruction ?? ''));
    if (!str(text)) throw new Error('The rewrite came back empty');
    return edit(editable(id), 'revise', text.slice(0, 4000), String(instruction).slice(0, 300)); // re-read: approve may have run meanwhile
  }

  function replace(id, text) {
    if (!str(text)) throw new Error('A draft needs text');
    return edit(editable(id), 'replace', text.slice(0, 4000));
  }

  function reject(id) { return store.patch('outbox', editable(id).id, { status: 'rejected' }); }

  async function approve(id, { text, code: c, via } = {}) {
    const d = get(id);
    if (sending.has(id)) return 'already sending';
    if (d.status === 'rejected') return 'rejected';
    if (d.status !== 'draft') return `already ${d.status}`;
    const ok = via === 'dashboard' ? text === d.text : via === 'whatsapp' && typeof c === 'string' && c.toLowerCase() === code(d.text);
    if (!ok) return 'changed: review the new text';
    sending.add(id);
    let status;
    try {
      const r = await senders[d.channel]({ ...d, to: { ...d.to } }); // a copy: a sender can't edit the stored draft
      status = DONE.includes(r) ? r : 'failed';
    } catch { status = 'failed'; } // no retry: the user decides
    finally { sending.delete(id); }
    store.patch('outbox', id, { status, sentAt: status === 'failed' ? null : now(), via });
    return status;
  }

  return { create, revise, replace, reject, approve, code };
}
