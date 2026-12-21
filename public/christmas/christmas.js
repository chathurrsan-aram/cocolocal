'use strict';
const el=id=>document.getElementById(id);
const all=selector=>document.querySelectorAll(selector);
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const opening=Date.parse('2026-12-25T00:00:00Z');
const testCodes=["XtUwc-9l6hSynZ7UrSOHHA", "LixxSHSR-BG4E5ODiKI0rg", "VuqTZeSAL0EiA4G4nJrIZA", "KqCGL3fR8BoUC2WoMuOsaA", "6fb6hTLlpE5Jt30dDPSapA", "g3N03orb1RWRF1ybtSER0w", "zRww7cc2ErK937M3AGnzCQ", "ilq68irGOqKFYzMAb74uzQ", "LErfPHm6n4hKTg5VsEgLRQ", "xTksmh0Re05mAxy5_Co6pg", "44V8I83gP4YQvZkpzN2rhg", "DzrMeFLLKLSDC3wisgn5kQ", "ZhbzJSLnmeHEb92vFMC0YA", "Jrh935M_grDZeliHTg0PkQ", "_L58Ql1xRhj1qnzhIoPB1Q", "_rB8wYVZo2TSLVOX6krzcg", "hOwg6XMJa3tWhwSmphe46Q", "zPk-w0Te_CNOiuhyA4L6Zg", "Gw8NWI7N2JKaToSRMKgq2w", "dCUn5WAjm-L2N3apzj6K5A", "GE7AC8HEjTv3gisDaQYZUw", "gZQBfjZcDl8BKDBvTojxJQ", "IB0nF9QurqPaplnst_Ib7g", "B53x9W0ET4ea1cUYzdFY0g"];
const samples=['Hot chocolate','Christmas chocolates','A festive treat'];
const token=location.hash.slice(1);
const index=testCodes.indexOf(token);
let first='',preview=false,done=false,busy=false;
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
 for(let k=0;k<12;k++){
  const star=document.createElement('i');star.textContent='✦';star.style.transform='rotate('+k*30+'deg)';el('disc').append(star)
 }
}
function pop(){
 if(reduced.matches)return;
 const colours=['#d23328','#e8ae3d','#118465','#ff7954','#9fd4ec','#ffd290'];
 for(let i=0;i<72;i++){
  const part=document.createElement('i');
  part.style.background=colours[i%colours.length];el('burst').append(part);
  const x=(Math.random()-.5)*innerWidth*1.6, y=(.12+Math.random()*.52)*innerHeight;
  const frames=[];
  for(let j=0;j<=20;j++){
   const t=j/20;
   frames.push({transform:'translate('+x*t+'px,'+(-4*y*t*(1-t)+innerHeight*.65*t*t)+'px) rotate('+(t*850)+'deg)',opacity:t>.8?5*(1-t):1})
  }
  part.animate(frames,{duration:1250+Math.random()*750}).onfinish=()=>part.remove()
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
 if(!remaining&&!preview&&el('ready').hidden)start(true);
}
function start(on){
 preview=on;
 hide('waiting',on);hide('ready',!on);
 el('preview').textContent=on?'Back to countdown':'Preview Christmas Day';
 hide('preview',Date.now()>=opening);
 if(on){
  el('hello').textContent=first?'Time to open your present, '+first+'!':'It’s time to unwrap your gift.';
  hide('unwrap',done);hide('game');hide('result',!done);
  if(done)showVoucher();
 }else document.body.classList.remove('unwrapped');
}
function showVoucher(){
 done=true;
 el('prize').textContent=samples[index%samples.length];
 el('serial').textContent='DEMO • '+token.slice(-6).toUpperCase();
 hide('unwrap');hide('game');hide('result',false);
 try{localStorage.setItem('coco-xmas-test-26-'+index,'seen')}catch{}
}
el('preview').onclick=()=>{if(!busy)start(!preview)};
el('tag').onclick=()=>{hide('tag');hide('details',false);el('first').focus()};
el('cancel').onclick=()=>{hide('details');hide('tag',false);el('details').reset()};
el('details').onsubmit=e=>{
 e.preventDefault();first=el('first').value.trim();
 if(!first){el('first').focus();return}
 el('to').textContent='for '+first;
 el('to').style.fontSize=first.length>8?'.58em':'.88em';
 el('tag').textContent='For '+first+'  ·  Edit gift tag';
 el('details').reset();hide('details');hide('tag',false);
 el('tag').focus();
};
el('open').onclick=()=>{
 document.body.classList.add('unwrapped');
 hide('unwrap');hide('game',false);pop();el('spin').focus({preventScroll:true})
};
el('spin').onclick=async()=>{
 if(busy||done)return;
 busy=true;el('spin').disabled=true;el('preview').disabled=true;
 const rot=1800+(index%12)*30;
 if(!reduced.matches)await el('disc').animate([{transform:'rotate(0deg)'},{transform:'rotate('+rot+'deg)'}],{duration:2800,easing:'cubic-bezier(.14,.62,.1,1)',fill:'forwards'}).finished;
 showVoucher();pop();busy=false;el('preview').disabled=false
};
decorate();
if(index<0){hide('waiting');hide('invalid',false);hide('preview')}
else{
 try{done=localStorage.getItem('coco-xmas-test-26-'+index)==='seen'}catch{}
 el('status').textContent='Staff test '+(index+1)+' · No real gifts';
 if(done||Date.now()>=opening)start(true);
 tick();setInterval(tick,1000)
}
window.addEventListener('hashchange',()=>location.reload());
