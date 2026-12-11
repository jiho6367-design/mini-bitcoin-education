# 블록체인 실습실 시연 대본

운영 사이트의 **시작하기 → 시연 영상 보기**에 올라온 4분 6초 영상입니다. 화면 조작과 결과를 한국어 음성과 자막으로 설명합니다. [시연 영상 재생](https://blockchain-practice.onrender.com/static/media/blockchain-practice-demo-sunhi-joint-20261211.mp4) · [실습실 열기](https://blockchain-practice.onrender.com/)

| 영상 구간 | 한 일 | 화면에서 확인할 결과 |
| --- | --- | --- |
| [0:00–2:05 · 기초 실습](https://blockchain-practice.onrender.com/static/media/blockchain-practice-demo-sunhi-joint-20261211.mp4#t=0) | 가이드를 열고 Alice와 Bob의 50코인 지급 거래를 채굴한 뒤, Alice가 Bob에게 10코인을 보냅니다. Node B에서 기록된 금액을 11로 바꾸고 복구한 뒤 세 노드 채굴을 비교합니다. | 변경 직후의 검증 실패 이유를 읽고, 동기화한 노드의 끝 블록 해시를 정상 노드와 대조합니다. |
| [2:05–2:35 · 넌스 찾기](https://blockchain-practice.onrender.com/static/media/blockchain-practice-demo-sunhi-joint-20261211.mp4#t=125) | 메시지 `Mini Bitcoin`, 시작 넌스 `0`으로 브라우저 CPU에서 난이도 2와 3을 실행합니다. | 녹화에서 난이도 2는 넌스 237·238회, 난이도 3은 넌스 2815·2816회였습니다. 해시 앞의 0을 보고 결과를 다시 검증합니다. |
| [2:35–4:06 · 공동 실습](https://blockchain-practice.onrender.com/static/media/blockchain-practice-demo-sunhi-joint-20261211.mp4#t=155) | 가상 참가자 3명이 같은 방에 입장합니다. 팀별 초기 금액은 100코인입니다. A가 거래를 작성·서명하고 B가 채굴하며 C가 검증합니다. | A·B·C의 블록 높이가 1이고 끝 블록 해시가 일치하는지 확인합니다. |

## 직접 시연할 때

기초 실습에서는 도중에 비교할 수 있도록 정상 노드 A를 남겨 두고 Node B의 송금 기록을 바꿉니다. **블록·변조**에서 실패한 항목을 먼저 보여준 뒤 **다른 노드와 동기화**를 누르세요. 예비 평가의 송금 과제 금액은 20코인이고, 이 영상에서 보낸 금액은 10코인입니다.

넌스 탐색에서는 메시지의 공백과 대소문자, 시작 넌스, 난이도를 화면에 함께 보여주면 결과를 비교하기 쉽습니다. 일반 실습은 **자동** 연산을 그대로 사용할 수 있습니다. 병렬로 계산하는 장치는 결과를 찾았을 때 이미 실행한 작업까지 세므로 시도 횟수는 달라질 수 있습니다.

공동 실습은 발표용 새 방을 만든 뒤 그 방 링크로 팀원들이 입장합니다. 역할을 나눌 수 없을 때는 **쉬운 실습 → 팀 A로 시작**으로 한 사람이 진행할 수 있습니다. [공동 실습 입장](https://blockchain-practice.onrender.com/?classroom=join) · [화면별 사용 안내](user-guide.md)

초기 개인 React 모델을 설명하는 대본도 보관되어 있습니다. [개인 모델 시연 대본](archive/personal-react/docs/demo-script.md)
