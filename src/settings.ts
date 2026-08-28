import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";

interface DiffoSettings {
  workdir?: string;
}

export function settingsPath(): string {
  const configRoot = process.env.XDG_CONFIG_HOME ??
    join(process.env.HOME ?? process.cwd(), ".config");
  return join(configRoot, "diffo", "settings.json");
}

export async function loadSettings(
  path = settingsPath(),
): Promise<DiffoSettings> {
  try {
    return await Bun.file(path).json() as DiffoSettings;
  } catch {
    return {};
  }
}

export async function saveSettings(
  settings: DiffoSettings,
  path = settingsPath(),
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await Bun.write(path, `${JSON.stringify(settings, null, 2)}\n`);
}
