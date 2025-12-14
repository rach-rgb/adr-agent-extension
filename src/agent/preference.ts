import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';

export interface Decision {
	timestamp: string;
	request: string;
	selected: string;
	reason: string;
}

export class PreferenceStore {
	private _workspaceState: vscode.Memento;
	private _workspaceFolder: vscode.WorkspaceFolder | undefined;
	private _decisionsFilePath: string | undefined;

	constructor(workspaceState: vscode.Memento) {
		this._workspaceState = workspaceState;
		this._workspaceFolder = vscode.workspace.workspaceFolders?.[0];
		
		if (this._workspaceFolder) {
			// decisions.json 하나만 사용 (decision.json과 통합)
			this._decisionsFilePath = path.join(
				this._workspaceFolder.uri.fsPath,
				'.ai',
				'decisions.json'
			);
		}
	}

	async saveDecision(decision: Decision, allOptions?: { id: string; title: string }[]): Promise<void> {
		const history = await this.getDecisionHistory();
		history.push(decision);

		// Workspace State에 저장 (임시)
		await this._workspaceState.update('decisionHistory', history);

		// 파일에도 저장 (영속성)
		if (this._decisionsFilePath) {
			await this._saveToFile(history);
		}

		// ADR 파일 생성 (같은 폴더에 저장)
		await this._createADRFile(decision, history, allOptions);
	}

	async getDecisionHistory(): Promise<Decision[]> {
		// 먼저 파일에서 읽기 시도
		if (this._decisionsFilePath) {
			const fileHistory = await this._loadFromFile();
			if (fileHistory.length > 0) {
				return fileHistory;
			}
		}

		// 파일이 없으면 Workspace State에서 읽기
		const stateHistory = this._workspaceState.get<Decision[]>('decisionHistory', []);
		return stateHistory;
	}

	async getPreferences(): Promise<{ [key: string]: any }> {
		const history = await this.getDecisionHistory();
		
		if (history.length === 0) {
			return {};
		}

		// 선호도 통계 계산
		const selectedCounts: { [key: string]: number } = {};
		history.forEach(decision => {
			selectedCounts[decision.selected] = (selectedCounts[decision.selected] || 0) + 1;
		});

		// 가장 많이 선택된 옵션
		const mostSelected = Object.entries(selectedCounts)
			.sort(([_, a], [__, b]) => b - a)[0]?.[0];

		// 자주 사용된 이유 태그 추출
		const reasonTags: { [key: string]: number } = {};
		history.forEach(decision => {
			if (decision.reason) {
				const tags = decision.reason.split(',').map(t => t.trim()).filter(t => t);
				tags.forEach(tag => {
					reasonTags[tag] = (reasonTags[tag] || 0) + 1;
				});
			}
		});

		// 가장 많이 사용된 이유 태그들
		const popularReasons = Object.entries(reasonTags)
			.sort(([_, a], [__, b]) => b - a)
			.slice(0, 5)
			.map(([tag, _]) => tag);

		return {
			mostSelectedOption: mostSelected,
			totalDecisions: history.length,
			selectedCounts,
			popularReasons
		};
	}

	async getRecommendedOptionId(options: { id: string; title: string }[]): Promise<string | null> {
		const history = await this.getDecisionHistory();
		if (history.length === 0 || options.length === 0) {
			return null;
		}

		// 옵션 ID별 선택 횟수 계산
		const optionScores: { [key: string]: number } = {};
		options.forEach(opt => {
			optionScores[opt.id] = 0;
		});

		history.forEach(decision => {
			// 정확히 일치하는 옵션 ID
			if (optionScores.hasOwnProperty(decision.selected)) {
				optionScores[decision.selected] += 2;
			}
			
			// 제목에 포함된 키워드 매칭
			options.forEach(opt => {
				const titleLower = opt.title.toLowerCase();
				const selectedLower = decision.selected.toLowerCase();
				if (titleLower.includes(selectedLower) || selectedLower.includes(titleLower)) {
					optionScores[opt.id] += 1;
				}
			});
		});

		// 가장 높은 점수의 옵션 반환
		const recommended = Object.entries(optionScores)
			.sort(([_, a], [__, b]) => b - a)[0];

		return recommended && recommended[1] > 0 ? recommended[0] : null;
	}

