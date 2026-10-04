/** `localStorage` key: "skip the API key prompt on boot" — set by "API 키 없이 시작". */
const API_KEY_PROMPT_SKIP_KEY = "acc:apiKeyPromptSkipped";

export function isApiKeyPromptSkipped(): boolean {
  return localStorage.getItem(API_KEY_PROMPT_SKIP_KEY) === "true";
}

export function setApiKeyPromptSkipped(skipped: boolean): void {
  if (skipped) {
    localStorage.setItem(API_KEY_PROMPT_SKIP_KEY, "true");
  } else {
    localStorage.removeItem(API_KEY_PROMPT_SKIP_KEY);
  }
}
