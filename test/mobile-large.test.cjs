const test=require('node:test'),assert=require('node:assert/strict'),{chromium,webkit,devices}=require('playwright'),https=require('node:https'),http=require('node:http'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'../docs'),endpoint='https://badran-cloud.kulaib-office-giza.workers.dev',CHUNK=4*1024*1024;
const wait=ms=>new Promise(r=>setTimeout(r,ms));async function until(fn,ms=120000){const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;await wait(100)}throw Error('condition timed out')}
async function serve(){const server=http.createServer((req,res)=>{
 const name=new URL(req.url,'http://localhost').pathname;const file=path.join(root,name==='/'?'index.html':name);
 if(name==='/config.js'){res.setHeader('Content-Type','application/javascript');return res.end('window.BADRAN_API='+JSON.stringify(endpoint))}
 try{res.setHeader('Content-Type',({'.html':'text/html','.js':'application/javascript','.css':'text/css','.woff2':'font/woff2','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'})[path.extname(file)]||'application/octet-stream');res.end(fs.readFileSync(file))}catch{res.statusCode=404;res.end()}
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));return {url:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(r=>server.close(r))}}
function fixture(dir,size){const f=path.join(dir,'large-synthetic.mp4');execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=320x240:rate=15','-t','2','-c:v','mpeg4','-y',f]);const n=fs.statSync(f).size;const fd=fs.openSync(f,'a');try{const header=Buffer.alloc(8);header.writeUInt32BE(size-n);header.write('free',4);fs.writeSync(fd,header);let left=size-n-8;while(left){const b=crypto.randomBytes(Math.min(CHUNK,left));fs.writeSync(fd,b);left-=b.length}}finally{fs.closeSync(fd)}assert.equal(fs.statSync(f).size,size);execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=codec_name','-of','csv=p=0',f]);return f}
async function hashFile(f){const h=crypto.createHash('sha256');for await(const b of fs.createReadStream(f))h.update(b);return h.digest('hex')}
async function mobileTest(engine,device,bytes){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bc-large-'));let browser,server;
 try{
 const f=fixture(dir,bytes),expected=await hashFile(f),token='c'.repeat(64),org='b'.repeat(64),id='e'.repeat(64),member='a'.repeat(64),h=crypto.createHash('sha256');
 let offset=0,posts=0,lost=false,blocked=false,probes=0,parts=0,serverError,origin;
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout',path.join(dir,'key.pem'),'-out',path.join(dir,'cert.pem')],{stdio:'ignore'});
 server=https.createServer({key:fs.readFileSync(path.join(dir,'key.pem')),cert:fs.readFileSync(path.join(dir,'cert.pem'))},async(req,res)=>{
 try{
 const p=new URL(req.url,origin).pathname,m=req.method;
 const out=(data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data))};
 if(p==='/config.js'){res.setHeader('Content-Type','application/javascript');return res.end('window.BADRAN_API='+JSON.stringify(origin))}
 if(!p.startsWith('/api/')){const file=path.join(root,p==='/'?'index.html':p);try{res.setHeader('Content-Type',({'.html':'text/html','.js':'application/javascript','.css':'text/css','.woff2':'font/woff2','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'})[path.extname(file)]||'application/octet-stream');res.end(fs.readFileSync(file))}catch{res.statusCode=404;res.end()}return}
 if(p==='/api/login')return out({token,role:'member',persistent:true});
 assert.equal(req.headers.authorization,'Bearer '+token);
 if(p==='/api/me')return out({user:{role:'member',id:member,org,name:'QA'},orgs:[{id:org,name:'QA'}],driveConnected:true,policy:{quotaBytes:null,allowedPaths:[]}});
 if(p==='/api/folders')return out({paths:[],allowedPaths:[]});
 if(p==='/api/push/subscription')return out({enabled:false});
 if(p==='/api/uploads'&&m==='POST'){posts++;const buffers=[];for await(const b of req)buffers.push(b);const b=JSON.parse(Buffer.concat(buffers));assert.equal(b.size,bytes);assert.equal(b.name,path.basename(f));assert.match(b.fingerprint,/^[a-f0-9]{64}$/);assert.match(b.requestKey,/^[a-f0-9]{64}$/);return out({id,offset,status:'uploading',chunkSize:CHUNK},201)}
 if(p==='/api/uploads/'+id+'/status'){probes++;return out({id,offset,status:offset===bytes?'complete':'uploading'})}
 if(p==='/api/uploads/'+id+'/chunk'){
  if(blocked){req.socket.destroy();return}
  const [start,end,total]=req.headers['content-range'].match(/^bytes (\d+)-(\d+)\/(\d+)$/).slice(1).map(Number);
  assert.equal(start,offset);assert.equal(total,bytes);assert.equal(end,Math.min(offset+CHUNK,bytes)-1);
  const buffers=[];for await(const b of req)buffers.push(b);const payload=Buffer.concat(buffers);assert.equal(payload.length,end-start+1);h.update(payload);offset=end+1;parts++;
  if(parts===8&&!lost){lost=true;blocked=true;req.socket.destroy();return}
  return out({id,offset,status:offset===bytes?'complete':'uploading'});
 }
 return out({error:'not found'},404)
 }catch(e){serverError=e;res.statusCode=500;res.end(JSON.stringify({error:e.message}))}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));origin='https://127.0.0.1:'+server.address().port;
 browser=await engine.launch();const context=await browser.newContext({...device,serviceWorkers:'block',ignoreHTTPSErrors:true});
 // Never contact production. All API and static requests are local HTTPS.
 await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 let page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));const begin=Date.now();
 await page.goto(origin);await page.fill('#code','MEMBER_CODE_12345678901234567890');await page.click('#login-form button');await page.locator('#workspace').waitFor();
 await page.fill('#folder','QA / video');await page.locator('#files').setInputFiles(f);await page.click('#start');await until(()=>{if(serverError)throw serverError;return lost},90000);
 assert.equal(offset,8*CHUNK);await page.close();blocked=false;page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(origin);await page.locator('#workspace').waitFor();
 await until(async()=>{if(serverError)throw serverError;return /مكتمل/.test(await page.locator('.file-row').first().textContent({timeout:5000}).catch(()=>''))},150000);
 assert.equal(offset,bytes);assert.equal(parts,Math.ceil(bytes/CHUNK));assert.equal(posts,1);assert.ok(probes>=1);assert.equal(h.digest('hex'),expected);assert.deepEqual(errors,[]);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 console.log(JSON.stringify({device:device.defaultBrowserType,ua:device.userAgent,bytes,parts,probes,posts,recoveredFrom:8*CHUNK,sha256:expected,elapsedMs:Date.now()-begin}));
 await context.close();
 }finally{await browser?.close();if(server){server.closeAllConnections();await new Promise(r=>server.close(r))}fs.rmSync(dir,{recursive:true,force:true})}
}
test('Android Chromium mobile: 128 MiB MP4, lost acknowledgement and full byte integrity',{timeout:240000},()=>mobileTest(chromium,devices['Pixel 7']||devices['Pixel 5'],128*1024*1024+17));
test('iPhone WebKit mobile: 128 MiB MP4, lost acknowledgement and full byte integrity',{timeout:240000},()=>mobileTest(webkit,devices['iPhone 13'],128*1024*1024+17));
test('PWA push handler: complete/test/failure notification text, privacy and click action',async()=>{
 const handlers={},seen=[],opened=[];const scope='https://example.test/app/';
 const self={registration:{scope,showNotification:async(title,options)=>{seen.push({title,options})}},addEventListener:(name,cb)=>handlers[name]=cb};
 vm.runInNewContext(fs.readFileSync(path.join(root,'sw.js'),'utf8'),{self,importScripts(){},clients:{matchAll:async()=>[],openWindow:async url=>opened.push(url)},URL,console});
 for(const event of ['complete','test','failed','unknown']){
  let done;handlers.push({data:{json:()=>({event,filename:'PRIVATE.mp4'})},waitUntil:p=>done=p});await done;
 }
 assert.equal(seen.length,4);assert.equal(seen[0].title,'BADRAN CLOUD');assert.equal(seen[0].options.body,'تم حفظ ملف في الأرشيف بنجاح.');assert.equal(seen[1].options.body,'تم تفعيل إشعارات BADRAN CLOUD.');assert.equal(seen[2].options.body,'تعذر استكمال رفع ملف. افتح التطبيق للمراجعة.');
 assert.ok(!JSON.stringify(seen).includes('PRIVATE.mp4'));let done;handlers.notificationclick({notification:{close(){}},waitUntil:p=>done=p});await done;assert.deepEqual(opened,[scope]);
});
test('Chromium installs actual service worker and caches offline shell',{timeout:60000},async()=>{
 const srv=await serve();let browser;try{browser=await chromium.launch();const context=await browser.newContext({permissions:['notifications']});await context.route('**/*',route=>new URL(route.request().url()).origin===srv.url?route.continue():route.abort());const page=await context.newPage();await page.goto(srv.url);
 const result=await page.evaluate(async()=>{const r=await navigator.serviceWorker.ready;const c=await caches.keys();return {active:!!r.active,caches:c,permission:Notification.permission}});assert.equal(result.active,true);assert.ok(result.caches.includes('badran-cloud-v4'));assert.equal(result.permission,'granted');await context.close();
 }finally{await browser?.close();await srv.close()}
});
