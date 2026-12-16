function readGallery(document = window.document, address = window.location.href) {
  const location = new URL(address);
  const rail = document.querySelector("#altImages");
  const hero = document.querySelector("#landingImage, #imgBlkFront, #ebooksImgBlkFront");
  const images = new Map();
  const asin = document.querySelector("input#ASIN")?.value || location.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})\b/i)?.[1];
  function asset(raw) {
    if (typeof raw !== "string" || !raw) return null;
    try {
      const url = new URL(raw.replace(/\\u002f|\\\//gi, "/").replace(/\\u003a/gi, ":").replace(/\\u0026|&amp;/gi, "&"), location.href);
      if (url.protocol !== "https:" || !/(^|\.)(media-amazon\.com|ssl-images-amazon\.com|images-amazon\.com|amazon\.com|amazon\.pl)$/i.test(url.hostname)) return null;
      url.pathname = url.pathname.replace(/\/images\/W\/[^/]+\/images\//, "/images/");
      const match = url.pathname.match(/^(\/images\/[IS]\/(?:[^/]+\/)*[^/]+?)(?:\._[^/]*_)?\.(jpe?g|png|webp|avif|gif)$/i);
      if (!match) return null;
      return {id: match[1], url: url.href, original: url.origin + match[1] + "." + match[2] + url.search};
    } catch { return null; }
  }
  function collect(rawUrls) {
    const assets = rawUrls.map(asset).filter(Boolean);
    if (!assets.length) return null;
    return {
      id: assets[0].id,
      preview: assets[0].url,
      candidates: [...new Set(assets.flatMap(a => [a.original, a.url]))]
    };
  }
  function fromImage(img) {
    if (!img) return null;
    let dynamic = {};
    try { dynamic = JSON.parse(img.dataset.aDynamicImage || "{}") || {}; } catch {}
    const sources = (img.srcset || "").split(",").map(entry => entry.trim().split(/\s+/)[0]);
    const src = img.getAttribute("src");
    const raw = [img.currentSrc, src, img.dataset.oldHires, img.dataset.aHiResSrc, img.dataset.zoomImage, img.dataset.src, ...Object.keys(dynamic), ...sources];
    const primary = asset(img.currentSrc) || asset(src) || raw.map(asset).find(Boolean);
    if (!primary) return null;
    return collect(raw.filter(url => asset(url)?.id === primary.id));
  }
  function add(photo, id = photo?.id) {
    if (!photo) return;
    const existing = images.get(id);
    if (!existing) images.set(id, photo);
    else existing.candidates = [...new Set([...photo.candidates, ...existing.candidates])];
  }
  for (const item of rail?.querySelectorAll("li") || []) {
    if (item.matches(".videoThumbnail, [class~='360Thumbnail']") || item.querySelector(".videoThumbnail, .a-icon-play, .a-icon-video")) continue;
    add(fromImage(item.querySelector("img")));
  }
  for (const img of document.querySelectorAll("#imageBlockThumbs img, #imageBlockThumbs_feature_div img, #imageBlock .imageThumbnail img")) {
    if (!img.closest(".videoThumbnail, .videoBlockIngress, [data-thumb-action=video], [class~='360Thumbnail']") && !/video/i.test(img.alt)) add(fromImage(img));
  }
  const main = fromImage(hero);
  // The selected thumbnail and hero may briefly refer to different images.
  // Only combine them when their asset identity agrees.
  if (main && (images.has(main.id) || !images.size)) add(main);
  // Parse gallery arrays as data. Nested arrays in "main" contain image dimensions.
  function readArray(text, start) {
    let depth = 0, quoted = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === "\\") i++;
        else if (ch === '"') quoted = false;
      } else if (ch === '"') quoted = true;
      else if (ch === "[") depth++;
      else if (ch === "]" && --depth === 0) {
        try { return JSON.parse(text.slice(start, i + 1)); } catch { return []; }
      }
    }
    return [];
  }
  let bestGroup, bestScore = -1;
  for (const script of document.querySelectorAll("script")) {
    const source = script.textContent || "";
    if (!source.includes("colorImages")) continue;
    const anchors = [...source.matchAll(/\[\s*\{\s*"(?:hiRes|large|thumb|variant|main|mainUrl)"\s*:/g)];
    for (const anchor of anchors) {
      const rows = readArray(source, anchor.index).filter(p => p && (p.hiRes || p.large));
      const photos = rows.map(p => {
        const photo = collect([p.hiRes, p.large, p.mainUrl, ...Object.keys(p.main || {}), p.thumb]);
        if (photo) photo.variant = p.variant;
        return photo;
      }).filter(Boolean);
      if (!photos.length) continue;
      const key = source.slice(0, anchor.index).match(/["']?([\w-]+)["']?\s*:\s*$/)?.[1];
      const asinMatch = asin && key === asin;
      if (key && /^[A-Z0-9]{10}$/.test(key) && !asinMatch) continue;
      const visibleUrls = new Set([...images.values()].flatMap(p => p.candidates));
      const matches = photos.filter(p => p.candidates.some(url => visibleUrls.has(url))).length;
      const productBlock = source.includes("ImageBlockATF") || (asin && source.includes(asin));
      if (!asinMatch && !matches && !(productBlock && anchors.length === 1 && (!asin || !source.match(/["'](?:parentAsin|asin)["']\s*:/i) || source.includes(asin)))) continue;
      const score = (asinMatch ? 10000 : 0) + matches * 10 + (key === "initial" ? 1 : 0);
      if (score > bestScore) { bestGroup = photos; bestScore = score; }
    }
  }
  if (bestGroup) {
    const visible = [...images.values()];
    const mainIndex = bestGroup.findIndex(p => p.variant === "MAIN");
    if (mainIndex > 0) bestGroup.unshift(bestGroup.splice(mainIndex, 1)[0]);
    const covered = new Set();
    images.clear();
    for (const photo of bestGroup) {
      for (const thumb of visible) {
        if (thumb.candidates.some(url => photo.candidates.includes(url))) {
          covered.add(thumb.id);
          photo.candidates = [...new Set([...photo.candidates, ...thumb.candidates])];
          photo.preview = thumb.preview;
        }
      }
      add(photo);
    }
    if (bestGroup.length < visible.length && covered.size) {
      for (const thumb of visible) if (!covered.has(thumb.id)) add(thumb);
    }
  }
  // The expanded viewer can load additional originals after the page gallery.
  const expanded = document.querySelectorAll("#ivLargeImage img, #ivMain img, #magnifierLens img, #magnifierZoom img");
  for (const img of expanded) {
    const zoom = fromImage(img);
    if (!zoom) continue;
    let match = [...images.values()].find(p => p.candidates.some(u => zoom.candidates.includes(u)));

    if (match) add(zoom, match.id);
  }

  return {asin: /^[a-z0-9]{10}$/i.test(asin || "") ? asin : "oferta", photos: [...images.values()]};
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage && typeof location !== 'undefined' && location.protocol === 'https:') {
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if ((message.type === 'wystawiarka-read-product' || message.type === 'mikiseller-read-product') &&
        sender.id === chrome.runtime.id) {
      withBuyingOptions(readAmazonProduct()).then(reply, () => reply(null));
      return true;
    }
    if (message.type === 'wystawiarka-read-agent' && sender.id === chrome.runtime.id) {
      const page = readAgentPage();
      withBuyingOptions(page.product).then(product => reply(page.product ? { ...page, product } : page), () => reply(page));
      return true;
    }
  });
}

/**
 * Strona dla agenta szukającego produktów: wyniki wyszukiwania albo karta produktu z oceną i sprzedażą.
 * Liczby zostają tekstem, odczytuje je panel (src/lib/amazonAgent.ts).
 */
function readAgentPage(document = window.document, address = window.location.href) {
  const clean = value => String(value ?? '').replace(/[\u200e\u200f]/g, '').replace(/\s+/g, ' ').trim();
  const text = (root, selector) => clean(root.querySelector(selector)?.textContent).slice(0, 200) || null;

  // Strona z pytaniem, czy to robot: agent się zatrzymuje, nie próbuje jej przejść.
  const blocked = Boolean(document.querySelector('form[action*="validateCaptcha"], #captchacharacters'));
  const account = document.querySelector('#nav-link-accountList');
  const signedIn = Boolean(account) &&
    !/zaloguj|sign ?in/i.test(clean(account.textContent) + ' ' + (account.getAttribute('href') || '') + ' ' + (account.getAttribute('data-nav-role') || ''));

  if (new URL(address).pathname !== '/s') {
    return {
      blocked, signedIn,
      product: blocked ? null : readAmazonProduct(document, address),
      ratingText: clean(document.querySelector('#acrPopover')?.getAttribute('title')).slice(0, 200) || text(document, '#acrPopover .a-icon-alt'),
      reviewsText: text(document, '#acrCustomerReviewText'),
      boughtText: text(document, '#social-proofing-faceout-title-tk_bought, #socialProofingAsinFaceout_feature_div'),
    };
  }
  const results = [];
  for (const card of document.querySelectorAll('[data-component-type="s-search-result"][data-asin]')) {
    const asin = (card.getAttribute('data-asin') || '').toUpperCase();
    if (!/^[A-Z0-9]{10}$/.test(asin) || results.some(r => r.asin === asin)) continue;
    const bought = [...card.querySelectorAll('span')].map(el => clean(el.textContent))
      .find(t => t.length < 100 && /\d/.test(t) && /miesi|past month/i.test(t));
    results.push({
      asin,
      title: text(card, 'h2') || asin,
      ratingText: text(card, '.a-icon-alt'),
      reviewsText: text(card, 'a[href*="customerReviews"]'),
      boughtText: bought || null,
    });
  }
  return { blocked, signedIn, results: results.slice(0, 100) };
}

/**
 * Najtańsza nowa oferta z panelu „Wszystkie opcje zakupu”, licząc cenę razem z dostawą (przy remisie pierwsza na liście).
 * Oferty bez znanego kosztu dostawy pomijamy, bo zaniżyłyby koszt zakupu. Kwoty w formacie amazon.pl.
 */
function bestBuyingOption(document) {
  const clean = value => String(value ?? '').replace(/[\u200e\u200f]/g, '').replace(/\s+/g, ' ').trim();
  const amount = text => {
    const m = clean(text).match(/(\d[\d .]*),(\d{2})(?!\d)/);
    return m ? Number(m[1].replace(/\D/g, '') + '.' + m[2]) : null;
  };
  let best = null;
  for (const offer of document.querySelectorAll('#aod-offer')) {
    if (!/^(?:nowe|nowy|new)(?![\p{L}])/iu.test(clean(offer.querySelector('#aod-offer-heading')?.textContent))) continue;
    const price = amount(offer.querySelector('.a-price .a-offscreen')?.textContent) ?? amount(offer.querySelector('.a-price [aria-hidden="true"]')?.textContent);
    const delivery = offer.querySelector('[data-csa-c-delivery-price]');
    const cost = clean(delivery?.getAttribute('data-csa-c-delivery-price')) || clean(delivery?.textContent);
    const shipping = /darmow|bezpłatn|free/i.test(cost) ? 0 : amount(cost);
    if (price == null || shipping == null) continue;
    const total = price + shipping;
    if (best && total >= best.total) continue;
    best = { total, deliveryText: clean(delivery.getAttribute('data-csa-c-delivery-time') || delivery.textContent).slice(0, 300) || null };
  }
  return best && { priceText: best.total.toFixed(2).replace('.', ',') + ' zł', deliveryText: best.deliveryText, availabilityText: null };
}

/** Karta amazon.pl bez głównej oferty: otwiera listę „Wszystkie opcje zakupu” i bierze z niej cenę oraz termin dostawy. */
async function withBuyingOptions(product, document = window.document, waitMs = 8000) {
  if (!product || product.priceText || !/^https:\/\/www\.amazon\.pl\//.test(product.url)) return product;
  const button = document.querySelector('#buybox-see-all-buying-choices a, [data-action="show-all-offers-display"] a');
  if (!button) return product;
  const end = Date.now() + waitMs;
  for (let n = 0; Date.now() < end; n++) {
    const best = bestBuyingOption(document);
    if (best) return { ...product, ...best };
    // Klik ponawiamy, dopóki panelu nie ma (skrypty strony mogą się jeszcze wczytywać); samo przejście pod link blokujemy.
    if (n % 4 === 0 && !document.querySelector('#aod-offer-list, #aod-offer')) {
      document.defaultView.addEventListener('click', event => event.preventDefault(), { once: true });
      button.click();
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(500, waitMs)));
  }
  return product;
}

function readAmazonProduct(document = window.document, address = window.location.href) {
  const links = typeof amazonLinks !== 'undefined' ? amazonLinks : require('./amazon-links.js');
  const meta = selector => document.querySelector(selector)?.getAttribute('content')?.trim() || '';
  const clean = value => String(value ?? '').replace(/[\u200e\u200f]/g, '').replace(/\s+/g, ' ').trim();
  const isUiNoise = value => /^(?:see more|pokaż więcej|więcej|mostrar más|mehr anzeigen)$/i.test(value);

  const title = clean(document.querySelector('#productTitle, #title #titleText')?.textContent);
  const item = links.product(address);
  if (!title || !item) return null;

  const rawBrand = clean(document.querySelector('#bylineInfo, #brand')?.textContent);
  const brand = rawBrand
    .replace(/^(?:Marka:|Brand:|Marke:|Odwiedź sklep|Visit the|Besuche den)\s*/i, '')
    .replace(/\s*(?:Store|-Store|sklep)$/i, '')
    .trim()
    .slice(0, 300) || null;

  const priceSelectors = [
    '#corePriceDisplay_desktop_feature_div .a-price .a-offscreen',
    '#corePrice_feature_div .a-price .a-offscreen',
    '#apex_desktop .a-price .a-offscreen',
    '#priceblock_ourprice',
    '#priceblock_dealprice',
    '#price_inside_buybox',
  ];
  let priceText = null;
  for (const sel of priceSelectors) {
    const candidate = clean(document.querySelector(sel)?.textContent);
    if (candidate) {
      priceText = candidate.slice(0, 100);
      break;
    }
  }

  const bulletsSet = new Set();
  for (const el of document.querySelectorAll('#feature-bullets li .a-list-item')) {
    const val = clean(el.textContent);
    if (val && !isUiNoise(val)) bulletsSet.add(val.slice(0, 1500));
  }
  const bullets = [...bulletsSet].slice(0, 50);

  const specs = [];
  const seenSpecs = new Set();
  const addSpec = (rawName, rawValue) => {
    const name = clean(rawName).replace(/:$/, '').slice(0, 300);
    const value = clean(rawValue).slice(0, 1000);
    if (!name || !value || isUiNoise(name) || isUiNoise(value)) return;
    const key = name + '\0' + value;
    if (seenSpecs.has(key) || specs.length >= 150) return;
    seenSpecs.add(key);
    specs.push({ name, value });
  };

  for (const row of document.querySelectorAll('#productOverview_feature_div tr, #productFactsDesktop_feature_div tr, #productDetails_techSpec_section_1 tr, #productDetails_techSpec_section_2 tr')) {
    const cells = [...row.querySelectorAll('th,td')];
    if (cells.length >= 2) addSpec(cells[0].textContent, cells[1].textContent);
  }
  for (const li of document.querySelectorAll('#detailBullets_feature_div li')) {
    const text = clean(li.textContent);
    const idx = text.indexOf(':');
    if (idx > 0) addSpec(text.slice(0, idx), text.slice(idx + 1));
  }

  const descriptionSet = new Set();
  const addDesc = text => {
    const val = clean(text);
    if (val && !isUiNoise(val)) descriptionSet.add(val);
  };
  for (const b of bullets) addDesc(b);
  const descParagraphs = [...document.querySelectorAll('#productDescription p, #productDescription li')];
  if (descParagraphs.length) {
    for (const p of descParagraphs) addDesc(p.textContent);
  } else {
    addDesc(document.querySelector('#productDescription')?.textContent);
  }
  for (const s of specs) addDesc(`${s.name}: ${s.value}`);
  if (!descriptionSet.size) addDesc(meta('meta[name="description"], meta[property="og:description"]'));

  const gallery = readGallery(document, address);
  const photoUrls = [];
  const seenPhotos = new Set();
  for (const photo of gallery.photos) {
    const best = photo.candidates?.[0] || photo.preview;
    if (typeof best === 'string' && best.length <= 1000 && !seenPhotos.has(best)) {
      seenPhotos.add(best);
      photoUrls.push(best);
    }
  }
  if (!photoUrls.length) {
    const ogPhoto = links.photo(meta('meta[property="og:image"]'));
    if (ogPhoto && ogPhoto.length <= 1000) photoUrls.push(ogPhoto);
  }

  if (!descriptionSet.size && !photoUrls.length && !bullets.length && !specs.length) return null;

  // Termin dostawy głównej oferty (atrybut z datą, a gdy go nie ma, tekst bloku dostawy).
  const deliveryText = clean(
    document.querySelector('#mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE_LARGE [data-csa-c-delivery-time], [data-csa-c-delivery-time]')?.getAttribute('data-csa-c-delivery-time') ||
    document.querySelector('#mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE_LARGE, #deliveryBlockMessage, #ddmDeliveryMessage')?.textContent
  ).slice(0, 300) || null;

  // „Dostępny”, „Obecnie niedostępny”… (głównej oferty na karcie).
  const availabilityText = (clean(document.querySelector('#availability')?.textContent) || clean(document.querySelector('#outOfStock')?.textContent)).slice(0, 300) || null;

  // Warianty (kolor, rozmiar…): ASIN-y z danych twistera, a gdy ich nie ma, z przycisków wariantów.
  const ownAsin = (gallery.asin === 'oferta' ? item.asin : gallery.asin).toUpperCase();
  const variants = new Map();
  for (const script of document.querySelectorAll('script')) {
    const text = script.textContent || '';
    const at = text.indexOf('"dimensionValuesDisplayData"');
    if (at < 0) continue;
    const start = text.indexOf('{', at);
    let depth = 0;
    for (let i = start; i >= 0 && i < text.length; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}' && --depth === 0) {
        try {
          for (const [asin, values] of Object.entries(JSON.parse(text.slice(start, i + 1)))) {
            variants.set(asin.toUpperCase(), (Array.isArray(values) ? values.join(' / ') : String(values)).slice(0, 200));
          }
        } catch {}
        break;
      }
    }
    if (variants.size) break;
  }
  if (!variants.size) {
    for (const el of document.querySelectorAll('#twister [data-defaultasin], #twister [data-asin], #twister-plus-inline-twister [data-asin], [id^="inline-twister-row"] [data-asin]')) {
      const asin = (el.getAttribute('data-defaultasin') || el.getAttribute('data-asin') || '').toUpperCase();
      if (asin) variants.set(asin, clean(el.getAttribute('title') || el.textContent).replace(/^(?:Kliknij, aby wybrać|Click to select)\s*/i, '').slice(0, 200));
    }
  }
  const variantList = [...variants]
    .filter(([asin]) => /^[A-Z0-9]{10}$/.test(asin) && asin !== ownAsin)
    .slice(0, 30)
    .map(([asin, label]) => ({ asin, label }));

  return {
    title: title.slice(0, 500),
    brand,
    bullets,
    description: [...descriptionSet].join('\n').slice(0, 20000),
    specs,
    priceText,
    url: item.url,
    asin: gallery.asin === 'oferta' ? item.asin : gallery.asin,
    photos: photoUrls.slice(0, 40),
    deliveryText,
    availabilityText,
    variants: variantList,
  };
}

if (typeof module !== 'undefined') module.exports = { readGallery, readAmazonProduct, readAgentPage, bestBuyingOption, withBuyingOptions };
