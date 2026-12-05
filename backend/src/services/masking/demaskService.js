import { DemaskPolicyError } from '../vault/errors.js';
import { assertSessionId } from '../vault/vaultService.js';
import { createTokenRegex } from './placeholder.js';

const DECISIONS = new Set(['reveal', 'mask', 'redact']);

/**
 * @param {{ vault: ReturnType<typeof import('../vault/vaultService.js').createVaultService>, audit: (entry: object) => Promise<unknown>, logger: import('pino').Logger }} deps
 */
export function createDemaskService({ vault, audit, logger }) {
  /**
   * Single-pass demasking.
   *
   * - Real placeholders are looked up in THIS session only. Unknown (or other-session, or expired)
   *   placeholders are left untouched.
   * - Escaped literals ("<\TYPE_N>") lose one backslash, restoring the user's original text.
   * - The resolver decides per placeholder: 'reveal' (decrypt and substitute), 'mask' (keep the
   *   placeholder) or 'redact' (substitute [REDACTED_<TYPE>]). Decryption happens only for 'reveal'.
   * - With no resolver the call throws unless unsafeRestoreAll === true (tests / Admin demo only).
   * - If at least one value was decrypted, ONE audit entry (vault.decrypt) lists the placeholders
   *   (never values). The audit write happens before the text is returned; if it fails, the call
   *   throws and no plaintext is released.
   *
   * @param {{ text: string, sessionId: string, resolver?: (info: { placeholder: string, type: string, origins: string[] }) => 'reveal' | 'mask' | 'redact' | Promise<'reveal' | 'mask' | 'redact'>, actor: string, unsafeRestoreAll?: boolean, traceId?: string }} input
   * @returns {Promise<{ text: string, revealed: string[], redacted: string[], masked: string[], unknown: string[] }>}
   */
  async function demaskText({
    text,
    sessionId,
    resolver,
    actor,
    unsafeRestoreAll = false,
    traceId,
  }) {
    if (typeof text !== 'string') throw new DemaskPolicyError('text must be a string');
    assertSessionId(sessionId);
    if (typeof actor !== 'string' || actor.trim() === '') {
      throw new DemaskPolicyError('actor is required');
    }
    if (resolver !== undefined && typeof resolver !== 'function') {
      throw new DemaskPolicyError('resolver must be a function');
    }
    if (resolver === undefined && unsafeRestoreAll !== true) {
      throw new DemaskPolicyError(
        'demaskText requires a resolver (or unsafeRestoreAll: true, for tests and admin demo mode only)'
      );
    }

    const matches = [...text.matchAll(createTokenRegex())];
    const realPlaceholders = [...new Set(matches.filter((m) => m[1] === '').map((m) => m[0]))];
    const entries = await vault.findEntries(sessionId, realPlaceholders);

    // Decide per placeholder (once each), then decrypt only those that are revealed.
    const decisions = new Map();
    const values = new Map();
    for (const placeholder of realPlaceholders) {
      const entry = entries.get(placeholder);
      if (!entry) continue;
      const decision = resolver
        ? await resolver({ placeholder, type: entry.type, origins: [...entry.origins] })
        : 'reveal';
      if (!DECISIONS.has(decision)) {
        throw new DemaskPolicyError('resolver must return reveal, mask or redact');
      }
      decisions.set(placeholder, decision);
      if (decision === 'reveal') values.set(placeholder, vault.decryptEntry(entry));
    }

    const revealed = [...values.keys()];
    if (revealed.length > 0) {
      await audit({
        actorId: actor,
        action: 'vault.decrypt',
        sessionId,
        traceId: traceId ?? null,
        meta: { placeholders: revealed, count: revealed.length },
      });
    }

    const redacted = [];
    const masked = [];
    const unknown = [];
    let out = '';
    let last = 0;
    for (const m of matches) {
      out += text.slice(last, m.index);
      last = m.index + m[0].length;
      const [whole, slashes, type, n] = m;
      if (slashes !== '') {
        // Escaped literal: drop exactly one backslash.
        out += `<${slashes.slice(1)}${type}_${n}>`;
        continue;
      }
      const decision = decisions.get(whole);
      if (decision === 'reveal') {
        out += values.get(whole);
      } else if (decision === 'redact') {
        out += `[REDACTED_${entries.get(whole).type}]`;
        if (!redacted.includes(whole)) redacted.push(whole);
      } else if (decision === 'mask') {
        out += whole;
        if (!masked.includes(whole)) masked.push(whole);
      } else {
        out += whole;
        if (!unknown.includes(whole)) unknown.push(whole);
      }
    }
    out += text.slice(last);

    logger.debug(
      {
        sessionId,
        actor,
        revealedCount: revealed.length,
        redactedCount: redacted.length,
        maskedCount: masked.length,
        unknownCount: unknown.length,
      },
      'text demasked'
    );
    return { text: out, revealed, redacted, masked, unknown };
  }

  return { demaskText };
}
