const test=require('node:test'),assert=require('node:assert/strict'),{chromium,webkit,devices}=require('playwright'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../docs'),endpoint='https://badran-cloud.kulaib-office-giza.workers.dev';
async function serve(config=''){
 const server=http.createServer((req,res)=>{
  const name=req.url.split('?')[0]==='/'?'index.html':req.url.split('?')[0];
  if(name==='/config.js'){res.setHeader('Content-Type','application/javascript');return res.end('window.BADRAN_API='+JSON.stringify(config))}
  const file=path.join(root,name);
  try{res.setHeader('Content-Type',({'.html':'text/html','.css':'text/css','.js':'application/javascript','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'})[path.extname(file)]||'application/octet-stream');res.end(fs.readFileSync(file))}catch{res.statusCode=404;res.end()}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));return {url:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(r=>server.close(r))};
}
async function launch(){return chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:['--no-sandbox']})}
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,ms=12000){const end=Date.now()+ms;do{if(await fn())return;await delay(80)}while(Date.now()<end);throw Error('condition not met')}
async function mock(context){
 const memberId='a'.repeat(64),orgId='b'.repeat(64),adminToken='c'.repeat(64),memberToken='d'.repeat(64),uploadId='e'.repeat(64),member={id:memberId,name:'عضو الاختبار',org:orgId,organization:'المكتب',active:1,quotaBytes:null,allowed_paths:'[]'};
 let offset=0,chunks=[],lost=false,completed=false,postCount=0,policy=null,revoked=false,disabled=false;
 const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,PUT,PATCH,DELETE,OPTIONS','Access-Control-Allow-Headers':'Authorization,Content-Type,Content-Range'};
 await context.route(endpoint+'/**',async route=>{
  const r=route.request(),u=new URL(r.url()),m=r.method(),p=u.pathname;
  const out=(data,status=200)=>route.fulfill({status,headers:{...cors,'Content-Type':'application/json'},body:JSON.stringify(data)});
  if(m==='OPTIONS')return route.fulfill({status:204,headers:cors});
  if(p==='/api/login'){const b=r.postDataJSON();const a=b.code==='ADMIN_CODE_12345678901234567890';if(!a&&disabled)return out({error:'الحساب متوقف'},401);return out({token:a?adminToken:memberToken,role:a?'admin':'member',persistent:!a})}
  const a=r.headers().authorization==='Bearer '+adminToken;
  if(!a&&r.headers().authorization!=='Bearer '+memberToken)return out({error:'غير مصرح'},401);
  if(!a&&disabled)return out({error:'الحساب متوقف'},401);
  if(p==='/api/me')return out({user:{role:a?'admin':'member',id:a?'admin':memberId,name:a?'Abdo Badran':member.name,org:orgId,...(a?{}:{jobTitle:'المصور الإعلامي',teamRole:'توثيق'})},orgs:[{id:orgId,name:'المكتب'}],features:{memberProfiles:true},driveConnected:true,policy:{quotaBytes:null,allowedPaths:[]}});
  if(p==='/api/logout')return out({ok:true});
  if(p==='/api/folders')return out(m==='GET'?{paths:['فعاليات'],allowedPaths:[]}:{path:'فعاليات'});
  if(p==='/api/uploads'&&m==='POST'){
   postCount++;const b=r.postDataJSON();assert.match(b.fingerprint,/^[a-f0-9]{64}$/);assert.match(b.requestKey,/^[a-f0-9]{64}$/);
   if(completed)return out({duplicate:true,status:'duplicate',offset:b.size});
   return out({id:uploadId,offset:0,status:'uploading',chunkSize:4194304},201)
  }
  if(p==='/api/uploads/'+uploadId+'/status')return out({id:uploadId,offset,status:completed?'complete':'uploading'});
  if(p==='/api/uploads/'+uploadId+'/chunk'){
   const h=r.headers()['content-range'];chunks.push(h);const [,end]=h.match(/bytes \d+-(\d+)/);offset=Number(end)+1;
   if(!lost){lost=true;return route.abort('failed')}
   completed=true;return out({id:uploadId,offset,status:'complete'});
  }
  if(p==='/api/uploads'&&m==='GET')return out({uploads:completed?[{id:uploadId,name:'test.bin',folder:'فعاليات',size:4194305,status:'complete',created:Date.now(),...(a?{uploader:member.name,organization:'المكتب',driveId:'drive-id'}:{})}]:[],nextOffset:null});
  if(!a)return out({error:'غير مصرح'},403);
  if(p==='/api/admin/members'&&m==='GET')return out({members:[member]});
  if(p==='/api/admin/members/'+memberId+'/profile'){Object.assign(member,r.postDataJSON());return out({ok:true})}
  if(p==='/api/admin/members/'+memberId+'/policy'){policy=r.postDataJSON();member.quotaBytes=policy.quotaBytes;member.allowed_paths=JSON.stringify(policy.allowedPaths);return out(policy)}
  if(p==='/api/admin/members/'+memberId&&m==='PATCH'){disabled=!r.postDataJSON().active;member.active=disabled?0:1;return out({ok:true})}
  if(p==='/api/admin/devices'&&m==='GET')return out({devices:revoked?[]:[{id:'f'.repeat(64),member:memberId,label:'Android · Chrome',name:member.name,role:'member',created:Date.now(),lastSeen:Date.now(),current:false}]});
  if(p.startsWith('/api/admin/devices/')&&m==='DELETE'){revoked=true;return out({ok:true})}
  if(p==='/api/admin/stats')return out({total:{files:1,bytes:4194305},pending:{files:0,bytes:0},byMember:[{...member,files:1,bytes:4194305,reservedBytes:4194305}]});
  if(p==='/api/admin/storage')return out({limit:100000000,used:2000000,remaining:98000000,driveUsed:2000000,checkedAt:Date.now()});
  if(p==='/api/admin/notifications')return out({count:completed?1:0,items:completed?[{name:'test.bin',uploader:member.name,folder:'فعاليات',size:4194305,updated:Date.now()}]:[],through:Date.now()});
  if(p==='/api/admin/notifications/read')return out({ok:true});
  if(p==='/api/admin/audit')return out({events:[{actorName:'Abdo Badran',action:'policy_update',target:memberId,detail:'test',created:Date.now()}],nextOffset:null});
  return out({error:'not found'},404)
 });
 return {chunks:()=>chunks,postCount:()=>postCount,policy:()=>policy,revoked:()=>revoked};
}
test('code-only login, installation help and file queue',async()=>{
 const srv=await serve();let browser;
 try{browser=await launch();
 for(const viewport of [{width:390,height:844},{width:1440,height:900}]){
  const page=await browser.newPage({viewport,serviceWorkers:'block'});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(srv.url);assert.equal(await page.locator('#setup').isVisible(),true);assert.equal(await page.locator('#demo').count(),0);assert.equal(await page.locator('#workspace').isVisible(),false);assert.equal(await page.locator('#login-form').isVisible(),true);assert.deepEqual(await page.evaluate(()=>[percent(0,100,false),percent(25,100,false),percent(50,100,false),percent(99,100,false),percent(100,100,false),percent(100,100,true)]),[0,25,50,99,99,100]);
  await page.click('#install');assert.equal(await page.locator('#about-dialog').isVisible(),true);await page.click('#close-about');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.deepEqual(errors,[]);await page.close();
 } }finally{await browser?.close();await srv.close()}
});
test('member persistence, automatic uncertain-chunk recovery and duplicate prevention UI',async()=>{
 const srv=await serve(endpoint);let browser;
 try{browser=await launch();const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),state=await mock(context);let page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(srv.url);await page.fill('#code','MEMBER_CODE_12345678901234567890');await page.click('#login-form button');await page.locator('#workspace').waitFor();assert.equal(await page.locator('#admin-nav').isVisible(),false);assert.match(await page.locator('#role').textContent(),/المصور الإعلامي.*توثيق.*رفع فقط/);assert.equal(await page.locator('#capture').getAttribute('accept'),'image/*');assert.equal(await page.locator('#video-capture').getAttribute('accept'),'video/*');assert.equal(await page.locator('#video-capture').getAttribute('capture'),'environment');assert.equal(await page.locator('#camera').isVisible(),true);assert.equal(await page.locator('#video-camera').isVisible(),true);
 assert.equal(await page.evaluate(()=>!!localStorage.getItem('bc-member-token-v2')),true);
 await page.close();page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(srv.url);await page.locator('#workspace').waitFor();assert.match(await page.locator('#role').textContent(),/رفع فقط/);
 await page.fill('#folder','فعاليات');await page.locator('#files').setInputFiles({name:'test.bin',mimeType:'application/octet-stream',buffer:Buffer.alloc(4194305,65)});assert.match(await page.locator('.file-row').first().textContent(),/0%/);assert.equal(await page.locator('#stat-percent').textContent(),'0%');await page.click('#start');
 await until(async()=>/مكتمل/.test(await page.locator('.file-row').first().textContent()),20000);assert.match(await page.locator('.file-row').first().textContent(),/100%/);assert.equal(await page.locator('#stat-percent').textContent(),'100%');assert.equal(await page.locator('#stat-progress').evaluate(e=>e.value),100);
 assert.deepEqual(state.chunks(),['bytes 0-4194303/4194305','bytes 4194304-4194304/4194305']);
 await page.locator('#files').setInputFiles({name:'duplicate.bin',mimeType:'application/octet-stream',buffer:Buffer.alloc(4194305,65)});await page.click('#start');await until(async()=>/مكرر/.test(await page.locator('.file-row').last().textContent()));
 assert.equal(state.postCount(),2);
 await page.click('[data-page="history"]');await page.locator('#history .record').waitFor();for(const width of [320,360,390]){await page.setViewportSize({width,height:844});assert.equal(await page.evaluate(()=>[...document.querySelectorAll('#history-filter input,#history-filter select,#history-filter button,header button')].filter(e=>e.getClientRects().length).every(e=>{const r=e.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1})),true)}assert.equal(await page.locator('#history .danger').count(),0);assert.equal(await page.locator('#history a').count(),0);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.deepEqual(errors,[]);
 await page.click('#logout');await page.locator('#login').waitFor();assert.equal(await page.evaluate(()=>localStorage.getItem('bc-member-token-v2')),null);
 await context.close();
 }finally{await browser?.close();await srv.close()}
});
test('admin policy, device revocation, reports, storage, audit and mobile layout',async()=>{
 const srv=await serve(endpoint);let browser;
 try{browser=await launch();const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',acceptDownloads:true}),state=await mock(context),page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.goto(srv.url);await page.fill('#code','ADMIN_CODE_12345678901234567890');await page.click('#login-form button');await page.locator('#workspace').waitFor();assert.equal(await page.evaluate(()=>localStorage.getItem('bc-member-token-v2')),null);
 await page.click('#admin-nav');await page.getByRole('button',{name:'تعديل الدور والمسمى'}).click();await page.fill('#profile-title','المصور');await page.fill('#profile-team-role','توثيق');await page.click('#profile-form button[type="submit"]');await page.getByText('المصور · توثيق',{exact:true}).waitFor();await page.getByRole('button',{name:'الصلاحيات والمساحة'}).click();await page.fill('#policy-quota','25');await page.fill('#policy-paths','فعاليات / صور');await page.click('#policy-form button[type="submit"]');await until(()=>state.policy()!==null);assert.deepEqual(state.policy(),{quotaBytes:25*1048576,allowedPaths:['فعاليات / صور']});
 await page.click('#devices-nav');await page.getByRole('button',{name:'إيقاف الجهاز',exact:true}).click();await until(()=>state.revoked());
 await page.click('#stats-nav');await page.locator('#stats-members table').waitFor();await page.click('#refresh-storage');await page.locator('#storage-info progress').waitFor();
 const download=page.waitForEvent('download');await page.click('#export-stats');assert.match((await download).suggestedFilename(),/\.xlsx$/);
 await page.click('#audit-nav');await page.locator('#audit-list .record').waitFor();assert.match(await page.locator('#audit-list').textContent(),/تحديث صلاحيات العضو/);
 await page.click('[data-page="history"]');await page.fill('#search','test');await page.click('#history-filter .primary');await until(async()=>/لا توجد ملفات مطابقة/.test(await page.locator('#history').textContent()));
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.deepEqual(errors,[]);
 await context.close();
 }finally{await browser?.close();await srv.close()}
});
test('V3 queue survives reload and resumes from acknowledged chunk, theme and device layout',async()=>{
 const srv=await serve(endpoint);let browser;
 try{browser=await launch();const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),state=await mock(context);let page=await context.newPage();
 await page.goto(srv.url);await page.fill('#code','MEMBER_CODE_12345678901234567890');await page.click('#login-form button');await page.locator('#workspace').waitFor();
 await page.click('#theme-toggle');assert.equal(await page.locator('html').getAttribute('data-theme'),'light');await page.click('#theme-toggle');assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
 await page.fill('#folder','فعاليات');await page.locator('#files').setInputFiles({name:'persistent.bin',mimeType:'application/octet-stream',buffer:Buffer.alloc(4194305,67)});
 await page.click('#start');await until(()=>state.chunks().length>=1);
 await page.close();page=await context.newPage();await page.goto(srv.url);await page.locator('#workspace').waitFor();
 await until(async()=>/مكتمل/.test(await page.locator('.file-row').first().textContent()),25000);
 assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 assert.equal(state.postCount(),1);assert.deepEqual(state.chunks(),['bytes 0-4194303/4194305','bytes 4194304-4194304/4194305']);await context.close();
 }finally{await browser?.close();await srv.close()}
});

