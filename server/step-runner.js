// 체크리스트 단계 실행기 (작업 옵션 stepRunner, 계획 먼저와 함께): 계획을 승인하면 구현을 긴 턴 하나로 돌리지 않고
// 체크리스트 항목마다 짧은 턴을 따로 실행. 항목마다 허브 자동 확인(Unity 컴파일·테스트 명령, runAutoChecks)을 통과해야 다음 항목으로 넘어가고,
// 확인 통과와 별개로 AI 가 그 항목을 done 으로 보고해야 통과. 진행도 = 통과한 항목 수 (session.stepRun)
// 다음 항목은 단계마다 다시 고름(실행 중 추가된 항목 반영, dependsOn 선행 항목이 끝난 항목만, 이번 요청 checklistRound 항목만)
// 모든 항목을 마치면 단계별 보고를 합쳐 평소처럼 Codex 검증. 확인 실패·질문·중단이면 그 자리에서 멈추고 사용자에게 넘김
import { endsWithQuestion } from '../shared/questions.js';
import { depsMet } from './checklist.js';

const PLAN_APPROVED_STEP_INTRO = '계획을 승인합니다. 이번 구현은 허브가 체크리스트 항목마다 턴을 나눠 하나씩 지시합니다.';

export function stepPrompt(item, { position, total, first }) {
  const files = item.files?.length ? ` 대상 파일: ${item.files.join(', ')}.` : '';
  const acceptance = item.acceptance ? ` 완료 조건: ${item.acceptance}.` : '';
  return [
    first && PLAN_APPROVED_STEP_INTRO,
    `[단계 ${position}/${total}] 이번 턴에는 체크리스트 항목 "${item.label}"(id: ${item.id}) 만 구현하세요.${acceptance}${files}`,
    '다른 항목은 건드리지 마세요(허브가 다음 턴에 따로 지시합니다). 끝나면 체크리스트에서 이 항목을 done 으로 보고하고 evidence 를 채운 뒤, 최종 보고는 이 항목 기준으로 짧게(## 변경 사항·## 검증 결과·## 남은 문제) 쓰세요. 허브가 이어서 컴파일·테스트 같은 완료 확인을 돌립니다.',
  ].filter(Boolean).join('\n');
}

