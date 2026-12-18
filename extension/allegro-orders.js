// Zamówienia w Allegro: obok nazwy oferty pokazuje link do produktu (Amazon albo inny sklep) zapisany w Wystawiarce, a przy ofercie bez linku pozwala go dopisać.
// Do Wystawiarki trafiają tylko numery ofert (i dopisany link), bez danych zamówienia i kupującego. Strony Allegro nie zmienia poza dodaniem przycisków.

/**
 * Numer oferty z linku do niej: /oferta/nazwa-123, /oferta/123, ?offerId=123
 * albo link „nr: 123”, którego tekstem jest sam numer (zamówienia z allegro.cz, .sk, .hu mają inne adresy ofert).
 */
function allegroOfferId(href, text = '') {
  const number = text.trim().match(/^\d{8,14}$/)?.[0]
  return href.match(/\/oferta\/(?:[^/?#]*-)?(\d{8,14})(?:[/?#]|$)/)?.[1] ?? href.match(/[?&]offerId=(\d{8,14})(?:[&#]|$)/)?.[1] ??
    (number && href.startsWith('https://') && href.includes(number) ? number : null)
}

if (typeof module !== 'undefined') module.exports = allegroOfferId
else {
  /** Numer oferty → link Amazon, null (oferta w Wystawiarce bez linku) albo false (oferty nie ma w Wystawiarce). */
  const links = new Map()
  /** Numer oferty → { row, allegro: { status, handling }, amazon: { status, delivery, readAt } | null, alerts: [{ label, message, suggested }] }. */
  const info = new Map()
  let loggedOut = false
  /** Otwarto okienko alertów: po powrocie do strony pobieramy stan na nowo. */
  let alertsOpened = false
  let busy = false
  let timer

  /** Wiadomość do wtyczki. Po jej przeładowaniu Chrome zgłasza błąd od razu, a nie w obietnicy; wtedy null (prosimy o F5). */
  const ask = message => { try { return chrome.runtime.sendMessage(message).catch(() => null) } catch { return Promise.resolve(null) } }

  const day = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Warsaw' })
  const time = iso => new Date(iso).toLocaleString('pl-PL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Warsaw' })

  /** „Nazwa: stan · szczegóły”, ze stanem pogrubionym w kolorze. */
  function facts(name, [text, color], ...details) {
    const box = document.createElement('span')
    box.style.cssText = 'font:12px/18px sans-serif;opacity:.9'
    const status = document.createElement('b')
    status.textContent = text
    status.style.color = color
    box.append(name + ': ', status, ...details.filter(Boolean).map(d => ' · ' + d))
    return box
  }

  /** Oferta w Allegro według Wystawiarki: status i czas wysyłki. */
  function allegroState(id) {
    const s = info.get(id)?.allegro
    if (!s) return ''
    const status = { ACTIVE: ['aktywna', '#3fb950'], INACTIVE: ['nieaktywna', '#d29922'], ACTIVATING: ['wznawiana', '#d29922'], ENDED: ['zakończona', '#f85149'], DELETED: ['usunięta', '#f85149'] }[s.status] ?? [s.status ?? '—', 'inherit']
    return facts('Allegro', status, s.handling && `wysyłka ${s.handling}`)
  }

  /** Produkt w sklepie (Amazon albo inny) z ostatniego odczytu Wystawiarki: dostępność, termin dostawy i kiedy to odczytano. */
  function amazonState(id) {
    const s = info.get(id)?.amazon
    const shop = amazonLinks.shopName(links.get(id))
    if (!s) return facts(shop, ['jeszcze nie odczytano', 'inherit'])
    const status = { ok: ['dostępny', '#3fb950'], unavailable: ['niedostępny', '#f85149'], error: ['nie udało się odczytać', '#d29922'] }[s.status] ?? ['—', 'inherit']
    return facts(shop, status, s.delivery && `dostawa ${day(s.delivery)}`, s.readAt && `odczyt ${time(s.readAt)}`)
  }

  const zl = n => n.toFixed(2).replace('.', ',') + ' zł'

  /** Sprawy z Alertów Wystawiarki dla tej oferty i przycisk otwierający je w okienku (tam zatwierdzenie, jak w Alertach). */
  function alertsLine(id) {
    const list = info.get(id)?.alerts ?? []
    if (!list.length) return ''
    const line = document.createElement('div')
    line.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;flex-basis:100%;font:12px/18px sans-serif'
    for (const a of list) {
      const item = document.createElement('span')
      item.title = a.message
      const head = document.createElement('b')
      head.textContent = '⚠ ' + a.label
      head.style.color = '#f0883e'
      item.append(head, a.suggested != null ? ` · proponowana cena ${zl(a.suggested)}` : '')
      line.append(item)
    }
    const open = document.createElement('button')
    open.type = 'button'
    open.textContent = 'Zobacz i zatwierdź'
    open.title = 'Otwiera okienko Wystawiarki z alertami tej oferty. Zmiana w Allegro dopiero po Twoim zatwierdzeniu.'
    open.style.cssText = buttonStyle + '#f0883e'
    open.addEventListener('click', async event => {
      event.preventDefault()
      event.stopPropagation()
      alertsOpened = true
      if (!(await ask({ type: 'wystawiarka-open-alerts', id }))) open.textContent = 'Odśwież stronę (F5)'
    })
    line.append(open)
    return line
  }

  /** Odczyt ceny ze sklepu (amazon.pl albo inny) dla tej oferty teraz. */
  function refreshButton(id, url) {
    const row = info.get(id)?.row
    if (!row) return ''
    const shop = amazonLinks.strictPage(url) ? 'amazon.pl' : amazonLinks.shopName(url)
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = 'Odśwież cenę'
    b.title = `Czyta teraz cenę i dostawę z ${shop} i przelicza marżę w Wystawiarce. W Allegro nic się nie zmienia.`
    b.style.cssText = buttonStyle + '#d5d9d9'
    b.addEventListener('click', async event => {
      event.preventDefault()
      event.stopPropagation()
      b.disabled = true
      b.textContent = `Czytam ${shop}…`
      const answer = await ask({ type: 'wystawiarka-refresh-price', row, url })
      b.disabled = false
      if (!answer) { b.textContent = 'Odśwież stronę (F5)'; return }
      if (answer.error || !answer.ok) { b.textContent = 'Nie odczytano'; b.title = answer.error ?? `Brak ceny na ${shop}`; return }
      b.textContent = answer.price != null ? `${amazonLinks.shopName(url)}: ${zl(answer.price)} ✓` : `Brak ceny na ${shop}`
      // Nowy odczyt, marża i alerty: pobieramy stan tej oferty na nowo.
      info.delete(id)
      links.delete(id)
      setTimeout(schedule, 1500)
    })
    return b
  }

  const buttonStyle = 'display:inline-block;margin:0;padding:1px 8px;border:0;border-radius:999px;color:#111;font:600 12px/18px sans-serif;text-decoration:none;white-space:nowrap;cursor:pointer;background:'

  /** Liczba sztuk z wiersza zamówienia („2x 39,99 zł”); 1, gdy jej nie widać albo wiersz ma kilka pozycji. */
  function quantityOf(a) {
    for (let el = a.parentElement, n = 0; el && el !== document.body && n < 5; el = el.parentElement, n++) {
      const found = [...el.querySelectorAll('*')].filter(x => !x.closest('[data-wystawiarka]') && /^\s*\d{1,3}\s*[x×]\s+\d[\d\s.,]*\s*\S{0,4}\s*$/.test(x.textContent))
      const leaves = found.filter(x => !found.some(y => y !== x && x.contains(y)))
      if (leaves.length) return leaves.length === 1 ? Math.min(30, Math.max(1, parseInt(leaves[0].textContent, 10))) : 1
    }
    return 1
  }

  function label(id, qty = 1) {
    const box = document.createElement('div')
    box.dataset.wystawiarka = `${id}|${qty}|${loggedOut}|${links.get(id)}|${JSON.stringify(info.get(id) ?? null)}`
    box.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;flex-basis:100%;margin:4px 0'
    const url = links.get(id)
    const style = buttonStyle
    const a = document.createElement('a')
    a.target = '_blank'
    a.rel = 'noreferrer'
    a.href = url ?? 'https://wystawiarka.vercel.app/login'
    a.textContent = url ? `${amazonLinks.shopName(url)} ↗` : 'Link do produktu: zaloguj się do Wystawiarki'
    a.style.cssText = style + '#ffd814'
    if (url === null && !loggedOut) {
      const add = document.createElement('button')
      add.type = 'button'
      add.textContent = '+ Link do produktu'
      add.title = 'Dopisuje link do produktu (Amazon, Empik, Media Expert, Allegro lub inny sklep) do tej oferty w Wystawiarce. W Allegro nic się nie zmienia.'
      add.style.cssText = style + '#d5d9d9'
      add.addEventListener('click', async event => {
        event.preventDefault()
        event.stopPropagation()
        const raw = prompt(`Link do produktu dla oferty ${id} (Amazon, Empik, Media Expert, Allegro lub inny sklep):`)
        if (!raw?.trim()) return
        if (!amazonLinks.sourcePage(raw)) { alert('To nie jest link do strony produktu: wklej link https (Amazon z /dp/ i ASIN albo strona produktu w innym sklepie).'); return }
        add.disabled = true
        add.textContent = 'Zapisuję…'
        const answer = await ask({ type: 'wystawiarka-save-link', id, url: raw.trim() })
        if (answer?.ok) { links.set(id, amazonLinks.sourcePage(answer.url)); schedule(); return }
        add.disabled = false
        add.textContent = '+ Link do produktu'
        alert(answer?.error ?? 'Nie zapisano. Odśwież stronę (F5): wtyczka mogła zostać przeładowana.')
      })
      box.append(add, allegroState(id), alertsLine(id))
      return box
    }
    box.append(a)
    // „Do koszyka” działa tylko na Amazonie; przy innych sklepach zostaje link, odczyt ceny i stan.
    if (url && !amazonLinks.strictPage(url)) box.append(refreshButton(id, url), allegroState(id), amazonState(id), alertsLine(id))
    else if (url) {
      const cart = document.createElement('button')
      cart.type = 'button'
      cart.textContent = qty > 1 ? `Do koszyka (${qty} szt.)` : 'Do koszyka'
      cart.title = `Otwiera produkt na Amazonie i dodaje do koszyka ${qty} szt., tyle co w zamówieniu`
      cart.style.cssText = style + '#ffa41c'
      cart.addEventListener('click', async event => {
        event.preventDefault()
        event.stopPropagation()
        cart.disabled = true
        cart.textContent = 'Dodaję…'
        const answer = await ask({ type: 'wystawiarka-to-cart', url, qty })
        cart.disabled = false
        cart.textContent = answer?.ok ? `Kliknięto „Dodaj” (${qty} szt.) ✓` : answer ? 'Nie dodano, spróbuj ponownie' : 'Odśwież stronę (F5)'
        cart.title = answer?.ok ? `Kolejne kliknięcie doda znowu ${qty} szt.` : answer?.error ?? 'Odśwież stronę (F5): wtyczka mogła zostać przeładowana'
      })
      box.append(cart, refreshButton(id, url), allegroState(id), amazonState(id), alertsLine(id))
    }
    return box
  }

  async function scan() {
    if (busy) return
    const offers = []
    for (const a of document.querySelectorAll('a[href]')) {
      // Link bez tekstu to zdjęcie tej samej oferty.
      const id = a.textContent.trim() && allegroOfferId(a.href, a.textContent)
      if (id) offers.push([a, id])
    }
    const missing = [...new Set(offers.map(([, id]) => id))].filter(id => !links.has(id)).slice(0, 100)
    if (missing.length && !loggedOut) {
      busy = true
      const answer = await ask({ type: 'wystawiarka-offer-links', ids: missing })
      busy = false
      if (answer?.loggedOut) loggedOut = true
      // Bez odpowiedzi nic nie zapamiętujemy: następna próba po zmianie na stronie albo powrocie do karty.
      if (answer?.links) {
        for (const id of missing) {
          links.set(id, id in answer.links ? amazonLinks.sourcePage(answer.links[id]) : false)
          if (answer.info?.[id]) info.set(id, answer.info[id])
        }
        schedule()
      }
    }
    const kept = new Set()
    const shown = []
    // Najpierw link „nr: 123”: linia z Amazonem trafia pod numer oferty, a nie pod tytuł.
    offers.sort(([a], [b]) => /^\d+$/.test(b.textContent.trim()) - /^\d+$/.test(a.textContent.trim()))
    for (const [a, id] of offers) {
      // Tytuł i „nr:” tej samej oferty w jednym zamówieniu: przyciski tylko przy pierwszym z nich.
      const row = a.parentElement?.parentElement?.parentElement
      if (shown.some(([other, otherId]) => otherId === id && row?.contains(other))) continue
      const wanted = links.get(id) || links.get(id) === null || (loggedOut && !links.has(id))
      const spot = lineOf(a)
      const old = spot.nextElementSibling?.dataset.wystawiarka ? spot.nextElementSibling : null
      if (!wanted || !a.isConnected) continue
      shown.push([a, id])
      const added = label(id, links.get(id) ? quantityOf(a) : 1)
      if (old?.dataset.wystawiarka === added.dataset.wystawiarka) { kept.add(old); continue }
      spot.after(added)
      kept.add(added)
    }
    // Allegro podmienia wiersze bez przeładowania strony, więc usuwamy linki, które zostały po poprzednich.
    for (const el of document.querySelectorAll('[data-wystawiarka]')) if (!kept.has(el)) el.remove()
  }

  /** Wiersz z linkiem (np. „nr: 123 · w ofercie · czas wysyłki”): nowa linia trafia pod niego, a nie między jego elementy. */
  function lineOf(a) {
    const row = el => { const s = el && el !== document.body && getComputedStyle(el); return !!s && s.display.includes('flex') && !s.flexDirection.startsWith('column') }
    // Najbliższy blok z linkiem; gdy to element wiersza ułożonego obok siebie (flex), cały ten wiersz.
    for (let el = a.parentElement, n = 0; el && el !== document.body && n < 3; el = el.parentElement, n++) {
      if (row(el)) return el
      if (row(el.parentElement)) return el.parentElement
      if (!getComputedStyle(el).display.startsWith('inline')) return el
    }
    return a
  }

  function schedule() {
    clearTimeout(timer)
    timer = setTimeout(scan, 400)
  }

  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] })
  const refreshAll = () => {
    // Po powrocie do karty: ktoś mógł się zalogować albo dopisać link.
    loggedOut = false
    for (const [id, url] of links) if (!url) links.delete(id)
    // Odczyty amazon.pl mogły się zmienić: pobieramy je na nowo.
    for (const id of info.keys()) links.delete(id)
    info.clear()
    schedule()
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshAll() })
  // Okienko alertów nie ukrywa karty, więc po jego zamknięciu wraca tylko fokus.
  addEventListener('focus', () => { if (alertsOpened) { alertsOpened = false; refreshAll() } })
  schedule()
}
