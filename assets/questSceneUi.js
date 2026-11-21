(function(root) {
  'use strict';
  let pending=false,serial=0,currentClose=null,offerSerial=0;
  const blocked=()=>pending||root.GameCommandGate?.busy()||root.gamePaused||root.actionDiceState?.active||root._combatCommandPending||root._characterStartupPending;
  function observer() {
    const ctx=root.getDungeonLifeContext?.();
    if(!ctx?.dungeon||!ctx.player)return null;
    return {runId:root.dungeonRunId,geoKey:ctx.dungeon.geoKey,player:ctx.player,
      actors:ctx.actors.map(a=>({name:a.name,mazeX:a.mazeX,mazeY:a.mazeY,mazePoint:a.mazePoint,discoveryRevision:a.discoveryRevision}))};
  }
  async function post(path,body) {
    const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const result=await response.json();if(!response.ok){const error=Error(result.error||'The quest scene is unavailable.');error.detail=result;throw error;}return result;
  }
  function notice(message) {
    root.DungeonActionNotices?.receive?.({id:'quest-error:'+Date.now(),runId:root.dungeonRunId,geoKey:root.currentDungeon?.geoKey,
      kind:'quest-scene',title:'Quest conversation',message});
  }
  async function open(actor,options={}) {
    if(blocked())return false;
    const context=observer();if(!context)return false;
    const token=++serial;pending=true;
    try {
      const result=await post('/quest-scenes/view',{...context,actor});
      if(token!==serial||context.runId!==root.dungeonRunId||context.geoKey!==root.currentDungeon?.geoKey)return false;
      const scene=result.scene;
      if(options.expected&&(scene.storyId!==options.expected.storyId||scene.stageId!==options.expected.stageId||
          scene.revision!==options.expected.revision))return false;
      currentClose?.();
      document.querySelectorAll('.popup-container').forEach(p=>p.remove());
      const popup=document.createElement('div');popup.className='popup-container quest-scene-actions';
      popup.setAttribute('role','dialog');popup.setAttribute('aria-label',scene.title);
      popup.style.cssText='position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:17000;width:min(560px,calc(100vw - 32px));max-height:calc(100vh - 40px);overflow:auto';
      const title=document.createElement('h3');title.textContent=scene.title;
      const text=document.createElement('p');text.textContent=scene.text;text.style.whiteSpace='pre-wrap';
      const goal=document.createElement('p');goal.textContent=scene.description;goal.style.cssText='font-size:.85em;color:#d3ad64';
      popup.append(title,text,goal);
      const buttons=[];
      let dropPicker=null;
      for(const option of scene.options) {
        const button=document.createElement('button');button.className='popup-button';button.type='button';button.textContent=option.label;
        buttons.push(button);popup.appendChild(button);
        async function choose(dropItems) {
          if(blocked())return;
          if(option.action==='attack'&&document.getElementById('chatuserinput')?.value.trim()) {
            goal.textContent='Your command draft was preserved. Submit or clear it before attacking.';return;
          }
          pending=true;buttons.forEach(b=>b.disabled=true);
          try {
            const live=observer();if(!live||live.geoKey!==context.geoKey||live.runId!==context.runId)throw Error('That scene belongs to another room or game.');
            const event=await post('/quest-scenes/choose',{...live,storyId:scene.storyId,stageId:scene.stageId,revision:scene.revision,optionId:option.id,
              ...(dropItems?{dropItems}:{})});
            if(context.runId!==root.dungeonRunId||context.geoKey!==root.currentDungeon?.geoKey)return;
            close();
            if(event.command) {
              const input=document.getElementById('chatuserinput');
              if(input&&!input.value.trim()){input.value=event.command;root.chatbotprocessinput();}
            } else {
              await root.applyRealtimeCombatResult?.(event);
              pending=false;
              if(option.id!=='accept' && option.action!=='accept')await open(null,{silent:true});
            }
          } catch(error) {
            goal.textContent=error.message;
            dropPicker?.remove();dropPicker=null;
            const detail=error.detail;
            if(detail?.code==='inventory_capacity'&&detail.eligible?.length>=detail.required) {
              dropPicker=document.createElement('div');dropPicker.className='quest-scene-drop-picker';
              dropPicker.style.cssText='max-height:40vh;overflow:auto;border:2px solid #a7926d;padding:8px;margin:8px 0';
              const hint=document.createElement('p');hint.textContent=`Select ${detail.required} loose ${detail.required===1?'item':'items'} to leave here. Capacity after this choice: ${detail.limit}.`;
              dropPicker.appendChild(hint);
              const choices=[];
              for(const item of detail.eligible) {
                const label=document.createElement('label');label.style.cssText='display:block;margin:4px 0';
                const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.value=String(item.index);
                checkbox.dropItem={index:item.index,name:item.name};
                label.append(checkbox,document.createTextNode(' '+item.name));dropPicker.appendChild(label);choices.push(checkbox);
              }
              const confirm=document.createElement('button');confirm.className='popup-button';confirm.type='button';
              confirm.textContent=`Drop ${detail.required} and continue`;confirm.disabled=true;
              dropPicker.addEventListener('change',()=>{confirm.disabled=choices.filter(c=>c.checked).length!==detail.required;});
              confirm.addEventListener('click',()=>choose(choices.filter(c=>c.checked).map(c=>c.dropItem)));
              dropPicker.appendChild(confirm);popup.insertBefore(dropPicker,cancel);
            }
          }
          finally {pending=false;buttons.forEach(b=>b.disabled=false);}
        }
        button.addEventListener('click',()=>choose());
      }
      root.CombatCharacterUi?.addRecruitAction?.(popup,scene.actor,{close,blocked});
      const cancel=document.createElement('button');cancel.className='popup-button';cancel.type='button';cancel.textContent='Later';
      cancel.addEventListener('click',()=>{if(!pending){serial++;close();}});popup.appendChild(cancel);
      const escape=event=>{if(event.key==='Escape'&&!pending){serial++;close();}};
      function close(){popup.remove();document.removeEventListener?.('keydown',escape);if(currentClose===close)currentClose=null;}
      currentClose=close;
      document.addEventListener?.('keydown',escape);
      document.body.appendChild(popup);return true;
    } catch(error) {if(!options.silent)notice(error.message);return false;}
    finally {pending=false;}
  }
  function addAction(popup,name) {
    if(!popup||!root.getQuestSceneParticipants?.().includes(name))return null;
    const button=document.createElement('button');button.type='button';button.className='popup-button';button.textContent='Quest Conversation';
    button.addEventListener('click',()=>open(name));popup.appendChild(button);return button;
  }
  function offer(request) {
    if(!request?.actor||!request.runId||!request.geoKey)return false;
    const token=++offerSerial,started=Date.now();
    function attempt() {
      if(token!==offerSerial||root.dungeonRunId!==request.runId)return;
      const savedRoom=root.lastServerGameConsole?.match(/Coordinates:\s*X:\s*(-?\d+),\s*Y:\s*(-?\d+),\s*Z:\s*(-?\d+)/);
      if(savedRoom&&`${savedRoom[1]},${savedRoom[2]},${savedRoom[3]}`!==request.geoKey)return;
      if(root.currentDungeon?.geoKey===request.geoKey&&!blocked()&&observer()) {
        open(request.actor,{silent:true,expected:request});return;
      }
      if(Date.now()-started<30000)setTimeout(attempt,100);
    }
    setTimeout(attempt,0);
    return true;
  }
  root.QuestSceneUi={open,addAction,offer};
})(window);
