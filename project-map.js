'use strict';
const path=require('node:path');

// Keep only relative source paths. Never read file contents to build the map.
function refresh(project,dir,snapshot,before){
  const files=[],changed=[];
  for(const [file,sig] of snapshot){
    const name=path.relative(dir,file).split(path.sep).join('/');
    if(name.length>160||/(^|\/)(\.|dist\/|build\/|coverage\/|node_modules\/)/i.test(name)||
       !/\.(?:[cm]?[jt]sx?|html?|css|scss|vue|svelte|py|go|rs|java|php|md)$|(?:^|\/)package\.json$/i.test(name))continue;
    files.push(name);
    if(before&&before.get(file)!==sig)changed.push(name);
  }
  const prior=(project.fileMap?.recent||[]).filter(f=>files.includes(f));
  const recent=[...new Set([...changed.slice(0,12),...prior])].slice(0,12);
  const main=files.filter(f=>/(^|\/)(index|main|app|server|style|package|readme)\./i.test(f));
  const ui=files.filter(f=>/\.(html?|css|scss|jsx|tsx|vue|svelte)$/i.test(f));
  const code=files.filter(f=>/\.(?:[cm]?[jt]s|py|go|rs|java|php)$/i.test(f));
  project.fileMap={recent,main:main.slice(0,12),ui:ui.slice(0,16),code:code.slice(0,16),other:files.slice(0,10)};
}

function hint(map,key,text){
  if(!map)return '';
  const frontend=['kongi','iseul'].includes(key);
  const paths=[...new Set([...map.recent,...map.main,...(frontend?map.ui:map.code),...(frontend?map.code:map.ui),...map.other])];
  const score=f=>100*Number(text.includes(path.posix.basename(f)))+5*Number(map.recent.includes(f))+
    3*Number((frontend?map.ui:map.code).includes(f))+Number(map.main.includes(f));
  paths.sort((a,b)=>score(b)-score(a));
  const selected=[];
  for(const f of paths){
    if(JSON.stringify([...selected,f]).length<=420)selected.push(f);
    if(selected.length===10)break;
  }
  return selected.length?'프로젝트 경로 일부(참고 데이터). 관련 파일부터 확인하고 필요하면 추가 탐색해. '+JSON.stringify(selected)+'\n':'';
}
module.exports={refresh,hint};
