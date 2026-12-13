// Servidor de Bingo Familiar: salas en tiempo real (WebSocket) + señalización del chat de voz.
// Sin dependencias: node server.js
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const PORT=process.env.PORT||8080;
const FILES={'/':['index.html','text/html; charset=utf-8'],'/manifest.webmanifest':['manifest.webmanifest','application/manifest+json'],'/sw.js':['sw.js','text/javascript'],'/icon-192.png':['icon-192.png','image/png'],'/icon-512.png':['icon-512.png','image/png']};
const srv=http.createServer((q,s)=>{
  const f=FILES[q.url.split('?')[0]];
  if(!f){s.writeHead(404);return s.end()}
  try{s.writeHead(200,{'content-type':f[1]});s.end(fs.readFileSync(path.join(__dirname,f[0])))}catch(e){s.end('Bingo Familiar server OK')}
});
const clients=new Set(),rooms=new Map();
function frame(c,payload,op){const n=payload.length;let h;
  if(n<126)h=Buffer.from([128|op,n]);
  else if(n<65536){h=Buffer.alloc(4);h[0]=128|op;h[1]=126;h.writeUInt16BE(n,2)}
  else{h=Buffer.alloc(10);h[0]=128|op;h[1]=127;h.writeBigUInt64BE(BigInt(n),2)}
  if(!c.sock.destroyed)c.sock.write(Buffer.concat([h,payload]))}
