# Engflix 🎬 — 영상으로 배우는 실시간 이중자막 영어 학습 웹앱

**라이브:** https://h2yj8j9c84-commits.github.io/engflix/

유튜브 영상(YouTube IFrame Player API)과 내 기기의 영상 파일(.mp4/.mov)에
**실시간 영어·한국어 이중자막**, 구간 반복, 속도 조절, 단어 탭 저장,
1일→3일→7일 망각곡선 복습까지 한 화면에서 해결하는 정적 웹앱입니다.
빌드 도구 없이 순수 HTML/CSS/JS로 동작하며, 모든 학습 기록은 브라우저 `localStorage`에만 저장됩니다.

## 주요 기능

| 영역 | 내용 |
|---|---|
| 실시간 이중자막 | YouTube IFrame API의 `getCurrentTime()`을 80ms 간격으로 추적해 현재 문장을 오버레이 + 스크립트 목록에서 자동 하이라이트 |
| 구간 반복 🔁 | 현재 재생/선택한 자막 줄의 `end`에 도달하면 자동으로 `start`로 되감아 무한 반복 |
| 속도 조절 | `0.75x` · `1.0x` · `1.25x` (`setPlaybackRate`) |
| 자막 가리기 | `한글 가리기`(리스닝 테스트) · `영어 가리기`(쉐도잉 테스트) · `오버레이 자막` On/Off |
| 단어·표현 탭 | 자막 속 단어/핵심 표현을 탭하면 영상이 `pauseVideo()`로 자동 정지되고 뜻·예문 시트가 열리며 `오늘의 복습`에 저장 |
| 로컬 영상 모드 | `<input type="file">`로 `.mp4`/`.mov` 영상 + `.srt`/`.vtt` 자막을 불러와 `<video>`에서 동일 기능 작동 (서버 업로드 없음) |
| 유튜브 URL 추가 | 링크에서 `videoId`를 파싱해 영상을 불러오고, `.srt`/`.vtt` 또는 `0:16 문장` 타임스탬프를 붙여 나만의 레슨 저장 |
| 3단계 학습 | `1. 레슨 예습` → `2. 영상 쉐도잉` → `3. 퀴즈 연습` (표현 뜻 고르기 + 문장 빈칸 채우기 자동 생성) |
| 망각곡선 복습 | 저장 시 1일 뒤 → 기억나면 3일 → 7일 → 완료(30일) SRS 스케줄, `오늘의 복습`·`내 단어장` 탭 |
| 홈 화면 앱 | `apple-mobile-web-app-capable` · `black-translucent` 상태바 · `manifest.webmanifest` · SVG/PNG 아이콘 |

## 사전 탑재 코스 (즉시 재생)

1. **Matt Cutts — Try something new for 30 days** (`UNP03fDSj1U`) — 실제 자막 타임스탬프 기준 19문장 · 핵심 표현 8개
2. **Steve Jobs — 2005 Stanford Commencement** (`UF8uR6Z6KLc`) — 실제 연설 구간 타임스탬프 기준 22문장 · 핵심 표현 12개3. **유튜브 URL 직접 추가** — `추가` 탭에서 어떤 유튜브 영상이든 자막과 함께 레슨으로 저장

## 폴더 구성

```
index.html               앱 셸 (PWA/Apple 메타, 탭바, 시트)
assets/styles.css        다크 시네마 UI (#0b0d14 · #e50914 · #10b981), 반응형
assets/data.js           사전 탑재 코스(타임스탬프·한국어 자막·핵심 표현) + 기본 단어장
assets/app.js            플레이어 어댑터(YT API / <video>), 자막 동기화, SRT 파서, SRS, 퀴즈, 단어 시트
icons/                   SVG + PNG(192·512·180·32) 앱 아이콘
manifest.webmanifest     PWA 매니페스트
```

## 배포

GitHub Pages — `main` 브랜치 `/` 루트 정적 배포. 별도 빌드 과정 없음.

로컬에서 확인하려면:

```bash
python3 -m http.server 8080
# http://localhost:8080/
```

> YouTube IFrame API는 https(또는 localhost) 출처에서 가장 안정적으로 동작합니다.

## 데이터 출처

- 타임스탬프: 각 YouTube 영상의 공개 자막(캡션) 세그먼트 시각을 문장 단위로 묶어 사용
- 영상 제목·존재 확인: YouTube oEmbed (`UNP03fDSj1U` = TED-Ed, `UF8uR6Z6KLc` = Stanford)
- 한국어 번역·핵심 표현·예문·단어장: 직접 작성

