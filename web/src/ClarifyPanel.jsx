import React, { useState } from 'react';

const AUTO = 'auto';
const CUSTOM = 'custom';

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

// 실행 전 되묻기 질문 카드: 질문마다 선택지(맨 앞이 추천, 기본 선택)·알아서 판단·직접 입력
export function ClarifyPanel({ questions, busy, onRun, onSkip, onCancel }) {
  const [answers, setAnswers] = useState(() => questions.map(() => ({ choice: 0, custom: '' })));
  const update = (index, patch) => setAnswers((previous) => previous.map((answer, at) => (at === index ? { ...answer, ...patch } : answer)));
  return (
    <section className="clarify-panel" aria-label="실행 전 되묻기">
      <p className="clarify-head">실행 전에 확인할 점 <span className="form-hint">고른 답은 요청 끝에 붙어 함께 전달됩니다</span></p>
      {questions.map((item, index) => (
        <fieldset key={index} className="clarify-question">
          <legend>{index + 1}. {item.question}</legend>
          {item.options.map((option, optionIndex) => (
            <label key={optionIndex} className="clarify-option">
              <input type="radio" name={`clarify-${index}`} checked={answers[index].choice === optionIndex} onChange={() => update(index, { choice: optionIndex })} />
              {option}{optionIndex === 0 && <span className="form-hint"> (추천)</span>}
            </label>
          ))}
          <label className="clarify-option">
            <input type="radio" name={`clarify-${index}`} checked={answers[index].choice === AUTO} onChange={() => update(index, { choice: AUTO })} />
            알아서 판단
          </label>
          <label className="clarify-option clarify-custom">
            <input type="radio" name={`clarify-${index}`} checked={answers[index].choice === CUSTOM} onChange={() => update(index, { choice: CUSTOM })} />
            <input
              type="text"
              value={answers[index].custom}
              placeholder="직접 입력"
              onFocus={() => update(index, { choice: CUSTOM })}
              onChange={(event) => update(index, { choice: CUSTOM, custom: event.target.value })}
            />
          </label>
        </fieldset>
      ))}
      <div className="clarify-actions">
        <button type="button" className="primary-button" disabled={busy} onClick={() => onRun(clarifiedSuffix(questions, answers))}>답 반영해 실행</button>
        <button type="button" disabled={busy} onClick={onSkip}>되묻기 없이 실행</button>
        <button type="button" disabled={busy} onClick={onCancel}>요청 고치기</button>
      </div>
    </section>
  );
}
