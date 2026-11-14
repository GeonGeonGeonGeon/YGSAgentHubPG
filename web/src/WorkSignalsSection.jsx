import React, { useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import * as api from './api.js';

const DAY_CHOICES = [3, 7, 14, 30];
const PROVIDER_NAMES = { claude: 'Claude', codex: 'Codex' };

const percent = (ratio) => (ratio == null ? '-' : `${Math.round(ratio * 100)}%`);
const lastSegment = (dir) => String(dir).split(/[\\/]/).filter(Boolean).at(-1) ?? dir;

function CodegraphBlock({ usage }) {
  return (
    <div className="diag-block">
      <h4>코드그래프 활용도</h4>
      <ul className="token-list">
        {Object.entries(usage.totals).map(([provider, value]) => (
          <li key={provider} title="codegraph ÷ (codegraph + 검색 + 읽기). 셸로 한 grep·rg·cat·Get-Content 도 검색·읽기로 셈">
            <b>{PROVIDER_NAMES[provider]}</b> {percent(value.ratio)} · codegraph {value.codegraph} · 검색 {value.search} · 읽기 {value.read} (작업 {value.sessions}개)
          </li>
        ))}
      </ul>
      {usage.byDay.length > 0 && (
        <>
          <h4>날짜별 (두 AI 합계)</h4>
          <ul className="token-list">
            {usage.byDay.map((day) => <li key={day.day}><b>{percent(day.ratio)}</b> {day.day.slice(5)} · codegraph {day.codegraph} · 검색 {day.search} · 읽기 {day.read}</li>)}
          </ul>
        </>
      )}
      <h4>색인이 있는데 codegraph 를 적게 쓴 작업</h4>
      {usage.lowUse.length
        ? <ul className="token-list">{usage.lowUse.map((row) => <li key={`${row.id}:${row.provider}`} title={row.title}><b>{percent(row.ratio)}</b> {PROVIDER_NAMES[row.provider]} · {row.title} (검색 {row.search} · 읽기 {row.read} · codegraph {row.codegraph})</li>)}</ul>
        : <p className="form-hint">없음 (색인 있는 프로젝트에서 검색·읽기 5번 이상 한 작업 기준)</p>}
    </div>
  );
}

function FindingsBlock({ findings, busy, onCreate }) {
  return (
    <div className="diag-block">
      <h4>반복 지적 → 린트 규칙</h4>
      <p className="form-hint">검토 피드백 지적 {findings.total}개 중 유형 분류 {findings.total - findings.uncategorized}개. 지적 3개 이상·작업 2개 이상인 유형에 규칙 작업을 제안합니다.</p>
      {findings.categories.length
        ? (
          <ul className="token-list">
            {findings.categories.map((category) => (
              <li key={category.id} title={category.examples.map((example) => `${example.title} — ${example.sessionTitle}`).join('\n')}>
                <b>{category.count}개</b> {category.label} (작업 {category.sessions}개)
                {category.suggested && <Button size="sm" variant="ghost" label="린트 규칙 작업 만들기" tooltip={`${category.project} 에 작업으로 만듦`} isDisabled={busy} onClick={() => onCreate('lint', category.id)} />}
              </li>
            ))}
          </ul>
        )
        : <p className="form-hint">없음</p>}
    </div>
  );
}

function MapGapsBlock({ gaps, busy, onCreate }) {
  return (
    <div className="diag-block">
      <h4>지도 빈틈 → 새 시스템 지도 초안</h4>
      <p className="form-hint">시스템 지도(docs/maps)가 있는 프로젝트에서 고쳤는데 어느 지도 글에도 경로가 안 나오는 파일을 폴더별로 셉니다. 작업 3개 이상에서 고친 폴더에 지도 초안 작업을 제안합니다.</p>
      {gaps.length
        ? (
          <ul className="token-list">
            {gaps.map((gap) => (
              <li key={gap.key} title={`${gap.project}\n${gap.files.map((file) => `${file.file} (작업 ${file.sessions}개)`).join('\n')}`}>
                <b>작업 {gap.sessions}개</b> {lastSegment(gap.project)}/{gap.dir === '.' ? '' : gap.dir} · 파일 {gap.fileCount}개 ({gap.files.slice(0, 3).map((file) => file.file.split('/').at(-1)).join(', ')}{gap.fileCount > 3 ? ' …' : ''})
                {gap.suggested && <Button size="sm" variant="ghost" label="지도 초안 작업 만들기" tooltip="작업으로 만듦: 기존 지도에 넣을지 새 지도를 만들지 AI 가 정해 작성" isDisabled={busy} onClick={() => onCreate('map', gap.key)} />}
              </li>
            ))}
          </ul>
        )
        : <p className="form-hint">없음</p>}
    </div>
  );
}

// 통계 화면 `작업 신호` (server/work-signals.js): 지침 효과·반복 실수·지도 빈틈을 집계하고 제안 작업을 만듦
export function WorkSignalsSection({ onCreated }) {
  const [days, setDays] = useState(7);
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const run = async (action) => {
    setBusy(true);
    setErrorMessage('');
    try {
      await action();
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setBusy(false);
    }
  };
  const load = () => run(async () => setReport(await api.fetchWorkSignals(days)));
  const create = (kind, key) => run(async () => onCreated(await api.createWorkSignalTask(kind, key, report?.days ?? days)));

  return (
    <section className="stats-section diag-section">
      <h3>작업 신호</h3>
      <p className="form-hint">최근 작업 기록에서 codegraph 사용 비율, 반복되는 검토 지적 유형, 시스템 지도에 없는 자주 고친 파일을 모델 호출 없이 셉니다. 제안 버튼은 그 프로젝트에 작업을 만들어 바로 실행합니다.</p>
      <div className="timeline-controls">
        <HStack gap={1.5} vAlign="center">
          <span aria-hidden="true">기간</span>
          <Selector
            size="sm"
            label="기간"
            isLabelHidden
            options={DAY_CHOICES.map((value) => ({ value: String(value), label: `최근 ${value}일` }))}
            value={String(days)}
            onChange={(value) => setDays(Number(value))}
          />
        </HStack>
        <Button size="sm" label={report ? '다시 집계' : '집계 보기'} isDisabled={busy} onClick={load} />
      </div>
      {errorMessage && <Banner status="error" role="alert" title={errorMessage} />}
      {report && (
        <div className="diag-grid">
          <CodegraphBlock usage={report.codegraph} />
          <FindingsBlock findings={report.findings} busy={busy} onCreate={create} />
          <MapGapsBlock gaps={report.mapGaps} busy={busy} onCreate={create} />
        </div>
      )}
    </section>
  );
}
