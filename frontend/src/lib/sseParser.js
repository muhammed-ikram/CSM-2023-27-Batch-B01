/**
 * Standalone Server-Sent Events (SSE) stream parser.
 * Handles:
 * - Events split arbitrarily across network chunks
 * - Multi-line `data:` fields (joined with `\n`)
 * - Comment lines starting with `:` (e.g. `: heartbeat`)
 * - Both CRLF (`\r\n`) and LF (`\n`) line endings
 * - A final event at EOF without a trailing blank line
 */

/**
 * Create a stateful SSE parser that invokes `onEvent({ event, data })` for each complete event.
 * @param {(ev: { event: string, data: string }) => void} onEvent
 */
export function createSseParser(onEvent) {
  let buffer = '';
  let currentEvent = 'message';
  let dataLines = [];
  let hasFields = false;

  function dispatch() {
    if (!hasFields) return;
    const data = dataLines.join('\n');
    const event = currentEvent || 'message';
    currentEvent = 'message';
    dataLines = [];
    hasFields = false;
    onEvent({ event, data });
  }

  function processLine(rawLine) {
    // Strip trailing \r if CRLF was split or present
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;

    if (line === '') {
      dispatch();
      return;
    }

    // Comment line (e.g. ": heartbeat")
    if (line.startsWith(':')) {
      return;
    }

    const colonIdx = line.indexOf(':');
    let field;
    let value;
    if (colonIdx === -1) {
      field = line;
      value = '';
    } else {
      field = line.slice(0, colonIdx);
      value = line.slice(colonIdx + 1);
      if (value.startsWith(' ')) {
        value = value.slice(1);
      }
    }

    if (field === 'event') {
      currentEvent = value || 'message';
      hasFields = true;
    } else if (field === 'data') {
      dataLines.push(value);
      hasFields = true;
    }
    // `id` and `retry` are ignored for our protocol
  }

  return {
    /**
     * Feed a decoded text chunk into the parser.
     * @param {string} chunk
     */
    feed(chunk) {
      if (!chunk) return;
      buffer += chunk;

      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx);
        buffer = buffer.slice(newlineIdx + 1);
        processLine(line);
        newlineIdx = buffer.indexOf('\n');
      }
    },

    /**
     * Flush any remaining buffered line and dispatch a final event even without a trailing blank line.
     */
    end() {
      if (buffer.length > 0) {
        processLine(buffer);
        buffer = '';
      }
      dispatch();
    },
  };
}
