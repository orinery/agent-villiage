'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {coordinate}=require('./team');
const {assess,prepare}=require('./workflow');
const runTeam=require('./team-runtime');
const {ids}=require('./efficiency');
const text='패션 쇼핑몰 만들어줘';
const plan=()=>({mode:'build',visual:true,plan:'의류만',criteria:['문구 제외'],
  jobs:[{agent:'kongi',task:'화면 구현'},{agent:'bamsongi',task:'상품 데이터'}]});
test('팀 전체 · 원문과 디자인 인계, 화면 검수, 만점이어도 범위 위반 시 수정 후 재촬영, 교훈 저장',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'forest-flow-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const map=fn=>Object.fromEntries(ids.map(k=>[k,fn(k)]));
  const teamState=map(()=>({messages:[]}));
  const noop=()=>{},calls=[],file=path.join(dir,'index.html');
  let reviews=0,shots=0;
  const ctx={agents:map(id=>({id,name:id})),runtime:map(()=>({})),teamState,agentState:teamState.dotori,
    agentDir:()=>dir,buildPrompt:t=>t.text,scanFiles:()=>fs.existsSync(file)?new Map([[file,fs.readFileSync(file,'utf8')]]):new Map(),
    addMessage:()=>({id:'1'}),setStatus:noop,changedTask:noop,pushTask:noop,newTaskId:()=>String(calls.length),
    broadcast:noop,fileUrl:()=>'',kindOf:()=>'file',short:s=>s,sendPhone:noop,
    prefs:{mode:'quality',models:{},review:'auto'},checkpoint:{},saveState:noop,clearCheckpoint:noop,
    capture:async()=>{shots++;return {images:['a','b','c','d'],report:'4종'};},
    invoke:async({agent,prompt,images,readOnly})=>{
      calls.push(agent);
      assert.match(prompt,/패션 쇼핑몰/);
      assert.match(prompt,/미니멀/);
      if(agent==='dotori')return JSON.stringify(plan());
      if(agent==='danpung'){
        assert.ok(readOnly);
        assert.ok(prompt.includes(require('./roles').danpung));
        assert.ok(!prompt.includes(require('./roles').ideaPartner));
        return '참고 브랜드';
      }
      if(agent==='iseul'){
        assert.ok(readOnly);
        if(images.length){assert.equal(images.length,4);return '{"verdict":"PASS","report":"화면 정상"}';}
        assert.match(prompt,/참고 브랜드/);
        return '화보형 그리드';
      }
      assert.match(prompt,/화보형 그리드/);
      if(agent==='seori'){
        reviews++;
        return JSON.stringify({verdict:'PASS',owner:'bamsongi',report:'범위 확인',scores:[30,25,20,10,10,5],
          checks:[{ok:true,evidence:'화면'},{ok:reviews===2,evidence:reviews===1?'문구 발견':'의류만 존재'}]});
      }
      fs.writeFileSync(file,reviews?'의류':'문구');
      return '작업';
    }};
  const run=async text=>{
    const task={id:'t',agent:'dotori',text,startedAt:Date.now()};
    await runTeam(task,ctx);
    assert.equal(task.status,'done',task.note);
  };
  await run('선호 저장: 미니멀');
  await run(text);
  assert.equal(shots,2);
  assert.deepEqual(calls,['dotori','danpung','iseul','kongi','bamsongi','iseul','seori','bamsongi','iseul','seori']);
  const read=name=>fs.readFileSync(path.join(dir,'.village',ctx.checkpoint.folder,name+'.md'),'utf8');
  assert.match(read('PROJECT'),/패션 쇼핑몰/);
  assert.match(read('REVIEW'),/FIX[\s\S]+PASS/);
  assert.match(read('TASKS'),/\[x\]/);
  assert.match(read('DESIGN'),/화보형/);
  assert.match(read('RESEARCH'),/브랜드/);
  assert.match(teamState.bamsongi.practice.lessons[0],/문구 발견/);
  await run('직무 기억 초기화');
  assert.equal(teamState.dotori.practice,undefined);
});
test('근거 누락 거부, 89점과 디자인 결함은 반려',()=>{
  const cp={criteria:['범위'],visual:true,plan:plan()};
  assert.throws(()=>assess(cp,{verdict:'PASS'}),/근거/);
  const v={verdict:'PASS',checks:[{ok:true,evidence:'확인'}],scores:[30,14,20,10,10,5],report:'검수'};
  assess(cp,v);
  assert.equal(v.verdict,'FIX');
  cp.audit={verdict:'FIX',report:'버튼 잘림'};
  const next={...v,verdict:'PASS',owner:'',scores:[30,25,20,10,10,5]};
  assess(cp,next);
  assert.equal(next.verdict,'FIX');
  assert.equal(next.owner,'kongi');
});
test('시안·절약·백엔드에서 불필요한 단계 생략',()=>{
  for(const options of [{draft:true},{tier:'economy'},{visual:false}]){
    const p=plan(),cp={};
    if(options.visual===false)p.visual=false;
    prepare(p,cp,{text,...options});
    assert.equal(p.jobs.length,2);
    if(options.draft)assert.equal(cp.criteria,undefined);
  }
});
test('제작 변경이 없으면 통과하지 않음',async()=>{
  await assert.rejects(coordinate({workflow:{text,tier:'economy'},request:text,progress:()=>{},changes:()=>[],
    execute:async key=>key==='dotori'?JSON.stringify(plan()):'완료'}),/파일 변경/);
});
test('균형 자동 검수는 브라우저 없이 시안을 코드와 대조',async()=>{
  const calls=[];
  await coordinate({workflow:{text,tier:'balanced'},request:text,reviewMode:'auto',
    progress:()=>{},changes:()=>['index.html'],execute:async(key,stage,prompt,readOnly)=>{
      calls.push(stage);
      if(key==='dotori')return JSON.stringify(plan());
      if(stage==='시안 대조'){
        assert.ok(readOnly);
        assert.match(prompt,/렌더링, 테스트, 빌드 금지/);
        return '{"verdict":"PASS","report":"CSS 대조"}';
      }
      if(key==='seori'){
        assert.match(prompt,/CSS 대조/);
        return JSON.stringify({verdict:'PASS',report:'확인',scores:[30,25,20,10,10,5],
          checks:[{ok:true,evidence:'의류'},{ok:true,evidence:'문구 없음'}]});
      }
      return '명세';
    }});
  assert.ok(calls.includes('시안 대조'));
  assert.ok(!calls.includes('화면 검수'));
});
