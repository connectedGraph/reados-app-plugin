import type { ModelInfo, ModelReasoningEffort } from '../contracts/index.ts';
import type { LlmApiType, PublicPluginSettings } from '../shared/protocol.ts';

function inferBrand(upstreamModel: string, apiType?: LlmApiType): ModelInfo['brand'] {
  const lower = upstreamModel.toLowerCase();
  if (lower.includes('deepseek')) return 'deepseek';
  if (lower.includes('gpt') || lower.includes('o1') || lower.includes('o3') || lower.includes('o4') || apiType === 'responses') {
    return 'gpt';
  }
  return 'generic';
}

export function apiTypeBadgeLabel(apiType?: LlmApiType): string {
  if (apiType === 'anthropic') return 'Anthropic';
  if (apiType === 'responses') return 'Responses';
  return 'Chat';
}

export function buildModelCatalog(
  settings: PublicPluginSettings,
  upstreamOfficialModels: ModelInfo[] = [],
): ModelInfo[] {
  const byokSeen = new Set<string>();
  const byokModels: ModelInfo[] = [];

  for (const item of settings.models) {
    if (!item.id || byokSeen.has(item.id)) continue;
    byokSeen.add(item.id);
    const upstreamModel = item.model || item.id;
    const apiType = item.apiType || settings.apiType || 'chat_completions';
    const label = item.displayName || upstreamModel;
    const brand = inferBrand(upstreamModel, apiType);
    const efforts: ModelReasoningEffort[] = item.supportedReasoningEfforts ||
      (brand === 'gpt'
        ? ['low', 'medium', 'high', 'xhigh']
        : upstreamModel.toLowerCase().includes('reasoner')
          ? ['low', 'medium', 'high']
          : ['low', 'medium', 'high']);

    byokModels.push({
      id: item.id,
      model: upstreamModel,
      name: label,
      displayName: label,
      description: item.description || `[BYOK · ${apiTypeBadgeLabel(apiType)}] ${upstreamModel}`,
      brand,
      byok: true,
      byokApiType: apiType,
      available: true,
      subscriptionRequired: false,
      isDefault: item.id === settings.model,
      hidden: false,
      contextWindow: item.contextWindow ?? 128000,
      defaultReasoningEffort:
        item.defaultReasoningEffort !== undefined
          ? item.defaultReasoningEffort
          : upstreamModel.toLowerCase().includes('reasoner')
            ? 'high'
            : null,
      supportedReasoningEfforts: efforts.map((reasoningEffort) => ({
        reasoningEffort,
        description: reasoningEffort,
      })),
    });
  }

  if (settings.model && !byokSeen.has(settings.model)) {
    const brand = inferBrand(settings.model, settings.apiType);
    byokModels.unshift({
      id: settings.model,
      model: settings.model,
      name: settings.model,
      displayName: settings.model,
      description: `[BYOK · ${apiTypeBadgeLabel(settings.apiType)}] ${settings.model}`,
      brand,
      byok: true,
      byokApiType: settings.apiType,
      available: true,
      subscriptionRequired: false,
      isDefault: true,
      hidden: false,
      contextWindow: 128000,
      defaultReasoningEffort: settings.effort || null,
      supportedReasoningEfforts: (['low', 'medium', 'high'] as ModelReasoningEffort[]).map((reasoningEffort) => ({
        reasoningEffort,
        description: reasoningEffort,
      })),
    });
    byokSeen.add(settings.model);
  }

  if (byokModels.length > 0 && !byokModels.some((m) => m.isDefault)) {
    byokModels[0].isDefault = true;
  }

  // Keep non-colliding official models in catalog so ReadOS renders its native left column,
  // while BYOK entries stay selectable by React and highlighted in the DOM BYOK column.
  const officialNonByok = upstreamOfficialModels
    .filter((m) => typeof m?.id === 'string' && m.id && !byokSeen.has(m.id))
    .map((m) => ({
      ...m,
      isDefault: false,
    }));

  return [...officialNonByok, ...byokModels];
}
