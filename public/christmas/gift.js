'use strict';
const el=id=>document.getElementById(id);
const all=selector=>document.querySelectorAll(selector);
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const opening=Date.parse('2026-12-25T00:00:00Z');
const token=location.hash.slice(1);
const deadline=Date.parse('2027-01-01T00:00:00Z');
const cards=["20c6e972511d294e87cb4d19a8a07b36cf1ab495aeca7a51d1d431c35facdda6", "4291e57c4a3029d12511cc815b5c7f215b6e26c623d7feafc238c506c21a436b", "4a6c40d49a0ab0d409345084da29b86c5ca125e6fb7ac05df5ecebf2db58a926", "5df9f6c96b79cf5310f13692314724837d7386e813ea35158f24970e2d98da7e", "6d53146f542d3cd09a65994bc46308bbdc653bbb54b21713ac16e40ec33cf492", "8c48b9d44764d9454c1fd65b6fd7316960b6f8cad80911a8576f2498ea5bd7fe", "8f144f582a11d46eb3123e27ae2171da86f66a1665449de4694e1d2ae13ab3be", "ad051cc5fbe0f7fdd2d9c31d4d7dbe478e1b6debcb3ec5bc8cc7655d9d370d6b", "b59be39cf29b2c1eca5e2b03dcd6d4971f6139c40c38d620d3e45368836ce8ed", "c008ed2a04226fafbb4e12450d681b262388bbf17b26009ad3472150a7df49c6", "c9ec16c6bc6a5e86f0b812355cd6a7849fdb1f203681a87d726bc1df8101e01e", "d6771ab403cfbbb71606bfcdd7b98bf7accbe4e51b1a887fb105511868b1096a", "db7239df3bf6fcfa615101149961415c0b51ba5871b4bce29d65863e7dd8a678", "e19cd122ca6bb58551024b80f3c3d471d12c9bad8bfa8e46bcc1835a37e777b1", "e5dfcf097aee690e1e5f3e5dc4d3a5ac37e33a7ab55c1f0aa8bdc4b70e5c44c4", "f85a4fccf75126ca27f0e7a8bdb348c7067c1060c59145d05dd6d235ad2ce1ae", "f85bf8a77ca45d4008cb374a93fe5bb646b1b79fb630513574a33089e8907ac7", "f9aee2d2c06e161befd14a0d91e1da335532f58dba607b4eea22b4dd76a0c0b0", "a0cf62207686e5c8c27ea0e7ba7bf15c6919af831558309152f48e36eaf0f880", "eb709597ba4ec22a08ac9f27adb6ab36b2c35c91383d32895c3c370b844d1075", "330c6f198c00d460186aa57dfc67aac9a328625f27423e3aaf27bb8f7617e9de", "61ccb9f0f0ceca768c682e1b5987b9f40137d76c3d8433638941c43ea5f873b9", "d60bec300e7218708dc6eb2d526f4fb3dc628844a33f75511d3b3d25f613c4c0", "192f1409bdaa0b0df263d57b47a55438dc4ef3697ddc8c3c3d301bedb9c2e918", "738a43bc03e2a3f4e472b0b1532341c6e09a76791779aef89f1b8add414ec6d8", "d42e7fc67db23d6741e3017f995ab8010b29120640131ebe12f4981d2e7b56b5", "c5b8b18e1584b88c611954464b5c042d514943551a52da499cbbf0c0e63a29a2", "fbe4b00edb24b9096e003467e5c487de2ba67d9e4105b6d2d5d98d764d8012bc", "b915d3692432557e8d9b18f1e792ea3695d3fc4f89521790e1520bf8e5386bdb", "800c797050293940ceaabf141513979877aea192b29378743af9158569c6f773", "8ed464a69f00ec7fb416c5ece78196b9bf2a12d2186edfdd67f93da86fb46922", "a9b7f208f1657a4e5c6c6f695462b2e33460a0bd1b172fcdcf46745c11f28033", "4f2308f279c3e57fa07b2e1f64770217b08957434556c9ef0572f3ca87cf1095", "95e76ab17942f3be9a99bacc6235f1dd34c41c431d5d10497c02d499ff18c745", "725771bdbba34570f3c7a5bc44bf5db7c2495d5ff7084813aab2060fc12d2648", "85387c66db2e4ccc095b6f5c04a634e7974a250442208febd0d2f4a436c3d6b2", "3ad63b5159178ea3cf0012b9e9917419e40db3ca7421fb098d49acaff89671b3", "cb88800f56bea137cccdc98f626737803249682d4ac8fc0bdf8692270c40a0ab", "5ed6420b286021a8da032fdde3f487f1ac29cce71a7a86c87a5c8c1048520326", "a2bf83e6304426f46c9f8b855f008d816577a55cb23648ad47f0091a76654344", "4feb965ff970c734f3c207901e2b636fe7996a4addb5ae2c1b8f4311546936d9", "57596a11eb0c69417e7d997b9f3a47ea38644a6a40af7923689295a25fd2a8f8", "3c131d08e76a6b89c071a14bcd9f16b5a8c51eb3cd1b8acbdba347aa26c8ff77", "58618d02503a70b830551ff9b09a62805c8a37269feb7fe541cc9ea96c615aa6", "83a0bcd12da20e97ec1042a03057605583036a6043a8f1b03b606a1624f2caf2", "7e8abc3ecc8fc0d3f8765918bd753f9e66920668a7d08bf3005212f093a417f2", "34ea0e933c773d100f5c0d3ce468e700fa5eddee0663460527bd2d4cc841959f", "05128ca780e0824eb16b590405aac955ae4fc005f7acfa80a4803bd763748fa7", "cd8c5168b9c795eeec384964c27b854bca0549ff7d52d1d34b1069b8c1b934f1", "170d15cd9327e9c7da7f4dace03ba3048f59234f8bdb50e6d6d64c64f25b8cb9", "2d8dd99cc2d4977d80e167333a7aa1c791f40881e63af57ecc0f7a1006046962", "6f03fe3e244980c67c33504077158f780226b56e13b349a5846c9a950b280ec6", "b82fa475357e0f0cda5302495b074281d072d610ea5a0811c5c2d3797dc784dc", "45494e7f208c9a1fc4cfae60be9fa789752e41ff65661270284d3d95c50757bd", "ca879d86c7933159479173b2df1df2a5e26b18ce99739966172ea6a22e9d4c7a", "93c410ae40af272921f84f90ab3624421e89530d739b76dd2307d399b21839ae", "a7612ca9e286ea7b4bc1f005bd5fa43000791e0fce98906d871a7e63347ed046", "02a39583555f33e69ad6c00ebda85b7024b3fc47caab4fb30302b773652f9f4e", "eb67657c5dc3a09230770be75e2e75393dd1cbc8a13b66b73d72cb75c77965ee", "a42aa9b545aef3a85ac30f9242e677c4c6fd29c517540d959468a2b62b57e68f", "8199a8c11b60fa3faf9f48b2e4fcc2d4fb2bacad35c480278dfa6b3abe5afaa1", "5adcd400882e7eee73f863af1a35067f70b691e34481491a645171683552cbc1", "641bdb1714ad1f33055800bdf33f244e651887f4ac7c24a45d0a5959bcd04c54"];
const digits=all('#clock b');
const hide=(id,value=true)=>el(id).hidden=value;
function decorate(){
 const snow=document.querySelector('.snow');
 for(let n=0;n<106;n++){
  const flake=document.createElement(n<98?'i':'b');
  if(n<98)flake.style.cssText='--r:'+(Math.random()*3+.7)+'px;--x:'+Math.random()*100+'%;--t:'+(7+Math.random()*13)+'s;--d:-'+Math.random()*20+'s;--o:'+(Math.random()*.7+.16);
  else{
   const pts=[[12,11],[83,32],[89,9],[18,41],[9,23],[79,55],[21,53],[77,17]][n-98];
   flake.textContent='✦';flake.style.cssText='left:'+pts[0]+'%;top:'+pts[1]+'%;--d:-'+Math.random()*3+'s';
  }
  snow.append(flake)
 }
 for(let n=0;n<3;n++)for(let k=1;k<9;k++){
  const bulb=document.createElement('i');
  bulb.style.left=(23.5+17.5*n+1.94*k)+'%';
  bulb.style.top=(35.8+5*Math.sin(k/9*Math.PI))+'%';
  bulb.style.animationDelay=(-Math.random()*2)+'s';
  el('bulbs').append(bulb)
 }
 }
