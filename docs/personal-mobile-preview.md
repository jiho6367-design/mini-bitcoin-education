# 3분 따라 하기 · Alice의 첫 송금

[통합 실습 열기](https://jiho-bitcoin-lab.onrender.com/advanced) · [저장한 실습 이어 하기](https://jiho-bitcoin-lab.onrender.com/advanced?archive=1)

Alice가 100코인으로 Bob에게 30코인을 보내요. 수수료가 1코인이면 Alice에게 얼마가 돌아올까요? 채굴 전과 후에 화면의 숫자가 어떻게 달라지는지 확인해 보세요.

## 처음 사용할 때

**기초 실습**에서 받은 50코인은 기초 장부에 남아요. 여기서는 **통합 실습**의 새 장부로 시작해요. 예제에 지갑과 코인이 준비돼 있으니 지급 거래를 따로 채굴할 필요가 없어요.

휴대폰과 분할 화면에서는 아래쪽에, 넓은 PC에서는 오른쪽에 가이드가 열려요. **조작 위치로 이동**을 누르면 필요한 버튼까지 스크롤해요. 직접 조작하려면 **닫기**, 안내가 필요하면 **가이드 열기**를 누르세요. 현재 거래부터 설명이 이어져요.

## 3분 실습

### 1. 송금액 확인하기 · 0~40초

난이도 **1**을 고르고 **예제 실습 시작**을 누르세요. 송금액은 **30**, 수수료는 **1**로 두세요. 미리보기에서 송금액, 거스름돈, 수수료의 합이 100인지 확인하세요.

### 2. 거래 보내기 · 40~80초

**1. 거래 작성 → 2. 전자서명 → 3. 검증·전파**를 순서대로 누르세요. **검증 결과 확인 · Mempool로 이동 → 거래 전달 살펴보기**를 누르고 **메시지 자동 전달**을 켜세요.

**거래 수신 3/3, 블록 포함 0/3**이면 정상이에요. 세 노드가 거래를 받았지만 아직 블록에는 기록되지 않았어요. [채굴 전 화면 보기](screenshots/personal-received.png)

### 3. 채굴하고 블록 전달하기 · 80~140초

**채굴 준비 살펴보기**에서 계산 속도를 **빠르게**로 설정하세요. **세 후보 준비 → 경쟁 시작 / 계속**을 누르세요.

- 첫 블록을 찾은 직후에는 보통 **블록 포함 1/3**이에요.
- **전달 상태 살펴보기**를 누르고 **메시지 자동 전달**을 다시 켜세요. 세 노드가 블록을 연결하면 **3/3**이 돼요. [블록 전파 후 화면 보기](screenshots/personal-included.png)
- **잔액 확인하기**에서 Alice **69코인**, Bob **30코인**인지 확인하세요. 나머지 **1코인**은 채굴자에게 가는 수수료예요.

### 4. 기록 챙기기 · 140~180초

**지금 저장 → 저장된 실습**에서 방금 저장한 항목을 찾으세요. 개인 공개판의 서버 기록은 재배포 후 사라질 수 있어요.

- **나중에 다시 실습하려면** ‘실습 파일 저장’을 눌러 `.btclab`을 내려받으세요. 같은 [개인판 보관함](https://jiho-bitcoin-lab.onrender.com/advanced?archive=1)에서 **실습 파일 불러오기 → 새 기록으로 복원 → 이어 하기**를 누르면 사본이 열려요. 파일을 가진 사람이 사본을 만들 수 있으니 개인적으로 보관하세요. [복원 조건](personal-storage-recovery.md)
- **결과만 읽으려면** ‘HTML로 저장’을 누르세요. 인터넷 없이 열 수 있고, 실습을 재개하는 기능은 없어요.

### 더 해 보기

- **변조와 복습**. **잔액 확인하기 → 변조 실험으로 이동 → 복사본 변조·검증**을 누르세요. 송금이 여러 건이라면 **변조할 거래**에서 금액과 거래 ID를 확인하세요. **해시만 재계산**한 뒤에도 실패하는 검사를 찾아보세요. **3문제로 복습하기**에서 바로 해설을 읽을 수 있어요.
- **한 번 더 송금하기**. 변조 검사 완료 후 같은 잔액을 사용하려면 **같은 장부로 다시 송금**을 누르세요. 작성 중인 거래가 있으면 그 거래로 돌아가는 버튼이 나와요. 처음부터 하려면 **새 실습 시작 → 새 실습 선택 화면으로**를 선택하세요. 취소하면 검사 결과로 돌아와요.
- **지갑 직접 만들기**. 시작 화면에서 **직접 시작 → Bob 지갑 생성 → 생성한 지갑으로 시작**을 누르세요. 실습 중 **지갑 추가**로 세 번째 지갑도 만들 수 있어요.

## 내 휴대폰에서 점검할 때

<details>
<summary>키보드·회전·큰 글자·파일 열기 점검표</summary>

시간은 권장 기준이다. 아래 항목마다 통과·막힘·미확인 중 하나와 마지막으로 본 문구를 적는다.

1. 글자 크기를 평소보다 한 단계 키우고 자동 회전을 켠다. 1단계에서 송금액을 지우고 30을 다시 입력한다. 숫자 키보드를 연 채 가로로 돌렸다가 세로로 되돌린다. 30과 1이 그대로 보이는가?
2. 키보드를 닫는다. 다음 버튼과 안내가 서로 가리지 않는가? [입력 화면](screenshots/personal-local-keyboard-height.png) · [회전 화면](screenshots/personal-local-rotated-sign.png)
3. 거래 전달 후 수신 3/3과 포함 0/3을 구별할 수 있는가? 블록 전달 후 포함 3/3과 두 지갑의 잔액이 맞는가?
4. HTML 다운로드와 다운로드 목록에서 파일 열기를 따로 확인한다. 실습 파일도 저장했다면 새 사본의 거래와 잔액이 원래 기록과 같은지 확인한다.

학습자 관찰에는 [익명 기록지](personal-pilot.md)를 사용한다. [모의 화면에서 확인한 범위](personal-verification.md#확인-범위)

</details>

<details>
<summary>개발용 로컬 버전과 측정 환경</summary>

## 로컬 버전을 별도로 시험할 때

로컬 전용 실행기는 메모리에서만 동작하며 실습 파일을 발급하지 않는다. 아래 파일 왕복 검사는 [개인 공개판 보관함](https://jiho-bitcoin-lab.onrender.com/advanced?archive=1) 또는 격리된 [저장소 테스트](personal-verification.md)를 사용한다.

PC에서 [개인판 미리보기](http://127.0.0.1:4198/advanced)를 열고 상단에 ‘로컬 · 종료 시 기록 삭제’가 보이는지 확인한다. 연결이 안 되면 [Start-Personal-Preview.cmd](../experiments/blockchain-practice/Start-Personal-Preview.cmd)를 한 번 실행하고 주소를 다시 연다. 직접 실행한 창에서 Ctrl+C를 누르거나 실습 요청이 2시간 동안 없으면 서버가 종료된다. 중간에 PC를 끄거나 서버를 종료하면 이 프리뷰의 기록은 사라진다.

### 갤럭시에서 로컬 버전 열기

처음 USB를 연결하는 시간과 설정 변경 시간은 3분에서 제외한다. **같은 Wi-Fi에 연결하는 것만으로는 열리지 않는다.** 이 테스트에 필요한 개인 PC와 본인 소유의 갤럭시에서만 설정한다. 보안 정책이 허용하지 않는 경우 PC 검사까지만 진행한다.

1. 이 PC에서 위 주소가 열리면 갤럭시에서 USB 디버깅을 켜고 데이터 케이블로 연결한다. 휴대폰의 연결 승인 화면에서 본인 PC인지 확인한다. [Chrome의 Android 기기 연결 안내](https://developer.chrome.com/docs/devtools/remote-debugging/)
2. PC Chrome 주소창에 `chrome://inspect/#devices`를 입력한다. **Discover USB devices**를 켜고 기기가 보이면 **Port forwarding**을 연다.
3. 기기 포트 칸에는 `4198`, PC 주소 칸에는 `127.0.0.1:4198`을 입력한다. 이 시험용 매핑만 사용한다. **Enable port forwarding**을 켜고 **Done**을 누른다. [Chrome의 USB 포트 전달 안내](https://developer.chrome.com/docs/devtools/remote-debugging/local-server)
4. 갤럭시 Chrome에서 `http://localhost:4198/advanced`를 연다. USB 연결과 PC Chrome을 유지한다. 빈 화면이면 PC의 미리보기 실행 여부와 기기 연결 표시부터 본다. 확인 후 이 매핑을 없애고 디버깅과 글자 크기, 자동 회전 설정을 원래대로 돌린다.

휴대폰은 자체 브라우저에서 새 실습을 시작한다. PC에서 실습하던 내용은 넘어오지 않는다. 이 PC에서 검증한 범위는 두 주소의 로컬 응답까지다. 실물 갤럭시의 USB 연결과 실물 아이폰은 미확인이다. 이 USB 절차는 Android용이다.

## 환경과 검증 근거

- [전용 실행기](../experiments/blockchain-practice/scripts/personal_preview.py)는 개인판의 로컬 빌드만 제공한다. IPv4 루프백 `127.0.0.1:4198`에만 바인딩한다. 팀과 개인 공개판의 주소나 DB 접속 설정을 가져오지 않는다. 통합 실습 엔진만 연결하며 SQLite 메모리 DB와 독립된 소유자 쿠키를 사용한다. 외부 터널이나 방화벽 설정 변경은 필요 없다.
- PC Chrome과 모바일 크기 WebKit에서 위 프리뷰로 예제 송금, 블록 포함 0→1→3, 최종 잔액 69·30, HTML 다운로드를 확인했다. 브라우저별 실습 1건, 다른 브라우저에서 조회 0건이었다. 두 실행에서 외부 네트워크 요청과 페이지 오류는 없었다. 기초·설문 관리·공동 실습·넌스 경로는 이 서버에 제공하지 않았다.
- [회전 자동 검사](../experiments/blockchain-practice/frontend/tests/personal-mobile-rotation.spec.ts)는 Chrome·Edge·WebKit에서 390×844 → 390×460 → 844×390으로 화면을 바꿨다. 입력칸·버튼·레이블 글자 크기를 CSS로 125%까지 키우고, 회전 직후 터치 전에 대상이 화면 안에 있고 중앙이 가려지지 않는지 검사했다. 별도 예시로 47코인과 수수료 2를 넣어 거스름돈 51과 대기 거래를 내려받은 HTML에서도 확인했다. **화면 높이와 CSS 변경은 실제 키보드, OS 글자 설정, 기기 회전을 모의한 검사다.**
- [화면 축소 후 입력칸](screenshots/personal-local-keyboard-height.png) · [회전 후 검증·전파 버튼](screenshots/personal-local-rotated-sign.png) · [장기 보관 및 복원 조건](personal-storage-recovery.md)

### 개발용 재현

[저장소 루트의 설치 방법](../README.md#로컬에서-실행하기)에 따라 `experiments/blockchain-practice`에 Python 3.13 가상환경 `.venv`와 `requirements.txt` 의존성을 준비하고, `frontend`에서 Node.js 24로 `npm ci`, `npm run build`를 실행한다. 빌드를 갱신할 때에는 기존 프리뷰를 먼저 종료한다. 브라우저 검사는 Chrome·Edge와 Playwright WebKit이 필요하다.

```powershell
# experiments/blockchain-practice 에서 실행
.\Start-Personal-Preview.cmd
# 회전 검사를 재현할 때는 별도 창에서 frontend 폴더로 이동
Set-Location frontend
.\node_modules\.bin\playwright.cmd test --config playwright.personal.config.ts tests/personal-mobile-rotation.spec.ts --reporter=list
```

</details>
