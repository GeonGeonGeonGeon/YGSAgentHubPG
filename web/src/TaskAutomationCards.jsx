import React, { useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import * as api from './api.js';
import { useNow } from './util.js';

// 작업 화면에 뜨는 자동화 카드(Astryx Banner): 도구 사용 승인 요청 · 계획 승인 · 한도 자동 재시도 예정
// 모두 서버가 보내는 세션 요약(pendingPermissions·planReady·autoRetry)으로만 그리고, 처리 결과도 서버 갱신으로 반영

// server/permissions.js REQUEST_TTL_MS 와 맞춤
const TTL_MS = 25 * 60_000;

// 작업 Claude 가 허용 안 된 도구(Bash 등)를 쓰려고 기다리는 중. 25분 안에 답하지 않으면 서버가 거부
export function PermissionRequests({ session, onError }) {
  const [busyId, setBusyId] = useState(null);
  const [denyReason, setDenyReason] = useState('');
  const now = useNow(15_000);
  const decide = async (request, decision) => {
    setBusyId(request.id);
    try {
      await api.decidePermission(session.id, request.id, decision, decision === 'deny' ? denyReason : undefined);
      setDenyReason('');
    } catch (error) {
      onError(error.message);
    } finally {
      setBusyId(null);
    }
  };
  return (
    <section className="permission-requests" aria-label="도구 사용 승인 요청">
      {session.pendingPermissions.map((request) => {
        const leftMinutes = Math.max(0, Math.ceil((Date.parse(request.createdAt) + TTL_MS - now) / 60_000));
        return (
          <Banner
            key={request.id}
            status="warning"
            role="alert"
            title={`도구 사용 승인 요청 · ${request.toolName}`}
            description={`${leftMinutes}분 안에 답하지 않으면 거부됩니다`}
            collapsible={false}
          >
            {request.summary && <pre className="permission-summary">{request.summary}</pre>}
            <details className="permission-details">
              <summary>입력 전체</summary>
              <pre className="permission-input">{request.input}</pre>
            </details>
            <div className="banner-actions">
              <Button size="sm" variant="primary" label="허용" isDisabled={Boolean(busyId)} onClick={() => decide(request, 'allow')} />
              {!request.noAlways && (
                <Button size="sm" label="이 작업에서 계속 허용" isDisabled={Boolean(busyId)} onClick={() => decide(request, 'always')}
                  tooltip={`이 작업이 끝날 때까지 ${request.toolName} 도구는 묻지 않고 허용합니다 (Bash 면 모든 명령)`} />
              )}
              <TextInput size="sm" containerClassName="permission-deny-reason" label="거부 이유" isLabelHidden value={denyReason} onChange={setDenyReason} placeholder="거부 이유 (선택, AI 에게 전달)" />
              <Button size="sm" variant="destructive" label="거부" isDisabled={Boolean(busyId)} onClick={() => decide(request, 'deny')} />
            </div>
          </Banner>
        );
      })}
    </section>
  );
}

// 계획 먼저 작업: 계획을 세우고 멈춘 상태. 승인하면 구현, 고칠 점은 입력창으로 보내면 계획을 다시 세움
export function PlanApprovalBanner({ session, onError }) {
  const [busy, setBusy] = useState(false);
  const approve = async () => {
    setBusy(true);
    try {
      await api.approvePlan(session.id);
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Banner
      status="info"
      role="status"
      title="계획 승인 대기"
      description="아래 결과와 체크리스트로 계획을 확인하세요. 승인하면 이 계획대로 구현하고, 고칠 점을 보내면 파일을 고치지 않고 계획을 다시 세웁니다."
      endContent={<Button size="sm" variant="primary" label={busy ? '시작 중…' : '계획 승인하고 구현'} isDisabled={busy} onClick={approve} />}
    />
  );
}

// 사용량 한도로 실패해 리셋 뒤 자동 재시도가 예약됨
export function AutoRetryNotice({ autoRetry }) {
  return (
    <Banner
      status="info"
      role="status"
      title={`사용량 한도로 실패했습니다. ${new Date(autoRetry.at).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}에 자동으로 다시 시도합니다 (${autoRetry.attempt}/3).`}
      description="지금 다시 시도하거나 지시를 보내면 예약은 취소됩니다."
    />
  );
}
