import { useMemo } from 'react';
import { api } from '../api.js';
import { useApp } from '../context.js';
import {
  DEMO_ACCOUNTS,
  ROLE_LABELS,
  fmtRate,
  fmtScore,
  initials,
  isAdmin,
} from '../utils.js';
import { Icon, ErrorBox, LoadingBlock, Badge, EmptyState, useLoader } from '../ui.jsx';
import { CorePanel } from '../core.jsx';

function greeting() {
  const hour = new Date().getHours();
  if (hour < 6) return '夜深了';
  if (hour < 9) return '早上好';
  if (hour < 12) return '上午好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

function todayText() {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      weekday: 'long',
    }).format(new Date());
  } catch {
    return '';
  }
}

function BarRow({ name, meta, value, tone = 'blue' }) {
  const pct = value === null || value === undefined ? 0 : Math.max(0, Math.min(100, Number(value)));
  return (
    <div className="bar-row">
      <div className="bar-row-head">
        <span className="bar-row-name">{name}</span>
        <span className="bar-row-meta">{meta}</span>
        <span className="bar-row-value">{fmtRate(value)}</span>
      </div>
      <div className="bar-track">
        <div className={`bar-fill bar-${tone}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export default function Overview() {
  const { user, navigate, meta } = useApp();
  const { data: stats, loading, error, reload } = useLoader(() => api.stats(), []);

  const cards = useMemo(
    () => [
      {
        label: '学生总数',
        value: stats ? stats.studentCount : '—',
        unit: stats ? '人' : '',
        sub: stats ? `覆盖 ${stats.classes.length} 个班级 · ${stats.groups.length} 个小组` : '加载中…',
        icon: 'users',
        tone: 'blue',
      },
      {
        label: '科目数量',
        value: stats ? stats.subjectCount : '—',
        unit: stats ? '门' : '',
        sub: stats ? `应录成绩 ${stats.expectedScoreCount} 条` : '加载中…',
        icon: 'book',
        tone: 'teal',
      },
      {
        label: '录入完成率',
        value: stats ? fmtRate(stats.completionRate) : '—',
        sub: stats ? `已录入 ${stats.scoreCount} / ${stats.expectedScoreCount} 条` : '加载中…',
        icon: 'check',
        tone: 'violet',
      },
      {
        label: '平均得分率',
        value: stats ? fmtRate(stats.overall?.averageRate) : '—',
        sub: '按各科满分折算',
        icon: 'trending',
        tone: 'blue',
      },
      {
        label: '及格率',
        value: stats ? fmtRate(stats.overall?.passRate) : '—',
        sub: `得分率 ≥ ${stats?.thresholds?.pass ?? 60}%`,
        icon: 'award',
        tone: 'green',
      },
      {
        label: '优秀率',
        value: stats ? fmtRate(stats.overall?.excellentRate) : '—',
        sub: `得分率 ≥ ${stats?.thresholds?.excellent ?? 90}%`,
        icon: 'sparkles',
        tone: 'amber',
      },
    ],
    [stats]
  );

  const quickLinks = [
    { key: 'students', label: '学生管理', desc: '查询、排序、增删改学生档案', icon: 'users' },
    { key: 'scores', label: '成绩管理', desc: '矩阵批量录入与清空成绩', icon: 'edit' },
    { key: 'stats', label: '统计分析', desc: '指标、分数段、分组统计与排名', icon: 'chart' },
    { key: 'subjects', label: '科目管理', desc: '新增 / 改名 / 调整满分', icon: 'book' },
    { key: 'import-export', label: '导入导出', desc: 'CSV 导入、模板与导出', icon: 'swap' },
    ...(isAdmin(user) ? [{ key: 'users', label: '用户管理', desc: '账号、角色、绑定学生与重置密码', icon: 'shield' }] : []),
  ];

  const classes = stats?.classes || [];
  const groups = stats?.groups || [];

  return (
    <div className="stack-lg">
      <section className="hero-banner">
        <div className="hero-banner-glow hero-banner-glow-a" />
        <div className="hero-banner-glow hero-banner-glow-b" />
        <div className="hero-banner-main">
          <div className="hero-greet">
            {greeting()}，{user.displayName || user.username}
            <span className="hero-role">{ROLE_LABELS[user.role] || user.role}</span>
          </div>
          <h2 className="hero-title">今天也从清晰的数据开始</h2>
          <p className="hero-desc">
            {todayText()} · 当前共 {stats?.studentCount ?? meta.studentCount ?? '—'} 名学生、
            {stats?.subjectCount ?? meta.subjectCount ?? '—'} 门科目
            {stats ? `，平均得分率 ${fmtRate(stats.overall?.averageRate)}` : ''}。
          </p>
          <div className="hero-actions">
            <button type="button" className="btn btn-white" onClick={() => navigate('scores')}>
              <Icon name="edit" size={16} /> 录入成绩
            </button>
            <button type="button" className="btn btn-ghost-light" onClick={() => navigate('students')}>
              <Icon name="users" size={16} /> 学生管理
            </button>
            <button type="button" className="btn btn-ghost-light" onClick={() => navigate('stats')}>
              <Icon name="chart" size={16} /> 统计分析
            </button>
          </div>
        </div>
        <div className="hero-banner-side">
          <div className="hero-avatar">{initials(user.displayName || user.username)}</div>
          <div className="hero-side-info">
            <strong>{user.displayName || user.username}</strong>
            <span>@{user.username}</span>
          </div>
        </div>
      </section>

      {error ? (
        <ErrorBox error={error} onRetry={reload} title="统计数据加载失败" />
      ) : null}

      <section className="stat-grid" aria-label="关键指标">
        {cards.map((card) => (
          <div key={card.label} className="stat-card">
            <div className="stat-card-head">
              <span className={`stat-icon stat-icon-${card.tone}`}>
                <Icon name={card.icon} size={18} />
              </span>
              <span className="stat-label">{card.label}</span>
            </div>
            <div className="stat-value-row">
              <span className="stat-value">{card.value}</span>
              {card.unit ? <span className="stat-unit">{card.unit}</span> : null}
            </div>
            <div className="stat-sub">{card.sub}</div>
          </div>
        ))}
      </section>

      <div className="overview-grid">
        <CorePanel />

        <div className="stack-md">
          <section className="card quick-card">
            <div className="card-head">
              <div className="card-head-title">
                <span className="card-icon">
                  <Icon name="sparkles" size={16} />
                </span>
                <h2 className="card-title">快捷入口</h2>
              </div>
            </div>
            <div className="quick-grid">
              {quickLinks.map((item) => (
                <button key={item.key} type="button" className="quick-link" onClick={() => navigate(item.key)}>
                  <span className="quick-icon">
                    <Icon name={item.icon} size={18} />
                  </span>
                  <span className="quick-text">
                    <strong>{item.label}</strong>
                    <span>{item.desc}</span>
                  </span>
                  <Icon name="chevronRight" size={15} className="quick-arrow" />
                </button>
              ))}
            </div>
          </section>

          <section className="card demo-card">
            <div className="card-head">
              <div className="card-head-title">
                <span className="card-icon">
                  <Icon name="key" size={16} />
                </span>
                <h2 className="card-title">演示账号</h2>
              </div>
              <button type="button" className="link-btn" onClick={() => navigate('guide')}>
                演示指引 <Icon name="chevronRight" size={13} />
              </button>
            </div>
            <div className="demo-list">
              {DEMO_ACCOUNTS.map((account) => (
                <div key={account.username} className="demo-list-row">
                  <Badge tone={account.role === 'admin' ? 'violet' : account.role === 'teacher' ? 'primary' : 'teal'}>
                    {account.label}
                  </Badge>
                  <span className="mono demo-list-creds">
                    {account.username} / {account.password}
                  </span>
                  <span className="demo-list-note">{account.note}</span>
                </div>
              ))}
            </div>
            <p className="demo-tip">
              <Icon name="info" size={14} /> admin 首次登录会被强制修改初始密码；改密后其他管理功能才可用。
            </p>
          </section>
        </div>
      </div>

      <section className="card">
        <div className="card-head">
          <div className="card-head-title">
            <span className="card-icon">
              <Icon name="chart" size={16} />
            </span>
            <div>
              <h2 className="card-title">班级 / 小组得分率速览</h2>
              <p className="card-sub">按当前全部学生统计，详细分组数据见“统计分析”</p>
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('stats')}>
            查看统计分析 <Icon name="chevronRight" size={14} />
          </button>
        </div>
        {loading && !stats ? (
          <LoadingBlock text="正在加载班级与小组统计…" />
        ) : !classes.length && !groups.length ? (
          <EmptyState icon="chart" title="暂无分组数据" desc="先添加学生并录入成绩，这里会展示各班级 / 小组的得分率。" />
        ) : (
          <div className="split-2">
            <div>
              <div className="mini-section-title">
                <Icon name="users" size={14} /> 班级
              </div>
              <div className="bar-list">
                {classes.length ? (
                  classes.map((c) => (
                    <BarRow
                      key={c.className}
                      name={c.className}
                      meta={`${c.studentCount} 人 · 及格率 ${fmtRate(c.passRate)}`}
                      value={c.averageRate}
                      tone="blue"
                    />
                  ))
                ) : (
                  <div className="muted">暂无班级数据</div>
                )}
              </div>
            </div>
            <div>
              <div className="mini-section-title">
                <Icon name="award" size={14} /> 小组
              </div>
              <div className="bar-list">
                {groups.length ? (
                  groups.map((g) => (
                    <BarRow
                      key={g.groupName}
                      name={g.groupName}
                      meta={`${g.studentCount} 人 · 及格率 ${fmtRate(g.passRate)}`}
                      value={g.averageRate}
                      tone="teal"
                    />
                  ))
                ) : (
                  <div className="muted">暂无小组数据</div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
