import { useMemo, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../context.js';
import { computeTotals, fmtScore, rankByValue, validateScore } from '../utils.js';
import {
  Icon,
  Spinner,
  Badge,
  EmptyState,
  ErrorBox,
  LoadingBlock,
  ConfirmDialog,
  useLoader,
  useDebounced,
  toast,
} from '../ui.jsx';

function cellKey(studentId, subjectId) {
  return `${studentId}:${subjectId}`;
}

function applyBatch(students, items) {
  if (!Array.isArray(students)) return students;
  const updates = items.map((item) => ({ studentId: item.studentId, subjectId: String(item.subjectId), score: item.score }));
  return students.map((student) => {
    const mine = updates.filter((u) => u.studentId === student.id);
    if (!mine.length) return student;
    const scores = { ...(student.scores || {}) };
    let changed = false;
    for (const item of mine) {
      if (item.score === null) {
        if (scores[item.subjectId] !== undefined) {
          delete scores[item.subjectId];
          changed = true;
        }
      } else if (scores[item.subjectId] !== item.score) {
        scores[item.subjectId] = item.score;
        changed = true;
      }
    }
    return changed ? { ...student, scores } : student;
  });
}

export default function Scores() {
  const { meta, refreshMeta, navigate } = useApp();
  const subjects = meta.subjects || [];

  const [searchInput, setSearchInput] = useState('');
  const search = useDebounced(searchInput, 350);
  const [className, setClassName] = useState('');
  const [groupName, setGroupName] = useState('');

  const { data, loading, error, reload, setData } = useLoader(
    () =>
      api.students({
        search: search.trim(),
        className,
        groupName,
        withScores: true,
      }),
    [search, className, groupName]
  );

  const [edits, setEdits] = useState({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [lastSaved, setLastSaved] = useState(null);
  const [clearAllOpen, setClearAllOpen] = useState(false);

  const rows = useMemo(() => {
    const list = Array.isArray(data) ? data : [];
    if (!subjects.length) {
      return list.map((student) => ({ student, cells: {}, totals: student.totals || computeTotals([], {}), rank: null }));
    }
    const computed = list.map((student) => {
      const scoreMap = {};
      const cells = {};
      for (const subject of subjects) {
        const key = cellKey(student.id, subject.id);
        const original = student.scores?.[String(subject.id)];
        const originalRaw = original === null || original === undefined ? '' : String(original);
        const raw = edits[key] !== undefined ? edits[key] : originalRaw;
        const dirty = edits[key] !== undefined && edits[key] !== originalRaw;
        const validation = validateScore(raw, subject.fullScore);
        cells[subject.id] = { raw, originalRaw, dirty, validation };
        if (raw !== '' && validation.ok && validation.value !== null) scoreMap[String(subject.id)] = validation.value;
      }
      return { student, cells, totals: computeTotals(subjects, scoreMap) };
    });
    // rankByValue 以行对象的 id/studentNo 作为键与并列排序依据；computed 行是 { student, cells, totals }，
    // 这里显式投影出 id/studentNo，避免排名永远为 null（页面排名列显示“—”）。
    const rankMap = rankByValue(
      computed.map((row) => ({ id: row.student.id, studentNo: row.student.studentNo, totals: row.totals })),
      (r) => r.totals.total
    );
    return computed.map((row) => ({
      ...row,
      rank: row.totals.enteredCount > 0 ? rankMap.get(row.student.id) ?? null : null,
    }));
  }, [data, subjects, edits]);

  const dirtyItems = useMemo(() => {
    const items = [];
    for (const row of rows) {
      for (const subject of subjects) {
        const cell = row.cells[subject.id];
        if (!cell || !cell.dirty) continue;
        items.push({
          studentId: row.student.id,
          subjectId: subject.id,
          raw: cell.raw,
          validation: cell.validation,
          valid: cell.validation.ok,
          studentName: row.student.name,
          subjectName: subject.name,
        });
      }
    }
    return items;
  }, [rows, subjects]);

  const dirtyCount = dirtyItems.length;
  const invalidCount = dirtyItems.filter((i) => !i.valid).length;
  const hasFilter = Boolean(searchInput.trim() || className || groupName);

  function setCell(student, subject, raw) {
    setLastSaved(null);
    setSaveError(null);
    setEdits((prev) => ({ ...prev, [cellKey(student.id, subject.id)]: raw }));
  }

  function undoEdits() {
    setEdits({});
    setSaveError(null);
    toast.info('已撤销全部未保存的修改');
  }

  function markRowClear(student) {
    setEdits((prev) => {
      const next = { ...prev };
      for (const subject of subjects) next[cellKey(student.id, subject.id)] = '';
      return next;
    });
    setLastSaved(null);
    setSaveError(null);
    toast.info(`已标记清空「${student.name}」的全部成绩，请点击“保存修改”生效`);
  }

  function markAllClear() {
    setEdits((prev) => {
      const next = { ...prev };
      for (const row of rows) {
        for (const subject of subjects) next[cellKey(row.student.id, subject.id)] = '';
      }
      return next;
    });
    setClearAllOpen(false);
    setLastSaved(null);
    setSaveError(null);
    toast.info(`已标记清空当前 ${rows.length} 名学生的全部成绩，请点击“保存修改”生效`);
  }

  async function handleSave() {
    if (saving || !dirtyCount) return;
    if (invalidCount) {
      const msg = `有 ${invalidCount} 项成绩输入不合法，请先修正标红的单元格`;
      setSaveError({ message: msg, status: 0, code: 'VALIDATION' });
      toast.error(msg);
      return;
    }
    const items = dirtyItems.map((item) => ({
      studentId: item.studentId,
      subjectId: item.subjectId,
      score: item.validation.value,
    }));
    setSaving(true);
    setSaveError(null);
    try {
      const res = await api.batchScores(items);
      const updated = res?.updated ?? 0;
      const deleted = res?.deleted ?? 0;
      setEdits({});
      setLastSaved({ updated, deleted, at: Date.now() });
      setData((prev) => applyBatch(prev, items));
      toast.success(`保存成功：更新 ${updated} 条，清空 ${deleted} 条`);
      reload();
      refreshMeta();
    } catch (err) {
      setSaveError(err);
      toast.error(err?.message || '成绩保存失败');
    } finally {
      setSaving(false);
    }
  }

  function resetFilters() {
    setSearchInput('');
    setClassName('');
    setGroupName('');
  }

  const allClasses = Array.isArray(meta.classes) ? meta.classes : [];
  const allGroups = Array.isArray(meta.groups) ? meta.groups : [];
  const classOptions = className && !allClasses.includes(className) ? [className, ...allClasses] : allClasses;
  const groupOptions = groupName && !allGroups.includes(groupName) ? [groupName, ...allGroups] : allGroups;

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
            <label className="filter-label" htmlFor="scores-class">
              <Icon name="filter" size={14} /> 班级
            </label>
            <select id="scores-class" className="select" value={className} onChange={(e) => setClassName(e.target.value)}>
              <option value="">全部班级</option>
              {classOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="filter-group">
            <label className="filter-label" htmlFor="scores-group">
              小组
            </label>
            <select id="scores-group" className="select" value={groupName} onChange={(e) => setGroupName(e.target.value)}>
              <option value="">全部小组</option>
              {groupOptions.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>

          <div className="toolbar-spacer" />

          <button type="button" className="btn btn-ghost btn-icon-text" onClick={reload} disabled={loading} title="刷新成绩数据">
            <Icon name="refresh" size={16} className={loading ? 'is-spinning' : ''} />
            <span className="hide-sm">刷新</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon-text danger-text"
            onClick={() => setClearAllOpen(true)}
            disabled={!rows.length || !subjects.length || saving}
            title="标记清空当前筛选范围内全部学生的成绩（需点击保存生效）"
          >
            <Icon name="trash" size={16} />
            <span className="hide-sm">清空全部</span>
          </button>
        </div>

        <div className="result-bar">
          <div className="result-info">
            <span className="result-count">
              共 <strong>{rows.length}</strong> 名学生 · <strong>{subjects.length}</strong> 门科目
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
            <span className="sort-note">
              <Icon name="info" size={13} /> 总分 / 平均分 / 排名随编辑实时重算，点击“保存修改”后写入数据库
            </span>
          </div>
        </div>
      </section>

      {lastSaved ? (
        <div className="inline-notice inline-notice-success" role="status">
          <Icon name="check" size={16} />
          <span>
            保存成功：更新 <strong>{lastSaved.updated}</strong> 条成绩，清空 <strong>{lastSaved.deleted}</strong> 条
            {lastSaved.updated + lastSaved.deleted === 0 ? '（数据与服务器一致）' : ''}。
          </span>
          <button type="button" className="notice-close" onClick={() => setLastSaved(null)} aria-label="关闭提示">
            <Icon name="close" size={14} />
          </button>
        </div>
      ) : null}

      {error && !data ? (
        <ErrorBox error={error} onRetry={reload} title="成绩数据加载失败" />
      ) : error && data ? (
        <ErrorBox error={error} onRetry={reload} title="刷新成绩数据失败（显示上次数据）" compact />
      ) : null}

      {!subjects.length && data ? (
        <div className="inline-notice inline-notice-info">
          <Icon name="info" size={16} />
          <span>
            尚未配置科目，无法录入成绩。请先前往{' '}
            <button type="button" className="link-btn" onClick={() => navigate('subjects')}>
              科目管理
            </button>{' '}
            添加科目。
          </span>
        </div>
      ) : null}

      <section className="card table-card">
        {loading && !data ? (
          <LoadingBlock text="正在加载成绩矩阵…" />
        ) : !rows.length ? (
          <EmptyState
            icon="edit"
            title={hasFilter ? '当前筛选下没有学生' : '还没有可录入成绩的学生'}
            desc={
              hasFilter
                ? '请调整搜索关键词或班级 / 小组筛选条件。'
                : '请先在“学生管理”中新增学生，或通过“导入导出”批量导入学生后再录入成绩。'
            }
            action={
              hasFilter ? (
                <button type="button" className="btn btn-ghost" onClick={resetFilters}>
                  清除筛选
                </button>
              ) : (
                <button type="button" className="btn btn-primary" onClick={() => navigate('students')}>
                  <Icon name="users" size={16} /> 前往学生管理
                </button>
              )
            }
          />
        ) : (
          <div className="table-wrap matrix-wrap">
            <table className="table scores-table">
              <thead>
                <tr>
                  <th className="sticky-col col-no">学号</th>
                  <th className="sticky-col col-name">姓名</th>
                  {subjects.map((subject) => (
                    <th key={subject.id} className="matrix-subject">
                      <span className="th-subject">
                        {subject.name}
                        <span className="th-subject-full">满分 {subject.fullScore}</span>
                      </span>
                    </th>
                  ))}
                  <th className="num">总分</th>
                  <th className="num">平均分</th>
                  <th className="num">排名</th>
                  <th className="col-actions">操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const { student, cells, totals, rank } = row;
                  return (
                    <tr key={student.id}>
                      <td className="sticky-col col-no mono nowrap">{student.studentNo}</td>
                      <td className="sticky-col col-name">
                        <span className="student-name">{student.name}</span>
                        {student.groupName ? <span className="cell-sub">{student.groupName}</span> : null}
                      </td>
                      {subjects.map((subject) => {
                        const cell = cells[subject.id] || { raw: '', dirty: false, validation: { ok: true } };
                        const invalid = !cell.validation.ok;
                        return (
                          <td key={subject.id} className={`matrix-cell ${cell.dirty ? 'is-dirty' : ''} ${invalid ? 'is-invalid' : ''}`}>
                            <input
                              className={`score-input ${cell.dirty ? 'is-dirty' : ''} ${invalid ? 'is-invalid' : ''}`}
                              type="text"
                              inputMode="decimal"
                              value={cell.raw}
                              onChange={(e) => setCell(student, subject, e.target.value)}
                              placeholder="—"
                              maxLength={7}
                              aria-label={`${student.name} ${subject.name} 成绩`}
                              aria-invalid={invalid || undefined}
                              title={
                                invalid
                                  ? cell.validation.message
                                  : `满分 ${subject.fullScore}；留空保存表示清空该科成绩`
                              }
                            />
                            {invalid ? <span className="cell-error">{cell.validation.message}</span> : null}
                          </td>
                        );
                      })}
                      <td className="num strong nowrap">
                        {totals.enteredCount > 0 ? fmtScore(totals.total) : '—'}
                        {totals.missingCount > 0 && totals.enteredCount > 0 ? (
                          <span className="miss-tag" title={`还有 ${totals.missingCount} 科未录入`}>
                            缺 {totals.missingCount}
                          </span>
                        ) : null}
                      </td>
                      <td className="num nowrap">{totals.enteredCount > 0 ? fmtScore(totals.average) : '—'}</td>
                      <td className="num nowrap">
                        {rank ? (
                          <span className={`rank-chip ${rank === 1 ? 'is-first' : ''}`}>#{rank}</span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="col-actions">
                        <button
                          type="button"
                          className="icon-btn icon-btn-danger"
                          title="清空该学生全部成绩（需保存）"
                          aria-label={`清空 ${student.name} 的全部成绩`}
                          onClick={() => markRowClear(student)}
                          disabled={saving}
                        >
                          <Icon name="undo" size={16} />
                        </button>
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
          <Icon name="info" size={13} /> 输入 0 ~ 满分之间的数字；留空并按“保存修改”表示清空该科成绩。排名为当前筛选范围内按总分（竞争排名）计算，缺考 /
          未录入科目按 0 分计入总分。
        </p>
      ) : null}

      {/* 未保存修改提示条 */}
      {dirtyCount > 0 ? (
        <div className="save-bar" role="status">
          <div className="save-bar-info">
            <span className="save-dot" />
            <span>
              有 <strong>{dirtyCount}</strong> 项修改未保存
              {invalidCount ? <span className="save-bar-error">，其中 {invalidCount} 项输入不合法</span> : null}
            </span>
            {saveError ? <span className="save-bar-error"> · {saveError.message}</span> : null}
          </div>
          <div className="save-bar-actions">
            <button type="button" className="btn btn-ghost" onClick={undoEdits} disabled={saving}>
              撤销修改
            </button>
            <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
              {saving ? <Spinner size={15} /> : <Icon name="save" size={15} />}
              {saving ? '正在保存…' : '保存修改'}
            </button>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={clearAllOpen}
        title="清空全部成绩"
        danger
        confirmText="标记清空"
        message={`确定将当前筛选范围内的 ${rows.length} 名学生、${subjects.length} 门科目成绩全部标记为空吗？`}
        detail="点击“标记清空”后不会立即删除数据，需要再点击底部“保存修改”才会写入数据库并真正清空。"
        onConfirm={markAllClear}
        onCancel={() => setClearAllOpen(false)}
      />
    </div>
  );
}
