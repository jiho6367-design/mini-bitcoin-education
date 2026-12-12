import { useState } from "react";

const stages = [
  { name: "서명", title: "100코인을 어떻게 나눌까요?",
    text: "Alice가 100코인짜리 출력을 사용합니다. Bob에게 30코인, 자신에게 거스름돈 69코인을 보내고 차액 1코인은 수수료로 남깁니다." },
  { name: "전파", title: "거래가 도착해도 아직 대기 중입니다.",
    text: "노드 A가 서명과 잔액을 확인하고 거래를 전달합니다. B와 C도 각자 검증해 대기열에 담습니다. 아직 블록에 기록되지는 않았습니다." },
  { name: "블록 확정", title: "어느 노드가 먼저 답을 찾을까요?",
    text: "예시에서는 B가 먼저 목표 해시를 찾았습니다. A와 C도 새 블록을 검증하고 연결하면 세 노드에 같은 거래가 기록됩니다." },
];

function Block({ x, y, winner }: {x: number; y: number; winner: boolean}) {
  return <g transform={`translate(${x},${y})`} strokeWidth="1.6" strokeLinejoin="round">
    {[24, 12, 0].map(offset => <g key={offset} transform={`translate(0,${offset})`}
      stroke={winner && !offset ? "var(--sketch-winner)" : offset ? "var(--sketch-base)" : "var(--sketch-block)"}>
      <path d="M-39 0 0 -20 39 0 0 20Z" fill={offset ? "var(--sketch-layer)" : winner ? "var(--sketch-gold)" : "var(--sketch-mint)"}/>
      <path d="M-39 0 0 20V30L-39 10Z" fill={winner && !offset ? "var(--sketch-gold-front)" : "var(--sketch-mint-front)"}/>
      <path d="M39 0 0 20V30L39 10Z" fill={winner && !offset ? "var(--sketch-gold-side)" : "var(--sketch-mint-side)"}/>
    </g>)}
    <path d="m-10 -1 7 5 13 -9" stroke="var(--sketch-tick)" strokeWidth="4" fill="none" strokeLinecap="round"/>
  </g>;
}

function ExampleDiagram({step}: {step: number}) {
  return <svg className="integrated-sketch" viewBox="0 0 440 212" aria-hidden="true" focusable="false">
    {step === 0 ? <>
      <path className="sketch-path" d="M140 105H177C223 105 197 36 246 36H275M140 105H275M140 105H177C223 105 197 174 246 174H275"/>
      <rect x="6" y="65" width="135" height="80" rx="13" fill="var(--sketch-source)" stroke="var(--sketch-source-line)" />
      <text x="73" y="92" fontSize="16">Alice 입력</text>
      <text className="sketch-number" x="73" y="127">100</text>
      {["Bob", "거스름돈", "수수료"].map((label, i) =>
        <g key={label} transform={`translate(275 ${10 + 69*i})`}>
          <rect width="157" height="52" rx="10" fill="var(--sketch-output)" stroke={["var(--sketch-sent)","var(--sketch-change)","var(--sketch-fee)"][i]}/>
          <text x="48" y="33" fontSize="17">{label}</text>
          <text className="sketch-number" x="122" y="35" style={{fill:["var(--sketch-sent-text)","var(--sketch-change-text)","var(--sketch-fee-text)"][i]}}>{[30,69,1][i]}</text>
          <circle r="4" cy="26" fill={["var(--sketch-sent)","var(--sketch-change)","var(--sketch-fee)"][i]}/>
        </g>)}
    </> : step === 1 ? <>
      <path d="M86 105C176 105 192 46 282 46H309M86 105C176 105 192 166 282 166H309" className="sketch-path"/>
      {[[76,105],[326,46],[326,166]].map(([x,y],i)=>
        <g key={x+y} transform={`translate(${x}, ${y})`}>
          <circle r="36" stroke="var(--sketch-route)" fill="var(--sketch-node)" strokeWidth="2"/>
          <text className="sketch-number" y="8">{["A","B","C"][i]}</text>
          <g transform={`translate(${i ? 53 : -26}, ${i ? -17 : 49})`}>
            {[0,1,2].map(row=><rect key={row} x="0" y={row*12} width={row===2?29:38} height="6" rx="3" fill={row ? "var(--sketch-empty)" : "var(--sketch-pending)"}/>)}
          </g>
        </g>)}
      <text x="204" y="112" fontSize="17">거래 전달</text>
    </> : <>
      <path d="M220 64 74 126M220 64 366 126" className="sketch-path"/>
      <text x="220" y="21" fontSize="16" style={{fill:"var(--sketch-winner-text)"}}>B · 채굴 성공</text>
      <Block x={220} y={60} winner />
      <Block x={72} y={118} winner={false} />
      <Block x={368} y={118} winner={false} />
      <text x="72" y="203" fontSize="17">A · 검증 완료</text>
      <text x="368" y="203" fontSize="17">C · 검증 완료</text>
    </>}
  </svg>;
}

