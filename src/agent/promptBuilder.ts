import * as vscode from 'vscode';
import { PreferenceStore, Decision } from './preference';
import { ImplementationOption } from './agent';

export interface UserPreferences {
	prefersShortCode?: boolean;
	prefersExplicitTypes?: boolean;
	prefersCleanArchitecture?: boolean;
	prefersFunctionalStyle?: boolean;
	commonPatterns?: string[];
}

export class PromptBuilder {
	private _preferenceStore: PreferenceStore;

	constructor(preferenceStore: PreferenceStore) {
		this._preferenceStore = preferenceStore;
	}

	async getRecommendedOptionId(options: { id: string; title: string }[]): Promise<string | null> {
		return await this._preferenceStore.getRecommendedOptionId(options);
	}

	async getUserPreferences(): Promise<UserPreferences> {
		const history = await this._preferenceStore.getDecisionHistory();
		
		if (history.length === 0) {
			return {};
		}

		// 선호도 분석
		const preferences: UserPreferences = {
			prefersShortCode: false,
			prefersExplicitTypes: false,
			prefersCleanArchitecture: false,
			prefersFunctionalStyle: false,
			commonPatterns: []
		};

		// 선택 이력 분석
		const selectedOptions = history.map((h: Decision) => h.selected);
		const shortCodeCount = selectedOptions.filter((opt: string) => 
			opt.includes('short') || opt.includes('minimal') || opt.includes('simple')
		).length;
		
		const cleanArchCount = selectedOptions.filter((opt: string) => 
			opt.includes('clean') || opt.includes('architecture')
		).length;

		const functionalCount = selectedOptions.filter((opt: string) => 
			opt.includes('functional') || opt.includes('fp')
		).length;

		preferences.prefersShortCode = shortCodeCount > cleanArchCount;
		preferences.prefersCleanArchitecture = cleanArchCount > shortCodeCount;
		preferences.prefersFunctionalStyle = functionalCount > history.length / 3;

		// 자주 사용되는 패턴 추출
		const reasons = history.map((h: Decision) => h.reason).filter((r: string) => r);
		preferences.commonPatterns = this._extractCommonPatterns(reasons);

		return preferences;
	}

	buildOptionsPrompt(
		userRequest: string, 
		preferences: UserPreferences, 
		constraint?: string, 
		decisionNature?: string,
		decisionHints?: string
	): string {
		// 항상 한국어로 처리
		const isKorean = true;

		let prompt = isKorean 
			? `사용자가 다음 기능을 구현하고 싶어합니다:\n\n"${userRequest}"\n\n당신은 시니어 소프트웨어 아키텍트입니다. 사용자의 요구사항을 분석하여 2-3개의 서로 다른 **아키텍처 패턴**을 제안해주세요.`
			: `The user wants to implement the following feature:\n\n"${userRequest}"\n\nYou are a senior software architect. Analyze the user's requirements and propose 2-3 different **architecture patterns**.`;

		// 제약 조건 및 결정 성격 추가
		if (constraint || decisionNature) {
			const constraintText = constraint ? (isKorean ? `제약 조건: ${this._getConstraintText(constraint, isKorean)}` : `Constraint: ${this._getConstraintText(constraint, isKorean)}`) : '';
			const natureText = decisionNature ? (isKorean ? `결정 성격: ${this._getDecisionNatureText(decisionNature, isKorean)}` : `Decision Nature: ${this._getDecisionNatureText(decisionNature, isKorean)}`) : '';
			prompt += `\n\n${constraintText}${constraintText && natureText ? '\n' : ''}${natureText}`;
		}

		// Decision 힌트 추가
		if (decisionHints) {
			prompt += isKorean 
				? `\n\n이전 결정 힌트:\n${decisionHints}`
				: `\n\nPrevious Decision Hints:\n${decisionHints}`;
		}

		prompt += isKorean
			? `\n\n각 아키텍처 패턴 제안에 대해:\n1. 아키텍처 패턴 이름 (예: Layered Architecture, Clean Architecture, Simple Functional API 등)\n2. 해당 아키텍처의 구조와 설명 (각 레이어/컴포넌트의 역할)\n3. 장점 (pros) - 이 아키텍처를 선택했을 때의 이점\n4. 단점 (cons) - 이 아키텍처의 한계나 단점\n\n중요:\n- 코드가 아닌 아키텍처 패턴과 구조를 제안하세요\n- 각 패턴의 레이어 구조, 컴포넌트 분리 방식, 의존성 방향 등을 설명하세요\n- codePreview에는 실제 코드만 포함하세요. 구조 설명이나 workflow는 포함하지 마세요. 코드가 없는 경우 codePreview 필드를 생략하세요.\n\n`
			: `\n\nFor each architecture pattern proposal:\n1. Architecture pattern name (e.g., Layered Architecture, Clean Architecture, Simple Functional API)\n2. Structure and description of the architecture (role of each layer/component)\n3. Pros - benefits of choosing this architecture\n4. Cons - limitations or drawbacks of this architecture\n\nImportant:\n- Propose architecture patterns and structures, not code\n- Describe layer structure, component separation, dependency direction, etc.\n- codePreview should only contain actual code. Do not include structure descriptions or workflows. Omit the codePreview field if there is no code.\n\n`;

		// 사용자 선호도 반영
		if (Object.keys(preferences).length > 0) {
			prompt += isKorean ? `\n사용자 선호도:\n` : `\nUser Preferences:\n`;
			if (preferences.prefersShortCode) {
				prompt += isKorean ? `- 간결하고 최소한의 코드 선호\n` : `- Prefers concise and minimal code\n`;
			}
			if (preferences.prefersCleanArchitecture) {
				prompt += isKorean ? `- 클린 아키텍처 패턴 선호\n` : `- Prefers Clean Architecture patterns\n`;
			}
			if (preferences.prefersFunctionalStyle) {
				prompt += isKorean ? `- 함수형 프로그래밍 스타일 선호\n` : `- Prefers functional programming style\n`;
			}
			if (preferences.commonPatterns && preferences.commonPatterns.length > 0) {
				prompt += isKorean 
					? `- 자주 사용하는 패턴: ${preferences.commonPatterns.join(', ')}\n`
					: `- Frequently used patterns: ${preferences.commonPatterns.join(', ')}\n`;
			}
			prompt += isKorean 
				? `\n위 선호도를 고려하여 추천을 조정해주세요.\n\n`
				: `\nPlease adjust recommendations based on the above preferences.\n\n`;
		}

		prompt += isKorean
			? `응답은 반드시 다음 JSON 형식으로 해주세요:\n\n{\n  "options": [\n    {\n      "id": "option-1",\n      "title": "옵션 제목",\n      "description": "옵션 설명",\n      "pros": ["장점1", "장점2"],\n      "cons": ["단점1", "단점2"],\n      "codePreview": "실제 코드 예시 (선택사항, 코드가 없는 경우 생략)"\n    },\n    ...\n  ]\n}\n\n중요: codePreview에는 실제 코드만 포함하세요. 구조 설명, workflow, 다이어그램 등은 포함하지 마세요. 코드가 없는 경우 codePreview 필드를 생략하세요.`
			: `Please respond in the following JSON format:\n\n{\n  "options": [\n    {\n      "id": "option-1",\n      "title": "Option Title",\n      "description": "Option Description",\n      "pros": ["Pro 1", "Pro 2"],\n      "cons": ["Con 1", "Con 2"],\n      "codePreview": "Actual code example (optional, omit if no code)"\n    },\n    ...\n  ]\n}\n\nImportant: codePreview should only contain actual code. Do not include structure descriptions, workflows, or diagrams. Omit the codePreview field if there is no code.`;

		return prompt;
	}

