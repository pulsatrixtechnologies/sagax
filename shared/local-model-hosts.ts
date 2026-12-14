// Loopback hosts supported by the model inject driver and recognized by the picker.
export interface LocalHost {
  id: string;
  label: string;
  baseUrl: string;
  apiKey?: string;
  apiKeyEnv?: string;
}

export const LOCAL_HOSTS: LocalHost[] = [
  // The same loopback servers the desktop probes (shared/desktop-local-models.ts SEED_ENDPOINTS).
  { id: "dwarfstar", label: "DwarfStar", baseUrl: "http://127.0.0.1:8002/v1" },
  { id: "llamaserver", label: "llama-server", baseUrl: "http://127.0.0.1:9337/v1" },
  { id: "bonsai", label: "Bonsai", baseUrl: "http://127.0.0.1:9338/v1" },
  { id: "omlx", label: "oMLX", baseUrl: "http://127.0.0.1:8080/v1", apiKey: "omlx" },
  { id: "omlx8000", label: "oMLX", baseUrl: "http://127.0.0.1:8000/v1", apiKey: "omlx" },
  { id: "ollama", label: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", apiKey: "ollama" },
  { id: "local_ollama", label: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", apiKey: "ollama" },
  { id: "exo", label: "EXO", baseUrl: "http://127.0.0.1:52415/v1", apiKey: "exo" },
  { id: "lmstudio", label: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1", apiKey: "lm-studio" },
  { id: "unsloth", label: "Unsloth", baseUrl: "http://127.0.0.1:8888/v1", apiKeyEnv: "UNSLOTH_STUDIO_AUTH_TOKEN" },
  { id: "unsloth_api", label: "Unsloth", baseUrl: "http://127.0.0.1:8888/v1", apiKeyEnv: "UNSLOTH_STUDIO_AUTH_TOKEN" },
];
