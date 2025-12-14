import * as vscode from 'vscode';
import * as path from 'path';
import { Agent } from './agent/agent';
import { PreferenceStore } from './agent/preference';

export class ChatPanel {
	public static readonly viewType = 'autoadrChat';

	private static _currentPanel: ChatPanel | undefined;
	private readonly _panel: vscode.WebviewPanel;
	private readonly _extensionUri: vscode.Uri;
	private readonly _agent: Agent;
	private readonly _preferenceStore: PreferenceStore;
	private _disposables: vscode.Disposable[] = [];
	private _chatHistory: any[] = [];

	public static createOrShow(extensionUri: vscode.Uri, preferenceStore: PreferenceStore) {
		const column = vscode.window.activeTextEditor
			? vscode.window.activeTextEditor.viewColumn
			: undefined;

		// 이미 패널이 열려있으면 포커스
		if (ChatPanel._currentPanel) {
			ChatPanel._currentPanel._panel.reveal(column);
			return;
		}

		// 새 패널 생성
		const panel = vscode.window.createWebviewPanel(
			ChatPanel.viewType,
			'AutoADR Chat',
			{
				viewColumn: column || vscode.ViewColumn.Beside,
				preserveFocus: false
			},
			{
				enableScripts: true,
				retainContextWhenHidden: true,
				localResourceRoots: [
					vscode.Uri.joinPath(extensionUri, 'media')
				]
			}
		);

		ChatPanel._currentPanel = new ChatPanel(panel, extensionUri, preferenceStore);
	}

	public static revive(panel: vscode.WebviewPanel, extensionUri: vscode.Uri, preferenceStore: PreferenceStore) {
		ChatPanel._currentPanel = new ChatPanel(panel, extensionUri, preferenceStore);
	}