	private async _saveToFile(history: Decision[]): Promise<void> {
		if (!this._decisionsFilePath) {
			return;
		}

		try {
			const dir = path.dirname(this._decisionsFilePath);
			
			// 디렉토리가 없으면 생성
			if (!fs.existsSync(dir)) {
				fs.mkdirSync(dir, { recursive: true });
			}

			// decisions.json에 저장 (decision.json과 통합)
			// 기존 decision.json이 있으면 읽어서 통합
			const decisionFilePath = path.join(dir, 'decision.json');
			let existingDecisions: any[] = [];
			
			if (fs.existsSync(decisionFilePath)) {
				try {
					const content = fs.readFileSync(decisionFilePath, 'utf-8');
					const decisionData = JSON.parse(content);
					if (decisionData.decisions && Array.isArray(decisionData.decisions)) {
						existingDecisions = decisionData.decisions;
					}
					// decision.json을 삭제 (decisions.json으로 통합)
					fs.unlinkSync(decisionFilePath);
				} catch (error) {
					console.error('기존 decision.json 읽기 오류:', error);
				}
			}

			// history를 decisions 형태로 변환
			const decisions = history.map(dec => ({
				timestamp: dec.timestamp,
				request: dec.request,
				selected: dec.selected.replace(/⭐ 추천: /g, '').trim(),
				reason: dec.reason
			}));

			// 기존 decisions와 병합 (중복 제거)
			const mergedDecisions = [...existingDecisions];
			decisions.forEach(newDec => {
				const exists = mergedDecisions.find(d => 
					d.timestamp === newDec.timestamp && 
					d.request === newDec.request && 
					d.selected === newDec.selected
				);
				if (!exists) {
					mergedDecisions.push(newDec);
				}
			});

			// 파일에 저장
			const data = {
				history: history,
				decisions: mergedDecisions
			};
			
			fs.writeFileSync(
				this._decisionsFilePath,
				JSON.stringify(data, null, 2),
				'utf-8'
			);
		} catch (error) {
			console.error('선호도 파일 저장 오류:', error);
			// 파일 저장 실패해도 Workspace State에는 저장되므로 계속 진행
		}
	}

	private async _loadFromFile(): Promise<Decision[]> {
		if (!this._decisionsFilePath || !fs.existsSync(this._decisionsFilePath)) {
			return [];
		}

		try {
			const content = fs.readFileSync(this._decisionsFilePath, 'utf-8');
			const data = JSON.parse(content);
			
			if (data.history && Array.isArray(data.history)) {
				return data.history;
			}
			
			return [];
		} catch (error) {
			console.error('선호도 파일 읽기 오류:', error);
			return [];
		}
	}

	private async _createADRFile(decision: Decision, history: Decision[], allOptions?: { id: string; title: string }[]): Promise<void> {
		if (!this._workspaceFolder) {
			return;
		}

		try {
			// ADR을 .ai 폴더에 저장 (decision history와 같은 폴더)
			const adrDir = path.join(this._workspaceFolder.uri.fsPath, '.ai');
			
			// ADR 디렉토리 생성
			if (!fs.existsSync(adrDir)) {
				fs.mkdirSync(adrDir, { recursive: true });
			}

			// ADR 번호 결정 (기존 파일 개수 + 1)
			const existingFiles = fs.readdirSync(adrDir).filter(f => f.match(/^\d{4}-.*\.md$/));
			const adrNumber = String(existingFiles.length + 1).padStart(4, '0');

			// 사용자 성향 분석
			const userTendency = this._analyzeUserTendency(history);

			// 사용자 요청 사항 요약 (간단한 요약 로직)
			const requestSummary = this._summarizeRequest(decision.request);
			
			const titleSlug = decision.selected
				.replace(/⭐ 추천: /g, '')
				.replace(/[^a-zA-Z0-9가-힣\s]/g, '')
				.replace(/\s+/g, '-')
				.toLowerCase()
				.substring(0, 20);
			
			const adrFileName = `${adrNumber}-${requestSummary}-${titleSlug}.md`;
			const adrFilePath = path.join(adrDir, adrFileName);

			// ADR 내용 생성
			const adrContent = this._generateADRContent(adrNumber, decision, userTendency, allOptions);

			// 파일 저장
			fs.writeFileSync(adrFilePath, adrContent, 'utf-8');
		} catch (error) {
			console.error('ADR 파일 생성 오류:', error);
		}
	}

