import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import * as api from './api.js';
import { Icon } from './icons.jsx';
import { formatRelative, providerLabel, useStoredState } from './util.js';
import { alignLines, findingLines, indentUnitOf, pairRows, splitIndent, wordDiff } from './diff-utils.js';
import { fileKindOf } from './panel-utils.js';
import { MarkdownPreview } from './MarkdownPreview.jsx';

// 문서 파일: 변경 보기에서 본문 글꼴·넓은 줄 간격으로, 항상 줄바꿈. md 는 변경 파일 창에서 미리보기 탭도 있음
export const isDocPath = (filePath) => /\.(md|markdown|txt)$/i.test(filePath ?? '');
export const isMarkdownPath = (filePath) => /\.(md|markdown)$/i.test(filePath ?? '');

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
  const doc = isDocPath(file.path);
  const blocks = useMemo(() => (file.edits ?? []).map((edit, editIndex) => ({ edit, editIndex, rows: editRows(edit, editIndex, layout) })), [file.edits, layout]);
  const allRows = useMemo(() => blocks.flatMap((block) => block.rows), [blocks]);
  const findingMarks = useMemo(() => {
    if (!findings?.length) return new Map();
    const lines = allRows.map((row) => ({ key: row.id, text: (row.after ?? row.before).text }));
    return new Map(findingLines(findings, file.path, lines).map((mark) => [mark.key, mark.title]));
  }, [findings, allRows, file.path]);
  if (!file.edits?.length) return <p className="form-hint code-view-empty">수정 기록 없음</p>;

  const columns = split ? 6 : 4;
  // 머리줄·의견 줄: 앞 칸(좌우 보기는 이전 코드의 번호·기호) + 나머지를 덮는 본문 칸. 좌우 보기에서 제목이 왼쪽부터 보이게 함
  const leadSpan = split ? 2 : columns - 1;
  const textSpan = columns - leadSpan;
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
          <td className="code-sign" colSpan={leadSpan}>💬</td>
          <td colSpan={textSpan} className="code-text">{comment.text} <button type="button" className="link-button" onClick={() => onComment({ remove: comment.id })}>지우기</button></td>
        </tr>
      ))}
      {editing === key && (
        <tr className="code-row code-comment-edit">
          <td className="code-sign" colSpan={leadSpan} />
          <td colSpan={textSpan} className="code-text">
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
      <div ref={viewRef} className={`code-view ${wrap || doc ? 'code-view-wrap' : ''}${split ? ' code-view-split' : ''}${doc ? ' code-view-prose' : ''}`} role="region" aria-label="수정 내용">
        <table className="code-table">
          {/* table-layout: fixed 는 첫 행으로 열 폭을 정하는데 첫 행이 머리줄(colSpan)이라, 좌우 보기는 열 폭을 col 로 못박음 */}
          {split && (
            <colgroup>
              <col className="code-col-num" /><col className="code-col-sign" /><col className="code-col-text" />
              <col className="code-col-num" /><col className="code-col-sign" /><col className="code-col-text" />
            </colgroup>
          )}
          <tbody>
            {blocks.map(({ edit, editIndex, rows }) => {
              const detected = edit.tool === 'shell_change';
              const header = `${editIndex + 1}. ${providerLabel(edit.label)} · ${detected ? '셸·에디터 변경' : edit.tool}${edit.at ? ` · ${formatRelative(edit.at)}` : ''}`;
              const hasCode = edit.before !== undefined || edit.after !== undefined;
              return (
                <React.Fragment key={editIndex}>
                  <tr className="code-row code-hunk"><td className="code-sign" colSpan={leadSpan} /><td colSpan={textSpan} className="code-text" title="줄 번호는 이 수정 조각 안의 순서입니다">{header}</td></tr>
                  {!hasCode && (
                    <tr className="code-row code-context"><td className="code-sign" colSpan={leadSpan} /><td colSpan={textSpan} className="code-text form-hint">{detected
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
              title={mark.kind === 'finding' ? `검증 지적: ${findingMarks.get(mark.row.id)}` : mark.kind === 'add' ? '추가한 줄' : '지운 줄'}
              aria-label={mark.kind === 'finding' ? '검증 지적 위치로 이동' : mark.kind === 'add' ? '추가한 줄로 이동' : '지운 줄로 이동'}
              onClick={() => jumpTo(mark.row)} />
          ))}
        </div>
      )}
    </div>
  );
}

// 변경 보기 방식 전환: 한 줄 / 좌우 (localStorage diffLayout). 변경 파일 창 머리줄과 작업 패널 파일 보기(FileChangeView)가 함께 씀
// Astryx SegmentedControl(라디오 묶음): ←→ 로 바꿈, ↑↓ 는 처리하지 않아 변경 파일 창의 파일 이동으로 그대로 올라감
export function DiffLayoutToggle({ layout, onChange }) {
  return (
    <SegmentedControl className="diff-layout-toggle" size="sm" label="변경 보기 방식" value={layout === 'split' ? 'split' : 'unified'} onChange={onChange}>
      <SegmentedControlItem value="unified" label="한 줄" title="이전·새 줄을 한 열에 위아래로" />
      <SegmentedControlItem value="split" label="좌우" title="이전 코드(왼쪽)와 새 코드(오른쪽)를 나란히" />
    </SegmentedControl>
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
  const [wrap, setWrap] = useStoredState('diffWrap', false);
  // md 파일 보기 방식: 'preview'(문서 미리보기) | 'diff'(수정 조각)
  const [docView, setDocView] = useStoredState('docView', 'preview');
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

  const files = changes?.files ?? [];
  const selectedFile = files.find((file) => file.path === selectedPath);
  const selectedDoc = isDocPath(selectedFile?.path);
  // 미리보기는 작업 기준 blame 으로 파일을 읽어서, 내용이 남은 수정 기록(after)이 있어야 열림. Codex·셸 변경 기록만 있으면 '변경' 만
  const canPreview = isMarkdownPath(selectedFile?.path) && selectedFile.status !== 'D' && (selectedFile.edits ?? []).some((edit) => edit.after !== undefined);
  const showPreview = canPreview && docView === 'preview';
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

  // Astryx Dialog: 포커스 가둠·바깥 누름(onOpenChange(false) → close, 코멘트 확인 거침)·연 요소로 포커스 복귀는 Dialog 가 맡음
  // Esc 는 handleKeyDown 이 먼저 처리하고 preventDefault 해 Dialog 의 Esc 닫기가 물러남 (코멘트 입력칸의 Esc 는 거기서 멈춤)
  // 처음 포커스는 머리줄 제목(창 안)이라 ↑↓ 파일 이동을 바로 쓸 수 있음
  // 높이를 창 높이에 고정(파일을 바꿔도 창 크기가 그대로): Astryx 의 height: fit-content 는 legacy 층 CSS 로 못 덮어 style 로 지정
  // 파일 목록 행(.diff-file)과 diff 표·미니맵·줄 코멘트는 ↑↓·줄 선택이 걸린 허브 마크업이라 그대로 둠
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => { if (!open) close(); }}
      width="min(1400px, calc(var(--vw) - 32px))"
      maxHeight="calc(var(--vh) - 48px)"
      style={{ height: 'calc(var(--vh) - 48px)' }}
      aria-label="변경 파일 검토"
      onKeyDown={handleKeyDown}
    >
      <Layout
        header={(
          <DialogHeader
            hasDivider
            title={<span className="diff-viewer-title">변경 사항 · {title}</span>}
            subtitle={(
              <>
                {changes && <>이 작업에서 고친 파일 {files.length}개 <span className="line-added">+{totalAdded}</span> <span className="line-removed">−{totalRemoved}</span> · </>}
                <span className="diff-viewer-keys">↑↓ 파일 이동 · Esc 닫기{onSendComments ? ' · 줄 앞 −/+ 를 눌러 의견 달기' : ''}</span>
              </>
            )}
            endContentEdgeCompensation="all"
            endContent={(
              <>
                {onSendComments && comments.length > 0 && (
                  <Button
                    size="sm"
                    variant="primary"
                    label={`코멘트 ${comments.length}개 → 추가 지시로`}
                    tooltip="모은 줄 코멘트를 추가 지시 입력창에 넣습니다 (보내기는 직접)"
                    onClick={() => { onSendComments(commentsToPrompt(comments)); onClose(); }}
                  />
                )}
                <DiffLayoutToggle layout={layout} onChange={setLayout} />
                <CheckboxInput size="sm" label="줄바꿈" value={wrap || selectedDoc} isDisabled={selectedDoc} onChange={setWrap}
                  disabledMessage="문서 파일은 항상 줄바꿈합니다" />
                <Button size="sm" label={refreshing ? '불러오는 중…' : '새로고침'} isDisabled={refreshing} onClick={load} />
                <IconButton size="sm" variant="ghost" icon={<Icon name="close" size={16} />} label="닫기" tooltip="닫기 (Esc)" onClick={close} />
              </>
            )}
          />
        )}
        content={(
          <LayoutContent padding={0} isScrollable={false} className="diff-viewer-main">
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
                        <div className="diff-viewer-path">
                          <span className="diff-viewer-path-text">{selectedFile.path}</span>
                          {canPreview && (
                            <SegmentedControl size="sm" label="문서 보기 방식" value={docView === 'diff' ? 'diff' : 'preview'} onChange={setDocView}>
                              <SegmentedControlItem value="preview" label="미리보기" title="지금 파일을 문서로 보기. 이 작업이 바꾼 절은 왼쪽 막대" />
                              <SegmentedControlItem value="diff" label="변경" title="수정 조각(바뀌기 전·후 줄) 보기" />
                            </SegmentedControl>
                          )}
                        </div>
                        {showPreview
                          ? <MarkdownPreview key={selectedFile.path} sessionId={sessionId} path={selectedFile.path} />
                          : <EditList key={selectedFile.path} file={selectedFile} wrap={wrap} layout={layout} minimap comments={onSendComments ? comments : undefined} onComment={onSendComments ? handleComment : undefined} />}
                      </>
                    )
                    : <p className="form-hint">왼쪽에서 파일을 고르세요</p>}
                </section>
              </div>
            )}
            {!changes && !errorMessage && <p className="form-hint diff-viewer-empty">변경 파일 확인 중…</p>}
          </LayoutContent>
        )}
      />
    </Dialog>
  );
}
