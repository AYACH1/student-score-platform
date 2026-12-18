import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, clearToken, getToken, setToken } from './api.js';
import { APP_NAME, ROLE_LABELS, canManage, initials, isAdmin } from './utils.js';
import { AppContext, EMPTY_META } from './context.js';
import { Icon, Toaster, Spinner, toast } from './ui.jsx';
import { CoreBadge } from './core.jsx';
import Login from './pages/Login.jsx';
import ChangePasswordGate from './pages/ChangePassword.jsx';
import Overview from './pages/Overview.jsx';
import Students from './pages/Students.jsx';
import Scores from './pages/Scores.jsx';
import Stats from './pages/Stats.jsx';
import Subjects from './pages/Subjects.jsx';
import ImportExport from './pages/ImportExport.jsx';
import Users from './pages/Users.jsx';
import StudentHome from './pages/StudentHome.jsx';
import Settings from './pages/Settings.jsx';
import Guide from './pages/Guide.jsx';

const ROUTES = [
  {
    key: 'overview',
    label: '工作台',
    icon: 'dashboard',
    roles: ['admin', 'teacher'],
    title: '工作台',
    subtitle: '教学数据总览与常用入口',
    group: 'main',
  },
  {
    key: 'students',
    label: '学生管理',
    icon: 'users',
    roles: ['admin', 'teacher'],
    title: '学生管理',
    subtitle: '学生档案查询、排序与维护',
    group: 'main',
  },
  {
    key: 'scores',
    label: '成绩管理',
    icon: 'edit',
    roles: ['admin', 'teacher'],
    title: '成绩管理',
    subtitle: '按学生 × 科目矩阵批量录入与清空',
    group: 'main',
  },
  {
    key: 'stats',
    label: '统计分析',
    icon: 'chart',
    roles: ['admin', 'teacher'],
    title: '统计分析',
    subtitle: '总览指标、科目统计、分数段、分组统计与排名',
    group: 'main',
  },
  {
    key: 'subjects',
    label: '科目管理',
    icon: 'book',
    roles: ['admin', 'teacher'],
    title: '科目管理',
    subtitle: '自定义科目名称与满分',
    group: 'main',
  },
  {
    key: 'import-export',
    label: '导入导出',
    icon: 'swap',
    roles: ['admin', 'teacher'],
    title: 'CSV 导入导出',
    subtitle: '学生 / 成绩 CSV 导入、模板下载与导出',
    group: 'main',
  },
  {
    key: 'users',
    label: '用户管理',
    icon: 'shield',
    roles: ['admin'],
    title: '用户管理',
    subtitle: '账号、角色、绑定学生与密码重置',
    group: 'system',
  },
  {
    key: 'me',
    label: '我的成绩',
    icon: 'award',
    roles: ['student'],
    title: '我的成绩',
    subtitle: '个人各科成绩、总分与班级 / 年级排名',
    group: 'main',
  },
  {
    key: 'guide',
    label: '演示指引',
    icon: 'help',
    roles: ['admin', 'teacher', 'student'],
    title: '演示指引',
    subtitle: '验收演示步骤、演示账号与权限说明',
    group: 'system',
  },
  {
    key: 'settings',
    label: '设置',
    icon: 'settings',
    roles: ['admin', 'teacher', 'student'],
    title: '设置与关于',
    subtitle: '账号信息、修改密码与系统说明',
    group: 'system',
  },
];

function routesFor(user) {
  if (!user) return [];
  return ROUTES.filter((r) => r.roles.includes(user.role));
}

function defaultRouteFor(user) {
  return user?.role === 'student' ? 'me' : 'overview';
}

