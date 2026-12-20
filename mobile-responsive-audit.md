# 모바일 반응형 문제 진단서 (단풍 → kongi 전달용)

대상: `public/index.html`, `public/style.css`, `public/app.js` / 기준 폭: 360·390·430·768px (데스크톱 ≥1100px은 유지)
※ 원본 파일은 수정하지 않았음. 라인 번호는 진단 시점 기준.

## 0. 먼저 알아둘 전제

- `style.css:18` `html, body { overflow: hidden; overflow: clip; }` 때문에 페이지 가로 스크롤은 **생기지 않고 넘친 내용이 잘려서 사라짐**. 따라서 "가로 스크롤 없음"은 겉보기로 항상 통과함. 검증은 각 영역의 `scrollWidth > clientWidth` 와 요소의 `getBoundingClientRect().right > innerWidth` 로 해야 함(§5).
- 휴대폰 분기는 `@media (max-width: 760px)`(css:739). **768px은 휴대폰 규칙이 적용되지 않는 데스크톱 레이아웃**이라 가장 많이 깨짐.
- 데스크톱 보호 원칙: 새 규칙은 `@media (max-width: 1099.98px)`, `(max-width: 760px)`, `(max-width: 620px)` 안에서만 추가. 기존 `@media (max-width: 1100px)`(css:162)은 1100px 자체에도 걸리므로 손대지 말 것. 기본(미디어쿼리 밖) 규칙은 수정하지 않음.

## 1. 치명

| # | 위치 | 증상 | 원인 | 수정 방향 (범위) |
|---|---|---|---|---|
| C1 | css:271-282, 13 / app.js:537-544 | **768px에서 채팅을 열면 숲(stage)이 약 140px 폭으로 쪼그라듦**. 아바타·말풍선이 거의 안 보이고 겹침 | 761~1099px에선 보드(300px+4) + 채팅(`--chat-w: min(420px,42vw)`≈322px)이 모두 flex 형제로 자리를 차지. `setChatWidth`는 최소 340px 강제(app.js:540) | `@media (min-width:761px) and (max-width:1099.98px)`에서 `.chat`을 오버레이로: `position:absolute; top:0; bottom:0; right:0; width:min(420px, 100%); z-index:13;` 닫힘은 `margin-right` 대신 `transform:translateX(100%)`. 저장된 `--chat-w`가 있어도 이 구간에선 `width:min(var(--chat-w),100%)`로 상한. JS는 `setChatWidth`의 `max`를 `Math.min(window.innerWidth, …)`로 상한(데스크톱 값엔 영향 없음) |
| C2 | css:51-65, 146-165 / index.html:15-35 | **768~1099px(PC 로컬 접속)에서 상단 바가 겹침**: 브랜드 제목이 사용량 칩 위로 올라가고, 오른쪽 끝 `끄기`·시계가 화면 밖으로 잘림 | `.tb-right`는 `flex:0 0 auto`(안 줄어듦) ≈650px, `.brand`도 `flex:0 0 auto`≈175px. 합계 ≈890px > 768px. `.tb-left`만 `min-width:0`이라 브랜드가 넘쳐 겹침 | `@media (max-width:1099.98px)`: `.brand h1{display:none}`, `.tb-right{flex:0 1 auto; min-width:0; overflow-x:auto; scrollbar-width:none}` + `.tb-right::-webkit-scrollbar{display:none}`, `.tb-right>*{flex:0 0 auto}`. 필요하면 `.tb-btn .led` 버튼 텍스트 축약은 하지 말고 스크롤로 처리 |
| C3 | css:797-812 / index.html:38-42 | **360~430px(PC 브라우저 좁힘 등 `pc-only`가 보이는 경우) 프로젝트 바의 `프로젝트 변경` 버튼이 오른쪽 밖으로 잘림** | `.project-bar`가 `white-space:nowrap`이고 `공통 프로젝트` 라벨·버튼이 안 줄어듦. 합계 ≈386px | `@media (max-width:620px)`: `.project-bar strong{flex:1 1 auto; min-width:0; max-width:none}`, `.project-bar > span:nth-child(2){display:none}`(라벨 숨김) 또는 라벨에 클래스 추가 후 숨김, `#projectBtn{margin-left:0}` |

## 2. 중요

