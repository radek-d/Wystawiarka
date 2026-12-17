importScripts('amazon-links.js')

const ALLOWED_PANEL_URL = /^(?:http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/|https:\/\/[a-z0-9-]+\.vercel\.app\/)/i
const TAB_COOLDOWN_MS = 1200

/** Po tylu ms bez kolejnego odczytu zamykamy okno. Krócej niż 30 s, po których przeglądarka usypia ten skrypt. */
const READER_IDLE_MS = 20000

let importQueue = Promise.resolve()
let readerTimer

function enqueueImport(task) {
  const run = importQueue.then(task, task)
  importQueue = run.then(
    () => new Promise(resolve => setTimeout(resolve, TAB_COOLDOWN_MS)),
    () => new Promise(resolve => setTimeout(resolve, TAB_COOLDOWN_MS))
  )
  return run
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if ((message.type !== 'wystawiarka-import-product' && message.type !== 'mikiseller-import-product') ||
      sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
      !ALLOWED_PANEL_URL.test(sender.url || '')) return
  enqueueImport(() => importProduct(message.url))
    .then(reply, error => reply({ error: error.message }))
  return true
})

// ---------- Linki Amazon przy zamówieniach Allegro ----------

const PANEL = 'https://wystawiarka.vercel.app'

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !/^https:\/\/(?:salescenter\.allegro\.com|allegro\.pl)\//.test(sender.url || '')) return
  if (message.type === 'wystawiarka-refresh-price') {
    if (!/^[0-9a-f-]{36}$/.test(message.row) || !amazonLinks.strictPage(message.url)) return
    refreshPrice(message.row, message.url).then(reply, () => reply({ error: 'Brak połączenia z Wystawiarką' }))
    return true
  }
  if (message.type === 'wystawiarka-open-alerts') {
    if (!/^\d{8,14}$/.test(message.id)) return
    chrome.windows.create({ url: PANEL + '/alerts?offer=' + message.id, type: 'popup', width: 1100, height: 850 }).then(() => reply({ ok: true }), () => reply(null))
    return true
  }
  if (message.type === 'wystawiarka-to-cart') {
    const qty = Number.isInteger(message.qty) && message.qty >= 1 && message.qty <= 30 ? message.qty : 1
    addToCart(message.url, sender.tab?.windowId, qty).then(reply, error => reply({ error: error.message }))
    return true
  }
  if (message.type !== 'wystawiarka-offer-links' ||
      !Array.isArray(message.ids) || !message.ids.every(id => /^\d{8,14}$/.test(id))) return
  offerLinks(message.ids).then(reply, () => reply(null))
  return true
})

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type !== 'wystawiarka-save-link' || sender.id !== chrome.runtime.id ||
      !/^https:\/\/(?:salescenter\.allegro\.com|allegro\.pl)\//.test(sender.url || '') ||
      !/^\d{8,14}$/.test(message.id) || !amazonLinks.strictPage(message.url)) return
  saveLink(message.id, message.url).then(reply, () => reply({ error: 'Brak połączenia z Wystawiarką' }))
  return true
})

/** Odczyt ceny i dostawy z amazon.pl dla jednej oferty teraz, jak „Odśwież” w rejestrze: Wystawiarka przelicza marżę i tworzy alerty, Allegro się nie zmienia. */
async function refreshPrice(row, url) {
  let body
  try {
    const p = await enqueueImport(() => importProduct(url))
    // Tylko pola potrzebne do ceny i dostawy.
    body = { offerId: row, product: { title: p.title, priceText: p.priceText, url: p.url, asin: p.asin, deliveryText: p.deliveryText, availabilityText: p.availabilityText } }
  } catch (error) {
    body = { offerId: row, error: String(error?.message || 'Błąd odczytu amazon.pl').slice(0, 500) }
  }
  const response = await fetch(PANEL + '/api/amazon/refresh', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) })
  if (response.status === 401) return { error: 'Zaloguj się do Wystawiarki w tej przeglądarce' }
  const answer = await response.json().catch(() => null)
  return response.ok && answer ? answer : { error: answer?.error ?? 'Wystawiarka nie zapisała odczytu' }
}

/** Dopisuje link Amazon do oferty w Wystawiarce (nic nie zmienia w Allegro). */
async function saveLink(id, url) {
  const response = await fetch(PANEL + '/api/extension/amazon-links', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, url }), signal: AbortSignal.timeout(20000) })
  if (response.status === 401) return { error: 'Zaloguj się do Wystawiarki w tej przeglądarce' }
  const answer = await response.json().catch(() => null)
  return response.ok ? answer : { error: answer?.error ?? 'Wystawiarka nie zapisała linku' }
}