function Preview() {
  const [step, setStep] = useState(0);
  return <section className="integrated-preview" data-testid="transaction-preview" aria-label="거래 흐름 미리보기">
    <div className="preview-heading"><span>거래 흐름 미리보기</span><span>0{step+1} / 03</span></div>
    <div className="preview-steps" role="group" aria-label="미리 볼 단계">
      {stages.map(({name}, i) =>
        <button type="button" key={name} aria-pressed={step === i} onClick={()=>setStep(i)}>{name}</button>)}
    </div>
    <ExampleDiagram key={step} step={step}/>
    <div className="preview-explanation" aria-live="polite" aria-atomic="true">
      <strong>{stages[step].title}</strong>
      <p>{stages[step].text}</p>
    </div>
  </section>;
}

interface StartProps {
  difficulty: number;
  changeDifficulty: (d: number) => void;
  walletNames: string[];
  busy: boolean;
  addWallet: () => void;
  start: (example: boolean) => void;
}

export function IntegratedStart({ difficulty, changeDifficulty, walletNames, busy, addWallet, start }: StartProps) {
  const count = walletNames.length;
  return <>
    <div className="integrated-welcome">
      <section className="integrated-intro" aria-labelledby="integrated-title">
        <div className="intro-kicker">개인 프로젝트 <span aria-hidden="true">/</span> 심화 과정</div>
        <div className="intro-title">
          <h1 tabIndex={-1} id="integrated-title">통합 실습</h1>
          <span className="intro-beta" data-testid="integrated-beta">베타</span>
        </div>
        <p className="intro-lead">거래 한 건이 세 노드의 블록에 기록되는 과정을 직접 따라가 보세요.</p>
        <p className="start-funds">예제 지갑 <strong>Alice 100코인</strong><span>→</span><strong>Bob 0코인</strong></p>
        <div className="start-controls">
          <label htmlFor="beta-difficulty">실습 난이도</label>
          <select id="beta-difficulty" value={difficulty} onChange={e=>changeDifficulty(Number(e.target.value))}>
            {[1,2,3,4].map(n => <option value={n} key={n}>{n} · 선행 0 {n}개{n===2 ? " (기본)" : ""}</option>)}
          </select>
        </div>
        <p className="difficulty-note">해시 앞에 0이 {difficulty}개 이상 필요합니다. 난이도는 시작 후 고정됩니다.</p>
        <div className="integrated-launch">
          {!count && <button type="button" data-action="start" disabled={busy} onClick={()=>start(true)}>
            예제 실습 시작 <span aria-hidden="true">→</span>
          </button>}
          {count < 2 ?
            <button type="button" className={count ? "" : "secondary"} disabled={busy} onClick={addWallet}>
              {count ? "Bob 지갑 생성" : "직접 시작: Alice 지갑 생성"}
            </button>
            : <button type="button" data-action="start" disabled={busy} onClick={()=>start(false)}>생성한 지갑으로 시작</button>}
        </div>
        {count>0 && <p role="status" className="good-text">{walletNames.join(" · ")} 지갑 생성 완료</p>}
      </section>
      <Preview />
    </div>
    <section className="integrated-experiments" aria-label="심화 실험">
      <article><span>01</span><h2>거스름돈 찾기</h2><p>지갑에서 아직 쓰지 않은 거래 출력(UTXO)을 골라 송금액과 수수료를 바꿔 보세요.</p></article>
      <article><span>02</span><h2>세 채굴자 비교</h2><p>채굴 후보를 준비해 한 번씩 계산하세요. 노드별 넌스와 해시가 어떻게 다른지 비교하세요.</p></article>
      <article><span>03</span><h2>변조 흔적 추적</h2><p>블록 복사본의 송금액을 바꾼 뒤, 해시를 다시 계산해도 어떤 검사에서 실패하는지 확인하세요.</p></article>
    </section>
  </>;
}
