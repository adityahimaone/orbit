// Addresses of common providers, as their own documentation gives them.
import type { Endpoints } from './seal.ts'

export type Preset = { id: string; name: string; endpoints: Endpoints; auth?: string; session_header?: string; balance?: string }

const chat = (id: string, name: string, url: string): Preset => ({ id, name, endpoints: { chat: url } })

export const presets: Preset[] = [
  { id: 'openrouter', name: 'OpenRouter', endpoints: { chat: 'https://openrouter.ai/api/v1', responses: 'https://openrouter.ai/api/v1', messages: 'https://openrouter.ai/api' }, auth: 'bearer', balance: 'openrouter' },
  { id: 'deepseek', name: 'DeepSeek', endpoints: { chat: 'https://api.deepseek.com', messages: 'https://api.deepseek.com/anthropic' }, balance: 'deepseek' },
  { id: 'openai', name: 'OpenAI', endpoints: { chat: 'https://api.openai.com/v1', responses: 'https://api.openai.com/v1' } },
  { id: 'commandcode', name: 'Command Code (Provider API)', endpoints: { chat: 'https://api.commandcode.ai/provider/v1', responses: 'https://api.commandcode.ai/provider/v1', messages: 'https://api.commandcode.ai/provider' }, auth: 'bearer', session_header: 'CommandCode-Session-Id' },
  { id: 'anthropic', name: 'Anthropic', endpoints: { messages: 'https://api.anthropic.com' } },
  chat('groq', 'Groq', 'https://api.groq.com/openai/v1'),
  chat('mistral', 'Mistral', 'https://api.mistral.ai/v1'),
  chat('cerebras', 'Cerebras', 'https://api.cerebras.ai/v1'),
  chat('fireworks', 'Fireworks AI', 'https://api.fireworks.ai/inference/v1'),
  chat('gemini', 'Gemini', 'https://generativelanguage.googleapis.com/v1beta/openai'),
  chat('nvidia', 'NVIDIA', 'https://integrate.api.nvidia.com/v1'),
  chat('ollama', 'Ollama Cloud', 'https://ollama.com/v1'),
  chat('cohere', 'Cohere', 'https://api.cohere.ai/compatibility/v1'),
  chat('sambanova', 'SambaNova', 'https://api.sambanova.ai/v1'),
  chat('siliconflow', 'SiliconFlow', 'https://api.siliconflow.com/v1'),
  chat('xiaomi-mimo', 'Xiaomi MiMo', 'https://api.xiaomimimo.com/v1'),
  chat('xiaomi-tokenplan', 'Xiaomi Token Plan (Singapore)', 'https://token-plan-sgp.xiaomimimo.com/v1'),
  chat('glm-cn', 'GLM Coding (China)', 'https://open.bigmodel.cn/api/coding/paas/v4'),
]
