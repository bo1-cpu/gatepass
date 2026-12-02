#!/usr/bin/env python3
"""Build the installable web app (_site/) from the Apps Script files.

The same Index/Styles/JS files run inside Apps Script AND as the hosted app.
Here we inline the include()s and replace google.script.run with a small bridge
that calls the Apps Script JSON API (doPost) using the URL in web/config.js.
"""
import pathlib, re, shutil, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC, WEB, OUT = ROOT / 'apps-script', ROOT / 'web', ROOT / (sys.argv[1] if len(sys.argv) > 1 else '_site')

BRIDGE = r"""
<link rel="manifest" href="manifest.webmanifest">
<meta name="theme-color" content="#1e3a8a">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Gate Pass">
<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">
<link rel="icon" type="image/png" href="icons/favicon.png">
<script src="config.js"></script>
<script>
/* Bridge: lets the app code call the Apps Script backend exactly like google.script.run does. */
(function () {
  var cfg = window.GATEPASS_CONFIG || {};
  function call(fn, args, ok, fail) {
    if (!cfg.API_URL || cfg.API_URL.indexOf('/exec') < 0) {
      fail(new Error('App not configured: put your Apps Script Web App URL in config.js'));
      return;
    }
    fetch(cfg.API_URL, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },      // "simple" request → no CORS preflight
      body: JSON.stringify({ fn: fn, args: args })
    }).then(function (r) {
      if (!r.ok) throw new Error('Server error (' + r.status + ')');
      return r.text();
    }).then(function (t) {
      var j;
      try { j = JSON.parse(t); } catch (e) { throw new Error('Unexpected reply from server. Check that the Apps Script is deployed for "Anyone".'); }
      if (j.ok) ok(j.result); else fail(new Error(j.error || 'Error'));
    }).catch(function (e) {
      var m = (e && e.message) || String(e);
      if (/Failed to fetch|NetworkError|Load failed/i.test(m)) m = navigator.onLine ? 'Cannot reach the server. Check the API URL / deployment access.' : 'No internet connection.';
      fail(new Error(m));
    });
  }
  function runner() {
    var ok = function () {}, fail = function (e) { console.error(e); };
    var p = new Proxy({}, {
      get: function (t, k) {
        if (k === 'withSuccessHandler') return function (f) { ok = f; return p; };
        if (k === 'withFailureHandler') return function (f) { fail = f; return p; };
        if (k === 'withUserObject') return function () { return p; };
        return function () { call(k, Array.prototype.slice.call(arguments), ok, fail); };
      }
    });
    return p;
  }
  window.google = window.google || {};
  window.google.script = { get run() { return runner(); } };
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }
})();
</script>
"""

def build():
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    html = (SRC / 'Index.html').read_text(encoding='utf-8')
    # inline <?!= include('X'); ?>
    html = re.sub(r"<\?!=\s*include\('(\w+)'\);?\s*\?>",
                  lambda m: (SRC / (m.group(1) + '.html')).read_text(encoding='utf-8'), html)
    if '<?' in html:
        raise SystemExit('Unprocessed Apps Script template tag left in Index.html')
    html = html.replace('<base target="_top">', '')
    html = html.replace('<head>', '<head>' + BRIDGE, 1)
    (OUT / 'index.html').write_text(html, encoding='utf-8')
    for f in WEB.iterdir():
        if f.is_dir():
            shutil.copytree(f, OUT / f.name)
        else:
            shutil.copy(f, OUT / f.name)
    (OUT / '.nojekyll').write_text('')
    print('Built', OUT, '-', sum(1 for _ in OUT.rglob('*')), 'files')

if __name__ == '__main__':
    build()
