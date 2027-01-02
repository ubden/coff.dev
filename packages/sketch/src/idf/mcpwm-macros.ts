/** One action as the macros of the header write it. */
export const MCPWM_MACROS: Record<string, string> = {
  'MCPWM_GEN_TIMER_EVENT_ACTION(dir, ev, act)': '(mcpwm_gen_timer_event_action_t) { .direction = dir, .event = ev, .action = act }',
  'MCPWM_GEN_TIMER_EVENT_ACTION_END()': '(mcpwm_gen_timer_event_action_t) { .event = MCPWM_TIMER_EVENT_INVALID }',
  'MCPWM_GEN_COMPARE_EVENT_ACTION(dir, cmp, act)': '(mcpwm_gen_compare_event_action_t) { .direction = dir, .comparator = cmp, .action = act }',
  'MCPWM_GEN_COMPARE_EVENT_ACTION_END()': '(mcpwm_gen_compare_event_action_t) { .comparator = NULL }',
  'MCPWM_GEN_BRAKE_EVENT_ACTION(dir, mode, act)': '(mcpwm_gen_brake_event_action_t) { .direction = dir, .brake_mode = mode, .action = act }',
  'MCPWM_GEN_BRAKE_EVENT_ACTION_END()': '(mcpwm_gen_brake_event_action_t) { .brake_mode = MCPWM_OPER_BRAKE_MODE_INVALID }',
  'MCPWM_GEN_FAULT_EVENT_ACTION(dir, flt, act)': '(mcpwm_gen_fault_event_action_t) { .direction = dir, .fault = flt, .action = act }',
  'MCPWM_GEN_SYNC_EVENT_ACTION(dir, syn, act)': '(mcpwm_gen_sync_event_action_t) { .direction = dir, .sync = syn, .action = act }',
};
