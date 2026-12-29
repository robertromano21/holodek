'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Packer = require('../retort/microscopePacker');
const Assembly = require('../retort/microscopeAssembly');

const fixture = {
  task: 'final-story',
  turn: 120,
  pc: 'Traveler',
  room: 'Moonwell Shrine',
  at: '531,419,903',
  biome: 'temple',
  quests: [
    { label: 'active', value: 'glass-vault-seal: unseal the Glass Vault with Mira Venn' },
    { label: 'pending', value: 'glass-vault-key: recover the Glass Vault key' },
    { label: 'completed', value: 'glass-vault-map: find the Glass Vault map' },
  ],
  favors: [
    { actor: 'Mira Venn', status: 'promised', title: 'Bring moonwater to Mira Venn' },
    { actor: 'Tovan Reed', status: 'offered', title: 'Repair the eastern bridge' },
  ],
  rooms: [
    { key: '531,419,903', name: 'Moonwell Shrine', current: true, visits: 12, summary: 'Silver basin under a cracked dome.' },
    { key: '531,420,903', name: 'Moonwell Garden', visits: 13, summary: 'Quiet garden behind Moonwell Shrine.' },
  ],
  npcs: [
    { name: 'Mira Venn', job: 'keeper', side: 'Friendly', mem: 'Promised the passphrase SILVER-LANTERN-7741' },
    { name: 'Tovan Reed', job: 'mason', side: 'Neutral' },
  ],
  inventory: [{ holder: 'Traveler', items: ['iron key', 'ash lantern'] }],
  events: Array.from({ length: 12 }, (_, i) => ({
    turn: 100 + i,
    kind: i % 2 ? 'dialogue' : 'promise',
    speaker: i % 2 ? 'Tovan Reed' : 'Mira Venn',
    text: i % 2
      ? 'Tovan Reed repaired the eastern bridge near Moonwell Garden.'
      : 'Mira Venn promised the passphrase SILVER-LANTERN-7741 at Moonwell Shrine.',
  })),
  recentTail: ['Mira Venn: "Do you still remember the basin?"', 'Traveler: "Every word."'],
  playerTurn: 'Ask Mira Venn about the Glass Vault.',
};

const entries = fixture.events.map((e, i) => ({ id: 'e' + i, ...e, blocks: [80 + i] }));
const ranker = async (query, records) => new Map(records.slice(0, 5).map((r, i) => [r.id, 0.9 - i * 0.1]));
const query = { roomName: 'Moonwell Shrine', playerInput: 'What did Mira Venn promise?' };


function bytes(text) {
  return new Uint8Array(Buffer.from(text, 'utf8'));
}

function byteRoundTrip(src) {
  const out = new Uint8Array(src.length * 2 + 4);
  const len = Packer.packBytes(src, out);
  const packed = out.subarray(0, len);
  assert.equal(Buffer.from(packed.subarray(0, 4)).toString('ascii'), Packer.HEADER);
  const restored = new Uint8Array(src.length);
  const restoredLen = Packer.unpackBytes(packed, restored);
  assert.equal(restoredLen, src.length);
  assert.ok(Buffer.from(restored).equals(Buffer.from(src)), 'byte round-trip must be exact');
  const again = new Uint8Array(out.length);
  const againLen = Packer.packBytes(src, again);
  assert.ok(Buffer.from(again.subarray(0, againLen)).equals(Buffer.from(packed)), 'byte packing must be deterministic');
  return packed;
}

function roundTrip(text) {
  const result = Packer.pack(text);
  assert.equal(Packer.unpack(result.packed), text);
  assert.equal(Packer.pack(text).packed, result.packed, 'packing must be deterministic');
  assert.equal(result.stats.originalChars, text.length);
  assert.equal(result.stats.packedChars, result.packed.length);
  if (text.isWellFormed()) {
    const packed = byteRoundTrip(bytes(text));
    assert.equal(Buffer.from(packed).toString('utf8'), 
      // A valid UTF-8 source must remain valid UTF-8 after packing.
      new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(packed));
  }
  return result;
}

async function withEnv(value, fn) {
  const previous = process.env.HOLODEK_MICROSCOPE_PACK;
  if (value === undefined) delete process.env.HOLODEK_MICROSCOPE_PACK;
  else process.env.HOLODEK_MICROSCOPE_PACK = value;
  try {
    return await fn();
  } finally {
    if (previous === undefined) delete process.env.HOLODEK_MICROSCOPE_PACK;
    else process.env.HOLODEK_MICROSCOPE_PACK = previous;
  }
}

