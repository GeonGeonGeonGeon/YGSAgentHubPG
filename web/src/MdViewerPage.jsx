import React, { useEffect, useRef, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Icon } from './icons.jsx';
import { Markdown } from './markdown.jsx';
import { EmptyState } from './PanelParts.jsx';
import { formatRelative } from './util.js';

// MD 뷰어 (아이콘 레일 `MD 뷰어`): .md 파일을 끌어다 놓으면 목록에 쌓이고, 고른 파일을 Markdown 렌더러로 미리 봄
// 브라우저는 드롭한 파일의 경로 문자열을 주지 않음. 대신 원본 파일 핸들(FileSystemFileHandle, Chromium)을 IndexedDB 에 저장해
// 다시 켜면 원본에서 최신 내용을 읽음 (읽기 권한이 풀렸으면 `원본 다시 읽기` 로 허용). 목록과 마지막 내용(대체용)은 localStorage
const STORAGE_KEY = 'mdViewer:files';
const SELECTED_KEY = 'mdViewer:selected';
const MD_FILE = /\.(md|markdown)$/i;

const readFiles = () => {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return Array.isArray(stored) ? stored.filter((file) => file?.id) : [];
  } catch {
    return [];
  }
};

// 원본 파일 핸들 보관소 (IndexedDB 'agenthub-md-viewer' / 'handles', 키 = 항목 id)
const openHandleDb = () => new Promise((resolve, reject) => {
  const request = indexedDB.open('agenthub-md-viewer', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('handles');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const handleStore = async (mode, run) => {
  const db = await openHandleDb();
  return new Promise((resolve, reject) => {
    const request = run(db.transaction('handles', mode).objectStore('handles'));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).finally(() => db.close());
};
const getHandle = (id) => handleStore('readonly', (store) => store.get(id)).catch(() => null);
const putHandle = (id, handle) => handleStore('readwrite', (store) => store.put(handle, id)).catch(() => {});
const deleteHandle = (id) => handleStore('readwrite', (store) => store.delete(id)).catch(() => {});

export function MdViewerPage() {
  // { id, name, text, addedAt, linked } 목록. linked = 원본 핸들 있음. 같은 원본 파일(isSameEntry)을 다시 드롭하면 내용을 바꾸고 맨 위로
  const [files, setFiles] = useState(readFiles);
  const [selected, setSelected] = useState(() => localStorage.getItem(SELECTED_KEY) ?? '');
  const [dragging, setDragging] = useState(false);
  const [problem, setProblem] = useState('');
  // 고른 항목의 원본 상태: 'fresh'(원본에서 읽음) · 'permission'(권한 필요) · 'missing'(원본을 못 읽음) · ''
  const [source, setSource] = useState('');
  const dragDepth = useRef(0);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(files));
    } catch {
      setProblem('브라우저 저장 공간이 가득 차 목록을 저장하지 못했습니다. 안 쓰는 파일을 목록에서 지워 주세요.');
    }
  }, [files]);
  useEffect(() => {
    if (selected) localStorage.setItem(SELECTED_KEY, selected);
    else localStorage.removeItem(SELECTED_KEY);
  }, [selected]);

  const current = files.find((file) => file.id === selected) ?? files[0] ?? null;

  // 원본에서 최신 내용 읽기. ask = 사용자가 누른 경우만 권한 요청 (브라우저가 클릭 없이 요청을 막음)
  const reload = async (entry, ask) => {
    const handle = entry.linked ? await getHandle(entry.id) : null;
    if (!handle) return setSource(entry.linked ? 'missing' : '');
    try {
      let permission = await handle.queryPermission({ mode: 'read' });
      if (permission !== 'granted' && ask) permission = await handle.requestPermission({ mode: 'read' });
      if (permission !== 'granted') return setSource('permission');
      const text = await (await handle.getFile()).text();
      setFiles((previous) => previous.map((file) => (file.id === entry.id && file.text !== text ? { ...file, text } : file)));
      setSource('fresh');
    } catch {
      setSource('missing');
    }
  };
  useEffect(() => {
    setSource('');
    if (current) reload(current, false);
  }, [current?.id]);

  const handleDrop = async (event) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    // 핸들 요청은 이벤트 안에서 바로 해야 함 (await 뒤에는 dataTransfer 가 비워짐)
    const dropped = [...event.dataTransfer.items].filter((item) => item.kind === 'file')
      .map((item) => ({ file: item.getAsFile(), handle: item.getAsFileSystemHandle?.() ?? null }));
    const markdown = dropped.filter(({ file }) => file && MD_FILE.test(file.name));
    const skipped = dropped.length - markdown.length;
    setProblem(skipped ? `.md 파일이 아닌 ${skipped}개는 건너뛰었습니다.` : '');
    if (!markdown.length) return;
    const added = [];
    for (const { file, handle: pendingHandle } of markdown) {
      const handle = await Promise.resolve(pendingHandle).catch(() => null);
      // 이미 목록에 있는 같은 원본 파일이면 그 id 를 이어 씀 (핸들이 없으면 비교할 수 없어 새 항목)
      let id = null;
      for (const entry of [...added, ...files]) {
        const known = entry.linked ? await getHandle(entry.id) : null;
        if (handle && known && await handle.isSameEntry(known)) { id = entry.id; break; }
      }
      id ??= `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      if (handle?.kind === 'file') await putHandle(id, handle);
      added.push({ id, name: file.name, text: await file.text(), addedAt: new Date().toISOString(), linked: handle?.kind === 'file' });
    }
    const unique = added.filter((file, index) => added.findIndex((other) => other.id === file.id) === index);
    const ids = new Set(unique.map((file) => file.id));
    setFiles((previous) => [...unique, ...previous.filter((file) => !ids.has(file.id))]);
    setSelected(unique[0].id);
    setSource(unique[0].linked ? 'fresh' : '');
  };
  const remove = (id) => {
    setFiles((previous) => previous.filter((file) => file.id !== id));
    deleteHandle(id);
    if (current?.id === id) setSelected('');
  };

  return (
    <div
      className={`md-viewer-page ${dragging ? 'is-dragging' : ''}`}
      onDragEnter={(event) => { event.preventDefault(); dragDepth.current += 1; setDragging(true); }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={() => { dragDepth.current -= 1; if (dragDepth.current <= 0) setDragging(false); }}
      onDrop={handleDrop}
    >
      <aside className="md-viewer-list" aria-label="MD 파일 목록">
        <div className="title-row"><h2>MD 뷰어</h2></div>
        <div className="md-viewer-drop">.md 파일을 이 화면에 끌어다 놓으세요</div>
        {problem && <Banner status="warning" title={problem} />}
        <ul className="md-viewer-files">
          {files.map((file) => (
            <li key={file.id} className={file === current ? 'is-selected' : ''}>
              <button type="button" className="md-viewer-item" onClick={() => setSelected(file.id)} aria-current={file === current ? 'true' : undefined}>
                <Icon name="file" size={14} />
                <span className="md-viewer-name">{file.name}</span>
                <span className="md-viewer-time">{formatRelative(file.addedAt)}</span>
              </button>
              <IconButton size="sm" variant="ghost" icon={<Icon name="close" size={14} />} label={`${file.name} 목록에서 빼기`} tooltip="목록에서 빼기 (디스크 파일은 그대로)" onClick={() => remove(file.id)} />
            </li>
          ))}
        </ul>
      </aside>
      <section className="md-viewer-preview" aria-label="미리보기">
        {current ? (
          <>
            <div className="md-viewer-head">
              <h3 className="md-viewer-title">{current.name}</h3>
              {source === 'permission' && <Button size="sm" variant="secondary" label="원본 다시 읽기" tooltip="원본 파일 읽기 권한을 허용하고 최신 내용을 불러옵니다" onClick={() => reload(current, true)} />}
              {(source === 'missing' || !current.linked) && <span className="form-hint">원본을 읽을 수 없어 마지막으로 놓은 내용을 보여줍니다</span>}
            </div>
            <Markdown text={current.text} />
          </>
        ) : <EmptyState icon="📄" title="열어 둔 MD 파일이 없습니다" hint=".md 파일을 끌어다 놓으면 목록에 쌓이고 여기서 미리 볼 수 있습니다." />}
      </section>
    </div>
  );
}
