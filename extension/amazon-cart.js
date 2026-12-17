// Przycisk „Do koszyka” z zamówień Allegro: na karcie produktu Amazon klika zwykłe „Dodaj do koszyka”. Zakup robi człowiek.

/**
 * Przycisk koszyka właściwego produktu (i lista „Ilość”, gdy sztuk jest więcej niż 1), null gdy go (jeszcze) nie ma,
 * albo błąd, gdy Amazon pokazał inny produkt albo nie da się wybrać tylu sztuk.
 */
function cartButton(document, asin, qty = 1) {
  const shown = document.querySelector('input#ASIN')?.value
  if (shown && shown.toUpperCase() !== asin) return { error: 'Amazon pokazał inny wariant niż ten z Wystawiarki. Sprawdź produkt i dodaj go ręcznie.' }
  const button = document.querySelector('#add-to-cart-button')
  if (!shown || !button || button.disabled) return null
  if (qty === 1) return { button }
  const select = document.querySelector('select#quantity, select[name="quantity"]')
  if (!select || ![...select.options].some(o => o.value === String(qty))) return { error: `Nie da się tu wybrać ${qty} szt. Dodaj produkt i ustaw liczbę sztuk ręcznie.` }
  return { button, select }
}

if (typeof module !== 'undefined') module.exports = cartButton
else chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type !== 'wystawiarka-add-to-cart' || sender.id !== chrome.runtime.id) return
  const found = cartButton(document, message.asin, message.qty ?? 1)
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
  if (found?.button) setTimeout(() => {
    if (found.select) {
      found.select.value = String(message.qty)
      found.select.dispatchEvent(new Event('change', { bubbles: true }))
    }
    found.button.click()
  }, 0)
})
