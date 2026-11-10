import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as api from './api.js';
import { useModalFocus } from './useModalFocus.js';
import { formatRelative, providerLabel, useStoredState } from './util.js';
import { alignLines, findingLines, indentUnitOf, pairRows, splitIndent, wordDiff } from './diff-utils.js';
import { fileKindOf } from './panel-utils.js';

// 변경 파일은 git 이 아니라 작업 기록(AI 의 파일 수정 도구 기록)에서 서버가 모음 (server/changes.js)
// file: { path, status, added, removed, edits: [{ label, tool, at, before, after }] }
export function fileStatusLabel(file) {
  return { A: '추가', W: '작성', M: '수정', D: '삭제' }[file.status] ?? file.status;
}

// 줄 수는 기록된 수정 조각 기준. 코드가 남지 않은 기록(Codex)만 있으면 표시 안 함
export function LineStats({ file }) {
  if (file.added == null && file.removed == null) return null;
  return (
    <span className="line-stats">
      {file.added > 0 && <span className="line-added">+{file.added}</span>}
      {file.removed > 0 && <span className="line-removed">−{file.removed}</span>}
    </span>
  );
}

const linesOf = (text) => (text ? text.replace(/\n$/, '').split('\n') : []);

// 줄 코멘트 하나: 파일·수정 번호·줄(−/+)·그 줄 내용·의견. 추가 지시로 보낼 때 이 정보로 위치를 알려 줌
const commentKey = (editIndex, sign, index) => `${editIndex}:${sign}:${index}`;

// 수정 조각 하나를 화면 행으로: 한 줄 보기는 같은 줄·지운 줄(−)·추가한 줄(+) 순서, 좌우 보기는 이전·새 줄을 한 행에 짝지음
// 바뀐 줄 짝은 단어 단위 대비(parts)를 붙임. 줄 번호는 수정 조각 안 기준(파일 줄 번호는 기록에 없음)
function editRows(edit, editIndex, layout) {
  const before = linesOf(edit.before);
  const after = linesOf(edit.after);
  const unit = indentUnitOf([...before, ...after]);
  const ops = alignLines(before, after);
  const pairs = pairRows(ops);
  const beforeParts = {};
  const afterParts = {};
  for (const pair of pairs) {
    if (pair.type !== 'change' || pair.before === undefined || pair.after === undefined) continue;
    const diff = wordDiff(before[pair.before], after[pair.after]);
    if (diff) { beforeParts[pair.before] = diff.before; afterParts[pair.after] = diff.after; }
  }
  const side = (lines, parts, index) => (index === undefined ? null : { index, text: lines[index], parts: parts[index] });
  const source = layout === 'split' ? pairs : ops;
  return source.map((item) => ({
    id: `${editIndex}:${item.type}:${item.before ?? ''}:${item.after ?? ''}`,
    editIndex,
    type: item.type,
    unit,
    before: side(before, beforeParts, item.before),
    after: side(after, afterParts, item.after),
  }));
}

// 코드 한 줄: 들여쓰기 안내선 + 본문(바뀐 단어만 진하게)
function CodeText({ text, parts, unit }) {
  const { guides, rest } = splitIndent(text, unit);
  let skip = text.length - rest.length;
  // 단어 대비 조각에서 안내선으로 그린 앞 공백만큼 덜어냄
  const segments = (parts ?? [{ text, changed: false }]).map((part) => {
    const cut = Math.min(skip, part.text.length);
    skip -= cut;
    return { ...part, text: part.text.slice(cut) };
  }).filter((part) => part.text);
  return (
    <>
      {guides.map((guide, index) => <span key={index} className="code-indent">{guide}</span>)}
      {segments.map((part, index) => (part.changed ? <mark key={index} className="code-word">{part.text}</mark> : <React.Fragment key={index}>{part.text}</React.Fragment>))}
      {!text && ' '}
    </>
  );
}

