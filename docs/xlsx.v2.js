/* Minimal XLSX writer: stored ZIP entries, UTF-8 XML, inline strings only. */
(function(g){"use strict";
const te=new TextEncoder();
const b=s=>te.encode(s);
const esc=s=>String(s??"").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&apos;");
function crc32(a){let c=0xffffffff;for(const x of a){c^=x;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0)}return(c^0xffffffff)>>>0}
function header(n,values){const a=new Uint8Array(n),v=new DataView(a.buffer);for(const [offset,width,value] of values){if(width===2)v.setUint16(offset,value,true);else v.setUint32(offset,value,true)}return a}
function zip(entries){const chunks=[],dir=[];let off=0,dirSize=0;
for(const [name,txt] of entries){const n=b(name),d=b(txt),c=crc32(d),l=header(30,[[0,4,0x04034b50],[4,2,20],[6,2,0x0800],[14,4,c],[18,4,d.length],[22,4,d.length],[26,2,n.length]]);chunks.push(l,n,d);const h=header(46,[[0,4,0x02014b50],[4,2,20],[6,2,20],[8,2,0x0800],[16,4,c],[20,4,d.length],[24,4,d.length],[28,2,n.length],[42,4,off]]);dir.push(h,n);dirSize+=h.length+n.length;off+=l.length+n.length+d.length}
const end=header(22,[[0,4,0x06054b50],[8,2,entries.length],[10,2,entries.length],[12,4,dirSize],[16,4,off]]);
return new Blob([...chunks,...dir,end],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"})}
const nn="http://schemas.openxmlformats.org/spreadsheetml/2006/main",rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
function col(i){let s="";for(i++;i;i=Math.floor((i-1)/26))s=String.fromCharCode(65+(i-1)%26)+s;return s}
function sheet(rows){return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="'+nn+'"><sheetViews><sheetView workbookViewId="0" rightToLeft="1"/></sheetViews><sheetData>'+rows.map((r,i)=>'<row r="'+(i+1)+'">'+r.map((v,j)=>'<c r="'+col(j)+(i+1)+'" t="inlineStr"><is><t xml:space="preserve">'+esc(v)+'</t></is></c>').join("")+'</row>').join("")+'</sheetData></worksheet>'}
function create(rows,title="تقرير"){return zip([
 ["[Content_Types].xml",'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'],
 ["_rels/.rels",'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
 ["xl/workbook.xml",'<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="'+nn+'" xmlns:r="'+rel+'"><sheets><sheet name="'+esc(title.slice(0,31).replace(/[\[\]:*?/\\]/g," "))+'" sheetId="1" r:id="rId1"/></sheets></workbook>'],
 ["xl/_rels/workbook.xml.rels",'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'],
 ["xl/worksheets/sheet1.xml",sheet(rows)]
 ])}
function download(rows,name,title){const url=URL.createObjectURL(create(rows,title));const a=document.createElement("a");a.href=url;a.download=name+".xlsx";a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)}
g.BC_XLSX={create,download};
})(globalThis);
