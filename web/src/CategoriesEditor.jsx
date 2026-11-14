import React, { useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { categoryPath } from '../../shared/workflow.js';
import { useConfirm } from './ConfirmDialog.jsx';
import { Icon } from './icons.jsx';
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

// Astryx TextInput 은 data-autofocus 를 hasAutoFocus 로만 붙이는데 그러면 마운트 때 autoFocus 도 걸려,
// 이름을 바꿔 묶음이 다시 마운트될 때 포커스를 뺏음. 그래서 ref 로 속성만 붙임
const markAutofocus = (input) => input?.setAttribute('data-autofocus', '');

// 대분류 이름: 입력을 마치면(포커스를 옮기거나 Enter) 바꿈. 이미 있는 이름이면 되돌림
// isFirst: 시트를 열면 처음 포커스할 칸 (Astryx Drawer 는 data-autofocus 가 붙은 요소에만 포커스)
function GroupName({ name, onRename, isFirst = false }) {
  const [text, setText] = useState(name);
  const commit = () => {
    const next = text.trim();
    if (!next || next === name || !onRename(next)) setText(name);
  };
  return (
    <TextInput
      ref={isFirst ? markAutofocus : undefined}
      containerClassName="category-group-name"
      size="sm"
      label="대분류 이름"
      isLabelHidden
      value={text}
      maxLength={30}
      onChange={setText}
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
        <Button size="sm" label="분야 편집" onClick={() => setOpen(true)} />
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
      title={`작업 분야 편집 (${total})`}
      onClose={close}
      footer={(
        <>
          {changed && <span className="form-hint">저장하지 않은 변경이 있습니다</span>}
          {changed && <Button variant="ghost" label="되돌리기" onClick={() => { setGroups(toGroups(categories)); setNotice(''); }} />}
          <Button variant="secondary" label="닫기" onClick={close} />
          <Button variant="primary" label="저장" isDisabled={!changed || Boolean(problem)} onClick={() => onSave(list)} />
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
            <GroupName name={group.name} isFirst={groupIndex === 0} onRename={(name) => renameGroup(groupIndex, name)} />
            <span className="category-count">소분류 {group.items.length}</span>
            <IconButton size="sm" variant="ghost" icon={<Icon name="arrowUp" size={14} />} label="대분류 위로" tooltip="위로" isDisabled={groupIndex === 0} onClick={() => setGroups(swap(groups, groupIndex, groupIndex - 1))} />
            <IconButton size="sm" variant="ghost" icon={<Icon name="arrowDown" size={14} />} label="대분류 아래로" tooltip="아래로" isDisabled={groupIndex === groups.length - 1} onClick={() => setGroups(swap(groups, groupIndex, groupIndex + 1))} />
            <Button size="sm" variant="ghost" icon={<Icon name="trash" size={14} />} label="대분류 삭제" tooltip="대분류와 그 소분류 모두 삭제" onClick={() => removeGroup(groupIndex)} />
          </div>
          {group.items.map((item, itemIndex) => (
            <div key={item.id} className="category-item">
              <div className="category-item-main">
                <TextInput
                  containerClassName="category-item-name"
                  size="sm"
                  label="소분류 이름"
                  isLabelHidden
                  placeholder="소분류 이름"
                  value={item.label}
                  maxLength={30}
                  onChange={(label) => updateItem(groupIndex, itemIndex, { label })}
                />
                <IconButton size="sm" variant="ghost" icon={<Icon name="arrowUp" size={14} />} label="소분류 위로" tooltip="위로" isDisabled={itemIndex === 0} onClick={() => updateGroup(groupIndex, () => ({ ...group, items: swap(group.items, itemIndex, itemIndex - 1) }))} />
                <IconButton size="sm" variant="ghost" icon={<Icon name="arrowDown" size={14} />} label="소분류 아래로" tooltip="아래로" isDisabled={itemIndex === group.items.length - 1} onClick={() => updateGroup(groupIndex, () => ({ ...group, items: swap(group.items, itemIndex, itemIndex + 1) }))} />
                <Button size="sm" variant="ghost" icon={<Icon name="trash" size={14} />} label="삭제" tooltip="소분류 삭제 (기존 작업은 삭제된 분야로 표시)" onClick={() => removeItem(groupIndex, itemIndex)} />
              </div>
              {/* 세부 설정 접기는 details 유지 (Astryx Collapsible 은 머리 글자가 커서 조밀한 시트에 안 맞음).
                  Astryx TextArea 의 maxLength 는 글자 수만 보여 주고 입력을 막지 않아, 예전 maxlength 처럼 넘는 글은 잘라 냄 */}
              <details className="category-detail">
                <summary>세부 설정 <span className="category-count">{[item.keywords && '추정 단어', item.hint && '코드 출발점', item.template && '요청 양식', item.checklistHints && '체크리스트 점검', item.expertPrompt && '분야 전문가'].filter(Boolean).join(' · ') || '비어 있음'}</span></summary>
                <VStack gap={2} paddingBlockStart={2}>
                  <TextInput
                    label="추정 단어"
                    description="분야를 `자동` 으로 둘 때 요청 글에서 찾을 단어 (쉼표로 구분)"
                    value={item.keywords ?? ''}
                    maxLength={300}
                    onChange={(keywords) => updateItem(groupIndex, itemIndex, { keywords })}
                    placeholder="예: 펫,pet,펫스킬"
                  />
                  <TextInput
                    label="코드 출발점"
                    description="AI 에게 알려줄 관련 폴더·파일"
                    value={item.hint ?? ''}
                    maxLength={1000}
                    title={item.hint}
                    onChange={(hint) => updateItem(groupIndex, itemIndex, { hint })}
                    placeholder="예: YulGangS/Assets/Scripts/UI/Pet"
                  />
                  <TextArea
                    label="요청 양식"
                    description="새 작업의 `분야별 요청 양식 추가` 로 덧붙일 글 (비우면 기본 양식)"
                    rows={3}
                    value={item.template ?? ''}
                    onChange={(template) => updateItem(groupIndex, itemIndex, { template: template.slice(0, 4000) })}
                  />
                  <TextArea
                    label="체크리스트 점검 항목"
                    description="이 분야 작업의 체크리스트에 해당할 때 넣도록 AI 에게 알려줄 항목 (첫 실행 안내에만 붙음)"
                    rows={2}
                    value={item.checklistHints ?? ''}
                    onChange={(checklistHints) => updateItem(groupIndex, itemIndex, { checklistHints: checklistHints.slice(0, 1000) })}
                    placeholder="예: 프리팹 참조 끊김 확인, 테이블 Index 중복 확인"
                  />
                  <TextArea
                    label="분야 전문가 설명"
                    description="이 소분류의 읽기 전용 분야 전문가 서브에이전트(domain-expert)에게 줄 설명. 코드 출발점·추정 단어·점검 항목·분야 작업 메모·관련 지도는 자동으로 붙음 (Codex 메인·서브에이전트 끔이면 이 설명만 지시문에 들어감, 새 작업부터 적용)"
                    rows={3}
                    value={item.expertPrompt ?? ''}
                    onChange={(expertPrompt) => updateItem(groupIndex, itemIndex, { expertPrompt: expertPrompt.slice(0, 2000) })}
                    placeholder="예: 스킬 이벤트는 SkillTool 데이터 → CombatComponent 순서로 흐름. 쿨타임은 서버 값 우선"
                  />
                </VStack>
              </details>
            </div>
          ))}
          <Button size="sm" variant="ghost" className="category-add-item" icon={<Icon name="plus" size={14} />} label={`${group.name}에 소분류 추가`} isDisabled={full} onClick={() => addItem(groupIndex)} />
        </div>
      ))}
      <div className="category-group category-group-other">
        <div className="category-group-head"><b>{other.label}</b><span className="category-count">고정 · 어디에도 맞지 않을 때와 분야 없는 예전 기록에 쓰이며 지울 수 없음</span></div>
      </div>
      <HStack gap={2} wrap="wrap" vAlign="end" className="category-add-group">
        <TextInput
          label="새 대분류"
          value={newGroupName}
          maxLength={30}
          placeholder="예: 파티"
          onChange={setNewGroupName}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addGroup(); } }}
        />
        <Button icon={<Icon name="plus" size={14} />} label="대분류 추가" isDisabled={!newGroupName.trim() || full} onClick={addGroup} />
        {full && <span className="form-hint">분야는 최대 {CATEGORIES_MAX}개입니다</span>}
      </HStack>
      {(notice || problem) && <Banner status="error" role="alert" title={notice || problem} />}
      </div>
    </SideSheet>
    {confirmDialog}
    </>
  );
}