// 파일 하나의 수정 기록을 순서대로: 수정마다 같은 줄·바뀌기 전 줄(−)·바뀐 뒤 줄(+). 바뀐 줄 짝은 달라진 단어만 진하게
// layout: 'unified'(한 줄) | 'split'(좌우, 이전·새 코드 같은 행 높이)
// comments·onComment: 주면 줄 앞 기호(−/+)를 눌러 그 줄에 의견을 달 수 있음 (변경 파일 전체 화면, 추가 지시로 보냄)
// minimap: 오른쪽 세로 띠에 추가·삭제·Codex 지적(findings, 지적 제목 목록) 위치. 누르면 그 줄로 이동
export function EditList({ file, wrap = false, layout = 'unified', comments, onComment, minimap = false, findings = null }) {
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState('');
  // 코드 여백 설계: 누른 줄을 현재 줄로 표시
  const [currentRow, setCurrentRow] = useState(null);
  const viewRef = useRef(null);
  const split = layout === 'split';
  const blocks = useMemo(() => (file.edits ?? []).map((edit, editIndex) => ({ edit, editIndex, rows: editRows(edit, editIndex, layout) })), [file.edits, layout]);
  const allRows = useMemo(() => blocks.flatMap((block) => block.rows), [blocks]);
  const findingMarks = useMemo(() => {
    if (!findings?.length) return new Map();
    const lines = allRows.map((row) => ({ key: row.id, text: (row.after ?? row.before).text }));
    return new Map(findingLines(findings, file.path, lines).map((mark) => [mark.key, mark.title]));
  }, [findings, allRows, file.path]);
  if (!file.edits?.length) return <p className="form-hint code-view-empty">수정 기록 없음</p>;

  const columns = split ? 6 : 4;
  const commentsAt = (key) => (comments ?? []).filter((comment) => comment.path === file.path && comment.key === key);
  const addComment = (key, editIndex, sign, line) => { onComment({ key, path: file.path, editIndex, sign, line, text: draft.trim() }); setEditing(null); };
  // 같은 줄은 바뀐 뒤 줄(+)로 의견을 담음
  const signCell = (key, sign, label) => (onComment
    ? <button type="button" className="code-comment-button" title="이 줄에 의견 달기 (추가 지시로 보낼 수 있음)" onClick={() => { setEditing(key); setDraft(''); }}>{label}</button>
    : label);
  const commentRows = (key, editIndex, sign, line) => (
    <>
      {commentsAt(key).map((comment) => (
        <tr key={comment.id} className="code-row code-comment">
          <td className="code-sign" colSpan={columns - 1}>💬</td>
          <td className="code-text">{comment.text} <button type="button" className="link-button" onClick={() => onComment({ remove: comment.id })}>지우기</button></td>
        </tr>
      ))}
      {editing === key && (
        <tr className="code-row code-comment-edit">
          <td className="code-sign" colSpan={columns - 1} />
          <td className="code-text">
            <textarea rows={2} autoFocus value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="이 줄에 대한 의견 (예: 여기서 null 체크가 빠졌음)" aria-label="줄 코멘트"
              onKeyDown={(event) => {
                if (event.key === 'Escape') { event.stopPropagation(); setEditing(null); }
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && draft.trim()) addComment(key, editIndex, sign, line);
              }} />
            <button type="button" className="primary-button" disabled={!draft.trim()} onClick={() => addComment(key, editIndex, sign, line)}>추가</button>
            <button type="button" onClick={() => setEditing(null)}>취소</button>
          </td>
        </tr>
      )}
    </>
  );
  const rowClass = (row, kind) => `code-row ${kind}${currentRow === row.id ? ' code-current' : ''}${findingMarks.has(row.id) ? ' code-finding' : ''}`;
  const rowProps = (row) => ({ 'data-row': row.id, title: findingMarks.get(row.id), onClick: (event) => { if (!event.target.closest('button, textarea')) setCurrentRow(row.id); } });

  // 한 줄 보기: 줄 번호(이전·새) · 기호 · 본문
  const renderUnified = (row) => {
    const { editIndex, type, unit } = row;
    const sign = type === 'del' ? '-' : '+';
    const line = type === 'del' ? row.before : row.after;
    const key = commentKey(editIndex, sign, line.index);
    const kind = type === 'del' ? 'code-remove' : type === 'add' ? 'code-add' : 'code-same';
    return (
      <React.Fragment key={row.id}>
        <tr className={rowClass(row, kind)} {...rowProps(row)}>
          <td className="code-num">{row.before ? row.before.index + 1 : ''}</td>
          <td className="code-num">{row.after ? row.after.index + 1 : ''}</td>
          <td className="code-sign">{signCell(key, sign, type === 'del' ? '−' : type === 'add' ? '+' : ' ')}</td>
          <td className="code-text"><CodeText text={line.text} parts={line.parts} unit={unit} /></td>
        </tr>
        {commentRows(key, editIndex, sign, line.text)}
      </React.Fragment>
    );
  };
  // 좌우 보기: 왼쪽 이전 코드, 오른쪽 새 코드. 한쪽만 있는 줄은 반대편을 빈 칸으로 채워 높이를 맞춤
  const renderSplit = (row) => {
    const { editIndex, type, unit } = row;
    const same = type === 'same';
    const cells = (line, sign) => {
      if (!line) return <><td className="code-num code-empty" /><td className="code-sign code-empty" /><td className="code-text code-empty" /></>;
      const key = commentKey(editIndex, sign, line.index);
      const kind = same ? '' : sign === '-' ? ' code-remove' : ' code-add';
      return (
        <>
          <td className={`code-num${kind}`}>{line.index + 1}</td>
          <td className={`code-sign${kind}`}>{same && sign === '-' ? ' ' : signCell(key, sign, same ? ' ' : sign === '-' ? '−' : '+')}</td>
          <td className={`code-text${kind}`}><CodeText text={line.text} parts={line.parts} unit={unit} /></td>
        </>
      );
    };
    const beforeKey = row.before && !same ? commentKey(editIndex, '-', row.before.index) : null;
    const afterKey = row.after ? commentKey(editIndex, '+', row.after.index) : null;
    return (
      <React.Fragment key={row.id}>
        <tr className={rowClass(row, same ? 'code-same' : 'code-split-change')} {...rowProps(row)}>
          {cells(row.before, '-')}
          {cells(row.after, '+')}
        </tr>
        {beforeKey && commentRows(beforeKey, editIndex, '-', row.before.text)}
        {afterKey && commentRows(afterKey, editIndex, '+', row.after.text)}
      </React.Fragment>
    );
  };

  // 미니맵 표식: 전체 행 중 위치(%)
  const marks = minimap ? allRows.flatMap((row, index) => {
    const top = (index / Math.max(allRows.length, 1)) * 100;
    const list = [];
    if (row.type === 'del' || (row.type === 'change' && row.before)) list.push({ row, top, kind: 'del' });
    if (row.type === 'add' || (row.type === 'change' && row.after)) list.push({ row, top, kind: 'add' });
    if (findingMarks.has(row.id)) list.push({ row, top, kind: 'finding' });
    return list;
  }) : [];
  const jumpTo = (row) => {
    setCurrentRow(row.id);
    viewRef.current?.querySelector(`[data-row="${CSS.escape(row.id)}"]`)?.scrollIntoView({ block: 'center' });
  };

  return (
    <div className="code-frame">
      <div ref={viewRef} className={`code-view ${wrap ? 'code-view-wrap' : ''}${split ? ' code-view-split' : ''}`} role="region" aria-label="수정 내용">
        <table className="code-table">
          <tbody>
            {blocks.map(({ edit, editIndex, rows }) => {
              const detected = edit.tool === 'shell_change';
              const header = `${editIndex + 1}. ${providerLabel(edit.label)} · ${detected ? '셸·에디터 변경' : edit.tool}${edit.at ? ` · ${formatRelative(edit.at)}` : ''}`;
              const hasCode = edit.before !== undefined || edit.after !== undefined;
              return (
                <React.Fragment key={editIndex}>
                  <tr className="code-row code-hunk"><td className="code-sign" colSpan={columns - 1} /><td className="code-text" title="줄 번호는 이 수정 조각 안의 순서입니다">{header}</td></tr>
                  {!hasCode && (
                    <tr className="code-row code-context"><td className="code-sign" colSpan={columns - 1} /><td className="code-text form-hint">{detected
                      ? '셸 명령·Unity 에디터 등으로 바뀐 파일을 실행 전후 git 상태 비교로 찾았습니다. 내용은 기록되지 않으며, 같은 저장소에서 동시에 일어난 다른 변경이 섞였을 수 있습니다'
                      : '코드가 기록되지 않았습니다 (Codex 는 파일 이름과 추가·수정·삭제만 남김)'}</td></tr>
                  )}
                  {rows.map(split ? renderSplit : renderUnified)}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {marks.length > 0 && (
        <div className="code-minimap" role="navigation" aria-label="변경 위치 미니맵">
          {marks.map((mark, index) => (
            <button key={`${mark.kind}-${index}`} type="button" tabIndex={-1} className={`code-minimap-mark ${mark.kind}`} style={{ top: `${mark.top}%` }}
              title={mark.kind === 'finding' ? `Codex 지적: ${findingMarks.get(mark.row.id)}` : mark.kind === 'add' ? '추가한 줄' : '지운 줄'}
              aria-label={mark.kind === 'finding' ? 'Codex 지적 위치로 이동' : mark.kind === 'add' ? '추가한 줄로 이동' : '지운 줄로 이동'}
              onClick={() => jumpTo(mark.row)} />
          ))}
        </div>
      )}
    </div>
  );
}

// 변경 보기 방식 전환: 한 줄 / 좌우 (localStorage diffLayout)
export function DiffLayoutToggle({ layout, onChange }) {
  return (
    <span className="diff-layout-toggle" role="group" aria-label="변경 보기 방식">
      <button type="button" aria-pressed={layout !== 'split'} onClick={() => onChange('unified')} title="이전·새 줄을 한 열에 위아래로">한 줄</button>
      <button type="button" aria-pressed={layout === 'split'} onClick={() => onChange('split')} title="이전 코드(왼쪽)와 새 코드(오른쪽)를 나란히">좌우</button>
    </span>
  );
}

// 파일 종류 표식: 색 네모 대신 확장자 글자(C#·PFB·SCN·CSV·MAT…)로 Unity 에셋과 코드를 구분
export function FileKindBadge({ path }) {
  const kind = fileKindOf(path);
  return <span className="file-kind" style={{ '--kind-color': kind.color }} title={kind.title} aria-hidden="true">{kind.label}</span>;
}

// 줄 코멘트 묶음 → 추가 지시 글. 줄 번호가 없는 수정 조각이라 파일·수정 번호·그 줄 내용으로 위치를 알려 줌
export function commentsToPrompt(comments) {
  const lines = comments.map((comment) => `- ${comment.path} (수정 ${comment.editIndex + 1}, ${comment.sign === '-' ? '지운 줄' : '바꾼 뒤 줄'} \`${comment.line.trim().slice(0, 160)}\`): ${comment.text}`);
  return `[변경 검토 의견]\n${lines.join('\n')}\n\n위 의견을 반영해 고치고, 의견별로 무엇을 바꿨는지(또는 바꾸지 않은 이유) 보고하세요.`;
}

// 변경 파일 전체 화면 검토. ↑↓ 파일 이동, Esc 닫기
// onSendComments(text): 주면 줄 코멘트를 모아 추가 지시 입력창으로 보냄 (코멘트는 이 창을 닫으면 사라짐)
export function DiffViewer({ sessionId, title, initialPath = null, onClose, onSendComments }) {
  const [comments, setComments] = useState([]);
  const [changes, setChanges] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [selectedPath, setSelectedPath] = useState(initialPath);
  const [refreshing, setRefreshing] = useState(false);
  const [layout, setLayout] = useStoredState('diffLayout', 'unified');
  const dialogRef = useRef(null);
  const loadRequestRef = useRef(0);
  // 비동기 조회가 끝난 시점의 최신 선택을 읽기 위한 참조
  const selectedPathRef = useRef(selectedPath);
  selectedPathRef.current = selectedPath;

  // 목록을 다시 받고 선택을 맞춤: 선택한 파일이 아직 있으면 유지, 없으면 첫 파일로
  const load = async () => {
    const requestId = ++loadRequestRef.current;
    setErrorMessage('');
    setRefreshing(true);
    try {
      const loaded = await api.fetchChanges(sessionId);
      if (requestId !== loadRequestRef.current) return;
      setChanges(loaded);
      if (!loaded.files.some((file) => file.path === selectedPathRef.current)) setSelectedPath(loaded.files[0]?.path ?? null);
    } catch (error) {
      if (requestId === loadRequestRef.current) setErrorMessage(error.message);
    } finally {
      if (requestId === loadRequestRef.current) setRefreshing(false);
    }
  };
  useEffect(() => {
    load();
  }, [sessionId]);
  // 처음에는 대화상자 자체에 포커스(↑↓ 파일 이동을 바로 쓸 수 있게), Tab 은 안에서만 순환, 닫으면 연 버튼으로 복귀
  useModalFocus(true, dialogRef, dialogRef);

  const files = changes?.files ?? [];
  const selectedFile = files.find((file) => file.path === selectedPath);
  const totalAdded = files.reduce((sum, file) => sum + (file.added ?? 0), 0);
  const totalRemoved = files.reduce((sum, file) => sum + (file.removed ?? 0), 0);

  const handleComment = (change) => setComments((previous) => (change.remove
    ? previous.filter((comment) => comment.id !== change.remove)
    : [...previous, { ...change, id: `${Date.now()}-${previous.length}` }]));
  const close = () => {
    if (comments.length && !window.confirm(`보내지 않은 줄 코멘트 ${comments.length}개가 사라집니다. 닫을까요?`)) return;
    onClose();
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    // 코멘트 입력 중에는 ↑↓ 가 파일 이동이 아니라 글 안 이동
    if (event.target.tagName === 'TEXTAREA') return;
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const index = files.findIndex((file) => file.path === selectedPath);
    const nextIndex = event.key === 'ArrowDown' ? Math.min(files.length - 1, index + 1) : Math.max(0, index - 1);
    if (files[nextIndex]) setSelectedPath(files[nextIndex].path);
  };

  return (
    <div className="dialog-backdrop" onMouseDown={close}>
      <div
        ref={dialogRef}
        className="diff-viewer"
        role="dialog"
        aria-modal="true"
        aria-label="변경 파일 검토"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="diff-viewer-header">
          <h3>변경 사항 · {title}</h3>
          {changes && (
            <span className="form-hint">
              이 작업에서 고친 파일 {files.length}개
              {' '}<span className="line-added">+{totalAdded}</span> <span className="line-removed">−{totalRemoved}</span>
            </span>
          )}
          <span className="diff-viewer-keys">↑↓ 파일 이동 · Esc 닫기{onSendComments ? ' · 줄 앞 −/+ 를 눌러 의견 달기' : ''}</span>
          {onSendComments && comments.length > 0 && (
            <button className="primary-button" onClick={() => { onSendComments(commentsToPrompt(comments)); onClose(); }} title="모은 줄 코멘트를 추가 지시 입력창에 넣습니다 (보내기는 직접)">
              코멘트 {comments.length}개 → 추가 지시로
            </button>
          )}
          <DiffLayoutToggle layout={layout} onChange={setLayout} />
          <button onClick={load} disabled={refreshing}>{refreshing ? '불러오는 중…' : '새로고침'}</button>
          <button onClick={close} aria-label="닫기">✕</button>
        </header>
        {errorMessage && <p className="error-inline" role="alert">{errorMessage}</p>}
        {changes && (
          <div className="diff-viewer-body">
            <nav className="diff-file-list" aria-label="변경 파일 목록">
              {files.length === 0 && <p className="form-hint">고친 파일 없음</p>}
              {files.map((file) => (
                <button
                  key={file.path}
                  className={`diff-file ${file.path === selectedPath ? 'selected' : ''}`}
                  onClick={() => setSelectedPath(file.path)}
                  aria-current={file.path === selectedPath ? 'true' : undefined}
                  title={file.path}
                >
                  <FileKindBadge path={file.path} />
                  <span className={`file-status file-status-${file.status}`}>{fileStatusLabel(file)}</span>
                  <span className="diff-file-name">{file.path.split('/').at(-1)}<span className="diff-file-dir">{file.path.includes('/') ? ` ${file.path.slice(0, file.path.lastIndexOf('/'))}` : ''}</span></span>
                  <LineStats file={file} />
                </button>
              ))}
            </nav>
            <section className="diff-viewer-content" aria-label="수정 내용">
              {selectedFile
                ? (
                  <>
                    <div className="diff-viewer-path">{selectedFile.path}</div>
                    <EditList key={selectedFile.path} file={selectedFile} layout={layout} minimap comments={onSendComments ? comments : undefined} onComment={onSendComments ? handleComment : undefined} />
                  </>
                )
                : <p className="form-hint">왼쪽에서 파일을 고르세요</p>}
            </section>
          </div>
        )}
        {!changes && !errorMessage && <p className="form-hint diff-viewer-empty">변경 파일 확인 중…</p>}
      </div>
    </div>
  );
}
