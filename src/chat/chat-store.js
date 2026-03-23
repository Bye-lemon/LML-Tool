import { invoke } from "@tauri-apps/api/core";

export async function listAssistants() {
  return await invoke("chat_list_assistants");
}

export async function createAssistant(input) {
  return await invoke("chat_create_assistant", { input });
}

export async function updateAssistant(assistant) {
  return await invoke("chat_update_assistant", { assistant });
}

export async function deleteAssistant(assistantId) {
  return await invoke("chat_delete_assistant", { assistantId });
}

export async function listTopics(assistantId, includeArchived = false) {
  return await invoke("chat_list_topics", { assistantId, includeArchived });
}

export async function createTopic(input) {
  return await invoke("chat_create_topic", { input });
}

export async function renameTopic(topicId, title) {
  return await invoke("chat_rename_topic", { topicId, title });
}

export async function setTopicArchived(topicId, archived) {
  return await invoke("chat_set_topic_archived", { topicId, archived });
}

export async function setTopicModelOverride(topicId, modelOverride) {
  return await invoke("chat_set_topic_model_override", { topicId, modelOverride });
}

export async function deleteTopic(topicId) {
  return await invoke("chat_delete_topic", { topicId });
}

export async function clearTopicMessages(topicId, keepLastN) {
  return await invoke("chat_clear_topic_messages", { topicId, keepLastN });
}

export async function getMessages(topicId) {
  return await invoke("chat_get_topic_messages", { topicId });
}

export async function sendMessage(input) {
  return await invoke("chat_send", { input });
}

export async function sendMessageStreamStart(input) {
  return await invoke("chat_send_stream_start", { input });
}

export async function stopStream(streamId) {
  return await invoke("chat_stop_stream", { streamId });
}

export async function regenerate(input) {
  return await invoke("chat_regenerate", { input });
}

export async function forkFromMessage(input) {
  return await invoke("chat_fork_from_message", { input });
}

export async function listBranches(rootTopicId) {
  return await invoke("chat_list_branches", { rootTopicId });
}

export async function adoptBranchResult(input) {
  return await invoke("chat_adopt_branch_result", { input });
}

export async function estimateTokensRemote(text) {
  return await invoke("chat_estimate_tokens", { text });
}

export async function getChatSettings() {
  return await invoke("chat_get_settings");
}

export async function saveChatSettings(cfg) {
  return await invoke("chat_save_settings", { cfg });
}

export async function listMcpTools() {
  return await invoke("chat_mcp_list_tools");
}

export async function webSearch(query, limit = 3) {
  return await invoke("chat_web_search", { query, limit });
}

export async function saveSnapshot(snapshot) {
  return await invoke("chat_save_snapshot", { snapshot });
}

export async function loadSnapshot() {
  return await invoke("chat_load_snapshot");
}

export async function clearSnapshot() {
  return await invoke("chat_clear_snapshot");
}

export async function exportTopic(topicId, format = "markdown") {
  return await invoke("chat_export_topic", { topicId, format });
}

