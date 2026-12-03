# YoBot 배포 규칙

## 1. `config.js`

- 배포에 사용하는 `config.js` 전체를 그대로 포함한다. 토큰, GitHub 계정 ID 등 기존 값은 중요 정보라는 이유로 임의로 삭제하거나 마스킹하거나 기본값으로 바꾸지 않는다.
- GitHub main의 **Code → Download ZIP**과 GitHub Release의 `YoBot.zip`에 동일한 `config.js`가 들어가야 한다.
- 자동 업데이트 시 설치 폴더의 `config.js`를 배포 ZIP 안의 파일로 통째로 교체한다. 교체가 끝나면 이전 버전 사본과 업데이트 ZIP 및 압축 해제본을 삭제한다. 로컬 메모와 채팅 DB는 유지한다.
- 설치 도중 오류가 나면 임시 사본으로 복구한다. 이전 버전으로 되돌릴 때는 GitHub Release에서 해당 버전을 받는다.

## 2. GitHub main과 Release

- 배포 지시를 받으면 GitHub main과 GitHub Release를 둘 다 갱신한다.
- main의 **Code → Download ZIP**과 Release의 `YoBot.zip`은 압축을 푼 최상위 폴더 이름만 제외하고 내부 폴더 구조, 파일 목록, 각 파일의 내용까지 일치해야 한다.
- `npm run build:release`로 배포 ZIP을 만들고, `npm run stage:main`으로 같은 실행 파일을 main에 스테이징한다. 두 ZIP을 풀어 상대 경로와 파일별 SHA-256을 대조한다.
- 검증한 main 번들 커밋에 같은 버전의 `vX.Y.Z` 태그를 붙인다. 해당 GitHub Release에 `dist/YoBot.zip`과 `dist/YoBot.zip.sha256`을 첨부한다.

## 3. 배포 시점

- 수정과 로컬 적용이 끝나면 사용자에게 먼저 알린다.
- 사용자가 `run.bat`으로 확인한 뒤 별도로 배포를 지시할 때 배포한다.
