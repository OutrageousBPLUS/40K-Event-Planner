/* 40K Event Tracker - keeps a copy of the app on this device so it opens with no connection.
   Upload this next to index.html. Event data is NOT handled here (Firestore does that). */
const FBV='10.12.2';                      // must match FBV in index.html
const CACHE='40k-app-'+FBV+'-2';
const PAGE=new URL('index.html',self.registration.scope).href;
const SDK=['app','auth','firestore'].map(n=>`https://www.gstatic.com/firebasejs/${FBV}/firebase-${n}.js`);

self.addEventListener('install',e=>e.waitUntil((async()=>{
  const c=await caches.open(CACHE);
  await c.addAll([PAGE,...SDK].map(u=>new Request(u,{cache:'reload'})));
  await self.skipWaiting();
})()));

self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const k of await caches.keys())if(k.startsWith('40k-app-')&&k!==CACHE)await caches.delete(k);
  await self.clients.claim();
})()));

// The page: get the newest version when online; use the saved copy if offline or very slow.
async function page(request){
  const c=await caches.open(CACHE);
  const net=fetch(request.url,{cache:'no-cache'}).then(async r=>{if(r.ok&&!r.redirected)await c.put(PAGE,r.clone());return r;});
  const slow=new Promise((_,no)=>setTimeout(()=>no(new Error('slow')),4000));
  try{const r=await Promise.race([net,slow]);if(r.ok)return r;return (await c.match(PAGE))||r;}
  catch(err){return (await c.match(PAGE))||net;}
}

self.addEventListener('fetch',e=>{
  const req=e.request;if(req.method!=='GET')return;
  const url=req.url.split(/[?#]/)[0];
  if(req.mode==='navigate'&&(url===PAGE||url===self.registration.scope))e.respondWith(page(req));
  else if(SDK.includes(req.url))e.respondWith(caches.match(req.url,{cacheName:CACHE}).then(r=>r||fetch(req)));
});
