import type { TextStreamPart, ToolSet } from 'ai';
import { replaceAppealPlaceholderInText } from '@/lib/text-formatter';

const TAIL_GUARD_CHARS = 24;

/**
 * Presreće `text-delta` dijelove streama s pomičnim međuspremnikom od 24 znaka
 * i zamjenjuje marker žalbe (uključujući eventualne okolne navodnike) punim
 * pripremljenim citatom žalbe, čak i ako je marker podijeljen na više chunkova.
 */
export function createPlaceholderReplacingStream<TOOLS extends ToolSet>(
  source: ReadableStream<TextStreamPart<TOOLS>>,
  placeholder: string,
  replacement: string
): ReadableStream<TextStreamPart<TOOLS>> {
  let pendingText = '';
  let activeTextId = '0';
  let hasBufferedDelta = false;

  const replaceBuffer = (text: string): string => {
    if (!text) return '';
    if (placeholder === '[[CITAT_ZALBE]]') {
      return replaceAppealPlaceholderInText(text, replacement).text;
    }
    const escaped = placeholder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(?:[„"»][ \\t]*)?${escaped}(?:[ \\t]*[“"«])?`, 'g');
    return text.replace(pattern, () => `„${replacement}“`);
  };

  const flushAllPending = (
    controller: TransformStreamDefaultController<TextStreamPart<TOOLS>>
  ) => {
    if (!pendingText) {
      hasBufferedDelta = false;
      return;
    }
    const finalText = replaceBuffer(pendingText);
    pendingText = '';
    hasBufferedDelta = false;
    if (finalText) {
      controller.enqueue({
        type: 'text-delta',
        id: activeTextId,
        text: finalText,
      });
    }
  };

  return source.pipeThrough(
    new TransformStream<TextStreamPart<TOOLS>, TextStreamPart<TOOLS>>({
      transform(chunk, controller) {
        if (chunk.type === 'text-delta') {
          if (hasBufferedDelta && chunk.id !== activeTextId) {
            flushAllPending(controller);
          }
          activeTextId = chunk.id;
          hasBufferedDelta = true;
          pendingText += chunk.text;

          const idx = pendingText.indexOf(placeholder);
          if (idx !== -1) {
            const after = pendingText.slice(idx + placeholder.length);
            // Pričekaj dovoljno znakova iza markera da obuhvatimo eventualni razmak i zatvarajući navodnik
            if (after.length >= 2 && (/[^\s]/.test(after) || after.length >= 8)) {
              pendingText = replaceBuffer(pendingText);
            } else {
              return;
            }
          }

          if (!pendingText.includes(placeholder) && pendingText.length > TAIL_GUARD_CHARS) {
            const safeLen = pendingText.length - TAIL_GUARD_CHARS;
            const toEmit = pendingText.slice(0, safeLen);
            pendingText = pendingText.slice(safeLen);
            if (toEmit) {
              controller.enqueue({
                type: 'text-delta',
                id: activeTextId,
                text: toEmit,
              });
            }
          }
          return;
        }

        flushAllPending(controller);
        controller.enqueue(chunk);
      },
      flush(controller) {
        flushAllPending(controller);
      },
    })
  );
}
