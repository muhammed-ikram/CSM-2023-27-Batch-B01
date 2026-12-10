import { useCallback, useEffect, useRef, useState } from 'react';
import { streamChat } from '../lib/api';
import { createInitialRun, runReducer } from '../state/runReducer';

let messageCounter = 0;
function nextId(prefix) {
  messageCounter += 1;
  return `${prefix}-${Date.now()}-${messageCounter}`;
}

/**
 * Manage chat conversation messages, active SSE run, sessionId, and selected message run.
 * @param {{ demoMode?: boolean }} [options]
 */
export function useChatRun({ demoMode = false } = {}) {
  const [messages, setMessages] = useState([]);
  const [sessionId, setSessionId] = useState(null);
  const [selectedMessageId, setSelectedMessageId] = useState(null);
  const [isRunning, setIsRunning] = useState(false);

  const abortRef = useRef(null);

  useEffect(() => {
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
    };
  }, []);

  const updateAssistantRun = useCallback((assistantId, action) => {
    setMessages((prev) =>
      prev.map((msg) => {
        if (msg.id !== assistantId) return msg;
        const nextRun = runReducer(msg.run, action);
        return {
          ...msg,
          run: nextRun,
          content:
            action.type === 'result' && typeof action.payload?.answer === 'string'
              ? action.payload.answer
              : msg.content,
        };
      })
    );
  }, []);

  const stopRun = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
    }
  }, []);

  const sendMessage = useCallback(
    async ({ text, attachments = [] }) => {
      const trimmed = text.trim();
      if (!trimmed || isRunning) return;

      const userMsgId = nextId('user');
      const assistantMsgId = nextId('assistant');

      const startedRun = runReducer(
        createInitialRun({ id: assistantMsgId, prompt: trimmed, demoMode }),
        { type: 'start', id: assistantMsgId, prompt: trimmed, demoMode }
      );

      const userMessage = {
        id: userMsgId,
        role: 'user',
        content: trimmed,
        attachments: attachments.map((a) => ({
          attachmentId: a.attachmentId,
          filename: a.filename,
          pageCount: a.pageCount,
          chars: a.chars,
          truncated: a.truncated,
        })),
        createdAt: new Date().toISOString(),
      };

      const assistantMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        run: startedRun,
        createdAt: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, userMessage, assistantMessage]);
      setSelectedMessageId(assistantMsgId);
      setIsRunning(true);

      const controller = new AbortController();
      abortRef.current = controller;

      let receivedTerminalEvent = false;

      try {
        await streamChat({
          message: trimmed,
          sessionId,
          attachmentIds: attachments.map((a) => a.attachmentId),
          options: demoMode ? { demo: true } : undefined,
          signal: controller.signal,
          onStage: (stageResult) => {
            updateAssistantRun(assistantMsgId, { type: 'stage', payload: stageResult });
          },
          onResult: (result) => {
            receivedTerminalEvent = true;
            if (result?.sessionId) {
              setSessionId(result.sessionId);
            }
            updateAssistantRun(assistantMsgId, { type: 'result', payload: result });
          },
          onError: (errPayload) => {
            receivedTerminalEvent = true;
            updateAssistantRun(assistantMsgId, { type: 'error', payload: errPayload });
          },
        });

        if (!receivedTerminalEvent && !controller.signal.aborted) {
          updateAssistantRun(assistantMsgId, {
            type: 'error',
            payload: {
              code: 'STREAM_ENDED_EARLY',
              message: 'The response stream ended before a final result was received.',
            },
          });
        }
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) {
          updateAssistantRun(assistantMsgId, { type: 'abort' });
        } else {
          updateAssistantRun(assistantMsgId, {
            type: 'error',
            payload: {
              code: err?.code || 'REQUEST_FAILED',
              message: err?.message || 'Request failed. Please try again.',
            },
          });
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setIsRunning(false);
      }
    },
    [demoMode, isRunning, sessionId, updateAssistantRun]
  );

  const selectedMessage =
    messages.find((m) => m.id === selectedMessageId && m.role === 'assistant') ||
    [...messages].reverse().find((m) => m.role === 'assistant') ||
    null;

  return {
    messages,
    sessionId,
    setSessionId,
    selectedMessageId: selectedMessage?.id ?? null,
    setSelectedMessageId,
    selectedRun: selectedMessage?.run ?? null,
    isRunning,
    sendMessage,
    stopRun,
  };
}
