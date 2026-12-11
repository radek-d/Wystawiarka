(() => {
  const local = globalThis.mikisellerGallery;
  const storage = local?.storage ?? chrome.storage.local;
  const send = element => local ? local.send(element) : chrome.runtime.sendMessage(element);
  const getURL = name => local ? new URL("/gallery/" + name, location.href).href : chrome.runtime.getURL(name);
  const display = (image, url) => { if (local) local.display(image, url); else image.src = url; };
  const isOffer = () => local ? local.read().photos.length > 0
    : /\/(?:dp|gp\/product|gp\/aw\/d)\/[a-z\d]{10}(?:\/|$)/i.test(location.pathname) || !!document.querySelector("#productTitle");
  let host, shadow, gallery, selected, observer, timer;
  let busy = false;
  let stopPositionTracking, closeEditor;
  const checked = new Set();
  const brightened = new Set();
  const mirrored = new Set();
  const downloaded = new Set();
  const failed = new Set();
  const get = id => shadow.getElementById(id);
  function toggleCollapsed() {
    const content = get("content");
    content.hidden = !content.hidden;
    const button = get("collapse");
    button.textContent = content.hidden ? "+" : "−";
    button.setAttribute("aria-expanded", String(!content.hidden));
    button.setAttribute("aria-label", content.hidden ? "Rozwiń panel" : "Zwiń panel");
    button.title = button.getAttribute("aria-label");
    get("panel").classList.toggle("collapsed", content.hidden);
  }
  function openEditor(url, filename, photos, index) {
    closeEditor?.();
    const overlay = document.createElement("div");
    overlay.id = "tomify-editor-overlay";
    overlay.style.cssText = "all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;display:flex!important;align-items:center!important;justify-content:center!important;background:rgba(0,0,0,.8)!important;padding:12px!important;";
    const root = overlay.attachShadow({mode:"closed"});
    root.innerHTML = '<style>*{box-sizing:border-box}.window{position:relative;width:min(1200px,100%);height:min(900px,95vh);background:rgba(18,12,27,.94);backdrop-filter:blur(24px);border:1px solid rgba(220,183,255,.4);border-radius:18px;overflow:hidden;box-shadow:0 10px 50px #0009}iframe{border:0;width:100%;height:100%}button{position:absolute;right:12px;top:10px;z-index:1;width:36px;height:36px;border:1px solid var(--accent,#ca82ff);border-radius:50%;background:#171219;color:white;font:24px system-ui;cursor:pointer}</style><div class="window" role="dialog" aria-modal="true" aria-label="Edytor zdjęcia"><button type="button" aria-label="Zamknij edytor" title="Zamknij edytor">×</button><iframe title="Edytor zdjęcia"></iframe></div>';
    overlay.style.setProperty("--accent", get("panel").style.getPropertyValue("--accent") || "#ca82ff");
    const iframe = root.querySelector("iframe");
    const suffix = filename.match(/-(\d{8})\.png$/)[1];
    const items = photos.map(photo => ({preview: photo.preview, id: photo.id}));
    const params = new URLSearchParams({url, filename, index: String(index), items: JSON.stringify(items), origin: location.origin});
    const extensionOrigin = new URL(getURL("editor.html")).origin;
    iframe.src = getURL("editor.html") + "#" + params;
    const onMessage = async event => {
      if (event.source !== iframe.contentWindow || event.origin !== extensionOrigin) return;
      if (local && event.data?.type === "mikiseller-use-edited-photos" && Array.isArray(event.data.photos)) {
        const edits = event.data.photos.flatMap(({index,blob}) =>
          Number.isInteger(index) && photos[index] ? [{id:photos[index].id,blob}] : []);
        local.useEdits(edits);
        return;
      }
      if (event.data?.type !== "tomify-photo-request") return;
      const number = event.data.index;
      if (!Number.isInteger(number) || number < 0 || number >= photos.length) return;
      const best = await largest(photos[number]);
      if (!overlay.isConnected) return;
      iframe.contentWindow.postMessage({type:"tomify-photo-response", index:number,
        url:best?.url || null, filename:(number + 1) + "-" + suffix + ".png"}, extensionOrigin);
    };
    window.addEventListener("message", onMessage);
    const dismiss = () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("message", onMessage);
      overlay.remove();
      if (closeEditor === dismiss) closeEditor = null;
    };
    const onKey = event => { if (event.key === "Escape") dismiss(); };
    closeEditor = dismiss;
    root.querySelector("button").onclick = dismiss;
    overlay.onclick = event => { if (event.target === overlay) dismiss(); };
    document.addEventListener("keydown", onKey);
    document.documentElement.append(overlay);
    root.querySelector("button").focus();
  }

  function close() {
    observer?.disconnect();
    clearTimeout(timer);
    stopPositionTracking?.();
    stopPositionTracking = null;
    host?.remove();
    host = null;
  }
  const measured = new Map();
  function dimensions(url) {
    if (measured.has(url)) return measured.get(url);
    const pending = local ? local.measure(url).catch(() => null) : new Promise(resolve => {
      const img = new Image();
      const finish = result => {
        clearTimeout(timeout);
        img.onload = img.onerror = null;
        resolve(result);
      };
      const timeout = setTimeout(() => finish(null), 12000);
      img.onload = () => finish({url, width: img.naturalWidth, height: img.naturalHeight});
      img.onerror = () => finish(null);
      img.src = url;
    });
    measured.set(url, pending);
    pending.then(result => { if (!result) measured.delete(url); });
    return pending;
  }
  async function largest(photo) {
    const versions = (await Promise.all(photo.candidates.map(dimensions)))
      .filter(v => v && Math.max(v.width, v.height) > 256);
    return versions.sort((a,b) => b.width*b.height - a.width*a.height)[0];
  }
  function select(index) {
    selected = index;
    const photo = gallery.photos[index];
    const currentHost = host;
    display(get("preview"), photo.preview);
    get("size").textContent = "";
    largest(photo).then(best => {
      if (!host || host !== currentHost || gallery.photos[selected] !== photo) return;
      if (!best) {
        get("size").textContent = "Brak dużej wersji";
        return;
      }
      display(get("preview"), best.url);
      get("size").textContent = best.width + " × " + best.height + " px";
    });
    get("preview").style.filter = brightened.has(photo.id) ? `brightness(${1 + Number(get("strength").value) / 100})` : "";
    get("preview").style.transform = mirrored.has(photo.id) ? "scaleX(-1)" : "";
    get("preview").alt = "Zdjęcie " + (index + 1);
    get("counter").textContent = (index + 1) + " / " + gallery.photos.length;
    get("list").querySelectorAll("button").forEach((button, i) => button.setAttribute("aria-pressed", i === index));
  }
  function updateSelectionButton() {
    get("one").textContent = checked.size
      ? "Pobierz zaznaczone (" + checked.size + ")"
      : "Pobierz zdjęcie z podglądu";
  }
  function updateFilterAll() {
    const total = gallery.photos.length;
    const count = gallery.photos.filter(photo => brightened.has(photo.id)).length;
    get("filter-all").checked = total > 0 && count === total;
    get("filter-all").indeterminate = count > 0 && count < total;
  }
  function refresh() {
    const next = local ? structuredClone(local.read()) : readGallery();
    if (gallery?.asin === next.asin) {
      const previousPhotos = new Map(gallery.photos.map(p => [p.id, p]));
      for (const photo of next.photos) {
        const previous = previousPhotos.get(photo.id);
        if (previous) photo.candidates = [...new Set([...photo.candidates, ...previous.candidates])];
      }
    }
    if (JSON.stringify(next) === JSON.stringify(gallery)) return;
    const previous = gallery?.photos[selected]?.id;
    if (gallery?.asin !== next.asin) { checked.clear(); brightened.clear(); mirrored.clear(); downloaded.clear(); failed.clear(); }
    const visible = new Set(next.photos.map(photo => photo.id));
    for (const id of checked) if (!visible.has(id)) checked.delete(id);
    for (const id of brightened) if (!visible.has(id)) brightened.delete(id);
    for (const id of mirrored) if (!visible.has(id)) mirrored.delete(id);
    gallery = next;
    const list = get("list");
    list.replaceChildren();
    gallery.photos.forEach((photo, i) => {
      const row = document.createElement("div");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = checked.has(photo.id);
      checkbox.setAttribute("aria-label", "Zaznacz zdjęcie " + (i + 1));
      checkbox.onchange = () => {
        if (checkbox.checked) checked.add(photo.id);
        else checked.delete(photo.id);
        updateSelectionButton();
      };
      const button = document.createElement("button");
      const img = document.createElement("img");
      img.alt = "";
      img.loading = "lazy";
      display(img, photo.preview);
      const label = document.createElement("span");
      label.textContent = "Zdjęcie " + (i + 1) + (downloaded.has(photo.id) ? "  ✓" : failed.has(photo.id) ? "  !" : "");
      button.append(img, label);
      button.onclick = () => select(i);
      const filterLabel = document.createElement("label");
      filterLabel.className = "filter brightness";
      filterLabel.title = "Lekko rozjaśnij to zdjęcie";
      const filter = document.createElement("input");
      filter.type = "checkbox";
      filter.checked = brightened.has(photo.id);
      filter.setAttribute("aria-label", "Rozjaśnij zdjęcie " + (i + 1));
      filter.onchange = () => {
        if (filter.checked) brightened.add(photo.id);
        else brightened.delete(photo.id);
        updateFilterAll();
        if (selected === i) select(i);
      };
      filterLabel.append(filter, "Jasność");
      const mirrorLabel = document.createElement("label");
      mirrorLabel.className = "filter mirror";
      mirrorLabel.title = "Odbij zdjęcie w poziomie";
      const mirror = document.createElement("input");
      mirror.type = "checkbox";
      mirror.checked = mirrored.has(photo.id);
      mirror.setAttribute("aria-label", "Odbij lustrzanie zdjęcie " + (i + 1));
      mirror.onchange = () => {
        if (mirror.checked) mirrored.add(photo.id);
        else mirrored.delete(photo.id);
        if (selected === i) select(i);
      };
      mirrorLabel.append(mirror, "Odbij");
      row.append(checkbox, button, filterLabel, mirrorLabel);
      list.append(row);
    });
    const empty = !gallery.photos.length;
    updateFilterAll();
    updateSelectionButton();
    get("stage").hidden = empty;
    get("edit").hidden = empty;
    get("one").disabled = get("save").disabled = empty || busy;
    get("save").textContent = "Pobierz wszystkie (" + gallery.photos.length + ")";
    if (!busy) get("status").textContent = empty ? "Czekam na zdjęcia z galerii produktu…" : "";
    if (!empty) select(Math.max(0, gallery.photos.findIndex(p => p.id === previous)));
  }
  function sendDownload(message) {
    let timer;
    return Promise.race([
      send(message),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Brak potwierdzenia pobierania. Sprawdź listę pobrań przeglądarki przed ponowieniem.")), 150000);
      })
    ]).finally(() => clearTimeout(timer));
  }
  async function save(mode) {
    if (busy || !gallery) return;
    const activeHost = host;
    const {photos, asin} = gallery;
    const filters = new Set(brightened);
    const mirrors = new Set(mirrored);
    let indexes = photos.map((_, i) => i);
    const strength = Number(get("strength").value);
    if (mode === "selected") {
      indexes = checked.size ? indexes.filter(i => checked.has(photos[i].id)) : [selected];
    }
    if (mode === "undownloaded") indexes = indexes.filter(i => !downloaded.has(photos[i].id));
    if (mode === "failed") indexes = indexes.filter(i => failed.has(photos[i].id));
    if (!indexes.length) { get("status").textContent = "Brak zdjęć do pobrania."; return; }
    busy = true;
    get("one").disabled = get("save").disabled = true;
    get("status").textContent = "Uruchamiam pobieranie…";
    try {
      let count = 0, failure = "";
      const missing = [];
      for (const index of indexes) {
        if (host === activeHost) get("status").textContent = "Sprawdzam rozdzielczość zdjęcia " + (index + 1) + "…";
        try {
          const best = await largest(photos[index]);
          if (!best) {
            missing.push(index + 1);
            failed.add(photos[index].id);
            continue;
          }
          if (host === activeHost) {
            get("status").textContent = (filters.has(photos[index].id) || mirrors.has(photos[index].id)
              ? "Przygotowuję i pobieram zdjęcie " : "Pobieram zdjęcie ") + (index + 1) + "…";
          }
          const result = await sendDownload({type: "download", asin, urls: [best.url], number: index + 1, brighten: filters.has(photos[index].id), mirror: mirrors.has(photos[index].id), strength});
          if (result?.count) {
            downloaded.add(photos[index].id);
            failed.delete(photos[index].id);
            count += result.count;
          } else {
            failed.add(photos[index].id);
            failure = result?.error || "Nie udało się pobrać zdjęcia.";
          }
        } catch (error) {
          failed.add(photos[index].id);
          failure = error?.message || "Nie udało się pobrać zdjęcia.";
        }
      }
      if (host === activeHost) {
        get("status").textContent = "Pobrano: " + count + " z " + indexes.length + ".";
        if(failure)get("status").textContent += " Błąd: "+failure;
        if (missing.length) get("status").textContent += " Brak dużej wersji dla zdjęć: " + missing.join(", ") + ". Otwórz je w powiększeniu Amazon i spróbuj ponownie.";
      }
    } catch {
      if (host === activeHost) get("status").textContent = "Błąd pobierania. Odśwież ofertę i spróbuj ponownie.";
    } finally {
      busy = false;
      if (host) {
        get("one").disabled = get("save").disabled = !gallery.photos.length;
        get("list").querySelectorAll("button").forEach((button, i) => {
          const label = button.querySelector("span");
          if (label) label.textContent = "Zdjęcie " + (i + 1) + (downloaded.has(gallery.photos[i].id) ? "  ✓" : failed.has(gallery.photos[i].id) ? "  !" : "");
        });
      }
    }
  }
  function open() {
    host = document.createElement("div");
    host.style.cssText = "all:initial!important;position:fixed!important;right:12px!important;top:12px!important;z-index:2147483646!important;";
    shadow = host.attachShadow({mode:"closed"});
    shadow.innerHTML = `
      <style>
        *{box-sizing:border-box} [hidden]{display:none!important}
        section{width:min(var(--panel-width, 320px),calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:auto;background:rgba(17,12,24,var(--panel-opacity,.8));backdrop-filter:blur(24px) saturate(150%);-webkit-backdrop-filter:blur(24px) saturate(150%);color:#f8f4ff;border:1px solid rgba(220,183,255,.32);border-radius:20px;box-shadow:0 16px 48px #0009,inset 0 1px 0 #ffffff26;padding:14px;font:14px/1.4 system-ui,sans-serif}
        header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:-14px -14px 12px;padding:12px 14px;background:rgba(255,255,255,.035);border-bottom:1px solid rgba(206,153,255,.24);color:white}
        .brand{display:block;color:var(--accent,#ca82ff);font:700 9px/1.3 system-ui;letter-spacing:.65px}h2{font-size:19px;margin:2px 0 0}button{font:inherit;color:inherit;cursor:pointer}
        #collapse{background:rgba(255,255,255,.07);border:1px solid rgba(217,180,255,.34);border-radius:50%;font-size:22px;width:32px;height:32px}
        #stage{position:relative;background:white;border:1px solid #39333d;border-radius:12px;overflow:hidden}
        #preview{display:block;width:100%;height:min(168px,24vh);object-fit:contain}
        #counter{position:absolute;bottom:6px;right:7px;background:#151515;color:white;border-radius:10px;padding:2px 8px;font-size:11px}
        #list{display:grid;gap:5px;max-height:min(156px,23vh);overflow:auto;margin:8px 0}
        #list>div{display:grid;grid-template-columns:26px minmax(0,1fr) auto auto;align-items:center}
        #list input{width:18px;height:18px;margin:0 auto;accent-color:var(--accent,#ca82ff);cursor:pointer}
        #list .filter{display:flex;align-items:center;gap:3px;color:#d9b4f5;font-size:10px;white-space:nowrap;padding-left:4px;cursor:pointer}
        #list input:focus-visible{outline:2px solid #d1abff;outline-offset:2px}
        #list button{display:flex;align-items:center;gap:10px;border:1px solid transparent;border-radius:6px;padding:3px 6px;background:rgba(255,255,255,.045);text-align:left}
        #list button[aria-pressed=true]{background:rgba(255,255,255,.1);border-color:var(--accent,#ca82ff)}
        #list img{height:36px;width:44px;object-fit:contain}
        #save{background:var(--accent,#ca82ff);color:var(--accent-ink,#180b24);border:1px solid var(--accent,#ca82ff);border-radius:12px;width:100%;font-weight:650;padding:10px}
        #save:hover:enabled{filter:brightness(1.12)}button:focus-visible{outline:2px solid #d1abff;outline-offset:-2px}#list button:hover{background:#242124}#one:disabled,#save:disabled{opacity:.55}#status{font-size:12px;margin:8px 0 0}#status:empty{display:none}
        #one{width:100%;margin-bottom:6px;border:1px solid var(--accent,#ca82ff);border-radius:10px;background:rgba(255,255,255,.06);color:#f3e5ff;padding:9px;font-weight:650}
        #one:hover:enabled{background:#211726}
        #size:not(:empty){position:absolute;bottom:6px;left:7px;background:#101010ed;color:white;padding:2px 8px;border-radius:10px;font-size:11px}
        .toolbar{display:flex;gap:6px;margin:7px 0}.toolbar button{flex:1;padding:6px 4px;border:1px solid #ffffff30;border-radius:8px;background:#ffffff0a;font-size:11px}
        .filter-controls{padding:8px;margin:8px 0;border:1px solid #ffffff24;border-radius:10px;font-size:11px}.filter-controls label{display:flex;align-items:center;gap:5px}.filter-controls label+label{margin-top:5px}.filter-controls input{accent-color:var(--accent,#ca82ff)}#strength{flex:1;min-width:50px}
        .drag-handle{min-width:0;cursor:grab;touch-action:none;user-select:none}
        .drag-handle:active{cursor:grabbing}.drag-handle.locked{cursor:default}
        .header-actions{display:flex;align-items:center;gap:6px}
        #position-lock{width:32px;height:32px;padding:0;border:1px solid rgba(217,180,255,.34);border-radius:50%;background:rgba(255,255,255,.07);color:#fff;font:16px system-ui;cursor:pointer}
        #position-lock[aria-pressed=true]{border-color:var(--accent,#ca82ff)}

        #settings-toggle{width:32px;height:32px;padding:0;border:1px solid rgba(217,180,255,.34);border-radius:50%;background:rgba(255,255,255,.07);color:#fff;font-size:16px}
        #settings-toggle[aria-expanded=true]{border-color:var(--accent,#ca82ff);color:var(--accent,#ca82ff)}
        #settings{margin:0 0 12px;padding:13px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);border-radius:14px}
        .settings-title{display:flex;align-items:center;justify-content:space-between;font-size:13px;margin-bottom:10px}
        #settings-reset{border:0;background:none;color:var(--accent,#ca82ff);padding:3px;font-size:11px}
        .setting{display:flex;flex-direction:column;gap:4px;margin-top:10px;font-size:11px;color:#e4d9ed}
        .setting span{display:flex;justify-content:space-between;align-items:center}
        .setting output{color:#fff;font-variant-numeric:tabular-nums}
        .setting input[type=range]{width:100%;margin:0;accent-color:var(--accent,#ca82ff);cursor:pointer}
        .color-setting{flex-direction:row;align-items:center;justify-content:space-between}
        .color-setting input{width:36px;height:27px;padding:1px;background:transparent;border:1px solid #ffffff50;border-radius:6px;cursor:pointer}
        .collapsed header{margin-bottom:-14px;border-bottom:0}
        .collapsed h2{display:none}
      </style>
      <section id="panel" aria-label="Galeria produktu"><header><div class="drag-handle" id="drag-handle" title="Przeciągnij, aby przesunąć panel"><span class="brand">TOMIFY &amp; MIKIFY PRO ULTRA DOWNLOADER</span><h2>Zdjęcia z oferty</h2></div><div class="header-actions"><button id="position-lock" type="button" aria-pressed="false" aria-label="Zablokuj pozycję panelu" title="Zablokuj pozycję panelu">🔓</button><button id="settings-toggle" title="Ustawienia wyglądu" aria-label="Ustawienia wyglądu" aria-controls="settings" aria-expanded="false">⚙</button><button id="collapse" title="Zwiń panel" aria-label="Zwiń panel" aria-controls="content" aria-expanded="true">−</button></div></header><div id="content">
      <div id="settings" hidden>
        <div class="settings-title"><strong>Wygląd panelu</strong><button id="settings-reset" type="button">Przywróć</button></div>
        <label class="setting"><span>Szerokość <output id="width-value"></output></span><input id="width-setting" type="range" min="280" max="460" step="10" value="320"></label>
        <label class="setting"><span>Krycie tła <output id="opacity-value"></output></span><input id="opacity-setting" type="range" min="60" max="100" step="5" value="80"></label>
        <label class="setting color-setting"><span>Kolor akcentu</span><input id="accent-setting" type="color" value="#ca82ff"></label>
      </div>
      <div id="stage" title="Strzałki w lewo i w prawo zmieniają zdjęcie" hidden><img id="preview" alt=""><span id="size"></span><span id="counter"></span></div>
      <button id="edit" hidden style="background:rgba(255,255,255,.07);color:#f1dfff;border:1px solid rgba(218,174,255,.4);border-radius:9px;margin-top:6px;padding:6px 12px">Usuń napis ze zdjęcia</button>
      <div class="toolbar"><button id="select-all">Zaznacz wszystkie</button><button id="select-none">Odznacz</button></div>
      <div class="filter-controls"><label><input id="filter-all" type="checkbox"> Rozjaśnij wszystkie</label><label>Siła <output id="strength-value">12%</output><input id="strength" type="range" min="0" max="40" value="12"></label></div>
      <div id="list" role="group" aria-label="Miniatury zdjęć"></div><button id="one">Pobierz wybrane zdjęcie</button><button id="save">Pobierz wszystkie</button><div class="toolbar"><button id="new-only">Pobierz niepobrane</button><button id="retry">Ponów nieudane</button></div><p id="status" role="status"></p></div></section>`;
    document.documentElement.append(host);
    const openedHost = host;
    let locked = false, position = null, dragging = null, positionTouched = false;
    let placementWrite = Promise.resolve();
    function savePlacement() {
      const placement = {locked, position: position && {...position}};
      placementWrite = placementWrite.catch(() => {}).then(() => storage.set({panelPlacement: placement}));
    }
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
    function applyPosition() {
      if (!position || host !== openedHost) return;
      const maxX = Math.max(0, innerWidth - openedHost.offsetWidth);
      const maxY = Math.max(0, innerHeight - openedHost.offsetHeight);
      openedHost.style.setProperty("right", "auto", "important");
      openedHost.style.setProperty("left", Math.round(position.x * maxX) + "px", "important");
      openedHost.style.setProperty("top", Math.round(position.y * maxY) + "px", "important");
    }
    function updateLock() {
      const button = get("position-lock");
      button.textContent = locked ? "🔒" : "🔓";
      button.setAttribute("aria-pressed", String(locked));
      button.setAttribute("aria-label", locked ? "Odblokuj pozycję panelu" : "Zablokuj pozycję panelu");
      button.title = button.getAttribute("aria-label");
      get("drag-handle").classList.toggle("locked", locked);
      get("drag-handle").title = locked ? "Pozycja panelu jest zablokowana" : "Przeciągnij, aby przesunąć panel";
    }
    get("position-lock").onclick = () => {
      positionTouched = true;
      locked = !locked;
      updateLock();
      savePlacement();
    };
    const handle = get("drag-handle");
    handle.onpointerdown = event => {
      if (locked || event.button !== 0) return;
      const rect = openedHost.getBoundingClientRect();
      positionTouched = true;
      dragging = {id: event.pointerId, offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top};
      handle.setPointerCapture(event.pointerId);
      event.preventDefault();
    };
    handle.onpointermove = event => {
      if (!dragging || event.pointerId !== dragging.id) return;
      const maxX = Math.max(0, innerWidth - openedHost.offsetWidth);
      const maxY = Math.max(0, innerHeight - openedHost.offsetHeight);
      const x = clamp(event.clientX - dragging.offsetX, 0, maxX);
      const y = clamp(event.clientY - dragging.offsetY, 0, maxY);
      position = {x: maxX ? x / maxX : 0, y: maxY ? y / maxY : 0};
      applyPosition();
    };
    handle.onlostpointercapture = () => {
      if (!dragging) return;
      dragging = null;
      savePlacement();
    };
    const onResize = () => applyPosition();
    window.addEventListener("resize", onResize);
    stopPositionTracking = () => window.removeEventListener("resize", onResize);
    storage.get("panelPlacement").then(({panelPlacement}) => {
      if (host !== openedHost || positionTouched || !panelPlacement) return;
      locked = panelPlacement.locked === true;
      const saved = panelPlacement.position;
      if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
        position = {x: clamp(saved.x, 0, 1), y: clamp(saved.y, 0, 1)};
        applyPosition();
      }
      updateLock();
    }).catch(() => {});
    const defaults = {width: 320, opacity: 80, accent: "#ca82ff"};
    let settingsTouched = false;
    function applySettings(values) {
      const width = Math.max(280, Math.min(460, Number(values.width) || defaults.width));
      const opacity = Math.max(60, Math.min(100, Number(values.opacity) || defaults.opacity));
      const accent = /^#[0-9a-f]{6}$/i.test(values.accent || "") ? values.accent : defaults.accent;
      const red = parseInt(accent.slice(1,3),16), green = parseInt(accent.slice(3,5),16), blue = parseInt(accent.slice(5,7),16);
      const ink = (red * 299 + green * 587 + blue * 114) / 1000 > 155 ? "#180b24" : "#ffffff";
      const panel = get("panel");
      panel.style.setProperty("--panel-width", width + "px");
      panel.style.setProperty("--panel-opacity", opacity / 100);
      panel.style.setProperty("--accent", accent);
      panel.style.setProperty("--accent-ink", ink);
      applyPosition();
      get("width-setting").value = width;
      get("opacity-setting").value = opacity;
      get("accent-setting").value = accent;
      get("width-value").textContent = width + " px";
      get("opacity-value").textContent = opacity + "%";
      return {width, opacity, accent};
    }
    const currentSettings = () => ({width: get("width-setting").value, opacity: get("opacity-setting").value, accent: get("accent-setting").value});
    for (const id of ["width-setting", "opacity-setting", "accent-setting"]) {
      get(id).oninput = () => { settingsTouched = true; applySettings(currentSettings()); };
      get(id).onchange = () => { storage.set({appearance: applySettings(currentSettings())}).catch(() => {}); };
    }
    get("settings-reset").onclick = () => {
      settingsTouched = true;
      storage.set({appearance: applySettings(defaults)}).catch(() => {});
    };
    get("settings-toggle").onclick = () => {
      const settings = get("settings");
      settings.hidden = !settings.hidden;
      get("settings-toggle").setAttribute("aria-expanded", String(!settings.hidden));
      applyPosition();
    };
    applySettings(defaults);
    storage.get("appearance").then(({appearance}) => {
      if (host === openedHost && !settingsTouched && appearance) applySettings(appearance);
    }).catch(() => {});
    get("collapse").onclick = () => { toggleCollapsed(); applyPosition(); };
    get("edit").onclick = async () => {
      const activeHost=host, index=selected, {asin,photos}=gallery;
      const button=get("edit");
      button.disabled=true;
      try {
        const best=await largest(photos[index]);
        if(!best) throw Error();
        const result=await send({type:"edit",asin,urls:[best.url],number:index+1});
        if(!result?.filename) throw Error();

        openEditor(best.url, result.filename, photos, index);
      } catch {
        if(host===activeHost) get("status").textContent="Nie udało się otworzyć dużej wersji do edycji.";
      } finally {button.disabled=false;}
    };
    get("save").onclick = () => save("all");
    get("one").onclick = () => save("selected");
    get("new-only").onclick = () => save("undownloaded");
    get("retry").onclick = () => save("failed");
    if (local) {
      const use = document.createElement("button");
      use.type = "button";
      use.textContent = "Użyj zdjęć w ofercie";
      get("save").after(use);
      use.onclick = async () => {
        const activeHost = host;
        const strength = Number(get("strength").value);
        const selectedPhotos = gallery.photos.filter(photo => !checked.size || checked.has(photo.id));
        if (!selectedPhotos.length) return;
        use.disabled = true;
        get("status").textContent = "Przygotowuję zdjęcia do oferty…";
        try {
          await local.useSelection(selectedPhotos.map(photo => ({
            photo, strength: brightened.has(photo.id) ? strength : 0, mirror: mirrored.has(photo.id)
          })));
          if (host === activeHost) get("status").textContent = "W ofercie: " + selectedPhotos.length + " zdjęć.";
        } catch (error) {
          if (host === activeHost) get("status").textContent = error.message;
        } finally { use.disabled = false; }
      };
    }
    get("select-all").onclick = () => {
      for (const photo of gallery.photos) checked.add(photo.id);
      get("list").querySelectorAll("div > input").forEach(input => {input.checked = true;});
      updateSelectionButton();
    };
    get("select-none").onclick = () => {
      checked.clear();
      get("list").querySelectorAll("div > input").forEach(input => {input.checked = false;});
      updateSelectionButton();
    };
    get("filter-all").onchange = event => {
      brightened.clear();
      if (event.target.checked) for (const photo of gallery.photos) brightened.add(photo.id);
      get("list").querySelectorAll(".brightness input").forEach(input => { input.checked = event.target.checked; });
      updateFilterAll();
      if (gallery.photos.length) select(selected);
    };
    get("strength").oninput = event => {
      get("strength-value").textContent = event.target.value + "%";
      if (gallery.photos.length) select(selected);
    };
    shadow.addEventListener("keydown", event => {
      if (["INPUT","TEXTAREA","SELECT"].includes(event.target.tagName)) return;
      if (!gallery.photos.length || !["ArrowLeft","ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      select((selected + (event.key === "ArrowRight" ? 1 : -1) + gallery.photos.length) % gallery.photos.length);
    });
    gallery = null;
    refresh();
    if (local) return;
    observer = new MutationObserver(records => {
      const selector = "#imageBlockThumbs,#imageBlockThumbs_feature_div,#imageBlock,#altImages,#landingImage,#imgBlkFront,#ebooksImgBlkFront,#ASIN,#ivLargeImage,#ivMain,#ivThumbs,#magnifierZoom,#magnifierLens";
      if (records.some(r => r.target.closest?.(selector) || Array.from(r.addedNodes).some(n => n.matches?.(selector) || n.querySelector?.(selector)))) {
        clearTimeout(timer);
        timer = setTimeout(refresh, 180);
      }
    });
    observer.observe(document.body, {subtree:true, childList:true, attributes:true, attributeFilter:["src","srcset","data-old-hires","data-zoom-image","data-src","data-a-hi-res-src","data-a-dynamic-image","value"]});
  }
  if (local) {
    window.addEventListener("mikiseller-gallery-open", () => {
      if (host) close();
      else if (isOffer()) open();
    });
    window.addEventListener("mikiseller-gallery-changed", () => {
      closeEditor?.();
      measured.clear();
      if (host) refresh();
    });
  } else {
    chrome.runtime.onMessage.addListener(message => {
      if (message.type === "toggle" && isOffer()) host ? close() : open();
    });
    if (isOffer()) open();
  }
})();