test('full assembly and ranked top-k lines round-trip and shrink', async () => {
  await withEnv(undefined, async () => {
    const full = Assembly.buildMicroscopeAssembly(fixture).text;
    const ranked = await Assembly.selectRankedLongTail(query, entries, { topK: 5, semanticRanker: ranker });
    for (const text of [full, ranked.assemblyLines.join('\n')]) {
      const result = roundTrip(text);
      assert.ok(result.packed.startsWith(Packer.HEADER));
      assert.ok(result.stats.packedChars < result.stats.originalChars);
      assert.equal(result.stats.originalTokensEst, Math.ceil(text.length / 4));
      assert.equal(result.stats.packedTokensEst, Math.ceil(result.packed.length / 4));
    }
    assert.equal(Packer.unpack(Packer.pack(ranked.assemblyLines).packed), ranked.assemblyLines.join('\n'));
  });
});

test('real Microscope dataset samples round-trip, with a portable fixture fallback', () => {
  const dirs = [
    process.env.HOLODEK_MICROSCOPE_DATASET,
    'C:\\Users\\rober\\holodek\\microscope-dataset',
  ].filter(Boolean);
  const file = dirs.map(d => path.join(d, 'val.jsonl')).find(f => fs.existsSync(f));
  let samples = [];
  if (file) {
    samples = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).slice(0, 50)
      .map(line => JSON.parse(line).messages.find(m => m.role === 'user').content);
  }
  if (!samples.length) {
    samples = [
      Assembly.buildMicroscopeAssembly(fixture, { packAssembly: false }).text,
      '@V 1\n@H task=story-scene turn=3 pc=- room=North Hall at=0,0,0 biome=crypt\n@R North Hall | visited=2\n@N Orin | side=Hostile\n@P ',
    ];
  }
  let raw = 0, packed = 0;
  for (const sample of samples) {
    const result = roundTrip(sample);
    raw += sample.length;
    packed += result.packed.length;
  }
  assert.ok(packed < raw);
});

test('edge cases, escapes, Unicode and arbitrary text are exactly reversible', () => {
  const cases = [
    '', 'a', '~', '\n', '\r\n', '@T', '@V 1',
    '~MP1\n', '~MP0\n', '~MP1\n~Rabc', '~MP0\n~MP1\n',
    '#D ["literal"]\n' + '@R Moonwell Shrine\n'.repeat(4),
    '#D not a dictionary, just a line of ordinary text that is long enough.',
    'pipes | | | tildes ~~~~ ~~~ and punctuation !@#$%^&*()_+-=[]{}\\;:\'",.<>/?',
    'Unicode: 月の井戸 🕯️🌙 e\u0301 é — “quotes” \u0000 \ud800 lone \udc00',
    '@E t=001 dialogue Mira: leading zeros\n@E t=-4 memory: negative\n@E t=99999999999999999999 memory: huge',
    'x'.repeat(1000),
    '~~~~~~~~'.repeat(20),
    'same line repeated\n'.repeat(12),
    '@N Mira Venn | side=Friendly\n@N Mira Venn | side=Hostile\n@Q active | Mira Venn',
  ];
  for (const c of cases) roundTrip(c);

  let seed = 123456789;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const alphabet = ['a', 'Z', '0', '1', '~', '#', '@', '|', ' ', '\n', '\r', '=', '-', ',', ';', '🌙',
    '@E t=', '@R ', 'turn=', 'at=1,2,3', 'side=Neutral', 'Mira Venn', '#D ', '~MP1\n'];
  for (let i = 0; i < 300; i++) {
    let s = '';
    const len = Math.floor(random() * 100);
    for (let j = 0; j < len; j++) s += alphabet[Math.floor(random() * alphabet.length)];
    roundTrip(s);
  }
  assert.throws(() => Packer.pack(null), TypeError);
  assert.throws(() => Packer.unpack(null), TypeError);
});

