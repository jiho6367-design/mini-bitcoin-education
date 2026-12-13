# 블록체인 실습실 문서

## 강지호의 개인판

[통합 실습 열기](https://jiho-bitcoin-lab.onrender.com/advanced) · [내 보관함](https://jiho-bitcoin-lab.onrender.com/advanced?archive=1) · [코드와 실행 방법](../README.md)

| 궁금한 점 | 읽을 문서 |
| --- | --- |
| 세 노드가 송금을 받았는데 왜 잔액이 그대로인가요? | [3분 따라 하기](personal-mobile-preview.md) · [거래 단계별 확인](personal-beta-checklist.md) |
| 검증된 넌스를 먼저 보여 주면 얼마나 일찍 답을 볼 수 있나요? | [개인 성능 연구](personal-nonce-research.md) · [직접 실험하기](https://jiho-bitcoin-lab.onrender.com/hashcash?view=research) · [측정 원자료](personal-nonce/trials.csv) |
| 다른 기기에서 이어 하려면 어떤 파일을 받아야 하나요? | [실습 파일과 HTML, 서버 백업의 차이](personal-storage-recovery.md) |
| 실제로 무엇을 시험했나요? | [브라우저 검사와 성능 실험](personal-verification.md) · [측정 원자료](personal-restore-benchmark.csv) |
| 처음 쓰는 사람이 이해했는지 어떻게 확인하나요? | [익명 1인 관찰 양식](personal-pilot.md) · [판정 기준](personal-beta-checklist.md#학습-확인-문항) |

## 기존 팀 프로젝트 자료

아래 자료는 팀 운영판과 제출 시점의 개발 기록입니다. 공개 주소, 장부 저장 방식, 평가 운영은 위 개인판과 구분합니다.

운영 사이트에서 **기초 실습**을 열면 **실습 가이드 → 정석 따라가기**로 시작할 수 있습니다. 함께 실습할 때는 공동 실습에서 방을 만들고 팀원에게 그 방의 링크를 공유합니다.

[기초 실습](https://blockchain-practice.onrender.com/) · [공동 실습](https://blockchain-practice.onrender.com/?classroom=join) · [넌스 찾기](https://blockchain-practice.onrender.com/hashcash)

| 궁금한 내용 | 문서 |
| --- | --- |
| 지급받은 50코인은 언제 쓸 수 있나요? 거래가 포함된 블록은 어디에서 확인하나요? | [실습별 사용 안내와 문제 해결](user-guide.md) |
| 영상에서 넌스 찾기와 공동 실습은 언제 시작하나요? | [4분 6초 시연 구간과 관찰 결과](demo-script.md) |
| 평가에서는 어떤 실습을 하며 운영자는 어떻게 테스트하나요? | [웹 예비 평가 화면·테스트·채점](assessment.md) |
| 넌스 계산 횟수가 같은 이유와 실행 기록을 어떻게 검증하나요? | [학습 평가와 성능 실험 포트폴리오](learning-evidence.md) · [실측 80건](nonce-hardware.csv) |
| 메시지를 바꾸면 CPU와 자동 모드 중 어느 쪽이 더 빠른가요? | [6개 메시지 실험](nonce-benchmark.md) · [실측 240건](nonce-benchmark.csv) |
| 동시 실습과 재시작, 백업 복원을 어떻게 시험하나요? | [운영 점검 및 재현 방법](operations-drill.md) |
| 기초·공동 실습의 장부는 어떻게 다르며, 응답은 어디에 저장하나요? | [시스템 설계](architecture.md) · [요구사항](requirements.md) |
| 이 실습과 실제 비트코인은 어디에서 차이가 나나요? | [장부·작업증명·네트워크 비교](bitcoin-differences.md) |
| 구현과 실험을 정리한 자료는 어디에 있나요? | [프로젝트 보고서](final-report.md) · [검증 기록](test-results.md) · [보고서 검토 기록](final-report-review.md) |
| 로컬에서 실행하거나 배포 구성을 확인하려면 어디를 보나요? | [앱 실행 안내](../experiments/blockchain-practice/README.md) · [배포·운영 안내](../experiments/blockchain-practice/DEPLOYMENT.md) |

## 시연 영상

한국어 설명 음성과 자막이 있는 운영 영상에서 기초 실습과 변조·복구, 넌스 찾기, 공동 실습을 차례로 볼 수 있습니다. **시작하기 → 시연 영상 보기**에서도 재생할 수 있습니다. [전체 영상](https://blockchain-practice.onrender.com/static/media/blockchain-practice-demo-sunhi-joint-20261211.mp4) · [공동 실습부터 보기 · 2분 35초](https://blockchain-practice.onrender.com/static/media/blockchain-practice-demo-sunhi-joint-20261211.mp4#t=155)

## 개발·검증 이력

배포 기록은 각 항목에 명시된 날짜와 커밋의 결과입니다. 초기 개인 React 앱의 화면과 설명은 보관 자료에서 확인할 수 있습니다.

[개발 기록](development-log.md) · [변경 이력](../CHANGELOG.md) · [피드백 반영 기록](review-resolution.md) · [배포 상태 기록](release-status.json) · [상세 검증 이력](../experiments/blockchain-practice/VERIFICATION.md) · [개인 React 자료](archive/personal-react/README.md)
