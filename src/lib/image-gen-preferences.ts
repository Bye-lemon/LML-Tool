const MODELS_KEY = "lml-tool.image-gen.models.v1";

export function loadImageGenModels(): Record<string, string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(MODELS_KEY) ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    );
  } catch {
    return {};
  }
}

export function saveImageGenModels(models: Record<string, string>): boolean {
  try {
    localStorage.setItem(MODELS_KEY, JSON.stringify(models));
    return true;
  } catch {
    return false;
  }
}
