import{i as e}from"./rolldown-runtime-9C0vUP4u.js";import{$r as t,J as n,Lr as r,Tt as i,ei as a,q as o,wt as s,yn as c}from"./index-BGyhtrbb.js";import{i as l,t as u}from"./react-D3JKCCEK.js";import{a as d}from"./media-Bb-Yk69y.js";import{t as f}from"./preload-helper-BX4g8YCu.js";import{t as p}from"./focusIsFree-CdfcheWz.js";var m=e(l(),1),h=[{id:`smileys`,label:`Smileys`,icon:`😀`,group:0},{id:`people`,label:`People`,icon:`👋`,group:1},{id:`animals`,label:`Animals & nature`,icon:`🐻`,group:3},{id:`food`,label:`Food & drink`,icon:`🍔`,group:4},{id:`travel`,label:`Travel & places`,icon:`✈️`,group:5},{id:`activities`,label:`Activities`,icon:`⚽`,group:6},{id:`objects`,label:`Objects`,icon:`💡`,group:7},{id:`symbols`,label:`Symbols`,icon:`❤️`,group:8},{id:`flags`,label:`Flags`,icon:`🏁`,group:9}],g=[{tone:0,label:`Default`,sample:`✋`},{tone:1,label:`Light`,sample:`✋🏻`},{tone:2,label:`Medium-light`,sample:`✋🏼`},{tone:3,label:`Medium`,sample:`✋🏽`},{tone:4,label:`Medium-dark`,sample:`✋🏾`},{tone:5,label:`Dark`,sample:`✋🏿`}],_=c(()=>Promise.all([f(()=>import(`./data-o0KQcY3i.js`),[]),f(()=>import(`./emojiGroups-hmj7GwDx.js`),[])]).then(([e,{buildEmojiGroups:t,canDrawEmoji:n}])=>t(e.default,n))),v=(e,t,n)=>({id:e,label:t,items:n.trim().split(`
`).map(e=>{let[t,...n]=e.trim().split(` `),[r,i]=n.join(` `).split(` | `);return i?{char:t,name:r,tags:i.split(` `)}:{char:t,name:r}})}),y=[v(`arrows`,`Arrows`,`
→ right arrow
← left arrow
↑ up arrow
↓ down arrow
↔ left right arrow
⇒ double right arrow
⇐ double left arrow
⇔ double left right arrow
↗ up right arrow
↘ down right arrow
↩ return arrow
⟶ long right arrow`),v(`maths`,`Maths`,`
± plus minus
× times | multiply
÷ divide
≈ almost equal | approximately
≠ not equal
≤ less than or equal
≥ greater than or equal
∞ infinity
√ square root
∑ sum | sigma
π pi
° degree
% percent
‰ per mille
½ half
⅓ one third
¼ quarter
¾ three quarters
² squared | superscript two
³ cubed | superscript three
µ micro`),v(`money`,`Money`,`
€ euro
£ pound
¥ yen | yuan
₹ rupee
¢ cent
₩ won
₽ ruble
₿ bitcoin`),v(`typography`,`Typography`,`
— em dash
– en dash
… ellipsis
• bullet
· middle dot
“ left double quote
” right double quote
‘ left single quote
’ right single quote | apostrophe
« left angle quote | guillemet
» right angle quote | guillemet
§ section
¶ paragraph | pilcrow
† dagger
© copyright
® registered
™ trademark
№ numero | number`),v(`marks`,`Marks`,`
✓ check mark | tick
✔ heavy check mark
✗ cross mark
✘ heavy cross
★ black star
☆ white star
♥ heart
⚠ warning
⚡ lightning
☐ empty box
☑ checked box
● circle
○ white circle
■ square
◆ diamond
♪ music note
☀ sun
☁ cloud
☂ umbrella
☎ telephone
✉ envelope
⌘ command key
⌥ option key
⇧ shift key
⏎ return key`)];function b(e){return e.normalize(`NFD`).replace(/\p{M}/gu,``).toLowerCase().replace(/[‘’ʼ]/g,`'`).split(/[\s:,_]+/).filter(Boolean)}var x=new WeakMap;function S(e){let t=x.get(e);if(!t){let n=b(e.name),r=[...n,...(e.tags??[]).flatMap(b)];t={name:n.join(` `),nameWords:n,all:r},x.set(e,t)}return t}function C(e,t){return t.startsWith(e)?!0:e.endsWith(`s`)?t===e.slice(0,-1)||e.endsWith(`es`)&&t===e.slice(0,-2):!1}var w=e=>e.replace(/[\uFE0E\uFE0F]/g,``);function ee(e,t=[]){let n=w(e.trim());if(!n)return[];let r=b(n),i=r.join(` `),a=[...y.flatMap(e=>e.items),...t],o=e=>{if(w(e.char)===n||e.skins?.some(e=>w(e)===n))return 0;let t=S(e);return!r.length||!r.every(e=>t.all.some(t=>C(e,t)))?-1:t.name===i?1:t.name.startsWith(i)?2:r.every(e=>t.nameWords.some(t=>C(e,t)))?3:4};return a.map((e,t)=>({s:e,i:t,rank:o(e)})).filter(e=>e.rank>=0).sort((e,t)=>e.rank-t.rank||e.i-t.i).map(e=>e.s)}var T=u(),E=e=>({value:e.value,from:e.selectionStart??e.value.length,to:e.selectionEnd??e.value.length}),D=[...y.map(e=>({id:e.id,label:e.label})),{id:`emoji`,label:`Emoji`}];function O(e,t,n){if(e.target.getAttribute(`role`)!==`tab`)return;let r=e.currentTarget.querySelectorAll(`[role="tab"]`),i=r.length-1,a=e.key===`ArrowRight`?t===i?0:t+1:e.key===`ArrowLeft`?t<=0?i:t-1:e.key===`Home`?0:e.key===`End`?i:-1;a<0||(e.preventDefault(),n(a),r[a]?.focus())}var k=5;function A({items:e,label:t,list:n,onPick:r}){let i=d()?6:8,a=m.useRef(null),[o,s]=m.useState({list:n,at:0}),c=o.list===n?Math.min(o.at,e.length-1):0;if(m.useLayoutEffect(()=>{a.current&&(a.current.scrollTop=0)},[n]),!e.length)return null;let l=[];for(let t=0;t<e.length;t+=i)l.push(e.slice(t,t+i));let u=e.length-1,f=u-u%i,p=(e,t)=>e+i*t<=u?e+i*t:e>=f?e:Math.min(f+e%i,u),h=(e,t)=>Math.max(e-i*t,e%i),g=()=>{let e=a.current,t=e?.querySelector(`[role="row"]`)?.offsetHeight;return e&&t?Math.max(1,Math.floor(e.clientHeight/t)):k},_=(e,t,n)=>{let r=t-t%i;switch(e){case`ArrowRight`:return Math.min(t+1,u);case`ArrowLeft`:return Math.max(t-1,0);case`ArrowDown`:return p(t,1);case`ArrowUp`:return h(t,1);case`PageDown`:return p(t,g());case`PageUp`:return h(t,g());case`Home`:return n?0:r;case`End`:return n?u:Math.min(r+i-1,u)}};return T.jsx(`div`,{ref:a,role:`grid`,"aria-label":t,onKeyDown:e=>{let t=Number(e.target.dataset.index);if(Number.isNaN(t)||e.altKey||e.shiftKey)return;let n=_(e.key,t,e.ctrlKey||e.metaKey);n!==void 0&&(e.preventDefault(),a.current?.querySelector(`[data-index="${n}"]`)?.focus())},className:`flex max-h-56 flex-col gap-0.5 overflow-y-auto ${l.length>2?`max-sm:min-h-24`:``}`,children:l.map((e,t)=>T.jsx(`div`,{role:`row`,className:`grid gap-0.5 ${i===6?`grid-cols-6`:`grid-cols-8`}`,children:e.map((e,a)=>{let o=t*i+a;return T.jsx(`div`,{role:`gridcell`,children:T.jsx(`button`,{type:`button`,tabIndex:o===c?0:-1,"data-index":o,"aria-label":e.name,title:e.name,onFocus:()=>s(e=>e.list===n&&e.at===o?e:{list:n,at:o}),onClick:()=>r(e),className:`grid h-9 w-full place-items-center rounded text-ui-18 text-fg hover:bg-bg-hover max-sm:min-h-11`,children:e.char})},e.char+e.name)})},t))})}function j({open:e,view:c,fieldRef:l}){let[u,d]=m.useState(y[0].id),[f,v]=m.useState(`smileys`),[b,x]=m.useState(``),[S,C]=m.useState(null),[w,k]=m.useState(!1),[j,M]=m.useState(``),N=m.useRef(null),P=m.useRef(null),F=m.useRef({done:[],undone:[]}),I=m.useRef(void 0),L=a(e=>e.settings.emojiSkinTone),R=m.useId(),[z,B]=m.useState(e);e!==z&&(B(e),e||(x(``),M(``))),m.useEffect(()=>{if(!e||S)return;let t=!0;return _().then(e=>{t&&(C(e),k(!1))},()=>t&&k(!0)),()=>{t=!1}},[e,S]);let V=S?.flatMap(e=>e.items)??[],H=u===`emoji`,U=b.trim(),W=(U?ee(b,V):H?S?.find(e=>e.id===f)?.items??[]:y.find(e=>e.id===u)?.items??[]).map(e=>function(e,t){let n=t>0?e.skins?.[t-1]:void 0;return n?{...e,char:n}:e}(e,L)),te=!!S&&(H||!!U&&W.some(e=>e.skins)),G=m.useCallback(e=>M(t=>t===e?`${e} `:e),[]),K=W.length;m.useEffect(()=>{if(U)return I.current=setTimeout(()=>G(K===1?`1 result`:K?`${K} results`:`Nothing called “${U}”`),500),()=>clearTimeout(I.current)},[U,K,G]);let ne=e=>{let t=l.current?.isConnected?l.current:null;if(t)F.current.done.push(E(t)),F.current.undone=[],function(e,t){let n=e.value.length;e.setRangeText(t,e.selectionStart??n,e.selectionEnd??n,`end`),e.dispatchEvent(new InputEvent(`input`,{bubbles:!0,inputType:`insertText`,data:t}))}(t,e.char);else if(c)c.dispatch(c.state.replaceSelection(e.char),{userEvent:`input`});else return;clearTimeout(I.current),G(`Inserted ${e.name}`)},re=e=>{if(e.target===P.current||e.altKey||!(e.metaKey||e.ctrlKey))return;let t=e.key.toLowerCase(),n=t===`z`&&!e.shiftKey,r=t===`z`&&e.shiftKey||t===`y`&&e.ctrlKey&&!e.shiftKey;if(!n&&!r)return;e.preventDefault();let a=l.current?.isConnected?l.current:null;if(!a){c&&(n?i:s)(c);return}let o=F.current,[u,d]=n?[o.done,o.undone]:[o.undone,o.done],f=u.pop();f&&(d.push(E(a)),function(e,t,n){e.setRangeText(t.value,0,e.value.length),e.setSelectionRange(t.from,t.to),e.dispatchEvent(new InputEvent(`input`,{bubbles:!0,inputType:n}))}(a,f,n?`historyUndo`:`historyRedo`))},q=e=>`${R}group-${e}`,J=e=>`${R}category-${e}`,Y=`${R}group-panel`,X=`${R}category-panel`,Z=(e,t)=>T.jsx(A,{items:W,label:e,list:t,onPick:ne}),Q=te&&T.jsxs(`div`,{role:`group`,"aria-label":`Skin tone`,className:`flex flex-wrap items-center gap-1`,children:[T.jsx(`span`,{"aria-hidden":`true`,className:`mr-auto px-1 text-ui-12 text-fg-muted max-sm:hidden`,children:`Skin tone`}),g.map(e=>T.jsx(`button`,{type:`button`,"aria-pressed":L===e.tone,"aria-label":e.label,title:e.label,onClick:()=>t().getState().updateSettings({emojiSkinTone:e.tone}),className:`grid size-7 place-items-center rounded text-ui-15 hover:bg-bg-hover aria-pressed:bg-accent-soft aria-pressed:ring-1 aria-pressed:ring-accent max-sm:size-11`,children:T.jsx(`span`,{"aria-hidden":`true`,children:e.sample})},e.tone))]}),$=(H||U)&&!S&&T.jsx(`p`,{role:`status`,className:`px-1 text-ui-12 text-fg-faint`,children:w?`Couldn’t load emoji. Close and open again to retry.`:`Loading emoji…`});return T.jsx(n,{children:T.jsxs(o,{"aria-label":`Insert symbol or emoji`,align:`start`,sideOffset:4,collisionPadding:8,sticky:`always`,ref:N,onKeyDown:re,onEscapeKeyDown:e=>{r(e)&&e.preventDefault()},onCloseAutoFocus:e=>{e.preventDefault();let t=l.current?.isConnected?l.current:c;l.current=null,F.current={done:[],undone:[]};let n=document.activeElement;(p(n)||N.current?.contains(n))&&t?.focus()},className:`z-50 flex max-h-[var(--radix-popover-content-available-height)] w-[min(320px,calc(100vw-16px))] flex-col gap-2 overflow-y-auto rounded-md border border-border bg-bg-elev p-2 shadow-lg`,children:[T.jsx(`input`,{ref:P,type:`search`,autoFocus:!0,"aria-label":`Find a symbol`,placeholder:`Find a symbol: arrow, euro, check…`,value:b,onChange:e=>x(e.target.value),className:`h-8 rounded border border-border-field bg-bg px-2 text-ui-13 text-fg outline-none focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-soft)] max-sm:h-11`}),U?T.jsxs(T.Fragment,{children:[Q,$,Z(`Results`,`find:${U}`),!W.length&&T.jsxs(`p`,{"aria-hidden":`true`,className:`px-1 text-ui-12 text-fg-faint`,children:[`Nothing called “`,U,`”.`]})]}):T.jsxs(T.Fragment,{children:[T.jsx(`div`,{role:`tablist`,"aria-label":`Symbol groups`,onKeyDown:e=>O(e,D.findIndex(e=>e.id===u),e=>d(D[e].id)),className:`flex flex-wrap gap-1`,children:D.map(e=>T.jsx(`button`,{type:`button`,role:`tab`,id:q(e.id),"aria-selected":u===e.id,"aria-controls":Y,tabIndex:u===e.id?0:-1,onClick:()=>d(e.id),className:`rounded px-2 py-0.5 text-ui-12 text-fg-muted hover:bg-bg-hover aria-selected:bg-accent-soft aria-selected:font-medium aria-selected:text-fg max-sm:min-h-11 max-sm:min-w-11`,children:e.label},e.id))}),T.jsx(`div`,{role:`tabpanel`,id:Y,"aria-labelledby":q(u),className:`flex min-h-0 flex-col gap-2`,children:H?T.jsxs(T.Fragment,{children:[T.jsx(`div`,{role:`tablist`,"aria-label":`Emoji categories`,onKeyDown:e=>O(e,h.findIndex(e=>e.id===f),e=>v(h[e].id)),className:`flex justify-between max-sm:flex-wrap max-sm:justify-start max-sm:gap-1`,children:h.map(e=>T.jsx(`button`,{type:`button`,role:`tab`,id:J(e.id),"aria-selected":f===e.id,"aria-controls":X,tabIndex:f===e.id?0:-1,"aria-label":e.label,title:e.label,onClick:()=>v(e.id),className:`grid size-8 place-items-center rounded text-ui-16 hover:bg-bg-hover aria-selected:bg-accent-soft aria-selected:ring-1 aria-selected:ring-accent max-sm:size-11`,children:T.jsx(`span`,{"aria-hidden":`true`,children:e.icon})},e.id))}),T.jsxs(`div`,{role:`tabpanel`,id:X,"aria-labelledby":J(f),className:`flex min-h-0 flex-col gap-2`,children:[Q,$,Z(h.find(e=>e.id===f)?.label??``,`emoji:${f}`)]})]}):Z(D.find(e=>e.id===u)?.label??``,`group:${u}`)})]}),T.jsx(`p`,{role:`status`,className:`sr-only`,children:j})]})})}export{j as SymbolPopover,h as t};