test('encoding uses single-byte tags, back-references and event-turn deltas', () => {
  for (const tag of ['@V ', '@H ', '@R ', '@N ', '@Q ', '@F ', '@I ', '@E ', '@T ', '@P ']) {
    const packed = byteRoundTrip(bytes(tag));
    assert.equal(packed.length, Packer.HEADER.length + 1, tag);
    assert.ok(packed[Packer.HEADER.length] < 32);
  }
  const text = [
    '@V 1',
    '@H task=final-story turn=120 pc=Traveler room=Moonwell Shrine at=531,419,903 biome=temple',
    '@R Moonwell Shrine | at=531,420,903',
    '@N Mira Venn | side=suspicious | status=promised | flag=false',
    '@E t=120 promise Mira Venn: Mira Venn waits.',
    '@E t=121 promise Mira Venn: Mira Venn waits again.',
    '@E t=180 promise Mira Venn: A much later meeting.',
    '@T',
    '------------------------------',
    'The same recent line appears here.',
    'The same recent line appears here.',
    'The same recent line appears here.',
    '@P ',
  ].join('\n');
  const { packed, stats } = roundTrip(text);
  assert.ok(stats.compressed);
  assert.ok(packed.length < text.length);
  assert.ok(packed.includes(String.fromCharCode(0x03)) || packed.includes(String.fromCharCode(0x04)));
  assert.ok(packed.includes(String.fromCharCode(0x08)), 'sequential turn uses a single-byte delta');

  const tiny = roundTrip('hello');
  assert.equal(tiny.packed, 'hello');
  assert.equal(tiny.stats.compressed, false);
});

test('control characters, CRLF, Unicode, random bytes and long distances are lossless', () => {
  let controls = '';
  for (let c = 0; c < 128; c++) controls += String.fromCharCode(c);
  const cases = [
    controls,
    controls.repeat(4),
    '~MPW', '~MPR', '~MPW~MPR', '~MPR~MPW',
    '~MPW' + '@R Moonwell Shrine\r\n'.repeat(8),
    '\ufeff@R Moonwell Shrine\r\n@R Moonwell Shrine\r\n',
    '月の井戸🕯️🌙 '.repeat(20),
    '😀😁😂😃😄😅😆😇😈😉😊'.repeat(3),
    '@E t=999999999 x\n@E t=1000000000 x\n@E t=999999999 x\n@E t=999999998 x',
    '@E t=999999999 x\n@E t=999999999 x',
    '\ud800' + '@R Moonwell Shrine\n'.repeat(5),
    '~MPW\udc00',
  ];
  for (const c of cases) roundTrip(c);

  let seed = 987654321;
  const randomByte = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed >>> 24;
  };
  const all = new Uint8Array(256);
  for (let i = 0; i < 256; i++) all[i] = i;
  byteRoundTrip(all);
  byteRoundTrip(new Uint8Array(0));

  let randomText = '';
  for (let i = 0; i < 2000; i++) randomText += String.fromCharCode(32 + randomByte() % 95);
  const randomResult = roundTrip(randomText);
  assert.ok(randomResult.packed.length <= randomText.length);

  const randomBytes = new Uint8Array(4096);
  for (let i = 0; i < randomBytes.length; i++) randomBytes[i] = randomByte();
  byteRoundTrip(randomBytes);

  // Distances beyond the near and medium reference ranges.
  for (const gap of [1000, 10000]) {
    let filler = '';
    for (let i = 0; i < gap; i++) filler += String.fromCharCode(97 + randomByte() % 26);
    roundTrip('UniqueLongIdentifier ' + filler + ' UniqueLongIdentifier');
  }
});

