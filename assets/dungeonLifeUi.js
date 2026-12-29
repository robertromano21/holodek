(function(root) {
  'use strict';
  const I = root.DungeonInhabitants;
  const populations = new Map(), queue = [], pendingDialogue = [], seen = new Set();
  const recentSpeakers = new Map();
  const encounterStories = new Set();
  const attention = new Map();
  const dialogueHolds=new Set();let speechEpoch=0;
  let room = null, active = null, panel, portrait, caption, words, pauseButton, status, recoveryButton, recoveryStatus;
  let recoveryPending = false;
  let lastVisit = 0, lastAutonomy = 0, visitPending = false, autonomyPending = false, pausePending = false;
  let timeline = 0;
  let pausedAt = 0, pauseTotal = 0, lastTick = 0;
  const subtitleReports = [], subtitleHistory = [];
  let subtitleReportTimer = null, subtitleReportWarned = false;
  const time = () => (root.gamePaused ? pausedAt : Date.now()) - pauseTotal;
  const context = () => root.getDungeonLifeContext?.();
  const typing = element => !!element && (element.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName));
  const drafting = element => typing(element) && (element.isContentEditable ? element.textContent?.trim() :
    element.tagName === 'SELECT' || String(element.value || '').trim());
  function flushSubtitleReports() {
    subtitleReportTimer = null;
    const reports = subtitleReports.splice(0, 32);
    if (!reports.length) return;
    fetch('/debug/dialogue-subtitles', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ runId: reports[0].runId, reports }) }).then(response => {
      if (!response.ok && response.status !== 409) throw Error(`HTTP ${response.status}`);
    }).catch(error => {
      if (!subtitleReportWarned) console.warn('[DialogueSubtitleLog] Server logging unavailable:', error.message);
      subtitleReportWarned = true;
    });
  }
  function subtitleReport(stage, row, details = {}) {
    const report = { runId: root.dungeonRunId, geoKey: row.geoKey, speaker: String(row.speaker || ''),
      line: String(row.line || ''), source: row.source || 'dialogue-event', kind: row.kind || 'turn',
      stage, at: Date.now(), queueDepth: queue.length, ...details };
    console.info(`[DialogueSubtitle:${stage}]`, report);
    subtitleHistory.push(report); if (subtitleHistory.length > 64) subtitleHistory.shift();
    if (!report.runId || !report.geoKey || typeof setTimeout !== 'function') return;
    subtitleReports.push(report); if (subtitleReports.length > 32) subtitleReports.shift();
    if (subtitleReportTimer === null) subtitleReportTimer = setTimeout(flushSubtitleReports, 250);
  }
  // Speech already printed in the Game Log is not a proximity-triggered ambient line.
  function conversational(row, actor, ctx) {
    return row?.source === 'retort-response' && row.kind === 'turn';
  }
  function speechCheck(actor, ctx) {
    const reach = I.dialogueReach(ctx.dungeon, speakingActor(actor), ctx.player);
    const reason = !actor ? 'missing-actor' : (actor.hp ?? 1) <= 0 || I.state(actor) === 'Dead' ? 'dead' :
      actor.discoveryState === 'pending' ? 'undiscovered' : I.roomKey(actor.mazeRoomKey) !== ctx.dungeon.geoKey ? 'wrong-room' :
      !Number.isFinite(reach.distance) ? 'missing-position' : reach.distance > reach.range ? 'out-of-range' :
      !reach.canSpeak ? 'occluded-or-absent' : '';
    return { canSpeak: reach.canSpeak, reason, distance: Number.isFinite(reach.distance) ? Math.round(reach.distance * 100) / 100 : null,
      range: reach.range, lineOfSight: reach.lineOfSight, canHear: reach.canHear };
  }
  function enterRoom(geoKey) {
    if (room === geoKey) return;
    releaseAttention();
    for (const row of queue) subtitleReport('skipped', row, { reason: 'room-changed-before-display' });
    room = geoKey; queue.length = 0; active = null;
    if (panel) panel.hidden = true;
    lastVisit = 0; lastAutonomy = time();
    noticePursuers(populations.get(geoKey));
  }
  function noticePursuers(p) {
    if (context()?.dungeon?.geoKey !== p?.geoKey) return;
    for (const actor of Object.values(p.actors || {})) if (actor.status === 'present' && actor.pursuit?.noticeId && actor.pursuit.arrivedThrough) {
      root.DungeonActionNotices?.receive?.({ id: actor.pursuit.noticeId, runId: root.dungeonRunId, geoKey: p.geoKey,
        kind: 'pursuit', title: actor.name + ' followed you', subject: actor.name,
        message: 'A hostile pursuer came through the threshold behind the party.' });
    }
  }
  function receivePopulation(event) {
    if (!event.population || event.runId && event.runId !== root.dungeonRunId) return;
    const p = event.population;
    const previous = populations.get(p.geoKey);
    if (previous && p.revision < previous.revision) return;
    populations.set(p.geoKey, p);
    const ctx = context();
    if (ctx?.dungeon?.geoKey === p.geoKey) {
      enterRoom(p.geoKey); I.attach(ctx.actors, p);
      noticePursuers(p);
      root.applyOutdoorDiscoveries?.(p);
      if (p.lastDialogueRefreshAt && p.lastDialogueRefreshAt !== previous?.lastDialogueRefreshAt) lastAutonomy=time();
      const encounteredNearby = ctx.actors.filter(actor => actor.type !== 'pc' && I.canAct(actor) && I.hasEncountered(actor, p));
      if ((!p.lastDialogueRefreshAt || p.dialogueResumePending) && encounteredNearby.length && I.dialogueRefreshDelay(p, encounteredNearby) === 0) {
        lastAutonomy = Math.min(lastAutonomy, time() - I.DIALOGUE_REFRESH_MS + 1500);
      }
    }
    root.persistDungeonPopulation?.(p);
    root.refreshDungeonConsoleStates?.();
    root.DungeonExplorationMap?.refresh?.();
  }
  function population() { return populations.get(context()?.dungeon?.geoKey) || null; }
  function restorePopulation(event) {
    receivePopulation(event);
    const ctx = context(), p = population();
    if (!ctx?.dungeon || !p || p.geoKey !== event.population?.geoKey) return;
    const nearby = ctx.actors.filter(actor => actor.type !== 'pc' && I.hasEncountered(actor, p) && canSpeak(actor, ctx));
    const delay = I.dialogueRefreshDelay(p, nearby);
    lastAutonomy = time() - I.DIALOGUE_REFRESH_MS + delay;
    console.info('[DialogueResume]', { geoKey: p.geoKey, nearby: nearby.length, refreshInMs: delay });
  }
  function actorVisible(actor, ctx, range = 12) {
    return actor && actor.discoveryState !== 'pending' && (actor.hp ?? 1) > 0 && I.state(actor) !== 'Dead' && I.roomKey(actor.mazeRoomKey) === ctx.dungeon.geoKey &&
      Number.isFinite(actor.mazeX) && Math.hypot(actor.mazeX + 0.5 - ctx.player.x, actor.mazeY + 0.5 - ctx.player.y) <= range &&
      I.lineClear(ctx.dungeon, ctx.player, { x: actor.mazeX + 0.5, y: actor.mazeY + 0.5 });
  }
  function speakingActor(actor) {
    const rendered = actor && root.getPartyEntryRenderMazePosition?.(actor);
    return rendered && Number.isFinite(rendered.x) && Number.isFinite(rendered.y) ?
      { ...actor, mazePoint: { x: rendered.x + 0.5, y: rendered.y + 0.5 } } : actor;
  }
  function canSpeak(actor, ctx) {
    return I.dialogueReach(ctx.dungeon, speakingActor(actor), ctx.player).canSpeak;
  }
  function isWaitingToSpeak(name) {
    const ctx = context();
    if (active?.speaker === name) return false;
    if (!ctx?.dungeon || !queue.some(row => row.geoKey === ctx.dungeon.geoKey && row.speaker === name && attentionMode(row)!=='passing')) return false;
    return canSpeak(ctx.actors.find(actor => actor.name === name), ctx);
  }
  function attentionMode(row) {
    if(['passing','addressing','question'].includes(row?.attention))return row.attention;
    if(/\?[\s"'\u201d\u2019]*$/.test(row?.line||''))return 'question';
    return row?.kind==='canned'?'passing':'addressing';
  }
  function releaseAttention(name) {
    for(const [speaker,entry]of attention){
      if(name&&name!==speaker)continue;
      const actor=context()?.actors?.find(a=>a.name===speaker)||entry.actor;
      if(actor){actor._conversationUntil=0;actor._conversationGoal=null;delete actor._conversationListenerPoint;}
      attention.delete(speaker);
    }
    if(!active&&panel)panel.hidden=true;
  }
  function beginAttention(row,actor,ctx,duration) {
    const mode=attentionMode(row);row.attention=mode;
    if(!actor||mode==='passing'||!canSpeak(actor,ctx)){releaseAttention(row.speaker);return;}
    const recipient=I.dialogueRecipient?.(row,ctx.actors)||'PC';
    attention.set(actor.name,{actor,scope:root.CityFloorScope?.cacheKey(ctx.dungeon.geoKey,ctx.dungeon)||ctx.dungeon.geoKey,
      runId:root.dungeonRunId,recipient,anchor:{...ctx.player},tracking:{...ctx.player,heading:ctx.heading},
      awaitingReply:mode==='question'&&recipient==='PC',responding:false});
    root.focusDungeonSpeaker?.(actor.name,duration,recipient);
  }
  function updateAttention(ctx) {
    const scope=root.CityFloorScope?.cacheKey(ctx.dungeon.geoKey,ctx.dungeon)||ctx.dungeon.geoKey;
    for(const [name,entry]of attention){
      const actor=ctx.actors.find(a=>a.name===name),speaking=active?.speaker===name&&active.attention!=='passing';
      if(!actor||entry.runId!==root.dungeonRunId||entry.scope!==scope||I.isDown(actor)||
        root.actionDiceState?.active||root._gameOver||root._deathSceneActive||root._playerUnconscious||
        entry.recipient==='PC'&&(Math.hypot(ctx.player.x-entry.anchor.x,ctx.player.y-entry.anchor.y)>3||!canSpeak(actor,ctx))||
        !speaking&&!entry.awaitingReply&&!entry.responding){
        releaseAttention(name);continue;
      }
      // Voice synthesis and question waits can outlast estimated text timing.
      actor._conversationUntil=Date.now()+2000;
      if(entry.recipient==='PC'&&(Math.hypot(ctx.player.x-entry.tracking.x,ctx.player.y-entry.tracking.y)>.4||
        Number.isFinite(ctx.heading)&&Math.abs(Math.atan2(Math.sin(ctx.heading-entry.tracking.heading),Math.cos(ctx.heading-entry.tracking.heading)))>.3)){
        root.focusDungeonSpeaker?.(name,2000,'PC');entry.tracking={...ctx.player,heading:ctx.heading};
      }
    }
  }
  function finishAttention(row) {
    const entry=attention.get(row.speaker);
    if(!entry?.awaitingReply&&!entry?.responding)releaseAttention(row.speaker);
    else if(entry.awaitingReply&&caption)caption.textContent=row.speaker+' - Waiting for your reply';
  }
  function playerResponded() {
    for(const entry of attention.values())if(entry.awaitingReply){entry.awaitingReply=false;entry.responding=true;}
  }
  function speechHistory(row) {
    const key = `${row.geoKey}|${row.speaker}`;
    if (!recentSpeakers.has(key)) {
      recentSpeakers.set(key, {});
      if (recentSpeakers.size > 64) recentSpeakers.delete(recentSpeakers.keys().next().value);
    }
    return recentSpeakers.get(key);
  }
  function receiveDialogue(event) {
    const ctx = context();
    if (event.runId && event.runId !== root.dungeonRunId) return;
    prefetchSpeech(event);
    if (ctx?.dungeon?.geoKey === event.geoKey) enterRoom(event.geoKey);
    for (const row of event.dialogue || []) {
      if (typeof row.line !== 'string' || !row.line.trim()) continue;
      const message = { ...row, geoKey: event.geoKey, source: event.source || 'dialogue-event' };
      const actor = ctx?.actors.find(a => a.name === row.speaker);
      const logged = message.source === 'retort-response' && row.kind === 'turn';
      if (!ctx?.dungeon || event.geoKey !== ctx.dungeon.geoKey || !logged && (!actor || I.roomKey(actor.mazeRoomKey) !== event.geoKey)) {
        if (!event.retry) {
          pendingDialogue.push({ event: { ...event, dialogue: [row], retry: true }, expires: Date.now() + 30000 });
          if (pendingDialogue.length > 8) pendingDialogue.shift();
          subtitleReport('deferred', message, { reason: 'room-or-roster-not-ready' });
        }
        continue;
      }
      const reach = speechCheck(actor, ctx);
      if (!logged && (row.requiresNearby || (row.kind || 'turn') !== 'turn') && !reach.canSpeak &&
          (row.requiresNearby || !conversational(message, actor, ctx))) { subtitleReport('skipped', message, reach); continue; }
      // A new player request may deliberately repeat saved speech; transport retries keep the same ID.
      const delivery = (row.kind || 'turn') === 'turn' && typeof row.utteranceId === 'string' ? '|' + row.utteranceId : '';
      const key = `${event.geoKey}|${row.speaker}|${row.line}${delivery}`;
      if (seen.has(key) || queue.some(queued => queued.key === key)) {
        subtitleReport('duplicate', message, { reason: 'already-queued-or-displayed' }); continue;
      }
      if ((row.kind || 'turn') !== 'turn' && I.speechRepeats(row.line, I.recentSpeech(speechHistory(message), Date.now()))) {
        subtitleReport('skipped', message, { reason: 'recently-spoken' }); continue;
      }
      if ((row.kind || 'turn') === 'turn') {
        I.rememberSpeech(speechHistory(message), row.line, Date.now());
        for (let i = queue.length - 1; i >= 0; i--) {
          const queued = queue[i];
          if (queued.kind !== 'turn' && queued.geoKey === event.geoKey && queued.speaker === row.speaker &&
              I.speechRepeats(queued.line, I.recentSpeech(speechHistory(message), Date.now()))) {
            queue.splice(i, 1); subtitleReport('skipped', queued, { reason: 'recently-spoken' });
          }
        }
      }
      queue.push({ ...message, line: row.line.trim(), kind: row.kind || 'turn', key });
      if (queue.length > 32) {
        const ambient = queue.findIndex(row => row.kind !== 'turn');
        if (ambient >= 0) subtitleReport('skipped', queue.splice(ambient, 1)[0], { reason: 'queue-limit' });
      }
      subtitleReport('queued', message, reach);
      console.info('[DialogueSubtitle]', { geoKey: event.geoKey, speaker: row.speaker, kind: row.kind || 'turn',
        distance: Math.round(reach.distance * 100) / 100, range: reach.range });
    }
    if (panel && ctx?.dungeon && !root.gamePaused) showNext(ctx, time());
  }
  // SID speech: start server synthesis for every line the moment it arrives (before range checks, queueing or display)
  const prefetched = new Set();
  function prefetchSpeech(event) {
    try {
      const rows = (event.dialogue || []).filter(r => r && typeof r.speaker === 'string' && typeof r.line === 'string' && r.line.trim())
        .flatMap(r => I.splitSpeech(r.line.trim()).map(c => ({ speaker: r.speaker, line: c.replace(/["\u201c\u201d]/g, '').trim() }))) // same chunks as showSpeechPart
        .filter(r => { const k = r.speaker + '|' + r.line; if (prefetched.has(k)) return false; prefetched.add(k); if (prefetched.size > 200) prefetched.delete(prefetched.values().next().value); return true; });
      if (rows.length && typeof fetch === 'function') fetch('/voice/prefetch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows }) })
        .catch(error => console.warn('[DialogueSpeech] prefetch failed:', error?.message));
    } catch (error) { console.warn('[DialogueSpeech] prefetch', error?.message); }
  }
  function receiveEncounter(event) {
    const ctx = context();
    if (!event?.eventId || event.runId !== root.dungeonRunId || event.geoKey !== ctx?.dungeon?.geoKey || encounterStories.has(event.eventId)) return;
    encounterStories.add(event.eventId);
    if (encounterStories.size > 64) encounterStories.delete(encounterStories.values().next().value);
    receivePopulation(event);
    root.CommerceUi?.receiveResult?.(event);
    Promise.resolve(root.appendDungeonEncounterLog?.(event)).catch(error => console.warn('[EncounterHistory]', error.message));
    receiveTurnDialogue(event.content, { ...event, source: 'encounter-story' });
  }
  function receiveTurnDialogue(content, event) {
    if(event?.runId&&event.runId!==root.dungeonRunId)return;
    if(event?.geoKey&&event.geoKey!==context()?.dungeon?.geoKey)return;
    for(const [name,entry]of attention)if(entry.responding)releaseAttention(name);
    const names = [...new Set([...I.parseSheets(event.consoleText), ...I.parseSheets(event.consoleText, 'NPCs in Party'),
      ...(context()?.actors || []).filter(a => a.type !== 'pc')].map(a => a.name))];
    const explicit = Array.isArray(event.dialogue) ? event.dialogue : [];
    const attributed = I.extractAttributedSpeech(content, names, explicit).flatMap(row => {
      const labelled=explicit.filter(known=>known.attribution==='labelled' && known.speaker===row.speaker);
      // Keep witnessed speech in narrative order, but never extend it with quoted commands or stage directions.
      if(labelled.length)return labelled.filter(known=>known.line.includes(row.line) || row.line.includes(known.line));
      return explicit.some(known=>known.attribution==='labelled' &&
        (known.line.includes(row.line) || row.line.includes(known.line)))?[]:[row];
    });
    const rows = I.mergeAttributedSpeech(explicit, attributed);
    receiveDialogue({ ...event, source: 'retort-response', dialogue: rows.map(row => ({ ...row, kind: 'turn' })) });
    root.CommerceUi?.dialogueQueued?.({...event,speakers:rows.map(row=>row.speaker)});
  }
  function hasPendingTurnSpeech(name) {
    const matches=row=>(!name || row.speaker===name) && (row.kind || 'turn')==='turn';
    return !!(active && matches(active) || queue.some(matches) ||
      pendingDialogue.some(row=>row.event.geoKey===context()?.dungeon?.geoKey && row.event.dialogue?.some(matches)));
  }
  function flushPendingDialogue(ctx) {
    for (let i = 0; i < pendingDialogue.length;) {
      const pending = pendingDialogue[i];
      if (pending.expires < Date.now() || pending.event.runId && pending.event.runId !== root.dungeonRunId) {
        subtitleReport('skipped', { ...pending.event.dialogue[0], geoKey: pending.event.geoKey, source: pending.event.source },
          { reason: 'expired-before-roster-ready' });
        pendingDialogue.splice(i, 1); continue;
      }
      const actor = ctx.actors.find(a => a.name === pending.event.dialogue[0].speaker);
      if (pending.event.geoKey === ctx.dungeon.geoKey && (pending.event.source === 'retort-response' || actor && I.roomKey(actor.mazeRoomKey) === ctx.dungeon.geoKey)) {
        pendingDialogue.splice(i, 1); receiveDialogue(pending.event);
      } else i++;
    }
  }
  function fit() {
    const input = document.getElementById('chatuserinput');
    if (!input || !panel) return;
    const bounds = input.getBoundingClientRect(), zoom = input.offsetWidth ? bounds.width / input.offsetWidth : 1;
    panel.style.width = Math.max(170, Math.min(480, root.innerWidth / zoom - 24, bounds.width / zoom)) + 'px';
    panel.style.left = Math.max(12, Math.min(root.innerWidth / zoom - parseFloat(panel.style.width) - 12,
      (bounds.left + bounds.width / 2) / zoom - parseFloat(panel.style.width) / 2)) + 'px';
    panel.style.bottom = Math.max(12, (root.innerHeight - bounds.top) / zoom + 28) + 'px';
  }
  function showNext(ctx, now) {
    if (dialogueHolds.size || active || !queue.length) return;
    const row = queue.shift(), actor = ctx.actors.find(a => a.name === row.speaker);
    const reach = speechCheck(actor, ctx);
    if (row.geoKey !== ctx.dungeon.geoKey || (!conversational(row, actor, ctx) && (row.requiresNearby || row.kind !== 'turn') && !reach.canSpeak &&
        (row.requiresNearby || !conversational(row, actor, ctx)))) {
      subtitleReport('skipped', row, { ...reach, reason: row.geoKey !== ctx.dungeon.geoKey ? 'wrong-room' : reach.reason }); return;
    }
    if (row.kind !== 'turn' && I.speechRepeats(row.line, I.recentSpeech(speechHistory(row), Date.now()))) {
      subtitleReport('skipped', row, { reason: 'recently-spoken' }); return;
    }
    const chunks = I.splitSpeech(row.line);
    active = { ...row, chunks, part: 0, until: now };
    try { root.HolodekSfx?.voicePrefetch?.(row.speaker, chunks); } catch {} // SID speech: fetch every sentence of this line now
    if (actor?.sprite?.dataUrl) { portrait.src = actor.sprite.dataUrl; portrait.hidden = false; }
    else { portrait.removeAttribute('src'); portrait.hidden = true; }
    panel.hidden = false; fit();
    seen.add(row.key); if (seen.size > 80) seen.delete(seen.values().next().value);
    showSpeechPart(ctx, now);
    if (row.kind !== 'turn') root.appendDungeonDialogueLog?.(row.speaker, row.line);
    beginAttention(active,actor,ctx,chunks.reduce((ms,line)=>ms+speechDuration(line)+500,0));
  }
  const speechDuration = line => Math.min(18000, Math.max(3500, line.trim().split(/\s+/).length * 300 + 700));
  const SPEECH_WAIT_MS = 10000;
  function showSpeechPart(ctx, now) {
    const actor = ctx.actors.find(a => a.name === active.speaker);
    const line = active.chunks[active.part].replace(/["\u201c\u201d]/g, '').trim();
    const row = active, part = active.part, epoch=speechEpoch, same = () => active === row && active.part === part && epoch===speechEpoch && !dialogueHolds.size;
    caption.textContent = active.speaker;
    let revealed = false;
    // Subtitle text and SID voice appear together: the text is held (speaker shown, "...") until the voice starts.
    const reveal = (ms, why) => {
      if (revealed || !same()) return; revealed = true;
      words.textContent = line; row.revealedAt = time();
      I.rememberSpeech(speechHistory(row), line, Date.now());
      if (!(ms > 0)) row.until = time() + speechDuration(line);
      subtitleReport('displayed', { ...row, line }, { ...speechCheck(actor, ctx), part: part + 1, parts: row.chunks.length, reason: why });
    };
    const say = root.HolodekSfx?.speakLine;
    if (!say) { reveal(0, 'no-speech-engine'); return; }
    words.textContent = '\u2026';
    row.until = now + SPEECH_WAIT_MS + 1000; // never auto-advance while waiting for the voice
    const t0 = Date.now();
    const attempt = n => say(row.speaker, line, { stillWanted: same, onSchedule: (ms, more) => {
        if (!same()) return; reveal(ms, 'speech-' + (Date.now() - t0) + 'ms');
        row.until = time() + Math.round(ms) + (more ? 6000 : 450); } })
      .catch(error => {
        if (!same()) return; const msg = error?.message || String(error);
        if (n === 0 && msg !== 'stale' && msg !== 'audio locked' && msg !== 'empty') { console.warn('[DialogueSpeech] synthesis failed, retrying once:', msg); return attempt(1); }
        console.warn('[DialogueSpeech] speech unavailable, showing text with text timing:', msg); reveal(0, 'speech-failed:' + msg.slice(0, 40));
      });
    try { attempt(0); } catch (error) { console.warn('[DialogueSpeech]', error?.message); reveal(0, 'speech-error'); }
    setTimeout(() => { if (!revealed && same()) { console.warn('[DialogueSpeech] voice not ready after', SPEECH_WAIT_MS, 'ms; showing text'); reveal(0, 'speech-timeout'); } }, SPEECH_WAIT_MS);
  }
  function dismissSubtitle() {
    if (dialogueHolds.size || !active) return;
    try { root.HolodekSfx?.stopSpeech?.(); } catch {}
    subtitleReport('dismissed', active, { reason: 'player-dismissed', part: active.part + 1, parts: active.chunks.length });
    panel.hidden = true;
    if (active.part + 1 < active.chunks.length) {
      // Advance unread sentences on the next UI tick without discarding the speech.
      active.until = time();
    } else {
      finishAttention(active);
      active = null;
    }
  }
  function holdDialogue() {
    const token={};dialogueHolds.add(token);
    if(dialogueHolds.size===1){speechEpoch++;try{root.HolodekSfx?.stopSpeech?.();}catch{}if(panel)panel.hidden=true;}
    let released=false;
    return ()=>{if(released)return;released=true;if(!dialogueHolds.delete(token))return;
      if(!dialogueHolds.size && active && !root.gamePaused){const ctx=context();
        if(ctx?.dungeon?.geoKey===active.geoKey){panel.hidden=false;showSpeechPart(ctx,time());}}
    };
  }
  async function post(url, body) {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) {
      if (response.status === 404) throw Error(`${url} is unavailable; restart the server to load the living-dungeon routes.`);
      return null;
    }
    return response.json();
  }
  function setPaused(event) {
    if (event.runId && event.runId !== root.dungeonRunId) return;
    const value = event.paused === true;
    if (value !== !!root.gamePaused) {
      if (value) pausedAt = Date.now();
      else pauseTotal += Date.now() - pausedAt;
      root.gamePaused = value;
      root.onDungeonPause?.(value);
      root.renderPartyIconDock?.();
      const audio = document.getElementById('room-music');
      if (value && audio && !audio.paused) { audio.dataset.resumeAfterPause = 'true'; audio.pause(); }
      if (!value && audio?.dataset.resumeAfterPause) { delete audio.dataset.resumeAfterPause; audio.play().catch(() => {}); }
    }
    if (pauseButton) { pauseButton.textContent = value ? 'Resume (P)' : 'Pause (P)'; pauseButton.setAttribute('aria-pressed', String(value)); }
    if (status) status.hidden = !value;
    if (panel) panel.style.opacity = value ? '0.6' : '1';
  }
  async function togglePause() {
    if (!root.dungeonRunId || pausePending || !context()?.dungeon) return;
    pausePending = true;
    try {
      const result = await post('/game/pause', { runId: root.dungeonRunId, paused: !root.gamePaused });
      if (result) setPaused(result);
    } catch (error) { console.warn('[DungeonPause]', error.message); }
    finally { pausePending = false; }
  }
  function liveState(ctx) {
    const log = document.getElementById('chatlog');
    return { roomKey: ctx.dungeon.geoKey, player: ctx.player,
      currentConversation: String(log?.textContent || '').slice(-2400),
      characters: ctx.actors.slice(0, 32).map(a => ({ name: a.name, type: a.type, roomKey: a.mazeRoomKey,
        mazeX: a.mazeX, mazeY: a.mazeY, allegiance: I.allegiance(a), behavior: a.routine })) };
  }
  function lootBlocked(fallback = '') {
    const ctx = context();
    if (!ctx?.dungeon || !population()) return fallback === 'Hostile';
    const engaged = new Set(population().groups.filter(g => g.status === 'engaged').map(g => g.id));
    return ctx.actors.some(a => a.type === 'monster' && (a.hp ?? 1) > 0 && I.state(a) !== 'Dead' && I.isPresent(a, population()) &&
      I.roomKey(a.mazeRoomKey) === ctx.dungeon.geoKey && I.allegiance(a) === 'Hostile' &&
      (engaged.has(a.encounterId) || actorVisible(a, ctx, 8)));
  }
  function tick() {
    const ctx = context(), now = time();
    if (!ctx?.dungeon || !root.dungeonRunId) return;
    root.DungeonAreaTitles?.update(ctx);
    enterRoom(ctx.dungeon.geoKey);
    root.refreshDungeonConsoleStates?.();
    if (root.gamePaused) return;
    updateAttention(ctx);
    root.CommerceUi?.onFrame?.();
    root.CityCrowdUi?.onFrame?.(ctx.dungeon,ctx.player);
    if(dialogueHolds.size)return;
    if(root.CommerceUi?.invitationPending?.())return;
    if (root.DungeonExplorationMap?.ready?.(ctx.dungeon.geoKey)) for (const actor of ctx.actors) {
      if (actor.type !== 'monster' || !I.isPresent(actor, population()) || !actorVisible(actor, ctx, 8)) continue;
      const observed = root.DungeonExplorationMap.observeResident?.(actor);
      if (observed?.fresh) root.DungeonAreaTitles?.encounter?.(actor);
    }
    flushPendingDialogue(ctx);
    if (active) {
      const actor = ctx.actors.find(a => a.name === active.speaker), nearby = active.kind === 'turn' || canSpeak(actor, ctx) || conversational(active, actor, ctx);
      if (nearby && now >= active.until && active.part + 1 < active.chunks.length) {
        active.part++; showSpeechPart(ctx, now);
      } else if (!nearby || now >= active.until) {
        subtitleReport('dismissed', active, { reason: nearby ? 'duration-complete' : 'speaker-left-hearing-range' });
        if (!nearby) releaseAttention(active.speaker);
        if (!nearby) try { root.HolodekSfx?.stopSpeech?.(); } catch {}
        if(nearby)finishAttention(active);
        active = null; panel.hidden = true;
      }
    }
    showNext(ctx, now);
    if (ctx.busy || root.CommerceUi?.hasInteraction?.() || !ctx.actors.some(a=>a.type==='pc'&&(a.hp ?? 1)>0) || drafting(document.activeElement)) return;
    if (!visitPending && now - lastVisit >= 3000) {
      visitPending = true; lastVisit = now;
      const geoKey = ctx.dungeon.geoKey, runId = root.dungeonRunId, epoch = timeline;
      const visit = () => post('/room-population/visit', { geoKey, runId, geometryStamp:ctx.dungeon._geometryStamp, crowdRevision:ctx.dungeon.cityCrowd?.revision,
        crowdMovements:root.CityCrowdMotion?.observations(ctx.dungeon),player: ctx.player,
        objectView:root.ObjectDiscovery?.snapshot(ctx.dungeon),
        actors: ctx.actors.map(a => ({ name: a.name, mazeX: a.mazeX, mazeY: a.mazeY, discoveryRevision: a.discoveryRevision, mazePoint: I.dialoguePoint(speakingActor(a)) })) })
        .then(result => { if (result && epoch === timeline && root.dungeonRunId === runId && context()?.dungeon?.geoKey === geoKey) {
          if(result.cityStream)root.applyLivingEnvironmentDelta?.(result.cityStream);
          if(result.crowd)root.CityCrowdUi?.receive({geoKey,runId,crowd:result.crowd});
          root.ObjectDiscovery?.acknowledge?.(ctx.dungeon,result.itemExperience);
          receivePopulation({ population: result.population, runId });
          if (result.story) receiveEncounter(result.story);
          else receiveDialogue({ dialogue: result.dialogue, geoKey, runId, source: 'room-visit' });
          for (const discovery of result.discoveries || []) root.DungeonAreaTitles?.notice?.(discovery);
        } });
      (root.GameCommandGate?.trackNative ? root.GameCommandGate.trackNative(visit) : visit())
        .catch(error => console.warn('[RoomPopulation]', error.message)).finally(() => { if (epoch === timeline) visitPending = false; });
    }
    if (!autonomyPending && ![...attention.values()].some(a=>a.awaitingReply||a.responding) && now - lastAutonomy >= I.DIALOGUE_REFRESH_MS) {
      autonomyPending = true; lastAutonomy = now;
      const runId=root.dungeonRunId, epoch = timeline, geoKey = ctx.dungeon.geoKey;
      post('/room-population/autonomy', { geoKey: ctx.dungeon.geoKey, runId: root.dungeonRunId, liveWorldState: liveState(ctx) })
        .then(result => {
          if (epoch !== timeline || root.dungeonRunId !== runId || context()?.dungeon?.geoKey !== geoKey) return;
          if (result?.population) receivePopulation({ population: result.population, runId });
          if (!result?.refreshed) lastAutonomy = time() - I.DIALOGUE_REFRESH_MS + 30000;
        })
        .catch(error => { if (epoch === timeline) { lastAutonomy = time() - I.DIALOGUE_REFRESH_MS + 30000; console.warn('[RoomAutonomy]', error.message); } })
        .finally(() => { if (epoch === timeline) autonomyPending = false; });
    }
    const p = population();
    // world1: a group that won surprise charges from farther away and starts combat on its own.
    const threat = ctx.actors.find(a => { const g = a.type === 'monster' && I.allegiance(a) === 'Hostile' && p?.groups.find(x => x.id === a.encounterId);
      return g && g.status === 'discovered' && actorVisible(a, ctx, g.ambush?.party && !g.ambushSpent ? 8 : 3.2); });
    if (threat && Date.now() >= (p?.retreatUntil || 0) && now - lastTick > 6000 && !document.querySelector('.popup-container')) {
      lastTick = now;
      root.beginEncounterCombat?.(threat.name);
    }
  }
  function reset({ paused = false } = {}) {
    releaseAttention();
    dialogueHolds.clear();speechEpoch++;
    timeline++;
    lastVisit = lastAutonomy = lastTick = 0; visitPending = autonomyPending = pausePending = false;
    if (subtitleReportTimer !== null && typeof clearTimeout === 'function') clearTimeout(subtitleReportTimer);
    subtitleReportTimer = null; subtitleReports.length = 0; subtitleHistory.length = 0;
    root.DungeonAreaTitles?.reset?.();
    populations.clear(); queue.length = 0; pendingDialogue.length = 0; seen.clear(); recentSpeakers.clear(); active = null; room = null;
    pauseTotal = 0; pausedAt = 0; root.gamePaused = false;
    if (panel) panel.hidden = true;
    setPaused({ paused });
  }
  async function reviveForTesting(event) {
    event?.stopPropagation();
    if (recoveryPending) return;
    recoveryPending = true;
    recoveryButton.disabled = true;
    recoveryButton.textContent = 'Reviving Party...';
    recoveryStatus.hidden = true;
    try {
      if (!root.reviveDungeonParty) await import('/assets/partyRecovery.js');
      const restored = await root.reviveDungeonParty();
      recoveryStatus.textContent = `Restored ${restored.length} party member${restored.length === 1 ? '' : 's'} to full HP.`;
    } catch (error) {
      recoveryStatus.textContent = error.message || 'Could not revive the party.';
      console.warn('[PartyRecovery]', recoveryStatus.textContent);
    } finally {
      recoveryPending = false;
      recoveryButton.disabled = false;
      recoveryButton.textContent = 'Revive Party (Test)';
      recoveryStatus.hidden = false;
    }
  }
  function init() {
    const style = document.createElement('style');
    style.textContent = '#dungeon-dialogue{position:fixed;z-index:15100;background:rgba(10,10,10,.9);border:1px solid #888;border-radius:8px;padding:10px 14px;color:#eee;display:flex;gap:12px;align-items:center;pointer-events:none;font-family:Georgia,serif;box-sizing:border-box}#dungeon-dialogue[hidden],#dungeon-pause-status[hidden]{display:none}#dungeon-dialogue img{width:48px;height:72px;object-fit:contain;image-rendering:pixelated}#dungeon-dialogue-caption{color:#dfc687;font-size:13px;margin-bottom:5px}#dungeon-dialogue-words{font-size:17px;line-height:1.3}#dungeon-pause-status{position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:3200;background:rgba(0,0,0,.8);color:#dfc687;border:1px solid #888;border-radius:6px;padding:8px 16px;font:16px Georgia,serif}';
    document.head.appendChild(style);
    const dismissStyle = document.createElement('style');
    dismissStyle.textContent = '#dungeon-dialogue{padding-right:44px}#dungeon-dialogue .dungeon-message-close{position:absolute;top:4px;right:4px;width:32px;height:32px;padding:0;margin:0;border:0;border-radius:4px;background:transparent;color:#dfc687;font:16px Georgia,serif;cursor:pointer;pointer-events:auto}#dungeon-dialogue .dungeon-message-close:hover{background:#ffffff1c}#dungeon-dialogue .dungeon-message-close:focus-visible{outline:1px solid #dfc687;outline-offset:1px}';
    document.head.appendChild(dismissStyle);
    panel = document.createElement('div'); panel.id = 'dungeon-dialogue'; panel.hidden = true;
    panel.setAttribute('role', 'status'); panel.setAttribute('aria-live', 'polite');
    portrait = document.createElement('img'); portrait.alt = ''; portrait.hidden = true;
    const body = document.createElement('div');
    caption = document.createElement('div'); caption.id = 'dungeon-dialogue-caption';
    words = document.createElement('div'); words.id = 'dungeon-dialogue-words';
    body.append(caption, words); panel.append(portrait, body); document.body.appendChild(panel);
    const close = document.createElement('button'); close.id = 'dungeon-dialogue-close'; close.type = 'button';
    close.className = 'dungeon-message-close'; close.textContent = 'X';
    close.setAttribute('aria-label', 'Dismiss subtitle'); close.title = 'Dismiss this subtitle';
    for (const type of ['pointerdown', 'pointerup', 'keydown']) close.addEventListener(type, event => {
      if (type !== 'keydown' || event.key === 'Enter' || event.key === ' ') event.stopPropagation();
    });
    close.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); dismissSubtitle(); close.blur(); });
    panel.appendChild(close);
    status = document.createElement('div'); status.id = 'dungeon-pause-status'; status.textContent = 'Paused. Press P to resume.'; status.hidden = true;
    document.body.appendChild(status);
    pauseButton = document.createElement('button'); pauseButton.className = 'game-menu-button'; pauseButton.id = 'pause-game-button';
    pauseButton.textContent = 'Pause (P)'; pauseButton.setAttribute('aria-pressed', 'false'); pauseButton.addEventListener('click', togglePause);
    document.getElementById('game-menu')?.appendChild(pauseButton);
    recoveryButton = document.createElement('button'); recoveryButton.className = 'game-menu-button'; recoveryButton.id = 'revive-party-button';
    recoveryButton.textContent = 'Revive Party (Test)'; recoveryButton.title = 'Testing only: restore the PC and party companions to full HP.';
    recoveryButton.addEventListener('click', reviveForTesting);
    recoveryStatus = document.createElement('span'); recoveryStatus.id = 'party-recovery-status'; recoveryStatus.hidden = true;
    recoveryStatus.setAttribute('role', 'status'); recoveryStatus.setAttribute('aria-live', 'polite');
    recoveryStatus.style.fontSize = '12px'; recoveryStatus.style.padding = '4px 8px';
    document.getElementById('game-menu')?.append(recoveryButton, recoveryStatus);
    document.addEventListener('keydown', event => {
      if (event.key.toLowerCase() !== 'p' || event.repeat || event.ctrlKey || event.metaKey || event.altKey || typing(event.target)) return;
      event.preventDefault(); togglePause();
    });
    root.addEventListener('resize', fit);
    root.addEventListener('pagehide', flushSubtitleReports);
    setInterval(tick, 500);
  }
  root.DungeonLife = { population, receivePopulation, restorePopulation, receiveDialogue, receiveEncounter, receiveTurnDialogue, togglePause, setPaused, reset, tick, time, lootBlocked, isWaitingToSpeak, dismissSubtitle,
    playerResponded, releaseAttention, attentionMode,holdDialogue,
    hasPendingSpeech:()=>!!active||queue.length>0||attention.size>0,hasPendingTurnSpeech,
    subtitleDiagnostics: () => subtitleHistory.map(report => ({ ...report })),
    actorAllegiance: actor => I.allegiance(population()?.actors?.[actor.name || actor.Name] || actor, root.latestUpdatedData?.monstersState) };
  document.addEventListener('DOMContentLoaded', init);
})(window);
