/** The walkthrough reads build stages from the job's progress message (contract §4). */
import { expect, test } from 'vitest';
import { BUILD_STAGES, stageFromMessage, stageStep } from './steps';

test('[D-13] every build stage message maps to its stage, and others to none', () => {
  for (const b of BUILD_STAGES) expect(stageFromMessage(b.message)).toBe(b.stage);
  expect(stageFromMessage('Models: chunk 3 of 9')).toBe('models');
  expect(stageFromMessage('Selecting window')).toBe('read');
  expect(stageFromMessage('starting')).toBeNull();
  expect(stageFromMessage('dataset ready')).toBeNull();
});

test('[D-13] each stage step names what its components are doing', () => {
  for (const b of BUILD_STAGES) {
    const step = stageStep(b.stage, b.message, b.progress, 'live', ['a']);
    expect(Object.values(step.active).length).toBeGreaterThan(0);
    expect(Object.values(step.active).join(' ')).toContain(b.message);
  }
});
