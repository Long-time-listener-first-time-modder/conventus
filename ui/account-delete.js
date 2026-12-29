// SPDX-License-Identifier: MIT
// Options > Account > Delete account: a warning that it erases the account for good (with the password), then
// "Are you sure?" whose Yes stays off for a 10 second countdown. The lobby server checks the password, erases the
// account, frees its name and the place it took among the 5 accounts a network may have (account.delete).

export const SURE_WAIT_S = 10;

/** The Yes button's label and whether it can be pressed, `left` seconds into the countdown. */
export function sureButton(left) {
  return left > 0 ? { text: `Yes, delete it (${left})`, disabled: true } : { text: 'Yes, delete it', disabled: false };
}

export function installAccountDelete({ S, H, $, send, toast, logout, clearToken, serverUrl }) {
  const warn = $('#acct-del-warn'), sure = $('#acct-del-sure'), pw = $('#acct-del-pw'), yes = $('#acct-del-yes');
  let timer = null, password = '';
  const stop = () => { clearInterval(timer); timer = null; };

  $('#opt-delete-account').onclick = () => {
    if (!S.me) { toast('Log in to the account you want to delete first.'); return; }
    $('#acct-del-name').textContent = S.me.username ?? '';
    pw.value = ''; $('#acct-del-err').textContent = '';
    warn.showModal();
    setTimeout(() => $('#acct-del-cancel').focus({ preventScroll: true }), 0);
  };
  $('#acct-del-cancel').onclick = () => warn.close();
  $('#acct-del-next').onclick = () => {
    if (pw.value.length < 6) { $('#acct-del-err').textContent = 'Type your password to delete the account.'; pw.focus(); return; }
    password = pw.value; pw.value = '';
    warn.close();
    let left = SURE_WAIT_S;
    const paint = () => { const b = sureButton(left); yes.textContent = b.text; yes.disabled = b.disabled; };
    paint();
    sure.showModal();
    setTimeout(() => $('#acct-del-no').focus({ preventScroll: true }), 0);
    stop();
    timer = setInterval(() => { left -= 1; paint(); if (left <= 0) stop(); }, 1000);
  };
  $('#acct-del-no').onclick = () => sure.close();
  sure.addEventListener('close', () => { stop(); if (!S.deletingAccount) password = ''; });
  yes.onclick = () => {
    if (yes.disabled || !password) return;
    S.deletingAccount = true;
    send({ t: 'account.delete', password });
    password = '';
    sure.close();
  };

  H['account.deleted'] = () => {
    S.deletingAccount = false;
    clearToken(serverUrl());
    logout(false);
    toast('Your account was deleted.');
  };
  H.error = (orig => m => { if (S.deletingAccount) S.deletingAccount = false; orig?.(m); })(H.error);
}
