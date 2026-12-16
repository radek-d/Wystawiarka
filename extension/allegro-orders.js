// Zamówienia w Allegro: obok nazwy oferty pokazuje link Amazon zapisany w Wystawiarce.
// Do Wystawiarki trafiają tylko numery ofert, bez danych zamówienia i kupującego. Strony Allegro nie zmienia poza dodaniem linku.

/** Numer oferty z linku do niej: /oferta/nazwa-123, /oferta/123 albo ?offerId=123. */
function allegroOfferId(href) {
  return href.match(/\/oferta\/(?:[^/?#]*-)?(\d{8,14})(?:[/?#]|$)/)?.[1] ?? href.match(/[?&]offerId=(\d{8,14})(?:[&#]|$)/)?.[1] ?? null
}

if (typeof module !== 'undefined') module.exports = allegroOfferId
else {
  /** Numer oferty → link Amazon albo null, gdy oferta go nie ma. */
  const links = new Map()
  let loggedOut = false
  let busy = false
  let timer

  function label(id) {
    const box = document.createElement('span')
    box.dataset.wystawiarka = `${id}|${loggedOut}`
    const url = links.get(id)
    const style = 'display:inline-block;margin:2px 0 2px 6px;padding:1px 8px;border:0;border-radius:999px;color:#111;font:600 12px/18px sans-serif;text-decoration:none;white-space:nowrap;cursor:pointer;background:'
    const a = document.createElement('a')
    a.target = '_blank'
    a.rel = 'noreferrer'
    a.href = url ?? 'https://wystawiarka.vercel.app/login'
    a.textContent = url ? 'Amazon ↗' : 'Link Amazon: zaloguj się do Wystawiarki'
    a.style.cssText = style + '#ffd814'
    box.append(a)
    if (url) {
      const cart = document.createElement('button')
      cart.type = 'button'
      cart.textContent = 'Do koszyka'
      cart.title = 'Otwiera produkt na Amazonie i dodaje 1 sztukę do koszyka'
      cart.style.cssText = style + '#ffa41c'
      cart.addEventListener('click', async event => {
        event.preventDefault()
        event.stopPropagation()
        cart.disabled = true
        cart.textContent = 'Dodaję…'
        const answer = await chrome.runtime.sendMessage({ type: 'wystawiarka-to-cart', url }).catch(() => null)
        cart.disabled = false
        cart.textContent = answer?.ok ? 'Kliknięto „Dodaj” ✓' : 'Nie dodano, spróbuj ponownie'
        cart.title = answer?.ok ? 'Kolejne kliknięcie doda następną sztukę' : answer?.error ?? 'Odśwież stronę (F5): wtyczka mogła zostać przeładowana'
      })
      box.append(cart)
    }
    return box
  }

  async function scan() {
    if (busy) return
    const offers = []
    for (const a of document.querySelectorAll('a[href]')) {
      // Link bez tekstu to zdjęcie tej samej oferty.
      const id = a.textContent.trim() && allegroOfferId(a.href)
      if (id) offers.push([a, id])
    }
    const missing = [...new Set(offers.map(([, id]) => id))].filter(id => !links.has(id)).slice(0, 100)
    if (missing.length && !loggedOut) {
      busy = true
      const answer = await chrome.runtime.sendMessage({ type: 'wystawiarka-offer-links', ids: missing }).catch(() => null)
      busy = false
      if (answer?.loggedOut) loggedOut = true
      // Bez odpowiedzi nic nie zapamiętujemy: następna próba po zmianie na stronie albo powrocie do karty.
      if (answer?.links) {
        for (const id of missing) links.set(id, amazonLinks.strictPage(answer.links[id]))
        schedule()
      }
    }
    const kept = new Set()
    for (const [a, id] of offers) {
      const wanted = links.get(id) || (loggedOut && !links.has(id))
      const old = a.nextElementSibling?.dataset.wystawiarka ? a.nextElementSibling : null
      if (!wanted || !a.isConnected) continue
      if (old?.dataset.wystawiarka === `${id}|${loggedOut}`) { kept.add(old); continue }
      const added = label(id)
      a.after(added)
      kept.add(added)
    }
    // Allegro podmienia wiersze bez przeładowania strony, więc usuwamy linki, które zostały po poprzednich.
    for (const el of document.querySelectorAll('[data-wystawiarka]')) if (!kept.has(el)) el.remove()
  }

  function schedule() {
    clearTimeout(timer)
    timer = setTimeout(scan, 400)
  }

  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    // Po powrocie do karty: ktoś mógł się zalogować albo dopisać link.
    loggedOut = false
    for (const [id, url] of links) if (!url) links.delete(id)
    schedule()
  })
  schedule()
}
