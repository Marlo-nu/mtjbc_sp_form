// GASのウェブアプリURLを、デプロイ後にここへ設定してください。
const GAS_WEB_APP_URL = 'https://script.google.com/macros/s/AKfycbz_4VwmQ4UuHtPWxiglJuaKzoN03jeTS_Vn2qeg4zPB50xTgpAML6Krp8m5w0nLU0IN/exec';

const form = document.getElementById('entry-form');
const statusText = document.getElementById('form-status');
const submitButton = document.getElementById('submit-button');
const fileInput = document.getElementById('song-file');
const fileNote = document.getElementById('file-note');
const mainNameInput = document.getElementById('main-name');
const visibilityRadios = [...document.querySelectorAll('input[name="nameVisibility"]')];
const ratingCard = document.getElementById('rating-card');
const ratingRadios = [...document.querySelectorAll('input[name="rating"]')];
const membersInput = document.getElementById('members');
const cooperationRadios = [...document.querySelectorAll('input[name="cooperation"]')];
const MAX_FILE_BYTES = 20 * 1024 * 1024;

function updateVisibility() {
  const visibility = document.querySelector('input[name="nameVisibility"]:checked')?.value;
  const isPublic = visibility === '公開する';
  const isPrivate = visibility === '公開しない';
  mainNameInput.disabled = isPrivate;
  mainNameInput.required = isPublic;
  if (isPrivate) mainNameInput.value = '';
  document.getElementById('main-name-card').classList.toggle('is-disabled', isPrivate);
  ratingCard.classList.toggle('is-disabled', isPrivate);
  if (isPrivate) {
    ratingRadios.forEach((radio) => { radio.checked = radio.value === '反映を希望しない'; radio.disabled = true; });
  } else {
    ratingRadios.forEach((radio) => { radio.disabled = false; });
  }
}
visibilityRadios.forEach((radio) => radio.addEventListener('change', updateVisibility));

function updateCooperation() {
  const selected = document.querySelector('input[name="cooperation"]:checked')?.value;
  const notParticipating = selected === '合作参加しない';
  membersInput.disabled = notParticipating;
  if (notParticipating) membersInput.value = '';
  document.getElementById('members-card').classList.toggle('is-disabled', notParticipating);
}
cooperationRadios.forEach((radio) => radio.addEventListener('change', updateCooperation));

fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  fileNote.textContent = file ? `${file.name}（${(file.size / 1024 / 1024).toFixed(2)} MB）` : '最大 20 MB';
  statusText.textContent = '';
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  statusText.textContent = '';
  statusText.classList.remove('error');
  try {
    const endpoint = new URL(GAS_WEB_APP_URL);
    if (endpoint.origin !== 'https://script.google.com' || !endpoint.pathname.endsWith('/exec')) {
      return showError('script.js にデプロイ済みGASウェブアプリの /exec URLを設定してください。');
    }
  } catch (_) { return showError('script.js にGASウェブアプリURLを設定してください。'); }
  const file = fileInput.files[0];
  if (!file) return showError('譜面ファイルを選択してください。');
  if (file.size > MAX_FILE_BYTES) return showError('ファイルは20 MB以下にしてください。');
  if (!/\.(zip|mc)$/i.test(file.name)) return showError('.zip または .mc ファイルを選択してください。');

  submitButton.disabled = true;
  statusText.textContent = '送信しています…';
  let requestTimeout;
  try {
    const visibility = document.querySelector('input[name="nameVisibility"]:checked')?.value;
    if (!visibility) throw new Error('本名義公開について選択してください。');
    if (visibility === '公開する' && !/^[\x21-\x7E]+$/.test(mainNameInput.value.trim())) {
      mainNameInput.focus();
      throw new Error('本名義は半角英数字・半角記号のみで入力してください。空白や日本語は使用できません。');
    }
    const rating = visibility === '公開しない'
      ? '反映を希望しない'
      : document.querySelector('input[name="rating"]:checked')?.value;
    const requestId = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const payload = {
      requestId,
      discord: form.elements.discord.value.trim(),
      visibility,
      cooperation: document.querySelector('input[name="cooperation"]:checked')?.value,
      mainName: visibility === '公開する' ? mainNameInput.value.trim() : '',
      members: form.elements.members.value.trim(),
      alias: form.elements.alias.value.trim(),
      creator: form.elements.creator.value.trim(),
      motivation: form.elements.motivation.value.trim(),
      rating,
      remarks: form.elements.remarks.value.trim(),
      file: { name: file.name, mimeType: file.type || 'application/octet-stream', data: await readAsBase64(file) }
    };

    // GASは別オリジンなので、シンプルなPOSTで送信します。
    // no-corsの応答本文は読めませんが、GAS側のdoPost処理完了後にfetchが解決します。
    const controller = new AbortController();
    requestTimeout = setTimeout(() => controller.abort(), 60000);
    await fetch(GAS_WEB_APP_URL, {
      method: 'POST', mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload), signal: controller.signal
    });
    const result = await waitForResult(requestId);
    if (!result.ok) throw new Error(result.message || 'GASでの保存に失敗しました。');
    const assignedNo = Number(result.number);
    if (!Number.isInteger(assignedNo) || assignedNo < 1) {
      throw new Error('回答は保存されましたが、参加No.を受け取れませんでした。運営にお問い合わせください。');
    }
    showConfirmation(assignedNo);
  } catch (error) {
    showError(error.name === 'AbortError'
      ? 'GASから応答がありません。ウェブアプリの公開設定とURLを確認してください。'
      : (error.message || '送信に失敗しました。時間をおいて再度お試しください。'));
  } finally {
    clearTimeout(requestTimeout);
    submitButton.disabled = false;
  }
});

function readAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('ファイルを読み込めませんでした。'));
    reader.readAsDataURL(file);
  });
}

function waitForResult(requestId) {
  return new Promise((resolve, reject) => {
    let checks = 0;
    const callbackName = '__mtjbcFormStatus';
    const check = () => {
      checks += 1;
      if (checks > 25) {
        delete window[callbackName];
        reject(new Error('GASから保存結果が返りません。最新のデプロイとアクセス設定を確認してください。'));
        return;
      }
      const url = new URL(GAS_WEB_APP_URL);
      url.searchParams.set('check', requestId);
      url.searchParams.set('callback', callbackName);
      const script = document.createElement('script');
      script.src = url.toString();
      script.onerror = () => { script.remove(); setTimeout(check, 1200); };
      window[callbackName] = (result) => {
        script.remove();
        if (result.state === 'pending' || result.state === 'missing') {
          setTimeout(check, 1200);
          return;
        }
        delete window[callbackName];
        resolve(result);
      };
      document.head.appendChild(script);
    };
    check();
  });
}

function showError(message) {
  statusText.textContent = message;
  statusText.classList.add('error');
}

function showConfirmation(assignedNo) {
  document.getElementById('assigned-no').textContent = String(assignedNo);
  form.hidden = true;
  document.querySelector('.intro').hidden = true;
  document.querySelector('footer').hidden = true;
  document.getElementById('confirmation-view').hidden = false;
  document.title = '受付完了 | MTJBC SP #2';
  history.pushState({ submitted: true }, '', '#complete');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.getElementById('back-to-form').addEventListener('click', () => {
  document.getElementById('confirmation-view').hidden = true;
  document.querySelector('.intro').hidden = false;
  document.querySelector('footer').hidden = false;
  form.reset();
  updateVisibility();
  updateCooperation();
  fileNote.textContent = 'ファイルを選択してください（最大 20 MB）';
  statusText.textContent = '';
  statusText.classList.remove('error');
  form.hidden = false;
  document.title = 'MTJBC SP #2';
  history.replaceState({}, '', window.location.pathname + window.location.search);
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

updateVisibility();
