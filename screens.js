'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright-core');
const sizes=[[1440,900],[1280,800],[768,1024],[390,844]];
async function capture(dir,folder,url=process.env.FOREST_PREVIEW_URL){
  const target=new URL(url||'http://127.0.0.1/');
  if(target.protocol!=='http:'||!['127.0.0.1','localhost'].includes(target.hostname)||target.username||target.password)
    throw Error('로컬 HTTP 미리보기 주소만 허용해요.');
  const root=['','public','dist'].map(d=>path.join(dir,d)).find(d=>fs.existsSync(path.join(d,'index.html')));
  if(!url&&!root)throw Error('index.html을 찾을 수 없어요. FOREST_PREVIEW_URL을 설정해 주세요.');
  const browser=await chromium.launch({channel:process.env.FOREST_BROWSER||'msedge',headless:true});
  const images=[],reports=[];
  try{
    const context=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce'});
    await context.route('**/*',async route=>{
      const req=route.request(),u=new URL(req.url());
      if(u.origin!==target.origin||req.method()!=='GET')return route.abort();
      if(url)return route.continue();
      try{
        const file=fs.realpathSync(path.join(root,decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname)));
        const rel=path.relative(root,file);
        if(path.isAbsolute(rel)||rel.startsWith('..')||rel.split(path.sep).some(s=>s.startsWith('.'))||
          !/\.(html|css|m?js|jpe?g|webp|gif|svg|png|woff2?|ttf|avif|ico|json)$/i.test(file))return route.abort();
        await route.fulfill({path:file});
      }catch{await route.abort();}
    });
    const page=await context.newPage();
    const errors=new Set();
    page.on('pageerror',e=>errors.add(e.message.slice(0,150)));
    page.on('requestfailed',r=>errors.add('로드 실패 '+new URL(r.url()).pathname.slice(0,100)));
    page.on('response',r=>{if(r.status()>=400)errors.add('HTTP '+r.status());});
    for(const [width,height] of sizes){
      await page.setViewportSize({width,height});
      const response=await page.goto(target.href,{timeout:15000});
      if(!response?.ok())throw Error('미리보기 응답 오류');
      await page.evaluate(()=>document.fonts.ready);
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
      const file=path.join(folder,width+'x'+height+'.png');
      fs.writeFileSync(file,await page.screenshot({animations:'disabled',timeout:10000}),{flag:'wx'});
      images.push(file);
      reports.push(width+'×'+height+' 가로 초과 '+overflow+'px');
    }
    return {images,report:[...reports,...Array.from(errors).slice(0,8)].join('\n')};
  }finally{await browser.close();}
}
module.exports={capture};
