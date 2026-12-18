import { useMemo, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../context.js';
import {
  STUDENT_SORT_OPTIONS,
  defaultOrderFor,
  fmtRate,
  fmtScore,
  sortStudentsSmart,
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
  useDebounced,
  toast,
} from '../ui.jsx';

const GENDERS = ['', '男', '女', '其他'];

function emptyForm() {
  return { studentNo: '', name: '', gender: '', className: '', groupName: '', notes: '' };
}

function optionsWith(current, list) {
  const values = Array.isArray(list) ? list : [];
  if (current && !values.includes(current)) return [current, ...values];
  return values;
}

export default function Students() {
  const { meta, refreshMeta } = useApp();

  const [searchInput, setSearchInput] = useState('');
  const search = useDebounced(searchInput, 350);
  const [className, setClassName] = useState('');
  const [groupName, setGroupName] = useState('');
  const [sort, setSort] = useState('default');
  const [order, setOrder] = useState('asc');
  const [subjectId, setSubjectId] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  const subjects = meta.subjects || [];
  const effectiveSubjectId = subjectId || (subjects[0] ? String(subjects[0].id) : '');

  const { data, loading, error, reload } = useLoader(
    () =>
      api.students({
        search: search.trim(),
        className,
        groupName,
        sort,
        order,
        subjectId: sort === 'subject' ? effectiveSubjectId : '',
        withScores: true,
      }),
    [search, className, groupName, sort, order, effectiveSubjectId, reloadTick]
  );

  const rows = useMemo(
    () => sortStudentsSmart(Array.isArray(data) ? data : [], sort, order, effectiveSubjectId),
    [data, sort, order, effectiveSubjectId]
  );

  const hasFilter = Boolean(searchInput.trim() || className || groupName);
  const hasSort = sort !== 'default';

  /* ------------------------- 新增 / 编辑 ------------------------- */
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm());
  const [formErrors, setFormErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);

  function openCreate() {
    setEditing(null);
    setForm(emptyForm());
    setFormErrors({});
    setFormError(null);
    setModalOpen(true);
  }

  function openEdit(student) {
    setEditing(student);
    setForm({
      studentNo: student.studentNo || '',
      name: student.name || '',
      gender: student.gender || '',
      className: student.className || '',
      groupName: student.groupName || '',
      notes: student.notes || '',
    });
    setFormErrors({});
    setFormError(null);
    setModalOpen(true);
  }

  function closeModal() {
    if (saving) return;
    setModalOpen(false);
    setEditing(null);
    setFormError(null);
  }

  function patchForm(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFormErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  async function handleSave(e) {
    e?.preventDefault?.();
    if (saving) return;
    const nextErrors = {};
    if (!form.studentNo.trim()) nextErrors.studentNo = '请输入学号';
    else if (form.studentNo.trim().length > 40) nextErrors.studentNo = '学号不能超过 40 个字符';
    if (!form.name.trim()) nextErrors.name = '请输入姓名';
    else if (form.name.trim().length > 60) nextErrors.name = '姓名不能超过 60 个字符';
    if (form.notes.length > 500) nextErrors.notes = '备注不能超过 500 个字符';
    setFormErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;

    const payload = {
      studentNo: form.studentNo.trim(),
      name: form.name.trim(),
      gender: form.gender,
      className: form.className.trim(),
      groupName: form.groupName.trim(),
      notes: form.notes.trim(),
    };
    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        await api.updateStudent(editing.id, payload);
        toast.success(`已保存学生「${payload.name}」的修改`);
      } else {
        await api.createStudent(payload);
        toast.success(`已新增学生「${payload.name}」`);
      }
      setModalOpen(false);
      setEditing(null);
      reload();
      refreshMeta();
    } catch (err) {
      setFormError(err);
      if (err?.status === 409 && /学号/.test(err.message || '')) {
        setFormErrors((prev) => ({ ...prev, studentNo: err.message }));
      }
    } finally {
      setSaving(false);
    }
  }

  /* ------------------------- 删除 ------------------------- */
  const [deleting, setDeleting] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  async function confirmDelete() {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await api.deleteStudent(deleting.id);
      toast.success(`已删除学生「${deleting.name}」`);
      setDeleting(null);
      reload();
      refreshMeta();
    } catch (err) {
      toast.error(err?.message || '删除失败');
    } finally {
      setDeleteBusy(false);
    }
  }

  function resetFilters() {
    setSearchInput('');
    setClassName('');
    setGroupName('');
  }

  function handleSortChange(value) {
    setSort(value);
    if (value !== 'default') setOrder(defaultOrderFor(value));
    if (value === 'subject' && !subjectId && subjects[0]) setSubjectId(String(subjects[0].id));
  }

  function manualRefresh() {
    setReloadTick((t) => t + 1);
    refreshMeta();
  }

  const sortLabel = STUDENT_SORT_OPTIONS.find((o) => o.value === sort)?.label || '';
  const subjectName = subjects.find((s) => String(s.id) === String(effectiveSubjectId))?.name || '';

  return (
    <div className="stack-lg">
      <section className="card toolbar-card">
        <div className="toolbar">
          <div className="search-box">
            <Icon name="search" size={17} />
            <input
              type="search"
              className="search-input"
              placeholder="搜索姓名 / 学号 / 班级 / 小组"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              aria-label="搜索学生"
              maxLength={60}
            />
            {searchInput ? (
              <button type="button" className="search-clear" onClick={() => setSearchInput('')} aria-label="清空搜索">
                <Icon name="close" size={14} />
              </button>
            ) : null}
          </div>

          <div className="filter-group">
            <label className="filter-label" htmlFor="students-class">
              <Icon name="filter" size={14} /> 班级
            </label>
            <select id="students-class" className="select" value={className} onChange={(e) => setClassName(e.target.value)}>
              <option value="">全部班级</option>
              {optionsWith(className, meta.classes).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="filter-group">
            <label className="filter-label" htmlFor="students-group">
              小组
            </label>
            <select id="students-group" className="select" value={groupName} onChange={(e) => setGroupName(e.target.value)}>
              <option value="">全部小组</option>
              {optionsWith(groupName, meta.groups).map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>

          <div className="filter-group">
            <label className="filter-label" htmlFor="students-sort">
              排序
            </label>
            <select id="students-sort" className="select" value={sort} onChange={(e) => handleSortChange(e.target.value)}>
              {STUDENT_SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} disabled={opt.value === 'subject' && !subjects.length}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {sort === 'subject' ? (
            <div className="filter-group">
              <label className="filter-label" htmlFor="students-subject">
                科目
              </label>
              <select
                id="students-subject"
                className="select"
                value={effectiveSubjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                disabled={!subjects.length}
              >
                {subjects.length ? (
                  subjects.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.name}（满分 {s.fullScore}）
                    </option>
                  ))
                ) : (
                  <option value="">暂无科目</option>
                )}
              </select>
            </div>
          ) : null}

          {hasSort ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm order-btn"
              onClick={() => setOrder((o) => (o === 'asc' ? 'desc' : 'asc'))}
              title={order === 'asc' ? '当前升序，点击切换为降序' : '当前降序，点击切换为升序'}
            >
              <Icon name={order === 'asc' ? 'arrowUp' : 'arrowDown'} size={14} />
              {order === 'asc' ? '升序' : '降序'}
            </button>
          ) : null}

          <div className="toolbar-spacer" />

          <button type="button" className="btn btn-ghost btn-icon-text" onClick={manualRefresh} disabled={loading} title="刷新学生列表">
            <Icon name="refresh" size={16} className={loading ? 'is-spinning' : ''} />
            <span className="hide-sm">刷新</span>
          </button>
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Icon name="plus" size={16} /> 新增学生
          </button>
        </div>

        <div className="result-bar">
          <div className="result-info">
            <span className="result-count">
              共 <strong>{rows.length}</strong> 名学生
            </span>
            {loading ? (
              <span className="result-loading">
                <Spinner size={13} /> 正在更新…
              </span>
            ) : null}
            {hasFilter ? (
              <>
                {searchInput.trim() ? <Badge tone="primary">搜索：{searchInput.trim()}</Badge> : null}
                {className ? <Badge tone="teal">班级：{className}</Badge> : null}
                {groupName ? <Badge tone="teal">小组：{groupName}</Badge> : null}
                <button type="button" className="link-btn" onClick={resetFilters}>
                  清除筛选
                </button>
              </>
            ) : null}
            {hasSort ? (
              <span className="sort-note">
                <Icon name="cpu" size={13} /> 排序：{sortLabel}
                {sort === 'subject' && subjectName ? ` · ${subjectName}` : ''} · {order === 'asc' ? '升序' : '降序'}
                {sort === 'subject' ? '（缺成绩排在最后）' : ''}
              </span>
            ) : null}
          </div>
        </div>
      </section>

      {!subjects.length && data ? (
        <div className="inline-notice inline-notice-info">
          <Icon name="info" size={16} />
          <span>
            尚未配置科目，成绩相关列暂不可用。请先前往 <a href="#/subjects" className="link">科目管理</a> 添加科目。
          </span>
        </div>
      ) : null}

      {error && !data ? (
        <ErrorBox error={error} onRetry={reload} title="学生列表加载失败" />
      ) : error && data ? (
        <ErrorBox error={error} onRetry={reload} title="刷新学生列表失败（显示上次数据）" compact />
      ) : null}

      <section className="card table-card">
        {loading && !data ? (
          <LoadingBlock text="正在加载学生列表…" />
        ) : !rows.length ? (
          <EmptyState
            icon="users"
            title={hasFilter ? '没有符合条件的学生' : '还没有学生档案'}
            desc={
              hasFilter
                ? '试试调整搜索关键词或班级 / 小组筛选条件。'
                : '可以手动新增学生，或通过“导入导出”批量导入学生 CSV。'
            }
            action={
              hasFilter ? (
                <button type="button" className="btn btn-ghost" onClick={resetFilters}>
                  清除筛选条件
                </button>
              ) : (
                <div className="empty-actions">
                  <button type="button" className="btn btn-primary" onClick={openCreate}>
                    <Icon name="plus" size={16} /> 新增学生
                  </button>
                  <a className="btn btn-ghost" href="#/import-export">
                    <Icon name="upload" size={16} /> 导入 CSV
                  </a>
                </div>
              )
            }
          />
        ) : (
          <div className={`table-wrap ${loading ? 'is-loading' : ''}`}>
            <table className="table students-table">
              <thead>
                <tr>
                  <th>学号</th>
                  <th>姓名</th>
                  <th>性别</th>
                  <th>班级</th>
                  <th>小组</th>
                  {subjects.map((s) => (
                    <th key={s.id} className="num">
                      <span className="th-subject">
                        {s.name}
                        <span className="th-subject-full">满分 {s.fullScore}</span>
                      </span>
                    </th>
                  ))}
                  <th className="num">总分</th>
                  <th className="num">平均分</th>
                  <th className="num">得分率</th>
                  <th className="col-actions">操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((student) => {
                  const totals = student.totals || {};
                  const subjectScore = sort === 'subject' ? student.scores?.[String(effectiveSubjectId)] : undefined;
                  return (
                    <tr key={student.id}>
                      <td className="mono nowrap">{student.studentNo}</td>
                      <td>
                        <span className="student-name">{student.name}</span>
                      </td>
                      <td className="nowrap">
                        {student.gender ? (
                          <span className={`gender gender-${student.gender === '男' ? 'm' : student.gender === '女' ? 'f' : 'o'}`}>
                            {student.gender}
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="nowrap">{student.className || <span className="muted">未分班</span>}</td>
                      <td className="nowrap">{student.groupName || <span className="muted">未分组</span>}</td>
                      {subjects.map((s) => {
                        const raw = student.scores?.[String(s.id)];
                        const has = raw !== null && raw !== undefined;
                        const rate = has ? (Number(raw) / s.fullScore) * 100 : null;
                        const tone = !has ? 'muted' : rate < 60 ? 'fail' : rate >= 90 ? 'excellent' : '';
                        return (
                          <td key={s.id} className={`num ${tone ? `score-${tone}` : ''} ${sort === 'subject' && String(s.id) === String(effectiveSubjectId) ? 'is-sorted-col' : ''}`}>
                            {has ? fmtScore(raw) : '—'}
                          </td>
                        );
                      })}
                      <td className="num strong">
                        {fmtScore(totals.total)}
                        {totals.missingCount > 0 ? <span className="miss-tag" title={`还有 ${totals.missingCount} 科未录入`}>缺 {totals.missingCount}</span> : null}
                      </td>
                      <td className="num">{fmtScore(totals.average)}</td>
                      <td className="num">{fmtRate(totals.rate)}</td>
                      <td className="col-actions">
                        <div className="row-actions">
                          <button type="button" className="icon-btn" title="编辑学生" aria-label={`编辑 ${student.name}`} onClick={() => openEdit(student)}>
                            <Icon name="edit" size={16} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn icon-btn-danger"
                            title="删除学生"
                            aria-label={`删除 ${student.name}`}
                            onClick={() => setDeleting(student)}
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

      {rows.length ? (
        <p className="table-foot-note">
          <Icon name="info" size={13} /> 共 {rows.length} 条记录
          {subjects.length ? `，${subjects.length} 门科目` : ''}；缺成绩的学生总分仅累计已录入科目，平均分按全部科目数计算。
        </p>
      ) : null}

      {/* 新增 / 编辑弹窗 */}
      <Modal
        open={modalOpen}
        title={editing ? `编辑学生 · ${editing.name}` : '新增学生'}
        subtitle={editing ? '修改学生档案信息，学号不可与其他学生重复' : '填写学生基本信息，学号需唯一'}
        onClose={closeModal}
        size="md"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={closeModal} disabled={saving}>
              取消
            </button>
            <button type="submit" form="student-form" className="btn btn-primary" disabled={saving}>
              {saving ? <Spinner size={15} /> : <Icon name="save" size={15} />}
              {saving ? '正在保存…' : editing ? '保存修改' : '新增学生'}
            </button>
          </>
        }
      >
        <form id="student-form" className="form-grid" onSubmit={handleSave} noValidate>
          {formError ? <div className="form-span"><ErrorBox error={formError} title="保存失败" compact /></div> : null}
          <Field label="学号" required error={formErrors.studentNo} htmlFor="stu-no">
            <input
              id="stu-no"
              className="input"
              type="text"
              value={form.studentNo}
              onChange={(e) => patchForm('studentNo', e.target.value)}
              placeholder="如 2023001"
              maxLength={40}
              autoComplete="off"
              autoFocus
            />
          </Field>
          <Field label="姓名" required error={formErrors.name} htmlFor="stu-name">
            <input
              id="stu-name"
              className="input"
              type="text"
              value={form.name}
              onChange={(e) => patchForm('name', e.target.value)}
              placeholder="请输入学生姓名"
              maxLength={60}
              autoComplete="off"
            />
          </Field>
          <Field label="性别" htmlFor="stu-gender">
            <select id="stu-gender" className="select" value={form.gender} onChange={(e) => patchForm('gender', e.target.value)}>
              {GENDERS.map((g) => (
                <option key={g} value={g}>
                  {g || '未填写'}
                </option>
              ))}
            </select>
          </Field>
          <Field label="班级" htmlFor="stu-class" hint="可直接输入新班级，或从已有班级中选择">
            <input
              id="stu-class"
              className="input"
              type="text"
              list="student-class-options"
              value={form.className}
              onChange={(e) => patchForm('className', e.target.value)}
              placeholder="如 计科2301"
              maxLength={60}
              autoComplete="off"
            />
            <datalist id="student-class-options">
              {optionsWith(form.className, meta.classes).map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Field>
          <Field label="小组" htmlFor="stu-group" hint="用于分组统计，如 1组 / 2组">
            <input
              id="stu-group"
              className="input"
              type="text"
              list="student-group-options"
              value={form.groupName}
              onChange={(e) => patchForm('groupName', e.target.value)}
              placeholder="如 1组"
              maxLength={60}
              autoComplete="off"
            />
            <datalist id="student-group-options">
              {optionsWith(form.groupName, meta.groups).map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </Field>
          <Field label="备注" className="form-span" error={formErrors.notes} htmlFor="stu-notes">
            <textarea
              id="stu-notes"
              className="textarea"
              rows={2}
              value={form.notes}
              onChange={(e) => patchForm('notes', e.target.value)}
              placeholder="选填，如转专业、休学等说明"
              maxLength={500}
            />
          </Field>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除学生"
        danger
        confirmText="确认删除"
        busy={deleteBusy}
        message={deleting ? `确定删除学生「${deleting.name}」（${deleting.studentNo}）吗？` : ''}
        detail="删除后该学生的全部成绩、绑定关系将一并移除且不可恢复；若该学生已绑定登录账号，对应账号将无法查看个人成绩。"
        onConfirm={confirmDelete}
        onCancel={() => {
          if (!deleteBusy) setDeleting(null);
        }}
      />
    </div>
  );
}
