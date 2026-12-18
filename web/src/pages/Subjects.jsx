import { useMemo, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../context.js';
import { fmtScore } from '../utils.js';
import {
  Icon,
  Spinner,
  EmptyState,
  ErrorBox,
  LoadingBlock,
  Modal,
  ConfirmDialog,
  Field,
  useLoader,
  toast,
} from '../ui.jsx';

function emptyForm() {
  return { name: '', fullScore: '100' };
}

export default function Subjects() {
  const { meta, refreshMeta } = useApp();
  const subjects = meta.subjects || [];

  // 各科目已录入成绩数（仅用于提示；接口失败不影响科目管理）
  const { data: students, reload: reloadCounts } = useLoader(
    () => api.students({ withScores: true }),
    []
  );

  const scoreCounts = useMemo(() => {
    const counts = {};
    if (Array.isArray(students)) {
      for (const student of students) {
        for (const [subjectId, value] of Object.entries(student.scores || {})) {
          if (value !== null && value !== undefined) counts[subjectId] = (counts[subjectId] || 0) + 1;
        }
      }
    }
    return counts;
  }, [students]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm());
  const [formErrors, setFormErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);

  const [deleting, setDeleting] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const totalScores = useMemo(() => Object.values(scoreCounts).reduce((a, b) => a + b, 0), [scoreCounts]);

  function openCreate() {
    setEditing(null);
    setForm(emptyForm());
    setFormErrors({});
    setFormError(null);
    setModalOpen(true);
  }

  function openEdit(subject) {
    setEditing(subject);
    setForm({ name: subject.name || '', fullScore: String(subject.fullScore ?? 100) });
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

  function patch(key, value) {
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
    const errors = {};
    const name = form.name.trim();
    const full = Number(form.fullScore);
    if (!name) errors.name = '请输入科目名称';
    else if (name.length > 60) errors.name = '科目名称不能超过 60 个字符';
    if (form.fullScore === '' || !Number.isFinite(full)) errors.fullScore = '请输入数字满分';
    else if (full < 0.01 || full > 1000) errors.fullScore = '满分需在 0.01 ~ 1000 之间';
    setFormErrors(errors);
    if (Object.keys(errors).length) return;

    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        await api.updateSubject(editing.id, { name, fullScore: full });
        toast.success(`已保存科目「${name}」`);
      } else {
        await api.createSubject({ name, fullScore: full });
        toast.success(`已新增科目「${name}」`);
      }
      setModalOpen(false);
      setEditing(null);
      await refreshMeta();
    } catch (err) {
      setFormError(err);
      if (err?.status === 409 && /名称/.test(err.message || '')) {
        setFormErrors((prev) => ({ ...prev, name: err.message }));
      }
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    try {
      const res = await api.deleteSubject(deleting.id);
      const removed = res?.removedScores ?? 0;
      toast.success(removed > 0 ? `已删除科目「${deleting.name}」，同时移除 ${removed} 条成绩` : `已删除科目「${deleting.name}」`);
      setDeleting(null);
      await refreshMeta();
      reloadCounts();
    } catch (err) {
      toast.error(err?.message || '删除科目失败');
    } finally {
      setDeleteBusy(false);
    }
  }

  const deleteCount = deleting ? scoreCounts[String(deleting.id)] ?? 0 : 0;

  return (
    <div className="stack-lg">
      <section className="card toolbar-card">
        <div className="toolbar">
          <div className="result-info">
            <span className="result-count">
              共 <strong>{subjects.length}</strong> 门科目
              {totalScores ? ` · 已录入 ${totalScores} 条成绩` : ''}
            </span>
            <span className="sort-note">
              <Icon name="info" size={13} /> 科目会按创建顺序展示在成绩矩阵与统计中；修改满分不能低于该科已有最高成绩
            </span>
          </div>
          <div className="toolbar-spacer" />
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Icon name="plus" size={16} /> 新增科目
          </button>
        </div>
      </section>

      <section className="card table-card">
        {!subjects.length ? (
          <EmptyState
            icon="book"
            title="还没有科目"
            desc="新增科目后即可在“成绩管理”中录入成绩，并在“统计分析”中查看单科统计。"
            action={
              <button type="button" className="btn btn-primary" onClick={openCreate}>
                <Icon name="plus" size={16} /> 新增第一门科目
              </button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table subjects-table">
              <thead>
                <tr>
                  <th className="num">序号</th>
                  <th>科目名称</th>
                  <th className="num">满分</th>
                  <th className="num">已录入成绩</th>
                  <th>占比</th>
                  <th className="col-actions">操作</th>
                </tr>
              </thead>
              <tbody>
                {subjects.map((subject, index) => {
                  const count = scoreCounts[String(subject.id)];
                  const maxCount = students?.length || 0;
                  const pct = maxCount && count ? Math.min(100, (count / maxCount) * 100) : 0;
                  return (
                    <tr key={subject.id}>
                      <td className="num muted">{index + 1}</td>
                      <td>
                        <span className="subject-name">{subject.name}</span>
                      </td>
                      <td className="num">{fmtScore(subject.fullScore)}</td>
                      <td className="num">
                        {count === undefined ? (
                          <span className="muted">—</span>
                        ) : (
                          <>
                            <strong>{count}</strong>
                            <span className="muted"> / {maxCount} 人</span>
                          </>
                        )}
                      </td>
                      <td>
                        <div className="cell-bar cell-bar-wide">
                          <span className="bar-track bar-track-sm">
                            <span className="bar-fill bar-teal" style={{ width: `${count === undefined ? 0 : pct}%` }} />
                          </span>
                          <span className="cell-bar-value">{count === undefined ? '—' : `${pct.toFixed(0)}%`}</span>
                        </div>
                      </td>
                      <td className="col-actions">
                        <div className="row-actions">
                          <button type="button" className="icon-btn" title="编辑科目" aria-label={`编辑 ${subject.name}`} onClick={() => openEdit(subject)}>
                            <Icon name="edit" size={16} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn icon-btn-danger"
                            title="删除科目"
                            aria-label={`删除 ${subject.name}`}
                            onClick={() => setDeleting(subject)}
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

      <div className="inline-notice inline-notice-info">
        <Icon name="info" size={16} />
        <span>
          科目删除后，该科目下的所有成绩将一并删除且不可恢复；调低满分时，若已有成绩高于新满分会被后端拒绝。需要批量新增科目时，可在
          <a href="#/import-export" className="link"> 导入导出 </a>
          中通过成绩 CSV 的科目列自动创建（默认满分 100）。
        </span>
      </div>

      <Modal
        open={modalOpen}
        title={editing ? `编辑科目 · ${editing.name}` : '新增科目'}
        subtitle={editing ? '可修改科目名称与满分；满分不能低于该科已有最高成绩' : '新增科目默认满分 100，可自定义 0.01 ~ 1000'}
        onClose={closeModal}
        size="sm"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={closeModal} disabled={saving}>
              取消
            </button>
            <button type="submit" form="subject-form" className="btn btn-primary" disabled={saving}>
              {saving ? <Spinner size={15} /> : <Icon name="save" size={15} />}
              {saving ? '正在保存…' : editing ? '保存修改' : '新增科目'}
            </button>
          </>
        }
      >
        <form id="subject-form" className="form-grid form-grid-1" onSubmit={handleSave} noValidate>
          {formError ? (
            <ErrorBox error={formError} title="保存失败" compact />
          ) : null}
          <Field label="科目名称" required error={formErrors.name} htmlFor="sub-name" hint="如 高等数学、数据结构；名称不能重复">
            <input
              id="sub-name"
              className="input"
              type="text"
              value={form.name}
              onChange={(e) => patch('name', e.target.value)}
              placeholder="请输入科目名称"
              maxLength={60}
              autoComplete="off"
              autoFocus
            />
          </Field>
          <Field label="满分" required error={formErrors.fullScore} htmlFor="sub-full" hint="范围 0.01 ~ 1000，可带小数，如 100 / 150 / 120.5">
            <input
              id="sub-full"
              className="input"
              type="number"
              inputMode="decimal"
              min="0.01"
              max="1000"
              step="0.5"
              value={form.fullScore}
              onChange={(e) => patch('fullScore', e.target.value)}
              placeholder="100"
            />
          </Field>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除科目"
        danger
        confirmText="确认删除"
        busy={deleteBusy}
        message={deleting ? `确定删除科目「${deleting.name}」吗？` : ''}
        detail={
          deleteCount > 0
            ? `该科目下已有 ${deleteCount} 条成绩，删除科目会同时移除这些成绩且不可恢复。`
            : '删除后该科目将从成绩矩阵与统计中移除；该科目当前没有已录入成绩。'
        }
        onConfirm={confirmDelete}
        onCancel={() => {
          if (!deleteBusy) setDeleting(null);
        }}
      />
    </div>
  );
}
