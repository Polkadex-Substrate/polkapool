import { screen } from '@testing-library/react';
import { t } from '../../src/copy/en.ts';

export async function waitForActivityPage(): Promise<void> {
  // The loading and error placeholders have the same heading. The import
  // control belongs to Activity even when the separate Move chunk is pending.
  await screen.findByLabelText(t('activity.import'));
  await screen.findByRole('heading', { name: t('nav.activity') });
}
