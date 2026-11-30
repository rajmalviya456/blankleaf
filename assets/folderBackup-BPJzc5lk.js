import{n as e}from"./rolldown-runtime-COiEfhsA.js";import{$t as t,Gt as n,Ht as r,Kt as i,Mt as a,Ot as o,Qt as s,Rn as c,Rt as l,Tt as u,Ut as d,Wt as f,jt as p,ut as m,zt as ee}from"./index-uR89gI-q.js";import"./defaults-4nnLtmX6.js";import{r as h}from"./store-B5zE8sxK.js";import{t as g}from"./toast-zU0jq23L.js";var te=e({startFolderBackup:()=>ce}),_=3e4,v=`blankleaf-backup-folder`,y=crypto.randomUUID().slice(0,8),b=()=>`blankleaf-backup-latest-${y}.json`,x=()=>`blankleaf-backup-previous-${y}.json`,S=e=>s(e).replace(`blankleaf-backup-`,`blankleaf-auto-${y}-`),C=e=>RegExp(`^blankleaf-auto-${y}-\\d{4}-\\d{2}-\\d{2}\\.json$`).test(e),ne=/^[a-z0-9]+$/,w=`blankleaf-backup-previous.json`,re=/^blankleaf-auto-\d{4}-\d{2}-\d{2}\.json$/,T=/^blankleaf-backup-latest(-[a-z0-9]+)?\.json$/,E=`Blankleaf can’t write to that folder — choose it again.`,D=()=>window.showDirectoryPicker,O=e=>({load:async()=>(await e.kv.get(`backupFolder`))?.value??null,save:async t=>{t?await r(e,`backupFolder`,t):await e.kv.delete(`backupFolder`)}}),k=null,A=null,j,M=!1,N=_,P=null,F=null,I=!1,L=e=>m.setState(e);async function R(e,t,n){let r=await(await e.getFileHandle(t,{create:!0})).createWritable();await r.write(n),await r.close()}async function z(e){let t=[];for await(let n of e.keys())C(n)&&t.push(n);let n=t.sort().slice(0,Math.max(0,t.length-7));await Promise.all(n.map(t=>e.removeEntry(t)))}var B=()=>Object.values(h().getState().notes).some(e=>e.locked||e.content.trim()&&e.content!==`# Welcome to Blankleaf

This is a **sample note**. Change anything, it's yours, and delete it when you're done.
Everything saves in this browser as you type. Nothing leaves your device unless you share it.

## A checklist

Tick the boxes in the preview.

- [x] Open Blankleaf
- [ ] Write something
- [ ] Share a note with an encrypted link

## A diagram

\`\`\`mermaid
flowchart LR
  Idea --> Draft --> Share
\`\`\`

## Code

\`\`\`js
const greet = (name) => \`Hello, \${name}!\`
\`\`\`

\`\`\`python
def greet(name):
    return f"Hello, {name}!"
\`\`\`

## Math

$$
e^{i\\pi} + 1 = 0
$$

## Keys

| Keys | What it does |
| --- | --- |
| Ctrl/⌘ K | Command palette |
| Alt N (⌃⌥N on a Mac) | New note |
| Ctrl/⌘ Shift F | Search all notes |
| Ctrl/⌘ / | All keyboard shortcuts |

Back up now and then: Settings → Data → Export, or pick a backup folder there.
`),V=()=>{F?.postMessage(`changed`)};function H(e,t=`Resume`){clearTimeout(j),j=void 0,I=!1,L({status:`paused`}),g(e,{tone:`warn`,durationMs:0,action:{label:t,run:()=>void U()}})}async function U(){await $()===`refused`&&g(E,{tone:`warn`,durationMs:0,action:{label:`Choose folder`,run:()=>void Q()}})}async function W(e){let t=A;if(!t||m.getState().status!==`on`)return`cantWrite`;if(!B())return`nothing`;M=!1;try{let{text:r,oldestLeftOut:i}=await u(e),o=await l(),s=o?await n(r,o):r;await R(t,b(),s),await R(t,S(e),s),await z(t);let c=await l();return(c?.salt??null)!==(o?.salt??null)&&K(),await oe(t,c,[b(),S(e)]),await ie(t,c),await a(e),L({savedAt:e,oldestLeftOut:i}),I=!1,`saved`}catch(e){M=!0;let t=e instanceof DOMException?e.name:``;return console.error(`Blankleaf: automatic backup failed`,e),t===`NotFoundError`?(A=null,await k?.save(null),H(`Your backup folder was moved or deleted. Choose it again.`,`Choose folder`),`cantWrite`):t===`NotAllowedError`||t===`SecurityError`?(H(`Automatic backup needs your permission again.`),`cantWrite`):(I||g(`Automatic backup couldn’t save. It will try again.`,{tone:`warn`}),I=!0,K(),`failed`)}}function G(e=Date.now()){clearTimeout(j),j=void 0;let t=(P??Promise.resolve()).then(()=>W(e));return P=t.then(()=>{}),t}function K(){M=!0,j===void 0&&m.getState().status===`on`&&(j=setTimeout(()=>{j=void 0,G()},N))}var q=e=>e===b()||e===x()||C(e)||e===`blankleaf-backup-latest.json`||e===w||re.test(e);async function J(e,r,a){let o=0,s=[];for await(let t of e.keys())q(t)&&s.push(t);for(let c of s)try{let o=await(await(await e.getFileHandle(c,{create:!1})).getFile()).text(),s=null;if(i(o)){if(a&&d(o)===a.salt)continue;s=r?await f(o,r).catch(()=>null):null}else if(t(o)){if(!a)continue;s=o}if(s===null)continue;await R(e,c,a?await n(s,a):s)}catch(e){console.error(`Blankleaf: could not re-encrypt ${c}`,e),o++}return o}var Y;async function ie(e,t){let n=t?.salt??null;t&&Y!==n&&await J(e,null,t)===0&&(Y=n)}function ae(e,t){let n;try{n=JSON.parse(e)}catch{return null}if(!n||!Array.isArray(n.notes))return null;let r=!1,i=n.notes.map(e=>{let n=typeof e?.id==`string`?t.get(e.id):void 0;return!n||e?.locked&&!e.content?e:(r=!0,n)}),a={...n,notes:i};if(Array.isArray(n.versions)){let e=n.versions,i=e.filter(e=>!(typeof e?.noteId==`string`&&t.has(e.noteId)));i.length<e.length&&(r=!0),i.length?a.versions=i:delete a.versions}return r?JSON.stringify(a,null,2):null}var X;async function oe(e,r,a){let o=new Map(Object.values(h().getState().notes).filter(e=>e.locked).map(e=>[e.id,e])),s=[...o.keys()].sort().join(` `);if(s===X)return;let c=!1,l=[];if(o.size)for await(let t of e.keys())q(t)&&!a.includes(t)&&l.push(t);for(let a of l)try{let s=await(await(await e.getFileHandle(a,{create:!1})).getFile()).text(),c=null;i(s)?r&&d(s)===r.salt&&(c=await f(s,r).catch(()=>null)):c=t(s)?s:null;let l=c===null?null:ae(c,o);if(l===null)continue;await R(e,a,r?await n(l,r):l)}catch(e){console.error(`Blankleaf: could not take a locked note’s text out of ${a}`,e),c=!0}c||(X=s)}function se(e,t){let n=A;return n?(P=(P??Promise.resolve()).then(async()=>{let r=await J(n,e,t).catch(()=>1);Y=r?void 0:t?.salt??null,X=void 0,r&&g(`${r===1?`A backup`:`${r} backups`} in “${n.name}” couldn’t be re-encrypted. Back up now to replace ${r===1?`it`:`them`}.`,{tone:`warn`,action:{label:`Back up now`,run:()=>void G()}})}),P):Promise.resolve()}async function ce(e,t,n=O(t),r=_){N=r,k=n,A=null,Y=void 0,X=void 0,M=!1,P=null,I=!1,L({savedAt:p(),oldestLeftOut:0,folderName:null,status:D()?`off`:`unsupported`});let i=e.subscribe((e,t)=>{e.notes!==t.notes&&K()}),a=()=>{document.visibilityState===`hidden`&&M&&G()};document.addEventListener(`visibilitychange`,a);let o=ee(se);return F=typeof BroadcastChannel>`u`?null:new BroadcastChannel(v),F&&(F.onmessage=()=>void Z()),D()&&(y=await le(t),await Z()),()=>{o(),F?.close(),F=null,i(),document.removeEventListener(`visibilitychange`,a),clearTimeout(j),j=void 0}}async function le(e){let t=crypto.randomUUID().slice(0,8);try{return await e.transaction(`rw`,e.kv,async()=>{let n=(await e.kv.get(`backupInstall`))?.value;return typeof n==`string`&&ne.test(n)?n:(await e.kv.put({key:`backupInstall`,value:t}),t)})}catch(e){return console.error(`Blankleaf: could not keep this browser’s backup id`,e),t}}async function Z(){let e=await k?.load().catch(()=>null);e?(A=e,X=void 0,L({folderName:e.name}),await e.queryPermission({mode:`readwrite`}).catch(()=>`denied`)===`granted`?(L({status:`on`}),K()):H(`Automatic backup is paused until you allow it again.`)):(clearTimeout(j),j=void 0,A=null,L({status:D()?`off`:`unsupported`,folderName:null}))}async function ue(e,t){try{return await(await(await e.getFileHandle(t,{create:!1})).getFile()).text()}catch{return null}}async function de(e){try{let t=[];for await(let n of e.keys())T.test(n)&&t.push(n);let n=null;for(let r of t){let t=await e.getFileHandle(r,{create:!1}).then(e=>e.getFile()).catch(()=>null);t&&(!n||t.lastModified>n.lastModified)&&(n=t)}return n&&{name:n.name,text:await n.text()}}catch{return null}}async function Q(){let e=D();if(!e)return;let r;try{r=await e.call(window,{mode:`readwrite`,id:`blankleaf-backup`})}catch(e){if(e instanceof DOMException&&e.name===`AbortError`)return;throw e}if(!await l()&&await c.getState().ask(`folder`)===`cancel`)return;let a=await ue(r,b()),s=await de(r);if(A=r,Y=void 0,X=void 0,await k?.save(r),V(),L({status:`on`,folderName:r.name}),a!==null){let e=await l(),o=e&&!i(a)&&t(a);await R(r,x(),o?await n(a,e):a)}if(s&&!B()){let e=new File([s.text],s.name,{type:`application/json`});g(`This folder already has a backup. Restore your notes from it?`,{durationMs:0,action:{label:`Restore`,run:()=>void o([e])}})}else await G(),g(`Automatic backup is on. Saving to “${r.name}”.`)}var fe=()=>A!==null;async function $(){return A?await A.requestPermission({mode:`readwrite`}).catch(()=>`denied`)===`granted`?(L({status:`on`}),G()):`refused`:Q().then(()=>null)}async function pe(){clearTimeout(j),j=void 0,A=null,await k?.save(null),V(),L({status:`off`,folderName:null})}export{fe as a,te as i,G as n,$ as o,Q as r,pe as s,E as t};