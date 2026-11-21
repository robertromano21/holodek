'use strict';

function pending(state) {
  const index = state.getCurrentTaskIndex?.() || 0;
  const tasks = state.getCurrentTasks?.() || [];
  const quest = state.getCurrentQuest?.();
  return index > 0 && index < 3 && !state.getQuestSeeded?.() &&
    tasks[index - 1]?.status === 'Completed' && !!quest && !/^none$/i.test(String(quest).trim());
}

module.exports = { pending };
