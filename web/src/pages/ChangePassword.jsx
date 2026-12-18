import { useState } from 'react';
import { api } from '../api.js';
import { APP_NAME, ROLE_LABELS, initials } from '../utils.js';
import { Icon, Field, Spinner, ErrorBox, toast } from '../ui.jsx';

/**
 * 修改密码表单：用于“首次登录强制改密”全屏页与设置页。
 * onDone(updatedUser) 由上层合并用户状态。
 */
export function ChangePasswordForm({ user, onDone, forced = false }) {
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [show, setShow] = useState({ old: false, next: false, confirm: false });
  const [errors, setErrors] = useState({});
  const [generalError, setGeneralError] = useState(null);
  const [busy, setBusy] = useState(false);

  function validate() {
    const next = {};
    if (!oldPassword) next.oldPassword = '请输入原密码';
    if (!newPassword) next.newPassword = '请输入新密码';
    else if (newPassword.length < 6) next.newPassword = '新密码至少 6 位';
    else if (newPassword.length > 128) next.newPassword = '新密码不能超过 128 位';
    else if (newPassword === oldPassword) next.newPassword = '新密码不能与原密码相同';
    if (!confirmPassword) next.confirmPassword = '请再次输入新密码';
    else if (confirmPassword !== newPassword) next.confirmPassword = '两次输入的新密码不一致';
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (busy) return;
    setGeneralError(null);
    if (!validate()) return;
    setBusy(true);
    try {
      const data = await api.changePassword(oldPassword, newPassword);
      toast.success('密码修改成功');
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setErrors({});
      onDone?.(data?.user || null);
    } catch (err) {
      setGeneralError(err);
    } finally {
      setBusy(false);
    }
  }

  function toggle(key) {
    setShow((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  return (
    <form className="pw-form" onSubmit={handleSubmit} noValidate>
      {generalError ? <ErrorBox error={generalError} title="修改密码失败" compact /> : null}

      <Field label="原密码" required error={errors.oldPassword} htmlFor="pw-old" hint={forced ? '初始密码见演示账号说明（admin 初始密码为 admin123）' : ''}>
        <div className="input-with-icon">
          <Icon name="lock" size={17} />
          <input
            id="pw-old"
            className="input"
            type={show.old ? 'text' : 'password'}
            value={oldPassword}
            onChange={(e) => setOldPassword(e.target.value)}
            placeholder="请输入当前密码"
            autoComplete="current-password"
            maxLength={128}
            autoFocus
          />
          <button type="button" className="input-trailing-btn" onClick={() => toggle('old')} aria-label="显示或隐藏原密码" tabIndex={-1}>
            <Icon name={show.old ? 'eyeOff' : 'eye'} size={17} />
          </button>
        </div>
      </Field>

      <Field label="新密码" required error={errors.newPassword} htmlFor="pw-new" hint="至少 6 位，建议包含字母与数字；不能与原密码相同">
        <div className="input-with-icon">
          <Icon name="key" size={17} />
          <input
            id="pw-new"
            className="input"
            type={show.next ? 'text' : 'password'}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="请设置新密码"
            autoComplete="new-password"
            maxLength={128}
          />
          <button type="button" className="input-trailing-btn" onClick={() => toggle('next')} aria-label="显示或隐藏新密码" tabIndex={-1}>
            <Icon name={show.next ? 'eyeOff' : 'eye'} size={17} />
          </button>
        </div>
      </Field>

      <Field label="确认新密码" required error={errors.confirmPassword} htmlFor="pw-confirm">
        <div className="input-with-icon">
          <Icon name="shield" size={17} />
          <input
            id="pw-confirm"
            className="input"
            type={show.confirm ? 'text' : 'password'}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="请再次输入新密码"
            autoComplete="new-password"
            maxLength={128}
          />
          <button type="button" className="input-trailing-btn" onClick={() => toggle('confirm')} aria-label="显示或隐藏确认密码" tabIndex={-1}>
            <Icon name={show.confirm ? 'eyeOff' : 'eye'} size={17} />
          </button>
        </div>
      </Field>

      <button type="submit" className="btn btn-primary btn-lg pw-submit" disabled={busy}>
        {busy ? <Spinner size={17} /> : <Icon name="check" size={17} />}
        {busy ? '正在保存…' : forced ? '保存新密码并进入系统' : '确认修改密码'}
      </button>
      {forced ? (
        <p className="pw-tip">
          <Icon name="info" size={14} /> 修改成功后其他已登录设备上的会话将失效，需要使用新密码重新登录。
        </p>
      ) : null}
    </form>
  );
}

/** 首次登录 / 密码被重置后的强制改密全屏页。 */
export default function ChangePasswordGate({ user, onDone, onLogout }) {
  return (
    <div className="gate-page">
      <div className="gate-glow gate-glow-a" />
      <div className="gate-glow gate-glow-b" />
      <div className="gate-card">
        <div className="gate-brand">
          <span className="brand-mark">
            <Icon name="award" size={19} />
          </span>
          <span className="brand-name">{APP_NAME}</span>
        </div>

        <div className="gate-icon">
          <Icon name="lock" size={26} />
        </div>
        <h1 className="gate-title">首次登录，请修改初始密码</h1>
        <p className="gate-desc">
          为保障账号与成绩数据安全，首次登录或密码被管理员重置后，必须先设置新密码才能进入系统。
        </p>

        {user ? (
          <div className="gate-user">
            <span className="avatar avatar-sm">{initials(user.displayName || user.username)}</span>
            <span className="gate-user-info">
              <strong>{user.displayName || user.username}</strong>
              <span>
                {user.username} · {ROLE_LABELS[user.role] || user.role}
              </span>
            </span>
          </div>
        ) : null}

        <ChangePasswordForm user={user} forced onDone={onDone} />

        <div className="gate-foot">
          <button type="button" className="link-btn" onClick={onLogout}>
            <Icon name="logout" size={14} /> 退出登录，使用其他账号
          </button>
        </div>
      </div>
    </div>
  );
}
