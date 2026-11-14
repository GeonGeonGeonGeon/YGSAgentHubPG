import React, { useEffect, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import * as api from './api.js';
import { Icon } from './icons.jsx';
import { formatRelative, useNow } from './util.js';

const USAGE_POLL_INTERVAL_MS = 60_000;
// 이보다 오래된 사용량은 흐리게 표시
const STALE_USAGE_MS = 60 * 60_000;

// 중앙 화면 제목 줄. 우측에 사용량 표시
export function TitleRow({ children, actions }) {
  return (
    <div className="title-row">
      <h2>{children}</h2>
      {actions}
      <UsageSummary />
    </div>
  );
}

// 사용량 조회·갱신 상태. 제목 줄 요약과 홈 카드가 함께 씀
export function useUsage() {
  const [usageByProvider, setUsageByProvider] = useState({});
  const [refreshingClaude, setRefreshingClaude] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const now = useNow(USAGE_POLL_INTERVAL_MS);

  useEffect(() => {
    const load = () => api.fetchUsage()
      .then((usage) => {
        setUsageByProvider(usage);
        setErrorMessage('');
      })
      .catch((error) => setErrorMessage(`사용량 조회 실패: ${error.message}`));
    load();
    const timer = setInterval(load, USAGE_POLL_INTERVAL_MS);
    const unsubscribe = api.subscribe((message) => {
      if (message.type === 'usage') setUsageByProvider((previous) => ({ ...previous, [message.provider]: message.usage }));
    });
    const unsubscribeConnection = api.subscribeConnection(({ reconnected }) => reconnected && load());
    return () => {
      clearInterval(timer);
      unsubscribe();
      unsubscribeConnection();
    };
  }, []);

  const refreshClaude = async () => {
    setRefreshingClaude(true);
    setErrorMessage('');
    try {
      const claudeUsage = await api.refreshClaudeUsage();
      setUsageByProvider((previous) => ({ ...previous, claude: claudeUsage }));
    } catch (error) {
      setErrorMessage(`Claude 사용량 갱신 실패: ${error.message}`);
    } finally {
      setRefreshingClaude(false);
    }
  };

  return { usageByProvider, refreshingClaude, errorMessage, now, refreshClaude };
}

function UsageSummary() {
  const { usageByProvider, refreshingClaude, errorMessage, now, refreshClaude } = useUsage();
  return (
    <div className="usage-summary">
      <span className="usage-legend" title="최근 5시간 한도 사용률 / 주간 한도 사용률">사용량 5시간/주간</span>
      <UsageText label="Claude" usage={usageByProvider.claude} now={now} />
      <IconButton
        size="sm"
        variant="ghost"
        icon={<Icon name="refresh" size={14} />}
        label="Claude 사용량 갱신"
        tooltip="Claude 사용량 갱신 (haiku 1회 호출)"
        isLoading={refreshingClaude}
        onClick={refreshClaude}
      />
      <UsageText label="Codex" usage={usageByProvider.codex} now={now} />
      {errorMessage && <Badge variant="error" icon={<Icon name="warning" size={12} />} label="조회 실패" title={errorMessage} role="alert" />}
    </div>
  );
}

// 리셋까지 남은 시간을 짧게: 45분 · 2시간10분 · 3일4시간. 이미 지났으면 리셋됨
function formatRemaining(resetsAt, now) {
  const resetTime = new Date(resetsAt).getTime();
  if (!Number.isFinite(resetTime)) return '';
  const totalMinutes = Math.ceil((resetTime - now) / 60_000);
  if (totalMinutes <= 0) return '리셋됨';
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}일${hours ? `${hours}시간` : ''}`;
  if (hours > 0) return `${hours}시간${minutes ? `${minutes}분` : ''}`;
  return `${minutes}분`;
}

// 한도 임박(90% 이상) 항목. 측정이 1시간 넘게 오래됐거나 이미 리셋된 값은 제외
export function usageWarnings(usageByProvider, now) {
  const warnings = [];
  for (const [provider, label] of [['claude', 'Claude'], ['codex', 'Codex']]) {
    const usage = usageByProvider[provider];
    if (!usage || now - new Date(usage.observedAt).getTime() > STALE_USAGE_MS) continue;
    for (const [name, usageWindow] of [['5시간', usage.fiveHour], ['주간', usage.sevenDay]]) {
      if (!usageWindow || usageWindow.usedPercent < 90) continue;
      if (usageWindow.resetsAt && new Date(usageWindow.resetsAt).getTime() <= now) continue;
      warnings.push(`${label} ${name} 한도 ${Math.round(Math.min(100, usageWindow.usedPercent))}%`);
    }
  }
  return warnings;
}

// 사용률 막대 색: 70% 이상 노랑, 90% 이상 빨강
const levelOf = (percent) => (percent >= 90 ? 'high' : percent >= 70 ? 'mid' : 'low');
const BAR_VARIANT = { low: 'success', mid: 'warning', high: 'error' };

// 홈 카드용 사용량 상세: AI 별 5시간·주간 사용률 막대와 리셋까지 남은 시간을 겉으로 표시
export function UsageDetail({ usage: usageState }) {
  const { usageByProvider, refreshingClaude, errorMessage, now, refreshClaude } = usageState;
  const row = (label, usage) => (
    <div className={`usage-detail-provider ${usage && now - new Date(usage.observedAt).getTime() > STALE_USAGE_MS ? 'usage-stale' : ''}`}>
      <div className="usage-detail-name">
        <strong>{label}</strong>
        <span className="usage-observed">{usage ? `${formatRelative(usage.observedAt, now)} 측정` : '기록 없음'}</span>
      </div>
      {[['5시간', usage?.fiveHour], ['주간', usage?.sevenDay]].map(([name, usageWindow]) => {
        const percent = usageWindow ? Math.round(Math.min(100, usageWindow.usedPercent)) : null;
        const remaining = usageWindow?.resetsAt ? formatRemaining(usageWindow.resetsAt, now) : '';
        return (
          <div key={name} className="usage-detail-row" title={usageWindow?.resetsAt ? `리셋 ${new Date(usageWindow.resetsAt).toLocaleString()}` : undefined}>
            <span className="usage-detail-label">{name}</span>
            <ProgressBar
              label={`${label} ${name} 사용률`}
              isLabelHidden
              value={percent ?? 0}
              variant={percent == null ? undefined : BAR_VARIANT[levelOf(percent)]}
              isDisabled={percent == null}
            />
            <span className="usage-detail-percent">{percent == null ? '-' : `${percent}%`}</span>
            <span className="usage-detail-reset">{remaining && (remaining === '리셋됨' ? remaining : `${remaining} 후 리셋`)}</span>
          </div>
        );
      })}
    </div>
  );
  return (
    <>
      {row('Claude', usageByProvider.claude)}
      {row('Codex', usageByProvider.codex)}
      <div className="home-card-actions">
        <Button
          size="sm"
          variant="ghost"
          icon={<Icon name="refresh" size={14} />}
          label="Claude 갱신"
          tooltip="haiku 1회 호출로 Claude 사용량을 다시 측정"
          isLoading={refreshingClaude}
          onClick={refreshClaude}
        />
      </div>
      {errorMessage && <Banner status="error" role="alert" title={errorMessage} />}
    </>
  );
}

// AI 별로 5시간·주간 사용률을 작은 막대 두 개로. 숫자는 막대 옆, 리셋까지 남은 시간·측정 시각은 마우스를 올리면 보임
function UsageText({ label, usage, now }) {
  if (!usage) return <span title="아직 기록된 사용량이 없음">{label} 기록 없음</span>;
  const describe = (name, usageWindow) => {
    if (!usageWindow) return `${name}: 기록 없음`;
    const remaining = usageWindow.resetsAt ? formatRemaining(usageWindow.resetsAt, now) : '';
    const resetAt = usageWindow.resetsAt ? new Date(usageWindow.resetsAt).toLocaleString() : '-';
    return `${name}: ${Math.round(Math.min(100, usageWindow.usedPercent))}%${remaining ? ` · 리셋까지 ${remaining}` : ''} (${resetAt})`;
  };
  const bar = (name, usageWindow) => {
    const percent = usageWindow ? Math.round(Math.min(100, usageWindow.usedPercent)) : null;
    const remaining = usageWindow?.resetsAt ? formatRemaining(usageWindow.resetsAt, now) : '';
    return (
      <span className="usage-meter" aria-label={describe(name, usageWindow)}>
        <span className={`usage-meter-bar usage-meter-${percent == null ? 'none' : levelOf(percent)}`} aria-hidden="true">
          <span style={{ width: `${percent ?? 0}%` }} />
        </span>
        {percent == null ? '-' : `${percent}%`}
        {remaining && <span className="usage-observed"> ({remaining === '리셋됨' ? remaining : `${remaining} 후`})</span>}
      </span>
    );
  };
  const stale = now - new Date(usage.observedAt).getTime() > STALE_USAGE_MS;
  const tooltip = `${label} 사용률 (${new Date(usage.observedAt).toLocaleString()} 기준)\n${describe('최근 5시간', usage.fiveHour)}\n${describe('주간', usage.sevenDay)}`;
  // 측정 시각은 오래된 값일 때만 겉에 표시하고 평소엔 툴팁으로
  return (
    <span className={`usage-provider ${stale ? 'usage-stale' : ''}`} title={tooltip}>
      {label} {bar('최근 5시간', usage.fiveHour)}{bar('주간', usage.sevenDay)}
      {stale && <span className="usage-observed"> · {formatRelative(usage.observedAt, now)} 값</span>}
    </span>
  );
}
