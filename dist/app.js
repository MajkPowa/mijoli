'use strict';
const $ = (q, root = document) => root.querySelector(q);
const $$ = (q, root = document) => [...root.querySelectorAll(q)];
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const currencyFormat = new Intl.NumberFormat('cs-CZ',{style:'currency',currency:'CZK',minimumFractionDigits:0,maximumFractionDigits:2});
const money = value => currencyFormat.format(value);
const normalize = value => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// Directional icons use inline paths so mobile font and sprite caches cannot affect them.
const directionalPaths = {
  "arrow-up-right": [
    "M6 18 18 6M7 6h11v11"
  ],
  "arrow-right": [
    "M3.8 12h16.4m-6.5-6.5 6.5 6.5-6.5 6.5"
  ],
  "arrow-left": [
    "M20.2 12H3.8m6.5-6.5L3.8 12l6.5 6.5"
  ],
  "arrow-down": [
    "M12 3.8v16.4m6.5-6.5L12 20.2l-6.5-6.5"
  ],
  "chevron-down": [
    "m5.5 8.8 6.5 6.4 6.5-6.4"
  ],
  "chevron-left": [
    "m15.2 5.5-6.4 6.5 6.4 6.5"
  ],
  "chevron-right": [
    "m8.8 5.5 6.4 6.5-6.4 6.5"
  ]
};
const icon = (name, className = "") => {
  const content = directionalPaths[name]
    ? directionalPaths[name].map(d => `<path d="${d}"/>`).join('')
    : `<use href="icons.svg?v=2.2.0#${name}"/>`;
  return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" data-icon="${name}" class="${className}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${content}</svg>`;
};
const labels = {capsules:'Kapsle & tobolky',elixirs:'Bylinné elixíry',superfoods:'Superpotraviny',other:'Další péče'};
const storage = {get(key, fallback){try{return JSON.parse(localStorage.getItem(key)) ?? fallback;}catch{return fallback;}},set(key,value){try{localStorage.setItem(key, JSON.stringify(value));}catch{/* The shop also works with session-only state. */}}};
let products = [], filter = 'all', visibleCount = 8, detailQty = 1, detailId = null, toastTimer;
let searchMatches = [], detailCollection = [];
let finder = {step:1, category:'all', preference:'stock'};
let stockOnly = false, catalogQuery = '', catalogSearchTimer, catalogView = storage.get('mijoli-view-v3', 'grid');
if(!['gallery','grid'].includes(catalogView)) catalogView = 'grid';
document.body.dataset.catalogView = catalogView;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const scrollBehavior = reducedMotion ? 'auto' : 'smooth';
let cart = storage.get('mijoli-cart-v1', []), favorites = storage.get('mijoli-favorites-v1', []);
if(!Array.isArray(cart)) cart=[];
if(!Array.isArray(favorites)) favorites=[];
let shopConfig = null;
let shopMode = 'loading';
let orderBusy = false;
let previousAttempt = null;
const paymentNames = {cod:'Dobírka',transfer:'Bankovní převod',card:'Platba kartou'};
const codLimit = 20000;
const attemptStorageKey = 'mijoli-order-attempt-v1';

function newCheckout(){
  return {step:1, fields:{}, shipping:'address', payment:shopConfig?.payments[0].id || 'transfer',
    packetaPoint:null, quote:null, uncertain:false, attemptBody:null};
}
let checkout = newCheckout();

function validPrice(value){
  return typeof value==='number' && value>=0 && Number.isSafeInteger(Math.round(value*100)) &&
    Math.abs(Math.round(value*100)-value*100)<0.000001;
}

function legalUrl(value){
  if(typeof value!=='string' || !value.trim())throw new Error('Missing document');
  const url = new URL(value,location.origin);
  const official = ['www.mijoli.com','mijoli.com'].includes(url.hostname) && url.protocol==='https:';
  if(url.origin!==location.origin && !official || !['https:','http:'].includes(url.protocol) ||
     url.username || url.password)throw new Error('Invalid document');
  return url.href;
}

function merchantConfig(data,base){
  if(data?.acceptingOrders!==true || !validPrice(data.shipping?.address) || !validPrice(data.shipping?.packeta) ||
     typeof data.merchantName!=='string' || !data.merchantName.trim() || !Array.isArray(data.payments) ||
     !data.payments.length || !data.payments.every(p=>p && ['cod','transfer'].includes(p.id) && validPrice(p.fee)) ||
     new Set(data.payments.map(p=>p.id)).size!==data.payments.length)throw new Error('Invalid shop configuration');
  return {base, shipping:data.shipping, payments:data.payments, merchantName:data.merchantName.trim(),
    termsUrl:legalUrl(data.termsUrl),privacyUrl:legalUrl(data.privacyUrl)};
}

function rememberAttempt(record){
  previousAttempt = record;
  try{
    if(record)sessionStorage.setItem(attemptStorageKey,JSON.stringify(record));
    else sessionStorage.removeItem(attemptStorageKey);
  }catch{/* Retries in this tab still use the in-memory request ID. */}
}

async function loadShopConfig(){
  let wasLive = false;
  try{
    const saved = JSON.parse(sessionStorage.getItem(attemptStorageKey));
    if(saved && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(saved.id) &&
       /^[\da-f]{64}$/i.test(saved.signature))previousAttempt = saved;
    wasLive = sessionStorage.getItem('mijoli-live-shop')==='1';
  }catch{/* The shop can run without browser storage. */}
  const endpoint = $('meta[name="mijoli-orders-api"]')?.content.trim();
  shopMode = endpoint || wasLive || previousAttempt ? 'unavailable' : 'demo';
  if(endpoint){
    try{
      const base = new URL(endpoint,location.origin);
      if((base.protocol!=='https:' && !(base.origin===location.origin && ['localhost','127.0.0.1'].includes(base.hostname))) ||
         base.username || base.password || base.search || base.hash || !crypto.subtle || !crypto.randomUUID)throw new Error('Invalid endpoint');
      const root = base.href.replace(/\/+$/,'');
      const response = await fetch(root+'/config',{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000)});
      if(!response.ok)throw new Error('Configuration unavailable');
      shopConfig = merchantConfig(await response.json(),root);
      shopMode = 'live';
      checkout.payment = shopConfig.payments[0].id;
      try{sessionStorage.setItem('mijoli-live-shop','1');}catch{}
    }catch{/* A configured store cannot take orders without current fees and merchant terms. */}
  }
  $$('[data-demo-only]').forEach(element=>{element.hidden = shopMode!=='demo';});
  if(shopConfig){
    for(const [id,url] of [['footer-terms',shopConfig.termsUrl],['footer-privacy',shopConfig.privacyUrl]]){
      const link = document.getElementById(id);
      link.href = url;
      link.hidden = false;
    }
    $('#checkout-faq').textContent = 'Přidejte produkty do košíku, zvolte doručení a platbu. Před odesláním uvidíte celkovou cenu. Přijetí objednávky potvrdíme číslem objednávky.';
  }else if(shopMode==='unavailable'){
    $('#checkout-faq').textContent = 'Objednávky se momentálně nepřijímají. Kontaktujte nás na info@mijoli.com.';
  }
}
const byId = id => products.find(p => p.id === Number(id));
const cartTotal = () => cart.reduce((sum,item) => sum + (byId(item.id)?.price || 0) * item.qty,0);
const cartCount = () => cart.reduce((sum,item) => sum + item.qty,0);
const productWord = count => count===1?'produkt':count>1&&count<5?'produkty':'produktů';
const searchableText = p => normalize([p.name,p.brand,p.package,labels[p.category],p.ingredients,p.shortDescription,p.description].join(' '));
function queryMatches(p,query){const words=normalize(query).trim().split(/\s+/).filter(Boolean);const text=searchableText(p);return words.every(word=>text.includes(word));}
function syncCatalogUrl(){
  const url=new URL(location.href);
  const values={q:catalogQuery.trim(),category:filter==='all'?'':filter,stock:stockOnly?'1':'',sort:$('#sort').value==='featured'?'':$('#sort').value};
  Object.entries(values).forEach(([key,value])=>value?url.searchParams.set(key,value):url.searchParams.delete(key));
  history.replaceState(null,'',url.pathname+url.search+url.hash);
}
function readCatalogUrl(){
  const params=new URLSearchParams(location.search),category=params.get('category'),sort=params.get('sort');
  filter=['all','capsules','elixirs','superfoods','other','favorites'].includes(category)?category:'all';
  stockOnly=params.get('stock')==='1';catalogQuery=(params.get('q')||'').slice(0,200);
  $('#sort').value=['featured','price-asc','price-desc','name'].includes(sort)?sort:'featured';
  if($('#catalog-search'))$('#catalog-search').value=catalogQuery;
}
function resetFilters(){catalogQuery='';filter='all';stockOnly=false;$('#sort').value='featured';visibleCount=8;renderProducts();}
function toast(message){$('#toast').textContent=message;$('#toast').classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('visible'),2700);}
function openDialog(id){
  const dialog=document.getElementById(id), previous=$('dialog[open]');
  if(previous===dialog)return;
  dialog._opener=document.activeElement;
  if(id==='product-dialog'&&previous)dialog.dataset.returnTo=previous.id;
  else delete dialog.dataset.returnTo;
  $$('dialog[open]').forEach(d=>d.close());
  $('.header nav').classList.remove('open');
  $('.menu-button').setAttribute('aria-expanded','false');
  dialog.showModal();dialog.scrollTop=0;updateBottomNav();
}
function closeDialog(button){
  const dialog=button.closest('dialog');if(!dialog)return;
  if(dialog.id==='checkout-dialog' && orderBusy)return;
  const returnTo=dialog.dataset.returnTo;delete dialog.dataset.returnTo;dialog.close();
  if(returnTo){openDialog(returnTo);if(returnTo==='search-dialog')$('#search-input').focus();}
  else if(dialog._opener?.isConnected)dialog._opener.focus({preventScroll:true});
  updateBottomNav();
}
function persist(){storage.set('mijoli-cart-v1',cart);storage.set('mijoli-favorites-v1',favorites);updateCounters();}
function updateCounters(){
  const count=cartCount();$$('.cart-count').forEach(e=>{e.textContent=count;if(e.classList.contains('dock-badge'))e.hidden=!count;});
  $('.cart-button').setAttribute('aria-label',`Otevřít košík, ${count} položek`);
  $$('.favorite-count,.dock-favorites-count').forEach(e=>{e.textContent=favorites.length;e.hidden=!favorites.length;});
  $$('.favorite-toggle').forEach(b=>{const saved=favorites.includes(Number(b.dataset.id));b.classList.toggle('is-saved',saved);b.setAttribute('aria-pressed',String(saved));const p=byId(b.dataset.id);b.setAttribute('aria-label',`${saved?'Odebrat z oblíbených':'Uložit do oblíbených'}: ${p?.name||''}`);});
  updateBottomNav();
}
function saveFavorite(id){id=Number(id);favorites=favorites.includes(id)?favorites.filter(x=>x!==id):[...favorites,id];persist();if(filter==='favorites')renderProducts();toast(favorites.includes(id)?'Uloženo do vašeho výběru':'Produkt odebrán z oblíbených');}
function addToCart(id,qty=1){const p=byId(id);if(!p?.inStock)return;const existing=cart.find(i=>i.id===p.id);const requested=Math.max(1,Math.min(99,Number(qty)||1));if(existing)existing.qty=Math.min(99,existing.qty+requested);else cart.push({id:p.id,qty:requested});persist();renderCart();toast(`${p.name} je ve vašem košíku`);}
function mutateCartKeepingFocus(mutation){
  const active=document.activeElement, action=active?.dataset.action, id=active?.dataset.id;
  const index=$$('.cart-item').indexOf(active?.closest('.cart-item'));
  mutation();persist();renderCart();
  if(!$('#cart-dialog').open)return;
  const same=id?$(`[data-action="${action}"][data-id="${id}"]`,$('#cart-content')):null;
  const sameItem=id?$(`[data-action="cart-minus"][data-id="${id}"]`,$('#cart-content')):null;
  const rows=$$('.cart-item',$('#cart-content')), nextRow=rows[Math.min(Math.max(0,index),rows.length-1)];
  const next=same&&!same.disabled?same:sameItem||$('button',nextRow||$('#cart-content'))||$('#cart-title');
  next.tabIndex=next.tagName==='BUTTON'?next.tabIndex:-1;next.focus({preventScroll:true});
}
function changeQuantity(id,change){
  const item=cart.find(i=>i.id===Number(id));if(!item)return;
  mutateCartKeepingFocus(()=>{item.qty+=change;if(item.qty<1)cart=cart.filter(i=>i!==item);else item.qty=Math.min(99,item.qty);});
}
function removeCartItem(id){mutateCartKeepingFocus(()=>{cart=cart.filter(item=>item.id!==Number(id));});}
function updateDetailQuantity(){
  const active=document.activeElement;
  $$('.detail-qty').forEach(element=>element.textContent=detailQty);
  $$('[data-action="detail-minus"]').forEach(button=>button.disabled=detailQty<=1);
  $$('[data-action="detail-plus"]').forEach(button=>button.disabled=detailQty>=99);
  if(active?.disabled)$('button:not(:disabled)',active.closest('.quantity-control'))?.focus({preventScroll:true});
}
function card(p,index){
  return `<article class="product-card" aria-label="${esc(p.name)}"><div class="product-image-wrap"><span class="product-badge">${p.imageMissing?'Fotografie se připravuje':index===0&&filter==='all'?'NÁŠ TIP':esc(p.brand)}</span><button class="icon-button favorite-toggle ${favorites.includes(p.id)?'is-saved':''}" data-action="favorite" data-id="${p.id}" aria-label="Uložit do oblíbených: ${esc(p.name)}" aria-pressed="${favorites.includes(p.id)}">${icon('heart')}</button><button class="product-image-button" data-action="product" data-id="${p.id}" aria-label="Zobrazit ${esc(p.name)}"><img src="${esc(p.image)}" alt="${esc(p.fullName)}" loading="${index<2?'eager':'lazy'}" width="1024" height="1024" decoding="async"></button><button class="card-discover" data-action="product" data-id="${p.id}" aria-label="Prozkoumat ${esc(p.name)}">Prozkoumat ${icon('arrow-up-right')}</button></div><div class="product-card-info"><p class="product-category">${icon(p.category==='elixirs'?'flask':p.category==='superfoods'?'sprout':p.category==='other'?'drop':'capsule')}${esc(labels[p.category]||'Doplňky stravy')}</p><h3 class="product-title"><button data-action="product" data-id="${p.id}">${esc(p.name)}</button></h3><p class="product-package">${esc(p.package||p.brand)}</p><div class="product-bottom"><div><span class="product-price">${money(p.price)}</span><span class="product-availability ${p.inStock?'':'unavailable'}">${icon(p.inStock?'check':'info')}${p.inStock?'Skladem':'Nedostupné'}</span></div><button class="add-button" data-action="add" data-id="${p.id}" aria-label="Přidat ${esc(p.name)} do košíku" ${p.inStock?'':'disabled'}><span class="add-label">${p.inStock?'Přidat':'Nedostupné'}</span>${icon('bag')}</button></div></div></article>`;
}
function getFiltered(){
  let list=products.filter(p=>(filter==='all'||(filter==='favorites'?favorites.includes(p.id):p.category===filter))&&(!stockOnly||p.inStock)&&queryMatches(p,catalogQuery));
  const sort=$('#sort').value;
  if(sort==='price-asc')list.sort((a,b)=>a.price-b.price);
  if(sort==='price-desc')list.sort((a,b)=>b.price-a.price);
  if(sort==='name')list.sort((a,b)=>a.name.localeCompare(b.name,'cs'));
  return list;
}
function renderProducts(preservePosition=false){
  const list=getFiltered(), rail=$('#products-grid'), position=preservePosition?rail.scrollLeft:0;
  const focusedChip=document.activeElement?.closest('#filter-summary')?document.activeElement.dataset.action:null;
  const emptyFavorites=filter==='favorites'&&!favorites.length;
  const emptyHeading=emptyFavorites?'Zatím nemáte uložené produkty.':filter==='favorites'?'Uložené produkty těmto filtrům neodpovídají.':'Pro tento výběr jsme nic nenašli.';
  const emptyText=emptyFavorites?'Klepněte na srdíčko u produktu. Váš výběr tu počká i na příště.':'Zkuste odebrat některý z aktivních filtrů nebo upravit hledaný výraz.';
  const emptyAction=emptyFavorites?'clear-category':catalogQuery?'clear-query':stockOnly?'clear-stock':'reset-filters';
  const emptyLabel=emptyFavorites?'Prohlédnout nabídku':catalogQuery?'Zrušit hledání':stockOnly?'Zobrazit i nedostupné':'Vymazat filtry';
  rail.innerHTML=list.length?list.slice(0,visibleCount).map(card).join(''):`<div class="empty-state">${icon(filter==='favorites'?'heart':'leaf')}<h3>${emptyHeading}</h3><p>${emptyText}</p><button class="button button-outline" data-action="${emptyAction}">${emptyLabel} ${icon('arrow-right')}</button></div>`;
  rail.scrollTo({left:position,behavior:'auto'});
  $('#shown-count').textContent=`Zobrazeno ${Math.min(visibleCount,list.length)} z ${list.length} produktů`;
  $('#show-more').hidden=visibleCount>=list.length;if($('#total-count'))$('#total-count').textContent=products.length;
  $('#catalog-result').textContent=`${list.length} ${productWord(list.length)}${stockOnly?' skladem':''}`;
  $$('[data-category-count]').forEach(count=>{count.textContent=count.dataset.categoryCount==='all'?products.length:products.filter(p=>p.category===count.dataset.categoryCount).length;});
  $$('[data-filter]').forEach(b=>{b.classList.toggle('active',b.dataset.filter===filter);b.setAttribute('aria-pressed',String(b.dataset.filter===filter));});
  $('.favorites-tab').hidden=!favorites.length&&filter!=='favorites';
  const chips=[];
  const chip=(action,text)=>`<button class="filter-chip" data-action="${action}" aria-label="Zrušit filtr: ${esc(text)}">${esc(text)} ${icon('close')}</button>`;
  if(catalogQuery.trim())chips.push(chip('clear-query',`Hledání: ${catalogQuery.trim()}`));
  if(filter!=='all')chips.push(chip('clear-category',filter==='favorites'?'Uložené produkty':labels[filter]));
  if(stockOnly)chips.push(chip('clear-stock','Jen skladem'));
  if($('#sort').value!=='featured')chips.push(chip('clear-sort',$('#sort').selectedOptions[0].textContent));
  $('#filter-summary').hidden=!chips.length;
  $('#filter-summary').innerHTML=chips.join('')+(chips.length>1?'<button class="filter-reset" data-action="reset-filters">Vymazat vše</button>':'');
  $$('.filter-dot').forEach(dot=>dot.hidden=!chips.length);
  if($('#catalog-search')&&document.activeElement!==$('#catalog-search'))$('#catalog-search').value=catalogQuery;
  if($('#catalog-stock'))$('#catalog-stock').checked=stockOnly;
  $$('[data-action="catalog-clear"]').forEach(button=>button.hidden=!catalogQuery);
  $$('.view-switch button').forEach(b=>{const selected=b.dataset.action===`view-${catalogView}`;b.classList.toggle('active',selected);b.setAttribute('aria-pressed',String(selected));});
  syncCatalogUrl();updateCounters();requestAnimationFrame(updateCarousel);
  if(focusedChip){const next=$(`[data-action="${focusedChip}"]`,$('#filter-summary'))||$('button',$('#filter-summary'))||$('#catalog-search');next?.focus({preventScroll:true});}
}
function setFilter(next){filter=['all','capsules','elixirs','superfoods','other','favorites'].includes(next)?next:'all';visibleCount=8;renderProducts();$('.category-tabs .active')?.scrollIntoView({behavior:scrollBehavior,block:'nearest',inline:'nearest'});}
function openProduct(id, collection=null){
  const p=byId(id);if(!p)return;
  const wasOpen=$('#product-dialog').open, pagerAction=wasOpen?document.activeElement?.dataset.action:null;
  if(collection)detailCollection=collection;
  else if(!wasOpen){const current=getFiltered();detailCollection=current.some(item=>item.id===p.id)?current:products;}
  if(!detailCollection.some(item=>item.id===p.id))detailCollection=[p,...detailCollection];
  detailId=p.id;detailQty=1;
  const list=detailCollection, index=list.findIndex(item=>item.id===p.id);
  $('#product-detail').innerHTML=`<button class="icon-button favorite-toggle detail-favorite" data-action="favorite" data-id="${p.id}" aria-label="Uložit do oblíbených: ${esc(p.name)}" aria-pressed="${favorites.includes(p.id)}">${icon('heart')}</button><div class="product-detail-layout"><div class="detail-image"><img src="${esc(p.image)}" alt="${esc(p.fullName)}"><div class="detail-pager"><button class="icon-button" data-action="detail-prev" aria-label="Předchozí produkt v detailu" ${index<=0?'disabled':''}>${icon('arrow-left')}</button><span>${String(Math.max(0,index)+1).padStart(2,'0')} / ${String(list.length||1).padStart(2,'0')}</span><button class="icon-button" data-action="detail-next" aria-label="Další produkt v detailu" ${index<0||index>=list.length-1?'disabled':''}>${icon('arrow-right')}</button></div></div><div class="detail-copy"><p class="eyebrow">${esc(p.brand)} / ${esc(labels[p.category]||'Další péče')}</p><h2 id="detail-title">${esc(p.name)}</h2><p class="detail-package">${esc(p.package)}</p><span class="product-availability ${p.inStock?'':'unavailable'}">${icon(p.inStock?'check':'info')}${p.inStock?'Skladem v obchodě Mijoli':'Momentálně nedostupné'}</span><p class="detail-description">${esc(p.shortDescription||p.description)}</p><div class="detail-facts"><div>${icon('flask')}<span>Úplné složení<small>V detailu níže</small></span></div><div>${icon('ritual')}<span>Vaše tempo<small>Jasné použití</small></span></div></div><p class="detail-price">${money(p.price)}</p><div class="detail-add-row"><div class="quantity-control" aria-label="Počet kusů"><button data-action="detail-minus" aria-label="Snížit množství" disabled>${icon('minus')}</button><span class="detail-qty" aria-live="polite">1</span><button data-action="detail-plus" aria-label="Zvýšit množství">${icon('plus')}</button></div><button class="button button-dark" data-action="detail-add" ${p.inStock?'':'disabled'}>${p.inStock?'Přidat do košíku':'Není skladem'} ${icon('bag')}</button></div><div class="detail-accordion"><details><summary>${icon('leaf')}O produktu ${icon('plus','accordion-icon')}</summary><p>${esc(p.description||p.shortDescription)}</p></details><details><summary>${icon('flask')}Složení ${icon('plus','accordion-icon')}</summary><p>${esc(p.ingredients||'Úplné složení najdete v aktuálním detailu produktu v obchodě Mijoli.')}</p></details><details><summary>${icon('ritual')}Doporučené užívání ${icon('plus','accordion-icon')}</summary><p>${esc(p.use||'Řiďte se dávkováním na obalu výrobku. Úplné informace najdete v obchodě Mijoli.')}</p></details><details><summary>${icon('info')}Upozornění a skladování ${icon('plus','accordion-icon')}</summary><p>${esc([p.warning,p.storage].filter(Boolean).join('\n\n')||'Před použitím si přečtěte informace na obalu.')}</p></details></div>${p.imageMissing?'<small class="detail-source">Fotografie produktu se připravuje.</small>':''}</div></div><div class="detail-mobile-bar"><div><span class="detail-mobile-price">${money(p.price)}</span><span class="detail-mobile-price-note">Cena za balení</span></div><div class="quantity-control" aria-label="Počet kusů"><button data-action="detail-minus" aria-label="Snížit množství" disabled>${icon('minus')}</button><span class="detail-qty" aria-live="polite">1</span><button data-action="detail-plus" aria-label="Zvýšit množství">${icon('plus')}</button></div><button class="button button-dark" data-action="detail-add" ${p.inStock?'':'disabled'}>${icon('bag')}${p.inStock?'Přidat do košíku':'Momentálně nedostupné'}${icon('arrow-right')}</button></div>`;
  if(!$('#product-dialog').open)openDialog('product-dialog');
  $('.product-detail-layout').scrollTop=0;updateCounters();
  $('#detail-live').textContent=`${p.name}, ${money(p.price)}, ${index+1} z ${list.length}.`;
  if(wasOpen&&['detail-next','detail-prev'].includes(pagerAction)){const same=$(`[data-action="${pagerAction}"]`);(same&&!same.disabled?same:$('.detail-pager button:not(:disabled)'))?.focus({preventScroll:true});}
}
function renderCart(){const root=$('#cart-content');if(!products.length){root.innerHTML='<p class="search-prompt">Načítáme váš košík…</p>';return;}if(!cart.length){root.innerHTML=`<div class="empty-state">${icon('bag')}<h3>Prostor pro něco dobrého.</h3><p>Váš košík je zatím prázdný.<br>Najděte si svůj každodenní rituál.</p><button class="button button-dark" data-action="continue-shopping">Objevit produkty ${icon('arrow-up-right')}</button></div>`;return;}root.innerHTML=`<div class="cart-items">${cart.map(item=>{const p=byId(item.id);return `<article class="cart-item"><button class="cart-item-image" data-action="product" data-id="${p.id}" aria-label="Detail ${esc(p.name)}"><img src="${esc(p.image)}" alt="${esc(p.name)}"></button><div><h3>${esc(p.name)}</h3><small>${esc(p.package)}</small><div class="quantity-control"><button data-action="cart-minus" data-id="${p.id}" aria-label="Snížit počet ${esc(p.name)}">${icon('minus')}</button><span>${item.qty}</span><button data-action="cart-plus" data-id="${p.id}" aria-label="Zvýšit počet ${esc(p.name)}" ${item.qty>=99?'disabled':''}>${icon('plus')}</button></div></div><div class="cart-item-end"><span>${money(p.price*item.qty)}</span><button class="cart-remove" data-action="remove" data-id="${p.id}" aria-label="Odebrat ${esc(p.name)}">Odebrat</button></div></article>`;}).join('')}</div><div class="cart-summary"><div class="summary-row"><span>Produkty (${cartCount()} ks)</span><span>${money(cartTotal())}</span></div><div class="cart-carrier" role="group" aria-label="Doručení Zásilkovnou">${carrierLogo}<span>Na adresu nebo na výdejní místo či do Z-BOXu.</span></div><div class="summary-row total"><strong>Mezisoučet</strong><strong>${money(cartTotal())}</strong></div><button class="button button-dark" data-action="checkout" ${shopMode==='unavailable'?'disabled':''}>Pokračovat k objednávce <span>${icon('arrow-up-right')}</span></button>${cartCheckoutNote()}<button class="cart-continue" data-close>Ještě se porozhlédnout</button></div>`;}
function searchProducts(){
  const query=$('#search-input').value.trim();
  const matches=searchMatches=products.filter(p=>queryMatches(p,query));
  $('#search-results').innerHTML=query?(matches.length?`<p class="search-prompt">Nalezeno ${matches.length} ${productWord(matches.length)}${matches.length>8?' · rychlý náhled prvních 8':''}</p>`+matches.slice(0,8).map(p=>`<button class="search-result" data-action="product" data-id="${p.id}"><img src="${esc(p.image)}" alt=""><div><strong>${esc(p.name)}</strong><small>${esc(p.package)} · ${p.inStock?'Skladem':'Nedostupné'}</small></div><span>${money(p.price)} ${icon('arrow-up-right')}</span></button>`).join('')+(matches.length>8?`<button class="button button-outline full search-all" data-action="search-all">Zobrazit všech ${matches.length} výsledků ${icon('arrow-right')}</button>`:''):'<div class="empty-state"><h3>Tohle jsme nenašli.</h3><p>Zkuste kratší název, jinou bylinu nebo kategorii.</p></div>'):'<p class="search-prompt">Hledejte podle názvu, značky nebo složky. Například „Imunita“, „Vitamin“ nebo „elixír“.</p>';
}
function showAllSearchResults(){
  catalogQuery=$('#search-input').value.trim();filter='all';stockOnly=false;$('#sort').value='featured';visibleCount=Math.max(8,searchMatches.length);
  renderProducts();$$('dialog[open]').forEach(dialog=>dialog.close());$('#produkty').scrollIntoView({behavior:scrollBehavior});
  $('#catalog-search')?.focus({preventScroll:true});
}
function checkoutProgress(){
  const steps = ['Kontakt', 'Doprava', 'Souhrn'];
  return `<div class="checkout-progress">${steps.map((label,index)=>{
    const active = checkout.step===index+1 ? ' class="active" aria-current="step"' : '';
    return `<span${active}>0${index+1} · ${label}</span>`;
  }).join('')}</div>`;
}
function focusCheckout(){const heading=$('#checkout-title');heading.tabIndex=-1;heading.focus({preventScroll:true});}
const packetaVendors = [{country:'cz'}, {country:'cz', group:'zbox'}];
const carrierLogo = '<img class="checkout-carrier-logo" src="assets/partners/zasilkovna-logo.svg" width="2734" height="625" alt="Zásilkovna">';
let packetaLoader;
let packetaMapActive = false;

function packetaLocation(point){
  const address = [point.street, [point.zip, point.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return address && address!==point.name ? `${esc(point.name)}<br>${esc(address)}` : esc(point.name);
}

function readPacketaPoint(point){
  const text = value => typeof value==='string' ? value.trim() : '';
  if(!point || point.error || !/^[1-9]\d{0,9}$/.test(String(point.id)) || !text(point.name) ||
     text(point.country).toLowerCase()!=='cz' || point.carrierId ||
     (point.group && point.group!=='zbox')) return null;
  return {id:String(point.id), name:text(point.name), street:text(point.street),
    city:text(point.city), zip:text(point.zip), country:'cz', group:point.group || ''};
}

function updatePacketaSelection(message=''){
  const box = $('#packeta-selection');
  if(!box)return;
  box.hidden = checkout.shipping!=='packeta';
  const point = checkout.packetaPoint;
  $('#packeta-selected').innerHTML = point ? packetaLocation(point) : '';
  $('#packeta-status').textContent = message;
  $('#packeta-open').textContent = point ? 'Změnit výdejní místo' : 'Vybrat výdejní místo';
}

function loadPacketaWidget(){
  if(window.Packeta?.Widget?.pick)return Promise.resolve(window.Packeta.Widget);
  if(packetaLoader)return packetaLoader;
  packetaLoader = new Promise((resolve,reject)=>{
    const script = document.createElement('script');
    const fail = ()=>{
      clearTimeout(timeout);
      script.remove();
      packetaLoader = null;
      reject(new Error('Packeta widget unavailable'));
    };
    const timeout = setTimeout(fail,15000);
    script.src = 'https://widget.packeta.com/v6/www/js/library.js';
    script.onload = ()=>{
      clearTimeout(timeout);
      if(window.Packeta?.Widget?.pick)resolve(window.Packeta.Widget);
      else fail();
    };
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return packetaLoader;
}

async function openPacketaMap(){
  const key = $('meta[name="packeta-widget-key"]')?.content.trim();
  if(!key){
    updatePacketaSelection('Výběr míst momentálně není dostupný. Zvolte prosím jiný způsob dopravy.');
    return;
  }
  const dialog = $('#packeta-dialog');
  dialog._opener = $('#packeta-open');
  dialog.showModal();
  if(packetaMapActive)return;
  $('#packeta-map-status').textContent = 'Načítáme mapu výdejních míst…';
  try{
    const widget = await loadPacketaWidget();
    if(!dialog.open || packetaMapActive)return;
    packetaMapActive = true;
    const options = {country:'cz', language:'cs', vendors:packetaVendors};
    if(shopConfig){
      options.defaultPrice = shopConfig.shipping.packeta;
      options.defaultCurrency = 'CZK';
      options.cashOnDelivery = checkout.payment==='cod';
    }
    widget.pick(key,point=>{
      packetaMapActive = false;
      const current = dialog.open && checkout.shipping==='packeta' && checkout.step===2;
      if(!current)return;
      dialog.close();
      const selected = readPacketaPoint(point);
      if(selected)checkout.packetaPoint = selected;
      updatePacketaSelection(point && !selected ? 'Toto místo nelze použít. Vyberte prosím jiné místo.' : '');
      $('#packeta-open')?.focus();
    }, options, $('#packeta-map'));
  }catch{
    packetaMapActive = false;
    if(!dialog.open)return;
    dialog.close();
    updatePacketaSelection('Mapu se nepodařilo načíst. Zkuste výběr otevřít znovu.');
    $('#packeta-open')?.focus();
  }
}

const packetaMap = $('#packeta-map');
new MutationObserver(()=>{
  const frame = $('iframe',packetaMap);
  if(!frame)return;
  frame.title = 'Mapa výdejních míst a Z-BOXů Zásilkovny';
  $('#packeta-map-status').textContent = '';
  if(!$('#packeta-dialog').open)window.Packeta?.Widget?.close();
}).observe(packetaMap,{childList:true});
$('#packeta-dialog').addEventListener('close',()=>{
  if(!$('#packeta-dialog').open && $('iframe',packetaMap))window.Packeta?.Widget?.close();
});

function checkoutInput(name, label, autocomplete, {type='text', className='', attributes=''}={}){
  const limits = {firstName:60,lastName:70,email:254,phone:32,street:120,city:80,zip:8};
  return `<label class="${className}">${label}
    <input name="${name}" type="${type}" autocomplete="${autocomplete}" value="${esc(checkout.fields[name])}" required maxlength="${limits[name]}" ${attributes}>
  </label>`;
}

function checkoutContact(){
  return `<form id="checkout-form" class="checkout-form">
    ${checkoutInput('firstName','Jméno','given-name')}
    ${checkoutInput('lastName','Příjmení','family-name')}
    ${checkoutInput('email','E-mail','email',{type:'email'})}
    ${checkoutInput('phone','Telefon','tel',{type:'tel'})}
    <button class="button button-dark full" type="submit">Doprava a platba <span>${icon('arrow-right')}</span></button>
  </form>`;
}

function checkoutDelivery(){
  const home = checkout.shipping==='address';
  const methods = shopConfig?.payments || [{id:'transfer',fee:0},{id:'card',fee:0}];
  const payments = methods.map(({id,fee})=>`<label><input type="radio" name="payment" value="${id}" ${checkout.payment===id?'checked':''}><span>${paymentNames[id]}</span><b>${fee?money(fee):'Zdarma'}</b></label>`).join('');
  return `<form id="checkout-shipping-form">
    <div class="checkout-delivery-heading"><h3 id="checkout-delivery-label" class="checkout-subtitle">Doručení</h3>${carrierLogo}</div>
    <div class="checkout-options delivery-methods" role="radiogroup" aria-labelledby="checkout-delivery-label">
      <label class="delivery-method">
        <input type="radio" name="shipping" value="address" aria-controls="home-delivery" aria-label="Zásilkovna – doručení domů" ${home?'checked':''}>
        ${icon('home','delivery-method-icon')}
        <span><strong>Doručení domů</strong><small>Na vaši adresu v Česku.${shopConfig?' · '+money(shopConfig.shipping.address):''}</small></span>
      </label>
      <label class="delivery-method">
        <input type="radio" name="shipping" value="packeta" aria-controls="packeta-selection" aria-label="Zásilkovna – výdejní místo nebo Z-BOX" ${home?'':'checked'}>
        ${icon('box','delivery-method-icon')}
        <span><strong>Výdejní místo nebo <span class="zbox-name">Z-BOX</span></strong><small>Místo si vyberete na mapě.${shopConfig?' · '+money(shopConfig.shipping.packeta):''}</small></span>
      </label>
    </div>
    <section id="home-delivery" class="delivery-details" aria-labelledby="home-delivery-label" ${home?'':'hidden'}>
      <h4 id="home-delivery-label" class="delivery-detail-title">Doručovací adresa</h4>
      <div class="checkout-form delivery-address-fields">
        ${checkoutInput('street','Ulice a číslo domu','shipping address-line1',{className:'delivery-address-street full',attributes:'pattern=".*[0-9].*" title="Uveďte adresu včetně čísla domu."'})}
        ${checkoutInput('city','Obec','shipping address-level2')}
        ${checkoutInput('zip','PSČ','shipping postal-code',{attributes:'pattern="[1-7][0-9]{2} ?[0-9]{2}" title="Zadejte české PSČ ve formátu 123 45." inputmode="numeric"'})}
      </div>
      <p class="delivery-country">Země doručení · Česká republika</p>
    </section>
    <section id="packeta-selection" class="delivery-details packeta-selection" aria-labelledby="packeta-point-label" ${home?'hidden':''}>
      <h4 id="packeta-point-label" class="delivery-detail-title">Výdejní místo</h4>
      <p id="packeta-selected"></p>
      <button id="packeta-open" type="button" class="button button-outline" data-action="packeta-open" aria-haspopup="dialog" aria-controls="packeta-dialog">Vybrat výdejní místo</button>
      <p id="packeta-status" role="status"></p>
    </section>
    ${shopConfig?'':'<p class="delivery-price-note">Cena dopravy zatím není stanovena.</p>'}
    <h3 id="checkout-payment-label" class="checkout-subtitle">Způsob platby</h3>
    <div class="checkout-options checkout-payments" role="radiogroup" aria-labelledby="checkout-payment-label">
      ${payments}
    </div>
    ${shopConfig?'<p id="payment-status" role="status"></p>':''}
    <div class="checkout-actions">
      <button type="button" class="text-link" data-action="checkout-back">${icon('arrow-left')} Kontakt</button>
      <button type="submit" class="button button-dark" data-action="checkout-next">Zkontrolovat objednávku <span>${icon('arrow-right')}</span></button>
    </div>
  </form>`;
}

function updateDeliveryMethod(){
  const address = $('#home-delivery');
  address.hidden = checkout.shipping!=='address';
  $$('input',address).forEach(input=>{input.disabled = address.hidden;});
  updatePacketaSelection();
}

function cartCheckoutNote(){
  if(shopMode==='demo')return '<p class="demo-note">Ukázková objednávka. Objednávku si můžete vyzkoušet bez platby.</p>';
  const help = previousAttempt ? ` Pokud potřebujete ověřit předchozí objednávku, napište na <a href="mailto:info@mijoli.com">info@mijoli.com</a> a uveďte kód ${esc(previousAttempt.id)}.` : '';
  if(shopMode==='unavailable')return `<p class="demo-note" role="status">Objednávky se momentálně nepřijímají.${help}</p>`;
  return help ? `<p class="demo-note" role="status">Přijetí předchozí objednávky se nepodařilo ověřit.${help}</p>` : '';
}

function savedCartItems(){
  const saved = storage.get('mijoli-cart-v1',cart);
  const items = Array.isArray(saved) ? saved : cart;
  return items.filter(item=>item && byId(item.id)?.inStock && Number.isInteger(item.qty) && item.qty>0 && item.qty<=99)
    .map(({id,qty})=>({id:Number(id),qty})).sort((a,b)=>a.id-b.id);
}

function currentQuote(){
  const items = savedCartItems();
  const subtotal = items.reduce((total,item)=>total+Math.round(byId(item.id).price*100)*item.qty,0)/100;
  const shippingFee = shopConfig.shipping[checkout.shipping];
  const paymentFee = shopConfig.payments.find(p=>p.id===checkout.payment).fee;
  return {items,subtotal,shippingFee,paymentFee,total:(Math.round(subtotal*100)+Math.round(shippingFee*100)+Math.round(paymentFee*100))/100};
}

function codLimitMessage(){
  const action = shopConfig.payments.some(p=>p.id==='transfer') ? 'Zvolte bankovní převod nebo upravte košík.' : 'Upravte prosím košík.';
  return `Dobírku lze zvolit do ${money(codLimit)} včetně dopravy a poplatku za platbu. ${action}`;
}

function liveOrderSummary(){
  const quote = checkout.quote;
  return `<div class="summary-row"><span>Produkty</span><span>${money(quote.subtotal)}</span></div>
    <div class="summary-row"><span>Doprava</span><span>${money(quote.shippingFee)}</span></div>
    <div class="summary-row"><span>Platba</span><span>${money(quote.paymentFee)}</span></div>
    <div class="summary-row total"><strong>Celkem k úhradě</strong><strong>${money(quote.total)}</strong></div>
    <div class="order-consent"><p>Prodávající: ${esc(shopConfig.merchantName)}</p>
      <label><input id="checkout-terms" type="checkbox" required ${checkout.uncertain?'checked disabled':''}>
      <span>Souhlasím s <a href="${esc(shopConfig.termsUrl)}" target="_blank" rel="noopener">obchodními podmínkami</a>.</span></label>
      <a href="${esc(shopConfig.privacyUrl)}" target="_blank" rel="noopener">Informace o zpracování osobních údajů</a>
    </div>
    <p id="order-status" role="status" aria-live="polite">${checkout.uncertain?esc(unknownOrderMessage()):''}</p>
    <div class="checkout-actions">
      <button class="text-link" data-action="checkout-back" ${checkout.uncertain?'disabled':''}>${icon('arrow-left')} Doprava a platba</button>
      <button class="button button-dark" data-action="checkout-finish" ${!quote.items.length?'disabled':''}>${checkout.uncertain?'Ověřit přijetí objednávky':'Objednávka zavazující k platbě'}</button>
    </div>`;
}

function orderBody(){
  const {firstName,lastName,email,phone,street,city,zip} = checkout.fields;
  const shipping = checkout.shipping==='address' ? {method:'address',street,city,zip:zip.replace(/\s+/g,'')}
    : {method:'packeta',pointId:checkout.packetaPoint.id};
  return {items:checkout.quote.items,contact:{firstName,lastName,email,phone},shipping,payment:checkout.payment,
    expectedTotal:checkout.quote.total,termsAccepted:true};
}

async function orderSignature(id,body){
  const bytes = new TextEncoder().encode(id+'|'+shopConfig.base+'|'+JSON.stringify(body));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return Array.from(digest,byte=>byte.toString(16).padStart(2,'0')).join('');
}

function unknownOrderMessage(){
  return 'Přijetí objednávky se nepodařilo ověřit. Tlačítkem ověříte stejnou objednávku.'+
    (previousAttempt ? ' Při dotazu na info@mijoli.com uveďte kód '+previousAttempt.id+'.' : '');
}

function lockOrderControls(locked){
  orderBusy = locked;
  const dialog = $('#checkout-dialog');
  dialog.setAttribute('aria-busy',String(locked));
  const submit = $('[data-action="checkout-finish"]',dialog);
  if(!submit)return;
  submit.disabled = locked || !checkout.quote?.items.length;
  submit.textContent = locked ? 'Odesíláme objednávku…' : checkout.uncertain ? 'Ověřit přijetí objednávky' : 'Objednávka zavazující k platbě';
  $('[data-action="checkout-back"]',dialog).disabled = locked || checkout.uncertain;
  $('#checkout-terms').disabled = locked || checkout.uncertain;
}

function knownOrderError(status,result){
  const code = normalize(result?.code || result?.error?.code || result?.error || '');
  if(status===409 && /idempot|duplicate|request|identifikator/.test(code))return '';
  if((status===409 && /price|total|stock|unavailable|cart|cen[auy]|castk|zasob|sklad|platba|polozk/.test(code)) || status===422 || status===400){
    if(/platba/.test(code))return 'Zvolená platba už není dostupná. Obnovte stránku a vyberte jinou platbu.';
    if(/point|branch|pickup|vydejni|pobock/.test(code))return 'Zvolené výdejní místo už není dostupné. Vyberte prosím jiné.';
    if(/price|total|fee|cen[auy]|castk/.test(code))return 'Cena se změnila. Obnovte stránku a zkontrolujte aktuální cenu před novým odesláním.';
    if(/stock|product|item|cart|produkt|polozk|sklad/.test(code))return 'Některá položka už není dostupná v požadovaném množství. Upravte košík.';
    return 'Objednávka nebyla přijata. Zkontrolujte prosím údaje a způsob doručení.';
  }
  return '';
}

function validReceipt(receipt,body){
  if(!receipt || !['string','number'].includes(typeof receipt.orderNumber) || !String(receipt.orderNumber).trim() ||
     receipt.payment!==body.payment || !validPrice(receipt.total) || !validPrice(receipt.shippingFee) ||
     !validPrice(receipt.paymentFee) || (receipt.bankInstructions!=null && typeof receipt.bankInstructions!=='string'))return false;
  return receipt.total===body.expectedTotal && receipt.shippingFee===checkout.quote.shippingFee && receipt.paymentFee===checkout.quote.paymentFee;
}

function showReceipt(receipt,submittedItems){
  const current = savedCartItems();
  const latest = storage.get('mijoli-cart-v1',cart);
  const unchanged = Array.isArray(latest) && latest.length===submittedItems.length &&
    submittedItems.every(item=>latest.some(other=>other && Number(other.id)===item.id && other.qty===item.qty));
  if(unchanged)storage.set('mijoli-cart-v1',[]);
  cart = unchanged ? [] : current;
  renderCart();
  updateCounters();
  const instructions = receipt.payment==='transfer' && receipt.bankInstructions
    ? `<h4>Pokyny k platbě</h4><p class="bank-instructions">${esc(receipt.bankInstructions)}</p>` : '';
  $('#checkout-title').textContent = 'Objednávka přijata';
  $('#checkout-content').innerHTML = `<div class="checkout-success order-receipt">
    <div class="success-icon">${icon('check')}</div>
    <h3>Objednávka č. ${esc(receipt.orderNumber)}</h3><p>Prodávající ${esc(shopConfig.merchantName)}</p>
    <div class="summary-row"><span>Doprava</span><strong>${money(receipt.shippingFee)}</strong></div>
    <div class="summary-row"><span>${paymentNames[receipt.payment]}</span><strong>${money(receipt.paymentFee)}</strong></div>
    <div class="summary-row total"><strong>Celkem k úhradě</strong><strong>${money(receipt.total)}</strong></div>
    ${instructions}${unchanged?'':'<p>Košík se během objednávání změnil. Ponechali jsme vám jeho aktuální obsah.</p>'}
    <button class="button button-dark" data-action="continue-shopping">Zpět do obchodu</button></div>`;
  checkout = newCheckout();
  focusCheckout();
}

async function placeOrder(){
  if(shopMode!=='live' || checkout.step!==3 || orderBusy || !checkout.quote || !$('#checkout-terms').reportValidity())return;
  const now = savedCartItems();
  if(!checkout.uncertain && !previousAttempt && JSON.stringify(now)!==JSON.stringify(checkout.quote.items)){
    checkout.quote = currentQuote();
    renderCheckout();
    $('#order-status').textContent = 'Košík se mezitím změnil. Zkontrolujte prosím nové částky a potvrďte podmínky.';
    return;
  }
  if(!checkout.quote.items.length)return;
  if(checkout.payment==='cod' && checkout.quote.total>codLimit){
    $('#order-status').textContent = codLimitMessage();
    return;
  }
  if(checkout.quote.items.reduce((sum,item)=>sum+item.qty,0)>99){
    $('#order-status').textContent = 'V jedné objednávce lze koupit nejvýše 99 kusů. Upravte prosím košík.';
    return;
  }
  lockOrderControls(true);
  const status = $('#order-status');
  status.textContent = 'Čekáme na potvrzení objednávky.';
  const body = checkout.attemptBody || orderBody();
  try{
    const id = previousAttempt?.id || crypto.randomUUID();
    const signature = await orderSignature(id,body);
    if(previousAttempt && previousAttempt.signature!==signature){
      status.textContent = 'Předchozí pokus ještě nemá potvrzení. Pro jeho ověření zadejte stejné údaje nebo nám napište na info@mijoli.com s kódem '+id+'.';
      return;
    }
    rememberAttempt({id,signature});
    checkout.attemptBody = body;
    checkout.uncertain = true;
    const response = await fetch(shopConfig.base+'/orders',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:id,...body}),signal:AbortSignal.timeout(20000)});
    const result = await response.json().catch(()=>null);
    if(!response.ok){
      const error = knownOrderError(response.status,result);
      if(!error)throw new Error('Unconfirmed');
      rememberAttempt(null);
      checkout.attemptBody = null;
      checkout.uncertain = false;
      status.textContent = error;
      return;
    }
    if(!validReceipt(result,body))throw new Error('Incomplete receipt');
    rememberAttempt(null);
    showReceipt(result,body.items);
  }catch{
    status.textContent = checkout.uncertain ? unknownOrderMessage() : 'Odeslání se nezdařilo. Zkuste to prosím znovu.';
  }finally{
    lockOrderControls(false);
  }
}

function checkoutReview(){
  const fields = checkout.fields;
  const pickup = checkout.shipping==='packeta';
  const destination = pickup ? packetaLocation(checkout.packetaPoint)
    : `${esc(fields.street)}<br>${esc(fields.zip)} ${esc(fields.city)}<br>Česká republika`;
  const items = (checkout.quote?.items || cart).map(item=>{
    const product = byId(item.id);
    return `<div class="summary-row"><span>${item.qty} × ${esc(product.name)}</span><span>${money(product.price*item.qty)}</span></div>`;
  }).join('');
  return `<section class="review-delivery">
    <div class="review-delivery-heading"><h3 class="checkout-subtitle">Doručení</h3>${carrierLogo}</div>
    <div class="review-destination"><strong>${pickup?'Zásilkovna – výdejní místo nebo Z-BOX':'Zásilkovna domů'}</strong><br>${destination}</div>
  </section>
  <section class="review-contact"><h3 class="checkout-subtitle">Kontakt</h3>
    <p>${esc(fields.firstName)} ${esc(fields.lastName)}<br>${esc(fields.email)} · ${esc(fields.phone)}</p>
  </section>
  <section class="review-payment"><h3 class="checkout-subtitle">Platba</h3>
    <p>${paymentNames[checkout.payment]}</p>
  </section>
  <div class="review-items">${items}</div>
  ${shopConfig ? liveOrderSummary() : `<div class="summary-row"><span>Doprava</span><span>Cena zatím nestanovena</span></div>
  <div class="summary-row total"><strong>Produkty bez dopravy</strong><strong>${money(cartTotal())}</strong></div>
  <div class="checkout-actions">
    <button class="text-link" data-action="checkout-back">${icon('arrow-left')} Doprava a platba</button>
    <button class="button button-dark" data-action="checkout-finish">Dokončit ukázku <span>${icon('check')}</span></button>
  </div>`}`;
}

function renderCheckout(){
  const headings = ['Kontaktní údaje','Doprava a platba','Rekapitulace'];
  $('#checkout-title').textContent = headings[checkout.step-1];
  const note = checkout.step===1 ? 'Ukázková objednávka. Použijte smyšlené údaje.' : 'Ukázková objednávka bez platby.';
  let body;
  if(checkout.step===1)body = checkoutContact();
  else if(checkout.step===2)body = checkoutDelivery();
  else body = checkoutReview();
  $('#checkout-content').innerHTML = checkoutProgress()+(shopMode==='demo'?`<p class="demo-note">${note}</p>`:'')+body;
  if(checkout.step===2)updateDeliveryMethod();
  $('#checkout-dialog').scrollTop = 0;
  if($('#checkout-dialog').open)focusCheckout();
}

function submitCheckout(form){
  for(const field of $$('input[required]:enabled',form)){
    const value = field.value.trim();
    let error = value ? '' : 'Vyplňte prosím toto pole.';
    if(field.name==='phone' && !/^(?:\+420)?[1-9]\d{8}$/.test(value.replace(/[\s()-]/g,'').replace(/^00/,'+'))){
      error = 'Zadejte devítimístný český telefon. Předvolbu +420 můžete uvést.';
    }
    if(field.name==='email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value))error = 'Zkontrolujte e-mailovou adresu.';
    if(field.name==='street' && !/^(?:.+?\s+)?\d{1,6}[a-z]?(?:\/\d{1,5}[a-z]?)?$/iu.test(value))error = 'Na konec adresy doplňte číslo domu.';
    field.setCustomValidity(error);
    if(!field.reportValidity())return;
    checkout.fields[field.name] = value;
  }
  if(form.id==='checkout-shipping-form' && checkout.shipping==='packeta' && !checkout.packetaPoint){
    updatePacketaSelection('Pro pokračování vyberte výdejní místo nebo Z-BOX.');
    $('#packeta-open').focus();
    return;
  }
  if(shopConfig && form.id==='checkout-shipping-form'){
    checkout.quote = currentQuote();
    if(checkout.payment==='cod' && checkout.quote.total>codLimit){
      $('#payment-status').textContent = codLimitMessage();
      $('input[name="payment"]:checked').focus();
      return;
    }
  }
  checkout.step = form.id==='checkout-form' ? 2 : 3;
  renderCheckout();
}
function finishCheckout(){if(!cart.length)return;$('#checkout-title').textContent='Váš rituál je připravený.';$('#checkout-content').innerHTML=`<div class="checkout-success"><div class="success-icon">${icon('check')}</div><p class="eyebrow">UKÁZKA DOKONČENA</p><h3>Takto by začal<br>váš příběh s Mijoli.</h3><p>Prošli jste celou objednávkou.<br>Žádná objednávka nebyla odeslána a nic se neplatilo.<br>Košík jsme vám ponechali pro další prohlížení.</p><button class="button button-dark" data-action="continue-shopping">Zpátky k objevování <span>${icon('arrow-up-right')}</span></button></div>`;checkout=newCheckout();const heading=$('.checkout-success h3');heading.tabIndex=-1;heading.focus({preventScroll:true});}

function updateBottomNav(){
  const activeDialog=$('dialog[open]');
  const catalogBounds=$('#produkty').getBoundingClientRect();const inCatalog=catalogBounds.top<innerHeight*.55&&catalogBounds.bottom>innerHeight*.25;
  const active=activeDialog?.id==='cart-dialog'?'cart':inCatalog?(filter==='favorites'?'saved':'browse'):'home';
  $$('.mobile-dock [data-nav]').forEach(b=>{const selected=b.dataset.nav===active;b.classList.toggle('active',selected);if(selected)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
}
function updateCarousel(){
  const rail=$('#products-grid'), cards=$$('.product-card',rail);
  const index=cards.length?Math.max(0,Math.min(cards.length-1,Math.round(rail.scrollLeft/(cards[0].getBoundingClientRect().width+14)))):0;
  $('#carousel-progress').textContent=`${String(cards.length?index+1:0).padStart(2,'0')} / ${String(cards.length).padStart(2,'0')}`;
  $('[data-action="carousel-prev"]').disabled=!index;
  $('[data-action="carousel-next"]').disabled=index>=cards.length-1;
  $('.carousel-navigation').hidden=!cards.length;
}
function moveCarousel(direction){
  const rail=$('#products-grid'), card=$('.product-card',rail);if(!card)return;
  rail.scrollBy({left:direction*(card.getBoundingClientRect().width+14),behavior:scrollBehavior});
}
function showFilters(){
  const form=$('#filters-form');form.elements['catalog-category'].value=filter;
  form.elements['catalog-sort'].value=$('#sort').value;form.elements['stock-only'].checked=stockOnly;openDialog('filters-dialog');
}
function browseAll(){
  $$('dialog[open]').forEach(d=>d.close());
  $('#produkty').scrollIntoView({behavior:scrollBehavior});
}


const categoryCode = category => ({capsules:'KAPSLE',elixirs:'ELIXÍR',superfoods:'SUPERPOTRAVINA',other:'PÉČE'}[category]||'NÁŠ VÝBĚR');
function renderFeatured(){
  const selected=[129,81,78,96].map(byId).filter(Boolean);
  $('#featured-products').innerHTML=selected.map((p,index)=>`<article class="featured-card"><div class="featured-card-meta"><span class="product-code">${categoryCode(p.category)}</span><span class="featured-number">${String(index+1).padStart(2,'0')}</span></div><h3><button data-action="product" data-id="${p.id}">${esc(p.name)}</button></h3><p class="featured-package">${esc(p.package)}</p><span class="product-availability featured-availability ${p.inStock?'':'unavailable'}">${icon(p.inStock?'check':'info')}${p.inStock?'Skladem':'Nedostupné'}</span><button class="featured-product-image" data-action="product" data-id="${p.id}" aria-label="Prozkoumat ${esc(p.name)}"><img src="${esc(p.image)}" alt="${esc(p.fullName)}" loading="lazy" width="1024" height="1024" decoding="async"></button><div class="featured-card-bottom"><div><strong>${money(p.price)}</strong><small>CENA ZA BALENÍ</small></div><button class="button button-light" data-action="product" data-id="${p.id}">Prohlédnout ${icon('arrow-right')}</button></div></article>`).join('');
}
const approachCopy={
  composition:{title:'Vědět, co je uvnitř.',text:'Rostlinné extrakty, vitaminy i další složky. V detailu každého produktu najdete jejich seznam, doporučené užívání a důležitá upozornění.',link:'Prozkoumat produkty'},
  format:{title:'Forma, která vám vyhovuje.',text:'Kapsle pro jednoduché použití, tekuté bylinné elixíry nebo superpotraviny do vaší kuchyně. Vybírejte podle svého způsobu každodennosti.',link:'Objevit všechny formy'},
  routine:{title:'Vlastní rytmus. Malý okamžik.',text:'Rituál začíná pozorností k sobě. Najděte si čas, který vám vyhovuje, a vždy se řiďte doporučeným užíváním konkrétního výrobku.',link:'Najít svůj výběr'}
};
function setApproach(key,focus=false){
  const copy=approachCopy[key];if(!copy)return;
  $$('[data-approach]').forEach(button=>{const active=button.dataset.approach===key;button.classList.toggle('active',active);button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;if(active&&focus)button.focus();});
  $('#approach-content').setAttribute('aria-labelledby',`approach-${key}`);
  $('#approach-content').innerHTML=`<h3>${copy.title}</h3><p>${copy.text}</p><a href="#produkty" class="text-link">${copy.link} ${icon('arrow-right')}</a>`;
}
function openFinder(){
  if(!products.length){toast('Výběr se právě načítá. Zkuste to za okamžik.');return;}
  finder={step:1,category:'all',preference:'stock'};renderFinder();openDialog('finder-dialog');
}
function finderMatches(){return products.filter(p=>(finder.category==='all'||p.category===finder.category)&&(finder.preference!=='stock'||p.inStock));}
function renderFinder(){
  const progress=`<div class="finder-progress" aria-label="Krok ${finder.step} ze 3"><span class="${finder.step===1?'active':''}">01 / FORMA</span><span class="${finder.step===2?'active':''}">02 / VÝBĚR</span><span class="${finder.step===3?'active':''}">03 / VÁŠ RITUÁL</span></div>`;
  if(finder.step===1){
    const choices=[['all','mark','Nechám se překvapit','Prohlédnout všechny formy.'],['capsules','capsule','Kapsle & tobolky','Jednoduchá forma pro každý den.'],['elixirs','flask','Bylinné elixíry','Rostlinné receptury v tekuté podobě.'],['superfoods','sprout','Superpotraviny','Prostor pro váš vlastní způsob.']];
    $('#finder-content').innerHTML=progress+`<h3>Jaká forma vám sedí?</h3><p>Vyberte si podle toho, co se vám používá pohodlně.</p><form id="finder-form"><div class="finder-options">${choices.map(([value,symbol,title,text])=>`<label class="finder-option"><input type="radio" name="finder-category" value="${value}" ${finder.category===value?'checked':''}>${icon(symbol)}<span><strong>${title}</strong><small>${text}</small></span></label>`).join('')}</div><div class="finder-actions"><span>KRÁTKÝ PRŮVODCE VÝBĚREM</span><button type="submit" class="button button-dark">Pokračovat ${icon('arrow-right')}</button></div></form>`;
  }else if(finder.step===2){
    const choices=[['stock','box','Chci začít hned','Zobrazit produkty, které jsou skladem.'],['price','sliders','Vybírám podle ceny','Začít od nejnižší ceny.'],['all','grid','Chci vidět všechny možnosti','Prohlédnout celý dostupný katalog.']];
    $('#finder-content').innerHTML=progress+`<h3>Jak chcete vybírat?</h3><p>Zúžíme výběr podle toho, co je pro vás právě důležité.</p><form id="finder-form"><div class="finder-options">${choices.map(([value,symbol,title,text])=>`<label class="finder-option"><input type="radio" name="finder-preference" value="${value}" ${finder.preference===value?'checked':''}>${icon(symbol)}<span><strong>${title}</strong><small>${text}</small></span></label>`).join('')}</div><div class="finder-actions"><button type="button" class="text-link" data-action="finder-back">${icon('arrow-left')} Zpět</button><button type="submit" class="button button-dark">Připravit výběr ${icon('arrow-right')}</button></div></form>`;
  }else{
    const list=finderMatches();if(finder.preference==='price')list.sort((a,b)=>a.price-b.price);
    const emptyStock=!list.length&&finder.preference==='stock';
    $('#finder-content').innerHTML=progress+`<div class="finder-result">${icon('mark')}<span class="product-code">VÁŠ VÝBĚR JE PŘIPRAVENÝ</span><h3>Váš rituál.<br>Vaše vlastní forma.</h3><p>${finder.category==='all'?'Všechny formy':esc(labels[finder.category])} · ${list.length} ${list.length===1?'produkt':list.length>1&&list.length<5?'produkty':'produktů'}${finder.preference==='stock'?' skladem':''}</p>${emptyStock?'<p class="finder-empty">V této kategorii nyní nemáme produkty skladem. Můžete si prohlédnout celou kategorii nebo se vrátit k výběru formy.</p>':''}<div class="finder-preview">${list.slice(0,3).map(p=>`<span>${esc(p.name)}<small>${money(p.price)}</small></span>`).join('')}</div></div><div class="finder-actions"><button class="text-link" data-action="finder-back">${icon('arrow-left')} Zpět</button><button class="button button-dark" data-action="${emptyStock?'finder-show-all':'finder-apply'}">${emptyStock?'Zobrazit celou kategorii':'Prohlédnout výběr'} ${icon('arrow-right')}</button></div>`;
  }
  $('#finder-dialog').scrollTop=0;
  const heading=$('#finder-content h3');heading.tabIndex=-1;if($('#finder-dialog').open)heading.focus({preventScroll:true});
}
function applyFinder(){
  catalogQuery='';stockOnly=finder.preference==='stock';$('#sort').value=finder.preference==='price'?'price-asc':'featured';setFilter(finder.category);closeDialog($('#finder-dialog'));$('#produkty').scrollIntoView({behavior:scrollBehavior});
}
document.addEventListener('keydown',event=>{
  const tab=event.target.closest('[data-approach]');if(!tab)return;
  const keys=Object.keys(approachCopy),index=keys.indexOf(tab.dataset.approach);
  let next=null;if(event.key==='ArrowRight')next=keys[(index+1)%keys.length];if(event.key==='ArrowLeft')next=keys[(index+keys.length-1)%keys.length];if(event.key==='Home')next=keys[0];if(event.key==='End')next=keys.at(-1);
  if(next){event.preventDefault();setApproach(next,true);}
});

document.addEventListener('click',event=>{const target=event.target.closest('button,a');if(!target)return;if(target.matches('.header nav a')){$('.header nav').classList.remove('open');$('.menu-button').setAttribute('aria-expanded','false');}if(target.dataset.approach){setApproach(target.dataset.approach);return;}if(target.hasAttribute('data-close')){closeDialog(target);return;}if(target.dataset.filter){setFilter(target.dataset.filter);return;}if(target.dataset.category){setFilter(target.dataset.category);$('.header nav').classList.remove('open');$('.menu-button').setAttribute('aria-expanded','false');return;}const action=target.dataset.action,id=target.dataset.id;if(!action)return;switch(action){case'finder':openFinder();break;case'finder-back':finder.step=Math.max(1,finder.step-1);renderFinder();break;case'finder-apply':applyFinder();break;case'finder-show-all':finder.preference='all';renderFinder();break;case'home':$$('dialog[open]').forEach(d=>d.close());history.replaceState(null,'',location.pathname+location.search);window.scrollTo({top:0,behavior:scrollBehavior});break;case'browse':browseAll();break;case'search-all':showAllSearchResults();break;case'catalog-clear':case'clear-query':catalogQuery='';if($('#catalog-search'))$('#catalog-search').value='';visibleCount=8;renderProducts();if(action==='catalog-clear')$('#catalog-search')?.focus({preventScroll:true});break;case'clear-category':setFilter('all');break;case'clear-stock':stockOnly=false;visibleCount=8;renderProducts();break;case'clear-sort':$('#sort').value='featured';visibleCount=8;renderProducts();break;case'reset-filters':resetFilters();break;case'view-gallery':case'view-grid':catalogView=action==='view-grid'?'grid':'gallery';storage.set('mijoli-view-v3',catalogView);document.body.dataset.catalogView=catalogView;renderProducts();break;case'filters':showFilters();break;case'filters-reset':$('#filters-form').reset();$('#filters-form').elements['catalog-category'].value='all';$('#filters-form').elements['catalog-sort'].value='featured';break;case'carousel-prev':moveCarousel(-1);break;case'carousel-next':moveCarousel(1);break;case'detail-prev':case'detail-next':{const list=detailCollection,index=list.findIndex(p=>p.id===detailId),next=list[index+(action==='detail-next'?1:-1)];if(next)openProduct(next.id);break;}case'menu':{const nav=$('.header nav');nav.classList.toggle('open');target.setAttribute('aria-expanded',String(nav.classList.contains('open')));break;}case'search':openDialog('search-dialog');$('#search-input').value='';searchProducts();$('#search-input').focus();break;case'favorites':setFilter('favorites');$('#produkty').scrollIntoView({behavior:scrollBehavior});break;case'favorite':saveFavorite(id);break;case'product':openProduct(id,target.closest('#featured-products')?[129,81,78,96].map(byId).filter(Boolean):target.closest('#search-results')?searchMatches:target.closest('#cart-content')?cart.map(item=>byId(item.id)).filter(Boolean):null);break;case'add':addToCart(id);break;case'cart':renderCart();openDialog('cart-dialog');break;case'cart-minus':changeQuantity(id,-1);break;case'cart-plus':changeQuantity(id,1);break;case'remove':removeCartItem(id);break;case'detail-minus':detailQty=Math.max(1,detailQty-1);updateDetailQuantity();break;case'detail-plus':detailQty=Math.min(99,detailQty+1);updateDetailQuantity();break;case'detail-add':addToCart(detailId,detailQty);$('#product-dialog').close();openDialog('cart-dialog');break;case'continue-shopping':$$('dialog[open]').forEach(d=>d.close());$('#produkty').scrollIntoView({behavior:scrollBehavior});break;case'checkout':if(cart.length && ['demo','live'].includes(shopMode)){checkout.step=checkout.uncertain?3:1;renderCheckout();openDialog('checkout-dialog');focusCheckout();}break;case'checkout-back':checkout.step=Math.max(1,checkout.step-1);renderCheckout();break;case'packeta-open':openPacketaMap();break;case'checkout-finish':if(shopMode==='live')placeOrder();else if(shopMode==='demo')finishCheckout();break;case'privacy':openDialog('info-dialog');break;case'clear-data':cart=[];favorites=[];persist();renderProducts();renderCart();toast('Košík i oblíbené jsou vymazané.');break;}});
document.addEventListener('submit',event=>{if(event.target.id==='finder-form'){event.preventDefault();const data=new FormData(event.target);if(finder.step===1)finder.category=data.get('finder-category')||'all';else finder.preference=data.get('finder-preference')||'stock';finder.step=Math.min(3,finder.step+1);renderFinder();return;}if(event.target.id==='filters-form'){event.preventDefault();const data=new FormData(event.target);stockOnly=data.has('stock-only');$('#sort').value=data.get('catalog-sort');setFilter(data.get('catalog-category'));closeDialog(event.target);$('#produkty').scrollIntoView({behavior:scrollBehavior});return;}});
const checkoutDialog = $('#checkout-dialog');
checkoutDialog.addEventListener('submit',event=>{
  const form = event.target;
  if(!['checkout-form','checkout-shipping-form'].includes(form.id))return;
  event.preventDefault();
  submitCheckout(form);
});

checkoutDialog.addEventListener('input',event=>{
  const input = event.target;
  if(!input.matches('input[required][name]'))return;
  input.setCustomValidity('');
  checkout.fields[input.name] = input.value;
});

checkoutDialog.addEventListener('change',event=>{
  const input = event.target;
  const paymentStatus = $('#payment-status');
  if(paymentStatus)paymentStatus.textContent = '';
  if(input.name==='shipping'){
    checkout.shipping = input.value;
    updateDeliveryMethod();
  }
  if(input.name==='payment')checkout.payment = input.value;
});
let railFrame,navFrame;
$('#products-grid').addEventListener('scroll',()=>{cancelAnimationFrame(railFrame);railFrame=requestAnimationFrame(updateCarousel);},{passive:true});
window.addEventListener('scroll',()=>{cancelAnimationFrame(navFrame);navFrame=requestAnimationFrame(updateBottomNav);},{passive:true});
window.addEventListener('resize',()=>requestAnimationFrame(updateCarousel));
$('#search-input').addEventListener('input',searchProducts);
$('#search-input').addEventListener('keydown',event=>{if(event.key==='Enter'&&event.target.value.trim()){event.preventDefault();showAllSearchResults();}});
$('#catalog-search')?.addEventListener('input',event=>{catalogQuery=event.target.value.slice(0,200);clearTimeout(catalogSearchTimer);catalogSearchTimer=setTimeout(()=>{visibleCount=8;renderProducts();},150);});
$('#catalog-stock')?.addEventListener('change',event=>{stockOnly=event.target.checked;visibleCount=8;renderProducts();});
$('#sort').addEventListener('change',()=>{visibleCount=8;renderProducts();});
$('#show-more').addEventListener('click',()=>{visibleCount+=8;renderProducts(true);});
$$('dialog').forEach(dialog=>{dialog.addEventListener('click',e=>{if(e.target===dialog){const b=dialog.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)closeDialog(dialog);}});dialog.addEventListener('cancel',event=>{event.preventDefault();closeDialog(dialog);});dialog.addEventListener('close',updateBottomNav);});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){$('.header nav').classList.remove('open');$('.menu-button').setAttribute('aria-expanded','false');}});
if('IntersectionObserver'in window&&!matchMedia('(prefers-reduced-motion: reduce)').matches){document.documentElement.classList.add('js-motion');const observer=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add('is-visible');observer.unobserve(entry.target);}}),{threshold:.08});$$('.reveal').forEach(el=>observer.observe(el));}
async function init(){try{const [response]=await Promise.all([fetch('products.json?v=2.2.0'),loadShopConfig()]);if(!response.ok)throw new Error('Catalog unavailable');products=await response.json();cart=cart.filter(i=>byId(i.id)?.inStock&&Number.isFinite(i.qty)&&i.qty>0).map(i=>({id:Number(i.id),qty:Math.min(99,Math.floor(i.qty))}));favorites=[...new Set(favorites.map(Number).filter(id=>byId(id)))];persist();readCatalogUrl();renderFeatured();renderProducts();renderCart();if(['#produkty','#pribeh','#ritual'].includes(location.hash))requestAnimationFrame(()=>$(location.hash)?.scrollIntoView({behavior:'instant'}));}catch(error){$('#products-grid').innerHTML=`<div class="empty-state"><h3>Katalog se nepodařilo načíst.</h3><p>Zkuste obnovit stránku nebo nám napište na <a href="mailto:info@mijoli.com">info@mijoli.com</a>.</p></div>`;$('#show-more').hidden=true;console.error('Mijoli: katalog nelze načíst.');}}
init();
