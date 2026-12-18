import { useMemo, useState } from 'react';
import { api, copyText } from '../api.js';
import { useApp } from '../context.js';
import {
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  fmtDateTime,
  initials,
} from '../utils.js';
import {
  Icon,
  Spinner,
  Badge,
  EmptyState,
  ErrorBox,
  LoadingBlock,
  Modal,
  ConfirmDialog,
  Field,
  useLoader,
  toast,
} from '../ui.jsx';

const ROLE_TONE = { admin: 'violet', teacher: 'primary', student: 'teal' };
const ROLE_ICON = { admin: 'shield', teacher: 'edit', student: 'award' };
const ROLE_ORDER = ['admin', 'teacher', 'student'];

function emptyForm() {
  return { username: '', password: '', displayName: '', role: 'teacher', studentId: '' };
}

export default function Users() {
  const { user: currentUser, updateUser } = useApp();
  const { data: users, loading, error, reload } = useLoader(() => api.users(), []);
  const studentsState = useLoader(() => api.students({ withScores: false }), []);

  const [searchInput, setSearchInput] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [busy, setBusy] = useState('');

  /* ------------------------- 新增 / 编辑 ------------------------- */
  const [modal, setModal] = useState({ open: false, mode: 'create', target: null });
  const [form, setForm] = useState(emptyForm());
  const [formErrors, setFormErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);

  /* ------------------------- 确认 / 重置结果 ------------------------- */
  const [deleting, setDeleting] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [resetTarget, setResetTarget] = useState(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetResult, setResetResult] = useState(null);
  const [copied, setCopied] = useState(false);

  const list = Array.isArray(users) ? users : [];
  const students = Array.isArray(studentsState.data) ? studentsState.data : [];

  const counts = useMemo(() => {
    const c = { admin: 0, teacher: 0, student: 0 };
    for (const u of list) if (c[u.role] !== undefined) c[u.role] += 1;
    return c;
  }, [list]);

  const filtered = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    return list.filter((u) => {
      if (roleFilter && u.role !== roleFilter) return false;
      if (!q) return true;
      const hay = `${u.username} ${u.displayName} ${u.boundStudentNo || ''} ${u.boundStudentName || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [list, searchInput, roleFilter]);

  const enabledCount = list.filter((u) => u.active).length;
  const disabledCount = list.length - enabledCount;

  function openCreate() {
    setModal({ open: true, mode: 'create', target: null });
    setForm(emptyForm());
    setFormErrors({});
    setFormError(null);
  }

  function openEdit(u) {
    setModal({ open: true, mode: 'edit', target: u });
    setForm({
      username: u.username,
      password: '',
      displayName: u.displayName || '',
      role: u.role,
      studentId: u.studentId ? String(u.studentId) : '',
    });
    setFormErrors({});
    setFormError(null);
  }

  function closeModal() {
    if (saving) return;
    setModal({ open: false, mode: 'create', target: null });
    setFormError(null);
  }

  function patch(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFormErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    if (key === 'role') {
      setFormErrors((prev) => {
        const next = { ...prev };
        delete next.studentId;
        return next;
      });
    }
  }

  async function handleSave(e) {
    e?.preventDefault?.();
    if (saving) return;
    const errors = {};
    const isCreate = modal.mode === 'create';
    const editingSelf = !isCreate && modal.target?.id === currentUser.id;
    const displayName = form.displayName.trim();
    const username = form.username.trim();

    if (isCreate) {
      if (!username) errors.username = '请输入用户名';
      else if (username.length < 3 || username.length > 32) errors.username = '用户名需为 3–32 个字符';
      else if (/\s/.test(username)) errors.username = '用户名不能包含空格';
      if (!form.password) errors.password = '请输入初始密码';
      else if (form.password.length < 6) errors.password = '初始密码至少 6 位';
      else if (form.password.length > 128) errors.password = '密码过长';
    }
    if (!displayName) errors.displayName = '请输入姓名';
    else if (displayName.length > 60) errors.displayName = '姓名不能超过 60 个字符';
    if (form.role === 'student' && !form.studentId) errors.studentId = '学生账号必须绑定学生档案';
    setFormErrors(errors);
    if (Object.keys(errors).length) return;

    setSaving(true);
    setFormError(null);
    try {
      if (isCreate) {
        const payload = {
          username,
          password: form.password,
          role: form.role,
          displayName,
        };
        if (form.role === 'student') payload.studentId = Number(form.studentId);
        const created = await api.createUser(payload);
        toast.success(`已创建${ROLE_LABELS[created.role] || ''}账号「${created.username}」，首次登录须修改初始密码`);
      } else {
        const target = modal.target;
        const payload = {
          displayName,
          role: editingSelf ? target.role : form.role,
        };
        if (payload.role === 'student') payload.studentId = Number(form.studentId);
        const updated = await api.updateUser(target.id, payload);
        if (editingSelf) {
          updateUser({ displayName: updated.displayName || displayName });
        }
        toast.success(`已保存账号「${target.username}」的修改`);
      }
      setModal({ open: false, mode: 'create', target: null });
      reload();
      studentsState.reload();
    } catch (err) {
      setFormError(err);
      if (err?.status === 409 && /用户名/.test(err.message || '')) {
        setFormErrors((prev) => ({ ...prev, username: err.message }));
      }
      if (err?.status === 409 && /绑定/.test(err.message || '')) {
        setFormErrors((prev) => ({ ...prev, studentId: err.message }));
      }
    } finally {
      setSaving(false);
    }
  }

  /* ------------------------- 启停 / 重置 / 删除 ------------------------- */
  async function toggleActive(u) {
    if (busy) return;
    if (u.id === currentUser.id) {
      toast.error('不能停用当前登录的账号');
      return;
    }
    setBusy(`toggle:${u.id}`);
    try {
      await api.updateUser(u.id, { active: !u.active });
      toast.success(u.active ? `已停用账号「${u.username}」，其登录会话已失效` : `已启用账号「${u.username}」`);
      reload();
    } catch (err) {
      toast.error(err?.message || '操作失败');
    } finally {
      setBusy('');
    }
  }

  async function confirmReset() {
    if (!resetTarget || resetBusy) return;
    setResetBusy(true);
    try {
      const data = await api.resetPassword(resetTarget.id);
      setResetTarget(null);
      setResetResult({ ...data, displayName: resetTarget.displayName });
      setCopied(false);
      toast.success(`已重置「${resetTarget.username}」的密码`);
      reload();
    } catch (err) {
      toast.error(err?.message || '重置密码失败');
    } finally {
      setResetBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await api.deleteUser(deleting.id);
      toast.success(`已删除账号「${deleting.username}」`);
      setDeleting(null);
      reload();
    } catch (err) {
      toast.error(err?.message || '删除账号失败');
    } finally {
      setDeleteBusy(false);
    }
  }

  async function copyResetCreds() {
    if (!resetResult) return;
    const text = `学生成绩管理系统账号\n用户名：${resetResult.username}\n临时密码：${resetResult.temporaryPassword}\n首次登录后需修改密码`;
    const ok = await copyText(text);
    if (ok) {
      setCopied(true);
      toast.success('已复制账号与临时密码');
    } else {
      toast.info('自动复制未成功，请长按 / 手动选择文本复制');
    }
  }

  const editingSelf = modal.mode === 'edit' && modal.target?.id === currentUser.id;
  const boundElsewhere = (studentId) =>
    list.find((u) => u.studentId === studentId && u.id !== modal.target?.id) || null;

  return (
    <div className="stack-lg">
      {/* 角色说明 */}
      <section className="role-cards" aria-label="角色说明">
        {ROLE_ORDER.map((role) => {
          const info = ROLE_DESCRIPTIONS[role];
          return (
            <div key={role} className={`role-card role-card-${role}`}>
              <div className="role-card-head">
                <span className={`role-card-icon role-icon-${role}`}>
                  <Icon name={ROLE_ICON[role]} size={18} />
                </span>
                <div className="role-card-title">
                  <strong>{info.title}</strong>
                  <span>
                    {counts[role]} 个账号
                  </span>
                </div>
                <Badge tone={ROLE_TONE[role]}>{role}</Badge>
              </div>
              <p className="role-card-desc">{info.desc}</p>
              <ul className="role-card-list">
                {info.items.map((item) => (
                  <li key={item}>
                    <Icon name="check" size={13} /> {item}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </section>

      <section className="card toolbar-card">
        <div className="toolbar">
          <div className="search-box">
            <Icon name="search" size={17} />
            <input
              type="search"
              className="search-input"
              placeholder="搜索用户名 / 姓名 / 绑定学生"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              aria-label="搜索用户"
              maxLength={60}
            />
            {searchInput ? (
              <button type="button" className="search-clear" onClick={() => setSearchInput('')} aria-label="清空搜索">
                <Icon name="close" size={14} />
              </button>
            ) : null}
          </div>

          <div className="filter-group">
            <label className="filter-label" htmlFor="users-role">
              <Icon name="filter" size={14} /> 角色
            </label>
            <select id="users-role" className="select" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
              <option value="">全部角色</option>
              <option value="admin">管理员</option>
              <option value="teacher">教师</option>
              <option value="student">学生</option>
            </select>
          </div>

          <div className="toolbar-spacer" />

          <button type="button" className="btn btn-ghost btn-icon-text" onClick={reload} disabled={loading} title="刷新用户列表">
            <Icon name="refresh" size={16} className={loading ? 'is-spinning' : ''} />
            <span className="hide-sm">刷新</span>
          </button>
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Icon name="plus" size={16} /> 新增用户
          </button>
        </div>
        <div className="result-bar">
          <div className="result-info">
            <span className="result-count">
              共 <strong>{filtered.length}</strong> 个账号
              {filtered.length !== list.length ? `（全部 ${list.length} 个）` : ''} · 启用 {enabledCount} · 停用 {disabledCount}
            </span>
            {loading ? (
              <span className="result-loading">
                <Spinner size={13} /> 正在更新…
              </span>
            ) : null}
            <span className="sort-note">
              <Icon name="info" size={13} /> 重置密码会生成 10 位临时密码并强制下次改密；停用账号会立即使其会话失效
            </span>
          </div>
        </div>
      </section>

      {error && !users ? (
        <ErrorBox error={error} onRetry={reload} title="用户列表加载失败" />
      ) : error && users ? (
        <ErrorBox error={error} onRetry={reload} title="刷新用户列表失败（显示上次数据）" compact />
      ) : null}

      <section className="card table-card">
        {loading && !users ? (
          <LoadingBlock text="正在加载用户列表…" />
        ) : !filtered.length ? (
          <EmptyState
            icon="shield"
            title={list.length ? '没有符合条件的账号' : '暂无用户账号'}
            desc={
              list.length
                ? '试试调整搜索关键词或角色筛选。'
                : '点击“新增用户”创建教师或学生账号；初始密码由管理员设置，首次登录须修改。'
            }
            action={
              list.length ? (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setSearchInput('');
                    setRoleFilter('');
                  }}
                >
                  清除筛选
                </button>
              ) : (
                <button type="button" className="btn btn-primary" onClick={openCreate}>
                  <Icon name="plus" size={16} /> 新增用户
                </button>
              )
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table users-table">
              <thead>
                <tr>
                  <th>用户</th>
                  <th>角色</th>
                  <th>状态</th>
                  <th>绑定学生</th>
                  <th>最近登录</th>
                  <th className="col-actions">操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((u) => {
                  const isSelf = u.id === currentUser.id;
                  const roleInfo = ROLE_DESCRIPTIONS[u.role] || {};
                  return (
                    <tr key={u.id} className={!u.active ? 'row-disabled' : ''}>
                      <td>
                        <div className="user-cell">
                          <span className={`avatar avatar-sm ${!u.active ? 'avatar-muted' : ''}`}>
                            {initials(u.displayName || u.username)}
                          </span>
                          <div className="user-cell-info">
                            <div className="user-cell-name">
                              {u.displayName || u.username}
                              {isSelf ? <Badge tone="primary">当前账号</Badge> : null}
                            </div>
                            <div className="user-cell-sub mono">@{u.username}</div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <Badge tone={ROLE_TONE[u.role] || 'neutral'}>{ROLE_LABELS[u.role] || u.role}</Badge>
                        <div className="cell-sub">{roleInfo.title || ''}</div>
                      </td>
                      <td>
                        {u.active ? (
                          <Badge tone="success" dot>
                            启用
                          </Badge>
                        ) : (
                          <Badge tone="neutral" dot>
                            已停用
                          </Badge>
                        )}
                      </td>
                      <td>
                        {u.boundStudentNo ? (
                          <div className="bound-student">
                            <span className="mono">{u.boundStudentNo}</span>
                            <span>{u.boundStudentName}</span>
                          </div>
                        ) : u.role === 'student' ? (
                          <Badge tone="warning">未绑定学生</Badge>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="nowrap muted">{u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : '从未登录'}</td>
                      <td className="col-actions">
                        <div className="row-actions">
                          <button type="button" className="icon-btn" title="编辑账号" aria-label={`编辑 ${u.username}`} onClick={() => openEdit(u)}>
                            <Icon name="edit" size={16} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            title={isSelf ? '请使用“设置”页修改当前账号密码' : '重置密码（生成临时密码）'}
                            aria-label={`重置 ${u.username} 的密码`}
                            onClick={() => setResetTarget(u)}
                            disabled={isSelf || Boolean(busy) || resetBusy}
                          >
                            <Icon name="key" size={16} />
                          </button>
                          <button
                            type="button"
                            className={`icon-btn ${u.active ? 'icon-btn-warn' : 'icon-btn-ok'}`}
                            title={isSelf ? '不能停用当前登录账号' : u.active ? '停用账号（立即失效其会话）' : '启用账号'}
                            aria-label={u.active ? `停用 ${u.username}` : `启用 ${u.username}`}
                            onClick={() => toggleActive(u)}
                            disabled={isSelf || Boolean(busy)}
                          >
                            {busy === `toggle:${u.id}` ? <Spinner size={15} /> : <Icon name={u.active ? 'lock' : 'check'} size={16} />}
                          </button>
                          <button
                            type="button"
                            className="icon-btn icon-btn-danger"
                            title={isSelf ? '不能删除当前登录账号' : '删除账号'}
                            aria-label={`删除 ${u.username}`}
                            onClick={() => setDeleting(u)}
                            disabled={isSelf || Boolean(busy)}
                          >
                            <Icon name="trash" size={16} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="table-foot-note">
        <Icon name="info" size={13} /> 权限说明：管理员可管理用户与全部教学数据；教师可管理学生 / 成绩 / 科目 / 导入导出，但不可管理用户；学生仅可查看本人成绩。
        系统至少保留一个启用的管理员账号，且不能停用 / 删除当前登录账号。
      </p>

      {/* 新增 / 编辑用户 */}
      <Modal
        open={modal.open}
        title={modal.mode === 'create' ? '新增用户' : `编辑账号 · ${modal.target?.username || ''}`}
        subtitle={
          modal.mode === 'create'
            ? '新账号首次登录时必须修改初始密码；学生账号必须绑定一名学生档案'
            : editingSelf
              ? '可以修改本人姓名；当前登录账号的角色不可变更'
              : '可修改姓名、角色与绑定学生；用户名不可修改'
        }
        onClose={closeModal}
        size="md"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={closeModal} disabled={saving}>
              取消
            </button>
            <button type="submit" form="user-form" className="btn btn-primary" disabled={saving}>
              {saving ? <Spinner size={15} /> : <Icon name="save" size={15} />}
              {saving ? '正在保存…' : modal.mode === 'create' ? '创建账号' : '保存修改'}
            </button>
          </>
        }
      >
        <form id="user-form" className="form-grid" onSubmit={handleSave} noValidate>
          {formError ? (
            <div className="form-span">
              <ErrorBox error={formError} title="保存失败" compact />
            </div>
          ) : null}

          {modal.mode === 'create' ? (
            <>
              <Field label="用户名" required error={formErrors.username} htmlFor="user-username" hint="3–32 个字符，不能包含空格；创建后不可修改">
                <input
                  id="user-username"
                  className="input"
                  type="text"
                  value={form.username}
                  onChange={(e) => patch('username', e.target.value)}
                  placeholder="如 teacher2"
                  maxLength={32}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  autoFocus
                />
              </Field>
              <Field label="初始密码" required error={formErrors.password} htmlFor="user-password" hint="至少 6 位；用户首次登录会被强制修改">
                <input
                  id="user-password"
                  className="input"
                  type="text"
                  value={form.password}
                  onChange={(e) => patch('password', e.target.value)}
                  placeholder="如 temp12345"
                  maxLength={128}
                  autoComplete="off"
                  spellCheck={false}
                />
              </Field>
            </>
          ) : (
            <Field label="用户名" htmlFor="user-username-ro" hint="用户名创建后不可修改">
              <input id="user-username-ro" className="input" type="text" value={form.username} readOnly disabled />
            </Field>
          )}

          <Field label="姓名" required error={formErrors.displayName} htmlFor="user-display" hint="显示在顶部栏与登录后的界面中">
            <input
              id="user-display"
              className="input"
              type="text"
              value={form.displayName}
              onChange={(e) => patch('displayName', e.target.value)}
              placeholder="如 李老师"
              maxLength={60}
              autoComplete="off"
              autoFocus={modal.mode === 'edit'}
            />
          </Field>

          <Field
            label="角色"
            required
            error={formErrors.role}
            htmlFor="user-role"
            hint={editingSelf ? '不能修改当前登录账号的角色' : '角色决定可访问的菜单与操作权限'}
          >
            <select id="user-role" className="select" value={form.role} onChange={(e) => patch('role', e.target.value)} disabled={editingSelf}>
              <option value="admin">管理员（admin）</option>
              <option value="teacher">教师（teacher）</option>
              <option value="student">学生（student）</option>
            </select>
          </Field>

          {form.role === 'student' ? (
            <Field
              label="绑定学生"
              required
              className="form-span"
              error={formErrors.studentId}
              htmlFor="user-student"
              hint="每个学生档案只能绑定一个学生账号；绑定后该账号仅能查看此学生的成绩与排名"
            >
              {studentsState.error && !studentsState.data ? (
                <div className="inline-error-row">
                  <ErrorBox error={studentsState.error} title="学生列表加载失败" compact onRetry={studentsState.reload} />
                </div>
              ) : (
                <select
                  id="user-student"
                  className="select"
                  value={form.studentId}
                  onChange={(e) => patch('studentId', e.target.value)}
                  disabled={studentsState.loading && !studentsState.data}
                >
                  <option value="">{studentsState.loading && !studentsState.data ? '正在加载学生列表…' : '请选择要绑定的学生'}</option>
                  {students.map((s) => {
                    const other = boundElsewhere(s.id);
                    return (
                      <option key={s.id} value={String(s.id)} disabled={Boolean(other)}>
                        {s.studentNo} · {s.name}
                        {s.className ? `（${s.className}${s.groupName ? ` / ${s.groupName}` : ''}）` : ''}
                        {other ? ` — 已绑定 ${other.username}` : ''}
                      </option>
                    );
                  })}
                </select>
              )}
            </Field>
          ) : null}

          {modal.mode === 'create' ? (
            <div className="form-span inline-notice inline-notice-info form-notice">
              <Icon name="info" size={15} />
              <span>创建后请将用户名与初始密码告知使用者；首次登录时系统会要求修改初始密码。</span>
            </div>
          ) : null}
        </form>
      </Modal>

      {/* 重置密码确认 */}
      <ConfirmDialog
        open={Boolean(resetTarget)}
        title="重置密码"
        confirmText="生成临时密码"
        busy={resetBusy}
        message={resetTarget ? `确定重置账号「${resetTarget.username}」的密码吗？` : ''}
        detail="系统将生成 10 位随机临时密码并立即让该用户所有已登录会话失效；用户下次登录时必须修改密码。"
        onConfirm={confirmReset}
        onCancel={() => {
          if (!resetBusy) setResetTarget(null);
        }}
      />

      {/* 重置结果 */}
      <Modal
        open={Boolean(resetResult)}
        title="临时密码已生成"
        subtitle="请立即复制并告知用户；关闭后无法再次查看该临时密码"
        onClose={() => setResetResult(null)}
        size="md"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setResetResult(null)}>
              关闭
            </button>
            <button type="button" className="btn btn-primary" onClick={copyResetCreds}>
              <Icon name={copied ? 'check' : 'copy'} size={15} />
              {copied ? '已复制' : '复制账号与临时密码'}
            </button>
          </>
        }
      >
        {resetResult ? (
          <div className="reset-result">
            <div className="reset-result-head">
              <span className="reset-result-icon">
                <Icon name="key" size={20} />
              </span>
              <div>
                <strong>{resetResult.displayName || resetResult.username}</strong>
                <span>
                  @{resetResult.username} · 密码已重置，所有旧会话已失效
                </span>
              </div>
            </div>
            <div className="cred-grid">
              <div className="cred-item">
                <span className="cred-label">用户名</span>
                <code className="cred-value mono">{resetResult.username}</code>
              </div>
              <div className="cred-item">
                <span className="cred-label">临时密码</span>
                <code className="cred-value cred-password mono">{resetResult.temporaryPassword}</code>
              </div>
            </div>
            <div className="inline-notice inline-notice-warn">
              <Icon name="alert" size={15} />
              <span>临时密码仅本次显示。用户使用临时密码登录后，系统会强制其设置新密码。</span>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* 删除确认 */}
      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除账号"
        danger
        confirmText="确认删除"
        busy={deleteBusy}
        message={deleting ? `确定删除账号「${deleting.username}」（${deleting.displayName || ''}）吗？` : ''}
        detail="删除后该账号无法登录，相关会话立即失效；绑定的学生档案与成绩数据不会被删除。若为最后一个启用的管理员，后端会拒绝删除。"
        onConfirm={confirmDelete}
        onCancel={() => {
          if (!deleteBusy) setDeleting(null);
        }}
      />
    </div>
  );
}