	private _getConstraintText(constraint: string, isKorean: boolean): string {
		const map: { [key: string]: { ko: string; en: string } } = {
			'small': { ko: '소규모', en: 'Small Scale' },
			'large': { ko: '대규모', en: 'Large Scale' },
			'fast': { ko: '빠른 출시', en: 'Fast Release' },
			'flexible': { ko: '여유 있음', en: 'Flexible Timeline' }
		};
		return map[constraint] ? (isKorean ? map[constraint].ko : map[constraint].en) : constraint;
	}

	private _getDecisionNatureText(nature: string, isKorean: boolean): string {
		const map: { [key: string]: { ko: string; en: string } } = {
			'reversible-high': { ko: '가역성 높음', en: 'High Reversibility' },
			'reversible-low': { ko: '가역성 낮음', en: 'Low Reversibility' },
			'change-cost-high': { ko: '변경 비용 높음', en: 'High Change Cost' },
			'change-cost-low': { ko: '변경 비용 낮음', en: 'Low Change Cost' }
		};
		return map[nature] ? (isKorean ? map[nature].ko : map[nature].en) : nature;
	}

	async getDecisionHints(): Promise<string> {
		return await this._preferenceStore.getDecisionHints();
	}

	buildPromptForChatbot(
		userRequest: string,
		selectedOption: ImplementationOption,
		reason?: string
	): string {
		const baseInfo = `선택된 아키텍처: ${selectedOption.title}\n아키텍처 설명: ${selectedOption.description}${reason ? `\n선택 이유: ${reason}` : ''}`;
		
		return `다음 사용자 요청을 ${selectedOption.title} 아키텍처 패턴을 기반으로 구현하기 위한 상세한 프롬프트를 작성해주세요.

**사용자 요청:**
${userRequest}

**아키텍처 정보:**
${baseInfo}

프롬프트는 반드시 다음을 포함해야 합니다:
1. 사용자 요청사항을 명확히 언급
2. 선택된 아키텍처 패턴(${selectedOption.title})의 상세 구조 설명
3. 각 레이어/컴포넌트의 명확한 책임 분리
4. 레이어/모듈 간 의존성 관계 및 방향성
5. 구현 시 준수해야 할 설계 원칙과 패턴
6. 테스트 전략, 유지보수성, 확장성 고려사항
7. 잠재적 리스크 및 완화 방안

중요:
- 사용자 요청사항을 반드시 포함하세요
- 실제 코드를 작성하지 말고, 아키텍처 설계와 구조 관점에서만 가이드를 제공하세요
- JSON 형식이 아닌 순수한 텍스트 프롬프트로 작성하세요`;
	}

	private _extractCommonPatterns(reasons: string[]): string[] {
		// 간단한 키워드 추출 (실제로는 더 정교한 NLP가 필요할 수 있음)
		const keywords: { [key: string]: number } = {};
		
		reasons.forEach(reason => {
			const words = reason.toLowerCase().split(/\s+/);
			words.forEach(word => {
				if (word.length > 3) {
					keywords[word] = (keywords[word] || 0) + 1;
				}
			});
		});

		// 빈도가 높은 키워드 반환
		return Object.entries(keywords)
			.filter(([_, count]) => count >= 2)
			.sort(([_, a], [__, b]) => b - a)
			.slice(0, 5)
			.map(([word, _]) => word);
	}
}

