export const HOTSPOT_LOGIN_MODES = ['username-only', 'same', 'different'] as const;
export type HotspotLoginMode = typeof HOTSPOT_LOGIN_MODES[number];

// This exact ES5 function is embedded in the offline RouterOS login page and tested.
export const HOTSPOT_CREDENTIAL_SCRIPT = `function normalizeArabicDigits(val) {
  if (typeof val !== 'string') return '';
  return val.replace(/[\u0660-\u0669]/g, function(d) { return String(d.charCodeAt(0) - 0x0660); })
            .replace(/[\u06F0-\u06F9]/g, function(d) { return String(d.charCodeAt(0) - 0x06F0); }).trim();
}
function resolveHotspotPassword(mode, username, password) {
  var normUser = normalizeArabicDigits(username);
  if (!normUser) return { error: 'أدخل اسم المستخدم.' };
  if (mode === 'username-only') return { username: normUser, password: normUser };
  if (mode !== 'same' && mode !== 'different') return { error: 'نمط الدخول غير صالح.' };
  if (typeof password !== 'string' || password.length === 0) return { error: 'أدخل كلمة المرور.' };
  if (mode === 'same' && normUser !== password) return { error: 'يجب أن يتطابق اسم المستخدم وكلمة المرور.' };
  if (mode === 'different' && normUser === password) return { error: 'يجب أن تختلف كلمة المرور عن اسم المستخدم.' };
  return { username: normUser, password: password };
}`;

