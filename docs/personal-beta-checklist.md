# 통합 실습 베타 점검표

[개인판 열기](https://jiho-bitcoin-lab.onrender.com/advanced) · [개인판 첫 화면](https://jiho-bitcoin-lab.onrender.com/) · [소스](../experiments/blockchain-practice/frontend/src/ui/IntegratedStart.tsx)

기존 팀 실습실을 바탕으로 강지호가 심화 과정을 복원한 개인 프로젝트다. [예전 통합 실습 메뉴](https://github.com/jiho6367-design/mini-bitcoin-education/blob/8aaa35e236f7f11a458f6b50f171bbbdf48a57ba/experiments/kakao-flask/frontend/src/ui/TeamNavigation.tsx)와 [기초 실습이 첫 화면이 된 변경](https://github.com/jiho6367-design/mini-bitcoin-education/commit/7435ded10a4ed7220a6dde33a6510aaaac29974c)을 비교하면 출발점을 확인할 수 있다. 팀 브랜치의 `/advanced` 경로에 남아 있던 통합 실습 엔진과 화면을 기반으로 예시와 실제 거래 시각화를 추가했다.

## 첫 거래로 확인하기

| 단계 | 누를 곳 | 관찰할 변화 |
| --- | --- | --- |
| 1. 예시 | 첫 화면에서 **서명 → 전파 → 블록 확정** | 미리보기 그림만 바뀐다. 실제로 먼저 채굴하는 노드는 실행마다 달라질 수 있다. |
| 2. 실습 | 기본 난이도 2에서 **예제 실습 시작** | Alice는 100코인, Bob은 0코인으로 시작한다. **직접 시작**을 선택하면 두 지갑을 순서대로 만든다. |
| 3. 입력과 서명 | **지갑·거래 → UTXO 직접 선택**에서 100코인 출력을 고른 뒤 **거래 작성 → 전자서명 → 검증·전파** | 입력 100코인이 송금 30, 거스름돈 69, 수수료 1로 나뉜다. 송금액을 바꾸면 비율도 바뀐다. |
| 4. 전파 | **노드·블록체인 → 메시지 자동 전달**을 켜고 전달 대기열이 빌 때까지 기다린다. | 거래가 세 노드 모두에 도착해도 아직 블록에 포함된 노드는 0개다. |
| 5. 채굴 | **채굴 → 세 후보 준비 → 경쟁 시작 / 계속** | 먼저 해시 조건을 만족한 노드가 블록을 만들고 시연을 위해 잠시 멈춘다. 보상 후보는 보조금 50과 수수료 1이다. |
| 6. 검증 | **노드·블록체인**에서 메시지 전달을 확인한 뒤 **지갑·거래**로 이동한다. | 전파가 끝나면 세 노드 모두 블록에 이 거래를 포함한다. Alice 잔액은 69코인, Bob 잔액은 30코인이다. |
| 7. 변조 | **변조 실험 → 복사본 변조·검증** | 거래 목록의 해시가 맞지 않는 이유를 보고 원본 잔액은 그대로인지 확인한다. 후속 블록 연결 검사는 블록을 두 개 이상 만든 뒤 해 본다. |

## 공개판에서 확인한 결과

- [x] 강지호의 개인 브랜치 `personal-integrated-beta`에서 새 Render 서비스 `jiho-bitcoin-lab`을 만들었다. 공개 주소 설정과 상태 검사 응답을 확인했다.
- [x] Chrome과 Edge의 PC 화면에서 예제 실습, iPhone 13 크기의 WebKit에서 지갑 직접 생성을 거쳐 위의 서명·채굴·전파·복사본 검증을 진행했다. 모바일 검사는 브라우저 모의 환경에서 진행했다.
- [x] Edge에서 저장 후 나간 뒤 새로고침하고 **저장된 실습 → 이어 하기**로 잔액 69와 30을 다시 확인했다.
- [x] 팀 서비스, 기존 설문, 제출본은 변경하지 않았다. 개인판은 팀용 DB, 링크 이전 키, 기존 운영 주소가 설정되면 기동을 중단한다. [배포 설정](../render.yaml) · [시작 검사](../experiments/blockchain-practice/deployment_entrypoint.py)

PC에서 같은 모의 거래를 채굴 전후로 관찰했다. 첫 그림에서 세 노드는 거래를 받았지만 아직 어느 노드도 블록에 기록하지 않았다.

![세 노드의 거래 대기와 블록 포함 0개](screenshots/personal-beta-pending.png)

채굴한 블록을 다른 노드까지 전달하면 동일한 거래의 표시가 바뀐다.

![세 노드 모두 첫 블록에 포함](screenshots/personal-beta-included.png)

[PC 시작 화면](screenshots/personal-beta-home.png) · [모바일 WebKit의 블록 포함 화면](screenshots/personal-beta-mobile.png)

## 재현과 후속 작업

- [x] 로컬에서 세 미리보기 버튼이 장부를 변경하지 않는지, 기초 장부와 통합 장부를 오가도 각각 유지되는지, 다른 브라우저에서 해당 기록에 접근할 수 없는지 확인했다.
- [x] Chrome·Edge 회귀 검사 136건을 통과한 뒤, 노트북에서 제목 마지막 한 글자가 다음 줄로 넘어가는 문제를 고쳤다. 320~1440px의 11개 너비에서 제목이 한 줄에 표시됐다.
- [x] 320px 화면에서 거래 금액·노드 상태의 가로 넘침을 검사했다. React 단위 검사 152건이 통과했다. Python 검사 275건 중 255건이 통과했고 별도 PostgreSQL이 필요한 20건은 제외했다.
### 다음 검토 순서

- [ ] **장기 보존이 필요한 경우** 개인용 저장소를 별도로 연결한 후 서버 중단과 재배포 전후의 장부와 소유자 구분을 검증한다. 팀 계정이나 설문을 가져오지 않는다.
- [ ] **사용성 확인** 실제 휴대폰에서 안내만 보고 첫 송금과 채굴을 마칠 수 있는지 살펴본다. 막힌 단계와 도움을 요청한 이유를 기록한다.
- [ ] **학습 확인** 대기 중과 블록 포함의 차이, 수수료가 1코인인 이유, 변조 뒤 해시를 다시 계산해도 검사가 실패하는 이유를 설명할 수 있는지 확인한다.

현재 개인판은 무료 인스턴스의 임시 SQLite를 사용한다. 서버가 쉬거나 재시작·재배포되면 기록이 사라질 수 있다. 필요한 결과는 **저장된 실습 → HTML로 저장**으로 내려받는다. HTML은 열람용이며 실습을 다시 시작하는 복원 파일로 쓸 수 없다. [Render 무료 서비스 조건](https://render.com/docs/free)

### 로컬 검사 순서

`experiments/blockchain-practice/frontend`에서 Node.js 24와 잠금 파일을 사용한다. 상위 디렉터리에 프로젝트 Python 의존성이 설치된 가상환경이 필요하다. Chrome·Edge와 Playwright WebKit을 준비한다.

```sh
npm ci
npm run lint
npm test
npm run test:e2e:personal
cd ..
python -B -m unittest discover -s tests -v
```

브라우저 검사는 서로 다른 임시 장부와 4190~4192 포트를 사용한다. 통합 경로 테스트가 빌드 결과물을 읽으므로 프런트엔드 빌드를 끝낸 다음 Python 검사를 시작한다.
