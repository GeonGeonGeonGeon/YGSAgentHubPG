import React from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { EmptyState as AstryxEmptyState } from '@astryxdesign/core/EmptyState';
import { Skeleton as AstryxSkeleton } from '@astryxdesign/core/Skeleton';

// 작업 패널 공용 빈 화면 (Astryx EmptyState): 아이콘 · 제목 · 다음 행동 안내 · (선택) 버튼
// 설명(hint)은 설정 `글 양: 간결` 이면 CSS 로 숨김 (.panel-empty .astryx-empty-state-description)
export function EmptyState({ icon = '·', title, hint, children }) {
  return (
    <AstryxEmptyState
      className="panel-empty"
      isCompact
      headingLevel={4}
      icon={<span className="panel-empty-icon">{icon}</span>}
      title={title}
      description={hint}
      actions={children}
    />
  );
}

// 작업 패널 구역 카드 (.wp-card, ui2-panel.css): 머리 = 제목 · 옆 요약(meta) · 오른쪽 도구(actions)
export function PanelCard({ title, meta = null, actions = null, className = '', children, ...rest }) {
  return (
    <section className={`wp-card${className ? ` ${className}` : ''}`} {...rest}>
      {(title || actions) && (
        <div className="wp-card-head">
          {title && <h4 className="wp-card-title">{title}</h4>}
          {meta && <span className="wp-card-meta">{meta}</span>}
          {actions && <span className="wp-card-actions">{actions}</span>}
        </div>
      )}
      {children}
    </section>
  );
}

export function ErrorState({ message, onRetry }) {
  return (
    <Banner
      className="panel-error"
      status="error"
      role="alert"
      title="불러오지 못했습니다"
      description={message}
      endContent={onRetry && <Button size="sm" label="다시 시도" onClick={onRetry} />}
    />
  );
}

// 불러오는 동안 목록 모양의 뼈대를 보여줌
export function Skeleton({ rows = 4 }) {
  return (
    <div className="panel-skeleton" role="status" aria-label="불러오는 중">
      {Array.from({ length: rows }, (_, index) => <AstryxSkeleton key={index} index={index} width={`${88 - ((index * 17) % 40)}%`} height={14} radius={1} />)}
    </div>
  );
}

