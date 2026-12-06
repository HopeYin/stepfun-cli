import { describe, expect, it } from 'vitest';
import { parseSSE } from '../src/sse.js';
import { chunkResponse } from './helpers.js';

async function collect(chunks: string[]) {
  const events = [];
  for await (const event of parseSSE(chunkResponse(chunks))) events.push(event);
  return events;
}

describe('SSE parser', () => {
  it('parses events split across arbitrary chunks and CRLF boundaries', async () => {
    const events = await collect([
      'event: speech.audio.delta\r',
      '\ndata: {"audio":"YQ',
      '=="}\r\n\r',
      '\nevent: speech.audio.done\ndata: {}\n\n',
      'data: [DONE]\n\n',
    ]);
    expect(events).toEqual([
      { event: 'speech.audio.delta', data: '{"audio":"YQ=="}' },
      { event: 'speech.audio.done', data: '{}' },
      { data: '[DONE]' },
    ]);
  });

  it('joins multiline data and ignores comments', async () => {
    expect(await collect([': keepalive\nid: 7\ndata: one\ndata: two\n\n'])).toEqual([
      { id: '7', data: 'one\ntwo' },
    ]);
  });

  it('flushes a final event without a blank line', async () => {
    expect(await collect(['data: final'])).toEqual([{ data: 'final' }]);
  });

  it('fails when the response has no body', async () => {
    const response = new Response(null);
    await expect(async () => {
      for await (const _ of parseSSE(response)) void _;
    }).rejects.toThrowError(/body/i);
  });
});
