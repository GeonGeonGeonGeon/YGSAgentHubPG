import React, { useEffect, useMemo, useState } from 'react';
import * as api from './api.js';
import { formatRelative } from './util.js';

const SHOWN_MAX = 8;

function NoteList({ title, hint, notes, sessionId, onDelete }) {
  const [expanded, setExpanded] = useState(false);
  if (!notes.length) return null;
  const shown = expanded ? [...notes].reverse() : [...notes].reverse().slice(0, SHOWN_MAX);
  return (
    <details className="notes-box" open>
      <summary>{title} <span className="form-hint">{notes.length}개 · {hint}</span></summary>
      <ul className="notes-list">
        {shown.map((note) => (
          <li key={note.id}>
            <span className="note-text">{note.text}</span>
            <span className="session-meta">{note.from === sessionId ? '이 작업' : note.fromTitle} · {formatRelative(note.at)}</span>
            <button type="button" className="link-button note-delete" title="틀렸거나 쓸모없는 메모 지우기 (다른 작업에도 더는 전달되지 않음)" onClick={() => onDelete(note.id)}>✕</button>
          </li>
        ))}
      </ul>
      {notes.length > SHOWN_MAX && (
        <button type="button" className="link-button" onClick={() => setExpanded(!expanded)}>{expanded ? '접기' : `${notes.length - SHOWN_MAX}개 더 보기`}</button>
      )}
    </details>
  );
}

// 작업 패널 `같은 분야` 탭 위: 이 작업의 하위 작업 묶음 메모와 같은 프로젝트·분야 노트 (server/notes.js)
export function NotesBox({ session }) {
  const [data, setData] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  // 메모가 새로 저장되면 작업 기록에 '작업 메모 n개 남김' 이 붙으므로 그 수가 바뀔 때만 다시 불러옴
  const noteEvents = useMemo(() => (session.events ?? []).filter((event) => event.kind === 'stage' && event.text?.startsWith('작업 메모')).length, [session.events]);
  const load = () => api.fetchNotes(session.id).then((result) => { setData(result); setErrorMessage(''); }).catch((error) => setErrorMessage(error.message));
  useEffect(() => { load(); }, [session.id, noteEvents]);
  const remove = async (noteId) => {
    try {
      await api.deleteNote(noteId);
      load();
    } catch (error) {
      setErrorMessage(error.message);
    }
  };
  if (errorMessage) return <p className="error-inline">{errorMessage}</p>;
  if (!data) return null;
  // 묶음 메모는 하위 작업이거나 다른 묶음 작업의 메모가 있을 때만 (혼자인 작업의 묶음 메모는 분야 노트와 같음)
  // 같은 메모가 묶음·분야 둘 다에 있으면 분야 목록에서는 뺌
  const family = session.parentId || data.family.some((note) => note.from !== session.id) ? data.family : [];
  const familyIds = new Set(family.map((note) => note.id));
  const category = data.category.filter((note) => !familyIds.has(note.id));
  if (!family.length && !category.length) {
    return <p className="form-hint notes-empty">작업 메모 없음 · 작업 AI 가 코드로 확인한 사실을 남기면 같은 묶음·분야 작업에 자동 전달됩니다</p>;
  }
  return (
    <div className="notes-area">
      <NoteList title="하위 작업 묶음 메모" hint="부모·형제 작업의 다음 턴에 전달" notes={family} sessionId={session.id} onDelete={remove} />
      <NoteList title="같은 분야 노트" hint="같은 프로젝트·분야의 새 작업에 전달" notes={category} sessionId={session.id} onDelete={remove} />
    </div>
  );
}
