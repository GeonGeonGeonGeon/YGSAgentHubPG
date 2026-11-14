import React, { useState } from 'react';
import { DONE_STAGE, STAGES, progressStageOf, stageOf, waitKindOf } from '../../shared/workflow.js';
import { checklistProgress, checklistStepProgress, isOpenItem } from './checklist-model.js';
import { hasChecklist } from './TaskChecklist.jsx';

// 진행단계 가로 점선: 대기 → 분석 → 계획 → 구현 → 검증 → 완료. 지나온 단계는 채운 점, 지금 단계는 강조
const TRACK = [...STAGES, DONE_STAGE];
const STATUS_TONES = { running: 'running', failed: 'problem', blocked: 'problem', stopped: 'paused', waiting: 'paused' };
function stageTrack(session) {
  if (stageOf(session) === 'done') return { index: TRACK.length - 1, finished: true };
  // 실행이 끝나 결과 확인(완료 처리)을 기다리면 마지막 점에 둠. 질문으로 끝나 답(승인)을 기다리면 마지막 단계에 멈춤 표시
  const reply = waitKindOf(session) === 'reply';
  if (session.status === 'completed' && !reply) return { index: TRACK.length - 1, tone: 'awaiting' };
  if (['queued', 'preparing'].includes(session.status)) return { index: 0, tone: '' };
  const reached = progressStageOf(session);
  return { index: reached ? TRACK.findIndex((item) => item.id === reached) : 0, tone: reply ? 'paused' : STATUS_TONES[session.status] ?? '' };
}

function StageTrack({ session }) {
  const { index, finished, tone } = stageTrack(session);
  return (
    <ol className="progress-track stage-track" aria-label="진행단계 (자동 표시)">
      {TRACK.map((item, i) => {
        const state = finished || i < index ? 'passed' : i === index ? 'current' : 'future';
        const label = item.id === DONE_STAGE.id && tone === 'awaiting' ? '완료 대기'
          : state === 'current' && waitKindOf(session) === 'reply' ? `${item.label}·승인 대기` : item.label;
        return (
          <li key={item.id} className={`track-${state}${state === 'current' && tone ? ` track-${tone}` : ''}`} aria-current={state === 'current' ? 'step' : undefined}
            title={`${item.hint}\n실행 상태에 따라 자동 표시${tone === 'awaiting' && state === 'current' ? '\n결과를 확인한 뒤 완료 처리 버튼으로 마무리하세요' : ''}`}>
            <span className="track-dot" aria-hidden="true" />
            <span className="track-label">{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

// 세부 체크리스트 가로 점선: 항목마다 번호 점(완료는 ✓). 점을 누르면 아래 줄에 그 항목, 안 누르면 지금 항목을 보여줌
function ChecklistTrack({ session }) {
  const [picked, setPicked] = useState(null);
  if (!hasChecklist(session)) return null;
  const items = session.checklist ?? [];
  if (!items.length) return <p className="progress-caption">세부 작업 {session.status === 'running' ? '정리 중' : '준비 전'}</p>;
  // 점 하나 = 큰 항목 하나라 개수도 큰 항목 기준 (모든 화면 공통 checklistProgress, 세부 작업 단위는 툴팁에)
  const { done, total } = checklistProgress(items);
  const steps = checklistStepProgress(items);
  const interrupted = ['failed', 'stopped'].includes(session.status);
  const stateText = (item) => item.source === 'report' ? '추정' : item.status === 'done' ? '완료' : item.status === 'blocked' ? '막힘' : item.status === 'cancelled' ? '제외'
    : item.status === 'in_progress' ? (interrupted ? '중단됨' : session.status === 'running' ? '진행 중' : '미완료') : '대기';
  const focus = items.find((item) => item.id === picked) ?? items.find((item) => item.status === 'in_progress')
    ?? items.find((item) => item.status === 'blocked') ?? items.find((item) => isOpenItem(item));
  return (
    <>
      <div className="progress-row">
        <span className="progress-count" title={`에이전트 보고 기준 완료한 항목 수 (세부 작업 ${steps.done}/${steps.total}. 남은 시간·검증 통과율 아님)`}>항목 {done}/{total}</span>
        <ol className="progress-track checklist-track" aria-label={`항목 ${total}개 중 ${done}개 완료`}>
          {items.map((item, i) => (
            <li key={item.id} className={`checklist-${item.status}${interrupted ? ' checklist-interrupted' : ''}`}>
              <button type="button" className={`track-dot${focus === item ? ' track-focus' : ''}`} aria-pressed={picked === item.id}
                title={`${i + 1}. ${item.label} · ${stateText(item)}`} aria-label={`${i + 1}번 ${item.label} ${stateText(item)}`}
                onClick={() => setPicked(picked === item.id ? null : item.id)}>{item.status === 'done' ? '✓' : i + 1}</button>
            </li>
          ))}
        </ol>
      </div>
      <p className="progress-caption" role="status">
        {focus ? <>{items.indexOf(focus) + 1}. {focus.label} <span className="form-hint">· {stateText(focus)}</span></> : '모든 항목 완료'}
      </p>
    </>
  );
}

// 작업 화면 머리 아래 진행단계·체크리스트 점선 (이어할 일 메모는 2026-11-13 사용자 요청으로 제거)
export function TaskWorkflow({ session }) {
  return <section className="task-workflow" aria-label="작업 진행">
    <div className="progress-strip">
      <StageTrack session={session} />
      <div className="progress-checklist"><ChecklistTrack session={session} /></div>
    </div>
  </section>;
}
