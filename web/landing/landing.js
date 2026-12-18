/* 产品落地页脚本：无框架、无外网依赖；负责下载状态、C 核心状态、服务状态与复制账号。 */
(function () {
  'use strict';

  var toastTimer = null;

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $all(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function showToast(message) {
    var el = $('#landing-toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('is-show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove('is-show');
    }, 2400);
  }

  function formatBytes(bytes) {
    var n = Number(bytes);
    if (!isFinite(n) || n <= 0) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }

  function copyText(text) {
    return new Promise(function (resolve) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(
          function () {
            resolve(true);
          },
          function () {
            resolve(fallbackCopy(text));
          }
        );
        return;
      }
      resolve(fallbackCopy(text));
    });
  }

  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      var ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) {
      return false;
    }
  }

  /* ---------------- 复制演示账号 ---------------- */
  function initCopyButtons() {
    $all('[data-copy]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var text = btn.getAttribute('data-copy') || '';
        copyText(text).then(function (ok) {
          if (ok) {
            var label = $('span', btn);
            btn.classList.add('is-copied');
            if (label) label.textContent = '已复制';
            showToast('已复制：' + text);
            setTimeout(function () {
              btn.classList.remove('is-copied');
              if (label) label.textContent = '复制';
            }, 1800);
          } else {
            showToast('自动复制未成功，请手动选择账号复制');
          }
        });
      });
    });
  }

  /* ---------------- 服务状态 ---------------- */
  function setServiceStatus(ok) {
    var pillDot = $('#service-dot');
    var pillText = $('#service-text');
    if (pillDot) {
      pillDot.classList.toggle('is-on', ok);
      pillDot.classList.toggle('is-off', !ok);
    }
    if (pillText) pillText.textContent = ok ? '服务运行中' : '服务连接异常';
    $all('[data-service-dot]').forEach(function (dot) {
      dot.classList.toggle('is-on', ok);
      dot.classList.toggle('is-off', !ok);
    });
    $all('[data-service-text]').forEach(function (el) {
      el.textContent = ok ? '服务运行中' : '服务连接异常';
    });
  }

  function initHealth() {
    fetch('/api/health', { headers: { Accept: 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('bad status');
        return res.json();
      })
      .then(function (data) {
        setServiceStatus(Boolean(data && data.ok));
      })
      .catch(function () {
        setServiceStatus(false);
      });
  }

  /* ---------------- 下载状态（/api/downloads） ---------------- */
  function setBadge(card, state, text) {
    var badge = $('[data-dl-badge]', card);
    if (!badge) return;
    badge.className = 'download-badge ' + (state === 'ready' ? 'is-ready' : state === 'pending' ? 'is-pending' : 'is-missing');
    badge.textContent = text;
  }

  function setMeta(card, html) {
    var meta = $('[data-dl-meta]', card);
    if (meta) meta.innerHTML = html;
  }

  function setActions(card, children) {
    var box = $('[data-dl-actions]', card);
    if (!box) return;
    box.innerHTML = '';
    children.forEach(function (el) {
      box.appendChild(el);
    });
  }

  function disabledAction(text) {
    var span = document.createElement('span');
    span.className = 'btn btn-ghost btn-sm is-disabled';
    span.setAttribute('aria-disabled', 'true');
    span.textContent = text;
    return span;
  }

  function downloadAction(url, label) {
    var a = document.createElement('a');
    a.className = 'btn btn-primary btn-sm';
    a.href = url;
    if (url.indexOf('/downloads/') === 0) a.setAttribute('download', '');
    a.innerHTML =
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
    a.appendChild(document.createTextNode(' ' + label));
    return a;
  }

  var META = {
    android: { label: 'Android 安装包', platform: 'Android 8.0+' },
    windows: { label: 'Windows 便携包', platform: 'Windows 10/11 x64' },
  };

  function renderDownload(card, item, info) {
    var key = card.getAttribute('data-download');
    var meta = META[key] || { label: '安装包', platform: '' };
    if (!item) {
      setBadge(card, 'pending', '构建中');
      setMeta(
        card,
        '<strong>安装包尚未就绪</strong>：由构建流程生成到 <code>release/</code> 目录，完成后刷新本页即可下载；当前可先使用 Web 版或 Windows / Android 的其他方式访问。'
      );
      setActions(card, [disabledAction('暂未提供下载'), downloadAction('/app/', '先进入 Web 版')]);
      return;
    }
    var url = String(item.url || '');
    if (url.indexOf('/downloads/') !== 0) {
      setBadge(card, 'missing', '状态异常');
      setMeta(card, '安装包地址异常，请刷新重试或联系管理员。');
      setActions(card, [downloadAction('/app/', '先进入 Web 版')]);
      return;
    }
    setBadge(card, 'ready', '可下载');
    var bits = [];
    if (item.fileName) bits.push(item.fileName);
    if (item.size) bits.push(formatBytes(item.size));
    if (item.platform || meta.platform) bits.push(item.platform || meta.platform);
    setMeta(card, '已就绪：' + bits.map(escapeHtml).join(' · '));
    setActions(card, [
      downloadAction(url, '下载 ' + (key === 'android' ? 'APK' : 'ZIP')),
      downloadAction('/app/', '进入 Web 版'),
    ]);
  }

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function initDownloads() {
    var cards = $all('[data-download]');
    if (!cards.length) return;
    fetch('/api/downloads', { headers: { Accept: 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('bad status');
        return res.json();
      })
      .then(function (data) {
        var list = Array.isArray(data && data.downloads) ? data.downloads : [];
        cards.forEach(function (card) {
          var key = card.getAttribute('data-download');
          var item = null;
          for (var i = 0; i < list.length; i += 1) {
            if (list[i] && list[i].key === key) {
              item = list[i];
              break;
            }
          }
          renderDownload(card, item, list);
        });
      })
      .catch(function () {
        cards.forEach(function (card) {
          setBadge(card, 'missing', '状态未知');
          setMeta(card, '下载状态暂时无法获取，请稍后刷新重试；Web 版始终可用。');
          setActions(card, [downloadAction('/app/', '进入 Web 版'), disabledAction('稍后刷新')]);
        });
      });
  }

  /* ---------------- C 核心状态 ---------------- */
  function setCorePill(text, pending) {
    $all('[data-core-pill]').forEach(function (pill) {
      pill.classList.toggle('is-pending', Boolean(pending));
      var label = $('[data-core-pill-text]', pill);
      if (label) label.textContent = text;
    });
  }

  function setCoreLive(text, state) {
    var box = $('[data-core-live]');
    if (!box) return;
    var dot = $('.live-dot', box);
    if (dot) {
      dot.classList.toggle('is-on', state === 'ok');
      dot.classList.toggle('is-pending', state !== 'ok');
    }
    var label = $('[data-core-live-text]', box);
    if (label) label.textContent = text;
  }

  function initCore() {
    fetch('/api/core/info', { headers: { Accept: 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('bad status');
        return res.json();
      })
      .then(function (data) {
        var src = data && data.info && typeof data.info === 'object' ? data.info : data || {};
        var runtime = data && data.runtime && typeof data.runtime === 'object' ? data.runtime : {};
        var available = data && data.available !== undefined ? Boolean(data.available) : Boolean(src.name);
        if (!available || !src.name) {
          setCorePill('C 核心信息加载中', true);
          setCoreLive('C 核心信息加载中（核心尚未就绪，接口恢复后自动显示；不影响 Web 端使用）', 'pending');
          return;
        }
        var version = src.version || runtime.version || '';
        var language = src.language || 'C11';
        var compiler = src.compiler || '';
        setCorePill('C11 核心已加载', false);
        var base =
          'C11 核心已加载 · ' +
          (src.name || 'score-core') +
          (version ? ' v' + version : '') +
          ' · ' +
          language +
          (compiler ? ' · ' + compiler : '');
        setCoreLive(base + ' · 正在读取自测结果…', 'ok');
        // 进一步读取自测通过数
        fetch('/api/core/selftest', { headers: { Accept: 'application/json' } })
          .then(function (res) {
            if (!res.ok) throw new Error('selftest not ready');
            return res.json();
          })
          .then(function (st) {
            var passed = st && st.passed !== undefined ? Number(st.passed) : null;
            var total = st && st.total !== undefined ? Number(st.total) : null;
            var tail =
              passed !== null && total !== null
                ? ' · 自测 ' + passed + '/' + total + ' 通过'
                : st && st.ok
                  ? ' · 自测通过'
                  : '';
            if (passed !== null && total !== null) {
              $all('[data-selftest-count]').forEach(function (el) {
                el.textContent = String(total);
              });
            }
            setCoreLive(base + tail, 'ok');
          })
          .catch(function () {
            setCoreLive(base + ' · 自测结果暂未就绪（可在系统内工作台查看）', 'ok');
          });
      })
      .catch(function () {
        setCorePill('C 核心信息加载中', true);
        setCoreLive('C 核心信息加载中（接口尚未就绪，稍后刷新本页重试）', 'pending');
      });
  }

  /* ---------------- 其他 ---------------- */
  function initMisc() {
    $all('[data-current-origin]').forEach(function (el) {
      el.textContent = window.location.origin;
    });
    var year = $('#year');
    if (year) year.textContent = String(new Date().getFullYear());
  }

  function init() {
    initMisc();
    initCopyButtons();
    initHealth();
    initDownloads();
    initCore();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
