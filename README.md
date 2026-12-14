# 포토달력 — 매일 한 장 사진 달력 (개인용 PWA)

- 데이터: 사진은 아이폰 내부(IndexedDB)에만 저장. CSP로 외부 서버 통신 차단.
- 오프라인 동작(서비스워커 캐시), 홈 화면 아이콘 실행.
- 출력: 월 달력을 A4·A3·정사각 30cm, 200/300/400dpi, JPG/PNG/PDF로 저장(연간 12개월 PDF 가능). 아이폰 Safari 캔버스 한도(약 1,600만 픽셀) 안에서 렌더링.
- 알림: 설정에서 .ics 파일로 아이폰 캘린더에 매일 반복 알림 추가.

## 아이폰 설치
1. HTTPS로 호스팅된 주소를 Safari로 연다.
2. 공유 버튼 → "홈 화면에 추가".
3. 이후에는 항상 홈 화면 아이콘으로 연다. (Safari와 홈 화면 앱은 저장 공간이 따로라 사진이 공유되지 않음)

## 업데이트 반영
배포 후 앱을 두 번 껐다 켜면 새 버전이 적용됨. 배포할 때 `sw.js`의 `VERSION`을 올린다.

## 로컬 실행
    python3 -m http.server 8765   # http://localhost:8765

## 구조
- index.html / styles.css — 화면
- js/app.js — 달력·사진 저장(IndexedDB)·여러 장 넣기·백업·내보내기
- sw.js — 오프라인 캐시
- vendor/ — JSZip(백업 zip), jsPDF(PDF), exifr(촬영일 읽기)

## 나중에 아이폰 앱(Capacitor)으로
웹 코드를 그대로 감싼다. 바꿀 곳: 알림(.ics → @capacitor/local-notifications), 파일 저장(saveFile → @capacitor/filesystem + @capacitor/share).
사진 옮기기: 웹앱에서 "전체 사진 백업(zip)" → 앱에서 "여러 장 한 번에 넣기"로 zip 선택.