// deps: { sessions, adapterOf(session), workerTurnOptions(session), runAutoChecks(session, work), verifyWithCodex(session, work), onChange }
export function createStepRunner({ sessions, adapterOf, workerTurnOptions, runAutoChecks, verifyWithCodex, onChange }) {
  // 이번 요청(checklistRound)의 항목만 대상. 허브가 결과 보고에서 추정한 항목(source 'report')은 실행하지 않음
  const scopeOf = (session) => (session.checklist ?? []).filter((item) => item.source !== 'report'
    && (session.checklistRound === undefined || item.round === undefined || item.round === session.checklistRound));
  const isFinished = (item) => ['done', 'cancelled'].includes(item.status);

  // 남은(완료 안 된) 항목이 있으면 단계 실행 결과 Promise, 없으면 null (호출한 쪽이 평소 구현 턴으로)
  function run(session) {
    const scope = scopeOf(session);
    const open = scope.filter((item) => !isFinished(item));
    if (!open.length) return null;
    return runSteps(session, scope.length - open.length);
  }

  async function runSteps(session, alreadyDone) {
    const stage = (text, extra) => sessions.appendEvent(session, { kind: 'stage', text, ...extra }, onChange);
    const stepRun = { total: scopeOf(session).length, passed: alreadyDone, currentId: null, failedId: null, results: [], startedAt: new Date().toISOString() };
    session.stepRun = stepRun;
    const update = (patch) => {
      Object.assign(stepRun, patch);
      session.stepRun = { ...stepRun };
      sessions.publish(session, onChange, { touch: false });
    };
    const stop = (result, patch = {}) => {
      update({ currentId: null, ...patch });
      sessions.settleTurn(session, onChange);
      return result;
    };
    stage(`단계 실행 시작: 체크리스트 ${stepRun.total - alreadyDone}개 항목을 하나씩 실행하고 항목마다 완료 확인을 통과해야 다음으로 넘어갑니다`);
    const reports = [];
    // 다음 항목은 매 단계 다시 고름: 실행 중 추가·변경된 항목을 반영하고, 선행 항목(dependsOn)이 끝난 항목만
    const attempted = new Set();
    for (let index = 0; ; index += 1) {
      const scope = scopeOf(session);
      const open = scope.filter((candidate) => !isFinished(candidate) && !attempted.has(candidate.id));
      if (!open.length) break;
      const item = open.find((candidate) => depsMet(candidate, session.checklist ?? []));
      if (!item) {
        stage(`단계 실행: 남은 항목 ${open.length}개가 모두 끝나지 않은 선행 항목(dependsOn)을 기다려 멈췄습니다. 선행 관계를 확인한 뒤 지시를 보내 이어가세요`);
        return stop({ status: 'completed', held: true, resultText: reports.join('\n\n') }, { failedId: open[0].id });
      }
      attempted.add(item.id);
      const position = scope.filter(isFinished).length + 1;
      const total = scope.length;
      update({ currentId: item.id, total });
      // 첫 단계는 사용자 지시(계획 승인)로 기록해 변경 파일·Codex 검증 범위의 시작점이 되게 하고, 이후 단계는 허브 지시(relay)로
      const work = await sessions.runTurn(session, adapterOf(session), stepPrompt(item, { position, total, first: index === 0 }), onChange,
        `${index === 0 ? '계획 승인: 단계 실행 · ' : ''}단계 ${position}/${total}: ${item.label}`,
        index === 0 ? {} : { relay: 'answer', relayKind: 'step', relayFrom: 'agenthub' },
        { holdOpen: true, keepChecklist: true, runOptions: workerTurnOptions(session) });
      if (!work.held) return stop(work);
      const checked = await runAutoChecks(session, work);
      if (!checked.held) return stop(checked);
      if (endsWithQuestion(checked.resultText)) {
        stage(`단계 실행: "${item.label}" 단계가 질문으로 끝나 멈췄습니다. 답을 보내면 평소 방식으로 이어서 진행합니다`, { reviewDeferred: true });
        return stop(checked);
      }
      const failures = (session.autoChecks ?? []).filter((check) => !check.ok && !check.skipped);
      const checksRan = (session.autoChecks ?? []).some((check) => !check.skipped);
      const reportedDone = (session.checklist ?? []).find((candidate) => candidate.id === item.id)?.status === 'done';
      // 자동 확인을 통과해도 그 항목의 완료 보고가 있어야 통과 (다른 항목의 확인 성공만으로 넘어가지 않게)
      const state = failures.length ? 'failed' : reportedDone ? 'passed' : 'unconfirmed';
      const checks = failures.length
        ? failures.map((check) => `${check.name} ${check.summary}`).join(' · ')
        : `${checksRan ? '자동 확인 통과' : '자동 확인 없음'} · ${reportedDone ? 'AI 완료 보고' : '완료 보고 없음'}`;
      reports.push(`### 단계 ${position}/${total}: ${item.label}\n${checked.resultText ?? ''}`);
      update({ results: [...stepRun.results, { id: item.id, label: item.label, state, checks }], passed: stepRun.passed + (state === 'passed' ? 1 : 0) });
      // 확인 실패, 또는 확인도 없고 완료 보고도 없으면 통과가 아니므로 다음 항목으로 넘어가지 않음
      if (state !== 'passed') {
        stage(state === 'failed'
          ? `단계 실행: "${item.label}" 의 완료 확인(${checks})이 고친 뒤에도 실패해 다음 항목으로 넘어가지 않습니다. 확인 후 지시를 보내 이어가세요`
          : `단계 실행: "${item.label}" 을 AI 가 완료로 보고하지 않아(${checks}) 다음 항목으로 넘어가지 않습니다. 확인 후 지시를 보내 이어가세요`);
        return stop(checked, { failedId: item.id });
      }
      stage(`단계 ${position}/${total} 통과: ${item.label} (${checks})`);
    }
    update({ currentId: null, finishedAt: new Date().toISOString() });
    return verifyWithCodex(session, { status: 'completed', held: true, resultText: reports.join('\n\n') });
  }

  return { run };
}
