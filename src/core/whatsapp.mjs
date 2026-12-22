// WhatsApp linked device (Baileys). Only messages YOU send in your own "Message yourself" chat,
// starting with the command prefix ("pc " by default), are acted on.
import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, jidNormalizedUser } from 'baileys';
import QRCode from 'qrcode';
import pino from 'pino';
import { exec } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PREFIX as P } from './triage.mjs';

const PREFIX = `${P.toLowerCase()} `;
const BOT = '🤖 ';

export function startWhatsApp({ authDir, log, onCommand }) {
  const qrDir = dirname(authDir);
  const started = Math.floor(Date.now() / 1000);
  let sock, selfIds = [], connected = false, qrOpened = false;

  async function sendTo(jid, text) {
    for (let i = 0; i < text.length; i += 3500) await sock.sendMessage(jid, { text: BOT + text.slice(i, i + 3500) });
  }

  async function connect() {
    const { state: auth, saveCreds } = await useMultiFileAuthState(authDir);
    const { version } = await fetchLatestBaileysVersion();
    sock = makeWASocket({ auth, version, logger: pino({ level: 'silent' }), markOnlineOnConnect: false, syncFullHistory: false });
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
      if (qr) {
        await QRCode.toFile(join(qrDir, 'qr.png'), qr, { width: 400 });
        log(`QR ready: WhatsApp > Linked devices > Link a device, scan ${join(qrDir, 'qr.png')}`);
        // QR rotates every ~20 s: open a self-refreshing page once instead of a new viewer each time
        if (!qrOpened) {
          qrOpened = true;
          writeFileSync(join(qrDir, 'qr.html'), '<meta http-equiv="refresh" content="4"><body style="text-align:center;font:20px sans-serif"><p>WhatsApp &gt; Linked devices &gt; Link a device</p><img src="qr.png">');
          exec(`start "" "${join(qrDir, 'qr.html')}"`);
        }
      }
      if (connection === 'open') {
        selfIds = [sock.user?.id, sock.user?.lid].filter(Boolean).map(jidNormalizedUser);
        connected = true;
        log(`WhatsApp connected as ${selfIds.join(', ')}`);
      }
      if (connection === 'close') {
        connected = false;
        const status = lastDisconnect?.error?.output?.statusCode;
        // Electron app keeps running: just stop reconnecting
        if (status === DisconnectReason.loggedOut) return log(`WhatsApp logged out. Delete ${authDir} and restart the app to re-link.`);
        log(`WhatsApp disconnected (${status}), reconnecting`);
        setTimeout(() => connect().catch((e) => log('WhatsApp connect failed ' + e)), 3000);
      }
    });
    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;
      for (const m of messages) {
        const jid = m.key.remoteJid && jidNormalizedUser(m.key.remoteJid);
        // trust boundary: only my own messages in my own self-chat
        if (!m.key.fromMe || !selfIds.includes(jid)) continue;
        if (Number(m.messageTimestamp) < started) continue;
        const text = (m.message?.conversation || m.message?.extendedTextMessage?.text || '').trim();
        if (!text.toLowerCase().startsWith(PREFIX) && text.toLowerCase() !== P.toLowerCase()) continue;
        const cmd = text.slice(P.length).trim();
        log(`WhatsApp cmd: ${cmd.slice(0, 120)}`);
        onCommand(cmd)
          .then((reply) => sendTo(m.key.remoteJid, reply))
          .catch((e) => log('WhatsApp handle failed ' + e));
      }
    });
  }

  connect().catch((e) => log('WhatsApp connect failed ' + e));

  return {
    async send(text) {
      if (!connected) throw new Error('WhatsApp not connected');
      return sendTo(selfIds[0], text);
    },
    isConnected: () => connected,
  };
}
