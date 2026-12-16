// Przycisk „Do koszyka” z zamówień Allegro: na karcie produktu Amazon klika zwykłe „Dodaj do koszyka”. Zakup robi człowiek.

/** Przycisk koszyka właściwego produktu, null gdy go (jeszcze) nie ma, albo błąd, gdy Amazon pokazał inny produkt. */
function cartButton(document, asin) {
  const shown = document.querySelector('input#ASIN')?.value
  if (shown && shown.toUpperCase() !== asin) return { error: 'Amazon pokazał inny wariant niż ten z Wystawiarki. Sprawdź produkt i dodaj go ręcznie.' }
  const button = document.querySelector('#add-to-cart-button')
  return shown && button && !button.disabled ? { button } : null
}

if (typeof module !== 'undefined') module.exports = cartButton
else chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type !== 'wystawiarka-add-to-cart' || sender.id !== chrome.runtime.id) return
  const found = cartButton(document, message.asin)
    ?? (message.last ? { error: 'Nie ma tu przycisku „Dodaj do koszyka”. Produkt może być niedostępny albo mieć tylko „Wszystkie opcje zakupu”. Wybierz ofertę ręcznie.' } : null)
  if (found?.error) {
    const note = document.createElement('div')
    note.setAttribute('role', 'alert')
    note.textContent = 'Wystawiarka: ' + found.error
    note.style.cssText = 'position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:2147483647;max-width:520px;padding:12px 16px;border-radius:8px;background:#b91c1c;color:#fff;font:600 14px/20px sans-serif'
    document.body.append(note)
    setTimeout(() => note.remove(), 15000)
  }
  // Najpierw odpowiedź, potem klik: po nim strona się zmienia i powtórzona prośba dodałaby drugą sztukę.
  reply(found && (found.error ? { error: found.error } : { ok: true }))
  if (found?.button) setTimeout(() => found.button.click(), 0)
})
