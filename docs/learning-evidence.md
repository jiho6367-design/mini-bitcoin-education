# 블록체인 실습실을 어떻게 검증했나

[넌스 찾기 열기](https://blockchain-practice.onrender.com/hashcash) · [평가 진행과 채점](assessment.md) · [실측 자료 80건](nonce-hardware.csv) · [30명 동시 실습과 복원](operations-drill.md)

학습자가 양쪽 난이도에 똑같이 **5,096회**를 기록했다. 두 번 실행했는지, 같은 결과를 옮겨 적었는지 시도 횟수만 보고 판단할 수 있을까? 이 질문을 출발점으로 브라우저에서 실제 계산한 구간과 서버의 검증 결과를 대조했다.

## 같은 횟수로 다른 답을 찾은 이유

메시지는 `mini-bitcoin-nonce-study-01`, 시작 넌스는 `0`으로 고정했다. 메시지 뒤에 10진수 넌스를 이어 붙이고 SHA-256을 한 번 계산한다. 앞에서부터 16진수 0이 두 개 이상이면 난이도 2, 세 개 이상이면 난이도 3 조건을 만족한다. [실제 비트코인과의 차이](bitcoin-differences.md)

| 난이도 | 순서대로 탐색한 첫 정답 | CPU 계산 횟수 | GPU 계산 횟수 |
| --- | ---: | ---: | ---: |
| 2 | 1,073 | 1,074 | 5,096 |
| 3 | 4,066 | 4,067 | 5,096 |

CPU는 넌스 0부터 하나씩 계산하고 정답을 찾으면 멈춘다. GPU는 자릿수가 같은 넌스를 최대 4,096개씩 묶는다. 앞의 세 묶음은 0~9, 10~99, 100~999다. 네 번째 묶음인 1,000~5,095에 두 정답이 모두 들어 있어 각각 5,096회를 계산했다. 두 장치를 함께 쓰면 먼저 결과를 보낸 구간이 다를 수 있다. 실제로 난이도 2에서 5,217을 먼저 찾은 경우도 있었다.

## 서버가 확인하는 범위

1. 평가 탭과 연결된 실습에서 탐색을 시작할 때 서버가 참가자와 난이도에 연결된 일회성 번호를 발급한다.
2. 브라우저의 작업 스레드가 계산을 끝낸 구간과 CPU·GPU 구분을 기록한다. 실행 번호, 난이도, 구간과 끝 해시를 묶어 검증값을 만든다.
3. 서버가 구간의 중복, 계산 횟수, 검증값과 해당 구간의 정답을 다시 확인한다. 최종 답안의 넌스·해시·시도 횟수까지 일치하는 기록만 남긴다. 같은 완료 요청을 다시 받아도 실행을 중복 집계하지 않는다.
4. 운영자는 자기보고, 해시 조건, 실행 기록을 따로 읽는다. 올바른 해시만 입력했거나 시도 횟수를 다르게 적으면 해시 조건이 맞아도 실행을 확인하지 못할 수 있다. 수집 전 제출에는 별도 표시를 한다.

기록은 브라우저가 보낸 계산 내역과 서버의 재검산이 일치했다는 근거다. 기기 신원, 부정행위 유무, 도움 없이 수행했는지는 증명할 수 없다. 기기별 실측은 아래 별도 테스트에서 확인했다.

[작업 스레드](../experiments/blockchain-practice/frontend/src/hashcash/hashcash.worker.ts) · [구간 배정](../experiments/blockchain-practice/frontend/src/hashcash/runner.ts) · [서버 검증](../experiments/blockchain-practice/assessment_nonce.py) · [회귀 검사](../experiments/blockchain-practice/tests/test_nonce_execution.py)

## 실제 기기에서 측정한 시간

아래 표는 한 메시지로 측정한 기존 실험이다. **[6개 메시지로 반복한 240회 추가 실험](nonce-benchmark.md)**에서는 메시지에 따라 CPU와 자동 모드의 완료 시간 순서가 바뀌었다. 측정 범위와 반복 조건이 달라 두 실험을 따로 제시한다.

2026년 12월 12일 Windows PC 한 대에서 Chrome과 Edge를 각각 실행했다. 자동, CPU, GPU, CPU+GPU의 네 모드와 두 난이도를 다섯 번씩 측정했다. 아래 값은 각 조건 5회의 중앙값이며 단위는 ms다. 자동 모드에서는 두 브라우저 모두 GPU 계산 횟수가 양수였고 CPU 계산 횟수는 0이었다. 소프트웨어 대체 어댑터는 제외했다.

| 브라우저와 WebGPU 어댑터 | 난이도 | 자동 | CPU | GPU | CPU+GPU |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chrome · Intel Xe-3 LPG | 2 | 74.5 | 28.2 | 70.5 | 69.1 |
| Chrome · Intel Xe-3 LPG | 3 | 67.1 | 153.6 | 68.6 | 71.0 |
| Edge · NVIDIA Blackwell | 2 | 135.7 | 27.5 | 136.5 | 133.5 |
| Edge · NVIDIA Blackwell | 3 | 132.9 | 158.3 | 133.4 | 134.9 |

이 조건에서는 난이도 2의 CPU 순차 탐색 시간이 가장 짧았다. 난이도 3에서는 GPU로 실행한 중앙값이 CPU보다 작았다. 시간은 장치 준비를 포함한 브라우저 내부 측정값이며 서버 왕복은 제외한다. 브라우저와 어댑터가 함께 달라졌고 같은 메시지를 반복했으므로 제조사별 성능이나 난이도별 평균 작업량으로 일반화할 수 없다.

### 재현 방법

Python 3.13, Node.js 24, Chrome, Edge와 WebGPU를 지원하는 PC에서 저장소 루트를 기준으로 다음 명령을 실행한다. 임시 서버는 루프백에만 열고 테스트용 메모리 저장소를 사용한다. 운영 데이터베이스 환경 변수가 없는 새 터미널에서 진행한다.

```powershell
npm ci
Set-Location experiments/blockchain-practice
python -m pip install -r requirements.txt
npm ci --prefix frontend
npm run build --prefix frontend
$env:PORT = "5093"
$env:TEAM_DATABASE_URL = ""
$env:ASSESSMENT_ADMIN_SECRET = "assessment-browser-test-only"
$env:ASSESSMENT_DATABASE = ":memory:"
$env:KAKAO_PRACTICE_DB = ":memory:"
$env:TEAM_EDUCATION_DB = ":memory:"
python -B app.py
```

두 번째 터미널을 저장소 루트에서 열고 아래 명령으로 실행한다. [점검 도구](../experiments/blockchain-practice/scripts/verify_nonce_hardware.mjs)는 한 번에 16개 결과를 출력한다. 매번 새 테스트 회차를 사용하고 브라우저가 보낸 해시를 Node.js로 다시 계산한다. 완료 후 첫 터미널에서 Ctrl+C로 서버를 닫는다.

```powershell
1..5 | ForEach-Object {
    node experiments/blockchain-practice/scripts/verify_nonce_hardware.mjs
    if ($LASTEXITCODE -ne 0) { throw "기기 검사 실패" }
}
```

## 제출한 뒤 학습자가 확인하는 내용

복습에서 넌스 찾기, 송금, 동기화를 선택하면 실습과 비트코인의 동작을 단계별로 비교할 수 있다. 예를 들어 실습의 넌스 찾기는 메시지와 넌스로 해시를 계산한다. 실제 비트코인 채굴은 앞 블록 해시와 거래 요약값 등이 든 블록 헤더를 사용한다.

선택형 문항은 제출 후에 사전·사후별로 본인 답과 해설을 확인한다. 블록 연결 예시에서 **변조**를 누르면 20코인이 30코인으로 바뀌고 다음 블록에 남은 해시와 다시 계산한 해시가 달라진다. **동기화 복구**를 누르면 금액과 연결 검사가 어떻게 바뀌는지 볼 수 있다. 실제 장부는 보존된다.

![변조한 블록에서 두 해시가 달라 연결 검사가 실패한 예시](screenshots/assessment-chain-review.png)

운영자는 경험별 점수 변화, 사용 편의성 응답 인원과 막힌 단계를 함께 본다. [운영자 통계 예시](screenshots/assessment-stats-example.png)는 화면 검사용 가상 응답 한 건으로 만들었다. 실제 학습 평가 자료와 구분해 사용한다.

## 후속 연구에서 확인할 질문

- **학습 효과**는 입문형과 심화형을 나눠 같은 참가자의 채점 완료된 사전·사후 점수를 비교한다. 유형별 대응 인원과 미채점 수를 밝히고, 기초 8점과 넌스 4점을 각각 보고한다. 문제 순서와 이전 실습 경험의 영향을 함께 점검한다.
- **편의성**은 실습별로 다음 버튼 찾기, 안내, 결과 이해 점수와 문항별 유효 응답 수를 제시한다. ‘보지 않음’과 무응답을 평균에서 뺀다. 막힌 단계별 인원은 한 사람이 여러 단계에 포함될 수 있어 합산하지 않는다.
- **성능**은 기기와 브라우저를 바꿔도 [이번 결과](nonce-benchmark.md)가 반복되는지 확인할 수 있다. 이번 측정은 워커 준비와 완료 시점을 구분했다. 병렬 탐색 도중 실제로 첫 정답을 발견한 순간은 따로 측정하지 않았다.
- 공동 실습은 **학습 효과 평가 계획·미측정**으로 유지한다. 세 사람의 동시 시작이나 30명의 합성 요청 시험은 시스템 동작에 관한 근거다.