test('preallocated caller and shared buffers are reused and capacity errors are reported', () => {
  const src = bytes(Assembly.buildMicroscopeAssembly(fixture, { packAssembly: false }).text);
  const out = new Uint8Array(src.length * 2 + 4).fill(0xaa);
  const restored = new Uint8Array(src.length + 8).fill(0xbb);

  const len = Packer.packBytes(src, out);
  assert.equal(typeof len, 'number');
  assert.equal(out[len], 0xaa, 'packer must not write past the returned length');
  const packedCopy = out.slice(0, len);
  for (let i = 0; i < 20; i++) {
    assert.equal(Packer.packBytes(src, out), len);
    assert.deepEqual(out.subarray(0, len), packedCopy);
    assert.equal(Packer.unpackBytes(out.subarray(0, len), restored), src.length);
    assert.deepEqual(restored.subarray(0, src.length), src);
  }
  assert.equal(restored[src.length], 0xbb);

  const shared = Packer.sharedBuffers;
  const firstLen = Packer.packBytes(src);
  const packedBuffer = shared.packed;
  assert.equal(shared.packedLength, firstLen);
  assert.deepEqual(packedBuffer.slice(0, firstLen), packedCopy);
  assert.equal(Packer.unpackBytes(packedCopy), src.length);
  const unpackedBuffer = shared.unpacked;
  assert.equal(shared.unpackedLength, src.length);
  Packer.packBytes(src);
  Packer.unpackBytes(packedCopy);
  assert.equal(shared.packed, packedBuffer);
  assert.equal(shared.unpacked, unpackedBuffer);

  const large = bytes('@N Mira Venn | side=Friendly\n'.repeat(3000));
  const largeLen = Packer.packBytes(large);
  assert.ok(shared.packed.length >= large.length * 2 + 4);
  assert.equal(Packer.unpackBytes(shared.packed.subarray(0, largeLen)), large.length);
  assert.ok(Buffer.from(shared.unpacked.subarray(0, large.length)).equals(Buffer.from(large)));

  assert.throws(() => Packer.packBytes(src, new Uint8Array(2)), RangeError);
  assert.throws(() => Packer.unpackBytes(packedCopy, new Uint8Array(2)), RangeError);
  assert.throws(() => Packer.packBytes('text'), TypeError);
  assert.throws(() => Packer.unpackBytes(bytes('bad!')), /Invalid packed/);
  assert.throws(() => Packer.unpackBytes(bytes('~MPW\x01')), /Invalid packed/);
  assert.throws(() => Packer.unpackBytes(bytes('~MPW\x03!!')), /Invalid packed/);
});

test('delta context recognizes packed assembly headers only when packing is enabled', async () => {
  const Delta = require('../retort/deltaContext');
  const packed = Packer.pack(Assembly.buildMicroscopeAssembly(fixture, { packAssembly: false }).text).packed;
  const messages = [
    { role: 'system', content: 'Stable system prefix.' },
    { role: 'user', content: packed },
    { role: 'user', content: 'An older player message.' },
    { role: 'assistant', content: 'Recent reply one.' },
    { role: 'assistant', content: 'Recent reply two.' },
    { role: 'assistant', content: 'Recent reply three.' },
    { role: 'assistant', content: 'Recent reply four.' },
  ];
  await withEnv('1', () => {
    const result = Delta.applyDeltaAppend(messages, { maxTailMessages: 4, assemblyInjection: true, packAssembly: false });
    const combined = result.messages.map(m => m.content).join('\n');
    assert.ok(!combined.includes(Packer.HEADER));
    assert.ok(combined.includes('An older player message.'));
    assert.equal(result.messages[0].content, messages[0].content);
  });
});

