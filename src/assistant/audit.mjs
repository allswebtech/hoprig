// The assistant's audit log: one JSON line per tool call that writes (L1, L2 staging, a card's confirm, decline or
// failure), in <stateDir>/assistant-audit.jsonl. Reads (L0) are not logged. Inputs are masked (secrets.mjs) before
// they reach the disk. The dashboard shows the newest entries as "Activity".
//
//   { at, actor: "assistant" | "owner", door: "team", conversation, tool, level, input, outcome, card?, error?, result? }
//   result: what a tool says its act did, where the input alone does not (a new task's id, what an undo took back)
//   outcome: "done" | "staged" | "confirmed" | "declined" | "refused" | "failed" | "stale" | "expired" | "unanswered"
//   (a card the dashboard's restart dropped: endLeftCards) | "replaced" (her
//   answer to a progress question held a figure no tool gave: the page showed the tool's lines only)
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { CARD_TTL_MS } from './cards.mjs';
import { maskForAudit } from './secrets.mjs';

const MAX_BYTES = 5 * 1024 * 1024; // then the file is rotated once to .1
/** The doors a call can come through. One owner, one door: everything is his ("team" in the contract's words). */
export const DOORS = ['team'];

export const auditFile = () => path.join(stateDir(), 'assistant-audit.jsonl');

export class AuditLog {
  /** file: a path, or null to keep entries in memory only (tests). */
  constructor({ file = auditFile(), now = Date.now } = {}) {
    this.file = file;
    this.now = now;
    this.memory = [];
  }

  append({ actor, conversation = 'direct', tool, level, input, outcome, card = null, error = null, result = null, door = 'team' }) {
    // The door the call came through (the contract's audit line names it): Hoprig has one, the owner's ("team").
    const entry = { at: this.now(), actor, door: DOORS.includes(door) ? door : 'team', conversation, tool, level, input: maskForAudit(input ?? {}), outcome };
    if (card) entry.card = card;
    if (error) entry.error = maskForAudit(String(error)).slice(0, 300);
    if (result && typeof result === 'object') entry.result = maskForAudit(result);
    // Activity's Undo names an entry by its time: two acts with a way back never share one.
    if (entry.result && entry.result.undo) while (this.memory.some((x) => x.at === entry.at && x.result && x.result.undo)) entry.at += 1;
    this.memory.push(entry);
    if (this.memory.length > 500) this.memory.shift();
    if (this.file) {
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
        try {
          if (fs.statSync(this.file).size > MAX_BYTES) fs.renameSync(this.file, `${this.file}.1`);
        } catch {
          /* no file yet */
        }
        fs.appendFileSync(this.file, JSON.stringify(entry) + '\n', { mode: 0o600 });
      } catch (e) {
        // The action itself already happened or was refused; a full disk must not turn that into a crash.
        console.error(`assistant audit: ${e.message}`);
      }
    }
    return entry;
  }

  /** Every entry at or after time `ms`, for a time-window count such as the last hour. The whole current file (or the
   *  in-memory entries) is read and filtered by time, never a fixed line count: a busy log — more writes than any line
   *  cap in the window — must not push older entries out of sight and undercount the window. */
  since(ms) {
    const keep = (e) => e && typeof e.at === 'number' && e.at >= ms;
    if (!this.file) return this.memory.filter(keep);
    const out = [];
    // The file rotated once to .1 (append) holds the entries before the rotation, oldest first: a window that began
    // before it reads them too, so a rotation does not start an hour's count again from nought.
    for (const file of [`${this.file}.1`, this.file]) {
      let text;
      try {
        text = fs.readFileSync(file, 'utf8');
      } catch {
        continue; // no such file (yet)
      }
      for (const l of text.trim().split('\n')) {
        try {
          const e = JSON.parse(l);
          if (keep(e)) out.push(e);
        } catch {
          /* a half-written line */
        }
      }
    }
    return out;
  }

  /** The newest `n` entries (from the file when there is one, so they survive a restart). */
  recent(n = 100) {
    if (!this.file) return this.memory.slice(-n);
    try {
      const lines = fs.readFileSync(this.file, 'utf8').trim().split('\n').slice(-n);
      return lines.flatMap((l) => {
        try {
          return [JSON.parse(l)];
        } catch {
          return [];
        }
      });
    } catch {
      return [];
    }
  }
}

/**
 * Her cards are kept in memory, so a restart drops every card still waiting for his OK (TIA-24). At the start, each
 * card the record leaves at "staged" from before `startedAt` gets its end: "unanswered" (the restart dropped it), or
 * "expired" when its time had run out before. Once: an ended card is not ended again. → how many were ended.
 */
export function endLeftCards(audit, startedAt, ttlMs = CARD_TTL_MS) {
  const left = new Map();
  for (const e of audit.since(0)) {
    if (!e.card) continue;
    if (e.outcome === 'staged') {
      if (e.at < startedAt) left.set(e.card, e);
    } else left.delete(e.card);
  }
  for (const e of left.values()) {
    audit.append({ actor: 'owner', conversation: e.conversation, tool: e.tool, level: e.level || 'L2', input: e.input, outcome: startedAt >= e.at + ttlMs ? 'expired' : 'unanswered', card: e.card });
  }
  return left.size;
}
