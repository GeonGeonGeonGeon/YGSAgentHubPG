import React, { useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Token } from '@astryxdesign/core/Token';
import * as api from './api.js';
import { Icon } from './icons.jsx';

// 서버 UPLOAD_MAX_BYTES 와 같게
const MAX_FILE_BYTES = 1024 * 1024 * 1024;

// 이미지는 크기에 비례해 모델 입력 토큰이 늘어, 긴 변이 이보다 크면 줄인 사본을 요청에 붙이고 원본 경로는 따로 알려 줌
const IMAGE_MAX_SIDE = 1280;
const RESIZABLE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

// 줄일 필요가 없거나 실패하면 null. 결과는 { name, blob }
async function shrinkImage(file, name) {
  if (!RESIZABLE_TYPES.has(file.type)) return null;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = IMAGE_MAX_SIDE / Math.max(bitmap.width, bitmap.height);
    if (scale >= 1) return null;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    // 스크린샷(PNG)은 글자가 뭉개지지 않게 PNG 그대로, 사진은 JPEG
    const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.85));
    if (!blob) return null;
    const base = name.replace(/\.[^.]+$/, '');
    return { name: `${base}-${IMAGE_MAX_SIDE}px.${type === 'image/png' ? 'png' : 'jpg'}`, blob };
  } catch {
    return null;
  }
}

