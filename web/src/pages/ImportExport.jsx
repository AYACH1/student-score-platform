import { useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../context.js';
import { fmtBytes, normalizeCsvText } from '../utils.js';
import {
  Icon,
  Spinner,
  Badge,
  ErrorBox,
  Field,
  CopyTextModal,
  toast,
} from '../ui.jsx';

const STUDENT_SAMPLE = `学号,姓名,性别,班级,小组,备注
2023101,林晓,女,计科2301,1组,CSV 演示导入
2023001,张三,男,计科2301,1组,演示更新备注
2023102,,男,计科2301,2组,缺少姓名示例`;

const SCORE_SAMPLE = `学号,姓名,高等数学,大学英语,C语言程序设计
2023001,张三,91,89,96
2023002,李四,78,84,80
2023999,不存在,80,80,80`;

const MAX_FILE_BYTES = 5 * 1024 * 1024;

function countDataLines(text) {
  const clean = normalizeCsvText(text).trim();
  if (!clean) return 0;
  const lines = clean.split('\n').filter((l) => l.trim() !== '');
  return Math.max(0, lines.length - 1);
}

/* ------------------------------ 导入面板 ------------------------------ */
function CsvImportPanel({
  idPrefix,
  kind,
  title,
  icon,
  desc,
  hints,
  sample,
  templateKey,
  templateName,
  onImported,
}) {
  const { navigate, refreshMeta } = useApp();
  const [mode, setMode] = useState('file');
  const [file, setFile] = useState(null);
  const [fileError, setFileError] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [createSubjects, setCreateSubjects] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [templateBusy, setTemplateBusy] = useState('');
  const [copyState, setCopyState] = useState({ open: false, filename: '', text: '' });
  const resultRef = useRef(null);
  const fileInputRef = useRef(null);

  const csvText = mode === 'file' ? file?.text || '' : pasteText;
  const dataLines = useMemo(() => countDataLines(csvText), [csvText]);

  async function readFile(f) {
    setFileError('');
    setError(null);
    if (!f) return;
    if (f.size > MAX_FILE_BYTES) {
      setFileError(`文件过大（${fmtBytes(f.size)}），请控制在 5 MB 以内`);
      return;
    }
    try {
      const text = await f.text();
      if (!text.trim()) {
        setFileError('文件内容为空，请检查后重新选择');
        return;
      }
      setFile({ name: f.name, size: f.size, text });
    } catch {
      setFileError('读取文件失败，请确认文件为 UTF-8 编码的 CSV / 文本文件');
    }
  }

  function onDrop(e) {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer?.files?.[0];
    if (f) readFile(f);
  }

  function switchMode(next) {
    setMode(next);
    setError(null);
    setResult(null);
  }

  async function handleImport() {
    if (importing) return;
    setError(null);
    setResult(null);
    const raw = csvText;
    const clean = normalizeCsvText(raw);
    if (!clean.trim()) {
      setError({ message: mode === 'file' ? '请先选择要导入的 CSV 文件' : '请粘贴要导入的 CSV 文本', status: 0 });
      return;
    }
    const lines = clean.split('\n').filter((l) => l.trim() !== '');
    if (lines.length < 2) {
      setError({ message: 'CSV 至少需要表头和一行数据', status: 0 });
      return;
    }
    if (lines.length > 5001) {
      setError({ message: '一次最多导入 5000 行数据，请拆分文件后重试', status: 0 });
      return;
    }
    setImporting(true);
    try {
      let data;
      if (kind === 'students') {
        data = await api.importStudents(clean);
      } else {
        data = await api.importScores(clean, createSubjects);
      }
      setResult({ ok: true, data });
      toast.success(
        kind === 'students'
          ? `学生导入完成：新增 ${data.inserted ?? 0} 人，更新 ${data.updated ?? 0} 人`
          : `成绩导入完成：保存 ${data.saved ?? 0} 条，跳过 ${data.skipped ?? 0} 条`
      );
      refreshMeta();
      onImported?.();
      setTimeout(() => {
        resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
    } catch (err) {
      setError(err);
      resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } finally {
      setImporting(false);
    }
  }

  async function handleDownloadTemplate() {
    setTemplateBusy('download');
    try {
      const { filename, size } = await api.exportFile(templateKey, {}, templateName);
      toast.success(`已开始下载 ${filename}（${fmtBytes(size)}）`);
    } catch (err) {
      toast.error(err?.message || '模板下载失败');
    } finally {
      setTemplateBusy('');
    }
  }

  async function handleCopyTemplate() {
    setTemplateBusy('copy');
    try {
      const { text, filename } = await api.exportText(templateKey, {});
      setCopyState({ open: true, filename, text });
    } catch (err) {
      toast.error(err?.message || '获取模板失败');
    } finally {
      setTemplateBusy('');
    }
  }

  function fillSample() {
    setPasteText(sample);
    setMode('paste');
    setError(null);
    setResult(null);
  }

  function resetPanel() {
    setFile(null);
    setPasteText('');
    setResult(null);
    setError(null);
    setFileError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  const data = result?.data;
  const errors = data?.errors || [];

  return (
    <section className="card import-panel">
      <div className="card-head">
        <div className="card-head-title">
          <span className="card-icon">
            <Icon name={icon} size={16} />
          </span>
          <div>
            <h2 className="card-title">{title}</h2>
            <p className="card-sub">{desc}</p>
          </div>
        </div>
        <div className="card-head-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={handleDownloadTemplate} disabled={Boolean(templateBusy)}>
            {templateBusy === 'download' ? <Spinner size={14} /> : <Icon name="download" size={14} />}
            下载模板
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={handleCopyTemplate} disabled={Boolean(templateBusy)} title="复制模板 CSV 文本（Android WebView 兜底）">
            {templateBusy === 'copy' ? <Spinner size={14} /> : <Icon name="copy" size={14} />}
            复制模板
          </button>
        </div>
      </div>

      <div className="import-hints">
        {hints.map((h) => (
          <span key={h} className="hint-chip">
            <Icon name="check" size={12} /> {h}
          </span>
        ))}
      </div>

      <div className="import-mode-row">
        <div className="segmented" role="tablist" aria-label="导入方式">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'file'}
            className={`segmented-item ${mode === 'file' ? 'is-active' : ''}`}
            onClick={() => switchMode('file')}
          >
            <Icon name="file" size={15} /> 选择 CSV 文件
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'paste'}
            className={`segmented-item ${mode === 'paste' ? 'is-active' : ''}`}
            onClick={() => switchMode('paste')}
          >
            <Icon name="edit" size={15} /> 粘贴文本
          </button>
        </div>
        <button type="button" className="link-btn" onClick={fillSample}>
          <Icon name="sparkles" size={14} /> 填入示例数据
        </button>
      </div>

      {mode === 'file' ? (
        <div>
          <div
            className={`dropzone ${dragging ? 'is-dragging' : ''} ${file ? 'has-file' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
          >
            <input
              ref={fileInputRef}
              id={`${idPrefix}-file`}
              type="file"
              accept=".csv,text/csv,.txt,text/plain"
              className="visually-hidden"
              onChange={(e) => readFile(e.target.files?.[0])}
            />
            {file ? (
              <div className="file-chip">
                <span className="file-chip-icon">
                  <Icon name="file" size={20} />
                </span>
                <div className="file-chip-info">
                  <strong>{file.name}</strong>
                  <span>
                    {fmtBytes(file.size)} · 预计 {countDataLines(file.text)} 行数据
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setFile(null);
                    setFileError('');
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                >
                  <Icon name="close" size={14} /> 移除
                </button>
                <label htmlFor={`${idPrefix}-file`} className="btn btn-ghost btn-sm file-change-btn">
                  <Icon name="refresh" size={14} /> 更换文件
                </label>
              </div>
            ) : (
              <div className="dropzone-empty">
                <span className="dropzone-icon">
                  <Icon name="upload" size={24} />
                </span>
                <div className="dropzone-title">点击选择 CSV 文件，或将文件拖拽到此处</div>
                <div className="dropzone-sub">支持 .csv / .txt，UTF-8 编码，单个文件不超过 5 MB；Android 端可改用“粘贴文本”</div>
                <label htmlFor={`${idPrefix}-file`} className="btn btn-primary btn-sm">
                  <Icon name="folder" size={14} /> 选择文件
                </label>
              </div>
            )}
          </div>
          {fileError ? (
            <div className="inline-notice inline-notice-danger" role="alert">
              <Icon name="alert" size={15} />
              <span>{fileError}</span>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="paste-area">
          <textarea
            className="textarea csv-textarea"
            rows={9}
            value={pasteText}
            onChange={(e) => {
              setPasteText(e.target.value);
              setError(null);
              setResult(null);
            }}
            placeholder={`在此粘贴 CSV 内容（含表头），例如：\n${sample}`}
            spellCheck={false}
            aria-label="粘贴 CSV 文本"
          />
          <div className="paste-meta">
            <span>
              已粘贴文本：预计 <strong>{dataLines}</strong> 行数据
            </span>
            {pasteText ? (
              <button type="button" className="link-btn" onClick={() => setPasteText('')}>
                清空文本
              </button>
            ) : null}
          </div>
        </div>
      )}

      {kind === 'scores' ? (
        <label className="checkbox-row">
          <input type="checkbox" checked={createSubjects} onChange={(e) => setCreateSubjects(e.target.checked)} />
          <span>
            <strong>自动创建不存在的科目</strong>
            <span className="checkbox-sub">CSV 表头中的科目列若系统中不存在，将自动创建（默认满分 100）</span>
          </span>
        </label>
      ) : null}

      {error ? (
        <div ref={resultRef}>
          <ErrorBox error={error} title="导入失败" compact />
        </div>
      ) : null}

      <div className="import-actions">
        <button type="button" className="btn btn-primary" onClick={handleImport} disabled={importing || !csvText.trim()}>
          {importing ? <Spinner size={15} /> : <Icon name="upload" size={15} />}
          {importing ? '正在导入…' : '开始导入'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={resetPanel} disabled={importing || (!file && !pasteText && !result)}>
          <Icon name="undo" size={15} /> 清空重来
        </button>
        <span className="import-actions-note">
          {kind === 'students'
            ? '学号已存在时更新该学生信息（不覆盖未提供的列）；新学号则新增。'
            : '学号需已存在；成绩需在 0 ~ 满分之间，空单元格不导入。'}
        </span>
      </div>

      {result?.ok && data ? (
        <div className="import-result" ref={resultRef} role="status">
          <div className="import-result-head">
            <span className="import-result-icon is-ok">
              <Icon name="check" size={18} />
            </span>
            <div>
              <div className="import-result-title">{kind === 'students' ? '学生导入完成' : '成绩导入完成'}</div>
              <div className="import-result-sub">
                {kind === 'students' ? '已按学号匹配新增或更新学生档案' : '已写入成绩并重新计算总分 / 平均分'}
              </div>
            </div>
          </div>

          {kind === 'students' ? (
            <div className="result-stats">
              <div className="result-stat is-good">
                <span className="result-stat-label">新增</span>
                <span className="result-stat-value">{data.inserted ?? 0}</span>
              </div>
              <div className="result-stat is-info">
                <span className="result-stat-label">更新</span>
                <span className="result-stat-value">{data.updated ?? 0}</span>
              </div>
              <div className="result-stat">
                <span className="result-stat-label">数据总行数</span>
                <span className="result-stat-value">{data.total ?? 0}</span>
              </div>
              <div className={`result-stat ${data.errorCount ? 'is-bad' : ''}`}>
                <span className="result-stat-label">错误</span>
                <span className="result-stat-value">{data.errorCount ?? errors.length}</span>
              </div>
            </div>
          ) : (
            <>
              <div className="result-stats">
                <div className="result-stat is-good">
                  <span className="result-stat-label">保存</span>
                  <span className="result-stat-value">{data.saved ?? 0}</span>
                </div>
                <div className="result-stat is-info">
                  <span className="result-stat-label">新增成绩</span>
                  <span className="result-stat-value">{data.inserted ?? 0}</span>
                </div>
                <div className="result-stat is-info">
                  <span className="result-stat-label">更新成绩</span>
                  <span className="result-stat-value">{data.updated ?? 0}</span>
                </div>
                <div className={`result-stat ${data.skipped ? 'is-warn' : ''}`}>
                  <span className="result-stat-label">跳过</span>
                  <span className="result-stat-value">{data.skipped ?? 0}</span>
                </div>
                <div className={`result-stat ${data.errorCount ? 'is-bad' : ''}`}>
                  <span className="result-stat-label">错误</span>
                  <span className="result-stat-value">{data.errorCount ?? errors.length}</span>
                </div>
                <div className="result-stat">
                  <span className="result-stat-label">数据总行数</span>
                  <span className="result-stat-value">{data.totalRows ?? 0}</span>
                </div>
              </div>
              {data.createdSubjects?.length ? (
                <div className="import-created">
                  <Icon name="sparkles" size={14} /> 自动创建科目：
                  {data.createdSubjects.map((name) => (
                    <Badge key={name} tone="teal">
                      {name}
                    </Badge>
                  ))}
                </div>
              ) : null}
            </>
          )}

          {errors.length ? (
            <div className="import-errors">
              <div className="import-errors-head">
                <Icon name="alert" size={15} /> 错误明细
                <span className="import-errors-count">
                  共 {data.errorCount ?? errors.length} 条
                  {errors.length < (data.errorCount ?? 0) ? `，仅展示前 ${errors.length} 条` : ''}
                </span>
              </div>
              <div className="table-wrap error-table-wrap">
                <table className="table compact-table error-table">
                  <thead>
                    <tr>
                      <th className="num">行号</th>
                      {kind === 'scores' ? <th>科目</th> : null}
                      <th>错误原因</th>
                    </tr>
                  </thead>
                  <tbody>
                    {errors.slice(0, 100).map((item, i) => (
                      <tr key={`${item.line}-${i}`}>
                        <td className="num">第 {item.line} 行</td>
                        {kind === 'scores' ? <td>{item.subject || <span className="muted">—</span>}</td> : null}
                        <td>{item.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {errors.length > 100 ? <div className="muted import-more-note">仅展示前 100 条错误，请修正后重新导入。</div> : null}
            </div>
          ) : (
            <div className="import-allgood">
              <Icon name="check" size={14} /> 全部数据导入成功，无错误记录。
            </div>
          )}

          {kind === 'students' ? (
            <div className="import-result-links">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('students')}>
                <Icon name="users" size={14} /> 查看学生列表
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('scores')}>
                <Icon name="edit" size={14} /> 去录入成绩
              </button>
            </div>
          ) : (
            <div className="import-result-links">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('scores')}>
                <Icon name="edit" size={14} /> 查看成绩矩阵
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('stats')}>
                <Icon name="chart" size={14} /> 查看统计分析
              </button>
            </div>
          )}
        </div>
      ) : null}

      <CopyTextModal
        open={copyState.open}
        title="复制模板 CSV 文本"
        filename={copyState.filename}
        text={copyState.text}
        onClose={() => setCopyState({ open: false, filename: '', text: '' })}
      />
    </section>
  );
}

/* ------------------------------ 导出面板 ------------------------------ */
function ExportPanel() {
  const { meta, user } = useApp();
  const [exportClass, setExportClass] = useState('');
  const [exportGroup, setExportGroup] = useState('');
  const [busy, setBusy] = useState('');
  const [copyState, setCopyState] = useState({ open: false, title: '', filename: '', text: '' });

  const classes = useMemo(() => {
    const list = Array.isArray(meta.classes) ? meta.classes : [];
    return exportClass && !list.includes(exportClass) ? [exportClass, ...list] : list;
  }, [meta.classes, exportClass]);
  const groups = useMemo(() => {
    const list = Array.isArray(meta.groups) ? meta.groups : [];
    return exportGroup && !list.includes(exportGroup) ? [exportGroup, ...list] : list;
  }, [meta.groups, exportGroup]);

  const filters = { className: exportClass, groupName: exportGroup };

  const rows = [
    {
      key: 'template-students',
      title: '学生导入模板',
      desc: '含表头：学号, 姓名, 性别, 班级, 小组, 备注',
      fileName: 'students-template.csv',
      icon: 'file',
      tag: '模板',
      withFilter: false,
    },
    {
      key: 'template-scores',
      title: '成绩导入模板',
      desc: '含现有学生与全部科目列，填写各科成绩后可直接导入',
      fileName: 'scores-template.csv',
      icon: 'file',
      tag: '模板',
      withFilter: false,
    },
    {
      key: 'students',
      title: '学生数据 CSV',
      desc: '导出全部学生档案（学号、姓名、性别、班级、小组、备注）',
      fileName: 'students.csv',
      icon: 'users',
      tag: '数据',
      withFilter: false,
    },
    {
      key: 'scores',
      title: '成绩数据 CSV',
      desc: '导出各科成绩、总分、平均分、得分率与排名；可按班级 / 小组筛选',
      fileName: 'scores.csv',
      icon: 'chart',
      tag: '数据',
      withFilter: true,
    },
  ];

  async function handleDownload(row) {
    setBusy(`download:${row.key}`);
    try {
      const { filename, size } = await api.exportFile(row.key, row.withFilter ? filters : {}, row.fileName);
      toast.success(`已开始下载 ${filename}（${fmtBytes(size)}）`);
      toast.info('若当前环境未弹出下载（如 Android WebView），请使用“复制文本”兜底', 4200);
    } catch (err) {
      toast.error(err?.message || '导出失败');
    } finally {
      setBusy('');
    }
  }

  async function handleCopy(row) {
    setBusy(`copy:${row.key}`);
    try {
      const { text, filename } = await api.exportText(row.key, row.withFilter ? filters : {});
      setCopyState({ open: true, title: `复制 CSV 文本 · ${row.title}`, filename, text });
    } catch (err) {
      toast.error(err?.message || '获取 CSV 文本失败');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="stack-md">
      <section className="card">
        <div className="card-head">
          <div className="card-head-title">
            <span className="card-icon">
              <Icon name="download" size={16} />
            </span>
            <div>
              <h2 className="card-title">导出成绩筛选</h2>
              <p className="card-sub">仅对“成绩数据 CSV”生效；不选则导出全部学生的成绩与排名</p>
            </div>
          </div>
        </div>
        <div className="toolbar export-filter-bar">
          <div className="filter-group">
            <label className="filter-label" htmlFor="export-class">
              <Icon name="filter" size={14} /> 班级
            </label>
            <select id="export-class" className="select" value={exportClass} onChange={(e) => setExportClass(e.target.value)}>
              <option value="">全部班级</option>
              {classes.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div className="filter-group">
            <label className="filter-label" htmlFor="export-group">
              小组
            </label>
            <select id="export-group" className="select" value={exportGroup} onChange={(e) => setExportGroup(e.target.value)}>
              <option value="">全部小组</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>
          {(exportClass || exportGroup) && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setExportClass('');
                setExportGroup('');
              }}
            >
              清除筛选
            </button>
          )}
          <div className="toolbar-spacer" />
          <span className="core-inline-note">
            <Icon name="cpu" size={14} /> 成绩导出由 C11 核心生成
          </span>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div className="card-head-title">
            <span className="card-icon">
              <Icon name="swap" size={16} />
            </span>
            <div>
              <h2 className="card-title">模板与数据导出</h2>
              <p className="card-sub">
                下载使用带登录凭证的请求（fetch + blob）；Android WebView 如无法保存文件，可使用“复制文本”后手动保存为 .csv
              </p>
            </div>
          </div>
        </div>

        <div className="export-list">
          {rows.map((row) => (
            <div key={row.key} className="export-row">
              <span className="export-icon">
                <Icon name={row.icon} size={18} />
              </span>
              <div className="export-info">
                <div className="export-title">
                  {row.title}
                  <Badge tone={row.tag === '模板' ? 'neutral' : 'primary'}>{row.tag}</Badge>
                  {row.withFilter && (exportClass || exportGroup) ? (
                    <Badge tone="teal">
                      当前筛选：{exportClass || '全部班级'}
                      {exportGroup ? ` · ${exportGroup}` : ''}
                    </Badge>
                  ) : null}
                </div>
                <div className="export-desc">{row.desc}</div>
              </div>
              <div className="export-actions">
                <button type="button" className="btn btn-primary btn-sm" onClick={() => handleDownload(row)} disabled={Boolean(busy)}>
                  {busy === `download:${row.key}` ? <Spinner size={14} /> : <Icon name="download" size={14} />}
                  {busy === `download:${row.key}` ? '下载中…' : '下载 CSV'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => handleCopy(row)}
                  disabled={Boolean(busy)}
                  title="获取 CSV 文本并复制，适用于无法直接下载文件的环境"
                >
                  {busy === `copy:${row.key}` ? <Spinner size={14} /> : <Icon name="copy" size={14} />}
                  复制文本
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="inline-notice inline-notice-info export-tip">
          <Icon name="smartphone" size={16} />
          <span>
            <strong>Android / 移动端提示：</strong>WebView 可能无法直接保存 blob 下载文件。请点击“复制文本”，在弹窗中复制 CSV 内容后粘贴到备忘录或聊天窗口，保存为
            <code>.csv</code> 文件即可使用；如已通过原生壳保存文件，可直接使用“下载 CSV”。
          </span>
        </div>
        {user?.role === 'admin' ? (
          <div className="export-backup">
            <div className="export-backup-text">
              <Icon name="database" size={16} />
              <div>
                <strong>数据库备份（管理员）</strong>
                <span>下载当前 SQLite 数据库快照（.db），可用于迁移或归档；也可在“设置”页完成备份。</span>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={Boolean(busy)}
              onClick={async () => {
                setBusy('backup');
                try {
                  const { filename, size } = await api.exportFile('backup', {}, 'grades-backup.db');
                  toast.success(`已开始下载数据库备份 ${filename}（${fmtBytes(size)}）`);
                } catch (err) {
                  toast.error(err?.message || '备份下载失败');
                } finally {
                  setBusy('');
                }
              }}
            >
              {busy === 'backup' ? <Spinner size={14} /> : <Icon name="download" size={14} />}
              下载备份
            </button>
          </div>
        ) : null}
      </section>

      <CopyTextModal
        open={copyState.open}
        title={copyState.title}
        filename={copyState.filename}
        text={copyState.text}
        onClose={() => setCopyState({ open: false, title: '', filename: '', text: '' })}
      />
    </div>
  );
}

/* ------------------------------ 页面主体 ------------------------------ */
export default function ImportExport() {
  const [tab, setTab] = useState('import-students');
  const [refreshTick, setRefreshTick] = useState(0);

  const tabs = [
    { key: 'import-students', label: '学生导入', icon: 'users' },
    { key: 'import-scores', label: '成绩导入', icon: 'edit' },
    { key: 'export', label: '模板与导出', icon: 'download' },
  ];

  return (
    <div className="stack-lg">
      <div className="tabs" role="tablist" aria-label="导入导出功能">
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            className={`tab ${tab === item.key ? 'is-active' : ''}`}
            onClick={() => setTab(item.key)}
          >
            <Icon name={item.icon} size={16} />
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'import-students' ? (
        <CsvImportPanel
          key="students"
          idPrefix="import-students"
          kind="students"
          title="导入学生 CSV"
          icon="users"
          desc="通过文件或粘贴文本批量新增 / 更新学生档案；按学号匹配，已存在的学号会更新对应字段"
          hints={[
            '表头必须包含：学号、姓名',
            '可选列：性别、班级、小组、备注',
            '支持英文表头：studentNo / name / gender / class / group / notes',
            '重复学号会更新已有学生；错误行跳过并在结果中列出',
          ]}
          sample={STUDENT_SAMPLE}
          templateKey="template-students"
          templateName="students-template.csv"
          onImported={() => setRefreshTick((t) => t + 1)}
        />
      ) : null}

      {tab === 'import-scores' ? (
        <CsvImportPanel
          key="scores"
          idPrefix="import-scores"
          kind="scores"
          title="导入成绩 CSV"
          icon="edit"
          desc="表头中的科目列会自动匹配已有科目；学号需已存在，成绩需在 0 ~ 满分之间"
          hints={[
            '表头必须包含：学号',
            '其余非忽略列均视为科目列（如 高等数学、大学英语）',
            '学号不存在 / 成绩越界 / 非数字会跳过并列出错误',
            '可自动创建不存在的科目（默认满分 100）',
          ]}
          sample={SCORE_SAMPLE}
          templateKey="template-scores"
          templateName="scores-template.csv"
          onImported={() => setRefreshTick((t) => t + 1)}
        />
      ) : null}

      {tab === 'export' ? <ExportPanel key={`export-${refreshTick}`} /> : null}
    </div>
  );
}
