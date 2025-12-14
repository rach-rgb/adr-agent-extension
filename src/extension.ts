import * as vscode from 'vscode';
import { ChatPanel } from './chatPanel';
import { PreferenceStore } from './agent/preference';

export function activate(context: vscode.ExtensionContext) {
	console.log('AutoADR Extension이 활성화되었습니다.');

	// 선호도 저장소 초기화
	const preferenceStore = new PreferenceStore(context.workspaceState);

	// Chat 열기 명령어 등록
	const openChatCommand = vscode.commands.registerCommand('autoadr.openChat', () => {
		ChatPanel.createOrShow(context.extensionUri, preferenceStore);
	});

	context.subscriptions.push(openChatCommand);

	// Webview가 이미 열려있으면 복원
	if (vscode.window.registerWebviewPanelSerializer) {
		vscode.window.registerWebviewPanelSerializer(ChatPanel.viewType, {
			async deserializeWebviewPanel(webviewPanel: vscode.WebviewPanel, state: any) {
				ChatPanel.revive(webviewPanel, context.extensionUri, preferenceStore);
			}
		});
	}
}

export function deactivate() {}

