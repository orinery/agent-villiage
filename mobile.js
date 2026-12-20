'use strict';
const crypto=require('crypto');
const os=require('os');
const net=require('net');

function addresses(mode,interfaces=os.networkInterfaces()){
  const out=[];
  for(const [name,list] of Object.entries(interfaces)){
    for(const {address,internal} of list||[]){
      if(internal||!net.isIPv4(address))continue;
      if(mode==='tailscale'){
        const [first,second]=address.split('.').map(Number);
        if(!/^Tailscale(?:\s|$)/i.test(name)||first!==100||second<64||second>127)continue;
      }else if(mode==='lan'){
        if(!/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address))continue;
        if(/vEthernet|WSL|Docker|VirtualBox|VMware|Hyper-V|Loopback|Tailscale|ZeroTier|WireGuard|Bluetooth|Hamachi/i.test(name))continue;
      }else continue;
      out.push({name,address});
    }
  }
  return out;
}

function pairing(){
  let token,until=0;
  function reset(){token=null;until=0;}
  function issue(){
    if(!token||Date.now()>=until){
      token=crypto.randomBytes(24).toString('base64url');
      until=Date.now()+5*60*1000;
    }
    return token;
  }
  function consume(value){
    if(!token||value!==token||Date.now()>=until)return false;
    reset();return true;
  }
  return {issue,consume,reset};
}
function notification(name,failed,seconds){
  return {title:name+' · '+(failed?'실패':'완료'),message:seconds+'초'};
}
module.exports={addresses,pairing,notification};