	private _analyzeUserTendency(history: Decision[]): { [key: string]: any } {
		if (history.length === 0) {
			return {};
		}

		const tendency: { [key: string]: any } = {
			totalDecisions: history.length,
			preferredPatterns: {} as { [key: string]: number },
			commonReasons: {} as { [key: string]: number },
			decisionFrequency: {} as { [key: string]: number }
		};

		// 선택된 패턴 분석
		history.forEach(decision => {
			const pattern = decision.selected.replace(/⭐ 추천: /g, '').trim();
			tendency.preferredPatterns[pattern] = (tendency.preferredPatterns[pattern] || 0) + 1;
		});

		// 선택 이유 분석
		history.forEach(decision => {
			if (decision.reason) {
				const reasons = decision.reason.split(',').map(r => r.trim()).filter(r => r);
				reasons.forEach(reason => {
					tendency.commonReasons[reason] = (tendency.commonReasons[reason] || 0) + 1;
				});
			}
		});

		// 가장 선호하는 패턴
		const mostPreferred = Object.entries(tendency.preferredPatterns)
			.sort(([_, a], [__, b]) => (b as number) - (a as number))[0];
		if (mostPreferred) {
			tendency.mostPreferredPattern = mostPreferred[0];
			tendency.mostPreferredCount = mostPreferred[1] as number;
		}

		// 가장 자주 사용하는 이유
		const mostCommonReason = Object.entries(tendency.commonReasons)
			.sort(([_, a], [__, b]) => (b as number) - (a as number))[0];
		if (mostCommonReason) {
			tendency.mostCommonReason = mostCommonReason[0];
			tendency.mostCommonReasonCount = mostCommonReason[1] as number;
		}

		return tendency;
	}

	private _summarizeRequest(request: string): string {
		// 간단한 요약 로직: 핵심 키워드 추출
		// 1. 불필요한 단어 제거
		let summary = request
			.replace(/구현하고\s*싶습니다?/gi, '')
			.replace(/만들고\s*싶습니다?/gi, '')
			.replace(/작성하고\s*싶습니다?/gi, '')
			.replace(/하고\s*싶습니다?/gi, '')
			.replace(/하고\s*싶어요/gi, '')
			.replace(/해주세요/gi, '')
			.replace(/해주면\s*좋겠습니다?/gi, '')
			.replace(/요청합니다?/gi, '')
			.replace(/원합니다?/gi, '')
			.trim();
		
		// 2. 핵심 키워드 추출 (동사, 명사 위주)
		const keywords = summary
			.split(/\s+/)
			.filter(word => word.length > 1)
			.slice(0, 5); // 최대 5개 키워드
		
		// 3. 요약 생성 (최대 40자)
		let result = keywords.join('-');
		if (result.length > 40) {
			result = result.substring(0, 40);
		}
		
		// 4. 특수문자 제거 및 파일명에 적합한 형태로 변환
		result = result
			.replace(/[^a-zA-Z0-9가-힣\-]/g, '')
			.replace(/-+/g, '-')
			.replace(/^-|-$/g, '');
		
		return result || 'decision';
	}

