import { useLayoutEffect, useRef, useState } from "react";
import type { Block, TamperMode, Transaction } from "../api/types";
import { reviewQuestions } from "./reviewQuestions";

// Deliberately local to the open result. No submissions, analytics or storage.
export function PracticeReview({ chain, tx, mode }: {
  chain: Block[]; tx: Transaction; mode: TamperMode;
}) {
  const questions = reviewQuestions(chain, tx, mode);
  const [index, setIndex] = useState(-1);
  const [chosen, setChosen] = useState<number | null>(null);
  const [misses, setMisses] = useState<string[]>([]);
  const title = useRef<HTMLHeadingElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const current = questions[index];
  useLayoutEffect(() => {
    if (index < 0) return;
    const target = chosen === null ? title.current : feedback.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: chosen === null ? "start" : "nearest", behavior: "instant" });
  }, [index, chosen]);

  function go(next: number) {
    if (next === 0) setMisses([]);
    setChosen(null);
    setIndex(next);
  }
  return <section className="practice-review" aria-label="실습 복습" data-reviewing={current ? "" : undefined}>
    <div className="review-top">
      <strong>실습 복습 · {current ? (index + 1) + " / " + questions.length : "3문제"}</strong>
      {current ? <button type="button" className="text-button review-exit" onClick={() => {
        go(-1);
        requestAnimationFrame(() => start.current?.focus());
      }}>복습 접기</button> : <span>답변은 저장하거나 보내지 않습니다.</span>}
    </div>
    {index === -1 ? <button ref={start} type="button" onClick={() => go(0)}>3문제로 복습하기</button>
      : current ? <>
        <h3 ref={title} tabIndex={-1}>{current.prompt}</h3>
        <div className="review-options">
          {current.choices.map((choice, i) => <button key={choice} type="button"
            className="secondary" disabled={chosen !== null}
            data-answer={chosen === null ? undefined : i === current.answer ? "correct" : chosen === i ? "miss" : undefined}
            onClick={() => {
              setChosen(i);
              if (i !== current.answer) setMisses([...misses, current.topic]);
            }}>
            {chosen !== null && (i === current.answer ? "✓ 정답 · " : chosen === i ? "내 선택 · " : "")}{choice}
          </button>)}
        </div>
        {chosen !== null && <div ref={feedback} tabIndex={-1} className="review-feedback">
          <strong>{chosen === current.answer ? "맞았습니다." : "다시 짚어 볼까요?"}</strong>
          <p>{current.why}</p>
          <button type="button" onClick={() => go(index + 1)}>
            {index + 1 === questions.length ? "복습 마치기" : "다음 문제"}
          </button>
        </div>}
      </> : <>
        <h3 ref={title} tabIndex={-1}>복습 완료 · {questions.length - misses.length}문제 정답</h3>
        <p>{misses.length ? "다시 살펴볼 개념은 " + misses.join(", ") + "입니다."
          : "이번에는 수수료를 바꿔 송금하고 거스름돈과 채굴 보상을 비교해 보세요."}</p>
        <button type="button" className="secondary" onClick={() => go(0)}>다시 풀기</button>
      </>}
  </section>;
}
