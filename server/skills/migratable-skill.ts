import type { GitHubSkillOrigin } from "../../shared/skill-import.ts";
import type { SkillPackageStamp } from "./skill-package-stamp.ts";

export interface MigratableSkillCopy {
  name: string;
  directory: string | null;
  sha256: string;
  enabled: boolean;
  source: string;
  warnings: string[];
  skippedFiles: string[];
  template?: boolean;
  description: string;
  license?: string;
  compatibility?: string;
  package?: SkillPackageStamp;
  files?: string[];
  filesSha256?: string;
  github?: GitHubSkillOrigin;
  intact: boolean;
}
