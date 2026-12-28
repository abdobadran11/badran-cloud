/* V3 offline shell and bounded background upload. No private API replies cached. */
importScripts('./queue.v3.js');
const CACHE="badran-cloud-v7",SHELL=["./","./index.html","./style.v3.css?v=4.0.0","./style.v3.css?v=3.1.0","./style.v3.css","./queue.v3.js","./app.v3.js?v=4.0.0","./app.v3.js?v=3.1.0","./app.v3.js?v=3.0.1","./app.v3.js","./xlsx.v2.js","./icon.svg","./icon-192.png","./icon-512.png","./manifest.webmanifest","./fonts/cairo-arabic.woff2","./fonts/cairo-latin.woff2","./fonts/cairo-latin-ext.woff2"];
self.addEventListener("install",e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE&&k.startsWith("badran-cloud-")).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",e=>{const u=new URL(e.request.url);if(e.request.method!=="GET"||u.origin!==self.location.origin||!u.pathname.startsWith(new URL(self.registration.scope).pathname))return;
 if(u.pathname.endsWith('/config.js')){e.respondWith(fetch(e.request,{cache:"no-store"}).catch(()=>new Response('window.BADRAN_API = "https://badran-cloud.kulaib-office-giza.workers.dev";',{headers:{"Content-Type":"application/javascript"}})));return}
 if(e.request.mode==="navigate"){e.respondWith(fetch(e.request).catch(()=>caches.match("./index.html")));return}
 if(SHELL.some(p=>new URL(p,self.registration.scope).pathname===u.pathname))e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request)));
});
const message=body=>self.registration.showNotification("BADRAN CLOUD",{body,icon:"./icon-192.png",badge:"./icon-192.png",tag:"bc-upload",data:{url:self.registration.scope}});
self.addEventListener("push",e=>{let v;try{v=e.data?.json()}catch{}const messages={complete:"تم حفظ ملف في الأرشيف بنجاح.",task:"تم إسناد مهمة جديدة. افتح التطبيق للمراجعة.",test:"تم تفعيل إشعارات BADRAN CLOUD.",failed:"تعذر استكمال رفع ملف. افتح التطبيق للمراجعة."};e.waitUntil(message(messages[v?.event]||"لديك تحديث جديد في الأرشيف."))});
self.addEventListener("notificationclick",e=>{e.notification.close();e.waitUntil(clients.matchAll({type:"window",includeUncontrolled:true}).then(async list=>{for(const c of list)if(c.url.startsWith(self.registration.scope)){await c.focus();return}await clients.openWindow(self.registration.scope)}))});
self.addEventListener("sync",e=>{if(e.tag!=="bc-v3-upload")return;e.waitUntil((async()=>{
 if(!navigator.locks)return;
 let remaining=false;
 for(const scope of await BCQueue.scopes()){
  await BCQueue.lock(scope,async()=>{
   const a=await BCQueue.creds(scope);if(!a||a.api!=="https://badran-cloud.kulaib-office-giza.workers.dev")return;
   const rows=await BCQueue.list(scope);const x=rows.find(v=>v.prepared&&v.started&&!["complete","duplicate","error"].includes(v.status));if(!x)return;
   try{const v=await BCQueue.step(a,x);if(v.status==="duplicate")await message("تم تخطي ملف مكرر.").catch(()=>{})}
   catch(err){if(err.status===401)return;if(err.status&&![408,409,410,429,404].includes(err.status)&&err.status<500){await message("تعذر استكمال رفع ملف. افتح التطبيق للمراجعة.").catch(()=>{});return}remaining=true}
   if((await BCQueue.list(scope)).some(v=>v.prepared&&v.started&&!["complete","duplicate","error"].includes(v.status)))remaining=true;
  });
 }
 if(remaining)throw Error("Pending uploads; retry when OS allows");
})())});

