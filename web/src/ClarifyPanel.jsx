import React, { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList';
import { TextInput } from '@astryxdesign/core/TextInput';

const AUTO = 'auto';
const CUSTOM = 'custom';
// 라디오 값은 문자열이라 선택지 번호는 숫자로 되돌림
const choiceOf = (value) => (value === AUTO || value === CUSTOM ? value : Number(value));

// 고른 답을 요청 끝에 붙일 글. '알아서' 는 AI 판단에 맡긴다고 적음
export function clarifiedSuffix(questions, answers) {
  const lines = questions.map((item, index) => {
    const answer = answers[index] ?? {};
    const text = answer.choice === AUTO ? '알아서 판단'
      : answer.choice === CUSTOM ? answer.custom?.trim()
        : item.options[answer.choice];
    return text ? `- ${item.question} → ${text}` : '';
  }).filter(Boolean);
  return lines.length ? `\n\n[실행 전 확인한 사항]\n${lines.join('\n')}` : '';
}

// 실행 전 되묻기 질문 카드: 질문마다 선택지(맨 앞이 추천, 기본 선택)·알아서 판단·직접 입력 (Astryx RadioList)
export function ClarifyPanel({ questions, busy, onRun, onSkip, onCancel }) {
  const [answers, setAnswers] = useState(() => questions.map(() => ({ choice: 0, custom: '' })));
  const update = (index, patch) => setAnswers((previous) => previous.map((answer, at) => (at === index ? { ...answer, ...patch } : answer)));
  return (
    <section className="clarify-panel" aria-label="실행 전 되묻기">
      <p className="clarify-head">실행 전에 확인할 점 <span className="form-hint">고른 답은 요청 끝에 붙어 함께 전달됩니다</span></p>
      {questions.map((item, index) => (
        <RadioList
          key={index}
          size="sm"
          containerClassName="clarify-question"
          label={`${index + 1}. ${item.question}`}
          value={String(answers[index].choice)}
          onChange={(value) => update(index, { choice: choiceOf(value) })}
        >
          {item.options.map((option, optionIndex) => (
            <RadioListItem key={optionIndex} value={String(optionIndex)} label={optionIndex === 0 ? <>{option}<span className="form-hint"> (추천)</span></> : option} />
          ))}
          <RadioListItem value={AUTO} label="알아서 판단" />
          {/* 직접 입력: 입력칸을 누르거나 쓰면 이 항목이 골라짐. 입력칸은 행 클릭 위임에서 빠짐(입력 요소) */}
          <RadioListItem
            value={CUSTOM}
            aria-label="직접 입력"
            label={(
              <TextInput
                size="sm"
                label="직접 입력"
                isLabelHidden
                value={answers[index].custom}
                placeholder="직접 입력"
                onFocus={() => update(index, { choice: CUSTOM })}
                onChange={(value) => update(index, { choice: CUSTOM, custom: value })}
              />
            )}
          />
        </RadioList>
      ))}
      <div className="clarify-actions">
        <Button variant="primary" label="답 반영해 실행" isDisabled={busy} onClick={() => onRun(clarifiedSuffix(questions, answers))} />
        <Button variant="secondary" label="되묻기 없이 실행" isDisabled={busy} onClick={onSkip} />
        <Button variant="secondary" label="요청 고치기" isDisabled={busy} onClick={onCancel} />
      </div>
    </section>
  );
}