/** Sesja to zwykłe logowanie do Wystawiarki w tej przeglądarce; RLS zwraca tylko oferty kont tej osoby. */
async function offerLinks(ids) {
  const response = await fetch(PANEL + '/api/extension/amazon-links?ids=' + ids.join(','), { credentials: 'include', signal: AbortSignal.timeout(20000) })
  if (response.status === 401) return { loggedOut: true }
  return response.ok ? response.json() : null
}

/** Otwiera kartę produktu na wierzchu i prosi ją o kliknięcie „Dodaj do koszyka”. Karta zostaje otwarta, żeby było widać wynik. */
async function addToCart(raw, windowId, qty = 1) {
  const item = amazonLinks.product(raw)
  if (!item) throw Error('Nieprawidłowy link Amazon.')
  const tab = await chrome.tabs.create({ url: item.url, windowId, active: true })
  const tries = 30
  for (let n = 1; n <= tries; n++) {
    await new Promise(resolve => setTimeout(resolve, 500))
    const answer = await chrome.tabs.sendMessage(tab.id, { type: 'wystawiarka-add-to-cart', asin: item.asin, qty, last: n === tries }, { frameId: 0 }).catch(() => null)
    if (answer) return answer
  }
  throw Error('Amazon nie wczytał karty produktu.')
}

// ---------- Okna w tle ----------
// Strony Amazon otwieramy w osobnym, zminimalizowanym oknie, żeby nie pojawiały się między kartami użytkownika.

/** Numer okna do odczytów. Jedno okno służy całej serii; przeglądarka usypia ten skrypt, więc pamiętamy je w pamięci sesji. */
async function backgroundWindow(key, incognito) {
  const saved = (await chrome.storage.session.get(key))[key]
  const open = saved ? await chrome.windows.get(saved.windowId).catch(() => null) : null
  if (open?.incognito === incognito) return open.id
  const created = await chrome.windows.create({ url: 'about:blank', incognito, focused: false, state: 'minimized' })
  const [blank] = await chrome.tabs.query({ windowId: created.id })
  await chrome.storage.session.set({ [key]: { windowId: created.id, tabId: blank?.id } })
  return created.id
}

/** Zamyka tylko własną pustą kartę. Okno znika razem z nią, chyba że użytkownik otworzył w nim coś swojego. */
async function closeBackgroundWindow(key) {
  const saved = (await chrome.storage.session.get(key))[key]
  if (saved?.tabId) await chrome.tabs.remove(saved.tabId).catch(() => {})
  await chrome.storage.session.remove(key)
  return { ok: true }
}

async function importProduct(raw) {
  const url = amazonLinks.strictPage(raw)
  if (!url) return readShop(raw)
  clearTimeout(readerTimer)
  const tab = await chrome.tabs.create({ url, windowId: await backgroundWindow('readerWindow', false), active: false })
  let noPrice = null
  try {
    for (let attempt = 0; attempt < 35; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 650))
      const product = await chrome.tabs.sendMessage(tab.id, { type: 'wystawiarka-read-product' }, { frameId: 0 }).catch(() => null)
      if (product?.title && (product.description || product.photos?.length || product.bullets?.length || product.specs?.length)) {
        if (product.priceText || /niedostępn|unavailable/i.test(product.availabilityText || '')) return product
        // Bez ceny Wystawiarka uzna produkt za niedostępny, więc czekamy na pełne wczytanie strony i czytamy jeszcze raz.
        const loaded = (await chrome.tabs.get(tab.id).catch(() => null))?.status === 'complete'
        if (loaded && noPrice) return product
        if (loaded) noPrice = product
      }
    }
    if (noPrice) return noPrice
    throw Error('Amazon nie udostępnił danych tej oferty w przeglądarce. Otwórz link ręcznie i sprawdź, czy karta produktu jest dostępna.')
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => {})
    clearTimeout(readerTimer)
    // Przez kolejkę, żeby nie zamknąć okna w trakcie następnego odczytu.
    readerTimer = setTimeout(() => enqueueImport(() => closeBackgroundWindow('readerWindow')), READER_IDLE_MS)
  }
}

