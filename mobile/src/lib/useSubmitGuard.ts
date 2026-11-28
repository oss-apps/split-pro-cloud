import { useState } from 'react';

import { type SubmitGuard, createSubmitGuard } from './submitGuard';

/** A `SubmitGuard` that lives as long as the screen. */
export const useSubmitGuard = (): SubmitGuard => useState(createSubmitGuard)[0];
