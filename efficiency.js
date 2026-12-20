'use strict';
const ids = ['dotori','danpung','kongi','bamsongi','bori','seori','iseul'];
const presets = {
  economy:['haiku','haiku','sonnet','sonnet','haiku','gpt','gpt'],
  balanced:['sonnet','sonnet','sonnet','sonnet','haiku','gpt','gpt'],
  quality:['opus','opus','sonnet','opus','sonnet','gpt','gpt']
};
const models=['auto','opus','sonnet','haiku','gpt'];
function modelFor(id,settings,text='') {
  if (id==='iseul') return 'gpt';
  const override=settings.models[id];
  if (override && override!=='auto') return override;
  if(settings.mode==='balanced' && /아키텍처|대규모|마이그레이션|결제|보안 설계|전체 리팩토링/.test(text)) {
    if(['dotori','danpung','bamsongi'].includes(id)) return 'opus';
    if(id==='bori') return 'sonnet';
  }
  return presets[settings.mode][ids.indexOf(id)];
}

function route(text) {
  text=text.trim();
  if(text.length>110 || /검수|리뷰|검증|테스트|배포|인증|결제|보안|서버|DB|API|그리고|하고|\n|;|삭제|실행|스크립트/i.test(text)) return;
  let agent,mode='build';
  if(/(?:설명해|알려|뜻이 뭐|무슨 뜻|개념 정리)/.test(text) && !/수정|변경|만들|추가|고쳐/.test(text)) {
    agent='bori'; mode='advice';
  } else if(/이미지|일러스트|로고|배너/.test(text) && /그려|생성|만들어/.test(text) && !/페이지|코드|버튼/.test(text)) agent='iseul';
  else if(/오타|문구|색상|글자색|배경색/.test(text) && /바꿔|변경|고쳐|수정/.test(text) && !/기능|로직|추가|파일명/.test(text)) agent='kongi';
  if(agent) return {mode,plan:'간단한 요청 직접 배정',jobs:[{agent,task:'요청 범위만 처리하고 결과를 보고해.'}]};
}
function conversation(agent) {
  const rows=agent.messages.slice(0,-1).filter(m=>m.ts>=(agent.historyStart||0) &&
    Number(m.id)>Number(agent.memory?.until||0) && !m.delegated && ['user','assistant'].includes(m.role));
  const format=arr=>arr.map(m=>m.role+' '+m.text).join('\n');
  const cut=Math.max(0,rows.length-6);
  const history=rows.slice(0,cut);
  const previous=agent.memory?.text||'';
  return {
    context: previous+'\n'+format(rows.slice(-6).map(m=>({...m,text:m.text.slice(0,650)}))),
    pending:history.length && (rows.length>=24 || format(rows).length>12000),
    until:history.at(-1)?.id,
    summary:previous+'\n'+format(history).slice(-18000)
  };
}
function accumulate(row,model,usage) {
  row.calls=(row.calls||0)+1;
  row.unknown??=0;
  row.input??=0;
  row.output??=0;
  row.model=model;
  if(!Number.isFinite(usage?.input_tokens)||!Number.isFinite(usage?.output_tokens)){
    row.unknown++;
    return;
  }
  const gpt=model==='gpt';
  const cacheRead=gpt?Math.min(usage.input_tokens,usage.cached_input_tokens||0):usage.cache_read_input_tokens||0;
  const cacheWrite=gpt?0:usage.cache_creation_input_tokens||0;
  const freshInput=usage.input_tokens-(gpt?cacheRead:0);
  for(const [key,n] of Object.entries({freshInput,cacheRead,cacheWrite}))
    row[key]=(row[key]||0)+n;
  row.input+=freshInput+cacheRead+cacheWrite;
  row.output+=usage.output_tokens;
}
function record(stats,id,model,usage) {
  const day=new Date().toDateString();
  if(stats.day!==day) Object.assign(stats,{day,agents:{}});
  accumulate(stats.agents[id]??={},model,usage);
}
module.exports={ids,models,presets,route,modelFor,conversation,record,accumulate};
