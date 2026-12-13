import { formatTime, type TimedSample } from "./timing";

export function NonceViews({ research = false }: { research?: boolean }) {
  return <nav className="nonce-views" aria-label="넌스 찾기 화면">
    <a href="/hashcash" aria-current={!research ? "page" : undefined}>기본 실습</a>
    <a href="/hashcash?view=research" aria-current={research ? "page" : undefined}>성능 연구실</a>
  </nav>;
}

export function NonceTiming({ sample, done }: { sample: TimedSample; done: boolean }) {
  return <dl aria-label="탐색 시작부터 경과 시간" className="nonce-timing" data-testid="nonce-timing">
    <div><dt>준비 완료</dt><dd>{formatTime(sample.readyMs)}</dd></div>
    <div><dt>첫 정답 확인</dt><dd>{formatTime(sample.proofMs)}</dd></div>
    <div><dt>집계 종료</dt><dd>{done ? formatTime(sample.elapsedMs) : "—"}</dd></div>
    {done && sample.proofMs !== undefined && sample.elapsedMs >= sample.proofMs &&
      <div className="nonce-after-proof"><dt>정답 확인 후 집계에 걸린 시간</dt><dd>{formatTime(sample.elapsedMs - sample.proofMs)}</dd></div>}
  </dl>;
}
