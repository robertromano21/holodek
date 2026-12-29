'use strict';

// Anti-echo checks for NPC dialogue. Small local models sometimes repeat the
// player's spoken words (verbatim, or with the player's name swapped for their
// own) or answer with nothing but their own name. These helpers only detect and
// remove such echoes; they never author replacement speech.

const ANTI_ECHO_RULE = "Do not repeat the player's spoken words. Do not echo names as dialogue. Output only new NPC speech and action.";

const norm = value => String(value || '')
  .replace(/[\u2018\u2019]/g, "'")
  .replace(/[\u201c\u201d]/g, '"')
  .toLowerCase()
  .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
  .replace(/\s+/g, ' ')
  .trim();

// The words the player actually spoke: the quoted part of say/tell commands, or
// the command itself when it carries no quotes.
function playerSpokenText(input) {
  const text = String(input || '').replace(/[\u201c\u201d]/g, '"').trim();
  const quoted = [...text.matchAll(/"([^"]+)"/g)].map(match => match[1].trim()).filter(Boolean);
  if (quoted.length) return quoted.join(' ');
  return text;
}

const wordCount = value => norm(value).split(' ').filter(Boolean).length;
// Short phrases ("hello", "ask for help") are not treated as echoes: an NPC may
// legitimately greet back with the same short words.
const substantial = value => wordCount(value) >= 5 || norm(value).length >= 28;

function replaceName(text, from, to) {
  if (!from || !to) return text;
  const esc = String(from).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return String(text).replace(new RegExp('(^|[^\\p{L}\\p{N}])' + esc + '(?=$|[^\\p{L}\\p{N}])', 'giu'), (whole, lead) => lead + to);
}

function overlaps(line, spoken) {
  const L = norm(line), P = norm(spoken);
  if (!L || !P) return false;
  if (P.includes(L) && substantial(L) && L.length >= Math.ceil(P.length * 0.5)) return true;
  if (L.includes(P) && substantial(P)) return true;
  return false;
}

function isPlayerEcho(line, userInput, speaker, playerName) {
  const spoken = playerSpokenText(userInput);
  if (!spoken || typeof line !== 'string' || !line.trim()) return false;
  if (overlaps(line, spoken)) return true;
  const npc = String(speaker || '').trim();
  const pc = String(playerName || '').trim();
  if (!npc) return false;
  // Name-swapped echo: the NPC repeats the player's sentence but introduces
  // itself ("I am <NPC>. Tartarus is my domain...") instead of the player.
  if (pc && npc.toLowerCase() !== pc.toLowerCase()) {
    if (overlaps(replaceName(line, npc, pc), spoken)) return true;
    const first = npc.split(/\s+/)[0];
    if (first && first.length >= 3 && first !== npc && overlaps(replaceName(line, first, pc), spoken)) return true;
    if (overlaps(line, replaceName(spoken, pc, npc))) return true;
  } else if (!pc) {
    // Unknown player name: compare with any "I am <Name>" self-introduction removed.
    const stripped = value => String(value).replace(/\b(i am|i'm|my name is)\s+[\p{Lu}][\p{L}'-]*(?:\s+[\p{Lu}][\p{L}'-]*){0,3}/giu, '$1');
    if (overlaps(stripped(line), stripped(spoken)) && substantial(stripped(spoken).replace(/\b(i am|i'm|my name is)\b/gi, ''))) return true;
  }
  return false;
}

function isNameOnlyStub(line, speaker) {
  const spoken = norm(String(line || '').replace(/^["'\u201c]+|["'\u201d]+$/g, ''));
  const name = norm(speaker);
  if (!spoken || !name) return false;
  if (spoken === name) return true;
  const parts = name.split(' ').filter(Boolean);
  return parts.length > 1 && (spoken === parts[0] || spoken === parts[parts.length - 1]) && spoken.length >= 3;
}

// Remove narration sentences that repeat the player's spoken words verbatim,
// e.g. 'You speak to monsters, "Greetings. I am Mortacia. ..."'. Only the echoed
// sentence is removed; every other sentence is kept byte-for-byte.
function stripPlayerEchoFromProse(prose, userInput) {
  let text = String(prose || '');
  const spoken = playerSpokenText(userInput);
  if (!text || !substantial(spoken)) return text;
  const needle = spoken.replace(/\s+/g, ' ').trim().toLowerCase();
  let guard = 0;
  while (guard++ < 8) {
    const flat = text.replace(/[\u201c\u201d]/g, '"');
    const at = flat.toLowerCase().indexOf(needle);
    if (at < 0) break;
    let start = at;
    if (start > 0 && /["]/.test(flat[start - 1])) start--;
    // Walk back to the start of this sentence (after the previous . ! ? or newline).
    let i = start - 1;
    while (i >= 0 && !/[.!?\n]/.test(flat[i])) i--;
    let sentenceStart = i + 1;
    while (sentenceStart < start && /[ \t]/.test(flat[sentenceStart])) sentenceStart++;
    if (sentenceStart > 0 && flat[sentenceStart - 1] === '\n') { /* keep newline */ }
    let end = at + needle.length;
    if (end < flat.length && flat[end] === '"') end++;
    while (end < flat.length && /[,.!?;:]/.test(flat[end])) end++;
    let before = text.slice(0, sentenceStart), after = text.slice(end);
    if (/[ \t]$/.test(before) && /^[ \t]/.test(after)) after = after.replace(/^[ \t]+/, '');
    if (!before.trim() ) after = after.replace(/^[ \t]+/, '');
    text = before + after;
  }
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// holodek-1 runs inside a 4,096-token context that is already within a few tokens of its budget,
// so the extra rule sentence is added only for the other models (Dory, Qwen, hosted). The
// echo filtering below applies to every model.
function promptRule() {
  try { if (require('./graveMasterStoryPrompts').isHolodek1()) return ''; } catch {}
  return ANTI_ECHO_RULE + ' ';
}

module.exports = { ANTI_ECHO_RULE, promptRule, playerSpokenText, isPlayerEcho, isNameOnlyStub, stripPlayerEchoFromProse, norm };
