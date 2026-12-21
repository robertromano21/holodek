(function() {
  let state = { revision: -1, active: null, pending: null, results: [] };
  let submitting = null;
  let error = '';
  let targetPrompt = null;
  let targetSubmitting = false;
  let targetError = '';
  const animations = new Map();
  const seenRolls = new Set();
  const ROLL_ANIMATION_MS = 1000;
  function rollDetail(r) {
    const modifier = r.modifier || 0;
    return `d${r.sides || 20} ${r.natural} ${modifier < 0 ? '-' : '+'} ${Math.abs(modifier)} = ${r.total}`;
  }
  function condition(entry) {
    const actor = entry.source || (window.combatCharacters || []).find(a => String(a.name || a.Name).toLowerCase() === String(entry.label).toLowerCase());
    const value = actor?.state ?? actor?.State;
    const down = ['Unconscious', 'Dying', 'Dead'].find(s => s.toLowerCase() === String(value).toLowerCase());
    const hp = actor?.hp ?? actor?.HP ?? parseFloat(entry.hp);
    return down || (Number.isFinite(hp) && hp <= 0 ? 'Down' : '');
  }

  function animateRoll(request) {
    const key = request.actor.toLowerCase();
    const duration = state.active?.kind === 'combat' ? 300 : ROLL_ANIMATION_MS;
    animations.set(key, { id: request.id, startedAt: Date.now(), sides: request.sides || 20, duration });
    const tick = () => {
      const animation = animations.get(key);
      if (!animation || animation.id !== request.id) return;
      if (Date.now() - animation.startedAt >= animation.duration) {
        animations.delete(key);
        window.renderPartyIconDock?.();
        return;
      }
      // Cosmetic faces only: these never enter the attack/damage calculation or request payload.
      const die = document.querySelector?.(`[data-dice-roll="${request.id}"]`);
      if (die) die.textContent = String(1 + Math.floor(Math.random() * animation.sides));
      setTimeout(tick, 80);
    };
    setTimeout(tick, 80);
  }
  window.actionDiceState = state;

  window.receiveDiceState = function(next) {
    if (!next || next.type !== 'dice_state' ||
        (next.epoch === state.epoch && next.revision < state.revision)) return;
    state = next;
    window.actionDiceState = state;
    window.CombatTacticalUi?.receive(state);
    window.PartySpellbookUi?.refresh();
    window.CombatTurnUi?.receive(state.active?.turn || null);
    const turn = state.active?.turn;
    if (turn && !turn.allowRetreat) {
      if (targetPrompt?.turnId !== turn.turnId) { targetSubmitting = false; targetError = ''; }
      targetPrompt = turn;
    } else if (turn?.allowRetreat || targetPrompt?.turnId) targetPrompt = null;
    for (const result of state.results || []) {
      if (seenRolls.has(result.id)) continue;
      seenRolls.add(result.id);
      if (seenRolls.size > 512) seenRolls.delete(seenRolls.values().next().value);
      if (submitting !== result.id) animateRoll(result);
    }
    if (!state.active) { targetPrompt = null; targetSubmitting = false; targetError = ''; }
    error = '';
    window.renderPartyIconDock?.();
  };

  window.showCombatTargetPrompt = function(prompt) {
    if (prompt.allowRetreat || prompt.spells?.length) { targetPrompt = null; window.CombatTurnUi?.receive(prompt); return; }
    targetPrompt = prompt;
    targetSubmitting = false;
    targetError = '';
    window.renderPartyIconDock?.();
  };

  function renderTargetPrompt(dock) {
    if (!targetPrompt) return;
    const prompt = targetPrompt;
    const panel = document.createElement('section');
    panel.className = 'combat-target-controls';
    panel.setAttribute('aria-label', 'Combat target selection');
    const heading = document.createElement('div');
    heading.textContent = `${prompt.combatant}'s turn: choose a target`;
    const select = document.createElement('select');
    select.setAttribute('aria-label', `Target for ${prompt.combatant}`);
    prompt.targets.forEach((name, index) => {
      const option = document.createElement('option');
      option.value = name;
      const pos = prompt.positions?.[index];
      option.textContent = `${name}${Number.isFinite(pos?.distance) ? ` - ${pos.distance.toFixed(1)} tiles away` : ''}`;
      select.appendChild(option);
    });
    select.disabled = !!(targetSubmitting || state.paused || window.gamePaused);
    async function submit(cancelled) {
      if (targetSubmitting || targetPrompt !== prompt || state.paused || window.gamePaused) return;
      const target = select.value;
      targetSubmitting = true;
      window.renderPartyIconDock?.();
      try {
        const response = await fetch('/submit-target2', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ combatant: prompt.combatant, target, cancelled, action: cancelled ? 'hold' : 'attack',
            actionId: prompt.actionId, turnId: prompt.turnId }) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Target selection failed.');
        if (targetPrompt === prompt) targetPrompt = null;
      } catch (err) { if (targetPrompt === prompt) targetError = err.message; }
      finally { targetSubmitting = false; window.renderPartyIconDock?.(); }
    }
    const confirm = document.createElement('button'), hold = document.createElement('button');
    confirm.type = hold.type = 'button';
    confirm.className = hold.className = 'popup-button';
    confirm.textContent = 'Attack target'; hold.textContent = 'Hold position';
    confirm.disabled = hold.disabled = !!(targetSubmitting || state.paused || window.gamePaused);
    confirm.addEventListener('click', () => submit(false));
    hold.addEventListener('click', () => submit(true));
    panel.appendChild(heading); panel.appendChild(select); panel.appendChild(confirm); panel.appendChild(hold);
    if (targetError) {
      const message = document.createElement('div');
      message.setAttribute('role', 'status'); message.textContent = targetError; panel.appendChild(message);
    }
    dock.appendChild(panel);
  }

  async function submitRoll() {
    const request = state.pending;
    if (!request || submitting === request.id || state.paused || window.gamePaused) return;
    submitting = request.id;
    error = '';
    animateRoll(request);
    window.renderPartyIconDock?.();
    try {
      // Combat rules resolve while the die animates; the next die remains
      // disabled until this animation has finished.
      if (state.active?.kind !== 'combat') await new Promise(resolve => setTimeout(resolve, ROLL_ANIMATION_MS));
      const response = await fetch('/action-dice/roll', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: request.id, actionId: request.actionId, geoKey: request.geoKey })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Roll failed.');
      window.receiveDiceState(result.state);
    } catch (err) {
      error = `${err.message} You can retry; the same request cannot roll twice.`;
    } finally {
      submitting = null;
      window.renderPartyIconDock?.();
    }
  }

  window.renderPartyDice = function(dock, entries) {
    renderTargetPrompt(dock);
    window.CombatTurnUi?.renderDockControls?.(dock);
    entries.forEach((entry, index) => {
      const slot = dock.querySelector(`[data-party-slot="${index}"]`);
      if (!slot) return;
      const name = String(entry.label || '').toLowerCase();
      const down = condition(entry);
      const pending = state.pending && state.pending.actor.toLowerCase() === name ? state.pending : null;
      slot.classList?.toggle('current-turn', !down && (!!pending || state.active?.turn?.combatant?.toLowerCase() === name || targetPrompt?.combatant.toLowerCase() === name));
      const result = state.results.filter(r => r.actor.toLowerCase() === name).at(-1);
      const animation = animations.get(name);
      const rolling = animation && Date.now() - animation.startedAt < animation.duration;
      if (down && !(rolling && result?.id === animation.id && result.label === 'Survival Save')) {
        const wrap = document.createElement('div'); wrap.className = 'party-dice-wrap';
        const status = document.createElement('span'); status.className = 'party-roll-history';
        status.textContent = down + '\nNo initiative or actions'; wrap.appendChild(status);
        const save = state.results.filter(r => r.actor.toLowerCase() === name && r.label === 'Survival Save').at(-1);
        if (save) { const history = document.createElement('span'); history.className = 'party-roll-history'; history.textContent = save.label + ': ' + rollDetail(save); wrap.appendChild(history); }
        slot.appendChild(wrap); return;
      }
      const die = document.createElement('button');
      die.className = 'party-d20' + (pending ? ' awaiting-roll' : '') + (rolling ? ' rolling' : '');
      die.type = 'button';
      die.disabled = !!(rolling || !pending || submitting === pending.id || state.paused || window.gamePaused);
      if (rolling) {
        die.setAttribute('data-dice-roll', animation.id);
        die.style.animationDuration = `${animation.duration}ms`;
        die.style.animationDelay = `-${Date.now() - animation.startedAt}ms`;
      }
      die.textContent = pending ? (submitting === pending.id ? '...' : `Roll\n${pending.label.toLowerCase()}`) : result ? String(result.natural) : 'd20';
      if (rolling) die.textContent = String(1 + Math.floor(Math.random() * animation.sides));
      die.title = pending ? `${pending.label}: roll d${pending.sides || 20} for ${pending.target || 'your action'}`
        : result ? `${result.label}: ${rollDetail(result)}` : 'No roll yet';
      die.setAttribute('aria-label', `${entry.label}: ${die.title}`);
      die.addEventListener('click', submitRoll);
      const wrap = document.createElement('div');
      wrap.className = 'party-dice-wrap';
      wrap.appendChild(die);
      const history = document.createElement('span');
      history.className = 'party-roll-history';
      history.textContent = state.results.filter(r => r.actor.toLowerCase() === name && (!rolling || r.id !== animation.id)).slice(-2)
        .map(r => `${r.label}: ${rollDetail(r)}`).join('\n');
      wrap.appendChild(history);
      slot.appendChild(wrap);
    });
    const status = document.createElement('div');
    status.className = 'party-roll-status';
    status.setAttribute('role', 'status');
    const p = state.pending, turn = state.active?.turn;
    if (turn && !p && !turn.movement?.busy) status.className += ' awaiting-action';
    status.textContent = error || (p
      ? `${p.actor}: ${p.label}${p.target ? ` - ${p.target}` : ''}. Roll d${p.sides || 20}${p.modifier ? ` + ${p.modifier}` : ''}. ${p.difficulty === null ? '' : `${p.label === 'Attack' ? 'AC' : 'DC'} ${p.difficulty}. `}Click Roll.`
      : turn?.movement?.busy ? `${turn.combatant}: moving...` : turn
        ? `${turn.combatant}: Your turn. Move/click a target, choose a console name or portrait, or use Attack.`
        : state.active ? 'Resolving actions...' : '');
    // A recoverable prompt even if a party sheet has not arrived yet.
    if (p && !entries.some(e => String(e.label).toLowerCase() === p.actor.toLowerCase())) {
      const button = document.createElement('button');
      button.className = 'popup-button';
      button.textContent = `Roll d${p.sides || 20}`;
      button.disabled = !!(submitting === p.id || state.paused || window.gamePaused);
      button.onclick = submitRoll;
      status.appendChild(button);
    }
    dock.appendChild(status);
    const enemyRolls = state.results.filter(r => !entries.some(e => String(e.label).toLowerCase() === r.actor.toLowerCase())).slice(-4);
    if (enemyRolls.length) {
      const feed = document.createElement('div');
      feed.className = 'party-roll-status party-enemy-rolls';
      feed.setAttribute('aria-label', 'Recent enemy rolls');
      feed.textContent = enemyRolls.map(r => `${r.actor}: ${r.label} ${animations.get(r.actor.toLowerCase())?.id === r.id && Date.now() - animations.get(r.actor.toLowerCase()).startedAt < animations.get(r.actor.toLowerCase()).duration
        ? 'rolling...' : rollDetail(r)}`).join('\n');
      dock.appendChild(feed);
    }
  };
})();
