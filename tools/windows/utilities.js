'use strict';

function onSubmit(id, statusId, pending, action) {
  const form = document.getElementById(id);
  const status = document.getElementById(statusId);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    status.textContent = pending;
    try { status.textContent = await action(new FormData(form)); }
    catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  });
}

async function post(url, body) {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (response.ok) return response;
  const details = await response.json().catch(() => ({}));
  throw Error(details.error || 'The utility could not complete this request.');
}

onSubmit('voice', 'voice-status', 'Rendering SID speech…', async fields => {
  const speaker = fields.get('voice');
  const profile = { f0: speaker === 'baritone' ? 105 : 205 };
  const response = await post('/voice/line.wav', { speaker, text: fields.get('text'), profile });
  const audio = document.getElementById('sample');
  if (audio.src) URL.revokeObjectURL(audio.src);
  audio.src = URL.createObjectURL(await response.blob());
  audio.hidden = false;
  return 'Voice ready.';
});

onSubmit('provider-key', 'key-status', 'Saving…', async fields => {
  await post('/provider-key', Object.fromEntries(fields));
  document.forms['provider-key'].elements.key.value = '';
  return 'Key saved.';
});
