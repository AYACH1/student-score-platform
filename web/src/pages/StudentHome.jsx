import { useMemo } from 'react';
import { api } from '../api.js';
import { useApp } from '../context.js';
import { fmtRate, fmtScore, initials } from '../utils.js';
import { Icon, Badge, EmptyState, ErrorBox, LoadingBlock, useLoader } from '../ui.jsx';

function gradeOf(rate, thresholds) {
  if (rate === null || rate === undefined || Number.isNaN(Number(rate))) return null;
  const pass = thresholds?.pass ?? 60;
  const excellent = thresholds?.excellent ?? 90;
  if (rate >= excellent) return { label: '优秀', tone: 'success' };
  if (rate >= pass) return { label: '及格', tone: 'primary' };
  return { label: '待提升', tone: 'danger' };
}

export default function StudentHome() {
  const { user, navigate } = useApp();
  const { data, loading, error, reload } = useLoader(() => api.meStudent(), []);

  const student = data?.student;
  const subjects = data?.subjects || [];
  const thresholds = data?.thresholds || { pass: 60, excellent: 90 };
  const ranking = data?.ranking || {};
  const totals = student?.totals || {};

  const subjectRows = useMemo(() => {
    if (!student) return [];
    return subjects.map((subject) => {
      const raw = student.scores?.[String(subject.id)];
      const has = raw !== null && raw !== undefined;
      const rate = has && subject.fullScore > 0 ? (Number(raw) / subject.fullScore) * 100 : null;
      return { subject, raw: has ? Number(raw) : null, rate, grade: gradeOf(rate, thresholds) };
    });
  }, [student, subjects, thresholds]);

  if (loading && !data) {
    return (
      <div className="card">
        <LoadingBlock text="正在加载个人成绩…" />
      </div>
    );
  }

  if (error && !data) {
    const noProfile = error.status === 404;
    return (
      <div className="stack-lg">
        <div className="card">
          {noProfile ? (
            <EmptyState
              icon="user"
              title="尚未绑定学生档案"
              desc={error.message || '当前账号尚未绑定学生档案，请联系管理员在“用户管理”中完成绑定。'}
              action={
                <button type="button" className="btn btn-ghost" onClick={reload}>
                  <Icon name="refresh" size={15} /> 重新检查
                </button>
              }
            />
          ) : (
            <ErrorBox error={error} onRetry={reload} title="个人成绩加载失败" />
          )}
        </div>
        <div className="inline-notice inline-notice-info">
          <Icon name="info" size={16} />
          <span>如需帮助，请联系任课教师或系统管理员；也可以前往“设置”修改密码或查看演示指引。</span>
        </div>
      </div>
    );
  }

  if (!student) return null;

  const hasAnyScore = totals.enteredCount > 0;

  return (
    <div className="stack-lg">
      {/* 个人概览 */}
      <section className="student-hero">
        <div className="student-hero-glow student-hero-glow-a" />
        <div className="student-hero-glow student-hero-glow-b" />
        <div className="student-hero-main">
          <div className="student-hero-avatar">{initials(student.name || user.displayName)}</div>
          <div className="student-hero-info">
            <div className="student-hero-name">
              {student.name}
              <span className="student-hero-no mono">{student.studentNo}</span>
            </div>
            <div className="student-hero-tags">
              {student.className ? (
                <span className="hero-tag">
                  <Icon name="users" size={13} /> {student.className}
                </span>
              ) : null}
              {student.groupName ? (
                <span className="hero-tag">
                  <Icon name="award" size={13} /> {student.groupName}
                </span>
              ) : null}
              {student.gender ? <span className="hero-tag">{student.gender}</span> : null}
              <span className="hero-tag hero-tag-soft">仅本人可见</span>
            </div>
          </div>
        </div>
        <div className="student-hero-stats">
          <div className="hero-stat">
            <span className="hero-stat-label">总分</span>
            <span className="hero-stat-value">{hasAnyScore ? fmtScore(totals.total) : '—'}</span>
          </div>
          <div className="hero-stat">
            <span className="hero-stat-label">平均分</span>
            <span className="hero-stat-value">{hasAnyScore ? fmtScore(totals.average) : '—'}</span>
          </div>
          <div className="hero-stat">
            <span className="hero-stat-label">得分率</span>
            <span className="hero-stat-value">{hasAnyScore ? fmtRate(totals.rate) : '—'}</span>
          </div>
        </div>
      </section>

      {error ? <ErrorBox error={error} onRetry={reload} title="刷新个人成绩失败（显示上次数据）" compact /> : null}

      {/* 排名卡片 */}
      <section className="student-rank-grid">
        <div className="rank-card">
          <div className="rank-card-head">
            <span className="rank-card-icon rank-icon-blue">
              <Icon name="users" size={18} />
            </span>
            <span className="rank-card-title">班级排名</span>
            <Badge tone="primary">按总分</Badge>
          </div>
          <div className="rank-card-value">
            {ranking.classRank ? (
              <>
                <span className="rank-big">#{ranking.classRank}</span>
                <span className="rank-of">/ {ranking.classSize || '—'} 人</span>
              </>
            ) : (
              <span className="rank-big">—</span>
            )}
          </div>
          <div className="rank-card-sub">{student.className ? `同班 ${ranking.classSize ?? '—'} 名学生中的名次` : '未分班，按全体学生计算'}</div>
        </div>

        <div className="rank-card">
          <div className="rank-card-head">
            <span className="rank-card-icon rank-icon-teal">
              <Icon name="award" size={18} />
            </span>
            <span className="rank-card-title">年级排名</span>
            <Badge tone="teal">按总分</Badge>
          </div>
          <div className="rank-card-value">
            {ranking.gradeRank ? (
              <>
                <span className="rank-big">#{ranking.gradeRank}</span>
                <span className="rank-of">/ {ranking.gradeSize || '—'} 人</span>
              </>
            ) : (
              <span className="rank-big">—</span>
            )}
          </div>
          <div className="rank-card-sub">全体 {ranking.gradeSize ?? '—'} 名学生中的名次（同分并列）</div>
        </div>

        <div className="rank-card">
          <div className="rank-card-head">
            <span className="rank-card-icon rank-icon-violet">
              <Icon name="check" size={18} />
            </span>
            <span className="rank-card-title">成绩录入进度</span>
            <Badge tone="violet">已录入</Badge>
          </div>
          <div className="rank-card-value">
            <span className="rank-big">{totals.enteredCount ?? 0}</span>
            <span className="rank-of">/ {totals.subjectCount ?? subjects.length} 科</span>
          </div>
          <div className="rank-card-sub">
            {totals.missingCount > 0
              ? `还有 ${totals.missingCount} 门科目尚未录入成绩，总分仅累计已录入科目`
              : '所有科目成绩均已录入'}
          </div>
        </div>
      </section>

      {/* 各科成绩 */}
      <section className="card">
        <div className="card-head">
          <div className="card-head-title">
            <span className="card-icon">
              <Icon name="book" size={16} />
            </span>
            <div>
              <h2 className="card-title">各科成绩</h2>
              <p className="card-sub">
                共 {subjects.length} 门科目 · 及格线 {thresholds.pass}% · 优秀线 {thresholds.excellent}%
              </p>
            </div>
          </div>
        </div>

        {!subjects.length ? (
          <EmptyState icon="book" title="暂无科目" desc="老师尚未配置科目，请稍后再来查看。" />
        ) : (
          <div className="subject-cards">
            {subjectRows.map(({ subject, raw, rate, grade }) => {
              const has = raw !== null;
              const pct = rate === null ? 0 : Math.max(0, Math.min(100, rate));
              return (
                <div key={subject.id} className={`subject-card ${grade?.label === '优秀' ? 'is-excellent' : grade?.label === '待提升' ? 'is-fail' : ''}`}>
                  <div className="subject-card-head">
                    <span className="subject-card-name">{subject.name}</span>
                    {grade ? (
                      <Badge tone={grade.tone}>{grade.label}</Badge>
                    ) : (
                      <Badge tone="neutral">未录入</Badge>
                    )}
                  </div>
                  <div className="subject-card-score">
                    {has ? (
                      <>
                        <span className="subject-score-value">{fmtScore(raw)}</span>
                        <span className="subject-score-full">/ {fmtScore(subject.fullScore)}</span>
                      </>
                    ) : (
                      <span className="subject-score-empty">尚未录入</span>
                    )}
                  </div>
                  <div className="bar-track">
                    <div
                      className={`bar-fill ${grade?.label === '优秀' ? 'bar-green' : grade?.label === '待提升' ? 'bar-red' : 'bar-blue'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="subject-card-foot">
                    <span>得分率</span>
                    <strong>{fmtRate(rate)}</strong>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className="student-notes">
        <div className="inline-notice inline-notice-info">
          <Icon name="info" size={16} />
          <span>
            总分 = 各科成绩之和；平均分 = 总分 / 科目总数；得分率 = 总分 / 各科满分之和。排名按总分从高到低计算，同分并列。
            {totals.missingCount > 0 ? ' 未录入的科目按 0 分计入总分与排名。' : ''}
          </span>
        </div>
        <div className="student-actions">
          <button type="button" className="btn btn-ghost" onClick={() => navigate('guide')}>
            <Icon name="help" size={15} /> 演示指引
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => navigate('settings')}>
            <Icon name="settings" size={15} /> 账号设置
          </button>
        </div>
      </div>
    </div>
  );
}
