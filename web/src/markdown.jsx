import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { Icon } from './icons.jsx';
import { revealPath } from './api.js';
import { copyText } from './util.js';

// 선택 기능 (허브 구역이 제공): onPath(path) → 열었으면 true, 아니면 경로를 복사(cwd 기준 절대 경로). foldCode → 긴 코드 블록을 접음
export const MarkdownContext = createContext(null);

// AI 답변 표시용 최소 Markdown 렌더러. HTML 을 주입하지 않고 React 요소로만 만들어 스크립트 실행 위험 없음
// (예외: mermaid 블록 그림은 mermaid 가 만든 SVG 를 넣음. securityLevel strict 라 라벨의 HTML·스크립트는 걸러짐)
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
const INLINE = /(`[^`]+`)|(\*\*[^*]+\*\*)|\[([^\]]+)\]\(([^)\s]+)\)/g;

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
    if (code && context?.onPath && isPathLike(code.slice(1, -1))) parts.push(<PathChip key={key} path={code.slice(1, -1)} onPath={context.onPath} cwd={context.cwd} />);
    else if (code) parts.push(<code key={key}>{code.slice(1, -1)}</code>);
    else if (bold) parts.push(<strong key={key}>{bold.slice(2, -2)}</strong>);
    else if (/^https?:\/\//i.test(linkUrl)) parts.push(<a key={key} href={linkUrl} target="_blank" rel="noreferrer">{linkText}</a>);
    // 로컬 파일 링크([보고서](results/a.html), file:///C:/…)는 경로 칩처럼 (md·html 은 탐색기에서 파일 선택). 허브 구역 밖이면 원문 그대로
    else if (context?.onPath && isLocalLink(linkUrl)) parts.push(<PathChip key={key} path={localLinkPath(linkUrl)} label={linkText} onPath={context.onPath} cwd={context.cwd} />);
    else parts.push(whole);
    lastIndex = match.index + whole.length;
  }
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

// 복사용 절대 경로: 줄 번호(:12, :3-8)를 떼고, 상대 경로면 작업 폴더(cwd)에 붙임. Windows 폴더면 역슬래시로 (탐색기 주소창에 바로 붙여넣기)
export function absolutePath(path, cwd) {
  let value = String(path).replace(/:\d+(?:[-–]\d+)?$/, '');
  const absolute = /^(?:[A-Za-z]:[\\/]|[\\/])/.test(value);
  const drive = cwd?.match(/^[A-Za-z]:/)?.[0];
  // 드라이브 없는 절대 경로(\work, /work)는 작업 폴더 드라이브를 붙임 (\\서버 공유 경로는 그대로)
  if (drive && /^[\\/](?![\\/])/.test(value)) value = `${drive}${value}`;
  else if (!absolute && cwd) value = `${cwd.replace(/[\\/]+$/, '')}/${value.replace(/^\.[\\/]/, '')}`;
  return /^[A-Za-z]:/.test(value) ? value.replace(/\//g, '\\') : value;
}

// 로컬 파일 링크만: #앵커·mailto: 등 다른 스킴은 빼고 file: 과 스킴 없는 경로(C:/ 드라이브 포함)만
const isLocalLink = (url) => !url.startsWith('#') && (/^file:/i.test(url) || !/^[a-z][a-z0-9+.-]+:/i.test(url));

// 링크 대상을 파일 경로로: file:/// 접두·#앵커를 떼고 %20 등을 풂
function localLinkPath(url) {
  const value = url.replace(/^file:\/\/\/?/i, '').replace(/#.*$/, '');
  try { return decodeURIComponent(value); } catch { return value; }
}

// md·html 문서는 미리보기(변경 보기) 대신 탐색기에서 파일 위치를 염
const REVEAL_FILE = /\.(?:md|html?)$/i;

// 긴 경로는 끝 두 단계만(…/src/a.jsx:12), 링크면 링크 글자(label). md·html 이면 탐색기에서 파일 선택, 고친 파일이면 변경 보기, 아니면 절대 경로를 복사
function PathChip({ path, label, onPath, cwd }) {
  const [notice, setNotice] = useState('');
  const segments = path.split(/[\\/]/);
  const shown = segments.length > 2 ? `…/${segments.slice(-2).join('/')}` : path;
  const fullPath = absolutePath(path, cwd);
  const reveal = REVEAL_FILE.test(fullPath);
  const flash = (text) => {
    setNotice(text);
    setTimeout(() => setNotice(''), 1200);
  };
  const open = async () => {
    // 파일이 없거나 실패하면 아래 기존 동작으로
    if (reveal && await revealPath(fullPath).then(() => true, () => false)) return flash('폴더 열림');
    if (onPath(path)) return;
    if (await copyText(fullPath)) flash('경로 복사됨');
  };
  const action = reveal ? '탐색기에서 이 파일 위치를 엽니다' : '고친 파일이면 변경 내용을 열고, 아니면 이 절대 경로를 복사합니다';
  return (
    <button type="button" className="md-path" onClick={open} title={`${fullPath}\n${action}`}>
      {notice || label || shown}
    </button>
  );
}

// 긴 코드 블록은 앞부분만 (허브 구역에서만, MarkdownContext.foldCode)
const CODE_FOLD_LINES = 24;
const CODE_PREVIEW_LINES = 10;

function CodeBlock({ language, code, fold = false }) {
  const [open, setOpen] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const lines = code.split('\n');
  // mermaid 블록은 기본으로 그림, '원문 보기' 로 코드 (접기는 원문일 때만)
  const diagram = language.toLowerCase() === 'mermaid' && !showSource;
  const foldable = fold && lines.length > CODE_FOLD_LINES && !diagram;
  const folded = foldable && !open;
  const source = <pre><code>{folded ? lines.slice(0, CODE_PREVIEW_LINES).join('\n') : code}</code></pre>;
  return (
    <div className={`code-block ${folded ? 'code-block-folded' : ''}`}>
      <div className="code-block-header">
        <span>{language}</span>
        {language.toLowerCase() === 'mermaid' && (
          <Button size="sm" variant="ghost" label={showSource ? '그림 보기' : '원문 보기'} onClick={() => setShowSource(!showSource)} />
        )}
        {foldable && (
          <Button size="sm" variant="ghost" label={open ? '접기' : `펼치기 (${lines.length}줄)`} aria-expanded={open} onClick={() => setOpen(!open)} />
        )}
        <CopyButton text={code} />
      </div>
      {diagram ? <MermaidDiagram code={code} fallback={source} /> : source}
    </div>
  );
}

// mermaid 는 커서 처음 그릴 때만 불러옴(별도 묶음). 허브 화면은 다크 고정(main.jsx)이라 dark 테마
let mermaidLoader = null;
const loadMermaid = () => (mermaidLoader ??= import('mermaid').then(({ default: mermaid }) => {
  mermaid.initialize({ startOnLoad: false, theme: 'dark', securityLevel: 'strict', suppressErrorRendering: true });
  return mermaid;
}));
let mermaidCount = 0;
// 답변이 흘러오는 동안 글자마다 다시 그리지 않게 잠깐 기다렸다 그림
const MERMAID_DELAY_MS = 250;

// 못 그리면(문법 오류 등) 오류 문구와 원문(fallback)을 보여 줌
function MermaidDiagram({ code, fallback }) {
  const [result, setResult] = useState(null);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      loadMermaid()
        .then((mermaid) => mermaid.render(`hub-mermaid-${++mermaidCount}`, code))
        .then(({ svg }) => { if (alive) setResult({ svg }); }, (error) => { if (alive) setResult({ error: error?.message ?? String(error) }); });
    }, MERMAID_DELAY_MS);
    return () => { alive = false; clearTimeout(timer); };
  }, [code]);
  if (!result) return <p className="mermaid-status">그림 그리는 중…</p>;
  if (result.error) return <><p className="mermaid-status" role="alert">그림으로 그리지 못했습니다: {result.error}</p>{fallback}</>;
  // 넓은 그림도 줄이지 않고 원래 크기(100%)로, 넘치면 가로 스크롤. 전체를 보려면 '크게 보기'
  return (
    <div className="mermaid-diagram">
      {/* 위치는 감싼 상자에 줌 (legacy 층 CSS 는 Astryx Button 자체 스타일을 못 이김) */}
      <div className="mermaid-expand">
        <Button size="sm" label="크게 보기" tooltip="그림을 전체 화면에서 확대·축소해 봅니다" onClick={() => setExpanded(true)} />
      </div>
      <MermaidSvg svg={result.svg} zoom={1} className="mermaid-scroll" />
      {expanded && <MermaidDialog svg={result.svg} onClose={() => setExpanded(false)} />}
    </div>
  );
}

// mermaid SVG 를 배율대로 표시. zoom 이 'fit' 이면 상자에 맞춤(비율 유지), 숫자면 원래 크기(viewBox)의 배율.
// mermaid 는 폭 100%·max-width 로 내보내 넓은 그림이 칸에 맞춰 작아지므로 크기를 직접 지정
function MermaidSvg({ svg, zoom, className, boxRef }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const element = ref.current?.querySelector('svg');
    if (!element) return;
    const { width, height } = element.viewBox.baseVal;
    element.style.maxWidth = 'none';
    element.style.width = zoom === 'fit' ? '100%' : `${width * zoom}px`;
    element.style.height = zoom === 'fit' ? '100%' : `${height * zoom}px`;
  }, [svg, zoom]);
  return (
    <div ref={boxRef} className={className}>
      <div ref={ref} className={zoom === 'fit' ? 'mermaid-svg mermaid-svg-fit' : 'mermaid-svg'} role="img" aria-label="Mermaid 그림" dangerouslySetInnerHTML={{ __html: svg }} />
    </div>
  );
}

const ZOOM_STEP = 1.25;
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 4;

// 전체 화면 그림 보기. 처음엔 화면에 맞춤, 확대·축소는 지금 보이는 배율에서 1.25배씩
function MermaidDialog({ svg, onClose }) {
  const [zoom, setZoom] = useState('fit');
  const boxRef = useRef(null);
  const scaleNow = () => {
    if (zoom !== 'fit') return zoom;
    const box = boxRef.current;
    const element = box?.querySelector('svg');
    if (!element) return 1;
    const { width, height } = element.viewBox.baseVal;
    return Math.min(box.clientWidth / width, box.clientHeight / height);
  };
  const zoomBy = (factor) => setZoom(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scaleNow() * factor)));
  return (
    // 키 이벤트는 React 트리를 따라 부모(변경 파일 창 DiffViewer 의 Esc·↑↓ 처리)로 올라가므로 여기서 멈춤. Esc 닫기는 <dialog> 자체 동작
    <Dialog isOpen variant="fullscreen" onOpenChange={(open) => { if (!open) onClose(); }} onKeyDown={(event) => event.stopPropagation()} aria-label="Mermaid 그림 크게 보기">
      <Layout
        header={(
          <DialogHeader
            hasDivider
            title="그림 크게 보기"
            subtitle={zoom === 'fit' ? '화면에 맞춤 · Esc 닫기' : `${Math.round(zoom * 100)}% · Esc 닫기`}
            onOpenChange={(open) => { if (!open) onClose(); }}
            endContent={(
              <>
                <Button size="sm" label="축소" isDisabled={zoom !== 'fit' && zoom <= ZOOM_MIN} onClick={() => zoomBy(1 / ZOOM_STEP)} />
                <Button size="sm" label="100%" onClick={() => setZoom(1)} />
                <Button size="sm" label="확대" isDisabled={zoom !== 'fit' && zoom >= ZOOM_MAX} onClick={() => zoomBy(ZOOM_STEP)} />
                <Button size="sm" label="화면에 맞춤" isDisabled={zoom === 'fit'} onClick={() => setZoom('fit')} />
              </>
            )}
          />
        )}
        content={(
          <LayoutContent padding={0} isScrollable={false} className="mermaid-dialog-content">
            <MermaidSvg svg={svg} zoom={zoom} className="mermaid-dialog-box" boxRef={boxRef} />
          </LayoutContent>
        )}
      />
    </Dialog>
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
