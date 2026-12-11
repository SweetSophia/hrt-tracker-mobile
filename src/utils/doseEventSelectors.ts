import type { DoseEvent } from '../domain/types';

/** Whether a record can count toward plan progress, regimen inference, or stock use. */
export const isIndividuallyLoggedDose = (event: DoseEvent): boolean => event.reconstructedBatchId === undefined;
