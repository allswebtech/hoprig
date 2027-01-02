// Stand-ins for the two mail libraries (the real ones are installed only for a user who adds an account): the calls
// src/desk/mail/transport.mjs makes, over mails held in memory.
export function fakeLibs() {
  const world = { boxes: { INBOX: [], Sent: [] }, parts: new Map(), sent: [], appended: [], failAuth: false, failSend: null, down: false };
  class ImapFlow {
    on() {}
    async connect() {
      if (world.failAuth) throw Object.assign(new Error('no'), { authenticationFailed: true });
      if (world.down) throw new Error('down');
    }
    async logout() {}
    async list() {
      return [{ path: 'INBOX' }, { path: 'Sent', specialUse: '\\Sent' }];
    }
    async getMailboxLock(path) {
      this.box = world.boxes[path];
      this.mailbox = { uidValidity: 7n, uidNext: (this.box.at(-1)?.uid ?? 0) + 1 };
      return { release() {} };
    }
    async search(query) {
      const [a, b] = query.uid ? query.uid.split(':').map((x) => (x === '*' ? 1e9 : Number(x))) : [0, 1e9];
      return this.box.filter((m) => m.uid >= a && m.uid <= b).map((m) => m.uid);
    }
    async *fetch(set) {
      for (const uid of set.split(',').map(Number)) yield this.box.find((m) => m.uid === uid);
    }
    async download(uid, part) {
      const m = this.box.find((x) => x.uid === Number(uid));
      return { meta: {}, content: [Buffer.from(m.content[part] ?? '')] };
    }
    async append(path, raw) {
      world.appended.push({ path, raw });
    }
  }
  const nodemailer = {
    createTransport(opts) {
      if (opts.streamTransport) return { sendMail: async (f) => ({ message: Buffer.from(JSON.stringify({ ...f, attachments: f.attachments?.map((a) => a.filename) })) }) };
      return {
        async sendMail({ envelope, raw }) {
          if (world.failSend) throw world.failSend;
          world.sent.push({ envelope, mail: JSON.parse(raw) });
        },
        async verify() {},
        close() {},
      };
    },
  };
  let uid = 0;
  /** A mail that arrives. */
  world.arrive = ({ from = 'ravi@buyer.example.test', to = 'shop@mail.example.test', subject = 'Price', text = 'What is the price?', html = null, box = 'INBOX', headers = '', at = Date.now(), files = [], id } = {}) => {
    uid += 1;
    const nodes = [{ part: '1', type: 'text/plain' }, ...(html ? [{ part: '2', type: 'text/html' }] : []), ...files.map((f, i) => ({ part: String(i + 3), type: 'application/pdf', disposition: 'attachment', dispositionParameters: { filename: f.name }, size: f.data.length }))];
    world.boxes[box].push({
      uid, internalDate: new Date(at), headers: Buffer.from(headers),
      envelope: { from: [{ address: from, name: 'Ravi' }], to: [{ address: to }], subject, messageId: id ?? `<m${uid}@buyer.example.test>` },
      bodyStructure: { type: 'multipart/mixed', childNodes: nodes },
      content: { 1: text, 2: html, ...Object.fromEntries(files.map((f, i) => [String(i + 3), f.data])) },
    });
  };
  world.load = async (name) => (name === 'imapflow' ? { ImapFlow } : { default: nodemailer });
  return world;
}
