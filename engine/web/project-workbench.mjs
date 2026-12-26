const ids = value => Array.isArray(value) ? [...new Set(value.filter(item => typeof item === 'string' && /^[a-f0-9]{32}$/.test(item)))] : [];

export function createObjectTicket(id, revision) {
  return Object.freeze({id, revision});
}

export function isCurrentObject(ticket, value, expectedId = ticket?.id) {
  return Boolean(ticket && value && value.id === expectedId && value.revision === ticket.revision);
}

export function responseBelongsTo(response, ticket, expectedId = ticket?.id) {
  const value = response?.project || response?.individual || response?.event || response?.review || response;
  return isCurrentObject(ticket, value, expectedId);
}

export function normalizeSelection(selection = {}) {
  return {entry_ids: ids(selection.entry_ids), individual_ids: ids(selection.individual_ids), event_ids: ids(selection.event_ids)};
}

export function formatOfflinePreview(preview) {
  if (!preview || preview.mode !== 'offline-local') return '暂无离线预览。';
  const lines = [
    '本机离线结构化预览',
    `课题对象 ${preview.project?.project_id || '—'} · 版本 ${preview.project?.revision ?? '—'} · 阶段 ${preview.project?.stage || '—'}`,
    `实验 ${preview.experiments?.length || 0} 条 · 个体 ${preview.individuals?.length || 0} 个 · 事件 ${preview.events?.length || 0} 条`,
    '原始正文、图片、姓名、批号、自定义组名和密钥均未进入预览。',
    '本机未上传，也未调用真实外部模型。该内容不代表 AI 已完成科研结论。'
  ];
  return lines.join('\n');
}

if (typeof window !== 'undefined') window.ColorLensProjectWorkbenchClient = {createObjectTicket,isCurrentObject,responseBelongsTo,normalizeSelection,formatOfflinePreview};