test('iPhone WebKit responsive layout, Cairo, reduced motion and login',async()=>{
 const srv=await serve(endpoint);let browser;
 try{browser=await webkit.launch();const context=await browser.newContext({...devices['iPhone 13'],reducedMotion:'reduce',serviceWorkers:'block'});await mock(context);const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(srv.url);await page.fill('#code','MEMBER_CODE_12345678901234567890');await page.click('#login-form button');await page.locator('#workspace').waitFor();
 await page.evaluate(()=>document.fonts.ready.then(()=>true));assert.equal(await page.evaluate(()=>document.fonts.check('16px Cairo')),true);
 assert.match(await page.locator('#device-status').textContent(),/iPhone/);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await page.click('#theme-toggle');assert.equal(await page.locator('html').getAttribute('data-theme'),'light');assert.deepEqual(errors,[]);await context.close();
 }finally{await browser?.close();await srv.close()}
});


test('V4 Google entry, event and review navigation, local preview and admin account controls',async()=>{
 const srv=await serve(endpoint);let browser;
 try{browser=await launch();const context=await browser.newContext({viewport:{width:360,height:844},serviceWorkers:'block'});await mock(context);
 const role='admin',events=[],requests=[{id:'3'.repeat(64),name:'New Member',email:'new@example.com'}],calls=[],shares=[];
 await context.route(endpoint+'/api/v4/**',async route=>{const r=route.request(),p=new URL(r.url()).pathname,m=r.method();const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,PUT,DELETE,OPTIONS','Access-Control-Allow-Headers':'Authorization,Content-Type','Content-Type':'application/json'};const out=(d,status=200)=>route.fulfill({status,headers,body:JSON.stringify(d)});if(m==='OPTIONS')return route.fulfill({status:204,headers});calls.push([p,m]);if(p.endsWith('/config'))return out({googleEnabled:true});if(p.endsWith('/me'))return out({role,googleEnabled:true,googleLinked:false});if(p.endsWith('/admin/member-status'))return out({members:[{id:'a'.repeat(64),workRole:'uploader',deleted:null}]});if(p.endsWith('/admin/requests'))return out({requests});if(p.includes('/admin/requests/')&&m==='PUT'){requests.length=0;return out({ok:true})}if(p.endsWith('/team'))return out({members:[{id:'a'.repeat(64),org:'b'.repeat(64),name:'عضو الاختبار'}]});if(p.endsWith('/events')&&m==='POST'){const b=r.postDataJSON();events.push({id:'9'.repeat(64),title:b.title,day:b.day,path:'فعاليات / '+b.day+' - '+b.title,org:b.org,organization:'المكتب',description:b.description});return out({ok:true},201)}if(p.endsWith('/events'))return out({role,events,tasks:[]});if(p.endsWith('/reviews'))return out({role,files:[{id:'8'.repeat(64),name:'photo.jpg',folder:'فعاليات',size:10,org:'b'.repeat(64),created:Date.now(),review:'approved',driveId:'test-drive'}]});if(p.endsWith('/shares')&&m==='POST'){shares.push({id:'5'.repeat(64),name:'photo.jpg',recipientName:'عضو الاختبار',expires:Date.now()+3600000});return out({id:'5'.repeat(64),expires:Date.now()+3600000})}if(p.endsWith('/shares'))return out({shares});if(p.includes('/media/'))return route.fulfill({status:200,headers:{...headers,'Content-Type':'application/octet-stream'},body:Buffer.alloc(10,65)});return out({ok:true})});
 const page=await context.newPage(),errors=[];page.on('pageerror',err=>errors.push(err.message));await page.goto(srv.url);await page.locator('#google-login').waitFor();
 await page.fill('#code','ADMIN_CODE_12345678901234567890');await page.click('#login-form button');await page.locator('#events-nav').waitFor();await page.click('#events-nav');await page.fill('#event-title','فعالية اختبار');await page.fill('#event-day','2026-12-28');await page.fill('#event-description','اختبار');await page.click('#event-form button');await page.getByRole('heading',{name:'فعالية اختبار'}).waitFor();await page.getByRole('button',{name:'رفع مواد الفعالية'}).click();assert.match(await page.locator('#folder').inputValue(),/فعالية اختبار/);
 await page.locator('#files').setInputFiles({name:'photo.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ioAAAAASUVORK5CYII=','base64')});await page.locator('.v4-preview').waitFor();await page.click('#event-name-files');assert.match(await page.locator('.file-row input').inputValue(),/فعالية اختبار-001.png/);
 await page.click('#reviews-nav');await page.getByRole('heading',{name:'photo.jpg'}).waitFor();await page.getByRole('button',{name:'معاينة / تنزيل',exact:true}).click();await page.locator('#media-dialog').waitFor();await page.click('#media-close');await page.getByRole('button',{name:'مشاركة مؤقتة',exact:true}).click();await page.getByRole('button',{name:'إنشاء رابط خاص'}).click();await page.getByRole('heading',{name:'رابط خاص للمستلم'}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'إغلاق',exact:true}).click();await page.fill('#review-search','nothing');assert.match(await page.locator('#review-list').textContent(),/لا توجد/);
 await page.click('#admin-nav');await page.getByText('new@example.com',{exact:true}).waitFor();await page.getByRole('button',{name:'قبول الطلب'}).click();await until(async()=>!(await page.getByText('new@example.com',{exact:true}).count()));await page.getByRole('button',{name:'حذف الحساب',exact:true}).waitFor();await page.getByRole('button',{name:'خروج كل الأجهزة',exact:true}).waitFor();assert.deepEqual(errors,[]);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await context.close();
 }finally{await browser?.close();await srv.close()}
});