const send=(c,o)=>frame(c,Buffer.from(JSON.stringify(o)),1);
function parse(c){for(;;){const b=c.buf;if(b.length<2)return;
  const fin=b[0]&128,op=b[0]&15,mk=b[1]&128;let len=b[1]&127,off=2;
  if(len===126){if(b.length<4)return;len=b.readUInt16BE(2);off=4}
  else if(len===127){if(b.length<10)return;len=Number(b.readBigUInt64BE(2));off=10}
  if(len>200000){c.sock.destroy();return}
  const need=off+(mk?4:0)+len;if(b.length<need)return;
  let p=b.subarray(off+(mk?4:0),need);
  if(mk){const m=b.subarray(off,off+4);p=Buffer.from(p);for(let i=0;i<p.length;i++)p[i]^=m[i&3]}
  c.buf=b.subarray(need);
  if(op===8){frame(c,p.subarray(0,2),8);c.sock.end();clients.delete(c);leave(c);return}
  if(op===9){frame(c,p,10);continue}
  if(op===1||op===0){c.msg+=p.toString('utf8');if(fin){const s=c.msg;c.msg='';try{handle(c,JSON.parse(s))}catch(e){}}}
}}
srv.on('upgrade',(req,sock)=>{
  const key=req.headers['sec-websocket-key'];if(!key)return sock.destroy();
  const acc=crypto.createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+acc+'\r\n\r\n');
  const c={sock,id:crypto.randomBytes(4).toString('hex'),name:'Jugador',photo:'',room:null,buf:Buffer.alloc(0),msg:'',ci:0,vc:false};
  clients.add(c);
  sock.on('data',d=>{c.buf=Buffer.concat([c.buf,d]);parse(c)});
  sock.on('close',()=>{clients.delete(c);leave(c)});
  sock.on('error',()=>sock.destroy());
  send(c,{t:'you',id:c.id});send(c,{t:'rooms',rooms:list()});
});
setInterval(()=>clients.forEach(c=>frame(c,Buffer.alloc(0),9)),25000);
const clean=(s,n)=>String(s||'').replace(/[<>&"'`]/g,'').trim().slice(0,n);
const shuf=a=>{for(let i=a.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[a[i],a[j]]=[a[j],a[i]]}return a};
function gen(){const k=[];for(let c=0;c<5;c++)k.push(shuf(Array.from({length:15},(_,i)=>c*15+i+1)).slice(0,5));
  const a=[];for(let r=0;r<5;r++)for(let c=0;c<5;c++)a.push(k[c][r]);a[12]=0;return a}
const LINES=[];for(let i=0;i<5;i++)LINES.push([0,1,2,3,4].map(c=>i*5+c),[0,1,2,3,4].map(r=>r*5+i));
LINES.push([0,6,12,18,24],[4,8,12,16,20]);
const won=(r,c)=>c.m.some(m=>r.mode==='full'?m.every(Boolean):LINES.some(l=>l.every(i=>m[i])));
const list=()=>[...rooms.values()].map(r=>({id:r.id,name:r.name,n:r.players.length,max:r.max,cards:r.cards,mode:r.mode,playing:r.state==='play'}));
const lobby=()=>clients.forEach(c=>{if(!c.room)send(c,{t:'rooms',rooms:list()})});
const to=(r,o)=>r.players.forEach(p=>send(p,o));
function info(r){return{t:'room',id:r.id,name:r.name,max:r.max,cards:r.cards,mode:r.mode,host:r.host,state:r.state,
  players:r.players.map(p=>({id:p.id,name:p.name,photo:p.photo,ci:p.ci,vc:p.vc}))}}
function join(c,r,ci){c.room=r;ci=+ci|0;const used=r.players.map(p=>p.ci);
  if(ci<0||ci>11||used.includes(ci)){ci=[...Array(12).keys()].find(i=>!used.includes(i))}
  c.ci=ci;r.players.push(c);to(r,info(r));lobby()}
function leave(c){const r=c.room;if(!r)return;c.room=null;c.vc=false;
  r.players=r.players.filter(p=>p!==c);
  if(!r.players.length){clearInterval(r.timer);rooms.delete(r.id)}
  else{if(r.host===c.id)r.host=r.players[0].id;
    if(r.state==='play'&&r.players.length<2)end(r,null);
    to(r,info(r))}
  lobby()}
function end(r,w){clearInterval(r.timer);r.state='lobby';to(r,{t:'end',w});to(r,info(r));lobby()}
function draw(r){if(!r.rem.length)return end(r,null);const n=r.rem.pop();r.called.push(n);to(r,{t:'ball',n})}
function handle(c,m){
  const r=c.room;
  switch(m.t){
  case'hello':c.name=clean(m.name,12)||'Jugador';
    c.photo=/^data:image\/png;base64,[A-Za-z0-9+\/=]{1,8000}$/.test(m.photo||'')?m.photo:'';
    if(r)to(r,info(r));break;
  case'list':send(c,{t:'rooms',rooms:list()});break;
  case'create':if(r||rooms.size>300)return;
    {let id;do id=String(1000+Math.random()*9000|0);while(rooms.has(id));
    const n={id,name:clean(m.name,16)||'Sala',max:Math.min(12,Math.max(2,+m.max|0||6)),cards:m.cards==2?2:1,mode:m.mode==='full'?'full':'line',host:c.id,state:'lobby',players:[],called:[],rem:[],timer:null};
    rooms.set(id,n);join(c,n,m.ci)}break;
  case'join':{const t=rooms.get(String(m.id||'').trim());
    if(r)return;if(!t)return send(c,{t:'err',msg:'Esa sala no existe'});
    if(t.state==='play')return send(c,{t:'err',msg:'La partida ya empezó'});
    if(t.players.length>=t.max)return send(c,{t:'err',msg:'Sala llena'});
    join(c,t,m.ci)}break;
  case'ci':if(r&&r.state==='lobby'&&!r.players.some(p=>p!==c&&p.ci===m.ci)&&m.ci>=0&&m.ci<12){c.ci=m.ci|0;to(r,info(r))}break;
  case'vc':if(r){c.vc=!!m.on;to(r,info(r))}break;
  case'sig':if(r){const d=r.players.find(p=>p.id===m.to);if(d)send(d,{t:'sig',from:c.id,d:m.d})}break;
  case'leave':leave(c);send(c,{t:'rooms',rooms:list()});break;
  case'start':if(!r||r.host!==c.id||r.state!=='lobby'||r.players.length<2)return;
    r.state='play';r.called=[];r.rem=shuf(Array.from({length:75},(_,i)=>i+1));
    r.players.forEach(p=>{p.cards=Array.from({length:r.cards},gen);p.m=p.cards.map(()=>{const a=Array(25).fill(false);a[12]=true;return a})});
    to(r,info(r));to(r,{t:'start',players:r.players.map(p=>({id:p.id,cards:p.cards}))});lobby();
    clearInterval(r.timer);r.timer=setInterval(()=>draw(r),3200);setTimeout(()=>{if(r.state==='play'&&!r.called.length)draw(r)},1500);break;
  case'mark':{if(!r||r.state!=='play')return;const k=m.k|0,i=m.i|0,n=c.cards&&c.cards[k]&&c.cards[k][i];
    if(!n||!r.called.includes(n)||c.m[k][i])return;
    c.m[k][i]=true;to(r,{t:'mark',p:c.id,k,i});if(won(r,c))end(r,c.id)}break;
  }
}
srv.listen(PORT,()=>console.log('Bingo Familiar en puerto '+PORT));
