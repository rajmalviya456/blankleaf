import{n as e}from"./rolldown-runtime-COiEfhsA.js";import{$t as t,Dt as n,Gt as r,Ht as i,Kt as a,Mn as o,Mt as s,Qt as c,Rt as l,Ut as u,Wt as d,ft as f,jt as p,wt as ee,zt as m}from"./index-HO3X6eGL.js";import"./defaults-4nnLtmX6.js";import{r as h}from"./store-CRsjUbSj.js";import{t as g}from"./toast-zU0jq23L.js";var te=e({startFolderBackup:()=>se}),_=3e4,v=`blankleaf-backup-folder`,y=crypto.randomUUID().slice(0,8),b=()=>`blankleaf-backup-latest-${y}.json`,x=()=>`blankleaf-backup-previous-${y}.json`,S=e=>c(e).replace(`blankleaf-backup-`,`blankleaf-auto-${y}-`),C=e=>RegExp(`^blankleaf-auto-${y}-\\d{4}-\\d{2}-\\d{2}\\.json$`).test(e),w=/^[a-z0-9]+$/,T=`blankleaf-backup-previous.json`,E=/^blankleaf-auto-\d{4}-\d{2}-\d{2}\.json$/,D=/^blankleaf-backup-latest(-[a-z0-9]+)?\.json$/,O=`Blankleaf can’t write to that folder — choose it again.`,k=()=>window.showDirectoryPicker,ne=e=>({load:async()=>(await e.kv.get(`backupFolder`))?.value??null,save:async t=>{t?await i(e,`backupFolder`,t):await e.kv.delete(`backupFolder`)}}),A=null,j=null,M,N=!1,P=_,F=null,I=null,L=e=>f.setState(e);async function R(e,t,n){let r=await(await e.getFileHandle(t,{create:!0})).createWritable();await r.write(n),await r.close()}async function re(e){let t=[];for await(let n of e.keys())C(n)&&t.push(n);let n=t.sort().slice(0,Math.max(0,t.length-7));await Promise.all(n.map(t=>e.removeEntry(t)))}var z=()=>Object.values(h().getState().notes).some(e=>e.locked||e.content.trim()&&e.content!==`# Welcome to Blankleaf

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
`),B=()=>{I?.postMessage(`changed`)};function V(e,t=`Resume`){clearTimeout(M),M=void 0,L({status:`paused`}),g(e,{tone:`warn`,durationMs:0,action:{label:t,run:()=>void H()}})}async function H(){await $()===`refused`&&g(O,{tone:`warn`,durationMs:0,action:{label:`Choose folder`,run:()=>void Q()}})}async function U(e){let t=j;if(!t||f.getState().status!==`on`)return`cantWrite`;if(!z())return`nothing`;N=!1;try{let{text:n,oldestLeftOut:i}=await ee(e),a=await l(),o=a?await r(n,a):n;await R(t,b(),o),await R(t,S(e),o),await re(t);let c=await l();return(c?.salt??null)!==(a?.salt??null)&&G(),await ae(t,c,[b(),S(e)]),await Y(t,c),await s(e),L({savedAt:e,oldestLeftOut:i}),`saved`}catch(e){N=!0;let t=e instanceof DOMException?e.name:``;return console.error(`Blankleaf: automatic backup failed`,e),t===`NotFoundError`?(j=null,await A?.save(null),V(`Your backup folder was moved or deleted. Choose it again.`,`Choose folder`),`cantWrite`):t===`NotAllowedError`||t===`SecurityError`?(V(`Automatic backup needs your permission again.`),`cantWrite`):(g(`Automatic backup couldn’t save. It will try again.`,{tone:`warn`}),G(),`failed`)}}function W(e=Date.now()){clearTimeout(M),M=void 0;let t=(F??Promise.resolve()).then(()=>U(e));return F=t.then(()=>{}),t}function G(){N=!0,M===void 0&&f.getState().status===`on`&&(M=setTimeout(()=>{M=void 0,W()},P))}var K=e=>e===b()||e===x()||C(e)||e===`blankleaf-backup-latest.json`||e===T||E.test(e);async function q(e,n,i){let o=0,s=[];for await(let t of e.keys())K(t)&&s.push(t);for(let c of s)try{let o=await(await(await e.getFileHandle(c,{create:!1})).getFile()).text(),s=null;if(a(o)){if(i&&u(o)===i.salt)continue;s=n?await d(o,n).catch(()=>null):null}else if(t(o)){if(!i)continue;s=o}if(s===null)continue;await R(e,c,i?await r(s,i):s)}catch(e){console.error(`Blankleaf: could not re-encrypt ${c}`,e),o++}return o}var J;async function Y(e,t){let n=t?.salt??null;t&&J!==n&&await q(e,null,t)===0&&(J=n)}function ie(e,t){let n;try{n=JSON.parse(e)}catch{return null}if(!n||!Array.isArray(n.notes))return null;let r=!1,i=n.notes.map(e=>{let n=typeof e?.id==`string`?t.get(e.id):void 0;return!n||e?.locked&&!e.content?e:(r=!0,n)}),a={...n,notes:i};if(Array.isArray(n.versions)){let e=n.versions,i=e.filter(e=>!(typeof e?.noteId==`string`&&t.has(e.noteId)));i.length<e.length&&(r=!0),i.length?a.versions=i:delete a.versions}return r?JSON.stringify(a,null,2):null}var X;async function ae(e,n,i){let o=new Map(Object.values(h().getState().notes).filter(e=>e.locked).map(e=>[e.id,e])),s=[...o.keys()].sort().join(` `);if(s===X)return;let c=!1,l=[];if(o.size)for await(let t of e.keys())K(t)&&!i.includes(t)&&l.push(t);for(let i of l)try{let s=await(await(await e.getFileHandle(i,{create:!1})).getFile()).text(),c=null;a(s)?n&&u(s)===n.salt&&(c=await d(s,n).catch(()=>null)):c=t(s)?s:null;let l=c===null?null:ie(c,o);if(l===null)continue;await R(e,i,n?await r(l,n):l)}catch(e){console.error(`Blankleaf: could not take a locked note’s text out of ${i}`,e),c=!0}c||(X=s)}function oe(e,t){let n=j;return n?(F=(F??Promise.resolve()).then(async()=>{let r=await q(n,e,t).catch(()=>1);J=r?void 0:t?.salt??null,X=void 0,r&&g(`${r===1?`A backup`:`${r} backups`} in “${n.name}” couldn’t be re-encrypted. Back up now to replace ${r===1?`it`:`them`}.`,{tone:`warn`,action:{label:`Back up now`,run:()=>void W()}})}),F):Promise.resolve()}async function se(e,t,n=ne(t),r=_){P=r,A=n,j=null,J=void 0,X=void 0,N=!1,F=null,L({savedAt:p(),oldestLeftOut:0,folderName:null,status:k()?`off`:`unsupported`});let i=e.subscribe((e,t)=>{e.notes!==t.notes&&G()}),a=()=>{document.visibilityState===`hidden`&&N&&W()};document.addEventListener(`visibilitychange`,a);let o=m(oe);return I=typeof BroadcastChannel>`u`?null:new BroadcastChannel(v),I&&(I.onmessage=()=>void Z()),k()&&(y=await ce(t),await Z()),()=>{o(),I?.close(),I=null,i(),document.removeEventListener(`visibilitychange`,a),clearTimeout(M),M=void 0}}async function ce(e){let t=crypto.randomUUID().slice(0,8);try{return await e.transaction(`rw`,e.kv,async()=>{let n=(await e.kv.get(`backupInstall`))?.value;return typeof n==`string`&&w.test(n)?n:(await e.kv.put({key:`backupInstall`,value:t}),t)})}catch(e){return console.error(`Blankleaf: could not keep this browser’s backup id`,e),t}}async function Z(){let e=await A?.load().catch(()=>null);e?(j=e,X=void 0,L({folderName:e.name}),await e.queryPermission({mode:`readwrite`}).catch(()=>`denied`)===`granted`?(L({status:`on`}),G()):V(`Automatic backup is paused until you allow it again.`)):(clearTimeout(M),M=void 0,j=null,L({status:k()?`off`:`unsupported`,folderName:null}))}async function le(e,t){try{return await(await(await e.getFileHandle(t,{create:!1})).getFile()).text()}catch{return null}}async function ue(e){try{let t=[];for await(let n of e.keys())D.test(n)&&t.push(n);let n=null;for(let r of t){let t=await e.getFileHandle(r,{create:!1}).then(e=>e.getFile()).catch(()=>null);t&&(!n||t.lastModified>n.lastModified)&&(n=t)}return n&&{name:n.name,text:await n.text()}}catch{return null}}async function Q(){let e=k();if(!e)return;let i;try{i=await e.call(window,{mode:`readwrite`,id:`blankleaf-backup`})}catch(e){if(e instanceof DOMException&&e.name===`AbortError`)return;throw e}if(!await l()&&await o.getState().ask(`folder`)===`cancel`)return;let s=await le(i,b()),c=await ue(i);if(j=i,J=void 0,X=void 0,await A?.save(i),B(),L({status:`on`,folderName:i.name}),s!==null){let e=await l(),n=e&&!a(s)&&t(s);await R(i,x(),n?await r(s,e):s)}if(c&&!z()){let e=new File([c.text],c.name,{type:`application/json`});g(`This folder already has a backup. Restore your notes from it?`,{durationMs:0,action:{label:`Restore`,run:()=>void n([e])}})}else await W(),g(`Automatic backup is on. Saving to “${i.name}”.`)}var de=()=>j!==null;async function $(){return j?await j.requestPermission({mode:`readwrite`}).catch(()=>`denied`)===`granted`?(L({status:`on`}),W()):`refused`:Q().then(()=>null)}async function fe(){clearTimeout(M),M=void 0,j=null,await A?.save(null),B(),L({status:`off`,folderName:null})}export{de as a,te as i,W as n,$ as o,Q as r,fe as s,O as t};