const amazonLinks = (() => {
  const marketplaces = new Set(('pl de com co.uk fr it es nl se com.be ie ca com.mx com.br co.jp in com.au sg ae sa eg com.tr co.za cn')
    .split(' ').map(market => 'amazon.' + market))
  const shorteners = new Set(['amzn.to', 'amzn.eu', 'a.co'])

  function httpsUrl(raw) {
    try {
      if (typeof raw !== 'string' || raw.length > 3000) return null
      const url = new URL(raw)
      return url.protocol === 'https:' && !url.username && !url.password && !url.port ? url : null
    } catch { return null }
  }

  function product(raw) {
    const url = httpsUrl(raw)
    if (!url || !marketplaces.has(url.hostname.replace(/^(?:www|m|smile)\./, ''))) return null
    const asin = url.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d|product)\/([a-z0-9]{10})(?:[/?]|$)/i)?.[1]?.toUpperCase()
    return asin ? { asin, url: new URL('/dp/' + asin, url).href } : null
  }

  function strictPage(raw) {
    return product(raw)?.url ?? null
  }

  function page(raw) {
    const item = product(raw)
    if (item) return item.url
    const url = httpsUrl(raw)
    return url && shorteners.has(url.hostname) ? url.href : null
  }

  function photo(raw) {
    const url = httpsUrl(raw)
    if (!url || !/(^|\.)(media-amazon\.com|ssl-images-amazon\.com|images-amazon\.com|amazon\.com|amazon\.pl)$/i.test(url.hostname)) return null
    if (!/^\/images\/(?:W\/[^/]+\/images\/)?[IS]\/(?:[^/]+\/)*[^/]+\.(?:jpe?g|png|webp|avif|gif)$/i.test(url.pathname)) return null
    url.hash = ''
    return url.href
  }
  /** Strona produktu w innym sklepie (Empik, Media Expert, Allegro, dowolny sklep): https, nazwa domeny, bez Amazona i strony głównej. */
  function shopPage(raw) {
    const url = httpsUrl(typeof raw === 'string' ? raw.trim() : raw)
    if (!url || !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname) || /(?:^|\.)amazon\.[a-z.]+$/i.test(url.hostname) ||
      /\.vercel\.app$/i.test(url.hostname) || url.pathname === '/') return null
    url.hash = ''
    return url.href
  }

  /** Link źródła zakupu: karta Amazon (/dp/ASIN) albo strona produktu w innym sklepie. */
  const sourcePage = raw => strictPage(raw) ?? shopPage(raw)

  /** „Amazon”, „empik.com”, „mediaexpert.pl”… do etykiet przy zamówieniu. */
  const shopName = raw => strictPage(raw) ? 'Amazon' : (shopPage(raw) ? new URL(shopPage(raw)).hostname.replace(/^www\./, '') : 'sklep')

  return { page, strictPage, product, photo, shopPage, sourcePage, shopName }
})()

if (typeof module !== 'undefined') module.exports = amazonLinks