const formatSize = (bytes) => {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1).replace(/\.0$/, '')}GB`;
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;
};

// 첨부파일 상태. 고르는 즉시 서버에 올리고, 전송할 때 요청 끝에 파일 경로 목록을 붙임
// 입력칸에 붙여넣기(스크린샷)·끌어다 놓기로도 추가
export function useAttachments() {
  const [attachments, setAttachments] = useState([]);
  const [error, setError] = useState('');
  // 전송 함수가 예전 렌더에서 만들어져도(되묻기 응답을 기다린 뒤 실행 등) 그사이 뺀 첨부를 보내지 않게 최신 목록을 읽음
  const latest = useRef(attachments);
  latest.current = attachments;

  const addFiles = async (fileList) => {
    setError('');
    for (const file of [...fileList]) {
      if (file.size > MAX_FILE_BYTES) {
        setError(`${file.name} 은 너무 큽니다 (최대 ${formatSize(MAX_FILE_BYTES)})`);
        continue;
      }
      const id = `${Date.now()}-${Math.random()}`;
      // 클립보드 이미지는 이름이 image.png 로 고정이라 시각을 붙여 구분
      const name = file.name && file.name !== 'image.png' ? file.name : `붙여넣은-이미지-${Date.now()}.png`;
      setAttachments((previous) => [...previous, { id, name, uploading: true }]);
      try {
        const uploaded = await api.uploadFile(name, file);
        const shrunk = await shrinkImage(file, name);
        const resized = shrunk && await api.uploadFile(shrunk.name, shrunk.blob).catch(() => null);
        // 줄인 사본이 있으면 그 경로를 요청에 붙이고, 원본은 originalPath 로 함께 알려 줌
        const attached = resized ? { ...resized, name, originalPath: uploaded.path, originalSize: uploaded.size } : uploaded;
        setAttachments((previous) => previous.map((attachment) => (attachment.id === id ? { ...attached, id } : attachment)));
      } catch (uploadError) {
        setError(`${name} 업로드 실패: ${uploadError.message}`);
        setAttachments((previous) => previous.filter((attachment) => attachment.id !== id));
      }
    }
  };

  const handlePaste = (event) => {
    const files = [...(event.clipboardData?.files ?? [])];
    if (files.length === 0) return;
    event.preventDefault();
    addFiles(files);
  };
  const handleDragOver = (event) => {
    if ([...event.dataTransfer.types].includes('Files')) event.preventDefault();
  };
  const handleDrop = (event) => {
    if (event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    addFiles(event.dataTransfer.files);
  };

  const withAttachments = (text) => {
    const ready = latest.current.filter((attachment) => attachment.path);
    if (ready.length === 0) return text;
    const list = ready.map((attachment) => {
      if (attachment.originalPath) return `- ${attachment.path} (긴 변 ${IMAGE_MAX_SIDE}px 로 줄인 사본. 작은 글씨가 안 보일 때만 원본: ${attachment.originalPath})`;
      // 오피스 문서는 서버가 풀어 둔 텍스트를 읽게 함 (원본은 zip 이라 Read 로 열 수 없음, server/office-extract.js)
      const { extracted } = attachment;
      if (extracted) return `- ${attachment.path}\n  원본 대신 풀어 둔 내용을 읽으세요: ${extracted.dir} 폴더의 ${extracted.files.join(', ')}${extracted.images ? ` (그림 ${extracted.images}개는 media/ 폴더)` : ''}`;
      if (attachment.extractError) return `- ${attachment.path} (텍스트로 풀기 실패: ${attachment.extractError})`;
      return `- ${attachment.path}`;
    }).join('\n');
    return `${text}\n\n[첨부 파일]\n${list}\n(위 경로의 이미지·문서를 직접 열어 내용을 확인하세요)`;
  };

  return {
    attachments,
    error,
    uploading: attachments.some((attachment) => attachment.uploading),
    addFiles,
    // 보내지 않은 첨부라 서버 파일(줄인 사본이면 원본도)까지 지움. 삭제 실패는 목록 제거를 막지 않음
    remove: (id) => {
      const removed = attachments.find((attachment) => attachment.id === id);
      setAttachments((previous) => previous.filter((attachment) => attachment.id !== id));
      [removed?.path, removed?.originalPath].filter(Boolean).forEach((filePath) => api.deleteUpload(filePath).catch(() => {}));
    },
    clear: () => setAttachments([]),
    withAttachments,
    // 입력칸에 그대로 펼쳐 넣는 이벤트 핸들러
    inputHandlers: { onPaste: handlePaste, onDragOver: handleDragOver, onDrop: handleDrop },
  };
}

// 첨부 칩의 툴팁: 올린 경로(줄인 사본이면 원본도). Astryx Token 의 × 단추에는 툴팁을 줄 수 없어 예전 × 툴팁을 칩 툴팁에 덧붙임
const chipTitle = (attachment) => {
  const where = attachment.originalPath ? `${attachment.path}\n원본: ${attachment.originalPath}` : attachment.path ?? '올리는 중';
  return attachment.uploading ? where : `${where}\n× 첨부 취소 (서버에 올린 파일도 지움)`;
};

export function AttachmentBar({ state, compact = false, actions = null }) {
  const inputRef = useRef(null);
  return (
    <div className={`attachment-bar ${compact ? 'attachment-bar-compact' : ''}`}>
      <Button
        size="sm"
        variant={compact ? 'ghost' : 'secondary'}
        className="attach-button"
        icon={<Icon name="paperclip" size={14} />}
        label="첨부"
        tooltip="파일 첨부 (입력칸에 이미지 붙여넣기·끌어다 놓기도 가능)"
        onClick={() => inputRef.current?.click()}
      />
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          state.addFiles(event.target.files);
          event.target.value = '';
        }}
      />
      {state.attachments.map((attachment) => (
        <Token
          key={attachment.id}
          size="sm"
          className="attachment-chip"
          icon={attachment.uploading ? <Spinner size="sm" /> : <Icon name="file" size={14} />}
          label={`${attachment.name}${attachment.originalPath ? ` (${IMAGE_MAX_SIDE}px 로 줄임)` : ''}${attachment.extracted ? ' (텍스트로 풀어 둠)' : ''}${attachment.extractError ? ' (풀기 실패)' : ''}`}
          endContent={attachment.size ? <span className="attachment-size">{formatSize(attachment.size)}</span> : null}
          title={chipTitle(attachment)}
          onRemove={attachment.uploading ? undefined : () => state.remove(attachment.id)}
        />
      ))}
      {!compact && state.attachments.length === 0 && <span className="form-hint">오류 화면·디자인 시안·문서를 첨부하거나 입력칸에 붙여넣으세요. 이미지는 Claude 가 직접 보고, 엑셀·워드·파워포인트는 텍스트로 풀어 전달합니다</span>}
      {state.error && <span className="error-inline" role="alert">{state.error}</span>}
      {actions && <span className="attachment-actions">{actions}</span>}
    </div>
  );
}
