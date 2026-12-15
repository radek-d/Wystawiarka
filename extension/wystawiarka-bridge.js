if (document.querySelector('meta[name="wystawiarka-panel"], meta[name="mikiseller-local-panel"]')) {
  window.addEventListener('message', async event => {
    if (event.source !== window || event.origin !== location.origin || !event.data || typeof event.data !== 'object') return

    if (event.data.type === 'wystawiarka-amazon-ping') {
      window.postMessage({ type: 'wystawiarka-amazon-pong', id: event.data.id, ok: true }, location.origin)
      return
    }

    if (event.data.type === 'wystawiarka-amazon-import') {
      const { id, url } = event.data
      if (typeof id !== 'string' || typeof url !== 'string') return
      let result
      try {
        result = await chrome.runtime.sendMessage({ type: 'wystawiarka-import-product', url })
      } catch {
        result = { error: 'Wtyczka Galeria Amazon jest niedostępna. Przeładuj ją w przeglądarce (Chrome / Opera GX) i odśwież panel.' }
      }
      window.postMessage({ type: 'wystawiarka-amazon-result', id, result }, location.origin)
      return
    }

    if (event.data.type === 'wystawiarka-agent-request') {
      const { id, op, url } = event.data
      if (typeof id !== 'string' || (op !== 'read' && op !== 'end')) return
      let result
      try {
        result = await chrome.runtime.sendMessage({ type: op === 'end' ? 'wystawiarka-agent-end' : 'wystawiarka-agent-read', url })
      } catch {
        result = { error: 'Wtyczka Galeria Amazon jest niedostępna. Przeładuj ją w przeglądarce (Chrome / Opera GX) i odśwież panel.' }
      }
      window.postMessage({ type: 'wystawiarka-agent-response', id, result }, location.origin)
      return
    }

    if (event.data.type === 'mikiseller-amazon-request') {
      const { id, url } = event.data
      if (typeof id !== 'string' || typeof url !== 'string') return
      let result
      try {
        result = await chrome.runtime.sendMessage({ type: 'mikiseller-import-product', url })
      } catch {
        result = { error: 'Wtyczka Galeria Amazon jest niedostępna. Przeładuj ją w przeglądarce (Chrome / Opera GX) i odśwież panel.' }
      }
      window.postMessage({ type: 'mikiseller-amazon-response', id, result }, location.origin)
    }
  })

  // Strona porównuje tę wersję ze swoją i prosi o aktualizację starszej wtyczki.
  document.documentElement.dataset.wystawiarkaVersion = chrome.runtime.getManifest().version
  document.documentElement.dataset.wystawiarkaExtension = 'ready'
  document.documentElement.dataset.wystawiarkaAgent = 'ready'
  window.dispatchEvent(new CustomEvent('wystawiarka-extension-ready'))
  document.documentElement.dataset.mikisellerAmazonBridge = 'ready'
}