// ---------- Inne sklepy (Empik, Media Expert, Allegro, dowolny sklep) ----------
// Tylko cena, dostępność i termin dostawy: koszt zakupu i czas wysyłki oferty, tak jak z amazon.pl.

function shopUrl(raw) {
  try {
    const u = new URL(String(raw).trim())
    if (u.protocol !== 'https:' || u.port || u.username || u.password || !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname) || /(?:^|\.)amazon\./i.test(u.hostname)) return null
    return u.href
  } catch { return null }
}

async function readShop(raw) {
  const url = shopUrl(raw)
  if (!url) throw Error('Wklej prawidłowy link HTTPS do strony produktu w sklepie (Amazon z /dp/ASIN).')
  clearTimeout(readerTimer)
  const tab = await chrome.tabs.create({ url, windowId: await backgroundWindow('readerWindow', false), active: false })
  let last = null
  let afterLoad = 0
  try {
    for (let attempt = 0; attempt < 45; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 700))
      const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readShopPage }).catch(() => [])
      const page = res?.result
      if (page?.title) last = page
      const loaded = (await chrome.tabs.get(tab.id).catch(() => null))?.status === 'complete'
      if (last?.priceText && last.deliveryText) return last
      // Termin dostawy i cenę sklepy często doczytują po wczytaniu strony: po pełnym wczytaniu czekamy jeszcze ok. 5 s.
      if (loaded && ++afterLoad > 7 && last) return last
    }
    if (last) return last
    throw Error('Sklep nie pokazał strony produktu w przeglądarce. Otwórz link ręcznie i sprawdź, czy strona działa.')
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => {})
    clearTimeout(readerTimer)
    readerTimer = setTimeout(() => enqueueImport(() => closeBackgroundWindow('readerWindow')), READER_IDLE_MS)
  }
}

/** Działa w karcie sklepu (chrome.scripting), więc musi być samodzielna: dane produktu (JSON-LD, meta) i linie z terminem dostawy. */
function readShopPage() {
  const out = { title: '', url: location.href, priceText: null, availabilityText: null, deliveryText: null }
  const products = []
  const walk = (n) => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(walk)
    if ([].concat(n['@type'] || []).some(t => /^(?:Product|IndividualProduct|ProductGroup)$/i.test(t))) products.push(n)
    walk(n['@graph']); walk(n.mainEntity); walk(n.hasVariant)
  }
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try { walk(JSON.parse(s.textContent)) } catch {}
  }
  for (const p of products) {
    const offers = [].concat(p.offers || []).flatMap(o => (o && o.offers ? [].concat(o.offers) : [o]))
    for (const o of offers) {
      const price = o && (o.price ?? o.lowPrice ?? o.priceSpecification?.price)
      if (price == null || out.priceText) continue
      out.priceText = String(price).replace(',', '.') + ' ' + (o.priceCurrency || o.priceSpecification?.priceCurrency || p.offers?.priceCurrency || 'PLN')
      out.title = String(p.name || '')
      if (/OutOfStock|SoldOut|Discontinued/i.test(String(o.availability || ''))) out.availabilityText = 'Obecnie niedostępny'
    }
  }
  if (!out.priceText) {
    const meta = (sel) => document.querySelector(sel)?.getAttribute('content')
    // Cena promocyjna przed zwykłą (Empik: product:sale_price:amount przy pustym product:price:amount), na końcu widoczna cena z „zł”.
    const shown = [...document.querySelectorAll('[itemprop="price"], [data-ta="price"], [data-testid*="price" i]')].map(e => e.textContent || '').find(t => /\d.*zł/.test(t))
    const price = meta('meta[property="product:sale_price:amount"]') || meta('meta[property="product:price:amount"]') || meta('meta[property="og:price:amount"]') || meta('[itemprop="price"][content]') || shown
    const currency = meta('meta[property="product:price:currency"]') || meta('meta[property="og:price:currency"]') || meta('[itemprop="priceCurrency"]') || 'PLN'
    if (price && /\d/.test(price)) out.priceText = price.trim().replace(/\s+/g, ' ') + ' ' + currency
  }
  out.title = (out.title || document.querySelector('meta[property="og:title"]')?.getAttribute('content') || document.title || '').trim().slice(0, 900)
  const text = document.body?.innerText || ''
  if (!out.priceText && /(?:produkt|towar|oferta)\s+(?:jest\s+)?(?:chwilowo |obecnie |czasowo |aktualnie )?niedostępn|brak w magazynie|wyprzedan|oferta (?:została )?zakończona/i.test(text)) {
    out.availabilityText = 'Obecnie niedostępny'
  }
  const KEY = /dostaw|wysył|wysyl|kurier|u ciebie|doręcz|otrzymasz|paczkomat/i
  const WHEN = /jutro|dzi[śs]|poniedzia|wtor|środ|czwart|piąt|sobot|niedziel|\b(?:pon|wt|śr|czw|pt|sob|ndz)\.|\d{1,2}\.\d{1,2}|\d{1,2}\s*(?:sty|lut|mar|kwi|maj|cze|lip|sie|wrz|paź|lis|gru)|\d+\s*(?:h\b|godz|dni|dzień|dnia)/i
  const lines = text.split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(s => s && s.length < 160).slice(0, 4000)
  const found = []
  for (let i = 0; i < lines.length && found.length < 3; i++) {
    const line = lines[i]
    if (/zwrot|darmowa dostawa od|gwarancj/i.test(line)) continue
    let both = KEY.test(line) && WHEN.test(line) ? line : null
    // Nagłówek („Kurier”) i termin w następnej linii czytamy razem, a tamtej linii już nie liczymy osobno.
    if (!both && KEY.test(line) && lines[i + 1] && WHEN.test(lines[i + 1]) && !/zwrot/i.test(lines[i + 1])) both = line + ' ' + lines[++i]
    if (both && !found.includes(both)) found.push(both)
  }
  out.deliveryText = found.length ? found.join(' | ').slice(0, 300) : null
  return out
}

