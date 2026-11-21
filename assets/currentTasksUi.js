(function(root) {
  'use strict';
  let serial = 0, timer = null, lastRun = null, lastRoom = null, readyRun = null, failedRun = null, selectedKey = null, displayed = [];
  let manuallyPositioned = false, drag = null, resizeStart = null, suppressClick = false, expanded = false, collapsedSize = null;
  const byId = id => document.getElementById(id);
  const roomKey = () => root.getDungeonLifeContext?.()?.dungeon?.geoKey || root.currentDungeon?.geoKey || null;
  const clean = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';

  function tasks(data, currentRoom) {
    const rows = [];
    if (data?.objective && !['completed', 'failed'].includes(String(data.objective.status).toLowerCase())) {
      const objective = data.objective;
      rows.push({ key: `quest:${data.step}:${clean(objective.title)}`, kind: 'Quest', title: clean(objective.title) || clean(data.quest) || 'Current adventure',
        action: clean(objective.nextAction) || clean(objective.requirements) || clean(objective.description),
        room: clean(objective.room), roomKey: objective.roomKey, ready: false });
    }
    for (const contract of data?.contracts || []) {
      if (contract.status !== 'accepted') continue;
      const recruitment = contract.reward?.type === 'recruitment';
      rows.push({ key: `contract:${contract.id || clean(contract.recipient) + ':' + clean(contract.title)}`,
        kind: recruitment ? 'Recruitment' : 'Job',
        title: clean(contract.title) || (recruitment ? `Invitation: ${clean(contract.recipient)}` : `Work for ${clean(contract.recipient)}`),
        action: contract.readyToReport ? `Requirements met. Return to ${clean(contract.recipient)} to finish.` :
          clean(contract.request) || clean(contract.description),
        room: clean(contract.room), roomKey: contract.roomKey, ready: !!contract.readyToReport,
        progress: clean(contract.progress) });
    }
    for (const stage of data?.route || []) {
      if (stage.status !== 'Planned') continue;
      rows.push({ key: `quest-stage:${data.step}:${stage.stage}`, kind: 'Quest',
        title: clean(stage.action) || clean(stage.stage) || 'Later quest step',
        action: clean(stage.action) || 'Continue the current quest first.',
        room: clean(stage.room), roomKey: stage.roomKey, locked: true });
    }
    rows.sort((a, b) => Number(!!a.locked) - Number(!!b.locked) || Number(b.ready) - Number(a.ready) ||
      Number(b.roomKey === currentRoom && !!currentRoom) - Number(a.roomKey === currentRoom && !!currentRoom) ||
      Number(b.kind === 'Quest') - Number(a.kind === 'Quest'));
    return rows;
  }

  function select(key) {
    const row = displayed.find(item => item.key === key);
    if (!row) return;
    selectedKey = key;
    try { root.sessionStorage?.setItem(`holodek:task:${root.dungeonRunId}`, key); } catch { /* Selection remains in memory. */ }
    const panel = byId('current-tasks-console');
    byId('current-tasks-teaser').textContent = row.locked ? 'Locked quest step' : row.kind;
    byId('current-tasks-next').textContent = row.action || 'See the Adventurers\' Journal.';
    for (const button of panel.querySelectorAll('.current-task-option'))
      if (button.dataset.taskKey === key) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    place();
  }

  function place() {
    const panel = byId('current-tasks-console');
    if (!panel || panel.hidden) return;
    const scale = panel.offsetWidth ? panel.getBoundingClientRect().width / panel.offsetWidth : 1;
    const zoom = scale > 0 ? scale : 1;
    if (!manuallyPositioned) {
      const consolePanel = byId('phaser-popup'), logPanel = byId('game-log-popup');
      const shown = node => node && root.getComputedStyle?.(node)?.display !== 'none' && !node.hidden;
      const upper = shown(consolePanel) ? consolePanel.getBoundingClientRect().bottom : 0;
      const lower = shown(logPanel) ? logPanel.getBoundingClientRect().top : root.innerHeight;
      const daylight = 2, available = lower - upper - daylight * 2;
      if (available >= 42) {
        panel.style.top = (upper + daylight) / zoom + 'px';
        panel.style.height = available / zoom + 'px';
        panel.style.maxHeight = '';
      } else {
        panel.style.top = Math.max(5, upper + daylight) / zoom + 'px';
        panel.style.height = '';
        panel.style.maxHeight = Math.max(42, root.innerHeight - upper - daylight) / zoom + 'px';
      }
      panel.style.width = Math.min(panel.open ? 260 : 200, root.innerWidth / zoom - 10) + 'px';
    }
    if (panel.open) {
      const viewportHeight = Math.max(42, (root.innerHeight - panel.getBoundingClientRect().top - 5) / zoom);
      panel.style.height = 'auto';
      const summary = panel.querySelector('summary'), list = byId('current-tasks-list');
      const body = byId('current-tasks-body'), journal = byId('current-tasks-journal');
      const css = node => root.getComputedStyle?.(node) || {};
      const pixels = value => Number.parseFloat(value) || 0;
      const bodyStyle = css(body), journalStyle = css(journal), panelStyle = css(panel);
      const rows = Array.from(list?.children || []).slice(0, 2);
      const rowHeight = rows.reduce((height, row) => height + row.offsetHeight, 0);
      const chromeHeight = (summary?.offsetHeight || 0) + (journal?.offsetHeight || 0) +
        pixels(bodyStyle.paddingTop) + pixels(bodyStyle.paddingBottom) + pixels(journalStyle.marginTop) +
        pixels(panelStyle.borderTopWidth) + pixels(panelStyle.borderBottomWidth);
      // The first two rows set the visible list height; later rows scroll within it.
      panel.style.height = Math.min(viewportHeight, Math.max(42, Math.ceil(chromeHeight + rowHeight))) + 'px';
      panel.style.maxHeight = viewportHeight + 'px';
    }
  }

  function render(data) {
    const panel = byId('current-tasks-console'), list = byId('current-tasks-list');
    if (!panel || !list) return;
    const rows = tasks(data, roomKey());
    displayed = rows;
    panel.hidden = false;
    byId('current-tasks-count').textContent = String(rows.length);
    byId('current-tasks-teaser').textContent = 'No active tasks';
    byId('current-tasks-next').textContent = data.pendingNextStep ?
      failedRun === data.runId ? 'Quest preparation failed. Reload the game to retry.' : 'Preparing your next quest step.' :
      'Explore to discover your next objective.';
    list.replaceChildren();
    for (const row of rows) {
      const item = document.createElement('li'), button = document.createElement('button'),
        heading = document.createElement('strong'), action = document.createElement('span');
      button.type = 'button'; button.className = 'current-task-option'; button.dataset.taskKey = row.key;
      heading.textContent = `${row.kind}${row.locked ? ' (locked)' : ''}: ${row.title}`;
      action.textContent = row.locked ? 'Finish the earlier quest step to unlock.' :
        row.action || 'Check the Adventurers\' Journal for details.';
      button.append(heading, action);
      if (row.room) { const location = document.createElement('small'); location.textContent = row.room; button.append(location); }
      if (row.progress && !row.ready) { const progress = document.createElement('small'); progress.textContent = row.progress; button.append(progress); }
      button.addEventListener('click', () => { select(row.key); panel.open = false; });
      item.append(button);
      list.append(item);
    }
    if (rows.length) select(rows.some(row => row.key === selectedKey) ? selectedKey : rows[0].key);
    place();
  }

  async function refresh() {
    const panel = byId('current-tasks-console'), runId = root.dungeonRunId;
    if (!panel) return;
    const token = ++serial;
    if (!runId || readyRun !== runId) {
      panel.hidden = true;
      if (!runId) { lastRun = null; readyRun = null; }
      return;
    }
    if (lastRun !== runId) {
      try { selectedKey = root.sessionStorage?.getItem(`holodek:task:${runId}`) || null; } catch { selectedKey = null; }
    }
    lastRun = runId;
    try {
      const response = await fetch('/journal/view', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId }) });
      const data = await response.json();
      if (token !== serial || runId !== root.dungeonRunId || readyRun !== runId) return;
      if (!response.ok || data.runId !== runId) throw Error(data.error || 'Tasks unavailable');
      render(data);
    } catch (error) {
      if (token !== serial || runId !== root.dungeonRunId || readyRun !== runId) return;
      panel.hidden = false;
      byId('current-tasks-teaser').textContent = 'Tasks unavailable';
      byId('current-tasks-next').textContent = 'Try again shortly.';
      byId('current-tasks-count').textContent = '?';
      byId('current-tasks-list').replaceChildren();
      place();
    }
  }

  function schedule() {
    if (timer) root.clearTimeout(timer);
    timer = root.setTimeout(() => { timer = null; refresh(); }, 250);
  }
  function onServerEvent(event) {
    if (event?.type === 'quest_step_failed' && event.runId === root.dungeonRunId) failedRun = event.runId;
    if (event?.type === 'quest_step_ready' && event.runId === root.dungeonRunId) failedRun = null;
    if (event?.type === 'dungeonRun' && event.runId !== readyRun) {
      readyRun = null;
      failedRun = null;
      ++serial;
      const panel = byId('current-tasks-console');
      if (panel) panel.hidden = true;
    }
    if (event?.type === 'dungeonRun' || event?.runId === root.dungeonRunId &&
      ['dungeonLoaded', 'quest_scene_result', 'quest_step_preparing', 'quest_step_ready', 'quest_step_failed', 'economy_result', 'realtime_combat_result', 'action_notice'].includes(event.type)) schedule();
  }
  function onDungeonReady(dungeon) {
    if (!root.dungeonRunId || !dungeon?.cells || !dungeon?.layout ||
        dungeon._meta?.runId && dungeon._meta.runId !== root.dungeonRunId) return;
    readyRun = root.dungeonRunId;
    refresh();
  }
  root.CurrentTasksUi = { tasks, refresh, schedule, onServerEvent, onDungeonReady, place, select };
  document.addEventListener('DOMContentLoaded', () => {
    const panel = byId('current-tasks-console'), heading = byId('current-tasks-heading'), toggle = byId('current-tasks-toggle');
    const syncToggle = () => {
      if (panel?.open && !expanded) {
        collapsedSize = { height: panel.style.height, maxHeight: panel.style.maxHeight };
        expanded = true;
      } else if (panel && !panel.open && expanded) {
        expanded = false;
        panel.style.height = collapsedSize?.height || '';
        panel.style.maxHeight = collapsedSize?.maxHeight || '';
        collapsedSize = null;
      }
      toggle?.setAttribute('aria-expanded', String(!!panel?.open));
      toggle?.setAttribute('aria-label', panel?.open ? 'Collapse current tasks' : 'Expand current tasks');
      place();
    };
    panel?.addEventListener('toggle', syncToggle);
    toggle?.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      panel.open = !panel.open;
      syncToggle();
    });
    heading?.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.target?.closest?.('#current-tasks-toggle')) return;
      const rect = panel.getBoundingClientRect();
      drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY,
        offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top, moved: false };
    });
    heading?.addEventListener('click', event => {
      if (!suppressClick) return;
      event.preventDefault();
      event.stopPropagation();
      suppressClick = false;
    }, true);
    panel?.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      const rect = panel.getBoundingClientRect();
      if (rect.right - event.clientX <= 22 && rect.bottom - event.clientY <= 22)
        resizeStart = { pointerId: event.pointerId, width: rect.width, height: rect.height };
    });
    document.addEventListener('pointermove', event => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 4) return;
      drag.moved = true;
      manuallyPositioned = true;
      suppressClick = true;
      const rect = panel.getBoundingClientRect();
      const zoom = panel.offsetWidth ? rect.width / panel.offsetWidth : 1;
      const left = Math.max(0, Math.min(root.innerWidth - rect.width, event.clientX - drag.offsetX));
      const top = Math.max(0, Math.min(root.innerHeight - rect.height, event.clientY - drag.offsetY));
      panel.style.left = left / zoom + 'px';
      panel.style.right = 'auto';
      panel.style.top = top / zoom + 'px';
      heading.style.cursor = 'grabbing';
    });
    document.addEventListener('pointerup', event => {
      if (resizeStart?.pointerId === event.pointerId) {
        const rect = panel.getBoundingClientRect();
        if (Math.abs(rect.width - resizeStart.width) > 1 || Math.abs(rect.height - resizeStart.height) > 1)
          manuallyPositioned = true;
        resizeStart = null;
      }
      if (drag?.pointerId === event.pointerId) {
        drag = null;
        heading.style.cursor = '';
        root.setTimeout(() => { suppressClick = false; }, 0);
      }
      place();
    });
    document.addEventListener('pointercancel', event => {
      if (drag?.pointerId === event.pointerId) { drag = null; heading.style.cursor = ''; suppressClick = false; }
      if (resizeStart?.pointerId === event.pointerId) resizeStart = null;
    });
    byId('current-tasks-journal')?.addEventListener('click', () => root.AdventureJournalUi?.toggle(true));
    root.addEventListener?.('resize', place);
    if (root.ResizeObserver) {
      const observer = new root.ResizeObserver(place);
      for (const id of ['phaser-popup', 'game-log-popup']) if (byId(id)) observer.observe(byId(id));
    }
    root.setInterval?.(() => {
      const room = roomKey();
      if (root.dungeonRunId !== lastRun || room !== lastRoom) { lastRoom = room; schedule(); }
    }, 3000);
    if (root.dungeonRunId) schedule();
  });
})(window);
