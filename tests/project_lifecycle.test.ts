import { describe, expect, it } from 'vitest';
import {
  createBlankAnalogProject,
  shouldConfirmBeforeLoadSample,
  shouldConfirmBeforeNewProject,
} from '../src/core/projectLifecycle';

describe('SchaltFlow Analog — New Project 4-choice lifecycle', () => {
  it('creates a clean blank Analog project with 1 empty sheet', () => {
    const blank = createBlankAnalogProject();
    expect(blank.name).toBe('Untitled Analog Project');
    expect(Object.keys(blank.sheets)).toHaveLength(1);
    const active = blank.sheets[blank.activeSheetId];
    expect(active).toBeDefined();
    expect(active.components).toHaveLength(0);
    expect(active.wires).toHaveLength(0);
  });

  it('guards against losing unsaved local or dirty cloud work', () => {
    expect(
      shouldConfirmBeforeNewProject({
        syncStatus: 'local',
        linkedProjectId: null,
        isPristineBlank: true,
      }),
    ).toBe(false);
    expect(
      shouldConfirmBeforeNewProject({
        syncStatus: 'synced',
        linkedProjectId: 'p1',
        isPristineBlank: false,
      }),
    ).toBe(false);
    expect(
      shouldConfirmBeforeNewProject({
        syncStatus: 'local',
        linkedProjectId: null,
        isPristineBlank: false,
      }),
    ).toBe(true);
    expect(
      shouldConfirmBeforeNewProject({
        syncStatus: 'dirty',
        linkedProjectId: 'p1',
        isPristineBlank: false,
      }),
    ).toBe(true);
  });

  it('requires confirmation before loading a sample whenever at least one tab remains open', () => {
    expect(shouldConfirmBeforeLoadSample(0)).toBe(false);
    expect(shouldConfirmBeforeLoadSample(1)).toBe(true);
    expect(shouldConfirmBeforeLoadSample(4)).toBe(true);
  });
});
