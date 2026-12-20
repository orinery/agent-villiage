'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('path');
const projects=require('./projects');
const start=()=>projects.initialize({
  agents:{dotori:{messages:[{text:'기존 기록'}],sessionId:'old'},seori:{messages:[]}},
  tasks:[{status:'done'}],tasksMigrated:true
},__dirname);
test('기존 기록 보존 및 이전 개인 세션 분리',()=>{
 const s=start();
 assert.equal(s.project.folder,__dirname);
 assert.equal(s.agents.dotori.sessionId,null);
 assert.equal(s.agents.dotori.messages.length,1);
 assert.equal(projects.select(s,__dirname),s);
});
test('프로젝트 전환 및 재시작 후 복원',()=>{
 const s=start();
 s.agents.dotori.sessionId='first';
 const other=projects.select(s,path.join(__dirname,'public'));
 assert.equal(other.agents.dotori.messages.length,0);
 assert.equal(other.tasks.length,0);
 assert.equal(projects.info(other,false).recent[0].id,s.project.id);
 assert.deepEqual(projects.info(other,true).recent,[]);
 other.agents.dotori.messages.push({text:'다른 작업'});
 const back=projects.select(JSON.parse(JSON.stringify(other)),__dirname);
 assert.equal(back.agents.dotori.sessionId,'first');
 assert.equal(back.agents.dotori.messages[0].text,'기존 기록');
 assert.equal(back.tasks.length,1);
 assert.equal(back.archives[0].agents.dotori.messages[0].text,'다른 작업');
});
test('업무 진행 및 대기 중 전환 금지, 파일 선택 거절',()=>{
 const s=start();
 assert.throws(()=>projects.select(s,__filename));
 for(const status of ['queued','running']){
   s.tasks[0].status=status;
   assert.throws(()=>projects.select(s,'public'));
 }
});
