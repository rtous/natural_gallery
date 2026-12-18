// Import this first: the page's other code, and so its videos, waits until the visitor confirms their age.
import { el } from './common.js';

const KEY = 'age-confirmed';

function remembered() {
  try { return localStorage.getItem(KEY) === '18'; } catch { return false; } // storage can be blocked
}

if (!remembered()) {
  await new Promise((resolve) => {
    const yes = el('button', { className: 'button primary', textContent: 'I am 18 or older' });
    const no = el('button', { className: 'button', textContent: 'I am under 18' });
    const text = el('p', { id: 'age-text', textContent: 'You must be at least 18 years old to enter this site.' });
    const choices = el('div', { className: 'choices' }, yes, no);
    const gate = el('dialog', { className: 'age' },
      el('h2', { id: 'age-title', textContent: 'Are you 18 or older?' }), text, choices,
      el('p', { className: 'age-links' },
        el('a', { href: '/terms', textContent: 'Terms of use' }), el('a', { href: '/privacy', textContent: 'Privacy' }),
        el('a', { href: '/cookies', textContent: 'Cookies' })));
    gate.setAttribute('aria-labelledby', 'age-title');
    gate.setAttribute('aria-describedby', 'age-text');
    let confirmed = false;
    yes.onclick = () => {
      confirmed = true;
      try { localStorage.setItem(KEY, '18'); } catch { /* asked again next time */ }
      gate.close();
      gate.remove();
      resolve();
    };
    no.onclick = () => {
      text.textContent = 'Sorry, this site is only for people aged 18 or over. You can close this page.';
      text.setAttribute('role', 'alert');
      choices.remove();
    };
    // Escape must not dismiss it.
    gate.oncancel = (e) => e.preventDefault();
    gate.onclose = () => { if (!confirmed) gate.showModal(); };
    document.body.append(gate);
    gate.showModal();
  });
}
