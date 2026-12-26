// Stands in for the Rust side, with example data, so the real screens run in a plain browser.
// Used by screens.mjs only.
(({lang})=>{
const again=sessionStorage.getItem('again');sessionStorage.setItem('again','1');
const ko=lang==='ko', P='/Users/me/projects/shop', now=Date.now();
const T=ko?{a:'로그인 화면',b:'가격표 다시 쓰기',c:'결제 오류 수정'}:{a:'Sign-in screen',b:'Rewrite pricing',c:'Fix checkout error'};
if(!again){localStorage.clear();
localStorage.setItem('reynr.settings.v1',JSON.stringify({palette:'mint',theme:'dark',terminalTheme:'dark',language:lang,fontSize:13,fontFamily:'system',checkUpdates:false,showActivity:false,showUsage:false,...window.__settings}));
localStorage.setItem('reynr.projects.v1',JSON.stringify([{id:'p1',name:'shop',path:P},{id:'p2',name:'docs',path:'/Users/me/projects/docs'},{id:'p3',name:'blog',path:'/Users/me/projects/blog'},{id:'p4',name:'api',path:'/Users/me/projects/api'}]));
localStorage.setItem('reynr.activeProject.v1','p1'); localStorage.setItem('reynr.notifications.v1','false');
}
const cbs=new Map(), ls=new Map(); let n=1;
const D=window.__demo={calls:[],undone:false,lang,T,files:null,screens:{}};
const mk=(id,title,command,status)=>({session_id:id,project_id:'p1',title,cwd:P,command,worktree_path:null,worktree_branch:null,detected_url:null,status:{status,message:null,source:'osc'}});
D.metas=[mk('s1',T.a,'claude','done'),mk('s2',T.b,'codex','done'),mk('s3',T.c,'claude','done')];
const F={login:{path:'src/pages/Login.tsx',status:'A',additions:64,deletions:0},auth:{path:'src/lib/auth.ts',status:'M',additions:12,deletions:3},price:{path:'src/pages/Pricing.tsx',status:'M',additions:38,deletions:21},plans:{path:'src/data/plans.ts',status:'M',additions:9,deletions:9},pay:{path:'src/lib/checkout.ts',status:'M',additions:4,deletions:1},payt:{path:'src/lib/checkout.test.ts',status:'M',additions:18,deletions:0}};
D.F=F;
const base={'src/lib/checkout.ts':`import { charge } from "./payments";
import type { Cart, Receipt } from "./types";

export async function checkout(cart: Cart): Promise<Receipt> {
  const total = cart.items.reduce((sum, i) => sum + i.price * i.qty, 0);
  return charge(cart.customer, total);
}

export function isEmpty(cart: Cart): boolean {
  return cart.items.length === 0;
}
`};
const cur={'src/lib/checkout.ts':`import { charge } from "./payments";
import type { Cart, Receipt } from "./types";

export async function checkout(cart: Cart): Promise<Receipt> {
  if (isEmpty(cart)) throw new Error("empty-cart");
  const subtotal = cart.items.reduce((sum, i) => sum + i.price * i.qty, 0);
  const discount = cart.coupon ? Math.round(subtotal * cart.coupon.rate) : 0;
  const total = Math.max(0, subtotal - discount);
  return charge(cart.customer, total);
}

export function isEmpty(cart: Cart): boolean {
  return cart.items.length === 0;
}
`};
const turn=(id,s,cmd,title,min,files)=>({id,ref_name:'refs/reynr/turns/'+id,label:'',created_at:Math.floor(now/1000)-min*60,commit:id,files,turn:{kind:'turn',title,command:cmd,session:s,started_ms:now-min*6e4-9e4,ended_ms:now-min*6e4,files:files.length,names:files.map(f=>f.path),together:[],interrupted:false}});
D.turns=[turn('t3','s3','claude',T.c,2,[F.pay,F.payt]),turn('t2','s2','codex',T.b,6,[F.price,F.plans]),turn('t1','s1','claude',T.a,11,[F.login,F.auth])];
D.emit=(event,payload)=>{for(const [id,l] of ls) if(l.event===event) cbs.get(l.handler)?.({event,id,payload})};
D.out=(id,data)=>D.emit('pty-output',{session_id:id,data});
D.status=(id,status)=>{const m=D.metas.find(x=>x.session_id===id);m.status={status,message:null,source:'osc'};D.emit('pty-status',{session_id:id,update:m.status})};
const changed=()=>D.files??[F.login,F.auth,...(D.undone?[]:[F.price,F.plans]),F.pay,F.payt];
D.large=[];const chat=[{prompt:'Fix the coupon.',reply:'Fixed. **All tests pass.**',at:new Date(D.turns[0].turn.started_ms).toISOString(),ended:new Date(D.turns[0].turn.ended_ms).toISOString(),tools:0,steps:[],helpers:[]}];
const H={
 get_default_cwd:()=>P,is_directory:()=>true,npm_available:()=>true,
 detect_clis:()=>[['claude','Claude Code'],['codex','Codex CLI'],['copilot','Copilot CLI'],['omp','omp']].map(([id,name])=>({id,name,command:id,installed:true,path:'/usr/local/bin/'+id})),
 git_status:a=>a.projectDir===P?{is_repo:true,branch:'main',files:changed(),large:D.large}:{is_repo:true,branch:'main',files:[]},
 git_list_checkpoints:()=>D.turns.map(({files,...t})=>t),
 git_checkpoint_changes:a=>D.turns.find(t=>t.ref_name===a.refName)?.files??[],
 git_undo_turn:a=>{const t=D.turns.find(t=>t.ref_name===a.refName);D.undone=true;const u=turn('u'+D.turns.length,'s2','codex',t.turn.title,0,t.files);u.turn.kind='undo';D.turns=[u,...D.turns];return{conflicts:[],undone:t.files.length,ref_name:u.ref_name}},
 git_file_base:a=>({is_repo:true,content:base[a.filePath]??'',unsupported:false}),
 git_file_ids:a=>Object.fromEntries(a.paths.map(p=>[p,'x'+p])),
 git_checkpoint_file:a=>({before:base[a.filePath]??'',content:cur[a.filePath]??'',unsupported:false}),
 read_project_file:a=>({rel_path:a.relPath,content:cur[a.relPath]??'',truncated:false}),
 project_file_stamp:()=>'1',
 list_project_files:a=>a.relPath?[]:[{name:'src',rel_path:'src',is_dir:true,size:1},{name:'package.json',rel_path:'package.json',is_dir:false,size:1},{name:'README.md',rel_path:'README.md',is_dir:false,size:1}],
 find_places:a=>a.paths.map(p=>D.found?.[p]??null),search_project_files:()=>[],search_project_text:()=>[],
 list_sessions:()=>D.metas,list_interrupted_sessions:()=>[],take_interrupted_sessions:()=>[],
 attach_session:a=>({session_id:a.sessionId,data:D.screens[a.sessionId]??'',meta:D.metas.find(m=>m.session_id===a.sessionId)}),
 cli_models:()=>[],daemon_outdated:()=>false,probe_local_port:()=>false,read_replies:a=>{const all=D.talk??chat,from=D.tail?all.length-D.tail:0;return a.command?.includes('claude')?{id:'c1',turns:all.slice(from),more:from>0,end:1e6}:null},
 read_earlier_replies:a=>{const t=D.talk.filter(x=>x.from<a.before),p=t.slice(-3);return{id:a.id,turns:p,more:t.length>3,end:a.before}},
 prompt_session:()=>null,can_update:()=>D.canUpdate??false,
 install_update:async a=>{const send=(m,i)=>cbs.get(a.onProgress.id)({index:i,message:m});send({received:50,total:100},0);await new Promise(r=>D.failUpdate=r);throw 'reynr:update-failed: bad signature'},
 git_ignore_file:a=>{D.large=D.large.filter(f=>f.path!==a.filePath);return null},
 report_info:()=>({os:'macOS 27.2 (aarch64)',git:'git version 2.50.1',clis:[['claude','2.1.355 (Claude Code)']]}),read_usage:()=>[],
 gh_pr_status:()=>({installed:false,authenticated:false,pr:null}),
 team_board:()=>({requests:[],notes:[],guided:[]}),
};
window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main',windowLabel:'main'}},
 transformCallback(cb){const id=n++;cbs.set(id,cb);return id},unregisterCallback(id){cbs.delete(id)},convertFileSrc:x=>x,
 async invoke(cmd,a={}){ if(cmd==='plugin:event|listen'){const id=n++;ls.set(id,{event:a.event,handler:a.handler});return id}
  if(cmd==='plugin:event|unlisten'){ls.delete(a.eventId);return}
  if(H[cmd]){D.calls.push([cmd,a]);return structuredClone(await H[cmd](a))} D.calls.push([cmd,a]); return null}};
window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(e,id){ls.delete(id)}};
// screens written like a coding CLI; example data
const g='\x1b[38;2;95;206;134m',d='\x1b[90m',w='\x1b[97m',m='\x1b[38;2;155;227;216m',r='\x1b[0m',x='\r\n';
const L=(ko?{a:['이메일 로그인 화면을 만들어 줘.','로그인 화면을 만들었습니다.'],b:['가격표를 요금제 3개로 다시 써 줘.','요금제를 3개로 줄이고 표를 다시 짰습니다.'],c:['쿠폰을 쓰면 결제 금액이 틀려. 고쳐 줘.','할인을 합계에 먼저 적용하도록 고쳤습니다.'],t:'테스트 24개 통과'}:{a:['Build an email sign-in screen.','Built the sign-in screen.'],b:['Rewrite pricing with three plans.','Cut it to three plans and rebuilt the table.'],c:['Totals are wrong with a coupon. Fix it.','The discount now applies before the total.'],t:'24 tests passed'});
D.lines={s1:[`${m}> ${w}${L.a[0]}${r}`,'',`${g}+${r} Write  ${d}src/pages/Login.tsx${r}`,`${g}+${r} Edit   ${d}src/lib/auth.ts${r}`,`${g}+${r} Run    ${d}npm test${r}`,`  ${d}${L.t}${r}`,'',L.a[1]],
 s2:[`${m}> ${w}${L.b[0]}${r}`,'',`${g}+${r} Read   ${d}src/data/plans.ts${r}`,`${g}+${r} Edit   ${d}src/data/plans.ts${r}`,`${g}+${r} Edit   ${d}src/pages/Pricing.tsx${r}`,'',L.b[1]],
 s3:[`${m}> ${w}${L.c[0]}${r}`,'',`${g}+${r} Read   ${d}src/lib/checkout.ts${r}`,`${g}+${r} Edit   ${d}src/lib/checkout.ts${r}`,`${g}+${r} Edit   ${d}src/lib/checkout.test.ts${r}`,`${g}+${r} Run    ${d}npm test${r}`,`  ${d}${L.t}${r}`,'',L.c[1]]};
D.full=()=>{for(const k in D.lines)D.screens[k]='\r\n'+D.lines[k].map(l=>'  '+l).join(x)+x};
D.full();
})
