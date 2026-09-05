import { renderChat, type ChatRenderInput } from "./nlp-chat-render";
self.onmessage = (event: MessageEvent<ChatRenderInput>) => {
  try {
    self.postMessage({ text: renderChat(event.data) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
