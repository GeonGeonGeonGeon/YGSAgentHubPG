import React, { useEffect, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import * as api from './api.js';
import { formatDuration } from './util.js';

const DAY_CHOICES = [3, 7, 14, 30];
const STATUS_NAMES = { completed: '완료', failed: '실패', stopped: '중단', blocked: '선행 실패', queued: '대기', running: '실행 중', preparing: '준비' };

function Counted({ title, entries }) {
  return (
    <div className="diag-block">
      <h4>{title}</h4>
      {entries.length
        ? <ul className="token-list">{entries.map((entry) => <li key={entry.key} title={entry.examples?.join('\n')}><b>{entry.count}회</b> {entry.key}</li>)}</ul>
        : <p className="form-hint">없음</p>}
    </div>
  );
}

// 통계 화면의 `허브 자기 진단`: 최근 기록 집계(server/diagnostics.js)를 보고, AI 에게 원인 분석·개선안(하위 작업 제안)을 맡김
export function DiagnosticsSection({ onCreated }) {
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
  const load = () => run(async () => setReport(await api.fetchDiagnostics(days)));
  const analyze = () => run(async () => onCreated(await api.analyzeDiagnostics(days)));
  // 허브 자율 개선 루프 (server/improve-loop.js): 한 바퀴 = 진단 + 아이디어 백로그로 개선 하나를 골라 바로 구현하는 허브 작업
  const [loop, setLoop] = useState(null);
  useEffect(() => { api.fetchImproveLoop().then(setLoop).catch(() => {}); }, []);
  const startLoop = () => run(async () => {
    const session = await api.startImproveLoop(days);
    setLoop(await api.fetchImproveLoop());
    onCreated(session);
  });
  const stopLoop = () => run(async () => setLoop(await api.stopImproveLoop()));
  const rate = report && report.toolFailureRate.calls ? Math.round((report.toolFailureRate.failures / report.toolFailureRate.calls) * 100) : 0;

  return (
    <section className="stats-section diag-section">
      <h3>허브 자기 진단</h3>
      <p className="form-hint">최근 작업 기록·서버 오류를 모아 실패 유형·도구 실패·느린 작업·반복 읽기를 집계합니다. `AI 개선안 받기` 는 이 보고서를 받은 허브 관리 작업(파일 수정 없이 분석)을 만들고, 개선안은 그 작업의 하위 작업 제안으로 올라와 승인한 것만 실행됩니다.</p>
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
        <Button size="sm" label={report ? '다시 진단' : '진단 보기'} isDisabled={busy} onClick={load} />
        <Button size="sm" variant="primary" label="AI 개선안 받기" tooltip="보고서를 넣은 허브 관리 작업을 대기열에 추가하고 그 작업 화면으로 이동" isDisabled={busy} onClick={analyze} />
        <Button
          size="sm"
          label={loop?.active ? '자율 개선 다음 바퀴 지금 시작' : '자율 개선 루프 시작'}
          tooltip="진단 보고서와 아이디어 백로그로 개선 하나를 골라 구현하는 허브 관리 작업을 만들고 루프를 켭니다"
          isDisabled={busy}
          onClick={startLoop}
        />
        {loop?.active && <Button size="sm" variant="ghost" label="루프 멈춤" isDisabled={busy} onClick={stopLoop} />}
      </div>
      <p className="form-hint">
        자율 개선 루프: AI 가 진단 → 아이디어 고르기 → 구현을 하고, 사람은 결과 <b>완료 처리</b>만 합니다. 결과를 완료 처리하면 루프가 켜져 있는 동안 다음 바퀴를 자동으로 만듭니다. 서버 변경은 재시작해야 적용됩니다.
        {loop && ` 지금: ${loop.active ? `켜짐 · ${loop.round}회차까지 만듦` : `꺼짐${loop.round ? ` · 지난 ${loop.round}회차` : ''}`}`}
      </p>
      {errorMessage && <Banner status="error" role="alert" title={errorMessage} />}
      {report && (
        <>
          <p className="timeline-summary">
            작업 {report.tasks.total}개 ({Object.entries(report.tasks.statusCounts).map(([status, count]) => `${STATUS_NAMES[status] ?? status} ${count}`).join(' · ') || '없음'}) · 허브 대화 {report.tasks.hubConversations}개
            · Codex 판정 {Object.entries(report.verdicts).map(([verdict, count]) => `${verdict} ${count}`).join(' · ') || '없음'}
            · 도구 실패 {report.toolFailureRate.failures}/{report.toolFailureRate.calls} ({rate}%)
          </p>
          <div className="diag-grid">
            <Counted title="실패한 작업의 마지막 오류" entries={report.failureReasons} />
            <Counted title="실패한 도구 실행" entries={report.toolFailures} />
            <Counted title="자동 확인 실패" entries={report.autoCheckFailures} />
            <Counted title="진행 중 경고" entries={report.stageNotes} />
            <Counted title="서버 오류·경고 (이번 실행)" entries={report.serverErrors} />
            <Counted title="서버 로그 오류 줄" entries={report.logErrors} />
            <div className="diag-block">
              <h4>목적별 평균</h4>
              <ul className="token-list">{report.purposes.map((entry) => <li key={entry.purpose}><b>{entry.count}개</b> {entry.purpose} · 실행 {formatDuration(entry.avgRunMs)} · 대기 {formatDuration(entry.avgWaitMs)} · ${entry.avgCost.toFixed(2)}</li>)}</ul>
            </div>
            <div className="diag-block">
              <h4>여러 번 다시 읽은 파일</h4>
              {report.repeatedReads.length
                ? <ul className="token-list">{report.repeatedReads.map((entry) => <li key={entry.file} title={entry.file}><b>{entry.count}번</b> {entry.file.split(/[\\/]/).at(-1)}</li>)}</ul>
                : <p className="form-hint">없음</p>}
            </div>
          </div>
          <details className="panel-result-full">
            <summary>AI 에게 넘길 보고서 원문</summary>
            <pre className="diag-markdown">{report.markdown}</pre>
          </details>
        </>
      )}
    </section>
  );
}
