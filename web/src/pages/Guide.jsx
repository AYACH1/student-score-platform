import { useMemo } from 'react';
import { api, copyText } from '../api.js';
import { useApp } from '../context.js';
import {
  APP_NAME,
  APP_VERSION,
  DEMO_ACCOUNTS,
  ROLE_LABELS,
  canManage,
  fmtBytes,
  initials,
  isAdmin,
} from '../utils.js';
import { Icon, Badge, Spinner, ErrorBox, useLoader, toast } from '../ui.jsx';
import { CoreBadge } from '../core.jsx';

const PERMISSION_ROWS = [
  { feature: '工作台（总览与快捷入口）', admin: true, teacher: true, student: false },
  { feature: '学生管理（查询 / 排序 / 增删改）', admin: true, teacher: true, student: false },
  { feature: '成绩矩阵录入 / 清空 / 批量保存', admin: true, teacher: true, student: false },
  { feature: '统计分析、分组统计与排名', admin: true, teacher: true, student: false },
  { feature: '科目管理（新增 / 改名 / 满分 / 删除）', admin: true, teacher: true, student: false },
  { feature: 'CSV 导入导出（学生 / 成绩 / 模板）', admin: true, teacher: true, student: false },
  { feature: '用户管理（账号 / 角色 / 重置密码）', admin: true, teacher: false, student: false },
  { feature: '我的成绩（仅本人成绩与排名）', admin: false, teacher: false, student: true },
  { feature: '修改本人密码', admin: true, teacher: true, student: true },
];

const CLIENT_FILES = [
  { key: 'android', label: 'Android 安装包（APK）', icon: 'smartphone', platform: 'Android 8.0+' },
  { key: 'windows', label: 'Windows 电脑版（便携 ZIP）', icon: 'monitor', platform: 'Windows 10/11 x64' },
];

function StepCard({ index, step }) {
  return (
    <li className="step-item">
      <span className="step-num">{index + 1}</span>
      <div className="step-body">
        <div className="step-title">{step.title}</div>
        <div className="step-desc">{step.desc}</div>
        {step.action ? (
          <button type="button" className="btn btn-ghost btn-sm step-action" onClick={step.action.onClick}>
            {step.action.label} <Icon name="chevronRight" size={14} />
          </button>
        ) : null}
      </div>
    </li>
  );
}

