import {createHash} from 'node:crypto';
import {NextResponse} from 'next/server';

const endpoint='https://script.google.com/macros/s/AKfycbyC6rOL2x6-qAeTL6-KduHPZaiXVn1RRN-rlIP2lN9vWCbXQZqe2wtcw6sQKpXhhu0/exec';
const send=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
export async function POST(req:Request) {
 if (req.headers.get('origin')!==new URL(req.url).origin ||
     !req.headers.get('content-type')?.startsWith('application/json') ||
     Number(req.headers.get('content-length'))>512) return send({},403);
 try {
  const {key,action,voucher}=await req.json();
  if(typeof key!=='string'||createHash('sha256').update(key).digest('hex')!=='f67b67f4969d943f7b9c04c9741eb44ac850345c5f6de823f087553e99d54854')return send({},401);
  if(!['dashboard','verify','collect'].includes(action)||
    (action!=='dashboard'&&(typeof voucher!=='string'||!/^V[A-F0-9]{12}$/.test(voucher))))return send({},400);
  const result=await fetch(endpoint,{method:'POST',cache:'no-store',signal:AbortSignal.timeout(18000),body:JSON.stringify({action,key,voucher})});
  if(result.ok)return send(await result.json());
 }catch{ /* No staff credentials or voucher values in logs. */ }
 return send({},503);
}
