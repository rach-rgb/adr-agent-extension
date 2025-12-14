# AutoADR Extension

AutoADR은 AI Agent 기반 VS Code Extension으로, 코드를 바로 생성하는 대신 **아키텍처 설계 선택을 구조화하고 기억하는** 도구입니다.

## 주요 기능

- 🤖 **AI 기반 아키텍처 패턴 제안**: 2-3가지 아키텍처 패턴을 제안하고 각각의 장단점을 설명
- 🎯 **사용자 선택 및 학습**: 사용자가 원하는 아키텍처 패턴을 선택하고 선택 이유를 기록
- 💾 **선호도 학습**: 선택 이력을 저장하고 다음 추천 시 사용자 선호도를 반영
- 📝 **명령 프롬프트 생성**: 선택된 아키텍처를 기반으로 다른 AI 챗봇에 제공할 수 있는 최적화된 명령 프롬프트 생성
- 📋 **ADR 자동 생성**: 선택된 아키텍처 패턴에 대한 Architecture Decision Record (ADR) 자동 생성

## 설치 방법

### 개발 환경에서 실행

1. 프로젝트 클론:
   ```bash
   git clone <repository-url>
   cd todays_sprint
   ```

2. 의존성 설치:
   ```bash
   npm install
   ```

3. 컴파일:
   ```bash
   npm run compile
   ```

4. 디버깅:
   - VS Code에서 `F5`를 눌러 Extension Development Host 실행
   - 새 창에서 `Ctrl+Shift+P` (또는 `Cmd+Shift+P`)로 명령 팔레트 열기
   - "AutoADR: Open Chat" 명령 실행

### VSIX 패키지 생성

1. VS Code Extension Manager 설치 (필요한 경우):
   ```bash
   npm install -g @vscode/vsce
   ```

2. VSIX 패키지 생성:
   ```bash
   vsce package
   ```

3. 생성된 `.vsix` 파일을 VS Code에서 설치:
   - `Ctrl+Shift+P` (또는 `Cmd+Shift+P`)로 명령 팔레트 열기
   - "Extensions: Install from VSIX..." 선택
   - 생성된 `.vsix` 파일 선택

## 설정

### OpenAI API 키 설정

Extension을 사용하기 전에 OpenAI API 키를 설정해야 합니다.

**방법 1: 환경 변수**
```bash
export OPENAI_API_KEY=your-api-key-here
```

**방법 2: VS Code 설정**
- `Ctrl+,` (또는 `Cmd+,`)로 설정 열기
- "AutoADR" 검색
- `aiAgent.apiKey`에 API 키 입력

### API 엔드포인트 설정 (선택사항)

기본값은 OpenAI API입니다. 다른 엔드포인트를 사용하려면:
```bash
export OPENAI_API_ENDPOINT=https://your-endpoint.com/v1/chat/completions
```

또는 VS Code 설정에서 `aiAgent.apiEndpoint` 수정

### 선택 이유 태그 설정

VS Code 설정에서 `aiAgent.reasonTags`를 통해 선택 이유 태그를 추가/삭제할 수 있습니다.

## 사용 방법

1. `Ctrl+Shift+P` (또는 `Cmd+Shift+P`)로 명령 팔레트 열기
2. "AutoADR: Open Chat" 명령 실행
3. 구현하고 싶은 기능을 설명
4. 제약 조건 및 결정 성격 선택 (선택사항)
5. AI가 제안한 아키텍처 패턴 중 하나 선택
6. 선택 이유 태그 선택 (자동 추천됨)
7. "프롬프트 생성하기" 버튼 클릭
8. 생성된 프롬프트를 복사하여 다른 AI 챗봇에 사용

## 파일 구조

```
todays_sprint/
 ├─ src/
 │   ├─ extension.ts          # Extension 진입점
 │   ├─ chatPanel.ts          # Webview Chat UI 관리
 │   └─ agent/
 │       ├─ agent.ts          # AI Agent 오케스트레이터
 │       ├─ promptBuilder.ts  # 프롬프트 생성
 │       └─ preference.ts     # 선호도 및 ADR 관리
 ├─ out/                      # 컴파일된 JavaScript 파일
 ├─ package.json
 ├─ tsconfig.json
 └─ README.md
```

## 데이터 저장

선택 이력과 ADR은 다음 위치에 저장됩니다:
- `.ai/decisions.json`: 워크스페이스별 선호도 및 선택 이력
- `.ai/0001-{요약된-요청}-{아키텍처명}.md`: Architecture Decision Record (ADR) 파일

## 디버깅

### VS Code에서 디버깅

1. VS Code에서 프로젝트 열기
2. `F5`를 눌러 Extension Development Host 실행
3. 새 창에서 Extension 테스트
4. 디버그 콘솔에서 로그 확인

### 로그 확인

- Extension Development Host의 디버그 콘솔에서 로그 확인
- `console.log`, `console.error` 등으로 디버깅 정보 출력

### 일반적인 문제 해결

**API 키 오류**
- 환경 변수 또는 VS Code 설정에서 API 키가 올바르게 설정되었는지 확인

**프롬프트 생성 실패**
- 네트워크 연결 확인
- API 엔드포인트가 올바른지 확인
- 디버그 콘솔에서 오류 메시지 확인

## 개발

### 빌드
```bash
npm run compile
```

### 감시 모드 (자동 컴파일)
```bash
npm run watch
```

### VSIX 패키지 생성
```bash
vsce package
```

## 라이선스

MIT
