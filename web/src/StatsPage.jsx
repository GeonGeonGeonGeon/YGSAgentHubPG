import React, { useEffect, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { HStack } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { Table, proportional } from '@astryxdesign/core/Table';
import { TextInput } from '@astryxdesign/core/TextInput';
import { ToggleButton } from '@astryxdesign/core/ToggleButton';
import * as api from './api.js';
import { AutomationSection, NotifySection, SettingRow, SettingToggle } from './AutomationSettings.jsx';
import { useConfirm } from './ConfirmDialog.jsx';
import { CategoriesEditor } from './CategoriesEditor.jsx';
import { MemoryProposalList } from './MemoryProposalCard.jsx';
import { newTaskDraftProject } from './NewSessionForm.jsx';
import { checklistStats } from './checklist-model.js';
import { DiagnosticsSection } from './DiagnosticsSection.jsx';
import { Icon } from './icons.jsx';
import { WorkSignalsSection } from './WorkSignalsSection.jsx';
import { TitleRow, UsageDetail, useUsage } from './Usage.jsx';
import { USAGE_ITEMS, readUsage, resetUsage } from './shortcutUsage.js';
import { AUTO_OPEN_RESULT_CHOICES, categoryLabel, categoryOf, folderName, formatRelative, projectLabel, projectOf, purposeLabel, useStoredState } from './util.js';

const RECENT_DAYS = 7;
const HUB_DAY_ROWS = 14;

// 기본 아스트라·솔·루나 외에 모델 ID 추가 (쉼표로 구분).
function CodexModelIdsField({ modelIds, onSave }) {
  const saved = modelIds.join(', ');
  const [draft, setDraft] = useState(saved);
  const parse = (value) => value.split(',').map((modelId) => modelId.trim()).filter(Boolean);
  const changed = parse(draft).join(', ') !== saved;
  return (
    <SettingRow name="Codex 모델 ID 추가" hint="쉼표로 구분, 예: 가벼운 모델. 화면을 다시 열면 선택지에 반영" title="계정·CLI 에서 쓸 수 있는 모델 ID 만 넣으세요. 없는 모델을 고르면 Codex 실행이 실패합니다. 화면을 다시 열면 선택지에 반영됩니다">
      <TextInput label="Codex 모델 ID 추가" isLabelHidden containerClassName="setting-wide" value={draft} onChange={setDraft} placeholder="비우면 아스트라·솔·루나 기본 목록 사용" />
      <Button label="저장" isDisabled={!changed} onClick={() => onSave(parse(draft))} />
    </SettingRow>
  );
}

// 내 프롬프트 이름: 입력을 마치면(포커스를 옮기면) 바꿈. 비우거나 그대로면 저장하지 않음
function PromptTitleInput({ title, onRename }) {
  const [text, setText] = useState(title);
  return (
    <TextInput
      label="프롬프트 이름"
      isLabelHidden
      width={200}
      value={text}
      onChange={setText}
      onBlur={() => text.trim() && text !== title && onRename(text.trim())}
    />
  );
}
const DAY_MS = 24 * 60 * 60_000;

const isSuccess = (session) => session.status === 'completed';
const isFailure = (session) => session.status === 'failed' || session.status === 'blocked';

function summarizeGroup(sessions) {
  return {
    count: sessions.length,
    success: sessions.filter(isSuccess).length,
    failure: sessions.filter(isFailure).length,
    cost: sessions.reduce((sum, session) => sum + (session.totalCostUsd ?? 0), 0),
  };
}

const money = (value) => `$${value.toFixed(2)}`;

// daysAgo 일 전 하루(로컬 자정 기준) 집계. 작업 수는 그날 만든 작업, 비용·허브 응답은 그날 실제로 끝난 턴 (서버 GET /api/daily-spend)
function summarizeDay(sessions, daysAgo, spendByDate) {
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() - daysAgo);
  const start = day.getTime();
  const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  day.setDate(day.getDate() + 1);
  const end = day.getTime();
  const tasks = sessions.filter((session) => {
    const createdAt = new Date(session.createdAt).getTime();
    return session.kind === 'single' && createdAt >= start && createdAt < end;
  });
  const spend = spendByDate.get(date) ?? { claude: 0, codex: 0, hubTurns: 0 };
  return {
    start,
    label: daysAgo === 0 ? '오늘' : new Date(start).toLocaleDateString([], { month: 'numeric', day: 'numeric', weekday: 'short' }),
    claude: spend.claude,
    codex: spend.codex,
    cost: spend.claude + spend.codex,
    tasks: tasks.length,
    success: tasks.filter(isSuccess).length,
    failure: tasks.filter(isFailure).length,
    hubTurns: spend.hubTurns,
  };
}

// 지표 하나: 숫자는 크게, 단위는 작게, 이름은 아래 같은 기준선. 카드끼리 숫자 자리가 맞음
function Metric({ value, unit, label, className = '' }) {
  return (
    <div className={`stat-metric ${className}`.trim()}>
      <span className="stat-metric-figure"><span className="stat-metric-value">{value}</span>{unit && <span className="stat-metric-unit">{unit}</span>}</span>
      <span className="stat-metric-label">{label}</span>
    </div>
  );
}

