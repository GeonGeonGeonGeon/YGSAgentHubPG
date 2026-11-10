import React, { useRef, useState } from 'react';
import { SideSheet } from './SideSheet.jsx';
import { folderName } from './util.js';

const EMPTY_PROJECT = { defaultProvider: null, instructions: '', testCommand: '', protectedPaths: '' };

// 프로젝트별 작업 공간 설정. 지침·테스트 명령·수정 금지 경로는 이 프로젝트의 모든 새 작업에 자동으로 전달됨
export function ProjectSettingsDialog({ projectPath, settings, providers, saveSettings, onClose }) {
  const [draft, setDraft] = useState(() => ({ ...EMPTY_PROJECT, ...settings.projects?.[projectPath] }));
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  // 오른쪽 측면 시트로 열림: 첫 입력칸에 포커스, Tab 은 시트 안에서만 순환, 닫으면 연 버튼(⚙)으로 복귀
  const firstFieldRef = useRef(null);

  const update = (field) => (event) => setDraft((previous) => ({ ...previous, [field]: event.target.value || null }));

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setErrorMessage('');
    try {
      await saveSettings({ projects: { ...settings.projects, [projectPath]: draft } });
      onClose();
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SideSheet
      id="project-settings"
      as="form"
      title={`프로젝트 설정 · ${folderName(projectPath)}`}
      subtitle={projectPath}
      onClose={onClose}
      onSubmit={save}
      initialFocusRef={firstFieldRef}
      footer={(
        <>
          <button type="button" onClick={onClose}>취소</button>
          <button type="submit" className="primary-button" disabled={saving}>{saving ? '저장 중…' : '저장'}</button>
        </>
      )}
    >
        <label>프로젝트 지침 (코딩 규칙·설명 방식 등, 모든 작업에 전달)
          <textarea
            ref={firstFieldRef}
            rows={5}
            value={draft.instructions ?? ''}
            onChange={update('instructions')}
            placeholder={'예:\n- TypeScript strict 규칙을 지킬 것\n- 주석과 커밋 메시지는 한국어로\n- 새 의존성은 추가하기 전에 이유를 설명'}
          />
        </label>
        <label>테스트·검증 명령
          <input value={draft.testCommand ?? ''} onChange={update('testCommand')} placeholder="예: npm test" />
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={Boolean(draft.autoTest)} disabled={!draft.testCommand?.trim()} onChange={(event) => setDraft((previous) => ({ ...previous, autoTest: event.target.checked }))} />
          <span>작업 AI 가 파일을 고치면 Codex 검증 전에 허브가 이 명령을 직접 실행하고, 실패하면 출력을 Claude 에게 돌려 고치게 함 (작업 폴더에서 셸로 실행, 최대 10분)</span>
        </label>
        <label>수정 금지 경로 (한 줄에 하나)
          <textarea rows={3} value={draft.protectedPaths ?? ''} onChange={update('protectedPaths')} placeholder={'예:\nsrc/generated/\n.env'} />
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={Boolean(draft.noMcp)} onChange={(event) => setDraft((previous) => ({ ...previous, noMcp: event.target.checked }))} />
          <span>Claude·Codex 실행 때 MCP 서버를 불러오지 않음 — 메일·문서 등 이 프로젝트에 필요 없는 MCP 도구 정의가 맥락에 실리지 않아 사용량이 줄어듭니다 (Codex 는 일반 작업만 해당, 허브 대화 제외). 프로젝트가 MCP 도구(예: 에디터 연동)를 쓰면 끄세요. 새 작업부터 적용 (켜도 아래 Unity 연동은 따로 붙음)</span>
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={Boolean(draft.unity)} onChange={(event) => setDraft((previous) => ({ ...previous, unity: event.target.checked }))} />
          <span>새 작업에 Unity 에디터 연동 기본으로 켜기 — 켜져 있는 Unity 에디터(Assets/Editor/McpBridge)를 AI 가 조회합니다 (콘솔·씬 계층·컴포넌트 값·스크린샷, 조회 전용). Claude 는 MCP 도구로, Codex 는 셸 명령(scripts/unity.js)으로 씁니다. 작업 화면 머리줄의 🎮 로 작업마다 켜고 끌 수 있음</span>
        </label>
        <p className="form-hint">
          단일 실행의 Claude 는 명령 실행 권한이 없어 테스트 명령을 안내만 받습니다.
          수정 금지는 AI 에게 주는 지시라 강제 차단은 아닙니다.
        </p>
        {errorMessage && <p className="error-inline" role="alert">{errorMessage}</p>}
    </SideSheet>
  );
}
