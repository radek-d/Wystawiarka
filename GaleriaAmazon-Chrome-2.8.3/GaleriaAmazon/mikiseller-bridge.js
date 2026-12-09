if (location.pathname === '/' && document.querySelector('meta[name="mikiseller-local-panel"]')) {
  window.addEventListener('message', async event => {
    if (event.source !== window || event.origin !== location.origin ||
        event.data?.type !== 'mikiseller-amazon-request') return
    const { id, url } = event.data
    if (typeof id !== 'string' || typeof url !== 'string') return
    let result
    try { result = await chrome.runtime.sendMessage({ type: 'mikiseller-import-product', url }) }
    catch { result = { error: 'Wtyczka Galeria Amazon jest niedostępna. Przeładuj ją w Chrome i odśwież panel.' } }
    window.postMessage({ type: 'mikiseller-amazon-response', id, result }, location.origin)
  })
  document.documentElement.dataset.mikisellerAmazonBridge = 'ready'
}
