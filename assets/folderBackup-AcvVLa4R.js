import{n as e}from"./rolldown-runtime-COiEfhsA.js";import{$t as t,Bt as n,Jt as r,Lt as i,Pt as a,Qt as o,Vt as s,Zt as c,cn as l,en as u,qt as d,sn as ee,sr as te,tn as f,yt as p}from"./index-Do7cPG6T.js";import"./defaults-4nnLtmX6.js";import{r as m}from"./store-ioqLWa01.js";import{t as h}from"./toast-zU0jq23L.js";var ne=e({startFolderBackup:()=>ce}),g=3e4,re=`blankleaf-backup-folder`,_=crypto.randomUUID().slice(0,8),v=()=>`blankleaf-backup-latest-${_}.json`,y=()=>`blankleaf-backup-previous-${_}.json`,b=e=>ee(e).replace(`blankleaf-backup-`,`blankleaf-auto-${_}-`),x=e=>RegExp(`^blankleaf-auto-${_}-\\d{4}-\\d{2}-\\d{2}\\.json$`).test(e),S=/^[a-z0-9]+$/,C=`blankleaf-backup-previous.json`,w=/^blankleaf-auto-\d{4}-\d{2}-\d{2}\.json$/,T=/^blankleaf-backup-latest(-[a-z0-9]+)?\.json$/,E=`Blankleaf can’t write to that folder — choose it again.`,D=()=>window.showDirectoryPicker,O=e=>({load:async()=>(await e.kv.get(`backupFolder`))?.value??null,save:async t=>{t?await c(e,`backupFolder`,t):await e.kv.delete(`backupFolder`)}}),k=null,A=null,j,M=!1,N=g,P=null,F=null,I=!1,L=e=>p.setState(e);async function R(e,t,n){let r=await(await e.getFileHandle(t,{create:!0})).createWritable();await r.write(n),await r.close()}async function ie(e){let t=[];for await(let n of e.keys())x(n)&&t.push(n);let n=t.sort().slice(0,Math.max(0,t.length-7));await Promise.all(n.map(t=>e.removeEntry(t)))}var z=()=>Object.values(m().getState().notes).some(e=>e.locked||e.content.trim()&&e.content!==`# Welcome to Blankleaf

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
`),B=()=>{F?.postMessage(`changed`)};function V(e,t=`Resume`){clearTimeout(j),j=void 0,I=!1,L({status:`paused`}),h(e,{tone:`warn`,durationMs:0,action:{label:t,run:()=>void H()}})}async function H(){await $()===`refused`&&h(E,{tone:`warn`,durationMs:0,action:{label:`Choose folder`,run:()=>void Q()}})}async function U(e){let t=A;if(!t||p.getState().status!==`on`)return`cantWrite`;if(!z())return`nothing`;M=!1;try{let{text:n,oldestLeftOut:r}=await a(e),i=await d(),o=i?await u(n,i):n;await R(t,v(),o),await R(t,b(e),o),await ie(t);let c=await d();return(c?.salt??null)!==(i?.salt??null)&&G(),await X(t,c,[v(),b(e)]),await ae(t,c),await s(e),L({savedAt:e,oldestLeftOut:r}),I=!1,`saved`}catch(e){M=!0;let t=e instanceof DOMException?e.name:``;return console.error(`Blankleaf: automatic backup failed`,e),t===`NotFoundError`?(A=null,await k?.save(null),V(`Your backup folder was moved or deleted. Choose it again.`,`Choose folder`),`cantWrite`):t===`NotAllowedError`||t===`SecurityError`?(V(`Automatic backup needs your permission again.`),`cantWrite`):(I||h(`Automatic backup couldn’t save. It will try again.`,{tone:`warn`}),I=!0,G(),`failed`)}}function W(e=Date.now()){clearTimeout(j),j=void 0;let t=(P??Promise.resolve()).then(()=>U(e));return P=t.then(()=>{}),t}function G(){M=!0,j===void 0&&p.getState().status===`on`&&(j=setTimeout(()=>{j=void 0,W()},N))}var K=e=>e===v()||e===y()||x(e)||e===`blankleaf-backup-latest.json`||e===C||w.test(e);async function q(e,n,r){let i=0,a=[];for await(let t of e.keys())K(t)&&a.push(t);for(let s of a)try{let i=await(await(await e.getFileHandle(s,{create:!1})).getFile()).text(),a=null;if(f(i)){if(r&&o(i)===r.salt)continue;a=n?await t(i,n).catch(()=>null):null}else if(l(i)){if(!r)continue;a=i}if(a===null)continue;await R(e,s,r?await u(a,r):a)}catch(e){console.error(`Blankleaf: could not re-encrypt ${s}`,e),i++}return i}var J;async function ae(e,t){let n=t?.salt??null;t&&J!==n&&await q(e,null,t)===0&&(J=n)}function oe(e,t){let n;try{n=JSON.parse(e)}catch{return null}if(!n||!Array.isArray(n.notes))return null;let r=!1,i=n.notes.map(e=>{let n=typeof e?.id==`string`?t.get(e.id):void 0;return!n||e?.locked&&!e.content?e:(r=!0,n)}),a={...n,notes:i};if(Array.isArray(n.versions)){let e=n.versions,i=e.filter(e=>!(typeof e?.noteId==`string`&&t.has(e.noteId)));i.length<e.length&&(r=!0),i.length?a.versions=i:delete a.versions}return r?JSON.stringify(a,null,2):null}var Y;async function X(e,n,r){let i=new Map(Object.values(m().getState().notes).filter(e=>e.locked).map(e=>[e.id,e])),a=[...i.keys()].sort().join(` `);if(a===Y)return;let s=!1,c=[];if(i.size)for await(let t of e.keys())K(t)&&!r.includes(t)&&c.push(t);for(let r of c)try{let a=await(await(await e.getFileHandle(r,{create:!1})).getFile()).text(),s=null;f(a)?n&&o(a)===n.salt&&(s=await t(a,n).catch(()=>null)):s=l(a)?a:null;let c=s===null?null:oe(s,i);if(c===null)continue;await R(e,r,n?await u(c,n):c)}catch(e){console.error(`Blankleaf: could not take a locked note’s text out of ${r}`,e),s=!0}s||(Y=a)}function se(e,t){let n=A;return n?(P=(P??Promise.resolve()).then(async()=>{let r=await q(n,e,t).catch(()=>1);J=r?void 0:t?.salt??null,Y=void 0,r&&h(`${r===1?`A backup`:`${r} backups`} in “${n.name}” couldn’t be re-encrypted. Back up now to replace ${r===1?`it`:`them`}.`,{tone:`warn`,action:{label:`Back up now`,run:()=>void W()}})}),P):Promise.resolve()}async function ce(e,t,i=O(t),a=g){N=a,k=i,A=null,J=void 0,Y=void 0,M=!1,P=null,I=!1,L({savedAt:n(),oldestLeftOut:0,folderName:null,status:D()?`off`:`unsupported`});let o=e.subscribe((e,t)=>{e.notes!==t.notes&&G()}),s=()=>{document.visibilityState===`hidden`&&M&&W()};document.addEventListener(`visibilitychange`,s);let c=r(se);return F=typeof BroadcastChannel>`u`?null:new BroadcastChannel(re),F&&(F.onmessage=()=>void Z()),D()&&(_=await le(t),await Z()),()=>{c(),F?.close(),F=null,o(),document.removeEventListener(`visibilitychange`,s),clearTimeout(j),j=void 0}}async function le(e){let t=crypto.randomUUID().slice(0,8);try{return await e.transaction(`rw`,e.kv,async()=>{let n=(await e.kv.get(`backupInstall`))?.value;return typeof n==`string`&&S.test(n)?n:(await e.kv.put({key:`backupInstall`,value:t}),t)})}catch(e){return console.error(`Blankleaf: could not keep this browser’s backup id`,e),t}}async function Z(){let e=await k?.load().catch(()=>null);e?(A=e,Y=void 0,L({folderName:e.name}),await e.queryPermission({mode:`readwrite`}).catch(()=>`denied`)===`granted`?(L({status:`on`}),G()):V(`Automatic backup is paused until you allow it again.`)):(clearTimeout(j),j=void 0,A=null,L({status:D()?`off`:`unsupported`,folderName:null}))}async function ue(e,t){try{return await(await(await e.getFileHandle(t,{create:!1})).getFile()).text()}catch{return null}}async function de(e){try{let t=[];for await(let n of e.keys())T.test(n)&&t.push(n);let n=null;for(let r of t){let t=await e.getFileHandle(r,{create:!1}).then(e=>e.getFile()).catch(()=>null);t&&(!n||t.lastModified>n.lastModified)&&(n=t)}return n&&{name:n.name,text:await n.text()}}catch{return null}}async function Q(){let e=D();if(!e)return;let t;try{t=await e.call(window,{mode:`readwrite`,id:`blankleaf-backup`})}catch(e){if(e instanceof DOMException&&e.name===`AbortError`)return;throw e}if(!await d()&&await te.getState().ask(`folder`)===`cancel`)return;let n=await ue(t,v()),r=await de(t);if(A=t,J=void 0,Y=void 0,await k?.save(t),B(),L({status:`on`,folderName:t.name}),n!==null){let e=await d(),r=e&&!f(n)&&l(n);await R(t,y(),r?await u(n,e):n)}if(r&&!z()){let e=new File([r.text],r.name,{type:`application/json`});h(`This folder already has a backup. Restore your notes from it?`,{durationMs:0,action:{label:`Restore`,run:()=>void i([e])}})}else await W(),h(`Automatic backup is on. Saving to “${t.name}”.`)}var fe=()=>A!==null;async function $(){return A?await A.requestPermission({mode:`readwrite`}).catch(()=>`denied`)===`granted`?(L({status:`on`}),W()):`refused`:Q().then(()=>null)}async function pe(){clearTimeout(j),j=void 0,A=null,await k?.save(null),B(),L({status:`off`,folderName:null})}export{fe as a,ne as i,W as n,$ as o,Q as r,pe as s,E as t};