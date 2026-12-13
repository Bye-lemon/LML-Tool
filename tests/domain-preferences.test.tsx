import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import VoiceInputPage from "@/pages/VoiceInputPage";

const api = vi.hoisted(() => ({
  loadVoiceSettings: vi.fn(),
  saveVoiceSettings: vi.fn(),
  getVoiceStatus: vi.fn(),
  getVoiceDevices: vi.fn(),
  cancelVoiceInput: vi.fn(),
  minimaxStatus: vi.fn(),
}));

vi.mock("@/lib/voice-input", () => api);
vi.mock("@/lib/minimax", () => ({ minimaxStatus: api.minimaxStatus }));

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
  api.loadVoiceSettings.mockResolvedValue({
    enabled: false,
    clipboard_delivery: false,
    microphone: null,
    provider: null,
    language: null,
    vocabulary: [],
    app_rules: [],
    read_context: false,
    polish: false,
  });
  api.getVoiceDevices.mockResolvedValue([{ id: null, name: "Microphone", device_type: "麦克风", interface_type: "" }]);
  api.getVoiceStatus.mockResolvedValue({
    phase: "idle",
    text: null,
    raw_text: null,
    error: null,
    scene: "plain",
    executable: "",
    context_available: false,
  });
  api.minimaxStatus.mockResolvedValue({ authenticated: true });
  api.saveVoiceSettings.mockResolvedValue(undefined);
  api.cancelVoiceInput.mockResolvedValue(undefined);
});
afterEach(cleanup);

it("renders the smart-input settings page from backend state", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <VoiceInputPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(api.loadVoiceSettings).toHaveBeenCalled());
  await waitFor(() => expect(screen.getByRole("heading", { name: "智能输入法" })).toBeVisible());
});

it("does not persist smart-input settings in localStorage", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <VoiceInputPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(api.loadVoiceSettings).toHaveBeenCalled());
  expect(Object.keys(localStorage)).toEqual([]);
});
