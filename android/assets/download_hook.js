/*
 * Download bridge for the Student Score Android WebView shell.
 *
 * The web front-end exports CSV files (and database backups) by doing:
 *   fetch(...) -> blob -> URL.createObjectURL(blob)
 *   -> hidden <a download="name" href="blob:..."> appended to <body> -> a.click()
 *
 * Android's DownloadListener cannot fetch blob: URLs, and an authenticated
 * export would lose its Authorization header anyway.  This hook catches those
 * downloads inside the page, reads the blob as base64, and hands it to the
 * native bridge (StudentScoreAndroid.saveBase64), which writes the file into
 * the public Downloads folder.
 *
 * The hook is injected by MainActivity after every successful page load and is
 * idempotent.  Plain http(s) links (e.g. /downloads/student-score-android.apk)
 * are intentionally left alone and go through DownloadListener/DownloadManager.
 */
(function () {
  if (window.__studentScoreDownloadHook) {
    return;
  }
  window.__studentScoreDownloadHook = true;

  function guessExt(type) {
    var t = String(type || '').toLowerCase();
    if (t.indexOf('csv') >= 0) return '.csv';
    if (t.indexOf('json') >= 0) return '.json';
    if (t.indexOf('zip') >= 0) return '.zip';
    if (t.indexOf('pdf') >= 0) return '.pdf';
    if (t.indexOf('text') >= 0) return '.txt';
    if (t.indexOf('spreadsheet') >= 0 || t.indexOf('excel') >= 0) return '.csv';
    return '.bin';
  }

  function send(base64, mime, name) {
    try {
      var safeMime = mime || 'application/octet-stream';
      var finalName = name || ('download-' + Date.now() + guessExt(safeMime));
      if (finalName.indexOf('.') < 0) {
        finalName += guessExt(safeMime);
      }
      StudentScoreAndroid.saveBase64(finalName, safeMime, base64 || '');
    } catch (e) {
      /* bridge unavailable; nothing else we can do */
    }
  }

  function saveDataUri(href, name) {
    try {
      var comma = href.indexOf(',');
      if (comma < 0) {
        send('', 'application/octet-stream', name);
        return true;
      }
      var meta = href.substring(5, comma);
      var mime = meta.split(';')[0] || 'application/octet-stream';
      var isBase64 = /;base64/i.test(meta);
      var payload = href.substring(comma + 1);
      var base64;
      if (isBase64) {
        base64 = payload;
      } else {
        base64 = btoa(unescape(encodeURIComponent(decodeURIComponent(payload))));
      }
      send(base64, mime, name);
    } catch (e) {
      send('', 'application/octet-stream', name);
    }
    return true;
  }

  function saveBlobUrl(href, name) {
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', href, true);
      xhr.responseType = 'blob';
      xhr.onload = function () {
        var blob = xhr.response;
        if (!blob) {
          send('', 'application/octet-stream', name);
          return;
        }
        var mime = blob.type || 'application/octet-stream';
        var reader = new FileReader();
        reader.onloadend = function () {
          var data = String(reader.result || '');
          var idx = data.indexOf(',');
          send(idx >= 0 ? data.substring(idx + 1) : '', mime, name);
        };
        reader.onerror = function () {
          send('', mime, name);
        };
        reader.readAsDataURL(blob);
      };
      xhr.onerror = function () {
        send('', 'application/octet-stream', name);
      };
      xhr.send();
    } catch (e) {
      send('', 'application/octet-stream', name);
    }
  }

  function handleHref(href, name) {
    if (/^data:/i.test(href)) {
      return saveDataUri(href, name);
    }
    if (/^blob:/i.test(href)) {
      saveBlobUrl(href, name);
      return true;
    }
    return false;
  }

  function nameFromAnchor(a, fallback) {
    var name = '';
    try {
      if (a && a.getAttribute) {
        name = a.getAttribute('download') || '';
      }
    } catch (e) {
      name = '';
    }
    return name || fallback || '';
  }

  // 1) Programmatic anchor.click(): the pattern used by the web front-end
  //    (hidden <a download> appended to <body>, clicked, then removed).
  try {
    var proto = HTMLAnchorElement.prototype;
    var origClick = proto.click;
    proto.click = function () {
      try {
        var href = this.getAttribute('href') || '';
        if (this.hasAttribute('download') || /^(blob:|data:)/i.test(href)) {
          if (handleHref(href, nameFromAnchor(this, ''))) {
            return;
          }
        }
      } catch (e) {
        /* fall through to the native click */
      }
      return origClick.apply(this, arguments);
    };
  } catch (e) {
    /* prototype patch unavailable */
  }

  // 2) Real clicks and dispatched MouseEvents: capture on document so the
  //    front-end handler never revokes the blob before we read it.
  document.addEventListener(
    'click',
    function (ev) {
      try {
        var el = ev.target;
        var a = el && el.closest ? el.closest('a[download], a[href^="blob:"], a[href^="data:"]') : null;
        if (!a) {
          return;
        }
        var href = a.getAttribute('href') || '';
        if (!/^(blob:|data:)/i.test(href)) {
          return;
        }
        if (handleHref(href, nameFromAnchor(a, ''))) {
          ev.preventDefault();
          ev.stopPropagation();
          if (ev.stopImmediatePropagation) {
            ev.stopImmediatePropagation();
          }
        }
      } catch (e) {
        /* ignore */
      }
    },
    true
  );

  // 3) window.open(blobUrl) fallback.
  try {
    var origOpen = window.open;
    window.open = function (url, name) {
      try {
        if (typeof url === 'string' && /^(blob:|data:)/i.test(url)) {
          if (handleHref(url, typeof name === 'string' ? name : '')) {
            return null;
          }
        }
      } catch (e) {
        /* fall through */
      }
      return origOpen.apply(window, arguments);
    };
  } catch (e) {
    /* window.open patch unavailable */
  }
})();