test('warm micro-benchmark reports size reduction and byte-level throughput', async () => {
  await withEnv(undefined, async () => {
    const full = Assembly.buildMicroscopeAssembly(fixture).text;
    const ranked = await Assembly.selectRankedLongTail(query, entries, { topK: 5, semanticRanker: ranker });
    const dirs = [process.env.HOLODEK_MICROSCOPE_DATASET, 'C:\\Users\\rober\\holodek\\microscope-dataset'].filter(Boolean);
    const file = dirs.map(d => path.join(d, 'val.jsonl')).find(f => fs.existsSync(f));
    const groups = [
      ['top-5 ranked', [ranked.assemblyLines.join('\n')]],
      ['full assembly', [full]],
    ];
    if (file) {
      groups.push(['val.jsonl first 50', fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).slice(0, 50)
        .map(line => JSON.parse(line).messages.find(m => m.role === 'user').content)]);
    }

    for (const [name, samples] of groups) {
      const inputs = samples.map(bytes);
      const outputs = inputs.map(src => new Uint8Array(src.length * 2 + 4));
      const restored = inputs.map(src => new Uint8Array(src.length));
      const packed = inputs.map((src, i) => outputs[i].subarray(0, Packer.packBytes(src, outputs[i])));
      let originalBytes = 0, packedBytes = 0, originalChars = 0, packedChars = 0;
      let originalTokensEst = 0, packedTokensEst = 0;
      for (let i = 0; i < samples.length; i++) {
        const result = roundTrip(samples[i]);
        originalBytes += inputs[i].length;
        packedBytes += Buffer.byteLength(result.packed, 'utf8');
        originalChars += samples[i].length;
        packedChars += result.packed.length;
        originalTokensEst += result.stats.originalTokensEst;
        packedTokensEst += result.stats.packedTokensEst;
      }

      const runPack = count => {
        for (let n = 0; n < count; n++) {
          for (let i = 0; i < inputs.length; i++) Packer.packBytes(inputs[i], outputs[i]);
        }
      };
      const runUnpack = count => {
        for (let n = 0; n < count; n++) {
          for (let i = 0; i < inputs.length; i++) Packer.unpackBytes(packed[i], restored[i]);
        }
      };
      const iterations = 1000;
      runPack(200);
      runUnpack(200);
      let start = process.hrtime.bigint();
      runPack(iterations);
      const packUs = Number(process.hrtime.bigint() - start) / 1000 / iterations;
      start = process.hrtime.bigint();
      runUnpack(iterations);
      const unpackUs = Number(process.hrtime.bigint() - start) / 1000 / iterations;
      for (let i = 0; i < inputs.length; i++) {
        assert.ok(Buffer.from(restored[i]).equals(Buffer.from(inputs[i])));
      }
      assert.ok(packedBytes < originalBytes);
      console.log('# warp-packer ' + JSON.stringify({
        name, iterations, originalBytes, packedBytes, originalChars, packedChars,
        originalTokensEst, packedTokensEst,
        reductionPct: Number((100 * (1 - packedBytes / originalBytes)).toFixed(2)),
        packUs: Number(packUs.toFixed(2)),
        unpackUs: Number(unpackUs.toFixed(2)),
        roundTripUs: Number((packUs + unpackUs).toFixed(2)),
        packMBps: Number((originalBytes / packUs).toFixed(2)),
        unpackMBps: Number((originalBytes / unpackUs).toFixed(2)),
        roundTripMBps: Number((originalBytes / (packUs + unpackUs)).toFixed(2)),
      }));
    }
  });
});

test('packing is disabled by default and enabled only by option or environment flag', async () => {
  await withEnv(undefined, async () => {
    const base = Assembly.buildMicroscopeAssembly(fixture);
    const baseRanked = await Assembly.selectRankedLongTail(query, entries, { semanticRanker: ranker });
    assert.equal(base.packStats, undefined);
    assert.equal(baseRanked.packStats, undefined);
    assert.ok(base.text.startsWith('@V 1\n'));
    assert.ok(baseRanked.assemblyLines.every(l => l.startsWith('@E ')));

    const check = async (options) => {
      const full = Assembly.buildMicroscopeAssembly(fixture, options);
      const ranked = await Assembly.selectRankedLongTail(query, entries, { ...options, semanticRanker: ranker });
      assert.ok(full.text.startsWith(Packer.HEADER));
      assert.ok(ranked.assemblyLines.join('\n').startsWith(Packer.HEADER));
      assert.equal(Packer.unpack(full.text), base.text);
      assert.equal(Packer.unpack(ranked.assemblyLines.join('\n')), baseRanked.assemblyLines.join('\n'));
      assert.deepEqual(ranked.hits, baseRanked.hits);
      assert.deepEqual(ranked.blockIds, baseRanked.blockIds);
      assert.deepEqual(full.pinTargets, base.pinTargets);
      assert.equal(full.packStats.originalChars, base.text.length);

      const combined = Assembly.prepareAssemblyInjection(full, ranked, options);
      assert.equal(Packer.unpack(combined.text), base.text + '\n' + baseRanked.assemblyLines.join('\n'));
      assert.ok(combined.packStats.packedChars <= combined.packStats.originalChars);
    };

    await check({ packAssembly: true });

    for (const value of ['0', 'true', '']) {
      await withEnv(value, () => {
        assert.deepEqual(Assembly.buildMicroscopeAssembly(fixture), base);
      });
    }
    await withEnv('1', async () => {
      await check({});
      assert.deepEqual(Assembly.buildMicroscopeAssembly(fixture, { packAssembly: false }), base);
      const disabled = await Assembly.selectRankedLongTail(query, entries, { packAssembly: false, semanticRanker: ranker });
      assert.deepEqual(disabled, baseRanked);
    });

    const empty = await Assembly.selectRankedLongTail('', [], { packAssembly: true });
    assert.deepEqual(empty.assemblyLines, []);
    assert.equal(empty.packStats.originalChars, 0);
  });
});
