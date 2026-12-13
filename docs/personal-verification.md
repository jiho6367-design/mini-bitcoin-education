# 개인판 통합 실습 검증 기록

[실습 열기](https://jiho-bitcoin-lab.onrender.com/advanced) · [직접 확인할 동작](personal-beta-checklist.md) · [예제와 사용법](../README.md) · [저장과 복구](personal-storage-recovery.md)

2026년 12월 14일 한국 시간에 개인 브랜치의 로컬 빌드로 검사했다. 아래 수치는 브라우저와 서버 소프트웨어의 동작을 확인한 기록이다. 학습자 응답이나 설문 결과는 포함하지 않는다.

| 실행한 검사 | 결과 |
| --- | --- |
| TypeScript, ESLint, Vite 빌드 | 통과 |
| 프런트엔드 단위 검사 | 21개 파일에서 193건 통과 |
| 개인판 브라우저 검사 | 16개 시나리오를 Chrome·Edge·모바일 WebKit에서 실행해 48건 통과 |
| 서버 재시작 및 파일 왕복 | Chrome·Edge 각 1건 통과 |
| 기존 화면과의 호환성 | Chrome·Edge에서 React 화면 관련 112건, 기초 실습 관련 52건 통과 |
| Python 단위·통합 검사 | 283건 중 263건 통과. 테스트용 PostgreSQL 접속을 설정하지 않아 20건 제외 |
| 문서와 배포 점검 도구 | 네트워크 없이 실행한 정상·실패 조건 검사 4건 통과 |

브라우저 검사 묶음에는 같은 시나리오를 다른 설정에서 실행한 경우가 있다. 항목별 결과를 합산해 고유한 기능 수로 해석하지 않는다.

## 실습에서 확인한 변화

| 관찰 대상 | 실제로 대조한 내용 |
| --- | --- |
| 송금 | 입력 100에서 30 + 69 + 1, 47 + 51 + 2, 38 + 59 + 3이 각각 송금액 + 거스름돈 + 수수료로 계산됐다. 수수료 칸이 비어 있을 때와 0을 넣었을 때를 구분했다. |
| 수신과 블록 포함 | 난이도 1, 연결된 노드 세 개의 예제에서 거래 전달 후 수신 3/3, 포함 0/3, 첫 블록 발견 후 포함 1/3, 블록 전달 후 포함 3/3을 확인했다. |
| 변조 | 한 블록에 7코인과 13코인 송금을 담고 두 번째 송금만 77로 변경했다. 해시 재계산 뒤 거래 목록 해시의 판정이 바뀌고 서명 검사는 계속 실패했다. 원본과 다른 거래는 유지됐다. |
| 복습 | 직접 사용한 금액으로 수수료를 묻고 해설을 제공했다. 정답·오답·다시 풀기를 검사하고 답안 전송 요청이 없는지 대조했다. |
| 보관함 | 다른 브라우저에서 주소만 열면 원본이 보이지 않았다. 파일 선택을 취소하면 업로드되지 않았다. 복원 후 원본과 다른 기록 ID로 이전 거래를 확인했다. |
| 연결 복구 | 화면 코드 요청을 중단하거나 503 응답을 돌려보냈다. 복구 후 **다시 열기**가 새 입장 요청 없이 화면을 열었다. 숨긴 탭에서 상태 조회가 중단되고 표시 상태로 복귀할 때 다시 조회했다. |
| 보관함으로 이동 | 자동 저장 상태 조회 한 건을 취소했다. 입력한 송금액 38이 남고, 다음 조회가 성공하면 대기 안내가 사라졌다. 두 차례 연속으로 끊기면 연결을 재확인했다. 저장 요청을 다시 보내지 않았다. |
| 기초 실습 구성도 | 320px에서 통합 실습과 GitHub 안내 링크가 가로로 잘리지 않았다. 평가 경로에서는 보관함과 외부 자료로 이동하는 링크가 사라지고 평가로 돌아가는 안내가 남았다. |

[PC 보관함 화면](screenshots/personal-files-pc.png) · [320px 복원 화면](screenshots/personal-files-mobile.png) · [거래와 블록 비교](../README.md#첫-송금-따라-하기)

WebKit에서 파일 복원 직후 보관함으로 이동하면 이동 전 화면의 상태 조회가 취소됐다. 이를 연결 장애로 판단해 이전 화면에서 다시 요청하던 문제를 수정했다. 로컬에서 화면 전환을 150ms·500ms·1초 늦춘 세 경우 모두 이전 요청 하나가 취소됐고 페이지 오류는 없었다. [파일을 복원하며 500ms 지연을 재현한 검사](../experiments/blockchain-practice/frontend/tests/personal-files.spec.ts) · [한 번 끊긴 경우와 두 번 연속 끊긴 경우의 비교](../experiments/blockchain-practice/frontend/tests/personal-runtime.spec.ts)

## 저장소를 바꿔 본 결과

1. **같은 SQLite와 쿠키 유지**. 테스트용 Python 서버를 종료하고 새 프로세스로 실행했다. 이전 탭의 세션이 종료된 상태에서도 보관함의 저장본으로 이어 갔다. 블록 해시와 거래 ID, 세 노드의 장부, Alice 69코인과 Bob 30코인을 대조했다.
2. **다른 브라우저**. 보관함에 원본이 노출되지 않았다. 파일을 내려받은 브라우저와 사본을 불러온 브라우저의 기록이 서로 분리됐다.
3. **빈 SQLite와 동일한 발급 키**. 저장본을 찾을 수 없다는 안내를 확인했다. 다운로드한 실습 파일로 별도 사본을 복원하고 원래 거래를 확인했다. HTML 파일은 브라우저를 오프라인으로 전환한 뒤에도 열렸다.
4. **손상된 파일, 다른 발급 키, 저장 한도 초과, 쓰기 중단**. 파일을 거절하거나 저장을 취소하고 기존 기록 수와 내용을 대조했다. [서버 단위 검사](../experiments/blockchain-practice/tests/test_personal_backup.py) · [브라우저와 프로세스 재시작 검사](../experiments/blockchain-practice/frontend/storage-tests/personal-storage.e2e.ts)
5. **실행 중인 세 채굴자의 경쟁**. 파일로 만든 사본은 일시정지 상태에서 열렸다. A·B·C의 시도 횟수는 보존됐고 경쟁 ID와 각 작업 ID는 새로 발급됐다. 원본의 경쟁 ID를 사본에 사용하면 거절됐다. 각 장부에 맞는 제어로 사본 재개와 원본 일시정지를 확인했다.

공개판의 임시 디스크가 재배포를 견딘다는 보장은 없다. 복원 시험에는 별도의 로컬 DB와 생성한 모의 거래만 사용했다.

## 장부 복구 시간

이전 방식은 각 블록을 검증할 때마다 시작 블록까지 거슬러 올라가 겹치는 구간을 반복 검사했다. 현재 방식은 노드별로 부모에서 자식 순서로 방문한다. 분기에서는 미사용 거래 출력의 상태를 따로 유지한다. 끝 블록에 도달하면 저장된 잔액의 근거인 미사용 출력이 재구성 결과와 일치하는지도 대조한다.

| 노드당 블록 높이 | 변경 전 중앙값 | 변경 후 중앙값 | 소요 시간 감소 |
| ---: | ---: | ---: | ---: |
| 10 | 115.37 ms | 21.62 ms | 81.3% |
| 30 | 829.89 ms | 56.33 ms | 93.2% |
| 60 | 3,164.00 ms | 108.94 ms | 96.6% |

[측정값 30개](personal-restore-benchmark.csv) · [실험 코드](../experiments/blockchain-practice/scripts/benchmark_personal_restore.py) · [변경 전 검증 코드](https://github.com/jiho6367-design/mini-bitcoin-education/blob/2cc4cb2650214b4d083a287b7555f52a40d2b65f/experiments/blockchain-practice/education_engine/service/checkpoint.py) · [변경 후 검증 코드](../experiments/blockchain-practice/education_engine/service/checkpoint.py)

- 같은 Windows PC와 Python 3.13에서 변경 전후 동일한 생성 절차로 각각 측정했다. 모의 지갑 두 개가 난이도 1에서 수수료 없이 100코인을 번갈아 보내고, 각 높이에서 노드 세 개가 같은 블록을 채택하게 했다. 모의 키와 생성 시각은 실행마다 달라질 수 있다.
- 측정 구간은 파싱을 끝낸 저장 상태를 `restore()`에 넣고 장부를 재구성·검증하는 부분이다. 각 조건을 다섯 번 실행했고 복구 전후 노드 상태가 같은지 매번 확인했다. 수치는 DB 읽기, 파일 복호화, 네트워크, 브라우저 표시 시간을 포함하지 않는다.
- 별도의 분기 검사에서는 저장된 일반 블록 세 개에 대해 검증 호출도 세 번이었다. 끊어진 부모 연결, 잘못된 작업증명, 변경된 블록과 불일치하는 미사용 출력은 거절했다. [검사 코드](../experiments/blockchain-practice/tests/test_education_core.py)

## 첫 화면 전송량

공동 실습과 넌스 찾기의 화면 코드를 분리하기 전후에 Vite 빌드 크기를 비교했다. 통합 실습의 초기 자바스크립트 묶음은 **485.20 kB에서 370.79 kB**로 줄었다. Vite가 계산한 gzip 크기는 150.06 kB에서 115.18 kB로 줄었다. 이 사이에 보관함과 연결 복구 코드도 조정했다. 이 값은 빌드 산출물의 크기이며 실제 통신량과 접속 시간은 기기와 서버 상태에 따라 달라진다.

통합 실습에서 두 다른 화면의 스크립트를 요청하지 않는지 확인했다. 개인판에서는 이름에 내용 해시가 붙은 JS·CSS만 장기 캐시하고 장부와 보관함 API는 저장하지 않는다. [로딩 실패·복구 검사](../experiments/blockchain-practice/frontend/tests/personal-runtime.spec.ts) · [캐시 범위 검사](../experiments/blockchain-practice/tests/test_app_integration.py)

## 재현 방법

### 문서와 공개판 점검

저장소 루트에서 Python 3.13으로 실행한다. [점검 코드](../tools/check_personal_release.py)는 기본으로 개인판 안내 문서의 상대 경로, 제목 링크와 그림을 확인하고 원자료에서 복구 시간 중앙값과 감소율을 다시 계산한다. [도구 검사](../tools/test_personal_release.py)에는 제목 불일치, 중복 측정값과 다른 버전의 화면 파일 사례도 포함한다.

```powershell
py -3.13 -B tools/check_personal_release.py
py -3.13 -B -m unittest discover -s tools -v
```

현재 커밋에서 프런트엔드를 빌드한 뒤, 같은 버전이 개인 공개판에 배포됐는지 확인하려면 다음 명령을 사용한다.

```powershell
py -3.13 -B tools/check_personal_release.py --public
```

`--public`을 붙였을 때만 개인 공개판의 준비 상태, 파일 기능 설정, 여섯 진입 화면과 JS·CSS 파일을 GET으로 읽는다. 로컬 빌드와 파일 내용이 다르면 중단한다. 실습 생성, 로그인, 자동 배포는 수행하지 않는다. 이 명령은 화면 파일을 대조하므로 서버 내부 코드나 실제 조작까지 확인하려면 아래 검사가 필요하다.

### 장부와 브라우저 동작

[설치](../README.md#로컬에서-실행하기)를 완료한 Windows PC에서 `experiments/blockchain-practice` 폴더를 기준으로 실행한다. 로컬 Chrome·Edge와 Playwright WebKit을 사용한다. 테스트 환경은 개인·팀 서비스의 실제 연결 설정을 가져오지 않는 별도 셸을 사용한다.

```powershell
$env:TEAM_DATABASE_URL = ""
$env:TEST_POSTGRES_URL = ""
$env:TEAM_EDUCATION_DB = ":memory:"
$env:KAKAO_PRACTICE_DB = ":memory:"
$env:ASSESSMENT_DATABASE = ":memory:"
$env:FLASK_PYTHON = (Resolve-Path .\.venv\Scripts\python.exe).Path
Set-Location frontend
npm.cmd run check
.\node_modules\.bin\playwright.cmd install webkit
.\node_modules\.bin\playwright.cmd test --config playwright.personal.config.ts --reporter=list
.\node_modules\.bin\playwright.cmd test --config playwright.storage.config.ts --reporter=list
Set-Location ..
& $env:FLASK_PYTHON -B -m unittest discover -s tests -v
& $env:FLASK_PYTHON -B scripts/benchmark_personal_restore.py --heights 10 30 60 --repeats 5
```

개인판 브라우저 검사는 4190~4192 포트에 브라우저별 새 장부를 만들고, 재시작 검사는 4196에서 자체 프로세스를 사용한다. [전용 미리보기](../experiments/blockchain-practice/Start-Personal-Preview.cmd)의 4198 포트와 별도다. 변경 전을 비교하려면 위의 변경 전 커밋을 별도 폴더에 준비한 뒤 동일한 실험 스크립트를 같은 상대 경로에 복사해 실행한다.

<details>
<summary>호환성 검사에 사용한 파일과 명령</summary>

위 명령을 마친 `experiments/blockchain-practice`에서 시작한다. 기초 실습 검사에는 저장소 루트의 Node.js 의존성도 필요하다.

```powershell
Set-Location frontend
.\node_modules\.bin\playwright.cmd test --reporter=list tests/learning.spec.ts tests/persistence.spec.ts tests/development-regressions.spec.ts tests/server-readiness.spec.ts tests/team-theme-consistency.spec.ts tests/visibility.spec.ts tests/backend.spec.ts tests/race.spec.ts tests/mining.spec.ts tests/theme.spec.ts tests/nonce-practice.spec.ts tests/team-integration.spec.ts
Set-Location ../../..
npm.cmd ci
$env:BLOCKCHAIN_E2E_PORT = "5028"
.\node_modules\.bin\playwright.cmd test --config experiments/blockchain-practice/playwright.config.ts --reporter=list general_guide.spec.ts lifecycle.spec.ts comparisons.spec.ts confirmation_race.spec.ts learning.spec.ts reference.spec.ts
```

</details>

## 확인 범위

모바일 검사는 320px 터치 화면, 가로 회전, 키보드로 줄어든 높이와 큰 글씨를 모의했다. WebKit은 iPhone 13 브라우저 설정으로 실행했다. 이번 빌드의 실제 휴대폰 키보드·다운로드 동작과 학습자의 이해도는 따로 확인할 항목이다. [실기기 점검 순서](personal-mobile-preview.md) · [익명 관찰 양식](personal-pilot.md)
