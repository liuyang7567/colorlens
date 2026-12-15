import {check} from './common.mjs';

export function deepSeekModel(env) {
  return env.DEEPSEEK_MODEL || 'deepseek-flash';
}

export function deepSeekSupportsImages(model) {
  return ['deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'].includes(model);
}

const providerErrors = {
  401: 'DeepSeek 密钥不可用，请联系管理员。',
  402: 'DeepSeek 账户余额不足，请联系管理员。',
  403: 'DeepSeek 账户无权使用此服务，请联系管理员。',
  404: 'DeepSeek 找不到当前配置的模型，请联系管理员。',
  429: 'DeepSeek 当前限流，请稍后重试。',
  503: 'DeepSeek 当前繁忙，请稍后重试。'
};

export function checkDeepSeekResponse(response) {
  check(response.ok, providerErrors[response.status] || 'DeepSeek 暂时不可用，请稍后重试。', 502);
}
