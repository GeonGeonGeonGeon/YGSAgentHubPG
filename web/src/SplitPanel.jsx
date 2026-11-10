import React, { useState } from 'react';

// 고른 후보만 남기고 선행을 다시 이음: 선행 후보를 빼면 그 위로 가장 가까운 고른 후보를 선행으로 (없으면 선행 없음)
export function pickedTasks(items) {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const nearestPicked = (key) => {
    let current = key ? byKey.get(key) : null;
    while (current && !current.checked) current = current.dependsOnKey ? byKey.get(current.dependsOnKey) : null;
    return current?.key ?? null;
  };
  return items.filter((item) => item.checked).map((item) => ({
    key: item.key,
    title: item.title.trim() || item.key,
    prompt: item.prompt.trim(),
    dependsOnKey: nearestPicked(item.dependsOnKey),
  }));
}

// 실행 전 요청 쪼개기 미리보기 카드 (server/split-preview.js): 후보마다 체크·제목·요청 고치기, 고른 것만 작업으로
export function SplitPanel({ tasks, busy, onCreate, onRunWhole, onCancel }) {
  const [items, setItems] = useState(() => tasks.map((task) => ({ ...task, checked: true, open: false })));
  const update = (key, patch) => setItems((previous) => previous.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  const picked = pickedTasks(items);
  const titleOf = (key) => items.find((item) => item.key === key)?.title ?? key;
  const empty = picked.some((task) => !task.prompt);
  return (
    <section className="clarify-panel split-panel" aria-label="요청 쪼개기 미리보기">
      <p className="clarify-head">요청을 작업 {tasks.length}개로 나눴습니다 <span className="form-hint">고른 후보만 각각 작업으로 만들고, 선행 후보가 있으면 그 작업이 끝난 뒤 시작합니다</span></p>
      {items.map((item, index) => {
        const resolved = picked.find((task) => task.key === item.key);
        return (
          <div key={item.key} className={`split-item${item.checked ? '' : ' split-item-off'}`}>
            <div className="split-item-head">
              <input type="checkbox" checked={item.checked} aria-label={`${item.title} 포함`} onChange={(event) => update(item.key, { checked: event.target.checked })} />
              <span className="form-hint">{index + 1}.</span>
              <input type="text" className="split-title" value={item.title} aria-label="작업 제목" onChange={(event) => update(item.key, { title: event.target.value })} />
              <button type="button" className="link-button" onClick={() => update(item.key, { open: !item.open })}>{item.open ? '요청 접기' : '요청 보기'}</button>
            </div>
            {item.checked && resolved?.dependsOnKey && <p className="form-hint split-dep">선행: {titleOf(resolved.dependsOnKey)}</p>}
            {item.checked && item.dependsOnKey && !resolved?.dependsOnKey && <p className="form-hint split-dep">선행 "{titleOf(item.dependsOnKey)}" 을 빼서 선행 없이 시작</p>}
            {item.open && (
              <textarea className="split-prompt" rows={5} value={item.prompt} aria-label="작업 요청" onChange={(event) => update(item.key, { prompt: event.target.value })} />
            )}
          </div>
        );
      })}
      <div className="clarify-actions">
        <button type="button" className="primary-button" disabled={busy || !picked.length || empty} onClick={() => onCreate(picked)}>
          {busy ? '작업 만드는 중…' : `고른 ${picked.length}개 작업 만들기`}
        </button>
        <button type="button" disabled={busy} onClick={onRunWhole}>나누지 않고 실행</button>
        <button type="button" disabled={busy} onClick={onCancel}>요청 고치기</button>
        {empty && <span className="form-hint">요청이 빈 후보가 있습니다</span>}
      </div>
    </section>
  );
}
