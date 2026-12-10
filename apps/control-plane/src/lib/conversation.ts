import type { TaskInputFile, TaskMessage, TaskMessageMode } from '@agentdesk/shared-types';
import { badRequest } from './errors.js';

export interface MessageAppendPlan {
  /** 新消息写入的轮次；编辑/重新生成也追加为新轮次，便于按可见轮次过滤旧事件 */
  turnNo: number;
  /** 被替代的旧轮次；followup 为 null */
  replacedTurnNo: number | null;
  content: string;
  supersededIds: string[];
  mergedFiles: TaskInputFile[];
}

/**
 * 计算一次多轮追加的轮次、正文与需要替代的旧消息。
 * 纯函数，便于在不依赖数据库的情况下验证 followup / edit / regenerate 的语义。
 */
export function planMessageAppend(input: {
  live: TaskMessage[];
  mode: TaskMessageMode;
  content: string;
  files: TaskInputFile[];
  existingFiles: TaskInputFile[];
}): MessageAppendPlan {
  const { live, mode, files } = input;
  const content = input.content.trim();
  const lastUser = [...live].reverse().find((m) => m.role === 'user');
  const lastTurn = live.reduce((max, m) => Math.max(max, m.turnNo), 0);

  if (mode === 'regenerate' && !lastUser) {
    throw badRequest('MESSAGE_REQUIRED', '没有可重新生成的用户消息');
  }
  if (mode !== 'regenerate' && !content && files.length === 0) {
    throw badRequest('MESSAGE_REQUIRED', '请输入追问内容或添加附件');
  }

  const turnNo = lastTurn + 1;
  const replacedTurnNo = mode === 'followup' ? null : lastUser!.turnNo;
  const resolvedContent = mode === 'regenerate' ? lastUser!.content : content;

  const supersededIds: string[] = [];
  // 编辑与重新生成都会新增一轮并隐藏被替代轮次；regenerate 只是复用原文。
  if (mode !== 'followup') {
    for (const m of live) if (m.turnNo === lastUser!.turnNo) supersededIds.push(m.id);
  }

  const mergedFiles =
    mode === 'followup'
      ? [...input.existingFiles, ...files]
      : files.length
        ? files
        : (lastUser?.inputFiles ?? input.existingFiles);

  return { turnNo, replacedTurnNo, content: resolvedContent, supersededIds, mergedFiles };
}