// ---------- Agent szukający produktów ----------
// Pracuje wyłącznie w osobnym oknie prywatnym, więc nie używa żadnego konta Amazon zalogowanego w przeglądarce.

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if ((message.type !== 'wystawiarka-agent-read' && message.type !== 'wystawiarka-agent-end') ||
      sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
      !ALLOWED_PANEL_URL.test(sender.url || '')) return
  enqueueImport(() => message.type === 'wystawiarka-agent-end' ? closeBackgroundWindow('agentWindow') : readForAgent(message.url))
    .then(reply, error => reply({ error: error.message }))
  return true
})

/** Tylko wyniki wyszukiwania i karty produktów z amazon.pl. */
function agentUrl(raw) {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.hostname !== 'www.amazon.pl') return null
    return url.pathname === '/s' && url.searchParams.get('k') ? url.href : amazonLinks.strictPage(raw)
  } catch { return null }
}

async function readForAgent(raw) {
  const url = agentUrl(raw)
  if (!url) throw Error('Agent otwiera tylko wyniki wyszukiwania i karty produktów z amazon.pl.')
  if (!(await chrome.extension.isAllowedIncognitoAccess())) return { incognitoOff: true }
  const tab = await chrome.tabs.create({ url, windowId: await backgroundWindow('agentWindow', true), active: false })
  let last = null
  try {
    for (let attempt = 0; attempt < 35; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 650))
      const page = await chrome.tabs.sendMessage(tab.id, { type: 'wystawiarka-read-agent' }, { frameId: 0 }).catch(() => null)
      if (!page) continue
      last = page
      if (page.blocked || page.signedIn || page.product || page.results?.length) return page
    }
    if (last?.results) return last
    throw Error('Amazon nie pokazał tej strony w oknie prywatnym.')
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => {})
  }
}

