import React, { useState } from 'react';
import { categoryPath } from '../../shared/workflow.js';
import { useConfirm } from './ConfirmDialog.jsx';
import { SideSheet } from './SideSheet.jsx';

const OTHER_ID = 'other';
const CATEGORIES_MAX = 30;
const newId = () => `c-${Math.random().toString(36).slice(2, 8)}`;
const blankItem = (group, label) => ({ id: newId(), label, keywords: '', hint: '', group, template: '' });

// 분야 목록 → 대분류별 묶음 (첫 등장 순서). 대분류가 없는 분야는 이름에서 추정한 대분류로 옮겨 담음. 기타는 따로 보관
function toGroups(categories) {
  const groups = [];
  for (const category of categories) {
    if (category.id === OTHER_ID) continue;
    const path = categoryPath(category);
    const item = { ...category, group: path.parent, label: category.group ? category.label : path.child || '일반' };
    const group = groups.find((candidate) => candidate.name === path.parent);
    if (group) group.items.push(item);
    else groups.push({ name: path.parent, items: [item] });
  }
  return groups;
}

const toList = (groups, other) => [...groups.flatMap((group) => group.items.map((item) => ({ ...item, group: group.name }))), other];

const swap = (list, at, to) => {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[at], next[to]] = [next[to], next[at]];
  return next;
};

// 대분류 이름: 입력을 마치면(포커스를 옮기거나 Enter) 바꿈. 이미 있는 이름이면 되돌림
function GroupName({ name, onRename }) {
  const [text, setText] = useState(name);
  const commit = () => {
    const next = text.trim();
    if (!next || next === name || !onRename(next)) setText(name);
  };
  return (
    <input
      className="category-group-name"
      value={text}
      maxLength={30}
      aria-label="대분류 이름"
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
    />
  );
}

// 설정 화면의 작업 분야: 대분류 요약만 보여 주고 `분야 편집` 으로 오른쪽 측면 시트를 엶
// 저장하면 SettingsPage 가 key 를 바꿔 새로 그리므로 시트도 닫힘 (저장 실패면 열린 채 남음)
export function CategoriesEditor({ categories, onSave }) {
  const [open, setOpen] = useState(false);
  const groups = toGroups(categories);
  return (
    <section className="stats-section">
      <h3>작업 분야 ({categories.length})</h3>
      <p className="form-hint">작업을 <b>대분류 → 소분류</b> 로 나눕니다. 같은 소분류에서 완료 처리한 지난 작업(최근 5개)은 새 작업에 참고 자료로 전달됩니다.</p>
      <div className="category-summary">
        {groups.map((group) => (
          <span key={group.name} className="category-summary-chip" title={group.items.map((item) => item.label).join(', ')}>
            {group.name} <span className="category-count">{group.items.length}</span>
          </span>
        ))}
        <button type="button" onClick={() => setOpen(true)}>분야 편집</button>
      </div>
      {open && <CategoriesSheet categories={categories} onSave={onSave} onClose={() => setOpen(false)} />}
    </section>
  );
}