| # | 위치 | 증상 | 원인 | 수정 방향 |
|---|---|---|---|---|
| I1 | css 여러 곳 | **터치 영역 44px 미만** | 휴대폰 구간에서도 크기 그대로: `.staff-btn` 32px(css:78), `.usage-chip` 30px(748), `.tb-btn` 30px(750), `.head-btn` 32px(314), `.mini-btn` ≈22px(345), `.icon-btn` ≈26px(324, 모달 닫기·보드 숨기기·대기열 취소), `.pill-btn` 34px(457), `.mode-seg button` 30px(473), `.att-chip button` ≈18px(489), `.col-head` ≈30px(633), `.board-rail` 40px(788), `.switch` 30px(589), `.example`·`.addr-list button`·`.files a` | `@media (max-width:760px)`(필요시 `(pointer:coarse)`도 OR)에서 `min-height:44px`(정사각 버튼은 `min-width:44px`) 지정. 상단 바는 높이가 커지므로 `.staff` 세로 패딩 줄이기. 시각 크기를 유지하려면 `::before`로 투명 히트 영역 확장도 가능 |
| I2 | css:675-680 | **보드 카드의 `취소` 버튼을 터치로 누를 수 없음** (hover/focus-within일 때만 표시, 크기도 ≈18px) | `.card .cancel{display:none}` + `:hover`에서만 표시. 탭하면 카드 자체가 열림 | `@media (hover:none), (max-width:760px)`: `.card .cancel{display:block; min-width:44px; min-height:44px}` + `.card` 오른쪽 패딩 확보(`padding-right:52px`) |
| I3 | css:404-405, 353-358 | 마크다운 **표가 넓으면 채팅 메시지 영역 안에서 가로 스크롤/잘림** 발생 | `.text table`에 폭 제한 없음. `.messages`는 `overflow-y:auto`라 x도 auto로 계산됨 | 전역 영향 없는 안전한 규칙이라 기본 규칙 추가 가능(데스크톱 시각 변화 없음): `.text table{display:block; max-width:100%; overflow-x:auto}`. 원칙상 우려되면 760px 쿼리 안에 |
| I4 | css:18, 22 | iOS Safari/안드로이드 크롬에서 주소창 표시 상태에 따라 **하단(입력창)이 잘리거나 빈 공간** | `height:100%`만 사용, 동적 뷰포트 미대응 | `@media (max-width:760px)`: `#app{height:100dvh}` (100% 폴백 유지). `@supports (height:100dvh)`로 감싸면 안전 |
| I5 | css:772 | 모달이 **화면 아래로 잘림**(주소창 보일 때) + 홈 인디케이터에 닫기/하단 내용 가림 | `max-height:92vh`(vh=큰 뷰포트), 하단 safe-area 없음 | `.modal-win{max-height:calc(100dvh - 20px - env(safe-area-inset-bottom))}`, `.modal{padding-bottom:max(10px, env(safe-area-inset-bottom))}` |
| I6 | index.html:5 / css:760-768 | **가상 키보드가 뜨면 입력창이 키보드 뒤로 가려질 수 있음**(특히 안드로이드) | `.chat`이 `position:fixed; inset:0`인데 키보드에 맞춰 레이아웃 뷰포트가 줄지 않음 | viewport meta에 `interactive-widget=resizes-content` 추가(데스크톱 무영향). iOS는 `.chat{height:100dvh}` 정도로 충분, 부족하면 `visualViewport` resize로 `--vvh` 갱신(선택) |
| I7 | app.js:4-12, 106-114 / css:756-758 | **360~430px에서 숲 속 직원 이름표가 겹치고 양 끝이 잘림**, 아바타 탭 영역이 매우 작음(고슴도치 스프라이트 ≈12px) | 360px에서 `--u`≈3.5px. seori(37%)·iseul(54%)·danpung(72%)가 약 60px 간격인데 이름표(`이름 · 역할`) ≈80px. kongi(x12%)·bamsongi(x89%) 이름표는 stage `overflow:hidden`에 잘림. 이름표 9px로 가독성도 낮음 | 760px 쿼리: `.nametag .role{display:none}`(이름만), `.nametag{font-size:10px}`. 끝쪽 잘림은 `.agent .nametag`에 `max-width:calc(var(--u)*16); overflow:hidden; text-overflow:ellipsis` 정도. 탭 영역은 `.agent::before{content:'';position:absolute;inset:-12px}` 로 확대(z-index 순서 유지 확인) |
| I8 | css:740, 766, 787 등 | 가로 모드/노치 기기에서 **좌우 safe-area 미대응**(상단 바·프로젝트 바·채팅 헤더·작곡기가 노치 밑으로) | top/bottom만 `env()` 사용 | 760px 쿼리: `.topbar, .project-bar, .chat-head, .folder-row, .composer, .board-head`에 `padding-left:max(8px, env(safe-area-inset-left)); padding-right:max(8px, env(safe-area-inset-right))`. `.board-rail{left:max(8px, env(safe-area-inset-left))}` |

