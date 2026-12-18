import './age.js';
import { $, api, showAccount } from './common.js';

const form = $('#form');
let signingUp = location.hash === '#signup';

function draw() {
  const label = signingUp ? 'Sign up' : 'Sign in';
  document.title = `${label} – Singular Videos`;
  $('#heading').textContent = label;
  form.querySelector('button').textContent = label;
  $('#agree').hidden = !signingUp;
  form.password.minLength = signingUp ? 10 : 0;
  form.password.autocomplete = signingUp ? 'new-password' : 'current-password';
  $('#switch-text').textContent = signingUp ? 'Already have an account?' : 'No account yet?';
  $('#switch').textContent = signingUp ? 'Sign in' : 'Sign up';
  $('#switch').href = signingUp ? '#' : '#signup';
  $('#error').textContent = '';
}
onhashchange = () => { signingUp = location.hash === '#signup'; draw(); };

form.onsubmit = async (e) => {
  e.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  $('#error').textContent = '';
  try {
    const body = Object.fromEntries(new FormData(form));
    const { user } = await api(signingUp ? '/api/signup' : '/api/signin', { method: 'POST', body });
    location.href = user.role === 'admin' ? '/admin' : '/';
  } catch (error) {
    $('#error').textContent = error.message;
    button.disabled = false;
  }
};

draw();
showAccount();
