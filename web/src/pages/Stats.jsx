import { useMemo, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../context.js';
import {
  compareStudentNo,
  fmtRate,
  fmtScore,
  rankByValue,
  sortStudentsSmart,
} from '../utils.js';
import {
  Icon,
  Spinner,
  Badge,
  EmptyState,
  ErrorBox,
  LoadingBlock,
  useLoader,
  toast,
} from '../ui.jsx';

const DIST_TONES = ['red', 'orange', 'amber', 'blue', 'green'];

function gradeOf(rate, thresholds) {
  if (rate === null || rate === undefined || Number.isNaN(Number(rate))) return null;
  const pass = thresholds?.pass ?? 60;
  const excellent = thresholds?.excellent ?? 90;
  if (rate >= excellent) return { label: '优秀', tone: 'success' };
  if (rate >= pass) return { label: '及格', tone: 'primary' };
  return { label: '待提升', tone: 'danger' };
}

function RankChip({ rank }) {
  if (rank === null || rank === undefined) return <span className="muted">—</span>;
  const cls = rank === 1 ? 'rank-1' : rank === 2 ? 'rank-2' : rank === 3 ? 'rank-3' : '';
  return <span className={`rank-chip ${cls}`}>#{rank}</span>;
}

function GroupTable({ rows, nameKey, title, icon }) {
  if (!rows.length) {
    return (
      <div className="group-panel">
        <div className="mini-section-title">
          <Icon name={icon} size={14} /> {title}
        </div>
        <EmptyState icon={icon} title={`暂无${title}`} desc="添加学生并录入成绩后即可查看分组统计。" />
      </div>
    );
  }
  return (
    <div className="group-panel">
      <div className="mini-section-title">
        <Icon name={icon} size={14} /> {title}
        <span className="mini-section-count">{rows.length} 个分组</span>
      </div>
      <div className="table-wrap">
        <table className="table compact-table group-table">
          <thead>
            <tr>
              <th>名称</th>
              <th className="num">人数</th>
              <th className="num">成绩数</th>
              <th>平均得分率</th>
              <th className="num">及格率</th>
              <th className="num">优秀率</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const name = row[nameKey] || '—';
              const pct = row.averageRate === null || row.averageRate === undefined ? 0 : Math.max(0, Math.min(100, Number(row.averageRate)));
              return (
                <tr key={name}>
                  <td className="strong nowrap">{name}</td>
                  <td className="num">{row.studentCount}</td>
                  <td className="num">{row.scoreCount}</td>
                  <td>
                    <div className="cell-bar">
                      <span className="cell-bar-value">{fmtRate(row.averageRate)}</span>
                      <span className="bar-track bar-track-sm">
                        <span className="bar-fill bar-blue" style={{ width: `${pct}%` }} />
                      </span>
                    </div>
                  </td>
                  <td className="num">{fmtRate(row.passRate)}</td>
                  <td className="num">{fmtRate(row.excellentRate)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function Stats() {
  const { meta, refreshMeta } = useApp();
  const [className, setClassName] = useState('');
  const [groupName, setGroupName] = useState('');
  const [rankValue, setRankValue] = useState('total');
  const [order, setOrder] = useState('desc');

  const { data: stats, loading, error, reload: reloadStats } = useLoader(
    () => api.stats({ className, groupName }),
    [className, groupName]
  );

  const rankSubjects = stats?.subjects?.length ? stats.subjects : meta.subjects || [];
  const rankSubject = useMemo(
    () => rankSubjects.find((s) => rankValue === `subject:${s.id}`) || null,
    [rankSubjects, rankValue]
  );
  const rankMode = rankSubject ? 'subject' : 'total';

  const subjectRank = useLoader(
    () =>
      rankMode === 'subject' && rankSubject
        ? api.students({
            className,
            groupName,
            sort: 'subject',
            order,
            subjectId: String(rankSubject.id),
            withScores: true,
          })
        : Promise.resolve([]),
    [rankMode, rankSubject?.id, className, groupName, order]
  );

  const thresholds = stats?.thresholds || { pass: 60, excellent: 90 };

  const cards = useMemo(
    () => [
      {
        label: '学生数',
        value: stats ? stats.studentCount : '—',
        unit: stats ? '人' : '',
        sub: stats ? `${stats.classes.length} 个班级 · ${stats.groups.length} 个小组` : '加载中…',
        icon: 'users',
        tone: 'blue',
      },
      {
        label: '科目数',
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
        sub: `得分率 ≥ ${thresholds.pass}%`,
        icon: 'award',
        tone: 'green',
      },
      {
        label: '优秀率',
        value: stats ? fmtRate(stats.overall?.excellentRate) : '—',
        sub: `得分率 ≥ ${thresholds.excellent}%`,
        icon: 'sparkles',
        tone: 'amber',
      },
    ],
    [stats, thresholds]
  );

  /* ------------------------- 排名数据 ------------------------- */
  const ranking = useMemo(() => {
    if (rankMode === 'subject' && rankSubject) {
      const raw = Array.isArray(subjectRank.data) ? subjectRank.data : [];
      const list = sortStudentsSmart(raw, 'subject', order, String(rankSubject.id));
      const rankMap = rankByValue(list, (r) => {
        const v = r.scores?.[String(rankSubject.id)];
        return v === null || v === undefined ? null : Number(v);
      });
      return {
        mode: 'subject',
        rows: list.map((row) => ({
          ...row,
          displayRank: rankMap.get(row.id) ?? null,
          subjectScore: row.scores?.[String(rankSubject.id)] ?? null,
        })),
      };
    }
    const base = Array.isArray(stats?.ranking) ? stats.ranking : [];
    const descRank = rankByValue(base, (r) => r.totals?.total ?? 0);
    const rows = base.map((row) => ({ ...row, displayRank: row.rank ?? descRank.get(row.id) ?? null }));
    if (order === 'asc') {
      rows.sort(
        (a, b) =>
          (a.totals?.total ?? 0) - (b.totals?.total ?? 0) || compareStudentNo(a.studentNo, b.studentNo)
      );
    }
    return { mode: 'total', rows };
  }, [rankMode, rankSubject, subjectRank.data, order, stats]);

  /* ------------------------- 分数段 ------------------------- */
  const distribution = useMemo(() => {
    const labels = stats?.distribution?.labels || ['不及格 (<60%)', '及格 (60–69%)', '中等 (70–79%)', '良好 (80–89%)', '优秀 (90–100%)'];
    const counts = stats?.distribution?.counts || [];
    const total = stats?.distribution?.total ?? counts.reduce((a, b) => a + (b || 0), 0);
    const max = Math.max(1, ...counts.map((c) => Number(c) || 0));
    return {
      total,
      items: labels.map((label, i) => ({
        label,
        count: Number(counts[i] ?? 0),
        pct: total ? ((counts[i] ?? 0) / total) * 100 : 0,
        width: total ? Math.max(2, ((counts[i] ?? 0) / max) * 100) : 0,
        tone: DIST_TONES[i % DIST_TONES.length],
      })),
    };
  }, [stats]);

  const allClasses = Array.isArray(meta.classes) ? meta.classes : [];
  const allGroups = Array.isArray(meta.groups) ? meta.groups : [];
  const classOptions = className && !allClasses.includes(className) ? [className, ...allClasses] : allClasses;
  const groupOptions = groupName && !allGroups.includes(groupName) ? [groupName, ...allGroups] : allGroups;
  const hasFilter = Boolean(className || groupName);

  function refreshAll() {
    reloadStats();
    if (rankMode === 'subject') subjectRank.reload();
    refreshMeta();
  }

  function resetFilters() {
    setClassName('');
    setGroupName('');
  }

  const rankingLoading = rankMode === 'subject' && subjectRank.loading && !subjectRank.data;
  const rankingError = rankMode === 'subject' ? subjectRank.error : null;

  return (
    <div className="stack-lg">
      <section className="card toolbar-card">
        <div className="toolbar">
          <div className="filter-group">
            <label className="filter-label" htmlFor="stats-class">
              <Icon name="filter" size={14} /> 班级
            </label>
            <select id="stats-class" className="select" value={className} onChange={(e) => setClassName(e.target.value)}>
              <option value="">全部班级</option>
              {classOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="filter-group">
            <label className="filter-label" htmlFor="stats-group">
              小组
            </label>
            <select id="stats-group" className="select" value={groupName} onChange={(e) => setGroupName(e.target.value)}>
              <option value="">全部小组</option>
              {groupOptions.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>

          {hasFilter ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={resetFilters}>
              清除筛选
            </button>
          ) : null}

          <div className="toolbar-spacer" />

          <span className="core-inline-note" title="统计、排名与分数段由 C11 核心计算">
            <Icon name="cpu" size={14} /> C11 核心计算
          </span>
          <button type="button" className="btn btn-ghost btn-icon-text" onClick={refreshAll} disabled={loading} title="刷新统计">
            <Icon name="refresh" size={16} className={loading ? 'is-spinning' : ''} />
            <span className="hide-sm">刷新</span>
          </button>
        </div>
        <div className="result-bar">
          <div className="result-info">
            <span className="result-count">
              统计范围：
              <strong>{className || '全部班级'}</strong>
              {groupName ? (
                <>
                  {' · '}
                  <strong>{groupName}</strong>
                </>
              ) : null}
            </span>
            {loading ? (
              <span className="result-loading">
                <Spinner size={13} /> 正在重新计算…
              </span>
            ) : null}
            {stats ? (
              <span className="sort-note">
                <Icon name="info" size={13} /> 数据来自 GET /api/stats，由 C 核心基于当前数据库实时计算
              </span>
            ) : null}
          </div>
        </div>
      </section>

      {error && !stats ? (
        <ErrorBox error={error} onRetry={reloadStats} title="统计数据加载失败" />
      ) : error && stats ? (
        <ErrorBox error={error} onRetry={reloadStats} title="刷新统计数据失败（显示上次结果）" compact />
      ) : null}

      {loading && !stats ? (
        <LoadingBlock text="正在计算统计指标…" />
      ) : stats ? (
        <>
          <section className="stat-grid" aria-label="统计指标">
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

          {/* 科目统计 */}
          <section className="card">
            <div className="card-head">
              <div className="card-head-title">
                <span className="card-icon">
                  <Icon name="book" size={16} />
                </span>
                <div>
                  <h2 className="card-title">科目统计</h2>
                  <p className="card-sub">各科目平均分、得分率、及格率、优秀率与最高 / 最低分</p>
                </div>
              </div>
            </div>
            {!stats.subjects.length ? (
              <EmptyState icon="book" title="暂无科目数据" desc="请先到“科目管理”添加科目并录入成绩。" />
            ) : (
              <div className="table-wrap">
                <table className="table subject-table">
                  <thead>
                    <tr>
                      <th>科目</th>
                      <th className="num">满分</th>
                      <th className="num">录入人数</th>
                      <th className="num">平均分</th>
                      <th>平均得分率</th>
                      <th className="num">及格率</th>
                      <th className="num">优秀率</th>
                      <th className="num">最高分</th>
                      <th className="num">最低分</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.subjects.map((subject) => {
                      const pct = subject.averageRate === null || subject.averageRate === undefined ? 0 : Math.max(0, Math.min(100, Number(subject.averageRate)));
                      const passTone = subject.passRate === null ? '' : subject.passRate >= 80 ? 'is-good' : subject.passRate < 60 ? 'is-bad' : '';
                      return (
                        <tr key={subject.id}>
                          <td className="strong nowrap">{subject.name}</td>
                          <td className="num">{fmtScore(subject.fullScore)}</td>
                          <td className="num">{subject.count ?? 0}</td>
                          <td className="num">{fmtScore(subject.average)}</td>
                          <td>
                            <div className="cell-bar">
                              <span className="cell-bar-value">{fmtRate(subject.averageRate)}</span>
                              <span className="bar-track bar-track-sm">
                                <span
                                  className={`bar-fill ${pct < 60 ? 'bar-red' : pct >= 85 ? 'bar-green' : 'bar-blue'}`}
                                  style={{ width: `${pct}%` }}
                                />
                              </span>
                            </div>
                          </td>
                          <td className={`num ${passTone}`}>{fmtRate(subject.passRate)}</td>
                          <td className="num">{fmtRate(subject.excellentRate)}</td>
                          <td className="num">{fmtScore(subject.max)}</td>
                          <td className="num">{fmtScore(subject.min)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 分数段分布 */}
          <section className="card">
            <div className="card-head">
              <div className="card-head-title">
                <span className="card-icon">
                  <Icon name="chart" size={16} />
                </span>
                <div>
                  <h2 className="card-title">分数段分布</h2>
                  <p className="card-sub">
                    按得分率划分，共 {distribution.total} 条成绩 · 及格线 {thresholds.pass}% · 优秀线 {thresholds.excellent}%
                  </p>
                </div>
              </div>
              <div className="dist-legend">
                <Badge tone="danger">不及格</Badge>
                <Badge tone="warning">及格</Badge>
                <Badge tone="primary">中等 / 良好</Badge>
                <Badge tone="success">优秀</Badge>
              </div>
            </div>
            {distribution.total === 0 ? (
              <EmptyState icon="chart" title="暂无成绩数据" desc="录入成绩后即可查看分数段分布。" />
            ) : (
              <div className="dist-list">
                {distribution.items.map((item, i) => (
                  <div className="dist-row" key={item.label}>
                    <div className="dist-label">
                      <span className={`dist-dot dist-dot-${item.tone}`} />
                      <span>{item.label}</span>
                    </div>
                    <div className="dist-track">
                      <div
                        className={`dist-fill dist-fill-${item.tone}`}
                        style={{ width: `${item.width}%` }}
                        title={`${item.count} 条，占 ${item.pct.toFixed(1)}%`}
                      />
                    </div>
                    <div className="dist-value">
                      <strong>{item.count}</strong>
                      <span>{item.pct.toFixed(1)}%</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 分组统计 */}
          <section className="card">
            <div className="card-head">
              <div className="card-head-title">
                <span className="card-icon">
                  <Icon name="users" size={16} />
                </span>
                <div>
                  <h2 className="card-title">分组统计</h2>
                  <p className="card-sub">按班级、小组分别汇总人数、成绩数与得分率 / 及格率 / 优秀率，便于对比分组表现</p>
                </div>
              </div>
            </div>
            <div className="split-2 group-split">
              <GroupTable rows={stats.classes || []} nameKey="className" title="按班级统计" icon="users" />
              <GroupTable rows={stats.groups || []} nameKey="groupName" title="按小组统计" icon="award" />
            </div>
          </section>

          {/* 排名表 */}
          <section className="card">
            <div className="card-head ranking-head">
              <div className="card-head-title">
                <span className="card-icon">
                  <Icon name="award" size={16} />
                </span>
                <div>
                  <h2 className="card-title">学生排名</h2>
                  <p className="card-sub">
                    {rankMode === 'subject'
                      ? `按「${rankSubject?.name}」成绩排序，名次按该科成绩从高到低计算；缺成绩排在最后且不参与单科排名`
                      : '按总分排序；名次按总分从高到低计算（同分并列），升序仅改变展示顺序'}
                  </p>
                </div>
              </div>
              <div className="ranking-controls">
                <div className="filter-group">
                  <label className="filter-label" htmlFor="stats-rank-by">
                    <Icon name="award" size={14} /> 排名依据
                  </label>
                  <select id="stats-rank-by" className="select" value={rankSubject ? rankValue : 'total'} onChange={(e) => setRankValue(e.target.value)}>
                    <option value="total">总分</option>
                    {rankSubjects.map((s) => (
                      <option key={s.id} value={`subject:${s.id}`}>
                        单科 · {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm order-btn"
                  onClick={() => setOrder((o) => (o === 'asc' ? 'desc' : 'asc'))}
                  title={order === 'asc' ? '当前升序，点击切换为降序' : '当前降序，点击切换为升序'}
                >
                  <Icon name={order === 'asc' ? 'arrowUp' : 'arrowDown'} size={14} />
                  {order === 'asc' ? '升序展示' : '降序展示'}
                </button>
              </div>
            </div>

            {rankingError && !subjectRank.data ? (
              <ErrorBox error={rankingError} onRetry={subjectRank.reload} title="单科排名数据加载失败" />
            ) : rankingLoading ? (
              <LoadingBlock text="正在加载单科排名…" />
            ) : !ranking.rows.length ? (
              <EmptyState icon="award" title="暂无排名数据" desc="当前筛选范围内没有学生，或尚未录入成绩。" />
            ) : (
              <div className={`table-wrap ${rankMode === 'subject' && subjectRank.loading ? 'is-loading' : ''}`}>
                <table className="table ranking-table">
                  <thead>
                    <tr>
                      <th className="num">{rankMode === 'subject' ? '单科排名' : '排名'}</th>
                      <th>学号</th>
                      <th>姓名</th>
                      <th>班级</th>
                      <th>小组</th>
                      {rankMode === 'subject' ? (
                        <th className="num">
                          <span className="th-subject">
                            {rankSubject.name}
                            <span className="th-subject-full">满分 {rankSubject.fullScore}</span>
                          </span>
                        </th>
                      ) : null}
                      <th className="num">总分</th>
                      <th className="num">平均分</th>
                      <th className="num">得分率</th>
                      <th>评价</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ranking.rows.map((row) => {
                      const totals = row.totals || {};
                      const grade = gradeOf(totals.rate, thresholds);
                      const subjectRaw = rankMode === 'subject' ? row.subjectScore : null;
                      const subjectRate =
                        subjectRaw === null || subjectRaw === undefined || !rankSubject
                          ? null
                          : (Number(subjectRaw) / rankSubject.fullScore) * 100;
                      const subjectGrade = gradeOf(subjectRate, thresholds);
                      return (
                        <tr key={row.id}>
                          <td className="num">
                            <RankChip rank={row.displayRank} />
                          </td>
                          <td className="mono nowrap">{row.studentNo}</td>
                          <td>
                            <span className="student-name">{row.name}</span>
                          </td>
                          <td className="nowrap">{row.className || <span className="muted">未分班</span>}</td>
                          <td className="nowrap">{row.groupName || <span className="muted">未分组</span>}</td>
                          {rankMode === 'subject' ? (
                            <td className="num">
                              {subjectRaw === null || subjectRaw === undefined ? (
                                <span className="muted">缺考</span>
                              ) : (
                                <span className={`score-pill ${subjectGrade?.label === '优秀' ? 'is-good' : subjectGrade?.label === '待提升' ? 'is-bad' : ''}`}>
                                  {fmtScore(subjectRaw)}
                                </span>
                              )}
                            </td>
                          ) : null}
                          <td className="num strong">{totals.enteredCount > 0 ? fmtScore(totals.total) : '—'}</td>
                          <td className="num">{totals.enteredCount > 0 ? fmtScore(totals.average) : '—'}</td>
                          <td className="num">{fmtRate(totals.rate)}</td>
                          <td>
                            {grade ? (
                              <Badge tone={grade.tone}>{grade.label}</Badge>
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="table-foot-note">
              <Icon name="info" size={13} /> 排名按当前筛选范围（
              {className || '全部班级'}
              {groupName ? ` · ${groupName}` : ''}）计算；同分并列，后续名次顺延。单科数据由 GET /api/students?sort=subject 提供。
            </p>
          </section>
        </>
      ) : null}
    </div>
  );
}
