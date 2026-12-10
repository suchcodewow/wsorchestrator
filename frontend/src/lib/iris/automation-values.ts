/** What Diagnostic Settings → Automation shares between the page and the server: pure, so the browser can import it. */

/** Modules one cell may assign. Keeps a subject's rows (three tracks, three levels) under the 100 a query fetches. */
export const MAX_MODULES_PER_CELL = 10;

export type AutomationModule = {
  id: string;
  track: string;
  level: number;
  seriesId: string;
  moduleId: string;
  seriesName: string;
  moduleName: string;
};

/** A Mindtickle module offered in the picker. */
export type MindtickleModuleOption = { seriesId: string; seriesName: string; moduleId: string; moduleName: string; moduleType: string };
