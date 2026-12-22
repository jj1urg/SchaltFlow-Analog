import type { CloudSyncStatus } from './cloudSync';
import { createSampleProject } from './samples';
import type { ProjectDocument, ProjectSettings, SheetDocument } from './types';

export type NewProjectChoice = 'save_cloud' | 'save_local' | 'discard' | 'cancel';

export interface NewProjectGuardParams {
  syncStatus: CloudSyncStatus;
  linkedProjectId: string | null;
  isPristineBlank: boolean;
}

export interface OpenCloudGuardParams extends NewProjectGuardParams {
  targetProjectId: string;
}

export function shouldConfirmBeforeNewProject(params: NewProjectGuardParams): boolean {
  if (params.isPristineBlank) return false;
  if (params.linkedProjectId !== null && params.syncStatus === 'synced') return false;
  return true;
}

export function shouldConfirmBeforeOpenCloudProject(params: OpenCloudGuardParams): boolean {
  if (params.isPristineBlank) return false;
  if (params.linkedProjectId !== null && params.syncStatus === 'synced') return false;
  return true;
}

/**
 * Loading a sample replaces open workspace tabs. Confirm whenever at least one
 * tab remains open so the user is never surprised by overwritten tabs.
 */
export function shouldConfirmBeforeLoadSample(openTabCount: number): boolean {
  return openTabCount > 0;
}

export function createBlankAnalogProject(
  currentSettings?: Partial<ProjectSettings>,
): ProjectDocument {
  const defaults = createSampleProject().settings;
  const sheetId = 'sheet_main';
  const mainSheet: SheetDocument = {
    id: sheetId,
    name: 'Sheet 1',
    components: [],
    wires: [],
  };
  return {
    version: 1,
    name: 'Untitled Analog Project',
    activeSheetId: sheetId,
    openTabIds: [sheetId],
    sheets: {
      [sheetId]: mainSheet,
    },
    settings: {
      ...defaults,
      ...currentSettings,
    },
  };
}
