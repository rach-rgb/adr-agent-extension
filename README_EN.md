# AutoADR Extension

AutoADR is an AI Agent-based VS Code Extension that structures and remembers **architecture design choices** rather than directly generating code.

## Key Features

- 🤖 **AI-based Architecture Pattern Suggestions**: Proposes 2-3 architecture patterns with pros and cons for each
- 🎯 **User Selection and Learning**: Users select their preferred architecture pattern and record the reason
- 💾 **Preference Learning**: Saves selection history and reflects user preferences in future recommendations
- 📝 **Command Prompt Generation**: Generates optimized command prompts for other AI chatbots based on selected architecture
- 📋 **Automatic ADR Generation**: Automatically generates Architecture Decision Records (ADR) for selected architecture patterns

## Installation

### Running in Development Environment

1. Clone the project:
   ```bash
   git clone <repository-url>
   cd todays_sprint
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Compile:
   ```bash
   npm run compile
   ```

4. Debug:
   - Press `F5` in VS Code to launch Extension Development Host
   - In the new window, press `Ctrl+Shift+P` (or `Cmd+Shift+P`) to open command palette
   - Run "AutoADR: Open Chat" command

### Creating VSIX Package

1. Install VS Code Extension Manager (if needed):
   ```bash
   npm install -g @vscode/vsce
   ```

2. Create VSIX package:
   ```bash
   vsce package
   ```

3. Install the generated `.vsix` file in VS Code:
   - Press `Ctrl+Shift+P` (or `Cmd+Shift+P`) to open command palette
   - Select "Extensions: Install from VSIX..."
   - Select the generated `.vsix` file

## Configuration

### OpenAI API Key Setup

You must set up an OpenAI API key before using the extension.

**Method 1: Environment Variable**
```bash
export OPENAI_API_KEY=your-api-key-here
```

**Method 2: VS Code Settings**
- Press `Ctrl+,` (or `Cmd+,`) to open settings
- Search for "AutoADR"
- Enter API key in `aiAgent.apiKey`

### API Endpoint Configuration (Optional)

The default is OpenAI API. To use a different endpoint:
```bash
export OPENAI_API_ENDPOINT=https://your-endpoint.com/v1/chat/completions
```

Or modify `aiAgent.apiEndpoint` in VS Code settings

### Reason Tags Configuration

You can add/delete reason tags through `aiAgent.reasonTags` in VS Code settings.

## Usage

1. Press `Ctrl+Shift+P` (or `Cmd+Shift+P`) to open command palette
2. Run "AutoADR: Open Chat" command
3. Describe the feature you want to implement
4. Select constraints and decision nature (optional)
5. Select one of the architecture patterns suggested by AI
6. Select reason tags (auto-recommended)
7. Click "프롬프트 생성하기" (Generate Prompt) button
8. Copy the generated prompt and use it with other AI chatbots

## File Structure

```
todays_sprint/
 ├─ src/
 │   ├─ extension.ts          # Extension entry point
 │   ├─ chatPanel.ts          # Webview Chat UI management
 │   └─ agent/
 │       ├─ agent.ts          # AI Agent orchestrator
 │       ├─ promptBuilder.ts  # Prompt generation
 │       └─ preference.ts    # Preference and ADR management
 ├─ out/                      # Compiled JavaScript files
 ├─ package.json
 ├─ tsconfig.json
 └─ README.md
```

## Data Storage

Selection history and ADRs are stored in:
- `.ai/decisions.json`: Workspace-specific preferences and selection history
- `.ai/0001-{summarized-request}-{architecture-name}.md`: Architecture Decision Record (ADR) files

## Debugging

### Debugging in VS Code

1. Open the project in VS Code
2. Press `F5` to launch Extension Development Host
3. Test the extension in the new window
4. Check logs in the debug console

### Viewing Logs

- Check logs in the debug console of Extension Development Host
- Output debugging information using `console.log`, `console.error`, etc.

### Common Troubleshooting

**API Key Error**
- Verify that the API key is correctly set in environment variables or VS Code settings

**Prompt Generation Failure**
- Check network connection
- Verify that the API endpoint is correct
- Check error messages in the debug console

## Development

### Build
```bash
npm run compile
```

### Watch Mode (Auto-compile)
```bash
npm run watch
```

### Create VSIX Package
```bash
vsce package
```

## License

MIT