	private _generateADRContent(adrNumber: string, decision: Decision, tendency: { [key: string]: any }, allOptions?: { id: string; title: string }[]): string {
		const date = new Date(decision.timestamp).toISOString().split('T')[0];
		const title = decision.selected.replace(/⭐ 추천: /g, '').trim();
		const requestSummary = this._summarizeRequest(decision.request);
		
		// ADR 제목에 요약된 사용자 요청 포함
		let content = `# ${adrNumber}. ${requestSummary} - ${title}\n\n`;
		content += `**상태:** 제안됨\n`;
		content += `**날짜:** ${date}\n`;
		content += `**결정자:** AutoADR\n\n`;
		content += `## 컨텍스트\n\n`;
		content += `${decision.request}\n\n`;
		content += `## 결정\n\n`;
		content += `**${title}** 아키텍처 패턴을 선택했습니다.\n\n`;
		
		// 고려했던 다른 아키텍처와 미적용 이유
		if (allOptions && allOptions.length > 1) {
			content += `## 고려했던 아키텍처\n\n`;
			allOptions.forEach(opt => {
				const optTitle = opt.title.replace(/⭐ 추천: /g, '').trim();
				if (optTitle !== title) {
					content += `### ${optTitle}\n\n`;
					content += `**적용하지 않은 이유:**\n`;
					content += `- 이 아키텍처는 현재 요구사항과 제약 조건에 적합하지 않았습니다.\n`;
					content += `- 선택한 ${title}이 더 적합한 이유: ${decision.reason || '요구사항에 더 부합'}\n\n`;
				}
			});
		}
		
		if (decision.reason) {
			content += `## 선택 이유\n\n`;
			content += `${decision.reason}\n\n`;
		}

		if (Object.keys(tendency).length > 0) {
			content += `## 사용자 성향 분석\n\n`;
			content += `- 총 결정 횟수: ${tendency.totalDecisions || 0}\n`;
			
			if (tendency.mostPreferredPattern) {
				content += `- 가장 선호하는 패턴: ${tendency.mostPreferredPattern} (${tendency.mostPreferredCount}회)\n`;
			}
			
			if (tendency.mostCommonReason) {
				content += `- 가장 자주 사용하는 이유: ${tendency.mostCommonReason} (${tendency.mostCommonReasonCount}회)\n`;
			}
			content += `\n`;
		}

		content += `## 결과\n\n`;
		content += `이 결정으로 인해 다음과 같은 아키텍처가 적용됩니다:\n`;
		content += `- **${title}**\n\n`;
		content += `## 참고사항\n\n`;
		content += `이 ADR은 AutoADR Extension에 의해 자동으로 생성되었습니다.\n`;

		return content;
	}


	async getDecisionHints(): Promise<string> {
		if (!this._workspaceFolder) {
			return '';
		}

		try {
			// decisions.json에서 읽기 (decision.json과 통합됨)
			const decisionsFilePath = path.join(this._workspaceFolder.uri.fsPath, '.ai', 'decisions.json');
			
			if (!fs.existsSync(decisionsFilePath)) {
				return '';
			}

			const content = fs.readFileSync(decisionsFilePath, 'utf-8');
			const decisionData = JSON.parse(content);

			// decisions 배열 또는 history 배열 사용
			const decisions = decisionData.decisions || decisionData.history || [];
			
			if (decisions.length === 0) {
				return '';
			}

			// 최근 결정들을 힌트로 변환
			const recentDecisions = decisions.slice(-5); // 최근 5개
			let hints = '이전 결정 힌트:\n';
			
			recentDecisions.forEach((dec: any, index: number) => {
				hints += `${index + 1}. 요청: ${dec.request}\n`;
				hints += `   선택: ${dec.selected || dec.selected}\n`;
				hints += `   이유: ${dec.reason || '없음'}\n`;
				if (dec.consideredOptions && dec.consideredOptions.length > 0) {
					hints += `   고려했던 옵션: ${dec.consideredOptions.map((o: any) => o.title).join(', ')}\n`;
				}
				hints += '\n';
			});

			return hints;
		} catch (error) {
			console.error('Decision 힌트 읽기 오류:', error);
			return '';
		}
	}
}

