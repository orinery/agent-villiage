'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {coordinate}=require('./team');
const jobs=[{agent:'kongi',task:'화면'},{agent:'bamsongi',task:'기능'}];
function run(reviews,calls,plan={mode:'build',plan:'테스트',jobs},changes=()=>[]) {
 return coordinate({request:'예시',roster:'',changes,progress:()=>{},execute:async(key,stage,prompt,readonly)=>{
   calls.push(key);
   if(key==='dotori'){assert.ok(readonly);return JSON.stringify(plan);}
   if(key==='seori'){
     assert.ok(readonly);
     const verdict=reviews.shift();
     if(!verdict) return '잘못된 출력';
     return JSON.stringify({verdict,owner:'kongi',report:'검토 내용'});
   }
   return '작업 보고';
 }});
}
test('분배, 담당자 수정 및 재검증',async()=>{
 const calls=[];
 assert.match(await run(['FIX','PASS'],calls),/GPT PASS/);
 assert.deepEqual(calls,['dotori','kongi','bamsongi','seori','kongi','seori']);
});
test('통과하지 못하면 중단',async()=>{
 for(const verdicts of [[],['BLOCKED'],['FIX','FIX','FIX']]) await assert.rejects(run(verdicts,[]));
});
test('리뷰만 요청하면 수정하지 않음',async()=>{
 const calls=[];
 await run(['FIX'],calls,{mode:'review',plan:'검토',jobs:[]});
 assert.deepEqual(calls,['dotori','seori']);
});
test('팀장 재귀 배정 금지',async()=>{
 await assert.rejects(run([],[],{mode:'build',plan:'계획',jobs:[{agent:'dotori',task:'재귀'}]}));
});
test('공부는 검토 생략, 변경 감지 시 검토',async()=>{
 const plan={mode:'advice',plan:'설명',jobs:[{agent:'bori',task:'설명'}]};
 const calls=[];
 await run([],calls,plan);
 await run(['PASS'],calls,plan,()=>['x.js']);
 assert.deepEqual(calls,['dotori','bori','dotori','bori','seori']);
});
