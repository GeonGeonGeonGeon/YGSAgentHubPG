import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import * as api from './api.js';
import { Markdown, closesFence, fenceMarker } from './markdown.jsx';
import { useStoredState } from './util.js';

// 문서 파일(.md) 미리보기 (변경 파일 창 DiffViewer 의 '미리보기' 탭)
// 지금 파일 전체를 Markdown 으로 그림. 파일 내용과 줄마다 마지막으로 바꾼 작업은 작업 기준 blame(/api/sessions/:id/blame, server/blame.js)에서 받음
// 제목(#)마다 절로 나눠 오른쪽 목차를 만들고, 이 작업이 바꾼 줄이 든 절은 왼쪽 막대. '바뀐 절만 펼침'이면 안 바뀐 절은 제목만 보임
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const TOC_MAX_LEVEL = 3;

// 이 작업(sessionId)이 마지막으로 바꾼 줄 번호(0부터)
function changedLinesOf(blame, sessionId) {
  const mine = new Set(blame.owners.flatMap((owner, index) => (owner.sessionId === sessionId ? [index] : [])));
  const lines = new Set();
  blame.lineOwners.forEach((owner, line) => { if (mine.has(owner)) lines.add(line); });
  return lines;
}

// 절: { level(0 = 첫 제목 앞), title, start, end, text, changed(바뀐 줄 수) }. 코드 블록 안의 # 줄은 제목이 아님
// 맨 앞 머리말(--- 사이 front matter)은 yaml 코드 블록 절로
function buildSections(lines, changed) {
  const sections = [];
  const push = (section) => {
    if (!section.text.trim()) return;
    let count = 0;
    for (let line = section.start; line < section.end; line++) if (changed.has(line)) count++;
    sections.push({ ...section, changed: count });
  };
  let start = 0;
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
    if (end > 0) {
      push({ level: 0, title: '머리말', start: 0, end: end + 1, text: `\`\`\`yaml\n${lines.slice(1, end).join('\n')}\n\`\`\`` });
      start = end + 1;
    }
  }
  let current = { level: 0, title: '첫머리', start };
  // 렌더러(markdown.jsx)와 같은 규칙으로 코드 블록을 건너뜀: 여는 펜스와 같은 문자·그 길이 이상의 줄에서 닫힘
  let fence = null;
  for (let index = start; index < lines.length; index++) {
    if (fence) {
      if (closesFence(lines[index], fence)) fence = null;
      continue;
    }
    fence = fenceMarker(lines[index]);
    const heading = !fence && lines[index].match(HEADING);
    if (!heading) continue;
    push({ ...current, end: index, text: lines.slice(current.start, index).join('\n') });
    current = { level: heading[1].length, title: heading[2], start: index };
  }
  push({ ...current, end: lines.length, text: lines.slice(current.start).join('\n') });
  return sections;
}

export function MarkdownPreview({ sessionId, path }) {
  const [blame, setBlame] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [onlyChanged, setOnlyChanged] = useStoredState('mdPreviewOnlyChanged', true);
  // 접힌 절 중 직접 펼친 것 (절 번호)
  const [opened, setOpened] = useState({});
  const docRef = useRef(null);

  useEffect(() => {
    let alive = true;
    setBlame(null);
    setErrorMessage('');
    api.fetchBlame(sessionId, path).then((result) => { if (alive) setBlame(result); }, (error) => { if (alive) setErrorMessage(error.message); });
    return () => { alive = false; };
  }, [sessionId, path]);

  const sections = useMemo(() => (blame ? buildSections(blame.lines, changedLinesOf(blame, sessionId)) : []), [blame, sessionId]);
  if (errorMessage) return <p className="form-hint md-preview-empty" role="alert">미리보기를 열 수 없습니다: {errorMessage} · 위의 '변경' 으로 수정 내용을 보세요</p>;
  if (!blame) return <p className="form-hint md-preview-empty">파일 읽는 중…</p>;

  const changedCount = sections.filter((section) => section.changed).length;
  // 바뀐 절을 하나도 못 찾으면(Codex 기록은 내용이 없음 등) 접지 않음
  const collapse = onlyChanged && changedCount > 0;
  const isOpen = (section, index) => !collapse || section.changed > 0 || opened[index];
  const jumpTo = (index) => {
    setOpened((previous) => ({ ...previous, [index]: true }));
    requestAnimationFrame(() => docRef.current?.querySelector(`[data-section="${index}"]`)?.scrollIntoView({ block: 'start' }));
  };
  const toc = sections.map((section, index) => ({ section, index })).filter(({ section }) => section.level <= TOC_MAX_LEVEL);

  return (
    <div className="md-preview">
      <div className="md-preview-bar">
        <span>{changedCount > 0 ? `이 작업이 바꾼 절 ${changedCount}개 / 전체 ${sections.length}개` : '이 작업이 바꾼 줄을 찾지 못했습니다 (전체 표시)'}</span>
        {changedCount > 0 && <CheckboxInput size="sm" label="바뀐 절만 펼침" value={onlyChanged} onChange={(value) => { setOnlyChanged(value); setOpened({}); }} />}
      </div>
      <div className="md-preview-main">
        <article ref={docRef} className="md-preview-doc" aria-label="문서 미리보기">
          {sections.map((section, index) => (
            <section key={index} data-section={index} className={`md-preview-section${section.changed ? ' changed' : ''}`}
              title={section.changed ? `이 작업이 바꾼 줄 ${section.changed}개` : undefined}>
              {isOpen(section, index)
                ? <Markdown text={section.text} />
                : (
                  <div className="md-preview-folded">
                    <span className={`md-preview-folded-title level-${section.level}`}>{section.title}</span>
                    <Button size="sm" variant="ghost" label={`펼치기 (${section.end - section.start}줄)`} onClick={() => setOpened((previous) => ({ ...previous, [index]: true }))} />
                  </div>
                )}
            </section>
          ))}
        </article>
        {toc.length > 1 && (
          <nav className="md-preview-toc" aria-label="문서 목차">
            {toc.map(({ section, index }) => (
              <button key={index} type="button" className={`md-toc-item level-${section.level}${section.changed ? ' changed' : ''}`}
                title={`${section.title}${section.changed ? ` · 이 작업이 바꾼 줄 ${section.changed}개` : ''}`} onClick={() => jumpTo(index)}>
                {section.title}
              </button>
            ))}
          </nav>
        )}
      </div>
    </div>
  );
}