async function transformedImage(url, strength, mirror) {
  const response = await fetch(url, {credentials: "omit", signal: AbortSignal.timeout(30000)});
  if (!response.ok) throw new Error("Nie udało się pobrać zdjęcia do rozjaśnienia.");
  const bitmap = await createImageBitmap(await response.blob());
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    context.filter = "brightness(" + (1 + strength / 100) + ")";
    if (mirror) {
      context.translate(bitmap.width, 0);
      context.scale(-1, 1);
    }
    context.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({type: "image/png"});
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 32768) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    }
    return "data:image/png;base64," + btoa(binary);
  } finally {
    bitmap.close();
  }
}
function withTimeout(promise, milliseconds, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), milliseconds); })
  ]).finally(() => clearTimeout(timer));
}
function waitForDownload(id) {
  return new Promise((resolve, reject) => {
    let timer, finished = false;
    const finish = (error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      chrome.downloads.onChanged.removeListener(onChange);
      if (error) reject(new Error(error)); else resolve();
    };
    const onChange = delta => {
      if (delta.id !== id || !delta.state) return;
      if (delta.state.current === "complete") finish();
      else if (delta.state.current === "interrupted") finish(delta.error?.current || "Pobieranie przerwano.");
    };
    chrome.downloads.onChanged.addListener(onChange);
    timer = setTimeout(async () => {
      try {
        await withTimeout(chrome.downloads.cancel(id), 5000, "Brak odpowiedzi przeglądarki.");
        const [item] = await withTimeout(chrome.downloads.search({id}), 5000, "Brak odpowiedzi przeglądarki.");
        if (item?.state === "complete") finish();
        else finish("Pobieranie trwało zbyt długo i zostało przerwane. Możesz je ponowić.");
      } catch {
        finish("Nie udało się potwierdzić zakończenia pobierania. Sprawdź listę pobrań przeglądarki.");
      }
    }, 90000);
    chrome.downloads.search({id}).then(items => {
      const item = items[0];
      if (!item) finish("Brak pobrania.");
      else if (item.state === "complete") finish();
      else if (item.state === "interrupted") finish(item.error || "Pobieranie przerwano.");
    }).catch(error => finish(error.message));
  });
}
chrome.action.onClicked.addListener(tab => {
  chrome.tabs.sendMessage(tab.id, {type: "toggle"}).catch(() => {});
});

async function offerNumber(asin, pageUrl) {
  const page = new URL(pageUrl);
  const market = page.hostname.replace(/^(www|smile|m)\./, "");
  const product = asin === "oferta" ? page.pathname : asin.toUpperCase();
  const key = "offer:" + market + ":" + product;
  return navigator.locks.request("offer-numbers", async () => {
    const storage = chrome.storage.local;
    const existing = (await storage.get(key))[key];
    if (existing) return existing;
    let number, usedKey;
    do {
      const [random] = crypto.getRandomValues(new Uint32Array(1));
      number = String(10000000 + random % 90000000);
      usedKey = "used:" + number;
    } while ((await storage.get(usedKey))[usedKey]);
    await storage.set({[key]: number, [usedKey]: true});
    return number;
  });
}
chrome.runtime.onMessage.addListener((gallery, sender, reply) => {
  if (!sender.tab || sender.id !== chrome.runtime.id || !["download","edit"].includes(gallery.type)) return;
  if (!/^(?:oferta|[a-z0-9]{10})$/i.test(gallery.asin) || !Array.isArray(gallery.urls)) return;
  if (gallery.number !== undefined && (!Number.isSafeInteger(gallery.number) || gallery.number < 1 || gallery.urls.length !== 1)) return;
  if (!gallery.urls.every(raw => {
    try {
      const u = new URL(raw);
      return u.protocol === "https:" && /(^|\.)(media-amazon\.com|ssl-images-amazon\.com|images-amazon\.com|amazon\.com|amazon\.pl)$/i.test(u.hostname) && /^\/images\/[IS]\/(?:[^/]+\/)*[^/]+\.(jpe?g|png|webp|avif|gif)$/i.test(u.pathname);
    } catch { return false; }
  })) return;
  async function downloadGallery() {
    const suffix = await offerNumber(gallery.asin, sender.url);
    if (gallery.type === "edit") {
      if (!gallery.number || gallery.urls.length !== 1) throw Error();
      return {filename: gallery.number+"-"+suffix+".png"};
    }
    let count = 0;
    for (const [index, url] of gallery.urls.entries()) {
      const ext = new URL(url).pathname.split(".").pop().toLowerCase();
      const number=gallery.number ?? (index+1);
      try {
        const strength = Math.max(0, Math.min(40, Number(gallery.strength ?? 12) || 0));
        const transformed = gallery.brighten === true || gallery.mirror === true;
        const outputUrl = transformed
          ? await withTimeout(transformedImage(url, gallery.brighten === true ? strength : 0, gallery.mirror === true),
              45000, "Przygotowanie zdjęcia trwało zbyt długo.")
          : url;
        const filename = number + "-" + suffix + "." + (transformed ? "png" : ext);
        const id = await chrome.downloads.download({url: outputUrl, filename, saveAs: false, conflictAction: "uniquify"});
        await waitForDownload(id);
        count++;
      } catch (error) { return {count, error: String(error.message || error)}; }
    }
    return {count};
  }
  downloadGallery().then(reply, error => reply({count:0, error:String(error?.message || error)}));
  return true;
});
