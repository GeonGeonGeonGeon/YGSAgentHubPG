import React from 'react';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';

// 긴 양식용 측면 시트 (Astryx Drawer): 가운데 창 대신 오른쪽에서 밀려 나와 뒤 화면 맥락이 보임. 포커스 가둠·Esc 닫기·연 요소로 포커스 복귀는 Drawer 가 맡음
// purpose="form" 이라 바깥(어두운 막) 누름으로는 닫히지 않음 (쓰던 양식을 잃지 않게). 닫기는 Esc·머리글 ✕·바닥 단추
// 부모가 열 때만 그려야 함: 닫힌 Drawer 도 aria-modal="true" 를 남겨 허브 단축키 검사를 막음 (ConfirmDialog.jsx 참고)
// as: 'form' 이면 onSubmit 을 받음 (머리·본문·바닥 전체를 감싸 바닥의 submit 단추가 동작). footer: 아래 고정 단추 줄
// 처음 포커스할 입력에는 호출하는 쪽에서 data-autofocus 를 붙임 (없으면 브라우저 기본)
// 시트 안에서 확인 창을 띄우면 확인 창은 시트 밖(형제)에 그림
export function SideSheet({ title, subtitle, onClose, as: Tag = 'div', onSubmit, footer = null, children }) {
  const close = (open) => { if (!open) onClose(); };
  return (
    <Drawer isOpen onOpenChange={close} label={title} width={520} purpose="form">
      <Tag className="side-sheet" onSubmit={onSubmit}>
        <Layout
          header={<DrawerHeader title={title} subtitle={subtitle && <span className="side-sheet-sub">{subtitle}</span>} onOpenChange={close} />}
          content={<LayoutContent><div className="side-sheet-body">{children}</div></LayoutContent>}
          footer={footer && <LayoutFooter><div className="dialog-buttons side-sheet-foot">{footer}</div></LayoutFooter>}
        />
      </Tag>
    </Drawer>
  );
}
