# 블록체인 실습실

비트코인의 핵심 개념을 브라우저에서 직접 실습하는 교육용 웹 프로젝트입니다. 지갑을 만들고 거래를 서명한 뒤 작업증명으로 블록을 생성합니다. 블록 검증 결과와 모의 노드 간 동기화를 비교하면서 기록이 바뀌었을 때 어떤 검사가 실패하는지 확인할 수 있습니다.

[온라인 실습 시작](https://blockchain-practice.onrender.com/) · [시연 영상 4분 6초](https://blockchain-practice.onrender.com/static/media/blockchain-practice-demo-sunhi-joint-20261211.mp4) · [팀 소스코드](https://github.com/jiho6367-design/mini-bitcoin-education/tree/blockchain-practice) · [문서 목차](https://github.com/jiho6367-design/mini-bitcoin-education/blob/blockchain-practice/docs/README.md)

![운영 사이트의 기초 실습 시작 화면](https://raw.githubusercontent.com/jiho6367-design/mini-bitcoin-education/blockchain-practice/docs/screenshots/current-live-home.jpg)

## 실습 메뉴

| 메뉴 | 할 수 있는 일 |
| --- | --- |
| [기초 실습](https://blockchain-practice.onrender.com/) | 지갑과 전자서명, 대기 거래, 한 노드 채굴과 세 노드 비교, 블록 검사와 변조·복구를 단계별로 실습합니다. |
| [공동 실습](https://blockchain-practice.onrender.com/?classroom=join) | 같은 방에 들어가 A·B·C 역할을 고르고, UTXO 거래를 만들고 채굴·검증합니다. |
| [넌스 찾기](https://blockchain-practice.onrender.com/hashcash) | 같은 메시지에 난이도를 달리 적용해 접속 기기의 CPU·GPU에서 SHA-256 탐색을 실행하고 결과를 검증합니다. |

일반 실습은 공개 사이트에서 바로 열 수 있습니다. 링크를 받은 평가 참가자는 웹 예비 평가에서 사전 문항, 기초 실습, 넌스 찾기, 사후 문항과 편의성 설문을 순서대로 진행합니다. 평가용 기초 실습에서는 학습용 지갑을 두 개까지 만들고 한 번에 한 노드에서 채굴합니다. [평가 화면과 운영자 테스트 안내](https://github.com/jiho6367-design/mini-bitcoin-education/blob/blockchain-practice/docs/assessment.md)

## 구현과 운영

Flask가 기초 실습과 웹 API를 제공하고, 공동 실습과 넌스 찾기 화면은 React·TypeScript로 구성했습니다. Render에서 서비스하며 운영 장부와 평가 응답을 PostgreSQL에 저장합니다. 거래에 사용하는 키와 코인은 실습용이고, 세 노드는 애플리케이션 안에서 모의로 실행합니다. [시스템 구성](https://github.com/jiho6367-design/mini-bitcoin-education/blob/blockchain-practice/docs/architecture.md) · [실제 비트코인과의 차이](https://github.com/jiho6367-design/mini-bitcoin-education/blob/blockchain-practice/docs/bitcoin-differences.md)

강지호는 기초 실습의 기능·화면 개선과 세 노드 채굴 비교 통합, 공동 실습·넌스 찾기 기획 및 구현, 웹 평가 연동, 운영 검증·배포와 시연 영상 제작을 담당했습니다. [프로젝트 결과와 검증](https://github.com/jiho6367-design/mini-bitcoin-education/blob/blockchain-practice/docs/final-report.md)

## 코드 실행

현재 팀 버전은 [blockchain-practice 브랜치](https://github.com/jiho6367-design/mini-bitcoin-education/tree/blockchain-practice)의 `experiments/blockchain-practice/`에 있습니다. 로컬 실행과 사용 흐름은 [팀 버전 실행 안내](https://github.com/jiho6367-design/mini-bitcoin-education/blob/blockchain-practice/experiments/blockchain-practice/README.md)에서 확인할 수 있습니다.

이 브랜치에는 프로젝트 초기 개인용 React·TypeScript 프로토타입의 코드와 기록이 있습니다. [초기 모델 실행 안내](README.prototype.md) · [초기 모델 문서와 캡처](docs/README.md)