// 작업 분야 편집 시트: 대분류 카드 안에 소분류를 나열하고, 추정 단어·코드 출발점·요청 양식은 소분류의 `세부 설정` 에 접어 둠
// id 는 고정이라 이름을 바꿔도 기록은 그대로 따라감. '기타'(other)는 지울 수 없음 (분야 없는 예전 기록·추정 실패의 기본값)
function CategoriesSheet({ categories, onSave, onClose }) {
  const [confirmDialog, confirm] = useConfirm();
  const [groups, setGroups] = useState(() => toGroups(categories));
  const [other] = useState(() => categories.find((category) => category.id === OTHER_ID) ?? { id: OTHER_ID, label: '기타', keywords: '', hint: '', group: '', template: '' });
  const [newGroupName, setNewGroupName] = useState('');
  const [notice, setNotice] = useState('');
  const list = toList(groups, other);
  const total = list.length;
  const full = total >= CATEGORIES_MAX;
  const changed = JSON.stringify(list) !== JSON.stringify(categories);
  const duplicated = groups.some((group) => new Set(group.items.map((item) => item.label.trim())).size !== group.items.length);
  const blank = groups.some((group) => group.items.some((item) => !item.label.trim()));
  const problem = blank ? '이름이 빈 소분류가 있습니다' : duplicated ? '같은 대분류 안에 이름이 같은 소분류가 있습니다' : '';

  const updateGroup = (groupIndex, change) => setGroups(groups.map((group, at) => (at === groupIndex ? change(group) : group)));
  const updateItem = (groupIndex, itemIndex, patch) => updateGroup(groupIndex, (group) => ({ ...group, items: group.items.map((item, at) => (at === itemIndex ? { ...item, ...patch } : item)) }));
  const addItem = (groupIndex) => {
    setNotice('');
    updateGroup(groupIndex, (group) => ({ ...group, items: [...group.items, blankItem(group.name, '새 소분류')] }));
  };
  const removeItem = (groupIndex, itemIndex) => {
    const group = groups[groupIndex];
    if (group.items.length === 1) return setGroups(groups.filter((_, at) => at !== groupIndex));
    updateGroup(groupIndex, () => ({ ...group, items: group.items.filter((_, at) => at !== itemIndex) }));
  };
  const renameGroup = (groupIndex, name) => {
    if (groups.some((group, at) => at !== groupIndex && group.name === name)) {
      setNotice(`'${name}' 대분류가 이미 있습니다`);
      return false;
    }
    setNotice('');
    updateGroup(groupIndex, (group) => ({ ...group, name }));
    return true;
  };
  const removeGroup = async (groupIndex) => {
    const group = groups[groupIndex];
    const ok = await confirm({
      title: '대분류를 지울까요?',
      target: `${group.name} (소분류 ${group.items.length}개: ${group.items.map((item) => item.label).join(', ')})`,
      impact: ['이 분야의 기존 작업은 \'삭제된 분야\' 로 표시됨', '저장하기 전까지는 되돌리기로 복구 가능'],
      confirmLabel: '대분류 삭제',
      danger: true,
    });
    if (ok) setGroups((current) => current.filter((item) => item.name !== group.name));
  };
  // 저장 안 한 변경이 있으면 버릴지 묻고 닫음
  const close = async () => {
    if (changed && !await confirm({ title: '저장하지 않은 변경을 버릴까요?', impact: '분야 편집 시트를 닫으면 고친 내용이 사라짐', confirmLabel: '버리고 닫기', danger: true })) return;
    onClose();
  };
  const addGroup = () => {
    const name = newGroupName.trim();
    if (!name) return;
    if (groups.some((group) => group.name === name)) return setNotice(`'${name}' 대분류가 이미 있습니다`);
    setNotice('');
    setGroups([...groups, { name, items: [blankItem(name, '일반')] }]);
    setNewGroupName('');
  };

  return (
    <>
    <SideSheet
      id="categories-sheet"
      title={`작업 분야 편집 (${total})`}
      onClose={close}
      footer={(
        <>
          {changed && <span className="form-hint">저장하지 않은 변경이 있습니다</span>}
          {changed && <button type="button" className="link-button" onClick={() => { setGroups(toGroups(categories)); setNotice(''); }}>되돌리기</button>}
          <button type="button" onClick={close}>닫기</button>
          <button type="button" className="primary-button" disabled={!changed || Boolean(problem)} onClick={() => onSave(list)}>저장</button>
        </>
      )}
    >
      <div className="category-editor">
      <p className="form-hint">
        작업을 <b>대분류 → 소분류</b> 로 나눕니다 (예: 전투 → 펫·UI). 새 작업 화면의 `+ 분류 추가` 로도 늘릴 수 있습니다.
        같은 소분류에서 완료 처리한 지난 작업(최근 5개)은 새 작업에 참고 자료로 전달됩니다.
      </p>
      {groups.map((group, groupIndex) => (
        <div key={group.name} className="category-group">
          <div className="category-group-head">
            <GroupName name={group.name} onRename={(name) => renameGroup(groupIndex, name)} />
            <span className="category-count">소분류 {group.items.length}</span>
            <button type="button" onClick={() => setGroups(swap(groups, groupIndex, groupIndex - 1))} disabled={groupIndex === 0} aria-label="대분류 위로" title="위로">↑</button>
            <button type="button" onClick={() => setGroups(swap(groups, groupIndex, groupIndex + 1))} disabled={groupIndex === groups.length - 1} aria-label="대분류 아래로" title="아래로">↓</button>
            <button type="button" className="danger-text" onClick={() => removeGroup(groupIndex)} title="대분류와 그 소분류 모두 삭제">대분류 삭제</button>
          </div>
          {group.items.map((item, itemIndex) => (
            <div key={item.id} className="category-item">
              <div className="category-item-main">
                <input value={item.label} maxLength={30} aria-label="소분류 이름" placeholder="소분류 이름" onChange={(event) => updateItem(groupIndex, itemIndex, { label: event.target.value })} />
                <button type="button" onClick={() => updateGroup(groupIndex, () => ({ ...group, items: swap(group.items, itemIndex, itemIndex - 1) }))} disabled={itemIndex === 0} aria-label="소분류 위로" title="위로">↑</button>
                <button type="button" onClick={() => updateGroup(groupIndex, () => ({ ...group, items: swap(group.items, itemIndex, itemIndex + 1) }))} disabled={itemIndex === group.items.length - 1} aria-label="소분류 아래로" title="아래로">↓</button>
                <button type="button" className="danger-text" onClick={() => removeItem(groupIndex, itemIndex)} title="소분류 삭제 (기존 작업은 삭제된 분야로 표시)">삭제</button>
              </div>
              <details className="category-detail">
                <summary>세부 설정 <span className="category-count">{[item.keywords && '추정 단어', item.hint && '코드 출발점', item.template && '요청 양식', item.checklistHints && '체크리스트 점검'].filter(Boolean).join(' · ') || '비어 있음'}</span></summary>
                <label>추정 단어 <span className="form-hint">분야를 `자동` 으로 둘 때 요청 글에서 찾을 단어 (쉼표로 구분)</span>
                  <input value={item.keywords ?? ''} maxLength={300} onChange={(event) => updateItem(groupIndex, itemIndex, { keywords: event.target.value })} placeholder="예: 펫,pet,펫스킬" />
                </label>
                <label>코드 출발점 <span className="form-hint">AI 에게 알려줄 관련 폴더·파일</span>
                  <input value={item.hint ?? ''} maxLength={1000} onChange={(event) => updateItem(groupIndex, itemIndex, { hint: event.target.value })} placeholder="예: YulGangS/Assets/Scripts/UI/Pet" title={item.hint} />
                </label>
                <label>요청 양식 <span className="form-hint">새 작업의 `분야별 요청 양식 추가` 로 덧붙일 글 (비우면 기본 양식)</span>
                  <textarea value={item.template ?? ''} maxLength={4000} rows={3} onChange={(event) => updateItem(groupIndex, itemIndex, { template: event.target.value })} />
                </label>
                <label>체크리스트 점검 항목 <span className="form-hint">이 분야 작업의 체크리스트에 해당할 때 넣도록 AI 에게 알려줄 항목 (첫 실행 안내에만 붙음)</span>
                  <textarea value={item.checklistHints ?? ''} maxLength={1000} rows={2} onChange={(event) => updateItem(groupIndex, itemIndex, { checklistHints: event.target.value })} placeholder="예: 프리팹 참조 끊김 확인, Unity 컴파일 확인, 테이블 Index 중복 확인" />
                </label>
              </details>
            </div>
          ))}
          <button type="button" className="link-button category-add-item" disabled={full} onClick={() => addItem(groupIndex)}>+ {group.name}에 소분류 추가</button>
        </div>
      ))}
      <div className="category-group category-group-other">
        <div className="category-group-head"><b>{other.label}</b><span className="category-count">고정 · 어디에도 맞지 않을 때와 분야 없는 예전 기록에 쓰이며 지울 수 없음</span></div>
      </div>
      <div className="option-row category-add-group">
        <label>새 대분류
          <input value={newGroupName} maxLength={30} placeholder="예: 파티" onChange={(event) => setNewGroupName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addGroup(); } }} />
        </label>
        <button type="button" onClick={addGroup} disabled={!newGroupName.trim() || full}>+ 대분류 추가</button>
        {full && <span className="form-hint">분야는 최대 {CATEGORIES_MAX}개입니다</span>}
      </div>
      {(notice || problem) && <p className="error-inline" role="alert">{notice || problem}</p>}
      </div>
    </SideSheet>
    {confirmDialog}
    </>
  );
}