	private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri, preferenceStore: PreferenceStore) {
		this._panel = panel;
		this._extensionUri = extensionUri;
		this._preferenceStore = preferenceStore;
		this._agent = new Agent(preferenceStore);

		// Webview HTML 설정
		this._update();

		// 초기 모드 정보 전송
		this._sendModeInfo();

		// 패널이 보일 때 상태 복원
		this._panel.onDidChangeViewState(e => {
			if (e.webviewPanel.visible) {
				this._restoreChatHistory();
			}
		});

		// 메시지 리스너
		this._panel.webview.onDidReceiveMessage(
			async (message) => {
				switch (message.command) {
					case 'userPrompt':
						await this._handleUserPrompt(message.text, message.constraint, message.decisionNature);
						break;
					case 'selectOption':
						await this._handleOptionSelection(message.optionId, message.reason);
						break;
					case 'cancelRequest':
						this._handleCancelRequest();
						break;
					case 'sendToCopilot':
						// TODO: Copilot에 전달하는 기능 구현
						vscode.window.showInformationMessage('Copilot 전달 기능은 아직 구현되지 않았습니다.');
						break;
					case 'ready':
						// Webview 준비 완료
						break;
				}
			},
			null,
			this._disposables
		);

		// 패널 닫힐 때 정리
		this._panel.onDidDispose(() => this.dispose(), null, this._disposables);
	}

	private async _handleUserPrompt(userPrompt: string, constraint?: string, decisionNature?: string) {
		// 제약 조건이 없으면 기본값 사용
		if (!constraint || !decisionNature) {
			constraint = constraint || 'small';
			decisionNature = decisionNature || 'reversible-high';
		}
		
		// 사용자 메시지 표시
		const userMessage = {
			type: 'user',
			content: userPrompt
		};
		this._chatHistory.push(userMessage);
		this._panel.webview.postMessage({
			command: 'addMessage',
			message: userMessage
		});

		// 로딩 표시 (취소 가능)
		this._panel.webview.postMessage({
			command: 'setLoading',
			loading: true,
			cancellable: true
		});

		try {
			// AI Agent로 옵션 생성
			const result = await this._agent.generateOptions(userPrompt, constraint, decisionNature);
			
			// 설정에서 이유 태그 가져오기
			const config = vscode.workspace.getConfiguration('aiAgent');
			const reasonTags = config.get<string[]>('reasonTags', [
				'간결한 코드',
				'유지보수 용이',
				'테스트 가능',
				'확장성',
				'성능 최적화',
				'빠른 개발'
			]);

			// 각 옵션에 대한 추천 이유 계산
			const optionsWithRecommendedReasons = result.options.map(option => {
				const recommendedReason = this._getRecommendedReason(option, reasonTags);
				return {
					...option,
					recommendedReason: recommendedReason
				};
			});

			// 옵션 표시
			const optionsMessage = {
				command: 'showOptions',
				options: optionsWithRecommendedReasons,
				reasonTags: reasonTags
			};
			this._chatHistory.push(optionsMessage);
			this._panel.webview.postMessage(optionsMessage);
		} catch (error: any) {
			// 취소된 경우는 오류 메시지 표시하지 않음
			if (error.message !== '요청이 취소되었습니다.') {
				vscode.window.showErrorMessage(`AI Agent 오류: ${error.message}`);
				this._panel.webview.postMessage({
					command: 'addMessage',
					message: {
						type: 'error',
						content: `오류가 발생했습니다: ${error.message}`
					}
				});
			} else {
				const cancelMessage = {
					type: 'system',
					content: '요청이 취소되었습니다.'
				};
				this._chatHistory.push({ command: 'addMessage', message: cancelMessage });
				this._panel.webview.postMessage({
					command: 'addMessage',
					message: cancelMessage
				});
			}
		} finally {
			this._panel.webview.postMessage({
				command: 'setLoading',
				loading: false,
				cancellable: false
			});
		}
	}

	private _handleCancelRequest(): void {
		this._agent.cancelCurrentRequest();
	}

	private async _handleOptionSelection(optionId: string, reason?: string) {
		const currentOptions = await this._agent.getCurrentOptions();
		if (!currentOptions) {
			vscode.window.showErrorMessage('선택할 옵션이 없습니다.');
			return;
		}

		const selectedOption = currentOptions.find(opt => opt.id === optionId);
		if (!selectedOption) {
			vscode.window.showErrorMessage('선택한 옵션을 찾을 수 없습니다.');
			return;
		}

		// 추천 태그 제거 (원본 제목만 표시)
		const originalTitle = selectedOption.title.replace(/⭐ 추천: /, '');

		// 선택 메시지 표시 (줄바꿈 포함)
		const reasonText = reason ? `\n선택 이유: ${reason}` : '';
		const selectionMessage = {
			type: 'system',
			content: `선택된 구현: ${originalTitle}${reasonText}`
		};
		this._chatHistory.push({ command: 'addMessage', message: selectionMessage });
		this._panel.webview.postMessage({
			command: 'addMessage',
			message: selectionMessage
		});

		// 로딩 표시 (취소 가능)
		this._panel.webview.postMessage({
			command: 'setLoading',
			loading: true,
			cancellable: true
		});

		try {
			// 설정에서 Output Type 확인
			const config = vscode.workspace.getConfiguration('aiAgent');
			const outputType = config.get<string>('outputType', 'prompt');
			
			// 현재는 Prompt만 지원
			if (outputType === 'prompt') {
				// 프롬프트 생성
				const prompt = await this._agent.generatePrompt(selectedOption, reason);

			// 선호도 저장
			const userRequest = await this._agent.getCurrentRequest();
			const allOptions = await this._agent.getCurrentOptions();
			await this._preferenceStore.saveDecision({
				timestamp: new Date().toISOString(),
				request: userRequest || '',
				selected: optionId,
				reason: reason || ''
			}, allOptions || undefined);

				// 프롬프트를 채팅창에 표시
				const promptMessage = {
					type: 'prompt',
					content: prompt,
					title: '다른 챗봇에 제공할 수 있는 명령 프롬프트'
				};
				this._chatHistory.push({ command: 'addPrompt', message: promptMessage });
				this._panel.webview.postMessage({
					command: 'addPrompt',
					message: promptMessage
				});
			} else {
				// 향후 Code 타입 지원 시 여기에 구현
				vscode.window.showErrorMessage('현재는 Prompt 타입만 지원됩니다.');
			}
		} catch (error: any) {
			// 취소된 경우는 오류 메시지 표시하지 않음
			if (error.message !== '요청이 취소되었습니다.') {
				vscode.window.showErrorMessage(`코드 적용 오류: ${error.message}`);
				this._panel.webview.postMessage({
					command: 'addMessage',
					message: {
						type: 'error',
						content: `코드 적용 중 오류: ${error.message}`
					}
				});
			} else {
				const cancelMessage = {
					type: 'system',
					content: '코드 생성이 취소되었습니다.'
				};
				this._chatHistory.push({ command: 'addMessage', message: cancelMessage });
				this._panel.webview.postMessage({
					command: 'addMessage',
					message: cancelMessage
				});
			}
		} finally {
			this._panel.webview.postMessage({
				command: 'setLoading',
				loading: false,
				cancellable: false
			});
		}
	}

	private _update() {
		const webview = this._panel.webview;
		this._panel.webview.html = this._getHtmlForWebview(webview);
	}

	private _sendModeInfo() {
		const config = vscode.workspace.getConfiguration('aiAgent');
		const outputType = config.get<string>('outputType', 'prompt');
		// 현재는 Prompt만 지원하므로 모드 표시 숨김
		this._panel.webview.postMessage({
			command: 'setMode',
			mode: '',
			show: false
		});
	}

	private _restoreChatHistory() {
		// 채팅 이력 복원
		this._chatHistory.forEach(msg => {
			this._panel.webview.postMessage(msg);
		});
	}

	private _sendDefaultConstraints() {
		// 기본값 설정 (설정에서 가져오지 않고 하드코딩)
		const constraint = 'small';
		const decisionNature = 'reversible-high';
		
		this._panel.webview.postMessage({
			command: 'setDefaultConstraints',
			constraint: constraint,
			decisionNature: decisionNature
		});
	}

	private _getRecommendedReason(option: any, reasonTags: string[]): string | null {
		// 옵션의 장점을 기반으로 추천 이유 선택
		if (!option.pros || option.pros.length === 0 || reasonTags.length === 0) {
			return null;
		}

		// 장점과 태그 매칭 (각 옵션마다 다른 추천 이유를 선택)
		const prosText = option.pros.join(' ').toLowerCase();
		
		// 태그별 매칭 점수 계산
		const tagScores: { [key: string]: number } = {};
		
		for (const tag of reasonTags) {
			const tagLower = tag.toLowerCase();
			let score = 0;
			
			// 직접 키워드 매칭
			if (prosText.includes(tagLower)) {
				score += 10;
			}
			
			// 부분 키워드 매칭
			if (tagLower.includes('테스트') && prosText.includes('테스트')) {
				score += 5;
			}
			if (tagLower.includes('유지보수') && (prosText.includes('유지보수') || prosText.includes('유지보수'))) {
				score += 5;
			}
			if (tagLower.includes('간결') && (prosText.includes('간결') || prosText.includes('간단'))) {
				score += 5;
			}
			if (tagLower.includes('확장') && (prosText.includes('확장') || prosText.includes('확장성'))) {
				score += 5;
			}
			if (tagLower.includes('성능') && (prosText.includes('성능') || prosText.includes('빠르'))) {
				score += 5;
			}
			if (tagLower.includes('빠른') && (prosText.includes('빠르') || prosText.includes('빠른'))) {
				score += 5;
			}
			
			// 옵션 ID를 기반으로 고유한 추천 (같은 옵션은 같은 추천)
			const optionHash = option.id ? option.id.charCodeAt(option.id.length - 1) % reasonTags.length : 0;
			if (reasonTags.indexOf(tag) === optionHash) {
				score += 2; // 옵션별 고유성 보장
			}
			
			tagScores[tag] = score;
		}
		
		// 가장 높은 점수의 태그 선택
		const sortedTags = Object.entries(tagScores)
			.sort(([_, a], [__, b]) => b - a);
		
		// 점수가 0보다 큰 태그가 있으면 선택, 없으면 null
		if (sortedTags.length > 0 && sortedTags[0][1] > 0) {
			return sortedTags[0][0];
		}
		
		// 매칭되지 않으면 옵션 ID 기반으로 고유한 태그 선택
		if (option.id) {
			const optionIndex = option.id.charCodeAt(option.id.length - 1) % reasonTags.length;
			return reasonTags[optionIndex] || null;
		}
		
		return null;
	}

	private _getHtmlForWebview(webview: vscode.Webview) {
		return `<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>AutoADR Chat</title>
    <style>
        * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
        }
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            height: 100vh;
            display: flex;
            flex-direction: column;
            background: var(--vscode-editor-background);
            color: var(--vscode-editor-foreground);
        }
        .chat-container {
            flex: 1;
            overflow-y: auto;
            padding: 20px;
        }
        .message {
            margin-bottom: 24px;
            padding: 12px;
            border-radius: 8px;
        }
        .message.user {
            background: var(--vscode-input-background);
            margin-left: 20%;
        }
        .message.assistant {
            background: var(--vscode-editor-background);
            margin-right: 20%;
        }
        .message.system {
            background: var(--vscode-textBlockQuote-background);
            margin-left: 0;
            margin-right: 20%;
            text-align: left;
        }
        .message.error {
            background: var(--vscode-inputValidation-errorBackground);
            color: var(--vscode-inputValidation-errorForeground);
        }
        .message.success {
            background: var(--vscode-inputValidation-infoBackground);
            color: var(--vscode-inputValidation-infoForeground);
        }
        .options-container {
            margin-top: 20px;
        }
        .option-card {
            border: 2px solid var(--vscode-input-border);
            border-radius: 8px;
            padding: 16px;
            margin-bottom: 12px;
            cursor: pointer;
            transition: all 0.2s;
        }
        .option-card:hover {
            border-color: var(--vscode-focusBorder);
            background: var(--vscode-list-hoverBackground);
        }
        .option-card.selected {
            border-color: var(--vscode-button-background);
            background: var(--vscode-list-activeSelectionBackground);
        }
        .option-title {
            font-weight: bold;
            font-size: 16px;
            margin-bottom: 8px;
        }
        .option-description {
            margin-bottom: 12px;
            color: var(--vscode-descriptionForeground);
        }
        .pros-cons {
            display: flex;
            gap: 20px;
            margin-top: 12px;
        }
        .pros, .cons {
            flex: 1;
        }
        .pros h4 {
            color: var(--vscode-testing-iconPassed);
        }
        .cons h4 {
            color: var(--vscode-testing-iconFailed);
        }
        .pros ul, .cons ul {
            list-style: none;
            padding-left: 0;
        }
        .pros li:before {
            content: "✓ ";
            color: var(--vscode-testing-iconPassed);
        }
        .cons li:before {
            content: "✗ ";
            color: var(--vscode-testing-iconFailed);
        }
        .input-container {
            border-top: 1px solid var(--vscode-input-border);
            padding: 16px;
            background: var(--vscode-editor-background);
        }
        .input-wrapper {
            display: flex;
            gap: 8px;
        }
        #userInput {
            flex: 1;
            padding: 10px;
            border: 1px solid var(--vscode-input-border);
            border-radius: 4px;
            background: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            font-size: 14px;
        }
        #userInput:focus {
            outline: 1px solid var(--vscode-focusBorder);
        }
        button {
            padding: 10px 20px;
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            border-radius: 4px;
            cursor: pointer;
            font-size: 14px;
        }
        button:hover {
            background: var(--vscode-button-hoverBackground);
        }
        button:disabled {
            opacity: 0.5;
            cursor: not-allowed;
        }
        .reason-input {
            margin-top: 12px;
            display: none;
        }
        .reason-input.active {
            display: block;
        }
        .reason-tags {
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
            margin-bottom: 8px;
        }
        .reason-tag {
            padding: 4px 10px;
            background: var(--vscode-button-secondaryBackground);
            color: var(--vscode-button-secondaryForeground);
            border: 1px solid var(--vscode-input-border);
            border-radius: 12px;
            font-size: 11px;
            cursor: pointer;
            transition: all 0.2s;
        }
        .reason-tag:hover {
            background: var(--vscode-button-hoverBackground);
        }
        .reason-tag.selected {
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border-color: var(--vscode-button-background);
        }
        .reason-tag.recommended {
            border: 2px solid var(--vscode-button-background);
            font-weight: bold;
        }
        #reasonInput {
            width: 100%;
            padding: 8px;
            border: 1px solid var(--vscode-input-border);
            border-radius: 4px;
            background: var(--vscode-editor-background);
            color: var(--vscode-editor-foreground);
            font-size: 13px;
            margin-top: 8px;
        }
        .mode-indicator {
            padding: 8px 12px;
            background: var(--vscode-textBlockQuote-background);
            border-left: 3px solid var(--vscode-button-background);
            margin-bottom: 16px;
            font-size: 12px;
            color: var(--vscode-descriptionForeground);
        }
        .welcome-message {
            padding: 20px;
            margin-bottom: 24px;
            background: var(--vscode-textBlockQuote-background);
            border-left: 4px solid var(--vscode-button-background);
            border-radius: 4px;
        }
        .welcome-message h3 {
            margin: 0 0 12px 0;
            color: var(--vscode-foreground);
            font-size: 16px;
        }
        .welcome-message p {
            margin: 8px 0;
            color: var(--vscode-descriptionForeground);
            line-height: 1.6;
        }
        .welcome-message ul {
            margin: 12px 0;
            padding-left: 24px;
            color: var(--vscode-descriptionForeground);
        }
        .welcome-message li {
            margin: 8px 0;
            line-height: 1.6;
        }
        .welcome-message strong {
            color: var(--vscode-foreground);
        }
        .constraint-selector {
            padding: 20px;
            margin-bottom: 24px;
            background: var(--vscode-textBlockQuote-background);
            border-left: 4px solid var(--vscode-button-background);
            border-radius: 4px;
        }
        .constraint-selector h4 {
            margin: 0 0 16px 0;
            color: var(--vscode-foreground);
            font-size: 14px;
        }
        .constraint-group {
            margin-bottom: 12px;
            display: flex;
            align-items: center;
            gap: 12px;
        }
        .constraint-group label {
            min-width: 100px;
            color: var(--vscode-foreground);
            font-size: 13px;
        }
        .constraint-group select {
            flex: 1;
            padding: 8px;
            border: 1px solid var(--vscode-input-border);
            border-radius: 4px;
            background: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            font-size: 13px;
        }
        .constraint-group select:focus {
            outline: 1px solid var(--vscode-focusBorder);
        }
        #proceedButton {
            margin-top: 12px;
            width: 100%;
            padding: 10px;
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            border-radius: 4px;
            cursor: pointer;
            font-size: 14px;
        }
        #proceedButton:hover {
            background: var(--vscode-button-hoverBackground);
        }
        .prompt-container {
            margin-top: 12px;
            padding: 16px;
            background: var(--vscode-textCodeBlock-background);
            border: 1px solid var(--vscode-input-border);
            border-radius: 8px;
            position: relative;
        }
        .prompt-title {
            font-weight: bold;
            margin-bottom: 12px;
            color: var(--vscode-foreground);
        }
        .prompt-content {
            white-space: pre-wrap;
            font-family: 'Courier New', monospace;
            font-size: 13px;
            line-height: 1.6;
            color: var(--vscode-editor-foreground);
            background: var(--vscode-editor-background);
            padding: 12px;
            border-radius: 4px;
            border: 1px solid var(--vscode-input-border);
            margin-bottom: 12px;
            max-height: 400px;
            overflow-y: auto;
        }
        .prompt-actions {
            display: flex;
            gap: 8px;
        }
        .prompt-button {
            padding: 8px 16px;
            border: 1px solid var(--vscode-input-border);
            border-radius: 4px;
            cursor: pointer;
            font-size: 13px;
            transition: all 0.2s;
        }
        .prompt-button.copy {
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
        }
        .prompt-button.copy:hover {
            background: var(--vscode-button-hoverBackground);
        }
        .prompt-button.copilot {
            background: var(--vscode-button-secondaryBackground);
            color: var(--vscode-button-secondaryForeground);
        }
        .prompt-button.copilot:hover {
            background: var(--vscode-button-secondaryHoverBackground);
        }
        .recommended-badge {
            display: inline-block;
            margin-left: 8px;
            padding: 2px 6px;
            background: var(--vscode-badge-background);
            color: var(--vscode-badge-foreground);
            border-radius: 4px;
            font-size: 11px;
            font-weight: bold;
        }
        .apply-button {
            margin-top: 8px;
            width: 100%;
        }
        .loading {
            text-align: center;
            padding: 20px;
            color: var(--vscode-descriptionForeground);
            position: relative;
        }
        .cancel-button {
            margin-top: 10px;
            padding: 6px 12px;
            background: var(--vscode-button-secondaryBackground);
            color: var(--vscode-button-secondaryForeground);
            font-size: 12px;
        }
        .code-preview-wrapper {
            margin-top: 12px;
        }
        .code-preview-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 8px;
            font-size: 11px;
            color: var(--vscode-descriptionForeground);
        }
        .code-preview-language {
            font-weight: bold;
            color: var(--vscode-foreground);
        }
        .code-preview-indent {
            font-size: 10px;
            color: var(--vscode-descriptionForeground);
        }
        .code-preview {
            padding: 12px;
            background: var(--vscode-textCodeBlock-background);
            border-radius: 4px;
            border: 1px solid var(--vscode-input-border);
            font-family: 'Courier New', monospace;
            font-size: 12px;
            white-space: pre;
            overflow-x: auto;
            max-height: 100px;
            overflow-y: hidden;
            position: relative;
        }
        .code-preview.expanded {
            max-height: none;
            overflow-y: auto;
        }
        .expand-toggle {
            margin-top: 8px;
            padding: 4px 8px;
            background: transparent;
            border: 1px solid var(--vscode-input-border);
            color: var(--vscode-foreground);
            font-size: 11px;
            cursor: pointer;
        }
        .expand-toggle:hover {
            background: var(--vscode-list-hoverBackground);
        }
    </style>
</head>
<body>
    <div class="chat-container" id="chatContainer">
        <div class="mode-indicator" id="modeIndicator" style="display: none;">
            모드: 로딩 중...
        </div>
        <div class="welcome-message">
            <h3>AutoADR에 오신 것을 환영합니다</h3>
            <p>AutoADR은 AI 기반 코드 설계 선택 및 적용 Extension입니다.</p>
            <ul>
                <li><strong>설계 옵션 제안:</strong> 구현하고 싶은 기능을 설명하면 2-3가지 설계 방식을 제안합니다.</li>
                <li><strong>선택 및 학습:</strong> 원하는 방식을 선택하고 이유를 기록하면, 다음 추천 시 선호도를 반영합니다.</li>
                <li><strong>프롬프트 생성:</strong> 선택한 구현 방식을 다른 AI 챗봇(Copilot, ChatGPT 등)에 제공할 수 있는 명령 프롬프트로 변환합니다.</li>
            </ul>
            <p><strong>시작하기:</strong> 아래 입력창에 구현하고 싶은 기능을 설명해주세요.</p>
        </div>
        <div id="constraintSelector" class="constraint-selector" style="display: none;">
            <h4>제약 조건 및 결정 성격 선택</h4>
            <div class="constraint-group">
                <label>제약 조건:</label>
                <select id="constraintSelect">
                    <option value="small">소규모</option>
                    <option value="large">대규모</option>
                    <option value="fast">빠른 출시</option>
                    <option value="flexible">여유 있음</option>
                </select>
            </div>
            <div class="constraint-group">
                <label>결정 성격:</label>
                <select id="decisionNatureSelect">
                    <option value="reversible-high">가역성 높음</option>
                    <option value="reversible-low">가역성 낮음</option>
                    <option value="change-cost-high">변경 비용 높음</option>
                    <option value="change-cost-low">변경 비용 낮음</option>
                </select>
            </div>
            <button id="proceedButton" onclick="proceedWithConstraints()">제안 받기</button>
        </div>
        <div class="message system">
        </div>
    </div>
    <div class="input-container">
        <div class="input-wrapper">
            <input type="text" id="userInput" placeholder="예: API 레이어 구현하기..." />
            <button id="sendButton">전송</button>
        </div>
    </div>

    <script>
        const vscode = acquireVsCodeApi();
        const chatContainer = document.getElementById('chatContainer');
        const userInput = document.getElementById('userInput');
        const sendButton = document.getElementById('sendButton');
        
        let currentOptions = [];
        let selectedOptionId = null;

        // Webview 준비 완료 알림
        vscode.postMessage({ command: 'ready' });

        // 메시지 수신 처리
        window.addEventListener('message', event => {
            const message = event.data;
            
            switch (message.command) {
                case 'addMessage':
                    addMessage(message.message);
                    break;
                case 'showOptions':
                    showOptions(message.options, message.reasonTags);
                    break;
                case 'setLoading':
                    setLoading(message.loading, message.cancellable);
                    break;
                case 'setMode':
                    setMode(message.mode, message.show);
                    break;
                case 'addPrompt':
                    addPrompt(message.message);
                    break;
                case 'setDefaultConstraints':
                    setDefaultConstraints(message.constraint, message.decisionNature);
                    break;
            }
        });

        function addMessage(msg) {
            const messageDiv = document.createElement('div');
            messageDiv.className = \`message \${msg.type}\`;
            // 줄바꿈 처리
            const content = msg.content.replace(/\\n/g, '<br>');
            messageDiv.innerHTML = content;
            chatContainer.appendChild(messageDiv);
            chatContainer.scrollTop = chatContainer.scrollHeight;
        }

        function addPrompt(msg) {
            const promptDiv = document.createElement('div');
            promptDiv.className = 'message prompt';
            const promptId = 'prompt-' + Date.now();
            
            promptDiv.innerHTML = \`
                <div class="prompt-container">
                    <div class="prompt-title">\${msg.title || '명령 프롬프트'}</div>
                    <div class="prompt-content" id="\${promptId}">\${escapeHtml(msg.content)}</div>
                    <div class="prompt-actions">
                        <button class="prompt-button copy" onclick="copyPrompt('\${promptId}')">복사</button>
                        <button class="prompt-button copilot" onclick="sendToCopilot('\${promptId}')">Send to Copilot</button>
                    </div>
                </div>
            \`;
            
            chatContainer.appendChild(promptDiv);
            chatContainer.scrollTop = chatContainer.scrollHeight;
        }

        function escapeHtml(text) {
            if (!text) return '';
            const div = document.createElement('div');
            div.textContent = text;
            return div.innerHTML;
        }

        function copyPrompt(promptId) {
            const promptElement = document.getElementById(promptId);
            if (!promptElement) return;
            
            const text = promptElement.textContent || promptElement.innerText;
            
            // 클립보드에 복사
            navigator.clipboard.writeText(text).then(() => {
                // 복사 성공 피드백
                const button = event.target;
                const originalText = button.textContent;
                button.textContent = '복사됨!';
                button.style.background = 'var(--vscode-testing-iconPassed)';
                
                setTimeout(() => {
                    button.textContent = originalText;
                    button.style.background = '';
                }, 2000);
            }).catch(err => {
                console.error('복사 실패:', err);
                vscode.window.showErrorMessage('복사에 실패했습니다.');
            });
        }

        function sendToCopilot(promptId) {
            const promptElement = document.getElementById(promptId);
            if (!promptElement) return;
            
            const text = promptElement.textContent || promptElement.innerText;
            
            // TODO: Copilot에 전달하는 기능 구현
            vscode.postMessage({
                command: 'sendToCopilot',
                prompt: text
            });
            
            // 임시로 알림 표시
            const button = event.target;
            const originalText = button.textContent;
            button.textContent = '준비 중...';
            
            setTimeout(() => {
                button.textContent = originalText;
            }, 2000);
        }

        function setMode(modeText, show = false) {
            const modeIndicator = document.getElementById('modeIndicator');
            if (modeIndicator) {
                if (show && modeText) {
                    modeIndicator.textContent = \`모드: \${modeText}\`;
                    modeIndicator.style.display = 'block';
                } else {
                    modeIndicator.style.display = 'none';
                }
            }
        }

        function setDefaultConstraints(constraint, decisionNature) {
            const constraintSelect = document.getElementById('constraintSelect');
            const decisionNatureSelect = document.getElementById('decisionNatureSelect');
            if (constraintSelect && constraint) {
                constraintSelect.value = constraint;
            }
            if (decisionNatureSelect && decisionNature) {
                decisionNatureSelect.value = decisionNature;
            }
        }

        function showOptions(options, reasonTags = []) {
            currentOptions = options;
            selectedOptionId = null;
            
            const optionsContainer = document.createElement('div');
            optionsContainer.className = 'options-container';
            
            // 설정에서 가져온 태그 사용
            const allTags = reasonTags || [];
            
            options.forEach(option => {
                const card = document.createElement('div');
                card.className = 'option-card';
                card.dataset.optionId = option.id;
                
                const codePreview = option.codePreview && option.codePreview.trim() ? option.codePreview.trim() : '';
                const recommendedReason = option.recommendedReason || null;
                const tagsContainerId = \`tags-\${option.id}\`;
                
                card.innerHTML = \`
                    <div class="option-title">\${option.title}</div>
                    <div class="option-description">\${option.description}</div>
                    <div class="pros-cons">
                        <div class="pros">
                            <h4>장점</h4>
                            <ul>\${option.pros.map(p => \`<li>\${p}</li>\`).join('')}</ul>
                        </div>
                        <div class="cons">
                            <h4>단점</h4>
                            <ul>\${option.cons.map(c => \`<li>\${c}</li>\`).join('')}</ul>
                        </div>
                    </div>
                    \${codePreview && codePreview.length > 0 ? \`
                    <div class="code-preview-wrapper">
                        <div class="code-preview-header">
                            <span class="code-preview-language" id="lang-\${option.id}">언어: 확인 중...</span>
                            <span class="code-preview-indent" id="indent-\${option.id}">Indent: 확인 중...</span>
                        </div>
                        <div class="code-preview" id="preview-\${option.id}">\${escapeHtml(codePreview)}</div>
                        <button class="expand-toggle" id="toggle-\${option.id}" onclick="toggleExpand('\${option.id}')">펼치기</button>
                    </div>
                    \` : ''}
                    <div class="reason-input">
                        <div class="reason-tags" id="\${tagsContainerId}">
                            \${allTags.map(tag => {
                                const isRecommended = recommendedReason === tag;
                                return \`<span class="reason-tag \${isRecommended ? 'recommended' : ''}" onclick="toggleTag('\${option.id}', '\${tag}')">\${tag}\${isRecommended ? ' (추천)' : ''}</span>\`;
                            }).join('')}
                        </div>
                        <button class="apply-button" onclick="applyOption('\${option.id}')">프롬프트 생성하기</button>
                    </div>
                \`;
                
                card.addEventListener('click', (e) => {
                    if (e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON') {
                        return;
                    }
                    selectOption(option.id);
                });
                
                optionsContainer.appendChild(card);
                
                // 추천 이유가 있으면 자동 선택
                if (recommendedReason) {
                    setTimeout(() => {
                        if (!selectedTags[option.id]) {
                            selectedTags[option.id] = [];
                        }
                        selectedTags[option.id].push(recommendedReason);
                        const tagElement = document.querySelector(\`[data-option-id="\${option.id}"] .reason-tag:contains('\${recommendedReason}')\`);
                        const allTags = document.querySelectorAll(\`[data-option-id="\${option.id}"] .reason-tag\`);
                        allTags.forEach(el => {
                            if (el.textContent.includes(recommendedReason)) {
                                el.classList.add('selected');
                            }
                        });
                    }, 150);
                }
                
                // 코드 미리보기가 있으면 분석
                if (codePreview && codePreview.length > 0) {
                    setTimeout(() => {
                        analyzeCode(codePreview, option.id);
                    }, 200);
                }
            });
            
            chatContainer.appendChild(optionsContainer);
            chatContainer.scrollTop = chatContainer.scrollHeight;
        }

        function selectOption(optionId) {
            selectedOptionId = optionId;
            
            // 모든 카드에서 선택 상태 제거
            document.querySelectorAll('.option-card').forEach(card => {
                card.classList.remove('selected');
                const reasonInput = card.querySelector('.reason-input');
                if (reasonInput) {
                    reasonInput.classList.remove('active');
                }
            });
            
            // 선택된 카드에 선택 상태 추가
            const selectedCard = document.querySelector(\`[data-option-id="\${optionId}"]\`);
            if (selectedCard) {
                selectedCard.classList.add('selected');
                const reasonInput = selectedCard.querySelector('.reason-input');
                if (reasonInput) {
                    reasonInput.classList.add('active');
                }
            }
        }

        function toggleExpand(optionId) {
            const preview = document.getElementById(\`preview-\${optionId}\`);
            const toggleBtn = document.getElementById(\`toggle-\${optionId}\`);
            if (preview && toggleBtn) {
                const isExpanded = preview.classList.contains('expanded');
                if (isExpanded) {
                    preview.classList.remove('expanded');
                    toggleBtn.textContent = '펼치기';
                } else {
                    preview.classList.add('expanded');
                    toggleBtn.textContent = '접기';
                }
            }
        }

        function analyzeCode(code, optionId) {
            // 언어 감지
            const languagePatterns = {
                'typescript': /(?:import|export|interface|type|const|let|function|class).*[:;{]/,
                'javascript': /(?:const|let|var|function|class|=>)/,
                'python': /(?:def|import|class|if __name__|print|lambda)/,
                'java': /(?:public|private|class|import java|@Override)/,
                'cpp': /(?:#include|using namespace|std::|template|class.*{)/,
                'csharp': /(?:using|namespace|public class|\[.*\]|=>)/,
                'go': /(?:package|import|func |var |type |:=)/,
                'rust': /(?:fn |let |use |pub |impl |struct |enum )/,
                'html': /(?:<!DOCTYPE|<html|<head|<body|<div|<span)/,
                'css': /(?:@media|@keyframes|\.|#|:hover|:before)/,
                'json': /^\s*[\{\[]/
            };
            
            let detectedLang = 'unknown';
            for (const [lang, pattern] of Object.entries(languagePatterns)) {
                if (pattern.test(code)) {
                    detectedLang = lang;
                    break;
                }
            }
            
            // Indentation 감지
            const lines = code.split('\\n').filter(line => line.trim().length > 0);
            let indentType = 'unknown';
            let indentSize = 0;
            
            if (lines.length > 0) {
                const firstIndentedLine = lines.find(line => line.match(/^[\s]+/));
                if (firstIndentedLine) {
                    const indent = firstIndentedLine.match(/^[\s]+/)[0];
                    if (indent.includes('\\t')) {
                        indentType = 'tab';
                        indentSize = indent.split('\\t').length - 1;
                    } else {
                        indentType = 'space';
                        indentSize = indent.length;
                    }
                }
            }
            
            // UI 업데이트
            const langElement = document.getElementById(\`lang-\${optionId}\`);
            const indentElement = document.getElementById(\`indent-\${optionId}\`);
            
            if (langElement) {
                langElement.textContent = \`언어: \${detectedLang}\`;
            }
            if (indentElement) {
                if (indentType !== 'unknown') {
                    indentElement.textContent = \`Indent: \${indentType === 'tab' ? 'Tab' : indentSize + ' spaces'}\`;
                } else {
                    indentElement.textContent = 'Indent: 없음';
                }
            }
        }

        const selectedTags = {};
        
        function toggleTag(optionId, tag) {
            if (!selectedTags[optionId]) {
                selectedTags[optionId] = [];
            }
            
            const tagIndex = selectedTags[optionId].indexOf(tag);
            const allTags = document.querySelectorAll(\`[data-option-id="\${optionId}"] .reason-tag\`);
            
            allTags.forEach(el => {
                // 태그 텍스트에서 (추천) 제거 후 비교
                const tagText = el.textContent.replace(/\s*\(추천\)\s*/, '').trim();
                if (tagText === tag) {
                    if (tagIndex >= 0) {
                        selectedTags[optionId].splice(tagIndex, 1);
                        el.classList.remove('selected');
                    } else {
                        selectedTags[optionId].push(tag);
                        el.classList.add('selected');
                    }
                }
            });
        }

        function applyOption(optionId) {
            // 선택된 태그만 사용 (직접 입력 불가)
            let reason = '';
            if (selectedTags[optionId] && selectedTags[optionId].length > 0) {
                reason = selectedTags[optionId].join(', ');
            }
            
            vscode.postMessage({
                command: 'selectOption',
                optionId: optionId,
                reason: reason
            });
        }

        function setLoading(loading, cancellable = false) {
            if (loading) {
                sendButton.textContent = '중단';
                sendButton.disabled = false;
                sendButton.onclick = () => {
                    vscode.postMessage({ command: 'cancelRequest' });
                };
                
                let loadingDiv = document.getElementById('loadingIndicator');
                if (!loadingDiv) {
                    loadingDiv = document.createElement('div');
                    loadingDiv.className = 'loading';
                    loadingDiv.id = 'loadingIndicator';
                    chatContainer.appendChild(loadingDiv);
                }
                loadingDiv.innerHTML = 'AI가 생각 중...';
                chatContainer.scrollTop = chatContainer.scrollHeight;
            } else {
                sendButton.textContent = '전송';
                sendButton.disabled = false;
                sendButton.onclick = () => {
                    const text = userInput.value.trim();
                    if (text) {
                        vscode.postMessage({
                            command: 'userPrompt',
                            text: text
                        });
                        userInput.value = '';
                    }
                };
                
                const loadingIndicator = document.getElementById('loadingIndicator');
                if (loadingIndicator) {
                    loadingIndicator.remove();
                }
            }
        }

        // 전송 버튼 클릭 (초기 설정)
        sendButton.addEventListener('click', () => {
            const text = userInput.value.trim();
            if (text) {
                vscode.postMessage({
                    command: 'userPrompt',
                    text: text
                });
                userInput.value = '';
            }
        });

        // Enter 키로 전송
        userInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter' && !sendButton.disabled) {
                sendButton.click();
            }
        });
    </script>
</body>
</html>`;
	}

	public dispose() {
		ChatPanel._currentPanel = undefined;

		// Clean up our resources
		this._panel.dispose();

		while (this._disposables.length) {
			const x = this._disposables.pop();
			if (x) {
				x.dispose();
			}
		}
	}
}

