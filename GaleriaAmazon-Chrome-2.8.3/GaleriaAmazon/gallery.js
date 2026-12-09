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
if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage && location.protocol === 'https:') {
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message.type === 'mikiseller-read-product' && sender.id === chrome.runtime.id) reply(readAmazonProduct())
  })
}

function readAmazonProduct(document = window.document, address = window.location.href) {
  const meta = selector => document.querySelector(selector)?.getAttribute('content')?.trim() || ''
  const clean = value => value?.replace(/\s+/g, ' ').trim() || ''
  const title = clean(document.querySelector('#productTitle, #title #titleText')?.textContent ||
    meta('meta[property="og:title"]') || meta('meta[name="title"]'))
  const description = new Set()
  function add(text) {
    const value = clean(text)
    if (value && !/^(?:see more|pokaż więcej|więcej|mostrar más)$/i.test(value)) description.add(value)
  }
  for (const item of document.querySelectorAll('#feature-bullets li .a-list-item, #productDescription p, #productDescription li, #productOverview_feature_div tr, #productFactsDesktop_feature_div tr, #productDetails_techSpec_section_1 tr, #productDetails_techSpec_section_2 tr, #detailBullets_feature_div li')) {
    const cells = item.matches('tr') ? [...item.querySelectorAll('th,td')] : []
    add(cells.length ? cells.map(cell => clean(cell.textContent)).join(': ') : item.textContent)
  }
  if (!document.querySelector('#productDescription p, #productDescription li')) add(document.querySelector('#productDescription')?.textContent)
  if (!description.size) add(document.querySelector('#productDescription')?.textContent || meta('meta[name="description"], meta[property="og:description"]'))
  const gallery = readGallery(document, address)
  const item = amazonLinks.product(address)
  if (!title || !item) return null
  if (!gallery.photos.length) {
    const photo = amazonLinks.photo(meta('meta[property="og:image"]'))
    if (photo) gallery.photos.push({id: new URL(photo).pathname, preview: photo, candidates: [photo]})
  }
  if (!description.size && !gallery.photos.length) return null
  return { title: title.slice(0, 500), url: item.url, description: [...description].join('\n').slice(0, 29000),
    asin: gallery.asin === 'oferta' ? item.asin : gallery.asin, photos: gallery.photos.slice(0, 40) }
}