// 화면 맨 위: 오늘 쓴 비용(크게)·한도 사용률·최근 7일 막대. 프로젝트·기간 필터와 무관하게 모든 프로젝트를 셈
function TodaySection({ sessions }) {
  const usage = useUsage();
  const [spend, setSpend] = useState([]);
  const [spendError, setSpendError] = useState('');
  // 세션 비용·턴 수가 바뀔 때(턴이 끝날 때)와 날짜가 바뀔 때(화면을 연 채 자정을 넘김, useUsage 1분 주기 갱신으로 알아챔) 다시 불러옴
  const spendKey = `${new Date().toDateString()}|${sessions.reduce((total, session) => total + (session.totalCostUsd ?? 0) + (session.turnCount ?? 0), 0)}`;
  useEffect(() => {
    let cancelled = false;
    api.fetchDailySpend(RECENT_DAYS).then((rows) => {
      if (cancelled) return;
      setSpend(rows);
      setSpendError('');
    }, (error) => !cancelled && setSpendError(error.message));
    return () => { cancelled = true; };
  }, [spendKey]);
  const spendByDate = new Map(spend.map((row) => [row.date, row]));
  const days = Array.from({ length: RECENT_DAYS }, (_, daysAgo) => summarizeDay(sessions, daysAgo, spendByDate));
  const [today, yesterday] = days;
  const max = Math.max(...days.map((day) => day.cost), 0.01);
  const dayTitle = (day) => `${day.label} · ${money(day.cost)} (Claude ${money(day.claude)} · Codex 추정 ${money(day.codex)}) · 작업 ${day.tasks}개 · 허브 응답 ${day.hubTurns}회`;

  return (
    <>
      <section className="stats-today">
        <div className="stats-today-main" title="오늘 끝난 턴의 비용 합계(모든 프로젝트의 작업·허브 대화, 언제 만든 작업이든). Claude 는 CLI 보고 금액, Codex 는 API 기본 단가 추정액이라 구독 청구액과 다릅니다">
          <Metric className="stat-metric-hero" value={today.cost.toFixed(2)} unit="USD" label={spendError ? `오늘 쓴 비용 (불러오기 실패: ${spendError})` : '오늘 쓴 비용'} />
          <div className="stats-today-split">
            <span><i className="stats-dot stats-dot-claude" aria-hidden="true" />Claude {money(today.claude)}</span>
            <span><i className="stats-dot stats-dot-codex" aria-hidden="true" />Codex {money(today.codex)} 추정</span>
          </div>
          <div className="stat-metrics">
            <Metric value={today.tasks} unit="개" label="오늘 작업" />
            <Metric value={today.success} unit="개" label="성공" />
            <Metric value={today.failure} unit="개" label="실패" className={today.failure > 0 ? 'stats-failure' : ''} />
            <Metric value={today.hubTurns} unit="회" label="허브 응답" />
            <Metric value={yesterday.cost.toFixed(2)} unit="USD" label="어제" />
          </div>
        </div>
        <div className="stats-today-limits">
          <UsageDetail usage={usage} />
        </div>
      </section>
      <section className="stats-section">
        <h3>최근 {RECENT_DAYS}일</h3>
        <div className="stats-days" role="img" aria-label={days.map(dayTitle).join(', ')}>
          {[...days].reverse().map((day) => (
            <div key={day.start} className={`stats-day${day === today ? ' today' : ''}`} title={dayTitle(day)}>
              <span className="stats-day-value">{day.cost > 0 ? money(day.cost) : '-'}</span>
              <span className="stats-day-bar">
                <span className="stats-day-codex" style={{ height: `${(day.codex / max) * 100}%` }} />
                <span className="stats-day-claude" style={{ height: `${(day.claude / max) * 100}%` }} />
              </span>
              <span className="stats-day-label">{day.label}</span>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

// ── 항목별 (원그래프 + 표) ──
// 작업별 한도 사용률은 기록되지 않아 비용(Claude 는 CLI 보고 금액, Codex 는 추정액)을 한도 사용의 대용으로 씀
// 마지막 색은 상위 SHARE_SLICES 개 밖의 '기타' 몫
const SHARE_COLORS = ['blue', 'orange', 'green', 'red', 'teal', 'purple', 'pink', 'brown'].map((name) => `var(--color-data-categorical-${name})`);
const SHARE_SLICES = 7;
const SHARE_METRICS = {
  cost: { label: '전체 비용', value: (session) => session.totalCostUsd ?? 0, money: true },
  claude: { label: 'Claude 작업 비용', value: (session) => Math.max(0, (session.totalCostUsd ?? 0) - (session.reviewCostUsd ?? 0)), money: true },
  codex: { label: '검증 비용 (Codex 는 추정)', value: (session) => session.reviewCostUsd ?? 0, money: true },
  count: { label: '작업 수', value: () => 1, money: false },
};
const PIE_CENTER = 80;
const PIE_RADIUS = 72;

function slicePath(start, end) {
  const point = (angle) => `${(PIE_CENTER + PIE_RADIUS * Math.sin(angle)).toFixed(2)} ${(PIE_CENTER - PIE_RADIUS * Math.cos(angle)).toFixed(2)}`;
  return `M${PIE_CENTER} ${PIE_CENTER} L${point(start)} A${PIE_RADIUS} ${PIE_RADIUS} 0 ${end - start > Math.PI ? 1 : 0} 1 ${point(end)} Z`;
}

// 묶는 기준: 분야·목적·프로젝트·AI. 원그래프는 고른 값의 비중, 표는 같은 순서로 작업·성공·실패·비용
function Breakdown({ tasks, categories }) {
  const [storedBy, setBy] = useStoredState('stats:shareBy', 'category');
  const [storedMetric, setMetric] = useStoredState('stats:shareMetric', 'cost');
  const groupings = {
    category: { label: '담당별', keyOf: categoryOf, labelOf: (id) => categoryLabel(categories, id) },
    purpose: { label: '목적별', keyOf: (session) => session.purpose ?? 'general', labelOf: purposeLabel },
    project: { label: '프로젝트별', keyOf: projectOf, labelOf: folderName },
    provider: { label: 'AI별', keyOf: (session) => session.provider, labelOf: (provider) => provider },
  };
  const by = storedBy in groupings ? storedBy : 'category';
  const { keyOf, labelOf } = groupings[by];
  const metricId = storedMetric in SHARE_METRICS ? storedMetric : 'cost';
  const metric = SHARE_METRICS[metricId];
  const groups = new Map();
  for (const session of tasks) {
    const key = keyOf(session);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(session);
  }
  const rows = [...groups.entries()]
    .map(([key, grouped]) => ({ key, label: labelOf(key), value: grouped.reduce((total, session) => total + metric.value(session), 0), ...summarizeGroup(grouped) }))
    .sort((a, b) => b.value - a.value || b.count - a.count);
  const sum = rows.reduce((total, row) => total + row.value, 0);
  const shared = rows.filter((row) => row.value > 0);
  const colorOf = (index) => SHARE_COLORS[Math.min(index, SHARE_SLICES)];
  const percentOf = (value) => (sum ? Math.round((value / sum) * 1000) / 10 : 0);
  const format = (value) => (metric.money ? money(value) : `${value}개`);
  const pieRows = shared.slice(0, SHARE_SLICES);
  const rest = shared.slice(SHARE_SLICES);
  if (rest.length) pieRows.push({ key: '__rest', label: `기타 ${rest.length}개`, value: rest.reduce((total, row) => total + row.value, 0) });
  let angle = 0;
  const slices = pieRows.map((row, index) => {
    const start = angle;
    angle += (row.value / sum) * 2 * Math.PI;
    return { ...row, start, end: angle, color: colorOf(index) };
  });

  return (
    <section className="stats-section">
      <div className="stats-section-head">
        <h3>항목별</h3>
        <Selector
          size="sm"
          label="묶는 기준"
          isLabelHidden
          options={Object.entries(groupings).map(([id, item]) => ({ value: id, label: item.label }))}
          value={by}
          onChange={setBy}
        />
        <Selector
          size="sm"
          label="비중 값"
          isLabelHidden
          title="원그래프와 비중 열에 쓸 값"
          options={Object.entries(SHARE_METRICS).map(([id, item]) => ({ value: id, label: item.label }))}
          value={metricId}
          onChange={setMetric}
        />
      </div>
      {rows.length === 0
        ? <p className="form-hint">기록 없음</p>
        : (
          <div className="usage-share">
            {slices.length > 0 && (
              <svg className="usage-share-pie" viewBox={`0 0 ${PIE_CENTER * 2} ${PIE_CENTER * 2}`} role="img"
                aria-label={slices.map((slice) => `${slice.label} ${percentOf(slice.value)}%`).join(', ')}>
                {slices.length === 1
                  ? <circle cx={PIE_CENTER} cy={PIE_CENTER} r={PIE_RADIUS} style={{ fill: slices[0].color }}><title>{`${slices[0].label} · ${format(slices[0].value)} · 100%`}</title></circle>
                  : slices.map((slice) => (
                    <path key={slice.key} d={slicePath(slice.start, slice.end)} style={{ fill: slice.color }}>
                      <title>{`${slice.label} · ${format(slice.value)} · ${percentOf(slice.value)}%`}</title>
                    </path>
                  ))}
              </svg>
            )}
            <div className="stats-table-wrap">
              <Table
                aria-label="항목별 작업·비용"
                density="compact"
                idKey={(row) => String(row.key)}
                data={rows.map((row, index) => ({ ...row, swatch: row.value > 0 ? colorOf(index) : 'transparent' }))}
                columns={[
                  {
                    key: 'label',
                    header: '이름',
                    width: proportional(3),
                    renderCell: (row) => (
                      <HStack gap={1.5} vAlign="center" title={row.key}>
                        <span className="usage-share-swatch" style={{ background: row.swatch }} aria-hidden="true" />
                        {row.label}
                      </HStack>
                    ),
                  },
                  { key: 'count', header: '작업', align: 'end' },
                  { key: 'success', header: '성공', align: 'end' },
                  { key: 'failure', header: '실패', align: 'end', renderCell: (row) => <span className={row.failure ? 'stats-failure' : undefined}>{row.failure}</span> },
                  { key: 'cost', header: '비용', align: 'end', renderCell: (row) => money(row.cost) },
                  { key: 'share', header: '비중', align: 'end', renderCell: (row) => (row.value > 0 ? `${percentOf(row.value)}%` : '-') },
                ]}
              />
            </div>
          </div>
        )}
      <p className="form-hint">비용 = Claude CLI 보고 금액 + Codex 추정액. 작업을 만든 날 기준이며 허브 관리 대화는 뺍니다.</p>
    </section>
  );
}

// 허브 관리 대화(지난 대화 포함)의 AI별 사용량. 작업이 아니라 프로젝트 필터와 위 합계에는 넣지 않고 기간만 적용
function HubUsageTable({ sessions, periodStart }) {
  const hubSessions = sessions.filter((session) => session.kind === 'hub'
    && (!periodStart || new Date(session.createdAt).getTime() >= periodStart));
  const rows = [...new Set(hubSessions.map((session) => session.provider))].sort().map((provider) => {
    const grouped = hubSessions.filter((session) => session.provider === provider);
    const sum = (field) => grouped.reduce((total, session) => total + (session[field] ?? 0), 0);
    return { provider, conversations: grouped.length, turns: sum('turnCount'), cost: sum('totalCostUsd'), priced: grouped.some((s) => s.hasEstimatedCost), incomplete: grouped.some((s) => !s.hasEstimatedCost || s.hasUnpricedUsage) };
  });
  const dayGroups = new Map();
  for (const session of hubSessions) {
    const day = new Date(session.createdAt);
    day.setHours(0, 0, 0, 0);
    const key = day.getTime();
    if (!dayGroups.has(key)) dayGroups.set(key, []);
    dayGroups.get(key).push(session);
  }
  const dayRows = [...dayGroups.entries()].sort((a, b) => b[0] - a[0]).slice(0, HUB_DAY_ROWS).map(([key, grouped]) => ({
    key,
    label: new Date(key).toLocaleDateString([], { year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short' }),
    conversations: grouped.length,
    turns: grouped.reduce((total, session) => total + (session.turnCount ?? 0), 0),
    cost: grouped.reduce((total, session) => total + (session.totalCostUsd ?? 0), 0),
    priced: grouped.some((session) => session.provider === 'claude' || session.hasEstimatedCost),
    incomplete: grouped.some((session) => session.provider !== 'claude' && (!session.hasEstimatedCost || session.hasUnpricedUsage)),
  }));
  return (
    <section className="stats-section">
      <h3>허브 관리 대화</h3>
      {rows.length === 0
        ? <p className="form-hint">기록 없음</p>
        : (
          <div className="stats-table-wrap">
            <Table
              aria-label="허브 관리 대화 AI별"
              density="compact"
              idKey={(row) => String(row.provider)}
              data={rows}
              columns={[
                { key: 'provider', header: 'AI' },
                { key: 'conversations', header: '대화', align: 'end' },
                { key: 'turns', header: '응답', align: 'end' },
                {
                  key: 'cost',
                  header: '비용 (USD)',
                  align: 'end',
                  width: proportional(2),
                  renderCell: (row) => (row.provider === 'claude' ? `$${row.cost.toFixed(4)}` : row.priced ? `추정 $${row.cost.toFixed(4)}${row.incomplete ? ' (일부 미집계)' : ''}` : '금액 기록 없음'),
                },
              ]}
            />
          </div>
        )}
      {dayRows.length > 0 && (
        <div className="stats-table-wrap">
          <Table
            aria-label="허브 관리 대화 날짜별"
            density="compact"
            idKey="key"
            data={dayRows}
            columns={[
              { key: 'label', header: '날짜' },
              { key: 'conversations', header: '대화', align: 'end' },
              { key: 'turns', header: '응답', align: 'end' },
              { key: 'cost', header: '비용 (USD)', align: 'end', width: proportional(2), renderCell: (row) => (row.priced ? `$${row.cost.toFixed(4)}${row.incomplete ? ' (Codex 일부 미집계)' : ''}` : '금액 기록 없음') },
            ]}
          />
        </div>
      )}
      <p className="form-hint" title="Codex 는 API 기본 단가 추정액이며 구독 청구액과 다릅니다. 모델·단가를 모르는 응답과 이전 기록은 미집계됩니다">대화를 시작한 날 기준 · 지난 대화 포함 · 최근 {HUB_DAY_ROWS}일 · 기간 필터만 적용</p>
    </section>
  );
}

// Codex 검증 효과: 결과별 작업 수와 검증 비용. 검증을 유지할지·가볍게 돌릴지 판단 근거 (session.codexReview, reviewCostUsd)
// reviewCostUsd 는 2026-10-22 이후 검증부터 기록되어 그 전 작업은 검증 비용이 0 으로 보임
function VerificationTable({ tasks }) {
  const reviewed = tasks.filter((session) => session.codexReview?.verdict);
  const outcomes = [
    { key: 'pass1', label: '1회차 통과 (지적 없음)', match: (review) => review.verdict === 'pass' && review.round === 1 },
    { key: 'pass2', label: '지적 → 반영 후 통과', match: (review) => review.verdict === 'pass' && review.round > 1 },
    { key: 'issues', label: '지적 남음 (사용자 판단)', match: (review) => review.verdict === 'issues' },
    { key: 'failed', label: '검증 못 함 (검증 AI 실행 실패)', match: (review) => review.verdict === 'failed' },
  ];
  const sumCost = (list, field) => list.reduce((total, session) => total + (session[field] ?? 0), 0);
  const reviewCost = sumCost(reviewed, 'reviewCostUsd');
  const totalCost = sumCost(reviewed, 'totalCostUsd');
  const caught = reviewed.filter((session) => session.codexReview.round > 1 || session.codexReview.verdict === 'issues').length;
  return (
    <section className="stats-section">
      <h3>검증 효과</h3>
      {reviewed.length === 0
        ? <p className="form-hint">검증한 작업 없음</p>
        : (
          <>
            <div className="stats-table-wrap">
              <Table
                aria-label="검증 결과별"
                density="compact"
                idKey="key"
                data={outcomes.map((outcome) => {
                  const grouped = reviewed.filter((session) => outcome.match(session.codexReview));
                  return { key: outcome.key, label: outcome.label, count: grouped.length, cost: sumCost(grouped, 'reviewCostUsd') };
                })}
                columns={[
                  { key: 'label', header: '결과', width: proportional(3) },
                  { key: 'count', header: '작업', align: 'end' },
                  { key: 'ratio', header: '비율', align: 'end', renderCell: (row) => `${Math.round((row.count / reviewed.length) * 100)}%` },
                  { key: 'cost', header: '검증 비용 (추정)', align: 'end', width: proportional(2), renderCell: (row) => `$${row.cost.toFixed(2)}` },
                ]}
              />
            </div>
            <p className="form-hint" title="검증 비용은 2026-10-22 이후 검증부터 따로 기록됩니다. 지적이 실제 버그였는지는 기록으로 알 수 없습니다">
              {reviewed.length}개 중 {caught}개({Math.round((caught / reviewed.length) * 100)}%)에서 지적 · 검증 비용 ${reviewCost.toFixed(2)} (전체 비용의 {totalCost ? Math.round((reviewCost / totalCost) * 100) : 0}%)
            </p>
          </>
        )}
    </section>
  );
}

// 체크리스트가 제 역할을 하는지: 채택률·보고 거부·미보고·완료 처리 시 남은 항목·검증 수준·안내문 글자 수 (checklist-model checklistStats)
function ChecklistStatsTable({ tasks }) {
  const stats = checklistStats(tasks);
  const rate = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : '–');
  const rows = [
    ['체크리스트가 있는 작업', `${stats.withList}/${stats.tasks}`, rate(stats.withList, stats.tasks), '빠른 답 작업 제외'],
    ['보고가 거부된 적 있는 작업', String(stats.rejected), rate(stats.rejected, stats.tasks), `거부 기록 ${stats.rejects}건 (작업마다 최근 20건까지)`],
    ['지난 턴 보고 없음', String(stats.missed), rate(stats.missed, stats.tasks), '결과 보고에 변경 사항이 있는데 체크리스트 보고가 없던 작업'],
    ['완료 처리했는데 남은 항목', `${stats.closedWithOpen}/${stats.closed}`, rate(stats.closedWithOpen, stats.closed), '대기·진행·막힘 항목이 남은 채 완료 처리'],
    ['완료 항목 중 검증 확인 통과', `${stats.verified}/${stats.done}`, rate(stats.verified, stats.done), `검증 지적 ${stats.flagged}개 · 나머지는 AI 자기 보고`],
  ].map(([label, count, ratio, note]) => ({ label, count, ratio, note }));
  return (
    <section className="stats-section">
      <h3>체크리스트</h3>
      {stats.tasks === 0
        ? <p className="form-hint">작업 없음</p>
        : (
          <>
            <div className="stats-table-wrap">
              <Table
                aria-label="체크리스트 지표"
                density="compact"
                idKey="label"
                data={rows}
                columns={[
                  { key: 'label', header: '지표', width: proportional(3) },
                  { key: 'count', header: '개수', align: 'end' },
                  { key: 'ratio', header: '비율', align: 'end' },
                  { key: 'note', header: '설명', width: proportional(4), renderCell: (row) => <span className="form-hint">{row.note}</span> },
                ]}
              />
            </div>
            <p className="form-hint" title="체크리스트 안내문(전문·짧은 안내)을 요청에 붙인 글자 수 합계. 한글은 대략 1~2자당 토큰 1개">
              체크리스트 안내문 누적 {stats.promptChars.toLocaleString()}자 · 작업당 평균 {stats.tasks ? Math.round(stats.promptChars / stats.tasks).toLocaleString() : 0}자 (2026-10-27 이후 실행부터 기록)
            </p>
          </>
        )}
    </section>
  );
}

// 팔레트로 이만큼 이상 실행했는데 단축키가 없는 동작은 단축키 후보로 표시
const SHORTCUT_CANDIDATE_MIN = 3;

// 단축키·팔레트 동작 사용 횟수. 이 브라우저에만 저장되며 프로젝트·기간 필터와 무관
// shortcuts: 지금 쓰는 단축키 { 동작 id: 'Alt+X' } (기본값 + 팔레트에서 바꾼 값, effectiveShortcuts). 없으면 고정 키(item.shortcut)
function ShortcutUsageTable({ shortcuts }) {
  const [usage, setUsage] = useState(readUsage);
  const [confirmDialog, confirm] = useConfirm();
  const rows = USAGE_ITEMS.map((item) => {
    const counts = usage.items[item.id] ?? { key: 0, palette: 0, last: null };
    const total = counts.key + counts.palette;
    const shortcut = shortcuts[item.id] ?? item.shortcut ?? '';
    const note = shortcut
      ? (total === 0 ? '안 씀 · 정리 후보' : '')
      : (counts.palette >= SHORTCUT_CANDIDATE_MIN ? '단축키 후보' : '');
    return { ...item, ...counts, shortcut, total, note };
  }).sort((a, b) => b.total - a.total);
  const hasUsage = rows.some((row) => row.total > 0);

  return (
    <section className="stats-section">
      {confirmDialog}
      <h3>단축키·팔레트 사용 횟수</h3>
      <p className="form-hint" title="팔레트로 자주 실행하는데 단축키가 없으면 단축키 후보, 단축키가 있는데 한 번도 안 썼으면 정리 후보. 마우스 클릭은 세지 않습니다">
        {hasUsage ? `${new Date(usage.since).toLocaleDateString()}부터 ` : ''}이 브라우저에서 센 횟수
      </p>
      <div className="stats-table-wrap">
        <Table
          aria-label="단축키·팔레트 사용 횟수"
          density="compact"
          idKey="id"
          data={rows}
          columns={[
            { key: 'label', header: '동작', width: proportional(3) },
            // 단축키 글은 'Alt+↑ / Alt+↓'·'j / k / g / G' 처럼 자유 형식이라 Astryx Kbd(키를 + 로 나눔) 대신 허브 kbd 유지
            { key: 'shortcut', header: '단축키', width: proportional(2), renderCell: (row) => (row.shortcut ? <kbd className="palette-shortcut">{row.shortcut}</kbd> : '팔레트만') },
            { key: 'key', header: '키로', align: 'end' },
            { key: 'palette', header: '팔레트로', align: 'end' },
            { key: 'total', header: '합계', align: 'end' },
            { key: 'last', header: '마지막 사용', align: 'end', renderCell: (row) => (row.last ? formatRelative(row.last) : '-') },
            { key: 'note', header: '판단', width: proportional(2) },
          ]}
        />
      </div>
      {hasUsage && (
        <Button
          size="sm"
          variant="ghost"
          label="사용 횟수 지우기"
          onClick={async () => {
            const ok = await confirm({ title: '사용 횟수를 지울까요?', target: '이 브라우저의 단축키·팔레트 사용 횟수', impact: ['모든 항목의 횟수가 0 이 됨', '되돌릴 수 없음'], confirmLabel: '지우기', danger: true });
            if (!ok) return;
            resetUsage();
            setUsage(readUsage());
          }}
        />
      )}
    </section>
  );
}

// 오늘·최근 7일 아래에 골라서 펼치는 항목. filtered: 프로젝트·기간 필터를 따름 (허브 대화는 기간만)
const OPTIONAL_SECTIONS = [
  { id: 'breakdown', label: '항목별', filtered: true },
  { id: 'verification', label: '검증 효과', filtered: true },
  { id: 'checklist', label: '체크리스트', filtered: true },
  { id: 'hub', label: '허브 대화', filtered: true },
  { id: 'shortcuts', label: '단축키 사용' },
  { id: 'diagnostics', label: '자기 진단' },
  { id: 'signals', label: '작업 신호' },
];
const DEFAULT_SECTIONS = ['breakdown'];

// 사용량 통계 (실행 설정·내 프롬프트는 SettingsPage)
// onCreated(세션 요약): 자기 진단 `AI 개선안 받기` 로 만든 작업을 열기
export function StatsPage({ sessions, categories = [], shortcuts = {}, onCreated }) {
  const [storedSections, setSections] = useStoredState('stats:sections', DEFAULT_SECTIONS);
  const shown = new Set(Array.isArray(storedSections) ? storedSections : DEFAULT_SECTIONS);
  const toggleSection = (id) => setSections(OPTIONAL_SECTIONS.map((item) => item.id).filter((itemId) => (itemId === id ? !shown.has(itemId) : shown.has(itemId))));
  // 펼친 항목의 범위: 프로젝트와 기간(작업 생성일 기준). 오늘·최근 7일에는 영향 없음
  const [storedProjectFilter, setProjectFilter] = useStoredState('stats:project', '');
  const [periodDays, setPeriodDays] = useStoredState('stats:periodDays', 0);
  const allTasks = sessions.filter((session) => session.kind === 'single');
  const projectChoices = [...new Set(allTasks.map(projectOf))].sort();
  // 저장된 프로젝트의 작업이 모두 지워졌으면 전체로 처리 (선택 목록에 없는 값이 남지 않게)
  const projectFilter = projectChoices.includes(storedProjectFilter) ? storedProjectFilter : '';
  const periodStart = periodDays ? Date.now() - periodDays * DAY_MS : 0;
  const tasks = allTasks.filter((session) => (!projectFilter || projectOf(session) === projectFilter)
    && (!periodStart || new Date(session.createdAt).getTime() >= periodStart));
  const filtered = Boolean(projectFilter || periodDays);
  const needsFilter = OPTIONAL_SECTIONS.some((item) => item.filtered && shown.has(item.id));

  return (
    <div className="stats-page">
      <div className="title-row"><h2>통계</h2></div>
      <TodaySection sessions={sessions} />

      <div className="stats-picker" role="group" aria-label="더 볼 항목">
        <span className="form-hint">더 보기</span>
        {OPTIONAL_SECTIONS.map((item) => (
          <ToggleButton key={item.id} size="sm" label={item.label} isPressed={shown.has(item.id)} onPressedChange={() => toggleSection(item.id)} />
        ))}
      </div>
      {needsFilter && (
        <div className="stats-filters" role="group" aria-label="통계 범위">
          <Selector
            size="sm"
            label="통계 프로젝트"
            isLabelHidden
            options={[{ value: '', label: '모든 프로젝트' }, ...projectChoices.map((project) => ({ value: project, label: folderName(project), description: project }))]}
            value={projectFilter}
            onChange={setProjectFilter}
          />
          <Selector
            size="sm"
            label="통계 기간"
            isLabelHidden
            title="작업을 만든 날짜 기준"
            options={[{ value: '0', label: '전체 기간' }, { value: '7', label: '최근 7일' }, { value: '30', label: '최근 30일' }]}
            value={String(periodDays)}
            onChange={(value) => setPeriodDays(Number(value))}
          />
          {filtered && <Button size="sm" variant="ghost" label="필터 초기화" onClick={() => { setProjectFilter(''); setPeriodDays(0); }} />}
          {filtered && tasks.length === 0 && <span className="form-hint" role="status">해당 조건의 작업이 없습니다</span>}
        </div>
      )}

      {shown.has('breakdown') && <Breakdown tasks={tasks} categories={categories} />}
      {shown.has('verification') && <VerificationTable tasks={tasks} />}
      {shown.has('checklist') && <ChecklistStatsTable tasks={tasks} />}
      {shown.has('hub') && <HubUsageTable sessions={sessions} periodStart={periodStart} />}
      {shown.has('shortcuts') && <ShortcutUsageTable shortcuts={shortcuts} />}
      {shown.has('diagnostics') && <DiagnosticsSection onCreated={onCreated} />}
      {shown.has('signals') && <WorkSignalsSection onCreated={onCreated} />}
    </div>
  );
}

// 등록한 프로젝트 순서 바꾸기. 사이드바 프로젝트 줄과 Alt+N 새 작업 대상(허브 폴더를 뺀 맨 위)이 이 순서를 따름.
// 새로 쓰는 프로젝트는 맨 아래에 붙음 (server/index.js 자동 등록·새 작업 폼 등록 모두 뒤에 추가)
function ProjectOrderSection({ settings, save }) {
  const paths = settings.projectPaths ?? [];
  const isHub = (projectPath) => Boolean(settings.hubDir) && projectPath.toLowerCase() === settings.hubDir.toLowerCase();
  const altNTarget = paths.find((projectPath) => !isHub(projectPath));
  // Alt+N 은 새 작업 초안이 남은 프로젝트를 먼저 엶 (App.jsx 의 new 동작). 실제로 열릴 줄을 표시
  const draftProject = newTaskDraftProject();
  const altNHint = (projectPath) => (draftProject && draftProject !== altNTarget
    ? (projectPath === draftProject ? 'Alt+N 대상 (새 작업 초안)' : projectPath === altNTarget && 'Alt+N 기본 대상 (초안 없을 때)')
    : projectPath === altNTarget && 'Alt+N 대상');
  // 저장 응답 전에 다시 누르면 같은 (낡은) 목록 기준으로 저장돼 한 칸만 옮겨지므로 저장 중에는 버튼을 막음
  const [saving, setSaving] = useState(false);
  const move = async (index, delta) => {
    const next = [...paths];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    setSaving(true);
    await save({ projectPaths: next });
    setSaving(false);
  };
  return (
    <section className="stats-section">
      <h3>프로젝트 순서 ({paths.length})</h3>
      <p className="form-hint">사이드바 프로젝트 줄이 이 순서로 보이고, 허브 폴더를 뺀 맨 위 프로젝트가 Alt+N 새 작업 대상입니다(다른 프로젝트에 쓰던 새 작업 초안이 있으면 그 프로젝트가 먼저 열림). 새 프로젝트는 맨 아래에 추가됩니다.</p>
      {paths.length === 0 && <p className="form-hint">등록된 프로젝트가 없습니다.</p>}
      {paths.map((projectPath, index) => (
        <SettingRow key={projectPath} name={projectLabel(projectPath, paths)} hint={[projectPath, altNHint(projectPath), isHub(projectPath) && '허브 (Alt+J)'].filter(Boolean).join(' · ')}>
          <HStack gap={1}>
            <IconButton size="sm" variant="ghost" icon={<Icon name="arrowUp" size={14} />} label={folderName(projectPath) + ' 위로'} tooltip="위로" isDisabled={saving || index === 0} onClick={() => move(index, -1)} />
            <IconButton size="sm" variant="ghost" icon={<Icon name="arrowDown" size={14} />} label={folderName(projectPath) + ' 아래로'} tooltip="아래로" isDisabled={saving || index === paths.length - 1} onClick={() => move(index, 1)} />
          </HStack>
        </SettingRow>
      ))}
    </section>
  );
}

// 화면 배율. 모든 크기가 px 라 루트 글자 크기 대신 zoom 으로 화면 전체를 키우거나 줄임 (App 이 적용)
export const UI_ZOOM_CHOICES = [0.9, 1, 1.1, 1.25];

// 실행 설정(동시 실행 한도 등)·화면 설정·내 프롬프트 관리
// uiZoom·onUiZoomChange: 화면 배율, uiDensity·onUiDensityChange: 글 양(간결/자세히),
// uiTheme·onUiThemeChange: 화면 테마(Astryx/미드나이트/클래식), uiSpacing·onUiSpacingChange: 화면 밀도(촘촘/보통/편안) (App 이 보관·적용)
export function SettingsPage({ settings, saveSettings, onSettingsChanged, uiZoom, onUiZoomChange: setUiZoom, uiDensity, onUiDensityChange: setUiDensity, uiTheme, onUiThemeChange: setUiTheme, uiSpacing, onUiSpacingChange: setUiSpacing }) {
  const [errorMessage, setErrorMessage] = useState('');
  const [notifySound, setNotifySound] = useStoredState('notifySound', false);
  const [autoOpenResult, setAutoOpenResult] = useStoredState('autoOpenResult', 'off');
  const save = async (patch) => {
    setErrorMessage('');
    try {
      await saveSettings(patch);
    } catch (error) {
      setErrorMessage(error.message);
    }
  };
  const updatePrompt = (id, patch) => save({ prompts: settings.prompts.map((prompt) => (prompt.id === id ? { ...prompt, ...patch } : prompt)) });

  return (
    <div className="stats-page">
      <TitleRow>설정</TitleRow>
      {errorMessage && <Banner status="error" role="alert" title={errorMessage} />}

      <section className="stats-section">
        <h3>화면</h3>
        <SettingRow name="화면 크기" hint="화면 전체 배율">
          <Selector
            label="화면 크기"
            isLabelHidden
            width="100%"
            options={UI_ZOOM_CHOICES.map((zoom) => ({ value: String(zoom), label: `${Math.round(zoom * 100)}%${zoom === 1 ? ' (기본)' : ''}` }))}
            value={String(uiZoom)}
            onChange={(value) => setUiZoom(Number(value))}
          />
        </SettingRow>
        <SettingRow name="글 양" hint="간결: 보조 설명·빈 화면 안내를 숨김 / 자세히: 모두 표시">
          <Selector
            label="글 양"
            isLabelHidden
            width="100%"
            options={[{ value: 'compact', label: '간결 (기본)' }, { value: 'detailed', label: '자세히' }]}
            value={uiDensity}
            onChange={setUiDensity}
          />
        </SettingRow>
        <SettingRow name="화면 테마" hint="Astryx: Astryx 디자인 시스템 neutral 다크 색 / 미드나이트: 이전 기본, 표면 밝기와 그림자로 영역 구분 / 클래식: 그 이전 색">
          <Selector
            label="화면 테마"
            isLabelHidden
            width="100%"
            options={[{ value: 'astryx', label: 'Astryx (기본)' }, { value: 'midnight', label: '미드나이트' }, { value: 'classic', label: '클래식' }]}
            value={uiTheme}
            onChange={setUiTheme}
          />
        </SettingRow>
        <SettingRow name="화면 밀도" hint="목록 행 높이·로그 간격·글자 크기를 함께 바꿈">
          <Selector
            label="화면 밀도"
            isLabelHidden
            width="100%"
            options={[{ value: 'compact', label: '촘촘' }, { value: 'normal', label: '보통 (기본)' }, { value: 'comfy', label: '편안' }]}
            value={uiSpacing}
            onChange={setUiSpacing}
          />
        </SettingRow>
        <p className="form-hint">이 브라우저에만 저장됩니다.</p>
      </section>

      <section className="stats-section">
        <h3>실행 설정</h3>
        <SettingRow name="동시에 실행할 작업 수" hint="한도를 넘는 새 작업은 `대기` 로 들어가 순서대로 시작. 사용량 한도를 아끼려면 1~2개 권장">
          <Selector
            label="동시에 실행할 작업 수"
            isLabelHidden
            width="100%"
            options={[1, 2, 3, 4, 5, 6, 8, 10].map((count) => ({ value: String(count), label: `${count}개` }))}
            value={String(settings.maxConcurrent)}
            onChange={(value) => save({ maxConcurrent: Number(value) })}
          />
        </SettingRow>
        <SettingToggle label="같은 프로젝트는 한 번에 하나씩 (독립 작업 공간 작업은 예외)" checked={Boolean(settings.oneTaskPerProject)} onChange={(checked) => save({ oneTaskPerProject: checked })} />
        <SettingToggle label="작업이 끝나면 소리로 알림" checked={Boolean(notifySound)} onChange={setNotifySound} />
        <SettingRow name="작업이 끝나면 자동 이동" hint="이 브라우저에만 저장" title="직접 중단한 작업과 허브 대화는 이동하지 않고, 입력 중이거나 확인 창이 떠 있으면 아무것도 하지 않습니다. 다른 작업을 보는 중이면 그대로 둡니다. 이 브라우저에만 저장">
          <Selector
            label="작업이 끝나면 자동 이동"
            isLabelHidden
            width="100%"
            options={AUTO_OPEN_RESULT_CHOICES.map(([value, label]) => ({ value, label }))}
            value={autoOpenResult}
            onChange={setAutoOpenResult}
          />
        </SettingRow>
        <SettingToggle label="새 작업 제목을 AI(haiku)로 요약 (끄면 작업 내용 첫 줄을 제목으로 쓰고 호출하지 않음. 30자 이하 한 줄 요청은 켜 있어도 호출하지 않음)" checked={settings.autoTitle !== false} onChange={(checked) => save({ autoTitle: checked })} />
        <SettingToggle
          label="읽기 전용 탐색 서브에이전트는 가벼운 모델(haiku)로 실행"
          title="작업 폴더·사용자 .claude/agents 의 서브에이전트 중 파일 수정 도구가 없고 model 을 정하지 않은 것(예: findsa)을 같은 정의에 haiku 로 덮어써 실행합니다. 허브 목적별 서브에이전트는 이미 모델을 정해 둠. 다음 턴부터 적용"
          checked={settings.lightExploreSubagents !== false}
          onChange={(checked) => save({ lightExploreSubagents: checked })}
        />
        <CodexModelIdsField modelIds={settings.codexModelIds ?? []} onSave={(codexModelIds) => save({ codexModelIds })} />
      </section>

      <ProjectOrderSection settings={settings} save={save} />
      <AutomationSection settings={settings} save={save} />
      <NotifySection settings={settings} save={save} />

      {/* 저장하면 서버가 새 분야에 id 를 붙여 돌려주므로 key 로 편집 상태를 새로 시작 */}
      <CategoriesEditor key={JSON.stringify(settings.categories ?? [])} categories={settings.categories ?? []} onSave={(categories) => save({ categories })} />
      <MemoryProposalList onResidentCreated={onSettingsChanged} />

      <section className="stats-section">
        <h3>내 프롬프트 ({settings.prompts.length})</h3>
        {settings.prompts.length === 0 && <p className="form-hint">새 작업 화면의 `☆ 내 프롬프트로 저장` 으로 자주 쓰는 요청을 저장할 수 있습니다.</p>}
        {settings.prompts.map((prompt) => (
          <div key={prompt.id} className="saved-prompt-row">
            <PromptTitleInput title={prompt.title} onRename={(title) => updatePrompt(prompt.id, { title })} />
            <span className="saved-prompt-preview" title={prompt.text}>{prompt.text.split('\n')[0]}</span>
            <Button size="sm" variant="ghost" icon={<Icon name="trash" size={14} />} label="삭제" onClick={() => save({ prompts: settings.prompts.filter((candidate) => candidate.id !== prompt.id) })} />
          </div>
        ))}
      </section>
    </div>
  );
}