export function createHotspotLoginHtml(defaultMode: HotspotLoginMode, allowChoice = true): string {
  if (!HOTSPOT_LOGIN_MODES.includes(defaultMode)) throw new Error('Invalid hotspot login mode');
  const modes = allowChoice ? HOTSPOT_LOGIN_MODES : [defaultMode];
  const labels = { 'username-only': 'اسم مستخدم فقط', same: 'اسم مستخدم وكلمة مرور متشابهان', different: 'اسم مستخدم وكلمة مرور مختلفان' };
  const options = modes.map(mode => '<option value="' + mode + '"' + (mode === defaultMode ? ' selected' : '') + '>' + labels[mode] + '</option>').join('');
  return String.raw`<!doctype html>
<html lang="ar" dir="rtl" data-theme="light">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>بوابة الدخول | حضرموت راديوس</title>
<style>
*{box-sizing:border-box}html{color-scheme:light;--bg:#fff;--card:#fff;--text:#28131b;--muted:#684e57;--line:#e5cdd5;--input:#fff;--focus:#8b1336;--shadow:rgba(96,10,35,.14)}
html[data-theme=dark]{color-scheme:dark;--bg:#180e13;--card:#291820;--text:#fff;--muted:#e3c7d1;--line:#63414d;--input:#21131a;--focus:#f1a5ba;--shadow:rgba(0,0,0,.35)}
body{margin:0;background:var(--bg);color:var(--text);font-family:Tahoma,Arial,sans-serif;line-height:1.6;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:18px}
.card{width:100%;max-width:410px;background:var(--card);border:1px solid var(--line);border-radius:22px;overflow:hidden;box-shadow:0 16px 46px var(--shadow)}
.glass{background:linear-gradient(155deg,rgba(255,255,255,.24),transparent 40%),linear-gradient(140deg,#a51c43 0%,#780c2b 46%,#450719 100%);color:#fff;box-shadow:inset 0 1px 0 rgba(255,255,255,.32)}
header{padding:20px;display:flex;justify-content:space-between;align-items:center;gap:12px}h1{font-size:20px;margin:0}h2{font-size:21px;margin:0 0 6px}.content{padding:22px}p{margin:0 0 15px;color:var(--muted);font-size:14px}label{display:block;font-weight:bold;font-size:14px;margin:12px 0 5px}
input,select{width:100%;font:inherit;color:var(--text);background:var(--input);border:1px solid var(--line);border-radius:11px;padding:11px;min-height:46px}input{direction:ltr;text-align:start}button{font:inherit;cursor:pointer;border-radius:11px;min-height:44px}button:disabled{opacity:.55;cursor:not-allowed}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--focus);outline-offset:2px}.theme{background:rgba(255,255,255,.13);color:white;border:1px solid rgba(255,255,255,.5);padding:6px 10px;font-size:12px}.submit{width:100%;margin-top:18px;border:0;font-weight:bold;padding:12px}.alert{color:var(--text);border:1px solid var(--line);border-radius:10px;background:var(--input);padding:10px;margin-top:12px}[hidden]{display:none!important}.pwd{display:flex;align-items:center;gap:8px}.pwd input{min-width:0}.pwd button{background:var(--input);color:var(--text);border:1px solid var(--line);padding:6px 10px;font-size:12px}.hint{font-size:12px;margin-top:6px}footer{text-align:center;color:var(--muted);font-size:12px;padding:0 20px 20px}
</style></head>
<body><main class="card"><header class="glass"><h1>حضرموت راديوس</h1><button id="theme" class="theme" type="button" aria-pressed="false">الوضع الليلي</button></header>
<div class="content"><h2>بوابة الدخول</h2><p>اختر نوع الكرت وأدخل بيانات الاشتراك.</p>
$(if error)<p class="alert" role="alert">تعذر تسجيل الدخول. تحقق من بيانات الكرت أو تواصل مع إدارة الشبكة.</p>$(endif)
<form id="entry" autocomplete="off"><label for="mode">نوع تسجيل الدخول</label><select id="mode">${options}</select>
<label for="user">اسم المستخدم</label><input id="user" type="text" autocapitalize="none" spellcheck="false" autocomplete="username" required>
<div id="password-row"><label for="pass">كلمة المرور</label><div class="pwd"><input id="pass" type="password" autocomplete="current-password"><button type="button" id="toggle-pass" aria-pressed="false">إظهار</button></div></div>
<p id="hint" class="hint"></p><p id="alert" class="alert" role="alert" hidden></p><button id="login" type="submit" class="glass submit" disabled>تسجيل الدخول</button></form>
<noscript><p class="alert">يلزم تشغيل JavaScript لتسجيل الدخول الآمن.</p></noscript>
<form id="router-login" action="$(link-login-only)" method="post" hidden><input type="hidden" name="username"><input type="hidden" name="password"><input type="hidden" name="dst" value="$(link-orig)"><input type="hidden" name="popup" value="true"></form>
</div><footer>إدارة الشبكة · حضرموت راديوس</footer></main>
$(if chap-id)<script src="/md5.js"></script>$(endif)
<script>
${HOTSPOT_CREDENTIAL_SCRIPT}
(function(){
  var mode=document.getElementById('mode'), user=document.getElementById('user'), pass=document.getElementById('pass'), row=document.getElementById('password-row'), hint=document.getElementById('hint'), alertBox=document.getElementById('alert'), login=document.getElementById('login'), router=document.getElementById('router-login'), toggle=document.getElementById('toggle-pass'), theme=document.getElementById('theme');
  var chap=false; $(if chap-id) chap=true; $(endif)
  function showError(message){alertBox.textContent=message;alertBox.hidden=false;}
  function updateMode(){var single=mode.value==='username-only';row.hidden=single;pass.disabled=single;pass.required=!single;pass.value='';pass.type='password';toggle.textContent='إظهار';toggle.setAttribute('aria-pressed','false');hint.textContent=single?'أدخل رمز الكرت فقط.':mode.value==='same'?'أدخل الرمز نفسه في الحقلين.':'أدخل اسم المستخدم وكلمة المرور المنفصلين.';alertBox.hidden=true;}
  mode.addEventListener('change',updateMode);updateMode();
  toggle.addEventListener('click',function(){var reveal=pass.type==='password';pass.type=reveal?'text':'password';toggle.textContent=reveal?'إخفاء':'إظهار';toggle.setAttribute('aria-pressed',String(reveal));});
  function applyTheme(value){var dark=value==='dark';document.documentElement.setAttribute('data-theme',dark?'dark':'light');theme.textContent=dark?'الوضع النهاري':'الوضع الليلي';theme.setAttribute('aria-pressed',String(dark));}
  var initial='light';try{var saved=localStorage.getItem('hadramout-hotspot-theme');initial=saved==='dark'||saved==='light'?saved:(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');}catch(e){}applyTheme(initial);
  theme.addEventListener('click',function(){var next=document.documentElement.getAttribute('data-theme')==='dark'?'light':'dark';applyTheme(next);try{localStorage.setItem('hadramout-hotspot-theme',next);}catch(e){}});
  document.getElementById('entry').addEventListener('submit',function(event){event.preventDefault();alertBox.hidden=true;var result=resolveHotspotPassword(mode.value,user.value,pass.value);if(result.error){showError(result.error);return;}var password=result.password;
    if(chap){if(typeof hexMD5!=='function'){showError('ملف المصادقة md5.js غير متاح. تواصل مع إدارة الشبكة.');return;} $(if chap-id) password=hexMD5('$(chap-id)'+password+'$(chap-challenge)'); $(endif) }
    else {if(window.location.protocol!=='https:' || router.action.indexOf('https:')!==0){showError('الاتصال غير آمن. يلزم HTTPS أو HTTP-CHAP.');return;}}
    router.elements.namedItem('username').value=result.username||user.value;router.elements.namedItem('password').value=password;login.disabled=true;router.submit();
  });login.disabled=false;
})();
</script></body></html>`;
}
