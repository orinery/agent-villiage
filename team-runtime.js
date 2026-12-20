'use strict';
const {coordinate,invoke,sources,gitReview} = require('./team');
const fs = require('fs');
const path = require('path');

module.exports = async function runTeam(task,ctx) {
  const {agents,runtime,agentDir,buildPrompt,scanFiles,addMessage,setStatus,changedTask,pushTask,
    newTaskId,broadcast,fileUrl,kindOf,short,config,claude,env,sendPhone,context} = ctx;
  const id = task.agent, root = runtime[id], dir = agentDir(id);
  const name = key=>agents[key].name;
  const say = (key,text,role='assistant')=>addMessage(key,{role,text});
  function begin(t,label) {
    Object.assign(runtime[t.agent],{busy:true,taskId:t.id,stopped:false,task:short(t.text,60),startedAt:t.startedAt});
    setStatus(t.agent,label);
  }
  function finish(t,result,error) {
    const secs = Math.round((Date.now()-t.startedAt)/1000);
    Object.assign(t,{finishedAt:Date.now(),secs,status:root.stopped?'stopped':error?'error':'done',
      seen:!!root.stopped,summary:short(result,140),note:short(error,180)});
    changedTask(t);
    Object.assign(runtime[t.agent],{busy:false,child:null,taskId:null,task:'',startedAt:null});
    setStatus(t.agent,'대기 중');
    broadcast('done',{agent:t.agent,task:t.id,ok:!error,stopped:root.stopped,secs,image:t.image||null});
  }
  begin(task,'업무 준비 중');
  let before, result='', error='';
  const changes = ()=>{
    const after=scanFiles(dir);
    return [...new Set([...before.keys(),...after.keys()])].filter(p=>before.get(p)!==after.get(p)).map(p=>path.relative(dir,p));
  };
  async function execute(key,stage,prompt,readOnly) {
    const sub = key!==id;
    const label = name(key)+' · '+stage;
    setStatus(id,label);
    let t,answer='',failure='';
    if (sub) {
      say(id,label,'step');
      t={id:newTaskId(),parentId:task.id,agent:key,text:'도토리 배정 · '+stage+' · '+short(task.text,120),
        from:task.from,status:'running',createdAt:Date.now(),startedAt:Date.now(),seen:false};
      t.msgId=addMessage(key,{role:'user',text:t.text,taskId:t.id}).id;
      pushTask(t);
      begin(t,stage);
    }
    try {
      if(key==='seori') {
        const named=[...before.keys()].map(p=>path.relative(dir,p)).filter(p=>task.text.includes(p));
        const changed=changes();
        prompt+=sources(dir,[...new Set([...changed,...named])]);
        if(!changed.length && !named.length) prompt+=gitReview(dir);
      }
      answer=await invoke({agent:key,dir,readOnly,config,claude,env,
        prompt:`너는 ${name(key)}. ${agents[key].desc} 한국어로 응답해. ${readOnly?'파일을 변경하지 마.':'결과물은 현재 작업 폴더에 저장해.'}\n${prompt}`,
        onChild:child=>{root.child=runtime[key].child=child;}});
      if (root.stopped) throw Error('중지됨');
      if(sub) say(key,answer);
      return answer;
    } catch(e) {
      failure=root.stopped?'작업을 멈췄어요.':label+' 실패 · '+e.message;
      if(sub) say(key,failure,'error');
      throw Error(failure);
    } finally {
      root.child=null;
      if(sub) finish(t,answer,failure);
    }
  }
  try {
    before=scanFiles(dir);
    const request='공통 프로젝트 루트: '+dir+'\n현재 폴더가 작업 대상이다. 상위 폴더나 다른 직원의 작업 기록을 탐색하지 마.'+
      '\n프로젝트 파일 예시: '+JSON.stringify([...before.keys()].slice(0,80).map(p=>path.relative(dir,p)))+
      '\n이전 대화(참고용): '+context+'\n현재 요청: '+buildPrompt(task);
    if(id==='dotori') {
      const roster=Object.values(agents).map(a=>a.id+' '+a.role).join(', ');
      result=await coordinate({request,roster,execute,changes,progress:(plan,jobs)=>{
        say(id,[plan,...jobs.map(j=>name(j.agent)+' · '+j.task)].join('\n'));
      }});
      for(const key of Object.keys(agents)) result=result.replaceAll('\n'+key+' ','\n'+name(key)+' · ');
    } else result=await execute(id,id==='seori'?'GPT 검토 중':'GPT 디자인 중',request,id==='seori');
    say(id,result.trim());
  } catch(e) {
    error=root.stopped?'작업을 멈췄어요.':e.message;
    say(id,error,'error');
  } finally {
    if(before) {
      const files=changes().map(p=>path.join(dir,p)).filter(p=>fs.existsSync(p));
      for(const kind of ['image','video','file']) {
        const items=files.filter(p=>kindOf(p)===kind).slice(0,20).map(p=>({name:path.relative(dir,p),url:fileUrl(id,p)}));
        if(items.length) addMessage(id,{role:kind+'s',files:items});
        if(kind==='image') Object.assign(task,{images:items.length,image:items[0]?.url});
      }
    }
    finish(task,result,error);
    if(!root.stopped) sendPhone(name(id)+(error?' · 작업 중단':' · 작업 완료'),task.secs+'초',[error?'warning':'white_check_mark']);
  }
};