function tick(){
 const remaining=Math.max(0,Math.ceil((opening-Date.now())/1000));
 [Math.floor(remaining/86400),Math.floor(remaining/3600)%24,Math.floor(remaining/60)%60,remaining%60].forEach((v,i)=>{
  const str=String(v).padStart(2,'0');
  if(digits[i].textContent!==str){
   digits[i].textContent=str;
   if(!reduced.matches)digits[i].animate([{opacity:.35,transform:'translateY(-4px)'},{opacity:1,transform:'none'}],{duration:230})
  }
 });


}
async function init(){
 decorate();
 let digest='';
 if(/^[A-Za-z0-9_-]{27}$/.test(token)){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
  digest=Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
 }
 if(!cards.includes(digest)){
  hide('invalid',false);el('status').textContent='Card not recognised';return
 }
 const modal=el('details'), parcel=document.querySelector('.parcel'), home=parcel.parentElement;
 let busy=false,registered=false,finished=false,after=false,personal='';
 const later=()=>Date.now()>=opening;
 function message(text){el('hint').textContent=text}
 function controls(){
  el('begin').textContent=busy?'Just a moment…':after?'Open my present →':registered?'Name saved ✓':'Add my name →';
  el('begin').disabled=busy||(!after&&registered);
  el('submit').textContent=busy?'Saving…':after?'Open my present →':'Save my name';
  el('submit').disabled=busy;
 }
 async function reveal(){
  if(finished && !el('theatre').hidden)return;
  finished=true;
  modal.close();
  const stage=el('theatre');
  const cup=el('cup'),coffee=/\b(coffee|latte|cappuccino|americano|flat white|espresso)\b/i.test(el('gift').textContent);
  cup.hidden=!coffee;
  let flying;
  if(!reduced.matches){
   if(coffee && cup.naturalWidth){
    flying=cup.cloneNode();flying.id='flying';document.body.append(flying);
    stage.classList.add('pour');
    cup.style.visibility='hidden';
   }
   stage.append(parcel);hide('theatre',false);
   for(let i=0;i<78;i++){
    const star=document.createElement('i'),angle=i*2.39996,r=(.18+Math.random()*.52)*Math.min(innerWidth*1.25,innerHeight);
    const x=Math.cos(angle)*r,y=Math.sin(angle)*r;
    star.textContent=['✦','·','✧','✶'][i%4];
    star.style.fontSize=(11+Math.random()*22)+'px';el('dust').append(star);
    star.animate([{opacity:0,transform:'scale(.1)'},{opacity:1,offset:.16},{opacity:.95,offset:.52,transform:'translate('+x*.8+'px,'+(y*.8-40)+'px) rotate(90deg)'},{opacity:0,transform:'translate('+x+'px,'+(y+80)+'px) rotate(195deg) scale(.35)'}],{duration:1000+Math.random()*680,delay:865+Math.random()*130,fill:'both',easing:'cubic-bezier(.12,.53,.48,1)'});
   }
   await new Promise(r=>setTimeout(r,flying?2620:2050));
  }
  ['entry','waiting','ready'].forEach(id=>hide(id));
  el('greeting').textContent=personal?', '+personal:'';
  home.append(parcel);home.classList.add('unwrapped');
  hide('result',false);el('result').focus({preventScroll:true});el('result').scrollIntoView({block:'nearest'});
  if(flying){
   const from=flying.getBoundingClientRect(),to=cup.getBoundingClientRect();
   const dx=to.x+to.width/2-from.x-from.width/2,dy=to.y+to.height/2-from.y-from.height/2;
   const glide=flying.animate([{transform:'none'},{transform:'translate('+dx+'px,'+dy+'px) scale('+to.width/from.width+')'}],{duration:705,easing:'cubic-bezier(.45,0,.2,1)',fill:'forwards'});
   await glide.finished.catch(()=>{});
   cup.style.visibility='';flying.remove();stage.classList.remove('pour');
  }else if(!stage.hidden)await new Promise(r=>setTimeout(r,600));
  hide('theatre');el('dust').replaceChildren();
 }
 async function request(action){
  if(busy||finished)return;
  const name=el('first').value.trim(),email=el('email').value.trim();
  if(action==='save'&&!/^\p{L}[\p{L}\p{M} .’'\-]{0,39}$/u.test(name)){
   el('error').textContent='Please enter a first name using letters.';return;
  }
  busy=true;controls();message('');el('error').textContent='';
  try{
   const payload=action==='save'?{token,action,name,email}:{token,action};
   const res=await fetch('/api/christmas',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),cache:'no-store',signal:AbortSignal.timeout(24000)});
   if(!res.ok)throw Error();
   const d=await res.json();
   if(d.state==='invalid')throw Error('invalid');
   if(d.state==='expired'){modal.close();finished=true;['entry','waiting','ready'].forEach(id=>hide(id));hide('expired',false);return}
   if(action==='save'){personal=name;modal.close();el('save').reset()}
   if(d.state==='opened'){
    el('gift').textContent=d.gift;el('number').textContent='Card '+d.card;
    if(d.collected)el('instructions').textContent='Gift collected · Thank you for visiting Coco Local!';
    else if(d.voucher){
     hide('pass',false);
     el('passcode').textContent=d.voucher;
     el('instructions').textContent='Show this QR code at the till by 31 December 2026. Keep it private.';
     if(window.qrcode){
      const qr=qrcode(0,'M');qr.addData('COCO26:'+d.voucher);qr.make();
      const n=qr.getModuleCount(),canvas=el('qr'),ctx=canvas.getContext('2d');
      canvas.width=canvas.height=(n+8)*10;
      ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.fillStyle='#101f40';
      for(let i=0;i<n;i++)for(let j=0;j<n;j++)if(qr.isDark(i,j))ctx.fillRect((j+4)*10,(i+4)*10,10,10);
     }
    }
    await reveal();return;
   }
   registered=d.registered;
   if(!registered&&action==='open')modal.showModal();
   else if(after&&d.state==='waiting')message('We’re getting your gift ready. Keep your card and try again shortly.');
   else if(registered&&!after)message('Scan this card again on Christmas Day.');
  }catch(e){
   const msg=e.message==='invalid'?'Check your name and email, or leave email blank.':'Couldn’t connect. Please try again.';
   if(modal.open)el('error').textContent=msg;else message(msg);
  }finally{busy=false;controls()}
 }
 el('begin').onclick=()=>after?request('open'):modal.showModal();
 el('later').onclick=()=>modal.close();
 el('save').onsubmit=e=>{e.preventDefault();request('save')};
 el('replay').onclick=()=>{home.classList.remove('unwrapped');hide('result');reveal()};
 function update(){
  if(finished)return;
  const expired=Date.now()>=deadline;
  hide('expired',!expired);hide('entry',expired);
  if(expired){modal.close();hide('ready');hide('waiting');return}
  if(after!==later()){after=later();message('');controls()}
  hide('waiting',after);hide('ready',!after);
  if(!after)tick();
 }
 el('status').textContent='One gift per card · Collect by 31 December 2026';
 update();setInterval(update,1000);
 if(Date.now()<deadline)request('status');
}
window.addEventListener('hashchange',()=>location.reload());
init().catch(()=>{el('status').textContent='Please reopen your card in your web browser.'});
