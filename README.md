# 강지호의 블록체인 실습실

**[통합 실습 시작하기](https://jiho-bitcoin-lab.onrender.com/advanced)** · [넌스 성능 연구실](https://jiho-bitcoin-lab.onrender.com/hashcash?view=research) · [저장된 실습 열기](https://jiho-bitcoin-lab.onrender.com/advanced?archive=1) · [3분 따라 하기](docs/personal-mobile-preview.md) · [배포 화면과 검증 결과](docs/personal-verification.md#개인-공개판-확인)

세 노드가 모두 송금을 받았는데도 받는 사람의 잔액이 그대로인 이유는 무엇일까요? 송금 한 건을 직접 작성하고 서명한 뒤, 거래가 대기열에서 블록으로 옮겨 가는 순간을 관찰하세요. 마지막에는 블록의 복사본에서 금액을 바꿔 보고, 해시를 다시 계산해도 어떤 검사가 실패하는지 확인할 수 있습니다.

[![개인판 통합 실습 시작 화면. 100코인이 송금 30, 거스름돈 69, 수수료 1로 나뉜다.](docs/screenshots/personal-start-guide.png)](https://jiho-bitcoin-lab.onrender.com/advanced)

## 첫 송금 따라 하기

[통합 실습](https://jiho-bitcoin-lab.onrender.com/advanced)에서 난이도 **1**을 고르고 **예제 실습 시작**을 누르세요. 처음에는 Alice에게 100코인, Bob에게 0코인이 있습니다. 송금액 30과 수수료 1을 그대로 쓰면 거스름돈은 69코인입니다.

| 누를 곳 | 확인할 변화 |
| --- | --- |
| 1. 거래 작성 → 2. 전자서명 → 3. 검증·전파 | 출발 노드만 거래를 받습니다. 거래 수신 **1/3**, 블록 포함 **0/3**입니다. |
| 검증 결과 확인 → 거래 전달 살펴보기 → 메시지 자동 전달 | 세 노드가 거래를 기다립니다. 거래 수신 **3/3**, 블록 포함 **0/3**입니다. |
| 채굴 준비 살펴보기 → 세 후보 준비 → 경쟁 시작 / 계속 | 한 채굴자가 먼저 블록을 찾아 **1/3**이 됩니다. |
| 전달 상태 살펴보기 → 메시지 자동 전달 → 잔액 확인하기 | 세 노드가 블록을 검증해 연결합니다. 블록 포함 **3/3**, Alice 69코인, Bob 30코인입니다. |
| 변조 실험 → 복사본 변조·검증 → 해시만 재계산 | 거래 목록 해시와 전자서명의 판정이 어떻게 달라지는지 비교합니다. **3문제로 복습하기**에서 직접 사용한 금액으로 수수료를 계산해 보세요. |

**3/3은 선택한 거래가 세 노드의 현재 체인에 들어 있다는 뜻입니다.** 그 거래 뒤에 블록이 세 개 더 쌓였다는 의미는 없습니다. 두 번째로 실습할 때는 같은 장부로 다시 송금하거나 수수료를 바꿔 거스름돈을 예측해 보세요. 복습 답은 브라우저 안에서만 판정하며 제출하거나 저장하지 않습니다.

<details>
<summary>휴대폰 화면에서 전파 전후 비교하기</summary>

| 채굴 전 | 블록 전달 후 | 변조 후 복습 |
| --- | --- | --- |
| ![노드 세 곳이 거래를 받았지만 블록 포함은 0](docs/screenshots/personal-received.png) | ![블록을 전달한 뒤 세 곳 모두 포함](docs/screenshots/personal-included.png) | ![휴대폰에서 실습 복습 문항을 읽는 화면](docs/screenshots/personal-review.png) |

로컬 테스트용 장부로 캡처한 320px 브라우저 화면입니다. [모바일 점검 순서](docs/personal-mobile-preview.md)

</details>

## 넌스 찾기와 개인 성능 연구

**GPU가 정답을 찾았는데 왜 계산 횟수가 더 늘어날까요?** 여러 연산 장치가 다른 구간을 맡으면 한 장치가 정답을 찾을 때 다른 장치는 이미 계산 중일 수 있습니다. [기본 실습](https://jiho-bitcoin-lab.onrender.com/hashcash)에서 첫 정답 확인과 집계 종료 시각을 비교하세요. 순서대로 세었을 때의 후보 번호도 확인할 수 있습니다.

기본 실습의 **해시 다시 검증**을 누르면 같은 입력으로 답을 확인합니다. **연산 방식 비교하기**를 누르면 연구실로 이동합니다. 메시지, 시작 넌스, 난이도 또는 연산 방식을 바꾸면 기존 답에 **이전 조건의 결과**가 표시됩니다.

1. [성능 연구실](https://jiho-bitcoin-lab.onrender.com/hashcash?view=research)에서 **30초 비교**를 선택하고 난이도 7과 영문 예제로 시작합니다. CPU, GPU, CPU+GPU를 한 번씩 비교하면 최대 90초가 걸립니다.
2. 장치별로 초당 계산한 횟수와 실제로 찾은 답을 구분해 보세요. **완주 탐색**은 한 가지 방식으로 정답을 찾을 때까지 실행합니다. 기기가 뜨거워지면 **중지**를 누르세요.
3. 다른 탭으로 이동하면 연구실의 연산이 중지됩니다. 새로고침 전에 **전체 CSV 저장**으로 결과를 보관하세요. 입력한 메시지도 파일에 포함됩니다.

**[난이도 10 정답을 바로 검산하기](https://jiho-bitcoin-lab.onrender.com/hashcash?view=research#published-proof)** · 개인 PC에서 약 7분 27초 동안 찾아낸 넌스와 그다음 숫자를 직접 비교할 수 있습니다. 각 버튼은 해시를 한 번만 계산합니다.

개인 연구에서 총 143건을 실행했습니다. 두 표시 방식 모두 완주한 43쌍 중 9쌍에서는 집계가 끝나기 전에 정답이 보였습니다. 전체 실행 시간의 일관된 단축은 관측하지 못했습니다.

[연구 방법과 실측 그래프](docs/personal-nonce-research.md) · [실행별 CSV](docs/personal-nonce/trials.csv) · [대조쌍 CSV](docs/personal-nonce/pairs.csv) · [기존 난이도 2·3 실험](docs/nonce-benchmark.md)

## 기록을 가져가는 방법

개인 공개판의 서버 저장소는 **임시**입니다. 서버가 교체되거나 브라우저 쿠키가 달라지면 이전 목록이 비어 있을 수 있습니다. 나중에 다시 조작하려면 **지금 저장 → 저장된 실습 → 실습 파일 저장**을 누르세요.

| 목적 | 사용할 방법 |
| --- | --- |
| 같은 브라우저에서 이어 하기 | [저장된 실습](https://jiho-bitcoin-lab.onrender.com/advanced?archive=1)에서 해당 기록의 **이어 하기**를 누릅니다. 이 주소로 다른 사람의 기록은 열리지 않습니다. |
| 다른 기기에서 다시 실습하기 | 내려받은 `.btclab`을 같은 개인판의 **실습 파일 불러오기 → 새 기록으로 복원 → 이어 하기**로 엽니다. 원본과 별도의 사본이 생깁니다. |
| 결과만 오프라인에서 읽기 | **HTML로 저장**한 파일을 브라우저에서 엽니다. HTML은 열람 전용입니다. |

실습 파일에는 모의 지갑과 키가 들어 있습니다. 파일을 가진 사람이 이 개인판에서 사본을 만들 수 있으므로 공개 저장소에 올리지 마세요. 발급 서버의 키가 바뀌면 복원이 어렵습니다. [보관 범위와 복구 조건](docs/personal-storage-recovery.md)

## 어디서 시작할까요?

- **[기초 실습](https://jiho-bitcoin-lab.onrender.com/)**에서 50코인 지급을 먼저 채굴로 확정하고 송금·검증·동기화를 익힙니다.
- **[통합 실습 베타](https://jiho-bitcoin-lab.onrender.com/advanced)**에서 아직 쓰지 않은 거래 출력(UTXO)을 고르고 세 노드의 장부를 비교합니다.
- [넌스 찾기](https://jiho-bitcoin-lab.onrender.com/hashcash) · [공동 실습 입구](https://jiho-bitcoin-lab.onrender.com/?classroom=join) · [기초 실습 구성도](https://jiho-bitcoin-lab.onrender.com/architecture)

모든 코인과 지갑은 학습용입니다. A·B·C는 한 서버가 모의하는 노드입니다. 난이도와 메시지 전달을 직접 조절할 수 있고 실제 자산은 이동하지 않습니다. [실제 비트코인과의 차이](docs/bitcoin-differences.md)

## 로컬에서 실행하기

Windows에서 Python 3.13과 Node.js 24를 설치한 뒤 아래 명령을 실행하세요. 저장소가 이미 있다면 `personal-integrated-beta` 브랜치의 루트에서 세 번째 줄부터 시작합니다.

```powershell
git clone --single-branch --branch personal-integrated-beta https://github.com/jiho6367-design/mini-bitcoin-education.git
Set-Location mini-bitcoin-education
Set-Location experiments/blockchain-practice
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Set-Location frontend
npm.cmd ci
npm.cmd run build
Set-Location ..
.\Start-Personal-Preview.cmd
```

[이 PC의 통합 실습](http://127.0.0.1:4198/advanced)은 임시 메모리를 쓰며 종료하면 초기화됩니다. 이 미리보기에는 서버 키를 설정하지 않아 실습 파일 기능이 표시되지 않습니다. 파일 복원과 서버 재시작은 [격리된 자동 검사](docs/personal-verification.md)로 재현할 수 있습니다.

## 코드와 검증 자료

| 살펴볼 내용 | 위치 |
| --- | --- |
| 실습 화면·가이드·복습 | [React 화면](experiments/blockchain-practice/frontend/src/ui) · [현재 단계 판단](experiments/blockchain-practice/frontend/src/ui/practiceStep.ts) · [복습 문항](experiments/blockchain-practice/frontend/src/ui/reviewQuestions.ts) |
| 거래 서명·작업증명·변조 | [Python 교육 엔진](experiments/blockchain-practice/education_engine/core) · [Flask API](experiments/blockchain-practice/education_api.py) |
| 넌스 탐색과 표시 시간 | [브라우저 계산](experiments/blockchain-practice/frontend/src/hashcash) · [PC 엔진](experiments/blockchain-practice/native_hashcash) · [측정 코드](experiments/blockchain-practice/scripts/nonce_study.mjs) |
| 저장과 복구 | [장부 검증](experiments/blockchain-practice/education_engine/service/checkpoint.py) · [실습 파일 형식](experiments/blockchain-practice/education_engine/service/personal_file.py) |
| 실험·운영 | [검증 결과와 재현 명령](docs/personal-verification.md) · [점검표](docs/personal-beta-checklist.md) · [배포 설정](render.yaml) · [변경 이력](CHANGELOG.md) |

이곳은 [강지호의 개인 브랜치](https://github.com/jiho6367-design/mini-bitcoin-education/tree/personal-integrated-beta)입니다. 팀 프로젝트의 Flask 앱과 기존 개인 교육 엔진을 바탕으로 통합 실습을 발전시켰습니다. 개인 공개판과 팀 운영판의 배포 및 저장소는 분리되어 있습니다. [팀 원본과 기여 내역](https://github.com/jiho6367-design/mini-bitcoin-education/tree/blockchain-practice) · [교육 엔진 통합 기록](experiments/blockchain-practice/education_engine/PROVENANCE.json) · [초기 React 모델](docs/archive/personal-react/README.md) · [전체 문서](docs/README.md)

<details>
<summary>개인 프로젝트가 이어져 온 과정</summary>

1. 강지호가 개인 프로젝트에서 거래 출력과 수수료를 다루는 교육 엔진과 React 실습 화면을 개발했습니다. [당시 통합 실습 메뉴](https://github.com/jiho6367-design/mini-bitcoin-education/blob/8aaa35e236f7f11a458f6b50f171bbbdf48a57ba/experiments/kakao-flask/frontend/src/ui/TeamNavigation.tsx)
2. 팀 프로젝트에서 이 엔진과 화면을 Flask 서비스에 통합했습니다. 기초·공동 실습과 넌스 찾기, 평가 도구와 시연 자료를 정비했습니다. [기초 실습이 첫 화면이 된 변경](https://github.com/jiho6367-design/mini-bitcoin-education/commit/7435ded10a4ed7220a6dde33a6510aaaac29974c) · [개인 수행 내역과 당시 문서](https://github.com/jiho6367-design/mini-bitcoin-education/blob/2cc4cb2650214b4d083a287b7555f52a40d2b65f/README.md#강지호의-개인-수행-내역)
3. 현재 개인판에서는 통합 실습을 별도의 메뉴로 열고 송금부터 변조 실험까지 한 거래를 추적할 수 있습니다. 실습 중에는 현재 단계의 안내를 받고, 마친 뒤에는 직접 사용한 거래를 복습하거나 파일로 보관할 수 있습니다.

</details>
