import { CliError } from './errors.js';

export interface ServerSentEvent {
  data: string;
  event?: string;
  id?: string;
}

function completedEvent(event: Partial<ServerSentEvent>): ServerSentEvent | undefined {
  if (event.data === undefined) return undefined;
  return {
    data: event.data,
    ...(event.event === undefined ? {} : { event: event.event }),
    ...(event.id === undefined ? {} : { id: event.id }),
  };
}

export async function* parseSSE(response: Response): AsyncGenerator<ServerSentEvent> {
  if (!response.body) throw new CliError('api', 'Streaming response has no body', { type: 'empty_stream' });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let current: Partial<ServerSentEvent> = {};

  const consumeLine = (raw: string): ServerSentEvent | undefined => {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (!line) {
      const done = completedEvent(current);
      current = {};
      return done;
    }
    if (line.startsWith(':')) return undefined;
    const separator = line.indexOf(':');
    const field = separator < 0 ? line : line.slice(0, separator);
    const value = separator < 0 ? '' : line.slice(separator + 1).replace(/^ /, '');
    if (field === 'data') current.data = current.data === undefined ? value : `${current.data}\n${value}`;
    else if (field === 'event') current.event = value;
    else if (field === 'id') current.id = value;
    return undefined;
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const event = consumeLine(line);
        if (event) yield event;
      }
    }
    buffer += decoder.decode();
    if (buffer) {
      const event = consumeLine(buffer);
      if (event) yield event;
    }
    const final = completedEvent(current);
    if (final) yield final;
  } finally {
    reader.releaseLock();
  }
}
