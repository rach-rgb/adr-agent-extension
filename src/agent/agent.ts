import * as vscode from 'vscode';
import { PromptBuilder } from './promptBuilder';
import { PreferenceStore } from './preference';
import axios from 'axios';

export interface ImplementationOption {
	id: string;
	title: string;
	description: string;
	pros: string[];
	cons: string[];
	codePreview?: string;
}

export interface AgentResult {
	options: ImplementationOption[];
}

export class Agent {
	private _promptBuilder: PromptBuilder;
	private _currentOptions: ImplementationOption[] | null = null;
	private _currentRequest: string | null = null;
	private _apiKey: string | undefined;
	private _apiEndpoint: string;
	private _abortController: AbortController | null = null;

	constructor(preferenceStore: PreferenceStore) {
		this._promptBuilder = new PromptBuilder(preferenceStore);
		
		// VS Code 설정 또는 환경 변수에서 API 키 가져오기
		const config = vscode.workspace.getConfiguration('aiAgent');
		this._apiKey = config.get<string>('apiKey') || process.env.OPENAI_API_KEY;
		this._apiEndpoint = config.get<string>('apiEndpoint') || 
			process.env.OPENAI_API_ENDPOINT || 
			'https://api.openai.com/v1/chat/completions';
	}

	cancelCurrentRequest(): void {
		if (this._abortController) {
			this._abortController.abort();
			this._abortController = null;
		}
	}

	async generateOptions(userRequest: string, constraint?: string, decisionNature?: string): Promise<AgentResult> {
		this._currentRequest = userRequest;

		// 취소 컨트롤러 생성
		this._abortController = new AbortController();

		// 사용자 선호도 가져오기
		const preferences = await this._promptBuilder.getUserPreferences();
		
		// Decision 힌트 가져오기
		const decisionHints = await this._promptBuilder.getDecisionHints();
		
		// 프롬프트 생성
		const prompt = this._promptBuilder.buildOptionsPrompt(userRequest, preferences, constraint, decisionNature, decisionHints);

		// LLM API 호출
		const response = await this._callLLM(prompt, this._abortController.signal);

		// 응답 파싱
		const options = this._parseOptionsResponse(response);
		
		// 추천 옵션 ID 계산
		const recommendedId = await this._promptBuilder.getRecommendedOptionId(options);
		if (recommendedId) {
			options.forEach(opt => {
				if (opt.id === recommendedId) {
					opt.title = `⭐ 추천: ${opt.title}`;
				}
			});
		}
		
		// 현재 옵션 업데이트 (새 요청마다 초기화)
		// 이전 옵션을 완전히 교체하여 두 번째 선택이 가능하도록 함
		this._currentOptions = [...options];

		this._abortController = null;
		return { options };
	}

	async generatePrompt(selectedOption: ImplementationOption, reason?: string): Promise<string> {
		if (!this._currentRequest) {
			throw new Error('현재 요청이 없습니다.');
		}

		// 취소 컨트롤러 생성
		this._abortController = new AbortController();

		// 항상 Prompt 생성 모드로 프롬프트 생성
		const prompt = this._promptBuilder.buildPromptForChatbot(
			this._currentRequest,
			selectedOption,
			reason
		);

		// LLM API 호출
		const response = await this._callLLM(prompt, this._abortController.signal);

		// 프롬프트 추출 (JSON 형식 제거, 실제 프롬프트만 추출)
		let cleanPrompt = response.trim();
		
		// JSON 블록 제거
		cleanPrompt = cleanPrompt.replace(/\{[\s\S]*"prompt"[\s\S]*?\}/g, '');
		cleanPrompt = cleanPrompt.replace(/```json[\s\S]*?```/g, '');
		cleanPrompt = cleanPrompt.replace(/```[\s\S]*?```/g, '');
		
		// JSON 키 제거 (예: "prompt":, "content": 등)
		cleanPrompt = cleanPrompt.replace(/["']?(?:prompt|content|text|message)["']?\s*[:=]\s*/gi, '');
		
		// 남은 JSON 구조 제거
		cleanPrompt = cleanPrompt.replace(/\{[\s\S]*\}/g, '');
		
		cleanPrompt = cleanPrompt.trim();

		this._abortController = null;
		return cleanPrompt;
	}

	getCurrentOptions(): ImplementationOption[] | null {
		return this._currentOptions;
	}

	getCurrentRequest(): string | null {
		return this._currentRequest;
	}

	private async _callLLM(prompt: string, signal?: AbortSignal): Promise<string> {
		if (!this._apiKey) {
			throw new Error('OpenAI API 키가 설정되지 않았습니다. 환경 변수 OPENAI_API_KEY를 설정해주세요.');
		}

		try {
			const response = await axios.post(
				this._apiEndpoint,
				{
					model: 'gpt-4',
					messages: [
						{
							role: 'system',
							content: 'You are a senior software architect. Always respond in Korean and output valid JSON when requested.'
						},
						{
							role: 'user',
							content: prompt
						}
					],
					temperature: 0.7,
					max_tokens: 2000
				},
				{
					headers: {
						'Authorization': `Bearer ${this._apiKey}`,
						'Content-Type': 'application/json'
					},
					signal: signal
				}
			);

			return response.data.choices[0].message.content;
		} catch (error: any) {
			if (error.name === 'AbortError' || error.message === 'canceled' || error.code === 'ERR_CANCELED') {
				throw new Error('요청이 취소되었습니다.');
			}
			if (error.response) {
				throw new Error(`LLM API 오류: ${error.response.status} - ${error.response.data?.error?.message || error.message}`);
			}
			throw new Error(`LLM API 호출 실패: ${error.message}`);
		}
	}

	private _parseOptionsResponse(response: string): ImplementationOption[] {
		try {
			// JSON 추출 시도
			const jsonMatch = response.match(/\{[\s\S]*\}/);
			if (!jsonMatch) {
				throw new Error('JSON 응답을 찾을 수 없습니다.');
			}

			const parsed = JSON.parse(jsonMatch[0]);
			
			// options 배열이 있는지 확인
			if (parsed.options && Array.isArray(parsed.options)) {
				return parsed.options.map((opt: any, index: number) => ({
					id: opt.id || `option-${index + 1}`,
					title: opt.title || `옵션 ${index + 1}`,
					description: opt.description || '',
					pros: opt.pros || [],
					cons: opt.cons || [],
					codePreview: opt.codePreview && opt.codePreview.trim() ? opt.codePreview.trim() : undefined
				}));
			}

			// 직접 배열인 경우
			if (Array.isArray(parsed)) {
				return parsed.map((opt: any, index: number) => ({
					id: opt.id || `option-${index + 1}`,
					title: opt.title || `옵션 ${index + 1}`,
					description: opt.description || '',
					pros: opt.pros || [],
					cons: opt.cons || [],
					codePreview: opt.codePreview && opt.codePreview.trim() ? opt.codePreview.trim() : undefined
				}));
			}

			throw new Error('예상하지 못한 응답 형식입니다.');
		} catch (error: any) {
			// 파싱 실패 시 기본 옵션 반환
			console.error('옵션 파싱 오류:', error);
			return [
				{
					id: 'option-1',
					title: '기본 구현',
					description: '표준적인 구현 방식',
					pros: ['검증된 패턴', '유지보수 용이'],
					cons: ['다소 보수적']
				}
			];
		}
	}

}

