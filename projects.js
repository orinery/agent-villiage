'use strict';
const fs = require('fs');
const path = require('path');
const {randomUUID} = require('crypto');

function initialize(state, root) {
  if (state.project) return state;
  for (const a of Object.values(state.agents)) {
    a.sessionId = null;
    a.historyStart = Date.now();
    delete a.folder;
  }
  state.project = {id:randomUUID(), folder:fs.realpathSync(root), legacy:true};
  state.archives = [];
  return state;
}

function select(state, folder) {
  if (state.tasks.some(t=>['queued','running'].includes(t.status)))
    throw Error('진행 중이거나 대기 중인 업무가 끝나면 변경해 주세요.');
  if (!folder || !fs.statSync(folder,{throwIfNoEntry:false})?.isDirectory())
    throw Error('폴더를 찾을 수 없어요. 다른 프로젝트를 선택해 주세요.');
  folder = fs.realpathSync(folder);
  if (!path.relative(state.project.folder,folder)) return state;
  const {archives,...current} = state;
  const saved = archives.find(a=>!path.relative(a.project.folder,folder));
  const next = saved || {
    project:{id:randomUUID(),folder}, tasks:[], tasksMigrated:true,
    agents:Object.fromEntries(Object.keys(state.agents).map(id=>[id,{sessionId:null,messages:[]}]))
  };
  return {...next,archives:[current,...archives.filter(a=>a!==saved)]};
}

function info(state, remote) {
  const {id,folder}=state.project;
  return {id,folder,name:path.basename(folder)||folder,
    recent:remote ? [] : state.archives.slice(0,8).map(a=>({id:a.project.id,folder:a.project.folder}))};
}
module.exports={initialize,select,info};
