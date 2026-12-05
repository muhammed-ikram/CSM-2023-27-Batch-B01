import { isValidEntityType } from '../../config/entityTypes.js';
import { VAULT_ORIGINS } from '../../models/vaultEntry.js';
import { MaskingInputError } from '../vault/errors.js';
import { assertSessionId } from '../vault/vaultService.js';
import { escapeLiteralPlaceholders } from './placeholder.js';

/**
 * Validate entities, sort them and drop overlaps.
 *
 * OFFSET UNIT: start/end are Unicode code-point indices (half-open [start, end)), which is what the
 * Python sidecar returns. They are NOT UTF-16 code-unit indices, so emoji count as one position.
 *
 * VALIDATION (throws MaskingInputError, nothing is masked): entity is an object, type matches
 * /^[A-Z][A-Z_]*$/, start and end are integers with 0 <= start < end <= number of code points.
 *
 * OVERLAP RULE (deterministic): sort by start ascending, then end descending (longer span first),
 * then type ascending. Walk the sorted list and keep an entity only if it starts at or after the end
 * of the last kept entity; otherwise drop it. So of two overlapping entities the one that starts
 * earlier wins; if they start together the longer wins; if identical in span the alphabetically
 * first type wins. Adjacent entities (end === next start) are both kept. Whitespace-only spans are dropped.
 *
 * @param {string[]} codePoints
 * @param {Array<{ type: string, start: number, end: number }>} entities
 */
export function resolveEntities(codePoints, entities) {
  if (!Array.isArray(entities)) throw new MaskingInputError('entities must be an array');
  const length = codePoints.length;
  const valid = entities.map((e, i) => {
    if (typeof e !== 'object' || e === null)
      throw new MaskingInputError(`Entity ${i} is not an object`);
    if (!isValidEntityType(e.type)) throw new MaskingInputError(`Entity ${i} has an invalid type`);
    if (!Number.isInteger(e.start) || !Number.isInteger(e.end)) {
      throw new MaskingInputError(`Entity ${i} offsets must be integers`);
    }
    if (e.start < 0 || e.end > length || e.start >= e.end) {
      throw new MaskingInputError(`Entity ${i} offsets are out of range`);
    }
    return { type: e.type, start: e.start, end: e.end };
  });

  valid.sort(
    (a, b) => a.start - b.start || b.end - a.end || (a.type < b.type ? -1 : a.type > b.type ? 1 : 0)
  );

  const kept = [];
  const dropped = [];
  let lastEnd = 0;
  for (const e of valid) {
    const value = codePoints.slice(e.start, e.end).join('');
    if (value.trim() === '') {
      dropped.push({ ...e, reason: 'empty' });
    } else if (e.start < lastEnd) {
      dropped.push({ ...e, reason: 'overlap' });
    } else {
      kept.push({ ...e, value });
      lastEnd = e.end;
    }
  }
  return { kept, dropped };
}

/**
 * @param {{ vault: ReturnType<typeof import('../vault/vaultService.js').createVaultService>, logger: import('pino').Logger }} deps
 */
export function createMaskingService({ vault, logger }) {
  /**
   * Replace entities with placeholders.
   * Replacements are applied from the end of the text to the start so earlier offsets stay valid;
   * literal placeholder-looking text between entities is escaped (see placeholder.js).
   * Placeholder numbers are assigned in text order, one entity at a time.
   *
   * @param {{ text: string, entities: Array<{ type: string, start: number, end: number }>, sessionId: string, origin: string }} input
   * @returns {Promise<{ maskedText: string, placeholders: Array<{ placeholder: string, type: string, start: number, end: number, origin: string }>, droppedEntities: Array<{ type: string, start: number, end: number, reason: string }> }>}
   */
  async function maskText({ text, entities, sessionId, origin }) {
    if (typeof text !== 'string') throw new MaskingInputError('text must be a string');
    assertSessionId(sessionId);
    if (!VAULT_ORIGINS.includes(origin)) {
      throw new MaskingInputError(`origin must be one of: ${VAULT_ORIGINS.join(', ')}`);
    }

    const codePoints = Array.from(text);
    const { kept, dropped } = resolveEntities(codePoints, entities);

    const placeholders = [];
    for (const e of kept) {
      const res = await vault.getOrCreatePlaceholder({
        sessionId,
        type: e.type,
        value: e.value,
        origin,
      });
      placeholders.push({
        placeholder: res.placeholder,
        type: e.type,
        start: e.start,
        end: e.end,
        origin: res.origin,
      });
    }

    // Build back to front: segments between entities are escaped, entities become placeholders.
    const parts = [];
    let cursor = codePoints.length;
    for (let i = placeholders.length - 1; i >= 0; i -= 1) {
      const p = placeholders[i];
      parts.push(escapeLiteralPlaceholders(codePoints.slice(p.end, cursor).join('')));
      parts.push(p.placeholder);
      cursor = p.start;
    }
    parts.push(escapeLiteralPlaceholders(codePoints.slice(0, cursor).join('')));
    const maskedText = parts.reverse().join('');

    logger.debug(
      { sessionId, entityCount: placeholders.length, droppedCount: dropped.length, origin },
      'text masked'
    );
    return {
      maskedText,
      placeholders,
      droppedEntities: dropped.map(({ type, start, end, reason }) => ({
        type,
        start,
        end,
        reason,
      })),
    };
  }

  return { maskText };
}
