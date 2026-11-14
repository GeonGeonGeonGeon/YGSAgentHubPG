import React, { createContext, useContext, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from './icons.jsx';
import { copyText } from './util.js';

// 선택 기능 (허브 구역이 제공): onPath(path) → 열었으면 true, 아니면 경로를 복사. foldCode → 긴 코드 블록을 접음
export const MarkdownContext = createContext(null);

// AI 답변 표시용 최소 Markdown 렌더러. HTML 을 주입하지 않고 React 요소로만 만들어 스크립트 실행 위험 없음
// 지원: 코드 블록, 제목, 목록(할 일 [x] 포함), 표, 인용, 구분선, 인라인 코드·굵게·링크

const FENCE = /^\s*(`{3,}|~{3,})/;
// 코드 블록 여는 줄의 펜스(``` · ~~~, 길이 포함). 닫는 줄은 같은 문자로 그 길이 이상만 (MarkdownPreview 의 절 나누기도 씀)
export const fenceMarker = (line) => line.match(FENCE)?.[1] ?? null;
export const closesFence = (line, marker) => {
  const trimmed = line.trim();
  return trimmed.length >= marker.length && trimmed === marker[0].repeat(trimmed.length);
};
const HEADING = /^(#{1,6})\s+(.*)$/;
const LIST_ITEM = /^\s*(?:[-*+]|(\d+)[.)])\s+(.*)$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const INLINE = /(`[^`]+`)|(\*\*[^*]+\*\*)|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;

export function Markdown({ text }) {
  const context = useContext(MarkdownContext);
  return <div className="markdown">{parseBlocks(text ?? '', context)}</div>;
}

function parseBlocks(text, context) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let index = 0;
  const isBlockStart = (lineIndex) => {
    const line = lines[lineIndex];
    return FENCE.test(line) || HEADING.test(line) || LIST_ITEM.test(line) || line.trim().startsWith('>') || RULE.test(line)
      || (line.includes('|') && TABLE_SEPARATOR.test(lines[lineIndex + 1] ?? ''));
  };

  while (index < lines.length) {
    const line = lines[index];
    const key = blocks.length;

    if (!line.trim()) {
      index++;
    } else if (FENCE.test(line)) {
      const marker = fenceMarker(line);
      const language = line.trim().slice(marker.length).trim();
      const codeLines = [];
      index++;
      while (index < lines.length && !closesFence(lines[index], marker)) codeLines.push(lines[index++]);
      index++;
      blocks.push(<CodeBlock key={key} language={language} code={codeLines.join('\n')} fold={Boolean(context?.foldCode)} />);
    } else if (HEADING.test(line)) {
      const [, hashes, content] = line.match(HEADING);
      const Tag = `h${Math.min(6, hashes.length + 2)}`;
      blocks.push(<Tag key={key}>{parseInline(content, context)}</Tag>);
      index++;
    } else if (RULE.test(line)) {
      blocks.push(<hr key={key} />);
      index++;
    } else if (line.includes('|') && TABLE_SEPARATOR.test(lines[index + 1] ?? '')) {
      const header = splitRow(line);
      const rows = [];
      index += 2;
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) rows.push(splitRow(lines[index++]));
      blocks.push(
        <div key={key} className="markdown-table-wrap">
          <table>
            <thead><tr>{header.map((cell, cellIndex) => <th key={cellIndex}>{parseInline(cell, context)}</th>)}</tr></thead>
            <tbody>{rows.map((row, rowIndex) => (
              <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{parseInline(cell, context)}</td>)}</tr>
            ))}</tbody>
          </table>
        </div>,
      );
    } else if (LIST_ITEM.test(line)) {
      const ordered = Boolean(line.match(LIST_ITEM)[1]);
      const items = [];
      // 들여쓴 줄(하위 항목·이어지는 문장)은 같은 목록에 이어 붙임
      while (index < lines.length && (LIST_ITEM.test(lines[index]) || (/^\s{2,}\S/.test(lines[index]) && items.length))) {
        const match = lines[index].match(LIST_ITEM);
        if (match) items.push({ depth: Math.floor((lines[index].match(/^\s*/)[0].length) / 2), text: match[2] });
        else items[items.length - 1].text += ` ${lines[index].trim()}`;
        index++;
      }
      const ListTag = ordered ? 'ol' : 'ul';
      blocks.push(
        <ListTag key={key}>
          {items.map((item, itemIndex) => {
            // 할 일 목록 `- [x] 글` · `- [ ] 글`
            const task = item.text.match(/^\[([ xX])\]\s+(.*)$/);
            return (
              <li key={itemIndex} className={task ? 'md-task' : undefined} style={item.depth ? { marginLeft: `${item.depth * 16}px` } : undefined}>
                {task && <span className="md-task-mark" aria-label={task[1] === ' ' ? '할 일' : '완료'}>{task[1] === ' ' ? '☐' : '☑'}</span>}
                {parseInline(task ? task[2] : item.text, context)}
              </li>
            );
          })}
        </ListTag>,
      );
    } else if (line.trim().startsWith('>')) {
      const quoteLines = [];
      while (index < lines.length && lines[index].trim().startsWith('>')) quoteLines.push(lines[index++].trim().replace(/^>\s?/, ''));
      blocks.push(<blockquote key={key}>{parseBlocks(quoteLines.join('\n'), context)}</blockquote>);
    } else {
      const paragraphLines = [];
      while (index < lines.length && lines[index].trim() && (paragraphLines.length === 0 || !isBlockStart(index))) {
        paragraphLines.push(lines[index++]);
      }
      blocks.push(
        <p key={key}>
          {paragraphLines.map((paragraphLine, lineIndex) => (
            <React.Fragment key={lineIndex}>{lineIndex > 0 && <br />}{parseInline(paragraphLine, context)}</React.Fragment>
          ))}
        </p>,
      );
    }
  }
  return blocks;
}

function splitRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}

// 인라인 코드가 파일 경로처럼 보이면(구분자·줄 번호·흔한 확장자) 경로 칩으로
const PATH_LIKE = /^(?:[A-Za-z]:)?[\w.@~\-/\\]+\.[A-Za-z0-9]{1,8}(?::\d+(?:[-–]\d+)?)?$/;
const isPathLike = (value) => PATH_LIKE.test(value)
  && (/[\\/]/.test(value) || /:\d+/.test(value) || /\.(?:jsx?|tsx?|css|md|json|cs|py|html|prefab|unity|shader)$/i.test(value));

function parseInline(text, context = null) {
  const parts = [];
  let lastIndex = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > lastIndex) parts.push(text.slice(lastIndex, match.index));
    const [whole, code, bold, linkText, linkUrl] = match;
    const key = parts.length;
    if (code && context?.onPath && isPathLike(code.slice(1, -1))) parts.push(<PathChip key={key} path={code.slice(1, -1)} onPath={context.onPath} />);
    else if (code) parts.push(<code key={key}>{code.slice(1, -1)}</code>);
    else if (bold) parts.push(<strong key={key}>{bold.slice(2, -2)}</strong>);
    else parts.push(<a key={key} href={linkUrl} target="_blank" rel="noreferrer">{linkText}</a>);
    lastIndex = match.index + whole.length;
  }
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

// 긴 경로는 끝 두 단계만(…/src/a.jsx:12). 고친 파일이면 변경 보기를 열고, 아니면 전체 경로를 복사
function PathChip({ path, onPath }) {
  const [copied, setCopied] = useState(false);
  const segments = path.split(/[\\/]/);
  const shown = segments.length > 2 ? `…/${segments.slice(-2).join('/')}` : path;
  const open = async () => {
    if (onPath(path)) return;
    if (!(await copyText(path))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };
  return (
    <button type="button" className="md-path" onClick={open} title={`${path}\n고친 파일이면 변경 내용을 열고, 아니면 경로를 복사합니다`}>
      {copied ? '경로 복사됨' : shown}
    </button>
  );
}

// 긴 코드 블록은 앞부분만 (허브 구역에서만, MarkdownContext.foldCode)
const CODE_FOLD_LINES = 24;
const CODE_PREVIEW_LINES = 10;

function CodeBlock({ language, code, fold = false }) {
  const [open, setOpen] = useState(false);
  const lines = code.split('\n');
  const folded = fold && lines.length > CODE_FOLD_LINES && !open;
  return (
    <div className={`code-block ${folded ? 'code-block-folded' : ''}`}>
      <div className="code-block-header">
        <span>{language}</span>
        {fold && lines.length > CODE_FOLD_LINES && (
          <Button size="sm" variant="ghost" label={open ? '접기' : `펼치기 (${lines.length}줄)`} aria-expanded={open} onClick={() => setOpen(!open)} />
        )}
        <CopyButton text={code} />
      </div>
      <pre><code>{folded ? lines.slice(0, CODE_PREVIEW_LINES).join('\n') : code}</code></pre>
    </div>
  );
}

// 복사 단추 (Astryx Button, Astryx 에 복사 전용 부품은 없음). 누르면 1.5초 동안 ✓ 복사됨
export function CopyButton({ text, label = '복사' }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!(await copyText(text))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return <Button size="sm" variant="ghost" icon={<Icon name={copied ? 'check' : 'copy'} size={14} />} label={copied ? '복사됨' : label} onClick={copy} />;
}
