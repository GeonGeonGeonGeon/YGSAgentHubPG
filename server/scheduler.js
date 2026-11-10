import * as sessions from './sessions.js';
import { holdsNoWorkspace, isWorktreeClosing, workspaceConflict, workspaceKey } from './subtasks.js';

// 동시 실행 한도에 포함되는 작업 종류. 허브 대화는 제외
const COUNTED_KINDS = new Set(['single']);

// 대기열 순서: 만든 시각, 같은 밀리초면 id. 스케줄러와 runBlocker 가 같은 순서로 범위 선점을 판단하게 함
const queueOrder = (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

// 선행 작업 상태로 시작 가능 여부 판단: ready | waiting | failed
// 이미 시작했던 작업의 대기 지시(launch.followUp)는 선행 조건을 다시 보지 않음
export function dependencyState(session) {
  if (!session.dependsOn || session.ignoreDependency || session.launch?.followUp) return 'ready';
  const dependency = sessions.getSession(session.dependsOn);
  // 선행 작업 기록이 삭제됐으면 기다릴 대상이 없으므로 진행
  if (!dependency) return 'ready';
  // 계획 먼저 작업이 계획만 세우고 승인을 기다리는 완료(planPending)는 아직 구현 전이라 기다림
  if (dependency.status === 'completed' && !dependency.planPending) return 'ready';
  if (dependency.status === 'completed') return 'waiting';
  if (['failed', 'stopped', 'blocked'].includes(dependency.status)) return 'failed';
  return 'waiting';
}

// 이미 만들어진 작업을 다시 실행(재시도·추가 지시)해도 되는지 검사
// 새 작업은 스케줄러가 한도를 지키지만, 재개는 스케줄러를 거치지 않아 같은 폴더 동시 수정·한도 초과가 생길 수 있음
// 자기 자신은 제외. 막히면 사유 문자열, 괜찮으면 null
// 읽기 전용·계획 단계 하위 작업(holdsNoWorkspace)은 파일을 고치지 않으므로 같은 작업 공간·같은 폴더 규칙에서 양쪽 모두 빠짐 (동시 실행 한도는 지킴)
// 수정 범위(options.paths)가 겹치지 않는 하위 작업끼리도 같은 작업 공간에서 함께 실행 (workspaceConflict)
// 같은 폴더 하나씩(oneTaskPerProject)은 다른 묶음 사이 규칙. 같은 묶음 안은 작업 공간 잠금이 맡음
// implementing: 계획 승인으로 구현을 시작하려는 검사. 아직 planPending 이라도 계획 단계로 보지 않음
export function runBlocker(rawSession, { maxConcurrent, oneTaskPerProject }, { implementing = false } = {}) {
  const session = implementing ? { ...rawSession, planPending: false } : rawSession;
  if (isWorktreeClosing(session)) return '이 작업(또는 부모 작업)의 독립 작업 공간을 정리하는 중입니다. 정리가 끝난 뒤 다시 시도하세요';
  const readOnly = holdsNoWorkspace(session);
  // 부모·하위 작업이 같은 작업 공간에서 범위가 겹치면 허브 관리 작업·설정과 무관하게 하나씩
  const sameWorkspace = sessions.listSessions()
    .find((candidate) => COUNTED_KINDS.has(candidate.kind) && candidate.status === 'running' && candidate.id !== session.id && workspaceConflict(candidate, session));
  if (sameWorkspace) return `같은 작업 공간에서 수정 범위가 겹치는 부모·하위 작업("${sameWorkspace.title}")이 실행 중입니다. 그 작업이 끝난 뒤 다시 시도하세요`;
  // 스케줄러처럼 먼저 만든 겹치는 대기 작업(시작 조건이 된 것)이 범위를 선점하므로 재실행도 앞지르지 않음
  const reserved = sessions.listSessions()
    .find((candidate) => candidate.status === 'queued' && candidate.id !== session.id && queueOrder(candidate, session) < 0
      && workspaceConflict(candidate, session) && dependencyState(sessions.getSession(candidate.id)) === 'ready');
  if (reserved) return `먼저 만든 하위 작업("${reserved.title}")이 겹치는 수정 범위를 기다리는 중입니다. 그 작업이 시작해 끝난 뒤 다시 시도하세요`;
  // 허브 관리 작업은 한도·같은 폴더 규칙 없이 병렬 실행
  if (session.hubTask) return null;
  const others = sessions.listSessions()
    .filter((candidate) => COUNTED_KINDS.has(candidate.kind) && !candidate.hubTask && candidate.status === 'running' && candidate.id !== session.id);
  if (oneTaskPerProject && !readOnly) {
    const sameFolder = others.find((candidate) => candidate.cwd === session.cwd && !holdsNoWorkspace(candidate) && workspaceKey(candidate) !== workspaceKey(session));
    if (sameFolder) return `같은 프로젝트의 다른 작업("${sameFolder.title}")이 실행 중입니다. 같은 폴더를 동시에 고치지 않도록, 그 작업이 끝난 뒤 다시 시도하세요`;
  }
  if (others.length >= maxConcurrent) {
    return `동시 실행 한도(${maxConcurrent}개)가 찼습니다. 실행 중인 작업이 끝난 뒤 다시 시도하거나 🛠 설정에서 한도를 올리세요`;
  }
  return null;
}

// queued 작업을 생성순으로 보며 한도·프로젝트 중복·선행 작업 조건을 만족하면 시작
// startNow 가 켜진 작업은 한도를 무시하고 바로 시작. 단 부모·하위 작업의 같은 작업 공간 잠금(workspaceKey)은 항상 지킴
// 읽기 전용·계획 단계 하위 작업은 잠금·같은 폴더 규칙을 잡지도 기다리지도 않음 (동시 실행 한도·선행 작업은 지킴)
// 수정 범위가 겹치지 않는 하위 작업은 같은 작업 공간에서도 함께 시작. 겹치면 만든 순서대로:
// 시작 조건이 된(선행 작업 끝남) 대기 작업이 못 시작하면 그 범위를 선점해, 뒤에 만든 겹치는 작업이 앞지르지 못하게 함
// isHeld: 사용량 한도 보류 중이면 참 (usage-guard.js). 보류 중에는 startNow 작업만 시작
export function createScheduler({ readSettings, start, block, isPaused = () => false, isHeld = () => false }) {
  let scheduled = false;

  function run() {
    // 빌드·재시작 준비 중에는 대기 작업을 새로 시작하지 않음
    if (isPaused()) return;
    const held = isHeld();
    const { maxConcurrent, oneTaskPerProject } = readSettings();
    const all = sessions.listSessions();
    const running = all.filter((session) => COUNTED_KINDS.has(session.kind) && session.status === 'running');
    // 작업 공간 범위를 잡은 작업: 실행 중(허브 관리 작업 포함) + 이번 틱에 시작했거나 순서를 기다리며 선점한 대기 작업
    const holders = [...running];
    // 같은 폴더 하나씩 규칙 대상: 허브 관리·읽기 전용 작업 제외. 같은 묶음끼리는 holders 가 판단
    const folderUsers = running.filter((session) => !session.hubTask && !holdsNoWorkspace(session));
    const otherTaskInFolder = (session) => folderUsers.some((other) => other.cwd === session.cwd && workspaceKey(other) !== workspaceKey(session));
    let runningCount = running.filter((session) => !session.hubTask).length;
    const queued = all.filter((session) => session.status === 'queued').sort(queueOrder);

    for (const summary of queued) {
      const session = sessions.getSession(summary.id);
      const dependency = dependencyState(session);
      if (dependency === 'failed') {
        block(session);
        continue;
      }
      if (dependency === 'waiting') continue;
      const readOnly = holdsNoWorkspace(session);
      const waiting = (held && !session.startNow)
        || holders.some((holder) => workspaceConflict(holder, session)) || isWorktreeClosing(session)
        || (!session.startNow && !session.hubTask && (runningCount >= maxConcurrent || (oneTaskPerProject && !readOnly && otherTaskInFolder(session))));
      if (waiting) {
        if (!readOnly) holders.push(session);
        continue;
      }
      if (!session.hubTask) {
        runningCount++;
        if (!readOnly) folderUsers.push(session);
      }
      holders.push(session);
      start(session);
    }
  }

  // 같은 틱에 여러 번 요청돼도 한 번만 실행
  return {
    tick() {
      if (scheduled) return;
      scheduled = true;
      setImmediate(() => {
        scheduled = false;
        run();
      });
    },
  };
}