function readRoute() {
  const raw = window.location.hash.replace(/^#\/?/, '');
  return raw.split('?')[0].split('&')[0].trim();
}

const PAGE_COMPONENTS = {
  overview: Overview,
  students: Students,
  scores: Scores,
  stats: Stats,
  subjects: Subjects,
  'import-export': ImportExport,
  users: Users,
  me: StudentHome,
  guide: Guide,
  settings: Settings,
};

export default function App() {
  const [boot, setBoot] = useState('booting'); // booting | done
  const [bootError, setBootError] = useState('');
  const [notice, setNotice] = useState('');
  const [user, setUser] = useState(null);
  const [route, setRoute] = useState(readRoute);
  const [meta, setMeta] = useState(EMPTY_META);
  const [drawerOpen, setDrawerOpen] = useState(false);

  /* ---------------- 启动：恢复会话 ---------------- */
  useEffect(() => {
    let alive = true;
    (async () => {
      const token = getToken();
      if (!token) {
        if (alive) setBoot('done');
        return;
      }
      try {
        const data = await api.me();
        if (alive) setUser(data.user);
      } catch (err) {
        if (!alive) return;
        if (err?.status === 401) {
          clearToken();
          setNotice('登录已失效，请重新登录');
        } else {
          setBootError(err?.message || '无法连接服务器，请确认服务已启动后重试');
        }
      } finally {
        if (alive) setBoot('done');
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  /* ---------------- 全局鉴权事件 ---------------- */
  useEffect(() => {
    const onUnauthorized = () => {
      clearToken();
      setUser(null);
      setNotice('登录已失效，请重新登录');
      setDrawerOpen(false);
      setMeta(EMPTY_META);
    };
    const onForcePassword = () => {
      setUser((prev) => (prev ? { ...prev, mustChangePassword: true } : prev));
    };
    window.addEventListener('ssp:unauthorized', onUnauthorized);
    window.addEventListener('ssp:force-password', onForcePassword);
    return () => {
      window.removeEventListener('ssp:unauthorized', onUnauthorized);
      window.removeEventListener('ssp:force-password', onForcePassword);
    };
  }, []);

  /* ---------------- 路由监听 ---------------- */
  useEffect(() => {
    const onHash = () => setRoute(readRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const visibleRoutes = useMemo(() => routesFor(user), [user]);

  const navigate = useCallback(
    (key) => {
      setDrawerOpen(false);
      const target = `#/${key}`;
      if (window.location.hash === target) {
        setRoute(key);
        return;
      }
      window.location.hash = target;
    },
    []
  );

  /* ---------------- 路由守卫：无权限 / 空路由 → 默认页 ---------------- */
  useEffect(() => {
    if (!user || user.mustChangePassword) return;
    const allowed = visibleRoutes.map((r) => r.key);
    const fallback = defaultRouteFor(user);
    if (!allowed.includes(route)) {
      const target = allowed.includes(fallback) ? fallback : allowed[0];
      if (target) {
        window.history.replaceState(null, '', `#/${target}`);
        setRoute(target);
      }
    }
  }, [user, route, visibleRoutes]);

  /* ---------------- 页面标题 & 滚动复位 ---------------- */
  const activeRoute = useMemo(() => {
    const found = visibleRoutes.find((r) => r.key === route);
    if (found) return found;
    const fallbackKey = defaultRouteFor(user);
    return visibleRoutes.find((r) => r.key === fallbackKey) || visibleRoutes[0] || null;
  }, [visibleRoutes, route, user]);

  useEffect(() => {
    if (activeRoute) document.title = `${activeRoute.title} · ${APP_NAME}`;
    else document.title = APP_NAME;
  }, [activeRoute]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [route]);

  /* ---------------- 元数据（班级 / 小组 / 科目） ---------------- */
  const refreshMeta = useCallback(async () => {
    try {
      const data = await api.meta();
      setMeta({ ...EMPTY_META, ...data });
      return data;
    } catch (err) {
      if (err?.status === 401) return null;
      return null;
    }
  }, []);

  useEffect(() => {
    if (canManage(user)) refreshMeta();
    else setMeta(EMPTY_META);
  }, [user, route, refreshMeta]);

  /* ---------------- 登录 / 改密 / 登出 ---------------- */
  const handleLoggedIn = useCallback((data) => {
    setToken(data.token);
    setUser(data.user);
    setNotice('');
    setBootError('');
    setBoot('done');
  }, []);

  const handlePasswordChanged = useCallback((updatedUser) => {
    setUser((prev) => ({ ...prev, ...(updatedUser || {}), mustChangePassword: false }));
  }, []);

  const updateUser = useCallback((patch) => {
    setUser((prev) => (prev ? { ...prev, ...(patch || {}) } : prev));
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      /* 会话可能已失效，忽略 */
    }
    clearToken();
    setUser(null);
    setNotice('');
    setDrawerOpen(false);
    setMeta(EMPTY_META);
    try {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      setRoute('');
    } catch {
      /* ignore */
    }
  }, []);

  const ctx = useMemo(
    () => ({
      user,
      meta,
      refreshMeta,
      navigate,
      route: activeRoute?.key || route,
      onPasswordChanged: handlePasswordChanged,
      updateUser,
      logout: handleLogout,
    }),
    [user, meta, refreshMeta, navigate, activeRoute, route, handlePasswordChanged, updateUser, handleLogout]
  );

  /* ---------------- 渲染 ---------------- */
  if (boot === 'booting') {
    return (
      <div className="boot-screen">
        <div className="boot-card">
          <span className="brand-mark brand-mark-lg">
            <Icon name="award" size={24} />
          </span>
          <div className="boot-title">{APP_NAME}</div>
          <div className="boot-sub">
            <Spinner size={16} /> 正在恢复会话…
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <Login onLoggedIn={handleLoggedIn} notice={notice} bootError={bootError} />
        <Toaster />
      </>
    );
  }

  if (user.mustChangePassword) {
    return (
      <>
        <ChangePasswordGate user={user} onDone={handlePasswordChanged} onLogout={handleLogout} />
        <Toaster />
      </>
    );
  }

  const isStudent = user.role === 'student';
  const mainRoutes = visibleRoutes.filter((r) => r.group === 'main');
  const systemRoutes = visibleRoutes.filter((r) => r.group === 'system');
  const bottomRoutes = isStudent
    ? visibleRoutes
    : mainRoutes.filter((r) => ['overview', 'students', 'scores', 'stats'].includes(r.key));
  const showMore = !isStudent;
  const Page = PAGE_COMPONENTS[activeRoute?.key] || Overview;

  return (
    <AppContext.Provider value={ctx}>
      <div className="app-shell">
        <aside className={`sidebar ${drawerOpen ? 'is-open' : ''}`} aria-label="主导航">
          <div className="sidebar-head">
            <a
              className="sidebar-brand"
              href={`#/${defaultRouteFor(user)}`}
              onClick={(e) => {
                e.preventDefault();
                navigate(defaultRouteFor(user));
              }}
            >
              <span className="brand-mark">
                <Icon name="award" size={18} />
              </span>
              <span className="brand-text">
                <span className="brand-name">{APP_NAME}</span>
                <span className="brand-sub">Score Platform</span>
              </span>
            </a>
            <button type="button" className="icon-btn sidebar-close" onClick={() => setDrawerOpen(false)} aria-label="关闭导航">
              <Icon name="close" size={18} />
            </button>
          </div>

          <nav className="sidebar-nav">
            <div className="nav-group">
              <div className="nav-group-label">{isStudent ? '我的学习' : '教学管理'}</div>
              {mainRoutes.map((item) => (
                <a
                  key={item.key}
                  href={`#/${item.key}`}
                  className={`nav-item ${activeRoute?.key === item.key ? 'is-active' : ''}`}
                  aria-current={activeRoute?.key === item.key ? 'page' : undefined}
                  onClick={() => setDrawerOpen(false)}
                >
                  <Icon name={item.icon} size={18} />
                  <span>{item.label}</span>
                  {item.key === 'students' && meta.studentCount ? (
                    <span className="nav-count">{meta.studentCount}</span>
                  ) : null}
                </a>
              ))}
            </div>
            {systemRoutes.length ? (
              <div className="nav-group">
                <div className="nav-group-label">系统</div>
                {systemRoutes.map((item) => (
                  <a
                    key={item.key}
                    href={`#/${item.key}`}
                    className={`nav-item ${activeRoute?.key === item.key ? 'is-active' : ''}`}
                    aria-current={activeRoute?.key === item.key ? 'page' : undefined}
                    onClick={() => setDrawerOpen(false)}
                  >
                    <Icon name={item.icon} size={18} />
                    <span>{item.label}</span>
                  </a>
                ))}
              </div>
            ) : null}
          </nav>

          <div className="sidebar-foot">
            <div className="sidebar-core">
              <CoreBadge />
            </div>
            <div className="sidebar-user">
              <span className="avatar avatar-sm">{initials(user.displayName || user.username)}</span>
              <span className="sidebar-user-info">
                <strong>{user.displayName || user.username}</strong>
                <span>{ROLE_LABELS[user.role] || user.role}</span>
              </span>
              <button type="button" className="icon-btn sidebar-logout" onClick={handleLogout} title="退出登录" aria-label="退出登录">
                <Icon name="logout" size={17} />
              </button>
            </div>
          </div>
        </aside>

        {drawerOpen ? <div className="sidebar-scrim" onClick={() => setDrawerOpen(false)} aria-hidden="true" /> : null}

        <div className="app-main">
          <header className="topbar">
            <div className="topbar-left">
              <button type="button" className="icon-btn topbar-menu" onClick={() => setDrawerOpen(true)} aria-label="打开导航">
                <Icon name="menu" size={20} />
              </button>
              <div className="topbar-titles">
                <h1>{activeRoute?.title || APP_NAME}</h1>
                <p>{activeRoute?.subtitle || ''}</p>
              </div>
            </div>
            <div className="topbar-right">
              <div className="topbar-core" title="C11 核心状态">
                <CoreBadge compact />
              </div>
              <button
                type="button"
                className="user-chip"
                onClick={() => navigate('settings')}
                title="账号信息与设置"
              >
                <span className="avatar avatar-sm">{initials(user.displayName || user.username)}</span>
                <span className="user-chip-info">
                  <strong>{user.displayName || user.username}</strong>
                  <span>{ROLE_LABELS[user.role] || user.role}</span>
                </span>
              </button>
              <button type="button" className="icon-btn topbar-logout" onClick={handleLogout} title="退出登录" aria-label="退出登录">
                <Icon name="logout" size={18} />
              </button>
            </div>
          </header>

          <main className="page" id="main-content">
            <div className="page-inner" key={activeRoute?.key || 'page'}>
              <Page />
            </div>
          </main>
        </div>

        <nav className="bottom-nav" aria-label="底部导航">
          {bottomRoutes.map((item) => (
            <a
              key={item.key}
              href={`#/${item.key}`}
              className={`bottom-nav-item ${activeRoute?.key === item.key ? 'is-active' : ''}`}
              aria-current={activeRoute?.key === item.key ? 'page' : undefined}
            >
              <Icon name={item.icon} size={20} />
              <span>{item.label}</span>
            </a>
          ))}
          {showMore ? (
            <button type="button" className="bottom-nav-item" onClick={() => setDrawerOpen(true)}>
              <Icon name="more" size={20} />
              <span>更多</span>
            </button>
          ) : null}
        </nav>
      </div>
      <Toaster />
    </AppContext.Provider>
  );
}
