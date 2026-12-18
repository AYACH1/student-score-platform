import { useState } from 'react';
import { api } from '../api.js';
import { APP_NAME, APP_VERSION, DEMO_ACCOUNTS } from '../utils.js';
import { Icon, Spinner, ErrorBox } from '../ui.jsx';
import { CoreBadge } from '../core.jsx';

export default function Login({ onLoggedIn, notice = '', bootError = '' }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [filled, setFilled] = useState('');

  const banner = bootError || notice;

  function quickFill(account) {
    setUsername(account.username);
    setPassword(account.password);
    setError(null);
    setFilled(account.username);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (submitting) return;
    const u = username.trim();
    if (!u) {
      setError({ message: '请输入用户名', status: 0 });
      return;
    }
    if (!password) {
      setError({ message: '请输入密码', status: 0 });
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const data = await api.login(u, password);
      onLoggedIn(data);
    } catch (err) {
      setError(err);
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-shell">
      <aside className="auth-brand">
        <div className="auth-brand-glow auth-brand-glow-a" />
        <div className="auth-brand-glow auth-brand-glow-b" />
        <div className="auth-brand-inner">
          <a className="auth-brand-logo" href="/" title="返回产品首页">
            <span className="brand-mark">
              <Icon name="award" size={20} />
            </span>
            <span className="brand-text">
              <span className="brand-name">{APP_NAME}</span>
              <span className="brand-sub">Student Score Platform</span>
            </span>
          </a>

          <div className="auth-brand-hero">
            <h1>
              让成绩管理
              <br />
              更清晰、更高效
            </h1>
            <p>
              面向教师与教务的学生成绩管理平台：学生档案、成绩批量录入、统计分析、自定义科目与 CSV 导入导出，
              一套系统覆盖 Web、Windows 与 Android。
            </p>
          </div>

          <ul className="auth-brand-features">
            <li>
              <span className="auth-feature-icon">
                <Icon name="cpu" size={17} />
              </span>
              <div>
                <strong>C11 核心驱动</strong>
                <span>排序、统计、排名与 CSV 由 C 核心实际参与计算</span>
              </div>
            </li>
            <li>
              <span className="auth-feature-icon">
                <Icon name="chart" size={17} />
              </span>
              <div>
                <strong>教学数据一目了然</strong>
                <span>完成率、及格率、优秀率、分数段与班级 / 小组分组统计</span>
              </div>
            </li>
            <li>
              <span className="auth-feature-icon">
                <Icon name="swap" size={17} />
              </span>
              <div>
                <strong>多端同步 · 本地可控</strong>
                <span>Node + SQLite 单服务部署，Web / Windows / Android 共用数据</span>
              </div>
            </li>
          </ul>

          <div className="auth-brand-foot">
            <CoreBadge />
            <span className="auth-version">
              v{APP_VERSION} · C11 + Node.js + SQLite
            </span>
          </div>
        </div>
      </aside>

      <main className="auth-main">
        <div className="auth-card">
          <div className="auth-mobile-brand">
            <span className="brand-mark">
              <Icon name="award" size={18} />
            </span>
            <span className="brand-name">{APP_NAME}</span>
          </div>

          <div className="auth-card-head">
            <h2>欢迎回来</h2>
            <p>登录后进入成绩管理工作台</p>
          </div>

          {banner ? (
            <div className="inline-notice inline-notice-warn" role="status">
              <Icon name="info" size={16} />
              <span>{banner}</span>
            </div>
          ) : null}

          {error ? <ErrorBox error={error} title="登录失败" compact /> : null}

          <form className="auth-form" onSubmit={handleSubmit} noValidate>
            <label className="field" htmlFor="login-username">
              <span className="field-label">用户名</span>
              <div className="input-with-icon">
                <Icon name="user" size={17} />
                <input
                  id="login-username"
                  className="input"
                  type="text"
                  placeholder="请输入用户名"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={64}
                  autoFocus
                />
              </div>
            </label>

            <label className="field" htmlFor="login-password">
              <span className="field-label">密码</span>
              <div className="input-with-icon">
                <Icon name="lock" size={17} />
                <input
                  id="login-password"
                  className="input"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="请输入密码"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  maxLength={128}
                />
                <button
                  type="button"
                  className="input-trailing-btn"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  tabIndex={-1}
                >
                  <Icon name={showPassword ? 'eyeOff' : 'eye'} size={17} />
                </button>
              </div>
            </label>

            <button type="submit" className="btn btn-primary btn-lg auth-submit" disabled={submitting}>
              {submitting ? <Spinner size={17} /> : null}
              {submitting ? '正在登录…' : '登录'}
            </button>
          </form>

          <div className="demo-box">
            <div className="demo-box-head">
              <span className="demo-box-title">
                <Icon name="sparkles" size={14} /> 演示账号（点击快速填入）
              </span>
              <span className="demo-box-note">admin 首次登录须修改初始密码</span>
            </div>
            <div className="demo-accounts">
              {DEMO_ACCOUNTS.map((account) => (
                <button
                  key={account.username}
                  type="button"
                  className={`demo-account ${filled === account.username ? 'is-active' : ''}`}
                  onClick={() => quickFill(account)}
                  title={`${account.label}：${account.username} / ${account.password}`}
                >
                  <span className={`demo-role demo-role-${account.role}`}>{account.label}</span>
                  <span className="demo-account-creds">
                    <span className="mono">{account.username}</span>
                    <span className="demo-slash">/</span>
                    <span className="mono">{account.password}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="auth-card-foot">
            <a href="/" className="link-btn">
              <Icon name="arrowLeft" size={14} /> 返回产品首页
            </a>
            <a href="/#download" className="link-btn">
              <Icon name="download" size={14} /> 下载客户端
            </a>
          </div>
        </div>
        <div className="auth-copyright">
          {APP_NAME} v{APP_VERSION} · 数据存储于本机 / 局域网服务，不上传云端
        </div>
      </main>
    </div>
  );
}
