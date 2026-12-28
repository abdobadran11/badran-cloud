// BADRAN CLOUD: only scoped Drive operations, authenticated by a server-side key.
const api = 'https://www.googleapis.com/drive/v3';
const up = 'https://www.googleapis.com/upload/drive/v3/files';
const max = 2 * 1024 * 1024 * 1024;
function json_(x) { return ContentService.createTextOutput(JSON.stringify(x)).setMimeType(ContentService.MimeType.JSON); }
function equal_(a,b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== 64 || b.length !== 64) return false;
  let v=0; for(let i=0;i<64;i++) v |= a.charCodeAt(i)^b.charCodeAt(i); return v===0;
}
function name_(s,n) {
  if(typeof s !== 'string' || !s.trim() || s.length > n || /[\\/\x00-\x1f\x7f]/.test(s) || s==='.' || s==='..') throw Error('bad name');
  return s;
}
function id_(s) { if(typeof s!=='string'||!/^[A-Za-z0-9_-]{1,150}$/.test(s)) throw Error('bad id'); return s; }
function hex_(s) { if(typeof s!=='string'||!/^[a-f0-9]{64}$/.test(s)) throw Error('bad ref'); return s; }
function google_(url,method,data,headers) {
  const r=UrlFetchApp.fetch(url,{method,headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken(),...(headers||{})},...(data?{contentType:'application/json',payload:JSON.stringify(data)}:{}),muteHttpExceptions:true,followRedirects:false});
  const status=r.getResponseCode();
  if(status<200||status>=300) { if(status===429) throw Error('quota'); throw Error('drive'); }
  return r;
}
function checkConnection() {
  const about=Drive.About.get({fields:'user(emailAddress)'});
  if(!about.user || typeof about.user.emailAddress!=='string') throw Error('owner unavailable');
  return about.user.emailAddress;
}
function doPost(e) {
  try {
    if(!e || !e.postData || typeof e.postData.contents!=='string' || e.postData.contents.length>8192) return json_({ok:false});
    const b=JSON.parse(e.postData.contents);
    if(!equal_(b.key,PropertiesService.getScriptProperties().getProperty('BRIDGE_KEY'))) return json_({ok:false});
    if(b.action==='health') return json_({ok:true,email:checkConnection()});
    // Only the authenticated server can read aggregate quota; no existing files are listed.
    if(b.action==='storage') {
      const about=Drive.About.get({fields:'storageQuota'});
      return json_({ok:true,storageQuota:about.storageQuota});
    }
    if(b.action==='folder') {
      const v={name:name_(b.name,250),mimeType:'application/vnd.google-apps.folder'};
      if(b.parent) v.parents=[id_(b.parent)];
      const result=Drive.Files.create(v,null,{fields:'id'});
      return json_({ok:true,data:{id:result.id}});
    }
    if(b.action==='start') {
      const v={name:name_(b.name,250),parents:[id_(b.parent)],appProperties:{uploadId:hex_(b.uploadId),organization:hex_(b.org),uploader:b.uploader==='admin'?'admin':hex_(b.uploader)}};
      if(!Number.isSafeInteger(b.size)||b.size<1||b.size>max||!/^[-\w.+]+\/[-\w.+]+$/.test(b.mime)||b.mime.length>100) throw Error('bad size or mime');
      const r=google_(up+'?uploadType=resumable&fields=id,size','post',v,{'X-Upload-Content-Length':String(b.size),'X-Upload-Content-Type':b.mime});
      const h=r.getAllHeaders(); const key=Object.keys(h).find(k=>k.toLowerCase()==='location'); const loc=key&&h[key];
      if(typeof loc!=='string'||!/^https:\/\/www.googleapis.com\/upload\/drive\/v3\/files\?/.test(loc)) throw Error('invalid session');
      return json_({ok:true,location:loc});
    }
    if(b.action==='find') {
      const ref=hex_(b.uploadId);
      const r=Drive.Files.list({q:"trashed = false and appProperties has { key='uploadId' and value='"+ref+"' }",fields:'files(id,size),nextPageToken',pageSize:10});
      return json_({ok:true,data:{files:r.files||[]}});
    }
    if(b.action==='read') {
      const id=id_(b.id),ref=hex_(b.uploadId),org=hex_(b.org);
      const f=Drive.Files.get(id,{fields:'appProperties,size,trashed,mimeType'});
      if(f.trashed||!f.appProperties||f.appProperties.uploadId!==ref||f.appProperties.organization!==org||Number(f.size)!==b.size||!Number.isSafeInteger(b.size)||b.size<1||b.size>8*1024*1024) throw Error('not an allowed file');
      if(!Number.isSafeInteger(b.offset)||!Number.isSafeInteger(b.length)||b.offset<0||b.length<1||b.length>512*1024||b.offset+b.length>b.size) throw Error('bad range');
      const r=google_(api+'/files/'+id+'?alt=media','get',null,{Range:'bytes='+b.offset+'-'+(b.offset+b.length-1)});
      const bytes=r.getContent();if(bytes.length!==b.length)throw Error('bad length');
      return json_({ok:true,data:{bytes:Utilities.base64Encode(bytes)}});
    }
    if(b.action==='trash') {
      const id=id_(b.id);
      const f=Drive.Files.get(id,{fields:'appProperties'});
      // Folders and unrelated files are never trashable through this bridge.
      if(!f.appProperties || !/^[a-f0-9]{64}$/.test(f.appProperties.uploadId||'')) throw Error('not an uploaded file');
      Drive.Files.update({trashed:true},id,null,{fields:'id'});
      return json_({ok:true,data:{id}});
    }
    return json_({ok:false});
  } catch(err) { return json_({ok:false,quota:err.message==='quota'}); }
}
function doGet() { return json_({ok:false}); }
