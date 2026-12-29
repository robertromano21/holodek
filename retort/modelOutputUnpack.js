'use strict';

// Decode packed model output before parsing, display, memory, or logging.
// Ordinary text and JSON are returned unchanged.
function isPackedModelOutput(text) {
  return typeof text === 'string' && text.charCodeAt(0) === 126 &&
    (text.startsWith('~MPW') || text.startsWith('~MPR') || text.startsWith('~MP2') || text.startsWith('~MP3'));
}

function maybeUnpackModelOutput(text) {
  if (!isPackedModelOutput(text)) return text;
  let unpacked;
  try {
    if (!text.isWellFormed()) throw new Error('Invalid packed Microscope Assembly: unpaired surrogate');
    unpacked = require('./microscopePacker').unpack(text);
  } catch (cause) {
    throw Object.assign(new Error('The game model returned invalid packed output: ' + cause.message, { cause }), {
      code: 'MODEL_PACKED_OUTPUT',
      rawPackedOutput: text
    });
  }
  if (process.env.HOLODEK_MICROSCOPE_UNPACK_DEBUG === '1') {
    console.debug('[MicroscopeUnpack]', JSON.stringify({ packedChars: text.length, unpackedChars: unpacked.length }));
  }
  return unpacked;
}

function unpackCompletion(result, verify) {
  const choice = result?.choices?.[0];
  const message = choice?.message;
  if (!message) return false;
  let unpacked = false;
  if (isPackedModelOutput(message.content)) {
    verify(choice, false);
    message.content = maybeUnpackModelOutput(message.content);
    unpacked = true;
  }
  if (Array.isArray(message.tool_calls)) {
    for (const call of message.tool_calls) {
      if (isPackedModelOutput(call?.function?.arguments)) {
        verify(choice, false);
        call.function.arguments = maybeUnpackModelOutput(call.function.arguments);
      }
    }
  }
  return unpacked;
}

function partialHeader(text) {
  return '~MPW'.startsWith(text) || '~MPR'.startsWith(text) || '~MP2'.startsWith(text) || '~MP3'.startsWith(text);
}

// Packed back-references need the complete response. Buffer only packed streams
// (or a split header prefix), before harmony/thinking filters can alter their bytes.
async function* unpackStream(iterator) {
  const content = { mode: 'detect', prefix: '', packed: '' };
  const tool = { mode: 'detect', prefix: '', packed: '' };
  let held = [];
  let finished = false;

  function detect(channel, text) {
    if (channel.mode !== 'detect' || typeof text !== 'string' || !text) return;
    if (!channel.prefix && text.charCodeAt(0) !== 126) { channel.mode = 'plain'; return; }
    channel.prefix += text;
    if (isPackedModelOutput(channel.prefix)) { channel.mode = 'packed'; channel.prefix = ''; }
    else if (!partialHeader(channel.prefix)) { channel.mode = 'plain'; channel.prefix = ''; }
  }

  function transform(raw) {
    const choice = raw?.choices?.[0];
    const delta = choice?.delta;
    if (!delta) return raw;
    const takeContent = content.mode === 'packed' && typeof delta.content === 'string' && delta.content.length > 0;
    const args = delta.tool_calls?.[0]?.function?.arguments;
    const takeTool = tool.mode === 'packed' && typeof args === 'string' && args.length > 0;
    if (!takeContent && !takeTool) return raw;
    const nextDelta = { ...delta };
    if (takeContent) { content.packed += delta.content; nextDelta.content = ''; }
    if (takeTool) {
      tool.packed += args;
      nextDelta.tool_calls = delta.tool_calls.map((call, i) => i === 0 ?
        { ...call, function: { ...call.function, arguments: '' } } : call);
    }
    return { ...raw, choices: [{ ...choice, delta: nextDelta }, ...raw.choices.slice(1)] };
  }

  while (true) {
    const next = await iterator.next();
    if (next.done) break;
    const raw = next.value;
    const choice = raw?.choices?.[0];
    const delta = choice?.delta;
    if (choice?.finish_reason) finished = true;

    // Fast path for ordinary streaming narration and JSON.
    if (!held.length && content.mode === 'plain' &&
        (tool.mode === 'plain' || (tool.mode === 'detect' && !delta?.tool_calls?.length))) {
      yield raw;
      continue;
    }

    detect(content, delta?.content);
    if (delta?.tool_calls?.length === 1 || tool.mode !== 'detect') {
      detect(tool, delta?.tool_calls?.[0]?.function?.arguments);
    } else if (delta?.tool_calls?.length > 1 && tool.mode === 'detect') {
      tool.mode = 'plain';
      tool.prefix = '';
    }

    if ((content.mode === 'detect' && content.prefix) || (tool.mode === 'detect' && tool.prefix)) {
      held.push(raw);
      continue;
    }
    if (held.length) {
      const pending = held;
      held = [];
      for (const item of pending) yield transform(item);
    }
    yield transform(raw);
  }

  // A short plain response such as "~" or "~M" is not a packed header.
  for (const item of held) yield transform(item);

  if (finished) {
    if (content.mode === 'packed') {
      yield { choices: [{ index: 0, delta: { content: maybeUnpackModelOutput(content.packed) }, finish_reason: null }] };
    }
    if (tool.mode === 'packed') {
      yield { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: maybeUnpackModelOutput(tool.packed) } }] }, finish_reason: null }] };
    }
  }
}

module.exports = { isPackedModelOutput, maybeUnpackModelOutput, unpackCompletion, unpackStream };
