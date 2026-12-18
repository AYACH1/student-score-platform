import { useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../context.js';
import {
  APP_NAME,
  APP_VERSION,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  fmtBytes,
  fmtDateTime,
  initials,
  isAdmin,
} from '../utils.js';
import { Icon, Spinner, Badge, toast } from '../ui.jsx';
import { CoreBadge } from '../core.jsx';
import { ChangePasswordForm } from './ChangePassword.jsx';

export default function Settings() {
  const { user, navigate, onPasswordChanged, updateUser } = useApp();
  const [backupBusy, setBackupBusy] = useState(false);

  if (!user) return null;
  const roleInfo = ROLE_DESCRIPTIONS[user.role] || {};

  async function handleBackup() {
    if (backupBusy) return;
    setBackupBusy(true);
    try {
      const { filename, size } = await api.exportFile('backup', {}, 'grades-backup.db');
      toast.success(`已开始下载数据库备份 ${filename}（${fmtBytes(size)}）`);
    } catch (err) {
      toast.error(err?.message || '数据库备份失败');
    } finally {
      setBackupBusy(false);
    }
  }

  return (
    <div className="stack-lg">
      <div className="settings-grid">
        {/* 账号信息 */}
        <section className="card settings-account">
          <div className="card-head">
            <div className="card-head-title">
              <span className="card-icon">
                <Icon name="user" size={16} />
              </span>
              <div>
                <h2 className="card-title">账号信息</h2>
                <p className="card-sub">当前登录账号的基本信息与权限说明</p>
              </div>
            </div>
            <Badge tone={user.active === false ? 'warning' : 'success'} dot>
              {user.active === false ? '已停用' : '已启用'}
            </Badge>
          </div>

          <div className="profile-row">
            <span className="avatar avatar-lg">{initials(user.displayName || user.username)}</span>
            <div className="profile-main">
              <div className="profile-name">
                {user.displayName || user.username}
                <Badge tone={user.role === 'admin' ? 'violet' : user.role === 'teacher' ? 'primary' : 'teal'}>
                  {ROLE_LABELS[user.role] || user.role}
                </Badge>
              </div>
              <div className="profile-sub mono">@{user.username}</div>
              <p className="profile-desc">{roleInfo.desc || ''}</p>
            </div>
          </div>

          <div className="info-grid">
            <div className="info-item">
              <span className="info-label">用户名</span>
              <span className="info-value mono">{user.username}</span>
            </div>
            <div className="info-item">
              <span className="info-label">角色</span>
              <span className="info-value">
                {ROLE_LABELS[user.role] || user.role}（{user.role}）
              </span>
            </div>
            <div className="info-item">
              <span className="info-label">最近登录</span>
              <span className="info-value">{user.lastLoginAt ? fmtDateTime(user.lastLoginAt) : '—'}</span>
            </div>
            <div className="info-item">
              <span className="info-label">创建时间</span>
              <span className="info-value">{user.createdAt ? fmtDateTime(user.createdAt) : '—'}</span>
            </div>
          </div>

          {roleInfo.items?.length ? (
            <div className="perm-list">
              {roleInfo.items.map((item) => (
                <span key={item} className="perm-chip">
                  <Icon name="check" size={13} /> {item}
                </span>
              ))}
            </div>
          ) : null}

          <div className="inline-notice inline-notice-info settings-tip">
            <Icon name="info" size={15} />
            <span>
              账号信息与角色由管理员在“用户管理”中维护；如姓名需要更正或忘记密码，请联系管理员重置。
            </span>
          </div>
        </section>

        {/* 修改密码 */}
        <section className="card settings-password">
          <div className="card-head">
            <div className="card-head-title">
              <span className="card-icon">
                <Icon name="lock" size={16} />
              </span>
              <div>
                <h2 className="card-title">修改密码</h2>
                <p className="card-sub">修改成功后其他设备上的登录会话将失效，需使用新密码重新登录</p>
              </div>
            </div>
          </div>
          <ChangePasswordForm
            user={user}
            onDone={(updated) => {
              updateUser(updated || {});
              onPasswordChanged(updated);
            }}
          />
        </section>
      </div>

      <div className="settings-grid">
        {/* 关于 */}
        <section className="card">
          <div className="card-head">
            <div className="card-head-title">
              <span className="card-icon">
                <Icon name="info" size={16} />
              </span>
              <div>
                <h2 className="card-title">关于系统</h2>
                <p className="card-sub">{APP_NAME} · 版本 v{APP_VERSION}</p>
              </div>
            </div>
            <span className="about-version">v{APP_VERSION}</span>
          </div>

          <p className="about-desc">
            面向教师与教务的学生成绩管理平台：支持学生档案、成绩矩阵批量录入、统计分析、自定义科目与 CSV 导入导出；
            由 C11 核心参与排序、统计、排名与 CSV 计算，Node.js 负责 API 与权限，SQLite 负责本地持久化，并通过
            Web、Windows 便携版与 Android APK 多端访问同一份数据。
          </p>

          <div className="about-tech">
            <div className="tech-item">
              <span className="tech-icon tech-icon-blue">
                <Icon name="monitor" size={17} />
              </span>
              <div>
                <strong>Web 前端</strong>
                <span>React 19 + esbuild，响应式布局，支持桌面与移动端</span>
              </div>
            </div>
            <div className="tech-item">
              <span className="tech-icon tech-icon-teal">
                <Icon name="cpu" size={17} />
              </span>
              <div>
                <strong>C11 核心</strong>
                <span>score-core：排序 / 统计 / 排名 / CSV / 导入导出计算</span>
              </div>
            </div>
            <div className="tech-item">
              <span className="tech-icon tech-icon-violet">
                <Icon name="database" size={17} />
              </span>
              <div>
                <strong>Node.js + SQLite</strong>
                <span>单服务部署、REST API、会话鉴权与本地数据库备份</span>
              </div>
            </div>
            <div className="tech-item">
              <span className="tech-icon tech-icon-amber">
                <Icon name="globe" size={17} />
              </span>
              <div>
                <strong>多端访问</strong>
                <span>Web 浏览器 / Windows 便携版 / Android WebView APK</span>
              </div>
            </div>
          </div>

          <div className="about-core">
            <CoreBadge />
          </div>

          <div className="about-links">
            <a className="btn btn-ghost btn-sm" href="/" target="_blank" rel="noreferrer">
              <Icon name="globe" size={15} /> 产品首页 / 下载页
            </a>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('guide')}>
              <Icon name="help" size={15} /> 演示指引
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => window.location.reload()}>
              <Icon name="refresh" size={15} /> 刷新页面
            </button>
          </div>
        </section>

        {/* 数据安全 / 备份 */}
        <section className="card">
          <div className="card-head">
            <div className="card-head-title">
              <span className="card-icon">
                <Icon name="shield" size={16} />
              </span>
              <div>
                <h2 className="card-title">数据安全与备份</h2>
                <p className="card-sub">数据保存在本机 / 局域网的 SQLite 数据库中，不上传云端</p>
              </div>
            </div>
          </div>

          <ul className="security-list">
            <li>
              <Icon name="check" size={15} />
              <span>密码使用 scrypt 加盐哈希存储，登录会话 30 天滑动过期，修改密码或停用账号后旧会话立即失效。</span>
            </li>
            <li>
              <Icon name="check" size={15} />
              <span>首次登录或管理员重置密码后必须修改密码；连续多次登录失败会触发限流保护。</span>
            </li>
            <li>
              <Icon name="check" size={15} />
              <span>后端启动时自动备份数据库，保留最近 12 份；管理员可随时手动导出 .db 备份文件。</span>
            </li>
            <li>
              <Icon name="check" size={15} />
              <span>学生账号仅能访问 /api/me/student 查看本人成绩，无法访问学生列表、统计与用户管理接口。</span>
            </li>
          </ul>

          {isAdmin(user) ? (
            <div className="backup-box">
              <div className="backup-info">
                <Icon name="database" size={18} />
                <div>
                  <strong>管理员手动备份</strong>
                  <span>下载当前数据库快照（.db）；可保存到 U 盘或用于迁移到新设备。</span>
                </div>
              </div>
              <button type="button" className="btn btn-primary btn-sm" onClick={handleBackup} disabled={backupBusy}>
                {backupBusy ? <Spinner size={15} /> : <Icon name="download" size={15} />}
                {backupBusy ? '正在备份…' : '下载数据库备份'}
              </button>
            </div>
          ) : (
            <div className="inline-notice inline-notice-info">
              <Icon name="info" size={15} />
              <span>数据库备份为管理员专属功能；如需备份，请使用管理员账号操作。</span>
            </div>
          )}

          <div className="inline-notice inline-notice-warn">
            <Icon name="alert" size={15} />
            <span>
              在 Android WebView 中若无法直接保存备份文件，请在电脑端使用管理员账号下载；数据库文件包含全部账号与成绩，请妥善保管。
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}