## 3. 경미

| # | 위치 | 내용 | 수정 방향 |
|---|---|---|---|
| M1 | app.js:108 vs css:739 | `innerWidth < 760` 과 `max-width:760px` 기준 불일치(정확히 760px에서 패딩 24 적용) | `isPhone()`(app.js:1023) 재사용 |
| M2 | css:792 | `.chat[aria-hidden="false"] ~ .board-rail` 은 DOM 순서상(레일이 채팅 앞) 절대 매칭 안 되는 죽은 선택자. 현재는 z-index(15>12)로 가려져 문제 없음 | 삭제하거나 `body:has(.chat[aria-hidden="false"]) .board-rail{display:none}` |
| M3 | css:742 | `.tb-right` 가로 스크롤바: `scrollbar-width:none`만 있고 `::-webkit-scrollbar` 숨김 없음 | `.tb-right::-webkit-scrollbar{display:none}` |
| M4 | css:780, 628 | 보드 크게 보기(휴대폰) 하단 safe-area 없음 → 마지막 카드가 홈 인디케이터에 가림 | `body.board-big .board-cols{padding-bottom:max(10px, env(safe-area-inset-bottom))}` |
| M5 | css:537-538 | 팝오버 `width:300px` 고정. 현재 360px에선 들어가지만 여유 22px | `max-width:calc(100vw - 16px)` |
| M6 | css:758 | 이름표 9px, `.msg.user .meta` 10.5px 등 12px 미만 텍스트 | 가독성 차원 권장(필수 아님) |
| M7 | css:416, 412 | 썸네일 112px 고정 — 360px에서도 2개/줄로 들어가 문제는 없음 | 조치 불필요, 확인만 |

## 4. 수정 범위 요약 (kongi용)

1. **추가할 미디어쿼리 블록**
   - `@media (min-width:761px) and (max-width:1099.98px)` → C1(채팅 오버레이), C2(상단 바)
   - `@media (max-width:760px)` 기존 블록에 추가 → I1, I2, I4~I8, M3, M4
   - `@media (max-width:620px)` 기존 블록에 추가 → C3
2. **기본 규칙 추가(데스크톱 시각 변화 없음)**: I3 표 규칙, M5 팝오버 `max-width` (원하면 쿼리 안으로)
3. **JS 수정(최소)**: app.js:539 `setChatWidth` 상한에 `window.innerWidth` 반영, app.js:108 `isPhone()` 사용
4. **HTML**: index.html:5 viewport에 `interactive-widget=resizes-content` 추가, (선택) index.html:39 라벨 `<span>`에 클래스 부여
5. **손대지 말 것**: 미디어쿼리 밖 기존 값, `@media (max-width:1100px/1400px/1560px)` 블록, `server.js`·`team*.js`·`projects*.js`(테스트 대상)

## 5. 서리 검증 체크리스트

- 폭 360/390/430/768/1100/1440, 각 폭에서 상태별(채팅 닫힘/열림, 보드 보임/숨김/크게, 모달, `body.remote` on/off)로:
  - `document.documentElement.scrollWidth <= innerWidth`
  - `[...document.querySelectorAll('#app *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1); })` 결과가 의도된 스크롤 컨테이너(.staff, .tb-right 내부) 외엔 없을 것
  - 버튼/입력 요소 `getBoundingClientRect()` 높이·폭 ≥ 44 (≤760px)
- 768px 채팅 열림 시 stage 폭이 채팅 닫힘 때와 같을 것(오버레이)
- 1100px·1440px 스크린샷이 수정 전과 동일
- `node --test projects.test.js team.test.js` (또는 package.json의 test 스크립트) 통과
