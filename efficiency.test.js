'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('fs'), path=require('path'), os=require('os');
const {ids,modelFor,conversation,route,record}=require('./efficiency');
const {delta,evidence}=require('./review');
const runTeam=require('./team-runtime');
const {coordinate}=require('./team');

test('직원 선택 우선, 이슬 고정, 기본 GPT 검수',()=>{
 const prefs={mode:'balanced',models:{}};
 assert.equal(modelFor('seori',prefs),'gpt');
 assert.equal(modelFor('bori',prefs),'haiku');
 assert.equal(modelFor('dotori',prefs,'대규모 변경'),'opus');
 prefs.models={dotori:'haiku',iseul:'sonnet'};
 assert.equal(modelFor('dotori',prefs,'대규모 변경'),'haiku');
 assert.equal(modelFor('iseul',prefs),'gpt');
 prefs.mode='quality';
 assert.equal(modelFor('bamsongi',prefs),'opus');
});
test('자동 분배는 단순 요청만',()=>{
 assert.equal(route('코드 설명해줘').jobs[0].agent,'bori');
 assert.equal(route('버튼 색상 바꿔줘').jobs[0].agent,'kongi');
 assert.equal(route('결제 버튼 색상 바꿔줘'),undefined);
 assert.equal(route('버튼 색상 바꾸고 검증해줘'),undefined);
});
test('기존 요약 및 최근 6개 메시지를 유지하며 위임 기록 제외',()=>{
 const agent={messages:Array.from({length:25},(_,n)=>({role:n%2?'assistant':'user',text:'line'+n,id:String(n+1),ts:n}))};
 const c=conversation(agent);
 assert.ok(c.pending);
 assert.equal(c.until,'18');
 agent.memory={text:'요약',until:c.until};
 agent.messages[20].delegated=true;
 const next=conversation(agent);
 assert.match(next.context,/요약/);
 assert.doesNotMatch(next.context,/line17|line20|line24/);
 assert.ok(!next.pending);
});
test('서로 먼 변경점, 삽입, 삭제와 입력 제한',()=>{
 const a=Array.from({length:100},(_,i)=>String(i)).join('\n');
 const d=delta(a,a.replace('10','NEW').replace('90','END'));
 assert.equal(d.count,4);assert.match(d.text,/\+END/);assert.doesNotMatch(d.text,/50/);
 assert.equal(delta(a,a+'\nnew').count,1);
 assert.equal(delta(a+'\nold',a).count,1);
 const e=evidence(__dirname,['public/style.css'],new Map());
 assert.equal(e.small,false);
 assert.ok(e.text.length<16200);
});
test('캐시 입력 포함과 미집계 구분',()=>{
 const stats={};
 record(stats,'kongi','sonnet',{input_tokens:2,cache_read_input_tokens:8,output_tokens:3});
 record(stats,'kongi','sonnet');
 assert.deepEqual(stats.agents.kongi,{calls:2,unknown:1,input:10,output:3,model:'sonnet',freshInput:2,cacheRead:8,cacheWrite:0});
});
test('기존 합계 보존, GPT 캐시 중복 제외, Claude 생성 분리',()=>{
 const stats={day:new Date().toDateString(),agents:{kongi:{calls:1,input:100,unknown:0,output:4}}};
 record(stats,'kongi','gpt',{input_tokens:40,cached_input_tokens:30,output_tokens:2});
 record(stats,'kongi','sonnet',{input_tokens:5,cache_creation_input_tokens:8,cache_read_input_tokens:10,output_tokens:1});
 assert.deepEqual(stats.agents.kongi,{calls:3,input:163,freshInput:15,cacheRead:40,cacheWrite:8,unknown:0,output:7,model:'sonnet'});
});
test('프로젝트 경로 기억은 변경 파일을 우선하고 삭제 파일과 숨김 경로를 제외',()=>{
 const {refresh,hint}=require('./project-map');
 const project={},dir=__dirname;
 const snapshot=names=>new Map(names.map(n=>[path.join(dir,n),1]));
 const before=snapshot(['server.js','.private/a.js','dist/main.js']);
 const after=snapshot(['server.js','.private/a.js','dist/main.js','src/header.css']);
 refresh(project,dir,after,before);
 assert.deepEqual(project.fileMap.recent,['src/header.css']);
 assert.match(hint(project.fileMap,'kongi',''),/\["src\/header.css"/);
 assert.doesNotMatch(JSON.stringify(project),/private|dist|agent-villiage/);
 refresh(project,dir,before);
 assert.doesNotMatch(JSON.stringify(project),/header/);
});
test('공동 문서에서 담당별 발췌, 원문 경로와 검수 자료 유지',()=>{
 const {handoff}=require('./workflow');
 const long='a'.repeat(900)+'세부 명세'+'b'.repeat(900);
 const cp={criteria:['필수 항목'],folder:'folder',notes:{DESIGN:long,RESEARCH:'자료'}};
 const backend=handoff(cp,'bamsongi');
 assert.match(backend,/필수 항목/);
 assert.match(backend,/DESIGN.md/);
 assert.doesNotMatch(backend,/세부 명세/);
 for(const id of ['kongi','iseul','seori'])assert.ok(handoff(cp,id).includes(long));
});
test('담당자에게만 결정 요약을 전달하고 원문 필요 시 기존 요청 유지',async()=>{
 for(const decisions of ['기존 색 유지',undefined]){
   const currentRequest='현재 요청: 버튼 변경\n첨부: logo.svg';
   const request='이전 대화 '+ '이력'.repeat(200)+currentRequest;
   const prompts={};
   await coordinate({request,checkpoint:{currentRequest},workflow:{text:'버튼 변경'},changes:()=>['a.css'],progress:()=>{},
     execute:async(key,stage,prompt)=>{
       prompts[key]=prompt;
       if(key==='dotori')return JSON.stringify({mode:'build',plan:'단일 목표',decisions,criteria:['버튼'],jobs:[{agent:'kongi',task:'구현'}]});
       if(key==='seori')return JSON.stringify({verdict:'PASS',report:'확인',scores:[30,20,5],checks:[{ok:true,evidence:'파일'},{ok:true,evidence:'내용'}]});
       return '완료';
     }});
   assert.ok(prompts.seori.includes(request));
   assert.ok(prompts.kongi.includes(currentRequest));
   assert.equal(prompts.kongi.includes(request),!decisions);
   if(decisions)assert.ok(prompts.kongi.includes(decisions));
   assert.equal(prompts.kongi.split('단일 목표').length,2);
 }
});
test('실패한 수정부터 재개하며 기획과 완료된 구현은 재호출하지 않음',async()=>{
 const calls=[],checkpoint={};
 let failed=false;
 const options={request:'제작',checkpoint,changes:()=>['a.js'],progress:()=>{},execute:async(key,stage)=>{
   calls.push(key);
   if(key==='dotori')return JSON.stringify({mode:'build',plan:'기능',jobs:[{agent:'bamsongi',task:'제작'}]});
   if(key==='seori')return JSON.stringify({verdict:failed?'PASS':'FIX',report:'검사',owner:'bamsongi'});
   if(stage==='수정 중'&&!failed){failed=true;throw Error('중단');}
   return '구현';
 }};
 await assert.rejects(coordinate(options),/중단/);
 assert.deepEqual(calls.splice(0),['dotori','bamsongi','seori','bamsongi']);
 await coordinate({...options,checkpoint:JSON.parse(JSON.stringify(checkpoint))});
 assert.deepEqual(calls,['bamsongi','seori']);
});
test('절약 모드는 FIX 재시도 없이 오류',async()=>{
 const calls=[];
 await assert.rejects(coordinate({request:'과제',quick:route('버튼 색상 변경'),maxFix:0,changes:()=>['a.css'],progress:()=>{},
 execute:async key=>{calls.push(key);return key==='seori'?'{"verdict":"FIX","owner":"kongi","report":"결함"}':'작업';}}),/검증 미통과/);
 assert.deepEqual(calls,['kongi','seori']);
});
for(const mode of ['balanced','quality'])test(mode+' 실제 파일 변경 흐름 및 검수 분기',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'forest-test-')),file=path.join(dir,'a.css');
 fs.writeFileSync(file,'.x{color:red}');
 t.after(()=>{fs.unlinkSync(file);fs.rmdirSync(dir);});
 const map=fn=>Object.fromEntries(ids.map(k=>[k,fn(k)]));
 const noop=()=>{},calls=[],messages=[];
 const task={id:'t1',text:'버튼 색상 변경',agent:'dotori',startedAt:Date.now()};
 await runTeam(task,{agents:map(id=>({id,name:id})),runtime:map(()=>({})),agentDir:()=>dir,buildPrompt:()=>task.text,
 scanFiles:()=>new Map([[file,fs.readFileSync(file,'utf8')]]),addMessage:(id,msg)=>{messages.push(msg);return {id:'a'};},
 setStatus:noop,changedTask:noop,pushTask:noop,newTaskId:()=>String(calls.length),broadcast:noop,fileUrl:()=>'',kindOf:()=>'file',
 short:s=>s,sendPhone:noop,track:noop,prefs:{mode,models:{},review:'static'},agentState:{messages:[]},checkpoint:{},saveState:noop,clearCheckpoint:noop,
 invoke:async opts=>{
   calls.push(opts.model);
   opts.onUsage({input_tokens:12,output_tokens:2});
   if(opts.agent==='kongi'){fs.writeFileSync(file,'.x{color:blue}');return '수정';}
   assert.ok(opts.staticReview&&opts.readOnly);
   assert.match(opts.prompt,/-\.x\{color:red\}/);
   return '{"verdict":"PASS","report":"확인"}';
 }});
 assert.equal(task.status,'done',JSON.stringify(messages));
 assert.deepEqual(calls,mode==='balanced'?['sonnet']:['sonnet','gpt']);
 assert.equal(task.tokens.input,12*calls.length);
});
test('수동 요약은 Haiku만 호출하고 다음 요청에 요약과 최근 3쌍을 전달',async()=>{
 const noop=()=>{},agentState={messages:Array.from({length:10},(_,i)=>({id:String(i+1),role:i%2?'assistant':'user',ts:i,text:'msg'+i}))};
 const calls=[];
 const ctx={agents:{bori:{name:'보리',desc:'튜터'}},runtime:{bori:{}},agentDir:()=>__dirname,buildPrompt:t=>t.text,
 scanFiles:()=>new Map(),addMessage:(id,msg)=>agentState.messages.push(msg),setStatus:noop,changedTask:noop,
 broadcast:noop,short:s=>s,sendPhone:noop,prefs:{mode:'balanced',models:{bori:'sonnet'},review:'static'},
 agentState,checkpoint:{},saveState:noop,clearCheckpoint:noop,
 invoke:async opts=>{calls.push(opts);return opts.summary?'핵심 기억':'답변';}};
 for(const compact of [true,false]){
   const task={agent:'bori',id:String(calls.length),text:compact?'요약':'질문',compact,startedAt:Date.now()};
   agentState.messages.push({id:'20',ts:20,role:'user',text:task.text,delegated:compact});
   await runTeam(task,ctx);
   assert.equal(task.status,'done');
 }
 assert.deepEqual(calls.map(c=>c.model),['haiku','sonnet']);
 assert.match(calls[1].prompt,/핵심 기억/);
 assert.match(calls[1].prompt,/msg4/);
 assert.doesNotMatch(calls[1].prompt,/msg3/);
});