export default function Guide() {
  const { user, navigate, logout } = useApp();
  const manage = canManage(user);
  const admin = isAdmin(user);

  const serverInfo = useLoader(() => (manage ? api.serverInfo() : Promise.resolve(null)), [user?.id, user?.role]);
  const downloads = useLoader(() => api.downloads(), []);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const info = serverInfo.data;
  const available = downloads.data?.downloads || [];

  const steps = useMemo(() => {
    if (user?.role === 'student') {
      return [
        {
          title: '登录学生账号并查看个人成绩',
          desc: '使用 student / student123 登录后自动进入“我的成绩”，页面只展示本人各科成绩、总分、平均分、得分率与班级 / 年级排名，不显示任何管理菜单。',
          action: { label: '查看我的成绩', onClick: () => navigate('me') },
        },
        {
          title: '核对排名与录入进度',
          desc: '确认“班级排名 / 年级排名”与“成绩录入进度”卡片数据；总分 = 各科之和，平均分 = 总分 / 科目数，名次同分并列。',
        },
        {
          title: '验证权限隔离',
          desc: '学生账号无法访问学生管理、成绩管理、统计分析与用户管理（后端返回 403）；导航中仅保留“我的成绩 / 演示指引 / 设置”。',
        },
        {
          title: '修改密码与查看演示指引',
          desc: '在“设置”中修改本人密码；当前页面记录了角色权限矩阵、客户端下载状态与服务地址。',
          action: { label: '前往设置', onClick: () => navigate('settings') },
        },
        {
          title: '演示多端访问',
          desc: '落地页（/）展示 Android APK 与 Windows 便携包的下载状态；已打包时可下载安装，Android 首次启动配置服务器局域网地址即可复用同一份数据。',
        },
      ];
    }

    const list = [];
    list.push({
      title: '产品落地页与整体架构',
      desc: '打开落地页查看 C11 核心 + Node.js/SQLite + Web/Android/Windows 架构、功能亮点、演示账号与下载状态；点击“进入系统”进入本页所在的 Web 应用。',
    });
    if (admin) {
      list.push({
        title: '管理员首次登录强制改密',
        desc: '使用 admin / admin123 首次登录会被强制跳转改密页（初始密码为 admin123，可设为如 Admin#2026）；改密前其他接口返回 403 PASSWORD_CHANGE_REQUIRED。改密后进入工作台。',
      });
    } else {
      list.push({
        title: '教师账号登录',
        desc: '使用 teacher / teacher123 登录（无需改密），进入工作台；工作台与侧边栏展示 C11 核心状态、调用次数与自测通过数。',
      });
    }
    list.push({
      title: '学生管理：查询、筛选、排序与 CRUD',
      desc: '搜索姓名 / 学号 / 班级 / 小组，按班级、小组合并筛选；按总分、平均分、得分率、学号、姓名、单科成绩排序并切换升序 / 降序（接口传 sort/order/subjectId，由 C 核心返回排序结果）；新增、编辑、删除学生并观察弹窗校验与 409 学号重复提示。',
      action: { label: '打开学生管理', onClick: () => navigate('students') },
    });
    list.push({
      title: '成绩管理：矩阵批量录入与清空',
      desc: '按学生 × 科目矩阵录入成绩；留空表示清空该科成绩；修改后总分 / 平均分 / 排名实时重算；点击“保存修改”调用 POST /api/scores/batch，展示更新 / 清空条数与保存反馈；支持清空单行、清空全部（需二次保存生效）。',
      action: { label: '打开成绩管理', onClick: () => navigate('scores') },
    });
    list.push({
      title: '统计分析：指标、分数段、分组统计与排名',
      desc: '查看学生数、科目数、录入完成率、平均得分率、及格率、优秀率；科目统计表、分数段分布条、班级 / 小组分组统计；排名表支持按总分或单科排序（单科调用 /api/students?sort=subject），并可切换班级 / 小组筛选。',
      action: { label: '打开统计分析', onClick: () => navigate('stats') },
    });
    list.push({
      title: '科目管理：自定义科目',
      desc: '新增科目（默认满分 100，可自定义 0.01 ~ 1000）、改名 / 调整满分（不能低于该科已有最高分）、删除科目（同时移除该科成绩并提示条数）；新增科目后立即出现在成绩矩阵与统计中。',
      action: { label: '打开科目管理', onClick: () => navigate('subjects') },
    });
    list.push({
      title: 'CSV 导入导出（文件 / 粘贴 / 复制兜底）',
      desc: '学生导入与成绩导入均支持选择 CSV 文件或粘贴文本，可一键填入示例；导入结果展示新增 / 更新 / 跳过 / 错误条数与错误明细（行号、科目、原因）；可下载模板、学生 CSV、按班级 / 小组筛选的成绩 CSV；Android WebView 无法保存 blob 时用“复制文本”兜底。',
      action: { label: '打开导入导出', onClick: () => navigate('import-export') },
    });
    if (admin) {
      list.push({
        title: '用户管理：账号、角色与重置密码',
        desc: '新增教师 / 学生账号（学生必须绑定未被占用的学生档案）；停用 / 启用账号（停用后立即失效其会话）；重置密码生成 10 位临时密码并强制下次改密；删除账号；验证“至少保留一个启用的管理员”“不能停用 / 删除当前账号”等约束。',
        action: { label: '打开用户管理', onClick: () => navigate('users') },
      });
    } else {
      list.push({
        title: '学生视角与角色权限',
        desc: '退出后使用 student / student123 登录，仅见“我的成绩 / 演示指引 / 设置”，展示各科成绩、总分、平均分、班级 / 年级排名；用户管理为管理员专属，教师账号访问 /api/users 返回 403。',
      });
    }
    list.push({
      title: 'C11 核心实际参与运行',
      desc: '侧边栏常驻“C11 核心已加载”，工作台 C 核心卡片展示 name / version / compiler / sha256 / 累计调用 / 最近命令与耗时，以及 /api/core/selftest 自测通过数；完成学生 / 成绩 / 统计 / 导入导出操作后点击刷新，可见累计调用次数增长。若核心未就绪，界面显示“C 核心信息加载中”且不阻塞登录、用户与科目管理。',
      action: { label: '查看工作台 C 核心卡片', onClick: () => navigate('overview') },
    });
    list.push({
      title: '多端验收（Android / Windows / Web）',
      desc: '落地页下载区读取 /api/downloads 展示 APK 与 Windows 便携包是否可用；安装包就绪后可直接下载。Android 端首次配置服务器地址（如 http://192.168.x.x:8787），Web / Windows / Android 共用同一后端与 SQLite 数据。',
    });
    return list;
  }, [user, admin, navigate]);

  async function copyTextSafe(text, okMessage) {
    const ok = await copyText(text);
    if (ok) toast.success(okMessage);
    else toast.info('自动复制未成功，请手动选择文本复制');
  }

  async function copyAccount(account) {
    await copyTextSafe(
      `${APP_NAME}演示账号\n角色：${account.label}\n用户名：${account.username}\n密码：${account.password}\n${account.note}`,
      `已复制 ${account.label} 演示账号`
    );
  }

  const localAddresses = Array.isArray(info?.addresses) ? info.addresses : [];

  return (
    <div className="stack-lg">
      <section className="guide-hero">
        <div className="guide-hero-main">
          <span className="guide-hero-icon">
            <Icon name="help" size={22} />
          </span>
          <div>
            <h2>验收演示指引</h2>
            <p>
              按下面的步骤可完整演示登录与强制改密、角色权限、学生管理、成绩录入、统计分析、科目、CSV 导入导出、用户管理、学生视角与 C11
              核心参与运行。演示账号见下方卡片，点击即可复制。
            </p>
          </div>
        </div>
        <div className="guide-hero-meta">
          <Badge tone="violet">v{APP_VERSION}</Badge>
          <Badge tone={user?.role === 'admin' ? 'violet' : user?.role === 'teacher' ? 'primary' : 'teal'}>
            {ROLE_LABELS[user?.role] || user?.role}
          </Badge>
          <CoreBadge compact />
        </div>
      </section>

      <div className="guide-grid">
        <section className="card guide-accounts">
          <div className="card-head">
            <div className="card-head-title">
              <span className="card-icon">
                <Icon name="key" size={16} />
              </span>
              <div>
                <h2 className="card-title">演示账号</h2>
                <p className="card-sub">首次启动自动内置 3 个演示账号与 12 名学生示例数据</p>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() =>
                copyTextSafe(
                  DEMO_ACCOUNTS.map((a) => `${a.label}：${a.username} / ${a.password}（${a.note}）`).join('\n'),
                  '已复制全部演示账号'
                )
              }
            >
              <Icon name="copy" size={14} /> 复制全部
            </button>
          </div>

          <div className="guide-account-list">
            {DEMO_ACCOUNTS.map((account) => (
              <div key={account.username} className="guide-account-row">
                <span className={`guide-account-role role-icon-${account.role}`}>
                  <Icon name={account.role === 'admin' ? 'shield' : account.role === 'teacher' ? 'edit' : 'award'} size={17} />
                </span>
                <div className="guide-account-info">
                  <div className="guide-account-name">
                    {account.label}
                    {user?.username === account.username ? <Badge tone="primary">当前登录</Badge> : null}
                    {account.role === 'admin' ? <Badge tone="warning">首次登录强制改密</Badge> : null}
                  </div>
                  <div className="guide-account-creds mono">
                    {account.username} <span className="muted">/</span> {account.password}
                  </div>
                  <div className="guide-account-note">{account.note}</div>
                </div>
                <button type="button" className="icon-btn" title="复制账号" aria-label={`复制 ${account.label} 账号`} onClick={() => copyAccount(account)}>
                  <Icon name="copy" size={16} />
                </button>
              </div>
            ))}
          </div>

          <div className="inline-notice inline-notice-warn">
            <Icon name="alert" size={15} />
            <span>
              admin 初始密码为 admin123，首次登录必须修改后才能进入系统；演示前请准备一个新密码（如 Admin#2026）。若已修改过密码，请使用修改后的密码登录。
            </span>
          </div>

          <div className="guide-account-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('settings')}>
              <Icon name="lock" size={14} /> 修改当前账号密码
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={logout}>
              <Icon name="logout" size={14} /> 退出登录以切换账号
            </button>
          </div>
        </section>

        <section className="card guide-steps-card">
          <div className="card-head">
            <div className="card-head-title">
              <span className="card-icon">
                <Icon name="sparkles" size={16} />
              </span>
              <div>
                <h2 className="card-title">演示步骤（{user?.role === 'student' ? '学生视角' : admin ? '管理员视角' : '教师视角'}）</h2>
                <p className="card-sub">建议按顺序演示；带按钮的步骤可直接跳转到对应页面</p>
              </div>
            </div>
          </div>
          <ol className="step-list">
            {steps.map((step, index) => (
              <StepCard key={step.title} index={index} step={step} />
            ))}
          </ol>
        </section>
      </div>

      <section className="card">
        <div className="card-head">
          <div className="card-head-title">
            <span className="card-icon">
              <Icon name="shield" size={16} />
            </span>
            <div>
              <h2 className="card-title">角色权限矩阵</h2>
              <p className="card-sub">后端接口同时校验角色（403 FORBIDDEN），前端菜单与操作按角色隐藏，双重保障</p>
            </div>
          </div>
        </div>
        <div className="table-wrap">
          <table className="table permission-table">
            <thead>
              <tr>
                <th>功能 / 权限</th>
                <th className="num">管理员 admin</th>
                <th className="num">教师 teacher</th>
                <th className="num">学生 student</th>
              </tr>
            </thead>
            <tbody>
              {PERMISSION_ROWS.map((row) => (
                <tr key={row.feature}>
                  <td>{row.feature}</td>
                  {['admin', 'teacher', 'student'].map((role) => (
                    <td key={role} className="num">
                      {row[role] ? (
                        <span className="perm-yes">
                          <Icon name="check" size={15} /> 允许
                        </span>
                      ) : (
                        <span className="perm-no">
                          <Icon name="close" size={14} /> 不可用
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="guide-grid">
        <section className="card">
          <div className="card-head">
            <div className="card-head-title">
              <span className="card-icon">
                <Icon name="globe" size={16} />
              </span>
              <div>
                <h2 className="card-title">服务与访问地址</h2>
                <p className="card-sub">Web / Windows / Android 共用同一后端与数据；本机与局域网均可访问</p>
              </div>
            </div>
          </div>

          <div className="info-grid">
            <div className="info-item">
              <span className="info-label">Web 入口</span>
              <span className="info-value mono">{origin}/app/</span>
            </div>
            <div className="info-item">
              <span className="info-label">产品落地页</span>
              <span className="info-value mono">{origin}/</span>
            </div>
            <div className="info-item">
              <span className="info-label">服务版本</span>
              <span className="info-value">
                {info?.name || APP_NAME} v{info?.version || APP_VERSION}
              </span>
            </div>
            <div className="info-item">
              <span className="info-label">监听端口</span>
              <span className="info-value">{info?.port ?? '—'}</span>
            </div>
            <div className="info-item info-item-wide">
              <span className="info-label">数据目录</span>
              <span className="info-value mono break">{info?.dataDir || '由后端 DATA_DIR 配置（默认项目根目录 data/）'}</span>
            </div>
          </div>

          {serverInfo.error && manage ? (
            <ErrorBox error={serverInfo.error} onRetry={serverInfo.reload} title="服务信息加载失败" compact />
          ) : null}

          {localAddresses.length ? (
            <div className="lan-box">
              <div className="lan-title">
                <Icon name="wifi" size={15} /> 局域网地址（Android 客户端配置用）
              </div>
              {localAddresses.map((addr) => (
                <div key={addr.address} className="lan-row">
                  <span className="lan-name">{addr.name}</span>
                  <code className="mono lan-url">{addr.url}</code>
                  <button
                    type="button"
                    className="icon-btn"
                    title="复制地址"
                    aria-label={`复制 ${addr.url}`}
                    onClick={() => copyTextSafe(addr.url, '已复制局域网地址')}
                  >
                    <Icon name="copy" size={15} />
                  </button>
                </div>
              ))}
              <p className="lan-tip">
                <Icon name="smartphone" size={13} /> Android APK 首次启动时填写上述局域网地址（含端口），设备需与电脑处于同一 Wi-Fi / 局域网。
              </p>
            </div>
          ) : (
            <p className="muted guide-muted-note">
              {manage
                ? serverInfo.loading
                  ? '正在获取局域网地址…'
                  : '未检测到局域网地址（可能仅本机回环可用）；Android 设备可通过电脑局域网 IP 访问。'
                : '局域网地址与数据目录仅管理员 / 教师可见。'}
            </p>
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <div className="card-head-title">
              <span className="card-icon">
                <Icon name="download" size={16} />
              </span>
              <div>
                <h2 className="card-title">客户端下载状态</h2>
                <p className="card-sub">实时读取 GET /api/downloads；就绪后可直接从落地页下载</p>
              </div>
            </div>
            <a className="btn btn-ghost btn-sm" href="/" target="_blank" rel="noreferrer">
              <Icon name="globe" size={14} /> 打开落地页
            </a>
          </div>

          <div className="download-status-list">
            {CLIENT_FILES.map((item) => {
              const found = available.find((d) => d.key === item.key);
              return (
                <div key={item.key} className="download-status-row">
                  <span className="download-status-icon">
                    <Icon name={item.icon} size={20} />
                  </span>
                  <div className="download-status-info">
                    <strong>{item.label}</strong>
                    <span>{item.platform}</span>
                  </div>
                  {found ? (
                    <>
                      <Badge tone="success" dot>
                        可用 {fmtBytes(found.size)}
                      </Badge>
                      <a className="btn btn-primary btn-sm" href={found.url} target="_blank" rel="noreferrer">
                        <Icon name="download" size={14} /> 下载
                      </a>
                    </>
                  ) : (
                    <Badge tone="warning" dot>
                      构建中 / 暂未提供
                    </Badge>
                  )}
                </div>
              );
            })}
          </div>

          {downloads.error ? (
            <ErrorBox error={downloads.error} onRetry={downloads.reload} title="下载状态获取失败" compact />
          ) : null}

          <div className="inline-notice inline-notice-info">
            <Icon name="info" size={15} />
            <span>
              {available.length === 2
                ? 'APK 与 Windows 便携包均已就绪，可直接下载安装；Android 端首次启动需配置后端的局域网地址。'
                : '安装包由构建流程生成到 release/ 目录；若状态为“构建中”，请等待打包完成后刷新本页或落地页。'}
            </span>
          </div>

          <div className="guide-core-box">
            <div className="guide-core-head">
              <span className="card-icon">
                <Icon name="cpu" size={16} />
              </span>
              <div>
                <strong>C 核心接口</strong>
                <span>
                  <code className="mono">GET /api/core/info</code> · <code className="mono">GET /api/core/selftest</code>
                </span>
              </div>
            </div>
            <div className="guide-core-status">
              <CoreBadge />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('overview')}>
                查看工作台核心卡片 <Icon name="chevronRight" size={14} />
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
