'use strict';
const $=id=>document.getElementById(id);
const show=(id,on=true)=>$(id).hidden=!on;
const txt=(id,t)=>$(id).textContent=t;
function node(tag,t,css){const e=document.createElement(tag);e.textContent=t||'';if(css)e.className=css;return e}
let key='',rows=[],filter='All',loading=false,stream,serial=0,pending='',busy=false,ctx,clip;
const when=v=>v?new Date(v).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'}):'';
const status=r=>r.collected?'Collected':r.opened?'Opened':r.saved?'Saved':'Unopened';
async function call(action,voucher){
 const res=await fetch('/api/christmas/admin',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({key,action,voucher}),signal:AbortSignal.timeout(24000)});
 if(!res.ok)throw Error(res.status===401?'Check your staff key.':'Connection failed. Please retry.');
 return res.json();
}
function bar(n,total){const p=node('progress');p.max=total||1;p.value=n;p.setAttribute('aria-label',n+' of '+total);return p}
function render(){
 const total=rows.length,assign=rows.filter(r=>r.gift).length,opened=rows.filter(r=>r.opened).length,collected=rows.filter(r=>r.collected).length,saved=rows.filter(r=>r.saved).length;
 $('stats').replaceChildren();
 for(const [label,n,caption] of [['Cards',total,assign+(assign===1?' gift assigned':' gifts assigned')],['Names saved',saved,(total-saved)+' still to register'],['Unlocked',opened,(opened-collected)+' awaiting pickup'],['Collected',collected,'Handed over at till']]){
  const a=node('article',label);a.append(node('strong',String(n)),bar(n,total),node('small',caption));$('stats').append(a);
 }
 show('notice',assign<total);
 txt('notice',total-assign===1?'One card still needs a gift.':(total-assign)+' cards have no gift assigned yet. These cards will stay on the waiting screen.');
 $('mix').replaceChildren();
 for(const gift of new Set(rows.map(r=>r.gift||'Unassigned'))){
  const group=rows.filter(r=>(r.gift||'Unassigned')===gift),o=group.filter(r=>r.opened).length,c=group.filter(r=>r.collected).length;
  const div=node('div','','gift'),title=node('b',gift);title.append(node('small',group.length+(group.length===1?' card':' cards')));
  const counts=node('span',o+' unlocked');counts.append(node('small',c+' collected'));
  div.append(title,bar(o,group.length),counts);$('mix').append(div);
 }
 list();
}
function list(){
 const q=$('search').value.trim().toLowerCase();
 $('filters').replaceChildren();
 for(const f of ['All','Unopened','Saved','Opened','Collected']){
  const b=node('button',f+' '+rows.filter(r=>f==='All'||status(r)===f).length);
  b.setAttribute('aria-pressed',filter===f);b.onclick=()=>{filter=f;list()};$('filters').append(b);
 }
 const found=rows.filter(r=>(filter==='All'||status(r)===filter)&&[r.card,r.batch,r.name,r.gift].join(' ').toLowerCase().includes(q));
 $('records').replaceChildren();
 for(const r of found){
  const div=node('div','','record'),id=node('b',r.card);id.append(node('small',r.batch));
  div.append(id,node('span',r.name||'—'),node('span',r.gift||'Unassigned'),node('span',status(r),'badge '+status(r)),node('span',when(r.collected||r.opened||r.saved)||'—'));
  $('records').append(div);
 }
 txt('count',found.length+' of '+rows.length+' cards · Latest activity shown in UK time');
}
async function refresh(){
 if(loading||!key)return;
 loading=true;$('refresh').disabled=true;$('login').querySelector('button').disabled=true;
 txt('sync','Updating…');txt('err','');
 try{
  const d=await call('dashboard');
  if(!Array.isArray(d.rows))throw Error('Unable to load register. Please retry.');
  rows=d.rows.sort((a,b)=>String(b.collected||b.opened||b.saved).localeCompare(String(a.collected||a.opened||a.saved)));
  show('login',false);show('app');show('out');$('key').value='';render();
  txt('sync','Updated '+when(new Date())+' · Every 30s');
 }catch(e){txt('err',e.message);txt('sync','Update failed · Showing last snapshot');if(!$('login').hidden)key=''}
 finally{loading=false;$('refresh').disabled=false;$('login').querySelector('button').disabled=false}
}
$('login').onsubmit=e=>{e.preventDefault();if(!loading){key=$('key').value.toUpperCase().replace(/[-\s]/g,'');txt('err','');refresh()}};
$('out').onclick=()=>{key='';location.replace(location.pathname)};
$('refresh').onclick=refresh;$('search').oninput=list;
setInterval(()=>{if(!document.hidden&&!$('scanner').open&&$('login').hidden)refresh()},30000);
async function audioReady(){
 if(!ctx)ctx=new (window.AudioContext||window.webkitAudioContext)();
 await ctx.resume();
 if(!clip)clip=await ctx.decodeAudioData(await (await fetch('scan.mp3')).arrayBuffer());
}
async function beep(){
 try{await audioReady();const source=ctx.createBufferSource();source.buffer=clip;source.connect(ctx.destination);source.start()}
 catch{txt('sound','Sound unavailable')}
}
$('sound').onclick=beep;
function stop(){serial++;stream?.getTracks().forEach(t=>t.stop());stream=null;$('video').srcObject=null;show('camera',false)}
function notice(title,body,style=''){
 txt('heading',title);txt('message',body);$('message').className=style;
}
const dialog=$('scanner');
dialog.oncancel=e=>{if(busy)e.preventDefault()};
dialog.onclose=()=>{pending='';stop();refresh()};
$('close').onclick=()=>dialog.close();
async function check(raw,confirm=false){
 if(busy)return;
 stop();busy=true;pending='';$('close').disabled=true;['manual','collect','next'].forEach(x=>show(x,false));
 const code=raw.trim().toUpperCase().replace(/^COCO26:/,'').replace(/[ -]/g,'');
 notice(confirm?'Recording collection…':'Checking voucher…','Please wait before handing over the gift.');
 try{
  if(code==='PRACTICE'){
   notice('Practice scan ✓','Scanner working. No gift issued or collected.','success');beep();return;
  }
  const d=/^V[A-F0-9]{12}$/.test(code)?await call(confirm?'collect':'verify',code):{state:'invalid'};
  const info=d.item?[d.item.gift,d.item.name+' · '+d.item.card].join('\n'):'';
  if(d.state==='valid'&&!confirm){
   pending=code;notice('Voucher verified',info+'\nConfirm before handing over the gift.');show('collect');beep();
  }else if(d.state==='collected'&&confirm){
   notice('Collection confirmed ✓',info+'\nHand over this gift now.','success');
  }else if(d.state==='used'){
   notice('Already collected',info+'\n'+when(d.item.collected)+' · Do not issue again.','warn');
  }else if(d.state==='closed')notice('Offer closed','Outside the collection dates. Do not issue.','warn');
  else notice('Voucher not recognised','Ask for the QR on the opened gift, rather than the printed card.','warn');
 }catch{
  notice('Could not confirm','Do not hand over a gift yet. Scan again to check its status.','warn');
 }finally{busy=false;$('close').disabled=false;show('next');txt('next',pending?'Cancel and scan another':'Scan another')}
}
$('collect').onclick=()=>{if(pending)check(pending,true)};
$('manual').onsubmit=e=>{e.preventDefault();check($('code').value)};
const canvas=document.createElement('canvas'),g=canvas.getContext('2d',{willReadFrequently:true});
async function scan(){
 if(busy)return;
 stop();const id=serial;pending='';audioReady().catch(()=>{});
 if(!dialog.open)dialog.showModal();
 show('collect',false);show('next',false);show('manual');$('code').value='';
 notice('Scan a voucher','Point the camera at the QR on the opened gift.');
 const v=$('video');
 try{
  const feed=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280}}});
  if(id!==serial||!dialog.open){feed.getTracks().forEach(t=>t.stop());return}
  stream=feed;v.srcObject=feed;show('camera');await v.play();
  function frame(){
   if(id!==serial)return;
   if(v.readyState>=2&&v.videoWidth){
    const size=Math.min(v.videoWidth,v.videoHeight);
    canvas.width=canvas.height=Math.min(640,size);
    g.drawImage(v,(v.videoWidth-size)/2,(v.videoHeight-size)/2,size,size,0,0,canvas.width,canvas.height);
    const img=g.getImageData(0,0,canvas.width,canvas.height);
    const qr=jsQR(img.data,img.width,img.height,{inversionAttempts:'dontInvert'});
    if(qr){check(qr.data);return}
   }
   setTimeout(frame,150);
  }
  frame();
 }catch{if(id===serial){stop();notice('Enter voucher code','Camera unavailable. Allow camera access or type the code below.');show('next');txt('next','Retry camera')}}
}
$('scan').onclick=$('next').onclick=scan;
document.addEventListener('visibilitychange',()=>{if(document.hidden&&dialog.open&&!busy&&!pending&&!$('manual').hidden){stop();show('next');txt('next','Restart camera')}});
window.addEventListener('pagehide',stop);
