'use strict';
const {addresses,pairing,notification}=require('./mobile');
const test=require('node:test');
const assert=require('node:assert/strict');
test('외부 접속은 Tailscale 전용 주소만 사용하며 미연결 시 다른 주소로 전환하지 않음',()=>{
 const list={WiFi:[{address:'192.168.1.2'}],Hamachi:[{address:'100.70.0.1'}],VPN:[{address:'100.100.0.2'}]};
 assert.deepEqual(addresses('tailscale',list),[]);
 list.Tailscale=[{address:'100.128.1.2'},{address:'100.64.1.3'},{address:'::1'}];
 assert.deepEqual(addresses('tailscale',list),[{name:'Tailscale',address:'100.64.1.3'}]);
 assert.deepEqual(addresses('lan',list),[{name:'WiFi',address:'192.168.1.2'}]);
});
test('QR 만료, 재발급, 일회성',t=>{
 const p=pairing();
 const code=p.issue();
 assert.equal(p.consume('wrong'),false);
 assert.equal(p.consume(code),true);
 assert.equal(p.consume(code),false);
 const other=p.issue();
 p.reset();
 assert.equal(p.consume(other),false);
 const now=Date.now(),expiring=p.issue();
 t.mock.method(Date,'now',()=>now+301000);
 assert.equal(p.consume(expiring),false);
});
test('알림에 작업 내용이나 접속 주소 미포함',()=>{
 assert.deepEqual(notification('도토리',false,42),{title:'도토리 · 완료',message:'42초'});
 assert.deepEqual(notification('서리',true,3),{title:'서리 · 실패',message:'3초'});
});
