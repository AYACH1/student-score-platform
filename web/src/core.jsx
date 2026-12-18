import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { normalizeCoreInfo, normalizeSelftest, fmtDateTime, fmtBytes } from './utils.js';
import { Icon, Spinner, toast } from './ui.jsx';

/**
 * 轮询 /api/core/info：
 * - status = 'ok'：C 核心已加载（available !== false 且有 name）
 * - status = 'pending'：接口不可用 / 404 / C 核心尚未就绪 → 界面显示“C 核心信息加载中”
 */
export function useCoreInfo({ intervalOk = 15000, intervalPending = 5000 } = {}) {
  const [state, setState] = useState({ status: 'loading', info: null, error: null });
  const [tick, setTick] = useState(0);
  const timerRef = useRef(null);

  useEffect(() => {
    let alive = true;
    let stopped = false;

    async function load() {
      try {
        const raw = await api.coreInfo();
        if (!alive) return;
        const info = normalizeCoreInfo(raw);
        if (info && info.available) {
          setState({ status: 'ok', info, error: null });
        } else {
          setState({ status: 'pending', info: info || null, error: info?.error || 'C 核心尚未就绪' });
        }
      } catch (err) {
        if (!alive) return;
        setState((prev) => ({
          status: 'pending',
          info: prev.info || null,
          error: err?.message || 'C 核心信息加载中',
        }));
      }
    }

    load();
    timerRef.current = setInterval(() => {
      if (!stopped && document.visibilityState !== 'hidden') load();
    }, state.status === 'ok' ? intervalOk : intervalPending);

    return () => {
      alive = false;
      stopped = true;
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [tick, intervalOk, intervalPending, state.status]);

  useEffect(() => {
    const onRefresh = () => setTick((t) => t + 1);
    window.addEventListener('ssp:core-refresh', onRefresh);
    return () => window.removeEventListener('ssp:core-refresh', onRefresh);
  }, []);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

/** 侧边栏 / 顶栏的紧凑 C 核心状态徽标。 */
export function CoreBadge({ compact = false }) {
  const { status, info } = useCoreInfo();
  const ok = status === 'ok';
  return (
    <div
      className={`core-badge ${ok ? 'is-ok' : 'is-pending'} ${compact ? 'is-compact' : ''}`}
      title={
        ok
          ? `${info.name || 'score-core'} ${info.version || ''} · ${info.language || 'C11'}${info.compiler ? ` · ${info.compiler}` : ''}`
          : 'C 核心信息加载中，稍后自动重试'
      }
    >
      <span className={`core-dot ${ok ? 'is-on' : ''}`} />
      <span className="core-badge-text">
        <span className="core-badge-title">{ok ? 'C11 核心已加载' : 'C 核心信息加载中'}</span>
        {!compact ? (
          <span className="core-badge-sub">
            {ok
              ? `${info.language || 'C11'}${info.version ? ` v${info.version}` : ''}${
                  info.calls !== null && info.calls !== undefined ? ` · 调用 ${info.calls} 次` : ''
                }`
              : '接口就绪后自动显示'}
          </span>
        ) : null}
      </span>
    </div>
  );
}

/** 总览页的 C 核心详情面板：展示 info + selftest 结果 + 调用统计。 */
export function CorePanel() {
  const { status, info, error, reload } = useCoreInfo();
  const [selftest, setSelftest] = useState({ state: 'loading', data: null, error: null });
  const [showTests, setShowTests] = useState(false);

  const loadSelftest = useCallback(async () => {
    setSelftest((prev) => ({ ...prev, state: prev.data ? 'refreshing' : 'loading' }));
    try {
      const raw = await api.coreSelftest();
      setSelftest({ state: 'ok', data: normalizeSelftest(raw), error: null });
    } catch (err) {
      setSelftest({ state: 'error', data: null, error: err });
    }
  }, []);

  useEffect(() => {
    loadSelftest();
  }, [loadSelftest]);

  function refreshAll() {
    reload();
    loadSelftest();
  }

  const ok = status === 'ok';
  const st = selftest.data;

  return (
    <section className="card core-panel">
      <div className="card-head">
        <div className="card-head-title">
          <span className={`core-orb ${ok ? 'is-ok' : ''}`}>
            <Icon name="cpu" size={18} />
          </span>
          <div>
            <h2 className="card-title">C11 核心运行状态</h2>
            <p className="card-sub">学生 / 成绩 / 统计 / 导入导出由 C 核心实际参与计算，Node 负责 API 与持久化</p>
          </div>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={refreshAll} title="刷新 C 核心信息与自测">
          <Icon name="refresh" size={14} />
          刷新
        </button>
      </div>

      {ok ? (
        <>
          <div className="core-headline">
            <span className="badge badge-success" dot>
              C11 核心已加载
            </span>
            <span className="core-headline-name">
              {info.name} <span className="mono">v{info.version || '—'}</span>
            </span>
            <span className="core-headline-meta">
              {info.language || 'C11'}
              {info.compiler ? ` · ${info.compiler}` : ''}
            </span>
          </div>

          <div className="core-stats">
            <div className="core-stat">
              <span className="core-stat-label">累计调用</span>
              <span className="core-stat-value">{info.calls ?? '—'}</span>
            </div>
            <div className="core-stat">
              <span className="core-stat-label">最近命令</span>
              <span className="core-stat-value mono">{info.lastCommand || '—'}</span>
            </div>
            <div className="core-stat">
              <span className="core-stat-label">最近耗时</span>
              <span className="core-stat-value">{info.lastMs !== null ? `${info.lastMs} ms` : '—'}</span>
            </div>
            <div className="core-stat">
              <span className="core-stat-label">C 自测</span>
              <span className={`core-stat-value ${st ? (st.ok ? 'is-good' : 'is-bad') : ''}`}>
                {selftest.state === 'loading' || selftest.state === 'refreshing' ? (
                  <Spinner size={14} />
                ) : st ? (
                  `${st.passed}/${st.total} 通过`
                ) : (
                  '暂未就绪'
                )}
              </span>
            </div>
          </div>

          {st ? (
            <div className={`core-selftest ${st.ok ? 'is-ok' : 'is-bad'}`}>
              <span className="core-selftest-icon">
                <Icon name={st.ok ? 'check' : 'alert'} size={15} />
              </span>
              <span>
                {st.ok
                  ? `C 核心自测全部通过（${st.passed}/${st.total}）`
                  : `C 核心自测存在失败用例（${st.failed} 项失败）`}
                {st.ms !== null ? `，耗时 ${st.ms} ms` : ''}
              </span>
              {st.tests.length ? (
                <button type="button" className="link-btn" onClick={() => setShowTests((v) => !v)}>
                  {showTests ? '收起用例' : `查看 ${st.tests.length} 项用例`}
                </button>
              ) : null}
            </div>
          ) : selftest.state === 'error' ? (
            <div className="core-selftest is-pending">
              <span className="core-selftest-icon">
                <Icon name="clock" size={15} />
              </span>
              <span>C 核心自测暂未就绪（可能仍在初始化），稍后点击刷新重试。</span>
            </div>
          ) : null}

          {showTests && st?.tests?.length ? (
            <ul className="core-tests">
              {st.tests.map((t, i) => (
                <li key={`${t?.name || 'test'}-${i}`} className={t?.passed ? 'is-pass' : 'is-fail'}>
                  <Icon name={t?.passed ? 'check' : 'close'} size={13} />
                  <span className="core-test-name">{t?.name || `用例 ${i + 1}`}</span>
                  {t?.detail ? <span className="core-test-detail">{t.detail}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}

          <div className="core-meta">
            <div>
              <span className="meta-k">二进制 SHA-256</span>
              <span className="meta-v mono" title={info.sha256 || ''}>
                {info.sha256 ? `${info.sha256.slice(0, 24)}…` : '—'}
              </span>
            </div>
            <div>
              <span className="meta-k">核心文件</span>
              <span className="meta-v mono">{info.binary || 'core/bin/score_core'}</span>
            </div>
            <div>
              <span className="meta-k">最近调用时间</span>
              <span className="meta-v">{info.lastAt ? fmtDateTime(info.lastAt) : '—'}</span>
            </div>
            {info.sizeBytes ? (
              <div>
                <span className="meta-k">二进制大小</span>
                <span className="meta-v">{fmtBytes(info.sizeBytes)}</span>
              </div>
            ) : null}
            {info.errors ? (
              <div>
                <span className="meta-k">核心错误次数</span>
                <span className="meta-v">{info.errors}</span>
              </div>
            ) : null}
          </div>
        </>
      ) : (
        <div className="core-pending">
          <div className="core-pending-icon">
            {status === 'loading' ? <Spinner size={22} /> : <Icon name="cpu" size={24} />}
          </div>
          <div>
            <div className="core-pending-title">C 核心信息加载中</div>
            <p className="core-pending-desc">
              {error || '正在等待后端 /api/core/info 就绪'}。界面会自动重试，不影响其他功能的使用。
            </p>
            {info?.name ? (
              <div className="core-pending-note">
                已检测到 {info.name} {info.version ? `v${info.version}` : ''}，等待核心可用。
              </div>
            ) : null}
          </div>
        </div>
      )}

      <div className="core-foot">
        <span>
          <Icon name="info" size={13} /> 验收提示：录入 / 修改成绩或打开统计分析后，点击“刷新”可看到累计调用次数增长。
        </span>
      </div>
    </section>
  );
}

export default CorePanel;
