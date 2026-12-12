# 강지호의 블록체인 실습실 · 통합 실습 베타

**[통합 실습 베타 시작](https://jiho-bitcoin-lab.onrender.com/advanced)** · **[개인판 첫 화면](https://jiho-bitcoin-lab.onrender.com/)** · [따라 하기와 후속 점검표](docs/personal-beta-checklist.md)

이 브랜치는 기존 팀 프로젝트를 기반으로 심화 과정을 다시 공개하는 강지호의 개인 실험판입니다. 별도 서버에서 첫 화면의 **통합 실습 베타** 또는 `/advanced`로 입장합니다. 팀 설문과 실습 기록을 가져오지 않으며 개인 서버가 중단되면 저장 기록이 사라질 수 있습니다.

**예제 실습 시작**을 누르고 100코인 입력 한 건에서 송금 30코인, 거스름돈 69코인, 수수료 1코인이 어떻게 나뉘는지 확인하세요. 서명한 뒤 노드별 대기열과 블록을 비교하고, 복사본에서만 변조를 실험할 수 있습니다.

[![개인 통합 실습 베타의 단계별 거래 미리보기](docs/screenshots/personal-beta-home.png)](https://jiho-bitcoin-lab.onrender.com/advanced)

[예전 통합 실습 메뉴](https://github.com/jiho6367-design/mini-bitcoin-education/blob/8aaa35e236f7f11a458f6b50f171bbbdf48a57ba/experiments/kakao-flask/frontend/src/ui/TeamNavigation.tsx) · [기초 실습이 첫 화면이 된 변경](https://github.com/jiho6367-design/mini-bitcoin-education/commit/7435ded10a4ed7220a6dde33a6510aaaac29974c)

개인 배포 설정은 저장소 루트의 `render.yaml`에 있습니다. 아래 팀 프로젝트 소개와 운영 자료는 원본의 개발 이력과 기여 범위를 보여 줍니다.

---

## 기존 팀 프로젝트 · 블록체인 실습실

브라우저에서 지갑을 만들고 코인을 보내면서, 서명한 거래가 대기열을 거쳐 블록에 기록되는 과정을 살펴보는 교육용 웹 앱입니다. 한 노드의 거래를 바꿔 본 뒤 다른 노드가 어떤 검사를 통해 변경을 알아내는지 확인할 수 있습니다.

**[기초 실습 시작](https://blockchain-practice.onrender.com/)** · **[공동 실습 입장](https://blockchain-practice.onrender.com/?classroom=join)** · **[넌스 찾기](https://blockchain-practice.onrender.com/hashcash)** · **[시연 영상 · 4분 6초](https://blockchain-practice.onrender.com/static/media/blockchain-practice-demo-sunhi-joint-20261211.mp4)**

[![기초 실습의 시작 화면](docs/screenshots/current-live-home.jpg)](https://blockchain-practice.onrender.com/)

## 실습 선택

| 실습 | 직접 해볼 일 | 결과 확인 |
| --- | --- | --- |
| [기초 실습](https://blockchain-practice.onrender.com/) | **실습 가이드 → 정석 따라가기**를 켜고 지갑 생성, 지급 거래 채굴, 송금·서명, 블록 검증을 진행합니다. | Node B에서 송금액을 바꾸고 어떤 검사가 실패하는지 읽습니다. 동기화 후 A와 B의 끝 블록 해시를 비교합니다. |
| [공동 실습](https://blockchain-practice.onrender.com/?classroom=join) | 같은 방 링크에서 별명으로 참여하고 A·B·C 역할을 나눠 송금과 채굴을 진행합니다. 혼자라면 **쉬운 실습**을 따라갑니다. | 세 노드가 같은 블록을 받았는지 확인하고 수수료·거스름돈이 반영된 잔액을 비교합니다. |
| [넌스 찾기](https://blockchain-practice.onrender.com/hashcash) | 같은 메시지와 시작 넌스로 난이도 2와 3을 차례로 탐색합니다. | 발견한 넌스, 해시 앞의 0과 시도 횟수를 살펴보고 **해시 다시 검증**으로 결과를 확인합니다. |

기초·공동 장부는 서버에 저장되며 넌스 탐색 기록은 해당 브라우저에 최근 50개까지 남습니다. 예비 평가에 참여할 때는 운영자가 공유한 회차별 초대 링크에서 시작합니다. 평가용 기초 실습은 참가자별 장부에서 학습용 지갑 두 개를 만들고, 연결된 상태에서 한 번에 한 노드만 채굴합니다. 지갑 목록에서 학습용 지갑 수와 기본 노드 지갑 수를 따로 확인할 수 있습니다. [실습 사용 안내](docs/user-guide.md) · [예비 평가 화면과 채점](docs/assessment.md)

[학습 평가와 성능 실험 포트폴리오](docs/learning-evidence.md)에서 난이도 2·3을 각각 실행해도 GPU 계산 횟수가 같아지는 이유, 제출 후 복습 화면과 [동시 접속·데이터 복원 시험](docs/operations-drill.md)을 볼 수 있습니다.

[메시지 6개로 비교한 넌스 탐색 240회](docs/nonce-benchmark.md)에서는 같은 난이도에서도 CPU와 자동 모드의 순서가 달라지는 조건을 살펴봅니다. [평가 안내](docs/assessment.md)에는 정답 확인과 실행 기록 확인의 차이, 입력값을 복구하는 방법을 정리했습니다.

## 강지호의 개인 수행 내역

| 담당 영역 | 수행 내용 |
| --- | --- |
| 교육 엔진과 웹 화면 | 개인 프로젝트에서 구현한 UTXO 교육 엔진과 React 화면을 팀의 Flask 서비스에 통합했습니다. 기초 실습의 장부와 공동 실습의 거래 출력·수수료 규칙을 각각 연결했습니다. |
| 실습과 가이드 | 일반 실습에서 지갑·송금·채굴·변조·복구를 따라가는 안내를 구현하고, 평가 탭에서 여는 참가자별 기초 실습·넌스 찾기 안내를 분리했습니다. 공동 실습의 역할과 세 노드 채굴 비교, 브라우저 넌스 탐색을 개선했습니다. |
| 학습 평가 | 사전·사후 문항, 편의성 설문, 선택형 자동 채점, 이유 문항의 운영자 채점과 익명 CSV 내보내기를 연결했습니다. |
| 배포와 보고서 | Render·Neon 저장과 재시작 후 복원을 점검하고 최종보고서, 실습 안내와 한국어 음성·자막이 있는 시연 영상을 제작했습니다. |

[교육 엔진 통합 기록](experiments/blockchain-practice/education_engine/PROVENANCE.json) · [기술 검증 기록](docs/test-results.md) · [프로젝트 보고서](docs/final-report.md)

## 실행과 코드

온라인 실습은 설치 없이 이용합니다. Windows에서 로컬로 실행하려면 Python 3.13과 Node.js 24를 준비한 뒤 이 브랜치의 루트에서 실행하세요.

```powershell
cd experiments/blockchain-practice
.\Start-Team.cmd
```

로컬 기본 주소는 `http://127.0.0.1:5003`입니다. 운영 서버는 Render에서 Flask 앱을 실행하고 Neon PostgreSQL에 장부와 평가 응답을 저장합니다. A·B·C는 교육용 모의 노드입니다. [로컬 실행 안내](experiments/blockchain-practice/README.md) · [구성도와 저장 방식](docs/architecture.md) · [실제 비트코인과의 차이](docs/bitcoin-differences.md)

| 찾는 자료 | 위치 |
| --- | --- |
| 기초 실습 화면과 API | [static](experiments/blockchain-practice/static/) · [app.py](experiments/blockchain-practice/app.py) |
| 공동 실습·넌스 찾기 | [frontend](experiments/blockchain-practice/frontend/) · [education_engine](experiments/blockchain-practice/education_engine/) |
| 웹 예비 평가 | [설문과 채점](experiments/blockchain-practice/assessment.py) · [참가자별 실습](experiments/blockchain-practice/assessment_lab.py) · [넌스 실행 기록 검증](experiments/blockchain-practice/assessment_nonce.py) |
| 보고서·시연·검증 | [문서 목차](docs/README.md) · [시연 구간과 실습 조건](docs/demo-script.md) · [배포·운영](experiments/blockchain-practice/DEPLOYMENT.md) |
| 초기 개인 React 프로젝트 | [당시 문서와 화면](docs/archive/personal-react/README.md) |
