'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {changeIdeas}=require('./ideas');
const projects=require('./projects');
const path=require('node:path');
const roles=require('./roles');

test('단풍과 직접 대화할 때 기존 기획 지침과 아이디어 파트너 지침을 함께 전달',async()=>{
  const noop=()=>{};
  const task={agent:'danpung',text:'개발 아이디어를 찾아보자',startedAt:Date.now(),id:'idea'};
  let sent;
  await require('./team-runtime')(task,{
    agents:{danpung:{name:'단풍'}},runtime:{danpung:{}},agentDir:()=>__dirname,buildPrompt:t=>t.text,
    agentState:{messages:[]},checkpoint:{},prefs:{mode:'balanced',models:{},review:'static'},
    scanFiles:()=>new Map(),setStatus:noop,changedTask:noop,short:s=>s,addMessage:noop,
    clearCheckpoint:noop,broadcast:noop,sendPhone:noop,
    invoke:async({prompt})=>{sent=prompt;return '어떤 일이 불편했나요?';}
  });
  assert.equal(task.status,'done');
  assert.ok(sent.includes(roles.danpung)&&sent.includes(roles.ideaPartner));
});

test('노트 작성, 수정 충돌 방지 및 삭제',()=>{
  const {notes}=changeIdeas([],{action:'create',title:' 탐색 ',text:'본문'});
  const first=notes[0];
  assert.equal(first.title,'탐색');
  const next=changeIdeas(notes,{...first,action:'edit',text:'수정'}).notes;
  assert.equal(next[0].text,'수정');
  assert.equal(changeIdeas(next,{...first,action:'delete'}).status,409);
  assert.equal(changeIdeas(next,{...first,action:'edit'}).status,409);
  assert.deepEqual(changeIdeas(next,{...next[0],action:'delete'}).notes,[]);
});
test('빈 값, 잘못된 자료형과 과도한 크기 거부',()=>{
  for(const text of [' ',null,{},'a'.repeat(50001)])
    assert.equal(changeIdeas([],{action:'create',title:'테스트',text}).status,400);
});
test('프로젝트별 노트 분리 및 재시작 이후 복구',()=>{
  const state=projects.initialize({agents:{},tasks:[]},__dirname);
  state.ideas=changeIdeas([],{action:'create',title:'첫 프로젝트',text:'초안'}).notes;
  const next=projects.select(state,path.join(__dirname,'public'));
  assert.equal(next.ideas,undefined);
  const back=projects.select(JSON.parse(JSON.stringify(next)),__dirname);
  assert.deepEqual(back.ideas,state.ideas);
});
